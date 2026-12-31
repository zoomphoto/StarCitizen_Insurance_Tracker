import { SEED_SHIPS, SEED_STOCK_PROFILES } from '../data/seedData';
import type {
  BlueprintCategory,
  ComponentCategory,
  ShipStockProfile,
  ShoppingListItem,
  TrackedShip,
  UserProgressionState,
} from '../types';
import { DEFAULT_PROGRESSION_STATE, type SliderMode } from './progression';
import { ensureShipSlugs } from './slugs';

const SHIPS_STORAGE_KEY = 'hangar_ledger_ships_v1';
const STOCK_CACHE_KEY = 'hangar_ledger_stock_cache_v1';
const SHOPPING_LIST_KEY = 'hangar_ledger_shopping_v1';
const RSI_META_KEY = 'hangar_ledger_rsi_meta_v1';
const PROGRESSION_STORAGE_KEY = 'hangar_ledger_progression_v1';
const FLEET_VIEW_PREFS_KEY = 'hangar_ledger_fleet_view_v1';
const FLEET_SEARCH_SESSION_KEY = 'hangar_ledger_fleet_search_v1';
const REPUTATION_VIEW_PREFS_KEY = 'hangar_ledger_reputation_view_v1';
const MISSIONS_VIEW_PREFS_KEY = 'hangar_ledger_missions_view_v1';
const BLUEPRINTS_VIEW_PREFS_KEY = 'hangar_ledger_blueprints_view_v1';
const PART_FINDER_VIEW_PREFS_KEY = 'hangar_ledger_part_finder_view_v1';
const SHOPPING_VIEW_PREFS_KEY = 'hangar_ledger_shopping_view_v1';
const SHIP_DETAIL_VIEW_PREFS_KEY = 'hangar_ledger_ship_detail_view_v1';
const ADMIN_VIEW_PREFS_KEY = 'hangar_ledger_admin_view_v1';

export type FleetFilter =
  | 'all'
  | 'upgraded'
  | 'stock'
  | 'not-updated'
  | 'pledged'
  | 'in-game'
  | 'duplicates';
export type FleetSortKey = 'name' | 'upgrades' | 'livery' | 'updated';
export type FleetSortDir = 'asc' | 'desc';

export interface FleetViewPrefs {
  search: string;
  filter: FleetFilter;
  sortKey: FleetSortKey;
  sortDir: FleetSortDir;
}

const VALID_FLEET_FILTERS: ReadonlySet<FleetFilter> = new Set([
  'all',
  'upgraded',
  'stock',
  'not-updated',
  'pledged',
  'in-game',
  'duplicates',
]);
const VALID_FLEET_SORT_KEYS: ReadonlySet<FleetSortKey> = new Set([
  'name',
  'upgrades',
  'livery',
  'updated',
]);
const VALID_FLEET_SORT_DIRS: ReadonlySet<FleetSortDir> = new Set(['asc', 'desc']);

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

export function loadProgressionState(): UserProgressionState {
  try {
    const raw = localStorage.getItem(PROGRESSION_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_PROGRESSION_STATE };
    const parsed = JSON.parse(raw) as Partial<UserProgressionState>;
    return {
      reputationRanks:
        parsed?.reputationRanks && typeof parsed.reputationRanks === 'object'
          ? parsed.reputationRanks
          : {},
      ownedBlueprints:
        parsed?.ownedBlueprints && typeof parsed.ownedBlueprints === 'object'
          ? parsed.ownedBlueprints
          : {},
      huntingBlueprints: Array.isArray(parsed?.huntingBlueprints)
        ? parsed.huntingBlueprints.filter((x): x is string => typeof x === 'string')
        : [],
      ...(typeof parsed?.lastLogScanAt === 'string'
        ? { lastLogScanAt: parsed.lastLogScanAt }
        : {}),
    };
  } catch {
    return { ...DEFAULT_PROGRESSION_STATE };
  }
}

export function saveProgressionState(state: UserProgressionState): void {
  try {
    localStorage.setItem(PROGRESSION_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore quota error
  }
}

export function loadFleetViewPrefs(): FleetViewPrefs {
  const prefs: FleetViewPrefs = {
    search: '',
    filter: 'all',
    sortKey: 'name',
    sortDir: 'asc',
  };

  try {
    const raw = localStorage.getItem(FLEET_VIEW_PREFS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<FleetViewPrefs>;
      if (parsed && typeof parsed === 'object') {
        if (typeof parsed.search === 'string') {
          prefs.search = parsed.search;
        }
        if (parsed.filter && VALID_FLEET_FILTERS.has(parsed.filter)) {
          prefs.filter = parsed.filter;
        }
        if (parsed.sortKey && VALID_FLEET_SORT_KEYS.has(parsed.sortKey)) {
          prefs.sortKey = parsed.sortKey;
        }
        if (parsed.sortDir && VALID_FLEET_SORT_DIRS.has(parsed.sortDir)) {
          prefs.sortDir = parsed.sortDir;
        }
      }
    }
  } catch {
    // Ignore storage / parse errors
  }

  if (!prefs.search) {
    try {
      const savedSearch = sessionStorage.getItem(FLEET_SEARCH_SESSION_KEY);
      if (typeof savedSearch === 'string') {
        prefs.search = savedSearch;
      }
    } catch {
      // Ignore storage errors
    }
  }

  return prefs;
}

export function saveFleetViewPrefs(prefs: FleetViewPrefs): void {
  try {
    localStorage.setItem(
      FLEET_VIEW_PREFS_KEY,
      JSON.stringify({
        search: prefs.search,
        filter: prefs.filter,
        sortKey: prefs.sortKey,
        sortDir: prefs.sortDir,
      }),
    );
  } catch {
    // Ignore quota error
  }

  try {
    if (prefs.search) {
      sessionStorage.setItem(FLEET_SEARCH_SESSION_KEY, prefs.search);
    } else {
      sessionStorage.removeItem(FLEET_SEARCH_SESSION_KEY);
    }
  } catch {
    // Ignore quota error
  }
}

// ============================================================================
// Persistent View Preferences (Reputation, Missions, Blueprints, Part Finder, etc.)
// ============================================================================

export type ReputationFilterMode =
  | 'active'
  | 'blueprints'
  | 'guilds'
  | 'lawful'
  | 'unlawful'
  | 'all';
export type ReputationSortMode = 'name' | 'missions' | 'blueprints' | 'modified';

export interface ReputationViewPrefs {
  search: string;
  filterMode: ReputationFilterMode;
  sortMode: ReputationSortMode;
  lastSelectedFactionSlug: string | null;
}

const VALID_REP_FILTERS: ReadonlySet<ReputationFilterMode> = new Set([
  'active',
  'blueprints',
  'guilds',
  'lawful',
  'unlawful',
  'all',
]);
const VALID_REP_SORTS: ReadonlySet<ReputationSortMode> = new Set([
  'name',
  'missions',
  'blueprints',
  'modified',
]);

export function loadReputationViewPrefs(): ReputationViewPrefs {
  const defaults: ReputationViewPrefs = {
    search: '',
    filterMode: 'active',
    sortMode: 'name',
    lastSelectedFactionSlug: null,
  };
  try {
    const raw = localStorage.getItem(REPUTATION_VIEW_PREFS_KEY);
    if (!raw) return defaults;
    const p = JSON.parse(raw) as Partial<ReputationViewPrefs>;
    if (!p || typeof p !== 'object') return defaults;
    return {
      search: typeof p.search === 'string' ? p.search : defaults.search,
      filterMode:
        p.filterMode && VALID_REP_FILTERS.has(p.filterMode) ? p.filterMode : defaults.filterMode,
      sortMode:
        p.sortMode && VALID_REP_SORTS.has(p.sortMode) ? p.sortMode : defaults.sortMode,
      lastSelectedFactionSlug:
        typeof p.lastSelectedFactionSlug === 'string' && p.lastSelectedFactionSlug
          ? p.lastSelectedFactionSlug
          : null,
    };
  } catch {
    return defaults;
  }
}

export function saveReputationViewPrefs(prefs: ReputationViewPrefs): void {
  try {
    localStorage.setItem(REPUTATION_VIEW_PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore quota error
  }
}

export interface MissionsViewPrefs {
  search: string;
  selectedFactionId: string;
  selectedScopeId: string;
  selectedSystem: string;
  selectedType: string;
  openToMeOnly: boolean;
  blueprintDropsOnly: boolean;
  crewSize: number;
}

export function loadMissionsViewPrefs(): MissionsViewPrefs {
  const defaults: MissionsViewPrefs = {
    search: '',
    selectedFactionId: 'all',
    selectedScopeId: 'all',
    selectedSystem: 'all',
    selectedType: 'all',
    openToMeOnly: true,
    blueprintDropsOnly: false,
    crewSize: 1,
  };
  try {
    const raw = localStorage.getItem(MISSIONS_VIEW_PREFS_KEY);
    if (!raw) return defaults;
    const p = JSON.parse(raw) as Partial<MissionsViewPrefs>;
    if (!p || typeof p !== 'object') return defaults;
    return {
      search: typeof p.search === 'string' ? p.search : defaults.search,
      selectedFactionId:
        typeof p.selectedFactionId === 'string' && p.selectedFactionId
          ? p.selectedFactionId
          : defaults.selectedFactionId,
      selectedScopeId:
        typeof p.selectedScopeId === 'string' && p.selectedScopeId
          ? p.selectedScopeId
          : defaults.selectedScopeId,
      selectedSystem:
        typeof p.selectedSystem === 'string' && p.selectedSystem
          ? p.selectedSystem
          : defaults.selectedSystem,
      selectedType:
        typeof p.selectedType === 'string' && p.selectedType
          ? p.selectedType
          : defaults.selectedType,
      openToMeOnly:
        typeof p.openToMeOnly === 'boolean' ? p.openToMeOnly : defaults.openToMeOnly,
      blueprintDropsOnly:
        typeof p.blueprintDropsOnly === 'boolean'
          ? p.blueprintDropsOnly
          : defaults.blueprintDropsOnly,
      crewSize:
        typeof p.crewSize === 'number' && p.crewSize >= 1 && p.crewSize <= 4
          ? Math.round(p.crewSize)
          : defaults.crewSize,
    };
  } catch {
    return defaults;
  }
}

export function saveMissionsViewPrefs(prefs: Partial<MissionsViewPrefs>): void {
  try {
    const merged = { ...loadMissionsViewPrefs(), ...prefs };
    localStorage.setItem(MISSIONS_VIEW_PREFS_KEY, JSON.stringify(merged));
  } catch {
    // Ignore quota error
  }
}

export interface BlueprintsViewPrefs {
  search: string;
  category: 'All' | BlueprintCategory;
  factionFilterId: string | null;
  openToMeOnly: boolean;
  includeNoMission: boolean;
  hideOwned: boolean;
  myBlueprintsOnly: boolean;
  sliderMode: SliderMode;
  missionSystemFilter: string | null;
  rightTab: 'reputation' | 'hunting';
  lastSelectedBlueprintSlug: string | null;
  slotQualityOverrides: Record<string, number>;
}

const VALID_BP_CATEGORIES: ReadonlySet<'All' | BlueprintCategory> = new Set([
  'All',
  'Weapons',
  'Armour',
  'Ship Parts',
  'Ship Guns',
  'Ship Tools',
  'Ammo',
  'Utility',
  'Other',
]);

export function loadBlueprintsViewPrefs(): BlueprintsViewPrefs {
  const defaults: BlueprintsViewPrefs = {
    search: '',
    category: 'All',
    factionFilterId: null,
    openToMeOnly: false,
    includeNoMission: true,
    hideOwned: false,
    myBlueprintsOnly: false,
    sliderMode: 'snap',
    missionSystemFilter: null,
    rightTab: 'reputation',
    lastSelectedBlueprintSlug: null,
    slotQualityOverrides: {},
  };
  try {
    const raw = localStorage.getItem(BLUEPRINTS_VIEW_PREFS_KEY);
    if (!raw) return defaults;
    const p = JSON.parse(raw) as Partial<BlueprintsViewPrefs>;
    if (!p || typeof p !== 'object') return defaults;

    const overrides: Record<string, number> = {};
    if (p.slotQualityOverrides && typeof p.slotQualityOverrides === 'object') {
      for (const [k, v] of Object.entries(p.slotQualityOverrides)) {
        if (typeof v === 'number' && Number.isFinite(v)) {
          overrides[k] = v;
        }
      }
    }

    return {
      search: typeof p.search === 'string' ? p.search : defaults.search,
      category:
        p.category && VALID_BP_CATEGORIES.has(p.category) ? p.category : defaults.category,
      factionFilterId:
        typeof p.factionFilterId === 'string' && p.factionFilterId ? p.factionFilterId : null,
      openToMeOnly:
        typeof p.openToMeOnly === 'boolean' ? p.openToMeOnly : defaults.openToMeOnly,
      includeNoMission:
        typeof p.includeNoMission === 'boolean'
          ? p.includeNoMission
          : defaults.includeNoMission,
      hideOwned: typeof p.hideOwned === 'boolean' ? p.hideOwned : defaults.hideOwned,
      myBlueprintsOnly:
        typeof p.myBlueprintsOnly === 'boolean'
          ? p.myBlueprintsOnly
          : defaults.myBlueprintsOnly,
      sliderMode: p.sliderMode === 'free' || p.sliderMode === 'snap' ? p.sliderMode : 'snap',
      missionSystemFilter:
        typeof p.missionSystemFilter === 'string' && p.missionSystemFilter
          ? p.missionSystemFilter
          : null,
      rightTab: p.rightTab === 'hunting' || p.rightTab === 'reputation' ? p.rightTab : 'reputation',
      lastSelectedBlueprintSlug:
        typeof p.lastSelectedBlueprintSlug === 'string' && p.lastSelectedBlueprintSlug
          ? p.lastSelectedBlueprintSlug
          : null,
      slotQualityOverrides: overrides,
    };
  } catch {
    return defaults;
  }
}

export function saveBlueprintsViewPrefs(prefs: BlueprintsViewPrefs): void {
  try {
    // Keep slotQualityOverrides bounded so localStorage stays lean
    const entries = Object.entries(prefs.slotQualityOverrides);
    const trimmedOverrides =
      entries.length > 150 ? Object.fromEntries(entries.slice(-150)) : prefs.slotQualityOverrides;
    localStorage.setItem(
      BLUEPRINTS_VIEW_PREFS_KEY,
      JSON.stringify({ ...prefs, slotQualityOverrides: trimmedOverrides }),
    );
  } catch {
    // Ignore quota error
  }
}

export type PartSizeFilter = 'all' | 0 | 1 | 2 | 3 | 4 | 5 | '6+';

export interface PartFinderViewPrefs {
  searchQuery: string;
  selectedCategory: ComponentCategory | 'all';
  selectedSize: PartSizeFilter;
  showSkinVariants: boolean;
  otherShipsFilter: string;
  exactSizeOnly: boolean;
  lastSelectedPartSlug: string | null;
}

const VALID_PART_SIZES: ReadonlySet<PartSizeFilter> = new Set([
  'all',
  0,
  1,
  2,
  3,
  4,
  5,
  '6+',
]);

export function loadPartFinderViewPrefs(): PartFinderViewPrefs {
  const defaults: PartFinderViewPrefs = {
    searchQuery: '',
    selectedCategory: 'all',
    selectedSize: 'all',
    showSkinVariants: false,
    otherShipsFilter: '',
    exactSizeOnly: true,
    lastSelectedPartSlug: null,
  };
  try {
    const raw = localStorage.getItem(PART_FINDER_VIEW_PREFS_KEY);
    if (!raw) return defaults;
    const p = JSON.parse(raw) as Partial<PartFinderViewPrefs>;
    if (!p || typeof p !== 'object') return defaults;
    return {
      searchQuery: typeof p.searchQuery === 'string' ? p.searchQuery : defaults.searchQuery,
      selectedCategory:
        typeof p.selectedCategory === 'string' && p.selectedCategory
          ? (p.selectedCategory as ComponentCategory | 'all')
          : defaults.selectedCategory,
      selectedSize:
        p.selectedSize !== undefined && VALID_PART_SIZES.has(p.selectedSize)
          ? p.selectedSize
          : defaults.selectedSize,
      showSkinVariants:
        typeof p.showSkinVariants === 'boolean'
          ? p.showSkinVariants
          : defaults.showSkinVariants,
      otherShipsFilter:
        typeof p.otherShipsFilter === 'string' ? p.otherShipsFilter : defaults.otherShipsFilter,
      exactSizeOnly:
        typeof p.exactSizeOnly === 'boolean' ? p.exactSizeOnly : defaults.exactSizeOnly,
      lastSelectedPartSlug:
        typeof p.lastSelectedPartSlug === 'string' && p.lastSelectedPartSlug
          ? p.lastSelectedPartSlug
          : null,
    };
  } catch {
    return defaults;
  }
}

export function savePartFinderViewPrefs(prefs: PartFinderViewPrefs): void {
  try {
    localStorage.setItem(PART_FINDER_VIEW_PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore quota error
  }
}

export interface ShoppingViewPrefs {
  groupBy: 'station' | 'ship';
}

export function loadShoppingViewPrefs(): ShoppingViewPrefs {
  try {
    const raw = localStorage.getItem(SHOPPING_VIEW_PREFS_KEY);
    if (!raw) return { groupBy: 'station' };
    const p = JSON.parse(raw) as Partial<ShoppingViewPrefs>;
    return { groupBy: p?.groupBy === 'ship' ? 'ship' : 'station' };
  } catch {
    return { groupBy: 'station' };
  }
}

export function saveShoppingViewPrefs(prefs: ShoppingViewPrefs): void {
  try {
    localStorage.setItem(SHOPPING_VIEW_PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore quota error
  }
}

export type ShipDetailTab = 'all' | 'upgrades' | 'stock' | 'replaced';

export interface ShipDetailViewPrefs {
  activeTab: ShipDetailTab;
  showSystemItems: boolean;
}

const VALID_SHIP_DETAIL_TABS: ReadonlySet<ShipDetailTab> = new Set([
  'all',
  'upgrades',
  'stock',
  'replaced',
]);

export function loadShipDetailViewPrefs(): ShipDetailViewPrefs {
  const defaults: ShipDetailViewPrefs = { activeTab: 'all', showSystemItems: false };
  try {
    const raw = localStorage.getItem(SHIP_DETAIL_VIEW_PREFS_KEY);
    if (!raw) return defaults;
    const p = JSON.parse(raw) as Partial<ShipDetailViewPrefs>;
    return {
      activeTab:
        p?.activeTab && VALID_SHIP_DETAIL_TABS.has(p.activeTab) ? p.activeTab : defaults.activeTab,
      showSystemItems:
        typeof p?.showSystemItems === 'boolean' ? p.showSystemItems : defaults.showSystemItems,
    };
  } catch {
    return defaults;
  }
}

export function saveShipDetailViewPrefs(prefs: ShipDetailViewPrefs): void {
  try {
    localStorage.setItem(SHIP_DETAIL_VIEW_PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore quota error
  }
}

export type AdminUserFilter = 'all' | 'active' | 'blocked' | 'with-ships';
export type AdminUserSortKey = 'ships' | 'lastSeen' | 'joined' | 'email';

export interface AdminViewPrefs {
  search: string;
  filter: AdminUserFilter;
  sortKey: AdminUserSortKey;
  sortDir: 'asc' | 'desc';
}

const VALID_ADMIN_FILTERS: ReadonlySet<AdminUserFilter> = new Set([
  'all',
  'active',
  'blocked',
  'with-ships',
]);
const VALID_ADMIN_SORTS: ReadonlySet<AdminUserSortKey> = new Set([
  'ships',
  'lastSeen',
  'joined',
  'email',
]);

export function loadAdminViewPrefs(): AdminViewPrefs {
  const defaults: AdminViewPrefs = {
    search: '',
    filter: 'all',
    sortKey: 'lastSeen',
    sortDir: 'desc',
  };
  try {
    const raw = localStorage.getItem(ADMIN_VIEW_PREFS_KEY);
    if (!raw) return defaults;
    const p = JSON.parse(raw) as Partial<AdminViewPrefs>;
    if (!p || typeof p !== 'object') return defaults;
    return {
      search: typeof p.search === 'string' ? p.search : defaults.search,
      filter: p.filter && VALID_ADMIN_FILTERS.has(p.filter) ? p.filter : defaults.filter,
      sortKey: p.sortKey && VALID_ADMIN_SORTS.has(p.sortKey) ? p.sortKey : defaults.sortKey,
      sortDir: p.sortDir === 'asc' || p.sortDir === 'desc' ? p.sortDir : defaults.sortDir,
    };
  } catch {
    return defaults;
  }
}

export function saveAdminViewPrefs(prefs: AdminViewPrefs): void {
  try {
    localStorage.setItem(ADMIN_VIEW_PREFS_KEY, JSON.stringify(prefs));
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
