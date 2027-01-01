# FleetDock Companion — Star Citizen 5.0 Telemetry Bridge & Xeneon Edge Cockpit

A lightweight, single-binary Rust desktop companion (`fleetdock-companion.exe`, ~5.2 MB) that reads live telemetry from **Star Citizen 5.0+** over local gRPC (`127.0.0.1:2942`), serves a touch-friendly **2560×720 Corsair Xeneon Edge** cockpit dashboard, and pushes **major-event-only** updates to the **FleetDock** website (`/live`).

---

## Architecture Overview

```text
Star Citizen 5.0+ Client
  │  Native gRPC (HTTP/2 + Protobuf, unencrypted)
  │  127.0.0.1:2942  |  metadata: authorization: Bearer <passphrase>
  ▼
fleetdock-companion.exe (Rust · Tokio · Tonic · Axum · Windows Tray)
  │  Binds strictly to 127.0.0.1:41942 (no external network / cloud traffic)
  │
  ├──► http://127.0.0.1:41942/xeneon  +  ws://127.0.0.1:41942/ws?mode=cockpit
  │      • Embedded 2560×720 Corsair Xeneon Edge touchscreen cockpit
  │      • Smooth ~5 Hz flight, shield, fuel, and Quantum Travel gauges
  │      • Works in Corsair iCUE Web URL / iFrame widgets or a borderless window
  │
  └──► ws://127.0.0.1:41942/ws?mode=events  (default on /ws)
         • Connects to FleetDock Web App (/live, /live?tab=optimizer, /live?tab=setup)
         • Strictly event-driven: pushes ONLY on major events (0 bytes/sec while idle)
         • Enriches live contracts with FleetDock's Data.p4k catalog (payouts, rep,
           hauling SCU, hunted/unowned blueprint drops) & planetary route optimizer
```

### Why a Local Companion App Is Needed
* Star Citizen 5.0's Telemetry API speaks native **unencrypted gRPC over HTTP/2**, without WebSockets, gRPC-Web, TLS, or CORS headers. Web browsers cannot connect to it directly.
* Star Citizen's telemetry server supports **multiple simultaneous local clients**, so `fleetdock-companion.exe` runs right alongside your existing Corsair Xeneon, Stream Deck, GameGlass, or MFD apps without conflict.

---

## Star Citizen 5.0 Telemetry Behavior & Mission Queue Workflow

In the official `sc.game.telemetry.v1` SDK (v5.0.0):
* `ActorState.tracked_contract` exposes **only the single contract currently tracked on your HUD** — Star Citizen does not yet stream an array of all accepted contracts or full multi-stop sub-objectives.
* `ContractDetails` is sent once per `revision` (the companion caches the latest details per revision as required by CIG's spec) and provides:
  * `contract_id` (stable contract definition ID across accepts — matched against FleetDock's `public/data/missions.json`)
  * `title` and `giver_name`
  * `current_objective.text` (top-priority visible HUD objective)
  * `objectives_completed` / `objectives_total`
  * `ends_at_unix_ms` (deadline timestamp, if timed)
* **Click-to-Queue Workflow:** Whenever you click **Track** on a contract in mobiGlas, the companion automatically captures and deduplicates it into your **Active Session Mission Queue**, extracts destination keywords (Stanton, Pyro, and Nyx planets, moons, stations, and landing zones), and syncs the queue bidirectionally between your Xeneon Edge touchscreen and FleetDock `/live`. Cycling **Track** once across your accepted contracts loads all of them into the Route Optimizer.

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

Demo mode streams a simulated **Crusader C1 Spirit** flying around Stanton with 4 real FleetDock catalog contract IDs (Covalex Hauling, Adagio Salvage, and Bounty Hunters Guild contracts with blueprint drops) so you can test the Xeneon dashboard and FleetDock `/live?tab=optimizer` right away.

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

### 4. Connect the Companion App

1. Run `fleetdock-companion.exe`. It starts quietly in your **Windows System Tray** (right-click the FleetDock tray icon to open the Xeneon Dashboard, open FleetDock `/live`, toggle Demo Mode, or Quit).
2. Open `http://127.0.0.1:41942/xeneon`, click **Setup** (top-right), paste your Star Citizen passphrase, uncheck **Demo Telemetry Simulator**, and click **Save & Reconnect**.
3. Your passphrase is saved locally in `%APPDATA%\FleetDock\companion.toml` and is **never** exposed over `/api/state`, WebSockets, or sent to FleetDock/Firebase.

---

## Corsair Xeneon Edge (2560×720) Setup

The built-in dashboard at `http://127.0.0.1:41942/xeneon` is designed specifically for the Xeneon Edge's **2560×720 (32:9)** touchscreen (and adapts cleanly to narrower iCUE panes or standard monitors):

* **Left Column:** Active Tracked Contract (title, giver/location badges, high-contrast HUD objective box, progress bar, live countdown clock, touch buttons for Complete / Pin / Dismiss).
* **Center Column:** Active Mission Queue sorted by **Near Me** (proximity to live `ActorLocation`), **Deadline**, or **Recent**, with 1-tap `✓` / `×` controls.
* **Right Column:** Ship & Pilot Telemetry (active ship, Master Mode, speed, Hull / Shield / H2 / QT gauges, live Quantum Travel destination & ETA, aUEC balance + session profit delta, HP / O2 / Food / H2O vitals).

### Two Display Methods
1. **Corsair iCUE Widget (recommended):** In Corsair iCUE, add a **Web URL** or **iFrame** widget to your Xeneon Edge layout and set the URL to:
   ```text
   http://127.0.0.1:41942/xeneon
   ```
   *(Because this is served from localhost rather than `fleetdock.space`, it is never blocked by `X-Frame-Options: DENY` or `frame-ancestors 'none'`.)*
2. **Secondary Monitor Borderless Window:** Launch Chrome or Edge directly in app mode on your Xeneon display and press `F11`:
   ```powershell
   msedge --app=http://127.0.0.1:41942/xeneon
   ```

---

## Connecting to FleetDock (`/live`)

Open **Live** in FleetDock's top navigation bar (or jump directly to any bookmarkable tab):
* `/live` — **Mission Tracker:** Live HUD tracked contract hero card + Active Mission Queue enriched with FleetDock catalog payouts, rep rewards, hauling SCU, hunted/unowned blueprint drop buttons, and clickable Mission Intel links.
* `/live?tab=optimizer` — **Route Optimizer:** Groups your active contracts by planetary sector (`Hurston Sector`, `Crusader Sector`, `ArcCorp Sector`, `microTech Sector`, `Pyro Core`, `Nyx / Levski`) ordered from your live `ActorLocation`, with per-stop totals for aUEC, rep, SCU, and earliest deadline.
* `/live?tab=setup` — **Companion & Xeneon Setup:** Port setting, Auto-Connect toggle, copyable iCUE widget URL, and quickstart commands.

### Production (`https://fleetdock.space/live`) Notes
* **Deploy first:** Run `npm run build` and `firebase deploy --only hosting` so `fleetdock.space` serves both the `/live` route and the updated CSP in [`firebase.json`](../firebase.json).
* **Same-PC requirement:** Because the bridge runs on `127.0.0.1:41942`, `https://fleetdock.space/live` works in **Chrome, Edge, or Firefox** on the same gaming PC running `fleetdock-companion.exe`. (Safari blocks `ws://127.0.0.1` from HTTPS pages.)
* **One-time browser prompt:** Chrome/Edge may ask *"Allow `fleetdock.space` to look for and connect to devices on your local network?"* — click **Allow**.
* **Keep default port `41942`:** `firebase.json`'s `connect-src` CSP explicitly pins `ws://127.0.0.1:41942` and `http://127.0.0.1:41942`.

---

## Event-Driven Sync & Bandwidth Profile

The companion splits WebSocket subscribers into two channels so the website never receives 20 Hz frame spam:

| Channel | URL | Consumer | Update Rate |
|---|---|---|---|
| **Major Events (default)** | `ws://127.0.0.1:41942/ws` or `/ws?mode=events` | FleetDock `/live` | **0 bytes/sec while idle**; 1 JSON push (~1.5–4 KB) only on major events (~150–600 KB/hr locally) |
| **Local Cockpit** | `ws://127.0.0.1:41942/ws?mode=cockpit` | Xeneon Edge `/xeneon` | Major events + throttled ~5 Hz (~10 KB/sec) locally for smooth gauges |

**What triggers a Major Event (`major_event_seq` increments):**
* Contract added to queue, tracked contract switched, or contract revision/objective/progress/deadline updated
* Any mission queue action (Complete, Reactivate, Pin, Dismiss, Clear, Sort)
* `ActorLocation` changed (hierarchy, jurisdiction, armistice zone)
* `uec_balance` changed
* Vehicle changed, Master Mode changed, landing gear / landed state changed, or Quantum Travel state/destination changed
* Pilot handle, CrimeStat, locomotion, seat, or coarse `GameState` changed
* Connection status or companion settings changed

**What does NOT trigger a website update:** 20 Hz `frame_sequence` ticks, speed/altitude/heading changes, fuel/shield/hull/vitals micro-drifts, QT spool/ETA countdown ticks, or FPS/ping debug stats. Mission countdown timers on FleetDock tick smoothly 100% locally in the browser using `ends_at_unix_ms`.

**External / Firebase Traffic:** Currently **0 bytes** (zero Firestore reads/writes and zero internet traffic).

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
| `--demo` | — | `false` | Start with simulated Stanton flight & 4 catalog contracts |
| `--open` | — | `false` | Open `http://127.0.0.1:<port>/xeneon` in browser on startup |
| `--no-tray` | — | `false` | Disable Windows System Tray icon (headless CLI mode) |
| `--fleetdock-url <URL>` | `FLEETDOCK_LIVE_URL` | `https://fleetdock.space/live` | Target URL opened by the tray menu item |

**Persisted Config Path (Windows):** `%APPDATA%\FleetDock\companion.toml`
```toml
telemetry_addr = "http://127.0.0.1:2942"
passphrase = "YourPassphraseHere"
web_port = 41942
fleetdock_url = "https://fleetdock.space/live"
```

---

## Local HTTP & WebSocket API Reference

All endpoints bind strictly to `127.0.0.1:<port>` and enforce an explicit `Origin` allowlist.

| Endpoint | Method | Origin Policy | Purpose |
|---|---|---|---|
| `/` and `/xeneon` | `GET` | Any loopback | Serves the embedded 2560×720 Xeneon Edge HTML/CSS/JS dashboard |
| `/api/state` | `GET` | Allowlisted origins | Returns latest `TelemetrySnapshot` JSON (`schema_version: 1`, never includes passphrase) |
| `/api/missions/action` | `POST` | Allowlisted origins | Applies a `ClientCommand` JSON action and returns the updated snapshot |
| `/api/config` | `POST` | **Loopback only** (`127.0.0.1` / `localhost`) | Updates `passphrase`, `telemetry_addr`, or `demo_mode` and persists to `companion.toml` |
| `/ws` | `GET` (WS) | Allowlisted origins | Streams snapshots (`?mode=events` default, `?mode=cockpit` for ~5 Hz gauges) and accepts `ClientCommand` frames |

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

## Security & Privacy Design

* **Loopback-only listener:** Axum binds explicitly to `127.0.0.1:<port>` — not exposed to LAN or the internet.
* **Explicit Origin allowlist:** Rejects (`403 Forbidden`) requests from unknown web origins. Allowed origins: `http(s)://127.0.0.1:*`, `http(s)://localhost:*`, `https://fleetdock.space`, `https://www.fleetdock.space`, `https://sc-inventory-813a1.web.app`, `https://sc-inventory-813a1.firebaseapp.com`, and `https://zoomphoto.github.io`.
* **Passphrase isolation:** `POST /api/config` rejects any non-loopback `Origin` (`403 Forbidden`), and `TelemetrySnapshot` exposes only `has_passphrase: bool` — never the passphrase string.
* **Defensive client validation:** FleetDock's [`src/services/telemetryBridge.ts`](../src/services/telemetryBridge.ts) restricts WebSocket targets strictly to `ws://127.0.0.1:<port>` and validates every incoming JSON field/length before updating React state.
* **No XSS sinks:** Both `xeneon.html` and `LiveTelemetryView.tsx` render all telemetry strings safely via text nodes (`textContent` / JSX text) — never `innerHTML` or `dangerouslySetInnerHTML`.
* **CIG Acceptable Use:** Strictly read-only telemetry consumer (does not invoke `TriggerGameAction` or automate gameplay).

---

## File Map

### Rust Companion (`companion/`)
* [`Cargo.toml`](Cargo.toml) & [`build.rs`](build.rs) — Crate dependencies and vendored `protoc` build script
* [`proto/sc/game/telemetry/v1/api.proto`](proto/sc/game/telemetry/v1/api.proto) & [`types.proto`](proto/sc/game/telemetry/v1/types.proto) — Official CIG Star Citizen 5.0.0 Protobuf schemas
* [`src/main.rs`](src/main.rs) — CLI entrypoint, runtime startup, tray + server + telemetry orchestration, graceful shutdown
* [`src/config.rs`](src/config.rs) — CLI args, env vars, and `%APPDATA%\FleetDock\companion.toml` persistence
* [`src/proto.rs`](src/proto.rs) — Generated Tonic/Prost module wrapper (`sc.game.telemetry.v1`)
* [`src/state.rs`](src/state.rs) — Shared state, `major_tx` / `cockpit_tx` channels, mission queue deduplication, SC location extractor
* [`src/telemetry.rs`](src/telemetry.rs) — Native gRPC `TelemetryStream` client (with auth/backoff handling) + `--demo` simulator
* [`src/server.rs`](src/server.rs) — Axum HTTP/WebSocket server, Origin/loopback enforcement, embedded Xeneon dashboard
* [`src/tray.rs`](src/tray.rs) — Windows System Tray icon & menu (procedural FleetDock RGBA icon + Win32 message loop)
* [`ui/xeneon.html`](ui/xeneon.html) — Self-contained 2560×720 Corsair Xeneon Edge dashboard & local Setup modal

### FleetDock Web Integration (`src/` & `firebase.json`)
* [`src/services/router.ts`](../src/services/router.ts) — Bookmarkable `/live` route (`?tab=tracker|optimizer|setup`)
* [`src/services/telemetryBridge.ts`](../src/services/telemetryBridge.ts) — Loopback WebSocket hook (`useTelemetryBridge`) & defensive JSON schema validator
* [`src/services/missionOptimizer.ts`](../src/services/missionOptimizer.ts) — Catalog matcher (`missions.json` + `blueprints.json`) & planetary sector route planner
* [`src/components/LiveTelemetryView.tsx`](../src/components/LiveTelemetryView.tsx) — Live Mission Tracker, Route Optimizer, and Companion/Xeneon Setup UI
* [`src/App.tsx`](../src/App.tsx) — Top navigation **Live** tab and progression-dataset wiring
* [`firebase.json`](../firebase.json) — CSP `connect-src` allowlist for `ws://127.0.0.1:41942` / `http://127.0.0.1:41942`

---

## Troubleshooting

* **`AUTH NEEDED` / `UNAUTHENTICATED`:** The passphrase was missing, mistyped, or regenerated in Star Citizen. Per CIG's spec, the companion pauses retries until you save the new passphrase in the local Setup modal (`http://127.0.0.1:41942/xeneon`).
* **`WAITING FOR GAME`:** Ensure Star Citizen 5.0+ is running and **Game Telemetry** is set to **Yes** in **Options → Comms, FOIP, VR & Head Tracking** (listening on `127.0.0.1:2942`).
* **`Access is denied` when running `cargo build`:** Close the currently running `fleetdock-companion.exe` (via the Windows System Tray → **Quit FleetDock Companion**) before overwriting the same `.exe`.
* **`https://fleetdock.space/live` stays offline while `localhost:5173/live` works:** Confirm the latest build and `firebase.json` headers are deployed (`npm run deploy:firebase`), keep port `41942`, use Chrome/Edge/Firefox on the same PC, and accept the browser's Local Network Access prompt.
* **Updating for future Star Citizen SDK releases:** Replace `companion/proto/sc/game/telemetry/v1/api.proto` and `types.proto` with the new files from `cig-oss/starcitizen-sdk` and run `cargo build --release`.

---

## Licensing & Attribution

The `.proto` files in [`proto/sc/game/telemetry/v1/`](proto/sc/game/telemetry/v1/) are sourced from Cloud Imperium Games' `cig-oss/starcitizen-sdk` repository and remain governed by the **Star Citizen Developer Terms and Licence** included in [`proto/LICENSE-CIG-SDK.txt`](proto/LICENSE-CIG-SDK.txt) (for free, non-commercial Star Citizen projects).
