import type {
  BlueprintDefinition,
  ComponentCatalogByCategory,
  FactionDefinition,
  MiningDataset,
  MissionDefinition,
  ShipStockProfile,
  TrackedShip,
} from '../types';
import {
  clearComponentCatalogCache,
  getComponentCatalogCacheMeta,
  refreshAllComponentCategories,
  type ComponentCatalogCacheMeta,
} from './componentCatalog';
import {
  clearLocalGameDataCache,
  fetchLiveUexPrices,
  fetchLocalManifest,
  fetchLocalMiningData,
  fetchLocalProgressionBundle,
  getCachedLocalManifest,
  getMiningCatalogCacheMeta,
  getProgressionCatalogCacheMeta,
  getUexPriceCacheMeta,
  type LocalGameDataManifest,
  type MiningCatalogCacheMeta,
  type ProgressionCatalogCacheMeta,
  type UexPriceCacheMeta,
} from './localGameData';
import {
  clearPartDetailCache,
  clearVehicleCompatibilityCache,
  fetchVehicleCompatibilityIndex,
  getPartDetailCacheSize,
  getVehicleCompatibilityCacheMeta,
  type VehicleCompatibilityCacheMeta,
} from './partFinderApi';
import {
  clearUpgradeCatalogCache,
  clearVehiclesCatalogCache,
  fetchAllVehiclesCatalog,
  fetchVehicleStockByUuid,
  findAndFetchVehicleStock,
  getUpgradeCatalogCacheSize,
  getVehiclesCatalogCacheMeta,
  type VehiclesCatalogCacheMeta,
} from './wikiApi';

export interface ApiCacheSnapshot {
  localBundle: LocalGameDataManifest | null;
  uexPrices: UexPriceCacheMeta;
  vehicles: VehiclesCatalogCacheMeta;
  compatibility: VehicleCompatibilityCacheMeta;
  components: ComponentCatalogCacheMeta;
  progression: ProgressionCatalogCacheMeta;
  mining: MiningCatalogCacheMeta;
  stockBaselines: {
    count: number;
    oldestFetchedAt: number | null;
    newestFetchedAt: number | null;
    versions: string[];
  };
  memoryCaches: {
    upgradeCatalogEntries: number;
    partDetailEntries: number;
  };
}

export function getApiCacheSnapshot(
  stockCache: Record<string, ShipStockProfile>,
): ApiCacheSnapshot {
  const profiles = Object.values(stockCache);
  let oldest: number | null = null;
  let newest: number | null = null;
  const versionSet = new Set<string>();

  for (const p of profiles) {
    const ts = Date.parse(p.fetchedAt || '');
    if (!Number.isNaN(ts) && ts > 0) {
      oldest = oldest == null ? ts : Math.min(oldest, ts);
      newest = newest == null ? ts : Math.max(newest, ts);
    }
    if (p.gameVersion) versionSet.add(p.gameVersion);
  }

  return {
    localBundle: getCachedLocalManifest(),
    uexPrices: getUexPriceCacheMeta(),
    vehicles: getVehiclesCatalogCacheMeta(),
    compatibility: getVehicleCompatibilityCacheMeta(),
    components: getComponentCatalogCacheMeta(),
    progression: getProgressionCatalogCacheMeta(),
    mining: getMiningCatalogCacheMeta(),
    stockBaselines: {
      count: profiles.length,
      oldestFetchedAt: oldest,
      newestFetchedAt: newest,
      versions: Array.from(versionSet),
    },
    memoryCaches: {
      upgradeCatalogEntries: getUpgradeCatalogCacheSize(),
      partDetailEntries: getPartDetailCacheSize(),
    },
  };
}

/**
 * Clears all local/in-memory game data, UEX price, and Wiki API caches so the next access
 * (or immediate refresh) pulls fresh data from the server bundle + live APIs.
 */
export function clearAllLocalApiCaches(): void {
  clearLocalGameDataCache();
  clearVehiclesCatalogCache();
  clearVehicleCompatibilityCache();
  clearComponentCatalogCache();
  clearUpgradeCatalogCache();
  clearPartDetailCache();
}

export interface StockRefreshTarget {
  uuid?: string;
  name: string;
  shipId?: string;
}

export interface MatchedShipUuidInfo {
  uuid: string;
  manufacturer?: string;
  role?: string;
}

export interface StockBatchRefreshResult {
  updatedProfiles: Record<string, ShipStockProfile>;
  /** Old/stale stockCache UUID keys that resolved to a different canonical UUID during refresh. */
  replacedUuids: string[];
  /** Maps TrackedShip.id -> resolved Wiki UUID & metadata so ships missing/with stale shipUuid get linked. */
  matchedShipUuids: Record<string, MatchedShipUuidInfo>;
  succeeded: number;
  failed: Array<{ name: string; error: string }>;
  detectedVersion?: string;
}

/**
 * Refreshes a list of ship stock baselines from api.star-citizen.wiki in polite batches.
 * Falls back to name search if a cached/saved UUID fails or returns empty components.
 */
export async function refreshStockBaselinesBatch(
  targets: StockRefreshTarget[],
  onProgress?: (completed: number, total: number, currentName: string) => void,
): Promise<StockBatchRefreshResult> {
  // Deduplicate by uuid or lowercase name while preserving every shipId that maps to that target
  const uniqueMap = new Map<string, { uuid?: string; name: string; shipIds: string[] }>();
  for (const t of targets) {
    const cleanName = (t.name || '').trim();
    if (!t.uuid && !cleanName) continue;
    const key = t.uuid ? `uuid:${t.uuid}` : `name:${cleanName.toLowerCase()}`;
    const existing = uniqueMap.get(key);
    if (existing) {
      if (t.shipId && !existing.shipIds.includes(t.shipId)) {
        existing.shipIds.push(t.shipId);
      }
      if (!existing.name && cleanName) existing.name = cleanName;
    } else {
      uniqueMap.set(key, {
        uuid: t.uuid,
        name: cleanName || t.uuid || '',
        shipIds: t.shipId ? [t.shipId] : [],
      });
    }
  }

  const list = Array.from(uniqueMap.values());
  const updatedProfiles: Record<string, ShipStockProfile> = {};
  const replacedUuidSet = new Set<string>();
  const matchedShipUuids: Record<string, MatchedShipUuidInfo> = {};
  const failed: Array<{ name: string; error: string }> = [];
  let succeeded = 0;
  let completed = 0;
  let detectedVersion: string | undefined;

  const BATCH_SIZE = 4;
  for (let i = 0; i < list.length; i += BATCH_SIZE) {
    const batch = list.slice(i, i + BATCH_SIZE);
    await Promise.all(
      batch.map(async (target) => {
        try {
          let profile: ShipStockProfile | null = null;
          if (target.uuid) {
            try {
              const byUuid = await fetchVehicleStockByUuid(target.uuid, true, target.name);
              if (byUuid && byUuid.stockComponents.length > 0) {
                profile = byUuid;
              }
            } catch {
              // Stale or removed UUID — fall back to name lookup below
            }
          }
          if (!profile && target.name) {
            profile = await findAndFetchVehicleStock(target.name, true);
          }

          if (profile && profile.stockComponents.length > 0) {
            updatedProfiles[profile.uuid] = profile;
            if (target.uuid && profile.uuid !== target.uuid) {
              replacedUuidSet.add(target.uuid);
            }
            for (const shipId of target.shipIds) {
              matchedShipUuids[shipId] = {
                uuid: profile.uuid,
                manufacturer: profile.manufacturer,
                role: profile.role,
              };
            }
            succeeded++;
            if (!detectedVersion && profile.gameVersion) {
              detectedVersion = profile.gameVersion;
            }
          } else {
            failed.push({
              name: target.name,
              error: profile ? 'No stock components listed on Wiki' : 'Not found on Star Citizen Wiki',
            });
          }
        } catch (err) {
          failed.push({
            name: target.name,
            error: err instanceof Error ? err.message : 'Request failed',
          });
        } finally {
          completed++;
          onProgress?.(completed, list.length, target.name);
        }
      }),
    );
  }

  return {
    updatedProfiles,
    replacedUuids: Array.from(replacedUuidSet),
    matchedShipUuids,
    succeeded,
    failed,
    detectedVersion,
  };
}

export interface FullApiSyncProgress {
  stepIndex: number;
  totalSteps: number;
  label: string;
  detail?: string;
  percent: number;
}

export interface FullApiSyncResult {
  vehiclesCount: number;
  compatCount: number;
  componentsCount: number;
  componentCatalog: ComponentCatalogByCategory;
  factionsCount: number;
  missionsCount: number;
  blueprintsCount: number;
  progressionData: {
    factions: FactionDefinition[];
    missions: MissionDefinition[];
    blueprints: BlueprintDefinition[];
  };
  miningLocationsCount: number;
  miningMaterialsCount: number;
  miningData: MiningDataset | null;
  updatedStockProfiles: Record<string, ShipStockProfile>;
  replacedStockUuids: string[];
  matchedShipUuids: Record<string, MatchedShipUuidInfo>;
  stockSucceeded: number;
  stockFailed: number;
  stockFailedNames: string[];
  detectedVersion?: string;
  manifestExtractedAt?: string;
}

/**
 * Runs a complete force-refresh of every game data & Star Citizen Wiki API dataset used by FleetDock:
 * 1. Vehicles Catalog (ASOP / RSI / Search)
 * 2. Vehicle Compatibility & Ports Index (Part Finder)
 * 3. All 14 Component Categories (OCR normalization, specs, Part Finder)
 * 4. Factions, Missions & Crafting Blueprints (read-only catalogs; never overwrites user progression)
 * 5. Live Store Prices & Terminals (UEX Corp API v2)
 * 6. All cached Ship Stock Baselines + tracked fleet ships
 */
export async function syncAllApiDatasets(options: {
  stockCache: Record<string, ShipStockProfile>;
  fleetShips: TrackedShip[];
  onProgress?: (progress: FullApiSyncProgress) => void;
}): Promise<FullApiSyncResult> {
  const { stockCache, fleetShips, onProgress } = options;
  const totalSteps = 6;

  // Flush transient in-memory detail/price caches and reload server manifest
  clearUpgradeCatalogCache();
  clearPartDetailCache();
  const manifest = await fetchLocalManifest(true);
  const usingLocal = Boolean(manifest);

  // Step 1: Vehicles Catalog
  onProgress?.({
    stepIndex: 1,
    totalSteps,
    label: 'Syncing Ships Index',
    detail: usingLocal
      ? `Loading ${manifest!.gameVersion} ships from server data bundle…`
      : 'Fetching full vehicle catalog from api.star-citizen.wiki…',
    percent: 6,
  });
  const vehicles = await fetchAllVehiclesCatalog(true);

  // Step 2: Vehicle Compatibility & Ports Index
  onProgress?.({
    stepIndex: 2,
    totalSteps,
    label: 'Syncing Ship Ports & Compatibility',
    detail: usingLocal
      ? 'Loading ship hardpoints & stock ports from server bundle…'
      : 'Fetching hardpoints & stock ports for Part Finder…',
    percent: 20,
  });
  const compat = await fetchVehicleCompatibilityIndex(true);

  // Step 3: All 14 Component Categories
  onProgress?.({
    stepIndex: 3,
    totalSteps,
    label: 'Syncing Component Catalog',
    detail: 'Loading all 14 component categories…',
    percent: 34,
  });
  const componentCatalog = await refreshAllComponentCategories((done, total, cat) => {
    const pct = 34 + Math.round((done / Math.max(1, total)) * 18);
    onProgress?.({
      stepIndex: 3,
      totalSteps,
      label: 'Syncing Component Catalog',
      detail: `${cat} (${done}/${total})`,
      percent: pct,
    });
  });

  // Step 4: Factions / Reputation, Missions, Crafting Blueprints & Mining Guide (read-only catalogs)
  onProgress?.({
    stepIndex: 4,
    totalSteps,
    label: 'Syncing Progression, Blueprints & Mining',
    detail:
      'Loading latest factions, contracts, blueprints, and mining spawn tables (preserves all user progress)…',
    percent: 56,
  });
  const [progBundle, miningData] = await Promise.all([
    fetchLocalProgressionBundle(true),
    fetchLocalMiningData(true),
  ]);

  // Step 5: Live Store Prices & Terminals (UEX Corp API v2)
  onProgress?.({
    stepIndex: 5,
    totalSteps,
    label: 'Refreshing Live Store Prices',
    detail: 'Fetching latest in-game shop prices & locations from UEX Corp API v2…',
    percent: 70,
  });
  await fetchLiveUexPrices(true).catch(() => null);

  // Step 6: Cached Ship Stock Baselines + any ships in current fleet (+ Wiki ship images)
  const stockTargets: StockRefreshTarget[] = [
    ...Object.values(stockCache).map((p) => ({ uuid: p.uuid, name: p.name })),
    ...fleetShips.map((s) => ({ uuid: s.shipUuid, name: s.name, shipId: s.id })),
  ];

  onProgress?.({
    stepIndex: 6,
    totalSteps,
    label: 'Refreshing Ship Stock Baselines',
    detail: `Updating ${stockTargets.length} ship stock profiles…`,
    percent: 82,
  });

  const stockRes = await refreshStockBaselinesBatch(stockTargets, (done, total, shipName) => {
    const pct = 82 + Math.round((done / Math.max(1, total)) * 18);
    onProgress?.({
      stepIndex: 6,
      totalSteps,
      label: 'Refreshing Ship Stock Baselines',
      detail: `${shipName} (${done}/${total})`,
      percent: pct,
    });
  });

  const vehiclesMeta = getVehiclesCatalogCacheMeta();
  const compatMeta = getVehicleCompatibilityCacheMeta();
  const compMeta = getComponentCatalogCacheMeta();
  const detectedVersion =
    vehiclesMeta.gameVersion ||
    compatMeta.gameVersion ||
    compMeta.gameVersion ||
    progBundle.gameVersion ||
    stockRes.detectedVersion;

  return {
    vehiclesCount: vehicles.length,
    compatCount: compat.length,
    componentsCount: compMeta.totalItems,
    componentCatalog,
    factionsCount: progBundle.factions.length,
    missionsCount: progBundle.missions.length,
    blueprintsCount: progBundle.blueprints.length,
    progressionData: {
      factions: progBundle.factions,
      missions: progBundle.missions,
      blueprints: progBundle.blueprints,
    },
    miningLocationsCount: miningData?.locations.length || 0,
    miningMaterialsCount: miningData?.materials.length || 0,
    miningData,
    updatedStockProfiles: stockRes.updatedProfiles,
    replacedStockUuids: stockRes.replacedUuids,
    matchedShipUuids: stockRes.matchedShipUuids,
    stockSucceeded: stockRes.succeeded,
    stockFailed: stockRes.failed.length,
    stockFailedNames: stockRes.failed.map((f) => f.name),
    detectedVersion,
    manifestExtractedAt: manifest?.extractedAt,
  };
}
