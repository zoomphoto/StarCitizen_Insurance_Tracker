/**
 * Star Citizen Mining & Harvestable Resource Extraction Module
 *
 * Extracts from unpacked Game2.dcb JSON records + global.ini:
 *  - Locations (HarvestableProviderPreset) across Stanton, Pyro & Nyx
 *    with per-method & combined spawn probabilities, RS signatures,
 *    clustering chances/sizes, rock compositions, mining difficulty stats,
 *    and crafting quality ranges -> public/data/mining.json
 */

import fs from 'node:fs';
import path from 'node:path';

export const MINING_DCB_FILTERS = [
  ['**/harvestable/**', 'Exporting harvestable provider, cluster & node presets from Game2.dcb...'],
  ['**/mining/**', 'Exporting mining elements, compositions & global params from Game2.dcb...'],
  ['**/entities/mineable/**', 'Exporting mineable rock entities from Game2.dcb...'],
  ['**/entities/scitem/harvestables/**', 'Exporting harvestable plant entities from Game2.dcb...'],
  ['**/entities/salvagable/**', 'Exporting salvageable derelict entities from Game2.dcb...'],
  ['**/entities/scitem/salvageablerepairable/**', 'Exporting ship debris entities from Game2.dcb...'],
  ['**/crafting/qualitydistribution/**', 'Exporting material quality distributions from Game2.dcb...'],
  ['**/starmap/**', 'Exporting starmap locations from Game2.dcb...'],
];

// ============================================================================
// Helpers
// ============================================================================

function walkJsonFiles(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkJsonFiles(full, out);
    else if (entry.name.endsWith('.json')) out.push(full);
  }
  return out;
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

function makeRecordLoader(dcbDir) {
  const cache = new Map();
  return function loadRecord(ref) {
    const rel = normalizeRecordPath(ref);
    if (!rel) return null;
    if (cache.has(rel)) return cache.get(rel);
    const full = path.join(dcbDir, rel);
    if (!fs.existsSync(full)) {
      cache.set(rel, null);
      return null;
    }
    try {
      const parsed = JSON.parse(fs.readFileSync(full, 'utf8'));
      cache.set(rel, parsed);
      return parsed;
    } catch {
      cache.set(rel, null);
      return null;
    }
  };
}

function toUrlSlug(value, fallback = 'item') {
  const base = String(value || '')
    .toLowerCase()
    .replace(/[“”"'’`]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return base || fallback;
}

function round(n, decimals = 2) {
  if (!Number.isFinite(n)) return undefined;
  const f = 10 ** decimals;
  return Math.round(n * f) / f;
}

function isPlaceholderText(text) {
  if (!text) return true;
  const t = String(text).trim();
  if (!t) return true;
  if (
    t.includes('PLACEHOLDER') ||
    t.includes('LOC_UNINITIALIZED') ||
    t.includes('LOC_EMPTY') ||
    t.includes('generic_locations_blank')
  ) {
    return true;
  }
  if (t.startsWith('@')) return true;
  return false;
}

function humanizeIdentifier(raw) {
  return String(raw || '')
    .replace(/^.*\./, '')
    .replace(/^(HPP|Plant|Fruit|Mining|FPSMining|GroundVehicleMining|Salvage|Harvestable_Base)_/i, '')
    .replace(/_/g, ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/([a-zA-Z])(\d)/g, '$1 $2')
    .replace(/\s+/g, ' ')
    .trim();
}

function cleanResourceBaseName(displayName) {
  return String(displayName || '')
    .replace(/\s*\((Ore|Raw|Gem|Crystal|R)\)\s*$/i, '')
    .replace(/\s+(Ore|Raw)\s*$/i, '')
    .replace(/^Raw\s+/i, '')
    .trim();
}

// ============================================================================
// StarMap Name Index & Provider Preset Metadata
// ============================================================================

const PROVIDER_OVERRIDES = {
  // Nyx
  hpp_nyx_glaciemring: { name: 'Glaciem Ring', system: 'Nyx', locationType: 'Belt', starmapKey: 'glaciemring' },
  hpp_nyx_keegerbelt: { name: 'Keeger Belt', system: 'Nyx', locationType: 'Belt', starmapKey: 'keegerbelt' },
  // Pyro asteroid belts & clusters
  hpp_pyro_akirocluster: { name: 'Akiro Cluster', system: 'Pyro', locationType: 'Cluster', starmapKey: 'pyro_akirocluster' },
  hpp_pyro_deepspaceasteroids: { name: 'Pyro Deep Space Asteroids', system: 'Pyro', locationType: 'Cluster' },
  hpp_pyro_cool01: { name: 'Pyro Cool Cluster 01', system: 'Pyro', locationType: 'Cluster' },
  hpp_pyro_cool02: { name: 'Pyro Cool Cluster 02', system: 'Pyro', locationType: 'Cluster' },
  hpp_pyro_warm01: { name: 'Pyro Warm Cluster 01', system: 'Pyro', locationType: 'Cluster' },
  hpp_pyro_warm02: { name: 'Pyro Warm Cluster 02', system: 'Pyro', locationType: 'Cluster' },
  // Stanton belts, Lagrange & salvage zones
  hpp_aaronhalo: { name: 'Aaron Halo', system: 'Stanton', locationType: 'Belt' },
  hpp_stanton2c_belt: { name: 'Yela Asteroid Belt', system: 'Stanton', locationType: 'Belt', parentName: 'Crusader' },
  hpp_lagrange_a: { name: 'Lagrange Cluster A', system: 'Stanton', locationType: 'Lagrange' },
  hpp_lagrange_b: { name: 'Lagrange Cluster B', system: 'Stanton', locationType: 'Lagrange' },
  hpp_lagrange_c: { name: 'Lagrange Cluster C', system: 'Stanton', locationType: 'Lagrange' },
  hpp_lagrange_d: { name: 'Lagrange Cluster D', system: 'Stanton', locationType: 'Lagrange' },
  hpp_lagrange_e: { name: 'Lagrange Cluster E', system: 'Stanton', locationType: 'Lagrange' },
  hpp_lagrange_f: { name: 'Lagrange Cluster F', system: 'Stanton', locationType: 'Lagrange' },
  hpp_lagrange_g: { name: 'Lagrange Cluster G', system: 'Stanton', locationType: 'Lagrange' },
  hpp_lagrange_occupied: { name: 'Occupied Lagrange Clusters', system: 'Stanton', locationType: 'Lagrange' },
  asteroidcluster_low_yield: { name: 'Asteroid Cluster (Low Yield)', system: 'Stanton', locationType: 'Cluster' },
  asteroidcluster_medium_yield: { name: 'Asteroid Cluster (Medium Yield)', system: 'Stanton', locationType: 'Cluster' },
  hpp_resourcerush_gold: { name: 'Resource Rush — Gold', system: 'Stanton', locationType: 'Event' },
  hpp_resourcerush_gold_highdensity: { name: 'Resource Rush — Gold (High Density)', system: 'Stanton', locationType: 'Event' },
  hpp_shipgraveyard_001: { name: 'Ship Graveyard', system: 'Stanton', locationType: 'Salvage' },
  hpp_spacederelict_general: { name: 'Space Derelicts (General)', system: 'Stanton', locationType: 'Salvage' },
};

const PARENT_PLANET_BY_CODE = {
  stanton1: null,
  stanton1a: 'Hurston',
  stanton1b: 'Hurston',
  stanton1c: 'Hurston',
  stanton1d: 'Hurston',
  stanton2a: 'Crusader',
  stanton2b: 'Crusader',
  stanton2c: 'Crusader',
  stanton3a: 'ArcCorp',
  stanton3b: 'ArcCorp',
  stanton4: null,
  stanton4a: 'microTech',
  stanton4b: 'microTech',
  stanton4c: 'microTech',
  pyro1: null,
  pyro2: null,
  pyro3: null,
  pyro4: null,
  pyro5a: 'Pyro V',
  pyro5b: 'Pyro V',
  pyro5c: 'Pyro V',
  pyro5d: 'Pyro V',
  pyro5e: 'Pyro V',
  pyro5f: 'Pyro V',
  pyro6: null,
};

function loadStarMapInfo(dcbDir, resolveLoc) {
  const smDir = path.join(dcbDir, 'libs', 'foundry', 'records', 'starmap', 'pu');
  const namesByKey = new Map();
  const visibleBreakerStations = new Set();
  const keegerSocialStations = new Set();
  const glaciemTransitPoints = new Set();

  for (const file of walkJsonFiles(smDir)) {
    let parsed;
    try {
      parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch {
      continue;
    }
    const v = parsed?._RecordValue_;
    if (!v || v._Type_ !== 'StarMapObject') continue;
    const rawName = resolveLoc(v.name);
    if (isPlaceholderText(rawName)) continue;
    const clean = rawName.trim();

    const base = path.basename(file, '.json').toLowerCase().replace(/^starmapobject\./, '');
    namesByKey.set(base, clean);

    if (base.startsWith('asteroidclusterbase_nyx_rockcracker_sandbox_') && !v.hideInStarmap) {
      visibleBreakerStations.add(clean);
    } else if (base.startsWith('asteroidclusterbase_nyx_social_keeger_')) {
      keegerSocialStations.add(clean);
    } else if (base.startsWith('transitpoint_glaciem_') && !v.hideInStarmap) {
      glaciemTransitPoints.add(clean);
    }
  }

  return {
    namesByKey,
    visibleBreakerStations: [...visibleBreakerStations].sort(),
    keegerSocialStations: [...keegerSocialStations].sort(),
    glaciemTransitPoints: [...glaciemTransitPoints].sort(),
  };
}

function classifyProvider(filePath, provDir, starmapNames) {
  const rel = path.relative(provDir, filePath).replace(/\\/g, '/').toLowerCase();
  const key = path.basename(filePath, '.json').toLowerCase();

  let system = 'Stanton';
  if (rel.includes('/nyx/') || key.includes('nyx')) system = 'Nyx';
  else if (rel.includes('/pyro/') || key.includes('pyro')) system = 'Pyro';
  else if (rel.includes('/stanton/') || key.includes('stanton')) system = 'Stanton';

  const override = PROVIDER_OVERRIDES[key];
  if (override) {
    const smName = override.starmapKey ? starmapNames.get(override.starmapKey) : null;
    return {
      key,
      name: smName && !isPlaceholderText(smName) ? smName : override.name,
      system: override.system || system,
      locationType: override.locationType,
      parentName: override.parentName || undefined,
      starmapCode: override.starmapKey || key.replace(/^hpp_/, ''),
    };
  }

  // Standard planet / moon codes like hpp_stanton1a, hpp_pyro5e
  const bodyCode = key.replace(/^hpp_/, '');
  const smName = starmapNames.get(bodyCode);
  const isMoon = /^(stanton|pyro)\d+[a-z]$/i.test(bodyCode);
  const isPlanet = /^(stanton|pyro)\d+$/i.test(bodyCode);
  const locationType = isMoon
    ? 'Moon'
    : isPlanet
      ? 'Planet'
      : rel.includes('asteroidfield')
        ? 'Belt'
        : 'Cluster';

  return {
    key,
    name: smName || humanizeIdentifier(bodyCode),
    system,
    locationType,
    parentName: PARENT_PLANET_BY_CODE[bodyCode] || undefined,
    starmapCode: bodyCode,
  };
}

// ============================================================================
// Group Normalization
// ============================================================================

function mapGroupInfo(groupName) {
  const g = String(groupName || '').trim();
  if (g === 'SpaceShip_Mineables') {
    return { method: 'ship', groupLabel: 'Ship Mining' };
  }
  if (g === 'GroundVehicle_Mineables') {
    return { method: 'roc', groupLabel: 'ROC / Vehicle Mining' };
  }
  if (g === 'FPS_Mineables') {
    return { method: 'fps', groupLabel: 'FPS / Hand Mining' };
  }
  if (g === 'Harvestables' || g === 'Havestables') {
    return { method: 'harvest', groupLabel: 'Harvestables & Plants' };
  }
  if (g === 'Salvage_FreshDerelicts') {
    return { method: 'salvage', groupLabel: 'Derelict Salvage' };
  }
  if (g === 'Salvage_BrokenShips_Poor') {
    return { method: 'salvage', groupLabel: 'Debris (Small)' };
  }
  if (g === 'Salvage_BrokenShips_Normal') {
    return { method: 'salvage', groupLabel: 'Debris (Medium)' };
  }
  if (g === 'Salvage_BrokenShips_Elite') {
    return { method: 'salvage', groupLabel: 'Debris (Large)' };
  }
  return { method: 'other', groupLabel: humanizeIdentifier(g) || 'Other' };
}

// ============================================================================
// Resource Type Database & Quality Distributions
// ============================================================================

function loadResourceTypes(dcbDir, loadRecord, resolveLoc) {
  const byId = new Map();
  const byName = new Map();
  const rtPath = path.join(
    dcbDir,
    'libs',
    'foundry',
    'records',
    'resourcetypedatabase',
    'resourcetypedatabase.json',
  );
  if (!fs.existsSync(rtPath)) return { byId, byName };

  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(rtPath, 'utf8'));
  } catch {
    return { byId, byName };
  }

  function visit(node) {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      for (const item of node) visit(item);
      return;
    }
    if (node._Type_ === 'ResourceType' && node._RecordId_) {
      const displayName = resolveLoc(node.displayName);
      const cleanName = !isPlaceholderText(displayName)
        ? displayName.trim()
        : humanizeIdentifier(node._RecordName_);

      let baseQuality = null;
      const locationOverrides = new Map();

      const props = Array.isArray(node.properties) ? node.properties : [];
      for (const p of props) {
        if (p?._Type_ !== 'ResourceTypeCraftingData') continue;
        const distRef = p.qualityDistribution?.qualityDistributionRecord;
        if (distRef) {
          const distRec = loadRecord(distRef)?._RecordValue_?.qualityDistribution;
          if (distRec && Number.isFinite(distRec.min) && Number.isFinite(distRec.max)) {
            baseQuality = {
              min: Math.round(distRec.min),
              max: Math.round(distRec.max),
              mean: round(distRec.mean, 1),
              stddev: round(distRec.stddev, 1),
            };
          }
        }
        const ovrRef = p.qualityLocationOverride?.locationOverrideRecord;
        if (ovrRef) {
          const list = loadRecord(ovrRef)?._RecordValue_?.locationOverride?.locationOverrideList || [];
          for (const entry of list) {
            const locRel = normalizeRecordPath(entry?.location);
            const qd = entry?.qualityDistribution;
            if (!locRel || !qd || !Number.isFinite(qd.min) || !Number.isFinite(qd.max)) continue;
            const locBase = path.basename(locRel, '.json').replace(/^starmapobject\./, '');
            locationOverrides.set(locBase, {
              min: Math.round(qd.min),
              max: Math.round(qd.max),
              mean: round(qd.mean, 1),
              stddev: round(qd.stddev, 1),
            });
          }
        }
      }

      const info = {
        id: String(node._RecordId_).toLowerCase(),
        recordName: node._RecordName_ || '',
        displayName: cleanName,
        baseName: cleanResourceBaseName(cleanName) || cleanName,
        density: round(node.densityType?.densityUnit?.gramsPerCubicCentimeter, 2),
        baseQuality,
        locationOverrides,
      };
      byId.set(info.id, info);
      byName.set(info.recordName.toLowerCase(), info);
      return;
    }
    for (const val of Object.values(node)) {
      if (val && typeof val === 'object') visit(val);
    }
  }

  visit(parsed);
  return { byId, byName };
}

function resolveQualityForLocation(resourceInfo, system, starmapCode) {
  if (!resourceInfo) return null;
  const ovr = resourceInfo.locationOverrides;
  if (ovr && ovr.size > 0) {
    if (starmapCode && ovr.has(starmapCode.toLowerCase())) {
      return ovr.get(starmapCode.toLowerCase());
    }
    const sysKey = `${system.toLowerCase()}solarsystem`;
    if (ovr.has(sysKey)) {
      return ovr.get(sysKey);
    }
  }
  return resourceInfo.baseQuality || null;
}

// ============================================================================
// Difficulty Rating Helper
// ============================================================================

function computeDifficulty(instability, resistance, optimalWindowThinness) {
  // Combine instability, resistance, and window thinness into a clear Easy/Medium/Hard/Extreme tier
  const inst = Number.isFinite(instability) ? instability : 0;
  const res = Number.isFinite(resistance) ? resistance : 0;
  const thin = Number.isFinite(optimalWindowThinness) ? optimalWindowThinness : 0;

  // Score tuned against Star Citizen 5.0 MineableElement values
  // e.g. Aluminium/Iron/Ice: inst <= 200, res <= 0.15 => Easy
  //      Torite: inst=550, res=0.25, thin=2.1 => Hard
  //      Quantainium/Savrilium/Stileron: inst >= 700 or res >= 0.45 => Extreme / Very Hard
  const score = inst / 200 + res * 5 + thin * 0.5;
  if (score >= 6.0 || inst >= 800 || res >= 0.55) return 'Extreme';
  if (score >= 3.8 || inst >= 450 || res >= 0.25) return 'Hard';
  if (score >= 2.1 || inst >= 200 || res >= 0.15) return 'Medium';
  return 'Easy';
}

// ============================================================================
// Cluster & Entity Extraction
// ============================================================================

function extractClusterInfo(clusterRef, loadRecord) {
  const rec = loadRecord(clusterRef)?._RecordValue_;
  if (!rec) return null;
  const rawChance = Number(rec.probabilityOfClustering);
  // CIG mixes 0..1 and 0..100 across presets (e.g. Salvage uses 0.5 for 50%, ShipMineables uses 100.0 or 25.0)
  const chancePct = Number.isFinite(rawChance)
    ? round(rawChance <= 1 && rawChance > 0 ? rawChance * 100 : rawChance, 1)
    : undefined;

  const arr = Array.isArray(rec.clusterParamsArray) ? rec.clusterParamsArray : [];
  let minSize = Infinity;
  let maxSize = 0;
  for (const p of arr) {
    if (Number.isFinite(p.minSize)) minSize = Math.min(minSize, Math.round(p.minSize));
    if (Number.isFinite(p.maxSize)) maxSize = Math.max(maxSize, Math.round(p.maxSize));
  }
  if (!Number.isFinite(minSize) || maxSize <= 0) {
    return chancePct != null ? { chancePct } : null;
  }
  return {
    chancePct: chancePct ?? 100,
    minSize,
    maxSize,
  };
}

function extractEntitySignature(entityRecord) {
  const comps = entityRecord?._RecordValue_?.Components;
  if (!Array.isArray(comps)) return undefined;
  const sigComp = comps.find((c) => c?._Type_ === 'SSCSignatureSystemParams');
  const sigs = sigComp?.radarProperties?.baseSignatureParams?.signatures;
  if (!Array.isArray(sigs)) return undefined;
  // Index 4 is the primary RS (radar signature) channel for mineables/harvestables/salvage
  const rs = Number(sigs[4]);
  if (Number.isFinite(rs) && rs > 0) return Math.round(rs);
  const maxSig = Math.max(...sigs.map((v) => (Number.isFinite(Number(v)) ? Number(v) : 0)));
  return maxSig > 0 ? Math.round(maxSig) : undefined;
}

function extractEntityLocalizedName(entityRecord, resolveLoc) {
  const v = entityRecord?._RecordValue_;
  if (!v) return null;
  const comps = Array.isArray(v.Components) ? v.Components : [];
  const attach = comps.find((c) => c?._Type_ === 'SAttachableComponentParams');
  const attachName = resolveLoc(attach?.AttachDef?.Localization?.Name);
  if (!isPlaceholderText(attachName)) return attachName.trim();

  const uiData = Array.isArray(v.StaticEntityClassData)
    ? v.StaticEntityClassData.find((d) => d?._Type_ === 'EntityUIDisplayParams')
    : null;
  const uiName = resolveLoc(uiData?.displayName);
  if (!isPlaceholderText(uiName)) return uiName.trim();

  return null;
}

function cleanSalvageName(recordName, localizedName) {
  if (localizedName && !isPlaceholderText(localizedName)) return localizedName;
  const raw = String(recordName || '')
    .replace(/^.*\./, '')
    .replace(/^Salvage_ScrapPiece_ReclaimerMultiGeo$/i, 'Legacy Salvage Cluster')
    .replace(/^SalvageScrap_ReclaimerMultiGeo$/i, 'Legacy Salvage Cluster')
    .replace(/^Salvage_890$/i, '890 Jump Wreck')
    .replace(/^Salvage_C2$/i, 'C2 Hercules Wreck')
    .replace(/^Salvage_/i, '')
    .replace(/^SalvageableRepairable_ShipDebris_[SML]_/i, '');
  return humanizeIdentifier(raw);
}

// ============================================================================
// Main Extractor
// ============================================================================

export function extractMiningData({ dcbDir, resolveLoc, log = console.log }) {
  const loadRecord = makeRecordLoader(dcbDir);
  const provDir = path.join(dcbDir, 'libs', 'foundry', 'records', 'harvestable', 'providerpresets');

  if (!fs.existsSync(provDir)) {
    log('  [mining] providerpresets directory not found — skipping mining extraction.');
    return {
      locations: [],
      materials: [],
    };
  }

  const starmapInfo = loadStarMapInfo(dcbDir, resolveLoc);
  const starmapNames = starmapInfo.namesByKey;
  const resourceTypes = loadResourceTypes(dcbDir, loadRecord, resolveLoc);

  // Resolve exact Stanton & Pyro Lagrange station names from StarMapObjects
  const stLabel = (code, fallback) => starmapNames.get(code.toLowerCase()) || fallback;

  const qtLandmarksByPresetKey = {
    // Stanton Lagrange Clusters (verified directly from Data.p4k lagrangepoints/childclouds/*.socpak)
    hpp_lagrange_a: [
      stLabel('rr_hur_l1', 'HUR-L1 Green Glade Station'),
      stLabel('rr_hur_l4', 'HUR-L4 Melodic Fields Station'),
    ],
    hpp_lagrange_b: [
      stLabel('rr_cru_l4', 'CRU-L4 Shallow Fields Station'),
      stLabel('rr_arc_l5', 'ARC-L5 Yellow Core Station'),
      stLabel('rr_mic_l3', 'MIC-L3 Endless Odyssey Station'),
    ],
    hpp_lagrange_c: [
      stLabel('rr_hur_l5', 'HUR-L5 High Course Station'),
      'CRU-L3',
      stLabel('rr_mic_l1', 'MIC-L1 Shallow Frontier Station'),
      stLabel('rr_mic_l2', 'MIC-L2 Long Forest Station'),
      stLabel('rr_mic_l5', 'MIC-L5 Modern Icarus Station'),
    ],
    hpp_lagrange_d: [
      stLabel('rr_cru_l5', 'CRU-L5 Beautiful Glen Station'),
      stLabel('rr_arc_l3', 'ARC-L3 Modern Express Station'),
      stLabel('rr_mic_l4', 'MIC-L4 Red Crossroads Station'),
    ],
    hpp_lagrange_e: [
      stLabel('rr_hur_l3', 'HUR-L3 Thundering Express Station'),
      stLabel('rr_cru_l1', 'CRU-L1 Ambitious Dream Station'),
      'CRU-L2',
    ],
    hpp_lagrange_f: [
      stLabel('rr_hur_l2', 'HUR-L2 Faithful Dream Station'),
      stLabel('rr_arc_l1', 'ARC-L1 Wide Forest Station'),
      stLabel('rr_arc_l2', 'ARC-L2 Lively Pathway Station'),
      stLabel('rr_arc_l4', 'ARC-L4 Faint Glen Station'),
    ],
    hpp_lagrange_g: ['Unassigned / Mission Lagrange Preset'],
    hpp_lagrange_occupied: ['Occupied / Mission Lagrange Clusters'],
    asteroidcluster_low_yield: ['Random / Mission Asteroid Clusters (Low Yield)'],
    asteroidcluster_medium_yield: ['Random / Mission Asteroid Clusters (Medium Yield)'],
    hpp_aaronhalo: ['Between Crusader & ArcCorp (Bands 1–10)'],
    hpp_stanton2c_belt: ['Grim HEX', 'Yela Ring (OM-1 to OM-6)'],
    stanton_hathor_orbital_laser_sites: [
      'Aberdeen Orbital Laser Platforms (OLP / PAF)',
      'Daymar Orbital Laser Platforms (OLP / PAF)',
    ],
    stanton_klescher_prison_mines: ['Klescher Rehabilitation Facility (Aberdeen)'],
    stanton_caves: ['Hurston, Aberdeen, Daymar & microTech Surface Caves'],

    // Pyro Lagrange Clusters (verified directly from Data.p4k pyro/lagrangepoints/*.socpak)
    hpp_pyro_warm01: [
      'PYR1-L1',
      'PYR1-L3',
      'PYR1-L4',
      'PYR1-L5',
      'PYR2-L2',
      'PYR2-L3',
      `${stLabel('rr_p2_l4', 'Checkmate')} (PYR2-L4)`,
      'PYR2-L5',
    ],
    hpp_pyro_warm02: [
      `${stLabel('rr_p3_l1', 'Starlight Service Station')} (PYR3-L1)`,
      'PYR3-L2',
      `${stLabel('rr_p3_l3', 'Patch City')} (PYR3-L3)`,
      'PYR3-L4',
      'PYR3-L5',
    ],
    hpp_pyro_cool01: [
      'PYR5-L1',
      `${stLabel('rr_p5_l2', 'Gaslight')} (PYR5-L2)`,
      'PYR5-L3',
      `${stLabel('rr_p5_l4', "Rod's Fuel 'N Supplies")} (PYR5-L4)`,
      `${stLabel('rr_p5_l5', "Rat's Nest")} (PYR5-L5)`,
    ],
    hpp_pyro_cool02: [
      'PYR6-L2',
      `${stLabel('rr_p6_l3', 'Endgame')} (PYR6-L3)`,
      `${stLabel('rr_p6_l4', 'Dudley & Daughters')} (PYR6-L4)`,
      `${stLabel('rr_p6_l5', 'Megumi Refueling')} (PYR6-L5)`,
    ],
    hpp_pyro_deepspaceasteroids: ['PYR1-L2', 'PYR2-L1', 'PYR6-L1', 'Pyro Asteroid Bases (RAB)'],
    pyro_caves: ['Monox, Bloom, Pyro IV & Terminus Surface Caves'],
    pyro_lazarus_facilities: ['Lazarus Transport Hubs (Pyro I)'],

    // Nyx Belts & Breaker Stations (verified from nyxsystem.socpak & StarMapObjects)
    hpp_nyx_keegerbelt: [
      ...starmapInfo.visibleBreakerStations,
      ...starmapInfo.keegerSocialStations,
    ],
    hpp_nyx_glaciemring: ['Levski', ...starmapInfo.glaciemTransitPoints],
    nyx_qv_breaker_stations: [...starmapInfo.visibleBreakerStations],
  };

  const provFiles = walkJsonFiles(provDir).sort();
  const locations = [];
  const usedLocationSlugs = new Set();

  // Material master registry keyed by normalized material slug
  const materialMap = new Map();

  function registerMaterial({
    name,
    displayName,
    category,
    resourceTypeId,
    instability,
    resistance,
    optimalWindowThinness,
    difficulty,
    density,
  }) {
    const clean = cleanResourceBaseName(name || displayName) || name || displayName;
    const baseSlug = toUrlSlug(clean, 'material');
    let entry = materialMap.get(baseSlug);
    if (!entry) {
      entry = {
        id: baseSlug,
        slug: baseSlug,
        name: clean,
        displayName: displayName || clean,
        category, // 'ore' | 'roc' | 'fps' | 'harvest' | 'salvage'
        methods: new Set(),
        resourceTypeId: resourceTypeId || undefined,
        density: density ?? undefined,
        instability: instability ?? undefined,
        resistance: resistance ?? undefined,
        optimalWindowThinness: optimalWindowThinness ?? undefined,
        difficulty: difficulty || undefined,
        minQuality: Infinity,
        maxQuality: 0,
        locationIds: new Set(),
        systems: new Set(),
        maxGroupProbabilityPct: 0,
      };
      materialMap.set(baseSlug, entry);
    } else {
      // Prefer more specific mining category if encountered across categories
      if (entry.category === 'other' && category !== 'other') entry.category = category;
      if (!entry.resourceTypeId && resourceTypeId) entry.resourceTypeId = resourceTypeId;
      if (entry.density == null && density != null) entry.density = density;
      if (entry.instability == null && instability != null) entry.instability = instability;
      if (entry.resistance == null && resistance != null) entry.resistance = resistance;
      if (entry.optimalWindowThinness == null && optimalWindowThinness != null) {
        entry.optimalWindowThinness = optimalWindowThinness;
      }
      if (!entry.difficulty && difficulty) entry.difficulty = difficulty;
    }
    return entry;
  }

  for (const provFile of provFiles) {
    let parsed;
    try {
      parsed = JSON.parse(fs.readFileSync(provFile, 'utf8'));
    } catch {
      continue;
    }
    const v = parsed?._RecordValue_;
    if (!v || v._Type_ !== 'HarvestableProviderPreset') continue;

    const meta = classifyProvider(provFile, provDir, starmapNames);
    const rawGroups = (v.harvestableGroups || []).filter(
      (g) => Array.isArray(g.harvestables) && g.harvestables.length > 0 && Number(g.groupProbability) > 0,
    );
    if (rawGroups.length === 0) continue;

    const totalGroupProb = rawGroups.reduce((sum, g) => sum + (Number(g.groupProbability) || 0), 0);
    if (totalGroupProb <= 0) continue;

    let locSlug = toUrlSlug(meta.name, meta.key);
    if (usedLocationSlugs.has(locSlug)) {
      locSlug = toUrlSlug(`${meta.system}-${meta.name}`, meta.key);
    }
    let suffix = 2;
    while (usedLocationSlugs.has(locSlug)) {
      locSlug = `${toUrlSlug(meta.name, meta.key)}-${suffix++}`;
    }
    usedLocationSlugs.add(locSlug);

    const groupsOut = [];

    for (const group of rawGroups) {
      const { method, groupLabel } = mapGroupInfo(group.groupName);
      const groupProb = Number(group.groupProbability) || 0;
      const groupSharePct = round((groupProb / totalGroupProb) * 100, 2) ?? 0;

      const entries = group.harvestables || [];
      const totalRelProb = entries.reduce((sum, h) => sum + (Number(h.relativeProbability) || 0), 0);
      if (totalRelProb <= 0) continue;

      const deposits = [];

      // For debris groups with 9 identical-weight ship parts, aggregate cleanly if desired?
      // Actually keep each deposit or group debris parts so everything stays compact and readable.
      const isDebrisGroup = group.groupName.startsWith('Salvage_BrokenShips_');
      if (isDebrisGroup) {
        const first = entries[0];
        const entRec = loadRecord(first.harvestableEntityClass || loadRecord(first.harvestable)?._RecordValue_?.entityClass);
        const cluster = extractClusterInfo(first.clustering, loadRecord);
        const rsSignature = extractEntitySignature(entRec);
        const tierLabel = group.groupName.endsWith('Poor')
          ? 'Small Ship Debris'
          : group.groupName.endsWith('Normal')
            ? 'Medium Ship Debris'
            : 'Large Ship Debris';

        const matEntry = registerMaterial({
          name: tierLabel,
          displayName: `${tierLabel} (${entries.length} variants)`,
          category: 'salvage',
        });
        matEntry.methods.add('salvage');
        matEntry.locationIds.add(locSlug);
        matEntry.systems.add(meta.system);
        matEntry.maxGroupProbabilityPct = Math.max(matEntry.maxGroupProbabilityPct, 100);

        deposits.push({
          id: `${locSlug}::${toUrlSlug(group.groupName)}`,
          name: `${tierLabel} (${entries.length} parts)`,
          primaryMaterialSlug: matEntry.slug,
          method: 'salvage',
          groupProbabilityPct: 100,
          overallProbabilityPct: groupSharePct,
          rsSignature,
          cluster: cluster || undefined,
          composition: [],
        });

        groupsOut.push({
          groupName: group.groupName,
          groupLabel,
          method,
          groupProbabilityRaw: round(groupProb, 5),
          groupSharePct,
          deposits,
        });
        continue;
      }

      for (const h of entries) {
        const relProb = Number(h.relativeProbability) || 0;
        if (relProb <= 0) continue;
        const groupProbabilityPct = round((relProb / totalRelProb) * 100, 2) ?? 0;
        const overallProbabilityPct = round((groupSharePct * groupProbabilityPct) / 100, 3) ?? 0;

        const hpRec = loadRecord(h.harvestable);
        const entRef = hpRec?._RecordValue_?.entityClass || h.harvestableEntityClass;
        const entRec = loadRecord(entRef);
        const cluster = extractClusterInfo(h.clustering, loadRecord);
        const rsSignature = extractEntitySignature(entRec);

        const comps = Array.isArray(entRec?._RecordValue_?.Components)
          ? entRec._RecordValue_.Components
          : [];
        const mineComp = comps.find((c) => c?._Type_ === 'MineableParams');
        const compositionRec = mineComp ? loadRecord(mineComp.composition) : null;

        if (compositionRec?._RecordValue_?.compositionArray) {
          const compVal = compositionRec._RecordValue_;
          const rawDepositName = resolveLoc(compVal.depositName);
          const partsOut = [];

          for (const part of compVal.compositionArray) {
            const elemRec = loadRecord(part.mineableElement)?._RecordValue_;
            if (!elemRec) continue;
            const rtId = String(elemRec.resourceType?._RecordId_ || '').toLowerCase();
            const rtName = String(elemRec.resourceType?._RecordName_ || '').toLowerCase();
            const rtInfo = resourceTypes.byId.get(rtId) || resourceTypes.byName.get(rtName) || null;

            const elemDisplayName =
              rtInfo?.displayName ||
              humanizeIdentifier(part.mineableElement?.split('/').pop()?.replace('.json', ''));
            const elemBaseName = rtInfo?.baseName || cleanResourceBaseName(elemDisplayName) || elemDisplayName;

            const inst = round(elemRec.elementInstability, 1);
            const res = round(elemRec.elementResistance, 3);
            const thin = round(elemRec.elementOptimalWindowThinness, 2);
            const difficulty = computeDifficulty(inst, res, thin);

            const qBase = resolveQualityForLocation(rtInfo, meta.system, meta.starmapCode);
            const qScale = Number.isFinite(part.qualityScale) ? Number(part.qualityScale) : 1;
            const minQuality = qBase ? Math.max(1, Math.round(qBase.min * qScale)) : undefined;
            const maxQuality = qBase ? Math.max(1, Math.round(qBase.max * qScale)) : undefined;

            const matCategory =
              method === 'ship' ? 'ore' : method === 'roc' ? 'roc' : method === 'fps' ? 'fps' : 'other';

            const matEntry = registerMaterial({
              name: elemBaseName,
              displayName: elemDisplayName,
              category: matCategory,
              resourceTypeId: rtInfo?.id,
              instability: inst,
              resistance: res,
              optimalWindowThinness: thin,
              difficulty,
              density: rtInfo?.density,
            });
            matEntry.methods.add(method);
            matEntry.locationIds.add(locSlug);
            matEntry.systems.add(meta.system);
            if (minQuality != null) matEntry.minQuality = Math.min(matEntry.minQuality, minQuality);
            if (maxQuality != null) matEntry.maxQuality = Math.max(matEntry.maxQuality, maxQuality);

            partsOut.push({
              materialSlug: matEntry.slug,
              materialName: elemBaseName,
              displayName: elemDisplayName,
              probabilityPct: round((Number(part.probability) || 0) * 100, 1) ?? 100,
              minPct: round(part.minPercentage, 2) ?? 0,
              maxPct: round(part.maxPercentage, 2) ?? 0,
              qualityScale: round(qScale, 3) ?? 1,
              minQuality,
              maxQuality,
              difficulty,
              instability: inst,
              resistance: res,
            });
          }

          const primaryPart = partsOut[0];
          if (primaryPart) {
            const primaryMat = materialMap.get(primaryPart.materialSlug);
            if (primaryMat) {
              primaryMat.maxGroupProbabilityPct = Math.max(
                primaryMat.maxGroupProbabilityPct,
                groupProbabilityPct,
              );
            }
          }

          const depositName = !isPlaceholderText(rawDepositName)
            ? rawDepositName.trim()
            : primaryPart?.displayName ||
              humanizeIdentifier(hpRec?._RecordName_ || compositionRec._RecordName_);

          deposits.push({
            id: `${locSlug}::${method}::${toUrlSlug(depositName)}::${deposits.length}`,
            name: depositName,
            primaryMaterialSlug: primaryPart?.materialSlug || toUrlSlug(depositName),
            method,
            groupProbabilityPct,
            overallProbabilityPct,
            rsSignature,
            cluster: cluster || undefined,
            composition: partsOut,
          });
        } else if (method === 'harvest') {
          // Plants / organic harvestables (may also have subHarvestables like fruit_prota.json)
          const localizedName = extractEntityLocalizedName(entRec, resolveLoc);
          let plantName = localizedName || humanizeIdentifier(hpRec?._RecordName_ || entRec?._RecordName_);

          // Check subHarvestables for fruit/pod display name if plant base didn't have one
          const subList = hpRec?._RecordValue_?.subConfigBase?.subConfigManual?.subHarvestables;
          if (!localizedName && Array.isArray(subList) && subList.length > 0) {
            const subHp = loadRecord(subList[0].harvestable);
            const subEnt = loadRecord(subHp?._RecordValue_?.entityClass || subList[0].harvestableEntityClass);
            const subName = extractEntityLocalizedName(subEnt, resolveLoc);
            if (subName) plantName = subName;
          }

          const matEntry = registerMaterial({
            name: plantName,
            displayName: plantName,
            category: 'harvest',
          });
          matEntry.methods.add('harvest');
          matEntry.locationIds.add(locSlug);
          matEntry.systems.add(meta.system);
          matEntry.maxGroupProbabilityPct = Math.max(
            matEntry.maxGroupProbabilityPct,
            groupProbabilityPct,
          );

          deposits.push({
            id: `${locSlug}::harvest::${matEntry.slug}::${deposits.length}`,
            name: plantName,
            primaryMaterialSlug: matEntry.slug,
            method: 'harvest',
            groupProbabilityPct,
            overallProbabilityPct,
            rsSignature,
            cluster: cluster || undefined,
            composition: [],
          });
        } else if (method === 'salvage') {
          // Salvage derelicts
          const localizedName = extractEntityLocalizedName(entRec, resolveLoc);
          const salvageName = cleanSalvageName(hpRec?._RecordName_ || entRec?._RecordName_, localizedName);
          const matEntry = registerMaterial({
            name: salvageName,
            displayName: salvageName,
            category: 'salvage',
          });
          matEntry.methods.add('salvage');
          matEntry.locationIds.add(locSlug);
          matEntry.systems.add(meta.system);
          matEntry.maxGroupProbabilityPct = Math.max(
            matEntry.maxGroupProbabilityPct,
            groupProbabilityPct,
          );

          deposits.push({
            id: `${locSlug}::salvage::${matEntry.slug}::${deposits.length}`,
            name: salvageName,
            primaryMaterialSlug: matEntry.slug,
            method: 'salvage',
            groupProbabilityPct,
            overallProbabilityPct,
            rsSignature,
            cluster: cluster || undefined,
            composition: [],
          });
        }
      }

      if (deposits.length > 0) {
        deposits.sort((a, b) => b.groupProbabilityPct - a.groupProbabilityPct || a.name.localeCompare(b.name));
        groupsOut.push({
          groupName: group.groupName,
          groupLabel,
          method,
          groupProbabilityRaw: round(groupProb, 5),
          groupSharePct,
          deposits,
        });
      }
    }

    if (groupsOut.length > 0) {
      // Order groups nicely: Ship -> ROC -> FPS -> Harvest -> Salvage
      const methodOrder = { ship: 0, roc: 1, fps: 2, harvest: 3, salvage: 4, other: 5 };
      groupsOut.sort(
        (a, b) =>
          (methodOrder[a.method] ?? 9) - (methodOrder[b.method] ?? 9) ||
          b.groupSharePct - a.groupSharePct,
      );

      const qtLandmarks = qtLandmarksByPresetKey[meta.key];
      locations.push({
        id: locSlug,
        slug: locSlug,
        presetKey: meta.key,
        name: meta.name,
        system: meta.system,
        locationType: meta.locationType,
        parentName: meta.parentName,
        ...(qtLandmarks && qtLandmarks.length > 0 ? { qtLandmarks } : {}),
        methods: [...new Set(groupsOut.map((g) => g.method))],
        groups: groupsOut,
      });
    }
  }

  // ==========================================================================
  // Slot-Preset / Activity Mining Locations (Breaker Stations, Hathor, Caves)
  // ==========================================================================
  const slotDir = path.join(dcbDir, 'libs', 'foundry', 'records', 'harvestable', 'slotpresets');

  function inferMethodFromEntity(entRec, fallbackMethod = 'fps') {
    const recName = String(entRec?._RecordName_ || '').toLowerCase();
    if (recName.includes('groundvehicle')) return 'roc';
    if (recName.includes('fps')) return 'fps';
    if (recName.includes('asteroid') || recName.includes('surface')) return 'ship';
    return fallbackMethod;
  }

  function extractMineableDepositFromEntity({
    entRec,
    method,
    meta,
    locSlug,
    groupProbabilityPct,
    overallProbabilityPct,
    depositIndex,
  }) {
    const comps = Array.isArray(entRec?._RecordValue_?.Components)
      ? entRec._RecordValue_.Components
      : [];
    const mineComp = comps.find((c) => c?._Type_ === 'MineableParams');
    const compositionRec = mineComp ? loadRecord(mineComp.composition) : null;
    if (!compositionRec?._RecordValue_?.compositionArray) return null;

    const compVal = compositionRec._RecordValue_;
    const rawDepositName = resolveLoc(compVal.depositName);
    const rsSignature = extractEntitySignature(entRec);
    const partsOut = [];

    for (const part of compVal.compositionArray) {
      const elemRec = loadRecord(part.mineableElement)?._RecordValue_;
      if (!elemRec) continue;
      const rtId = String(elemRec.resourceType?._RecordId_ || '').toLowerCase();
      const rtName = String(elemRec.resourceType?._RecordName_ || '').toLowerCase();
      const rtInfo = resourceTypes.byId.get(rtId) || resourceTypes.byName.get(rtName) || null;

      const elemDisplayName =
        rtInfo?.displayName ||
        humanizeIdentifier(part.mineableElement?.split('/').pop()?.replace('.json', ''));
      const elemBaseName =
        rtInfo?.baseName || cleanResourceBaseName(elemDisplayName) || elemDisplayName;

      const inst = round(elemRec.elementInstability, 1);
      const res = round(elemRec.elementResistance, 3);
      const thin = round(elemRec.elementOptimalWindowThinness, 2);
      const difficulty = computeDifficulty(inst, res, thin);

      const qBase = resolveQualityForLocation(rtInfo, meta.system, meta.starmapCode);
      const qScale = Number.isFinite(part.qualityScale) ? Number(part.qualityScale) : 1;
      const minQuality = qBase ? Math.max(1, Math.round(qBase.min * qScale)) : undefined;
      const maxQuality = qBase ? Math.max(1, Math.round(qBase.max * qScale)) : undefined;

      const matCategory =
        method === 'ship' ? 'ore' : method === 'roc' ? 'roc' : method === 'fps' ? 'fps' : 'other';

      const matEntry = registerMaterial({
        name: elemBaseName,
        displayName: elemDisplayName,
        category: matCategory,
        resourceTypeId: rtInfo?.id,
        instability: inst,
        resistance: res,
        optimalWindowThinness: thin,
        difficulty,
        density: rtInfo?.density,
      });
      matEntry.methods.add(method);
      matEntry.locationIds.add(locSlug);
      matEntry.systems.add(meta.system);
      if (minQuality != null) matEntry.minQuality = Math.min(matEntry.minQuality, minQuality);
      if (maxQuality != null) matEntry.maxQuality = Math.max(matEntry.maxQuality, maxQuality);

      partsOut.push({
        materialSlug: matEntry.slug,
        materialName: elemBaseName,
        displayName: elemDisplayName,
        probabilityPct: round((Number(part.probability) || 0) * 100, 1) ?? 100,
        minPct: round(part.minPercentage, 2) ?? 0,
        maxPct: round(part.maxPercentage, 2) ?? 0,
        qualityScale: round(qScale, 3) ?? 1,
        minQuality,
        maxQuality,
        difficulty,
        instability: inst,
        resistance: res,
      });
    }

    const primaryPart = partsOut[0];
    if (!primaryPart) return null;

    const primaryMat = materialMap.get(primaryPart.materialSlug);
    if (primaryMat) {
      primaryMat.maxGroupProbabilityPct = Math.max(
        primaryMat.maxGroupProbabilityPct,
        groupProbabilityPct,
      );
    }

    const depositName = !isPlaceholderText(rawDepositName)
      ? rawDepositName.trim()
      : primaryPart.displayName;

    return {
      id: `${locSlug}::${method}::${toUrlSlug(depositName)}::${depositIndex}`,
      name: depositName,
      primaryMaterialSlug: primaryPart.materialSlug,
      method,
      groupProbabilityPct,
      overallProbabilityPct,
      rsSignature,
      composition: partsOut,
    };
  }

  function loadSlotPresetConfigs(relFile) {
    const full = path.join(slotDir, relFile);
    if (!fs.existsSync(full)) return [];
    let parsed;
    try {
      parsed = JSON.parse(fs.readFileSync(full, 'utf8'));
    } catch {
      return [];
    }
    const tagged = parsed?._RecordValue_?.multiConfig?.taggedConfigs;
    if (!Array.isArray(tagged)) return [];
    return tagged.map((tc) => {
      let sc = tc?.subConfig?.subConfigManual || null;
      if (!sc && tc?.subConfig?.subConfigRef) {
        sc = loadRecord(tc.subConfig.subConfigRef)?._RecordValue_?.subConfig || null;
      }
      return {
        slotName: String(tc?.name || ''),
        initProb: Number(sc?.initialSlotsProbability ?? 1),
        subHarvestables: Array.isArray(sc?.subHarvestables) ? sc.subHarvestables : [],
      };
    });
  }

  const SLOT_PRESET_LOCATIONS = [
    {
      key: 'nyx_qv_breaker_stations',
      name: 'QV Breaker Stations (Rock Cracker)',
      system: 'Nyx',
      locationType: 'Station',
      parentName: 'Glaciem Ring & Keeger Belt',
      starmapCode: 'asteroidclusterbase_nyx_rockcracker',
      groupSpecs: [
        {
          groupName: 'RCD_CrackedAsteroid',
          groupLabel: 'Ship Mining — Cracked Asteroid Chamber',
          method: 'ship',
          files: ['v3slotpreset_harvestable_rockcracker_asteroid.json'],
          slotFilter: () => true,
        },
        {
          groupName: 'RCD_SadaryxNodes',
          groupLabel: 'FPS Mining — Dedicated Sadaryx Nodes',
          method: 'fps',
          files: ['v3slotpreset_rockcracker.json'],
          slotFilter: (name) => /sadaryx/i.test(name),
        },
        {
          groupName: 'RCD_StationMineralNodes',
          groupLabel: 'FPS Mining — Station Mineral Nodes',
          method: 'fps',
          files: ['v3slotpreset_rockcracker.json'],
          slotFilter: (name) => /^minable\s+(rare|uncommon|common)$/i.test(name),
          normalizePerSlot: true,
        },
      ],
    },
    {
      key: 'stanton_hathor_orbital_laser_sites',
      name: 'Hathor Orbital Laser Sites',
      system: 'Stanton',
      locationType: 'Cave',
      parentName: 'Aberdeen & Daymar',
      starmapCode: 'stanton1b',
      groupSpecs: [
        {
          groupName: 'Hathor_GroundVehicle_Mineables',
          groupLabel: 'ROC / Vehicle Mining — Laser Cavern',
          method: 'roc',
          files: ['caves/loot_caves_unoccupied_sand_stanton_orbageddon.json'],
          slotFilter: (name) => /ground\s*mineables/i.test(name),
        },
        {
          groupName: 'Hathor_FPS_Mineables',
          groupLabel: 'FPS / Hand Mining — Laser Cavern',
          method: 'fps',
          files: ['caves/loot_caves_unoccupied_sand_stanton_orbageddon.json'],
          slotFilter: (name) => /fps\s*mineables/i.test(name),
        },
      ],
    },
    {
      key: 'stanton_caves',
      name: 'Stanton Caves',
      system: 'Stanton',
      locationType: 'Cave',
      starmapCode: 'stantonsolarsystem',
      groupSpecs: [
        {
          groupName: 'StantonCaves_FPS_Mineables',
          groupLabel: 'FPS / Hand Mining — Caves',
          method: 'fps',
          files: ['caves/loot_caves_unoccupied_rock_stanton.json'],
          slotFilter: (name) => /fps\s*mineables/i.test(name),
        },
      ],
    },
    {
      key: 'stanton_klescher_prison_mines',
      name: 'Klescher Prison Mines',
      system: 'Stanton',
      locationType: 'Cave',
      parentName: 'Aberdeen',
      starmapCode: 'stanton1b',
      groupSpecs: [
        {
          groupName: 'Klescher_FPS_Mineables',
          groupLabel: 'FPS / Hand Mining — Prison Tunnels',
          method: 'fps',
          files: ['cave_prison_harvestables.json'],
          slotFilter: (name) => /mineables/i.test(name),
        },
      ],
    },
    {
      key: 'pyro_caves',
      name: 'Pyro Caves',
      system: 'Pyro',
      locationType: 'Cave',
      starmapCode: 'pyrosolarsystem',
      groupSpecs: [
        {
          groupName: 'PyroCaves_FPS_Mineables',
          groupLabel: 'FPS / Hand Mining — Caves',
          method: 'fps',
          files: ['caves/loot_caves_unoccupied_rock_pyro.json'],
          slotFilter: (name) => /fps\s*mineables/i.test(name),
        },
      ],
    },
    {
      key: 'pyro_lazarus_facilities',
      name: 'Lazarus / Storm Breaker Facilities',
      system: 'Pyro',
      locationType: 'Facility',
      parentName: 'Pyro I',
      starmapCode: 'pyro1',
      groupSpecs: [
        {
          groupName: 'Lazarus_GroundVehicle_Mineables',
          groupLabel: 'ROC / Vehicle Mining — Facility Exterior',
          method: 'roc',
          files: ['apexgeddon/apx_minefacility_exterior.json'],
          slotFilter: (name) => /ground\s*mineables/i.test(name),
        },
        {
          groupName: 'Lazarus_FPS_Mineables',
          groupLabel: 'FPS / Hand Mining — Facility Exterior',
          method: 'fps',
          files: ['apexgeddon/apx_minefacility_exterior.json'],
          slotFilter: (name) => /fps\s*mineables/i.test(name),
        },
      ],
    },
  ];

  for (const spec of SLOT_PRESET_LOCATIONS) {
    let locSlug = toUrlSlug(spec.name, spec.key);
    let suffix = 2;
    while (usedLocationSlugs.has(locSlug)) {
      locSlug = `${toUrlSlug(spec.name, spec.key)}-${suffix++}`;
    }

    const builtGroups = [];
    for (const gSpec of spec.groupSpecs) {
      const weightByCompKey = new Map();
      let groupWeightSum = 0;

      for (const relFile of gSpec.files) {
        const slots = loadSlotPresetConfigs(relFile).filter((s) => gSpec.slotFilter(s.slotName));
        for (const slot of slots) {
          const validEntries = [];
          for (const sh of slot.subHarvestables) {
            const relProb = Number(sh.relativeProbability) || 0;
            if (relProb <= 0) continue;
            const hp = loadRecord(sh.harvestable);
            const entRef = hp?._RecordValue_?.entityClass || sh.harvestableEntityClass;
            const entRec = loadRecord(entRef);
            const comps = Array.isArray(entRec?._RecordValue_?.Components)
              ? entRec._RecordValue_.Components
              : [];
            const mineComp = comps.find((c) => c?._Type_ === 'MineableParams');
            if (!mineComp?.composition) continue;
            validEntries.push({
              entRec,
              compKey: normalizeRecordPath(mineComp.composition) || entRec._RecordName_,
              relProb,
            });
          }
          if (validEntries.length === 0) continue;

          const slotTotal = validEntries.reduce((s, e) => s + e.relProb, 0);
          if (slotTotal <= 0) continue;
          const slotScale = gSpec.normalizePerSlot ? 1 / slotTotal : 1;
          groupWeightSum += Number.isFinite(slot.initProb) && slot.initProb > 0 ? slot.initProb : 1;

          for (const item of validEntries) {
            const w = item.relProb * slotScale;
            const prev = weightByCompKey.get(item.compKey);
            if (prev) {
              prev.weight += w;
            } else {
              weightByCompKey.set(item.compKey, {
                entRec: item.entRec,
                weight: w,
              });
            }
          }
        }
      }

      const totalWeight = [...weightByCompKey.values()].reduce((s, v) => s + v.weight, 0);
      if (totalWeight <= 0) continue;

      builtGroups.push({
        gSpec,
        groupWeight: groupWeightSum || 1,
        entries: [...weightByCompKey.values()],
        totalWeight,
      });
    }

    if (builtGroups.length === 0) continue;
    usedLocationSlugs.add(locSlug);

    const totalLocGroupWeight = builtGroups.reduce((s, g) => s + g.groupWeight, 0) || 1;
    const groupsOut = [];

    for (const bg of builtGroups) {
      const groupSharePct = round((bg.groupWeight / totalLocGroupWeight) * 100, 2) ?? 100;
      const deposits = [];

      for (const item of bg.entries) {
        const groupProbabilityPct = round((item.weight / bg.totalWeight) * 100, 2) ?? 0;
        const overallProbabilityPct = round((groupSharePct * groupProbabilityPct) / 100, 3) ?? 0;
        const method = inferMethodFromEntity(item.entRec, bg.gSpec.method);
        const dep = extractMineableDepositFromEntity({
          entRec: item.entRec,
          method,
          meta: spec,
          locSlug,
          groupProbabilityPct,
          overallProbabilityPct,
          depositIndex: deposits.length,
        });
        if (dep) deposits.push(dep);
      }

      if (deposits.length > 0) {
        deposits.sort(
          (a, b) => b.groupProbabilityPct - a.groupProbabilityPct || a.name.localeCompare(b.name),
        );
        groupsOut.push({
          groupName: bg.gSpec.groupName,
          groupLabel: bg.gSpec.groupLabel,
          method: bg.gSpec.method,
          groupProbabilityRaw: round(bg.groupWeight, 3),
          groupSharePct,
          deposits,
        });
      }
    }

    if (groupsOut.length > 0) {
      // For Nyx QV Breaker Stations, each public BRK-* station (keeger_segment_rckcrk_003.socpak)
      // sits directly inside the Keeger Belt asteroid field (keeger_gascloud_gen -> HPP_Nyx_KeegerBelt),
      // so include the surrounding Keeger Belt ship mineables right alongside the cracked asteroid chamber.
      if (spec.key === 'nyx_qv_breaker_stations') {
        const keegerLoc = locations.find((l) => l.presetKey === 'hpp_nyx_keegerbelt');
        const keegerShipGroup = keegerLoc?.groups.find((g) => g.method === 'ship');
        if (keegerShipGroup && keegerShipGroup.deposits.length > 0) {
          const surroundingDeposits = keegerShipGroup.deposits.map((d, idx) => ({
            ...d,
            id: `${locSlug}::surrounding::${d.primaryMaterialSlug}::${idx}`,
          }));
          // Update material location counts to reflect QV Breaker Stations too
          for (const dep of surroundingDeposits) {
            const pm = materialMap.get(dep.primaryMaterialSlug);
            if (pm) pm.locationIds.add(locSlug);
            for (const part of dep.composition) {
              const cm = materialMap.get(part.materialSlug);
              if (cm) cm.locationIds.add(locSlug);
            }
          }
          groupsOut.splice(1, 0, {
            groupName: 'RCD_SurroundingKeegerBelt',
            groupLabel: 'Ship Mining — Surrounding Keeger Belt',
            method: 'ship',
            groupProbabilityRaw: keegerShipGroup.groupProbabilityRaw,
            groupSharePct: keegerShipGroup.groupSharePct,
            deposits: surroundingDeposits,
          });
        }
      }

      const qtLandmarks = qtLandmarksByPresetKey[spec.key];
      locations.push({
        id: locSlug,
        slug: locSlug,
        presetKey: spec.key,
        name: spec.name,
        system: spec.system,
        locationType: spec.locationType,
        parentName: spec.parentName,
        ...(qtLandmarks && qtLandmarks.length > 0 ? { qtLandmarks } : {}),
        methods: [...new Set(groupsOut.map((g) => g.method))],
        groups: groupsOut,
      });
    }
  }

  // Sort locations by System (Stanton, Pyro, Nyx) then type then name
  const systemOrder = { Stanton: 0, Pyro: 1, Nyx: 2 };
  const typeOrder = {
    Planet: 0,
    Moon: 1,
    Belt: 2,
    Station: 3,
    Lagrange: 4,
    Cluster: 5,
    Cave: 6,
    Facility: 7,
    Salvage: 8,
    Event: 9,
  };
  locations.sort(
    (a, b) =>
      (systemOrder[a.system] ?? 9) - (systemOrder[b.system] ?? 9) ||
      (typeOrder[a.locationType] ?? 9) - (typeOrder[b.locationType] ?? 9) ||
      a.name.localeCompare(b.name),
  );

  // Finalize materials list
  const catOrder = { ore: 0, roc: 1, fps: 2, harvest: 3, salvage: 4, other: 5 };
  const materials = [...materialMap.values()]
    .map((m) => ({
      id: m.id,
      slug: m.slug,
      name: m.name,
      displayName: m.displayName,
      category: m.category,
      methods: [...m.methods],
      resourceTypeId: m.resourceTypeId,
      density: m.density,
      instability: m.instability,
      resistance: m.resistance,
      optimalWindowThinness: m.optimalWindowThinness,
      difficulty: m.difficulty,
      minQuality: Number.isFinite(m.minQuality) ? m.minQuality : undefined,
      maxQuality: m.maxQuality > 0 ? m.maxQuality : undefined,
      locationCount: m.locationIds.size,
      systems: [...m.systems].sort((a, b) => (systemOrder[a] ?? 9) - (systemOrder[b] ?? 9)),
      maxGroupProbabilityPct: round(m.maxGroupProbabilityPct, 2) ?? 0,
    }))
    .sort(
      (a, b) =>
        (catOrder[a.category] ?? 9) - (catOrder[b.category] ?? 9) || a.name.localeCompare(b.name),
    );

  log(
    `  [mining] Extracted ${locations.length} locations and ${materials.length} unique resources/materials.`,
  );

  return {
    locations,
    materials,
  };
}
