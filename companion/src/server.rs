use std::net::SocketAddr;

use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};
use axum::extract::{Query, State};
use axum::http::header::{
    ACCESS_CONTROL_ALLOW_HEADERS, ACCESS_CONTROL_ALLOW_METHODS, ACCESS_CONTROL_ALLOW_ORIGIN,
    CONTENT_TYPE, ORIGIN, VARY,
};
use axum::http::{HeaderMap, HeaderName, HeaderValue, Method, StatusCode};
use axum::response::{Html, IntoResponse, Response};
use axum::routing::{get, options, post};
use axum::{Json, Router};
use futures_util::{SinkExt, StreamExt};
use serde::Deserialize;
use tokio::sync::watch;
use tracing::{info, warn};

use crate::config::{normalize_telemetry_addr, save_config};
use crate::state::{ClientCommand, SharedState};

const XENEON_DASHBOARD_HTML: &str = include_str!("../ui/xeneon.html");

const ALLOWED_REMOTE_ORIGINS: &[&str] = &[
    "https://fleetdock.space",
    "https://www.fleetdock.space",
    "https://sc-inventory-813a1.web.app",
    "https://sc-inventory-813a1.firebaseapp.com",
    "https://zoomphoto.github.io",
];

fn is_loopback_origin(origin: &str) -> bool {
    let lower = origin.trim().to_ascii_lowercase();
    lower.starts_with("http://127.0.0.1:")
        || lower == "http://127.0.0.1"
        || lower.starts_with("http://localhost:")
        || lower == "http://localhost"
        || lower.starts_with("https://127.0.0.1:")
        || lower.starts_with("https://localhost:")
}

fn is_allowed_origin(origin: &str) -> bool {
    if is_loopback_origin(origin) {
        return true;
    }
    let normalized = origin.trim().trim_end_matches('/');
    ALLOWED_REMOTE_ORIGINS
        .iter()
        .any(|allowed| allowed.eq_ignore_ascii_case(normalized))
}

fn extract_origin(headers: &HeaderMap) -> Option<String> {
    headers
        .get(ORIGIN)
        .and_then(|v| v.to_str().ok())
        .map(|s| s.trim().to_string())
}

fn apply_cors(headers: &HeaderMap, mut resp: Response) -> Response {
    if let Some(origin) = extract_origin(headers) {
        if is_allowed_origin(&origin) {
            if let Ok(val) = HeaderValue::from_str(&origin) {
                resp.headers_mut().insert(ACCESS_CONTROL_ALLOW_ORIGIN, val);
                resp.headers_mut().insert(
                    ACCESS_CONTROL_ALLOW_METHODS,
                    HeaderValue::from_static("GET, POST, OPTIONS"),
                );
                resp.headers_mut().insert(
                    ACCESS_CONTROL_ALLOW_HEADERS,
                    HeaderValue::from_static("content-type"),
                );
                resp.headers_mut().insert(
                    HeaderName::from_static("access-control-allow-private-network"),
                    HeaderValue::from_static("true"),
                );
                resp.headers_mut().insert(
                    VARY,
                    HeaderValue::from_static("Origin, Access-Control-Request-Private-Network"),
                );
            }
        }
    }
    resp
}

fn check_origin(headers: &HeaderMap) -> Result<(), Response> {
    if let Some(origin) = extract_origin(headers) {
        if !is_allowed_origin(&origin) {
            warn!("Rejected request from disallowed origin: {}", origin);
            return Err((StatusCode::FORBIDDEN, "Origin not allowed").into_response());
        }
    }
    Ok(())
}

fn check_loopback_only_origin(headers: &HeaderMap) -> Result<(), Response> {
    if let Some(origin) = extract_origin(headers) {
        if !is_loopback_origin(&origin) {
            warn!("Rejected config write from non-loopback origin: {}", origin);
            return Err((
                StatusCode::FORBIDDEN,
                "Configuration can only be modified from localhost/127.0.0.1",
            )
                .into_response());
        }
    }
    Ok(())
}

async fn handle_xeneon_page() -> Html<&'static str> {
    Html(XENEON_DASHBOARD_HTML)
}

async fn handle_options(headers: HeaderMap) -> Response {
    if let Err(resp) = check_origin(&headers) {
        return resp;
    }
    apply_cors(&headers, StatusCode::NO_CONTENT.into_response())
}

async fn handle_config_options(headers: HeaderMap) -> Response {
    if let Err(resp) = check_loopback_only_origin(&headers) {
        return resp;
    }
    apply_cors(&headers, StatusCode::NO_CONTENT.into_response())
}

async fn handle_get_state(State(state): State<SharedState>, headers: HeaderMap) -> Response {
    if let Err(resp) = check_origin(&headers) {
        return resp;
    }
    let body = state.get_snapshot_json();
    let resp = ([(CONTENT_TYPE, "application/json; charset=utf-8")], body).into_response();
    apply_cors(&headers, resp)
}

async fn handle_mission_action(
    State(state): State<SharedState>,
    headers: HeaderMap,
    Json(cmd): Json<ClientCommand>,
) -> Response {
    if let Err(resp) = check_origin(&headers) {
        return resp;
    }
    state.apply_command(cmd);
    let body = state.get_snapshot_json();
    let resp = ([(CONTENT_TYPE, "application/json; charset=utf-8")], body).into_response();
    apply_cors(&headers, resp)
}

#[derive(Debug, Deserialize)]
struct UpdateConfigPayload {
    passphrase: Option<String>,
    telemetry_addr: Option<String>,
    demo_mode: Option<bool>,
}

async fn handle_update_config(
    State(state): State<SharedState>,
    headers: HeaderMap,
    Json(payload): Json<UpdateConfigPayload>,
) -> Response {
    if let Err(resp) = check_loopback_only_origin(&headers) {
        return resp;
    }

    let mut cfg = state.get_config();
    if let Some(pass) = payload.passphrase {
        let trimmed = pass.trim();
        if trimmed.len() > 128 || !trimmed.is_ascii() {
            return apply_cors(
                &headers,
                (
                    StatusCode::BAD_REQUEST,
                    "Passphrase must be up to 128 printable ASCII characters.",
                )
                    .into_response(),
            );
        }
        cfg.passphrase = trimmed.to_string();
    }
    if let Some(addr) = payload.telemetry_addr {
        match normalize_telemetry_addr(&addr) {
            Ok(norm) => cfg.telemetry_addr = norm,
            Err(err) => {
                return apply_cors(&headers, (StatusCode::BAD_REQUEST, err).into_response());
            }
        }
    }
    if let Some(demo) = payload.demo_mode {
        cfg.demo_mode = demo;
    }

    if let Err(err) = save_config(&cfg) {
        warn!("Failed to persist companion config: {}", err);
    }

    state.update_config(cfg);
    let body = state.get_snapshot_json();
    let resp = ([(CONTENT_TYPE, "application/json; charset=utf-8")], body).into_response();
    apply_cors(&headers, resp)
}

#[derive(Debug, Deserialize)]
struct WsQuery {
    mode: Option<String>,
}

async fn handle_ws_upgrade(
    State(state): State<SharedState>,
    Query(query): Query<WsQuery>,
    headers: HeaderMap,
    ws: WebSocketUpgrade,
) -> Response {
    if let Err(resp) = check_origin(&headers) {
        return resp;
    }
    let cockpit_mode = query
        .mode
        .as_deref()
        .is_some_and(|m| m.eq_ignore_ascii_case("cockpit"));
    ws.on_upgrade(move |socket| handle_ws_connection(socket, state, cockpit_mode))
}

async fn handle_ws_connection(socket: WebSocket, state: SharedState, cockpit_mode: bool) {
    let (mut sender, mut receiver) = socket.split();

    // Immediately send current snapshot on connect
    let initial = state.get_snapshot_json();
    if sender.send(Message::Text(initial.into())).await.is_err() {
        return;
    }

    let mut rx = if cockpit_mode {
        state.cockpit_tx.subscribe()
    } else {
        state.major_tx.subscribe()
    };
    let state_for_recv = state.clone();

    let mut send_task = tokio::spawn(async move {
        while let Ok(msg) = rx.recv().await {
            if sender.send(Message::Text(msg.into())).await.is_err() {
                break;
            }
        }
    });

    let mut recv_task = tokio::spawn(async move {
        while let Some(Ok(msg)) = receiver.next().await {
            match msg {
                Message::Text(txt) => {
                    if txt.len() <= 4096 {
                        if let Ok(cmd) = serde_json::from_str::<ClientCommand>(&txt) {
                            state_for_recv.apply_command(cmd);
                        }
                    }
                }
                Message::Close(_) => break,
                _ => {}
            }
        }
    });

    tokio::select! {
        _ = (&mut send_task) => recv_task.abort(),
        _ = (&mut recv_task) => send_task.abort(),
    }
}

pub async fn run_http_server(
    state: SharedState,
    port: u16,
    mut shutdown_rx: watch::Receiver<bool>,
) -> Result<(), std::io::Error> {
    let app = Router::new()
        .route("/", get(handle_xeneon_page))
        .route("/xeneon", get(handle_xeneon_page))
        .route("/api/state", get(handle_get_state).options(handle_options))
        .route(
            "/api/missions/action",
            post(handle_mission_action).options(handle_options),
        )
        .route(
            "/api/config",
            post(handle_update_config).options(handle_config_options),
        )
        .route("/ws", get(handle_ws_upgrade))
        .route("/{*path}", options(handle_options))
        .with_state(state);

    let _ = Method::GET;
    let addr = SocketAddr::from(([127, 0, 0, 1], port));
    let listener = tokio::net::TcpListener::bind(addr).await?;
    info!("FleetDock Companion listening on http://{addr}");
    info!("  Corsair Xeneon Edge URL : http://{addr}/xeneon");
    info!("  FleetDock WebSocket URL : ws://{addr}/ws");

    axum::serve(listener, app)
        .with_graceful_shutdown(async move {
            while !*shutdown_rx.borrow() {
                if shutdown_rx.changed().await.is_err() {
                    break;
                }
            }
        })
        .await
}
