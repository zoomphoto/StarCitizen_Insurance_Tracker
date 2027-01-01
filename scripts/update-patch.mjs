#!/usr/bin/env node
/**
 * FleetDock — Full Star Citizen Patch Update Orchestrator
 *
 * One-command dev-box pipeline when CIG ships a new LIVE / PTU / HOTFIX patch:
 *   1. Locates your local Star Citizen `Data.p4k` and reads `build_manifest.id`
 *   2. Snapshots the previous `public/data/manifest.json` for a clean before/after diff
 *   3. Runs `scripts/extract-gamedata.mjs` to rebuild all 9 datasets in `public/data/`:
 *        manifest.json, vehicles.json, compatibility.json, stock-profiles.json,
 *        components.json (+ live UEX Corp API v2 prices), factions.json,
 *        missions.json, blueprints.json, and mining.json
 *   4. Prints a before -> after Patch Delta Report
 *   5. Verifies with `npm run lint` and `npm run build` (unless --skip-build)
 *   6. Optionally deploys to Firebase Hosting (--deploy-firebase) and/or commits
 *      & pushes via GitHub publish (--publish)
 *
 * Usage:
 *   node scripts/update-patch.mjs
 *   node scripts/update-patch.mjs --channel PTU
 *   node scripts/update-patch.mjs --sc-dir "D:\StarCitizen\LIVE"
 *   node scripts/update-patch.mjs --skip-unpack
 *   node scripts/update-patch.mjs --deploy-firebase
 *   node scripts/update-patch.mjs --publish --message "Update game data for 5.0.1 LIVE"
 */

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

const DEFAULT_SC_BASE =
  process.env.SC_INSTALL_BASE || 'C:\\Program Files\\Roberts Space Industries\\StarCitizen';
const MANIFEST_PATH = path.join(ROOT_DIR, 'public', 'data', 'manifest.json');

const args = process.argv.slice(2);

function getArgValue(flag) {
  const idx = args.indexOf(flag);
  if (idx !== -1 && idx + 1 < args.length && !args[idx + 1].startsWith('-')) {
    return args[idx + 1];
  }
  const prefix = `${flag}=`;
  const hit = args.find((a) => a.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : undefined;
}

if (args.includes('--help') || args.includes('-h')) {
  console.log(`
FleetDock — Full Star Citizen Patch Update

Usage:
  npm run patch:update -- [options]
  .\\update-patch.ps1 [options]

Options:
  --channel <name>        Star Citizen channel folder under RSI install base (default: LIVE)
                          Examples: LIVE, PTU, HOTFIX, EPTU, TECH-PREVIEW
  --sc-dir <path>         Explicit path to the game channel folder (or directly to Data.p4k)
  --skip-unpack           Skip unpacking Data.p4k (reuse .sc-extract/ cache; re-runs transforms & UEX)
  --no-uex                Offline mode: skip live UEX Corp API v2 shop price fetch
  --use-uex-cache         Reuse cached UEX API responses in .sc-extract/uex/
  --skip-build            Skip post-extraction \`npm run lint\` and \`npm run build\`
  --deploy-firebase       Deploy Hosting to Firebase after extraction & build
  --deploy-firebase-all   Deploy Hosting + Firestore/Storage rules to Firebase
  --publish               Run scripts/deploy.mjs to lint, build, commit, and push to GitHub
  --message <text>        Custom git commit message (used with --publish)
  -h, --help              Show this help text

Examples:
  .\\update-patch.ps1
  .\\update-patch.ps1 -Channel HOTFIX
  .\\update-patch.ps1 -Channel PTU -DeployFirebase
  .\\update-patch.ps1 -SkipUnpack
  npm run patch:update -- --deploy-firebase
`);
  process.exit(0);
}

const channelArg = getArgValue('--channel') || 'LIVE';
const explicitScDir = getArgValue('--sc-dir') || process.env.SC_INSTALL_DIR;
const skipUnpack = args.includes('--skip-unpack');
const noUex = args.includes('--no-uex');
const useUexCache = args.includes('--use-uex-cache');
const skipBuild = args.includes('--skip-build');
const deployFirebase = args.includes('--deploy-firebase');
const deployFirebaseAll = args.includes('--deploy-firebase-all');
const publishGit = args.includes('--publish');
const customMessage = getArgValue('--message') || getArgValue('-m');

function resolveScDir() {
  let dir = explicitScDir
    ? explicitScDir.trim()
    : path.join(DEFAULT_SC_BASE, channelArg.trim());
  // Allow passing direct path to Data.p4k
  if (dir.toLowerCase().endsWith('data.p4k')) {
    dir = path.dirname(dir);
  }
  return path.resolve(dir);
}

function detectInstalledChannels() {
  if (!fs.existsSync(DEFAULT_SC_BASE)) return [];
  try {
    return fs
      .readdirSync(DEFAULT_SC_BASE, { withFileTypes: true })
      .filter((d) => d.isDirectory() && fs.existsSync(path.join(DEFAULT_SC_BASE, d.name, 'Data.p4k')))
      .map((d) => d.name);
  } catch {
    return [];
  }
}

function readJsonSafe(filePath) {
  if (!fs.existsSync(filePath)) return null;
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

function readIncomingBuildInfo(scDir) {
  const buildManifest = readJsonSafe(path.join(scDir, 'build_manifest.id'));
  if (!buildManifest) return null;
  const d = buildManifest.Data || buildManifest;
  const branch = String(d.Branch || 'unknown');
  const version = String(d.Version || 'unknown');
  const changeNum = String(d.RequestedP4ChangeNum || '');
  const semverMatch = branch.match(/(\d+\.\d+\.\d+)/);
  const shortVer = semverMatch ? semverMatch[1] : version;
  const channel = path.basename(scDir).toUpperCase();
  const gameVersion = changeNum ? `${shortVer}-${channel}.${changeNum}` : `${shortVer}-${channel}`;
  return { gameVersion, version, branch, buildDate: d.BuildDateStamp };
}

function runCommand(cmd, cmdArgs, label) {
  console.log(`\n==> ${label}`);
  const result = spawnSync(cmd, cmdArgs, {
    cwd: ROOT_DIR,
    stdio: 'inherit',
    shell: process.platform === 'win32' && cmd === 'npm',
  });
  if (result.error) {
    console.error(`[patch-update] Failed to run ${cmd}: ${result.error.message}`);
    process.exit(1);
  }
  if (result.status !== 0) {
    console.error(`[patch-update] Step failed with exit code ${result.status ?? 1}.`);
    process.exit(result.status ?? 1);
  }
}

function formatDelta(prevVal, nextVal) {
  if (typeof prevVal !== 'number' || typeof nextVal !== 'number') return '';
  const diff = nextVal - prevVal;
  if (diff === 0) return ' (no change)';
  return diff > 0 ? ` (+${diff})` : ` (${diff})`;
}

function printDeltaSummary(prevManifest, nextManifest) {
  console.log('\n==============================================================');
  console.log('  FleetDock Patch Update Summary');
  console.log('==============================================================');
  const prevVer = prevManifest?.gameVersion || 'none';
  const nextVer = nextManifest?.gameVersion || 'unknown';
  console.log(`  Game Version      : ${prevVer}  ->  ${nextVer}`);
  console.log(
    `  Build Version     : ${prevManifest?.buildVersion || 'none'}  ->  ${nextManifest?.buildVersion || 'unknown'}`,
  );
  console.log(`  UEX Synced At     : ${nextManifest?.uexSyncedAt || 'skipped'}`);

  const rows = [
    ['Vehicles', prevManifest?.counts?.vehicles, nextManifest?.counts?.vehicles],
    ['Vehicles w/ Stock', prevManifest?.counts?.vehiclesWithStock, nextManifest?.counts?.vehiclesWithStock],
    ['Components', prevManifest?.counts?.components, nextManifest?.counts?.components],
    [
      'Components w/ UEX',
      prevManifest?.counts?.componentsWithUexPrices,
      nextManifest?.counts?.componentsWithUexPrices,
    ],
    [
      'Craftable Parts',
      prevManifest?.counts?.craftableComponents,
      nextManifest?.counts?.craftableComponents,
    ],
    ['Factions', prevManifest?.counts?.factions, nextManifest?.counts?.factions],
    ['Missions', prevManifest?.counts?.missions, nextManifest?.counts?.missions],
    ['Blueprints', prevManifest?.counts?.blueprints, nextManifest?.counts?.blueprints],
    [
      'BP w/ Missions',
      prevManifest?.counts?.blueprintsWithMissions,
      nextManifest?.counts?.blueprintsWithMissions,
    ],
    [
      'Mining Locations',
      prevManifest?.counts?.miningLocations,
      nextManifest?.counts?.miningLocations,
    ],
    [
      'Mining Materials',
      prevManifest?.counts?.miningMaterials,
      nextManifest?.counts?.miningMaterials,
    ],
  ];

  console.log('--------------------------------------------------------------');
  for (const [label, prevVal, nextVal] of rows) {
    if (nextVal == null) continue;
    const prevStr = prevVal != null ? String(prevVal).padStart(6) : '   n/a';
    const nextStr = String(nextVal).padStart(6);
    console.log(`  ${label.padEnd(18)}: ${prevStr} -> ${nextStr}${formatDelta(prevVal, nextVal)}`);
  }
  console.log('==============================================================\n');
}

function main() {
  const startedAt = Date.now();
  const scDir = resolveScDir();
  const p4kPath = path.join(scDir, 'Data.p4k');

  if (!skipUnpack && !fs.existsSync(p4kPath)) {
    console.error(`[patch-update] ERROR: Data.p4k not found at:\n  ${p4kPath}`);
    const detected = detectInstalledChannels();
    if (detected.length > 0) {
      console.error(`\nDetected local channels under ${DEFAULT_SC_BASE}:`);
      for (const ch of detected) {
        console.error(`  - ${ch}  (use: .\\update-patch.ps1 -Channel ${ch})`);
      }
    } else {
      console.error(
        `\nPass your install folder explicitly with:\n  .\\update-patch.ps1 -ScDir "D:\\Path\\To\\StarCitizen\\LIVE"`,
      );
    }
    process.exit(1);
  }

  const prevManifest = readJsonSafe(MANIFEST_PATH);
  const incomingBuild = readIncomingBuildInfo(scDir);

  console.log('==============================================================');
  console.log('  FleetDock — Full Local Data.p4k Patch Update');
  console.log('==============================================================');
  console.log(`  Source Folder     : ${scDir}`);
  if (incomingBuild) {
    console.log(`  Detected Patch    : ${incomingBuild.gameVersion} (${incomingBuild.version})`);
  }
  console.log(`  Current App Data  : ${prevManifest?.gameVersion || 'none'}`);
  console.log(
    `  Mode              : ${skipUnpack ? 'Skip Unpack (cached .sc-extract + UEX)' : 'Full Data.p4k Unpack + Transform'}${noUex ? ' [No UEX]' : useUexCache ? ' [Cached UEX]' : ' [+ Live UEX]'}`,
  );

  // Step 1: Run full local Data.p4k extraction pipeline (all 9 JSON datasets)
  const extractArgs = [path.join(ROOT_DIR, 'scripts', 'extract-gamedata.mjs'), '--sc-dir', scDir];
  if (skipUnpack) extractArgs.push('--skip-unpack');
  if (noUex) extractArgs.push('--no-uex');
  if (useUexCache) extractArgs.push('--use-uex-cache');

  runCommand(process.execPath, extractArgs, 'Step 1: Extracting all Star Citizen datasets into public/data/');

  // Step 2: Compare old vs new manifest.json
  const nextManifest = readJsonSafe(MANIFEST_PATH);
  printDeltaSummary(prevManifest, nextManifest);

  // Step 3: Verify / Deploy
  const willDeployFirebase = deployFirebase || deployFirebaseAll;

  if (willDeployFirebase) {
    const fbArgs = [path.join(ROOT_DIR, 'scripts', 'deploy-firebase.mjs')];
    if (deployFirebaseAll) fbArgs.push('--all');
    runCommand(
      process.execPath,
      fbArgs,
      `Step 2: Linting, building, and deploying to Firebase${deployFirebaseAll ? ' (+ rules)' : ''}`,
    );
  } else if (!skipBuild && !publishGit) {
    runCommand('npm', ['run', 'lint'], 'Step 2a: Running oxlint verification');
    runCommand('npm', ['run', 'build'], 'Step 2b: Running TypeScript + Vite production build');
  }

  if (publishGit) {
    const commitMsg =
      customMessage ||
      `Update game data for ${nextManifest?.gameVersion || incomingBuild?.gameVersion || 'latest patch'}`;
    runCommand(
      process.execPath,
      [path.join(ROOT_DIR, 'scripts', 'deploy.mjs'), '-m', commitMsg],
      `Publishing to GitHub ("${commitMsg}")`,
    );
  }

  const totalSec = ((Date.now() - startedAt) / 1000).toFixed(1);
  console.log(`\n[patch-update] Complete in ${totalSec}s.`);

  if (!willDeployFirebase && !publishGit) {
    const ver = nextManifest?.gameVersion || 'latest patch';
    console.log('\nNext steps when ready to ship:');
    console.log(`  Firebase Hosting : .\\deploy-firebase.ps1`);
    console.log(`  GitHub Publish   : .\\publish.ps1 "Update game data for ${ver}"`);
  }
}

main();
