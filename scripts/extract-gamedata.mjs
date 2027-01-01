#!/usr/bin/env node
/**
 * Star Citizen Local Data.p4k Extraction Pipeline
 *
 * Extracts ships, stock loadouts, hardpoint compatibility, and all 14+ ship component
 * categories directly from your local Star Citizen `Data.p4k` using StarBreaker CLI,
 * merges live shop prices & locations from UEX Corp API v2, and writes compact,
 * app-ready JSON files into `public/data/`.
 *
 * Usage:
 *   node scripts/extract-gamedata.mjs
 *   node scripts/extract-gamedata.mjs --sc-dir "C:\Program Files\Roberts Space Industries\StarCitizen\PTU"
 *   node scripts/extract-gamedata.mjs --skip-unpack   (reuse .sc-extract/ cache, re-run transform + UEX)
 *   node scripts/extract-gamedata.mjs --no-uex        (offline mode, skip UEX shop price fetch)
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  PROGRESSION_DCB_FILTERS,
  extractProgressionData,
} from './extract-progression.mjs';
import {
  MINING_DCB_FILTERS,
  extractMiningData,
} from './extract-mining.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

const STARBREAKER_VERSION = 'v0.4.0';
const STARBREAKER_ZIP_URL = `https://github.com/diogotr7/StarBreaker/releases/download/${STARBREAKER_VERSION}/starbreaker-cli-${STARBREAKER_VERSION}-windows-x86_64.zip`;

const DEFAULT_SC_DIR =
  process.env.SC_INSTALL_DIR ||
  'C:\\Program Files\\Roberts Space Industries\\StarCitizen\\LIVE';

const WORK_DIR = path.join(ROOT_DIR, '.sc-extract');
const BIN_DIR = path.join(WORK_DIR, 'bin');
const RAW_DIR = path.join(WORK_DIR, 'raw');
const DCB_OUT_DIR = path.join(WORK_DIR, 'dcb');
const UEX_CACHE_DIR = path.join(WORK_DIR, 'uex');
const OUT_DATA_DIR = path.join(ROOT_DIR, 'public', 'data');

// ============================================================================
// CLI Arguments
// ============================================================================

const args = process.argv.slice(2);
function getArgValue(flag) {
  const idx = args.indexOf(flag);
  if (idx !== -1 && idx + 1 < args.length) return args[idx + 1];
  const prefix = `${flag}=`;
  const hit = args.find((a) => a.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : undefined;
}

const SC_DIR = getArgValue('--sc-dir') || DEFAULT_SC_DIR;
const SKIP_UNPACK = args.includes('--skip-unpack');
const NO_UEX = args.includes('--no-uex');
const REUSE_UEX_CACHE = args.includes('--use-uex-cache');

// ============================================================================
// Constants matching src/services/wikiApi.ts & src/services/partFinderApi.ts
// ============================================================================

const MANUFACTURER_PREFIXES = [
  'aegis dynamics',
  'aegis',
  'anvil aerospace',
  'anvil',
  'aopoa',
  'argo astronautics',
  'argo',
  'banu souli',
  'banu',
  'consolidated outland',
  'crusader industries',
  'crusader',
  'drake interplanetary',
  'drake',
  'esperia',
  'gatac manufacture',
  'gatac',
  'greycat industrial',
  'greycat',
  "grey's market",
  'kruger intergalactic',
  'kruger',
  'mirai',
  'musashi industrial and starflight concern',
  'musashi industrial & starflight concern',
  'misc',
  'origin jumpworks',
  'origin',
  'roberts space industries',
  'rsi',
  'tumbril land systems',
  'tumbril',
  'vanduul clans',
  'vanduul',
];

const MANUFACTURER_DISPLAY_PREFIX = {
  AEGS: 'Aegis',
  ANVL: 'Anvil',
  XNAA: 'Aopoa',
  ARGO: 'ARGO',
  BANU: 'Banu',
  CNOU: 'Consolidated Outland',
  DRAK: 'Drake',
  CRUS: 'Crusader',
  ESPR: 'Esperia',
  GAMA: 'Gatac',
  GRIN: 'Greycat',
  GLSN: "Grey's Market",
  KRIG: 'Kruger',
  MRAI: 'Mirai',
  MISC: 'MISC',
  ORIG: 'Origin',
  RSI: 'RSI',
  TMBL: 'Tumbril',
  VNCL: 'Vanduul',
};

const GRADE_MAP = { 1: 'A', 2: 'B', 3: 'C', 4: 'D' };

const SKIP_PORT_CATEGORIES = new Set(['Livery', 'Docking Collar', 'Vehicle', 'Misc']);

const CATALOG_CATEGORIES = new Set([
  'Cooler',
  'Power Plant',
  'Shield Generator',
  'Quantum Drive',
  'Jump Module',
  'Radar',
  'Weapon',
  'Mining Laser',
  'Mining Module',
  'Salvage',
  'Missile',
  'Missile Rack',
  'Turret',
  'Container',
]);

// Non-playable AI, wreck, mission, expo, template, or test ship class suffixes
const NON_PLAYABLE_SHIP_RE =
  /(?:^|_)(?:ai|pu_ai|ea|unmanned|wreck|template|swarm|s42|sq42|test|cinematic|boarded|npc|tutorial|beacon|derelict|mission|prison|security|advocacy|ninetails|xenothreat|dusters|headhunters|citcon|fleetweek|iae|invictus|expo|showfloor|hologram|rental|event|cargo_mission|indestructible|dummy|placeholder|debug|dev|qrf|boss|patrol|pirate_pu|civ_pu|crim_pu|ff_boyd|collector|btala|dead|damaged|destroyed|ruin|static|prop|cutscene|arena|ac_)(?:$|_|\d)/i;

// ============================================================================
// Helpers
// ============================================================================

function log(msg) {
  console.log(`[sc-extract] ${msg}`);
}

function round(n, decimals = 2) {
  if (!Number.isFinite(n)) return undefined;
  const f = 10 ** decimals;
  return Math.round(n * f) / f;
}

function normalizeRecordPath(ref) {
  if (!ref || typeof ref !== 'string') return null;
  let p = ref.trim();
  if (p.startsWith('file://')) {
    p = p.replace(/^file:\/\/\.\/(?:\.\.\/)+/, '').replace(/^file:\/\//, '');
  }
  p = p.replace(/\\/g, '/').replace(/^\/+/, '').toLowerCase();
  return p;
}

function stripManufacturerPrefix(name) {
  const lower = name.trim().toLowerCase();
  for (const prefix of MANUFACTURER_PREFIXES) {
    if (lower.startsWith(`${prefix} `)) {
      return name.trim().slice(prefix.length).trim();
    }
  }
  return name.trim();
}

function formatDisplayName(name, manufacturerCode) {
  const trimmed = name.trim();
  if (!trimmed) return trimmed;
  if (stripManufacturerPrefix(trimmed).toLowerCase() !== trimmed.toLowerCase()) {
    return trimmed;
  }
  const prefix = MANUFACTURER_DISPLAY_PREFIX[(manufacturerCode || '').toUpperCase()];
  return prefix ? `${prefix} ${trimmed}` : trimmed;
}

function normalizeShipMatchKey(name) {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function mapRawTypeToCategory(rawType, subType = '') {
  const t = String(rawType || '').toLowerCase().trim();
  const st = String(subType || '').toLowerCase().trim();

  if (t === 'cooler') return 'Cooler';
  if (t === 'powerplant' || t === 'power plant') return 'Power Plant';
  if (t === 'quantumdrive' || t === 'quantum drives' || t === 'quantum drive') return 'Quantum Drive';
  if (t === 'jumpdrive' || t === 'jump module' || t === 'jump modules') return 'Jump Module';
  if (t === 'shield' || t === 'shield generator' || t === 'shield generators') return 'Shield Generator';
  if (t === 'radar') return 'Radar';
  if (t === 'weapongun' || t === 'gun' || t === 'weapon') return 'Weapon';
  if (t === 'weaponmining' || t === 'mining laser heads' || t === 'mining laser') return 'Mining Laser';
  if (t === 'miningmodifier' || t === 'mining modules' || t === 'mining module') return 'Mining Module';
  if (
    t === 'salvagemodifier' ||
    t === 'salvagehead' ||
    t === 'scraper beam' ||
    t === 'scraper beams' ||
    t === 'salvage head' ||
    t === 'salvage heads' ||
    t === 'salvage modules' ||
    t === 'tractorbeam' ||
    t === 'tractor beam' ||
    t === 'towingbeam'
  ) {
    return 'Salvage';
  }
  if (t === 'turret' || t === 'turretbase' || t === 'utilityturret' || t === 'turrets') return 'Turret';
  if (
    t === 'missilelauncher' ||
    t === 'groundvehiclemissilelauncher' ||
    t === 'bomblauncher' ||
    t === 'missile rack'
  ) {
    return 'Missile Rack';
  }
  if (t === 'missile' || t === 'missiles' || t === 'torpedo' || t === 'bomb') return 'Missile';
  if (t === 'container' || t === 'containers') return 'Container';
  if (t === 'paints' || t === 'liveries' || t === 'livery' || t === 'paint') return 'Livery';
  if (t === 'dockingcollar' || t === 'docking collar') return 'Docking Collar';
  if (t === 'vehicle') return 'Vehicle';
  if (t === 'misc' || t === 'misc.') {
    if (!st || st === 'fuse') return 'Misc';
    return null;
  }
  return null;
}

function isInternalDebugName(name) {
  const trimmed = String(name || '').trim();
  if (!trimmed) return true;
  if (trimmed.includes('PLACEHOLDER') || trimmed.startsWith('@')) return true;
  if (/^[a-z0-9]+_[a-z0-9_]+$/i.test(trimmed)) return true;
  return false;
}

function walkJsonFiles(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkJsonFiles(full, out);
    else if (entry.name.endsWith('.json')) out.push(full);
  }
  return out;
}

// ============================================================================
// Step 1: Ensure StarBreaker CLI & Extract Raw Files from Data.p4k
// ============================================================================

function ensureStarBreaker() {
  const exePath = path.join(BIN_DIR, 'starbreaker.exe');
  if (fs.existsSync(exePath)) return exePath;

  fs.mkdirSync(BIN_DIR, { recursive: true });
  log(`Downloading StarBreaker CLI ${STARBREAKER_VERSION}...`);
  const zipPath = path.join(BIN_DIR, 'starbreaker-cli.zip');
  execFileSync(
    'powershell',
    [
      '-NoProfile',
      '-Command',
      `Invoke-WebRequest -Uri '${STARBREAKER_ZIP_URL}' -OutFile '${zipPath}' -UseBasicParsing; Expand-Archive -Path '${zipPath}' -DestinationPath '${BIN_DIR}' -Force; Remove-Item '${zipPath}' -Force`,
    ],
    { stdio: 'inherit' },
  );
  if (!fs.existsSync(exePath)) {
    throw new Error(`StarBreaker binary not found at ${exePath} after download.`);
  }
  return exePath;
}

function readBuildManifest(scDir) {
  const manifestPath = path.join(scDir, 'build_manifest.id');
  if (!fs.existsSync(manifestPath)) {
    return {
      branch: 'unknown',
      version: 'unknown',
      buildDate: new Date().toISOString(),
      changeNum: '',
      gameVersionCode: 'LOCAL',
    };
  }
  const raw = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const d = raw.Data || raw;
  const branch = String(d.Branch || 'live');
  const changeNum = String(d.RequestedP4ChangeNum || '');
  const semverMatch = branch.match(/(\d+\.\d+\.\d+)/);
  const shortVer = semverMatch ? semverMatch[1] : String(d.Version || 'local');
  const channel = path.basename(scDir).toUpperCase();
  const gameVersionCode = changeNum ? `${shortVer}-${channel}.${changeNum}` : `${shortVer}-${channel}`;
  return {
    branch,
    version: String(d.Version || shortVer),
    buildDate: d.BuildDateStamp ? `${d.BuildDateStamp} ${d.BuildTimeStamp || ''}`.trim() : undefined,
    changeNum,
    channel,
    gameVersionCode,
  };
}

function runStarBreakerUnpack(starbreakerExe, p4kPath) {
  // Clean previous patch's unpacked RAW & DCB records so removed/renamed XMLs or DCB records don't linger across patches
  fs.rmSync(RAW_DIR, { recursive: true, force: true });
  fs.rmSync(DCB_OUT_DIR, { recursive: true, force: true });
  fs.mkdirSync(RAW_DIR, { recursive: true });
  fs.mkdirSync(DCB_OUT_DIR, { recursive: true });

  const runSb = (sbArgs, label) => {
    log(label);
    execFileSync(starbreakerExe, sbArgs, { stdio: 'inherit' });
  };

  runSb(
    ['p4k', 'extract', '--p4k', p4kPath, '-o', RAW_DIR, '--filter', 'Data/Game2.dcb'],
    'Extracting Data/Game2.dcb...',
  );
  runSb(
    ['p4k', 'extract', '--p4k', p4kPath, '-o', RAW_DIR, '--filter', 'Data/Localization/english/global.ini'],
    'Extracting global.ini localization...',
  );
  runSb(
    [
      'p4k',
      'extract',
      '--p4k',
      p4kPath,
      '-o',
      RAW_DIR,
      '--filter',
      'Data/Scripts/Entities/Vehicles/Implementations/Xml/**/*.xml',
      '--convert',
      'cryxml',
    ],
    'Extracting & decoding vehicle implementation XMLs...',
  );

  const dcbPath = path.join(RAW_DIR, 'Data', 'Game2.dcb');
  const dcbFilters = [
    ['**/scitemmanufacturer/**', 'Exporting manufacturers from Game2.dcb...'],
    ['**/entities/spaceships/**', 'Exporting spaceships from Game2.dcb...'],
    ['**/entities/groundvehicles/**', 'Exporting ground vehicles from Game2.dcb...'],
    ['**/entities/scitem/ships/**', 'Exporting ship components from Game2.dcb...'],
    ['**/entities/scitem/vehicles/**', 'Exporting vehicle items from Game2.dcb...'],
    ['**/entities/scitem/cargo/**', 'Exporting cargo containers from Game2.dcb...'],
    ['**/ammoparams/vehicle/**', 'Exporting vehicle ammo params from Game2.dcb...'],
    ['**/crafting/blueprints/**', 'Exporting crafting blueprints from Game2.dcb...'],
    ...PROGRESSION_DCB_FILTERS,
    ...MINING_DCB_FILTERS,
  ];

  for (const [filter, label] of dcbFilters) {
    runSb(
      ['dcb', 'extract', '--dcb', dcbPath, '-o', DCB_OUT_DIR, '--format', 'json', '--filter', filter],
      label,
    );
  }
}

function ensureProgressionDcbUnpacked() {
  const dcbPath = path.join(RAW_DIR, 'Data', 'Game2.dcb');
  if (!fs.existsSync(dcbPath)) return;
  const requiredDirByFilter = [
    ['**/factions/**', path.join(DCB_OUT_DIR, 'libs', 'foundry', 'records', 'factions', 'factionreputation')],
    ['**/reputation/**', path.join(DCB_OUT_DIR, 'libs', 'foundry', 'records', 'reputation', 'scopes')],
    ['**/contracts/**', path.join(DCB_OUT_DIR, 'libs', 'foundry', 'records', 'contracts', 'contractgenerator')],
    ['**/missionbroker/**', path.join(DCB_OUT_DIR, 'libs', 'foundry', 'records', 'missionbroker')],
    ['**/crafting/blueprintrewards/**', path.join(DCB_OUT_DIR, 'libs', 'foundry', 'records', 'crafting', 'blueprintrewards')],
    ['**/crafting/craftedproperties/**', path.join(DCB_OUT_DIR, 'libs', 'foundry', 'records', 'crafting', 'craftedproperties')],
    ['**/crafting/qualityquantization/**', path.join(DCB_OUT_DIR, 'libs', 'foundry', 'records', 'crafting', 'qualityquantization')],
    ['**/entities/scitem/weapons/**', path.join(DCB_OUT_DIR, 'libs', 'foundry', 'records', 'entities', 'scitem', 'weapons')],
    ['**/entities/scitem/characters/**', path.join(DCB_OUT_DIR, 'libs', 'foundry', 'records', 'entities', 'scitem', 'characters')],
    ['**/entities/scitem/carryables/**', path.join(DCB_OUT_DIR, 'libs', 'foundry', 'records', 'entities', 'scitem', 'carryables')],
    ['**/tagdatabase/**', path.join(DCB_OUT_DIR, 'libs', 'foundry', 'records', 'tagdatabase')],
    ['**/cargomanifest/**', path.join(DCB_OUT_DIR, 'libs', 'foundry', 'records', 'cargomanifest')],
  ];
  const coreMissing = requiredDirByFilter.slice(0, 10).some(([, d]) => !fs.existsSync(d));
  const missingFilters = coreMissing
    ? PROGRESSION_DCB_FILTERS
    : PROGRESSION_DCB_FILTERS.filter(([f]) => {
        const entry = requiredDirByFilter.find(([rf]) => rf === f);
        return entry ? !fs.existsSync(entry[1]) : false;
      });
  if (missingFilters.length === 0) return;

  const sbExe = ensureStarBreaker();
  log('Unpacking newly added faction/mission/blueprint/cargo-loot records from cached Game2.dcb...');
  for (const [filter, label] of missingFilters) {
    log(label);
    execFileSync(
      sbExe,
      ['dcb', 'extract', '--dcb', dcbPath, '-o', DCB_OUT_DIR, '--format', 'json', '--filter', filter],
      { stdio: 'inherit' },
    );
  }
}

function ensureMiningDcbUnpacked() {
  const dcbPath = path.join(RAW_DIR, 'Data', 'Game2.dcb');
  if (!fs.existsSync(dcbPath)) return;
  const requiredDirs = [
    path.join(DCB_OUT_DIR, 'libs', 'foundry', 'records', 'harvestable', 'providerpresets'),
    path.join(DCB_OUT_DIR, 'libs', 'foundry', 'records', 'harvestable', 'clusteringpresets'),
    path.join(DCB_OUT_DIR, 'libs', 'foundry', 'records', 'mining', 'rockcompositionpresets'),
    path.join(DCB_OUT_DIR, 'libs', 'foundry', 'records', 'entities', 'mineable'),
    path.join(DCB_OUT_DIR, 'libs', 'foundry', 'records', 'entities', 'scitem', 'harvestables'),
    path.join(DCB_OUT_DIR, 'libs', 'foundry', 'records', 'crafting', 'qualitydistribution'),
    path.join(DCB_OUT_DIR, 'libs', 'foundry', 'records', 'starmap', 'pu'),
  ];
  const missing = requiredDirs.some((d) => !fs.existsSync(d));
  if (!missing) return;

  const sbExe = ensureStarBreaker();
  log('Unpacking mining, harvestable & starmap records from cached Game2.dcb...');
  for (const [filter, label] of MINING_DCB_FILTERS) {
    log(label);
    execFileSync(
      sbExe,
      ['dcb', 'extract', '--dcb', dcbPath, '-o', DCB_OUT_DIR, '--format', 'json', '--filter', filter],
      { stdio: 'inherit' },
    );
  }
}

// ============================================================================
// Step 2: Load Localization (global.ini)
// ============================================================================

function loadLocalization(iniPath) {
  log('Loading global.ini localization...');
  const text = fs.readFileSync(iniPath, 'utf8');
  const map = new Map();
  for (const rawLine of text.split(/\r?\n/)) {
    const eq = rawLine.indexOf('=');
    if (eq <= 0) continue;
    let key = rawLine.slice(0, eq).trim();
    const val = rawLine.slice(eq + 1);
    // Strip optional suffix metadata like ",P" on some keys
    const comma = key.indexOf(',');
    if (comma !== -1) key = key.slice(0, comma).trim();
    map.set(key.toLowerCase(), val);
  }
  log(`Loaded ${map.size.toLocaleString()} localization strings.`);
  return map;
}

function localize(locMap, rawKey) {
  if (!rawKey || typeof rawKey !== 'string') return '';
  const trimmed = rawKey.trim();
  if (!trimmed || trimmed === '@LOC_EMPTY' || trimmed === '@LOC_UNINITIALIZED') return '';
  if (trimmed === '@LOC_PLACEHOLDER') return '<= PLACEHOLDER';
  if (!trimmed.startsWith('@')) return trimmed;
  const key = trimmed.slice(1).toLowerCase();
  const found = locMap.get(key);
  if (found == null) return '';
  return found.replace(/\\n/g, '\n').trim();
}

function parseMetadataFromDescription(desc) {
  if (!desc) return { cleanDesc: undefined, itemClass: undefined, gradeFromDesc: undefined };
  let itemClass;
  let gradeFromDesc;

  const classMatch = desc.match(/^\s*Class:\s*([A-Za-z][A-Za-z ]+?)\s*$/im);
  if (classMatch) {
    const c = classMatch[1].trim();
    if (c && c.toLowerCase() !== 'none' && c.toLowerCase() !== 'unknown') {
      itemClass = c;
    }
  }
  const gradeMatch = desc.match(/^\s*Grade:\s*([A-D])\s*$/im);
  if (gradeMatch) {
    gradeFromDesc = gradeMatch[1].toUpperCase();
  }

  // Strip the leading "Item Type: ...\nManufacturer: ...\nSize: ...\nGrade: ...\nClass: ..." header block
  const parts = desc.split(/\n\s*\n/);
  let cleanDesc = desc.trim();
  if (parts.length > 1 && /^\s*(?:Item Type|Manufacturer|Size|Grade|Class|Attachment Point):/i.test(parts[0])) {
    cleanDesc = parts.slice(1).join('\n\n').trim();
  }
  return {
    cleanDesc: cleanDesc || undefined,
    itemClass,
    gradeFromDesc,
  };
}

// ============================================================================
// Step 3: Load Manufacturers, Ammo, Blueprints, and Vehicle XML Ports
// ============================================================================

function loadManufacturers(locMap) {
  const byPath = new Map();
  const byCode = new Map();
  const dir = path.join(DCB_OUT_DIR, 'libs', 'foundry', 'records', 'scitemmanufacturer');
  for (const file of walkJsonFiles(dir)) {
    try {
      const rec = JSON.parse(fs.readFileSync(file, 'utf8'));
      const val = rec._RecordValue_;
      if (!val) continue;
      const code = String(val.Code || '').trim().toUpperCase();
      const locName = localize(locMap, val.Localization?.Name);
      const name = locName || MANUFACTURER_DISPLAY_PREFIX[code] || code || 'Unknown';
      const rel = path.relative(DCB_OUT_DIR, file).replace(/\\/g, '/').toLowerCase();
      const entry = { uuid: rec._RecordId_, code, name };
      byPath.set(rel, entry);
      if (code) byCode.set(code, entry);
    } catch {
      // ignore malformed
    }
  }
  log(`Loaded ${byPath.size} manufacturers.`);
  return { byPath, byCode };
}

function loadAmmoParams() {
  const byPath = new Map();
  const dir = path.join(DCB_OUT_DIR, 'libs', 'foundry', 'records', 'ammoparams', 'vehicle');
  for (const file of walkJsonFiles(dir)) {
    try {
      const rec = JSON.parse(fs.readFileSync(file, 'utf8'));
      const v = rec._RecordValue_;
      if (!v) continue;
      const rel = path.relative(DCB_OUT_DIR, file).replace(/\\/g, '/').toLowerCase();
      const dmg = v.projectileParams?.damage || {};
      const detDmg = v.projectileParams?.detonationParams?.explosionParams?.damage || {};
      const sumDamage = (d) =>
        (Number(d.DamagePhysical) || 0) +
        (Number(d.DamageEnergy) || 0) +
        (Number(d.DamageDistortion) || 0) +
        (Number(d.DamageThermal) || 0) +
        (Number(d.DamageBiochemical) || 0) +
        (Number(d.DamageStun) || 0);
      const baseDmg = sumDamage(dmg) + sumDamage(detDmg);
      const speed = Number(v.speed) || 0;
      const lifetime = Number(v.lifetime) || 0;
      const range = speed > 0 && lifetime > 0 ? Math.round(speed * lifetime) : undefined;
      byPath.set(rel, {
        speed: speed > 0 ? Math.round(speed) : undefined,
        lifetime: lifetime > 0 ? lifetime : undefined,
        range,
        damage: baseDmg > 0 ? baseDmg : undefined,
        damagePhysical: Number(dmg.DamagePhysical) || 0,
        damageEnergy: Number(dmg.DamageEnergy) || 0,
        damageDistortion: Number(dmg.DamageDistortion) || 0,
      });
    } catch {
      // ignore
    }
  }
  log(`Loaded ${byPath.size} vehicle ammo records.`);
  return byPath;
}

function loadCraftableEntityPaths() {
  const craftable = new Set();
  const dir = path.join(DCB_OUT_DIR, 'libs', 'foundry', 'records', 'crafting', 'blueprints');
  for (const file of walkJsonFiles(dir)) {
    try {
      const rec = JSON.parse(fs.readFileSync(file, 'utf8'));
      const entityRef = rec._RecordValue_?.blueprint?.processSpecificData?.entityClass;
      const norm = normalizeRecordPath(entityRef);
      if (norm) craftable.add(norm);
    } catch {
      // ignore
    }
  }
  log(`Indexed ${craftable.size} craftable blueprint entity targets.`);
  return craftable;
}

// Parse XML attributes like name="foo" minSize="1"
function parseXmlAttrs(attrStr) {
  const attrs = {};
  const re = /([A-Za-z0-9_:-]+)\s*=\s*"([^"]*)"/g;
  let m;
  while ((m = re.exec(attrStr)) !== null) {
    attrs[m[1].toLowerCase()] = m[2];
  }
  return attrs;
}

function parseVehicleXmlPorts(xmlText) {
  const ports = new Map();
  // Match <Part ... class="ItemPort" ...> ... </Part> (non-nested ItemPort blocks)
  // Also handle self-closing <Part name="..." class="ItemPort" />
  const partRe = /<Part\b([^>]*?class="ItemPort"[^>]*?)(?:\/>|>([\s\S]*?)<\/Part>)/gi;
  let m;
  while ((m = partRe.exec(xmlText)) !== null) {
    const partAttrs = parseXmlAttrs(m[1]);
    const portName = partAttrs.name;
    if (!portName) continue;
    const body = m[2] || '';

    const ipMatch = body.match(/<ItemPort\b([^>]*)(?:\/>|>([\s\S]*?)<\/ItemPort>)/i);
    if (!ipMatch) {
      if (!ports.has(portName.toLowerCase())) {
        ports.set(portName.toLowerCase(), {
          name: portName,
          minSize: undefined,
          maxSize: undefined,
          flags: '',
          editable: true,
          types: [],
        });
      }
      continue;
    }

    const ipAttrs = parseXmlAttrs(ipMatch[1]);
    const ipBody = ipMatch[2] || '';
    const minSize = ipAttrs.minsize != null ? Number(ipAttrs.minsize) : undefined;
    const maxSize = ipAttrs.maxsize != null ? Number(ipAttrs.maxsize) : undefined;
    const flags = (ipAttrs.flags || '').toLowerCase();
    const isUneditable = /(?:^|\s)\$?uneditable(?:\s|$)/i.test(flags);

    const types = [];
    const typeRe = /<Type\b([^>]*?)\/?>/gi;
    let tm;
    while ((tm = typeRe.exec(ipBody)) !== null) {
      const ta = parseXmlAttrs(tm[1]);
      if (ta.type) {
        types.push({
          type: ta.type,
          subtypes: ta.subtypes ? ta.subtypes.split(',').map((s) => s.trim()).filter(Boolean) : [],
        });
      }
    }

    ports.set(portName.toLowerCase(), {
      name: portName,
      minSize: Number.isFinite(minSize) ? minSize : undefined,
      maxSize: Number.isFinite(maxSize) ? maxSize : undefined,
      flags,
      editable: !isUneditable,
      types,
    });
  }
  return ports;
}

function loadVehicleXmlIndex() {
  const xmlRoot = path.join(RAW_DIR, 'Data');
  const cache = new Map();

  function getPortsForVehicleDef(vehicleDefPath, modificationName) {
    if (!vehicleDefPath) return new Map();
    const normRel = vehicleDefPath.replace(/\\/g, '/').replace(/^\/+/, '').toLowerCase();
    const cacheKey = `${normRel}::${(modificationName || '').toLowerCase()}`;
    if (cache.has(cacheKey)) return cache.get(cacheKey);

    // Case-insensitive lookup on Windows works directly
    const fullPath = path.join(xmlRoot, normRel);
    const merged = new Map();
    if (fs.existsSync(fullPath)) {
      const xmlText = fs.readFileSync(fullPath, 'utf8');
      for (const [k, v] of parseVehicleXmlPorts(xmlText)) {
        merged.set(k, v);
      }

      // If vehicle uses a Modification with a patchFile, merge any patched ItemPorts too
      if (modificationName) {
        const modEsc = modificationName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const modMatch = xmlText.match(
          new RegExp(`<Modification\\b[^>]*name="${modEsc}"[^>]*patchFile="([^"]+)"`, 'i'),
        );
        if (modMatch) {
          const patchRel = modMatch[1].replace(/\\/g, '/');
          const baseDir = path.dirname(fullPath);
          const patchPath = path.join(baseDir, patchRel.endsWith('.xml') ? patchRel : `${patchRel}.xml`);
          if (fs.existsSync(patchPath)) {
            const patchXml = fs.readFileSync(patchPath, 'utf8');
            for (const [k, v] of parseVehicleXmlPorts(patchXml)) {
              merged.set(k, v);
            }
          }
        }
      }
    }

    cache.set(cacheKey, merged);
    return merged;
  }

  return { getPortsForVehicleDef };
}

// ============================================================================
// Step 4: Load UEX Corp API v2 Shop Prices & Terminals
// ============================================================================

async function fetchJsonWithTimeout(url, timeoutMs = 20000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: ctrl.signal,
      headers: { 'User-Agent': 'FleetDock-SC-Extractor/1.0' },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status} from ${url}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

async function loadUexPrices() {
  if (NO_UEX) {
    log('Skipping UEX shop price fetch (--no-uex).');
    return { byUuid: new Map(), byName: new Map(), syncedAt: null, totalRows: 0 };
  }

  fs.mkdirSync(UEX_CACHE_DIR, { recursive: true });
  const pricesCacheFile = path.join(UEX_CACHE_DIR, 'items_prices_all.json');
  const terminalsCacheFile = path.join(UEX_CACHE_DIR, 'terminals.json');

  let pricesData = [];
  let terminalsData = [];
  let syncedAt = new Date().toISOString();

  try {
    if (REUSE_UEX_CACHE && fs.existsSync(pricesCacheFile) && fs.existsSync(terminalsCacheFile)) {
      log('Loading cached UEX shop prices...');
      const pJson = JSON.parse(fs.readFileSync(pricesCacheFile, 'utf8'));
      const tJson = JSON.parse(fs.readFileSync(terminalsCacheFile, 'utf8'));
      pricesData = Array.isArray(pJson.data) ? pJson.data : [];
      terminalsData = Array.isArray(tJson.data) ? tJson.data : [];
      syncedAt = pJson._cachedAt || syncedAt;
    } else {
      log('Fetching live shop prices & terminals from UEX Corp API v2...');
      const [pJson, tJson] = await Promise.all([
        fetchJsonWithTimeout('https://api.uexcorp.uk/2.0/items_prices_all', 25000),
        fetchJsonWithTimeout('https://api.uexcorp.uk/2.0/terminals', 25000),
      ]);
      pricesData = Array.isArray(pJson?.data) ? pJson.data : [];
      terminalsData = Array.isArray(tJson?.data) ? tJson.data : [];
      syncedAt = new Date().toISOString();
      fs.writeFileSync(pricesCacheFile, JSON.stringify({ _cachedAt: syncedAt, data: pricesData }));
      fs.writeFileSync(terminalsCacheFile, JSON.stringify({ _cachedAt: syncedAt, data: terminalsData }));
    }
  } catch (err) {
    log(`WARNING: Failed to fetch UEX API (${err.message}). Continuing without live shop prices.`);
    return { byUuid: new Map(), byName: new Map(), syncedAt: null, totalRows: 0 };
  }

  const terminalById = new Map();
  for (const t of terminalsData) {
    if (t && t.id != null) {
      terminalById.set(Number(t.id), t);
    }
  }

  const byUuid = new Map();
  const byName = new Map();

  for (const row of pricesData) {
    const price = Number(row.price_buy || 0);
    if (!Number.isFinite(price) || price <= 0) continue;

    const term = row.id_terminal != null ? terminalById.get(Number(row.id_terminal)) : null;
    const terminalName = String(
      term?.name || row.terminal_name || term?.nickname || '',
    ).trim();
    if (!terminalName) continue;

    const locationName =
      term?.city_name ||
      term?.space_station_name ||
      term?.outpost_name ||
      term?.displayname ||
      term?.planet_name ||
      undefined;
    const starSystem = term?.star_system_name || undefined;

    const shop = {
      terminalName,
      ...(locationName ? { locationName } : {}),
      ...(starSystem ? { starSystem } : {}),
      priceBuy: Math.round(price),
    };

    const uuid = typeof row.item_uuid === 'string' && row.item_uuid.trim() ? row.item_uuid.trim().toLowerCase() : null;
    const nameKey = typeof row.item_name === 'string' && row.item_name.trim() ? row.item_name.trim().toLowerCase() : null;

    if (uuid) {
      let arr = byUuid.get(uuid);
      if (!arr) {
        arr = [];
        byUuid.set(uuid, arr);
      }
      arr.push(shop);
    }
    if (nameKey) {
      let arr = byName.get(nameKey);
      if (!arr) {
        arr = [];
        byName.set(nameKey, arr);
      }
      arr.push(shop);
    }
  }

  const dedupeAndSort = (shops) => {
    const seen = new Set();
    const out = [];
    for (const s of shops) {
      const k = `${s.terminalName.toLowerCase()}::${s.priceBuy}`;
      if (seen.has(k)) continue;
      seen.add(k);
      out.push(s);
    }
    out.sort((a, b) => a.priceBuy - b.priceBuy);
    return out;
  };

  for (const [k, v] of byUuid) byUuid.set(k, dedupeAndSort(v));
  for (const [k, v] of byName) byName.set(k, dedupeAndSort(v));

  log(`Loaded ${pricesData.length.toLocaleString()} UEX price rows across ${byUuid.size.toLocaleString()} unique item UUIDs.`);
  return { byUuid, byName, syncedAt, totalRows: pricesData.length };
}

// ============================================================================
// Step 5: Parse Entity Records & Extract Component Stats
// ============================================================================

function extractResourceNetworkStats(comps) {
  const irc = comps.find((c) => c._Type_ === 'ItemResourceComponentParams');
  if (!irc || !Array.isArray(irc.states)) return {};

  // Prefer "Online" state, else first state with deltas
  const online =
    irc.states.find((s) => String(s.name || '').toLowerCase() === 'online') ||
    irc.states.find((s) => Array.isArray(s.deltas) && s.deltas.length > 0) ||
    irc.states[0];

  let powerDraw;
  let powerDrawMin;
  let coolantDraw;
  let powerGen;
  let coolantGen;
  let irSig;
  let emMax;

  const extractUnitAmount = (deltaAmount) => {
    const amt = deltaAmount?.resourceAmountPerSecond;
    if (!amt) return undefined;
    if (typeof amt.units === 'number' && amt.units > 0) return amt.units;
    if (typeof amt.standardResourceUnits === 'number' && amt.standardResourceUnits > 0) {
      return amt.standardResourceUnits;
    }
    return undefined;
  };

  if (online && Array.isArray(online.deltas)) {
    for (const d of online.deltas) {
      if (d.consumption) {
        const res = String(d.consumption.resource || '').toLowerCase();
        const val = extractUnitAmount(d.consumption);
        if (val != null) {
          if (res === 'power') {
            powerDraw = Math.max(powerDraw || 0, val);
            const minFrac = typeof d.minimumConsumptionFraction === 'number' ? d.minimumConsumptionFraction : 1;
            powerDrawMin = round(val * minFrac, 2);
          } else if (res === 'coolant') {
            coolantDraw = Math.max(coolantDraw || 0, val);
          }
        }
      }
      if (d.generation) {
        const res = String(d.generation.resource || '').toLowerCase();
        const val = extractUnitAmount(d.generation);
        if (val != null) {
          if (res === 'power') powerGen = Math.max(powerGen || 0, val);
          else if (res === 'coolant') coolantGen = Math.max(coolantGen || 0, val);
        }
      }
    }
  }

  // Emissions from ItemResourceComponentParams states (max across states)
  for (const st of irc.states) {
    const em = st.signatureParams?.EMSignature?.nominalSignature;
    const ir = st.signatureParams?.IRSignature?.nominalSignature;
    if (typeof em === 'number' && em > 0) emMax = Math.max(emMax || 0, em);
    if (typeof ir === 'number' && ir > 0) irSig = Math.max(irSig || 0, ir);
  }

  return {
    powerDraw: powerDraw != null ? round(powerDraw, 2) : undefined,
    powerDrawMin,
    coolantDraw: coolantDraw != null ? round(coolantDraw, 2) : undefined,
    powerGen: powerGen != null ? round(powerGen, 2) : undefined,
    coolantGen: coolantGen != null ? round(coolantGen, 2) : undefined,
    irSignature: irSig != null ? Math.round(irSig) : undefined,
    emMax: emMax != null ? Math.round(emMax) : undefined,
  };
}

function formatDurationSeconds(sec) {
  if (!Number.isFinite(sec) || sec <= 0) return undefined;
  const total = Math.round(sec);
  const mins = Math.floor(total / 60);
  const rem = total % 60;
  if (mins === 0) return `${rem}s`;
  return `${mins}m ${String(rem).padStart(2, '0')}s`;
}

/**
 * Estimates Star Citizen quantum travel time across `distMeters` (default 10 Gm = 1e10 m)
 * using stage-1/stage-2 acceleration and cruise speed.
 */
function estimateQtTravelTimeSeconds(p, distMeters = 1e10) {
  const vmax = Number(p?.driveSpeed);
  if (!Number.isFinite(vmax) || vmax <= 0) return undefined;
  const a1 = Number(p?.stageOneAccelRate) || vmax * 0.01;
  const a2 = Number(p?.stageTwoAccelRate) || a1;
  const avgAccel = Math.max(1, (a1 + a2) / 2);
  // Ramp up + ramp down triangle vs trapezoid
  const tRamp = vmax / avgAccel;
  const dRamp = vmax * tRamp; // 0.5*a*t^2 * 2
  if (dRamp >= distMeters) {
    return Math.round(2 * Math.sqrt(distMeters / avgAccel));
  }
  const cruiseDist = distMeters - dRamp;
  return Math.round(2 * tRamp + cruiseDist / vmax);
}

function extractWeaponFireStats(wc) {
  if (!wc || !Array.isArray(wc.fireActions)) return {};
  let rpm;
  let pellets = 1;
  let beamMaxRange;
  let beamDamagePerSec;

  const inspectAction = (act) => {
    if (!act || typeof act !== 'object') return;
    const t = String(act._Type_ || '');

    if (t === 'SWeaponActionSequenceParams' && Array.isArray(act.sequenceEntries)) {
      for (const se of act.sequenceEntries) {
        if (se.unit === 'RPM' && typeof se.delay === 'number' && se.delay > 0) {
          rpm = Math.max(rpm || 0, se.delay);
        }
        if (se.weaponAction) inspectAction(se.weaponAction);
      }
      return;
    }

    if (typeof act.fireRate === 'number' && act.fireRate > 0) {
      rpm = Math.max(rpm || 0, act.fireRate);
    }
    if (act.launchParams?.pelletCount && act.launchParams.pelletCount > 1) {
      pellets = Math.max(pellets, act.launchParams.pelletCount);
    }

    if (t === 'SWeaponActionFireBeamParams') {
      if (typeof act.fullDamageRange === 'number' && act.fullDamageRange > 0) {
        beamMaxRange = Math.max(beamMaxRange || 0, act.fullDamageRange);
      }
      if (typeof act.zeroDamageRange === 'number' && act.zeroDamageRange > 0) {
        beamMaxRange = Math.max(beamMaxRange || 0, act.zeroDamageRange);
      }
      const d = act.damage;
      if (d) {
        const sum =
          (Number(d.DamagePhysical) || 0) +
          (Number(d.DamageEnergy) || 0) +
          (Number(d.DamageDistortion) || 0) +
          (Number(d.DamageThermal) || 0);
        if (sum > 0) beamDamagePerSec = Math.max(beamDamagePerSec || 0, sum);
      }
    }
  };

  for (const fa of wc.fireActions) {
    inspectAction(fa);
  }

  return { rpm, pellets, beamMaxRange, beamDamagePerSec };
}

function inferWeaponType(name, ammo, description) {
  const hay = `${name} ${description || ''}`.toLowerCase();
  if (hay.includes('distortion')) return 'Distortion';
  if (hay.includes('scattergun')) return 'Scattergun';
  if (hay.includes('gatling')) return 'Ballistic Gatling';
  if (hay.includes('repeater')) return hay.includes('ballistic') ? 'Ballistic Repeater' : 'Laser Repeater';
  if (hay.includes('neutron')) return 'Neutron Cannon';
  if (hay.includes('tachyon')) return 'Tachyon Cannon';
  if (hay.includes('mass driver')) return 'Mass Driver';
  if (hay.includes('cannon')) {
    if (ammo && ammo.damagePhysical > ammo.damageEnergy) return 'Ballistic Cannon';
    return 'Laser Cannon';
  }
  if (ammo) {
    if (ammo.damageDistortion > 0 && ammo.damageDistortion >= ammo.damageEnergy) return 'Distortion';
    if (ammo.damagePhysical > ammo.damageEnergy) return 'Ballistic';
    if (ammo.damageEnergy > 0) return 'Energy';
  }
  return undefined;
}

function extractItemStats(rec, category, ammoByPath, displayName, description) {
  const comps = (rec._RecordValue_?.Components || []).filter(Boolean);
  const stats = {};

  const healthComp = comps.find((c) => c._Type_ === 'SHealthComponentParams');
  if (typeof healthComp?.Health === 'number' && healthComp.Health > 0) {
    stats.health = Math.round(healthComp.Health);
  }

  const physComp = comps.find((c) => c._Type_ === 'SEntityPhysicsControllerParams');
  const mass = physComp?.PhysType?.Mass;
  if (typeof mass === 'number' && mass > 0) {
    stats.mass = round(mass, 1);
  }

  const rn = extractResourceNetworkStats(comps);
  if (rn.powerDraw) stats.powerDraw = rn.powerDraw;
  if (rn.coolantDraw) stats.coolantDraw = rn.coolantDraw;
  if (rn.irSignature) stats.irSignature = rn.irSignature;
  if (rn.emMax) stats.emMax = rn.emMax;

  if (category === 'Cooler' && rn.coolantGen) {
    stats.coolantGen = rn.coolantGen;
  }

  if (category === 'Power Plant' && rn.powerGen) {
    stats.powerGen = rn.powerGen;
  }

  if (category === 'Shield Generator') {
    const sh = comps.find((c) => c._Type_ === 'SCItemShieldGeneratorParams');
    if (sh) {
      if (sh.MaxShieldHealth > 0) stats.shieldHealth = Math.round(sh.MaxShieldHealth);
      if (sh.MaxShieldRegen > 0) stats.shieldRegen = round(sh.MaxShieldRegen, 1);
      if (typeof sh.DamagedRegenDelay === 'number' && sh.DamagedRegenDelay >= 0) {
        stats.shieldDamageDelay = round(sh.DamagedRegenDelay, 1);
      }
      if (typeof sh.DownedRegenDelay === 'number' && sh.DownedRegenDelay >= 0) {
        stats.shieldDownedDelay = round(sh.DownedRegenDelay, 1);
      }
    }
  }

  if (category === 'Quantum Drive') {
    const qd = comps.find((c) => c._Type_ === 'SCItemQuantumDriveParams');
    if (qd?.params) {
      const p = qd.params;
      if (typeof p.driveSpeed === 'number' && p.driveSpeed > 0) {
        const mm = round(p.driveSpeed / 1_000_000, 1);
        stats.qtSpeedMm = mm;
        stats.qtSpeedFormatted = `${mm} Mm/s`;
        const t10 = estimateQtTravelTimeSeconds(p, 1e10);
        if (t10) {
          stats.qtTravelTime10Gm = t10;
          stats.qtTravelTime10GmFormatted = formatDurationSeconds(t10);
        }
      }
      if (typeof p.spoolUpTime === 'number' && p.spoolUpTime >= 0) {
        stats.qtSpoolTime = round(p.spoolUpTime, 1);
      }
      if (typeof p.cooldownTime === 'number' && p.cooldownTime >= 0) {
        stats.qtCooldownTime = round(p.cooldownTime, 1);
      }
      // quantumFuelRequirement is SCU per 1e9 m (or Gm) -> Gm/SCU = 1 / quantumFuelRequirement * 1000?
      // Actually in SC DataForge, quantumFuelRequirement is units per Mm (1e6 m) where 1 SCU = 1000 units:
      // 0.03864 * 1000 = 38.64 units/Gm -> 1000 / 38.64 = ~25.9 Gm/SCU!
      if (typeof qd.quantumFuelRequirement === 'number' && qd.quantumFuelRequirement > 0) {
        stats.qtFuelEfficiency = Math.round(1 / qd.quantumFuelRequirement);
      }
    }
  }

  if (category === 'Jump Module') {
    const jd = comps.find((c) => c._Type_ === 'SCItemJumpDriveParams');
    if (jd) {
      if (jd.alignmentRate > 0) stats.jumpAlignRate = round(jd.alignmentRate, 2);
      if (jd.tuningRate > 0) stats.jumpTuneRate = round(jd.tuningRate, 2);
      if (jd.fuelUsageEfficiencyMultiplier > 0) {
        stats.jumpFuelEff = round(jd.fuelUsageEfficiencyMultiplier, 2);
      }
    }
  }

  if (category === 'Radar') {
    const rad = comps.find((c) => c._Type_ === 'SCItemRadarComponentParams');
    if (rad) {
      if (typeof rad.pingProperties?.cooldownTime === 'number' && rad.pingProperties.cooldownTime >= 0) {
        stats.radarCooldown = round(rad.pingProperties.cooldownTime, 1);
      }
      if (Array.isArray(rad.signatureDetection) && rad.signatureDetection.length >= 3) {
        const ir = rad.signatureDetection[0]?.sensitivity;
        const em = rad.signatureDetection[1]?.sensitivity;
        const cs = rad.signatureDetection[2]?.sensitivity;
        if (typeof ir === 'number' && ir > 0) stats.radarSensIr = round(ir, 2);
        if (typeof em === 'number' && em > 0) stats.radarSensEm = round(em, 2);
        if (typeof cs === 'number' && cs > 0) stats.radarSensCs = round(cs, 2);
      }
    }
  }

  if (category === 'Weapon') {
    const wc = comps.find((c) => c._Type_ === 'SCItemWeaponComponentParams');
    const ac = comps.find((c) => c._Type_ === 'SAmmoContainerComponentParams');
    const ammoRef = normalizeRecordPath(ac?.ammoParamsRecord);
    const ammo = ammoRef ? ammoByPath.get(ammoRef) : undefined;
    const wf = extractWeaponFireStats(wc);

    const wType = inferWeaponType(displayName, ammo, description);
    if (wType) stats.weaponType = wType;
    if (wf.rpm && wf.rpm > 0) stats.rpm = Math.round(wf.rpm);
    if (ammo?.speed) stats.ammoSpeed = ammo.speed;
    if (ammo?.range) stats.weaponRange = ammo.range;
    else if (wf.beamMaxRange) stats.weaponRange = Math.round(wf.beamMaxRange);

    if (ammo?.damage) {
      const alpha = round(ammo.damage * (wf.pellets || 1), 1);
      stats.alphaDamage = alpha;
      if (wf.rpm && wf.rpm > 0) {
        stats.burstDps = round(alpha * (wf.rpm / 60), 1);
      }
    } else if (wf.beamDamagePerSec) {
      stats.burstDps = round(wf.beamDamagePerSec, 1);
    }
  }

  if (category === 'Mining Laser') {
    const ml = comps.find((c) => c._Type_ === 'SEntityComponentMiningLaserParams');
    const wc = comps.find((c) => c._Type_ === 'SCItemWeaponComponentParams');
    const pc = comps.find((c) => c._Type_ === 'SItemPortContainerComponentParams');
    const wf = extractWeaponFireStats(wc);
    if (wf.beamDamagePerSec) stats.miningPowerMax = Math.round(wf.beamDamagePerSec);
    if (wf.beamMaxRange) stats.miningMaxRange = Math.round(wf.beamMaxRange);
    if (pc && Array.isArray(pc.Ports)) {
      const modSlots = pc.Ports.filter(
        (p) =>
          Array.isArray(p.Types) &&
          p.Types.some((t) => String(t.Type || '').toLowerCase() === 'miningmodifier'),
      ).length;
      if (modSlots > 0) stats.miningModuleSlots = modSlots;
    }
    if (ml?.miningLaserModifiers) {
      const mods = ml.miningLaserModifiers;
      if (typeof mods.resistanceModifier?.value === 'number') {
        stats.miningResistance = round(mods.resistanceModifier.value, 1);
      }
      if (typeof mods.laserInstability?.value === 'number') {
        stats.miningInstability = round(mods.laserInstability.value, 1);
      }
    }
  }

  if (category === 'Mining Module') {
    const modComp = comps.find((c) => c._Type_ === 'EntityComponentAttachableModifierParams');
    const firstMod = modComp?.modifiers?.[0];
    if (firstMod) {
      const life = firstMod.modifierLifetime?.lifetime;
      if (typeof life === 'number' && life > 0) {
        stats.miningModDuration = round(life, 1);
        stats.miningModType = 'Active';
      } else {
        stats.miningModType = 'Passive';
      }
      const dmgMult = firstMod.weaponModifier?.weaponStats?.damageMultiplier;
      if (typeof dmgMult === 'number' && dmgMult !== 1) {
        stats.miningModPower = Math.round(dmgMult * 100);
      }
    }
  }

  if (category === 'Missile') {
    const mp = comps.find((c) => c._Type_ === 'SCItemMissileParams');
    if (mp) {
      if (mp.targetingParams?.trackingSignalType) {
        stats.missileSignalType = mp.targetingParams.trackingSignalType;
      }
      if (typeof mp.targetingParams?.lockTime === 'number' && mp.targetingParams.lockTime >= 0) {
        stats.missileLockTime = round(mp.targetingParams.lockTime, 2);
      }
      if (typeof mp.targetingParams?.lockRangeMax === 'number' && mp.targetingParams.lockRangeMax > 0) {
        stats.missileRange = Math.round(mp.targetingParams.lockRangeMax);
      }
      if (typeof mp.GCSParams?.linearSpeed === 'number' && mp.GCSParams.linearSpeed > 0) {
        stats.missileSpeed = Math.round(mp.GCSParams.linearSpeed);
      }
      const d = mp.explosionParams?.damage;
      if (d) {
        const total =
          (Number(d.DamagePhysical) || 0) +
          (Number(d.DamageEnergy) || 0) +
          (Number(d.DamageDistortion) || 0) +
          (Number(d.DamageThermal) || 0);
        if (total > 0) stats.missileDamage = Math.round(total);
      }
    }
  }

  if (category === 'Missile Rack') {
    const pc = comps.find((c) => c._Type_ === 'SItemPortContainerComponentParams');
    if (pc && Array.isArray(pc.Ports)) {
      const missilePorts = pc.Ports.filter(
        (p) =>
          String(p.Name || '').toLowerCase().includes('missile') ||
          String(p.Name || '').toLowerCase().includes('bomb') ||
          (Array.isArray(p.Types) &&
            p.Types.some((t) => /^(missile|bomb|torpedo)/i.test(String(t.Type || '')))),
      );
      if (missilePorts.length > 0) {
        stats.rackMissileCount = missilePorts.length;
        const maxSz = Math.max(...missilePorts.map((p) => Number(p.MaxSize) || 0));
        if (maxSz > 0) stats.rackMissileSize = maxSz;
      }
    }
  }

  if (category === 'Turret') {
    const pc = comps.find((c) => c._Type_ === 'SItemPortContainerComponentParams');
    if (pc && Array.isArray(pc.Ports)) {
      const weaponPorts = pc.Ports.filter(
        (p) =>
          Array.isArray(p.Types) &&
          p.Types.some((t) =>
            /^(weapongun|weaponmining|salvagehead|tractorbeam|missilelauncher)/i.test(String(t.Type || '')),
          ),
      );
      if (weaponPorts.length > 0) {
        stats.turretMounts = weaponPorts.length;
        const maxSz = Math.max(...weaponPorts.map((p) => Number(p.MaxSize) || 0));
        if (maxSz > 0) stats.turretMaxSize = maxSz;
      }
    }
  }

  return stats;
}

// ============================================================================
// Step 6: Index All Entities (Items + Vehicles)
// ============================================================================

function loadAllEntities(locMap, manufacturers, ammoByPath, craftablePaths, uex) {
  const byPath = new Map();
  const byClassName = new Map();
  const byUuid = new Map();

  const entityDirs = [
    path.join(DCB_OUT_DIR, 'libs', 'foundry', 'records', 'entities', 'scitem', 'ships'),
    path.join(DCB_OUT_DIR, 'libs', 'foundry', 'records', 'entities', 'scitem', 'vehicles'),
    path.join(DCB_OUT_DIR, 'libs', 'foundry', 'records', 'entities', 'scitem', 'cargo'),
    path.join(DCB_OUT_DIR, 'libs', 'foundry', 'records', 'entities', 'spaceships'),
    path.join(DCB_OUT_DIR, 'libs', 'foundry', 'records', 'entities', 'groundvehicles'),
  ];

  const allFiles = [];
  for (const d of entityDirs) walkJsonFiles(d, allFiles);
  log(`Parsing ${allFiles.length.toLocaleString()} entity records...`);

  const vehicles = [];
  const catalogItems = [];

  for (const file of allFiles) {
    let rec;
    try {
      rec = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch {
      continue;
    }
    const val = rec._RecordValue_;
    if (!val || !Array.isArray(val.Components)) continue;

    const relPath = path.relative(DCB_OUT_DIR, file).replace(/\\/g, '/').toLowerCase();
    const uuid = rec._RecordId_;
    const className = String(rec._RecordName_ || '').replace(/^EntityClassDefinition\./i, '');
    const comps = val.Components.filter(Boolean);

    const attachDef = comps.find((c) => c._Type_ === 'SAttachableComponentParams')?.AttachDef;
    const vcp = comps.find((c) => c._Type_ === 'VehicleComponentParams');
    const loadoutComp = comps.find((c) => c._Type_ === 'SEntityComponentDefaultLoadoutParams');
    const portComp = comps.find((c) => c._Type_ === 'SItemPortContainerComponentParams');

    const mfrRef = normalizeRecordPath(vcp?.manufacturer || attachDef?.Manufacturer);
    const mfr = mfrRef ? manufacturers.byPath.get(mfrRef) : undefined;

    const isVehicle =
      Boolean(vcp) &&
      (relPath.includes('/entities/spaceships/') || relPath.includes('/entities/groundvehicles/'));

    const rawLocName = isVehicle
      ? localize(locMap, vcp.vehicleName) || localize(locMap, attachDef?.Localization?.Name)
      : localize(locMap, attachDef?.Localization?.Name);
    const rawLocDesc = isVehicle
      ? localize(locMap, vcp.vehicleDescription) || localize(locMap, attachDef?.Localization?.Description)
      : localize(locMap, attachDef?.Localization?.Description);

    const { cleanDesc, itemClass, gradeFromDesc } = parseMetadataFromDescription(rawLocDesc);

    const rawType = attachDef?.Type || (isVehicle ? 'Vehicle' : '');
    const subType = attachDef?.SubType || '';
    const category = rawType ? mapRawTypeToCategory(rawType, subType) : null;
    const size = typeof attachDef?.Size === 'number' && attachDef.Size >= 0 ? attachDef.Size : undefined;
    const numericGrade = typeof attachDef?.Grade === 'number' ? GRADE_MAP[attachDef.Grade] : undefined;
    const grade = itemClass ? gradeFromDesc || numericGrade : undefined;

    const entity = {
      uuid,
      relPath,
      className,
      isVehicle,
      isGroundVehicle: relPath.includes('/entities/groundvehicles/'),
      name: rawLocName || className,
      description: cleanDesc,
      rawType,
      subType,
      category,
      size,
      grade,
      itemClass,
      manufacturer: mfr?.name,
      manufacturerCode: mfr?.code || '',
      vcp,
      loadoutEntries: loadoutComp?.loadout?.entries || [],
      dcbPorts: portComp?.Ports || [],
      isCraftable: craftablePaths.has(relPath),
      rec,
    };

    byPath.set(relPath, entity);
    if (className) byClassName.set(className.toLowerCase(), entity);
    if (uuid) byUuid.set(uuid.toLowerCase(), entity);

    if (isVehicle) {
      vehicles.push(entity);
    } else if (
      category &&
      CATALOG_CATEGORIES.has(category) &&
      !isInternalDebugName(entity.name) &&
      !/template|test_|_test|dummy|debug|npc_|ai_|placeholder/i.test(className)
    ) {
      const shops =
        uex.byUuid.get(uuid.toLowerCase()) ||
        uex.byName.get(entity.name.toLowerCase()) ||
        [];
      const stats = extractItemStats(rec, category, ammoByPath, entity.name, rawLocDesc);

      catalogItems.push({
        uuid,
        name: entity.name,
        category,
        rawType,
        ...(size != null ? { size } : {}),
        ...(grade ? { grade } : {}),
        ...(itemClass ? { itemClass } : {}),
        ...(mfr?.name ? { manufacturer: mfr.name } : {}),
        ...(cleanDesc ? { description: cleanDesc } : {}),
        ...(entity.isCraftable ? { isCraftable: true } : {}),
        shops,
        ...(shops.length > 0 ? { lowestPrice: shops[0].priceBuy } : {}),
        stats,
      });
    }
  }

  return { byPath, byClassName, byUuid, vehicles, catalogItems };
}

// ============================================================================
// Step 7: Walk Vehicle Port Trees & Build Stock Profiles + Compatibility Index
// ============================================================================

function resolveLoadoutEntity(entry, entityIndex) {
  if (!entry) return null;
  if (entry.entityClassReference) {
    const norm = normalizeRecordPath(entry.entityClassReference);
    if (norm && entityIndex.byPath.has(norm)) return entityIndex.byPath.get(norm);
  }
  if (entry.entityClassName && typeof entry.entityClassName === 'string') {
    const key = entry.entityClassName.trim().toLowerCase();
    if (key && entityIndex.byClassName.has(key)) return entityIndex.byClassName.get(key);
  }
  return null;
}

function buildDcbPortMap(dcbPorts) {
  const map = new Map();
  if (!Array.isArray(dcbPorts)) return map;
  for (const p of dcbPorts) {
    if (!p?.Name) continue;
    const flags = String(p.Flags || '').toLowerCase();
    const isUneditable = /(?:^|\s)\$?uneditable(?:\s|$)/i.test(flags);
    const types = Array.isArray(p.Types)
      ? p.Types.filter((t) => t?.Type).map((t) => ({
          type: String(t.Type),
          subtypes: Array.isArray(t.SubTypes) ? t.SubTypes.map(String) : [],
        }))
      : [];
    map.set(String(p.Name).toLowerCase(), {
      name: String(p.Name),
      minSize: typeof p.MinSize === 'number' && p.MinSize >= 0 ? p.MinSize : undefined,
      maxSize: typeof p.MaxSize === 'number' && p.MaxSize >= 0 ? p.MaxSize : undefined,
      flags,
      editable: !isUneditable,
      types,
    });
  }
  return map;
}

function extractVehicleTree(vehicleEntity, entityIndex, xmlIndex, locMap, visitedVehicles = new Set()) {
  const stockCounts = new Map();
  const slotMap = new Map();
  const compatStockMap = new Map();
  const attachedVehicles = new Map();

  function recordStock(item, sourceShip) {
    const category = item.category;
    const itemName = (item.name || '').trim();
    const isPlaceholder = itemName.includes('PLACEHOLDER');
    const isDebugSnake = /^[a-z0-9]+_[a-z0-9_]+$/i.test(itemName);
    const keepItem =
      category !== null &&
      itemName.length > 0 &&
      !isDebugSnake &&
      (!isPlaceholder || category === 'Docking Collar') &&
      !(category === 'Turret' && itemName === 'Remote Turret') &&
      category !== 'Livery';

    if (!keepItem || !category) return;

    const cleanName = isPlaceholder ? '<= PLACEHOLDER' : itemName;
    const key = `${category}::${cleanName.toLowerCase()}::${sourceShip || ''}`;
    const existing = stockCounts.get(key);
    if (existing) {
      existing.quantity += 1;
      if (!existing.itemClass && item.itemClass) existing.itemClass = item.itemClass;
      if (!existing.grade && item.grade) existing.grade = item.grade;
    } else {
      stockCounts.set(key, {
        name: cleanName,
        quantity: 1,
        category,
        rawType: item.rawType || category,
        ...(item.size != null ? { size: item.size } : {}),
        ...(item.grade ? { grade: item.grade } : {}),
        ...(item.itemClass ? { itemClass: item.itemClass } : {}),
        ...(sourceShip ? { sourceShip } : {}),
      });
    }
  }

  function recordCompatPort(portDef, equippedItem, isEditable, sourceShip) {
    // 1. Record equipped stock component (including locked/bespoke)
    if (
      equippedItem &&
      equippedItem.category &&
      !SKIP_PORT_CATEGORIES.has(equippedItem.category) &&
      equippedItem.name &&
      !equippedItem.name.includes('PLACEHOLDER') &&
      !isInternalDebugName(equippedItem.name)
    ) {
      const sz = equippedItem.size ?? portDef?.maxSize;
      const stockKey = `${equippedItem.category}::${equippedItem.uuid}::${sz ?? ''}`;
      const prev = compatStockMap.get(stockKey);
      if (prev) {
        prev.entry.quantity += 1;
        if (isEditable) prev.hasEditable = true;
      } else {
        compatStockMap.set(stockKey, {
          entry: {
            uuid: equippedItem.uuid,
            name: equippedItem.name,
            category: equippedItem.category,
            ...(sz != null ? { size: sz } : {}),
            quantity: 1,
          },
          hasEditable: isEditable,
        });
      }
    }

    // 2. Record editable hardpoint slot for Part Finder
    if (!isEditable) return;

    let portCategory = null;
    if (portDef?.types?.length) {
      for (const t of portDef.types) {
        const mapped = mapRawTypeToCategory(t.type, t.subtypes?.[0] || '');
        if (mapped && !SKIP_PORT_CATEGORIES.has(mapped)) {
          portCategory = mapped;
          break;
        }
      }
    }
    if (!portCategory && equippedItem?.category && !SKIP_PORT_CATEGORIES.has(equippedItem.category)) {
      portCategory = equippedItem.category;
    }
    if (!portCategory) return;

    const minSize = portDef?.minSize ?? equippedItem?.size;
    const maxSize = portDef?.maxSize ?? equippedItem?.size;
    if (minSize == null || maxSize == null) return;

    const normMin = Math.min(minSize, maxSize);
    const normMax = Math.max(minSize, maxSize);
    const slotKey = `${portCategory}::${normMin}::${normMax}::${sourceShip || ''}`;
    let slot = slotMap.get(slotKey);
    if (!slot) {
      slot = {
        category: portCategory,
        minSize: normMin,
        maxSize: normMax,
        count: 0,
        stockItems: [],
        ...(sourceShip ? { sourceShip } : {}),
      };
      slotMap.set(slotKey, slot);
    }
    slot.count += 1;

    if (
      equippedItem &&
      equippedItem.name &&
      !equippedItem.name.includes('PLACEHOLDER') &&
      !isInternalDebugName(equippedItem.name)
    ) {
      const exists = slot.stockItems.some(
        (s) => s.name.toLowerCase() === equippedItem.name.toLowerCase(),
      );
      if (!exists) {
        slot.stockItems.push({
          uuid: equippedItem.uuid,
          name: equippedItem.name,
          ...(equippedItem.size != null ? { size: equippedItem.size } : {}),
          ...(equippedItem.grade ? { grade: equippedItem.grade } : {}),
          ...(equippedItem.itemClass ? { itemClass: equippedItem.itemClass } : {}),
        });
      }
    }
  }

  function walkEntity(entity, overrideEntries, sourceShip, depth = 0) {
    if (depth > 8 || !entity) return;

    // Build unified port definitions (XML ports + DCB SItemPortContainerComponentParams ports)
    const portDefs = new Map();
    if (entity.isVehicle && entity.vcp?.vehicleDefinition) {
      const xmlPorts = xmlIndex.getPortsForVehicleDef(
        entity.vcp.vehicleDefinition,
        entity.vcp.modification,
      );
      for (const [k, v] of xmlPorts) portDefs.set(k, v);
    }
    for (const [k, v] of buildDcbPortMap(entity.dcbPorts)) {
      // Merge with existing XML port (preferring richer min/max/types info)
      const prev = portDefs.get(k);
      if (!prev) {
        portDefs.set(k, v);
      } else {
        portDefs.set(k, {
          name: prev.name || v.name,
          minSize: v.minSize ?? prev.minSize,
          maxSize: v.maxSize ?? prev.maxSize,
          flags: v.flags || prev.flags,
          editable: prev.editable && v.editable,
          types: v.types.length > 0 ? v.types : prev.types,
        });
      }
    }

    // Build merged loadout map (entity's own default loadout + parent overrides)
    const loadoutByPort = new Map();
    for (const e of entity.loadoutEntries || []) {
      if (e?.itemPortName) loadoutByPort.set(e.itemPortName.toLowerCase(), e);
    }
    for (const e of overrideEntries || []) {
      if (e?.itemPortName) loadoutByPort.set(e.itemPortName.toLowerCase(), e);
    }

    // Iterate over every port (union of defined ports + loadout entries)
    const allPortKeys = new Set([...portDefs.keys(), ...loadoutByPort.keys()]);
    for (const portKey of allPortKeys) {
      if (portKey.includes('stored_pod')) continue;

      const portDef = portDefs.get(portKey);
      const loadoutEntry = loadoutByPort.get(portKey);
      const equipped = resolveLoadoutEntity(loadoutEntry, entityIndex);

      // Attached sub-vehicle (e.g., Drake Ironclad Command Module)
      if (equipped && equipped.isVehicle) {
        if (!visitedVehicles.has(equipped.uuid)) {
          visitedVehicles.add(equipped.uuid);
          const subName = equipped.name || equipped.className;
          attachedVehicles.set(equipped.uuid, subName);
          // Recurse into sub-vehicle
          walkEntity(equipped, loadoutEntry?.loadout?.entries, subName, depth + 1);
          // Also record the sub-vehicle itself as a Vehicle stock item (matches SC Loadout Estimate)
          stockCounts.set(`Vehicle::${subName.toLowerCase()}::${subName}`, {
            name: subName,
            quantity: 1,
            category: 'Vehicle',
            rawType: 'Vehicle',
            sourceShip: subName,
          });
        }
        continue;
      }

      const isEditable = portDef ? portDef.editable : true;

      if (equipped) {
        recordStock(equipped, sourceShip);
      }
      recordCompatPort(portDef, equipped, isEditable, sourceShip);

      // Recurse into equipped item's child ports & nested loadout (turrets, missile racks, QT->jump drive, mining arms)
      if (equipped) {
        const subOverrides = loadoutEntry?.loadout?.entries || [];
        if (equipped.dcbPorts.length > 0 || equipped.loadoutEntries.length > 0 || subOverrides.length > 0) {
          walkEntity(equipped, subOverrides, sourceShip, depth + 1);
        }
      }
    }
  }

  visitedVehicles.add(vehicleEntity.uuid);
  walkEntity(vehicleEntity, [], undefined, 0);

  const stockComponents = Array.from(stockCounts.values());
  const compatStockComponents = Array.from(compatStockMap.values()).map(({ entry, hasEditable }) =>
    hasEditable ? entry : { ...entry, locked: true },
  );
  const slots = Array.from(slotMap.values());

  return {
    stockComponents,
    compatStockComponents,
    slots,
    attachedVehicles: Array.from(attachedVehicles.values()),
  };
}

// ============================================================================
// Main Pipeline
// ============================================================================

async function main() {
  const startTime = Date.now();
  const p4kPath = path.join(SC_DIR, 'Data.p4k');
  if (!SKIP_UNPACK && !fs.existsSync(p4kPath)) {
    throw new Error(`Data.p4k not found at: ${p4kPath}\nPass --sc-dir "<path>" to point to your StarCitizen LIVE/PTU folder.`);
  }

  const buildInfo = readBuildManifest(SC_DIR);
  log(`Target Star Citizen build: ${buildInfo.gameVersionCode} (${buildInfo.version}, branch: ${buildInfo.branch})`);

  if (!SKIP_UNPACK) {
    const sbExe = ensureStarBreaker();
    runStarBreakerUnpack(sbExe, p4kPath);
  } else {
    log('Skipping Data.p4k unpack (--skip-unpack); reusing .sc-extract/ cache.');
    ensureProgressionDcbUnpacked();
    ensureMiningDcbUnpacked();
  }

  const iniPath = path.join(RAW_DIR, 'Data', 'Localization', 'english', 'global.ini');
  if (!fs.existsSync(iniPath)) {
    throw new Error(`Localization file missing at ${iniPath}. Run without --skip-unpack first.`);
  }

  const locMap = loadLocalization(iniPath);
  const manufacturers = loadManufacturers(locMap);
  const ammoByPath = loadAmmoParams();
  const craftablePaths = loadCraftableEntityPaths();
  const xmlIndex = loadVehicleXmlIndex();
  const uex = await loadUexPrices();

  const entityIndex = loadAllEntities(locMap, manufacturers, ammoByPath, craftablePaths, uex);

  // Filter & deduplicate playable vehicles
  log(`Processing ${entityIndex.vehicles.length} vehicle records...`);
  const bestVehicleByDisplay = new Map();

  for (const v of entityIndex.vehicles) {
    const stem = path.basename(v.relPath, '.json');
    if (NON_PLAYABLE_SHIP_RE.test(stem)) continue;
    if (!v.name || isInternalDebugName(v.name)) continue;

    const mfrCode = v.manufacturerCode || '';
    const mfrName = v.manufacturer || mfrCode || 'Unknown Manufacturer';
    const displayName = formatDisplayName(v.name, mfrCode);
    const key = normalizeShipMatchKey(displayName);
    if (!key) continue;

    const tree = extractVehicleTree(v, entityIndex, xmlIndex, locMap);
    const hasData = tree.stockComponents.length > 0 || tree.slots.length > 0;

    const existing = bestVehicleByDisplay.get(key);
    const existingHasData =
      existing != null &&
      (existing.tree.stockComponents.length > 0 || existing.tree.slots.length > 0);

    // Prefer records with component data and shortest canonical className (base player variant)
    if (
      !existing ||
      (!existingHasData && hasData) ||
      (hasData === existingHasData && v.className.length < existing.v.className.length)
    ) {
      bestVehicleByDisplay.set(key, {
        v,
        displayName,
        mfrCode,
        mfrName,
        tree,
      });
    }
  }

  const extractedAt = new Date().toISOString();
  const vehiclesList = [];
  const compatibilityList = [];
  const stockProfiles = {};

  const sortedVehicles = Array.from(bestVehicleByDisplay.values()).sort((a, b) =>
    a.displayName.localeCompare(b.displayName),
  );

  for (const { v, displayName, mfrCode, mfrName, tree } of sortedVehicles) {
    const role = localize(locMap, v.vcp?.vehicleRole) || (v.isGroundVehicle ? 'Ground Vehicle' : 'Spaceship');
    const career = localize(locMap, v.vcp?.vehicleCareer) || undefined;
    const sizeLabel = v.size != null ? `Size ${v.size}` : undefined;

    vehiclesList.push({
      uuid: v.uuid,
      name: v.name,
      displayName,
      className: v.className,
      manufacturer: mfrName,
      manufacturerCode: mfrCode,
      role,
    });

    compatibilityList.push({
      uuid: v.uuid,
      name: v.name,
      displayName,
      className: v.className,
      manufacturer: mfrName,
      manufacturerCode: mfrCode,
      role,
      slots: tree.slots,
      stockComponents: tree.compatStockComponents,
    });

    stockProfiles[v.uuid] = {
      uuid: v.uuid,
      name: v.name,
      manufacturer: mfrName,
      role,
      ...(career ? { career } : {}),
      ...(sizeLabel ? { size: sizeLabel } : {}),
      fetchedAt: extractedAt,
      gameVersion: buildInfo.gameVersionCode,
      ...(tree.attachedVehicles.length > 0 ? { attachedVehicles: tree.attachedVehicles } : {}),
      stockComponents: tree.stockComponents,
    };
  }

  // Deduplicate catalog items by category + lowercase name + size (preferring items with shops, class/grade, stats)
  const itemDedup = new Map();
  for (const item of entityIndex.catalogItems) {
    const key = `${item.category}::${item.name.toLowerCase()}::${item.size ?? ''}`;
    const prev = itemDedup.get(key);
    const score = (it) =>
      (it.shops.length > 0 ? 100 : 0) +
      (it.itemClass ? 10 : 0) +
      (it.grade ? 5 : 0) +
      Object.keys(it.stats).length;
    if (!prev || score(item) > score(prev)) {
      itemDedup.set(key, item);
    }
  }

  const gradeOrder = { A: 0, B: 1, C: 2, D: 3 };
  const componentsList = Array.from(itemDedup.values()).sort((a, b) => {
    if (a.category !== b.category) return a.category.localeCompare(b.category);
    const aShop = a.shops.length > 0 ? 0 : 1;
    const bShop = b.shops.length > 0 ? 0 : 1;
    if (aShop !== bShop) return aShop - bShop;
    const ga = a.grade ? (gradeOrder[a.grade] ?? 4) : 4;
    const gb = b.grade ? (gradeOrder[b.grade] ?? 4) : 4;
    if (ga !== gb) return ga - gb;
    return a.name.localeCompare(b.name);
  });

  // Compute category breakdown
  const categoryCounts = {};
  let pricedComponentCount = 0;
  let craftableComponentCount = 0;
  for (const c of componentsList) {
    categoryCounts[c.category] = (categoryCounts[c.category] || 0) + 1;
    if (c.shops.length > 0) pricedComponentCount++;
    if (c.isCraftable) craftableComponentCount++;
  }

  // Extract Factions, Missions, and Crafting Blueprints
  const progression = extractProgressionData({
    dcbDir: DCB_OUT_DIR,
    locMap,
    localize,
    manufacturers,
    componentsList,
    log,
  });

  // Extract Mining & Harvestable Resource Guide
  const mining = extractMiningData({
    dcbDir: DCB_OUT_DIR,
    resolveLoc: (key) => localize(locMap, key),
    log,
  });

  // Write output JSON files to public/data/
  fs.mkdirSync(OUT_DATA_DIR, { recursive: true });

  const manifest = {
    schemaVersion: 2,
    source: 'local-p4k',
    extractor: `StarBreaker ${STARBREAKER_VERSION}`,
    gameVersion: buildInfo.gameVersionCode,
    buildVersion: buildInfo.version,
    branch: buildInfo.branch,
    channel: buildInfo.channel,
    buildDate: buildInfo.buildDate,
    extractedAt,
    uexSyncedAt: uex.syncedAt,
    counts: {
      vehicles: vehiclesList.length,
      vehiclesWithStock: Object.values(stockProfiles).filter((p) => p.stockComponents.length > 0).length,
      components: componentsList.length,
      componentsWithUexPrices: pricedComponentCount,
      craftableComponents: craftableComponentCount,
      byCategory: categoryCounts,
      factions: progression.factions.length,
      missions: progression.missions.length,
      blueprints: progression.blueprints.length,
      blueprintsWithMissions: progression.blueprints.filter((b) => b.missionSources.length > 0).length,
      miningLocations: mining.locations.length,
      miningMaterials: mining.materials.length,
    },
  };

  const writeJson = (filename, data, pretty = false) => {
    const outPath = path.join(OUT_DATA_DIR, filename);
    const json = pretty ? JSON.stringify(data, null, 2) : JSON.stringify(data);
    fs.writeFileSync(outPath, json, 'utf8');
    const kb = (Buffer.byteLength(json, 'utf8') / 1024).toFixed(1);
    log(`Wrote public/data/${filename} (${kb} KB)`);
  };

  writeJson('manifest.json', manifest, true);
  writeJson('vehicles.json', vehiclesList);
  writeJson('compatibility.json', compatibilityList);
  writeJson('stock-profiles.json', stockProfiles);
  writeJson('components.json', componentsList);
  writeJson('factions.json', progression.factions);
  writeJson('missions.json', progression.missions);
  writeJson('blueprints.json', progression.blueprints);
  writeJson('mining.json', mining);

  const elapsedSec = ((Date.now() - startTime) / 1000).toFixed(1);
  log(`\nDone in ${elapsedSec}s!`);
  log(`  Game Version : ${manifest.gameVersion} (${manifest.buildVersion})`);
  log(`  Vehicles     : ${manifest.counts.vehicles} (${manifest.counts.vehiclesWithStock} with stock loadouts)`);
  log(`  Components   : ${manifest.counts.components} (${pricedComponentCount} with UEX shop prices, ${craftableComponentCount} craftable)`);
  log(`  Factions     : ${manifest.counts.factions}`);
  log(`  Missions     : ${manifest.counts.missions}`);
  log(`  Blueprints   : ${manifest.counts.blueprints} (${manifest.counts.blueprintsWithMissions} linked to missions)`);
  log(`  Mining       : ${manifest.counts.miningLocations} locations, ${manifest.counts.miningMaterials} resources/materials`);
}

main().catch((err) => {
  console.error('[sc-extract] ERROR:', err);
  process.exit(1);
});
