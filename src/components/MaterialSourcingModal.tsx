import {
  AlertTriangle,
  ArrowUpRight,
  Box,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Coins,
  Layers,
  Loader2,
  MapPin,
  Package,
  RefreshCw,
  Route,
  Search,
  ShoppingCart,
  Sparkles,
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
  type CommodityMarketIndex,
} from '../services/commodityMarket';
import { getMissionPayoutInfo } from '../services/progression';
import type {
  MissionDefinition,
  MissionHaulingItem,
  ShoppingListItem,
} from '../types';

export interface MaterialSourcingModalProps {
  mission: MissionDefinition;
  missionSlug: string;
  items: MissionHaulingItem[];
  /** When set, opens directly in single-material mode for this item name; null opens in "Source All" mode */
  initialMaterialName: string | null;
  existingOrders: ShoppingListItem[];
  onSavePurchaseOrder: (entries: ShoppingListItem[]) => void;
  onOpenShoppingList: () => void;
  onClose: () => void;
}

const STAR_SYSTEMS = ['All', 'Stanton', 'Pyro', 'Nyx'] as const;
type SystemFilter = (typeof STAR_SYSTEMS)[number];
type SortMode = 'price' | 'stock' | 'name';

interface DraftSelection {
  included: boolean;
  quantity: number;
  location: CommodityBuyLocation | null;
}

function formatQty(qty: number, unit: 'SCU' | 'qty'): string {
  return unit === 'SCU' ? `${qty} SCU` : `${qty}×`;
}

function formatLocationSubtitle(loc: CommodityBuyLocation): string {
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

export function MaterialSourcingModal({
  mission,
  missionSlug,
  items,
  initialMaterialName,
  existingOrders,
  onSavePurchaseOrder,
  onOpenShoppingList,
  onClose,
}: MaterialSourcingModalProps) {
  const [mode, setMode] = useState<'single' | 'all'>(
    initialMaterialName ? 'single' : 'all',
  );
  const [focusedMaterialName, setFocusedMaterialName] = useState<string>(
    initialMaterialName || items[0]?.name || '',
  );
  const [market, setMarket] = useState<CommodityMarketIndex | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [systemFilter, setSystemFilter] = useState<SystemFilter>('All');
  const [inStockOnly, setInStockOnly] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [sortMode, setSortMode] = useState<SortMode>('price');
  const [expandedMaterial, setExpandedMaterial] = useState<string | null>(null);

  // Per-material draft order selections keyed by material name
  const [drafts, setDrafts] = useState<Record<string, DraftSelection>>({});
  const [savedNotice, setSavedNotice] = useState<number | null>(null);

  // Close on Escape
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const buildInitialDrafts = (idx: CommodityMarketIndex): Record<string, DraftSelection> => {
    const plan = computeMultiMaterialSourcingPlan(items, idx);
    const optimalLocByName = new Map<string, CommodityBuyLocation>();
    for (const stop of plan.optimalStops) {
      for (const cov of stop.items) {
        optimalLocByName.set(cov.item.name, cov.location);
      }
    }

    const next: Record<string, DraftSelection> = {};
    for (const it of items) {
      const locs = lookupCommodityBuyLocations(idx, it.name);
      const existing = existingOrders.find(
        (o) =>
          o.missionId === mission.id &&
          o.targetName.toLowerCase() === it.name.toLowerCase() &&
          o.status !== 'installed',
      );
      const existingLoc = existing?.selectedShop
        ? locs.find((l) => l.terminalName === existing.selectedShop) || null
        : null;
      const defaultLoc = existingLoc || optimalLocByName.get(it.name) || locs[0] || null;
      next[it.name] = {
        included: Boolean(defaultLoc),
        quantity: existing?.quantity || Math.max(1, Math.round(it.minAmount)),
        location: defaultLoc,
      };
    }
    return next;
  };

  const handleRefreshMarket = async () => {
    setRefreshing(true);
    setError(null);
    try {
      const idx = await fetchCommodityMarketIndex(true);
      if (!idx) {
        setError('Could not load live commodity prices from UEX Corp API. Please try again.');
      } else {
        setMarket(idx);
        setDrafts((prev) => (Object.keys(prev).length > 0 ? prev : buildInitialDrafts(idx)));
      }
    } catch {
      setError('Failed to reach UEX Corp commodity price API.');
    } finally {
      setRefreshing(false);
    }
  };

  useEffect(() => {
    let cancelled = false;
    fetchCommodityMarketIndex(false)
      .then((idx) => {
        if (cancelled) return;
        if (!idx) {
          setError('Could not load live commodity prices from UEX Corp API. Please try again.');
        } else {
          setMarket(idx);
          setDrafts((prev) => (Object.keys(prev).length > 0 ? prev : buildInitialDrafts(idx)));
        }
      })
      .catch(() => {
        if (!cancelled) setError('Failed to reach UEX Corp commodity price API.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // Initial market hydration on modal mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const focusedItem = useMemo(
    () => items.find((i) => i.name === focusedMaterialName) || items[0],
    [items, focusedMaterialName],
  );

  // Precompute all buy locations per item (unfiltered by system so we can display system coverage counts)
  const allLocationsByItem = useMemo(() => {
    const map = new Map<string, CommodityBuyLocation[]>();
    for (const it of items) {
      map.set(it.name, lookupCommodityBuyLocations(market, it.name));
    }
    return map;
  }, [items, market]);

  // System coverage counts for the system filter bar
  const systemCoverageCounts = useMemo(() => {
    const targetItems = mode === 'single' && focusedItem ? [focusedItem] : items;
    const counts: Record<SystemFilter, { terminals: number; materials: number }> = {
      All: { terminals: 0, materials: 0 },
      Stanton: { terminals: 0, materials: 0 },
      Pyro: { terminals: 0, materials: 0 },
      Nyx: { terminals: 0, materials: 0 },
    };

    for (const sys of STAR_SYSTEMS) {
      const termSet = new Set<string>();
      let matsCovered = 0;
      for (const it of targetItems) {
        let locs = allLocationsByItem.get(it.name) || [];
        if (sys !== 'All') {
          locs = locs.filter((l) => l.starSystem.toLowerCase() === sys.toLowerCase());
        }
        if (inStockOnly) {
          locs = locs.filter((l) => l.scuAvailable >= it.minAmount);
        }
        if (locs.length > 0) {
          matsCovered++;
          for (const l of locs) termSet.add(`${l.terminalId}::${l.terminalName}`);
        }
      }
      counts[sys] = { terminals: termSet.size, materials: matsCovered };
    }
    return counts;
  }, [allLocationsByItem, items, focusedItem, mode, inStockOnly]);

  // Sourcing plan for Source All mode
  const multiPlan = useMemo(
    () =>
      computeMultiMaterialSourcingPlan(items, market, {
        systemFilter,
        inStockOnly,
      }),
    [items, market, systemFilter, inStockOnly],
  );

  // Filtered + sorted locations for a given material
  const getFilteredLocations = (item: MissionHaulingItem): CommodityBuyLocation[] => {
    let locs = [...(allLocationsByItem.get(item.name) || [])];
    if (systemFilter !== 'All') {
      locs = locs.filter((l) => l.starSystem.toLowerCase() === systemFilter.toLowerCase());
    }
    if (inStockOnly) {
      const qty = drafts[item.name]?.quantity || item.minAmount;
      locs = locs.filter((l) => l.scuAvailable >= qty);
    }
    const q = searchQuery.trim().toLowerCase();
    if (q) {
      locs = locs.filter(
        (l) =>
          l.terminalName.toLowerCase().includes(q) ||
          l.locationName?.toLowerCase().includes(q) ||
          l.planetName?.toLowerCase().includes(q) ||
          l.moonName?.toLowerCase().includes(q) ||
          l.starSystem.toLowerCase().includes(q),
      );
    }
    locs.sort((a, b) => {
      if (sortMode === 'stock') {
        if (b.scuAvailable !== a.scuAvailable) return b.scuAvailable - a.scuAvailable;
        return a.priceBuy - b.priceBuy;
      }
      if (sortMode === 'name') {
        return a.terminalName.localeCompare(b.terminalName);
      }
      return a.priceBuy - b.priceBuy;
    });
    return locs;
  };

  const selectLocationForMaterial = (item: MissionHaulingItem, loc: CommodityBuyLocation) => {
    setSavedNotice(null);
    setDrafts((prev) => {
      const cur = prev[item.name] || {
        included: true,
        quantity: Math.max(1, Math.round(item.minAmount)),
        location: null,
      };
      return {
        ...prev,
        [item.name]: {
          ...cur,
          included: true,
          location: loc,
        },
      };
    });
  };

  const updateDraftQuantity = (item: MissionHaulingItem, nextQty: number) => {
    const safe = Math.max(1, Math.round(nextQty || 1));
    setSavedNotice(null);
    setDrafts((prev) => {
      const cur = prev[item.name] || {
        included: true,
        quantity: safe,
        location: null,
      };
      return {
        ...prev,
        [item.name]: { ...cur, quantity: safe },
      };
    });
  };

  const toggleDraftIncluded = (item: MissionHaulingItem) => {
    setSavedNotice(null);
    setDrafts((prev) => {
      const cur = prev[item.name] || {
        included: true,
        quantity: Math.max(1, Math.round(item.minAmount)),
        location: null,
      };
      return {
        ...prev,
        [item.name]: { ...cur, included: !cur.included },
      };
    });
  };

  const applyCombinedHub = (hubCovered: Array<{ item: MissionHaulingItem; location: CommodityBuyLocation }>) => {
    setSavedNotice(null);
    setDrafts((prev) => {
      const next = { ...prev };
      for (const { item, location } of hubCovered) {
        const cur = next[item.name] || {
          included: true,
          quantity: Math.max(1, Math.round(item.minAmount)),
          location: null,
        };
        next[item.name] = { ...cur, included: true, location };
      }
      return next;
    });
  };

  const applyOptimalRoute = () => {
    const pairs: Array<{ item: MissionHaulingItem; location: CommodityBuyLocation }> = [];
    for (const stop of multiPlan.optimalStops) {
      for (const cov of stop.items) {
        pairs.push({ item: cov.item, location: cov.location });
      }
    }
    applyCombinedHub(pairs);
  };

  // Active order summary for the footer (single item in single mode, all included items in all mode)
  const orderSummary = useMemo(() => {
    const scopeItems = mode === 'single' && focusedItem ? [focusedItem] : items;
    const selectedEntries: Array<{
      item: MissionHaulingItem;
      draft: DraftSelection;
      loc: CommodityBuyLocation;
      lineTotal: number;
    }> = [];
    const stations = new Set<string>();

    for (const it of scopeItems) {
      const d = drafts[it.name];
      if (!d || !d.location) continue;
      if (mode === 'all' && !d.included) continue;
      const calc =
        it.unit === 'SCU'
          ? computeEffectiveCratePurchase(d.quantity, d.location.containerSizes)
          : { effectiveScu: d.quantity, minCrate: null, adjustedForMin: false, adjustedForStep: false };
      stations.add(`${d.location.terminalId}::${d.location.terminalName}`);
      selectedEntries.push({
        item: it,
        draft: { ...d, quantity: calc.effectiveScu },
        loc: d.location,
        lineTotal: Math.round(d.location.priceBuy * calc.effectiveScu),
      });
    }

    const totalCost = selectedEntries.reduce((s, e) => s + e.lineTotal, 0);
    const totalScu = selectedEntries
      .filter((e) => e.item.unit === 'SCU')
      .reduce((s, e) => s + e.draft.quantity, 0);

    return {
      entries: selectedEntries,
      totalCost,
      totalScu,
      stopCount: stations.size,
    };
  }, [mode, focusedItem, items, drafts]);

  const payout = useMemo(() => getMissionPayoutInfo(mission), [mission]);

  const handleCommitPurchaseOrder = () => {
    if (orderSummary.entries.length === 0) return;
    const now = new Date().toISOString();

    const newItems: ShoppingListItem[] = orderSummary.entries.map(({ item, draft, loc }) => {
      const allLocs = allLocationsByItem.get(item.name) || [loc];
      const shops = allLocs.map(commodityLocationToShopLocation);
      const existing = existingOrders.find(
        (o) =>
          o.missionId === mission.id &&
          o.targetName.toLowerCase() === item.name.toLowerCase() &&
          o.status !== 'installed',
      );
      return {
        id: existing?.id || `po-${mission.id.slice(0, 8)}-${item.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${Date.now().toString(36)}`,
        kind: 'material',
        shipId: `mission::${mission.id}`,
        shipName: mission.title,
        missionId: mission.id,
        missionSlug,
        missionTitle: mission.title,
        unit: item.unit,
        targetName: item.name,
        category: 'Misc',
        quantity: draft.quantity,
        unitPrice: loc.priceBuy,
        shops,
        selectedShop: loc.terminalName,
        isLootOnly: false,
        status: existing?.status === 'purchased' ? 'purchased' : 'planned',
        createdAt: existing?.createdAt || now,
      };
    });

    onSavePurchaseOrder(newItems);
    setSavedNotice(newItems.length);
  };

  const singleLocations = focusedItem ? getFilteredLocations(focusedItem) : [];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-fd-charcoal/80 p-3 backdrop-blur-xs sm:p-5"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Source mission materials"
    >
      <div
        className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-[6px] border border-slate-300 bg-fd-cream-card shadow-2xl dark:border-fd-steel dark:bg-fd-carbon"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top FleetDock Accent Stripe */}
        <div className="flex h-[3px] w-full shrink-0 bg-slate-200 dark:bg-fd-steel">
          <div className="w-36 bg-fd-vermilion" />
          <div className="w-24 bg-fd-olive" />
        </div>

        {/* Modal Header */}
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 bg-fd-cream-subtle/80 px-5 py-4 dark:border-fd-steel dark:bg-fd-charcoal/90">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 font-display text-[10px] font-bold uppercase tracking-[0.11em] text-fd-vermilion">
              <ShoppingCart className="h-3.5 w-3.5" />
              <span>Commodity Sourcing &amp; Purchase Order</span>
              <span className="text-slate-300 dark:text-fd-steel">/</span>
              <span className="font-mono text-slate-500 dark:text-fd-khaki">UEX Live Market</span>
            </div>
            <h2 className="mt-1 truncate font-display text-xl font-bold uppercase tracking-[0.03em] text-fd-charcoal dark:text-fd-cream">
              {mode === 'single' && focusedItem
                ? `${focusedItem.name} (${formatQty(focusedItem.minAmount, focusedItem.unit)})`
                : `Source All Materials (${items.length})`}
            </h2>
            <p className="mt-0.5 truncate text-xs text-slate-500 dark:text-fd-khaki">
              {mission.title}
            </p>
          </div>

          <div className="flex items-center gap-2">
            {/* Mode Switcher when contract has multiple items */}
            {items.length > 1 && (
              <div className="inline-flex rounded-[4px] border border-slate-300 bg-fd-cream-card p-0.5 dark:border-fd-steel dark:bg-fd-carbon">
                <button
                  type="button"
                  onClick={() => {
                    setMode('all');
                    setSavedNotice(null);
                  }}
                  className={`rounded-[3px] px-2.5 py-1 font-display text-[11px] font-bold uppercase tracking-[0.05em] transition cursor-pointer ${
                    mode === 'all'
                      ? 'bg-fd-olive text-fd-cream'
                      : 'text-slate-600 hover:text-fd-charcoal dark:text-fd-khaki dark:hover:text-fd-cream'
                  }`}
                >
                  Source All ({items.length})
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMode('single');
                    setSavedNotice(null);
                  }}
                  className={`rounded-[3px] px-2.5 py-1 font-display text-[11px] font-bold uppercase tracking-[0.05em] transition cursor-pointer ${
                    mode === 'single'
                      ? 'bg-fd-olive text-fd-cream'
                      : 'text-slate-600 hover:text-fd-charcoal dark:text-fd-khaki dark:hover:text-fd-cream'
                  }`}
                >
                  Single Item
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={onClose}
              className="rounded-[4px] border border-slate-300 bg-fd-cream-card p-1.5 text-slate-500 transition hover:border-fd-vermilion hover:text-fd-vermilion dark:border-fd-steel dark:bg-fd-carbon dark:text-fd-khaki dark:hover:text-fd-cream cursor-pointer"
              aria-label="Close sourcing modal"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Single-item Material Selector Pills (when in single mode & multiple materials exist) */}
        {mode === 'single' && items.length > 1 && (
          <div className="flex flex-wrap items-center gap-1.5 border-b border-slate-200 bg-fd-cream-subtle/40 px-5 py-2.5 dark:border-fd-steel dark:bg-fd-charcoal/50">
            <span className="mr-1 font-mono text-[10px] font-bold uppercase tracking-[0.07em] text-slate-500 dark:text-fd-khaki">
              Material:
            </span>
            {items.map((it) => {
              const active = it.name === focusedItem?.name;
              const selectedLoc = drafts[it.name]?.location;
              return (
                <button
                  key={it.name}
                  type="button"
                  onClick={() => {
                    setFocusedMaterialName(it.name);
                    setSavedNotice(null);
                  }}
                  className={`inline-flex items-center gap-1.5 rounded-[3px] border px-2.5 py-1 font-display text-xs font-bold transition cursor-pointer ${
                    active
                      ? 'border-fd-vermilion bg-fd-vermilion text-fd-cream'
                      : 'border-slate-300 bg-fd-cream-card text-fd-charcoal hover:border-fd-olive dark:border-fd-steel dark:bg-fd-carbon dark:text-fd-cream'
                  }`}
                >
                  <span>{it.name}</span>
                  <span className="font-mono text-[10px] opacity-85">
                    {formatQty(it.minAmount, it.unit)}
                  </span>
                  {selectedLoc && !active && (
                    <Check className="h-3 w-3 text-emerald-600 dark:text-emerald-400" />
                  )}
                </button>
              );
            })}
          </div>
        )}

        {/* Filter Bar: Star Systems, In-Stock, Search, Sort, Refresh */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-slate-200 bg-fd-cream-card px-5 py-3 dark:border-fd-steel dark:bg-fd-carbon">
          {/* Star System Filter Chips */}
          <div className="flex flex-wrap items-center gap-1.5">
            {STAR_SYSTEMS.map((sys) => {
              const active = systemFilter === sys;
              const cov = systemCoverageCounts[sys];
              const badgeText =
                mode === 'all'
                  ? `${cov.materials}/${items.length}`
                  : `${cov.terminals}`;
              return (
                <button
                  key={sys}
                  type="button"
                  onClick={() => setSystemFilter(sys)}
                  className={`inline-flex items-center gap-1.5 rounded-[3px] border px-2.5 py-1 font-display text-[11px] font-bold uppercase tracking-[0.06em] transition cursor-pointer ${
                    active
                      ? 'border-fd-vermilion bg-fd-vermilion text-fd-cream'
                      : 'border-slate-200 bg-fd-cream-subtle/70 text-slate-600 hover:border-fd-olive dark:border-fd-steel dark:bg-fd-charcoal dark:text-fd-khaki dark:hover:text-fd-cream'
                  }`}
                >
                  <span>{sys === 'All' ? 'All Systems' : sys}</span>
                  <span
                    className={`rounded-[2px] px-1 py-0.2 font-mono text-[10px] ${
                      active
                        ? 'bg-fd-charcoal/25 text-fd-cream'
                        : 'bg-slate-200/80 text-slate-600 dark:bg-fd-steel dark:text-fd-khaki'
                    }`}
                  >
                    {badgeText}
                  </span>
                </button>
              );
            })}

            <button
              type="button"
              onClick={() => setInStockOnly((v) => !v)}
              className={`inline-flex items-center gap-1 rounded-[3px] border px-2.5 py-1 font-display text-[11px] font-bold uppercase tracking-[0.05em] transition cursor-pointer ${
                inStockOnly
                  ? 'border-emerald-600 bg-emerald-600/15 text-emerald-700 dark:border-emerald-500/60 dark:text-emerald-300'
                  : 'border-slate-200 bg-fd-cream-subtle/60 text-slate-600 dark:border-fd-steel dark:bg-fd-charcoal dark:text-fd-khaki'
              }`}
              title="Only show terminals reporting enough live SCU stock for your needed quantity"
            >
              <CheckCircle2 className="h-3 w-3" />
              Enough Stock
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {mode === 'single' && (
              <>
                <div className="relative">
                  <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-slate-400 dark:text-fd-khaki" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Filter station..."
                    className="w-36 rounded-[4px] border border-slate-200 bg-fd-cream-subtle/60 py-1 pr-2 pl-8 text-xs text-fd-charcoal placeholder:text-slate-400 focus:border-fd-vermilion focus:outline-none sm:w-44 dark:border-fd-steel dark:bg-fd-charcoal dark:text-fd-cream dark:placeholder:text-fd-khaki"
                  />
                </div>
                <select
                  value={sortMode}
                  onChange={(e) => setSortMode(e.target.value as SortMode)}
                  aria-label="Sort buy locations"
                  className="rounded-[4px] border border-slate-200 bg-fd-cream-subtle/60 px-2 py-1 font-display text-[11px] font-semibold uppercase text-fd-charcoal focus:border-fd-vermilion focus:outline-none dark:border-fd-steel dark:bg-fd-charcoal dark:text-fd-cream cursor-pointer"
                >
                  <option value="price">Lowest Price</option>
                  <option value="stock">Most Stock</option>
                  <option value="name">Station A–Z</option>
                </select>
              </>
            )}

            <button
              type="button"
              disabled={refreshing || loading}
              onClick={() => handleRefreshMarket()}
              className="inline-flex items-center gap-1 rounded-[4px] border border-slate-200 bg-fd-cream-subtle/60 px-2.5 py-1 font-display text-[11px] font-semibold uppercase tracking-[0.05em] text-slate-600 transition hover:border-fd-olive hover:text-fd-charcoal disabled:opacity-50 dark:border-fd-steel dark:bg-fd-charcoal dark:text-fd-khaki dark:hover:text-fd-cream cursor-pointer"
              title="Refresh live UEX commodity prices"
            >
              <RefreshCw className={`h-3 w-3 ${refreshing ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          </div>
        </div>

        {/* Scrollable Content Body */}
        <div className="flex-1 space-y-5 overflow-y-auto p-5">
          {loading ? (
            <div className="flex flex-col items-center justify-center py-14 text-slate-500 dark:text-fd-khaki">
              <Loader2 className="h-7 w-7 animate-spin text-fd-vermilion" />
              <p className="mt-3 font-display text-xs font-bold uppercase tracking-[0.08em]">
                Fetching Live Commodity Terminals from UEX...
              </p>
            </div>
          ) : error ? (
            <div className="rounded-[5px] border border-fd-vermilion/45 bg-fd-vermilion/10 p-4 text-center text-xs text-fd-vermilion dark:text-red-300">
              <AlertTriangle className="mx-auto mb-2 h-5 w-5" />
              <p>{error}</p>
              <button
                type="button"
                onClick={() => handleRefreshMarket()}
                className="mt-3 rounded-[4px] bg-fd-vermilion px-3 py-1.5 font-display text-xs font-bold uppercase text-fd-cream hover:bg-fd-vermilion-hover cursor-pointer"
              >
                Retry
              </button>
            </div>
          ) : mode === 'single' && focusedItem ? (
            /* ============================================================ */
            /* SINGLE-ITEM VIEW: All Buy Locations for One Material         */
            /* ============================================================ */
            <div className="space-y-4">
              {/* Quantity & Selected Summary Strip */}
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-[5px] border border-slate-200 bg-fd-cream-subtle/60 px-4 py-3 dark:border-fd-steel dark:bg-fd-charcoal/80">
                <div className="flex flex-wrap items-center gap-3">
                  <div className="flex items-center gap-2">
                    <Box className="h-4 w-4 text-fd-vermilion" />
                    <span className="font-display text-sm font-bold text-fd-charcoal dark:text-fd-cream">
                      {focusedItem.name}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 text-xs text-slate-600 dark:text-fd-khaki">
                    <label
                      htmlFor="single-po-qty"
                      className="font-mono text-[10px] font-bold uppercase"
                    >
                      Order Qty:
                    </label>
                    <input
                      id="single-po-qty"
                      type="number"
                      min={1}
                      max={9999}
                      value={drafts[focusedItem.name]?.quantity ?? Math.max(1, Math.round(focusedItem.minAmount))}
                      onChange={(e) => updateDraftQuantity(focusedItem, Number(e.target.value))}
                      className="w-18 rounded-[3px] border border-slate-300 bg-fd-cream-card px-2 py-0.5 text-right font-mono text-xs font-bold text-fd-charcoal focus:border-fd-vermilion focus:outline-none dark:border-fd-steel dark:bg-fd-carbon dark:text-fd-cream"
                    />
                    <span className="font-mono text-[11px]">
                      {focusedItem.unit === 'SCU' ? 'SCU' : 'units'}
                    </span>
                  </div>
                </div>

                <span className="font-mono text-xs text-slate-500 dark:text-fd-khaki">
                  {singleLocations.length}{' '}
                  {singleLocations.length === 1 ? 'buy location' : 'buy locations'}
                  {systemFilter !== 'All' ? ` in ${systemFilter}` : ''}
                </span>
              </div>

              {singleLocations.length === 0 ? (
                <div className="rounded-[5px] border border-dashed border-slate-300 bg-fd-cream-subtle/40 p-8 text-center dark:border-fd-steel dark:bg-fd-charcoal/50">
                  <Package className="mx-auto mb-2.5 h-7 w-7 text-slate-400 dark:text-fd-khaki" />
                  <div className="font-display text-sm font-bold uppercase tracking-[0.05em] text-fd-charcoal dark:text-fd-cream">
                    No Buy Terminals Found
                    {systemFilter !== 'All' ? ` in ${systemFilter}` : ''}
                  </div>
                  <p className="mx-auto mt-1.5 max-w-md text-xs text-slate-500 dark:text-fd-khaki">
                    {(allLocationsByItem.get(focusedItem.name)?.length || 0) > 0
                      ? `${focusedItem.name} is sold in another star system or with lower stock — try switching to "All Systems" or disabling "Enough Stock".`
                      : `${focusedItem.name} is not currently listed for purchase at commodity terminals on UEX (it may need to be mined, salvaged, or harvested).`}
                  </p>
                  {systemFilter !== 'All' &&
                    (allLocationsByItem.get(focusedItem.name)?.length || 0) > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          setSystemFilter('All');
                          setInStockOnly(false);
                        }}
                        className="mt-3 rounded-[4px] border border-fd-olive bg-fd-olive/15 px-3 py-1.5 font-display text-xs font-bold uppercase text-fd-olive hover:bg-fd-olive hover:text-fd-cream dark:text-fd-cream cursor-pointer"
                      >
                        Show All Star Systems
                      </button>
                    )}
                </div>
              ) : (
                <div className="space-y-2">
                  {singleLocations.map((loc) => {
                    const qty =
                      drafts[focusedItem.name]?.quantity ?? Math.max(1, Math.round(focusedItem.minAmount));
                    const crateCalc =
                      focusedItem.unit === 'SCU'
                        ? computeEffectiveCratePurchase(qty, loc.containerSizes)
                        : {
                            requestedScu: qty,
                            effectiveScu: qty,
                            minCrate: null,
                            adjustedForMin: false,
                            adjustedForStep: false,
                          };
                    const effectiveQty = crateCalc.effectiveScu;
                    const isSelected =
                      drafts[focusedItem.name]?.location?.terminalId === loc.terminalId &&
                      drafts[focusedItem.name]?.location?.terminalName === loc.terminalName;
                    const enoughStock = loc.scuAvailable >= effectiveQty;
                    const lineTotal = Math.round(loc.priceBuy * effectiveQty);
                    const subtitle = formatLocationSubtitle(loc);
                    const age = formatAge(loc.updatedAt);
                    const forcesMin =
                      focusedItem.unit === 'SCU' &&
                      loc.containerSizes.length > 0 &&
                      qty < loc.containerSizes[0];

                    return (
                      <button
                        key={`${loc.terminalId}-${loc.terminalName}`}
                        type="button"
                        onClick={() => selectLocationForMaterial(focusedItem, loc)}
                        className={`flex w-full flex-wrap items-center justify-between gap-3 rounded-[5px] border px-4 py-3 text-left transition cursor-pointer ${
                          isSelected
                            ? 'border-fd-vermilion bg-fd-vermilion/8 ring-1 ring-fd-vermilion/40 dark:bg-fd-vermilion/14'
                            : 'border-slate-200 bg-fd-cream-subtle/40 hover:border-fd-olive dark:border-fd-steel dark:bg-fd-charcoal/70 dark:hover:border-fd-olive-pale/60'
                        }`}
                      >
                        <div className="flex min-w-0 items-start gap-3">
                          <div
                            className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border ${
                              isSelected
                                ? 'border-fd-vermilion bg-fd-vermilion text-fd-cream'
                                : 'border-slate-300 bg-fd-cream-card dark:border-fd-steel dark:bg-fd-carbon'
                            }`}
                          >
                            {isSelected && <Check className="h-3 w-3" />}
                          </div>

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
                              {age && <span className="font-mono text-[10px] opacity-75">Updated {age}</span>}
                            </div>

                            {loc.containerSizes.length > 0 && (
                              <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                                <span className="font-mono text-[10px] font-semibold uppercase tracking-[0.05em] text-slate-500 dark:text-fd-khaki">
                                  Crates (SCU):
                                </span>
                                <div className="flex flex-wrap items-center gap-1">
                                  {loc.containerSizes.map((sz) => {
                                    const isForcedMinBox = forcesMin && sz === loc.containerSizes[0];
                                    const fitsRequest = sz <= qty;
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
                                      >
                                        {sz}
                                      </span>
                                    );
                                  })}
                                </div>
                              </div>
                            )}
                          </div>
                        </div>

                        <div className="shrink-0 text-right">
                          <div className="font-mono text-sm font-bold tabular-nums text-amber-700 dark:text-amber-400">
                            {lineTotal.toLocaleString()}{' '}
                            <span className="text-[10px] font-semibold">aUEC</span>
                          </div>
                          <div className="font-mono text-[10px] tabular-nums text-slate-500 dark:text-fd-khaki">
                            {loc.priceBuy.toLocaleString()} / {focusedItem.unit === 'SCU' ? 'SCU' : 'ea'} × {effectiveQty}
                          </div>
                          {crateCalc.adjustedForMin && crateCalc.minCrate != null && (
                            <div className="mt-1 inline-block rounded-[2px] border border-amber-500/45 bg-amber-500/15 px-1.5 py-0.5 font-mono text-[10px] font-bold text-amber-800 dark:border-amber-400/40 dark:text-amber-300">
                              {crateCalc.minCrate} SCU min crate
                            </div>
                          )}
                          {crateCalc.adjustedForStep && (
                            <div className="mt-1 inline-block rounded-[2px] border border-amber-500/45 bg-amber-500/15 px-1.5 py-0.5 font-mono text-[10px] font-bold text-amber-800 dark:border-amber-400/40 dark:text-amber-300">
                              {effectiveQty} SCU min fit
                            </div>
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          ) : (
            /* ============================================================ */
            /* SOURCE ALL VIEW: Combined Hubs + Optimal Route + Per-Item    */
            /* ============================================================ */
            <div className="space-y-5">
              {/* Section 1: One-Stop / Multi-Item Hubs ("Buy Together") */}
              {multiPlan.combinedHubs.length > 0 && (
                <section className="space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="inline-flex items-center gap-2 font-display text-xs font-bold uppercase tracking-[0.08em] text-fd-charcoal dark:text-fd-cream">
                      <Sparkles className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                      <span>
                        Buy Together · Combined Hubs
                        {systemFilter !== 'All' ? ` (${systemFilter})` : ''}
                      </span>
                    </div>
                    <span className="font-mono text-[10px] text-slate-500 dark:text-fd-khaki">
                      Terminals stocking multiple required materials
                    </span>
                  </div>

                  <div className="space-y-2.5">
                    {multiPlan.combinedHubs.slice(0, 6).map((hub) => {
                      const isFullMatch = hub.covered.length === items.length;
                      const allSelectedHere = hub.covered.every(
                        (c) =>
                          drafts[c.item.name]?.location?.terminalId === hub.terminalId &&
                          drafts[c.item.name]?.location?.terminalName === hub.terminalName &&
                          drafts[c.item.name]?.included,
                      );
                      const subtitle = [hub.locationName, hub.moonName || hub.planetName]
                        .filter((x) => x && x !== hub.terminalName)
                        .join(' · ');

                      return (
                        <div
                          key={`${hub.terminalId}-${hub.terminalName}`}
                          className={`overflow-hidden rounded-[5px] border transition ${
                            allSelectedHere
                              ? 'border-fd-vermilion bg-fd-vermilion/6 dark:bg-fd-vermilion/12'
                              : isFullMatch
                                ? 'border-emerald-600/45 bg-emerald-600/6 dark:border-emerald-500/40 dark:bg-emerald-500/8'
                                : 'border-slate-200 bg-fd-cream-subtle/50 dark:border-fd-steel dark:bg-fd-charcoal/70'
                          }`}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200/70 px-4 py-3 dark:border-fd-steel/70">
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-2">
                                <span
                                  className={`rounded-[2px] px-2 py-0.5 font-display text-[10px] font-bold uppercase tracking-[0.06em] ${
                                    isFullMatch
                                      ? 'bg-emerald-600 text-fd-cream'
                                      : 'bg-fd-olive text-fd-cream'
                                  }`}
                                >
                                  {isFullMatch
                                    ? `One-Stop (${hub.covered.length}/${items.length})`
                                    : `${hub.covered.length}/${items.length} Materials`}
                                </span>
                                <span className="font-display text-base font-bold text-fd-charcoal dark:text-fd-cream">
                                  {hub.terminalName}
                                </span>
                                <span className="rounded-[2px] border border-fd-olive/40 bg-fd-olive/12 px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase text-fd-olive dark:border-fd-olive-pale/35 dark:bg-fd-olive/30 dark:text-fd-cream">
                                  {hub.starSystem}
                                </span>
                              </div>
                              {subtitle && (
                                <div className="mt-0.5 inline-flex items-center gap-1 text-[11px] text-slate-500 dark:text-fd-khaki">
                                  <MapPin className="h-3 w-3" />
                                  {subtitle}
                                </div>
                              )}
                            </div>

                            <div className="flex items-center gap-3">
                              <div className="text-right">
                                <div className="font-mono text-sm font-bold tabular-nums text-amber-700 dark:text-amber-400">
                                  {hub.totalCost.toLocaleString()} aUEC
                                </div>
                                <div className="font-mono text-[10px] text-slate-500 dark:text-fd-khaki">
                                  for {hub.covered.length} item{hub.covered.length === 1 ? '' : 's'}
                                </div>
                              </div>

                              <button
                                type="button"
                                onClick={() => applyCombinedHub(hub.covered)}
                                className={`inline-flex items-center gap-1.5 rounded-[4px] px-3 py-1.5 font-display text-xs font-bold uppercase tracking-[0.05em] transition cursor-pointer ${
                                  allSelectedHere
                                    ? 'border border-emerald-600/50 bg-emerald-600/15 text-emerald-700 dark:text-emerald-300'
                                    : 'bg-fd-vermilion text-fd-cream hover:bg-fd-vermilion-hover'
                                }`}
                              >
                                {allSelectedHere ? (
                                  <>
                                    <Check className="h-3.5 w-3.5" />
                                    Selected
                                  </>
                                ) : (
                                  <>Select Stop</>
                                )}
                              </button>
                            </div>
                          </div>

                          <div className="grid gap-2 px-4 py-2.5 sm:grid-cols-2">
                            {hub.covered.map((c) => (
                              <div
                                key={c.item.name}
                                className="flex items-center justify-between gap-2 rounded-[3px] border border-slate-200/80 bg-fd-cream-card/90 px-2.5 py-1.5 text-xs dark:border-fd-steel dark:bg-fd-carbon/80"
                              >
                                <div className="min-w-0">
                                  <span className="font-semibold text-fd-charcoal dark:text-fd-cream">
                                    {c.item.name}
                                  </span>{' '}
                                  <span className="font-mono text-[11px] text-slate-500 dark:text-fd-khaki">
                                    ({formatQty(c.item.minAmount, c.item.unit)})
                                  </span>
                                </div>
                                <div className="shrink-0 text-right font-mono text-[11px]">
                                  <span className="font-bold text-amber-700 dark:text-amber-300">
                                    {c.lineTotal.toLocaleString()}
                                  </span>
                                  <span
                                    className={`ml-2 text-[10px] ${
                                      c.hasEnoughStock
                                        ? 'text-emerald-700 dark:text-emerald-400'
                                        : 'text-amber-700 dark:text-amber-400'
                                    }`}
                                  >
                                    ({c.location.scuAvailable} SCU)
                                  </span>
                                </div>
                              </div>
                            ))}
                          </div>

                          {hub.missingNames.length > 0 && (
                            <div className="border-t border-slate-200/60 bg-fd-cream-subtle/40 px-4 py-1.5 font-mono text-[10px] text-slate-500 dark:border-fd-steel/60 dark:bg-fd-charcoal/50 dark:text-fd-khaki">
                              Still need elsewhere: {hub.missingNames.join(', ')}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </section>
              )}

              {/* Section 2: Optimal Multi-Stop Route (when >1 stop is needed to cover buyable items) */}
              {multiPlan.optimalStops.length > 1 && (
                <section className="overflow-hidden rounded-[5px] border border-fd-olive/45 bg-fd-olive/8 dark:border-fd-olive-pale/35 dark:bg-fd-olive/18">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-fd-olive/25 px-4 py-3 dark:border-fd-olive-pale/25">
                    <div>
                      <div className="inline-flex items-center gap-2 font-display text-xs font-bold uppercase tracking-[0.08em] text-fd-charcoal dark:text-fd-cream">
                        <Route className="h-4 w-4 text-fd-olive dark:text-fd-olive-pale" />
                        <span>
                          Suggested Fewest-Stops Route · {multiPlan.optimalStops.length} Stops
                          {systemFilter !== 'All' ? ` in ${systemFilter}` : ''}
                        </span>
                      </div>
                      <p className="mt-0.5 text-[11px] text-slate-600 dark:text-fd-khaki">
                        No single terminal in {systemFilter === 'All' ? 'these filters' : systemFilter} carries all{' '}
                        {multiPlan.buyableCount} buyable materials — here is the shortest route (
                        <span className="font-mono font-bold text-fd-charcoal dark:text-fd-cream">
                          {multiPlan.optimalTotalCost.toLocaleString()} aUEC
                        </span>
                        ).
                      </p>
                    </div>

                    <button
                      type="button"
                      onClick={applyOptimalRoute}
                      className="rounded-[4px] bg-fd-olive px-3 py-1.5 font-display text-xs font-bold uppercase tracking-[0.05em] text-fd-cream transition hover:bg-fd-olive-soft cursor-pointer"
                    >
                      Apply Optimal Route
                    </button>
                  </div>

                  <div className="divide-y divide-fd-olive/15 px-4 py-1 dark:divide-fd-olive-pale/15">
                    {multiPlan.optimalStops.map((stop, idx) => (
                      <div
                        key={`${stop.terminalId}-${stop.terminalName}`}
                        className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs"
                      >
                        <div className="min-w-0">
                          <span className="mr-2 inline-flex h-5 w-5 items-center justify-center rounded-full bg-fd-olive font-mono text-[10px] font-bold text-fd-cream">
                            {idx + 1}
                          </span>
                          <span className="font-display font-bold text-fd-charcoal dark:text-fd-cream">
                            {stop.terminalName}
                          </span>{' '}
                          <span className="font-mono text-[10px] uppercase text-fd-olive dark:text-fd-olive-pale">
                            ({stop.starSystem})
                          </span>
                          <div className="mt-0.5 pl-7 text-[11px] text-slate-600 dark:text-fd-khaki">
                            {stop.items
                              .map((c) => `${formatQty(c.item.minAmount, c.item.unit)} ${c.item.name}`)
                              .join(' · ')}
                          </div>
                        </div>
                        <span className="shrink-0 font-mono font-bold text-amber-700 dark:text-amber-300">
                          {stop.stopCost.toLocaleString()} aUEC
                        </span>
                      </div>
                    ))}
                  </div>
                </section>
              )}

              {/* Section 3: Individual Material Assignments (Customize each of your 2–6+ materials) */}
              <section className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="inline-flex items-center gap-2 font-display text-xs font-bold uppercase tracking-[0.08em] text-fd-charcoal dark:text-fd-cream">
                    <Layers className="h-4 w-4 text-fd-vermilion" />
                    <span>Purchase Order Line Items</span>
                  </div>
                  <span className="font-mono text-[10px] text-slate-500 dark:text-fd-khaki">
                    Click any material to pick a different station
                  </span>
                </div>

                <div className="space-y-2">
                  {items.map((item) => {
                    const draft = drafts[item.name] || {
                      included: false,
                      quantity: Math.max(1, Math.round(item.minAmount)),
                      location: null,
                    };
                    const filteredLocs = getFilteredLocations(item);
                    const totalLocs = allLocationsByItem.get(item.name)?.length || 0;
                    const isExpanded = expandedMaterial === item.name;
                    const lineTotal = draft.location
                      ? Math.round(draft.location.priceBuy * draft.quantity)
                      : null;

                    return (
                      <div
                        key={item.name}
                        className="overflow-hidden rounded-[5px] border border-slate-200 bg-fd-cream-subtle/40 dark:border-fd-steel dark:bg-fd-charcoal/70"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-3">
                          <div className="flex min-w-0 items-center gap-2.5">
                            <input
                              type="checkbox"
                              checked={draft.included && Boolean(draft.location)}
                              disabled={!draft.location}
                              onChange={() => toggleDraftIncluded(item)}
                              className="h-4 w-4 accent-fd-vermilion cursor-pointer disabled:opacity-40"
                              aria-label={`Include ${item.name} in purchase order`}
                            />
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="font-display text-sm font-bold text-fd-charcoal dark:text-fd-cream">
                                  {item.name}
                                </span>
                                <input
                                  type="number"
                                  min={1}
                                  max={9999}
                                  value={draft.quantity}
                                  onChange={(e) =>
                                    updateDraftQuantity(item, Number(e.target.value))
                                  }
                                  aria-label={`${item.name} quantity`}
                                  className="w-16 rounded-[3px] border border-slate-300 bg-fd-cream-card px-1.5 py-0.5 text-right font-mono text-xs font-bold text-fd-charcoal focus:border-fd-vermilion focus:outline-none dark:border-fd-steel dark:bg-fd-carbon dark:text-fd-cream"
                                />
                                <span className="font-mono text-[11px] text-slate-500 dark:text-fd-khaki">
                                  {item.unit === 'SCU' ? 'SCU' : 'units'}
                                </span>
                              </div>

                              <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px]">
                                {draft.location ? (
                                  <>
                                    <span className="inline-flex items-center gap-1 font-medium text-fd-olive dark:text-fd-olive-pale">
                                      <MapPin className="h-3 w-3" />
                                      {draft.location.terminalName} ({draft.location.starSystem})
                                    </span>
                                    <span className="font-mono text-[10px] text-slate-500 dark:text-fd-khaki">
                                      · {draft.location.priceBuy.toLocaleString()} aUEC/{item.unit === 'SCU' ? 'SCU' : 'ea'}
                                    </span>
                                    <span
                                      className={`font-mono text-[10px] ${
                                        draft.location.scuAvailable >= draft.quantity
                                          ? 'text-emerald-700 dark:text-emerald-400'
                                          : 'text-amber-700 dark:text-amber-400'
                                      }`}
                                    >
                                      · {draft.location.scuAvailable} SCU stock
                                    </span>
                                  </>
                                ) : (
                                  <span className="text-amber-700 dark:text-amber-400">
                                    {totalLocs > 0
                                      ? `Not sold in ${systemFilter} (${totalLocs} terminals in other systems)`
                                      : 'Not sold at commodity terminals (mine / salvage / loot)'}
                                  </span>
                                )}
                              </div>
                            </div>
                          </div>

                          <div className="flex shrink-0 items-center gap-3">
                            {lineTotal != null && (
                              <span className="font-mono text-sm font-bold tabular-nums text-amber-700 dark:text-amber-400">
                                {lineTotal.toLocaleString()} aUEC
                              </span>
                            )}
                            {totalLocs > 0 && (
                              <button
                                type="button"
                                onClick={() =>
                                  setExpandedMaterial(isExpanded ? null : item.name)
                                }
                                className="inline-flex items-center gap-1 rounded-[3px] border border-slate-300 bg-fd-cream-card px-2.5 py-1 font-display text-[10px] font-bold uppercase tracking-[0.05em] text-fd-charcoal transition hover:border-fd-vermilion hover:text-fd-vermilion dark:border-fd-steel dark:bg-fd-carbon dark:text-fd-cream cursor-pointer"
                              >
                                <span>
                                  {filteredLocs.length}{' '}
                                  {filteredLocs.length === 1 ? 'shop' : 'shops'}
                                </span>
                                {isExpanded ? (
                                  <ChevronUp className="h-3 w-3" />
                                ) : (
                                  <ChevronDown className="h-3 w-3" />
                                )}
                              </button>
                            )}
                          </div>
                        </div>

                        {/* Expanded Terminal Picker for this material */}
                        {isExpanded && (
                          <div className="border-t border-slate-200 bg-fd-cream-card/70 p-3 dark:border-fd-steel dark:bg-fd-carbon/70">
                            {filteredLocs.length === 0 ? (
                              <p className="text-xs text-slate-500 dark:text-fd-khaki">
                                No matching terminals in {systemFilter}. Switch to{' '}
                                <button
                                  type="button"
                                  onClick={() => setSystemFilter('All')}
                                  className="font-semibold text-fd-vermilion underline cursor-pointer"
                                >
                                  All Systems
                                </button>{' '}
                                to view all {totalLocs} terminals.
                              </p>
                            ) : (
                              <div className="grid max-h-52 gap-1.5 overflow-y-auto sm:grid-cols-2">
                                {filteredLocs.map((loc) => {
                                  const active =
                                    draft.location?.terminalId === loc.terminalId &&
                                    draft.location?.terminalName === loc.terminalName;
                                  return (
                                    <button
                                      key={`${loc.terminalId}-${loc.terminalName}`}
                                      type="button"
                                      onClick={() => selectLocationForMaterial(item, loc)}
                                      className={`flex items-center justify-between gap-2 rounded-[4px] border px-2.5 py-2 text-left text-xs transition cursor-pointer ${
                                        active
                                          ? 'border-fd-vermilion bg-fd-vermilion/10 dark:bg-fd-vermilion/15'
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
                                      <div className="shrink-0 text-right font-mono text-[11px] font-bold text-amber-700 dark:text-amber-300">
                                        {Math.round(loc.priceBuy * draft.quantity).toLocaleString()}
                                      </div>
                                    </button>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </section>
            </div>
          )}
        </div>

        {/* Sticky Purchase Order Action Footer */}
        <div className="border-t border-slate-200 bg-fd-cream-subtle/85 px-5 py-3.5 dark:border-fd-steel dark:bg-fd-charcoal">
          {savedNotice != null && (
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-[4px] border border-emerald-600/40 bg-emerald-600/12 px-3.5 py-2 text-xs text-emerald-800 dark:border-emerald-500/40 dark:bg-emerald-500/15 dark:text-emerald-300">
              <span className="inline-flex items-center gap-1.5 font-semibold">
                <CheckCircle2 className="h-4 w-4" />
                Purchase order saved ({savedNotice} {savedNotice === 1 ? 'item' : 'items'}) to your
                Procurement Manifest.
              </span>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenShoppingList();
                }}
                className="inline-flex items-center gap-1 font-display text-[11px] font-bold uppercase tracking-[0.06em] text-emerald-800 underline hover:text-fd-vermilion dark:text-emerald-200 cursor-pointer"
              >
                Open Manifest
                <ArrowUpRight className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-0.5">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                <span className="font-mono font-bold text-fd-charcoal dark:text-fd-cream">
                  {orderSummary.entries.length}{' '}
                  {orderSummary.entries.length === 1 ? 'item' : 'items'}
                  {orderSummary.totalScu > 0 ? ` (${orderSummary.totalScu} SCU)` : ''}
                </span>
                <span className="text-slate-400 dark:text-fd-steel">·</span>
                <span className="font-mono text-slate-600 dark:text-fd-khaki">
                  {orderSummary.stopCount} {orderSummary.stopCount === 1 ? 'stop' : 'stops'}
                </span>
                <span className="text-slate-400 dark:text-fd-steel">·</span>
                <span className="inline-flex items-center gap-1 font-mono text-sm font-bold text-amber-700 dark:text-amber-400">
                  <Coins className="h-3.5 w-3.5" />
                  {orderSummary.totalCost.toLocaleString()} aUEC
                </span>
              </div>

              {payout.amount != null && orderSummary.totalCost > 0 && (
                <div className="font-mono text-[10px] text-slate-500 dark:text-fd-khaki">
                  Contract payout: {payout.isEstimated ? '~' : ''}
                  {payout.amount.toLocaleString()} aUEC · Net margin:{' '}
                  <span
                    className={
                      payout.amount - orderSummary.totalCost >= 0
                        ? 'font-bold text-emerald-700 dark:text-emerald-400'
                        : 'font-bold text-fd-vermilion dark:text-red-400'
                    }
                  >
                    {payout.amount - orderSummary.totalCost >= 0 ? '+' : ''}
                    {(payout.amount - orderSummary.totalCost).toLocaleString()} aUEC
                  </span>
                </div>
              )}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="rounded-[4px] border border-slate-300 bg-fd-cream-card px-3.5 py-2 font-display text-xs font-bold uppercase tracking-[0.06em] text-slate-600 transition hover:border-fd-olive hover:text-fd-charcoal dark:border-fd-steel dark:bg-fd-carbon dark:text-fd-khaki dark:hover:text-fd-cream cursor-pointer"
              >
                Close
              </button>
              <button
                type="button"
                disabled={orderSummary.entries.length === 0}
                onClick={handleCommitPurchaseOrder}
                className="inline-flex items-center gap-1.5 rounded-[4px] bg-fd-vermilion px-4 py-2 font-display text-xs font-bold uppercase tracking-[0.06em] text-fd-cream shadow-xs transition hover:bg-fd-vermilion-hover disabled:opacity-40 cursor-pointer"
              >
                <ShoppingCart className="h-3.5 w-3.5" />
                {savedNotice != null ? 'Update Purchase Order' : 'Create Purchase Order'}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
