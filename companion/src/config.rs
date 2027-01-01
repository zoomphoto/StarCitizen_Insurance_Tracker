use std::fs;
use std::path::PathBuf;

use clap::Parser;
use serde::{Deserialize, Serialize};

pub const DEFAULT_TELEMETRY_ADDR: &str = "http://127.0.0.1:2942";
pub const DEFAULT_WEB_PORT: u16 = 41942;
pub const DEFAULT_FLEETDOCK_URL: &str = "https://fleetdock.space/live";

#[derive(Debug, Parser)]
#[command(
    name = "fleetdock-companion",
    version,
    about = "FleetDock Desktop Telemetry Bridge & Corsair Xeneon Edge Dashboard for Star Citizen 5.0+"
)]
pub struct CliArgs {
    /// Star Citizen local gRPC Telemetry Server address
    #[arg(long, env = "FLEETDOCK_SC_TELEMETRY_ADDR")]
    pub telemetry_addr: Option<String>,

    /// Star Citizen Telemetry passphrase (Options > Comms, FOIP, VR & Head Tracking)
    #[arg(long, env = "FLEETDOCK_SC_PASSPHRASE")]
    pub passphrase: Option<String>,

    /// Local HTTP & WebSocket server port (bound strictly to 127.0.0.1)
    #[arg(long, env = "FLEETDOCK_COMPANION_PORT")]
    pub port: Option<u16>,

    /// Run with simulated Star Citizen telemetry & contracts for testing without the game running
    #[arg(long, default_value_t = false)]
    pub demo: bool,

    /// Automatically open the Xeneon Edge dashboard in the default browser on startup
    #[arg(long, default_value_t = false)]
    pub open: bool,

    /// Disable Windows system tray icon (headless CLI mode)
    #[arg(long, default_value_t = false)]
    pub no_tray: bool,

    /// FleetDock live tracker URL opened from tray menu
    #[arg(long, env = "FLEETDOCK_LIVE_URL")]
    pub fleetdock_url: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CompanionConfig {
    pub telemetry_addr: String,
    pub passphrase: String,
    pub web_port: u16,
    pub demo_mode: bool,
    pub fleetdock_url: String,
}

impl Default for CompanionConfig {
    fn default() -> Self {
        Self {
            telemetry_addr: DEFAULT_TELEMETRY_ADDR.to_string(),
            passphrase: String::new(),
            web_port: DEFAULT_WEB_PORT,
            demo_mode: false,
            fleetdock_url: DEFAULT_FLEETDOCK_URL.to_string(),
        }
    }
}

#[derive(Debug, Default, Serialize, Deserialize)]
struct PersistedConfig {
    telemetry_addr: Option<String>,
    passphrase: Option<String>,
    web_port: Option<u16>,
    fleetdock_url: Option<String>,
}

pub fn config_file_path() -> PathBuf {
    let base = dirs::config_dir().unwrap_or_else(|| PathBuf::from("."));
    base.join("FleetDock").join("companion.toml")
}

pub fn normalize_telemetry_addr(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Ok(DEFAULT_TELEMETRY_ADDR.to_string());
    }
    let with_scheme = if trimmed.starts_with("http://") || trimmed.starts_with("https://") {
        trimmed.to_string()
    } else {
        format!("http://{trimmed}")
    };
    if with_scheme.len() > 256 || with_scheme.chars().any(|c| c.is_whitespace()) {
        return Err("Invalid telemetry server address.".to_string());
    }
    Ok(with_scheme)
}

pub fn load_config(cli: &CliArgs) -> CompanionConfig {
    let mut cfg = CompanionConfig::default();

    let path = config_file_path();
    if let Ok(raw) = fs::read_to_string(&path) {
        if let Ok(persisted) = toml::from_str::<PersistedConfig>(&raw) {
            if let Some(addr) = persisted.telemetry_addr {
                if let Ok(norm) = normalize_telemetry_addr(&addr) {
                    cfg.telemetry_addr = norm;
                }
            }
            if let Some(pass) = persisted.passphrase {
                cfg.passphrase = pass;
            }
            if let Some(port) = persisted.web_port {
                if port >= 1024 {
                    cfg.web_port = port;
                }
            }
            if let Some(url) = persisted.fleetdock_url {
                if url.starts_with("https://") || url.starts_with("http://localhost") || url.starts_with("http://127.0.0.1") {
                    cfg.fleetdock_url = url;
                }
            }
        }
    }

    if let Some(addr) = &cli.telemetry_addr {
        if let Ok(norm) = normalize_telemetry_addr(addr) {
            cfg.telemetry_addr = norm;
        }
    }
    if let Some(pass) = &cli.passphrase {
        cfg.passphrase = pass.clone();
    }
    if let Some(port) = cli.port {
        if port >= 1024 {
            cfg.web_port = port;
        }
    }
    if let Some(url) = &cli.fleetdock_url {
        if url.starts_with("https://") || url.starts_with("http://localhost") || url.starts_with("http://127.0.0.1") {
            cfg.fleetdock_url = url.clone();
        }
    }
    if cli.demo {
        cfg.demo_mode = true;
    }

    cfg
}

pub fn save_config(cfg: &CompanionConfig) -> Result<(), String> {
    let path = config_file_path();
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("Failed to create config directory: {e}"))?;
    }
    let persisted = PersistedConfig {
        telemetry_addr: Some(cfg.telemetry_addr.clone()),
        passphrase: Some(cfg.passphrase.clone()),
        web_port: Some(cfg.web_port),
        fleetdock_url: Some(cfg.fleetdock_url.clone()),
    };
    let serialized =
        toml::to_string_pretty(&persisted).map_err(|e| format!("Failed to serialize config: {e}"))?;
    fs::write(&path, serialized).map_err(|e| format!("Failed to write config file: {e}"))?;
    Ok(())
}
