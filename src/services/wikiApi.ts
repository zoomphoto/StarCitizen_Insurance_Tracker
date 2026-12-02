import type {
  CatalogItem,
  ComponentCategory,
  ShipStockProfile,
  ShopLocation,
  StockComponent,
  WikiSearchResult,
} from '../types';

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

interface RawWikiVehicle {
  uuid: string;
  name: string;
  class_name?: string;
  game_name?: string;
  role?: string;
  career?: string;
  size_class?: number;
  size?: { en_EN?: string } | string;
  manufacturer?: { name?: string; code?: string };
  ports?: RawWikiPort[];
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

  return false;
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
let inflightVehicleCatalog: Promise<WikiVehicleSummary[]> | null = null;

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
      return parsed.vehicles;
    }
  } catch {
    // ignore cache parse errors
  }
  return [];
}

/**
 * Fetches and caches the full Star Citizen Wiki vehicle index (~300 ships)
 * for accurate ASOP Fleet Manager OCR matching & manufacturer/role enrichment.
 */
export async function fetchAllVehiclesCatalog(): Promise<WikiVehicleSummary[]> {
  const cached = getCachedVehiclesCatalog();
  if (cached.length > 0) return cached;
  if (inflightVehicleCatalog) return inflightVehicleCatalog;

  inflightVehicleCatalog = (async () => {
    try {
      const firstRes = await fetch(`${API_BASE}/vehicles?page[size]=50&page[number]=1`);
      if (!firstRes.ok) throw new Error(`Wiki vehicles API error (${firstRes.status})`);
      const firstJson = await firstRes.json();
      const lastPage = Math.min(15, Number(firstJson?.meta?.last_page) || 1);
      const allRaw: RawWikiVehicle[] = Array.isArray(firstJson.data) ? [...firstJson.data] : [];

      if (lastPage > 1) {
        const pageNums = Array.from({ length: lastPage - 1 }, (_, i) => i + 2);
        const restPages = await Promise.all(
          pageNums.map((p) =>
            fetch(`${API_BASE}/vehicles?page[size]=50&page[number]=${p}`)
              .then((r) => (r.ok ? r.json() : { data: [] }))
              .catch(() => ({ data: [] })),
          ),
        );
        for (const page of restPages) {
          if (Array.isArray(page?.data)) allRaw.push(...page.data);
        }
      }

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
      memoryVehicleCatalog = list;
      try {
        localStorage.setItem(
          VEHICLE_CATALOG_STORAGE_KEY,
          JSON.stringify({ fetchedAt: Date.now(), vehicles: list }),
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

  const tryFetch = async (term: string): Promise<RawWikiVehicle[]> => {
    const url = `${API_BASE}/vehicles?filter[name]=${encodeURIComponent(term)}&limit=25`;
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

export async function fetchVehicleStockByUuid(uuid: string): Promise<ShipStockProfile> {
  const url = `${API_BASE}/vehicles/${encodeURIComponent(uuid)}?include=ports`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Failed to fetch ship stock data (${res.status})`);
  const json = await res.json();
  const vehicle: RawWikiVehicle = json.data;

  const mainExtracted = extractStockFromPorts(vehicle.ports);
  const allComponents: StockComponent[] = [...mainExtracted.components];
  const attachedNames: string[] = [];

  // Fetch attached sub-vehicles (e.g. Drake Ironclad Command Module) once each
  for (const attached of mainExtracted.attachedVehicles) {
    try {
      const subRes = await fetch(`${API_BASE}/vehicles/${encodeURIComponent(attached.uuid)}?include=ports`);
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

  return {
    uuid: vehicle.uuid,
    name: vehicle.name,
    manufacturer: vehicle.manufacturer?.name || 'Unknown',
    role: vehicle.role || vehicle.career || 'Spaceship',
    career: vehicle.career,
    size: sizeLabel,
    fetchedAt: new Date().toISOString(),
    attachedVehicles: attachedNames.length > 0 ? attachedNames : undefined,
    stockComponents: allComponents,
  };
}

export async function findAndFetchVehicleStock(shipName: string): Promise<ShipStockProfile | null> {
  const candidates = await searchVehicles(shipName);
  if (candidates.length === 0) return null;

  const targetFull = normalizeForMatch(shipName);
  const targetStripped = normalizeForMatch(stripManufacturerPrefix(shipName));

  // Score candidates to pick the exact ship (avoiding variants like "Prospector Alliance" when looking for "MISC Prospector")
  const scored = candidates.map((c) => {
    const cFull = normalizeForMatch(c.name);
    const cStripped = normalizeForMatch(stripManufacturerPrefix(c.name));
    let score = 0;
    if (cFull === targetFull) score = 100;
    else if (cStripped === targetStripped) score = 95;
    else if (cFull.includes(targetStripped) || targetFull.includes(cStripped)) {
      const lengthDiff = Math.abs(cStripped.length - targetStripped.length);
      score = Math.max(40, 85 - lengthDiff * 2);
    } else {
      // Token overlap
      const tWords = new Set(targetStripped.split(' '));
      const cWords = cStripped.split(' ');
      const hits = cWords.filter((w) => tWords.has(w)).length;
      score = hits * 15;
    }
    return { candidate: c, score };
  });

  scored.sort((a, b) => b.score - a.score);
  const best = scored[0];
  if (!best || best.score < 20) return null;

  return fetchVehicleStockByUuid(best.candidate.uuid);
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
  grade?: string;
  class?: string;
  is_lootable?: boolean;
  manufacturer?: { name?: string; code?: string };
  uex_prices?: {
    purchase?: RawUexPurchase[];
  } | null;
}

const catalogCache = new Map<string, CatalogItem[]>();

export async function fetchUpgradeCatalog(
  category: ComponentCategory,
  options?: { size?: number; query?: string },
): Promise<CatalogItem[]> {
  const wikiType = CATEGORY_TO_WIKI_ITEM_TYPE[category];
  if (!wikiType) return [];

  const size = options?.size;
  const query = options?.query?.trim() || '';
  const cacheKey = `${wikiType}::${size ?? 'all'}::${query.toLowerCase()}`;
  const cached = catalogCache.get(cacheKey);
  if (cached) return cached;

  const params = new URLSearchParams();
  params.set('filter[type]', wikiType);
  if (size != null && size > 0) params.set('filter[size]', String(size));
  if (query.length >= 2) params.set('filter[name]', query);
  params.set('limit', '100');

  const res = await fetch(`${API_BASE}/items?${params.toString()}`);
  if (!res.ok) throw new Error(`Wiki Items API error (${res.status})`);
  const json = await res.json();
  const rawItems: RawWikiItem[] = Array.isArray(json.data) ? json.data : [];

  const parsed: CatalogItem[] = rawItems
    .filter((it) => it.name && !it.name.includes('PLACEHOLDER'))
    .map((it) => {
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

      return {
        uuid: it.uuid,
        name: it.name,
        category,
        rawType: it.type || wikiType,
        size: it.size,
        grade: it.grade || undefined,
        itemClass: it.class || undefined,
        manufacturer: it.manufacturer?.name || it.manufacturer?.code,
        isLootable: it.is_lootable,
        shops,
        lowestPrice: shops.length > 0 ? shops[0].priceBuy : undefined,
      };
    });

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

