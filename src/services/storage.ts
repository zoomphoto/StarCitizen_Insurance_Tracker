import { SEED_SHIPS, SEED_STOCK_PROFILES } from '../data/seedData';
import type { ShipStockProfile, ShoppingListItem, TrackedShip } from '../types';
import { ensureShipSlugs } from './slugs';

const SHIPS_STORAGE_KEY = 'hangar_ledger_ships_v1';
const STOCK_CACHE_KEY = 'hangar_ledger_stock_cache_v1';
const SHOPPING_LIST_KEY = 'hangar_ledger_shopping_v1';
const RSI_META_KEY = 'hangar_ledger_rsi_meta_v1';

export interface StoredRsiMeta {
  handle?: string;
  displayName?: string;
  lastSyncedAt?: string;
  pledgeCount?: number;
}

/**
 * Clean storage abstraction so swapping from LocalStorage to Supabase / Postgres later
 * requires replacing only this adapter.
 */
export interface HangarDataSnapshot {
  version: number;
  exportedAt: string;
  ships: TrackedShip[];
  stockCache: Record<string, ShipStockProfile>;
  shoppingList?: ShoppingListItem[];
}

export function loadShips(): TrackedShip[] {
  try {
    const raw = localStorage.getItem(SHIPS_STORAGE_KEY);
    if (!raw) {
      const seeded = ensureShipSlugs(SEED_SHIPS);
      localStorage.setItem(SHIPS_STORAGE_KEY, JSON.stringify(seeded));
      return seeded;
    }
    const parsed = JSON.parse(raw);
    return ensureShipSlugs(Array.isArray(parsed) ? parsed : SEED_SHIPS);
  } catch {
    return ensureShipSlugs(SEED_SHIPS);
  }
}

// Disposable rebuildable caches that can be evicted if localStorage nears its 5MB quota
const EVICTABLE_CACHE_KEYS = [
  'hangar_ledger_vehicle_compat_v1',
  'hangar_ledger_vehicle_compat_v2',
  'hangar_ledger_component_catalog_v2',
];

export function saveShips(ships: TrackedShip[]): void {
  // Never keep huge inline base64 previews in localStorage when a cloud screenshotUrl exists
  const compact = ships.map((s) =>
    s.screenshotUrl && s.screenshotDataUrl ? { ...s, screenshotDataUrl: undefined } : s,
  );
  try {
    localStorage.setItem(SHIPS_STORAGE_KEY, JSON.stringify(compact));
  } catch (err) {
    console.warn('Storage quota warning, retrying without large screenshot previews:', err);
    const trimmed = compact.map((s) => ({ ...s, screenshotDataUrl: undefined }));
    try {
      localStorage.setItem(SHIPS_STORAGE_KEY, JSON.stringify(trimmed));
    } catch {
      // Last resort: evict large disposable API caches and retry
      for (const key of EVICTABLE_CACHE_KEYS) {
        try {
          localStorage.removeItem(key);
        } catch {
          // ignore
        }
      }
      try {
        localStorage.setItem(SHIPS_STORAGE_KEY, JSON.stringify(trimmed));
      } catch {
        // ignore
      }
    }
  }
}

export function loadStockCache(): Record<string, ShipStockProfile> {
  try {
    const raw = localStorage.getItem(STOCK_CACHE_KEY);
    if (!raw) {
      localStorage.setItem(STOCK_CACHE_KEY, JSON.stringify(SEED_STOCK_PROFILES));
      return { ...SEED_STOCK_PROFILES };
    }
    const parsed = JSON.parse(raw);
    return { ...SEED_STOCK_PROFILES, ...(parsed || {}) };
  } catch {
    return { ...SEED_STOCK_PROFILES };
  }
}

export function saveStockCache(cache: Record<string, ShipStockProfile>): void {
  const serialized = JSON.stringify(cache);
  try {
    localStorage.setItem(STOCK_CACHE_KEY, serialized);
    return;
  } catch {
    // Quota exceeded — free space from large disposable rebuildable caches & retry
  }

  for (const key of EVICTABLE_CACHE_KEYS) {
    try {
      localStorage.removeItem(key);
    } catch {
      // ignore
    }
  }

  try {
    localStorage.setItem(STOCK_CACHE_KEY, serialized);
    return;
  } catch {
    // Also strip inline base64 screenshots from stored ships if still over quota
  }

  try {
    const rawShips = localStorage.getItem(SHIPS_STORAGE_KEY);
    if (rawShips) {
      const parsedShips = JSON.parse(rawShips) as TrackedShip[];
      if (Array.isArray(parsedShips)) {
        const trimmed = parsedShips.map((s) => ({ ...s, screenshotDataUrl: undefined }));
        localStorage.setItem(SHIPS_STORAGE_KEY, JSON.stringify(trimmed));
      }
    }
    localStorage.setItem(STOCK_CACHE_KEY, serialized);
  } catch {
    // Give up only if browser storage is completely unavailable
  }
}

export function loadShoppingList(): ShoppingListItem[] {
  try {
    const raw = localStorage.getItem(SHOPPING_LIST_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveShoppingList(items: ShoppingListItem[]): void {
  try {
    localStorage.setItem(SHOPPING_LIST_KEY, JSON.stringify(items));
  } catch {
    // Ignore quota error
  }
}

export function loadRsiMeta(): StoredRsiMeta | undefined {
  try {
    const raw = localStorage.getItem(RSI_META_KEY);
    if (!raw) return undefined;
    return JSON.parse(raw) as StoredRsiMeta;
  } catch {
    return undefined;
  }
}

export function saveRsiMeta(meta: StoredRsiMeta | undefined): void {
  try {
    if (!meta) {
      localStorage.removeItem(RSI_META_KEY);
    } else {
      localStorage.setItem(RSI_META_KEY, JSON.stringify(meta));
    }
  } catch {
    // Ignore quota error
  }
}

export function exportHangarSnapshot(
  ships: TrackedShip[],
  stockCache: Record<string, ShipStockProfile>,
  shoppingList: ShoppingListItem[] = [],
): string {
  const snapshot: HangarDataSnapshot = {
    version: 2,
    exportedAt: new Date().toISOString(),
    ships,
    stockCache,
    shoppingList,
  };
  return JSON.stringify(snapshot, null, 2);
}

export function parseHangarSnapshot(jsonText: string): HangarDataSnapshot {
  const parsed = JSON.parse(jsonText);
  if (!parsed || !Array.isArray(parsed.ships)) {
    throw new Error('Invalid backup file: expected a JSON export with a ships array.');
  }
  return {
    version: parsed.version || 1,
    exportedAt: parsed.exportedAt || new Date().toISOString(),
    ships: parsed.ships,
    stockCache: parsed.stockCache || {},
    shoppingList: Array.isArray(parsed.shoppingList) ? parsed.shoppingList : undefined,
  };
}
