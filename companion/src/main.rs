mod config;
mod proto;
mod server;
mod state;
mod telemetry;
mod tray;

use clap::Parser;
use tokio::sync::watch;
use tracing::{error, info};
use tracing_subscriber::EnvFilter;

use crate::config::{load_config, CliArgs};
use crate::state::SharedState;

#[tokio::main]
async fn main() {
    tracing_subscriber::fmt()
        .with_env_filter(
            EnvFilter::try_from_default_env().unwrap_or_else(|_| EnvFilter::new("info")),
        )
        .with_target(false)
        .init();

    let cli = CliArgs::parse();
    let cfg = load_config(&cli);
    let port = cfg.web_port;

    info!("FleetDock Companion v{} starting...", env!("CARGO_PKG_VERSION"));
    info!("Config file: {}", config::config_file_path().display());

    let state = SharedState::new(cfg);
    let (shutdown_tx, shutdown_rx) = watch::channel(false);

    if !cli.no_tray {
        tray::spawn_tray(state.clone(), shutdown_tx.clone());
    }

    if cli.open {
        let url = format!("http://127.0.0.1:{port}/xeneon");
        let _ = open::that(&url);
    }

    let telemetry_handle = tokio::spawn(telemetry::run_telemetry_loop(
        state.clone(),
        shutdown_rx.clone(),
    ));

    let shutdown_tx_ctrlc = shutdown_tx.clone();
    tokio::spawn(async move {
        if tokio::signal::ctrl_c().await.is_ok() {
            info!("Shutting down FleetDock Companion...");
            let _ = shutdown_tx_ctrlc.send(true);
        }
    });

    if let Err(err) = server::run_http_server(state, port, shutdown_rx).await {
        error!("HTTP server failed: {err}");
        let _ = shutdown_tx.send(true);
    }

    let _ = telemetry_handle.await;
    info!("FleetDock Companion stopped.");
}
