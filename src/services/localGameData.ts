import type {
  BlueprintDefinition,
  CatalogItem,
  ComponentCategory,
  FactionDefinition,
  MiningDataset,
  MissionDefinition,
  ShipStockProfile,
  ShopLocation,
  VehicleCompatibilityEntry,
} from '../types';
import { getActiveWikiVersion } from './apiConfig';

export interface LocalGameDataManifest {
  schemaVersion: number;
  source: string;
  extractor: string;
  gameVersion: string;
  buildVersion: string;
  branch: string;
  channel: string;
  buildDate?: string;
  extractedAt: string;
  uexSyncedAt?: string | null;
  counts: {
    vehicles: number;
    vehiclesWithStock: number;
    components: number;
    componentsWithUexPrices: number;
    craftableComponents: number;
    byCategory: Partial<Record<ComponentCategory, number>>;
    factions?: number;
    missions?: number;
    blueprints?: number;
    blueprintsWithMissions?: number;
    miningLocations?: number;
    miningMaterials?: number;
  };
}

export interface LocalVehicleSummary {
  uuid: string;
  name: string;
  displayName: string;
  className: string;
  manufacturer: string;
  manufacturerCode: string;
  role: string;
}

export interface LocalCatalogItem extends CatalogItem {
  description?: string;
}

export interface LiveUexPriceIndex {
  byUuid: Map<string, ShopLocation[]>;
  byName: Map<string, ShopLocation[]>;
  fetchedAt: number;
  totalRows: number;
  uniqueItems: number;
}

export interface UexPriceCacheMeta {
  fetchedAt: number | null;
  uniqueItems: number;
  totalRows: number;
  isExpired: boolean;
}

export interface ProgressionCatalogCacheMeta {
  factionsCount: number;
  missionsCount: number;
  blueprintsCount: number;
  blueprintsWithMissions: number;
  fetchedAt: number | null;
  gameVersion?: string;
  extractedAt?: string;
  loadedInMemory: boolean;
}

export interface MiningCatalogCacheMeta {
  locationsCount: number;
  materialsCount: number;
  fetchedAt: number | null;
  gameVersion?: string;
  extractedAt?: string;
  loadedInMemory: boolean;
}

const UEX_API_BASE = 'https://api.uexcorp.uk/2.0';
const UEX_STORAGE_KEY = 'hangar_ledger_uex_prices_v1';
const UEX_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours
const APPLIED_LOCAL_BUNDLE_KEY = 'hangar_ledger_local_bundle_sig_v1';
const PROGRESSION_CATALOG_META_KEY = 'hangar_ledger_progression_catalog_meta_v1';
const MINING_CATALOG_META_KEY = 'hangar_ledger_mining_catalog_meta_v1';

// In-memory caches for server-hosted JSON datasets
let cachedManifest: LocalGameDataManifest | null = null;
let inflightManifest: Promise<LocalGameDataManifest | null> | null = null;
const manifestListeners = new Set<(manifest: LocalGameDataManifest | null) => void>();

export function subscribeToLocalManifest(
  listener: (manifest: LocalGameDataManifest | null) => void,
): () => void {
  manifestListeners.add(listener);
  return () => {
    manifestListeners.delete(listener);
  };
}

function notifyManifestListeners(manifest: LocalGameDataManifest | null): void {
  for (const listener of manifestListeners) {
    try {
      listener(manifest);
    } catch {
      // Ignore subscriber errors
    }
  }
}

let cachedVehicles: LocalVehicleSummary[] | null = null;
let inflightVehicles: Promise<LocalVehicleSummary[] | null> | null = null;

let cachedCompatibility: VehicleCompatibilityEntry[] | null = null;
let inflightCompatibility: Promise<VehicleCompatibilityEntry[] | null> | null = null;

let cachedStockProfiles: Record<string, ShipStockProfile> | null = null;
let inflightStockProfiles: Promise<Record<string, ShipStockProfile> | null> | null = null;

let cachedComponents: LocalCatalogItem[] | null = null;
let inflightComponents: Promise<LocalCatalogItem[] | null> | null = null;

let cachedFactions: FactionDefinition[] | null = null;
let inflightFactions: Promise<FactionDefinition[] | null> | null = null;

let cachedMissions: MissionDefinition[] | null = null;
let inflightMissions: Promise<MissionDefinition[] | null> | null = null;

let cachedBlueprints: BlueprintDefinition[] | null = null;
let inflightBlueprints: Promise<BlueprintDefinition[] | null> | null = null;

let cachedMiningData: MiningDataset | null = null;
let inflightMiningData: Promise<MiningDataset | null> | null = null;

// Live UEX prices cache
let memoryUexIndex: LiveUexPriceIndex | null = null;
let inflightUexFetch: Promise<LiveUexPriceIndex | null> | null = null;

function resolveServerDataUrl(filename: string, cacheBust?: string): string {
  const rawBase = import.meta.env.BASE_URL || '/';
  let normalizedBase: string;
  if (rawBase.startsWith('/') || /^https?:\/\//i.test(rawBase)) {
    normalizedBase = rawBase.endsWith('/') ? rawBase : `${rawBase}/`;
  } else if (typeof window !== 'undefined' && window.location.hostname.endsWith('.github.io')) {
    const firstSeg = window.location.pathname.split('/').filter(Boolean)[0];
    normalizedBase = firstSeg ? `/${firstSeg}/` : '/';
  } else {
    normalizedBase = '/';
  }
  const url = `${normalizedBase}data/${filename}`;
  return cacheBust ? `${url}?v=${encodeURIComponent(cacheBust)}` : url;
}

/**
 * Returns whether local server-hosted Data.p4k JSON datasets should be used.
 * Uses local server JSON by default (Auto) or whenever the pinned version matches
 * the server bundle's gameVersion. Returns false only if an admin explicitly pinned
 * a different historical Wiki API patch version.
 */
export function shouldUseLocalGameData(manifest?: LocalGameDataManifest | null): boolean {
  const pinned = getActiveWikiVersion();
  if (!pinned) return true;
  const activeManifest = manifest ?? cachedManifest;
  if (activeManifest && activeManifest.gameVersion === pinned) return true;
  return false;
}

export function getCachedLocalManifest(): LocalGameDataManifest | null {
  return cachedManifest;
}

export function getAppliedLocalBundleSig(): string | null {
  try {
    return localStorage.getItem(APPLIED_LOCAL_BUNDLE_KEY);
  } catch {
    return null;
  }
}

export function setAppliedLocalBundleSig(sig: string): void {
  try {
    localStorage.setItem(APPLIED_LOCAL_BUNDLE_KEY, sig);
  } catch {
    // ignore
  }
}

export function getManifestSignature(m: LocalGameDataManifest): string {
  return `${m.gameVersion}@${m.extractedAt}`;
}

export async function fetchLocalManifest(forceRefresh = false): Promise<LocalGameDataManifest | null> {
  if (!forceRefresh && cachedManifest) return cachedManifest;
  if (!forceRefresh && inflightManifest) return inflightManifest;

  const task = (async () => {
    try {
      const res = await fetch(resolveServerDataUrl('manifest.json'), {
        cache: 'no-store',
      });
      if (!res.ok) return null;
      const json = (await res.json()) as LocalGameDataManifest;
      if (!json || typeof json.gameVersion !== 'string') return null;
      cachedManifest = json;
      notifyManifestListeners(json);
      return json;
    } catch {
      return null;
    } finally {
      inflightManifest = null;
    }
  })();

  inflightManifest = task;
  return task;
}

async function fetchServerJson<T>(
  filename: string,
  forceRefresh = false,
  ignorePinnedVersion = false,
): Promise<T | null> {
  try {
    const manifest = await fetchLocalManifest(forceRefresh);
    if (!manifest) return null;
    if (!ignorePinnedVersion && !shouldUseLocalGameData(manifest)) return null;
    const bust = forceRefresh ? `${manifest.extractedAt}-${Date.now()}` : manifest.extractedAt;
    const res = await fetch(resolveServerDataUrl(filename, bust), {
      cache: forceRefresh ? 'no-store' : 'default',
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

export async function fetchLocalVehicles(forceRefresh = false): Promise<LocalVehicleSummary[] | null> {
  if (!shouldUseLocalGameData()) return null;
  if (!forceRefresh && cachedVehicles) return cachedVehicles;
  if (!forceRefresh && inflightVehicles) return inflightVehicles;

  const task = (async () => {
    const data = await fetchServerJson<LocalVehicleSummary[]>('vehicles.json', forceRefresh);
    if (Array.isArray(data) && data.length > 0) {
      cachedVehicles = data;
      return data;
    }
    return null;
  })().finally(() => {
    inflightVehicles = null;
  });

  inflightVehicles = task;
  return task;
}

export async function fetchLocalCompatibility(
  forceRefresh = false,
): Promise<VehicleCompatibilityEntry[] | null> {
  if (!shouldUseLocalGameData()) return null;
  if (!forceRefresh && cachedCompatibility) return cachedCompatibility;
  if (!forceRefresh && inflightCompatibility) return inflightCompatibility;

  const task = (async () => {
    const data = await fetchServerJson<VehicleCompatibilityEntry[]>(
      'compatibility.json',
      forceRefresh,
    );
    if (Array.isArray(data) && data.length > 0) {
      cachedCompatibility = data;
      return data;
    }
    return null;
  })().finally(() => {
    inflightCompatibility = null;
  });

  inflightCompatibility = task;
  return task;
}

export async function fetchLocalStockProfiles(
  forceRefresh = false,
): Promise<Record<string, ShipStockProfile> | null> {
  if (!shouldUseLocalGameData()) return null;
  if (!forceRefresh && cachedStockProfiles) return cachedStockProfiles;
  if (!forceRefresh && inflightStockProfiles) return inflightStockProfiles;

  const task = (async () => {
    const data = await fetchServerJson<Record<string, ShipStockProfile>>(
      'stock-profiles.json',
      forceRefresh,
    );
    if (data && typeof data === 'object' && Object.keys(data).length > 0) {
      cachedStockProfiles = data;
      return data;
    }
    return null;
  })().finally(() => {
    inflightStockProfiles = null;
  });

  inflightStockProfiles = task;
  return task;
}

export async function fetchLocalComponents(
  forceRefresh = false,
): Promise<LocalCatalogItem[] | null> {
  if (!shouldUseLocalGameData()) return null;
  if (!forceRefresh && cachedComponents) return cachedComponents;
  if (!forceRefresh && inflightComponents) return inflightComponents;

  const task = (async () => {
    const data = await fetchServerJson<LocalCatalogItem[]>('components.json', forceRefresh);
    if (Array.isArray(data) && data.length > 0) {
      cachedComponents = data;
      return data;
    }
    return null;
  })().finally(() => {
    inflightComponents = null;
  });

  inflightComponents = task;
  return task;
}

interface PersistedProgressionCatalogMeta {
  factionsCount: number;
  missionsCount: number;
  blueprintsCount: number;
  blueprintsWithMissions: number;
  fetchedAt: number;
  gameVersion?: string;
  extractedAt?: string;
}

function readPersistedProgressionCatalogMeta(): PersistedProgressionCatalogMeta | null {
  try {
    const raw = localStorage.getItem(PROGRESSION_CATALOG_META_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PersistedProgressionCatalogMeta>;
    if (!parsed || typeof parsed.fetchedAt !== 'number') return null;
    return {
      factionsCount: typeof parsed.factionsCount === 'number' ? parsed.factionsCount : 0,
      missionsCount: typeof parsed.missionsCount === 'number' ? parsed.missionsCount : 0,
      blueprintsCount: typeof parsed.blueprintsCount === 'number' ? parsed.blueprintsCount : 0,
      blueprintsWithMissions:
        typeof parsed.blueprintsWithMissions === 'number' ? parsed.blueprintsWithMissions : 0,
      fetchedAt: parsed.fetchedAt,
      gameVersion: typeof parsed.gameVersion === 'string' ? parsed.gameVersion : undefined,
      extractedAt: typeof parsed.extractedAt === 'string' ? parsed.extractedAt : undefined,
    };
  } catch {
    return null;
  }
}

function persistProgressionCatalogMeta(partial: Partial<PersistedProgressionCatalogMeta>): void {
  try {
    const prev = readPersistedProgressionCatalogMeta();
    const manifest = cachedManifest;
    const next: PersistedProgressionCatalogMeta = {
      factionsCount: partial.factionsCount ?? cachedFactions?.length ?? prev?.factionsCount ?? 0,
      missionsCount: partial.missionsCount ?? cachedMissions?.length ?? prev?.missionsCount ?? 0,
      blueprintsCount:
        partial.blueprintsCount ?? cachedBlueprints?.length ?? prev?.blueprintsCount ?? 0,
      blueprintsWithMissions:
        partial.blueprintsWithMissions ??
        (cachedBlueprints
          ? cachedBlueprints.filter((b) => b.missionSources.length > 0).length
          : prev?.blueprintsWithMissions ?? 0),
      fetchedAt: partial.fetchedAt ?? Date.now(),
      gameVersion: partial.gameVersion ?? manifest?.gameVersion ?? prev?.gameVersion,
      extractedAt: partial.extractedAt ?? manifest?.extractedAt ?? prev?.extractedAt,
    };
    localStorage.setItem(PROGRESSION_CATALOG_META_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota errors
  }
}

export function getProgressionCatalogCacheMeta(): ProgressionCatalogCacheMeta {
  const persisted = readPersistedProgressionCatalogMeta();
  const loadedInMemory = Boolean(cachedFactions || cachedMissions || cachedBlueprints);
  const factionsCount = cachedFactions?.length ?? persisted?.factionsCount ?? 0;
  const missionsCount = cachedMissions?.length ?? persisted?.missionsCount ?? 0;
  const blueprintsCount = cachedBlueprints?.length ?? persisted?.blueprintsCount ?? 0;
  const blueprintsWithMissions = cachedBlueprints
    ? cachedBlueprints.filter((b) => b.missionSources.length > 0).length
    : persisted?.blueprintsWithMissions ?? 0;

  return {
    factionsCount,
    missionsCount,
    blueprintsCount,
    blueprintsWithMissions,
    fetchedAt: persisted?.fetchedAt ?? null,
    gameVersion: persisted?.gameVersion,
    extractedAt: persisted?.extractedAt,
    loadedInMemory,
  };
}

export function clearProgressionCatalogCache(): void {
  cachedFactions = null;
  cachedMissions = null;
  cachedBlueprints = null;
  try {
    localStorage.removeItem(PROGRESSION_CATALOG_META_KEY);
  } catch {
    // ignore
  }
}

interface PersistedMiningCatalogMeta {
  locationsCount: number;
  materialsCount: number;
  fetchedAt: number;
  gameVersion?: string;
  extractedAt?: string;
}

function readPersistedMiningCatalogMeta(): PersistedMiningCatalogMeta | null {
  try {
    const raw = localStorage.getItem(MINING_CATALOG_META_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PersistedMiningCatalogMeta>;
    if (!parsed || typeof parsed.fetchedAt !== 'number') return null;
    return {
      locationsCount: typeof parsed.locationsCount === 'number' ? parsed.locationsCount : 0,
      materialsCount: typeof parsed.materialsCount === 'number' ? parsed.materialsCount : 0,
      fetchedAt: parsed.fetchedAt,
      gameVersion: typeof parsed.gameVersion === 'string' ? parsed.gameVersion : undefined,
      extractedAt: typeof parsed.extractedAt === 'string' ? parsed.extractedAt : undefined,
    };
  } catch {
    return null;
  }
}

function persistMiningCatalogMeta(partial: Partial<PersistedMiningCatalogMeta>): void {
  try {
    const prev = readPersistedMiningCatalogMeta();
    const manifest = cachedManifest;
    const next: PersistedMiningCatalogMeta = {
      locationsCount:
        partial.locationsCount ?? cachedMiningData?.locations.length ?? prev?.locationsCount ?? 0,
      materialsCount:
        partial.materialsCount ?? cachedMiningData?.materials.length ?? prev?.materialsCount ?? 0,
      fetchedAt: partial.fetchedAt ?? Date.now(),
      gameVersion: partial.gameVersion ?? manifest?.gameVersion ?? prev?.gameVersion,
      extractedAt: partial.extractedAt ?? manifest?.extractedAt ?? prev?.extractedAt,
    };
    localStorage.setItem(MINING_CATALOG_META_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota errors
  }
}

export function getMiningCatalogCacheMeta(): MiningCatalogCacheMeta {
  const persisted = readPersistedMiningCatalogMeta();
  return {
    locationsCount: cachedMiningData?.locations.length ?? persisted?.locationsCount ?? 0,
    materialsCount: cachedMiningData?.materials.length ?? persisted?.materialsCount ?? 0,
    fetchedAt: persisted?.fetchedAt ?? null,
    gameVersion: persisted?.gameVersion,
    extractedAt: persisted?.extractedAt,
    loadedInMemory: Boolean(cachedMiningData),
  };
}

export function clearMiningCatalogCache(): void {
  cachedMiningData = null;
  try {
    localStorage.removeItem(MINING_CATALOG_META_KEY);
  } catch {
    // ignore
  }
}

export async function fetchLocalFactions(
  forceRefresh = false,
): Promise<FactionDefinition[] | null> {
  if (!forceRefresh && cachedFactions) return cachedFactions;
  if (!forceRefresh && inflightFactions) return inflightFactions;

  const task = (async () => {
    const data = await fetchServerJson<FactionDefinition[]>('factions.json', forceRefresh, true);
    if (Array.isArray(data) && data.length > 0) {
      cachedFactions = data;
      persistProgressionCatalogMeta({ factionsCount: data.length, fetchedAt: Date.now() });
      return data;
    }
    return null;
  })().finally(() => {
    inflightFactions = null;
  });

  inflightFactions = task;
  return task;
}

export async function fetchLocalMissions(
  forceRefresh = false,
): Promise<MissionDefinition[] | null> {
  if (!forceRefresh && cachedMissions) return cachedMissions;
  if (!forceRefresh && inflightMissions) return inflightMissions;

  const task = (async () => {
    const data = await fetchServerJson<MissionDefinition[]>('missions.json', forceRefresh, true);
    if (Array.isArray(data) && data.length > 0) {
      cachedMissions = data;
      persistProgressionCatalogMeta({ missionsCount: data.length, fetchedAt: Date.now() });
      return data;
    }
    return null;
  })().finally(() => {
    inflightMissions = null;
  });

  inflightMissions = task;
  return task;
}

export async function fetchLocalBlueprints(
  forceRefresh = false,
): Promise<BlueprintDefinition[] | null> {
  if (!forceRefresh && cachedBlueprints) return cachedBlueprints;
  if (!forceRefresh && inflightBlueprints) return inflightBlueprints;

  const task = (async () => {
    const data = await fetchServerJson<BlueprintDefinition[]>(
      'blueprints.json',
      forceRefresh,
      true,
    );
    if (Array.isArray(data) && data.length > 0) {
      cachedBlueprints = data;
      persistProgressionCatalogMeta({
        blueprintsCount: data.length,
        blueprintsWithMissions: data.filter((b) => b.missionSources.length > 0).length,
        fetchedAt: Date.now(),
      });
      return data;
    }
    return null;
  })().finally(() => {
    inflightBlueprints = null;
  });

  inflightBlueprints = task;
  return task;
}

export async function fetchLocalMiningData(
  forceRefresh = false,
): Promise<MiningDataset | null> {
  if (!forceRefresh && cachedMiningData) return cachedMiningData;
  if (!forceRefresh && inflightMiningData) return inflightMiningData;

  const task = (async () => {
    const manifest = forceRefresh ? await fetchLocalManifest(true) : cachedManifest;
    const data = await fetchServerJson<MiningDataset>('mining.json', forceRefresh, true);
    if (data && Array.isArray(data.locations) && Array.isArray(data.materials)) {
      cachedMiningData = data;
      persistMiningCatalogMeta({
        locationsCount: data.locations.length,
        materialsCount: data.materials.length,
        fetchedAt: Date.now(),
        gameVersion: manifest?.gameVersion ?? cachedManifest?.gameVersion,
        extractedAt: manifest?.extractedAt ?? cachedManifest?.extractedAt,
      });
      return data;
    }
    return null;
  })().finally(() => {
    inflightMiningData = null;
  });

  inflightMiningData = task;
  return task;
}

export interface LocalProgressionBundleResult {
  factions: FactionDefinition[];
  missions: MissionDefinition[];
  blueprints: BlueprintDefinition[];
  blueprintsWithMissions: number;
  gameVersion?: string;
  extractedAt?: string;
}

/**
 * Loads (or force-refreshes) all progression reference catalogs (factions/reputation,
 * missions, and crafting blueprints) from the server Data.p4k JSON bundle.
 * Strictly read-only reference data — never modifies or overwrites any user progression state.
 */
export async function fetchLocalProgressionBundle(
  forceRefresh = false,
): Promise<LocalProgressionBundleResult> {
  const manifest = await fetchLocalManifest(forceRefresh);
  const [factions, missions, blueprints] = await Promise.all([
    fetchLocalFactions(forceRefresh),
    fetchLocalMissions(forceRefresh),
    fetchLocalBlueprints(forceRefresh),
  ]);
  const safeFactions = factions || [];
  const safeMissions = missions || [];
  const safeBlueprints = blueprints || [];
  const blueprintsWithMissions = safeBlueprints.filter((b) => b.missionSources.length > 0).length;

  if (safeFactions.length > 0 || safeMissions.length > 0 || safeBlueprints.length > 0) {
    persistProgressionCatalogMeta({
      factionsCount: safeFactions.length,
      missionsCount: safeMissions.length,
      blueprintsCount: safeBlueprints.length,
      blueprintsWithMissions,
      fetchedAt: Date.now(),
      gameVersion: manifest?.gameVersion,
      extractedAt: manifest?.extractedAt,
    });
  }

  return {
    factions: safeFactions,
    missions: safeMissions,
    blueprints: safeBlueprints,
    blueprintsWithMissions,
    gameVersion: manifest?.gameVersion,
    extractedAt: manifest?.extractedAt,
  };
}

export function clearLocalGameDataCache(): void {
  cachedManifest = null;
  cachedVehicles = null;
  cachedCompatibility = null;
  cachedStockProfiles = null;
  cachedComponents = null;
  clearProgressionCatalogCache();
  clearMiningCatalogCache();
  clearUexPriceCache();
}

// ============================================================================
// Live Store Prices & Locations (UEX Corp API v2 — not present in Data.p4k)
// ============================================================================

interface RawUexPriceRow {
  id_terminal?: number;
  price_buy?: number;
  item_name?: string;
  item_uuid?: string;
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
  star_system_name?: string | null;
}

// Compact tuple persisted in localStorage to stay well below quota
type CompactShopTuple = [
  terminalName: string,
  locationName: string | null,
  starSystem: string | null,
  priceBuy: number,
];

interface PersistedUexCache {
  fetchedAt: number;
  totalRows: number;
  byUuid: Record<string, CompactShopTuple[]>;
  byName: Record<string, CompactShopTuple[]>;
}

function hydrateUexFromStorage(): LiveUexPriceIndex | null {
  if (memoryUexIndex) return memoryUexIndex;
  try {
    const raw = localStorage.getItem(UEX_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PersistedUexCache;
    if (!parsed || typeof parsed.fetchedAt !== 'number') return null;
    if (Date.now() - parsed.fetchedAt >= UEX_TTL_MS) return null;

    const toShops = (tuples: CompactShopTuple[]): ShopLocation[] =>
      tuples.map(([terminalName, locationName, starSystem, priceBuy]) => ({
        terminalName,
        ...(locationName ? { locationName } : {}),
        ...(starSystem ? { starSystem } : {}),
        priceBuy,
      }));

    const byUuid = new Map<string, ShopLocation[]>();
    for (const [k, v] of Object.entries(parsed.byUuid || {})) {
      byUuid.set(k, toShops(v));
    }
    const byName = new Map<string, ShopLocation[]>();
    for (const [k, v] of Object.entries(parsed.byName || {})) {
      byName.set(k, toShops(v));
    }

    memoryUexIndex = {
      byUuid,
      byName,
      fetchedAt: parsed.fetchedAt,
      totalRows: parsed.totalRows || 0,
      uniqueItems: byUuid.size,
    };
    return memoryUexIndex;
  } catch {
    return null;
  }
}

export function getUexPriceCacheMeta(): UexPriceCacheMeta {
  const existing = hydrateUexFromStorage();
  if (!existing) {
    return { fetchedAt: null, uniqueItems: 0, totalRows: 0, isExpired: true };
  }
  return {
    fetchedAt: existing.fetchedAt,
    uniqueItems: existing.uniqueItems,
    totalRows: existing.totalRows,
    isExpired: Date.now() - existing.fetchedAt >= UEX_TTL_MS,
  };
}

export function clearUexPriceCache(): void {
  memoryUexIndex = null;
  try {
    localStorage.removeItem(UEX_STORAGE_KEY);
  } catch {
    // ignore
  }
}

/**
 * Fetches live in-game shop prices & terminal locations directly from UEX Corp API v2
 * (since CIG stores shop inventories & pricing server-side, outside Data.p4k).
 * Filters persisted entries to ship component UUIDs/names when local components are known
 * to keep localStorage tiny and fast.
 */
export async function fetchLiveUexPrices(
  forceRefresh = false,
): Promise<LiveUexPriceIndex | null> {
  if (!forceRefresh) {
    const cached = hydrateUexFromStorage();
    if (cached) return cached;
  }
  if (!forceRefresh && inflightUexFetch) return inflightUexFetch;

  const task = (async (): Promise<LiveUexPriceIndex | null> => {
    try {
      const fetchInit: RequestInit | undefined = forceRefresh ? { cache: 'no-store' } : undefined;
      const [pricesRes, terminalsRes, localItems] = await Promise.all([
        fetch(`${UEX_API_BASE}/items_prices_all`, fetchInit),
        fetch(`${UEX_API_BASE}/terminals`, fetchInit),
        fetchLocalComponents(false).catch(() => null),
      ]);

      if (!pricesRes.ok) return null;
      const pricesJson = (await pricesRes.json()) as { data?: RawUexPriceRow[] };
      const terminalsJson = terminalsRes.ok
        ? ((await terminalsRes.json()) as { data?: RawUexTerminalRow[] })
        : { data: [] };

      const pricesRows = Array.isArray(pricesJson?.data) ? pricesJson.data : [];
      const terminalRows = Array.isArray(terminalsJson?.data) ? terminalsJson.data : [];

      const terminalById = new Map<number, RawUexTerminalRow>();
      for (const t of terminalRows) {
        if (t && t.id != null) terminalById.set(Number(t.id), t);
      }

      // Build allow-list from local ship components so localStorage only keeps ship-component prices
      const knownUuids = new Set<string>();
      const knownNames = new Set<string>();
      if (localItems) {
        for (const it of localItems) {
          if (it.uuid) knownUuids.add(it.uuid.toLowerCase());
          if (it.name) knownNames.add(it.name.toLowerCase());
        }
      }

      const byUuid = new Map<string, ShopLocation[]>();
      const byName = new Map<string, ShopLocation[]>();

      for (const row of pricesRows) {
        const price = Number(row.price_buy || 0);
        if (!Number.isFinite(price) || price <= 0) continue;

        const uuid =
          typeof row.item_uuid === 'string' && row.item_uuid.trim()
            ? row.item_uuid.trim().toLowerCase()
            : null;
        const nameKey =
          typeof row.item_name === 'string' && row.item_name.trim()
            ? row.item_name.trim().toLowerCase()
            : null;

        if (!uuid && !nameKey) continue;

        const term = row.id_terminal != null ? terminalById.get(Number(row.id_terminal)) : undefined;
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

        const shop: ShopLocation = {
          terminalName,
          ...(locationName ? { locationName } : {}),
          ...(starSystem ? { starSystem } : {}),
          priceBuy: Math.round(price),
        };

        if (uuid) {
          let list = byUuid.get(uuid);
          if (!list) {
            list = [];
            byUuid.set(uuid, list);
          }
          list.push(shop);
        }
        if (nameKey) {
          let list = byName.get(nameKey);
          if (!list) {
            list = [];
            byName.set(nameKey, list);
          }
          list.push(shop);
        }
      }

      const dedupeSort = (shops: ShopLocation[]): ShopLocation[] => {
        const seen = new Set<string>();
        const out: ShopLocation[] = [];
        for (const s of shops) {
          const k = `${s.terminalName.toLowerCase()}::${s.priceBuy}`;
          if (seen.has(k)) continue;
          seen.add(k);
          out.push(s);
        }
        out.sort((a, b) => a.priceBuy - b.priceBuy);
        return out;
      };

      for (const [k, v] of byUuid) byUuid.set(k, dedupeSort(v));
      for (const [k, v] of byName) byName.set(k, dedupeSort(v));

      const fetchedAt = Date.now();
      const index: LiveUexPriceIndex = {
        byUuid,
        byName,
        fetchedAt,
        totalRows: pricesRows.length,
        uniqueItems: byUuid.size,
      };
      memoryUexIndex = index;

      // Persist compactly (filtered to known ship components when available so storage stays ~200 KB)
      try {
        const toTuples = (shops: ShopLocation[]): CompactShopTuple[] =>
          shops.map((s) => [s.terminalName, s.locationName ?? null, s.starSystem ?? null, s.priceBuy]);

        const persistByUuid: Record<string, CompactShopTuple[]> = {};
        const persistByName: Record<string, CompactShopTuple[]> = {};
        const filterEnabled = knownUuids.size > 0;

        for (const [k, v] of byUuid) {
          if (!filterEnabled || knownUuids.has(k)) {
            persistByUuid[k] = toTuples(v);
          }
        }
        for (const [k, v] of byName) {
          if (!filterEnabled || knownNames.has(k)) {
            persistByName[k] = toTuples(v);
          }
        }

        const payload: PersistedUexCache = {
          fetchedAt,
          totalRows: pricesRows.length,
          byUuid: persistByUuid,
          byName: persistByName,
        };
        localStorage.setItem(UEX_STORAGE_KEY, JSON.stringify(payload));
      } catch {
        // Ignore storage quota errors — memory cache still active
      }

      return index;
    } catch {
      return null;
    } finally {
      inflightUexFetch = null;
    }
  })();

  inflightUexFetch = task;
  return task;
}

/**
 * Overlays live UEX Corp shop prices & locations onto a local Data.p4k component item,
 * falling back to the baked-in UEX snapshot in `public/data/components.json` when offline.
 */
export function applyLiveUexShops<T extends { uuid?: string; name: string; shops: ShopLocation[]; lowestPrice?: number }>(
  item: T,
  uexIndex: LiveUexPriceIndex | null,
): T {
  if (!uexIndex) return item;
  const liveShops =
    (item.uuid ? uexIndex.byUuid.get(item.uuid.toLowerCase()) : undefined) ||
    uexIndex.byName.get(item.name.toLowerCase());
  if (!liveShops || liveShops.length === 0) return item;
  return {
    ...item,
    shops: liveShops,
    lowestPrice: liveShops[0].priceBuy,
  };
}
