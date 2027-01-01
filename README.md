# Hangar Ledger — Star Citizen Insurance Tracker

A clean, modern React app for tracking your insured Star Citizen ship loadouts, syncing pledged ships from your RSI Hangar, storing your fleet & screenshots in Firebase, seeing what's **Stock** vs. **Upgraded**, planning in-game upgrades with live shop prices, and auto-checking off your shopping list when you re-insure.

## Features

- **Live Telemetry Companion & Corsair Xeneon Edge (`companion/` + `/live`):** Lightweight Rust desktop companion app (`fleetdock-companion.exe`, ~5 MB) that connects natively to Star Citizen 5.0's local gRPC Telemetry API (`127.0.0.1:2942`), serves a touch-friendly **2560×720 Corsair Xeneon Edge** cockpit dashboard (`http://127.0.0.1:41942/xeneon`), and streams **major-event-only** updates over a local WebSocket to FleetDock's `/live` Mission Tracker & Route Optimizer (matching live contracts to FleetDock's catalog for payouts, rep, hauling SCU, and hunted blueprint drops).
- **RSI Hangar Connect (`extension/`):** Companion Chrome Extension (Manifest V3) that uses your already-logged-in `robertsspaceindustries.com` session to paginate `/en/account/pledges?page=1..N` on button press, mark matching fleet ships as **Pledged** (with pledge title & insurance), and let you review & add missing pledged ships.
- **Firebase Cloud Sync (Auth + Firestore + Storage):** Sign in with Google or Email/Password to keep your ships, RSI pledge tags, shopping list, and loadout screenshots synced online across devices.
- **Screenshot OCR Import (`Ctrl+V`, Drag & Drop, or Browse):** Glare- and bezel-proof local OCR (`tesseract.js`) plus optional **Gemini Flash AI Vision** for dusty/shadowed terminals, and batch ASOP Fleet Manager imports.
- **Local Star Citizen `Data.p4k` Game Data + Live UEX & Wiki APIs:** Extracts ships, stock loadouts (including nested turrets and attached sub-vessels like the Drake Command Module), hardpoint compatibility, and 5.0 component stats straight from your local `Data.p4k` into server-hosted `public/data/*.json`, while pulling live in-game shop prices/locations from **UEX Corp API v2** and ship/item thumbnail images from `api.star-citizen.wiki`.
- **In-Game Upgrade Planner & Auto-Updating Shopping List:** Plan upgrades on any slot, view prices and stations grouped **By Station** or **By Ship**, and automatically check items off when you re-insure.
- **Unique Clean URLs:** Every page and detail view has a bookmarkable URL (`/ship/prospector`, `/missions/<slug>`, `/blueprints/<slug>`, `/mining/<slug>`, `/live`, `/live?tab=optimizer`, `/live?tab=setup`, `/shopping-list`).
- **Light & Dark Mode + Local JSON Backup:** Zero-flash theme toggle, local cache fallback, and portable JSON export/import.

## Local Development

```bash
npm install
npm run dev
```

## Updating Game Data After a Star Citizen Patch (Dev Box)

All FleetDock game datasets — ships, stock loadouts, hardpoint compatibility, components + live UEX prices, factions, missions, **Unlock Path rep grind plans**, crafting blueprints, and mining/harvestable guides — are generated dynamically from `public/data/*.json`. When CIG releases a new LIVE, HOTFIX, or PTU patch, run the one-command patch updater from this Windows dev box:

```powershell
# 1. Full LIVE patch update (unpacks Data.p4k, merges live UEX prices, prints patch diff, runs lint + build):
.\update-patch.ps1
# or via npm:
npm run patch:update

# 2. Extract from PTU or HOTFIX instead of LIVE:
.\update-patch.ps1 -Channel PTU
.\update-patch.ps1 -Channel HOTFIX

# 3. Custom Star Citizen install path (folder or direct Data.p4k path):
.\update-patch.ps1 -ScDir "D:\Games\StarCitizen\LIVE"

# 4. Full patch update + immediate Firebase Hosting deploy:
.\update-patch.ps1 -DeployFirebase
# or via npm:
npm run patch:update:deploy

# 5. Full patch update + commit & push to GitHub:
.\update-patch.ps1 -Publish
# (auto-generates commit message from build_manifest.id, or pass -Message "...")

# 6. Fast UEX shop-price & transform refresh without re-unpacking Data.p4k (~4s):
.\update-patch.ps1 -SkipUnpack

# 7. Offline extraction (skip UEX API fetch) or skip lint/build check:
.\update-patch.ps1 -NoUex
.\update-patch.ps1 -SkipBuild
```

### What `update-patch.ps1` Regenerates

On a full run, the pipeline clears stale `.sc-extract/raw` & `.sc-extract/dcb` caches, auto-downloads StarBreaker CLI into `.sc-extract/bin/` if missing, unpacks the new `Data.p4k`, merges live **UEX Corp API v2** prices, and rewrites all 9 files in `public/data/`:

| File | Contents |
|---|---|
| `public/data/manifest.json` | Patch version (`build_manifest.id`), extraction timestamp, UEX sync timestamp, and dataset counts (clients auto-invalidate stale caches when this changes) |
| `public/data/vehicles.json` | Playable ships & ground vehicles |
| `public/data/stock-profiles.json` | Stock loadouts, nested turrets, and attached sub-vessels |
| `public/data/compatibility.json` | Per-ship hardpoint slot types & sizes |
| `public/data/components.json` | All ship component categories, stats, craftability, and UEX shop prices |
| `public/data/factions.json` | Factions, guilds, reputation scopes, and ordered rank thresholds |
| `public/data/missions.json` | Contracts, career boards, rep rewards, rank gates, hauling SCU, and blueprint pools (powers Missions & the Unlock Path rep grinder automatically) |
| `public/data/blueprints.json` | Crafting recipes, quality bands/modifiers, and linked mission sources |
| `public/data/mining.json` | Stanton, Pyro & Nyx mining/harvestable locations, probabilities, and quality ranges |

After verifying the printed Patch Delta Summary, ship the updated `public/data/*.json` files with `.\deploy-firebase.ps1` (Firebase Hosting) and/or `.\publish.ps1 "Update game data for <version>"` (GitHub). Connected browsers automatically detect the updated `manifest.json` signature and refresh their local caches on next visit.

## Live Telemetry Companion & Corsair Xeneon Edge (`companion/`)

Because Star Citizen 5.0's [Telemetry API](https://developers.robertsspaceindustries.com/sc/sdk/5.0.0/telemetry/) runs an unencrypted native **gRPC (HTTP/2 + Protobuf)** server on `127.0.0.1:2942`, browsers cannot connect to it directly. The standalone Rust desktop companion in [`companion/`](companion/README.md) bridges the game to both your **Corsair Xeneon Edge (2560×720)** and **FleetDock (`/live`)** with zero internet/Firebase telemetry traffic:

```powershell
# 1. Build the standalone Windows executable (~5 MB, no external protoc needed):
cd companion
cargo build --release

# 2. Preview immediately without Star Citizen running (Demo Simulator):
.\target\release\fleetdock-companion.exe --demo --open

# 3. Run live against Star Citizen 5.0+ (System Tray + local server on 127.0.0.1:41942):
.\target\release\fleetdock-companion.exe
```

- **Corsair Xeneon Edge:** Point a Corsair iCUE **Web URL / iFrame** widget (or a fullscreen browser window on your Xeneon screen) to `http://127.0.0.1:41942/xeneon`.
- **FleetDock Website (`/live`):** Open `http://localhost:5173/live` (or `https://fleetdock.space/live` once deployed) to see live contract matching, blueprint drop alerts, and sector-grouped route optimization (`/live?tab=optimizer`).
- **Event-Driven Website Sync:** FleetDock connects to `/ws?mode=events` and only receives pushes when a **major event** happens (contract added/switched/updated, mission action, location change, aUEC change, ship/quantum state change) — never 20 Hz frame spam — while the local Xeneon cockpit uses `/ws?mode=cockpit` (~5 Hz) for smooth flight gauges.
- **Full Documentation:** See [`companion/README.md`](companion/README.md) for CLI flags, `user.cfg` setup, SC 5.0 contract limitations, HTTP/WebSocket API reference, security boundaries, and troubleshooting.

## RSI Hangar Connect (Companion Chrome Extension)

Browsers block websites from reading authenticated `robertsspaceindustries.com` pages directly due to CORS. The companion extension in `extension/` bridges your live Chrome RSI session to Hangar Ledger without ever touching your RSI password:

1. Open `chrome://extensions` in Chrome (or Edge/Brave) and turn on **Developer mode**.
2. Click **Load unpacked** and select the `extension` folder inside this repository.
3. Make sure you are signed into [RSI My Hangar](https://robertsspaceindustries.com/en/account/pledges) in the same Chrome profile.
4. Open Hangar Ledger (locally or on GitHub Pages) and click **RSI Hangar** in the top navigation bar, then click **Pull & Paginate RSI Hangar**.

## Firebase Setup (Cloud Data & Screenshots)

1. Open the [Firebase Console](https://console.firebase.google.com/) and select your project (or create one).
2. Add a **Web App** in **Project Settings → Your apps** and copy the Firebase config values.
3. Enable these Firebase services:
   - **Authentication → Sign-in method:** Enable **Google** and **Email/Password**.
   - **Authentication → Settings → Authorized domains:** Add your GitHub Pages domain (e.g. `<your-username>.github.io`). `localhost` is authorized by default.
   - **Firestore Database:** Create a database and paste the rules from `firebase/firestore.rules`.
   - **Storage:** Enable Firebase Storage and paste the rules from `firebase/storage.rules`.
4. **For local development:** Copy `.env.example` to `.env.local` and fill in the `VITE_FIREBASE_*` values.
5. **For GitHub Pages deployment:** In your GitHub repo, go to **Settings → Secrets and variables → Actions** and add the 6 `VITE_FIREBASE_*` keys from `.env.example` (as Repository Variables or Secrets).

## Deploying to Firebase Hosting (Recommended)

Firebase Hosting is included with your Firebase project and serves the app at `https://<project-id>.web.app` with native SPA routing and built-in Firebase Auth domain support.

```powershell
# First-time login to Firebase CLI (opens browser once):
npx firebase-tools login

# Lint, build with root path (/), and deploy Hosting:
.\deploy-firebase.ps1
# or:
npm run deploy:firebase

# Deploy Hosting + Firestore rules + Storage rules together:
.\deploy-firebase.ps1 -All
# or:
npm run deploy:firebase:all

# Test lint + Firebase build without deploying:
.\deploy-firebase.ps1 -BuildOnly
```

## Packaging & Deploying to GitHub Pages

### One-Command Publish (PowerShell or npm)

```powershell
# Test lint + production build without committing/pushing:
npm run package

# Lint, build, commit, and push to GitHub (triggers GitHub Pages automatically):
.\publish.ps1 "Your commit message"
# or:
npm run deploy -- "Your commit message"
```

### First-Time GitHub Setup
1. Create an empty repository on GitHub (e.g. `StarCitizen_Insurance_Tracker`).
2. Run `.\publish.ps1 "Initial release" -Remote "https://github.com/<your-username>/StarCitizen_Insurance_Tracker.git"` (or just run `.\publish.ps1` and paste the URL when prompted).
3. In your GitHub repo, go to **Settings → Pages → Source** and choose **GitHub Actions**.

Every future `.\publish.ps1 "Your update"` will lint, build, commit, push to `main`, and automatically update your live `https://<your-username>.github.io/<repo>/` site!
