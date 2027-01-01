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
import { sanitizeScreenshotUrl, sanitizeWikiUrl } from './security';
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
      starredMiningMaterials: Array.isArray(parsed?.starredMiningMaterials)
        ? parsed.starredMiningMaterials.filter((x): x is string => typeof x === 'string')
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

const MAX_BACKUP_JSON_CHARS = 10 * 1024 * 1024;
const MAX_IMPORT_SHIPS = 500;
const MAX_IMPORT_ITEMS_PER_SHIP = 300;
const MAX_IMPORT_SHOPPING_ITEMS = 1000;
const MAX_IMPORT_STOCK_PROFILES = 600;

function sanitizeImportedShip(raw: unknown, idx: number): TrackedShip | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const s = raw as Record<string, unknown>;
  const name = typeof s.name === 'string' ? s.name.trim().slice(0, 120) : '';
  if (!name) return null;

  const rawItems = Array.isArray(s.items) ? s.items.slice(0, MAX_IMPORT_ITEMS_PER_SHIP) : [];
  const items: TrackedShip['items'] = [];
  for (let i = 0; i < rawItems.length; i++) {
    const it = rawItems[i];
    if (!it || typeof it !== 'object' || Array.isArray(it)) continue;
    const rec = it as Record<string, unknown>;
    const itemName = typeof rec.name === 'string' ? rec.name.trim().slice(0, 160) : '';
    if (!itemName) continue;
    items.push({
      id: typeof rec.id === 'string' && rec.id.trim() ? rec.id.trim().slice(0, 120) : `imp-item-${idx}-${i}`,
      name: itemName,
      quantity:
        typeof rec.quantity === 'number' && Number.isFinite(rec.quantity) && rec.quantity >= 1
          ? Math.min(999, Math.floor(rec.quantity))
          : 1,
      category:
        typeof rec.category === 'string' && rec.category.trim()
          ? (rec.category.trim() as TrackedShip['items'][number]['category'])
          : 'Misc',
      ...(typeof rec.rawType === 'string' ? { rawType: rec.rawType.trim().slice(0, 80) } : {}),
    });
  }

  const now = new Date().toISOString();
  const safeScreenshotUrl = sanitizeScreenshotUrl(
    typeof s.screenshotUrl === 'string' ? s.screenshotUrl : undefined,
    false,
  );
  const safeScreenshotDataUrl = sanitizeScreenshotUrl(
    typeof s.screenshotDataUrl === 'string' ? s.screenshotDataUrl : undefined,
    true,
  );

  const rawPledge = s.rsiPledge;
  const rsiPledge: TrackedShip['rsiPledge'] =
    rawPledge && typeof rawPledge === 'object' && !Array.isArray(rawPledge)
      ? {
          pledgeId:
            typeof (rawPledge as Record<string, unknown>).pledgeId === 'string'
              ? String((rawPledge as Record<string, unknown>).pledgeId).slice(0, 80)
              : '',
          pledgeName:
            typeof (rawPledge as Record<string, unknown>).pledgeName === 'string'
              ? String((rawPledge as Record<string, unknown>).pledgeName).slice(0, 160)
              : '',
          shipTitle:
            typeof (rawPledge as Record<string, unknown>).shipTitle === 'string'
              ? String((rawPledge as Record<string, unknown>).shipTitle).slice(0, 160)
              : name,
          manufacturer:
            typeof (rawPledge as Record<string, unknown>).manufacturer === 'string'
              ? String((rawPledge as Record<string, unknown>).manufacturer).slice(0, 80)
              : undefined,
          insurance:
            typeof (rawPledge as Record<string, unknown>).insurance === 'string'
              ? String((rawPledge as Record<string, unknown>).insurance).slice(0, 80)
              : undefined,
          pledgeDate:
            typeof (rawPledge as Record<string, unknown>).pledgeDate === 'string'
              ? String((rawPledge as Record<string, unknown>).pledgeDate).slice(0, 60)
              : undefined,
          meltValue:
            typeof (rawPledge as Record<string, unknown>).meltValue === 'string'
              ? String((rawPledge as Record<string, unknown>).meltValue).slice(0, 40)
              : undefined,
          syncedAt:
            typeof (rawPledge as Record<string, unknown>).syncedAt === 'string'
              ? String((rawPledge as Record<string, unknown>).syncedAt).slice(0, 60)
              : now,
          inHangar: Boolean((rawPledge as Record<string, unknown>).inHangar),
        }
      : undefined;

  return {
    id: typeof s.id === 'string' && s.id.trim() ? s.id.trim().slice(0, 120) : `imp-${Date.now()}-${idx}`,
    slug: typeof s.slug === 'string' ? s.slug.trim().slice(0, 120) : '',
    shipUuid: typeof s.shipUuid === 'string' && s.shipUuid.trim() ? s.shipUuid.trim().slice(0, 80) : undefined,
    name,
    nickname: typeof s.nickname === 'string' && s.nickname.trim() ? s.nickname.trim().slice(0, 120) : undefined,
    manufacturer:
      typeof s.manufacturer === 'string' && s.manufacturer.trim()
        ? s.manufacturer.trim().slice(0, 100)
        : 'Unknown Manufacturer',
    role: typeof s.role === 'string' && s.role.trim() ? s.role.trim().slice(0, 100) : 'Spaceship',
    totalItems:
      typeof s.totalItems === 'number' && Number.isFinite(s.totalItems) && s.totalItems >= 0
        ? Math.min(9999, Math.floor(s.totalItems))
        : undefined,
    replacementFee:
      typeof s.replacementFee === 'number' && Number.isFinite(s.replacementFee) && s.replacementFee >= 0
        ? Math.min(1_000_000_000, Math.floor(s.replacementFee))
        : undefined,
    cooldownTimer:
      typeof s.cooldownTimer === 'string' ? s.cooldownTimer.trim().slice(0, 32) : undefined,
    savedAt: typeof s.savedAt === 'string' ? s.savedAt.slice(0, 60) : now,
    updatedAt: typeof s.updatedAt === 'string' ? s.updatedAt.slice(0, 60) : now,
    loadoutUpdated: typeof s.loadoutUpdated === 'boolean' ? s.loadoutUpdated : true,
    // Never import untrusted `screenshotStoragePath` from external JSON backups
    screenshotUrl: safeScreenshotUrl,
    screenshotDataUrl: safeScreenshotDataUrl,
    rsiPledge,
    items,
  };
}

export function parseHangarSnapshot(jsonText: string): HangarDataSnapshot {
  if (typeof jsonText !== 'string' || jsonText.length > MAX_BACKUP_JSON_CHARS) {
    throw new Error('Backup file is too large (maximum supported size is 10 MB).');
  }
  const parsed = JSON.parse(jsonText);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || !Array.isArray(parsed.ships)) {
    throw new Error('Invalid backup file: expected a JSON export with a ships array.');
  }

  const sanitizedShips = ensureShipSlugs(
    parsed.ships
      .slice(0, MAX_IMPORT_SHIPS)
      .map((entry: unknown, idx: number) => sanitizeImportedShip(entry, idx))
      .filter((s: TrackedShip | null): s is TrackedShip => s !== null),
  );

  const sanitizedStockCache: Record<string, ShipStockProfile> = {};
  if (parsed.stockCache && typeof parsed.stockCache === 'object' && !Array.isArray(parsed.stockCache)) {
    const entries = Object.entries(parsed.stockCache as Record<string, unknown>).slice(
      0,
      MAX_IMPORT_STOCK_PROFILES,
    );
    for (const [key, rawProfile] of entries) {
      if (!rawProfile || typeof rawProfile !== 'object' || Array.isArray(rawProfile)) continue;
      const p = rawProfile as Record<string, unknown>;
      if (typeof p.uuid !== 'string' || typeof p.name !== 'string' || !Array.isArray(p.stockComponents)) {
        continue;
      }
      sanitizedStockCache[key.slice(0, 80)] = {
        ...(p as unknown as ShipStockProfile),
        uuid: p.uuid.trim().slice(0, 80),
        name: p.name.trim().slice(0, 120),
        imageUrl: sanitizeWikiUrl(typeof p.imageUrl === 'string' ? p.imageUrl : undefined),
        imageOriginalUrl: sanitizeWikiUrl(
          typeof p.imageOriginalUrl === 'string' ? p.imageOriginalUrl : undefined,
        ),
      };
    }
  }

  let sanitizedShopping: ShoppingListItem[] | undefined;
  if (Array.isArray(parsed.shoppingList)) {
    sanitizedShopping = parsed.shoppingList
      .slice(0, MAX_IMPORT_SHOPPING_ITEMS)
      .filter(
        (it: unknown): it is ShoppingListItem =>
          Boolean(
            it &&
              typeof it === 'object' &&
              !Array.isArray(it) &&
              typeof (it as Record<string, unknown>).id === 'string' &&
              typeof (it as Record<string, unknown>).componentName === 'string',
          ),
      );
  }

  return {
    version: typeof parsed.version === 'number' && Number.isFinite(parsed.version) ? parsed.version : 1,
    exportedAt:
      typeof parsed.exportedAt === 'string' ? parsed.exportedAt.slice(0, 60) : new Date().toISOString(),
    ships: sanitizedShips,
    stockCache: sanitizedStockCache,
    shoppingList: sanitizedShopping,
  };
}
