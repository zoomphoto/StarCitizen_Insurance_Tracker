import type { MissionHaulingItem, ShopLocation } from '../types';

const UEX_API_BASE = 'https://api.uexcorp.uk/2.0';
const COMMODITY_CACHE_KEY = 'hangar_ledger_uex_commodities_v3';
const COMMODITY_TTL_MS = 60 * 60 * 1000; // 1 hour

export interface CommodityBuyLocation {
  terminalId: number;
  terminalName: string;
  locationName?: string;
  planetName?: string;
  moonName?: string;
  starSystem: string;
  priceBuy: number;
  scuAvailable: number;
  containerSizes: number[];
  statusBuy: number;
  updatedAt?: number;
}

export interface CommoditySellLocation {
  terminalId: number;
  terminalName: string;
  locationName?: string;
  planetName?: string;
  moonName?: string;
  starSystem: string;
  priceSell: number;
  scuDemand: number;
  containerSizes: number[];
  maxContainerSize?: number;
  updatedAt?: number;
}

export interface CommodityCatalogEntry {
  name: string;
  slug: string;
  code?: string;
  kind: string;
  isIllegal: boolean;
  isMineral: boolean;
  isRefined: boolean;
  isRaw: boolean;
  buyLocations: CommodityBuyLocation[];
  sellLocations: CommoditySellLocation[];
  lowestBuyPrice?: number;
  highestSellPrice?: number;
  buySystems: string[];
}

export interface CommodityMarketIndex {
  byName: Map<string, CommodityBuyLocation[]>;
  catalog: CommodityCatalogEntry[];
  bySlug: Map<string, CommodityCatalogEntry>;
  fetchedAt: number;
  totalListings: number;
  uniqueCommodities: number;
}

interface RawUexCommodityRow {
  id?: number;
  name?: string;
  code?: string | null;
  slug?: string | null;
  kind?: string | null;
  is_illegal?: number;
  is_mineral?: number;
  is_refined?: number;
  is_raw?: number;
  is_visible?: number;
  is_available?: number;
}

interface RawUexCommodityPriceRow {
  id_terminal?: number;
  price_buy?: number;
  price_sell?: number;
  scu_buy?: number;
  scu_sell?: number;
  status_buy?: number;
  container_sizes?: string | null;
  date_modified?: number;
  commodity_name?: string;
  terminal_name?: string;
}

interface RawUexTerminalRow {
  id?: number;
  name?: string;
  nickname?: string;
  displayname?: string;
  city_name?: string | null;
  space_station_name?: string | null;
  outpost_name?: string | null;
  planet_name?: string | null;
  moon_name?: string | null;
  star_system_name?: string | null;
  max_container_size?: number | null;
}

type CompactBuyTuple = [
  terminalId: number,
  terminalName: string,
  locationName: string | null,
  planetName: string | null,
  moonName: string | null,
  starSystem: string,
  priceBuy: number,
  scuAvailable: number,
  containerSizes: number[],
  statusBuy: number,
  updatedAt: number | null,
];

type CompactSellTuple = [
  terminalId: number,
  terminalName: string,
  locationName: string | null,
  planetName: string | null,
  moonName: string | null,
  starSystem: string,
  priceSell: number,
  scuDemand: number,
  containerSizes: number[],
  maxContainerSize: number | null,
  updatedAt: number | null,
];

type CompactCatalogMeta = [
  name: string,
  slug: string,
  code: string | null,
  kind: string,
  flags: number, // bit 0: illegal, bit 1: mineral, bit 2: refined, bit 3: raw
];

interface PersistedCommodityCache {
  fetchedAt: number;
  totalListings: number;
  meta: CompactCatalogMeta[];
  buyByName: Record<string, CompactBuyTuple[]>;
  sellByName: Record<string, CompactSellTuple[]>;
}

const COMMODITY_ALIASES: Record<string, string[]> = {
  rmc: ['recycled material composite'],
  'recycled material composite': ['rmc'],
  quantainium: ['quantanium'],
  quantanium: ['quantainium'],
  'construction material powder': ['construction materials'],
  'construction salvage': ['construction materials'],
  'hydrogen fuel': ['hydrogen'],
  hydrogen: ['hydrogen fuel'],
};

let memoryIndex: CommodityMarketIndex | null = null;
let inflightFetch: Promise<CommodityMarketIndex | null> | null = null;

function normalizeKey(name: string): string {
  return String(name || '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function toCommoditySlug(name: string, rawSlug?: string | null): string {
  const src = (rawSlug || name || '').toLowerCase();
  return (
    src
      .replace(/['"`]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'material'
  );
}

function normalizeCommodityKind(raw?: string | null): string {
  const s = String(raw || '').trim();
  if (!s) return 'Other';
  const lower = s.toLowerCase();
  if (lower === 'mineral' || lower === 'minteral') return 'Mineral';
  if (lower === 'man-made') return 'Man-Made';
  if (lower === 'organic' || lower === 'organics') return 'Organic';
  if (lower === 'medicine' || lower === 'medical') return 'Medical';
  if (lower === 'drug' || lower === 'vice') return 'Vice';
  if (lower === 'non-metal') return 'Non-Metal';
  if (lower === 'raw materials') return 'Raw Materials';
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function parseContainerSizes(raw?: string | null): number[] {
  if (!raw) return [];
  return String(raw)
    .split(',')
    .map((s) => Number(s.trim()))
    .filter((n) => Number.isFinite(n) && n > 0)
    .sort((a, b) => a - b);
}

function buildIndexFromParts(
  fetchedAt: number,
  totalListings: number,
  metaList: Array<{
    name: string;
    slug: string;
    code?: string;
    kind: string;
    isIllegal: boolean;
    isMineral: boolean;
    isRefined: boolean;
    isRaw: boolean;
  }>,
  buyByName: Map<string, CommodityBuyLocation[]>,
  sellByName: Map<string, CommoditySellLocation[]>,
): CommodityMarketIndex {
  const seenKeys = new Set<string>();
  const catalog: CommodityCatalogEntry[] = [];
  const bySlug = new Map<string, CommodityCatalogEntry>();
  const usedSlugs = new Set<string>();

  const registerEntry = (entry: CommodityCatalogEntry) => {
    let slug = entry.slug;
    let n = 2;
    while (usedSlugs.has(slug)) {
      slug = `${entry.slug}-${n++}`;
    }
    entry.slug = slug;
    usedSlugs.add(slug);
    catalog.push(entry);
    bySlug.set(slug, entry);
  };

  for (const m of metaList) {
    const k = normalizeKey(m.name);
    if (!k || seenKeys.has(k)) continue;
    seenKeys.add(k);
    const buyLocations = buyByName.get(k) || [];
    const sellLocations = sellByName.get(k) || [];
    const buySystems = Array.from(
      new Set(
        buyLocations
          .map((l) => l.starSystem)
          .filter((s) => Boolean(s) && s !== 'Unknown'),
      ),
    ).sort();

    registerEntry({
      name: m.name,
      slug: m.slug,
      ...(m.code ? { code: m.code } : {}),
      kind: m.kind,
      isIllegal: m.isIllegal,
      isMineral: m.isMineral,
      isRefined: m.isRefined,
      isRaw: m.isRaw,
      buyLocations,
      sellLocations,
      ...(buyLocations.length > 0 ? { lowestBuyPrice: buyLocations[0].priceBuy } : {}),
      ...(sellLocations.length > 0 ? { highestSellPrice: sellLocations[0].priceSell } : {}),
      buySystems,
    });
  }

  // Include any commodities appearing in price rows that weren't in /commodities
  for (const [k, buyLocations] of buyByName) {
    if (seenKeys.has(k)) continue;
    seenKeys.add(k);
    const displayName = k.replace(/\b\w/g, (ch) => ch.toUpperCase());
    const sellLocations = sellByName.get(k) || [];
    const buySystems = Array.from(
      new Set(
        buyLocations
          .map((l) => l.starSystem)
          .filter((s) => Boolean(s) && s !== 'Unknown'),
      ),
    ).sort();
    registerEntry({
      name: displayName,
      slug: toCommoditySlug(displayName),
      kind: 'Other',
      isIllegal: false,
      isMineral: false,
      isRefined: false,
      isRaw: false,
      buyLocations,
      sellLocations,
      ...(buyLocations.length > 0 ? { lowestBuyPrice: buyLocations[0].priceBuy } : {}),
      ...(sellLocations.length > 0 ? { highestSellPrice: sellLocations[0].priceSell } : {}),
      buySystems,
    });
  }

  catalog.sort((a, b) => a.name.localeCompare(b.name));

  return {
    byName: buyByName,
    catalog,
    bySlug,
    fetchedAt,
    totalListings,
    uniqueCommodities: catalog.length,
  };
}

function hydrateFromStorage(): CommodityMarketIndex | null {
  if (memoryIndex) return memoryIndex;
  try {
    const raw = localStorage.getItem(COMMODITY_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PersistedCommodityCache;
    if (!parsed || typeof parsed.fetchedAt !== 'number' || !Array.isArray(parsed.meta)) return null;
    if (Date.now() - parsed.fetchedAt >= COMMODITY_TTL_MS) return null;

    const buyByName = new Map<string, CommodityBuyLocation[]>();
    for (const [k, tuples] of Object.entries(parsed.buyByName || {})) {
      buyByName.set(
        k,
        tuples.map(
          ([
            terminalId,
            terminalName,
            locationName,
            planetName,
            moonName,
            starSystem,
            priceBuy,
            scuAvailable,
            containerSizes,
            statusBuy,
            updatedAt,
          ]) => ({
            terminalId,
            terminalName,
            ...(locationName ? { locationName } : {}),
            ...(planetName ? { planetName } : {}),
            ...(moonName ? { moonName } : {}),
            starSystem: starSystem || 'Unknown',
            priceBuy,
            scuAvailable,
            containerSizes: Array.isArray(containerSizes) ? containerSizes : [],
            statusBuy,
            ...(updatedAt != null ? { updatedAt } : {}),
          }),
        ),
      );
    }

    const sellByName = new Map<string, CommoditySellLocation[]>();
    for (const [k, tuples] of Object.entries(parsed.sellByName || {})) {
      sellByName.set(
        k,
        tuples.map(
          ([
            terminalId,
            terminalName,
            locationName,
            planetName,
            moonName,
            starSystem,
            priceSell,
            scuDemand,
            containerSizes,
            maxContainerSize,
            updatedAt,
          ]) => ({
            terminalId,
            terminalName,
            ...(locationName ? { locationName } : {}),
            ...(planetName ? { planetName } : {}),
            ...(moonName ? { moonName } : {}),
            starSystem: starSystem || 'Unknown',
            priceSell,
            scuDemand,
            containerSizes: Array.isArray(containerSizes) ? containerSizes : [],
            ...(maxContainerSize != null ? { maxContainerSize } : {}),
            ...(updatedAt != null ? { updatedAt } : {}),
          }),
        ),
      );
    }

    const metaList = parsed.meta.map(([name, slug, code, kind, flags]) => ({
      name,
      slug,
      ...(code ? { code } : {}),
      kind,
      isIllegal: Boolean(flags & 1),
      isMineral: Boolean(flags & 2),
      isRefined: Boolean(flags & 4),
      isRaw: Boolean(flags & 8),
    }));

    memoryIndex = buildIndexFromParts(
      parsed.fetchedAt,
      parsed.totalListings || 0,
      metaList,
      buyByName,
      sellByName,
    );
    return memoryIndex;
  } catch {
    return null;
  }
}

export async function fetchCommodityMarketIndex(
  forceRefresh = false,
): Promise<CommodityMarketIndex | null> {
  if (!forceRefresh) {
    const cached = hydrateFromStorage();
    if (cached) return cached;
  }
  if (!forceRefresh && inflightFetch) return inflightFetch;

  const task = (async (): Promise<CommodityMarketIndex | null> => {
    try {
      const fetchInit: RequestInit | undefined = forceRefresh ? { cache: 'no-store' } : undefined;
      const [commoditiesRes, pricesRes, terminalsRes] = await Promise.all([
        fetch(`${UEX_API_BASE}/commodities`, fetchInit),
        fetch(`${UEX_API_BASE}/commodities_prices_all`, fetchInit),
        fetch(`${UEX_API_BASE}/terminals`, fetchInit),
      ]);

      if (!pricesRes.ok) return null;
      const commoditiesJson = commoditiesRes.ok
        ? ((await commoditiesRes.json()) as { data?: RawUexCommodityRow[] })
        : { data: [] };
      const pricesJson = (await pricesRes.json()) as { data?: RawUexCommodityPriceRow[] };
      const terminalsJson = terminalsRes.ok
        ? ((await terminalsRes.json()) as { data?: RawUexTerminalRow[] })
        : { data: [] };

      const commodityRows = Array.isArray(commoditiesJson?.data) ? commoditiesJson.data : [];
      const priceRows = Array.isArray(pricesJson?.data) ? pricesJson.data : [];
      const terminalRows = Array.isArray(terminalsJson?.data) ? terminalsJson.data : [];

      const terminalById = new Map<number, RawUexTerminalRow>();
      for (const t of terminalRows) {
        if (t && t.id != null) terminalById.set(Number(t.id), t);
      }

      const buyByName = new Map<string, CommodityBuyLocation[]>();
      const sellByName = new Map<string, CommoditySellLocation[]>();
      let totalListings = 0;

      for (const row of priceRows) {
        const cKey = normalizeKey(row.commodity_name || '');
        if (!cKey) continue;

        const terminalId = Number(row.id_terminal || 0);
        const term = terminalId ? terminalById.get(terminalId) : undefined;
        const terminalName = String(
          row.terminal_name || term?.name || term?.nickname || '',
        ).trim();
        if (!terminalName) continue;

        const locationName =
          term?.outpost_name ||
          term?.space_station_name ||
          term?.city_name ||
          term?.displayname ||
          term?.planet_name ||
          undefined;
        const planetName = term?.planet_name || undefined;
        const moonName = term?.moon_name || undefined;
        const starSystem = String(term?.star_system_name || '').trim() || 'Unknown';
        const updatedAt =
          typeof row.date_modified === 'number' && row.date_modified > 0
            ? row.date_modified
            : undefined;

        const priceBuy = Math.round(Number(row.price_buy || 0));
        if (Number.isFinite(priceBuy) && priceBuy > 0) {
          const entry: CommodityBuyLocation = {
            terminalId: terminalId || terminalName.length,
            terminalName,
            ...(locationName && locationName !== terminalName ? { locationName } : {}),
            ...(planetName ? { planetName } : {}),
            ...(moonName ? { moonName } : {}),
            starSystem,
            priceBuy,
            scuAvailable: Math.max(0, Math.round(Number(row.scu_buy || 0))),
            containerSizes: parseContainerSizes(row.container_sizes),
            statusBuy: Number(row.status_buy || 0),
            ...(updatedAt != null ? { updatedAt } : {}),
          };
          let list = buyByName.get(cKey);
          if (!list) {
            list = [];
            buyByName.set(cKey, list);
          }
          list.push(entry);
          totalListings++;
        }

        const priceSell = Math.round(Number(row.price_sell || 0));
        if (Number.isFinite(priceSell) && priceSell > 0) {
          const sellSizes = parseContainerSizes(row.container_sizes);
          const termMax = Number(term?.max_container_size || 0);
          const maxContainerSize =
            sellSizes.length > 0
              ? sellSizes[sellSizes.length - 1]
              : termMax > 0
                ? Math.round(termMax)
                : undefined;
          const sellEntry: CommoditySellLocation = {
            terminalId: terminalId || terminalName.length,
            terminalName,
            ...(locationName && locationName !== terminalName ? { locationName } : {}),
            ...(planetName ? { planetName } : {}),
            ...(moonName ? { moonName } : {}),
            starSystem,
            priceSell,
            scuDemand: Math.max(0, Math.round(Number(row.scu_sell || 0))),
            containerSizes: sellSizes,
            ...(maxContainerSize != null ? { maxContainerSize } : {}),
            ...(updatedAt != null ? { updatedAt } : {}),
          };
          let sList = sellByName.get(cKey);
          if (!sList) {
            sList = [];
            sellByName.set(cKey, sList);
          }
          sList.push(sellEntry);
        }
      }

      // Deduplicate & sort buy locations (lowest price first)
      for (const [k, list] of buyByName) {
        const dedup = new Map<string, CommodityBuyLocation>();
        for (const loc of list) {
          const tKey = `${loc.terminalId}::${loc.terminalName.toLowerCase()}`;
          const prev = dedup.get(tKey);
          if (!prev || loc.priceBuy < prev.priceBuy) dedup.set(tKey, loc);
        }
        buyByName.set(
          k,
          Array.from(dedup.values()).sort((a, b) => a.priceBuy - b.priceBuy),
        );
      }

      // Deduplicate & sort sell locations (highest price first)
      for (const [k, list] of sellByName) {
        const dedup = new Map<string, CommoditySellLocation>();
        for (const loc of list) {
          const tKey = `${loc.terminalId}::${loc.terminalName.toLowerCase()}`;
          const prev = dedup.get(tKey);
          if (!prev || loc.priceSell > prev.priceSell) dedup.set(tKey, loc);
        }
        sellByName.set(
          k,
          Array.from(dedup.values()).sort((a, b) => b.priceSell - a.priceSell),
        );
      }

      const metaList = commodityRows
        .filter((c) => c && c.name && c.is_visible !== 0)
        .map((c) => ({
          name: String(c.name).trim(),
          slug: toCommoditySlug(String(c.name).trim(), c.slug),
          ...(c.code ? { code: String(c.code).trim() } : {}),
          kind: normalizeCommodityKind(c.kind),
          isIllegal: Boolean(c.is_illegal),
          isMineral: Boolean(c.is_mineral),
          isRefined: Boolean(c.is_refined),
          isRaw: Boolean(c.is_raw),
        }));

      const fetchedAt = Date.now();
      const index = buildIndexFromParts(
        fetchedAt,
        totalListings,
        metaList,
        buyByName,
        sellByName,
      );
      memoryIndex = index;

      try {
        const persistBuy: Record<string, CompactBuyTuple[]> = {};
        for (const [k, list] of buyByName) {
          persistBuy[k] = list.map((loc) => [
            loc.terminalId,
            loc.terminalName,
            loc.locationName ?? null,
            loc.planetName ?? null,
            loc.moonName ?? null,
            loc.starSystem,
            loc.priceBuy,
            loc.scuAvailable,
            loc.containerSizes,
            loc.statusBuy,
            loc.updatedAt ?? null,
          ]);
        }
        const persistSell: Record<string, CompactSellTuple[]> = {};
        for (const [k, list] of sellByName) {
          persistSell[k] = list.map((loc) => [
            loc.terminalId,
            loc.terminalName,
            loc.locationName ?? null,
            loc.planetName ?? null,
            loc.moonName ?? null,
            loc.starSystem,
            loc.priceSell,
            loc.scuDemand,
            loc.containerSizes,
            loc.maxContainerSize ?? null,
            loc.updatedAt ?? null,
          ]);
        }
        const compactMeta: CompactCatalogMeta[] = metaList.map((m) => [
          m.name,
          m.slug,
          m.code ?? null,
          m.kind,
          (m.isIllegal ? 1 : 0) |
            (m.isMineral ? 2 : 0) |
            (m.isRefined ? 4 : 0) |
            (m.isRaw ? 8 : 0),
        ]);

        const payload: PersistedCommodityCache = {
          fetchedAt,
          totalListings,
          meta: compactMeta,
          buyByName: persistBuy,
          sellByName: persistSell,
        };
        localStorage.setItem(COMMODITY_CACHE_KEY, JSON.stringify(payload));
      } catch {
        // Ignore storage quota errors
      }

      return index;
    } catch {
      return null;
    } finally {
      inflightFetch = null;
    }
  })();

  inflightFetch = task;
  return task;
}

/**
 * Resolves all buy locations for a given material name (trying exact match, aliases, and stripped "(Ore)" suffix).
 */
export function lookupCommodityBuyLocations(
  index: CommodityMarketIndex | null,
  materialName: string,
): CommodityBuyLocation[] {
  if (!index) return [];
  const key = normalizeKey(materialName);
  if (!key) return [];

  const exact = index.byName.get(key);
  if (exact && exact.length > 0) return exact;

  const aliases = COMMODITY_ALIASES[key] || [];
  for (const alias of aliases) {
    const hit = index.byName.get(alias);
    if (hit && hit.length > 0) return hit;
  }

  const stripped = key.replace(/\s*\((?:ore|raw)\)\s*$/i, '').trim();
  if (stripped && stripped !== key) {
    const hit = index.byName.get(stripped);
    if (hit && hit.length > 0) return hit;
  }

  return [];
}

export function commodityLocationToShopLocation(loc: CommodityBuyLocation): ShopLocation {
  const fullLocation = [loc.locationName, loc.moonName || loc.planetName]
    .filter(Boolean)
    .join(' · ');
  return {
    terminalName: loc.terminalName,
    ...(fullLocation ? { locationName: fullLocation } : {}),
    ...(loc.starSystem && loc.starSystem !== 'Unknown' ? { starSystem: loc.starSystem } : {}),
    priceBuy: loc.priceBuy,
  };
}

export interface CratePurchaseCalculation {
  requestedScu: number;
  effectiveScu: number;
  minCrate: number | null;
  /** True when requestedScu is smaller than the terminal's smallest available crate */
  adjustedForMin: boolean;
  /** True when requestedScu >= minCrate but had to round up to a valid combination of available crate sizes */
  adjustedForStep: boolean;
}

/**
 * Computes the minimum purchasable SCU at a terminal given its supported crate sizes
 * (e.g. requesting 2 SCU at a terminal with [8, 16] SCU crates requires buying 8 SCU).
 */
export function computeEffectiveCratePurchase(
  requestedScu: number,
  containerSizes?: number[],
): CratePurchaseCalculation {
  const req = Math.max(1, Math.round(requestedScu || 1));
  const validSizes = (containerSizes || [])
    .filter((n) => Number.isFinite(n) && n > 0)
    .map((n) => Math.round(n))
    .sort((a, b) => a - b);

  if (validSizes.length === 0) {
    return {
      requestedScu: req,
      effectiveScu: req,
      minCrate: null,
      adjustedForMin: false,
      adjustedForStep: false,
    };
  }

  const minCrate = validSizes[0];
  if (req < minCrate) {
    return {
      requestedScu: req,
      effectiveScu: minCrate,
      minCrate,
      adjustedForMin: true,
      adjustedForStep: false,
    };
  }

  // If 1 SCU crate is available, any integer SCU >= 1 is exact
  if (minCrate === 1) {
    return {
      requestedScu: req,
      effectiveScu: req,
      minCrate,
      adjustedForMin: false,
      adjustedForStep: false,
    };
  }

  // Find smallest achievable sum >= req using unbounded combinations of validSizes
  const maxTarget = req + minCrate;
  const reachable = new Uint8Array(maxTarget + 1);
  reachable[0] = 1;
  for (let s = 1; s <= maxTarget; s++) {
    for (let i = 0; i < validSizes.length; i++) {
      const sz = validSizes[i];
      if (sz <= s && reachable[s - sz]) {
        reachable[s] = 1;
        break;
      }
    }
  }

  let effectiveScu = Math.ceil(req / minCrate) * minCrate;
  for (let s = req; s <= maxTarget; s++) {
    if (reachable[s]) {
      effectiveScu = s;
      break;
    }
  }

  return {
    requestedScu: req,
    effectiveScu,
    minCrate,
    adjustedForMin: false,
    adjustedForStep: effectiveScu > req,
  };
}

export interface HubMaterialCoverage {
  item: MissionHaulingItem;
  location: CommodityBuyLocation;
  effectiveScu: number;
  adjustedForMin: boolean;
  adjustedForStep: boolean;
  minCrate: number | null;
  lineTotal: number;
  hasEnoughStock: boolean;
}

export interface CombinedTerminalHub {
  terminalId: number;
  terminalName: string;
  locationName?: string;
  planetName?: string;
  moonName?: string;
  starSystem: string;
  covered: HubMaterialCoverage[];
  missingNames: string[];
  totalCost: number;
  allInStock: boolean;
}

export interface OptimalRouteStop {
  terminalId: number;
  terminalName: string;
  locationName?: string;
  planetName?: string;
  moonName?: string;
  starSystem: string;
  items: HubMaterialCoverage[];
  stopCost: number;
}

export interface MultiMaterialSourcingPlan {
  /** Terminals selling at least 2 (or all when only 1 item) of the required materials, ranked by coverage then cost */
  combinedHubs: CombinedTerminalHub[];
  /** Greedy fewest-stops plan to cover every buyable material in the active system filter */
  optimalStops: OptimalRouteStop[];
  /** Total cost of the optimal multi-stop route */
  optimalTotalCost: number;
  /** Materials that have at least 1 buy location matching the current filters */
  buyableCount: number;
  /** Materials with no buy terminal matching the current filters */
  unbuyableItems: MissionHaulingItem[];
}

/**
 * Computes combined one-stop hubs and the fewest-stops multi-station route across
 * a list of required materials, respecting optional star-system and stock filters.
 */
export function computeMultiMaterialSourcingPlan(
  items: MissionHaulingItem[],
  index: CommodityMarketIndex | null,
  options?: {
    systemFilter?: string;
    inStockOnly?: boolean;
  },
): MultiMaterialSourcingPlan {
  const systemFilter =
    options?.systemFilter && options.systemFilter !== 'All' ? options.systemFilter : null;
  const inStockOnly = Boolean(options?.inStockOnly);

  const locationsByItem = new Map<MissionHaulingItem, CommodityBuyLocation[]>();
  const unbuyableItems: MissionHaulingItem[] = [];

  for (const item of items) {
    let locs = lookupCommodityBuyLocations(index, item.name);
    if (systemFilter) {
      locs = locs.filter((l) => l.starSystem.toLowerCase() === systemFilter.toLowerCase());
    }
    if (inStockOnly) {
      locs = locs.filter((l) => l.scuAvailable >= item.minAmount);
    }
    locationsByItem.set(item, locs);
    if (locs.length === 0) unbuyableItems.push(item);
  }

  const buyableItems = items.filter((it) => (locationsByItem.get(it)?.length || 0) > 0);

  const terminalMap = new Map<
    string,
    {
      loc: CommodityBuyLocation;
      covered: Map<MissionHaulingItem, HubMaterialCoverage>;
    }
  >();

  for (const item of buyableItems) {
    const locs = locationsByItem.get(item) || [];
    for (const loc of locs) {
      const tKey = `${loc.terminalId}::${loc.terminalName.toLowerCase()}`;
      let entry = terminalMap.get(tKey);
      if (!entry) {
        entry = { loc, covered: new Map() };
        terminalMap.set(tKey, entry);
      }
      if (!entry.covered.has(item)) {
        const calc =
          item.unit === 'SCU'
            ? computeEffectiveCratePurchase(item.minAmount, loc.containerSizes)
            : {
                requestedScu: item.minAmount,
                effectiveScu: item.minAmount,
                minCrate: null,
                adjustedForMin: false,
                adjustedForStep: false,
              };
        entry.covered.set(item, {
          item,
          location: loc,
          effectiveScu: calc.effectiveScu,
          adjustedForMin: calc.adjustedForMin,
          adjustedForStep: calc.adjustedForStep,
          minCrate: calc.minCrate,
          lineTotal: Math.round(loc.priceBuy * calc.effectiveScu),
          hasEnoughStock: loc.scuAvailable >= calc.effectiveScu,
        });
      }
    }
  }

  const minHubItems = items.length >= 2 ? 2 : 1;
  const combinedHubs: CombinedTerminalHub[] = [];

  for (const { loc, covered } of terminalMap.values()) {
    if (covered.size < minHubItems) continue;
    const coveredList = items
      .map((it) => covered.get(it))
      .filter((x): x is HubMaterialCoverage => Boolean(x));
    const missingNames = items.filter((it) => !covered.has(it)).map((it) => it.name);
    const totalCost = coveredList.reduce((s, c) => s + c.lineTotal, 0);
    const allInStock = coveredList.every((c) => c.hasEnoughStock);
    combinedHubs.push({
      terminalId: loc.terminalId,
      terminalName: loc.terminalName,
      locationName: loc.locationName,
      planetName: loc.planetName,
      moonName: loc.moonName,
      starSystem: loc.starSystem,
      covered: coveredList,
      missingNames,
      totalCost,
      allInStock,
    });
  }

  combinedHubs.sort((a, b) => {
    if (a.covered.length !== b.covered.length) return b.covered.length - a.covered.length;
    if (a.allInStock !== b.allInStock) return a.allInStock ? -1 : 1;
    return a.totalCost - b.totalCost;
  });

  const remaining = new Set<MissionHaulingItem>(buyableItems);
  const optimalStops: OptimalRouteStop[] = [];

  while (remaining.size > 0) {
    let bestStop: {
      loc: CommodityBuyLocation;
      items: HubMaterialCoverage[];
      inStockCount: number;
      cost: number;
    } | null = null;

    for (const { loc, covered } of terminalMap.values()) {
      const matched: HubMaterialCoverage[] = [];
      let inStockCount = 0;
      let cost = 0;
      for (const it of remaining) {
        const cov = covered.get(it);
        if (cov) {
          matched.push(cov);
          if (cov.hasEnoughStock) inStockCount++;
          cost += cov.lineTotal;
        }
      }
      if (matched.length === 0) continue;

      if (
        !bestStop ||
        matched.length > bestStop.items.length ||
        (matched.length === bestStop.items.length && inStockCount > bestStop.inStockCount) ||
        (matched.length === bestStop.items.length &&
          inStockCount === bestStop.inStockCount &&
          cost < bestStop.cost)
      ) {
        bestStop = { loc, items: matched, inStockCount, cost };
      }
    }

    if (!bestStop) break;
    for (const cov of bestStop.items) remaining.delete(cov.item);
    optimalStops.push({
      terminalId: bestStop.loc.terminalId,
      terminalName: bestStop.loc.terminalName,
      locationName: bestStop.loc.locationName,
      planetName: bestStop.loc.planetName,
      moonName: bestStop.loc.moonName,
      starSystem: bestStop.loc.starSystem,
      items: bestStop.items,
      stopCost: bestStop.cost,
    });
  }

  const optimalTotalCost = optimalStops.reduce((s, st) => s + st.stopCost, 0);

  return {
    combinedHubs,
    optimalStops,
    optimalTotalCost,
    buyableCount: buyableItems.length,
    unbuyableItems,
  };
}
