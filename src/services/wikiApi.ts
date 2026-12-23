import type {
  CatalogItem,
  CatalogItemStats,
  ComponentCategory,
  ShipStockProfile,
  ShopLocation,
  StockComponent,
  WikiSearchResult,
} from '../types';
import { applyWikiVersionToParams, applyWikiVersionToUrl } from './apiConfig';
import {
  applyLiveUexShops,
  fetchLiveUexPrices,
  fetchLocalComponents,
  fetchLocalManifest,
  fetchLocalStockProfiles,
  fetchLocalVehicles,
} from './localGameData';

const API_BASE = 'https://api.star-citizen.wiki/api';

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

const PREFIX_TO_FULL_MANUFACTURER: Array<{ prefix: string; full: string }> = [
  { prefix: 'rsi', full: 'Roberts Space Industries' },
  { prefix: 'roberts space industries', full: 'Roberts Space Industries' },
  { prefix: 'aegis', full: 'Aegis Dynamics' },
  { prefix: 'anvil', full: 'Anvil Aerospace' },
  { prefix: 'aopoa', full: 'Aopoa' },
  { prefix: 'argo', full: 'Argo Astronautics' },
  { prefix: 'banu', full: 'Banu Souli' },
  { prefix: 'consolidated outland', full: 'Consolidated Outland' },
  { prefix: 'crusader', full: 'Crusader Industries' },
  { prefix: 'drake', full: 'Drake Interplanetary' },
  { prefix: 'esperia', full: 'Esperia' },
  { prefix: 'gatac', full: 'Gatac Manufacture' },
  { prefix: 'greycat', full: 'Greycat Industrial' },
  { prefix: "grey's market", full: "Grey's Market" },
  { prefix: 'kruger', full: 'Kruger Intergalactic' },
  { prefix: 'mirai', full: 'Mirai' },
  { prefix: 'misc', full: 'Musashi Industrial and Starflight Concern' },
  { prefix: 'origin', full: 'Origin Jumpworks' },
  { prefix: 'tumbril', full: 'Tumbril Land Systems' },
  { prefix: 'vanduul', full: 'Vanduul' },
];

export interface WikiVehicleSummary {
  uuid: string;
  name: string;
  displayName: string;
  className: string;
  manufacturer: string;
  manufacturerCode: string;
  role: string;
}

interface RawWikiPort {
  name?: string;
  class_name?: string | null;
  type?: string;
  sub_type?: string;
  subtype?: string;
  equipped_item?: {
    name?: string;
    type?: string;
    sub_type?: string;
    subtype?: string;
    size?: number;
    grade?: string | number | null;
    class?: string | null;
    ports?: RawWikiPort[] | null;
  } | null;
  attached_vehicle?: {
    uuid?: string;
    name?: string;
  } | null;
  ports?: RawWikiPort[] | null;
}

interface RawWikiVehicleImage {
  source?: string | null;
  original_url?: string | null;
  thumbnail_url?: string | null;
}

interface RawWikiVehicle {
  uuid: string;
  name: string;
  version?: string;
  class_name?: string;
  game_name?: string;
  role?: string;
  career?: string;
  size_class?: number;
  size?: { en_EN?: string } | string;
  manufacturer?: { name?: string; code?: string };
  images?: RawWikiVehicleImage[] | null;
  ports?: RawWikiPort[];
}

function extractVehicleImage(
  images?: RawWikiVehicleImage[] | null,
): { imageUrl?: string; imageOriginalUrl?: string } {
  if (!Array.isArray(images) || images.length === 0) return {};
  const preferred =
    images.find(
      (img) =>
        img &&
        typeof img.source === 'string' &&
        img.source.toLowerCase().includes('starcitizen.tools') &&
        (img.thumbnail_url || img.original_url),
    ) || images.find((img) => img && (img.thumbnail_url || img.original_url));

  if (!preferred) return {};
  const imageUrl =
    (typeof preferred.thumbnail_url === 'string' && preferred.thumbnail_url.trim()) ||
    (typeof preferred.original_url === 'string' && preferred.original_url.trim()) ||
    undefined;
  const imageOriginalUrl =
    (typeof preferred.original_url === 'string' && preferred.original_url.trim()) || imageUrl;
  return { imageUrl, imageOriginalUrl };
}

export function mapRawTypeToCategory(rawType: string, subType = ''): ComponentCategory | null {
  const t = rawType.toLowerCase().trim();
  const st = subType.toLowerCase().trim();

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
    t === 'tractor beam'
  ) {
    return 'Salvage';
  }
  if (t === 'turret' || t === 'turrets') return 'Turret';
  if (t === 'missilelauncher' || t === 'missile rack') return 'Missile Rack';
  if (t === 'missile' || t === 'missiles' || t === 'torpedo') return 'Missile';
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

export function stripManufacturerPrefix(name: string): string {
  const lower = name.trim().toLowerCase();
  for (const prefix of MANUFACTURER_PREFIXES) {
    if (lower.startsWith(prefix + ' ')) {
      return name.trim().slice(prefix.length).trim();
    }
  }
  return name.trim();
}

export function inferManufacturerFromName(name: string): string {
  const lower = name.trim().toLowerCase();
  for (const { prefix, full } of PREFIX_TO_FULL_MANUFACTURER) {
    if (lower.startsWith(prefix + ' ')) {
      return full;
    }
  }
  return 'Unknown Manufacturer';
}

export function normalizeShipMatchKey(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/**
 * Checks whether two ship names refer to the same ship model
 * (e.g., "RSI Polaris" <-> "Polaris" <-> "Roberts Space Industries Polaris",
 * while keeping variants like "Zeus Mk II CL" vs "Zeus Mk II ES" distinct).
 */
export function shipsMatchSameModel(nameA: string, nameB: string): boolean {
  const fullA = normalizeShipMatchKey(nameA);
  const fullB = normalizeShipMatchKey(nameB);
  if (!fullA || !fullB) return false;
  if (fullA === fullB) return true;

  const strippedA = normalizeShipMatchKey(stripManufacturerPrefix(nameA));
  const strippedB = normalizeShipMatchKey(stripManufacturerPrefix(nameB));
  if (strippedA.length >= 2 && strippedA === strippedB) return true;

  // Handle Wiki naming updates like "Constellation Taurus" <-> "Constellation Mk IV Taurus"
  const noMkA = strippedA.replace(/\bmk\s+(?:iv|v|iii|ii|i|\d+)\b/g, ' ').replace(/\s+/g, ' ').trim();
  const noMkB = strippedB.replace(/\bmk\s+(?:iv|v|iii|ii|i|\d+)\b/g, ' ').replace(/\s+/g, ' ').trim();
  if (
    noMkA.length >= 4 &&
    noMkA === noMkB &&
    // Only ignore Mk when one side omitted Mk altogether (keep "Hornet" vs "Hornet Mk II" distinct only if both specify Mk, or avoid conflating Hornet Mk I & Mk II)
    (/\bmk\b/.test(strippedA) !== /\bmk\b/.test(strippedB)) &&
    // Ensure a ship that has distinct Mk I / Mk II variants (e.g. Hornet, Zeus) isn't conflated unless it's a Constellation Mk IV rename
    (/\bconstellation\b/.test(noMkA) || /\bmk\s+iv\b/.test(strippedA) || /\bmk\s+iv\b/.test(strippedB))
  ) {
    return true;
  }

  return false;
}

/**
 * Resolves the best matching cached ShipStockProfile for a tracked ship:
 * checks exact `shipUuid` first, then falls back to model-name matching so ships
 * without a linked `shipUuid` (or with a stale UUID) still get their Wiki baseline.
 */
export function findStockProfileForShip(
  ship: { shipUuid?: string; name: string },
  stockCache: Record<string, ShipStockProfile>,
): ShipStockProfile | undefined {
  if (ship.shipUuid) {
    const direct = stockCache[ship.shipUuid];
    if (direct && direct.stockComponents.length > 0) return direct;
  }
  const shipName = (ship.name || '').trim();
  if (!shipName) return undefined;
  for (const profile of Object.values(stockCache)) {
    if (profile.stockComponents.length > 0 && shipsMatchSameModel(shipName, profile.name)) {
      return profile;
    }
  }
  return undefined;
}

function formatWikiVehicleDisplayName(name: string, manufacturerCode?: string): string {
  const trimmed = name.trim();
  if (!trimmed) return trimmed;
  // Already has a known manufacturer prefix (e.g. "Vanduul Scythe", "MISC Prospector")
  if (stripManufacturerPrefix(trimmed).toLowerCase() !== trimmed.toLowerCase()) {
    return trimmed;
  }
  const code = (manufacturerCode || '').toUpperCase();
  const prefix = MANUFACTURER_DISPLAY_PREFIX[code];
  return prefix ? `${prefix} ${trimmed}` : trimmed;
}

const VEHICLE_CATALOG_STORAGE_KEY = 'hangar_ledger_vehicle_catalog_v1';
const VEHICLE_CATALOG_TTL_MS = 7 * 24 * 60 * 60 * 1000;
let memoryVehicleCatalog: WikiVehicleSummary[] | null = null;
let memoryVehicleCatalogFetchedAt: number | null = null;
let memoryVehicleCatalogVersion: string | undefined = undefined;
let inflightVehicleCatalog: Promise<WikiVehicleSummary[]> | null = null;

export interface VehiclesCatalogCacheMeta {
  count: number;
  fetchedAt: number | null;
  gameVersion?: string;
  isExpired: boolean;
}

export function getVehiclesCatalogCacheMeta(): VehiclesCatalogCacheMeta {
  if (memoryVehicleCatalog && memoryVehicleCatalogFetchedAt != null) {
    return {
      count: memoryVehicleCatalog.length,
      fetchedAt: memoryVehicleCatalogFetchedAt,
      gameVersion: memoryVehicleCatalogVersion,
      isExpired: Date.now() - memoryVehicleCatalogFetchedAt >= VEHICLE_CATALOG_TTL_MS,
    };
  }
  try {
    const raw = localStorage.getItem(VEHICLE_CATALOG_STORAGE_KEY);
    if (!raw) {
      return { count: 0, fetchedAt: null, isExpired: true };
    }
    const parsed = JSON.parse(raw) as {
      fetchedAt?: number;
      gameVersion?: string;
      vehicles?: WikiVehicleSummary[];
    };
    const count = Array.isArray(parsed?.vehicles) ? parsed.vehicles.length : 0;
    const fetchedAt = typeof parsed?.fetchedAt === 'number' ? parsed.fetchedAt : null;
    return {
      count,
      fetchedAt,
      gameVersion: typeof parsed?.gameVersion === 'string' ? parsed.gameVersion : undefined,
      isExpired: !fetchedAt || Date.now() - fetchedAt >= VEHICLE_CATALOG_TTL_MS,
    };
  } catch {
    return { count: 0, fetchedAt: null, isExpired: true };
  }
}

export function clearVehiclesCatalogCache(): void {
  memoryVehicleCatalog = null;
  memoryVehicleCatalogFetchedAt = null;
  memoryVehicleCatalogVersion = undefined;
  try {
    localStorage.removeItem(VEHICLE_CATALOG_STORAGE_KEY);
  } catch {
    // ignore
  }
}

export function getCachedVehiclesCatalog(): WikiVehicleSummary[] {
  if (memoryVehicleCatalog) return memoryVehicleCatalog;
  try {
    const raw = localStorage.getItem(VEHICLE_CATALOG_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (
      parsed &&
      Array.isArray(parsed.vehicles) &&
      typeof parsed.fetchedAt === 'number' &&
      Date.now() - parsed.fetchedAt < VEHICLE_CATALOG_TTL_MS
    ) {
      memoryVehicleCatalog = parsed.vehicles;
      memoryVehicleCatalogFetchedAt = parsed.fetchedAt;
      memoryVehicleCatalogVersion =
        typeof parsed.gameVersion === 'string' ? parsed.gameVersion : undefined;
      return parsed.vehicles;
    }
  } catch {
    // ignore cache parse errors
  }
  return [];
}

/**
 * Fetches and caches the full Star Citizen Wiki vehicle index (~300+ ships)
 * for accurate ASOP Fleet Manager OCR matching & manufacturer/role enrichment.
 */
export async function fetchAllVehiclesCatalog(
  forceRefresh = false,
): Promise<WikiVehicleSummary[]> {
  if (!forceRefresh) {
    const cached = getCachedVehiclesCatalog();
    if (cached.length > 0) return cached;
  }
  if (inflightVehicleCatalog) return inflightVehicleCatalog;

  inflightVehicleCatalog = (async () => {
    try {
      // 1. Prefer server-hosted local Data.p4k JSON bundle
      const localVehicles = await fetchLocalVehicles(forceRefresh);
      if (localVehicles && localVehicles.length > 0) {
        const manifest = await fetchLocalManifest(false);
        const detectedVersion = manifest?.gameVersion;
        const fetchedAt = Date.now();
        memoryVehicleCatalog = localVehicles;
        memoryVehicleCatalogFetchedAt = fetchedAt;
        memoryVehicleCatalogVersion = detectedVersion;
        try {
          localStorage.setItem(
            VEHICLE_CATALOG_STORAGE_KEY,
            JSON.stringify({ fetchedAt, gameVersion: detectedVersion, vehicles: localVehicles }),
          );
        } catch {
          // Ignore storage quota errors
        }
        return localVehicles;
      }

      // 2. Fallback to api.star-citizen.wiki when local bundle unavailable or historical version pinned
      const fetchInit: RequestInit | undefined = forceRefresh ? { cache: 'no-store' } : undefined;
      const firstUrl = applyWikiVersionToUrl(`${API_BASE}/vehicles?page[size]=50&page[number]=1`);
      const firstRes = await fetch(firstUrl, fetchInit);
      if (!firstRes.ok) throw new Error(`Wiki vehicles API error (${firstRes.status})`);
      const firstJson = await firstRes.json();
      const lastPage = Math.min(25, Number(firstJson?.meta?.last_page) || 1);
      const allRaw: RawWikiVehicle[] = Array.isArray(firstJson.data) ? [...firstJson.data] : [];

      if (lastPage > 1) {
        const pageNums = Array.from({ length: lastPage - 1 }, (_, i) => i + 2);
        const restPages = await Promise.all(
          pageNums.map((p) =>
            fetch(applyWikiVersionToUrl(`${API_BASE}/vehicles?page[size]=50&page[number]=${p}`), fetchInit)
              .then((r) => (r.ok ? r.json() : { data: [] }))
              .catch(() => ({ data: [] })),
          ),
        );
        for (const page of restPages) {
          if (Array.isArray(page?.data)) allRaw.push(...page.data);
        }
      }

      const detectedVersion = allRaw.find((v) => typeof v?.version === 'string' && v.version.trim())?.version?.trim();

      // Deduplicate by displayName, preferring the canonical base variant (shortest class_name)
      const byDisplay = new Map<string, WikiVehicleSummary>();
      for (const v of allRaw) {
        if (!v?.uuid || !v?.name) continue;
        const mfrCode = (v.manufacturer?.code || '').toUpperCase();
        const mfrName = v.manufacturer?.name || mfrCode || 'Unknown Manufacturer';
        const displayName = formatWikiVehicleDisplayName(v.name, mfrCode);
        const className = v.class_name || v.name;
        const key = normalizeShipMatchKey(displayName);
        const existing = byDisplay.get(key);
        if (!existing || className.length < existing.className.length) {
          byDisplay.set(key, {
            uuid: v.uuid,
            name: v.name.trim(),
            displayName,
            className,
            manufacturer: mfrName,
            manufacturerCode: mfrCode,
            role: v.role || v.career || 'Spaceship',
          });
        }
      }

      const list = Array.from(byDisplay.values());
      const fetchedAt = Date.now();
      memoryVehicleCatalog = list;
      memoryVehicleCatalogFetchedAt = fetchedAt;
      memoryVehicleCatalogVersion = detectedVersion;
      try {
        localStorage.setItem(
          VEHICLE_CATALOG_STORAGE_KEY,
          JSON.stringify({ fetchedAt, gameVersion: detectedVersion, vehicles: list }),
        );
      } catch {
        // Ignore storage quota errors
      }
      return list;
    } finally {
      inflightVehicleCatalog = null;
    }
  })();

  return inflightVehicleCatalog;
}

function normalizeForMatch(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractStockFromPorts(
  ports: RawWikiPort[] | undefined,
  sourceShip?: string,
): {
  components: StockComponent[];
  attachedVehicles: Array<{ uuid: string; name: string }>;
} {
  const counts = new Map<string, StockComponent>();
  const attachedMap = new Map<string, string>();

  function walk(list: RawWikiPort[] | null | undefined) {
    if (!Array.isArray(list)) return;
    for (const port of list) {
      const portName = (port.name || '').toLowerCase();

      // Skip stored/spare mining pods so only active mounted pods count (matches SC Loadout Estimate)
      if (portName.includes('stored_pod')) continue;

      if (port.attached_vehicle?.uuid && port.attached_vehicle?.name) {
        attachedMap.set(port.attached_vehicle.uuid, port.attached_vehicle.name);
      }

      const item = port.equipped_item;
      if (item && item.type) {
        const subType = item.sub_type || item.subtype || '';
        const category = mapRawTypeToCategory(item.type, subType);
        const itemName = (item.name || '').trim();

        // Filter out internal placeholders except DockingCollar which SC shows in Loadout Estimate
        const isPlaceholder = itemName.includes('PLACEHOLDER');
        const keepItem =
          category !== null &&
          itemName.length > 0 &&
          (!isPlaceholder || category === 'Docking Collar') &&
          // Skip remote turret mounts without specific names or tractor beams when comparing unless named
          !(category === 'Turret' && itemName === 'Remote Turret') &&
          // Skip internal paints/utility subitems
          category !== 'Livery';

        if (keepItem && category) {
          const cleanName = isPlaceholder ? '<= PLACEHOLDER' : itemName;
          const itemClass =
            typeof item.class === 'string' && item.class.trim().length > 0
              ? item.class.trim()
              : undefined;
          const grade =
            itemClass && typeof item.grade === 'string' && /^[A-D]$/i.test(item.grade.trim())
              ? item.grade.trim().toUpperCase()
              : undefined;
          const key = `${category}::${cleanName.toLowerCase()}::${sourceShip || ''}`;
          const existing = counts.get(key);
          if (existing) {
            existing.quantity += 1;
            if (!existing.itemClass && itemClass) existing.itemClass = itemClass;
            if (!existing.grade && grade) existing.grade = grade;
          } else {
            counts.set(key, {
              name: cleanName,
              quantity: 1,
              category,
              rawType: item.type,
              size: item.size,
              grade,
              itemClass,
              sourceShip,
            });
          }
        }

        if (item.ports) walk(item.ports);
      }

      if (port.ports) walk(port.ports);
    }
  }

  walk(ports);

  return {
    components: Array.from(counts.values()),
    attachedVehicles: Array.from(attachedMap.entries()).map(([uuid, name]) => ({ uuid, name })),
  };
}

export async function searchVehicles(query: string): Promise<WikiSearchResult[]> {
  const trimmed = query.trim();
  if (!trimmed) return [];

  // 1. Search local server-hosted Data.p4k vehicles index first
  const localVehicles = await fetchLocalVehicles(false);
  if (localVehicles && localVehicles.length > 0) {
    const scored = localVehicles
      .map((v) => ({
        v,
        score: Math.max(
          scoreVehicleCandidate(trimmed, v.displayName),
          scoreVehicleCandidate(trimmed, v.name),
        ),
      }))
      .filter((x) => x.score >= 30)
      .sort((a, b) => b.score - a.score || a.v.displayName.length - b.v.displayName.length)
      .slice(0, 25);

    return scored.map(({ v }) => ({
      uuid: v.uuid,
      name: v.name,
      manufacturer: v.manufacturer || v.manufacturerCode || 'Unknown',
      role: v.role || 'Spaceship',
    }));
  }

  // 2. Fallback to api.star-citizen.wiki
  const tryFetch = async (term: string): Promise<RawWikiVehicle[]> => {
    const url = applyWikiVersionToUrl(`${API_BASE}/vehicles?filter[name]=${encodeURIComponent(term)}&limit=25`);
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Wiki API error (${res.status})`);
    const json = await res.json();
    return Array.isArray(json.data) ? json.data : [];
  };

  let results = await tryFetch(trimmed);
  if (results.length === 0) {
    const stripped = stripManufacturerPrefix(trimmed);
    if (stripped.toLowerCase() !== trimmed.toLowerCase() && stripped.length >= 2) {
      results = await tryFetch(stripped);
    }
  }

  return results.map((v) => ({
    uuid: v.uuid,
    name: v.name,
    manufacturer: v.manufacturer?.name || v.manufacturer?.code || 'Unknown',
    role: v.role || v.career || 'Spaceship',
    career: v.career,
  }));
}

function findBestLocalStockProfile(
  localProfiles: Record<string, ShipStockProfile>,
  uuid?: string,
  fallbackName?: string,
): ShipStockProfile | null {
  if (uuid) {
    const direct =
      localProfiles[uuid] ||
      Object.values(localProfiles).find((p) => p.uuid.toLowerCase() === uuid.toLowerCase());
    if (direct && direct.stockComponents.length > 0) return direct;
  }

  const cleanName = (fallbackName || '').trim();
  if (!cleanName) return null;

  let best: ShipStockProfile | null = null;
  let bestScore = 0;
  for (const profile of Object.values(localProfiles)) {
    if (!profile || profile.stockComponents.length === 0) continue;
    const score = scoreVehicleCandidate(cleanName, profile.name);
    if (
      score > bestScore ||
      (score === bestScore && best && profile.name.length < best.name.length)
    ) {
      best = profile;
      bestScore = score;
    }
  }

  return best && bestScore >= 65 ? best : null;
}

export async function fetchVehicleStockByUuid(
  uuid: string,
  forceRefresh = false,
  fallbackName?: string,
): Promise<ShipStockProfile> {
  // 1. Prefer server-hosted local Data.p4k stock profiles (+ enrich thumbnail from Wiki API)
  //    Try exact UUID first, then fall back to name matching within the local bundle so ships
  //    whose UUID changed between Wiki API patches and Data.p4k still upgrade to the target patch.
  const localProfiles = await fetchLocalStockProfiles(forceRefresh);
  if (localProfiles) {
    const matched = findBestLocalStockProfile(localProfiles, uuid, fallbackName);
    if (matched) {
      let imageUrl = matched.imageUrl;
      let imageOriginalUrl = matched.imageOriginalUrl;
      if (!imageUrl) {
        try {
          const img = await fetchVehicleImage({ uuid: matched.uuid, name: matched.name });
          imageUrl = img.imageUrl;
          imageOriginalUrl = img.imageOriginalUrl;
        } catch {
          // Non-fatal if ship is brand-new and not yet on Wiki
        }
      }
      return {
        ...matched,
        imageUrl,
        imageOriginalUrl,
      };
    }
  }

  // 2. Fallback to api.star-citizen.wiki
  const fetchInit: RequestInit | undefined = forceRefresh ? { cache: 'no-store' } : undefined;
  const url = applyWikiVersionToUrl(`${API_BASE}/vehicles/${encodeURIComponent(uuid)}?include=ports`);
  const res = await fetch(url, fetchInit);
  if (!res.ok) throw new Error(`Failed to fetch ship stock data (${res.status})`);
  const json = await res.json();
  const vehicle: RawWikiVehicle = json.data;

  const mainExtracted = extractStockFromPorts(vehicle.ports);
  const allComponents: StockComponent[] = [...mainExtracted.components];
  const attachedNames: string[] = [];

  // Fetch attached sub-vehicles (e.g. Drake Ironclad Command Module) once each
  for (const attached of mainExtracted.attachedVehicles) {
    try {
      const subRes = await fetch(
        applyWikiVersionToUrl(`${API_BASE}/vehicles/${encodeURIComponent(attached.uuid)}?include=ports`),
        fetchInit,
      );
      if (!subRes.ok) continue;
      const subJson = await subRes.json();
      const subVehicle: RawWikiVehicle = subJson.data;
      attachedNames.push(subVehicle.name || attached.name);
      const subExtracted = extractStockFromPorts(subVehicle.ports, subVehicle.name || attached.name);
      allComponents.push(...subExtracted.components);
      // Also record the attached vehicle itself so "Drake Command" in Loadout Estimate matches as stock
      allComponents.push({
        name: subVehicle.name || attached.name,
        quantity: 1,
        category: 'Vehicle',
        rawType: 'Vehicle',
        sourceShip: subVehicle.name || attached.name,
      });
    } catch {
      // Non-fatal if attached vehicle lookup fails
    }
  }

  const sizeLabel =
    typeof vehicle.size === 'string'
      ? vehicle.size
      : vehicle.size?.en_EN || (vehicle.size_class ? `Size ${vehicle.size_class}` : undefined);

  const { imageUrl, imageOriginalUrl } = extractVehicleImage(vehicle.images);

  return {
    uuid: vehicle.uuid,
    name: vehicle.name,
    manufacturer: vehicle.manufacturer?.name || 'Unknown',
    role: vehicle.role || vehicle.career || 'Spaceship',
    career: vehicle.career,
    size: sizeLabel,
    imageUrl,
    imageOriginalUrl,
    fetchedAt: new Date().toISOString(),
    gameVersion: typeof vehicle.version === 'string' && vehicle.version.trim() ? vehicle.version.trim() : undefined,
    attachedVehicles: attachedNames.length > 0 ? attachedNames : undefined,
    stockComponents: allComponents,
  };
}

const VEHICLE_IMAGE_STORAGE_KEY = 'hangar_ledger_vehicle_images_v1';
const VEHICLE_IMAGE_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
const vehicleImageMemoryCache = new Map<
  string,
  { imageUrl?: string; imageOriginalUrl?: string }
>();
let vehicleImagesHydrated = false;

function hydrateVehicleImageCache(): void {
  if (vehicleImagesHydrated) return;
  vehicleImagesHydrated = true;
  try {
    const raw = localStorage.getItem(VEHICLE_IMAGE_STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as {
      savedAt?: number;
      entries?: Record<string, { imageUrl?: string; imageOriginalUrl?: string }>;
    };
    if (!parsed?.entries || typeof parsed.savedAt !== 'number') return;
    if (Date.now() - parsed.savedAt >= VEHICLE_IMAGE_TTL_MS) return;
    for (const [k, v] of Object.entries(parsed.entries)) {
      if (v && (v.imageUrl || v.imageOriginalUrl)) {
        vehicleImageMemoryCache.set(k, v);
      }
    }
  } catch {
    // ignore
  }
}

function persistVehicleImageCache(): void {
  try {
    const entries: Record<string, { imageUrl?: string; imageOriginalUrl?: string }> = {};
    for (const [k, v] of vehicleImageMemoryCache.entries()) {
      if (v.imageUrl || v.imageOriginalUrl) entries[k] = v;
    }
    localStorage.setItem(
      VEHICLE_IMAGE_STORAGE_KEY,
      JSON.stringify({ savedAt: Date.now(), entries }),
    );
  } catch {
    // ignore quota errors
  }
}

export async function fetchVehicleImage(opts: {
  uuid?: string;
  name: string;
}): Promise<{ imageUrl?: string; imageOriginalUrl?: string }> {
  hydrateVehicleImageCache();
  const cacheKey = `${opts.uuid || ''}::${opts.name.trim().toLowerCase()}`;
  const cached = vehicleImageMemoryCache.get(cacheKey);
  if (cached) return cached;

  let result: { imageUrl?: string; imageOriginalUrl?: string } = {};

  try {
    if (opts.uuid) {
      const res = await fetch(
        applyWikiVersionToUrl(`${API_BASE}/vehicles/${encodeURIComponent(opts.uuid)}`),
      );
      if (res.ok) {
        const json = await res.json();
        result = extractVehicleImage(json?.data?.images);
      }
    }

    if (!result.imageUrl && opts.name.trim().length >= 2) {
      const stripped = stripManufacturerPrefix(opts.name.trim());
      const searchTerm = stripped.length >= 2 ? stripped : opts.name.trim();
      const res = await fetch(
        applyWikiVersionToUrl(
          `${API_BASE}/vehicles?filter[name]=${encodeURIComponent(searchTerm)}&limit=10`,
        ),
      );
      if (res.ok) {
        const json = await res.json();
        const rows: RawWikiVehicle[] = Array.isArray(json?.data) ? json.data : [];
        const exactWithImg = rows.find(
          (v) => shipsMatchSameModel(v.name, opts.name) && extractVehicleImage(v.images).imageUrl,
        );
        const anyWithImg = rows.find((v) => extractVehicleImage(v.images).imageUrl);
        result = extractVehicleImage((exactWithImg || anyWithImg)?.images);
      }
    }
  } catch {
    // Non-fatal if offline or API unavailable
  }

  vehicleImageMemoryCache.set(cacheKey, result);
  if (result.imageUrl || result.imageOriginalUrl) {
    persistVehicleImageCache();
  }
  return result;
}

const SPECIAL_EDITION_RE =
  /\b(wikelo|war\s+special|bis|best\s+in\s+show|executive|pyam|exec|teach'?s\s+special|dunlevy|pirate|emerald|carbon|talus|invictus|citizencon|citcon|295\d|edition|heartseeker|wildfire|valiant|comets?)\b/i;

function scoreVehicleCandidate(shipName: string, candidateName: string): number {
  const targetFull = normalizeForMatch(shipName);
  const targetStripped = normalizeForMatch(stripManufacturerPrefix(shipName));
  const cFull = normalizeForMatch(candidateName);
  const cStripped = normalizeForMatch(stripManufacturerPrefix(candidateName));
  if (!targetStripped || !cStripped) return 0;

  let score = 0;
  if (cFull === targetFull) {
    score = 100;
  } else if (cStripped === targetStripped) {
    score = 96;
  } else if (shipsMatchSameModel(shipName, candidateName)) {
    score = 93;
  } else {
    const tTokens = targetStripped.split(' ').filter(Boolean);
    const cTokens = cStripped.split(' ').filter(Boolean);
    const cTokenSet = new Set(cTokens);
    const tTokenSet = new Set(tTokens);

    const allTargetInCand = tTokens.length > 0 && tTokens.every((t) => cTokenSet.has(t));
    const allCandInTarget = cTokens.length > 0 && cTokens.every((t) => tTokenSet.has(t));

    if (allTargetInCand) {
      // e.g. "Constellation Taurus" inside "Constellation Mk IV Taurus"
      const extraTokens = cTokens.length - tTokens.length;
      score = Math.max(55, 90 - extraTokens * 6);
    } else if (cFull.includes(targetStripped)) {
      const lengthDiff = Math.abs(cStripped.length - targetStripped.length);
      score = Math.max(45, 85 - lengthDiff * 2);
    } else if (allCandInTarget && cStripped.length >= 4) {
      // e.g. "600i Explorer" matching Wiki base "600i"
      const extraTokens = tTokens.length - cTokens.length;
      score = Math.max(45, 82 - extraTokens * 10);
    } else if (targetFull.includes(cStripped) && cStripped.length >= 4) {
      const lengthDiff = Math.abs(cStripped.length - targetStripped.length);
      score = Math.max(35, 76 - lengthDiff * 2);
    } else {
      const hits = cTokens.filter((w) => tTokenSet.has(w) && w.length >= 2).length;
      const missing = tTokens.length - hits;
      score = hits > 0 ? Math.max(0, hits * 20 - missing * 12) : 0;
    }
  }

  // Penalize special editions (Wikelo, BIS, Executive, Pirate, etc.) unless the query explicitly asked for them
  const candSpecial = SPECIAL_EDITION_RE.test(candidateName);
  const querySpecial = SPECIAL_EDITION_RE.test(shipName);
  if (candSpecial && !querySpecial) {
    score -= 22;
  }

  return score;
}

export async function findAndFetchVehicleStock(
  shipName: string,
  forceRefresh = false,
): Promise<ShipStockProfile | null> {
  // 1. Prefer direct match against local Data.p4k stock profiles when local bundle is active
  const localProfiles = await fetchLocalStockProfiles(forceRefresh);
  if (localProfiles) {
    const matched = findBestLocalStockProfile(localProfiles, undefined, shipName);
    if (matched) {
      return fetchVehicleStockByUuid(matched.uuid, false, matched.name);
    }
  }

  const candidates = await searchVehicles(shipName);

  const scoreList = (list: Array<{ uuid: string; name: string }>) =>
    list
      .map((c) => ({ candidate: c, score: scoreVehicleCandidate(shipName, c.name) }))
      .sort((a, b) => b.score - a.score || a.candidate.name.length - b.candidate.name.length);

  let scored = scoreList(candidates);
  let best = scored[0];

  // Fallback to full Wiki vehicle catalog when direct filter[name] misses renamed ships
  // (e.g. "Constellation Taurus" -> "Constellation Mk IV Taurus", "600i Explorer" -> "600i")
  if (!best || best.score < 70) {
    try {
      const catalog = await fetchAllVehiclesCatalog(false);
      const catalogScored = scoreList(
        catalog.map((v) => ({ uuid: v.uuid, name: v.name })),
      );
      const catalogBest = catalogScored[0];
      if (catalogBest && (!best || catalogBest.score > best.score)) {
        best = catalogBest;
      }
    } catch {
      // Non-fatal; proceed with direct search result if any
    }
  }

  if (!best || best.score < 40) return null;

  return fetchVehicleStockByUuid(best.candidate.uuid, forceRefresh);
}

const CATEGORY_TO_WIKI_ITEM_TYPE: Partial<Record<ComponentCategory, string>> = {
  'Quantum Drive': 'QuantumDrive',
  'Jump Module': 'JumpDrive',
  'Shield Generator': 'Shield',
  'Power Plant': 'PowerPlant',
  Cooler: 'Cooler',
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

interface RawUexPurchase {
  price_buy?: number;
  terminal_name?: string;
  game_version?: string;
  starmap_location?: {
    name?: string;
    star_system_name?: string;
  };
}

interface RawWikiItem {
  uuid: string;
  name: string;
  type?: string;
  size?: number;
  mass?: number | null;
  grade?: string | number | null;
  class?: string | null;
  is_lootable?: boolean;
  is_craftable?: boolean;
  manufacturer?: { name?: string; code?: string } | null;
  uex_prices?: {
    purchase?: RawUexPurchase[];
  } | null;
  durability?: { health?: number | null } | null;
  emission?: { ir?: number | null; em_min?: number | null; em_max?: number | null } | null;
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
  quantum_drive?: {
    fuel_efficiency?: number | null;
    travel_time_10gm?: { seconds?: number | null; formatted?: string | null } | null;
    standard_jump?: {
      drive_speed?: number | null;
      drive_speed_formatted?: string | null;
      spool_up_time?: number | null;
      cooldown_time?: number | null;
    } | null;
  } | null;
  shield?: {
    max_health?: number | null;
    max_shield_health?: number | null;
    regen_rate?: number | null;
    max_shield_regen?: number | null;
    regen_delay?: { damage?: number | null; downed?: number | null } | null;
  } | null;
  cooler?: {
    cooling_rate?: number | null;
    coolant_segment_generation?: number | null;
  } | null;
  power_plant?: {
    power_output?: number | null;
    power_segment_generation?: number | null;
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
  } | null;
  radar?: {
    cooldown?: number | null;
    sensitivity?: {
      infrared?: number | null;
      electromagnetic?: number | null;
      cross_section?: number | null;
    } | null;
  } | null;
  jump_drive?: {
    alignment_rate?: number | null;
    tuning_rate?: number | null;
    fuel_usage_efficiency_multiplier?: number | null;
  } | null;
  mining_laser?: {
    laser_power?: { max?: number | null } | null;
    power_transfer?: number | null;
    extraction_throughput?: number | null;
    maximum_range?: number | null;
    module_slots?: number | null;
    modifier_map?: {
      resistance?: number | null;
      laser_instability?: number | null;
    } | null;
  } | null;
  mining_modifier?: {
    type?: string | null;
    charges?: number | null;
    duration?: number | null;
    power_modifier?: number | null;
  } | null;
  missile?: {
    signal_type?: string | null;
    damage_total?: number | null;
    speed?: number | null;
    lock_time?: number | null;
    lock_range_max?: number | null;
    flight?: { range?: number | null; speed?: number | null } | null;
  } | null;
  missile_rack?: {
    missile_count?: number | null;
    missile_size?: number | null;
  } | null;
  turret?: {
    mounts?: number | null;
    max_size?: number | null;
  } | null;
}

function numVal(v: unknown): number | undefined {
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined;
}

function posVal(v: unknown): number | undefined {
  return typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : undefined;
}

function extractCatalogStats(it: RawWikiItem): CatalogItemStats {
  const stats: CatalogItemStats = {};

  const health = posVal(it.durability?.health);
  if (health != null) stats.health = health;

  const mass = posVal(it.mass);
  if (mass != null) stats.mass = mass;

  const powerDraw = posVal(it.resource_network?.usage?.power?.max);
  if (powerDraw != null) stats.powerDraw = powerDraw;

  const coolantDraw = posVal(it.resource_network?.usage?.coolant?.max);
  if (coolantDraw != null) stats.coolantDraw = coolantDraw;

  const irSig = posVal(it.emission?.ir);
  if (irSig != null) stats.irSignature = irSig;

  const emMax = posVal(it.emission?.em_max);
  if (emMax != null) stats.emMax = emMax;

  // Quantum Drive
  if (it.quantum_drive) {
    const sj = it.quantum_drive.standard_jump;
    const rawSpeed = posVal(sj?.drive_speed);
    if (rawSpeed != null) {
      stats.qtSpeedMm = Math.round((rawSpeed / 1_000_000) * 10) / 10;
    }
    if (sj?.drive_speed_formatted) stats.qtSpeedFormatted = sj.drive_speed_formatted;
    const travelSec = posVal(it.quantum_drive.travel_time_10gm?.seconds);
    if (travelSec != null) stats.qtTravelTime10Gm = travelSec;
    if (it.quantum_drive.travel_time_10gm?.formatted) {
      stats.qtTravelTime10GmFormatted = it.quantum_drive.travel_time_10gm.formatted;
    }
    const spool = numVal(sj?.spool_up_time);
    if (spool != null && spool >= 0) stats.qtSpoolTime = spool;
    const cooldown = numVal(sj?.cooldown_time);
    if (cooldown != null && cooldown >= 0) stats.qtCooldownTime = cooldown;
    const eff = posVal(it.quantum_drive.fuel_efficiency);
    if (eff != null) stats.qtFuelEfficiency = Math.round(eff);
  }

  // Shield Generator
  if (it.shield) {
    const hp = posVal(it.shield.max_health) ?? posVal(it.shield.max_shield_health);
    if (hp != null) stats.shieldHealth = hp;
    const regen = posVal(it.shield.regen_rate) ?? posVal(it.shield.max_shield_regen);
    if (regen != null) stats.shieldRegen = regen;
    const dmgDelay = numVal(it.shield.regen_delay?.damage);
    if (dmgDelay != null && dmgDelay >= 0) stats.shieldDamageDelay = dmgDelay;
    const downDelay = numVal(it.shield.regen_delay?.downed);
    if (downDelay != null && downDelay >= 0) stats.shieldDownedDelay = downDelay;
  }

  // Cooler
  const coolantGen =
    posVal(it.cooler?.coolant_segment_generation) ??
    posVal(it.resource_network?.generation?.coolant) ??
    posVal(it.cooler?.cooling_rate);
  if (coolantGen != null) stats.coolantGen = coolantGen;

  // Power Plant
  const powerGen =
    posVal(it.power_plant?.power_segment_generation) ??
    posVal(it.resource_network?.generation?.power) ??
    posVal(it.power_plant?.power_output);
  if (powerGen != null) stats.powerGen = powerGen;

  // Weapon
  if (it.vehicle_weapon) {
    const w = it.vehicle_weapon;
    if (w.type) stats.weaponType = w.type;
    const burst = posVal(w.damage?.burst);
    if (burst != null) stats.burstDps = burst;
    const sustained = posVal(w.damage?.sustained_60s);
    if (sustained != null) stats.sustainedDps = sustained;
    const alpha = posVal(w.damage?.alpha_total) ?? posVal(w.damage_per_shot);
    if (alpha != null) stats.alphaDamage = alpha;
    const rpm = posVal(w.rpm);
    if (rpm != null) stats.rpm = rpm;
    const ammoSpeed = posVal(it.ammunition?.speed);
    if (ammoSpeed != null) stats.ammoSpeed = ammoSpeed;
    const range = posVal(w.range) ?? posVal(it.ammunition?.range);
    if (range != null) stats.weaponRange = range;
  }

  // Radar
  if (it.radar) {
    const cd = numVal(it.radar.cooldown);
    if (cd != null && cd >= 0) stats.radarCooldown = cd;
    const ir = posVal(it.radar.sensitivity?.infrared);
    if (ir != null) stats.radarSensIr = ir;
    const em = posVal(it.radar.sensitivity?.electromagnetic);
    if (em != null) stats.radarSensEm = em;
    const cs = posVal(it.radar.sensitivity?.cross_section);
    if (cs != null) stats.radarSensCs = cs;
  }

  // Jump Module
  if (it.jump_drive) {
    const align = posVal(it.jump_drive.alignment_rate);
    if (align != null) stats.jumpAlignRate = align;
    const tune = posVal(it.jump_drive.tuning_rate);
    if (tune != null) stats.jumpTuneRate = tune;
    const fuelEff = posVal(it.jump_drive.fuel_usage_efficiency_multiplier);
    if (fuelEff != null) stats.jumpFuelEff = fuelEff;
  }

  // Mining Laser
  if (it.mining_laser) {
    const maxPwr = posVal(it.mining_laser.laser_power?.max) ?? posVal(it.mining_laser.power_transfer);
    if (maxPwr != null) stats.miningPowerMax = maxPwr;
    const extract = posVal(it.mining_laser.extraction_throughput);
    if (extract != null) stats.miningExtractPower = extract;
    const maxRange = posVal(it.mining_laser.maximum_range);
    if (maxRange != null) stats.miningMaxRange = maxRange;
    const slots = numVal(it.mining_laser.module_slots);
    if (slots != null && slots >= 0) stats.miningModuleSlots = slots;
    const res = numVal(it.mining_laser.modifier_map?.resistance);
    if (res != null) stats.miningResistance = res;
    const instab = numVal(it.mining_laser.modifier_map?.laser_instability);
    if (instab != null) stats.miningInstability = instab;
  }

  // Mining Module
  if (it.mining_modifier) {
    if (it.mining_modifier.type) stats.miningModType = it.mining_modifier.type;
    const charges = numVal(it.mining_modifier.charges);
    if (charges != null && charges >= 0) stats.miningModCharges = charges;
    const dur = posVal(it.mining_modifier.duration);
    if (dur != null) stats.miningModDuration = dur;
    const pwrMod = numVal(it.mining_modifier.power_modifier);
    if (pwrMod != null) stats.miningModPower = Math.round(pwrMod * 100);
  }

  // Missile
  if (it.missile) {
    if (it.missile.signal_type) stats.missileSignalType = it.missile.signal_type;
    const dmg = posVal(it.missile.damage_total);
    if (dmg != null) stats.missileDamage = dmg;
    const spd = posVal(it.missile.speed) ?? posVal(it.missile.flight?.speed);
    if (spd != null) stats.missileSpeed = spd;
    const lock = numVal(it.missile.lock_time);
    if (lock != null && lock >= 0) stats.missileLockTime = lock;
    const rng = posVal(it.missile.flight?.range) ?? posVal(it.missile.lock_range_max);
    if (rng != null) stats.missileRange = rng;
  }

  // Missile Rack
  if (it.missile_rack) {
    const count = posVal(it.missile_rack.missile_count);
    if (count != null) stats.rackMissileCount = count;
    const mSize = posVal(it.missile_rack.missile_size);
    if (mSize != null) stats.rackMissileSize = mSize;
  }

  // Turret
  if (it.turret) {
    const mounts = posVal(it.turret.mounts);
    if (mounts != null) stats.turretMounts = mounts;
    const maxS = numVal(it.turret.max_size);
    if (maxS != null && maxS >= 0) stats.turretMaxSize = maxS;
  }

  return stats;
}

function parseRawWikiCatalogItem(
  it: RawWikiItem,
  category: ComponentCategory,
  fallbackType: string,
): CatalogItem {
  const purchases = Array.isArray(it.uex_prices?.purchase) ? it.uex_prices!.purchase! : [];
  const seenTerminals = new Set<string>();
  const shops: ShopLocation[] = [];

  for (const p of purchases) {
    const price = Number(p.price_buy || 0);
    const terminal = (p.terminal_name || p.starmap_location?.name || '').trim();
    if (!terminal || price <= 0) continue;
    const key = `${terminal.toLowerCase()}::${price}`;
    if (seenTerminals.has(key)) continue;
    seenTerminals.add(key);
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
    typeof it.class === 'string' && it.class.trim().length > 0 ? it.class.trim() : undefined;
  const grade =
    itemClass && typeof it.grade === 'string' && /^[A-D]$/i.test(it.grade.trim())
      ? it.grade.trim().toUpperCase()
      : undefined;

  return {
    uuid: it.uuid,
    name: it.name.trim(),
    category,
    rawType: it.type || fallbackType,
    size: typeof it.size === 'number' && it.size >= 0 ? it.size : undefined,
    grade,
    itemClass,
    manufacturer: it.manufacturer?.name || it.manufacturer?.code || undefined,
    isLootable: it.is_lootable,
    isCraftable: it.is_craftable,
    shops,
    lowestPrice: shops.length > 0 ? shops[0].priceBuy : undefined,
    stats: extractCatalogStats(it),
  };
}

function isInternalDebugItemName(name: string): boolean {
  const trimmed = name.trim();
  if (!trimmed || trimmed.includes('PLACEHOLDER')) return true;
  if (/^[a-z0-9]+_[a-z0-9_]+$/i.test(trimmed)) return true;
  return false;
}

const catalogCache = new Map<string, CatalogItem[]>();

export function clearUpgradeCatalogCache(): number {
  const size = catalogCache.size;
  catalogCache.clear();
  return size;
}

export function getUpgradeCatalogCacheSize(): number {
  return catalogCache.size;
}

export async function fetchUpgradeCatalog(
  category: ComponentCategory,
  options?: { size?: number; query?: string; forceRefresh?: boolean },
): Promise<CatalogItem[]> {
  const wikiType = CATEGORY_TO_WIKI_ITEM_TYPE[category];
  if (!wikiType) return [];

  const size = options?.size;
  const query = options?.query?.trim() || '';
  const cacheKey = `${wikiType}::${size ?? 'all'}::${query.toLowerCase()}`;
  if (!options?.forceRefresh) {
    const cached = catalogCache.get(cacheKey);
    if (cached) return cached;
  }

  // 1. Prefer server-hosted local Data.p4k components + live UEX Corp API v2 shop prices
  const [localComponents, uexIndex] = await Promise.all([
    fetchLocalComponents(Boolean(options?.forceRefresh)),
    fetchLiveUexPrices(Boolean(options?.forceRefresh)),
  ]);

  if (localComponents && localComponents.length > 0) {
    const qLower = query.toLowerCase();
    const filtered = localComponents
      .filter((it) => {
        if (it.category !== category) return false;
        if (size != null && size >= 0 && it.size !== size) return false;
        if (qLower.length >= 2) {
          const hay = `${it.name} ${it.manufacturer || ''} ${it.itemClass || ''}`.toLowerCase();
          if (!hay.includes(qLower)) return false;
        }
        return true;
      })
      .map((it) => applyLiveUexShops(it, uexIndex));

    const gradeOrder: Record<string, number> = { A: 0, B: 1, C: 2, D: 3 };
    filtered.sort((a, b) => {
      const aHasShop = a.shops.length > 0 ? 0 : 1;
      const bHasShop = b.shops.length > 0 ? 0 : 1;
      if (aHasShop !== bHasShop) return aHasShop - bHasShop;
      const ga = a.grade ? (gradeOrder[a.grade] ?? 4) : 4;
      const gb = b.grade ? (gradeOrder[b.grade] ?? 4) : 4;
      if (ga !== gb) return ga - gb;
      return a.name.localeCompare(b.name);
    });

    catalogCache.set(cacheKey, filtered);
    return filtered;
  }

  // 2. Fallback to api.star-citizen.wiki
  const rawItems: RawWikiItem[] = [];
  const maxPages = 4;

  for (let page = 1; page <= maxPages; page++) {
    const params = new URLSearchParams();
    params.set('filter[type]', wikiType);
    if (size != null && size >= 0) params.set('filter[size]', String(size));
    if (query.length >= 2) params.set('filter[name]', query);
    params.set('limit', '100');
    params.set('page', String(page));
    applyWikiVersionToParams(params);

    const res = await fetch(`${API_BASE}/items?${params.toString()}`, options?.forceRefresh ? { cache: 'no-store' } : undefined);
    if (!res.ok) {
      if (page === 1) throw new Error(`Wiki Items API error (${res.status})`);
      break;
    }
    const json = await res.json();
    const rows: RawWikiItem[] = Array.isArray(json.data) ? json.data : [];
    rawItems.push(...rows);

    const lastPage = Number(json.meta?.last_page || 1);
    if (page >= lastPage) break;
  }

  const seenUuids = new Set<string>();
  const parsed: CatalogItem[] = [];
  for (const it of rawItems) {
    if (!it.uuid || !it.name || isInternalDebugItemName(it.name)) continue;
    if (seenUuids.has(it.uuid)) continue;
    seenUuids.add(it.uuid);
    parsed.push(parseRawWikiCatalogItem(it, category, wikiType));
  }

  // Sort: buyable Grade A/B items first, then alphabetically
  const gradeOrder: Record<string, number> = { A: 0, B: 1, C: 2, D: 3 };
  parsed.sort((a, b) => {
    const aHasShop = a.shops.length > 0 ? 0 : 1;
    const bHasShop = b.shops.length > 0 ? 0 : 1;
    if (aHasShop !== bHasShop) return aHasShop - bHasShop;
    const ga = a.grade ? (gradeOrder[a.grade] ?? 4) : 4;
    const gb = b.grade ? (gradeOrder[b.grade] ?? 4) : 4;
    if (ga !== gb) return ga - gb;
    return a.name.localeCompare(b.name);
  });

  catalogCache.set(cacheKey, parsed);
  return parsed;
}

export async function fetchCatalogItemByName(
  category: ComponentCategory,
  name: string,
): Promise<CatalogItem | null> {
  const wikiType = CATEGORY_TO_WIKI_ITEM_TYPE[category];
  if (!wikiType || !name.trim()) return null;

  // 1. Prefer server-hosted local Data.p4k components + live UEX Corp shop prices
  const [localComponents, uexIndex] = await Promise.all([
    fetchLocalComponents(false),
    fetchLiveUexPrices(false),
  ]);
  if (localComponents && localComponents.length > 0) {
    const targetLower = name.trim().toLowerCase();
    const inCategory = localComponents.filter((it) => it.category === category);
    const exact = inCategory.find((it) => it.name.trim().toLowerCase() === targetLower);
    if (exact) return applyLiveUexShops(exact, uexIndex);

    const contains = inCategory.find(
      (it) =>
        it.name.toLowerCase().includes(targetLower) || targetLower.includes(it.name.toLowerCase()),
    );
    if (contains) return applyLiveUexShops(contains, uexIndex);

    const words = name
      .replace(/[^a-zA-Z0-9\s-]/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length >= 4)
      .sort((a, b) => b.length - a.length);
    for (const w of words.slice(0, 2)) {
      const wl = w.toLowerCase();
      const hit = inCategory.find((it) => it.name.toLowerCase().includes(wl));
      if (hit) return applyLiveUexShops(hit, uexIndex);
    }
    return null;
  }

  // 2. Fallback to api.star-citizen.wiki
  const queryTerm = async (term: string): Promise<RawWikiItem[]> => {
    const params = new URLSearchParams();
    params.set('filter[type]', wikiType);
    params.set('filter[name]', term);
    params.set('limit', '10');
    applyWikiVersionToParams(params);

    const res = await fetch(`${API_BASE}/items?${params.toString()}`);
    if (!res.ok) return [];
    const json = await res.json();
    const rows: RawWikiItem[] = Array.isArray(json.data) ? json.data : [];
    return rows.filter((it) => it.uuid && it.name && !isInternalDebugItemName(it.name));
  };

  let cleanRows = await queryTerm(name.trim());
  if (cleanRows.length === 0) {
    // Fallback: strip quotes/punctuation and try longest distinctive word (e.g. `SCA "Akura` -> `Akura`)
    const words = name
      .replace(/[^a-zA-Z0-9\s-]/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length >= 4)
      .sort((a, b) => b.length - a.length);
    for (const w of words.slice(0, 2)) {
      cleanRows = await queryTerm(w);
      if (cleanRows.length > 0) break;
    }
  }
  if (cleanRows.length === 0) return null;

  const exact = cleanRows.find((r) => r.name.trim().toLowerCase() === name.trim().toLowerCase());
  return parseRawWikiCatalogItem(exact || cleanRows[0], category, wikiType);
}

