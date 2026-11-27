# Hangar Ledger — Star Citizen Insurance Tracker

A clean, modern React app for tracking your insured Star Citizen ship loadouts, seeing what's **Stock** vs. **Upgraded**, planning in-game upgrades with live shop prices, and auto-checking off your shopping list when you re-insure.

## Features

- **Screenshot OCR Import (`Ctrl+V`, Drag & Drop, or Browse):** Glare- and bezel-proof local OCR (`tesseract.js`) plus optional **Gemini 2.5 Flash AI Vision** for dusty/shadowed terminals.
- **Live Star Citizen Wiki Integration:** Pulls official stock loadouts (including nested turrets and attached sub-vessels like the Drake Command Module) and live component prices/shop locations directly from `api.star-citizen.wiki`.
- **In-Game Upgrade Planner & Auto-Updating Shopping List:** Plan upgrades on any slot, view prices and stations grouped **By Station** or **By Ship**, and automatically check items off when you re-insure.
- **Unique Clean URLs:** Every ship gets its own URL (`/ship/prospector`, `/ship/reclaimer`, `/ship/reclaimer-2`, `/shopping-list`).
- **Light & Dark Mode + Local JSON Backup:** Zero-flash theme toggle and clean local storage ready for Supabase later.

## Local Development

```bash
npm install
npm run dev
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
