import {
  AlertTriangle,
  ArrowUpRight,
  Box,
  Briefcase,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Coins,
  Layers,
  Loader2,
  MapPin,
  Minus,
  Package,
  Plus,
  RefreshCw,
  Route,
  Search,
  ShieldAlert,
  ShoppingCart,
  Sparkles,
  Trash2,
  TrendingUp,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import {
  commodityLocationToShopLocation,
  computeEffectiveCratePurchase,
  computeMultiMaterialSourcingPlan,
  fetchCommodityMarketIndex,
  lookupCommodityBuyLocations,
  type CommodityBuyLocation,
  type CommodityCatalogEntry,
  type CommodityMarketIndex,
} from '../services/commodityMarket';
import {
  buildMissionLootIndex,
  CARGO_LOOT_SOURCE_META,
  formatMissionCargoFill,
  getMissionPayoutInfo,
  normalizeLootMaterialKey,
} from '../services/progression';
import { buildAppUrl, type MaterialDetailTab } from '../services/router';
import type {
  MissionCargoLootSourceKind,
  MissionDefinition,
  MissionHaulingItem,
  ShoppingListItem,
} from '../types';

interface MaterialFinderViewProps {
  selectedMaterialSlug?: string;
  activeTab?: MaterialDetailTab;
  shoppingItems: ShoppingListItem[];
  missions?: MissionDefinition[];
  missionSlugById?: Map<string, string>;
  onSelectMaterialSlug: (slug: string | undefined, replace?: boolean) => void;
  onChangeTab?: (tab: MaterialDetailTab) => void;
  onOpenMission?: (mission: MissionDefinition, fromMaterialName: string) => void;
  onOpenMissionsByLoot?: (lootKey: string) => void;
  onSavePurchaseOrder: (entries: ShoppingListItem[]) => void;
  onOpenShoppingList: () => void;
}

const STAR_SYSTEMS = ['All', 'Stanton', 'Pyro', 'Nyx'] as const;
const SELL_CRATE_SIZES = [1, 2, 4, 8, 16, 24, 32] as const;
type SystemFilter = (typeof STAR_SYSTEMS)[number];
type BuySortMode = 'price' | 'stock' | 'name';
type SellSortMode = 'price' | 'demand' | 'name';

interface BasketEntry {
  name: string;
  slug: string;
  quantity: number;
  selectedLocation: CommodityBuyLocation | null;
}

function formatLocationSubtitle(loc: {
  terminalName: string;
  locationName?: string;
  planetName?: string;
  moonName?: string;
}): string {
  const parts: string[] = [];
  if (loc.locationName && loc.locationName !== loc.terminalName) parts.push(loc.locationName);
  if (loc.moonName && !parts.includes(loc.moonName)) parts.push(loc.moonName);
  else if (loc.planetName && !parts.includes(loc.planetName)) parts.push(loc.planetName);
  return parts.join(' · ');
}

function formatAge(tsSeconds?: number): string | null {
  if (!tsSeconds) return null;
  const diffMin = Math.max(0, Math.floor((Date.now() / 1000 - tsSeconds) / 60));
  if (diffMin < 60) return `${diffMin}m ago`;
  const hrs = Math.floor(diffMin / 60);
  if (hrs < 48) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}

function CrateSizeBadges({
  sizes,
  requestedScu,
}: {
  sizes: number[];
  requestedScu: number;
}) {
  if (sizes.length === 0) return null;
  const minCrate = sizes[0];
  const forcesMin = requestedScu < minCrate;

  return (
    <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
      <span className="font-mono text-[10px] font-semibold uppercase tracking-[0.05em] text-slate-500 dark:text-fd-khaki">
        Crates (SCU):
      </span>
      <div className="flex flex-wrap items-center gap-1">
        {sizes.map((sz) => {
          const isForcedMinBox = forcesMin && sz === minCrate;
          const fitsRequest = sz <= requestedScu;
          return (
            <span
              key={sz}
              className={`inline-flex min-w-[26px] items-center justify-center rounded-[3px] border px-1.5 py-0.5 font-mono text-[11px] font-bold leading-none tabular-nums select-none ${
                isForcedMinBox
                  ? 'border-amber-500/70 bg-amber-500/18 text-amber-800 dark:border-amber-400/60 dark:bg-amber-400/18 dark:text-amber-300'
                  : fitsRequest
                    ? 'border-fd-olive/45 bg-fd-olive/12 text-fd-charcoal dark:border-fd-olive-pale/45 dark:bg-fd-olive/30 dark:text-fd-cream'
                    : 'border-slate-300/90 bg-fd-cream-card text-slate-500 dark:border-fd-steel dark:bg-fd-carbon dark:text-fd-khaki'
              }`}
              title={
                isForcedMinBox
                  ? `Minimum available crate size (${sz} SCU)`
                  : `${sz} SCU container`
              }
            >
              {sz}
            </span>
          );
        })}
      </div>
    </div>
  );
}

function SellCrateSizeBadges({
  sizes,
  maxSize,
  selectedBoxSize,
}: {
  sizes: number[];
  maxSize?: number;
  selectedBoxSize: number | null;
}) {
  if (sizes.length === 0 && maxSize == null) return null;
  const effectiveMax = sizes.length > 0 ? sizes[sizes.length - 1] : maxSize!;
  const isTooSmall = selectedBoxSize != null && effectiveMax < selectedBoxSize;

  return (
    <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
      <span className="font-mono text-[10px] font-semibold uppercase tracking-[0.05em] text-slate-500 dark:text-fd-khaki">
        Accepts (SCU):
      </span>
      {sizes.length > 0 ? (
        <div className="flex flex-wrap items-center gap-1">
          {sizes.map((sz) => {
            const isMatchedBox = selectedBoxSize != null && sz === selectedBoxSize;
            const isMaxReject = isTooSmall && sz === effectiveMax;
            return (
              <span
                key={sz}
                className={`inline-flex min-w-[26px] items-center justify-center rounded-[3px] border px-1.5 py-0.5 font-mono text-[11px] font-bold leading-none tabular-nums select-none ${
                  isMatchedBox
                    ? 'border-emerald-600/70 bg-emerald-600/18 text-emerald-800 dark:border-emerald-400/60 dark:bg-emerald-400/18 dark:text-emerald-300'
                    : isMaxReject
                      ? 'border-fd-vermilion/60 bg-fd-vermilion/15 text-fd-vermilion dark:text-red-300'
                      : 'border-fd-olive/40 bg-fd-olive/10 text-fd-charcoal dark:border-fd-olive-pale/40 dark:bg-fd-olive/25 dark:text-fd-cream'
                }`}
                title={`Accepts ${sz} SCU containers`}
              >
                {sz}
              </span>
            );
          })}
        </div>
      ) : (
        <span className="rounded-[3px] border border-slate-300 bg-fd-cream-card px-1.5 py-0.5 font-mono text-[11px] font-bold text-fd-charcoal dark:border-fd-steel dark:bg-fd-carbon dark:text-fd-cream">
          Up to {effectiveMax} SCU
        </span>
      )}
    </div>
  );
}

export function MaterialFinderView({
  selectedMaterialSlug,
  activeTab,
  shoppingItems,
  missions = [],
  missionSlugById,
  onSelectMaterialSlug,
  onChangeTab,
  onOpenMission,
  onOpenMissionsByLoot,
  onSavePurchaseOrder,
  onOpenShoppingList,
}: MaterialFinderViewProps) {
  const [market, setMarket] = useState<CommodityMarketIndex | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Left catalog filters
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<string>('All');
  const [catalogSystem, setCatalogSystem] = useState<SystemFilter>('All');
  const [buyableOnly, setBuyableOnly] = useState(true);
  const [lootableOnly, setLootableOnly] = useState(false);

  // Right pane mode: single material detail vs multi-material basket planner
  const [rightMode, setRightMode] = useState<'detail' | 'basket'>('detail');
  const [localDetailTab, setLocalDetailTab] = useState<MaterialDetailTab>(activeTab || 'buy');
  const detailTab: MaterialDetailTab = onChangeTab ? activeTab || 'buy' : localDetailTab;
  const [lootFilterState, setLootFilterState] = useState<{
    slug?: string;
    source: 'all' | MissionCargoLootSourceKind;
    limit: number;
  }>({ source: 'all', limit: 30 });

  const handleSelectDetailTab = (next: MaterialDetailTab) => {
    setLocalDetailTab(next);
    onChangeTab?.(next);
  };

  // Detail filters
  const [detailSystem, setDetailSystem] = useState<SystemFilter>('All');
  const [inStockOnly, setInStockOnly] = useState(false);
  const [terminalSearch, setTerminalSearch] = useState('');
  const [buySort, setBuySort] = useState<BuySortMode>('price');
  const [sellSort, setSellSort] = useState<SellSortMode>('price');
  const [singleOrderQty, setSingleOrderQty] = useState(10);
  const [sellBoxSize, setSellBoxSize] = useState<number | null>(null);
  const [hideIncompatibleSell, setHideIncompatibleSell] = useState(true);

  // Multi-material basket state
  const [basket, setBasket] = useState<BasketEntry[]>([]);
  const [basketSystem, setBasketSystem] = useState<SystemFilter>('All');
  const [basketInStockOnly, setBasketInStockOnly] = useState(false);
  const [expandedBasketItem, setExpandedBasketItem] = useState<string | null>(null);
  const [addedFeedback, setAddedFeedback] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetchCommodityMarketIndex(false)
      .then((idx) => {
        if (cancelled) return;
        if (!idx) {
          setError('Could not load live commodity catalog from UEX Corp API.');
        } else {
          setMarket(idx);
        }
      })
      .catch(() => {
        if (!cancelled) setError('Failed to reach UEX Corp API.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const handleRefresh = async () => {
    setRefreshing(true);
    setError(null);
    try {
      const idx = await fetchCommodityMarketIndex(true);
      if (!idx) {
        setError('Could not refresh live commodity data from UEX Corp API.');
      } else {
        setMarket(idx);
      }
    } catch {
      setError('Failed to reach UEX Corp API.');
    } finally {
      setRefreshing(false);
    }
  };

  const catalog = useMemo(() => market?.catalog || [], [market]);

  const missionLootIndex = useMemo(() => buildMissionLootIndex(missions), [missions]);

  const categories = useMemo(() => {
    const counts = new Map<string, number>();
    for (const c of catalog) {
      if (buyableOnly && c.buyLocations.length === 0) continue;
      if (lootableOnly && !missionLootIndex.byMaterialKey.has(normalizeLootMaterialKey(c.name))) {
        continue;
      }
      counts.set(c.kind, (counts.get(c.kind) || 0) + 1);
    }
    return Array.from(counts.entries()).sort((a, b) => b[1] - a[1]);
  }, [catalog, buyableOnly, lootableOnly, missionLootIndex]);

  const filteredCatalog = useMemo(() => {
    const q = search.trim().toLowerCase();
    return catalog.filter((c) => {
      if (buyableOnly && c.buyLocations.length === 0) return false;
      if (lootableOnly && !missionLootIndex.byMaterialKey.has(normalizeLootMaterialKey(c.name))) {
        return false;
      }
      if (categoryFilter !== 'All' && c.kind !== categoryFilter) return false;
      if (catalogSystem !== 'All') {
        const hasInSys = c.buyLocations.some(
          (l) => l.starSystem.toLowerCase() === catalogSystem.toLowerCase(),
        );
        if (!hasInSys) return false;
      }
      if (q) {
        const hitName = c.name.toLowerCase().includes(q);
        const hitCode = c.code?.toLowerCase().includes(q);
        const hitKind = c.kind.toLowerCase().includes(q);
        if (!hitName && !hitCode && !hitKind) return false;
      }
      return true;
    });
  }, [catalog, buyableOnly, lootableOnly, missionLootIndex, categoryFilter, catalogSystem, search]);

  const selectedEntry: CommodityCatalogEntry | null = useMemo(() => {
    if (catalog.length === 0) return null;
    if (selectedMaterialSlug) {
      const direct = market?.bySlug.get(selectedMaterialSlug.toLowerCase());
      if (direct) return direct;
      const byName = catalog.find(
        (c) => c.name.toLowerCase() === selectedMaterialSlug.toLowerCase(),
      );
      if (byName) return byName;
    }
    return filteredCatalog[0] || catalog[0] || null;
  }, [catalog, market, selectedMaterialSlug, filteredCatalog]);

  // Keep URL synced to /materials/<slug> (e.g. /materials/agricium) whenever a material is active
  useEffect(() => {
    if (!selectedEntry || rightMode !== 'detail') return;
    if (selectedMaterialSlug?.toLowerCase() !== selectedEntry.slug.toLowerCase()) {
      onSelectMaterialSlug(selectedEntry.slug, true);
    }
  }, [selectedEntry, selectedMaterialSlug, rightMode, onSelectMaterialSlug]);

  const activeManifestMaterialNames = useMemo(() => {
    const map = new Map<string, ShoppingListItem>();
    for (const it of shoppingItems) {
      if (it.kind === 'material' && it.status !== 'installed') {
        map.set(it.targetName.toLowerCase(), it);
      }
    }
    return map;
  }, [shoppingItems]);

  // Filtered buy locations for the currently selected material
  const selectedBuyLocations = useMemo(() => {
    if (!selectedEntry) return [];
    let list = [...selectedEntry.buyLocations];
    if (detailSystem !== 'All') {
      list = list.filter((l) => l.starSystem.toLowerCase() === detailSystem.toLowerCase());
    }
    if (inStockOnly) {
      list = list.filter((l) => {
        const calc = computeEffectiveCratePurchase(singleOrderQty, l.containerSizes);
        return l.scuAvailable >= calc.effectiveScu;
      });
    }
    const q = terminalSearch.trim().toLowerCase();
    if (q) {
      list = list.filter(
        (l) =>
          l.terminalName.toLowerCase().includes(q) ||
          l.locationName?.toLowerCase().includes(q) ||
          l.planetName?.toLowerCase().includes(q) ||
          l.moonName?.toLowerCase().includes(q) ||
          l.starSystem.toLowerCase().includes(q),
      );
    }
    list.sort((a, b) => {
      if (buySort === 'stock') {
        if (b.scuAvailable !== a.scuAvailable) return b.scuAvailable - a.scuAvailable;
        return a.priceBuy - b.priceBuy;
      }
      if (buySort === 'name') return a.terminalName.localeCompare(b.terminalName);
      const aTotal =
        a.priceBuy * computeEffectiveCratePurchase(singleOrderQty, a.containerSizes).effectiveScu;
      const bTotal =
        b.priceBuy * computeEffectiveCratePurchase(singleOrderQty, b.containerSizes).effectiveScu;
      if (aTotal !== bTotal) return aTotal - bTotal;
      return a.priceBuy - b.priceBuy;
    });
    return list;
  }, [selectedEntry, detailSystem, inStockOnly, singleOrderQty, terminalSearch, buySort]);

  const sellLocationAcceptsBox = (
    loc: { containerSizes: number[]; maxContainerSize?: number },
    boxSize: number | null,
  ): boolean => {
    if (boxSize == null) return true;
    if (loc.containerSizes.length > 0) {
      return loc.containerSizes.includes(boxSize);
    }
    if (loc.maxContainerSize != null) {
      return loc.maxContainerSize >= boxSize;
    }
    return true;
  };

  const selectedSellLocations = useMemo(() => {
    if (!selectedEntry) return [];
    let list = [...selectedEntry.sellLocations];
    if (detailSystem !== 'All') {
      list = list.filter((l) => l.starSystem.toLowerCase() === detailSystem.toLowerCase());
    }
    if (sellBoxSize != null && hideIncompatibleSell) {
      list = list.filter((l) => sellLocationAcceptsBox(l, sellBoxSize));
    }
    const q = terminalSearch.trim().toLowerCase();
    if (q) {
      list = list.filter(
        (l) =>
          l.terminalName.toLowerCase().includes(q) ||
          l.locationName?.toLowerCase().includes(q) ||
          l.planetName?.toLowerCase().includes(q) ||
          l.moonName?.toLowerCase().includes(q) ||
          l.starSystem.toLowerCase().includes(q),
      );
    }
    list.sort((a, b) => {
      if (sellSort === 'demand') {
        if (b.scuDemand !== a.scuDemand) return b.scuDemand - a.scuDemand;
        return b.priceSell - a.priceSell;
      }
      if (sellSort === 'name') return a.terminalName.localeCompare(b.terminalName);
      return b.priceSell - a.priceSell;
    });
    return list;
  }, [selectedEntry, detailSystem, sellBoxSize, hideIncompatibleSell, terminalSearch, sellSort]);

  // All mission cargo loot sources for the selected material
  const selectedAllLootMatches = useMemo(() => {
    if (!selectedEntry) return [];
    return missionLootIndex.byMaterialKey.get(normalizeLootMaterialKey(selectedEntry.name)) || [];
  }, [selectedEntry, missionLootIndex]);

  const lootSourceFilter: 'all' | MissionCargoLootSourceKind =
    lootFilterState.slug === selectedEntry?.slug ? lootFilterState.source : 'all';
  const lootVisibleLimit =
    lootFilterState.slug === selectedEntry?.slug ? lootFilterState.limit : 30;

  const lootSourceCounts = useMemo(() => {
    const counts: Record<MissionCargoLootSourceKind, number> = {
      salvage: 0,
      heist: 0,
      recover_cargo: 0,
      bounty: 0,
      combat: 0,
    };
    for (const m of selectedAllLootMatches) {
      counts[m.primarySourceKind]++;
    }
    return counts;
  }, [selectedAllLootMatches]);

  const selectedFilteredLootMatches = useMemo(() => {
    const q = terminalSearch.trim().toLowerCase();
    return selectedAllLootMatches.filter((entry) => {
      if (lootSourceFilter !== 'all' && entry.primarySourceKind !== lootSourceFilter) {
        return false;
      }
      if (detailSystem !== 'All') {
        const sysList = entry.mission.systems || [];
        if (sysList.length > 0 && !sysList.some((s) => s.toLowerCase() === detailSystem.toLowerCase())) {
          return false;
        }
      }
      if (q) {
        const m = entry.mission;
        const hitTitle = m.title.toLowerCase().includes(q);
        const hitFac = m.factionName?.toLowerCase().includes(q);
        const hitType = m.missionType.toLowerCase().includes(q);
        const hitShip = entry.matchedGroups.some(
          (g) =>
            g.shipPoolLabel?.toLowerCase().includes(q) ||
            g.exampleShips?.some((s) => s.toLowerCase().includes(q)),
        );
        if (!hitTitle && !hitFac && !hitType && !hitShip) return false;
      }
      return true;
    });
  }, [selectedAllLootMatches, lootSourceFilter, detailSystem, terminalSearch]);

  const detailSystemCounts = useMemo(() => {
    const counts: Record<SystemFilter, number> = { All: 0, Stanton: 0, Pyro: 0, Nyx: 0 };
    if (!selectedEntry) return counts;
    if (detailTab === 'loot') {
      counts.All = selectedAllLootMatches.length;
      for (const entry of selectedAllLootMatches) {
        const sysList = entry.mission.systems || [];
        if (sysList.length === 0) {
          counts.Stanton++;
          counts.Pyro++;
          counts.Nyx++;
        } else {
          if (sysList.includes('Stanton')) counts.Stanton++;
          if (sysList.includes('Pyro')) counts.Pyro++;
          if (sysList.includes('Nyx')) counts.Nyx++;
        }
      }
      return counts;
    }
    const locs = detailTab === 'buy' ? selectedEntry.buyLocations : selectedEntry.sellLocations;
    counts.All = locs.length;
    for (const l of locs) {
      if (l.starSystem === 'Stanton') counts.Stanton++;
      else if (l.starSystem === 'Pyro') counts.Pyro++;
      else if (l.starSystem === 'Nyx') counts.Nyx++;
    }
    return counts;
  }, [selectedEntry, detailTab, selectedAllLootMatches]);

  const basketNamesSet = useMemo(() => new Set(basket.map((b) => b.name)), [basket]);

  const toggleInBasket = (entry: CommodityCatalogEntry) => {
    setAddedFeedback(null);
    setBasket((prev) => {
      if (prev.some((b) => b.name === entry.name)) {
        return prev.filter((b) => b.name !== entry.name);
      }
      return [
        ...prev,
        {
          name: entry.name,
          slug: entry.slug,
          quantity: 10,
          selectedLocation: entry.buyLocations[0] || null,
        },
      ];
    });
  };

  const updateBasketQty = (name: string, qty: number) => {
    const safe = Math.max(1, Math.round(qty || 1));
    setBasket((prev) => prev.map((b) => (b.name === name ? { ...b, quantity: safe } : b)));
  };

  const selectBasketLocation = (name: string, loc: CommodityBuyLocation) => {
    setBasket((prev) =>
      prev.map((b) => (b.name === name ? { ...b, selectedLocation: loc } : b)),
    );
  };

  const basketHaulingItems: MissionHaulingItem[] = useMemo(
    () =>
      basket.map((b) => ({
        name: b.name,
        unit: 'SCU',
        minAmount: b.quantity,
      })),
    [basket],
  );

  const basketPlan = useMemo(
    () =>
      computeMultiMaterialSourcingPlan(basketHaulingItems, market, {
        systemFilter: basketSystem,
        inStockOnly: basketInStockOnly,
      }),
    [basketHaulingItems, market, basketSystem, basketInStockOnly],
  );

  const basketSummary = useMemo(() => {
    let totalCost = 0;
    let totalScu = 0;
    const stops = new Set<string>();
    let readyCount = 0;
    for (const b of basket) {
      if (!b.selectedLocation) continue;
      readyCount++;
      totalScu += b.quantity;
      totalCost += Math.round(b.selectedLocation.priceBuy * b.quantity);
      stops.add(`${b.selectedLocation.terminalId}::${b.selectedLocation.terminalName}`);
    }
    return { readyCount, totalScu, totalCost, stopCount: stops.size };
  }, [basket]);

  const handleAddSingleToManifest = (
    entry: CommodityCatalogEntry,
    loc: CommodityBuyLocation,
    qty: number,
  ) => {
    const calc = computeEffectiveCratePurchase(qty, loc.containerSizes);
    const safeQty = calc.effectiveScu;
    const now = new Date().toISOString();
    const shops = entry.buyLocations.map(commodityLocationToShopLocation);
    const poItem: ShoppingListItem = {
      id: `mat-${entry.slug}-${Date.now().toString(36)}`,
      kind: 'material',
      shipId: 'material-finder',
      shipName: 'Material Purchase Order',
      missionTitle: 'Material Finder Order',
      unit: 'SCU',
      targetName: entry.name,
      category: 'Misc',
      quantity: safeQty,
      unitPrice: loc.priceBuy,
      shops: shops.length > 0 ? shops : [commodityLocationToShopLocation(loc)],
      selectedShop: loc.terminalName,
      isLootOnly: false,
      status: 'planned',
      createdAt: now,
    };
    onSavePurchaseOrder([poItem]);
    const minNote = calc.adjustedForMin ? ` (${calc.minCrate} SCU min crate)` : '';
    setAddedFeedback(
      `Added ${safeQty} SCU ${entry.name}${minNote} at ${loc.terminalName} to Manifest.`,
    );
  };

  const handleCommitBasketOrder = () => {
    const now = new Date().toISOString();
    const entries: ShoppingListItem[] = [];
    for (const b of basket) {
      if (!b.selectedLocation) continue;
      const allLocs = lookupCommodityBuyLocations(market, b.name);
      const shops =
        allLocs.length > 0
          ? allLocs.map(commodityLocationToShopLocation)
          : [commodityLocationToShopLocation(b.selectedLocation)];
      entries.push({
        id: `mat-${b.slug}-${Date.now().toString(36)}`,
        kind: 'material',
        shipId: 'material-finder',
        shipName: 'Material Purchase Order',
        missionTitle: 'Material Finder Order',
        unit: 'SCU',
        targetName: b.name,
        category: 'Misc',
        quantity: b.quantity,
        unitPrice: b.selectedLocation.priceBuy,
        shops,
        selectedShop: b.selectedLocation.terminalName,
        isLootOnly: false,
        status: 'planned',
        createdAt: now,
      });
    }
    if (entries.length === 0) return;
    onSavePurchaseOrder(entries);
    setAddedFeedback(
      `Saved ${entries.length} ${entries.length === 1 ? 'material' : 'materials'} to your Manifest.`,
    );
  };

  const applyBasketAssignments = (
    pairs: Array<{ item: MissionHaulingItem; location: CommodityBuyLocation }>,
  ) => {
    const byName = new Map(pairs.map((p) => [p.item.name, p.location]));
    setBasket((prev) =>
      prev.map((b) => {
        const hit = byName.get(b.name);
        return hit ? { ...b, selectedLocation: hit } : b;
      }),
    );
  };

  return (
    <div className="space-y-5">
      {/* Page Header */}
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 pb-4 dark:border-fd-steel">
        <div>
          <div className="inline-flex items-center gap-2 font-display text-[11px] font-bold uppercase tracking-[0.12em] text-fd-vermilion">
            <Box className="h-3.5 w-3.5" />
            <span>Live Commodity &amp; Resource Index</span>
          </div>
          <h1 className="mt-1 font-display text-2xl font-bold uppercase tracking-[0.04em] text-fd-charcoal sm:text-3xl dark:text-fd-cream">
            Material Finder
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-fd-khaki">
            Find live Star Citizen buy &amp; sell terminals across Stanton, Pyro, and Nyx, or add multiple materials to your basket to find one-stop hubs and build a purchase order.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={refreshing || loading}
            onClick={handleRefresh}
            className="inline-flex items-center gap-1.5 rounded-[4px] border border-slate-300 bg-fd-cream-card px-3 py-2 font-display text-xs font-semibold uppercase tracking-[0.06em] text-fd-charcoal transition hover:border-fd-olive disabled:opacity-50 dark:border-fd-steel dark:bg-fd-carbon dark:text-fd-cream cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            Refresh UEX Prices
          </button>

          <button
            type="button"
            onClick={() => setRightMode((m) => (m === 'basket' ? 'detail' : 'basket'))}
            className={`inline-flex items-center gap-1.5 rounded-[4px] px-3.5 py-2 font-display text-xs font-bold uppercase tracking-[0.06em] transition cursor-pointer ${
              rightMode === 'basket'
                ? 'bg-fd-olive text-fd-cream'
                : basket.length > 0
                  ? 'bg-fd-vermilion text-fd-cream shadow-xs hover:bg-fd-vermilion-hover'
                  : 'border border-slate-300 bg-fd-cream-card text-fd-charcoal hover:border-fd-vermilion dark:border-fd-steel dark:bg-fd-carbon dark:text-fd-cream'
            }`}
          >
            <Route className="h-3.5 w-3.5" />
            <span>Multi-Material Planner</span>
            {basket.length > 0 && (
              <span className="rounded-[2px] bg-fd-charcoal/25 px-1.5 py-0.5 font-mono text-[10px] leading-none">
                {basket.length}
              </span>
            )}
          </button>
        </div>
      </div>

      {/* Feedback Banner */}
      {addedFeedback && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-[5px] border border-emerald-600/40 bg-emerald-600/12 px-4 py-2.5 text-xs text-emerald-800 dark:border-emerald-500/40 dark:bg-emerald-500/15 dark:text-emerald-300">
          <span className="inline-flex items-center gap-2 font-semibold">
            <CheckCircle2 className="h-4 w-4" />
            {addedFeedback}
          </span>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={onOpenShoppingList}
              className="inline-flex items-center gap-1 font-display text-[11px] font-bold uppercase tracking-[0.06em] underline hover:text-fd-vermilion cursor-pointer"
            >
              Open Manifest
              <ArrowUpRight className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setAddedFeedback(null)}
              className="text-slate-500 hover:text-fd-charcoal dark:text-fd-khaki cursor-pointer"
              aria-label="Dismiss notification"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {loading ? (
        <div className="flex flex-col items-center justify-center rounded-[6px] border border-slate-200 bg-fd-cream-card py-20 text-slate-500 dark:border-fd-steel dark:bg-fd-carbon dark:text-fd-khaki">
          <Loader2 className="h-8 w-8 animate-spin text-fd-vermilion" />
          <p className="mt-3 font-display text-xs font-bold uppercase tracking-[0.09em]">
            Loading Live UEX Commodity Catalog...
          </p>
        </div>
      ) : error && !market ? (
        <div className="rounded-[6px] border border-fd-vermilion/45 bg-fd-cream-card p-10 text-center dark:bg-fd-carbon">
          <AlertTriangle className="mx-auto mb-3 h-7 w-7 text-fd-vermilion" />
          <h2 className="font-display text-lg font-bold uppercase text-fd-charcoal dark:text-fd-cream">
            Commodity Market Unavailable
          </h2>
          <p className="mt-1 text-sm text-slate-500 dark:text-fd-khaki">{error}</p>
          <button
            type="button"
            onClick={handleRefresh}
            className="mt-4 rounded-[4px] bg-fd-vermilion px-4 py-2 font-display text-xs font-bold uppercase text-fd-cream hover:bg-fd-vermilion-hover cursor-pointer"
          >
            Retry
          </button>
        </div>
      ) : (
        <div className="grid gap-5 lg:grid-cols-[370px_minmax(0,1fr)] xl:grid-cols-[410px_minmax(0,1fr)] lg:items-start">
          {/* LEFT COLUMN: Searchable Commodity Catalog */}
          <aside className="overflow-hidden rounded-[6px] border border-slate-200 bg-fd-cream-card dark:border-fd-steel dark:bg-fd-carbon">
            <div className="space-y-3 border-b border-slate-200 bg-fd-cream-subtle/60 p-4 dark:border-fd-steel dark:bg-fd-charcoal/80">
              {/* Search */}
              <div className="relative">
                <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400 dark:text-fd-khaki" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search material (e.g. Hephaestanite, Bexalite)..."
                  className="w-full rounded-[4px] border border-slate-200 bg-fd-cream-card py-2 pr-8 pl-9 text-sm text-fd-charcoal placeholder:text-slate-400 focus:border-fd-vermilion focus:outline-none dark:border-fd-steel dark:bg-fd-carbon dark:text-fd-cream dark:placeholder:text-fd-khaki"
                />
                {search && (
                  <button
                    type="button"
                    onClick={() => setSearch('')}
                    className="absolute top-1/2 right-2.5 -translate-y-1/2 text-slate-400 hover:text-fd-charcoal dark:text-fd-khaki dark:hover:text-fd-cream cursor-pointer"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>

              {/* Category + Buyable / Lootable Toggles */}
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={categoryFilter}
                  onChange={(e) => setCategoryFilter(e.target.value)}
                  aria-label="Filter by material category"
                  className="min-w-0 flex-1 rounded-[4px] border border-slate-200 bg-fd-cream-card px-2.5 py-1.5 font-display text-xs font-semibold uppercase text-fd-charcoal focus:border-fd-vermilion focus:outline-none dark:border-fd-steel dark:bg-fd-carbon dark:text-fd-cream cursor-pointer"
                >
                  <option value="All">All Categories ({catalog.length})</option>
                  {categories.map(([cat, cnt]) => (
                    <option key={cat} value={cat}>
                      {cat} ({cnt})
                    </option>
                  ))}
                </select>

                <button
                  type="button"
                  onClick={() => setBuyableOnly((v) => !v)}
                  className={`shrink-0 rounded-[4px] border px-2 py-1.5 font-display text-[10px] font-bold uppercase tracking-[0.05em] transition cursor-pointer ${
                    buyableOnly
                      ? 'border-emerald-600 bg-emerald-600/15 text-emerald-700 dark:border-emerald-500/60 dark:text-emerald-300'
                      : 'border-slate-200 bg-fd-cream-card text-slate-600 dark:border-fd-steel dark:bg-fd-carbon dark:text-fd-khaki'
                  }`}
                >
                  Buyable
                </button>

                {missionLootIndex.materials.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setLootableOnly((v) => {
                        const next = !v;
                        if (next) setBuyableOnly(false);
                        return next;
                      });
                    }}
                    className={`shrink-0 rounded-[4px] border px-2 py-1.5 font-display text-[10px] font-bold uppercase tracking-[0.05em] transition cursor-pointer ${
                      lootableOnly
                        ? 'border-fd-vermilion bg-fd-vermilion/15 text-fd-vermilion dark:text-orange-300'
                        : 'border-slate-200 bg-fd-cream-card text-slate-600 dark:border-fd-steel dark:bg-fd-carbon dark:text-fd-khaki'
                    }`}
                    title="Show only materials that can be looted from Salvage or Mission ships"
                  >
                    Mission Loot
                  </button>
                )}
              </div>

              {/* Star System Filter Chips */}
              <div className="flex flex-wrap items-center gap-1.5">
                {STAR_SYSTEMS.map((sys) => (
                  <button
                    key={sys}
                    type="button"
                    onClick={() => setCatalogSystem(sys)}
                    className={`rounded-[3px] border px-2 py-0.5 font-display text-[10px] font-bold uppercase tracking-[0.06em] transition cursor-pointer ${
                      catalogSystem === sys
                        ? 'border-fd-vermilion bg-fd-vermilion text-fd-cream'
                        : 'border-slate-200 bg-fd-cream-card text-slate-600 hover:border-fd-olive dark:border-fd-steel dark:bg-fd-carbon dark:text-fd-khaki'
                    }`}
                  >
                    {sys === 'All' ? 'All Systems' : sys}
                  </button>
                ))}
                <span className="ml-auto font-mono text-[10px] text-slate-500 dark:text-fd-khaki">
                  {filteredCatalog.length} shown
                </span>
              </div>
            </div>

            {/* Catalog List */}
            <div className="max-h-[68vh] divide-y divide-slate-200/70 overflow-y-auto dark:divide-fd-steel/70">
              {filteredCatalog.length === 0 ? (
                <div className="p-8 text-center text-xs text-slate-500 dark:text-fd-khaki">
                  No materials match your current filters.
                </div>
              ) : (
                filteredCatalog.map((entry) => {
                  const isSelected =
                    rightMode === 'detail' && selectedEntry?.slug === entry.slug;
                  const inBasket = basketNamesSet.has(entry.name);
                  const inManifest = activeManifestMaterialNames.has(entry.name.toLowerCase());
                  const lootEntries =
                    missionLootIndex.byMaterialKey.get(normalizeLootMaterialKey(entry.name)) || [];
                  const salvageLootCount = lootEntries.filter(
                    (m) => m.primarySourceKind === 'salvage',
                  ).length;

                  return (
                    <div
                      key={entry.slug}
                      className={`flex items-center justify-between gap-2 px-3.5 py-2.5 transition ${
                        isSelected
                          ? 'bg-fd-olive/14 border-l-3 border-l-fd-vermilion dark:bg-fd-olive/25'
                          : 'hover:bg-fd-cream-subtle/60 dark:hover:bg-fd-steel/40'
                      }`}
                    >
                      <a
                        href={buildAppUrl({ page: 'materials', materialSlug: entry.slug })}
                        onClick={(e) => {
                          if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0)
                            return;
                          e.preventDefault();
                          setRightMode('detail');
                          onSelectMaterialSlug(entry.slug);
                        }}
                        className="min-w-0 flex-1 text-left cursor-pointer"
                      >
                        <div className="flex items-center gap-1.5">
                          <span className="truncate font-display text-sm font-bold text-fd-charcoal dark:text-fd-cream">
                            {entry.name}
                          </span>
                          {entry.code && (
                            <span className="rounded-[2px] bg-slate-200/70 px-1 py-0.2 font-mono text-[9px] font-bold text-slate-600 dark:bg-fd-steel dark:text-fd-khaki">
                              {entry.code}
                            </span>
                          )}
                          {entry.isIllegal && (
                            <span className="rounded-[2px] bg-fd-vermilion/15 px-1 py-0.2 font-display text-[9px] font-bold uppercase text-fd-vermilion dark:text-red-300">
                              Illegal
                            </span>
                          )}
                          {inManifest && (
                            <span className="rounded-[2px] bg-emerald-600/15 px-1 py-0.2 font-mono text-[9px] font-bold text-emerald-700 dark:text-emerald-300">
                              PO
                            </span>
                          )}
                          {lootEntries.length > 0 && (
                            <span
                              className="rounded-[2px] border border-fd-vermilion/35 bg-fd-vermilion/10 px-1 py-0.2 font-mono text-[9px] font-bold text-fd-vermilion dark:text-orange-300"
                              title={`Lootable from ${lootEntries.length} missions${salvageLootCount > 0 ? ` (${salvageLootCount} Salvage)` : ''}`}
                            >
                              {salvageLootCount > 0 ? 'Salvage/Loot' : 'Loot'}
                            </span>
                          )}
                        </div>

                        <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[11px] text-slate-500 dark:text-fd-khaki">
                          <span>{entry.kind}</span>
                          <span>·</span>
                          {entry.lowestBuyPrice != null ? (
                            <span className="font-mono font-semibold text-amber-700 dark:text-amber-400">
                              from {entry.lowestBuyPrice.toLocaleString()} aUEC ({entry.buyLocations.length})
                            </span>
                          ) : (
                            <span className="italic">Not sold at terminals</span>
                          )}
                        </div>
                      </a>

                      {/* Quick add/remove for Multi-Material Basket */}
                      {entry.buyLocations.length > 0 && (
                        <button
                          type="button"
                          onClick={() => toggleInBasket(entry)}
                          className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-[4px] border transition cursor-pointer ${
                            inBasket
                              ? 'border-emerald-600 bg-emerald-600 text-fd-cream'
                              : 'border-slate-300 bg-fd-cream-card text-slate-600 hover:border-fd-vermilion hover:text-fd-vermilion dark:border-fd-steel dark:bg-fd-carbon dark:text-fd-khaki dark:hover:text-fd-cream'
                          }`}
                          title={
                            inBasket
                              ? `Remove ${entry.name} from Multi-Material Planner`
                              : `Add ${entry.name} to Multi-Material Planner`
                          }
                        >
                          {inBasket ? <Check className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
                        </button>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </aside>

          {/* RIGHT COLUMN: Selected Material Detail OR Multi-Material Basket Planner */}
          <div className="space-y-5">
            {rightMode === 'basket' ? (
              /* ============================================================== */
              /* MULTI-MATERIAL BASKET PLANNER                                  */
              /* ============================================================== */
              <section className="overflow-hidden rounded-[6px] border border-slate-200 bg-fd-cream-card dark:border-fd-steel dark:bg-fd-carbon">
                <div className="flex h-[3px] w-full bg-slate-200 dark:bg-fd-steel">
                  <div className="w-36 bg-fd-vermilion" />
                  <div className="w-24 bg-fd-olive" />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-fd-cream-subtle/70 px-5 py-4 dark:border-fd-steel dark:bg-fd-charcoal/85">
                  <div>
                    <div className="inline-flex items-center gap-1.5 font-display text-[10px] font-bold uppercase tracking-[0.1em] text-fd-vermilion">
                      <Route className="h-3.5 w-3.5" />
                      <span>Multi-Material Sourcing Planner</span>
                    </div>
                    <h2 className="mt-0.5 font-display text-xl font-bold uppercase tracking-[0.03em] text-fd-charcoal dark:text-fd-cream">
                      Source Together ({basket.length} {basket.length === 1 ? 'Material' : 'Materials'})
                    </h2>
                  </div>

                  <div className="flex items-center gap-2">
                    {basket.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setBasket([])}
                        className="rounded-[4px] border border-slate-300 bg-fd-cream-card px-2.5 py-1.5 font-display text-[11px] font-semibold uppercase text-slate-500 hover:border-fd-vermilion hover:text-fd-vermilion dark:border-fd-steel dark:bg-fd-carbon dark:text-fd-khaki cursor-pointer"
                      >
                        Clear Basket
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setRightMode('detail')}
                      className="rounded-[4px] border border-slate-300 bg-fd-cream-card px-3 py-1.5 font-display text-[11px] font-bold uppercase text-fd-charcoal hover:border-fd-olive dark:border-fd-steel dark:bg-fd-carbon dark:text-fd-cream cursor-pointer"
                    >
                      Back to Material
                    </button>
                  </div>
                </div>

                {basket.length === 0 ? (
                  <div className="p-12 text-center">
                    <Layers className="mx-auto mb-3 h-8 w-8 text-slate-400 dark:text-fd-khaki" />
                    <h3 className="font-display text-base font-bold uppercase text-fd-charcoal dark:text-fd-cream">
                      Your Multi-Material Basket Is Empty
                    </h3>
                    <p className="mx-auto mt-1.5 max-w-md text-xs text-slate-500 dark:text-fd-khaki">
                      Click the <strong>+</strong> button next to any materials in the left list (e.g.
                      Bexalite, Hephaestanite, Iron, Copper) to find stations that sell them together
                      and generate a combined Purchase Order.
                    </p>
                  </div>
                ) : (
                  <div className="space-y-5 p-5">
                    {/* System Filter Bar */}
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {STAR_SYSTEMS.map((sys) => (
                          <button
                            key={sys}
                            type="button"
                            onClick={() => setBasketSystem(sys)}
                            className={`rounded-[3px] border px-2.5 py-1 font-display text-[11px] font-bold uppercase tracking-[0.06em] transition cursor-pointer ${
                              basketSystem === sys
                                ? 'border-fd-vermilion bg-fd-vermilion text-fd-cream'
                                : 'border-slate-200 bg-fd-cream-subtle/60 text-slate-600 hover:border-fd-olive dark:border-fd-steel dark:bg-fd-charcoal dark:text-fd-khaki'
                            }`}
                          >
                            {sys === 'All' ? 'All Systems' : sys}
                          </button>
                        ))}
                        <button
                          type="button"
                          onClick={() => setBasketInStockOnly((v) => !v)}
                          className={`inline-flex items-center gap-1 rounded-[3px] border px-2.5 py-1 font-display text-[11px] font-bold uppercase transition cursor-pointer ${
                            basketInStockOnly
                              ? 'border-emerald-600 bg-emerald-600/15 text-emerald-700 dark:border-emerald-500/60 dark:text-emerald-300'
                              : 'border-slate-200 bg-fd-cream-subtle/60 text-slate-600 dark:border-fd-steel dark:bg-fd-charcoal dark:text-fd-khaki'
                          }`}
                        >
                          <CheckCircle2 className="h-3 w-3" />
                          Enough Stock
                        </button>
                      </div>
                    </div>

                    {/* Combined Hubs */}
                    {basketPlan.combinedHubs.length > 0 && (
                      <div className="space-y-2.5">
                        <div className="inline-flex items-center gap-2 font-display text-xs font-bold uppercase tracking-[0.08em] text-fd-charcoal dark:text-fd-cream">
                          <Sparkles className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                          <span>Buy Together · Combined Hubs</span>
                        </div>

                        {basketPlan.combinedHubs.slice(0, 5).map((hub) => {
                          const isFull = hub.covered.length === basket.length;
                          return (
                            <div
                              key={`${hub.terminalId}-${hub.terminalName}`}
                              className={`overflow-hidden rounded-[5px] border ${
                                isFull
                                  ? 'border-emerald-600/45 bg-emerald-600/6 dark:border-emerald-500/40 dark:bg-emerald-500/8'
                                  : 'border-slate-200 bg-fd-cream-subtle/50 dark:border-fd-steel dark:bg-fd-charcoal/70'
                              }`}
                            >
                              <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span
                                    className={`rounded-[2px] px-2 py-0.5 font-display text-[10px] font-bold uppercase ${
                                      isFull
                                        ? 'bg-emerald-600 text-fd-cream'
                                        : 'bg-fd-olive text-fd-cream'
                                    }`}
                                  >
                                    {isFull
                                      ? `One-Stop (${hub.covered.length}/${basket.length})`
                                      : `${hub.covered.length}/${basket.length} Materials`}
                                  </span>
                                  <span className="font-display text-base font-bold text-fd-charcoal dark:text-fd-cream">
                                    {hub.terminalName}
                                  </span>
                                  <span className="rounded-[2px] border border-fd-olive/40 bg-fd-olive/12 px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase text-fd-olive dark:border-fd-olive-pale/35 dark:bg-fd-olive/30 dark:text-fd-cream">
                                    {hub.starSystem}
                                  </span>
                                </div>

                                <div className="flex items-center gap-3">
                                  <span className="font-mono text-sm font-bold text-amber-700 dark:text-amber-400">
                                    {hub.totalCost.toLocaleString()} aUEC
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => applyBasketAssignments(hub.covered)}
                                    className="rounded-[4px] bg-fd-vermilion px-3 py-1.5 font-display text-xs font-bold uppercase text-fd-cream hover:bg-fd-vermilion-hover cursor-pointer"
                                  >
                                    Select Stop
                                  </button>
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {/* Optimal Fewest-Stops Route */}
                    {basketPlan.optimalStops.length > 1 && (
                      <div className="overflow-hidden rounded-[5px] border border-fd-olive/45 bg-fd-olive/8 dark:border-fd-olive-pale/35 dark:bg-fd-olive/18">
                        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-fd-olive/25 px-4 py-3">
                          <div className="inline-flex items-center gap-2 font-display text-xs font-bold uppercase tracking-[0.08em] text-fd-charcoal dark:text-fd-cream">
                            <Route className="h-4 w-4 text-fd-olive dark:text-fd-olive-pale" />
                            <span>
                              Fewest-Stops Route · {basketPlan.optimalStops.length} Stops (
                              {basketPlan.optimalTotalCost.toLocaleString()} aUEC)
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() =>
                              applyBasketAssignments(
                                basketPlan.optimalStops.flatMap((s) => s.items),
                              )
                            }
                            className="rounded-[4px] bg-fd-olive px-3 py-1.5 font-display text-xs font-bold uppercase text-fd-cream hover:bg-fd-olive-soft cursor-pointer"
                          >
                            Apply Optimal Route
                          </button>
                        </div>
                        <div className="divide-y divide-fd-olive/15 px-4 py-1">
                          {basketPlan.optimalStops.map((stop, idx) => (
                            <div
                              key={`${stop.terminalId}-${stop.terminalName}`}
                              className="flex items-center justify-between gap-2 py-2 text-xs"
                            >
                              <div>
                                <span className="mr-2 inline-flex h-5 w-5 items-center justify-center rounded-full bg-fd-olive font-mono text-[10px] font-bold text-fd-cream">
                                  {idx + 1}
                                </span>
                                <strong className="text-fd-charcoal dark:text-fd-cream">
                                  {stop.terminalName}
                                </strong>{' '}
                                <span className="font-mono text-[10px] text-fd-olive dark:text-fd-olive-pale">
                                  ({stop.starSystem})
                                </span>{' '}
                                — {stop.items.map((c) => `${c.item.minAmount} SCU ${c.item.name}`).join(', ')}
                              </div>
                              <span className="font-mono font-bold text-amber-700 dark:text-amber-300">
                                {stop.stopCost.toLocaleString()} aUEC
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Basket Line Items */}
                    <div className="space-y-2">
                      {basket.map((b) => {
                        const locs = lookupCommodityBuyLocations(market, b.name).filter((l) => {
                          if (
                            basketSystem !== 'All' &&
                            l.starSystem.toLowerCase() !== basketSystem.toLowerCase()
                          ) {
                            return false;
                          }
                          if (basketInStockOnly && l.scuAvailable < b.quantity) return false;
                          return true;
                        });
                        const expanded = expandedBasketItem === b.name;

                        return (
                          <div
                            key={b.name}
                            className="overflow-hidden rounded-[5px] border border-slate-200 bg-fd-cream-subtle/40 dark:border-fd-steel dark:bg-fd-charcoal/70"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5">
                              <div className="flex min-w-0 items-center gap-2.5">
                                <span className="font-display text-sm font-bold text-fd-charcoal dark:text-fd-cream">
                                  {b.name}
                                </span>
                                <input
                                  type="number"
                                  min={1}
                                  max={9999}
                                  value={b.quantity}
                                  onChange={(e) => updateBasketQty(b.name, Number(e.target.value))}
                                  aria-label={`${b.name} SCU`}
                                  className="w-16 rounded-[3px] border border-slate-300 bg-fd-cream-card px-1.5 py-0.5 text-right font-mono text-xs font-bold text-fd-charcoal dark:border-fd-steel dark:bg-fd-carbon dark:text-fd-cream"
                                />
                                <span className="font-mono text-[11px] text-slate-500 dark:text-fd-khaki">
                                  SCU
                                </span>
                                {b.selectedLocation && (
                                  <span className="inline-flex items-center gap-1 text-xs font-medium text-fd-olive dark:text-fd-olive-pale">
                                    <MapPin className="h-3 w-3" />
                                    {b.selectedLocation.terminalName} ({b.selectedLocation.starSystem})
                                  </span>
                                )}
                              </div>

                              <div className="flex items-center gap-2">
                                {b.selectedLocation && (
                                  <span className="font-mono text-xs font-bold text-amber-700 dark:text-amber-400">
                                    {Math.round(
                                      b.selectedLocation.priceBuy * b.quantity,
                                    ).toLocaleString()}{' '}
                                    aUEC
                                  </span>
                                )}
                                <button
                                  type="button"
                                  onClick={() =>
                                    setExpandedBasketItem(expanded ? null : b.name)
                                  }
                                  className="inline-flex items-center gap-1 rounded-[3px] border border-slate-300 bg-fd-cream-card px-2 py-1 font-display text-[10px] font-bold uppercase text-fd-charcoal dark:border-fd-steel dark:bg-fd-carbon dark:text-fd-cream cursor-pointer"
                                >
                                  {locs.length} shops
                                  {expanded ? (
                                    <ChevronUp className="h-3 w-3" />
                                  ) : (
                                    <ChevronDown className="h-3 w-3" />
                                  )}
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setBasket((prev) => prev.filter((x) => x.name !== b.name))
                                  }
                                  className="rounded p-1 text-slate-400 hover:text-fd-vermilion cursor-pointer"
                                  aria-label={`Remove ${b.name}`}
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              </div>
                            </div>

                            {expanded && (
                              <div className="grid max-h-48 gap-1.5 overflow-y-auto border-t border-slate-200 bg-fd-cream-card/70 p-3 sm:grid-cols-2 dark:border-fd-steel dark:bg-fd-carbon/70">
                                {locs.map((loc) => {
                                  const active =
                                    b.selectedLocation?.terminalId === loc.terminalId &&
                                    b.selectedLocation?.terminalName === loc.terminalName;
                                  return (
                                    <button
                                      key={`${loc.terminalId}-${loc.terminalName}`}
                                      type="button"
                                      onClick={() => selectBasketLocation(b.name, loc)}
                                      className={`flex items-center justify-between gap-2 rounded-[4px] border px-2.5 py-2 text-left text-xs transition cursor-pointer ${
                                        active
                                          ? 'border-fd-vermilion bg-fd-vermilion/10'
                                          : 'border-slate-200 bg-fd-cream-subtle/50 hover:border-fd-olive dark:border-fd-steel dark:bg-fd-charcoal'
                                      }`}
                                    >
                                      <div className="min-w-0">
                                        <div className="truncate font-semibold text-fd-charcoal dark:text-fd-cream">
                                          {loc.terminalName}
                                        </div>
                                        <div className="font-mono text-[10px] text-slate-500 dark:text-fd-khaki">
                                          {loc.starSystem} · {loc.scuAvailable} SCU
                                        </div>
                                      </div>
                                      <span className="shrink-0 font-mono font-bold text-amber-700 dark:text-amber-300">
                                        {Math.round(loc.priceBuy * b.quantity).toLocaleString()}
                                      </span>
                                    </button>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>

                    {/* Commit Basket Order Footer */}
                    <div className="flex flex-wrap items-center justify-between gap-3 rounded-[5px] border border-slate-200 bg-fd-cream-subtle/80 px-4 py-3 dark:border-fd-steel dark:bg-fd-charcoal">
                      <div className="flex flex-wrap items-center gap-3 text-xs">
                        <span className="font-mono font-bold text-fd-charcoal dark:text-fd-cream">
                          {basketSummary.readyCount} materials ({basketSummary.totalScu} SCU)
                        </span>
                        <span className="font-mono text-slate-500 dark:text-fd-khaki">
                          · {basketSummary.stopCount}{' '}
                          {basketSummary.stopCount === 1 ? 'stop' : 'stops'}
                        </span>
                        <span className="inline-flex items-center gap-1 font-mono text-sm font-bold text-amber-700 dark:text-amber-400">
                          <Coins className="h-3.5 w-3.5" />
                          {basketSummary.totalCost.toLocaleString()} aUEC
                        </span>
                      </div>

                      <button
                        type="button"
                        disabled={basketSummary.readyCount === 0}
                        onClick={handleCommitBasketOrder}
                        className="inline-flex items-center gap-1.5 rounded-[4px] bg-fd-vermilion px-4 py-2 font-display text-xs font-bold uppercase tracking-[0.06em] text-fd-cream shadow-xs transition hover:bg-fd-vermilion-hover disabled:opacity-40 cursor-pointer"
                      >
                        <ShoppingCart className="h-3.5 w-3.5" />
                        Add All to Manifest
                      </button>
                    </div>
                  </div>
                )}
              </section>
            ) : selectedEntry ? (
              /* ============================================================== */
              /* SINGLE MATERIAL DETAIL VIEW                                    */
              /* ============================================================== */
              <section className="overflow-hidden rounded-[6px] border border-slate-200 bg-fd-cream-card dark:border-fd-steel dark:bg-fd-carbon">
                <div className="flex h-[3px] w-full bg-slate-200 dark:bg-fd-steel">
                  <div className="w-36 bg-fd-vermilion" />
                  <div className="w-24 bg-fd-olive" />
                </div>

                {/* Material Hero */}
                <div className="border-b border-slate-200 bg-fd-cream-subtle/60 p-5 dark:border-fd-steel dark:bg-fd-charcoal/80">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2 font-display text-[11px] font-bold uppercase tracking-[0.1em]">
                        <span className="text-fd-vermilion">{selectedEntry.kind}</span>
                        {selectedEntry.code && (
                          <>
                            <span className="text-slate-300 dark:text-fd-steel">/</span>
                            <span className="font-mono text-fd-charcoal dark:text-fd-cream">
                              {selectedEntry.code}
                            </span>
                          </>
                        )}
                        {selectedEntry.isIllegal && (
                          <span className="inline-flex items-center gap-1 rounded-[2px] border border-fd-vermilion/45 bg-fd-vermilion/15 px-1.5 py-0.5 text-[10px] text-fd-vermilion dark:text-red-300">
                            <ShieldAlert className="h-3 w-3" />
                            Illegal
                          </span>
                        )}
                        {selectedEntry.isRaw && (
                          <span className="rounded-[2px] border border-slate-300 bg-fd-cream-card px-1.5 py-0.5 font-mono text-[10px] text-slate-600 dark:border-fd-steel dark:bg-fd-carbon dark:text-fd-khaki">
                            Raw Ore
                          </span>
                        )}
                      </div>

                      <h2 className="mt-1 font-display text-2xl font-bold uppercase tracking-[0.03em] text-fd-charcoal sm:text-3xl dark:text-fd-cream">
                        {selectedEntry.name}
                      </h2>
                    </div>

                    {selectedEntry.buyLocations.length > 0 && (
                      <button
                        type="button"
                        onClick={() => toggleInBasket(selectedEntry)}
                        className={`inline-flex items-center gap-1.5 rounded-[4px] border px-3 py-1.5 font-display text-xs font-bold uppercase tracking-[0.05em] transition cursor-pointer ${
                          basketNamesSet.has(selectedEntry.name)
                            ? 'border-emerald-600 bg-emerald-600/15 text-emerald-700 dark:text-emerald-300'
                            : 'border-fd-olive/50 bg-fd-olive/12 text-fd-olive hover:bg-fd-olive hover:text-fd-cream dark:border-fd-olive-pale/40 dark:bg-fd-olive/25 dark:text-fd-cream'
                        }`}
                      >
                        {basketNamesSet.has(selectedEntry.name) ? (
                          <>
                            <Check className="h-3.5 w-3.5" />
                            In Multi-Material Basket
                          </>
                        ) : (
                          <>
                            <Plus className="h-3.5 w-3.5" />
                            Add to Multi-Material Basket
                          </>
                        )}
                      </button>
                    )}
                  </div>

                  {/* Quick Stats Strip */}
                  <div className="mt-4 grid grid-cols-2 gap-3 border-t border-slate-200/80 pt-4 sm:grid-cols-4 dark:border-fd-steel">
                    <div>
                      <div className="font-mono text-[10px] uppercase tracking-[0.08em] text-slate-500 dark:text-fd-khaki">
                        Lowest Buy
                      </div>
                      <div className="mt-0.5 font-mono text-base font-bold tabular-nums text-amber-700 dark:text-amber-400">
                        {selectedEntry.lowestBuyPrice != null
                          ? `${selectedEntry.lowestBuyPrice.toLocaleString()} aUEC`
                          : '—'}
                      </div>
                    </div>
                    <div>
                      <div className="font-mono text-[10px] uppercase tracking-[0.08em] text-slate-500 dark:text-fd-khaki">
                        Best Sell
                      </div>
                      <div className="mt-0.5 font-mono text-base font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
                        {selectedEntry.highestSellPrice != null
                          ? `${selectedEntry.highestSellPrice.toLocaleString()} aUEC`
                          : '—'}
                      </div>
                    </div>
                    <div>
                      <div className="font-mono text-[10px] uppercase tracking-[0.08em] text-slate-500 dark:text-fd-khaki">
                        Buy Terminals
                      </div>
                      <div className="mt-0.5 font-mono text-base font-bold tabular-nums text-fd-charcoal dark:text-fd-cream">
                        {selectedEntry.buyLocations.length}{' '}
                        <span className="text-xs font-normal text-slate-500 dark:text-fd-khaki">
                          ({selectedEntry.buySystems.join(', ') || 'None'})
                        </span>
                      </div>
                    </div>
                    <div>
                      <div className="font-mono text-[10px] uppercase tracking-[0.08em] text-slate-500 dark:text-fd-khaki">
                        Mission Ship Loot
                      </div>
                      {selectedAllLootMatches.length > 0 ? (
                        <button
                          type="button"
                          onClick={() => handleSelectDetailTab('loot')}
                          className="mt-0.5 inline-flex items-baseline gap-1 font-mono text-base font-bold tabular-nums text-fd-vermilion hover:underline dark:text-orange-300 cursor-pointer"
                        >
                          <span>{selectedAllLootMatches.length}</span>
                          <span className="text-xs font-normal text-slate-500 dark:text-fd-khaki">
                            {lootSourceCounts.salvage > 0
                              ? `(${lootSourceCounts.salvage} salvage)`
                              : lootSourceCounts.heist > 0
                                ? `(${lootSourceCounts.heist} heist)`
                                : 'missions'}
                          </span>
                        </button>
                      ) : (
                        <div className="mt-0.5 font-mono text-base font-bold text-slate-400 dark:text-fd-khaki/60">
                          None
                        </div>
                      )}
                    </div>
                  </div>
                </div>

                {/* Buy / Sell / Salvage & Mission Loot Sub-Tabs + Filters */}
                <div className="space-y-3.5 border-b border-slate-200 bg-fd-cream-card px-5 py-4 dark:border-fd-steel dark:bg-fd-carbon">
                  <div className="flex flex-wrap items-center justify-between gap-2.5">
                    <div className="inline-flex flex-wrap rounded-[4px] border border-slate-200 bg-fd-cream-subtle/80 p-1 dark:border-fd-steel dark:bg-fd-charcoal">
                      <button
                        type="button"
                        onClick={() => handleSelectDetailTab('buy')}
                        className={`inline-flex items-center gap-1.5 rounded-[3px] px-3 py-1 font-display text-xs font-bold uppercase tracking-[0.06em] transition cursor-pointer ${
                          detailTab === 'buy'
                            ? 'bg-fd-olive text-fd-cream'
                            : 'text-slate-600 hover:text-fd-charcoal dark:text-fd-khaki dark:hover:text-fd-cream'
                        }`}
                      >
                        <ShoppingCart className="h-3.5 w-3.5" />
                        Where to Buy ({selectedEntry.buyLocations.length})
                      </button>
                      <button
                        type="button"
                        onClick={() => handleSelectDetailTab('sell')}
                        className={`inline-flex items-center gap-1.5 rounded-[3px] px-3 py-1 font-display text-xs font-bold uppercase tracking-[0.06em] transition cursor-pointer ${
                          detailTab === 'sell'
                            ? 'bg-fd-olive text-fd-cream'
                            : 'text-slate-600 hover:text-fd-charcoal dark:text-fd-khaki dark:hover:text-fd-cream'
                        }`}
                      >
                        <TrendingUp className="h-3.5 w-3.5" />
                        Where to Sell ({selectedEntry.sellLocations.length})
                      </button>
                      <button
                        type="button"
                        onClick={() => handleSelectDetailTab('loot')}
                        className={`inline-flex items-center gap-1.5 rounded-[3px] px-3 py-1 font-display text-xs font-bold uppercase tracking-[0.06em] transition cursor-pointer ${
                          detailTab === 'loot'
                            ? 'bg-fd-vermilion text-fd-cream'
                            : selectedAllLootMatches.length > 0
                              ? 'text-fd-vermilion hover:bg-fd-vermilion/10 dark:text-orange-300'
                              : 'text-slate-500 hover:text-fd-charcoal dark:text-fd-khaki dark:hover:text-fd-cream'
                        }`}
                      >
                        <Package className="h-3.5 w-3.5" />
                        Mission &amp; Salvage Loot ({selectedAllLootMatches.length})
                      </button>
                    </div>
                  </div>

                  {/* Prominent Order SCU Bar */}
                  {detailTab === 'buy' && (
                    <div className="flex flex-wrap items-center justify-between gap-3 rounded-[5px] border border-fd-vermilion/40 bg-fd-vermilion/6 px-4 py-3 dark:border-fd-vermilion/45 dark:bg-fd-vermilion/12">
                      <div className="flex flex-wrap items-center gap-3">
                        <label
                          htmlFor="mf-order-qty"
                          className="font-display text-xs font-bold uppercase tracking-[0.09em] text-fd-charcoal dark:text-fd-cream"
                        >
                          Order Quantity
                        </label>

                        <div className="inline-flex items-center rounded-[5px] border-2 border-fd-vermilion/70 bg-fd-cream-card shadow-xs focus-within:border-fd-vermilion focus-within:ring-2 focus-within:ring-fd-vermilion/25 dark:bg-fd-charcoal">
                          <button
                            type="button"
                            onClick={() => setSingleOrderQty((q) => Math.max(1, q - 1))}
                            className="flex h-10 w-9 items-center justify-center border-r border-slate-200 text-fd-charcoal transition hover:bg-fd-cream-subtle hover:text-fd-vermilion dark:border-fd-steel dark:text-fd-cream dark:hover:bg-fd-steel cursor-pointer"
                            aria-label="Decrease Order SCU"
                          >
                            <Minus className="h-4 w-4" />
                          </button>
                          <input
                            id="mf-order-qty"
                            type="number"
                            min={1}
                            max={9999}
                            value={singleOrderQty}
                            onChange={(e) =>
                              setSingleOrderQty(
                                Math.max(1, Math.round(Number(e.target.value) || 1)),
                              )
                            }
                            className="h-10 w-24 bg-transparent px-2 text-center font-mono text-xl font-bold tabular-nums text-fd-charcoal focus:outline-none dark:text-fd-cream"
                          />
                          <span className="pr-2.5 font-display text-xs font-bold uppercase tracking-[0.08em] text-fd-vermilion">
                            SCU
                          </span>
                          <button
                            type="button"
                            onClick={() => setSingleOrderQty((q) => Math.min(9999, q + 1))}
                            className="flex h-10 w-9 items-center justify-center border-l border-slate-200 text-fd-charcoal transition hover:bg-fd-cream-subtle hover:text-fd-vermilion dark:border-fd-steel dark:text-fd-cream dark:hover:bg-fd-steel cursor-pointer"
                            aria-label="Increase Order SCU"
                          >
                            <Plus className="h-4 w-4" />
                          </button>
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5">
                          {[1, 5, 10, 24, 32, 64, 100].map((preset) => (
                            <button
                              key={preset}
                              type="button"
                              onClick={() => setSingleOrderQty(preset)}
                              className={`rounded-[3px] border px-2 py-1 font-mono text-xs font-bold transition cursor-pointer ${
                                singleOrderQty === preset
                                  ? 'border-fd-vermilion bg-fd-vermilion text-fd-cream shadow-2xs'
                                  : 'border-slate-300 bg-fd-cream-card text-slate-600 hover:border-fd-vermilion hover:text-fd-vermilion dark:border-fd-steel dark:bg-fd-carbon dark:text-fd-khaki dark:hover:text-fd-cream'
                              }`}
                            >
                              {preset}
                            </button>
                          ))}
                        </div>
                      </div>

                      {selectedBuyLocations.length > 0 &&
                        (() => {
                          let bestTotal = Infinity;
                          let bestEffective = singleOrderQty;
                          for (const loc of selectedBuyLocations) {
                            const c = computeEffectiveCratePurchase(
                              singleOrderQty,
                              loc.containerSizes,
                            );
                            const tot = Math.round(loc.priceBuy * c.effectiveScu);
                            if (tot < bestTotal) {
                              bestTotal = tot;
                              bestEffective = c.effectiveScu;
                            }
                          }
                          if (!Number.isFinite(bestTotal)) return null;
                          return (
                            <div className="text-right">
                              <div className="font-mono text-[10px] font-semibold uppercase tracking-[0.07em] text-slate-500 dark:text-fd-khaki">
                                Best Available Total
                                {bestEffective > singleOrderQty ? ` (${bestEffective} SCU min)` : ''}
                              </div>
                              <div className="font-mono text-base font-bold tabular-nums text-amber-700 dark:text-amber-400">
                                {bestTotal.toLocaleString()}{' '}
                                <span className="text-xs font-semibold">aUEC</span>
                              </div>
                            </div>
                          );
                        })()}
                    </div>
                  )}

                  {/* Prominent Sell Quantity & Crate Size Bar */}
                  {detailTab === 'sell' && (
                    <div className="space-y-3 rounded-[5px] border border-emerald-600/40 bg-emerald-600/6 px-4 py-3 dark:border-emerald-500/40 dark:bg-emerald-500/10">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="flex flex-wrap items-center gap-3">
                          <label
                            htmlFor="mf-sell-qty"
                            className="font-display text-xs font-bold uppercase tracking-[0.09em] text-fd-charcoal dark:text-fd-cream"
                          >
                            Sell Quantity
                          </label>

                          <div className="inline-flex items-center rounded-[5px] border-2 border-emerald-600/70 bg-fd-cream-card shadow-xs focus-within:border-emerald-600 focus-within:ring-2 focus-within:ring-emerald-500/25 dark:border-emerald-500/70 dark:bg-fd-charcoal">
                            <button
                              type="button"
                              onClick={() => setSingleOrderQty((q) => Math.max(1, q - 1))}
                              className="flex h-10 w-9 items-center justify-center border-r border-slate-200 text-fd-charcoal transition hover:bg-fd-cream-subtle hover:text-emerald-700 dark:border-fd-steel dark:text-fd-cream dark:hover:bg-fd-steel cursor-pointer"
                              aria-label="Decrease Sell SCU"
                            >
                              <Minus className="h-4 w-4" />
                            </button>
                            <input
                              id="mf-sell-qty"
                              type="number"
                              min={1}
                              max={9999}
                              value={singleOrderQty}
                              onChange={(e) =>
                                setSingleOrderQty(
                                  Math.max(1, Math.round(Number(e.target.value) || 1)),
                                )
                              }
                              className="h-10 w-24 bg-transparent px-2 text-center font-mono text-xl font-bold tabular-nums text-fd-charcoal focus:outline-none dark:text-fd-cream"
                            />
                            <span className="pr-2.5 font-display text-xs font-bold uppercase tracking-[0.08em] text-emerald-700 dark:text-emerald-400">
                              SCU
                            </span>
                            <button
                              type="button"
                              onClick={() => setSingleOrderQty((q) => Math.min(9999, q + 1))}
                              className="flex h-10 w-9 items-center justify-center border-l border-slate-200 text-fd-charcoal transition hover:bg-fd-cream-subtle hover:text-emerald-700 dark:border-fd-steel dark:text-fd-cream dark:hover:bg-fd-steel cursor-pointer"
                              aria-label="Increase Sell SCU"
                            >
                              <Plus className="h-4 w-4" />
                            </button>
                          </div>

                          <div className="flex flex-wrap items-center gap-1.5">
                            {[1, 5, 10, 24, 32, 64, 100].map((preset) => (
                              <button
                                key={preset}
                                type="button"
                                onClick={() => setSingleOrderQty(preset)}
                                className={`rounded-[3px] border px-2 py-1 font-mono text-xs font-bold transition cursor-pointer ${
                                  singleOrderQty === preset
                                    ? 'border-emerald-600 bg-emerald-600 text-fd-cream shadow-2xs'
                                    : 'border-slate-300 bg-fd-cream-card text-slate-600 hover:border-emerald-600 hover:text-emerald-700 dark:border-fd-steel dark:bg-fd-carbon dark:text-fd-khaki dark:hover:text-fd-cream'
                                }`}
                              >
                                {preset}
                              </button>
                            ))}
                          </div>
                        </div>

                        {(() => {
                          const compatible = selectedSellLocations.filter((l) =>
                            sellLocationAcceptsBox(l, sellBoxSize),
                          );
                          const best = compatible[0];
                          if (!best) return null;
                          const bestTotal = Math.round(best.priceSell * singleOrderQty);
                          return (
                            <div className="text-right">
                              <div className="font-mono text-[10px] font-semibold uppercase tracking-[0.07em] text-slate-500 dark:text-fd-khaki">
                                Best Payout ({singleOrderQty} SCU)
                              </div>
                              <div className="font-mono text-base font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
                                {bestTotal.toLocaleString()}{' '}
                                <span className="text-xs font-semibold">aUEC</span>
                              </div>
                            </div>
                          );
                        })()}
                      </div>

                      {/* Box Size Compatibility Filter */}
                      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-emerald-600/20 pt-2.5 dark:border-emerald-500/20">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-display text-[11px] font-bold uppercase tracking-[0.08em] text-fd-charcoal dark:text-fd-cream">
                            My Crate Size:
                          </span>
                          <div className="flex flex-wrap items-center gap-1">
                            <button
                              type="button"
                              onClick={() => setSellBoxSize(null)}
                              className={`rounded-[3px] border px-2 py-1 font-display text-[11px] font-bold uppercase tracking-[0.05em] transition cursor-pointer ${
                                sellBoxSize == null
                                  ? 'border-emerald-600 bg-emerald-600 text-fd-cream'
                                  : 'border-slate-300 bg-fd-cream-card text-slate-600 hover:border-emerald-600 dark:border-fd-steel dark:bg-fd-carbon dark:text-fd-khaki dark:hover:text-fd-cream'
                              }`}
                            >
                              Any
                            </button>
                            {SELL_CRATE_SIZES.map((sz) => {
                              const active = sellBoxSize === sz;
                              return (
                                <button
                                  key={sz}
                                  type="button"
                                  onClick={() => setSellBoxSize(active ? null : sz)}
                                  className={`min-w-[34px] rounded-[3px] border px-2 py-1 font-mono text-xs font-bold tabular-nums transition cursor-pointer ${
                                    active
                                      ? 'border-emerald-600 bg-emerald-600 text-fd-cream shadow-2xs'
                                      : 'border-slate-300 bg-fd-cream-card text-fd-charcoal hover:border-emerald-600 hover:text-emerald-700 dark:border-fd-steel dark:bg-fd-carbon dark:text-fd-cream dark:hover:border-emerald-400'
                                  }`}
                                  title={`Filter terminals that accept ${sz} SCU crates`}
                                >
                                  {sz}
                                </button>
                              );
                            })}
                            <span className="ml-0.5 font-mono text-[10px] font-semibold uppercase text-slate-500 dark:text-fd-khaki">
                              SCU box
                            </span>
                          </div>
                        </div>

                        {sellBoxSize != null && (
                          <button
                            type="button"
                            onClick={() => setHideIncompatibleSell((v) => !v)}
                            className={`inline-flex items-center gap-1 rounded-[3px] border px-2.5 py-1 font-display text-[10px] font-bold uppercase tracking-[0.05em] transition cursor-pointer ${
                              hideIncompatibleSell
                                ? 'border-emerald-600/60 bg-emerald-600/15 text-emerald-800 dark:text-emerald-300'
                                : 'border-slate-300 bg-fd-cream-card text-slate-600 dark:border-fd-steel dark:bg-fd-carbon dark:text-fd-khaki'
                            }`}
                          >
                            <CheckCircle2 className="h-3 w-3" />
                            {hideIncompatibleSell
                              ? `Hiding terminals that reject ${sellBoxSize} SCU`
                              : `Showing all (incompatible flagged)`}
                          </button>
                        )}
                      </div>
                    </div>
                  )}

                  {/* Mission Loot Source-Kind Filter Bar */}
                  {detailTab === 'loot' && selectedAllLootMatches.length > 0 && (
                    <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-[5px] border border-fd-vermilion/35 bg-fd-vermilion/6 px-4 py-3 dark:border-fd-vermilion/40 dark:bg-fd-vermilion/10">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() =>
                            setLootFilterState({
                              slug: selectedEntry.slug,
                              source: 'all',
                              limit: 30,
                            })
                          }
                          className={`rounded-[3px] border px-2.5 py-1 font-display text-[11px] font-bold uppercase tracking-[0.05em] transition cursor-pointer ${
                            lootSourceFilter === 'all'
                              ? 'border-fd-vermilion bg-fd-vermilion text-fd-cream'
                              : 'border-slate-300 bg-fd-cream-card text-slate-600 hover:border-fd-vermilion dark:border-fd-steel dark:bg-fd-carbon dark:text-fd-khaki'
                          }`}
                        >
                          All Sources ({selectedAllLootMatches.length})
                        </button>
                        {(
                          ['salvage', 'heist', 'recover_cargo', 'bounty', 'combat'] as const
                        ).map((kind) => {
                          const cnt = lootSourceCounts[kind];
                          if (cnt === 0) return null;
                          return (
                            <button
                              key={kind}
                              type="button"
                              onClick={() =>
                                setLootFilterState({
                                  slug: selectedEntry.slug,
                                  source: kind,
                                  limit: 30,
                                })
                              }
                              className={`rounded-[3px] border px-2.5 py-1 font-display text-[11px] font-bold uppercase tracking-[0.05em] transition cursor-pointer ${
                                lootSourceFilter === kind
                                  ? 'border-fd-vermilion bg-fd-vermilion text-fd-cream'
                                  : 'border-slate-300 bg-fd-cream-card text-slate-600 hover:border-fd-vermilion dark:border-fd-steel dark:bg-fd-carbon dark:text-fd-khaki'
                              }`}
                            >
                              {CARGO_LOOT_SOURCE_META[kind].shortLabel} ({cnt})
                            </button>
                          );
                        })}
                      </div>

                      <a
                        href={buildAppUrl({
                          page: 'missions',
                          loot: normalizeLootMaterialKey(selectedEntry.name),
                        })}
                        onClick={(e) => {
                          if (
                            !onOpenMissionsByLoot ||
                            e.metaKey ||
                            e.ctrlKey ||
                            e.shiftKey ||
                            e.altKey ||
                            e.button !== 0
                          ) {
                            return;
                          }
                          e.preventDefault();
                          onOpenMissionsByLoot(normalizeLootMaterialKey(selectedEntry.name));
                        }}
                        className="inline-flex items-center gap-1 font-display text-[11px] font-bold uppercase tracking-[0.06em] text-fd-vermilion hover:underline dark:text-orange-300"
                      >
                        <Briefcase className="h-3.5 w-3.5" />
                        Open in Missions
                        <ArrowUpRight className="h-3.5 w-3.5" />
                      </a>
                    </div>
                  )}

                  {/* System + Search + Sort Row */}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {STAR_SYSTEMS.map((sys) => (
                        <button
                          key={sys}
                          type="button"
                          onClick={() => setDetailSystem(sys)}
                          className={`inline-flex items-center gap-1.5 rounded-[3px] border px-2.5 py-1 font-display text-[11px] font-bold uppercase tracking-[0.06em] transition cursor-pointer ${
                            detailSystem === sys
                              ? 'border-fd-vermilion bg-fd-vermilion text-fd-cream'
                              : 'border-slate-200 bg-fd-cream-subtle/60 text-slate-600 hover:border-fd-olive dark:border-fd-steel dark:bg-fd-charcoal dark:text-fd-khaki'
                          }`}
                        >
                          <span>{sys === 'All' ? 'All Systems' : sys}</span>
                          <span
                            className={`rounded-[2px] px-1 font-mono text-[10px] ${
                              detailSystem === sys
                                ? 'bg-fd-charcoal/25 text-fd-cream'
                                : 'bg-slate-200/80 text-slate-600 dark:bg-fd-steel dark:text-fd-khaki'
                            }`}
                          >
                            {detailSystemCounts[sys]}
                          </span>
                        </button>
                      ))}

                      {detailTab === 'buy' && (
                        <button
                          type="button"
                          onClick={() => setInStockOnly((v) => !v)}
                          className={`inline-flex items-center gap-1 rounded-[3px] border px-2.5 py-1 font-display text-[11px] font-bold uppercase transition cursor-pointer ${
                            inStockOnly
                              ? 'border-emerald-600 bg-emerald-600/15 text-emerald-700 dark:border-emerald-500/60 dark:text-emerald-300'
                              : 'border-slate-200 bg-fd-cream-subtle/60 text-slate-600 dark:border-fd-steel dark:bg-fd-charcoal dark:text-fd-khaki'
                          }`}
                        >
                          <CheckCircle2 className="h-3 w-3" />
                          Enough Stock
                        </button>
                      )}
                    </div>

                    <div className="flex items-center gap-2">
                      <div className="relative">
                        <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-slate-400 dark:text-fd-khaki" />
                        <input
                          type="text"
                          value={terminalSearch}
                          onChange={(e) => setTerminalSearch(e.target.value)}
                          placeholder={
                            detailTab === 'loot'
                              ? 'Filter mission, faction, ship...'
                              : 'Filter station...'
                          }
                          className="w-36 rounded-[4px] border border-slate-200 bg-fd-cream-subtle/60 py-1 pr-2 pl-8 text-xs text-fd-charcoal placeholder:text-slate-400 focus:border-fd-vermilion focus:outline-none sm:w-44 dark:border-fd-steel dark:bg-fd-charcoal dark:text-fd-cream dark:placeholder:text-fd-khaki"
                        />
                      </div>
                      {detailTab === 'buy' ? (
                        <select
                          value={buySort}
                          onChange={(e) => setBuySort(e.target.value as BuySortMode)}
                          aria-label="Sort buy terminals"
                          className="rounded-[4px] border border-slate-200 bg-fd-cream-subtle/60 px-2 py-1 font-display text-[11px] font-semibold uppercase text-fd-charcoal dark:border-fd-steel dark:bg-fd-charcoal dark:text-fd-cream cursor-pointer"
                        >
                          <option value="price">Lowest Price</option>
                          <option value="stock">Most Stock</option>
                          <option value="name">Station A–Z</option>
                        </select>
                      ) : detailTab === 'sell' ? (
                        <select
                          value={sellSort}
                          onChange={(e) => setSellSort(e.target.value as SellSortMode)}
                          aria-label="Sort sell terminals"
                          className="rounded-[4px] border border-slate-200 bg-fd-cream-subtle/60 px-2 py-1 font-display text-[11px] font-semibold uppercase text-fd-charcoal dark:border-fd-steel dark:bg-fd-charcoal dark:text-fd-cream cursor-pointer"
                        >
                          <option value="price">Highest Payout</option>
                          <option value="demand">Most Demand</option>
                          <option value="name">Station A–Z</option>
                        </select>
                      ) : null}
                    </div>
                  </div>
                </div>

                {/* Terminal / Mission Loot Results List */}
                <div className="p-5">
                  {detailTab === 'buy' && selectedAllLootMatches.length > 0 && (
                    <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-[5px] border border-fd-vermilion/35 bg-fd-vermilion/6 px-3.5 py-2.5 text-xs dark:border-fd-vermilion/40 dark:bg-fd-vermilion/10">
                      <div className="flex flex-wrap items-center gap-2 text-fd-charcoal dark:text-fd-cream">
                        <Package className="h-4 w-4 shrink-0 text-fd-vermilion" />
                        <span>
                          <strong>{selectedEntry.name}</strong> can also be looted from ship cargo on{' '}
                          <strong>{selectedAllLootMatches.length}</strong>{' '}
                          {selectedAllLootMatches.length === 1 ? 'mission' : 'missions'}
                          {lootSourceCounts.salvage > 0
                            ? ` (${lootSourceCounts.salvage} Salvage)`
                            : lootSourceCounts.heist > 0
                              ? ` (${lootSourceCounts.heist} Ship Heist)`
                              : ''}
                          .
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleSelectDetailTab('loot')}
                        className="inline-flex items-center gap-1 font-display text-[11px] font-bold uppercase tracking-[0.06em] text-fd-vermilion hover:underline dark:text-orange-300 cursor-pointer"
                      >
                        View Mission Loot →
                      </button>
                    </div>
                  )}

                  {detailTab === 'loot' ? (
                    selectedFilteredLootMatches.length === 0 ? (
                      <div className="rounded-[5px] border border-dashed border-slate-300 bg-fd-cream-subtle/40 p-10 text-center dark:border-fd-steel dark:bg-fd-charcoal/50">
                        <Package className="mx-auto mb-2.5 h-7 w-7 text-slate-400 dark:text-fd-khaki" />
                        <div className="font-display text-sm font-bold uppercase text-fd-charcoal dark:text-fd-cream">
                          {selectedAllLootMatches.length === 0
                            ? `No Mission Ship Cargo Loot for ${selectedEntry.name}`
                            : 'No Matching Missions Under Current Filters'}
                        </div>
                        <p className="mx-auto mt-1.5 max-w-md text-xs text-slate-500 dark:text-fd-khaki">
                          {selectedAllLootMatches.length === 0
                            ? `${selectedEntry.name} does not appear in any active mission ship CargoManifest in Game2.dcb (acquire via mining, refining, or commodity terminals instead).`
                            : 'Try widening the Star System, Source Type, or search filter.'}
                        </p>
                      </div>
                    ) : (
                      <div className="space-y-2.5">
                        {selectedFilteredLootMatches.slice(0, lootVisibleLimit).map((entry) => {
                          const m = entry.mission;
                          const mSlug = missionSlugById?.get(m.id) || m.id;
                          const mHref = buildAppUrl({ page: 'missions', missionSlug: mSlug });
                          const sourceMeta = CARGO_LOOT_SOURCE_META[entry.primarySourceKind];
                          const payout = getMissionPayoutInfo(m);
                          const primaryGroup = entry.matchedGroups[0];
                          const fillLabel = primaryGroup
                            ? formatMissionCargoFill(primaryGroup)
                            : null;

                          return (
                            <a
                              key={m.id}
                              href={mHref}
                              onClick={(e) => {
                                if (
                                  !onOpenMission ||
                                  e.metaKey ||
                                  e.ctrlKey ||
                                  e.shiftKey ||
                                  e.altKey ||
                                  e.button !== 0
                                ) {
                                  return;
                                }
                                e.preventDefault();
                                onOpenMission(m, selectedEntry.name);
                              }}
                              className="group flex flex-wrap items-start justify-between gap-3 rounded-[5px] border border-slate-200 bg-fd-cream-subtle/45 px-4 py-3 transition hover:border-fd-vermilion hover:bg-fd-cream-subtle dark:border-fd-steel dark:bg-fd-charcoal/70 dark:hover:border-fd-vermilion"
                            >
                              <div className="min-w-0 flex-1">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span
                                    className={`inline-flex items-center rounded-[2px] border px-1.5 py-0.5 font-display text-[10px] font-bold uppercase tracking-[0.05em] ${sourceMeta.badgeClass}`}
                                  >
                                    {sourceMeta.shortLabel}
                                  </span>
                                  <span className="font-display text-sm font-bold text-fd-charcoal transition group-hover:text-fd-vermilion dark:text-fd-cream">
                                    {m.title}
                                  </span>
                                  <ArrowUpRight className="h-3.5 w-3.5 shrink-0 text-slate-400 transition group-hover:text-fd-vermilion dark:text-fd-khaki" />
                                </div>

                                <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-slate-600 dark:text-fd-khaki">
                                  {m.factionName && (
                                    <span className="font-semibold text-fd-charcoal dark:text-fd-cream/90">
                                      {m.factionName}
                                    </span>
                                  )}
                                  <span>{m.missionType}</span>
                                  <span>·</span>
                                  <span className="font-mono text-[10px] uppercase">
                                    {m.systems.length > 0 ? m.systems.join(', ') : 'All Systems'}
                                  </span>
                                  {m.buyIn != null && m.buyIn > 0 && (
                                    <span className="font-mono text-[10px] text-amber-700 dark:text-amber-300">
                                      · {m.buyIn.toLocaleString()} aUEC buy-in
                                    </span>
                                  )}
                                  {payout.amount != null && payout.amount > 0 && (
                                    <span className="font-mono text-[10px] text-emerald-700 dark:text-emerald-300">
                                      · {payout.isEstimated ? '~' : ''}
                                      {payout.amount.toLocaleString()} aUEC
                                    </span>
                                  )}
                                </div>

                                {primaryGroup?.shipPoolLabel && (
                                  <div className="mt-1.5 flex flex-wrap items-center gap-1 font-mono text-[10px] text-slate-600 dark:text-fd-khaki">
                                    <span className="rounded-[2px] border border-slate-300 bg-fd-cream-card px-1.5 py-0.5 font-semibold text-fd-charcoal dark:border-fd-steel dark:bg-fd-carbon dark:text-fd-cream">
                                      {primaryGroup.shipPoolLabel}
                                    </span>
                                    {primaryGroup.exampleShips &&
                                      primaryGroup.exampleShips.length > 1 && (
                                        <span className="truncate">
                                          {primaryGroup.exampleShips.slice(0, 6).join(', ')}
                                          {primaryGroup.exampleShips.length > 6
                                            ? ` +${primaryGroup.exampleShips.length - 6} more`
                                            : ''}
                                        </span>
                                      )}
                                  </div>
                                )}
                              </div>

                              <div className="shrink-0 text-right font-mono tabular-nums">
                                {entry.maxBoxes != null ? (
                                  <div className="rounded-[3px] border border-amber-500/45 bg-amber-500/15 px-2 py-0.5 text-xs font-bold text-amber-800 dark:border-amber-400/40 dark:text-amber-300">
                                    {entry.maxBoxes} {entry.maxBoxes === 1 ? 'box' : 'boxes'} (100%)
                                  </div>
                                ) : (
                                  <div className="rounded-[3px] border border-fd-vermilion/40 bg-fd-vermilion/10 px-2 py-0.5 text-xs font-bold text-fd-vermilion dark:text-orange-300">
                                    {entry.bestChancePct}% roll
                                  </div>
                                )}
                                {fillLabel && (
                                  <div className="mt-1 text-[10px] text-slate-500 dark:text-fd-khaki">
                                    {fillLabel}
                                  </div>
                                )}
                              </div>
                            </a>
                          );
                        })}

                        {selectedFilteredLootMatches.length > lootVisibleLimit && (
                          <div className="pt-2 text-center">
                            <button
                              type="button"
                              onClick={() =>
                                setLootFilterState({
                                  slug: selectedEntry.slug,
                                  source: lootSourceFilter,
                                  limit: lootVisibleLimit + 30,
                                })
                              }
                              className="rounded-[4px] border border-slate-300 bg-fd-cream-card px-4 py-1.5 font-display text-xs font-bold uppercase tracking-[0.06em] text-fd-charcoal hover:border-fd-vermilion hover:text-fd-vermilion dark:border-fd-steel dark:bg-fd-carbon dark:text-fd-cream cursor-pointer"
                            >
                              Show More ({selectedFilteredLootMatches.length - lootVisibleLimit}{' '}
                              remaining)
                            </button>
                          </div>
                        )}
                      </div>
                    )
                  ) : detailTab === 'buy' ? (
                    selectedBuyLocations.length === 0 ? (
                      <div className="rounded-[5px] border border-dashed border-slate-300 bg-fd-cream-subtle/40 p-10 text-center dark:border-fd-steel dark:bg-fd-charcoal/50">
                        <Package className="mx-auto mb-2.5 h-7 w-7 text-slate-400 dark:text-fd-khaki" />
                        <div className="font-display text-sm font-bold uppercase text-fd-charcoal dark:text-fd-cream">
                          No Buy Terminals Found
                          {detailSystem !== 'All' ? ` in ${detailSystem}` : ''}
                        </div>
                        <p className="mx-auto mt-1.5 max-w-md text-xs text-slate-500 dark:text-fd-khaki">
                          {selectedEntry.buyLocations.length > 0
                            ? 'Try switching to "All Systems" or lowering the Order SCU / disabling "Enough Stock".'
                            : `${selectedEntry.name} is not currently sold at commodity terminals (it must be mined, refined, salvaged, or harvested).`}
                        </p>
                      </div>
                    ) : (
                      <div className="space-y-2.5">
                        {selectedBuyLocations.map((loc) => {
                          const crateCalc = computeEffectiveCratePurchase(
                            singleOrderQty,
                            loc.containerSizes,
                          );
                          const effectiveScu = crateCalc.effectiveScu;
                          const enoughStock = loc.scuAvailable >= effectiveScu;
                          const lineTotal = Math.round(loc.priceBuy * effectiveScu);
                          const subtitle = formatLocationSubtitle(loc);
                          const age = formatAge(loc.updatedAt);

                          return (
                            <div
                              key={`${loc.terminalId}-${loc.terminalName}`}
                              className="flex flex-wrap items-center justify-between gap-3 rounded-[5px] border border-slate-200 bg-fd-cream-subtle/45 px-4 py-3 transition hover:border-fd-olive dark:border-fd-steel dark:bg-fd-charcoal/70"
                            >
                              <div className="min-w-0">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="font-display text-sm font-bold text-fd-charcoal dark:text-fd-cream">
                                    {loc.terminalName}
                                  </span>
                                  <span className="rounded-[2px] border border-fd-olive/40 bg-fd-olive/12 px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase text-fd-olive dark:border-fd-olive-pale/35 dark:bg-fd-olive/30 dark:text-fd-cream">
                                    {loc.starSystem}
                                  </span>
                                  <span
                                    className={`rounded-[2px] px-1.5 py-0.5 font-mono text-[10px] font-bold ${
                                      enoughStock
                                        ? 'bg-emerald-600/15 text-emerald-700 dark:text-emerald-300'
                                        : loc.scuAvailable > 0
                                          ? 'bg-amber-500/15 text-amber-800 dark:text-amber-300'
                                          : 'bg-slate-200/80 text-slate-500 dark:bg-fd-steel dark:text-fd-khaki'
                                    }`}
                                  >
                                    {loc.scuAvailable > 0
                                      ? `${loc.scuAvailable.toLocaleString()} SCU stock`
                                      : 'Stock unknown'}
                                  </span>
                                </div>

                                <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-slate-500 dark:text-fd-khaki">
                                  {subtitle && (
                                    <span className="inline-flex items-center gap-1">
                                      <MapPin className="h-3 w-3" />
                                      {subtitle}
                                    </span>
                                  )}
                                  {age && (
                                    <span className="font-mono text-[10px] opacity-75">
                                      Updated {age}
                                    </span>
                                  )}
                                </div>

                                <CrateSizeBadges
                                  sizes={loc.containerSizes}
                                  requestedScu={singleOrderQty}
                                />
                              </div>

                              <div className="flex shrink-0 items-center gap-3">
                                <div className="text-right">
                                  <div className="font-mono text-sm font-bold tabular-nums text-amber-700 dark:text-amber-400">
                                    {lineTotal.toLocaleString()}{' '}
                                    <span className="text-[10px] font-semibold">aUEC</span>
                                  </div>
                                  <div className="font-mono text-[10px] tabular-nums text-slate-500 dark:text-fd-khaki">
                                    {loc.priceBuy.toLocaleString()} / SCU × {effectiveScu}
                                  </div>
                                  {crateCalc.adjustedForMin && crateCalc.minCrate != null && (
                                    <div className="mt-1 inline-block rounded-[2px] border border-amber-500/45 bg-amber-500/15 px-1.5 py-0.5 font-mono text-[10px] font-bold text-amber-800 dark:border-amber-400/40 dark:text-amber-300">
                                      {crateCalc.minCrate} SCU min crate
                                    </div>
                                  )}
                                  {crateCalc.adjustedForStep && (
                                    <div className="mt-1 inline-block rounded-[2px] border border-amber-500/45 bg-amber-500/15 px-1.5 py-0.5 font-mono text-[10px] font-bold text-amber-800 dark:border-amber-400/40 dark:text-amber-300">
                                      {effectiveScu} SCU min fit
                                    </div>
                                  )}
                                </div>

                                <button
                                  type="button"
                                  onClick={() =>
                                    handleAddSingleToManifest(selectedEntry, loc, singleOrderQty)
                                  }
                                  className="inline-flex items-center gap-1.5 rounded-[4px] bg-fd-vermilion px-3 py-1.5 font-display text-xs font-bold uppercase tracking-[0.05em] text-fd-cream shadow-2xs transition hover:bg-fd-vermilion-hover cursor-pointer"
                                >
                                  <ShoppingCart className="h-3.5 w-3.5" />
                                  Add PO
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )
                  ) : selectedSellLocations.length === 0 ? (
                    <div className="rounded-[5px] border border-dashed border-slate-300 bg-fd-cream-subtle/40 p-10 text-center text-xs text-slate-500 dark:border-fd-steel dark:bg-fd-charcoal/50 dark:text-fd-khaki">
                      <Package className="mx-auto mb-2.5 h-7 w-7 text-slate-400 dark:text-fd-khaki" />
                      <div className="font-display text-sm font-bold uppercase text-fd-charcoal dark:text-fd-cream">
                        No Matching Sell Terminals
                        {detailSystem !== 'All' ? ` in ${detailSystem}` : ''}
                      </div>
                      <p className="mx-auto mt-1.5 max-w-md">
                        {sellBoxSize != null && selectedEntry.sellLocations.length > 0
                          ? `No sell terminals${detailSystem !== 'All' ? ` in ${detailSystem}` : ''} accept ${sellBoxSize} SCU crates. Try clearing your crate size filter or switching to "All Systems".`
                          : 'No sell terminals reported on UEX for this material.'}
                      </p>
                      {sellBoxSize != null && (
                        <button
                          type="button"
                          onClick={() => setSellBoxSize(null)}
                          className="mt-3 rounded-[4px] border border-emerald-600 bg-emerald-600/12 px-3 py-1.5 font-display text-xs font-bold uppercase text-emerald-700 hover:bg-emerald-600 hover:text-fd-cream dark:text-emerald-300 cursor-pointer"
                        >
                          Show All Crate Sizes
                        </button>
                      )}
                    </div>
                  ) : (
                    <div className="space-y-2.5">
                      {selectedSellLocations.map((loc) => {
                        const subtitle = formatLocationSubtitle(loc);
                        const age = formatAge(loc.updatedAt);
                        const acceptsSelectedBox = sellLocationAcceptsBox(loc, sellBoxSize);
                        const maxAccepted =
                          loc.containerSizes.length > 0
                            ? loc.containerSizes[loc.containerSizes.length - 1]
                            : loc.maxContainerSize;
                        const totalPayout = Math.round(loc.priceSell * singleOrderQty);

                        return (
                          <div
                            key={`${loc.terminalId}-${loc.terminalName}`}
                            className={`flex flex-wrap items-center justify-between gap-3 rounded-[5px] border px-4 py-3 transition ${
                              acceptsSelectedBox
                                ? 'border-slate-200 bg-fd-cream-subtle/45 hover:border-emerald-600/50 dark:border-fd-steel dark:bg-fd-charcoal/70'
                                : 'border-fd-vermilion/40 bg-fd-vermilion/5 opacity-80 dark:border-fd-vermilion/45 dark:bg-fd-vermilion/10'
                            }`}
                          >
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="font-display text-sm font-bold text-fd-charcoal dark:text-fd-cream">
                                  {loc.terminalName}
                                </span>
                                <span className="rounded-[2px] border border-fd-olive/40 bg-fd-olive/12 px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase text-fd-olive dark:border-fd-olive-pale/35 dark:bg-fd-olive/30 dark:text-fd-cream">
                                  {loc.starSystem}
                                </span>
                                {loc.scuDemand > 0 && (
                                  <span
                                    className={`rounded-[2px] px-1.5 py-0.5 font-mono text-[10px] font-bold ${
                                      loc.scuDemand >= singleOrderQty
                                        ? 'bg-emerald-600/15 text-emerald-700 dark:text-emerald-300'
                                        : 'bg-amber-500/15 text-amber-800 dark:text-amber-300'
                                    }`}
                                  >
                                    Demand: {loc.scuDemand.toLocaleString()} SCU
                                  </span>
                                )}
                                {!acceptsSelectedBox && sellBoxSize != null && (
                                  <span className="rounded-[2px] border border-fd-vermilion/45 bg-fd-vermilion/15 px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase text-fd-vermilion dark:text-red-300">
                                    Won&apos;t accept {sellBoxSize} SCU box
                                    {maxAccepted != null ? ` (max ${maxAccepted})` : ''}
                                  </span>
                                )}
                              </div>

                              <div className="mt-1 flex flex-wrap items-center gap-x-3 text-[11px] text-slate-500 dark:text-fd-khaki">
                                {subtitle && (
                                  <span className="inline-flex items-center gap-1">
                                    <MapPin className="h-3 w-3" />
                                    {subtitle}
                                  </span>
                                )}
                                {age && (
                                  <span className="font-mono text-[10px] opacity-75">
                                    Updated {age}
                                  </span>
                                )}
                              </div>

                              <SellCrateSizeBadges
                                sizes={loc.containerSizes}
                                maxSize={loc.maxContainerSize}
                                selectedBoxSize={sellBoxSize}
                              />
                            </div>

                            <div className="shrink-0 text-right">
                              <div className="font-mono text-sm font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
                                {totalPayout.toLocaleString()}{' '}
                                <span className="text-[10px] font-semibold">aUEC</span>
                              </div>
                              <div className="font-mono text-[10px] tabular-nums text-slate-500 dark:text-fd-khaki">
                                {loc.priceSell.toLocaleString()} / SCU × {singleOrderQty}
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </section>
            ) : null}
          </div>
        </div>
      )}
    </div>
  );
}
