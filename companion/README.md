# FleetDock Live — Standalone Star Citizen 5.0 Telemetry & Corsair Xeneon Edge Cockpit

A standalone, single-binary Rust desktop app (`fleetdock-companion.exe`, ~5.2 MB) that reads live telemetry from **Star Citizen 5.0+** over local gRPC (`127.0.0.1:2942`) and serves a full-speed (up to **20 Hz**) touch-friendly **2560×720 Corsair Xeneon Edge** cockpit and active mission tracker at `http://127.0.0.1:41942/xeneon`.

Everything runs **100% locally on your PC** — no website bridge, no cloud sync, no internet traffic, and no throttling.

---

## Architecture Overview

```text
Star Citizen 5.0+ Client
  │  Native gRPC (HTTP/2 + Protobuf, unencrypted)
  │  127.0.0.1:2942  |  metadata: authorization: Bearer <passphrase>
  ▼
fleetdock-companion.exe (Rust · Tokio · Tonic · Axum · Windows Tray)
  │  Binds strictly to 127.0.0.1:41942 (loopback-only; zero external traffic)
  │
  └──► http://127.0.0.1:41942/xeneon  +  ws://127.0.0.1:41942/ws
         • Embedded 2560×720 Corsair Xeneon Edge touchscreen cockpit
         • Full live speed (up to 20 Hz) for ship, shield, fuel, and Quantum gauges
         • Instant mission queue updates + proximity sorting (Near Me / Deadline / Recent)
         • Works in Corsair iCUE Web URL / iFrame widgets or a borderless monitor window
```

* Star Citizen's telemetry server supports **multiple simultaneous local clients**, so `fleetdock-companion.exe` runs right alongside your existing Corsair Xeneon, Stream Deck, GameGlass, or MFD apps without conflict.

---

## Star Citizen 5.0 Telemetry Behavior & Mission Queue Workflow

In the official `sc.game.telemetry.v1` SDK (v5.0.0):
* `ActorState.tracked_contract` exposes **only the single contract currently tracked on your HUD** — Star Citizen does not yet stream an array of all accepted contracts or full multi-stop sub-objectives.
* `ContractDetails` is sent once per `revision` (the app caches the latest details per revision as required by CIG's spec) and provides:
  * `contract_id` (stable contract definition ID across accepts)
  * `title` and `giver_name`
  * `current_objective.text` (top-priority visible HUD objective)
  * `objectives_completed` / `objectives_total`
  * `ends_at_unix_ms` (deadline timestamp, if timed)
* **Click-to-Queue Workflow:** Whenever you click **Track** on a contract in mobiGlas, FleetDock Live automatically captures and deduplicates it into your **Active Session Mission Queue**, extracts destination keywords (Stanton, Pyro, and Nyx planets, moons, stations, and landing zones), and sorts them by proximity to your live `ActorLocation`. Cycling **Track** once across your accepted contracts loads all of them into the queue.

---

## Quick Start

### 1. Build from Source

Requires **Rust 1.88+** (`cargo`). No external `protoc` installation is needed (`protoc-bin-vendored` is bundled in `build.rs`).

```powershell
cd companion
cargo build --release
```

Output binary: `companion\target\release\fleetdock-companion.exe` (~5.2 MB).

### 2. Test Immediately Without Star Citizen (`--demo`)

```powershell
.\target\release\fleetdock-companion.exe --demo --open
```

Demo mode streams a simulated **Crusader C1 Spirit** flying around Stanton with 4 sample contracts so you can test the 2560×720 layout and mission queue right away.

### 3. Enable Live Star Citizen 5.0+ Telemetry

**In-game (recommended):**
1. Open **Options → Comms, FOIP, VR & Head Tracking**.
2. Set **Game Telemetry** to **Yes** (starts listening immediately on `127.0.0.1:2942`).
3. Copy the **Game Telemetry Passphrase**.
4. *(Optional)* Enable **Game Telemetry Debug Info** to include FPS, ping, server FPS, and shard name.

**Or via `user.cfg`** (e.g. `StarCitizen\LIVE\user.cfg`):
```ini
server.game.telemetry.enabled = 1
server.game.telemetry.passphrase = YourPassphraseHere
server.game.telemetry.stream.interval.ms = 50
server.game.telemetry.debug.displayinfo = 1
```

### 4. Connect FleetDock Live

1. Run `fleetdock-companion.exe`. It runs quietly in your **Windows System Tray** (right-click the FleetDock tray icon to open the dashboard, toggle Demo Mode, or Quit).
2. Open `http://127.0.0.1:41942/xeneon`, click **Setup** (top-right), paste your Star Citizen passphrase, uncheck **Demo Telemetry Simulator**, and click **Save & Reconnect**.
3. Your passphrase is saved locally in `%APPDATA%\FleetDock\companion.toml` and never leaves your PC.

---

## Corsair Xeneon Edge (2560×720) Setup

The embedded UI at `http://127.0.0.1:41942/xeneon` is built specifically for the Xeneon Edge's **2560×720 (32:9)** touchscreen (and adapts cleanly to narrower iCUE panes or standard monitors):

* **Left Column:** Active Tracked Contract (title, giver/location badges, high-contrast HUD objective box, progress bar, live countdown clock, touch buttons for Complete / Pin / Dismiss).
* **Center Column:** Active Mission Queue sorted by **Near Me** (proximity to live `ActorLocation`), **Deadline**, or **Recent**, with 1-tap `✓` / `×` controls.
* **Right Column:** Ship & Pilot Telemetry (active ship, Master Mode, speed, Hull / Shield / H2 / QT gauges, live Quantum Travel destination & ETA, aUEC balance + session profit delta, HP / O2 / Food / H2O vitals).

### Two Display Methods
1. **Corsair iCUE Widget (recommended):** In Corsair iCUE, add a **Web URL** or **iFrame** widget to your Xeneon Edge layout and set the URL to:
   ```text
   http://127.0.0.1:41942/xeneon
   ```
2. **Secondary Monitor Borderless Window:** Launch Chrome or Edge directly in app mode on your Xeneon display and press `F11`:
   ```powershell
   msedge --app=http://127.0.0.1:41942/xeneon
   ```

---

## CLI Flags, Environment Variables & Config File

```text
fleetdock-companion.exe [OPTIONS]
```

| Flag | Environment Variable | Default | Description |
|---|---|---|---|
| `--telemetry-addr <URL>` | `FLEETDOCK_SC_TELEMETRY_ADDR` | `http://127.0.0.1:2942` | Star Citizen local gRPC server URL |
| `--passphrase <STR>` | `FLEETDOCK_SC_PASSPHRASE` | *(from config)* | SC Telemetry passphrase (up to 128 ASCII chars) |
| `--port <PORT>` | `FLEETDOCK_COMPANION_PORT` | `41942` | Local HTTP & WebSocket port (`1024..65535`, bound to `127.0.0.1`) |
| `--demo` | — | `false` | Start with simulated Stanton flight & 4 sample contracts |
| `--open` | — | `false` | Open `http://127.0.0.1:<port>/xeneon` in browser on startup |
| `--no-tray` | — | `false` | Disable Windows System Tray icon (headless CLI mode) |

**Persisted Config Path (Windows):** `%APPDATA%\FleetDock\companion.toml`
```toml
telemetry_addr = "http://127.0.0.1:2942"
passphrase = "YourPassphraseHere"
web_port = 41942
```

---

## Local HTTP & WebSocket API Reference

All endpoints bind strictly to `127.0.0.1:<port>` and enforce **loopback-only** origin validation (`127.0.0.1` / `localhost` only; all remote origins are rejected with `403 Forbidden`).

| Endpoint | Method | Purpose |
|---|---|---|
| `/` and `/xeneon` | `GET` | Serves the embedded 2560×720 Xeneon Edge HTML/CSS/JS dashboard |
| `/api/state` | `GET` | Returns latest `TelemetrySnapshot` JSON (`schema_version: 1`, never includes passphrase) |
| `/api/missions/action` | `POST` | Applies a `ClientCommand` JSON action and returns the updated snapshot |
| `/api/config` | `POST` | Updates `passphrase`, `telemetry_addr`, or `demo_mode` and persists to `companion.toml` |
| `/ws` | `GET` (WS) | Streams live snapshots (up to 20 Hz + instant event pushes) and accepts `ClientCommand` frames |

### WebSocket / `/api/missions/action` Commands
```json
{ "action": "complete_mission", "key": "id:<contract_id>" }
{ "action": "reactivate_mission", "key": "id:<contract_id>" }
{ "action": "dismiss_mission", "key": "id:<contract_id>" }
{ "action": "toggle_pin_mission", "key": "id:<contract_id>" }
{ "action": "clear_completed" }
{ "action": "clear_all_missions" }
{ "action": "set_sort", "sort": "location" }
{ "action": "cycle_demo_mission" }
{ "action": "simulate_complete_tracked" }
```

---

## Security & Privacy

* **100% Local / Loopback-Only:** Axum binds explicitly to `127.0.0.1:<port>` and rejects any non-loopback `Origin` header (`403 Forbidden`) across all API and WebSocket routes.
* **Passphrase Isolation:** `TelemetrySnapshot` exposes only `has_passphrase: bool` — never the passphrase string.
* **No XSS Sinks:** `xeneon.html` renders all game strings exclusively via text nodes (`textContent`) — never `innerHTML`.
* **CIG Acceptable Use:** Strictly read-only telemetry consumer (does not invoke `TriggerGameAction` or automate gameplay).

---

## File Map

* [`Cargo.toml`](Cargo.toml) & [`build.rs`](build.rs) — Crate dependencies and vendored `protoc` build script
* [`proto/sc/game/telemetry/v1/api.proto`](proto/sc/game/telemetry/v1/api.proto) & [`types.proto`](proto/sc/game/telemetry/v1/types.proto) — Official CIG Star Citizen 5.0.0 Protobuf schemas
* [`src/main.rs`](src/main.rs) — CLI entrypoint, runtime startup, tray + server + telemetry orchestration, graceful shutdown
* [`src/config.rs`](src/config.rs) — CLI args, env vars, and `%APPDATA%\FleetDock\companion.toml` persistence
* [`src/proto.rs`](src/proto.rs) — Generated Tonic/Prost module wrapper (`sc.game.telemetry.v1`)
* [`src/state.rs`](src/state.rs) — Shared state, live broadcast channel, mission queue deduplication, SC location extractor
* [`src/telemetry.rs`](src/telemetry.rs) — Native gRPC `TelemetryStream` client (with auth/backoff handling) + `--demo` simulator
* [`src/server.rs`](src/server.rs) — Loopback-only Axum HTTP/WebSocket server & embedded Xeneon dashboard
* [`src/tray.rs`](src/tray.rs) — Windows System Tray icon & menu (procedural FleetDock RGBA icon + Win32 message loop)
* [`ui/xeneon.html`](ui/xeneon.html) — Self-contained 2560×720 Corsair Xeneon Edge dashboard & local Setup modal

---

## Troubleshooting

* **`AUTH NEEDED` / `UNAUTHENTICATED`:** The passphrase was missing, mistyped, or regenerated in Star Citizen. Per CIG's spec, the app pauses retries until you save the new passphrase in **Setup** (`http://127.0.0.1:41942/xeneon`).
* **`WAITING FOR GAME`:** Ensure Star Citizen 5.0+ is running and **Game Telemetry** is set to **Yes** in **Options → Comms, FOIP, VR & Head Tracking** (listening on `127.0.0.1:2942`).
* **`Access is denied` when running `cargo build`:** Close the currently running `fleetdock-companion.exe` (via the Windows System Tray → **Quit FleetDock Live**) before overwriting the same `.exe`.
* **Updating for future Star Citizen SDK releases:** Replace `companion/proto/sc/game/telemetry/v1/api.proto` and `types.proto` with the new files from `cig-oss/starcitizen-sdk` and run `cargo build --release`.

---

## Licensing & Attribution

The `.proto` files in [`proto/sc/game/telemetry/v1/`](proto/sc/game/telemetry/v1/) are sourced from Cloud Imperium Games' `cig-oss/starcitizen-sdk` repository and remain governed by the **Star Citizen Developer Terms and Licence** included in [`proto/LICENSE-CIG-SDK.txt`](proto/LICENSE-CIG-SDK.txt) (for free, non-commercial Star Citizen projects).
