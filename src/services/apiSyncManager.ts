import type {
  ComponentCatalogByCategory,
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
  vehicles: VehiclesCatalogCacheMeta;
  compatibility: VehicleCompatibilityCacheMeta;
  components: ComponentCatalogCacheMeta;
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
    vehicles: getVehiclesCatalogCacheMeta(),
    compatibility: getVehicleCompatibilityCacheMeta(),
    components: getComponentCatalogCacheMeta(),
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
 * Clears all local/in-memory Star Citizen Wiki API caches so the next access
 * (or immediate refresh) pulls fresh data from api.star-citizen.wiki.
 */
export function clearAllLocalApiCaches(): void {
  clearVehiclesCatalogCache();
  clearVehicleCompatibilityCache();
  clearComponentCatalogCache();
  clearUpgradeCatalogCache();
  clearPartDetailCache();
}

export interface StockRefreshTarget {
  uuid?: string;
  name: string;
}

export interface StockBatchRefreshResult {
  updatedProfiles: Record<string, ShipStockProfile>;
  succeeded: number;
  failed: Array<{ name: string; error: string }>;
  detectedVersion?: string;
}

/**
 * Refreshes a list of ship stock baselines from api.star-citizen.wiki in polite batches.
 */
export async function refreshStockBaselinesBatch(
  targets: StockRefreshTarget[],
  onProgress?: (completed: number, total: number, currentName: string) => void,
): Promise<StockBatchRefreshResult> {
  // Deduplicate by uuid or lowercase name
  const uniqueMap = new Map<string, StockRefreshTarget>();
  for (const t of targets) {
    const key = t.uuid ? `uuid:${t.uuid}` : `name:${t.name.trim().toLowerCase()}`;
    if (!uniqueMap.has(key)) {
      uniqueMap.set(key, t);
    }
  }

  const list = Array.from(uniqueMap.values());
  const updatedProfiles: Record<string, ShipStockProfile> = {};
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
          const profile = target.uuid
            ? await fetchVehicleStockByUuid(target.uuid, true)
            : await findAndFetchVehicleStock(target.name);
          if (profile) {
            updatedProfiles[profile.uuid] = profile;
            succeeded++;
            if (!detectedVersion && profile.gameVersion) {
              detectedVersion = profile.gameVersion;
            }
          } else {
            failed.push({ name: target.name, error: 'Not found on Star Citizen Wiki' });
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
  updatedStockProfiles: Record<string, ShipStockProfile>;
  stockSucceeded: number;
  stockFailed: number;
  detectedVersion?: string;
}

/**
 * Runs a complete force-refresh of every Star Citizen Wiki API dataset used by FleetDock:
 * 1. Vehicles Catalog (ASOP / RSI / Search)
 * 2. Vehicle Compatibility & Ports Index (Part Finder)
 * 3. All 14 Component Categories (OCR normalization, specs, Part Finder)
 * 4. All cached Ship Stock Baselines + tracked fleet ships
 * 5. Flushes in-memory detail & UEX shop price caches
 */
export async function syncAllApiDatasets(options: {
  stockCache: Record<string, ShipStockProfile>;
  fleetShips: TrackedShip[];
  onProgress?: (progress: FullApiSyncProgress) => void;
}): Promise<FullApiSyncResult> {
  const { stockCache, fleetShips, onProgress } = options;
  const totalSteps = 4;

  // Flush transient in-memory detail/price caches immediately
  clearUpgradeCatalogCache();
  clearPartDetailCache();

  // Step 1: Vehicles Catalog
  onProgress?.({
    stepIndex: 1,
    totalSteps,
    label: 'Syncing Ships Index',
    detail: 'Fetching full vehicle catalog from api.star-citizen.wiki…',
    percent: 8,
  });
  const vehicles = await fetchAllVehiclesCatalog(true);

  // Step 2: Vehicle Compatibility & Ports Index
  onProgress?.({
    stepIndex: 2,
    totalSteps,
    label: 'Syncing Ship Ports & Compatibility',
    detail: 'Fetching hardpoints & stock ports for Part Finder…',
    percent: 28,
  });
  const compat = await fetchVehicleCompatibilityIndex(true);

  // Step 3: All 14 Component Categories
  onProgress?.({
    stepIndex: 3,
    totalSteps,
    label: 'Syncing Component Catalog',
    detail: 'Fetching all 14 component categories…',
    percent: 48,
  });
  const componentCatalog = await refreshAllComponentCategories((done, total, cat) => {
    const pct = 48 + Math.round((done / Math.max(1, total)) * 32);
    onProgress?.({
      stepIndex: 3,
      totalSteps,
      label: 'Syncing Component Catalog',
      detail: `${cat} (${done}/${total})`,
      percent: pct,
    });
  });

  // Step 4: Cached Ship Stock Baselines + any ships in current fleet
  const stockTargets: StockRefreshTarget[] = [
    ...Object.values(stockCache).map((p) => ({ uuid: p.uuid, name: p.name })),
    ...fleetShips.map((s) => ({ uuid: s.shipUuid, name: s.name })),
  ];

  onProgress?.({
    stepIndex: 4,
    totalSteps,
    label: 'Refreshing Ship Stock Baselines',
    detail: `Updating ${stockTargets.length} ship stock profiles…`,
    percent: 82,
  });

  const stockRes = await refreshStockBaselinesBatch(stockTargets, (done, total, shipName) => {
    const pct = 82 + Math.round((done / Math.max(1, total)) * 18);
    onProgress?.({
      stepIndex: 4,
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
    stockRes.detectedVersion;

  return {
    vehiclesCount: vehicles.length,
    compatCount: compat.length,
    componentsCount: compMeta.totalItems,
    componentCatalog,
    updatedStockProfiles: stockRes.updatedProfiles,
    stockSucceeded: stockRes.succeeded,
    stockFailed: stockRes.failed.length,
    detectedVersion,
  };
}
