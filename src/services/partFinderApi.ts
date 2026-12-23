import type {
  CatalogItemStats,
  ComponentCatalogByCategory,
  ComponentCategory,
  ComponentSpec,
  DiffStatus,
  LoadoutItem,
  PartDetail,
  PartStatItem,
  ShipStockProfile,
  ShopLocation,
  TrackedShip,
  VehicleCompatibilityEntry,
  VehiclePortSlot,
  VehicleStockEntry,
  VehicleStockSlotItem,
} from '../types';
import { applyWikiVersionToParams, applyWikiVersionToUrl } from './apiConfig';
import { formatComponentType, resolveComponentInfo } from './componentCatalog';
import { compareLoadoutToStock, namesMatch } from './diffEngine';
import {
  applyLiveUexShops,
  fetchLiveUexPrices,
  fetchLocalCompatibility,
  fetchLocalComponents,
  fetchLocalManifest,
} from './localGameData';
import {
  findStockProfileForShip,
  mapRawTypeToCategory,
  normalizeShipMatchKey,
  shipsMatchSameModel,
  stripManufacturerPrefix,
} from './wikiApi';

const API_BASE = 'https://api.star-citizen.wiki/api';
const LEGACY_VEHICLE_COMPAT_STORAGE_KEY = 'hangar_ledger_vehicle_compat_v1';
const VEHICLE_COMPAT_STORAGE_KEY = 'hangar_ledger_vehicle_compat_v2';
const VEHICLE_COMPAT_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

const MANUFACTURER_DISPLAY_PREFIX: Record<string, string> = {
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

const CATEGORY_TO_WIKI_TYPE: Partial<Record<ComponentCategory, string>> = {
  Cooler: 'Cooler',
  'Power Plant': 'PowerPlant',
  'Shield Generator': 'Shield',
  'Quantum Drive': 'QuantumDrive',
  'Jump Module': 'JumpDrive',
  Radar: 'Radar',
  Weapon: 'WeaponGun',
  'Mining Laser': 'WeaponMining',
  'Mining Module': 'MiningModifier',
  Salvage: 'SalvageModifier',
  Turret: 'Turret',
  'Missile Rack': 'MissileLauncher',
  Missile: 'Missile',
  Container: 'Container',
};

function formatDisplayName(name: string, manufacturerCode?: string): string {
  const trimmed = name.trim();
  if (!trimmed) return trimmed;
  if (stripManufacturerPrefix(trimmed).toLowerCase() !== trimmed.toLowerCase()) {
    return trimmed;
  }
  const prefix = MANUFACTURER_DISPLAY_PREFIX[(manufacturerCode || '').toUpperCase()];
  return prefix ? `${prefix} ${trimmed}` : trimmed;
}

// ============================================================================
// 1. Part Detail ("What is it?")
// ============================================================================

interface RawUexPurchase {
  price_buy?: number;
  terminal_name?: string;
  game_version?: string;
  starmap_location?: {
    name?: string;
    star_system_name?: string;
  };
}

interface RawWikiItemDetail {
  uuid?: string;
  name?: string;
  type?: string;
  sub_type?: string;
  size?: number;
  mass?: number;
  grade?: string | number | null;
  class?: string | null;
  is_lootable?: boolean;
  is_craftable?: boolean;
  description?: { en_EN?: string } | string | null;
  manufacturer?: { name?: string; code?: string } | null;
  manufacturer_description?: string | null;
  web_url?: string | null;
  images?: Array<{ thumbnail_url?: string; original_url?: string }> | null;
  uex_prices?: { purchase?: RawUexPurchase[] } | null;
  emission?: { ir?: number | null; em_min?: number | null; em_max?: number | null } | null;
  durability?: { health?: number | null } | null;
  resource_network?: {
    usage?: {
      power?: { min?: number | null; max?: number | null } | null;
      coolant?: { min?: number | null; max?: number | null } | null;
    } | null;
    generation?: {
      coolant?: number | null;
      power?: number | null;
    } | null;
  } | null;
  cooler?: {
    cooling_rate?: number | null;
    coolant_segment_generation?: number | null;
  } | null;
  power_plant?: {
    power_output?: number | null;
    power_segment_generation?: number | null;
  } | null;
  shield?: {
    max_health?: number | null;
    max_shield_health?: number | null;
    regen_rate?: number | null;
    max_shield_regen?: number | null;
    regen_delay?: { damage?: number | null; downed?: number | null } | null;
  } | null;
  quantum_drive?: {
    standard_jump?: {
      drive_speed_formatted?: string | null;
      spool_up_time?: number | null;
      cooldown_time?: number | null;
    } | null;
    travel_time_10gm?: { formatted?: string | null } | null;
    fuel_efficiency?: number | null;
  } | null;
  vehicle_weapon?: {
    type?: string | null;
    rpm?: number | null;
    range?: number | null;
    damage_per_shot?: number | null;
    damage?: {
      burst?: number | null;
      sustained_60s?: number | null;
      alpha_total?: number | null;
    } | null;
  } | null;
  ammunition?: {
    speed?: number | null;
    range?: number | null;
    capacity?: number | null;
  } | null;
  mining_laser?: {
    mining_laser_power?: string | null;
    optimal_range?: number | null;
    maximum_range?: number | null;
    module_slots?: number | null;
    modifiers?: Array<{ display_name?: string; value?: number }> | null;
  } | null;
  radar?: {
    cooldown?: number | null;
    sensitivity?: {
      infrared?: number | null;
      electromagnetic?: number | null;
      cross_section?: number | null;
    } | null;
  } | null;
}

const partDetailCache = new Map<string, PartDetail>();

export function clearPartDetailCache(): number {
  const size = partDetailCache.size;
  partDetailCache.clear();
  return size;
}

export function getPartDetailCacheSize(): number {
  return partDetailCache.size;
}

function formatNum(val: number, decimals = 0): string {
  if (!Number.isFinite(val)) return '—';
  return val.toLocaleString(undefined, {
    maximumFractionDigits: decimals,
  });
}

function extractPartStats(raw: RawWikiItemDetail, category: ComponentCategory): PartStatItem[] {
  const stats: PartStatItem[] = [];
  const push = (label: string, value: string | null | undefined, hint?: string) => {
    if (!value || value === '—') return;
    stats.push({ label, value, hint });
  };

  if (category === 'Cooler') {
    const coolantGen =
      raw.cooler?.coolant_segment_generation ?? raw.resource_network?.generation?.coolant;
    if (typeof coolantGen === 'number' && coolantGen > 0) {
      push('Coolant Gen', `${formatNum(coolantGen)} seg/s`);
    } else if (typeof raw.cooler?.cooling_rate === 'number' && raw.cooler.cooling_rate > 0) {
      push('Cooling Rate', `${formatNum(raw.cooler.cooling_rate)}/s`);
    }
  }

  if (category === 'Power Plant') {
    const powerGen =
      raw.power_plant?.power_segment_generation ?? raw.resource_network?.generation?.power;
    if (typeof powerGen === 'number' && powerGen > 0) {
      push('Power Output', `${formatNum(powerGen)} seg/s`);
    } else if (typeof raw.power_plant?.power_output === 'number' && raw.power_plant.power_output > 0) {
      push('Power Output', formatNum(raw.power_plant.power_output));
    }
  }

  if (category === 'Shield Generator' && raw.shield) {
    const hp = raw.shield.max_health ?? raw.shield.max_shield_health;
    const regen = raw.shield.regen_rate ?? raw.shield.max_shield_regen;
    if (typeof hp === 'number' && hp > 0) push('Shield Pool', `${formatNum(hp)} HP`);
    if (typeof regen === 'number' && regen > 0) push('Regen Rate', `${formatNum(regen)} HP/s`);
    if (typeof raw.shield.regen_delay?.damage === 'number') {
      push('Damage Delay', `${formatNum(raw.shield.regen_delay.damage, 1)} s`);
    }
    if (typeof raw.shield.regen_delay?.downed === 'number') {
      push('Downed Delay', `${formatNum(raw.shield.regen_delay.downed, 1)} s`);
    }
  }

  if (category === 'Quantum Drive' && raw.quantum_drive) {
    const sj = raw.quantum_drive.standard_jump;
    if (sj?.drive_speed_formatted) push('QT Speed', sj.drive_speed_formatted);
    if (raw.quantum_drive.travel_time_10gm?.formatted) {
      push('10 Gm Travel', raw.quantum_drive.travel_time_10gm.formatted);
    }
    if (typeof sj?.spool_up_time === 'number') push('Spool Time', `${formatNum(sj.spool_up_time, 1)} s`);
    if (typeof sj?.cooldown_time === 'number') push('Cooldown', `${formatNum(sj.cooldown_time, 1)} s`);
    if (typeof raw.quantum_drive.fuel_efficiency === 'number' && raw.quantum_drive.fuel_efficiency > 0) {
      push('Fuel Efficiency', `${formatNum(raw.quantum_drive.fuel_efficiency, 0)} Gm/SCU`);
    }
  }

  if (category === 'Weapon' && raw.vehicle_weapon) {
    const w = raw.vehicle_weapon;
    if (w.type) push('Weapon Type', w.type);
    if (typeof w.damage?.burst === 'number' && w.damage.burst > 0) {
      push('Burst DPS', formatNum(w.damage.burst, 1));
    }
    if (typeof w.damage?.sustained_60s === 'number' && w.damage.sustained_60s > 0) {
      push('Sustained DPS', formatNum(w.damage.sustained_60s, 1));
    }
    const alpha = w.damage?.alpha_total ?? w.damage_per_shot;
    if (typeof alpha === 'number' && alpha > 0) push('Alpha Damage', formatNum(alpha, 1));
    if (typeof w.rpm === 'number' && w.rpm > 0) push('Fire Rate', `${formatNum(w.rpm)} RPM`);
    if (typeof raw.ammunition?.speed === 'number' && raw.ammunition.speed > 0) {
      push('Ammo Speed', `${formatNum(raw.ammunition.speed)} m/s`);
    }
    const range = w.range ?? raw.ammunition?.range;
    if (typeof range === 'number' && range > 0) push('Range', `${formatNum(range)} m`);
  }

  if (category === 'Mining Laser' && raw.mining_laser) {
    const m = raw.mining_laser;
    if (m.mining_laser_power) push('Laser Power', m.mining_laser_power);
    if (typeof m.optimal_range === 'number' && typeof m.maximum_range === 'number') {
      push('Range', `${m.optimal_range}–${m.maximum_range} m`);
    }
    if (typeof m.module_slots === 'number') push('Module Slots', String(m.module_slots));
    if (Array.isArray(m.modifiers)) {
      for (const mod of m.modifiers.slice(0, 3)) {
        if (mod.display_name && typeof mod.value === 'number' && mod.value !== 0) {
          push(mod.display_name, `${mod.value > 0 ? '+' : ''}${mod.value}%`);
        }
      }
    }
  }

  if (category === 'Radar' && raw.radar) {
    if (typeof raw.radar.cooldown === 'number') push('Ping Cooldown', `${formatNum(raw.radar.cooldown, 1)} s`);
    const sens = raw.radar.sensitivity;
    if (sens && (sens.infrared || sens.electromagnetic || sens.cross_section)) {
      push(
        'Sensitivity',
        `IR ${sens.infrared ?? '—'} · EM ${sens.electromagnetic ?? '—'} · CS ${sens.cross_section ?? '—'}`,
      );
    }
  }

  // Shared power / coolant draw & emissions
  const power = raw.resource_network?.usage?.power;
  if (power && typeof power.max === 'number' && power.max > 0) {
    const minVal = typeof power.min === 'number' ? power.min : power.max;
    push('Power Draw', minVal !== power.max ? `${minVal}–${power.max} seg` : `${power.max} seg`);
  }

  const coolant = raw.resource_network?.usage?.coolant;
  if (category !== 'Cooler' && coolant && typeof coolant.max === 'number' && coolant.max > 0) {
    const minVal = typeof coolant.min === 'number' ? coolant.min : coolant.max;
    push(
      'Coolant Draw',
      minVal !== coolant.max
        ? `${formatNum(minVal, 1)}–${formatNum(coolant.max, 1)} seg`
        : `${formatNum(coolant.max, 1)} seg`,
    );
  }

  if (raw.emission) {
    if (typeof raw.emission.ir === 'number' && raw.emission.ir > 0) {
      push('IR Signature', formatNum(raw.emission.ir));
    }
    if (typeof raw.emission.em_max === 'number' && raw.emission.em_max > 0) {
      const emMin = raw.emission.em_min;
      push(
        'EM Signature',
        typeof emMin === 'number' && emMin > 0 && emMin !== raw.emission.em_max
          ? `${formatNum(emMin)}–${formatNum(raw.emission.em_max)}`
          : formatNum(raw.emission.em_max),
      );
    }
  }

  if (typeof raw.durability?.health === 'number' && raw.durability.health > 0) {
    push('Component HP', formatNum(raw.durability.health));
  }

  if (typeof raw.mass === 'number' && raw.mass > 0 && stats.length < 8) {
    push('Mass', `${formatNum(raw.mass)} kg`);
  }

  return stats.slice(0, 8);
}

function parseRawItemDetail(raw: RawWikiItemDetail, fallbackSpec: ComponentSpec): PartDetail {
  const purchases = Array.isArray(raw.uex_prices?.purchase) ? raw.uex_prices!.purchase! : [];
  const seen = new Set<string>();
  const shops: ShopLocation[] = [];

  for (const p of purchases) {
    const price = Number(p.price_buy || 0);
    const terminal = (p.terminal_name || p.starmap_location?.name || '').trim();
    if (!terminal || price <= 0) continue;
    const key = `${terminal.toLowerCase()}::${price}`;
    if (seen.has(key)) continue;
    seen.add(key);
    shops.push({
      terminalName: terminal,
      locationName: p.starmap_location?.name,
      starSystem: p.starmap_location?.star_system_name,
      priceBuy: price,
      gameVersion: p.game_version,
    });
  }
  shops.sort((a, b) => a.priceBuy - b.priceBuy);

  const itemClass =
    (typeof raw.class === 'string' && raw.class.trim()) || fallbackSpec.itemClass || undefined;
  const rawGrade =
    typeof raw.grade === 'string' && /^[A-D]$/i.test(raw.grade.trim())
      ? raw.grade.trim().toUpperCase()
      : fallbackSpec.grade;
  const category =
    (raw.type ? mapRawTypeToCategory(raw.type, raw.sub_type || '') : null) || fallbackSpec.category;
  const description =
    typeof raw.description === 'string'
      ? raw.description.trim()
      : raw.description?.en_EN?.trim() || undefined;
  const imageUrl = raw.images?.[0]?.thumbnail_url || raw.images?.[0]?.original_url || undefined;

  return {
    uuid: raw.uuid || fallbackSpec.uuid,
    name: raw.name?.trim() || fallbackSpec.name,
    category,
    rawType: raw.type,
    size: typeof raw.size === 'number' && raw.size >= 0 ? raw.size : fallbackSpec.size,
    grade: itemClass ? rawGrade : undefined,
    itemClass,
    manufacturer:
      raw.manufacturer?.name?.trim() ||
      raw.manufacturer_description?.trim() ||
      fallbackSpec.manufacturer,
    description,
    imageUrl,
    webUrl: raw.web_url || undefined,
    isLootable: raw.is_lootable,
    isCraftable: raw.is_craftable,
    shops,
    lowestPrice: shops[0]?.priceBuy,
    stats: extractPartStats(raw, category),
  };
}

function buildPartStatsFromCatalogStats(
  s: CatalogItemStats,
  category: ComponentCategory,
): PartStatItem[] {
  const stats: PartStatItem[] = [];
  const push = (label: string, value: string | null | undefined, hint?: string) => {
    if (!value || value === '—') return;
    stats.push({ label, value, hint });
  };

  if (category === 'Cooler' && typeof s.coolantGen === 'number' && s.coolantGen > 0) {
    push('Coolant Gen', `${formatNum(s.coolantGen)} seg/s`);
  }
  if (category === 'Power Plant' && typeof s.powerGen === 'number' && s.powerGen > 0) {
    push('Power Output', `${formatNum(s.powerGen)} seg/s`);
  }
  if (category === 'Shield Generator') {
    if (typeof s.shieldHealth === 'number' && s.shieldHealth > 0) {
      push('Shield Pool', `${formatNum(s.shieldHealth)} HP`);
    }
    if (typeof s.shieldRegen === 'number' && s.shieldRegen > 0) {
      push('Regen Rate', `${formatNum(s.shieldRegen)} HP/s`);
    }
    if (typeof s.shieldDamageDelay === 'number') {
      push('Damage Delay', `${formatNum(s.shieldDamageDelay, 1)} s`);
    }
    if (typeof s.shieldDownedDelay === 'number') {
      push('Downed Delay', `${formatNum(s.shieldDownedDelay, 1)} s`);
    }
  }
  if (category === 'Quantum Drive') {
    if (s.qtSpeedFormatted) push('QT Speed', s.qtSpeedFormatted);
    if (s.qtTravelTime10GmFormatted) push('10 Gm Travel', s.qtTravelTime10GmFormatted);
    if (typeof s.qtSpoolTime === 'number') push('Spool Time', `${formatNum(s.qtSpoolTime, 1)} s`);
    if (typeof s.qtCooldownTime === 'number') {
      push('Cooldown', `${formatNum(s.qtCooldownTime, 1)} s`);
    }
    if (typeof s.qtFuelEfficiency === 'number' && s.qtFuelEfficiency > 0) {
      push('Fuel Efficiency', `${formatNum(s.qtFuelEfficiency)} Gm/SCU`);
    }
  }
  if (category === 'Jump Module') {
    if (typeof s.jumpAlignRate === 'number') push('Align Rate', formatNum(s.jumpAlignRate, 2));
    if (typeof s.jumpTuneRate === 'number') push('Tune Rate', formatNum(s.jumpTuneRate, 2));
    if (typeof s.jumpFuelEff === 'number') push('Fuel Mult', `${formatNum(s.jumpFuelEff, 2)}×`);
  }
  if (category === 'Weapon') {
    if (s.weaponType) push('Weapon Type', s.weaponType);
    if (typeof s.burstDps === 'number' && s.burstDps > 0) {
      push('Burst DPS', formatNum(s.burstDps, 1));
    }
    if (typeof s.sustainedDps === 'number' && s.sustainedDps > 0) {
      push('Sustained DPS', formatNum(s.sustainedDps, 1));
    }
    if (typeof s.alphaDamage === 'number' && s.alphaDamage > 0) {
      push('Alpha Damage', formatNum(s.alphaDamage, 1));
    }
    if (typeof s.rpm === 'number' && s.rpm > 0) push('Fire Rate', `${formatNum(s.rpm)} RPM`);
    if (typeof s.ammoSpeed === 'number' && s.ammoSpeed > 0) {
      push('Ammo Speed', `${formatNum(s.ammoSpeed)} m/s`);
    }
    if (typeof s.weaponRange === 'number' && s.weaponRange > 0) {
      push('Range', `${formatNum(s.weaponRange)} m`);
    }
  }
  if (category === 'Mining Laser') {
    if (typeof s.miningPowerMax === 'number' && s.miningPowerMax > 0) {
      push('Laser Power', formatNum(s.miningPowerMax));
    }
    if (typeof s.miningMaxRange === 'number' && s.miningMaxRange > 0) {
      push('Max Range', `${formatNum(s.miningMaxRange)} m`);
    }
    if (typeof s.miningModuleSlots === 'number') {
      push('Module Slots', String(s.miningModuleSlots));
    }
    if (typeof s.miningResistance === 'number' && s.miningResistance !== 0) {
      push('Resistance', `${s.miningResistance > 0 ? '+' : ''}${s.miningResistance}%`);
    }
    if (typeof s.miningInstability === 'number' && s.miningInstability !== 0) {
      push('Instability', `${s.miningInstability > 0 ? '+' : ''}${s.miningInstability}%`);
    }
  }
  if (category === 'Mining Module') {
    if (s.miningModType) push('Module Type', s.miningModType);
    if (typeof s.miningModDuration === 'number' && s.miningModDuration > 0) {
      push('Duration', `${formatNum(s.miningModDuration)} s`);
    }
    if (typeof s.miningModPower === 'number' && s.miningModPower > 0) {
      push('Laser Power', `${s.miningModPower}%`);
    }
  }
  if (category === 'Missile') {
    if (s.missileSignalType) push('Tracking', s.missileSignalType);
    if (typeof s.missileDamage === 'number' && s.missileDamage > 0) {
      push('Damage', formatNum(s.missileDamage));
    }
    if (typeof s.missileSpeed === 'number' && s.missileSpeed > 0) {
      push('Speed', `${formatNum(s.missileSpeed)} m/s`);
    }
    if (typeof s.missileLockTime === 'number') {
      push('Lock Time', `${formatNum(s.missileLockTime, 2)} s`);
    }
    if (typeof s.missileRange === 'number' && s.missileRange > 0) {
      push('Lock Range', `${formatNum(s.missileRange)} m`);
    }
  }
  if (category === 'Missile Rack') {
    if (typeof s.rackMissileCount === 'number') push('Capacity', `${s.rackMissileCount}×`);
    if (typeof s.rackMissileSize === 'number') push('Missile Size', `S${s.rackMissileSize}`);
  }
  if (category === 'Turret') {
    if (typeof s.turretMounts === 'number') push('Mounts', `${s.turretMounts}×`);
    if (typeof s.turretMaxSize === 'number') push('Max Weapon Size', `S${s.turretMaxSize}`);
  }
  if (category === 'Radar') {
    if (typeof s.radarCooldown === 'number') {
      push('Ping Cooldown', `${formatNum(s.radarCooldown, 1)} s`);
    }
    if (s.radarSensIr || s.radarSensEm || s.radarSensCs) {
      push(
        'Sensitivity',
        `IR ${s.radarSensIr ?? '—'} · EM ${s.radarSensEm ?? '—'} · CS ${s.radarSensCs ?? '—'}`,
      );
    }
  }

  if (typeof s.powerDraw === 'number' && s.powerDraw > 0) {
    push('Power Draw', `${formatNum(s.powerDraw, 1)} seg`);
  }
  if (category !== 'Cooler' && typeof s.coolantDraw === 'number' && s.coolantDraw > 0) {
    push('Coolant Draw', `${formatNum(s.coolantDraw, 1)} seg`);
  }
  if (typeof s.irSignature === 'number' && s.irSignature > 0) {
    push('IR Signature', formatNum(s.irSignature));
  }
  if (typeof s.emMax === 'number' && s.emMax > 0) {
    push('EM Signature', formatNum(s.emMax));
  }
  if (typeof s.health === 'number' && s.health > 0) {
    push('Component HP', formatNum(s.health));
  }
  if (typeof s.mass === 'number' && s.mass > 0 && stats.length < 8) {
    push('Mass', `${formatNum(s.mass)} kg`);
  }

  return stats.slice(0, 8);
}

export async function fetchPartDetail(spec: ComponentSpec): Promise<PartDetail> {
  const cacheKey = spec.uuid || `${spec.category}::${spec.name.toLowerCase()}::${spec.size ?? ''}`;
  const cached = partDetailCache.get(cacheKey);
  if (cached) return cached;

  // 1. Prefer server-hosted local Data.p4k components + live UEX shop prices (+ Wiki image/webUrl enrichment)
  const [localComponents, uexIndex] = await Promise.all([
    fetchLocalComponents(false),
    fetchLiveUexPrices(false),
  ]);

  if (localComponents && localComponents.length > 0) {
    const nameLower = spec.name.trim().toLowerCase();
    const localMatch =
      (spec.uuid
        ? localComponents.find((it) => it.uuid.toLowerCase() === spec.uuid!.toLowerCase())
        : undefined) ||
      localComponents.find(
        (it) =>
          it.category === spec.category &&
          it.name.trim().toLowerCase() === nameLower &&
          (spec.size == null || it.size === spec.size),
      ) ||
      localComponents.find((it) => it.name.trim().toLowerCase() === nameLower);

    if (localMatch) {
      const withLiveUex = applyLiveUexShops(localMatch, uexIndex);
      let imageUrl: string | undefined;
      let webUrl: string | undefined;

      // Best-effort Wiki API enrichment strictly for thumbnail image & wiki web URL (not in Data.p4k)
      try {
        const res = await fetch(
          applyWikiVersionToUrl(`${API_BASE}/items/${encodeURIComponent(withLiveUex.uuid)}`),
        );
        if (res.ok) {
          const json = await res.json();
          const wikiItem = json?.data as RawWikiItemDetail | undefined;
          if (wikiItem) {
            imageUrl =
              wikiItem.images?.[0]?.thumbnail_url || wikiItem.images?.[0]?.original_url || undefined;
            webUrl = wikiItem.web_url || undefined;
          }
        }
      } catch {
        // Non-fatal if offline or brand-new 5.0 item not yet on Wiki
      }

      const detail: PartDetail = {
        uuid: withLiveUex.uuid,
        name: withLiveUex.name,
        category: withLiveUex.category,
        rawType: withLiveUex.rawType,
        size: withLiveUex.size,
        grade: withLiveUex.grade,
        itemClass: withLiveUex.itemClass,
        manufacturer: withLiveUex.manufacturer,
        description: withLiveUex.description,
        imageUrl,
        webUrl,
        isLootable: withLiveUex.isLootable,
        isCraftable: withLiveUex.isCraftable,
        shops: withLiveUex.shops,
        lowestPrice: withLiveUex.lowestPrice,
        stats: buildPartStatsFromCatalogStats(withLiveUex.stats, withLiveUex.category),
      };
      partDetailCache.set(cacheKey, detail);
      return detail;
    }
  }

  // 2. Fallback to api.star-citizen.wiki
  let raw: RawWikiItemDetail | null = null;

  if (spec.uuid) {
    const res = await fetch(applyWikiVersionToUrl(`${API_BASE}/items/${encodeURIComponent(spec.uuid)}`));
    if (res.ok) {
      const json = await res.json();
      if (json?.data) raw = json.data as RawWikiItemDetail;
    }
  }

  if (!raw) {
    const params = new URLSearchParams();
    const wikiType = CATEGORY_TO_WIKI_TYPE[spec.category];
    if (wikiType) params.set('filter[type]', wikiType);
    params.set('filter[name]', spec.name);
    if (spec.size != null && spec.size >= 0) params.set('filter[size]', String(spec.size));
    params.set('limit', '10');
    applyWikiVersionToParams(params);

    const res = await fetch(`${API_BASE}/items?${params.toString()}`);
    if (res.ok) {
      const json = await res.json();
      const rows: RawWikiItemDetail[] = Array.isArray(json.data) ? json.data : [];
      raw =
        rows.find((r) => r.name?.trim().toLowerCase() === spec.name.trim().toLowerCase()) ||
        rows[0] ||
        null;
    }
  }

  const detail: PartDetail = raw
    ? parseRawItemDetail(raw, spec)
    : {
        uuid: spec.uuid,
        name: spec.name,
        category: spec.category,
        size: spec.size,
        grade: spec.grade,
        itemClass: spec.itemClass,
        manufacturer: spec.manufacturer,
        shops: [],
        stats: [],
      };

  partDetailCache.set(cacheKey, detail);
  return detail;
}

// ============================================================================
// 2. Full Vehicle Port Compatibility Index ("What ships will it fit in?")
// ============================================================================

interface RawCompatPort {
  name?: string;
  type?: string;
  sub_type?: string;
  subtype?: string;
  editable?: boolean | null;
  sizes?: { min?: number | null; max?: number | null } | null;
  installed_size?: number | null;
  equipped_item?: {
    uuid?: string;
    name?: string;
    type?: string;
    sub_type?: string;
    subtype?: string;
    size?: number | null;
    grade?: string | number | null;
    class?: string | null;
    ports?: RawCompatPort[] | null;
  } | null;
  ports?: RawCompatPort[] | null;
}

interface RawCompatVehicle {
  uuid?: string;
  name?: string;
  version?: string;
  class_name?: string;
  role?: string;
  career?: string;
  manufacturer?: { name?: string; code?: string } | null;
  ports?: RawCompatPort[] | null;
}

const SKIP_PORT_CATEGORIES = new Set<ComponentCategory>(['Livery', 'Docking Collar', 'Vehicle', 'Misc']);

function extractVehiclePortData(ports: RawCompatPort[] | null | undefined): {
  slots: VehiclePortSlot[];
  stockComponents: VehicleStockEntry[];
} {
  const slotMap = new Map<string, VehiclePortSlot>();
  const stockMap = new Map<
    string,
    { entry: VehicleStockEntry; hasEditable: boolean }
  >();

  function walk(list: RawCompatPort[] | null | undefined) {
    if (!Array.isArray(list)) return;
    for (const port of list) {
      const portName = (port.name || '').toLowerCase();
      if (portName.includes('stored_pod')) continue;

      const item = port.equipped_item;
      const rawType = port.type || item?.type || '';
      const subType = port.sub_type || port.subtype || item?.sub_type || item?.subtype || '';
      const category = rawType ? mapRawTypeToCategory(rawType, subType) : null;
      const isEditable = port.editable !== false;

      // Record ALL equipped stock components (including non-editable / bespoke mounts)
      const itemName = item?.name?.trim();
      const itemCategory = item?.type
        ? mapRawTypeToCategory(item.type, item.sub_type || item.subtype || '')
        : category;
      if (
        itemName &&
        !itemName.includes('PLACEHOLDER') &&
        itemCategory &&
        !SKIP_PORT_CATEGORIES.has(itemCategory)
      ) {
        const itemSize =
          typeof item?.size === 'number' && item.size >= 0
            ? item.size
            : typeof port.installed_size === 'number' && port.installed_size >= 0
              ? port.installed_size
              : undefined;
        const itemUuid = typeof item?.uuid === 'string' && item.uuid.trim() ? item.uuid.trim() : undefined;
        const stockKey = `${itemCategory}::${itemUuid || itemName.toLowerCase()}::${itemSize ?? ''}`;
        const existingStock = stockMap.get(stockKey);
        if (existingStock) {
          existingStock.entry.quantity += 1;
          if (isEditable) existingStock.hasEditable = true;
        } else {
          stockMap.set(stockKey, {
            entry: {
              uuid: itemUuid,
              name: itemName,
              category: itemCategory,
              size: itemSize,
              quantity: 1,
            },
            hasEditable: isEditable,
          });
        }
      }

      // Only record editable component ports (always still recurse into child ports like mining arms/turrets)
      if (category && !SKIP_PORT_CATEGORIES.has(category) && isEditable) {
        const rawMin = port.sizes?.min;
        const rawMax = port.sizes?.max;
        const fallbackSize =
          typeof item?.size === 'number' && item.size >= 0
            ? item.size
            : typeof port.installed_size === 'number' && port.installed_size >= 0
              ? port.installed_size
              : undefined;

        const minSize =
          typeof rawMin === 'number' && rawMin >= 0 ? rawMin : fallbackSize;
        const maxSize =
          typeof rawMax === 'number' && rawMax >= 0 ? rawMax : fallbackSize;

        if (minSize != null && maxSize != null) {
          const normalizedMin = Math.min(minSize, maxSize);
          const normalizedMax = Math.max(minSize, maxSize);
          const key = `${category}::${normalizedMin}::${normalizedMax}`;

          let slot = slotMap.get(key);
          if (!slot) {
            slot = {
              category,
              minSize: normalizedMin,
              maxSize: normalizedMax,
              count: 0,
              stockItems: [],
            };
            slotMap.set(key, slot);
          }
          slot.count += 1;

          if (itemName && !itemName.includes('PLACEHOLDER')) {
            const itemClass =
              typeof item?.class === 'string' && item.class.trim() ? item.class.trim() : undefined;
            const grade =
              itemClass && typeof item?.grade === 'string' && /^[A-D]$/i.test(item.grade.trim())
                ? item.grade.trim().toUpperCase()
                : undefined;
            const itemUuid =
              typeof item?.uuid === 'string' && item.uuid.trim() ? item.uuid.trim() : undefined;
            const alreadyInList = slot.stockItems.some(
              (s) => s.name.toLowerCase() === itemName.toLowerCase(),
            );
            if (!alreadyInList) {
              slot.stockItems.push({
                uuid: itemUuid,
                name: itemName,
                size: typeof item?.size === 'number' && item.size >= 0 ? item.size : undefined,
                grade,
                itemClass,
              });
            }
          }
        }
      }

      if (port.ports) walk(port.ports);
      if (item?.ports) walk(item.ports);
    }
  }

  walk(ports);
  const stockComponents: VehicleStockEntry[] = Array.from(stockMap.values()).map(
    ({ entry, hasEditable }) => (hasEditable ? entry : { ...entry, locked: true }),
  );
  return {
    slots: Array.from(slotMap.values()),
    stockComponents,
  };
}

let memoryVehicleCompat: VehicleCompatibilityEntry[] | null = null;
let memoryVehicleCompatFetchedAt: number | null = null;
let memoryVehicleCompatVersion: string | undefined = undefined;
let inflightVehicleCompat: Promise<VehicleCompatibilityEntry[]> | null = null;

export interface VehicleCompatibilityCacheMeta {
  count: number;
  fetchedAt: number | null;
  gameVersion?: string;
  isExpired: boolean;
}

export function getVehicleCompatibilityCacheMeta(): VehicleCompatibilityCacheMeta {
  if (memoryVehicleCompat && memoryVehicleCompatFetchedAt != null) {
    return {
      count: memoryVehicleCompat.length,
      fetchedAt: memoryVehicleCompatFetchedAt,
      gameVersion: memoryVehicleCompatVersion,
      isExpired: Date.now() - memoryVehicleCompatFetchedAt >= VEHICLE_COMPAT_TTL_MS,
    };
  }
  try {
    const raw = localStorage.getItem(VEHICLE_COMPAT_STORAGE_KEY);
    if (!raw) {
      return { count: 0, fetchedAt: null, isExpired: true };
    }
    const parsed = JSON.parse(raw) as {
      fetchedAt?: number;
      gameVersion?: string;
      vehicles?: VehicleCompatibilityEntry[];
    };
    const count = Array.isArray(parsed?.vehicles) ? parsed.vehicles.length : 0;
    const fetchedAt = typeof parsed?.fetchedAt === 'number' ? parsed.fetchedAt : null;
    return {
      count,
      fetchedAt,
      gameVersion: typeof parsed?.gameVersion === 'string' ? parsed.gameVersion : undefined,
      isExpired: !fetchedAt || Date.now() - fetchedAt >= VEHICLE_COMPAT_TTL_MS,
    };
  } catch {
    return { count: 0, fetchedAt: null, isExpired: true };
  }
}

export function clearVehicleCompatibilityCache(): void {
  memoryVehicleCompat = null;
  memoryVehicleCompatFetchedAt = null;
  memoryVehicleCompatVersion = undefined;
  try {
    localStorage.removeItem(LEGACY_VEHICLE_COMPAT_STORAGE_KEY);
    localStorage.removeItem(VEHICLE_COMPAT_STORAGE_KEY);
  } catch {
    // ignore
  }
}

export function getCachedVehicleCompatibilityIndex(): VehicleCompatibilityEntry[] {
  if (memoryVehicleCompat) return memoryVehicleCompat;
  try {
    const raw = localStorage.getItem(VEHICLE_COMPAT_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as {
      fetchedAt?: number;
      gameVersion?: string;
      vehicles?: VehicleCompatibilityEntry[];
    };
    if (
      parsed &&
      Array.isArray(parsed.vehicles) &&
      parsed.vehicles.length > 0 &&
      typeof parsed.fetchedAt === 'number' &&
      Date.now() - parsed.fetchedAt < VEHICLE_COMPAT_TTL_MS
    ) {
      memoryVehicleCompat = parsed.vehicles;
      memoryVehicleCompatFetchedAt = parsed.fetchedAt;
      memoryVehicleCompatVersion =
        typeof parsed.gameVersion === 'string' ? parsed.gameVersion : undefined;
      return parsed.vehicles;
    }
  } catch {
    // ignore corrupt cache
  }
  return [];
}

export async function fetchVehicleCompatibilityIndex(
  forceRefresh = false,
): Promise<VehicleCompatibilityEntry[]> {
  if (!forceRefresh) {
    const cached = getCachedVehicleCompatibilityIndex();
    if (cached.length > 0) return cached;
  }
  if (inflightVehicleCompat) return inflightVehicleCompat;

  inflightVehicleCompat = (async () => {
    try {
      // 1. Prefer server-hosted local Data.p4k compatibility index
      const localCompat = await fetchLocalCompatibility(forceRefresh);
      if (localCompat && localCompat.length > 0) {
        const manifest = await fetchLocalManifest(false);
        const detectedVersion = manifest?.gameVersion;
        const fetchedAt = Date.now();
        memoryVehicleCompat = localCompat;
        memoryVehicleCompatFetchedAt = fetchedAt;
        memoryVehicleCompatVersion = detectedVersion;
        try {
          localStorage.removeItem(LEGACY_VEHICLE_COMPAT_STORAGE_KEY);
          localStorage.setItem(
            VEHICLE_COMPAT_STORAGE_KEY,
            JSON.stringify({ fetchedAt, gameVersion: detectedVersion, vehicles: localCompat }),
          );
        } catch {
          // Ignore storage quota errors
        }
        return localCompat;
      }

      // 2. Fallback to api.star-citizen.wiki
      const fetchInit: RequestInit | undefined = forceRefresh ? { cache: 'no-store' } : undefined;
      const firstRes = await fetch(
        applyWikiVersionToUrl(`${API_BASE}/vehicles?page[size]=50&page[number]=1&include=ports`),
        fetchInit,
      );
      if (!firstRes.ok) throw new Error(`Wiki vehicles API error (${firstRes.status})`);
      const firstJson = await firstRes.json();
      const lastPage = Math.min(25, Number(firstJson?.meta?.last_page) || 1);
      const allRaw: RawCompatVehicle[] = Array.isArray(firstJson.data) ? [...firstJson.data] : [];

      if (lastPage > 1) {
        const pageNums = Array.from({ length: lastPage - 1 }, (_, i) => i + 2);
        const rest = await Promise.all(
          pageNums.map((p) =>
            fetch(
              applyWikiVersionToUrl(`${API_BASE}/vehicles?page[size]=50&page[number]=${p}&include=ports`),
              fetchInit,
            )
              .then((r) => (r.ok ? r.json() : { data: [] }))
              .catch(() => ({ data: [] })),
          ),
        );
        for (const page of rest) {
          if (Array.isArray(page?.data)) allRaw.push(...page.data);
        }
      }

      const detectedVersion = allRaw.find((v) => typeof v?.version === 'string' && v.version.trim())?.version?.trim();

      // Deduplicate by displayName, preferring shortest canonical class_name (base variant)
      const byDisplay = new Map<string, VehicleCompatibilityEntry>();
      for (const v of allRaw) {
        if (!v?.uuid || !v?.name) continue;
        const mfrCode = (v.manufacturer?.code || '').toUpperCase();
        const mfrName = v.manufacturer?.name || mfrCode || 'Unknown Manufacturer';
        const displayName = formatDisplayName(v.name, mfrCode);
        const className = v.class_name || v.name;
        const key = normalizeShipMatchKey(displayName);
        const { slots, stockComponents } = extractVehiclePortData(v.ports);

        const existing = byDisplay.get(key);
        const hasData = slots.length > 0 || stockComponents.length > 0;
        const existingHasData =
          existing != null &&
          (existing.slots.length > 0 || (existing.stockComponents?.length ?? 0) > 0);
        if (
          !existing ||
          (!existingHasData && hasData) ||
          (hasData && className.length < existing.className.length)
        ) {
          byDisplay.set(key, {
            uuid: v.uuid,
            name: v.name.trim(),
            displayName,
            className,
            manufacturer: mfrName,
            manufacturerCode: mfrCode,
            role: v.role || v.career || 'Spaceship',
            slots,
            stockComponents,
          });
        }
      }

      const list = Array.from(byDisplay.values()).sort((a, b) =>
        a.displayName.localeCompare(b.displayName),
      );
      const fetchedAt = Date.now();
      memoryVehicleCompat = list;
      memoryVehicleCompatFetchedAt = fetchedAt;
      memoryVehicleCompatVersion = detectedVersion;

      try {
        localStorage.removeItem(LEGACY_VEHICLE_COMPAT_STORAGE_KEY);
        localStorage.setItem(
          VEHICLE_COMPAT_STORAGE_KEY,
          JSON.stringify({ fetchedAt, gameVersion: detectedVersion, vehicles: list }),
        );
      } catch {
        // Ignore storage quota errors
      }
      return list;
    } finally {
      inflightVehicleCompat = null;
    }
  })();

  return inflightVehicleCompat;
}

// ============================================================================
// 3. Compatibility Matching for Your Fleet + All Other SC Ships
// ============================================================================

export interface InstalledSlotItemInfo {
  item: LoadoutItem;
  normalizedName: string;
  size?: number;
  grade?: string;
  itemClass?: string;
  typeLabel?: string;
  status: DiffStatus;
  isSameAsTarget: boolean;
}

export interface FleetCompatibilityMatch {
  ship: TrackedShip;
  slotCount: number;
  exactFitCount: number;
  largerHardpointCount: number;
  maxHardpointSize: number;
  isExactFit: boolean;
  sourceShips: string[];
  installedItems: InstalledSlotItemInfo[];
  stockItems: VehicleStockSlotItem[];
  alreadyInstalledQty: number;
  comesStockWithPart: boolean;
  isLoadoutNotUpdated: boolean;
}

export interface StockShipMatch {
  vehicle: VehicleCompatibilityEntry;
  quantity: number;
  locked: boolean;
  ownedShip?: TrackedShip;
}

export interface OtherShipCompatibilityMatch {
  vehicle: VehicleCompatibilityEntry;
  slotCount: number;
  exactFitCount: number;
  largerHardpointCount: number;
  maxHardpointSize: number;
  isExactFit: boolean;
  stockItems: VehicleStockSlotItem[];
  comesStockWithPart: boolean;
}

function buildSlotsFromStockProfile(profile: ShipStockProfile): VehiclePortSlot[] {
  const map = new Map<string, VehiclePortSlot>();
  for (const sc of profile.stockComponents) {
    if (SKIP_PORT_CATEGORIES.has(sc.category)) continue;
    if (sc.size == null || sc.size < 0) continue;
    const key = `${sc.category}::${sc.size}::${sc.sourceShip || ''}`;
    let slot = map.get(key);
    if (!slot) {
      slot = {
        category: sc.category,
        minSize: sc.size,
        maxSize: sc.size,
        count: 0,
        stockItems: [],
        sourceShip: sc.sourceShip,
      };
      map.set(key, slot);
    }
    slot.count += sc.quantity;
    if (sc.name && !sc.name.includes('PLACEHOLDER')) {
      const exists = slot.stockItems.some((s) => s.name.toLowerCase() === sc.name.toLowerCase());
      if (!exists) {
        slot.stockItems.push({
          name: sc.name,
          size: sc.size,
          grade: sc.grade,
          itemClass: sc.itemClass,
        });
      }
    }
  }
  return Array.from(map.values());
}

function findMatchingVehicleEntry(
  ship: TrackedShip,
  vehicleIndex: VehicleCompatibilityEntry[],
): VehicleCompatibilityEntry | undefined {
  if (ship.shipUuid) {
    const byUuid = vehicleIndex.find((v) => v.uuid === ship.shipUuid);
    if (byUuid) return byUuid;
  }
  return vehicleIndex.find(
    (v) => shipsMatchSameModel(ship.name, v.displayName) || shipsMatchSameModel(ship.name, v.name),
  );
}

function slotFitsPart(slot: VehiclePortSlot, category: ComponentCategory, size?: number): boolean {
  if (slot.category !== category) return false;
  if (size == null) return true;
  return slot.minSize <= size && size <= slot.maxSize;
}

function normalizeExactPartName(name: string): string {
  return name
    .toLowerCase()
    .replace(/[“”"'’`]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function stockEntryMatchesPart(
  entry: { uuid?: string; name: string; category?: ComponentCategory; size?: number },
  part: { uuid?: string; name: string; category: ComponentCategory; size?: number },
): boolean {
  if (entry.uuid && part.uuid && entry.uuid === part.uuid) {
    return true;
  }
  if (entry.category && entry.category !== part.category) {
    return false;
  }
  if (entry.size != null && part.size != null && entry.size !== part.size) {
    return false;
  }
  const a = normalizeExactPartName(entry.name);
  const b = normalizeExactPartName(part.name);
  if (!a || !b) return false;
  return a === b;
}

/**
 * Returns every ship in Star Citizen that comes stock with the given component,
 * tagging any ship the user already owns in their fleet.
 */
export function findShipsWithStockPart(
  part: { uuid?: string; name: string; category: ComponentCategory; size?: number },
  fleetShips: TrackedShip[],
  vehicleIndex: VehicleCompatibilityEntry[],
): StockShipMatch[] {
  const matches: StockShipMatch[] = [];

  for (const vehicle of vehicleIndex) {
    let quantity = 0;
    let hasEditableMatch = false;

    if (Array.isArray(vehicle.stockComponents)) {
      for (const sc of vehicle.stockComponents) {
        if (stockEntryMatchesPart(sc, part)) {
          quantity += sc.quantity;
          if (!sc.locked) hasEditableMatch = true;
        }
      }
    } else {
      // Fallback for any cached entry lacking stockComponents
      for (const slot of vehicle.slots) {
        if (slot.category !== part.category) continue;
        const matched = slot.stockItems.some((st) =>
          stockEntryMatchesPart({ ...st, category: slot.category }, part),
        );
        if (matched) {
          quantity += slot.stockItems.length === 1 ? slot.count : 1;
          hasEditableMatch = true;
        }
      }
    }

    if (quantity === 0) continue;

    const ownedShip = fleetShips.find(
      (s) =>
        (s.shipUuid && s.shipUuid === vehicle.uuid) ||
        shipsMatchSameModel(s.name, vehicle.displayName) ||
        shipsMatchSameModel(s.name, vehicle.name),
    );

    matches.push({
      vehicle,
      quantity,
      locked: !hasEditableMatch,
      ownedShip,
    });
  }

  // Sort: ships in user's fleet first, then editable stock before locked/bespoke, then alphabetically
  matches.sort((a, b) => {
    const aOwned = a.ownedShip ? 0 : 1;
    const bOwned = b.ownedShip ? 0 : 1;
    if (aOwned !== bOwned) return aOwned - bOwned;
    if (a.locked !== b.locked) return a.locked ? 1 : -1;
    return a.vehicle.displayName.localeCompare(b.vehicle.displayName);
  });

  return matches;
}

export function evaluateFleetCompatibility(
  part: { uuid?: string; name: string; category: ComponentCategory; size?: number },
  ships: TrackedShip[],
  stockCache: Record<string, ShipStockProfile>,
  componentCatalog: ComponentCatalogByCategory,
  vehicleIndex: VehicleCompatibilityEntry[],
): FleetCompatibilityMatch[] {
  const results: FleetCompatibilityMatch[] = [];

  for (const ship of ships) {
    const stockProfile = findStockProfileForShip(ship, stockCache);
    const vehicleEntry = findMatchingVehicleEntry(ship, vehicleIndex);

    // Combine main vehicle slots + any attached-vehicle slots from stockProfile (e.g. Command Module)
    let allSlots: VehiclePortSlot[] = [];
    if (vehicleEntry && vehicleEntry.slots.length > 0) {
      allSlots = [...vehicleEntry.slots];
      if (stockProfile) {
        const attachedSlots = buildSlotsFromStockProfile(stockProfile).filter((s) =>
          Boolean(s.sourceShip),
        );
        allSlots.push(...attachedSlots);
      }
    } else if (stockProfile) {
      allSlots = buildSlotsFromStockProfile(stockProfile);
    }

    const matchingSlots = allSlots.filter((s) => slotFitsPart(s, part.category, part.size));

    // Also inspect what the user actually has installed in this category
    const isNotUpdated = ship.loadoutUpdated === false;
    const diffSummary = !isNotUpdated ? compareLoadoutToStock(ship.items, stockProfile) : null;
    const diffByItemId = new Map(diffSummary?.diffs.map((d) => [d.item.id, d]) || []);

    const shipCategorySizes = new Set<number>();
    for (const s of allSlots) {
      if (s.category === part.category) {
        for (let sz = s.minSize; sz <= s.maxSize; sz++) shipCategorySizes.add(sz);
      }
    }

    const installedInCategory: InstalledSlotItemInfo[] = [];
    if (!isNotUpdated) {
      for (const item of ship.items) {
        if (item.category !== part.category) continue;
        if (item.name.includes('PLACEHOLDER')) continue;

        const resolved = resolveComponentInfo(
          item.name,
          item.category,
          componentCatalog,
          stockProfile?.stockComponents,
        );
        const diff = diffByItemId.get(item.id);
        // Infer size from resolved catalog, stock match, or single-size category on ship
        const itemSize =
          resolved.size ??
          diff?.replacedStock?.[0]?.size ??
          (shipCategorySizes.size === 1 ? Array.from(shipCategorySizes)[0] : undefined);

        installedInCategory.push({
          item,
          normalizedName: resolved.normalizedName,
          size: itemSize,
          grade: resolved.grade,
          itemClass: resolved.itemClass,
          typeLabel: resolved.typeLabel ?? formatComponentType(resolved.itemClass, resolved.grade),
          status: diff?.status || 'added',
          isSameAsTarget:
            namesMatch(resolved.normalizedName, part.name) || namesMatch(item.name, part.name),
        });
      }
    }

    // If neither vehicleIndex nor stockProfile had slot data yet, fallback to checking installed items directly
    let slotCount = 0;
    let exactFitCount = 0;
    let largerHardpointCount = 0;
    let maxHardpointSize = part.size ?? 0;
    const sourceShips = new Set<string>();
    const stockItems: VehicleStockSlotItem[] = [];

    if (matchingSlots.length > 0) {
      for (const slot of matchingSlots) {
        slotCount += slot.count;
        if (part.size == null || slot.maxSize === part.size) {
          exactFitCount += slot.count;
        } else {
          largerHardpointCount += slot.count;
        }
        if (slot.maxSize > maxHardpointSize) maxHardpointSize = slot.maxSize;
        if (slot.sourceShip) sourceShips.add(slot.sourceShip);
        for (const st of slot.stockItems) {
          if (!stockItems.some((x) => x.name.toLowerCase() === st.name.toLowerCase())) {
            stockItems.push(st);
          }
        }
      }
    } else if (allSlots.length === 0 && installedInCategory.length > 0) {
      // Ship has no stock profile or vehicle match yet; infer from installed items of matching size
      const sizeMatchedInstalled = installedInCategory.filter(
        (it) => part.size == null || it.size === part.size,
      );
      if (sizeMatchedInstalled.length > 0) {
        slotCount = sizeMatchedInstalled.reduce((sum, it) => sum + it.item.quantity, 0);
        exactFitCount = slotCount;
        maxHardpointSize = part.size ?? 0;
      }
    }

    if (slotCount === 0) continue;

    // Filter installed items to those occupying the compatible size slots
    // (e.g. on Ironclad Assault with 3× S3 coolers + 1× S1 Command Module cooler, show only S3 coolers when checking an S3 cooler!)
    const relevantInstalled = installedInCategory.filter((it) => {
      if (part.size == null) return true;
      if (it.size != null) {
        return matchingSlots.length > 0
          ? matchingSlots.some((s) => s.minSize <= it.size! && it.size! <= s.maxSize)
          : it.size === part.size;
      }
      // If item size is unknown, include it only when all slots on the ship in this category match
      const allCategorySlotsMatch = allSlots
        .filter((s) => s.category === part.category)
        .every((s) => slotFitsPart(s, part.category, part.size));
      return allCategorySlotsMatch || allSlots.length === 0;
    });

    const alreadyInstalledQty = relevantInstalled
      .filter((it) => it.isSameAsTarget)
      .reduce((sum, it) => sum + it.item.quantity, 0);

    const comesStockWithPart =
      (vehicleEntry?.stockComponents?.some((sc) => stockEntryMatchesPart(sc, part)) ?? false) ||
      (stockProfile?.stockComponents.some((sc) =>
        stockEntryMatchesPart({ name: sc.name, category: sc.category, size: sc.size }, part),
      ) ??
        false) ||
      stockItems.some((st) => stockEntryMatchesPart({ ...st, category: part.category }, part));

    results.push({
      ship,
      slotCount,
      exactFitCount,
      largerHardpointCount,
      maxHardpointSize,
      isExactFit: exactFitCount > 0,
      sourceShips: Array.from(sourceShips),
      installedItems: relevantInstalled,
      stockItems,
      alreadyInstalledQty,
      comesStockWithPart,
      isLoadoutNotUpdated: isNotUpdated,
    });
  }

  // Sort: exact size fits first, then ships with scanned loadouts, then alphabetically
  results.sort((a, b) => {
    if (a.isExactFit !== b.isExactFit) return a.isExactFit ? -1 : 1;
    if (a.isLoadoutNotUpdated !== b.isLoadoutNotUpdated) return a.isLoadoutNotUpdated ? 1 : -1;
    return a.ship.name.localeCompare(b.ship.name);
  });

  return results;
}

export function evaluateOtherShipsCompatibility(
  part: { uuid?: string; name: string; category: ComponentCategory; size?: number },
  fleetShips: TrackedShip[],
  vehicleIndex: VehicleCompatibilityEntry[],
): OtherShipCompatibilityMatch[] {
  const ownedUuids = new Set(fleetShips.map((s) => s.shipUuid).filter(Boolean) as string[]);
  const matches: OtherShipCompatibilityMatch[] = [];

  for (const vehicle of vehicleIndex) {
    const isOwned =
      ownedUuids.has(vehicle.uuid) ||
      fleetShips.some(
        (s) =>
          shipsMatchSameModel(s.name, vehicle.displayName) ||
          shipsMatchSameModel(s.name, vehicle.name),
      );
    if (isOwned) continue;

    const matchingSlots = vehicle.slots.filter((s) => slotFitsPart(s, part.category, part.size));
    if (matchingSlots.length === 0) continue;

    let slotCount = 0;
    let exactFitCount = 0;
    let largerHardpointCount = 0;
    let maxHardpointSize = part.size ?? 0;
    const stockItems: VehicleStockSlotItem[] = [];

    for (const slot of matchingSlots) {
      slotCount += slot.count;
      if (part.size == null || slot.maxSize === part.size) {
        exactFitCount += slot.count;
      } else {
        largerHardpointCount += slot.count;
      }
      if (slot.maxSize > maxHardpointSize) maxHardpointSize = slot.maxSize;
      for (const st of slot.stockItems) {
        if (!stockItems.some((x) => x.name.toLowerCase() === st.name.toLowerCase())) {
          stockItems.push(st);
        }
      }
    }

    const comesStockWithPart =
      (vehicle.stockComponents?.some((sc) => stockEntryMatchesPart(sc, part)) ?? false) ||
      stockItems.some((st) => stockEntryMatchesPart({ ...st, category: part.category }, part));

    matches.push({
      vehicle,
      slotCount,
      exactFitCount,
      largerHardpointCount,
      maxHardpointSize,
      isExactFit: exactFitCount > 0,
      stockItems,
      comesStockWithPart,
    });
  }

  // Sort: exact fits first, then ships that come stock with this part, then alphabetically
  matches.sort((a, b) => {
    if (a.isExactFit !== b.isExactFit) return a.isExactFit ? -1 : 1;
    if (a.comesStockWithPart !== b.comesStockWithPart) return a.comesStockWithPart ? -1 : 1;
    return a.vehicle.displayName.localeCompare(b.vehicle.displayName);
  });

  return matches;
}
