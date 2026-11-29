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
  'aegis',
  'anvil',
  'aopoa',
  'argo',
  'banu',
  'consolidated outland',
  'crusader',
  'drake',
  'esperia',
  'gatac',
  'greycat',
  'kruger',
  'mirai',
  'misc',
  'origin',
  'roberts space industries',
  'rsi',
  'tumbril',
  'vanduul',
];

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

