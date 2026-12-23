# Hangar Ledger — Star Citizen Insurance Tracker

A clean, modern React app for tracking your insured Star Citizen ship loadouts, syncing pledged ships from your RSI Hangar, storing your fleet & screenshots in Firebase, seeing what's **Stock** vs. **Upgraded**, planning in-game upgrades with live shop prices, and auto-checking off your shopping list when you re-insure.

## Features

- **RSI Hangar Connect (`extension/`):** Companion Chrome Extension (Manifest V3) that uses your already-logged-in `robertsspaceindustries.com` session to paginate `/en/account/pledges?page=1..N` on button press, mark matching fleet ships as **Pledged** (with pledge title & insurance), and let you review & add missing pledged ships.
- **Firebase Cloud Sync (Auth + Firestore + Storage):** Sign in with Google or Email/Password to keep your ships, RSI pledge tags, shopping list, and loadout screenshots synced online across devices.
- **Screenshot OCR Import (`Ctrl+V`, Drag & Drop, or Browse):** Glare- and bezel-proof local OCR (`tesseract.js`) plus optional **Gemini 2.5 Flash AI Vision** for dusty/shadowed terminals, and batch ASOP Fleet Manager imports.
- **Local Star Citizen `Data.p4k` Game Data + Live UEX & Wiki APIs:** Extracts ships, stock loadouts (including nested turrets and attached sub-vessels like the Drake Command Module), hardpoint compatibility, and 5.0 component stats straight from your local `Data.p4k` into server-hosted `public/data/*.json`, while pulling live in-game shop prices/locations from **UEX Corp API v2** and ship/item thumbnail images from `api.star-citizen.wiki`.
- **In-Game Upgrade Planner & Auto-Updating Shopping List:** Plan upgrades on any slot, view prices and stations grouped **By Station** or **By Ship**, and automatically check items off when you re-insure.
- **Unique Clean URLs:** Every ship gets its own URL (`/ship/prospector`, `/ship/reclaimer`, `/ship/reclaimer-2`, `/shopping-list`).
- **Light & Dark Mode + Local JSON Backup:** Zero-flash theme toggle, local cache fallback, and portable JSON export/import.

## Local Development

```bash
npm install
npm run dev
```

## Updating Game Data from Your Local `Data.p4k`

When CIG releases a new Star Citizen LIVE or PTU patch, regenerate the server-hosted JSON files in `public/data/` directly from your local game install (automatically downloads StarBreaker CLI into `.sc-extract/` and merges live UEX Corp API v2 shop prices):

```powershell
# Full extraction from C:\Program Files\Roberts Space Industries\StarCitizen\LIVE\Data.p4k
npm run extract:gamedata

# Optional: extract from PTU/Hotfix instead
node scripts/extract-gamedata.mjs --sc-dir "C:\Program Files\Roberts Space Industries\StarCitizen\PTU"

# Refresh only UEX shop prices without re-unpacking Data.p4k (~4s)
node scripts/extract-gamedata.mjs --skip-unpack
```

Then deploy with `npm run deploy:firebase` (or `npm run deploy` for GitHub Pages) to ship the updated `dist/data/*.json` files to the server — clients automatically detect the new `manifest.json` and refresh stale caches on their next visit.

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
