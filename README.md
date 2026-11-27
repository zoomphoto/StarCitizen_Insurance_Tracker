# Hangar Ledger — Star Citizen Insurance Tracker

A clean, modern React app for tracking your insured Star Citizen ship loadouts and instantly seeing which components are **Stock** vs **Upgraded**.

## Features

- **Screenshot OCR Import (`Ctrl+V`, Drag & Drop, or Browse):** Automatically detects the Star Citizen *Loadout Estimate* modal, extracts the ship name, replacement fee, and component table locally in your browser using `tesseract.js`, and lets you review/adjust before saving.
- **Live Star Citizen Wiki Integration:** Pulls official stock loadouts (including nested turrets and attached sub-vessels like the Drake Command Module) directly from `https://api.star-citizen.wiki/api/vehicles` and caches them locally.
- **Instant Stock vs. Upgraded Diffing:** Highlights swapped components, shows which factory stock part each upgrade replaced, handles partial weapon swaps (e.g. `2 Stock · 2 Upgraded`), and flags newly added mining modules and liveries.
- **Local-First Storage + JSON Backup:** Runs completely locally with `localStorage` and one-click JSON export/import — architected cleanly behind `src/services/storage.ts` so adding Supabase + Auth later is straightforward.
- **GitHub Pages Ready:** Configured with `base: './'` and includes `.github/workflows/deploy.yml` for one-click GitHub Pages hosting.

## Local Development

```bash
npm install
npm run dev
```

## Build for Production / GitHub Pages

```bash
npm run build
```

To host on GitHub Pages, push this repo to GitHub and enable **Settings → Pages → Source: GitHub Actions**.
