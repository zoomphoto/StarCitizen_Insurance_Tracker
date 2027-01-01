/**
 * Star Citizen Progression & Crafting Extraction Module
 *
 * Extracts from unpacked Game2.dcb JSON records + global.ini:
 *  - Factions & Reputation Scopes / Ordered Rank Ladders -> public/data/factions.json
 *  - Active Missions / Contracts (Career + Legacy) with Rank Requirements, Rep Rewards,
 *    Hauling SCU, Star Systems, and Blueprint Drop Pools -> public/data/missions.json
 *  - Crafting Blueprints with Recipes, Material Quality Modifiers, Item Stats,
 *    and linked Mission Sources -> public/data/blueprints.json
 */

import fs from 'node:fs';
import path from 'node:path';

export const PROGRESSION_DCB_FILTERS = [
  ['**/factions/**', 'Exporting factions & reputation profiles from Game2.dcb...'],
  ['**/reputation/**', 'Exporting reputation scopes, standings & rewards from Game2.dcb...'],
  ['**/contracts/**', 'Exporting contract generators & templates from Game2.dcb...'],
  ['**/missionbroker/**', 'Exporting legacy mission broker entries from Game2.dcb...'],
  ['**/missiongiver/**', 'Exporting mission givers from Game2.dcb...'],
  ['**/missiontype/**', 'Exporting mission types from Game2.dcb...'],
  ['**/missiondata/**', 'Exporting mission localities & metadata from Game2.dcb...'],
  ['**/careerboard/**', 'Exporting guild career board terminals from Game2.dcb...'],
  ['**/noticeboard/**', 'Exporting personal notice board terminals from Game2.dcb...'],
  ['**/resourcetypedatabase/**', 'Exporting resource type database from Game2.dcb...'],
  ['**/crafting/blueprintrewards/**', 'Exporting blueprint mission reward pools from Game2.dcb...'],
  ['**/crafting/craftedproperties/**', 'Exporting crafting quality property defs from Game2.dcb...'],
  ['**/crafting/blueprintcategories/**', 'Exporting blueprint categories from Game2.dcb...'],
  ['**/crafting/qualityquantization/**', 'Exporting material quality quantization bands from Game2.dcb...'],
  ['**/entities/scitem/weapons/**', 'Exporting FPS weapons & ammo from Game2.dcb...'],
  ['**/entities/scitem/characters/**', 'Exporting FPS armor & wearables from Game2.dcb...'],
  ['**/entities/scitem/carryables/**', 'Exporting carryables & crafting minerals from Game2.dcb...'],
  ['**/entities/haulingentityclass/**', 'Exporting hauling entity classes from Game2.dcb...'],
  ['**/tagdatabase/**', 'Exporting tag database for ship & cargo manifest matching from Game2.dcb...'],
  ['**/cargomanifest/**', 'Exporting AI ship cargo manifests from Game2.dcb...'],
];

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

function isPlaceholderText(text) {
  if (!text) return true;
  const t = text.trim();
  if (!t) return true;
  if (t.includes('PLACEHOLDER') || t.includes('LOC_UNINITIALIZED') || t.includes('LOC_EMPTY')) return true;
  if (t.startsWith('@')) return true;
  return false;
}

function cleanDisplayText(raw) {
  if (!raw) return '';
  return raw
    .replace(/<\/?EM\d*>/gi, '')
    .replace(/\r\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function humanizeIdentifier(raw) {
  if (!raw) return '';
  return raw
    .replace(/^.*\./, '')
    .replace(/^GPP_[A-Za-z]+_/, '')
    .replace(/_/g, ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/\s+/g, ' ')
    .trim();
}

function round(n, decimals = 2) {
  if (!Number.isFinite(n)) return undefined;
  const f = 10 ** decimals;
  return Math.round(n * f) / f;
}

// ============================================================================
// 1. Resource Type Database, Quality Quantization & Crafted Property Names
// ============================================================================

function normalizeMaterialKey(raw) {
  return String(raw || '')
    .toLowerCase()
    .replace(/^resourcetype\./, '')
    .replace(/^quantization_/, '')
    .replace(/^(?:raw|ore)_?/, '')
    .replace(/_(?:raw|ore)$/, '')
    .replace(/[^a-z0-9]+/g, '')
    .trim();
}

function loadQualityQuantizations(dcbDir) {
  const byPath = new Map();
  const byKey = new Map();
  const dir = path.join(dcbDir, 'libs', 'foundry', 'records', 'crafting', 'qualityquantization');
  for (const file of walkJsonFiles(dir)) {
    try {
      const rec = JSON.parse(fs.readFileSync(file, 'utf8'));
      const rawBands = rec._RecordValue_?.qualityQuantization?.bands || [];
      if (rawBands.length === 0) continue;
      const bands = rawBands
        .map((b, idx) => ({
          band: `B${idx + 1}`,
          start: Number(b.start ?? 0),
          end: Number(b.end ?? 1000),
          value: Number(b.mappedValue ?? 0),
        }))
        .sort((a, b) => a.value - b.value);
      const rel = path.relative(dcbDir, file).replace(/\\/g, '/').toLowerCase();
      byPath.set(rel, bands);
      const stem = path.basename(file, '.json');
      const key = normalizeMaterialKey(stem);
      if (key && !byKey.has(key)) byKey.set(key, bands);
    } catch {
      // ignore
    }
  }
  return { byPath, byKey };
}

function loadResourceTypes(dcbDir, locMap, localize, quantizations) {
  const byId = new Map();
  const byName = new Map();
  const bandsById = new Map();
  const bandsByKey = new Map();

  if (quantizations) {
    for (const [k, v] of quantizations.byKey) bandsByKey.set(k, v);
  }

  const file = path.join(dcbDir, 'libs', 'foundry', 'records', 'resourcetypedatabase', 'resourcetypedatabase.json');
  if (!fs.existsSync(file)) return { byId, byName, bandsById, bandsByKey };
  try {
    const rec = JSON.parse(fs.readFileSync(file, 'utf8'));
    const allResources = [];
    const walkGroup = (g) => {
      if (!g || typeof g !== 'object') return;
      for (const r of g.resources || []) {
        allResources.push(r);
        const id = String(r._RecordId_ || '').toLowerCase();
        const recName = String(r._RecordName_ || '');
        const locName = localize(locMap, r.displayName);
        const fallback = recName.replace(/^ResourceType\./i, '').replace(/([a-z])([A-Z])/g, '$1 $2');
        const displayName = !isPlaceholderText(locName) ? locName : fallback;
        if (id) byId.set(id, displayName);
        if (recName) byName.set(recName.toLowerCase(), displayName);

        // Extract direct qualityQuantization reference if present
        if (quantizations) {
          const craftProp = (r.properties || []).find(
            (p) => p._Type_ === 'ResourceTypeCraftingData' && p.qualityQuantization?.qualityQuantizationRecord,
          );
          const qqRel = normalizeRecordPath(craftProp?.qualityQuantization?.qualityQuantizationRecord);
          const bands = qqRel ? quantizations.byPath.get(qqRel) : null;
          if (bands) {
            if (id) bandsById.set(id, bands);
            const mk = normalizeMaterialKey(recName);
            if (mk && !bandsByKey.has(mk)) bandsByKey.set(mk, bands);
            const dk = normalizeMaterialKey(displayName);
            if (dk && !bandsByKey.has(dk)) bandsByKey.set(dk, bands);
          }
        }
      }
      for (const sub of g.groups || []) walkGroup(sub);
    };
    for (const g of rec._RecordValue_?.groups || []) walkGroup(g);

    // Second pass: inherit quantization bands for refined resources whose properties array is empty (e.g. Ouratite <- RawOuratite)
    if (quantizations) {
      for (const r of allResources) {
        const id = String(r._RecordId_ || '').toLowerCase();
        if (!id || bandsById.has(id)) continue;
        const recName = String(r._RecordName_ || '');
        const displayName = byId.get(id) || '';
        const bands =
          bandsByKey.get(normalizeMaterialKey(recName)) ||
          bandsByKey.get(normalizeMaterialKey(displayName));
        if (bands) bandsById.set(id, bands);
      }
    }
  } catch {
    // ignore
  }
  return { byId, byName, bandsById, bandsByKey };
}

function loadCraftedProperties(dcbDir, locMap, localize) {
  const byPath = new Map();
  const dir = path.join(dcbDir, 'libs', 'foundry', 'records', 'crafting', 'craftedproperties');
  for (const file of walkJsonFiles(dir)) {
    try {
      const rec = JSON.parse(fs.readFileSync(file, 'utf8'));
      const v = rec._RecordValue_;
      if (!v) continue;
      const rel = path.relative(dcbDir, file).replace(/\\/g, '/').toLowerCase();
      const rawName = localize(locMap, v.propertyName);
      const name = !isPlaceholderText(rawName)
        ? rawName
        : humanizeIdentifier(rec._RecordName_ || path.basename(file, '.json'));
      const unitRaw = localize(locMap, v.unitFormat);
      const unit = !isPlaceholderText(unitRaw) ? unitRaw : undefined;
      byPath.set(rel, {
        key: String(rec._RecordName_ || path.basename(file, '.json')).replace(/^CraftingGameplayPropertyDef\./i, ''),
        name,
        ...(unit ? { unit } : {}),
      });
    } catch {
      // ignore
    }
  }
  return byPath;
}

// ============================================================================
// 2. Factions & Reputation Scopes / Ranks
// ============================================================================

function buildScopeObject(scopeRec, loadRecord, locMap, localize) {
  const v = scopeRec?._RecordValue_;
  if (!v) return null;
  const scopeId = String(scopeRec._RecordId_ || '');
  const scopeKey = String(v.scopeName || scopeRec._RecordName_ || '').trim();
  const rawDisplay = localize(locMap, v.displayName);
  const displayName = !isPlaceholderText(rawDisplay) ? rawDisplay : scopeKey || 'Standing';
  const ceiling = Number(v.standingMap?.reputationCeiling || 0);
  const initialReputation = Number(v.standingMap?.initialReputation || 0);

  const rawStandings = [];
  for (const sRef of v.standingMap?.standings || []) {
    const sr = loadRecord(sRef);
    const sv = sr?._RecordValue_;
    if (!sv) continue;
    const label = localize(locMap, sv.displayName);
    if (isPlaceholderText(label)) continue;
    rawStandings.push({
      id: String(sr._RecordId_ || ''),
      relPath: normalizeRecordPath(sRef),
      name: label,
      minReputation: Number(sv.minReputation ?? 0),
      ...(sv.gated ? { gated: true } : {}),
    });
  }

  // Sort ascending by minReputation and deduplicate identical minReputation/name
  rawStandings.sort((a, b) => a.minReputation - b.minReputation);
  const ranks = [];
  const seen = new Set();
  for (const r of rawStandings) {
    const key = `${r.minReputation}::${r.name.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    ranks.push({
      id: r.id,
      rankIndex: ranks.length,
      name: r.name,
      minReputation: r.minReputation,
      ...(r.gated ? { gated: true } : {}),
      _relPath: r.relPath,
    });
  }

  if (ranks.length === 0) return null;

  // Pick initial/default rank: exact match to initialReputation, else first rank with minReputation >= 0
  let defaultRankIndex = ranks.findIndex((r) => r.minReputation === initialReputation);
  if (defaultRankIndex === -1) {
    defaultRankIndex = ranks.findIndex((r) => r.minReputation >= 0);
  }
  if (defaultRankIndex === -1) defaultRankIndex = 0;

  return {
    id: scopeId,
    scopeKey,
    name: displayName,
    ceiling,
    initialReputation,
    defaultRankIndex,
    ranks,
  };
}

function extractFactions(dcbDir, loadRecord, locMap, localize) {
  const facDir = path.join(dcbDir, 'libs', 'foundry', 'records', 'factions', 'factionreputation');
  const factions = [];
  const factionByRelPath = new Map();
  const factionById = new Map();
  const scopeByRelPath = new Map();
  const scopeById = new Map();
  const standingByRelPath = new Map();

  // Pre-load all standing files so out-of-range caps like reputationstanding_guild_50 resolve cleanly
  const standingsDir = path.join(dcbDir, 'libs', 'foundry', 'records', 'reputation', 'standings');
  for (const file of walkJsonFiles(standingsDir)) {
    try {
      const rec = JSON.parse(fs.readFileSync(file, 'utf8'));
      const v = rec._RecordValue_;
      if (!v) continue;
      const rel = path.relative(dcbDir, file).replace(/\\/g, '/').toLowerCase();
      const locName = localize(locMap, v.displayName);
      standingByRelPath.set(rel, {
        id: String(rec._RecordId_ || ''),
        name: !isPlaceholderText(locName) ? locName : String(v.name || path.basename(file, '.json')),
        minReputation: Number(v.minReputation ?? 0),
      });
    } catch {
      // ignore
    }
  }

  // Pre-load all scope files
  const scopesDir = path.join(dcbDir, 'libs', 'foundry', 'records', 'reputation', 'scopes');
  for (const file of walkJsonFiles(scopesDir)) {
    try {
      const rec = JSON.parse(fs.readFileSync(file, 'utf8'));
      const rel = path.relative(dcbDir, file).replace(/\\/g, '/').toLowerCase();
      const built = buildScopeObject(rec, loadRecord, locMap, localize);
      if (built) {
        scopeByRelPath.set(rel, built);
        scopeById.set(built.id, built);
      }
    } catch {
      // ignore
    }
  }

  for (const file of walkJsonFiles(facDir)) {
    try {
      const rec = JSON.parse(fs.readFileSync(file, 'utf8'));
      const v = rec._RecordValue_;
      if (!v) continue;
      const rel = path.relative(dcbDir, file).replace(/\\/g, '/').toLowerCase();
      const stem = path.basename(file, '.json').toLowerCase();
      const rawName = localize(locMap, v.displayName);
      const fallbackName = stem
        .replace(/^factionreputation_/, '')
        .replace(/^(?:lawful|unlawful|neutral|guild)_/, '')
        .replace(/_/g, ' ')
        .replace(/\b\w/g, (ch) => ch.toUpperCase());
      const name = !isPlaceholderText(rawName) ? rawName : fallbackName;
      if (!name || name.toLowerCase().includes('placeholder') || name.toLowerCase().includes('test')) {
        continue;
      }

      const props = {};
      for (const p of v.propertiesBB || []) {
        const pname = String(p.name || '');
        const dp = p.dynamicProperty;
        if (!dp) continue;
        if (dp._Type_ === 'SBBDynamicPropertyBool') {
          props[pname] = Boolean(dp.value);
        } else if (dp._Type_ === 'SBBDynamicPropertyLocString') {
          const val = localize(locMap, dp.value);
          if (!isPlaceholderText(val)) props[pname] = cleanDisplayText(val);
        }
      }

      const descRaw = localize(locMap, v.description);
      const description = !isPlaceholderText(descRaw)
        ? cleanDisplayText(descRaw)
        : props.entityDescription || undefined;

      // Resolve scopes from reputationContextPropertiesUI
      const scopes = [];
      const seenScopes = new Set();
      const ctxRec = loadRecord(v.reputationContextPropertiesUI);
      const scopeRefs = [];
      if (ctxRec?._RecordValue_) {
        for (const sc of ctxRec._RecordValue_.scopeContextList || []) {
          if (sc.scope) scopeRefs.push(sc.scope);
        }
        // Only fall back to primaryScopeContext (typically Affinity) if no dedicated scopes exist
        if (scopeRefs.length === 0 && ctxRec._RecordValue_.primaryScopeContext?.scope) {
          scopeRefs.push(ctxRec._RecordValue_.primaryScopeContext.scope);
        }
      }

      for (const sRef of scopeRefs) {
        const sRel = normalizeRecordPath(sRef);
        const built = sRel ? scopeByRelPath.get(sRel) : null;
        if (!built || seenScopes.has(built.id)) continue;
        seenScopes.add(built.id);
        scopes.push(built);
      }

      const isGuild = stem.includes('_guild_') || name.toLowerCase().includes('guild');
      const facObj = {
        id: String(rec._RecordId_ || stem),
        key: stem,
        name,
        ...(description ? { description } : {}),
        ...(typeof props.entityLawful === 'boolean' ? { lawful: props.entityLawful } : {}),
        ...(props.entityHeadquarters ? { headquarters: props.entityHeadquarters } : {}),
        ...(props.entityLeadership ? { leadership: props.entityLeadership } : {}),
        ...(props.entityArea ? { area: props.entityArea } : {}),
        ...(props.entityFocus ? { focus: props.entityFocus } : {}),
        ...(props.entityFounded ? { founded: props.entityFounded } : {}),
        isGuild,
        scopes,
        _relPath: rel,
      };

      factions.push(facObj);
      factionByRelPath.set(rel, facObj);
      factionById.set(facObj.id, facObj);
    } catch {
      // ignore
    }
  }

  factions.sort((a, b) => a.name.localeCompare(b.name));
  return { factions, factionByRelPath, factionById, scopeByRelPath, scopeById, standingByRelPath };
}

function ensureScopeOnFaction(faction, scopeObj) {
  if (!faction || !scopeObj) return;
  if (faction.scopes.some((s) => s.id === scopeObj.id)) return;
  faction.scopes.push(scopeObj);
}

function resolveRankInScope(scopeObj, standingRef, standingByRelPath) {
  if (!scopeObj || !standingRef) return null;
  const rel = normalizeRecordPath(standingRef);
  if (!rel) return null;

  const exact = scopeObj.ranks.find((r) => r._relPath === rel);
  if (exact) return exact;

  const meta = standingByRelPath.get(rel);
  if (!meta) return null;

  // Handle upper-bound sentinel standings like reputationstanding_guild_50
  const maxRank = scopeObj.ranks[scopeObj.ranks.length - 1];
  const minRank = scopeObj.ranks[0];
  if (meta.minReputation >= maxRank.minReputation) return maxRank;
  if (meta.minReputation <= minRank.minReputation) return minRank;

  // Otherwise pick highest rank with minReputation <= meta.minReputation
  let best = minRank;
  for (const r of scopeObj.ranks) {
    if (r.minReputation <= meta.minReputation) best = r;
  }
  return best;
}

// ============================================================================
// 3. Blueprints Extraction
// ============================================================================

function classifyBlueprintCategory(bpCategoryName, rawType, subType, entityRelPath) {
  const cat = String(bpCategoryName || '').toLowerCase();
  const rt = String(rawType || '').toLowerCase();
  const st = String(subType || '').toLowerCase();
  const ep = String(entityRelPath || '').toLowerCase();

  if (
    rt === 'weaponammo' ||
    rt === 'ammo' ||
    st.includes('magazine') ||
    st.includes('ammo') ||
    ep.includes('/magazines/') ||
    ep.includes('/ammo/')
  ) {
    return 'Ammo';
  }
  if (rt === 'weaponattachment' || rt === 'weaponpersonal') {
    if (
      cat.includes('utility') ||
      cat.includes('medical') ||
      st === 'gadget' ||
      st.includes('utility') ||
      st.includes('medical') ||
      st.includes('medgun') ||
      st.includes('tractor') ||
      ep.includes('tractor') ||
      ep.includes('medgun') ||
      ep.includes('paramed') ||
      ep.includes('multitool')
    ) {
      return 'Utility';
    }
    return 'Weapons';
  }
  if (cat.includes('fpsweapons')) {
    if (ep.includes('tractor') || ep.includes('medgun') || ep.includes('multitool') || ep.includes('salvage')) {
      return 'Utility';
    }
    return 'Weapons';
  }
  if (
    cat.includes('fpsarmour') ||
    rt.startsWith('char_armor') ||
    rt === 'char_clothing_backpack' ||
    rt === 'char_clothing_undersuit' ||
    ep.includes('/armor/') ||
    ep.includes('/starwear/') ||
    ep.includes('/undersuit') ||
    ep.includes('/backpack')
  ) {
    return 'Armour';
  }
  if (
    rt === 'weaponmining' ||
    rt === 'miningmodifier' ||
    rt === 'salvagemodifier' ||
    rt === 'salvagehead' ||
    rt === 'tractorbeam' ||
    rt === 'towingbeam' ||
    ep.includes('/mining/') ||
    ep.includes('/salvage/')
  ) {
    return 'Ship Tools';
  }
  if (
    cat.includes('vehicleweapons') ||
    rt === 'weapongun' ||
    rt === 'missile' ||
    rt === 'missilelauncher' ||
    rt === 'turret' ||
    rt === 'turretbase' ||
    rt === 'bomblauncher'
  ) {
    return 'Ship Guns';
  }
  if (
    cat.includes('vehiclecomponent') ||
    rt === 'shield' ||
    rt === 'powerplant' ||
    rt === 'cooler' ||
    rt === 'quantumdrive' ||
    rt === 'jumpdrive' ||
    rt === 'radar' ||
    rt === 'container' ||
    ep.includes('/entities/scitem/ships/')
  ) {
    return 'Ship Parts';
  }
  if (
    cat.includes('utility') ||
    cat.includes('medical') ||
    cat.includes('fuse') ||
    cat.includes('missionitem') ||
    rt === 'gadget' ||
    rt === 'fpsconsumable' ||
    rt === 'misc'
  ) {
    return 'Utility';
  }
  return 'Other';
}

function formatBlueprintSubType(rawType, subType, entityRelPath) {
  const st = String(subType || '').trim();
  const rt = String(rawType || '').trim();
  const map = {
    Shield: 'Shield',
    PowerPlant: 'Power Plant',
    Cooler: 'Cooler',
    QuantumDrive: 'Quantum Drive',
    JumpDrive: 'Jump Drive',
    Radar: 'Radar',
    WeaponGun: 'Ship Weapon',
    WeaponMining: 'Mining Laser',
    MiningModifier: 'Mining Module',
    SalvageModifier: 'Scraper Module',
    SalvageHead: 'Salvage Head',
    TractorBeam: 'Tractor Beam',
    Missile: 'Missile',
    MissileLauncher: 'Missile Rack',
    Char_Armor_Helmet: 'Helmet',
    Char_Armor_Torso: 'Core Armor',
    Char_Armor_Arms: 'Arms Armor',
    Char_Armor_Legs: 'Legs Armor',
    Char_Armor_Backpack: 'Backpack',
    Char_Armor_Undersuit: 'Undersuit',
    WeaponPersonal: 'FPS Weapon',
    WeaponAttachment: 'Attachment',
  };
  if (st && st !== 'UNDEFINED' && st !== 'Unknown' && st !== 'Default') {
    const cleanSt = st.replace(/([a-z])([A-Z])/g, '$1 $2');
    if (rt === 'WeaponGun' || rt === 'WeaponPersonal' || rt === 'WeaponAttachment') return cleanSt;
  }
  if (map[rt]) return map[rt];
  if (entityRelPath?.includes('tractor')) return 'Tractor Beam';
  if (st && st !== 'UNDEFINED') return st.replace(/([a-z])([A-Z])/g, '$1 $2');
  return rt.replace(/^Char_Armor_/, '').replace(/([a-z])([A-Z])/g, '$1 $2') || 'Item';
}

function extractBlueprintEntityStats(entityRec, componentByUuid, entityUuid) {
  const stats = [];
  const comp = entityUuid ? componentByUuid.get(entityUuid.toLowerCase()) : null;
  if (comp && comp.stats) {
    const s = comp.stats;
    if (s.burstDps) stats.push({ label: 'Burst DPS', value: `${Math.round(s.burstDps)}` });
    if (s.sustainedDps) stats.push({ label: 'Sustained DPS', value: `${Math.round(s.sustainedDps)}` });
    if (s.alphaDamage) stats.push({ label: 'Alpha', value: `${Math.round(s.alphaDamage)}` });
    if (s.rpm) stats.push({ label: 'Fire Rate', value: `${Math.round(s.rpm)} RPM` });
    if (s.weaponRange) stats.push({ label: 'Range', value: `${Math.round(s.weaponRange)} m` });
    if (s.shieldHealth) stats.push({ label: 'Shield HP', value: `${Math.round(s.shieldHealth).toLocaleString()}` });
    if (s.shieldRegen) stats.push({ label: 'Regen', value: `${Math.round(s.shieldRegen)}/s` });
    if (s.powerGen) stats.push({ label: 'Power Gen', value: `${round(s.powerGen, 1)}` });
    if (s.coolantGen) stats.push({ label: 'Coolant Gen', value: `${round(s.coolantGen, 1)}` });
    if (s.qtSpeedFormatted) stats.push({ label: 'QT Speed', value: s.qtSpeedFormatted });
    if (s.qtSpoolTime) stats.push({ label: 'Spool Time', value: `${round(s.qtSpoolTime, 1)}s` });
    if (s.miningPowerMax) stats.push({ label: 'Laser Power', value: `${Math.round(s.miningPowerMax)}` });
    if (s.salvageSpeed) stats.push({ label: 'Extraction Speed', value: `${round(s.salvageSpeed, 2)}` });
    if (s.salvageRadius) stats.push({ label: 'Radius', value: `${round(s.salvageRadius, 1)}m` });
    if (s.salvageEfficiency) stats.push({ label: 'Efficiency', value: `${Math.round(s.salvageEfficiency * 100)}%` });
    if (s.missileDamage) stats.push({ label: 'Damage', value: `${Math.round(s.missileDamage).toLocaleString()}` });
    if (s.missileMaxRange) stats.push({ label: 'Max Range', value: `${Math.round(s.missileMaxRange).toLocaleString()} m` });
  }

  // Extract additional stats directly from entity components (Salvage modifiers, FPS weapons, Armour, Tractor)
  const comps = entityRec?._RecordValue_?.Components || [];
  if (stats.length === 0) {
    // Salvage modifier
    const salvMod = comps.find((c) => c._Type_ === 'SalvageModifierComponentParams');
    if (salvMod) {
      if (salvMod.salvageSpeedMultiplier) stats.push({ label: 'Speed Mult', value: `${round(salvMod.salvageSpeedMultiplier, 2)}×` });
      if (salvMod.radiusMultiplier) stats.push({ label: 'Radius Mult', value: `${round(salvMod.radiusMultiplier, 2)}×` });
      if (salvMod.extractionEfficiency) stats.push({ label: 'Efficiency', value: `${Math.round(salvMod.extractionEfficiency * 100)}%` });
    }
    // Armor damage reduction & temp rating
    const armor = comps.find((c) => c._Type_ === 'SCItemClothingParams');
    if (armor?.Resistance) {
      const tempMin = armor.TemperatureResistance?.MinResistance;
      const tempMax = armor.TemperatureResistance?.MaxResistance;
      if (Number.isFinite(tempMin) && Number.isFinite(tempMax) && (tempMin !== 0 || tempMax !== 0)) {
        stats.push({ label: 'Temp Rating', value: `${Math.round(tempMin)}°C / ${Math.round(tempMax)}°C` });
      }
    }
    const dmgRes = comps.find((c) => c._Type_ === 'SCItemSuitArmorParams');
    if (dmgRes?.damageResistance?.damageResistance) {
      const dr = dmgRes.damageResistance.damageResistance;
      const phys = Number(dr.PhysicalResistance?.Multiplier);
      if (Number.isFinite(phys) && phys > 0 && phys < 1) {
        stats.push({ label: 'Damage Reduction', value: `${Math.round((1 - phys) * 100)}%` });
      }
    }
    // FPS Weapon / Tractor / Magazine
    const weap = comps.find((c) => c._Type_ === 'SCItemWeaponComponentParams');
    if (weap?.fireActions?.length) {
      const fa = weap.fireActions[0];
      const rpm = Number(fa?.fireRate || fa?.launchParams?.fireRate);
      if (Number.isFinite(rpm) && rpm > 0) stats.push({ label: 'Fire Rate', value: `${Math.round(rpm)} RPM` });
      const tb = fa?.tractorBeam || fa?.beamParams;
      if (tb?.maxRange) stats.push({ label: 'Max Range', value: `${round(tb.maxRange, 1)} m` });
      if (tb?.maxForce) stats.push({ label: 'Max Force', value: `${Math.round(tb.maxForce).toLocaleString()} N` });
    }
    const mag = comps.find((c) => c._Type_ === 'SAmmoContainerComponentParams');
    if (mag?.maxAmmoCount) {
      stats.push({ label: 'Capacity', value: `${mag.maxAmmoCount} rds` });
    }
    const inv = comps.find((c) => c._Type_ === 'SCItemInventoryContainerComponentParams');
    if (inv?.containerParams) {
      // keep lightweight
    }
  }

  return stats.slice(0, 6);
}

function parseModifiersFromContext(contextArr, craftedPropsByPath) {
  const modifiers = [];
  for (const ctx of contextArr || []) {
    if (ctx._Type_ !== 'CraftingCostContext_ResultGameplayPropertyModifiers') continue;
    const list = ctx.gameplayPropertyModifiers?.gameplayPropertyModifiers || [];
    for (const m of list) {
      const propRel = normalizeRecordPath(m.gameplayPropertyRecord);
      const propMeta = propRel ? craftedPropsByPath.get(propRel) : null;
      const rawRanges = (m.valueRanges || []).filter((vr) => vr && typeof vr === 'object');
      if (rawRanges.length === 0) continue;

      const isAdditive = rawRanges.some(
        (vr) =>
          vr._Type_ === 'CraftingGameplayPropertyModifierValueRange_LinearIntegerAdditive' ||
          'additiveModifierAtStart' in vr,
      );

      const ranges = rawRanges
        .map((vr) => ({
          startQuality: Number(vr.startQuality ?? 0),
          endQuality: Number(vr.endQuality ?? 1000),
          startValue: Number(
            isAdditive
              ? (vr.additiveModifierAtStart ?? 0)
              : (vr.modifierAtStart ?? 1),
          ),
          endValue: Number(
            isAdditive
              ? (vr.additiveModifierAtEnd ?? 0)
              : (vr.modifierAtEnd ?? 1),
          ),
        }))
        .sort((a, b) => a.startQuality - b.startQuality);

      const propKey = propMeta?.key || humanizeIdentifier(propRel || 'stat');
      const propName = propMeta?.name || humanizeIdentifier(propRel || 'Stat');
      const unit =
        propMeta?.unit ||
        (isAdditive && propName.toLowerCase().includes('pip') ? 'pip' : undefined);

      modifiers.push({
        propertyKey: propKey,
        propertyName: propName,
        mode: isAdditive ? 'additive' : 'linear',
        ...(unit ? { unit } : {}),
        ranges,
      });
    }
  }
  return modifiers;
}

function extractRecipeSlots(costNode, inheritedSlotName, inheritedModifiers, deps) {
  if (!costNode || typeof costNode !== 'object') return [];
  const { locMap, localize, resourceTypes, loadRecord, craftedPropsByPath } = deps;

  if (costNode._Type_ === 'CraftingCost_Resource') {
    const resId = String(costNode.resource?._RecordId_ || '').toLowerCase();
    const resRecName = String(costNode.resource?._RecordName_ || '').toLowerCase();
    const materialName =
      resourceTypes.byId.get(resId) ||
      resourceTypes.byName.get(resRecName) ||
      humanizeIdentifier(costNode.resource?._RecordName_ || 'Material');
    const scu = round(Number(costNode.quantity?.standardCargoUnits || 0), 4) || 0;
    const qualityBands =
      resourceTypes.bandsById.get(resId) ||
      resourceTypes.bandsByKey.get(normalizeMaterialKey(resRecName)) ||
      resourceTypes.bandsByKey.get(normalizeMaterialKey(materialName));
    return [
      {
        slotName: inheritedSlotName || 'Material',
        materialName,
        kind: 'resource',
        scu,
        minQuality: Number(costNode.minQuality ?? 0),
        ...(qualityBands ? { qualityBands } : {}),
        modifiers: inheritedModifiers,
      },
    ];
  }

  if (costNode._Type_ === 'CraftingCost_Item') {
    const ent = loadRecord(costNode.entityClass);
    const comps = ent?._RecordValue_?.Components || [];
    const attach = comps.find((c) => c._Type_ === 'SAttachableComponentParams')?.AttachDef;
    const locName = localize(locMap, attach?.Localization?.Name);
    const fallback = path.basename(normalizeRecordPath(costNode.entityClass) || 'item', '.json').replace(/_/g, ' ');
    const materialName = !isPlaceholderText(locName) ? locName : fallback;

    // Resolve quality quantization via ResourceContainer.defaultComposition (e.g. Sadaryx, Dolivine, Hadanite gems)
    const resComp = comps.find((c) => c._Type_ === 'ResourceContainer');
    const compEntry = resComp?.defaultComposition?.[0]?.entry;
    const compResId = String(compEntry?._RecordId_ || '').toLowerCase();
    const compResName = String(compEntry?._RecordName_ || '');
    const qualityBands =
      (compResId && resourceTypes.bandsById.get(compResId)) ||
      (compResName && resourceTypes.bandsByKey.get(normalizeMaterialKey(compResName))) ||
      resourceTypes.bandsByKey.get(normalizeMaterialKey(materialName));

    return [
      {
        slotName: inheritedSlotName || 'Component',
        materialName,
        kind: 'item',
        quantity: Number(costNode.quantity || 1),
        minQuality: Number(costNode.minQuality ?? 0),
        ...(qualityBands ? { qualityBands } : {}),
        modifiers: inheritedModifiers,
      },
    ];
  }

  if (costNode._Type_ === 'CraftingCost_Select') {
    const rawSlot = localize(locMap, costNode.nameInfo?.displayName);
    const debugSlot = String(costNode.nameInfo?.debugName || '').trim();
    let slotName = inheritedSlotName;
    if (!isPlaceholderText(rawSlot)) {
      slotName = rawSlot;
    } else if (debugSlot && debugSlot.toUpperCase() !== 'ASPECTS' && !debugSlot.includes('PLACEHOLDER')) {
      slotName = debugSlot;
    }

    const localMods = parseModifiersFromContext(costNode.context, craftedPropsByPath);
    const mergedMods = localMods.length > 0 ? [...inheritedModifiers, ...localMods] : inheritedModifiers;

    const slots = [];
    for (const opt of costNode.options || []) {
      slots.push(...extractRecipeSlots(opt, slotName, mergedMods, deps));
    }
    return slots;
  }

  return [];
}

function slugifyBlueprintName(name) {
  return String(name || '')
    .toLowerCase()
    .replace(/['"`]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'blueprint';
}

function extractBlueprints(dcbDir, loadRecord, locMap, localize, manufacturers, componentsList) {
  const quantizations = loadQualityQuantizations(dcbDir);
  const resourceTypes = loadResourceTypes(dcbDir, locMap, localize, quantizations);
  const craftedPropsByPath = loadCraftedProperties(dcbDir, locMap, localize);

  const componentByUuid = new Map();
  for (const c of componentsList || []) {
    if (c.uuid) componentByUuid.set(c.uuid.toLowerCase(), c);
  }

  const gradeMap = { 1: 'A', 2: 'B', 3: 'C', 4: 'D' };
  const bpDir = path.join(dcbDir, 'libs', 'foundry', 'records', 'crafting', 'blueprints');
  const blueprints = [];
  const blueprintByRelPath = new Map();
  const blueprintById = new Map();

  for (const file of walkJsonFiles(bpDir)) {
    const relFromBp = path.relative(bpDir, file).replace(/\\/g, '/').toLowerCase();
    if (
      relFromBp.startsWith('default/') ||
      relFromBp.includes('example') ||
      relFromBp.includes('_test') ||
      relFromBp.includes('/test/')
    ) {
      continue;
    }

    try {
      const rec = JSON.parse(fs.readFileSync(file, 'utf8'));
      const bp = rec._RecordValue_?.blueprint;
      if (!bp) continue;

      const entityRef = bp.processSpecificData?.entityClass;
      const entityRel = normalizeRecordPath(entityRef);
      if (!entityRel) continue;

      const entityRec = loadRecord(entityRef);
      const comps = entityRec?._RecordValue_?.Components || [];
      const attach = comps.find((c) => c._Type_ === 'SAttachableComponentParams')?.AttachDef;

      const bpLocName = localize(locMap, bp.blueprintName);
      const entLocName = localize(locMap, attach?.Localization?.Name);
      const name = !isPlaceholderText(entLocName)
        ? entLocName
        : !isPlaceholderText(bpLocName)
          ? bpLocName
          : '';
      if (!name || name.includes('PLACEHOLDER') || /^[a-z0-9]+_[a-z0-9_]+$/i.test(name)) continue;

      const mfrRel = normalizeRecordPath(attach?.Manufacturer);
      const mfr = mfrRel ? manufacturers.byPath.get(mfrRel) : null;
      const manufacturer = mfr?.name || undefined;

      const rawType = String(attach?.Type || '');
      const subType = String(attach?.SubType || '');
      const bpCatName = String(bp.category?._RecordName_ || '');
      const category = classifyBlueprintCategory(bpCatName, rawType, subType, entityRel);
      const subTypeLabel = formatBlueprintSubType(rawType, subType, entityRel);

      const size = typeof attach?.Size === 'number' && attach.Size > 0 ? attach.Size : undefined;
      const grade = gradeMap[Number(attach?.Grade)] || undefined;

      const rawDesc = localize(locMap, attach?.Localization?.Description);
      let description;
      let itemClass;
      const descStats = [];
      if (!isPlaceholderText(rawDesc)) {
        const classMatch = rawDesc.match(/^\s*Class:\s*([A-Za-z][A-Za-z ]+?)\s*$/im);
        if (classMatch && classMatch[1].trim().toLowerCase() !== 'none') {
          itemClass = classMatch[1].trim();
        }
        // Extract structured key:value stats from leading metadata lines (e.g. Magazine Size, Rate of Fire, Effective Range, Damage Reduction, Temp. Rating)
        const STAT_KEYS = new Set([
          'magazine size',
          'rate of fire',
          'effective range',
          'damage reduction',
          'temp. rating',
          'temp rating',
          'carrying capacity',
          'core',
          'attachments',
        ]);
        const parts = rawDesc.split(/\n\s*\n/);
        const keptParagraphs = [];
        for (let pi = 0; pi < parts.length; pi++) {
          const para = parts[pi];
          const lines = para.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
          const isMetaBlock =
            lines.length > 0 &&
            lines.every((l) => /^[A-Za-z0-9 ._-]{2,28}:\s+.+$/.test(l));
          if (isMetaBlock) {
            for (const l of lines) {
              const idx = l.indexOf(':');
              const k = l.slice(0, idx).trim();
              const val = l.slice(idx + 1).trim();
              if (STAT_KEYS.has(k.toLowerCase()) && val && val.toLowerCase() !== 'none') {
                descStats.push({ label: k, value: val });
              }
            }
          } else {
            keptParagraphs.push(para);
          }
        }
        description = cleanDisplayText(keptParagraphs.join('\n\n')) || undefined;
      }

      const entityUuid = entityRec?._RecordId_ ? String(entityRec._RecordId_) : undefined;
      const baseStats = extractBlueprintEntityStats(entityRec, componentByUuid, entityUuid);
      const seenStatLabels = new Set(baseStats.map((s) => s.label.toLowerCase()));
      for (const ds of descStats) {
        if (!seenStatLabels.has(ds.label.toLowerCase())) {
          baseStats.push(ds);
          seenStatLabels.add(ds.label.toLowerCase());
        }
      }
      const stats = baseStats.slice(0, 6);

      // Parse tier 0 recipe
      const tier0 = (bp.tiers || [])[0];
      const ct = tier0?.recipe?.costs?.craftTime;
      const craftTimeSeconds = ct
        ? Math.round(
            (Number(ct.days) || 0) * 86400 +
              (Number(ct.hours) || 0) * 3600 +
              (Number(ct.minutes) || 0) * 60 +
              (Number(ct.seconds) || 0),
          )
        : 0;

      const recipe = extractRecipeSlots(tier0?.recipe?.costs?.mandatoryCost, '', [], {
        locMap,
        localize,
        resourceTypes,
        loadRecord,
        craftedPropsByPath,
      });

      const relFull = path.relative(dcbDir, file).replace(/\\/g, '/').toLowerCase();
      const id = String(rec._RecordId_ || relFull);

      const bpObj = {
        id,
        recordName: String(rec._RecordName_ || '').replace(/^CraftingBlueprintRecord\./i, ''),
        name,
        ...(manufacturer ? { manufacturer } : {}),
        category,
        subType: subTypeLabel,
        ...(size != null ? { size } : {}),
        ...(grade ? { grade } : {}),
        ...(itemClass ? { itemClass } : {}),
        ...(description ? { description } : {}),
        ...(entityUuid ? { entityUuid } : {}),
        ...(stats.length > 0 ? { stats } : {}),
        craftTimeSeconds,
        recipe,
        missionSources: [],
      };

      blueprints.push(bpObj);
      blueprintByRelPath.set(relFull, bpObj);
      blueprintById.set(id, bpObj);
    } catch {
      // ignore malformed
    }
  }

  blueprints.sort((a, b) => a.name.localeCompare(b.name));

  // Assign deterministic unique URL slugs (e.g. "gammamax", "abrade-scraper-module")
  const usedSlugs = new Map();
  for (const bp of blueprints) {
    const base = slugifyBlueprintName(bp.name);
    const count = usedSlugs.get(base) || 0;
    usedSlugs.set(base, count + 1);
    bp.slug = count === 0 ? base : `${base}-${count + 1}`;
  }

  return { blueprints, blueprintByRelPath, blueprintById };
}

// ============================================================================
// 4. Missions & Blueprint Drop Pools
// ============================================================================

function parseSystemsFromLocationRefs(refs, fallbackText = '') {
  const systems = new Set();
  const regions = new Set();

  const inspect = (raw) => {
    if (!raw) return;
    const s = String(raw).toLowerCase();
    if (s.includes('stanton')) {
      systems.add('Stanton');
      if (s.includes('stanton1') || s.includes('hurston')) regions.add('Hurston');
      else if (s.includes('stanton2') || s.includes('crusader')) regions.add('Crusader');
      else if (s.includes('stanton3') || s.includes('arccorp')) regions.add('ArcCorp');
      else if (s.includes('stanton4') || s.includes('microtech')) regions.add('microTech');
    }
    if (s.includes('pyro')) {
      systems.add('Pyro');
      regions.add('Pyro');
    }
    if (s.includes('nyx') || s.includes('levski') || s.includes('delamar')) {
      systems.add('Nyx');
      regions.add('Nyx');
    }
  };

  for (const r of refs) inspect(r);
  if (systems.size === 0 && fallbackText) inspect(fallbackText);

  return {
    systems: Array.from(systems),
    regions: Array.from(regions),
  };
}

function resolveMissionTokens(rawText, tokenMap) {
  if (!rawText) return '';
  let out = rawText.replace(/~mission\(([^)]+)\)/gi, (_, expr) => {
    const firstKey = String(expr).split('|')[0].trim().toLowerCase();
    if (tokenMap.has(firstKey)) return tokenMap.get(firstKey);
    // Clean human placeholder for dynamic runtime tokens
    const clean = String(expr).split('|')[0].trim();
    const friendly = {
      location: 'Location',
      destination: 'Destination',
      targetname: 'Target',
      system: 'System',
      contractor: 'Contractor',
      item: 'Cargo',
    };
    return `[${friendly[firstKey] || clean}]`;
  });
  return cleanDisplayText(out);
}

function parseDifficultyEnumLevel(raw) {
  const m = String(raw || '').match(/_(\d+)$/);
  return m ? Number(m[1]) : 0;
}

function loadContractDifficultyProfiles(dcbDir) {
  const byRel = new Map();
  const dir = path.join(dcbDir, 'libs', 'foundry', 'records', 'contracts', 'contractdifficultyprofiles');
  for (const file of walkJsonFiles(dir)) {
    try {
      const rec = JSON.parse(fs.readFileSync(file, 'utf8'));
      const v = rec._RecordValue_;
      if (!v) continue;
      const rel = path.relative(dcbDir, file).replace(/\\/g, '/').toLowerCase();
      const name = String(rec._RecordName_ || path.basename(file, '.json')).replace(/^ContractDifficultyProfile\./i, '');
      byRel.set(rel, {
        name,
        mechanicalSkillWeight: Number(v.mechanicalSkillWeight ?? 0.34),
        mentalLoadWeight: Number(v.mentalLoadWeight ?? 0.33),
        riskOfLossWeight: Number(v.riskOfLossWeight ?? 0.22),
        gameKnowledgeWeight: Number(v.gameKnowledgeWeight ?? 0.11),
      });
    } catch {
      // ignore
    }
  }
  return byRel;
}

function loadContractScopeLabels(dcbDir, locMap, localize) {
  const map = new Map([
    ['location', 'Location'],
    ['cluster', 'Local'],
    ['sector', 'Regional'],
    ['planetarybody', 'Global'],
    ['planetarysystem', 'Planetary System'],
    ['solarsystem', 'Intra-System'],
    ['universe', 'Universe'],
  ]);
  const file = path.join(dcbDir, 'libs', 'foundry', 'records', 'missiondata', 'contractscopeglobalparams.json');
  if (!fs.existsSync(file)) return map;
  try {
    const rec = JSON.parse(fs.readFileSync(file, 'utf8'));
    const v = rec._RecordValue_ || {};
    for (const [key, entry] of Object.entries(v)) {
      if (entry && typeof entry === 'object' && entry.displayName) {
        const loc = localize(locMap, entry.displayName);
        if (!isPlaceholderText(loc)) {
          map.set(key.toLowerCase(), loc);
        }
      }
    }
  } catch {
    // ignore
  }
  return map;
}

function loadCareerBoardCatalog(dcbDir, locMap, localize, factionByRelPath) {
  // Maps factionRelPath -> Array<{ boardName, guildName, guildId, isGeneric }>
  const boardsByFactionRel = new Map();
  const dir = path.join(
    dcbDir,
    'libs',
    'foundry',
    'records',
    'entities',
    'scitem',
    'gameplayinteractables',
    'careerboard',
  );
  if (!fs.existsSync(dir)) return boardsByFactionRel;

  const amenityKeyByStem = {
    gpi_careerboard_console_unitedresourceworkers: '@Maps_Amenities_CareerBoard_UnitedResourceWorkers',
    gpi_careerboard_console_academyofsciences: '@Maps_Amenities_CareerBoard_AcademyOfSciences',
    gpi_careerboard_console_interstellartransportguild: '@Maps_Amenities_CareerBoard_InterstellarTransportGuild',
    gpi_careerboard_console_mercenaryguild: '@Maps_Amenities_CareerBoard_MercenaryGuild',
  };

  for (const file of walkJsonFiles(dir)) {
    const stem = path.basename(file, '.json').toLowerCase();
    if (!stem.startsWith('gpi_careerboard_console_')) continue;
    if (/(?:_left_|_middle_|_right_)/.test(stem)) continue;

    try {
      const rec = JSON.parse(fs.readFileSync(file, 'utf8'));
      const comps = rec._RecordValue_?.Components || [];
      const prov = comps.find((c) => c._Type_ === 'EntityComponentMissionBoardUIProvider');
      const bt = prov?.boardType;
      if (!bt || bt._Type_ !== 'MissionBoardType_Career') continue;

      const guildRel = normalizeRecordPath(bt.guildFactionReputation);
      const guildFac = guildRel ? factionByRelPath.get(guildRel) : null;
      const isGeneric = stem.includes('hightech');
      const amenityKey = amenityKeyByStem[stem];
      const amenityLoc = amenityKey ? localize(locMap, amenityKey) : '';
      const boardName = !isPlaceholderText(amenityLoc)
        ? amenityLoc
        : guildFac?.name || 'Guild Contracts Terminal';

      for (const fRef of bt.factions || []) {
        const fRel = normalizeRecordPath(fRef);
        if (!fRel) continue;
        let list = boardsByFactionRel.get(fRel);
        if (!list) {
          list = [];
          boardsByFactionRel.set(fRel, list);
        }
        if (!list.some((x) => x.boardName === boardName)) {
          list.push({
            boardName,
            guildName: guildFac?.name,
            guildId: guildFac?.id,
            isGeneric,
          });
        }
      }
    } catch {
      // ignore
    }
  }

  // Sort so dedicated guild boards come before generic hightech boards
  for (const list of boardsByFactionRel.values()) {
    list.sort((a, b) => Number(a.isGeneric) - Number(b.isGeneric));
  }
  return boardsByFactionRel;
}

function resolveMissionItemNames(props, loadRecord, locMap, localize) {
  const names = [];
  const seen = new Set();
  for (const p of props || []) {
    if (p?.value?._Type_ !== 'MissionPropertyValue_MissionItem') continue;
    for (const cond of p.value.matchConditions || []) {
      for (const itemRef of cond.items || []) {
        const itemRec = loadRecord(itemRef);
        const iv = itemRec?._RecordValue_;
        if (!iv) continue;
        let label = '';
        if (iv.entityClass) {
          const ent = loadRecord(iv.entityClass);
          const attach = (ent?._RecordValue_?.Components || []).find(
            (c) => c._Type_ === 'SAttachableComponentParams',
          )?.AttachDef;
          const entName = localize(locMap, attach?.Localization?.Name);
          if (!isPlaceholderText(entName)) label = entName;
        }
        const variantStr = iv.stringVariants?.variants?.[0]?.string;
        const variantLoc = localize(locMap, variantStr);
        const typeLabel = !isPlaceholderText(variantLoc) ? variantLoc : '';
        const finalLabel =
          label && typeLabel && !label.toLowerCase().includes(typeLabel.toLowerCase())
            ? `${label} (${typeLabel})`
            : label || typeLabel;
        if (finalLabel && !seen.has(finalLabel.toLowerCase())) {
          seen.add(finalLabel.toLowerCase());
          names.push(finalLabel);
        }
      }
    }
  }
  return names;
}

function humanizeHaulingEntityClass(refPath) {
  const stem = path
    .basename(normalizeRecordPath(refPath) || '', '.json')
    .replace(/^haulingentityclass_/i, '');
  if (!stem) return '';

  const parts = stem.split('_').filter(Boolean);
  const baseLabels = {
    cooler: 'Cooler',
    jumpdrive: 'Jump Drive',
    mininglaser: 'Mining Laser',
    orepod: 'Ship Ore Pod',
    powerplant: 'Power Plant',
    quantumdrive: 'Quantum Drive',
    salvagehead: 'Salvage Head',
    salvagerepairmagazines: 'Salvage Repair Magazines',
    shieldgenerator: 'Shield Generator',
    shipbombs: 'Ship Bombs',
    shipgun: 'Ship Gun',
    shipmissiletorpedo: 'Ship Missile / Torpedo',
    tractorbeam: 'Tractor Beam',
  };
  const classLabels = {
    civilian: 'Civilian',
    competition: 'Competition',
    industrial: 'Industrial',
    military: 'Military',
  };

  let base = '';
  const sizes = [];
  let itemClass = '';
  for (const part of parts) {
    const lower = part.toLowerCase();
    if (!base && baseLabels[lower]) {
      base = baseLabels[lower];
    } else if (/^s\d+$/i.test(lower)) {
      sizes.push(`S${Number(lower.slice(1))}`);
    } else if (classLabels[lower]) {
      itemClass = classLabels[lower];
    } else if (lower === 'ship' && base === 'Ship Ore Pod') {
      // already captured
    } else if (!base) {
      base = part.charAt(0).toUpperCase() + part.slice(1);
    }
  }

  const sizeLabel = sizes.length > 1 ? `${sizes[0]}–${sizes[sizes.length - 1]}` : sizes[0] || '';
  return [sizeLabel, itemClass, base].filter(Boolean).join(' ') || humanizeIdentifier(stem);
}

function resolveHaulingEntityName(refPath, loadRecord, locMap, localize) {
  const ent = loadRecord(refPath);
  const attach = (ent?._RecordValue_?.Components || []).find(
    (c) => c._Type_ === 'SAttachableComponentParams',
  )?.AttachDef;
  const locName = localize(locMap, attach?.Localization?.Name);
  if (!isPlaceholderText(locName)) return cleanDisplayText(locName);
  const stem = path.basename(normalizeRecordPath(refPath) || '', '.json');
  return stem
    .replace(/^(?:harvestable|carryable)_(?:mineral|ore)?_?(?:1h|2h)?_?/i, '')
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (ch) => ch.toUpperCase())
    .trim();
}

function parseHaulingOrderEntry(h, resourceTypes, loadRecord, locMap, localize) {
  if (!h || typeof h !== 'object') return null;
  if (h._Type_ === 'HaulingOrderContent_Resource') {
    const mn = Math.round(Number(h.minSCU || 0) * 100) / 100;
    const rawMx = Math.round(Number(h.maxSCU || 0) * 100) / 100;
    const mx = rawMx > mn ? rawMx : mn;
    const bx = Number(h.maxContainerSize || 0);
    const rId = String(h.resource?._RecordId_ || '').toLowerCase();
    const name =
      resourceTypes.byId.get(rId) ||
      humanizeIdentifier(h.resource?._RecordName_ || '');
    if (!name && mn <= 0) return null;
    return {
      name: name || 'Cargo',
      unit: 'SCU',
      minAmount: mn,
      ...(mx > mn ? { maxAmount: mx } : {}),
      ...(bx > 0 ? { maxBoxScu: Math.round(bx) } : {}),
    };
  }
  if (h._Type_ === 'HaulingOrderContent_EntityClass') {
    const mn = Math.round(Number(h.minAmount || 0));
    const rawMx = Math.round(Number(h.maxAmount || 0));
    const mx = rawMx > mn ? rawMx : mn;
    const name = resolveHaulingEntityName(h.entityClass, loadRecord, locMap, localize);
    if (!name || mn <= 0) return null;
    return {
      name,
      unit: 'qty',
      minAmount: mn,
      ...(mx > mn ? { maxAmount: mx } : {}),
    };
  }
  if (h._Type_ === 'HaulingOrderContent_EntityClasses') {
    const mn = Math.round(Number(h.minAmount || 0));
    const rawMx = Math.round(Number(h.maxAmount || 0));
    const mx = rawMx > mn ? rawMx : mn;
    const name = humanizeHaulingEntityClass(h.haulingEntityClasses);
    if (!name || mn <= 0) return null;
    return {
      name,
      unit: 'qty',
      minAmount: mn,
      ...(mx > mn ? { maxAmount: mx } : {}),
    };
  }
  return null;
}

function mergeHaulingItems(rawItems) {
  const byKey = new Map();
  const ordered = [];
  for (const it of rawItems) {
    if (!it) continue;
    const key = `${it.name.toLowerCase()}::${it.unit}`;
    const prev = byKey.get(key);
    if (!prev) {
      const copy = { ...it };
      byKey.set(key, copy);
      ordered.push(copy);
    } else {
      const prevMax = prev.maxAmount ?? prev.minAmount;
      const curMax = it.maxAmount ?? it.minAmount;
      prev.minAmount = Math.round((prev.minAmount + it.minAmount) * 100) / 100;
      const nextMax = Math.round((prevMax + curMax) * 100) / 100;
      if (nextMax > prev.minAmount) prev.maxAmount = nextMax;
      else delete prev.maxAmount;
      if (it.maxBoxScu && (!prev.maxBoxScu || it.maxBoxScu > prev.maxBoxScu)) {
        prev.maxBoxScu = it.maxBoxScu;
      }
    }
  }
  return ordered;
}

function extractHaulingInfo(allProps, tokenMap, resourceTypes, loadRecord, locMap, localize) {
  // Keep contract overrides over generator defaults when missionVariableName matches
  const propByVar = new Map();
  const unnamedProps = [];
  for (const p of allProps) {
    if (p?.value?._Type_ !== 'MissionPropertyValue_HaulingOrders') continue;
    const vName = String(p.missionVariableName || '').trim().toLowerCase();
    if (vName) propByVar.set(vName, p);
    else unnamedProps.push(p);
  }
  const haulingProps = [...propByVar.values(), ...unnamedProps];
  if (haulingProps.length === 0) return undefined;

  const rawItems = [];
  const alternatives = [];

  for (const hp of haulingProps) {
    for (const h of hp.value?.haulingOrderContent || []) {
      if (h?._Type_ === 'HaulingOrderContent_Or') {
        for (const opt of h.options || []) {
          const parsedOpt = mergeHaulingItems(
            (opt.orders || []).map((o) =>
              parseHaulingOrderEntry(o, resourceTypes, loadRecord, locMap, localize),
            ),
          );
          if (parsedOpt.length > 0) alternatives.push(parsedOpt);
        }
      } else {
        const parsed = parseHaulingOrderEntry(h, resourceTypes, loadRecord, locMap, localize);
        if (parsed) rawItems.push(parsed);
      }
    }
  }

  const items = mergeHaulingItems(rawItems);
  const scuItems = items.filter((i) => i.unit === 'SCU');
  let minScu = 0;
  let maxScu = 0;
  let maxBoxScu = 0;
  for (const si of scuItems) {
    minScu += si.minAmount;
    maxScu += si.maxAmount ?? si.minAmount;
    if (si.maxBoxScu && si.maxBoxScu > maxBoxScu) maxBoxScu = si.maxBoxScu;
  }

  const commodities = items.map((i) => i.name);
  const cargoGrade = tokenMap.get('cargogradetoken');

  if (items.length === 0 && alternatives.length === 0 && !cargoGrade) {
    return undefined;
  }

  return {
    ...(minScu > 0 ? { minScu: Math.round(minScu) } : {}),
    ...(maxScu > 0 ? { maxScu: Math.round(maxScu) } : {}),
    ...(maxBoxScu > 0 ? { maxBoxScu: Math.round(maxBoxScu) } : {}),
    ...(commodities.length > 0 ? { commodities } : {}),
    ...(items.length > 0 ? { items } : {}),
    ...(alternatives.length > 0 ? { alternatives } : {}),
    ...(cargoGrade ? { cargoGrade } : {}),
  };
}

function evaluateContractDifficulty(diffObj, timeToComplete, difficultyProfiles) {
  if (!diffObj || typeof diffObj !== 'object') return {};
  const mechanicalSkill = parseDifficultyEnumLevel(diffObj.mechanicalSkill);
  const mentalLoad = parseDifficultyEnumLevel(diffObj.mentalLoad);
  const riskOfLoss = parseDifficultyEnumLevel(diffObj.riskOfLoss);
  const gameKnowledge = parseDifficultyEnumLevel(diffObj.gameKnowledge);
  if (!mechanicalSkill && !mentalLoad && !riskOfLoss && !gameKnowledge) return {};

  const pRel = normalizeRecordPath(diffObj.difficultyProfile);
  const prof = (pRel && difficultyProfiles.get(pRel)) || {
    name: 'General',
    mechanicalSkillWeight: 0.34,
    mentalLoadWeight: 0.33,
    riskOfLossWeight: 0.22,
    gameKnowledgeWeight: 0.11,
  };

  const score = round(
    mechanicalSkill * prof.mechanicalSkillWeight +
      mentalLoad * prof.mentalLoadWeight +
      riskOfLoss * prof.riskOfLossWeight +
      gameKnowledge * prof.gameKnowledgeWeight,
    2,
  );

  // Estimate dynamic aUEC payout from difficulty score & estimated duration (rounded to nearest 500 aUEC)
  let estimatedRewardUec;
  if (Number.isFinite(timeToComplete) && timeToComplete > 0 && Number.isFinite(score) && score > 0) {
    const ratePerMin = 1330 + 265 * score * score;
    const raw = timeToComplete * ratePerMin;
    estimatedRewardUec = Math.max(500, Math.round(raw / 500) * 500);
  }

  return {
    difficulty: {
      profile: prof.name,
      score: score || 0,
      mechanicalSkill,
      mentalLoad,
      riskOfLoss,
      gameKnowledge,
    },
    ...(estimatedRewardUec ? { estimatedRewardUec } : {}),
  };
}

// ============================================================================
// 4b. Ship Cargo Manifests, Tag Database & Salvage Ship Pools
// ============================================================================

const ALLIED_SHIP_SPAWN_VARS = new Set([
  'AttackedShipSpawnDescriptions_BP',
  'SupportAttackedShip_AttackedShipSpawnDescriptions_BP',
  'Phase1_AttackedShipSpawnDescription_BP',
  'EscortShipFromLandingArea_EscortShip_BP',
  'EscortShipToLandingArea_EscortShip_BP',
  'EscortShip_BP',
]);

const SKIP_CARGO_RESOURCE_RE = /^(?:ShipAmmoSize\d+|ShipCountermeasures|<= PLACEHOLDER)/i;

function loadTagDatabase(dcbDir) {
  const tagById = new Map();
  const file = path.join(dcbDir, 'libs', 'foundry', 'records', 'tagdatabase', 'tagdatabase.tagdatabase.json');
  if (!fs.existsSync(file)) return tagById;
  try {
    const db = JSON.parse(fs.readFileSync(file, 'utf8'));
    const walk = (node, prefix = '') => {
      if (!node || typeof node !== 'object') return;
      if (Array.isArray(node)) {
        for (const item of node) walk(item, prefix);
        return;
      }
      const name = node.tagName || node.name || '';
      const id = String(node.GUID || node.guid || node._RecordId_ || node.id || '').toLowerCase();
      const full = name ? (prefix ? `${prefix}.${name}` : name) : prefix;
      if (id && full) tagById.set(id, full);
      for (const v of Object.values(node)) {
        if (v && typeof v === 'object') walk(v, full);
      }
    };
    walk(db);
  } catch {
    // ignore
  }
  return tagById;
}

function cleanSpaceshipDisplayName(rawName, recName) {
  if (rawName && !isPlaceholderText(rawName)) {
    return cleanDisplayText(rawName);
  }
  return String(recName || '')
    .replace(/^EntityClassDefinition\./i, '')
    .replace(/_Unmanned_Salvage$/i, '')
    .replace(/_GS$/i, '')
    .replace(/^(?:AEGS|ANVL|ARGO|BANU|CNOU|CRUS|DRAK|ESPR|GAMA|GRIN|KRIG|MISC|MRAI|ORIG|RSI|TMBL|VNCL|XNAA)_/i, '')
    .replace(/_/g, ' ')
    .trim();
}

function loadSalvageShipPools(dcbDir, tagById, locMap, localize) {
  const poolsBySize = new Map();
  if (tagById.size === 0) return poolsBySize;
  const dir = path.join(dcbDir, 'libs', 'foundry', 'records', 'entities', 'spaceships');
  if (!fs.existsSync(dir)) return poolsBySize;

  for (const file of walkJsonFiles(dir)) {
    let rawText;
    try {
      rawText = fs.readFileSync(file, 'utf8');
    } catch {
      continue;
    }
    if (!rawText.includes('tagdatabase')) continue;
    let rec;
    try {
      rec = JSON.parse(rawText);
    } catch {
      continue;
    }
    const foundTags = [];
    const walk = (o) => {
      if (!o || typeof o !== 'object') return;
      if (Array.isArray(o)) {
        for (const x of o) walk(x);
        return;
      }
      if (o._RecordId_ && typeof o._RecordPath_ === 'string' && o._RecordPath_.includes('tagdatabase')) {
        const tag = tagById.get(String(o._RecordId_).toLowerCase());
        if (tag && tag.startsWith('Missions.MissionType.Salvage.AvailableToSalvage.')) {
          foundTags.push(tag.split('.').pop());
        }
      }
      for (const v of Object.values(o)) {
        if (v && typeof v === 'object') walk(v);
      }
    };
    walk(rec);
    if (foundTags.length === 0) continue;

    const vehComp = (rec._RecordValue_?.Components || []).find((c) => c._Type_ === 'VehicleComponentParams');
    const dispName = cleanSpaceshipDisplayName(
      localize(locMap, vehComp?.vehicleName),
      rec._RecordName_ || path.basename(file, '.json'),
    );
    if (!dispName) continue;

    for (const sizeKey of foundTags) {
      let set = poolsBySize.get(sizeKey);
      if (!set) {
        set = new Set();
        poolsBySize.set(sizeKey, set);
      }
      set.add(dispName);
    }
  }

  const out = new Map();
  for (const [sizeKey, set] of poolsBySize) {
    out.set(sizeKey, Array.from(set).sort());
  }
  return out;
}

function loadCargoManifests(dcbDir, tagById, resourceTypes) {
  const manifests = [];
  const dir = path.join(dcbDir, 'libs', 'foundry', 'records', 'cargomanifest');
  if (!fs.existsSync(dir) || tagById.size === 0) return manifests;

  for (const file of walkJsonFiles(dir)) {
    let rec;
    try {
      rec = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch {
      continue;
    }
    const v = rec._RecordValue_;
    if (!v) continue;

    const descTags = new Set(
      (v.descriptionTags?.tags || [])
        .map((t) => tagById.get(String(t._RecordId_ || '').toLowerCase()))
        .filter(Boolean),
    );
    if (descTags.size === 0) continue;

    const cap = v.cargoFillCapacity || {};
    const itemsMap = new Map();

    const addItem = (rid, recName, prob, boxes) => {
      const id = String(rid || '').toLowerCase();
      const rawName = resourceTypes.byId.get(id) || humanizeIdentifier(recName || '');
      if (!rawName || isPlaceholderText(rawName) || SKIP_CARGO_RESOURCE_RE.test(rawName)) return;
      const pct = Math.max(1, Math.min(100, Math.round(Number(prob ?? 1) * 100)));
      const prev = itemsMap.get(rawName);
      if (!prev) {
        itemsMap.set(rawName, {
          name: rawName,
          chancePct: pct,
          ...(boxes ? { boxes } : {}),
        });
      } else {
        prev.chancePct = Math.max(prev.chancePct, pct);
        if (boxes) prev.boxes = (prev.boxes || 0) + boxes;
      }
    };

    if (cap._Type_ === 'CargoFillCapacityValue_Custom') {
      const walkCustom = (o) => {
        if (!o || typeof o !== 'object') return;
        if (Array.isArray(o)) {
          for (const x of o) walkCustom(x);
          return;
        }
        if (o.resource?._RecordId_ && Number(o.probability ?? 1) > 0) {
          addItem(o.resource._RecordId_, o.resource._RecordName_, o.probability ?? 1, 1);
        }
        for (const val of Object.values(o)) {
          if (val && typeof val === 'object') walkCustom(val);
        }
      };
      walkCustom(cap);
    } else {
      for (const r of cap.resources || []) {
        if (Number(r.probability ?? 1) <= 0) continue;
        addItem(r.resource?._RecordId_, r.resource?._RecordName_, r.probability ?? 1);
      }
    }

    for (const rule of v.cargoSpawnRules || []) {
      const p = Number(rule.probability ?? 1);
      if (p <= 0) continue;
      if (rule._Type_ === 'CargoSpawnResourceDef') {
        for (const res of rule.resources || []) {
          addItem(res._RecordId_, res._RecordName_, p);
        }
      }
    }

    const items = Array.from(itemsMap.values()).sort(
      (a, b) => b.chancePct - a.chancePct || a.name.localeCompare(b.name),
    );
    if (items.length === 0) continue;

    let legality = 'Custom';
    if (descTags.has('AI.CargoManifest.General.Legality.Legal')) legality = 'Legal';
    else if (descTags.has('AI.CargoManifest.General.Legality.Mixed')) legality = 'Mixed';
    else if (descTags.has('AI.CargoManifest.General.Legality.Ilegal')) legality = 'Illegal';

    const minFillPct =
      cap.minCapacityRange != null && Number.isFinite(Number(cap.minCapacityRange))
        ? Math.round(Number(cap.minCapacityRange) * 100)
        : undefined;
    const maxFillPct =
      cap.maxCapacityRange != null && Number.isFinite(Number(cap.maxCapacityRange))
        ? Math.round(Number(cap.maxCapacityRange) * 100)
        : undefined;

    manifests.push({
      file: path.basename(file, '.json'),
      descTags,
      legality,
      minFillPct,
      maxFillPct,
      items,
    });
  }

  return manifests;
}

function resolveCargoManifestsForTags(cargoTags, manifests) {
  const expanded = new Set(cargoTags);
  for (const t of cargoTags) {
    if (t.startsWith('AI.CargoManifest.General.')) {
      expanded.add('AI.CargoManifest.General');
    }
  }
  const candidates = manifests
    .filter((m) => m.descTags.size > 0 && [...m.descTags].every((t) => expanded.has(t)))
    .sort((a, b) => b.descTags.size - a.descTags.size);
  if (candidates.length > 0) {
    const best = candidates[0].descTags.size;
    return candidates.filter((m) => m.descTags.size === best);
  }
  return manifests.filter((m) => cargoTags.every((t) => m.descTags.has(t)));
}

function classifyShipPool(shipTags, cargoTags, salvageShipPools) {
  const salvageSizeTag = shipTags.find((t) =>
    t.startsWith('Missions.MissionType.Salvage.AvailableToSalvage.'),
  );
  const explicitModelTag = shipTags.find((t) => /^AI\.Ship\.(?:Model|Series)\./.test(t));

  if (explicitModelTag) {
    const modelName = explicitModelTag
      .replace(/^AI\.Ship\.(?:Model|Series)\./, '')
      .replace(/_/g, ' ')
      .trim();
    return { shipPoolLabel: modelName, exampleShips: [modelName] };
  }

  if (salvageSizeTag) {
    const sizeKey = salvageSizeTag.split('.').pop();
    const ships = salvageShipPools.get(sizeKey) || [];
    const label =
      ships.length > 0
        ? `${sizeKey} Salvage Pool (${ships.length} ${ships.length === 1 ? 'ship' : 'ships'})`
        : `${sizeKey} Salvage Pool`;
    return {
      shipPoolLabel: label,
      ...(ships.length > 0 ? { exampleShips: ships } : {}),
    };
  }

  if (cargoTags.some((t) => t.includes('ShipHeist.Freelancer'))) {
    return { shipPoolLabel: 'Freelancer (Heist Target)', exampleShips: ['Freelancer'] };
  }

  return {};
}

function extractMissionCargoLoot({
  missionType,
  contractProps,
  genProps,
  tmplProps,
  tagById,
  cargoManifests,
  salvageShipPools,
}) {
  if (missionType === 'Refueling' || cargoManifests.length === 0 || tagById.size === 0) {
    return undefined;
  }

  const overriddenVars = new Set(
    (contractProps || []).map((p) => p?.missionVariableName).filter(Boolean),
  );

  const collectSpawns = (props, skipOverridden) => {
    const out = [];
    const walk = (o, varCtx = '') => {
      if (!o || typeof o !== 'object') return;
      if (Array.isArray(o)) {
        for (const x of o) walk(x, varCtx);
        return;
      }
      const nextCtx = o.missionVariableName || varCtx;
      if (o._Type_ === 'SpawnDescription_Ship') {
        if (skipOverridden && nextCtx && overriddenVars.has(nextCtx)) return;
        if (nextCtx && ALLIED_SHIP_SPAWN_VARS.has(nextCtx)) return;
        const tags = (o.tags?.tags || [])
          .map((t) => tagById.get(String(t._RecordId_ || '').toLowerCase()))
          .filter(Boolean);
        const cargoTags = tags.filter((t) => t.startsWith('AI.CargoManifest.'));
        if (cargoTags.length > 0) {
          out.push({
            varName: nextCtx,
            cargoTags: Array.from(new Set(cargoTags)),
            shipTags: tags.filter(
              (t) => !t.startsWith('AI.CargoManifest.') && !t.startsWith('AI.Ship.SpawnFlags.'),
            ),
          });
        }
      }
      for (const v of Object.values(o)) {
        if (v && typeof v === 'object') walk(v, nextCtx);
      }
    };
    walk(props);
    return out;
  };

  const spawns = [
    ...collectSpawns(contractProps, false),
    ...collectSpawns(genProps, true),
    ...collectSpawns(tmplProps, true),
  ];
  if (spawns.length === 0) return undefined;

  const mergedGroups = new Map();

  for (const sp of spawns) {
    const matched = resolveCargoManifestsForTags(sp.cargoTags, cargoManifests);
    if (matched.length === 0) continue;

    let sourceKind = 'combat';
    if (missionType === 'Salvage' || sp.varName === 'SalvageSpawnDescription_BP') {
      sourceKind = 'salvage';
    } else if (sp.varName === 'CargoShip_BP') {
      sourceKind = 'recover_cargo';
    } else if (sp.varName === 'HeistShip_BP' || sp.cargoTags.some((t) => t.includes('ShipHeist'))) {
      sourceKind = 'heist';
    } else if (missionType === 'Bounty Hunter') {
      sourceKind = 'bounty';
    }

    const { shipPoolLabel, exampleShips } = classifyShipPool(
      sp.shipTags,
      sp.cargoTags,
      salvageShipPools,
    );

    for (const mf of matched) {
      const itemSig = mf.items.map((i) => `${i.name}:${i.chancePct}:${i.boxes || 0}`).join('|');
      const groupKey = `${sourceKind}::${mf.legality}::${shipPoolLabel || ''}::${itemSig}`;
      const existing = mergedGroups.get(groupKey);
      if (!existing) {
        mergedGroups.set(groupKey, {
          sourceKind,
          ...(shipPoolLabel ? { shipPoolLabel } : {}),
          ...(exampleShips ? { exampleShips } : {}),
          legality: mf.legality,
          ...(mf.minFillPct != null ? { minFillPct: mf.minFillPct } : {}),
          ...(mf.maxFillPct != null ? { maxFillPct: mf.maxFillPct } : {}),
          items: mf.items,
        });
      } else {
        if (mf.minFillPct != null) {
          existing.minFillPct =
            existing.minFillPct != null ? Math.min(existing.minFillPct, mf.minFillPct) : mf.minFillPct;
        }
        if (mf.maxFillPct != null) {
          existing.maxFillPct =
            existing.maxFillPct != null ? Math.max(existing.maxFillPct, mf.maxFillPct) : mf.maxFillPct;
        }
      }
    }
  }

  const groups = Array.from(mergedGroups.values());
  return groups.length > 0 ? groups : undefined;
}

function extractMissionsAndDrops(dcbDir, loadRecord, locMap, localize, factionCtx, bpCtx) {
  const { factionByRelPath, scopeByRelPath, standingByRelPath } = factionCtx;
  const { blueprintByRelPath } = bpCtx;
  const resourceTypes = loadResourceTypes(dcbDir, locMap, localize);
  const tagById = loadTagDatabase(dcbDir);
  const salvageShipPools = loadSalvageShipPools(dcbDir, tagById, locMap, localize);
  const cargoManifests = loadCargoManifests(dcbDir, tagById, resourceTypes);
  const difficultyProfiles = loadContractDifficultyProfiles(dcbDir);
  const contractScopeLabels = loadContractScopeLabels(dcbDir, locMap, localize);
  const careerBoardsByFactionRel = loadCareerBoardCatalog(dcbDir, locMap, localize, factionByRelPath);
  const noticeBoardLabelRaw = localize(locMap, '@Maps_Amenities_NoticeBoard');
  const noticeBoardLabel = !isPlaceholderText(noticeBoardLabelRaw) ? noticeBoardLabelRaw : 'Personal Contracts';

  // Load mission types
  const missionTypeByRel = new Map();
  for (const file of walkJsonFiles(path.join(dcbDir, 'libs', 'foundry', 'records', 'missiontype'))) {
    try {
      const rec = JSON.parse(fs.readFileSync(file, 'utf8'));
      const rel = path.relative(dcbDir, file).replace(/\\/g, '/').toLowerCase();
      const locName = localize(locMap, rec._RecordValue_?.LocalisedTypeName);
      const fallback = path.basename(file, '.json').replace(/_/g, ' ');
      missionTypeByRel.set(rel, !isPlaceholderText(locName) ? locName : fallback);
    } catch {
      // ignore
    }
  }

  // Load reputation reward amounts
  const repAmountByRel = new Map();
  for (const file of walkJsonFiles(path.join(dcbDir, 'libs', 'foundry', 'records', 'reputation', 'rewards'))) {
    try {
      const rec = JSON.parse(fs.readFileSync(file, 'utf8'));
      const rel = path.relative(dcbDir, file).replace(/\\/g, '/').toLowerCase();
      const amt = Number(rec._RecordValue_?.reputationAmount);
      if (Number.isFinite(amt)) repAmountByRel.set(rel, amt);
    } catch {
      // ignore
    }
  }

  // Load blueprint reward pools
  const bpPoolByRel = new Map();
  for (const file of walkJsonFiles(path.join(dcbDir, 'libs', 'foundry', 'records', 'crafting', 'blueprintrewards'))) {
    try {
      const rec = JSON.parse(fs.readFileSync(file, 'utf8'));
      const rel = path.relative(dcbDir, file).replace(/\\/g, '/').toLowerCase();
      const rewards = rec._RecordValue_?.blueprintRewards || [];
      const items = [];
      let totalWeight = 0;
      for (const r of rewards) {
        const bRel = normalizeRecordPath(r.blueprintRecord);
        const bp = bRel ? blueprintByRelPath.get(bRel) : null;
        if (!bp) continue;
        const w = Number(r.weight || 1);
        totalWeight += w;
        items.push({ blueprintId: bp.id, weight: w });
      }
      if (items.length > 0) {
        const poolName = String(rec._RecordName_ || path.basename(file, '.json')).replace(
          /^BlueprintPoolRecord\./i,
          '',
        );
        const rawPoolLabel = localize(locMap, rec._RecordValue_?.blueprintPoolDisplayName);
        const poolLabel = !isPlaceholderText(rawPoolLabel) ? rawPoolLabel : undefined;
        bpPoolByRel.set(rel, {
          poolId: String(rec._RecordId_ || rel),
          poolName,
          ...(poolLabel ? { poolLabel } : {}),
          totalWeight,
          items,
        });
      }
    } catch {
      // ignore
    }
  }

  const missions = [];
  const cgRoot = path.join(dcbDir, 'libs', 'foundry', 'records', 'contracts', 'contractgenerator');

  const pushUniqueReq = (reqs, req) => {
    const existingIdx = reqs.findIndex(
      (r) => r.factionId === req.factionId && r.scopeId === req.scopeId,
    );
    if (existingIdx === -1) {
      reqs.push(req);
    } else {
      // Keep the stricter minRankIndex
      const prev = reqs[existingIdx];
      if (req.minRankIndex > prev.minRankIndex) {
        reqs[existingIdx] = req;
      }
    }
  };

  for (const file of walkJsonFiles(cgRoot)) {
    const relFromCg = path.relative(cgRoot, file).replace(/\\/g, '/');
    const folderParts = relFromCg.split('/');
    const generatorGroup = folderParts.length > 1 ? folderParts[0] : 'General';

    let rec;
    try {
      rec = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch {
      continue;
    }

    for (const g of rec._RecordValue_?.generators || []) {
      if (g.notForRelease || g.workInProgress) continue;

      const genFacRel = normalizeRecordPath(g.factionReputation);
      const genScopeRel = normalizeRecordPath(g.reputationScope);
      const genPrereqs = g.defaultAvailability?.prerequisites || [];
      const genStrParams = g.contractParams?.stringParamOverrides || [];
      const genPropOverrides = g.contractParams?.propertyOverrides || [];

      const allContracts = [
        ...(g.introContracts || []),
        ...(g.contracts || []),
        ...(g.legacyContracts || []),
      ];

      for (const c of allContracts) {
        if (c.notForRelease || c.workInProgress) continue;

        if (c._Type_ === 'ContractLegacy') {
          const mb = loadRecord(c.missionBrokerEntry);
          const v = mb?._RecordValue_;
          if (!v || v.notForRelease) continue;

          // Build token map from properties
          const tokenMap = new Map();
          const contractorLoc = localize(locMap, v.missionGiver);
          if (!isPlaceholderText(contractorLoc)) tokenMap.set('contractor', contractorLoc);
          for (const p of v.properties || []) {
            if (p.extendedTextToken && p.value?.options?.[0]?.textId) {
              const tVal = localize(locMap, p.value.options[0].textId);
              if (!isPlaceholderText(tVal)) {
                tokenMap.set(String(p.extendedTextToken).toLowerCase(), tVal);
              }
            }
          }

          const rawTitle = localize(locMap, v.title);
          const title = resolveMissionTokens(
            !isPlaceholderText(rawTitle) ? rawTitle : c.debugName || mb._RecordName_,
            tokenMap,
          );
          if (!title || title.includes('PLACEHOLDER')) continue;

          const rawDesc = localize(locMap, v.description);
          const description = !isPlaceholderText(rawDesc) ? resolveMissionTokens(rawDesc, tokenMap) : undefined;

          const mtRel = normalizeRecordPath(v.type);
          const missionType = (mtRel && missionTypeByRel.get(mtRel)) || 'Mission';

          // Rank requirements
          const rankRequirements = [];
          for (const expr of v.reputationRequirements?.expression || []) {
            const fRel = normalizeRecordPath(expr.factionReputation);
            const sRel = normalizeRecordPath(expr.reputationScope);
            const fac = fRel ? factionByRelPath.get(fRel) : null;
            const sc = sRel ? scopeByRelPath.get(sRel) : null;
            if (!fac || !sc) continue;
            ensureScopeOnFaction(fac, sc);
            const st = resolveRankInScope(sc, expr.standing, standingByRelPath);
            if (!st) continue;
            const cmp = String(expr.comparison || 'GreaterThanOrEqualTo');
            const comparison =
              cmp === 'EqualTo'
                ? 'eq'
                : cmp === 'LessThanOrEqualTo' || cmp === 'LessThan'
                  ? 'lte'
                  : 'gte';
            pushUniqueReq(rankRequirements, {
              factionId: fac.id,
              factionName: fac.name,
              scopeId: sc.id,
              scopeName: sc.name,
              minRankId: st.id,
              minRankName: st.name,
              minRankIndex: st.rankIndex,
              comparison,
            });
          }

          // Rep rewards (success slot 0)
          const repRewards = [];
          for (const ra of v.missionResultReputationRewards?.[0]?.reputationAmounts || []) {
            const fRel = normalizeRecordPath(ra.factionReputation);
            const sRel = normalizeRecordPath(ra.reputationScope);
            const rRel = normalizeRecordPath(ra.reward);
            const fac = fRel ? factionByRelPath.get(fRel) : null;
            const sc = sRel ? scopeByRelPath.get(sRel) : null;
            const amount = rRel ? repAmountByRel.get(rRel) : undefined;
            if (fac && sc && Number.isFinite(amount) && amount !== 0) {
              ensureScopeOnFaction(fac, sc);
              repRewards.push({
                factionId: fac.id,
                factionName: fac.name,
                scopeId: sc.id,
                scopeName: sc.name,
                amount,
              });
            }
          }

          const primaryFac =
            (rankRequirements[0] && factionCtx.factionById.get(rankRequirements[0].factionId)) ||
            (repRewards[0] && factionCtx.factionById.get(repRewards[0].factionId)) ||
            (genFacRel ? factionByRelPath.get(genFacRel) : null);

          const locRefs = [v.locationMissionAvailable, v.localityAvailable].filter(Boolean);
          const { systems, regions } = parseSystemsFromLocationRefs(
            locRefs,
            `${c.debugName || ''} ${g.debugName || ''}`,
          );

          // Hauling info if present
          let hauling;
          const maxScuText = tokenMap.get('missionmaxscusize');
          if (maxScuText || tokenMap.has('cargogradetoken')) {
            const boxMatch = maxScuText?.match(/(\d+)\s*SCU/i);
            hauling = {
              ...(boxMatch ? { maxBoxScu: Number(boxMatch[1]) } : {}),
              ...(tokenMap.get('cargogradetoken') ? { cargoGrade: tokenMap.get('cargogradetoken') } : {}),
              ...(tokenMap.get('cargoroutetoken') ? { cargoRoute: tokenMap.get('cargoroutetoken') } : {}),
            };
          }

          const rewardUec = Number(v.missionReward?.reward || 0);
          const guildRep = repRewards.find((rr) => factionCtx.factionById.get(rr.factionId)?.isGuild);
          const personalCooldown = Number(v.personalCooldownTime || 0);
          const abandonCooldown = Number(v.abandonedCooldownTime || 0);
          const respawnMin = Number(v.respawnTime || 0);
          const legacyRules = {
            onceOnly: Boolean(v.onceOnly),
            canReacceptAfterAbandoning: Boolean(v.canReacceptAfterAbandoning),
            canReacceptAfterFailing: Boolean(v.canReacceptAfterFailing),
            ...(v.availableInPrison ? { availableInPrison: true } : {}),
            ...(Number(v.maxPlayersPerInstance) > 1
              ? { maxPlayersPerInstance: Number(v.maxPlayersPerInstance) }
              : {}),
            ...(personalCooldown > 0 ? { cooldownMinutes: round(personalCooldown, 1) } : {}),
            ...(abandonCooldown > 0 ? { abandonCooldownMinutes: round(abandonCooldown, 1) } : {}),
            ...(respawnMin > 0 ? { respawnMinutes: round(respawnMin, 1) } : {}),
          };
          const missionGiverName =
            !isPlaceholderText(contractorLoc) ? contractorLoc : undefined;

          missions.push({
            id: String(c.id || mb._RecordId_),
            debugName: String(c.debugName || mb._RecordName_ || ''),
            sourceKind: 'legacy',
            title,
            ...(description ? { description } : {}),
            missionType,
            lawful: v.lawfulMission !== false,
            canBeShared: Boolean(v.canBeShared),
            ...(Number(v.missionBuyInAmount) > 0 ? { buyIn: Number(v.missionBuyInAmount) } : {}),
            ...(Number(v.missionDeadline?.missionCompletionTime) > 0
              ? { deadlineMinutes: Math.round(Number(v.missionDeadline.missionCompletionTime)) }
              : {}),
            ...(primaryFac ? { factionId: primaryFac.id, factionName: primaryFac.name } : {}),
            ...(guildRep
              ? { guildFactionId: guildRep.factionId, guildFactionName: guildRep.factionName }
              : {}),
            ...(missionGiverName ? { missionGiver: missionGiverName } : {}),
            generatorGroup,
            systems,
            ...(regions.length > 0 ? { regions } : {}),
            acceptAt: {
              kind: 'mobiglas',
              primary: 'mobiGlas Contracts Manager',
              hideInMobiGlas: false,
            },
            rules: legacyRules,
            rankRequirements,
            ...(rewardUec > 0 ? { rewardUec } : {}),
            isCalculatedReward: false,
            repRewards,
            ...(hauling && Object.keys(hauling).length > 0 ? { hauling } : {}),
            blueprintDrops: [],
          });
        } else {
          // CareerContract / Contract
          const tmplRec = loadRecord(c.template);
          const tmplVal = tmplRec?._RecordValue_;

          const tokenMap = new Map();
          const allProps = [...genPropOverrides, ...(c.paramOverrides?.propertyOverrides || [])];
          for (const p of allProps) {
            if (p.extendedTextToken && p.value?.options?.[0]?.textId) {
              const tVal = localize(locMap, p.value.options[0].textId);
              if (!isPlaceholderText(tVal)) {
                tokenMap.set(String(p.extendedTextToken).toLowerCase(), tVal);
              }
            }
          }

          const strParamMap = new Map();
          for (const sp of [...genStrParams, ...(c.paramOverrides?.stringParamOverrides || [])]) {
            if (sp.param && sp.value) strParamMap.set(String(sp.param), sp.value);
          }
          if (strParamMap.has('Contractor')) {
            const cLoc = localize(locMap, strParamMap.get('Contractor'));
            if (!isPlaceholderText(cLoc)) tokenMap.set('contractor', cLoc);
          }

          const rawTitleKey =
            strParamMap.get('Title') ||
            tmplVal?.contractDisplayInfo?.displayString?.[0] ||
            '';
          const rawTitle = localize(locMap, rawTitleKey);
          const title = resolveMissionTokens(
            !isPlaceholderText(rawTitle) ? rawTitle : humanizeIdentifier(c.debugName || ''),
            tokenMap,
          );
          if (!title || title.includes('PLACEHOLDER')) continue;

          const rawDescKey =
            strParamMap.get('Description') ||
            tmplVal?.contractDisplayInfo?.displayString?.[1] ||
            '';
          const rawDesc = localize(locMap, rawDescKey);
          const description = !isPlaceholderText(rawDesc) ? resolveMissionTokens(rawDesc, tokenMap) : undefined;

          const mtRef = c.paramOverrides?.missionTypeOverride || tmplVal?.contractDisplayInfo?.type;
          const mtRel = normalizeRecordPath(mtRef);
          const missionType = (mtRel && missionTypeByRel.get(mtRel)) || 'Contract';

          // Rank requirements: generator career scope + additional/default ContractPrerequisite_Reputation
          const rankRequirements = [];
          if (genFacRel && genScopeRel && (c.minStanding || c.maxStanding)) {
            const fac = factionByRelPath.get(genFacRel);
            const sc = scopeByRelPath.get(genScopeRel);
            if (fac && sc) {
              ensureScopeOnFaction(fac, sc);
              const minSt = resolveRankInScope(sc, c.minStanding, standingByRelPath) || sc.ranks[sc.defaultRankIndex];
              const maxSt = c.maxStanding ? resolveRankInScope(sc, c.maxStanding, standingByRelPath) : null;
              const isTopMax = !maxSt || maxSt.rankIndex >= sc.ranks.length - 1;
              const comparison =
                maxSt && minSt.rankIndex === maxSt.rankIndex
                  ? 'eq'
                  : isTopMax
                    ? 'gte'
                    : 'range';
              pushUniqueReq(rankRequirements, {
                factionId: fac.id,
                factionName: fac.name,
                scopeId: sc.id,
                scopeName: sc.name,
                minRankId: minSt.id,
                minRankName: minSt.name,
                minRankIndex: minSt.rankIndex,
                ...(maxSt
                  ? { maxRankId: maxSt.id, maxRankName: maxSt.name, maxRankIndex: maxSt.rankIndex }
                  : {}),
                comparison,
              });
            }
          }

          const allPrereqs = [...genPrereqs, ...(c.additionalPrerequisites || [])];
          const localityRefs = [];
          for (const pr of allPrereqs) {
            if (pr._Type_ === 'ContractPrerequisite_Reputation' && !pr.exclude) {
              const fRel = normalizeRecordPath(pr.factionReputation);
              const sRel = normalizeRecordPath(pr.scope || pr.reputationScope);
              const fac = fRel ? factionByRelPath.get(fRel) : null;
              const sc = sRel ? scopeByRelPath.get(sRel) : null;
              if (fac && sc) {
                ensureScopeOnFaction(fac, sc);
                const minSt =
                  resolveRankInScope(sc, pr.minStanding, standingByRelPath) || sc.ranks[sc.defaultRankIndex];
                const maxSt = pr.maxStanding ? resolveRankInScope(sc, pr.maxStanding, standingByRelPath) : null;
                const isTopMax = !maxSt || maxSt.rankIndex >= sc.ranks.length - 1;
                const comparison =
                  maxSt && minSt.rankIndex === maxSt.rankIndex
                    ? 'eq'
                    : isTopMax
                      ? 'gte'
                      : 'range';
                pushUniqueReq(rankRequirements, {
                  factionId: fac.id,
                  factionName: fac.name,
                  scopeId: sc.id,
                  scopeName: sc.name,
                  minRankId: minSt.id,
                  minRankName: minSt.name,
                  minRankIndex: minSt.rankIndex,
                  ...(maxSt
                    ? { maxRankId: maxSt.id, maxRankName: maxSt.name, maxRankIndex: maxSt.rankIndex }
                    : {}),
                  comparison,
                });
              }
            } else if (pr._Type_ === 'ContractPrerequisite_Locality' && pr.localityAvailable) {
              localityRefs.push(pr.localityAvailable);
              const locRec = loadRecord(pr.localityAvailable);
              for (const al of locRec?._RecordValue_?.availableLocations || []) {
                localityRefs.push(al);
              }
            } else if (pr._Type_ === 'ContractPrerequisite_Location' && pr.location) {
              localityRefs.push(pr.location);
            }
          }

          // Contract results: UEC, Rep, Blueprints
          const repRewards = [];
          const blueprintDrops = [];
          let rewardUec = 0;
          let isCalculatedReward = false;

          for (const r of c.contractResults?.contractResults || []) {
            if (r._Type_ === 'ContractResult_CalculatedReward' && r.missionResults?.[0]) {
              isCalculatedReward = true;
            } else if (r._Type_ === 'ContractResult_Reward' && r.missionResults?.[0]) {
              rewardUec = Math.max(rewardUec, Number(r.contractReward?.reward || r.contractReward?.max || 0));
            } else if (r._Type_ === 'ContractResult_LegacyReputation' && r.missionResults?.[0]) {
              const ra = r.contractResultReputationAmounts;
              const fRel = normalizeRecordPath(ra?.factionReputation);
              const sRel = normalizeRecordPath(ra?.reputationScope);
              const rRel = normalizeRecordPath(ra?.reward);
              const fac = fRel ? factionByRelPath.get(fRel) : null;
              const sc = sRel ? scopeByRelPath.get(sRel) : null;
              const amount = rRel ? repAmountByRel.get(rRel) : undefined;
              if (fac && sc && Number.isFinite(amount) && amount !== 0) {
                ensureScopeOnFaction(fac, sc);
                // Merge duplicate entries for same faction+scope
                const prev = repRewards.find((x) => x.factionId === fac.id && x.scopeId === sc.id);
                if (prev) prev.amount += amount;
                else {
                  repRewards.push({
                    factionId: fac.id,
                    factionName: fac.name,
                    scopeId: sc.id,
                    scopeName: sc.name,
                    amount,
                  });
                }
              }
            } else if (r._Type_ === 'BlueprintRewards' && r.missionResults?.[0]) {
              const pRel = normalizeRecordPath(r.blueprintPool);
              const pool = pRel ? bpPoolByRel.get(pRel) : null;
              if (pool) {
                const chance = Number(r.chance ?? 1);
                for (const item of pool.items) {
                  blueprintDrops.push({
                    blueprintId: item.blueprintId,
                    chance,
                    poolSize: pool.items.length,
                    weight: item.weight,
                    totalWeight: pool.totalWeight,
                    poolName: pool.poolName,
                    ...(pool.poolLabel ? { poolLabel: pool.poolLabel } : {}),
                  });
                }
              }
            }
          }

          // Primary faction (prefer generator faction, else non-guild req, else first req/reward)
          const nonGuildReq = rankRequirements.find((r) => {
            const f = factionCtx.factionById.get(r.factionId);
            return f && !f.isGuild;
          });
          const primaryFac =
            (genFacRel ? factionByRelPath.get(genFacRel) : null) ||
            (nonGuildReq ? factionCtx.factionById.get(nonGuildReq.factionId) : null) ||
            (rankRequirements[0] ? factionCtx.factionById.get(rankRequirements[0].factionId) : null) ||
            (repRewards[0] ? factionCtx.factionById.get(repRewards[0].factionId) : null);

          const { systems, regions } = parseSystemsFromLocationRefs(
            localityRefs,
            `${c.debugName || ''} ${g.debugName || ''} ${title}`,
          );

          // Hauling orders (with per-material / per-item breakdown)
          const hauling = extractHaulingInfo(
            allProps,
            tokenMap,
            resourceTypes,
            loadRecord,
            locMap,
            localize,
          );

          const estMinutes = Number(c.contractResults?.timeToComplete || 0);
          const buyIn = Number(c.contractResults?.contractBuyInAmount || 0);
          const illegal = Boolean(tmplVal?.contractDisplayInfo?.illegal);
          const canBeShared = Boolean(tmplVal?.contractClass?.additionalParams?.canBeShared);

          // Resolve where the contract is accepted (Guild Career Terminal / Notice Board / mobiGlas)
          const da = g.defaultAvailability || {};
          const hideInMobiGlas = Boolean(da.hideInMobiGlas);
          const boardAvailability = String(da.missionBoardAvailability || 'None');
          const scopeRaw = String(g.localGeneratorParams?.scope || '').toLowerCase();
          const reach = scopeRaw ? contractScopeLabels.get(scopeRaw) : undefined;

          const guildRep = repRewards.find((rr) => factionCtx.factionById.get(rr.factionId)?.isGuild);
          const primaryFacRel = primaryFac?._relPath || genFacRel;
          const matchingBoards = primaryFacRel ? careerBoardsByFactionRel.get(primaryFacRel) || [] : [];

          let acceptAt;
          if (boardAvailability === 'Career') {
            // Prefer the dedicated board matching this mission's guild if multiple exist
            const orderedBoards = [...matchingBoards].sort((a, b) => {
              const aMatch = guildRep && a.guildId === guildRep.factionId && !a.isGeneric ? 1 : 0;
              const bMatch = guildRep && b.guildId === guildRep.factionId && !b.isGeneric ? 1 : 0;
              if (aMatch !== bMatch) return bMatch - aMatch;
              return Number(a.isGeneric) - Number(b.isGeneric);
            });
            const primaryBoard = orderedBoards[0]?.boardName || (guildRep ? `${guildRep.factionName} Terminal` : 'Guild Contracts Terminal');
            const alsoBoards = orderedBoards.slice(1).map((b) => b.boardName);
            if (!hideInMobiGlas) alsoBoards.push('mobiGlas');
            acceptAt = {
              kind: hideInMobiGlas ? 'career_board' : 'both',
              primary: primaryBoard,
              ...(alsoBoards.length > 0 ? { also: alsoBoards } : {}),
              ...(reach ? { reach } : {}),
              hideInMobiGlas,
              boardType: 'Career',
            };
          } else if (boardAvailability === 'Notice') {
            acceptAt = {
              kind: hideInMobiGlas ? 'notice_board' : 'both',
              primary: noticeBoardLabel,
              ...(!hideInMobiGlas ? { also: ['mobiGlas'] } : {}),
              ...(reach ? { reach } : {}),
              hideInMobiGlas,
              boardType: 'Notice',
            };
          } else {
            acceptAt = {
              kind: 'mobiglas',
              primary: 'mobiGlas Contracts Manager',
              ...(reach ? { reach } : {}),
              hideInMobiGlas,
            };
          }

          const personalCooldown = Number(da.personalCooldownTime || 0);
          const abandonCooldown = Number(da.abandonedCooldownTime || 0);
          const respawnMin = Number(c.generationParams?.respawnTime || 0);
          const rules = {
            onceOnly: Boolean(da.onceOnly),
            canReacceptAfterAbandoning: Boolean(da.canReacceptAfterAbandoning),
            canReacceptAfterFailing: Boolean(da.canReacceptAfterFailing),
            ...(da.availableInPrison ? { availableInPrison: true } : {}),
            ...(Number(da.maxPlayersPerInstance) > 1
              ? { maxPlayersPerInstance: Number(da.maxPlayersPerInstance) }
              : {}),
            ...(personalCooldown > 0 ? { cooldownMinutes: round(personalCooldown, 1) } : {}),
            ...(abandonCooldown > 0 ? { abandonCooldownMinutes: round(abandonCooldown, 1) } : {}),
            ...(respawnMin > 0 ? { respawnMinutes: round(respawnMin, 1) } : {}),
          };

          const { difficulty, estimatedRewardUec } = evaluateContractDifficulty(
            c.contractResults?.difficulty,
            estMinutes,
            difficultyProfiles,
          );
          const missionItems = resolveMissionItemNames(allProps, loadRecord, locMap, localize);
          const cargoLoot = extractMissionCargoLoot({
            missionType,
            contractProps: c.paramOverrides?.propertyOverrides || [],
            genProps: genPropOverrides,
            tmplProps: tmplVal?.contractProperties || [],
            tagById,
            cargoManifests,
            salvageShipPools,
          });

          const missionId = String(c.id || `${relFromCg}::${c.debugName}`);
          missions.push({
            id: missionId,
            debugName: String(c.debugName || ''),
            sourceKind: 'career',
            title,
            ...(description ? { description } : {}),
            missionType,
            lawful: !illegal,
            canBeShared,
            ...(buyIn > 0 ? { buyIn } : {}),
            ...(estMinutes > 0 ? { estimatedMinutes: Math.round(estMinutes) } : {}),
            ...(primaryFac ? { factionId: primaryFac.id, factionName: primaryFac.name } : {}),
            ...(guildRep
              ? { guildFactionId: guildRep.factionId, guildFactionName: guildRep.factionName }
              : {}),
            generatorGroup,
            systems,
            ...(regions.length > 0 ? { regions } : {}),
            acceptAt,
            rules,
            ...(difficulty ? { difficulty } : {}),
            ...(missionItems.length > 0 ? { missionItems } : {}),
            rankRequirements,
            ...(rewardUec > 0 ? { rewardUec } : {}),
            ...(rewardUec === 0 && isCalculatedReward && estimatedRewardUec
              ? { estimatedRewardUec }
              : {}),
            isCalculatedReward: rewardUec === 0 && isCalculatedReward,
            repRewards,
            ...(hauling ? { hauling } : {}),
            ...(cargoLoot ? { cargoLoot } : {}),
            blueprintDrops,
          });
        }
      }
    }
  }

  // Deduplicate missions with identical id
  const dedupedMissions = [];
  const seenIds = new Set();
  for (const m of missions) {
    if (seenIds.has(m.id)) continue;
    seenIds.add(m.id);
    dedupedMissions.push(m);
  }

  // Populate reverse index: blueprint.missionSources
  for (const m of dedupedMissions) {
    for (const drop of m.blueprintDrops) {
      const bp = bpCtx.blueprintById.get(drop.blueprintId);
      if (!bp) continue;
      if (!bp.missionSources.some((s) => s.missionId === m.id)) {
        bp.missionSources.push({
          missionId: m.id,
          poolSize: drop.poolSize,
          weight: drop.weight,
          totalWeight: drop.totalWeight,
          chance: drop.chance,
        });
      }
    }
  }

  dedupedMissions.sort((a, b) => {
    const fa = a.factionName || 'ZZZ';
    const fb = b.factionName || 'ZZZ';
    if (fa !== fb) return fa.localeCompare(fb);
    return a.title.localeCompare(b.title);
  });

  return dedupedMissions;
}

// ============================================================================
// Public Entry Point
// ============================================================================

export function extractProgressionData({
  dcbDir,
  locMap,
  localize,
  manufacturers,
  componentsList,
  log,
}) {
  const loadRecord = makeRecordLoader(dcbDir);

  log('Extracting factions & reputation rank ladders...');
  const factionCtx = extractFactions(dcbDir, loadRecord, locMap, localize);

  log('Extracting crafting blueprints, recipes & quality modifiers...');
  const bpCtx = extractBlueprints(dcbDir, loadRecord, locMap, localize, manufacturers, componentsList);

  log('Extracting missions, rank requirements & blueprint drop pools...');
  const missions = extractMissionsAndDrops(dcbDir, loadRecord, locMap, localize, factionCtx, bpCtx);

  // Clean internal helper fields (_relPath) before serializing factions
  const cleanFactions = factionCtx.factions
    .filter((f) => f.scopes.length > 0)
    .map((f) => {
      const { _relPath, ...rest } = f;
      return {
        ...rest,
        scopes: f.scopes.map((s) => ({
          id: s.id,
          scopeKey: s.scopeKey,
          name: s.name,
          ceiling: s.ceiling,
          initialReputation: s.initialReputation,
          defaultRankIndex: s.defaultRankIndex,
          ranks: s.ranks.map(({ _relPath: _r, ...rank }) => rank),
        })),
      };
    });

  const blueprintsWithMissions = bpCtx.blueprints.filter((b) => b.missionSources.length > 0).length;
  log(
    `Progression extraction complete: ${cleanFactions.length} factions, ${missions.length} missions, ${bpCtx.blueprints.length} blueprints (${blueprintsWithMissions} linked to missions).`,
  );

  return {
    factions: cleanFactions,
    missions,
    blueprints: bpCtx.blueprints,
  };
}
