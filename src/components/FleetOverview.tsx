import {
  AlertTriangle,
  ArrowDown,
  ArrowRight,
  ArrowUp,
  ArrowUpDown,
  Award,
  Camera,
  Check,
  Coins,
  Copy,
  Link2,
  Loader2,
  Palette,
  ShoppingCart,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import {
  CargoLoadoutIcon,
  ClaimTimerIcon,
  HangarIcon,
  InsuranceIcon,
  ScannerSearchIcon,
} from './FleetDockIcons';
import { normalizeLoadoutItems } from '../services/componentCatalog';
import { compareLoadoutToStock } from '../services/diffEngine';
import { buildAppUrl } from '../services/router';
import {
  loadFleetViewPrefs,
  saveFleetViewPrefs,
  type FleetFilter,
  type FleetSortDir as SortDir,
  type FleetSortKey as SortKey,
} from '../services/storage';
import { findStockProfileForShip, shipsMatchSameModel } from '../services/wikiApi';
import type {
  ComponentCatalogByCategory,
  ShipStockProfile,
  ShoppingListItem,
  TrackedShip,
} from '../types';

interface FleetOverviewProps {
  ships: TrackedShip[];
  stockCache: Record<string, ShipStockProfile>;
  componentCatalog: ComponentCatalogByCategory;
  shoppingItems: ShoppingListItem[];
  syncingStockShipIds?: Set<string>;
  onSelectShip: (slug: string) => void;
  onDeleteShip: (shipId: string) => void;
  onDeleteShipsBulk: (shipIds: string[], reasonLabel?: string) => void;
  onSetShipsPledge: (shipIds: string[], pledged: boolean) => void;
  onOpenImport: () => void;
  onOpenAsopImport: () => void;
  onOpenRsiSync?: () => void;
}

function formatShortInsurance(insurance?: string): string | null {
  if (!insurance) return null;
  if (/lifetime|lti/i.test(insurance)) return 'LTI';
  const months = insurance.match(/(\d+)\s*(?:month|mo\b|m\b)/i);
  if (months) return `${months[1]}m`;
  const years = insurance.match(/(\d+)\s*(?:year|yrs?\b|y\b)/i);
  if (years) return `${years[1]}yr`;
  return null;
}

function formatTimeAgo(iso?: string): string {
  if (!iso) return '—';
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return '—';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return 'Just now';
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return mins === 1 ? '1 minute ago' : `${mins} minutes ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return hours === 1 ? '1 hour ago' : `${hours} hours ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return days === 1 ? '1 day ago' : `${days} days ago`;
  if (days < 30) {
    const weeks = Math.floor(days / 7);
    return weeks === 1 ? '1 week ago' : `${weeks} weeks ago`;
  }
  if (days < 365) {
    const months = Math.floor(days / 30);
    return months === 1 ? '1 month ago' : `${months} months ago`;
  }
  const years = Math.floor(days / 365);
  return years === 1 ? '1 year ago' : `${years} years ago`;
}

function formatExactDate(iso?: string): string | undefined {
  if (!iso) return undefined;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return undefined;
  return d.toLocaleString();
}

export function FleetOverview({
  ships,
  stockCache,
  componentCatalog,
  shoppingItems,
  syncingStockShipIds,
  onSelectShip,
  onDeleteShip,
  onDeleteShipsBulk,
  onSetShipsPledge,
  onOpenImport,
  onOpenAsopImport,
  onOpenRsiSync,
}: FleetOverviewProps) {
  const [initialPrefs] = useState(() => loadFleetViewPrefs());
  const [search, setSearch] = useState(initialPrefs.search);
  const [filter, setFilter] = useState<FleetFilter>(initialPrefs.filter);
  const [sortKey, setSortKey] = useState<SortKey>(initialPrefs.sortKey);
  const [sortDir, setSortDir] = useState<SortDir>(initialPrefs.sortDir);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [confirmRowDeleteId, setConfirmRowDeleteId] = useState<string | null>(null);
  const [confirmBulkDelete, setConfirmBulkDelete] = useState(false);
  const [dedupeModalOpen, setDedupeModalOpen] = useState(false);
  const [dedupeDeleteIds, setDedupeDeleteIds] = useState<Set<string>>(new Set());

  useEffect(() => {
    saveFleetViewPrefs({ search, filter, sortKey, sortDir });
  }, [search, filter, sortKey, sortDir]);

  const shipsWithDiffs = useMemo(() => {
    return ships.map((ship) => {
      const isNotUpdated = ship.loadoutUpdated === false;
      const stockProfile = findStockProfileForShip(ship, stockCache);
      const normalizedItems = isNotUpdated
        ? []
        : normalizeLoadoutItems(ship.items, componentCatalog, stockProfile?.stockComponents);
      const summary = compareLoadoutToStock(normalizedItems, stockProfile);
      const upgradedPartsCount = isNotUpdated
        ? 0
        : summary.diffs.filter(
          (d) =>
            d.item.category !== 'Livery' &&
            (d.status === 'upgraded' || d.status === 'partial' || d.status === 'added'),
        ).length;
      const hasLivery = !isNotUpdated && summary.liveries.length > 0;
      const plannedCount = shoppingItems.filter(
        (p) => p.shipId === ship.id && p.status !== 'installed',
      ).length;

      return {
        ship,
        isNotUpdated,
        stockProfile,
        summary,
        upgradedPartsCount,
        hasLivery,
        plannedCount,
      };
    });
  }, [ships, stockCache, componentCatalog, shoppingItems]);

  const duplicateGroups = useMemo(() => {
    const groups: Array<{
      key: string;
      modelName: string;
      rows: typeof shipsWithDiffs;
      recommendedKeepId: string;
    }> = [];

    for (const row of shipsWithDiffs) {
      const existingGroup = groups.find((g) =>
        g.rows.some(
          (r) =>
            (row.ship.shipUuid && r.ship.shipUuid && row.ship.shipUuid === r.ship.shipUuid) ||
            shipsMatchSameModel(r.ship.name, row.ship.name),
        ),
      );
      if (existingGroup) {
        existingGroup.rows.push(row);
      } else {
        groups.push({
          key: row.ship.shipUuid || row.ship.name.toLowerCase(),
          modelName: row.ship.name,
          rows: [row],
          recommendedKeepId: row.ship.id,
        });
      }
    }

    return groups
      .filter((g) => g.rows.length > 1)
      .map((g) => {
        const ranked = [...g.rows].sort((a, b) => {
          // 1. Prefer updated over Not Updated
          if (a.isNotUpdated !== b.isNotUpdated) return a.isNotUpdated ? 1 : -1;
          // 2. Prefer copies with upgraded parts / livery
          const aScore = a.upgradedPartsCount + (a.hasLivery ? 1 : 0);
          const bScore = b.upgradedPartsCount + (b.hasLivery ? 1 : 0);
          if (aScore !== bScore) return bScore - aScore;
          // 3. Prefer most recently updated
          const aTs = Date.parse(a.ship.updatedAt || a.ship.savedAt || '') || 0;
          const bTs = Date.parse(b.ship.updatedAt || b.ship.savedAt || '') || 0;
          if (aTs !== bTs) return bTs - aTs;
          // 4. Prefer pledged ships
          const aPledged = a.ship.rsiPledge?.inHangar ? 1 : 0;
          const bPledged = b.ship.rsiPledge?.inHangar ? 1 : 0;
          if (aPledged !== bPledged) return bPledged - aPledged;
          // 5. Prefer more items / screenshot
          if (a.ship.items.length !== b.ship.items.length) {
            return b.ship.items.length - a.ship.items.length;
          }
          const aShot = a.ship.screenshotUrl || a.ship.screenshotDataUrl ? 1 : 0;
          const bShot = b.ship.screenshotUrl || b.ship.screenshotDataUrl ? 1 : 0;
          return bShot - aShot;
        });

        return {
          ...g,
          modelName: ranked[0].ship.name,
          rows: ranked,
          recommendedKeepId: ranked[0].ship.id,
        };
      })
      .sort((a, b) => b.rows.length - a.rows.length || a.modelName.localeCompare(b.modelName));
  }, [shipsWithDiffs]);

  const duplicateShipIds = useMemo(() => {
    const set = new Set<string>();
    for (const g of duplicateGroups) {
      for (const r of g.rows) set.add(r.ship.id);
    }
    return set;
  }, [duplicateGroups]);

  const extraDuplicateCount = useMemo(
    () => duplicateGroups.reduce((sum, g) => sum + (g.rows.length - 1), 0),
    [duplicateGroups],
  );

  const openDedupeModal = () => {
    const toDelete = new Set<string>();
    for (const g of duplicateGroups) {
      for (const r of g.rows) {
        if (r.ship.id !== g.recommendedKeepId) {
          toDelete.add(r.ship.id);
        }
      }
    }
    setDedupeDeleteIds(toDelete);
    setDedupeModalOpen(true);
  };

  const toggleDedupeDelete = (shipId: string) => {
    setDedupeDeleteIds((prev) => {
      const next = new Set(prev);
      if (next.has(shipId)) next.delete(shipId);
      else next.add(shipId);
      return next;
    });
  };

  const keepOnlyInGroup = (groupKey: string, keepShipId: string) => {
    const group = duplicateGroups.find((g) => g.key === groupKey);
    if (!group) return;
    setDedupeDeleteIds((prev) => {
      const next = new Set(prev);
      for (const r of group.rows) {
        if (r.ship.id === keepShipId) next.delete(r.ship.id);
        else next.add(r.ship.id);
      }
      return next;
    });
  };

  const handleConfirmDedupe = () => {
    const ids = Array.from(dedupeDeleteIds).filter((id) =>
      ships.some((s) => s.id === id),
    );
    if (ids.length > 0) {
      onDeleteShipsBulk(ids, 'duplicate');
    }
    setSelectedIds((prev) => {
      const next = new Set(prev);
      for (const id of ids) next.delete(id);
      return next;
    });
    setDedupeModalOpen(false);
    if (filter === 'duplicates') setFilter('all');
  };

  const stats = useMemo(() => {
    let upgradedShips = 0;
    let stockShips = 0;
    let notUpdatedShips = 0;
    let pledgedShips = 0;
    let totalUpgradedParts = 0;
    let totalFee = 0;

    for (const row of shipsWithDiffs) {
      if (row.ship.rsiPledge?.inHangar) {
        pledgedShips++;
      }
      if (row.isNotUpdated) {
        notUpdatedShips++;
        continue;
      }
      if (row.upgradedPartsCount > 0 || row.hasLivery) {
        upgradedShips++;
      } else {
        stockShips++;
      }
      totalUpgradedParts += row.upgradedPartsCount;
      totalFee += row.ship.replacementFee || 0;
    }

    return {
      totalShips: ships.length,
      updatedShips: ships.length - notUpdatedShips,
      upgradedShips,
      stockShips,
      notUpdatedShips,
      pledgedShips,
      inGameShips: ships.length - pledgedShips,
      totalUpgradedParts,
      totalFee,
    };
  }, [ships.length, shipsWithDiffs]);

  const filteredAndSorted = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = shipsWithDiffs.filter((row) => {
      if (filter === 'upgraded' && (row.isNotUpdated || (row.upgradedPartsCount === 0 && !row.hasLivery))) {
        return false;
      }
      if (filter === 'stock' && (row.isNotUpdated || row.upgradedPartsCount > 0 || row.hasLivery)) {
        return false;
      }
      if (filter === 'not-updated' && !row.isNotUpdated) {
        return false;
      }
      if (filter === 'pledged' && !row.ship.rsiPledge?.inHangar) {
        return false;
      }
      if (filter === 'in-game' && row.ship.rsiPledge?.inHangar) {
        return false;
      }
      if (filter === 'duplicates' && !duplicateShipIds.has(row.ship.id)) {
        return false;
      }
      if (!q) return true;
      const matchShip =
        row.ship.name.toLowerCase().includes(q) ||
        row.ship.role.toLowerCase().includes(q) ||
        row.ship.manufacturer.toLowerCase().includes(q) ||
        (row.ship.nickname || '').toLowerCase().includes(q) ||
        (row.ship.rsiPledge?.pledgeName || '').toLowerCase().includes(q) ||
        (row.ship.rsiPledge?.insurance || '').toLowerCase().includes(q) ||
        (row.ship.rsiPledge?.inHangar && (q === 'pledge' || q === 'pledged' || q === 'rsi' || q === 'lti' && /lifetime|lti/i.test(row.ship.rsiPledge.insurance || '')));
      if (matchShip) return true;
      return row.ship.items.some((item) => item.name.toLowerCase().includes(q));
    });

    const dir = sortDir === 'asc' ? 1 : -1;
    return [...list].sort((a, b) => {
      if (sortKey === 'name') {
        return a.ship.name.localeCompare(b.ship.name) * dir;
      }
      if (sortKey === 'upgrades') {
        const av = a.isNotUpdated ? -1 : a.upgradedPartsCount;
        const bv = b.isNotUpdated ? -1 : b.upgradedPartsCount;
        if (av !== bv) return (av - bv) * dir;
        return a.ship.name.localeCompare(b.ship.name);
      }
      if (sortKey === 'livery') {
        const av = a.isNotUpdated ? -1 : a.hasLivery ? 1 : 0;
        const bv = b.isNotUpdated ? -1 : b.hasLivery ? 1 : 0;
        if (av !== bv) return (av - bv) * dir;
        return a.ship.name.localeCompare(b.ship.name);
      }
      // updated
      const ats = a.isNotUpdated ? 0 : Date.parse(a.ship.updatedAt || a.ship.savedAt || '') || 0;
      const bts = b.isNotUpdated ? 0 : Date.parse(b.ship.updatedAt || b.ship.savedAt || '') || 0;
      if (ats !== bts) return (ats - bts) * dir;
      return a.ship.name.localeCompare(b.ship.name);
    });
  }, [shipsWithDiffs, search, filter, sortKey, sortDir, duplicateShipIds]);

  const activeSelectedIds = useMemo(() => {
    const valid = new Set(ships.map((s) => s.id));
    const filtered = new Set<string>();
    for (const id of selectedIds) {
      if (valid.has(id)) filtered.add(id);
    }
    return filtered;
  }, [selectedIds, ships]);

  const allVisibleSelected =
    filteredAndSorted.length > 0 &&
    filteredAndSorted.every((r) => activeSelectedIds.has(r.ship.id));

  const someVisibleSelected =
    !allVisibleSelected &&
    filteredAndSorted.some((r) => activeSelectedIds.has(r.ship.id));

  const toggleSelectRow = (shipId: string) => {
    setConfirmBulkDelete(false);
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(shipId)) next.delete(shipId);
      else next.add(shipId);
      return next;
    });
  };

  const toggleSelectAllVisible = () => {
    setConfirmBulkDelete(false);
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allVisibleSelected) {
        for (const r of filteredAndSorted) next.delete(r.ship.id);
      } else {
        for (const r of filteredAndSorted) next.add(r.ship.id);
      }
      return next;
    });
  };

  const handleConfirmBulkDelete = () => {
    const ids = Array.from(activeSelectedIds);
    if (ids.length === 0) return;
    onDeleteShipsBulk(ids);
    setSelectedIds(new Set());
    setConfirmBulkDelete(false);
  };

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortDir((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(key);
      setSortDir(key === 'name' ? 'asc' : 'desc');
    }
  };

  return (
    <div className="space-y-6">
      {/* Hero / Summary Telemetry Stats */}
      <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          icon={<HangarIcon className="h-5 w-5 text-fd-olive dark:text-fd-olive-pale" />}
          label="Fleet Ships"
          value={String(stats.totalShips)}
          subtext={
            stats.notUpdatedShips > 0
              ? `${stats.updatedShips} updated · ${stats.notUpdatedShips} pending`
              : 'Docked in your hangar'
          }
          accent="olive"
        />
        <StatCard
          icon={<Sparkles className="h-5 w-5 text-fd-vermilion" />}
          label="Ships Upgraded"
          value={String(stats.upgradedShips)}
          subtext={`of ${stats.updatedShips} updated`}
          accent="vermilion"
        />
        <StatCard
          icon={<CargoLoadoutIcon className="h-5 w-5 text-fd-olive dark:text-fd-cream" />}
          label="Upgraded Parts"
          value={String(stats.totalUpgradedParts)}
          subtext="Swapped or added slots"
          accent="neutral"
        />
        <StatCard
          icon={<Coins className="h-5 w-5 text-fd-vermilion" />}
          label="Replacement Total"
          value={stats.totalFee > 0 ? `${stats.totalFee.toLocaleString()}` : '0'}
          subtext="Combined aUEC fee"
          accent="vermilion"
        />
      </section>

      {/* Search & Filter Toolbar */}
      <section className="flex flex-col gap-3.5 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative flex-1 max-w-md">
          <ScannerSearchIcon className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-fd-khaki" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Scan ships or components (e.g. Polaris, Helix, LTI)..."
            className={`w-full rounded-[4px] border border-slate-200 bg-fd-cream-card py-2.5 pl-10 ${search ? 'pr-9' : 'pr-4'} text-sm text-fd-charcoal placeholder:text-fd-khaki-dark/70 transition focus:border-fd-vermilion focus:outline-none focus:ring-2 focus:ring-fd-vermilion/20 dark:border-fd-steel dark:bg-fd-carbon dark:text-fd-cream dark:placeholder:text-fd-khaki dark:focus:border-fd-vermilion`}
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch('')}
              aria-label="Clear search"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-[3px] p-1 text-fd-khaki transition hover:text-fd-charcoal dark:hover:text-fd-cream cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <FilterPill active={filter === 'all'} onClick={() => setFilter('all')}>
            All Ships <span className="ml-1 font-mono tabular-nums opacity-80">{ships.length}</span>
          </FilterPill>
          <FilterPill active={filter === 'upgraded'} onClick={() => setFilter('upgraded')}>
            Upgraded <span className="ml-1 font-mono tabular-nums opacity-80">{stats.upgradedShips}</span>
          </FilterPill>
          <FilterPill active={filter === 'stock'} onClick={() => setFilter('stock')}>
            All Stock <span className="ml-1 font-mono tabular-nums opacity-80">{stats.stockShips}</span>
          </FilterPill>
          {(stats.notUpdatedShips > 0 || filter === 'not-updated') && (
            <FilterPill active={filter === 'not-updated'} onClick={() => setFilter('not-updated')}>
              Pending <span className="ml-1 font-mono tabular-nums opacity-80">{stats.notUpdatedShips}</span>
            </FilterPill>
          )}
          {(duplicateShipIds.size > 0 || filter === 'duplicates') && (
            <FilterPill active={filter === 'duplicates'} onClick={() => setFilter('duplicates')}>
              Duplicates <span className="ml-1 font-mono tabular-nums opacity-80">{duplicateShipIds.size}</span>
            </FilterPill>
          )}
          {(stats.pledgedShips > 0 || filter === 'pledged' || filter === 'in-game') && (
            <>
              {(stats.pledgedShips > 0 || filter === 'pledged') && (
                <FilterPill active={filter === 'pledged'} onClick={() => setFilter('pledged')}>
                  RSI Pledged <span className="ml-1 font-mono tabular-nums opacity-80">{stats.pledgedShips}</span>
                </FilterPill>
              )}
              {(stats.inGameShips > 0 || filter === 'in-game') && (
                <FilterPill active={filter === 'in-game'} onClick={() => setFilter('in-game')}>
                  In-Game <span className="ml-1 font-mono tabular-nums opacity-80">{stats.inGameShips}</span>
                </FilterPill>
              )}
            </>
          )}
        </div>
      </section>

      {/* Duplicate Ships Alert Banner */}
      {duplicateGroups.length > 0 && (
        <section className="flex flex-wrap items-center justify-between gap-3 rounded-[4px] border border-fd-pending/40 border-l-4 border-l-fd-pending bg-fd-pending/10 px-5 py-3.5 dark:border-fd-pending/35 dark:bg-fd-pending/10">
          <div className="flex items-start gap-3">
            <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-[4px] bg-fd-pending/20 text-fd-pending">
              <Copy className="h-4 w-4" />
            </div>
            <div className="text-sm">
              <div className="font-display font-bold uppercase tracking-[0.04em] text-fd-charcoal dark:text-fd-cream">
                <span className="font-mono tabular-nums">{extraDuplicateCount}</span> duplicate{' '}
                {extraDuplicateCount === 1 ? 'ship' : 'ships'} detected across{' '}
                <span className="font-mono tabular-nums">{duplicateGroups.length}</span>{' '}
                {duplicateGroups.length === 1 ? 'model' : 'models'}
              </div>
              <div className="mt-0.5 text-xs text-slate-600 dark:text-fd-khaki">
                {duplicateGroups
                  .slice(0, 3)
                  .map((g) => `${g.modelName} (${g.rows.length}×)`)
                  .join(' · ')}
                {duplicateGroups.length > 3 ? ` · +${duplicateGroups.length - 3} more` : ''}
              </div>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setFilter(filter === 'duplicates' ? 'all' : 'duplicates')}
              className="rounded-[4px] border border-fd-pending/40 bg-fd-cream-card px-3.5 py-2 font-display text-xs font-semibold uppercase tracking-[0.05em] text-fd-charcoal transition hover:bg-fd-pending/15 dark:bg-fd-carbon dark:text-fd-cream dark:hover:bg-fd-steel cursor-pointer"
            >
              {filter === 'duplicates' ? 'Show All Ships' : 'Filter Duplicates'}
            </button>
            <button
              type="button"
              onClick={openDedupeModal}
              className="inline-flex items-center gap-1.5 rounded-[4px] bg-fd-vermilion px-3.5 py-2 font-display text-xs font-bold uppercase tracking-[0.06em] text-fd-cream shadow-2xs transition hover:bg-fd-vermilion-hover cursor-pointer"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Review &amp; Clean Up
            </button>
          </div>
        </section>
      )}

      {/* Bulk Selection Bar */}
      {activeSelectedIds.size > 0 && (
        <section className="flex flex-wrap items-center justify-between gap-3 rounded-[4px] border border-fd-olive/50 border-l-4 border-l-fd-olive bg-fd-cream-card px-5 py-3 shadow-xs dark:border-fd-steel dark:border-l-fd-olive-light dark:bg-fd-carbon">
          <div className="flex items-center gap-3 text-sm font-semibold text-fd-charcoal dark:text-fd-cream">
            <span className="font-display uppercase tracking-[0.05em]">
              <span className="font-mono tabular-nums">{activeSelectedIds.size}</span>{' '}
              {activeSelectedIds.size === 1 ? 'ship' : 'ships'} selected
            </span>
            <button
              type="button"
              onClick={() => {
                setSelectedIds(new Set());
                setConfirmBulkDelete(false);
              }}
              className="text-xs font-medium text-fd-khaki-dark hover:text-fd-charcoal dark:text-fd-khaki dark:hover:text-fd-cream cursor-pointer"
            >
              Clear selection
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {!confirmBulkDelete ? (
              <>
                <button
                  type="button"
                  onClick={() => {
                    onSetShipsPledge(Array.from(activeSelectedIds), true);
                    setSelectedIds(new Set());
                  }}
                  className="inline-flex items-center gap-1.5 rounded-[4px] border border-fd-olive/50 bg-fd-olive/12 px-3 py-2 font-display text-xs font-semibold uppercase tracking-[0.05em] text-fd-olive transition hover:bg-fd-olive hover:text-fd-cream dark:border-fd-olive-light/50 dark:bg-fd-olive/30 dark:text-fd-cream cursor-pointer"
                >
                  <Award className="h-3.5 w-3.5" />
                  Mark Pledged
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onSetShipsPledge(Array.from(activeSelectedIds), false);
                    setSelectedIds(new Set());
                  }}
                  className="inline-flex items-center gap-1.5 rounded-[4px] border border-slate-300 bg-fd-cream-card px-3 py-2 font-display text-xs font-semibold uppercase tracking-[0.05em] text-slate-700 transition hover:border-fd-khaki hover:bg-fd-cream-subtle dark:border-fd-steel dark:bg-fd-steel dark:text-fd-cream cursor-pointer"
                >
                  Mark In-Game
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmBulkDelete(true)}
                  className="inline-flex items-center gap-1.5 rounded-[4px] border border-fd-vermilion/50 bg-fd-vermilion/10 px-3.5 py-2 font-display text-xs font-semibold uppercase tracking-[0.05em] text-fd-vermilion transition hover:bg-fd-vermilion hover:text-fd-cream cursor-pointer"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Delete Selected ({activeSelectedIds.size})
                </button>
              </>
            ) : (
              <div className="flex items-center gap-2 rounded-[4px] border border-fd-vermilion/50 bg-fd-vermilion/12 px-3 py-1.5">
                <span className="text-xs font-semibold text-fd-vermilion dark:text-fd-cream">
                  Delete {activeSelectedIds.size}{' '}
                  {activeSelectedIds.size === 1 ? 'ship' : 'ships'}?
                </span>
                <button
                  type="button"
                  onClick={handleConfirmBulkDelete}
                  className="rounded-[3px] bg-fd-vermilion px-3 py-1 font-display text-xs font-bold uppercase tracking-[0.05em] text-fd-cream hover:bg-fd-vermilion-hover cursor-pointer"
                >
                  Confirm
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmBulkDelete(false)}
                  className="rounded-[3px] bg-fd-cream-card px-2.5 py-1 text-xs font-medium text-slate-600 hover:bg-fd-cream-subtle dark:bg-fd-steel dark:text-fd-cream cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            )}
          </div>
        </section>
      )}

      {/* Fleet Ships Manifest Table */}
      {filteredAndSorted.length === 0 ? (
        <div className="rounded-[6px] border border-dashed border-slate-300 bg-fd-cream-card p-12 text-center dark:border-fd-steel dark:bg-fd-carbon">
          <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-[4px] border border-fd-vermilion/30 bg-fd-vermilion/10 text-fd-vermilion">
            <HangarIcon className="h-7 w-7" />
          </div>
          <h3 className="font-display text-xl font-bold uppercase tracking-[0.05em] text-fd-charcoal dark:text-fd-cream">
            {ships.length === 0 ? 'Your Hangar Is Empty' : 'No Ships Match Your Filter'}
          </h3>
          <p className="mx-auto mt-2 max-w-md text-sm text-slate-500 dark:text-fd-khaki">
            {ships.length === 0
              ? 'Import your fleet from ASOP Fleet Manager screenshots or scan a ship Loadout Estimate to start tracking upgrades.'
              : 'Try clearing your search term or switching filters.'}
          </p>
          {ships.length > 0 && (search.trim() !== '' || filter !== 'all') && (
            <div className="mt-5 flex justify-center">
              <button
                type="button"
                onClick={() => {
                  setSearch('');
                  setFilter('all');
                }}
                className="inline-flex items-center gap-2 rounded-[4px] border border-slate-300 bg-fd-cream-card px-4 py-2 font-display text-xs font-semibold uppercase tracking-[0.06em] text-fd-charcoal transition hover:border-fd-vermilion hover:text-fd-vermilion dark:border-fd-steel dark:bg-fd-steel dark:text-fd-cream dark:hover:border-fd-vermilion cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
                Clear Filter &amp; Search
              </button>
            </div>
          )}
          {ships.length === 0 && (
            <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
              {onOpenRsiSync && (
                <button
                  onClick={onOpenRsiSync}
                  className="inline-flex items-center gap-2 rounded-[4px] border border-fd-olive/60 bg-fd-olive/15 px-5 py-2.5 font-display text-xs font-semibold uppercase tracking-[0.06em] text-fd-olive transition hover:bg-fd-olive hover:text-fd-cream dark:border-fd-olive-light/50 dark:bg-fd-olive/30 dark:text-fd-cream cursor-pointer"
                >
                  <Link2 className="h-4 w-4" />
                  Sync RSI Hangar
                </button>
              )}
              <button
                onClick={onOpenAsopImport}
                className="inline-flex items-center gap-2 rounded-[4px] border border-slate-300 bg-fd-cream-card px-5 py-2.5 font-display text-xs font-semibold uppercase tracking-[0.06em] text-fd-charcoal transition hover:border-fd-olive hover:bg-fd-cream-subtle dark:border-fd-steel dark:bg-fd-steel dark:text-fd-cream dark:hover:border-fd-olive-light cursor-pointer"
              >
                <CargoLoadoutIcon className="h-4 w-4 text-fd-olive dark:text-fd-olive-pale" />
                Import ASOP Fleet
              </button>
              <button
                onClick={onOpenImport}
                className="inline-flex items-center gap-2 rounded-[4px] bg-fd-vermilion px-5 py-2.5 font-display text-xs font-bold uppercase tracking-[0.06em] text-fd-cream shadow-xs transition hover:bg-fd-vermilion-hover cursor-pointer"
              >
                <Camera className="h-4 w-4" />
                Import Loadout Screenshot
              </button>
            </div>
          )}
        </div>
      ) : (
        <section className="overflow-hidden rounded-[6px] border border-slate-200 bg-fd-cream-card shadow-xs dark:border-fd-steel dark:bg-fd-carbon">
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left">
              <thead>
                <tr className="border-b border-slate-200 bg-fd-cream-subtle/80 font-display text-[11px] font-bold uppercase tracking-[0.08em] text-fd-khaki-dark dark:border-fd-steel dark:bg-fd-charcoal/70 dark:text-fd-khaki">
                  <th className="w-10 pl-5 pr-2 py-3.5">
                    <input
                      type="checkbox"
                      checked={allVisibleSelected}
                      ref={(el) => {
                        if (el) el.indeterminate = someVisibleSelected;
                      }}
                      onChange={toggleSelectAllVisible}
                      aria-label="Select all visible ships"
                      className="h-4 w-4 rounded-[2px] border-slate-300 accent-fd-vermilion focus:ring-fd-vermilion dark:border-fd-khaki/50 dark:bg-fd-steel cursor-pointer"
                    />
                  </th>
                  <th className="px-4 py-3.5">
                    <button
                      type="button"
                      onClick={() => toggleSort('name')}
                      className="inline-flex items-center gap-1.5 hover:text-fd-charcoal dark:hover:text-fd-cream cursor-pointer"
                    >
                      <span>Ship Manifest</span>
                      <SortIcon active={sortKey === 'name'} dir={sortDir} />
                    </button>
                  </th>
                  <th className="px-6 py-3.5">
                    <button
                      type="button"
                      onClick={() => toggleSort('upgrades')}
                      className="inline-flex items-center gap-1.5 hover:text-fd-charcoal dark:hover:text-fd-cream cursor-pointer"
                    >
                      <span>Upgraded Parts</span>
                      <SortIcon active={sortKey === 'upgrades'} dir={sortDir} />
                    </button>
                  </th>
                  <th className="px-6 py-3.5">
                    <button
                      type="button"
                      onClick={() => toggleSort('livery')}
                      className="inline-flex items-center gap-1.5 hover:text-fd-charcoal dark:hover:text-fd-cream cursor-pointer"
                    >
                      <span>Livery Added</span>
                      <SortIcon active={sortKey === 'livery'} dir={sortDir} />
                    </button>
                  </th>
                  <th className="px-6 py-3.5 whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => toggleSort('updated')}
                      className="inline-flex items-center gap-1.5 hover:text-fd-charcoal dark:hover:text-fd-cream cursor-pointer"
                    >
                      <span>Last Updated</span>
                      <SortIcon active={sortKey === 'updated'} dir={sortDir} />
                    </button>
                  </th>
                  <th className="px-6 py-3.5 text-right">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200/70 dark:divide-fd-steel">
                {filteredAndSorted.map(
                  ({ ship, isNotUpdated, summary, upgradedPartsCount, hasLivery, plannedCount }) => {
                    const shipUrl = buildAppUrl({ page: 'ship', slug: ship.slug });
                    const handleNav = (e: React.MouseEvent<HTMLAnchorElement>) => {
                      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
                      e.preventDefault();
                      onSelectShip(ship.slug);
                    };

                    const isSelected = activeSelectedIds.has(ship.id);
                    const isConfirmingDelete = confirmRowDeleteId === ship.id;
                    const shortIns = formatShortInsurance(ship.rsiPledge?.insurance);
                    const isLti = shortIns === 'LTI';

                    return (
                      <tr
                        key={ship.id}
                        className={`group transition ${
                          isSelected
                            ? 'bg-fd-vermilion/8 dark:bg-fd-vermilion/12'
                            : 'hover:bg-fd-cream-subtle/60 dark:hover:bg-fd-steel/60'
                        }`}
                      >
                        {/* Row Select Checkbox */}
                        <td className="w-10 pl-5 pr-2 py-4 align-middle">
                          <input
                            type="checkbox"
                            checked={isSelected}
                            onChange={() => toggleSelectRow(ship.id)}
                            aria-label={`Select ${ship.name}`}
                            className="h-4 w-4 rounded-[2px] border-slate-300 accent-fd-vermilion focus:ring-fd-vermilion dark:border-fd-khaki/50 dark:bg-fd-steel cursor-pointer"
                          />
                        </td>

                        {/* Ship Name */}
                        <td className="px-4 py-4 align-middle">
                          <div className="flex flex-wrap items-center gap-2">
                            <a
                              href={shipUrl}
                              onClick={handleNav}
                              className="font-display text-base font-bold uppercase tracking-[0.03em] text-fd-charcoal transition hover:text-fd-vermilion dark:text-fd-cream dark:hover:text-fd-vermilion-hover"
                            >
                              {ship.name}
                            </a>
                            {ship.nickname && (
                              <span className="rounded-[2px] border border-slate-200 bg-fd-cream-subtle px-2 py-0.5 text-xs font-medium text-slate-600 dark:border-fd-steel dark:bg-fd-steel dark:text-fd-cream/90">
                                “{ship.nickname}”
                              </span>
                            )}
                            {ship.rsiPledge?.inHangar && (
                              <span
                                className={`inline-flex items-center gap-1 rounded-[2px] border px-2 py-0.5 font-mono text-[11px] font-semibold uppercase tracking-[0.04em] ${
                                  isLti
                                    ? 'border-fd-vermilion/50 bg-fd-vermilion/15 text-fd-vermilion dark:border-fd-vermilion/60 dark:bg-fd-vermilion/25 dark:text-fd-cream'
                                    : 'border-fd-olive/50 bg-fd-olive/15 text-fd-olive dark:border-fd-olive-light/50 dark:bg-fd-olive/35 dark:text-fd-cream'
                                }`}
                                title={[
                                  `In RSI Hangar: ${ship.rsiPledge.pledgeName}`,
                                  ship.rsiPledge.insurance,
                                  ship.rsiPledge.pledgeDate,
                                ]
                                  .filter(Boolean)
                                  .join(' · ')}
                              >
                                <Award className={`h-3 w-3 ${isLti ? 'text-fd-vermilion dark:text-fd-vermilion-hover' : 'text-fd-olive dark:text-fd-olive-pale'}`} />
                                Pledged
                                {shortIns ? ` · ${shortIns}` : ''}
                              </span>
                            )}
                            {plannedCount > 0 && (
                              <span className="inline-flex items-center gap-1 rounded-[2px] border border-fd-olive/40 bg-fd-olive/12 px-2 py-0.5 font-mono text-[11px] font-semibold tabular-nums text-fd-olive dark:border-fd-olive-light/40 dark:bg-fd-olive/30 dark:text-fd-cream">
                                <ShoppingCart className="h-3 w-3" />
                                {plannedCount} planned
                              </span>
                            )}
                          </div>
                          <div className="mt-0.5 text-xs text-fd-khaki-dark dark:text-fd-khaki">
                            {ship.role} · {ship.manufacturer}
                          </div>
                        </td>

                        {/* Upgraded Parts Count */}
                        <td className="px-6 py-4 align-middle">
                          {isNotUpdated ? (
                            <span className="inline-flex items-center gap-1.5 rounded-[2px] border border-fd-pending/40 bg-fd-pending/12 px-2.5 py-1 font-display text-xs font-semibold uppercase tracking-[0.05em] text-fd-pending">
                              Not Updated
                            </span>
                          ) : !summary.hasStockProfile ? (
                            syncingStockShipIds?.has(ship.id) ? (
                              <span className="inline-flex items-center gap-1.5 font-mono text-xs text-fd-khaki">
                                <Loader2 className="h-3 w-3 animate-spin text-fd-olive dark:text-fd-olive-pale" />
                                <span>Syncing Wiki…</span>
                              </span>
                            ) : (
                              <span className="font-mono text-xs text-fd-khaki">
                                — <span>(No Wiki stock)</span>
                              </span>
                            )
                          ) : upgradedPartsCount > 0 ? (
                            <span className="inline-flex items-center gap-1.5 rounded-[2px] border border-fd-vermilion/45 bg-fd-vermilion/12 px-2.5 py-1 font-mono text-xs font-bold tabular-nums text-fd-vermilion dark:border-fd-vermilion/50 dark:bg-fd-vermilion/22 dark:text-fd-cream">
                              <Sparkles className="h-3.5 w-3.5 text-fd-vermilion" />
                              {upgradedPartsCount}
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1.5 rounded-[2px] border border-fd-olive/40 bg-fd-olive/12 px-2.5 py-1 font-mono text-xs font-semibold tabular-nums text-fd-olive dark:border-fd-olive-light/40 dark:bg-fd-olive/35 dark:text-fd-cream">
                              <InsuranceIcon className="h-3.5 w-3.5 text-fd-olive dark:text-fd-olive-pale" />
                              0 <span className="font-sans font-normal opacity-80">Stock</span>
                            </span>
                          )}
                        </td>

                        {/* Livery Added */}
                        <td className="px-6 py-4 align-middle">
                          {isNotUpdated ? (
                            <span className="font-mono text-sm text-fd-khaki">—</span>
                          ) : hasLivery ? (
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="inline-flex items-center gap-1 rounded-[2px] border border-fd-olive/45 bg-fd-olive/15 px-2 py-0.5 font-display text-[11px] font-semibold uppercase tracking-[0.05em] text-fd-olive dark:border-fd-olive-light/45 dark:bg-fd-olive/35 dark:text-fd-cream">
                                <Palette className="h-3 w-3" />
                                Paint
                              </span>
                              <span className="text-sm text-slate-700 dark:text-fd-cream/90">
                                {summary.liveries.map((l) => l.name).join(', ')}
                              </span>
                            </div>
                          ) : (
                            <span className="inline-flex items-center rounded-[2px] bg-fd-cream-subtle px-2 py-0.5 font-mono text-[11px] uppercase text-fd-khaki-dark dark:bg-fd-steel dark:text-fd-khaki">
                              None
                            </span>
                          )}
                        </td>

                        {/* Last Updated */}
                        <td className="px-6 py-4 align-middle whitespace-nowrap">
                          {isNotUpdated ? (
                            <span
                              className="font-mono text-xs text-fd-khaki"
                              title={
                                formatExactDate(ship.savedAt)
                                  ? `Added from ASOP on ${formatExactDate(ship.savedAt)}`
                                  : undefined
                              }
                            >
                              Not updated
                            </span>
                          ) : (
                            <span
                              className="inline-flex items-center gap-1.5 font-mono text-xs tabular-nums text-slate-600 dark:text-fd-khaki"
                              title={formatExactDate(ship.updatedAt || ship.savedAt)}
                            >
                              <ClaimTimerIcon className="h-3.5 w-3.5 text-fd-khaki" />
                              {formatTimeAgo(ship.updatedAt || ship.savedAt)}
                            </span>
                          )}
                        </td>

                        {/* Actions: Quick Delete & Link to Full Ship Details */}
                        <td className="px-6 py-4 text-right align-middle whitespace-nowrap">
                          <div className="inline-flex items-center justify-end gap-2">
                            {isConfirmingDelete ? (
                              <div className="inline-flex items-center gap-1.5 rounded-[4px] border border-fd-vermilion/50 bg-fd-vermilion/12 px-2.5 py-1.5">
                                <span className="text-xs font-semibold text-fd-vermilion dark:text-fd-cream">
                                  Delete?
                                </span>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setConfirmRowDeleteId(null);
                                    setSelectedIds((prev) => {
                                      const next = new Set(prev);
                                      next.delete(ship.id);
                                      return next;
                                    });
                                    onDeleteShip(ship.id);
                                  }}
                                  className="rounded-[3px] bg-fd-vermilion px-2.5 py-1 font-display text-xs font-bold uppercase text-fd-cream hover:bg-fd-vermilion-hover cursor-pointer"
                                >
                                  Yes
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmRowDeleteId(null)}
                                  className="rounded-[3px] bg-fd-cream-card px-2 py-1 text-xs font-medium text-slate-600 hover:bg-fd-cream-subtle dark:bg-fd-steel dark:text-fd-cream cursor-pointer"
                                >
                                  No
                                </button>
                              </div>
                            ) : (
                              <>
                                <button
                                  type="button"
                                  onClick={() =>
                                    onSetShipsPledge([ship.id], !ship.rsiPledge?.inHangar)
                                  }
                                  title={
                                    ship.rsiPledge?.inHangar
                                      ? `Marked as RSI Pledge — click to mark ${ship.name} as In-Game`
                                      : `Mark ${ship.name} as RSI Pledge`
                                  }
                                  aria-label={
                                    ship.rsiPledge?.inHangar
                                      ? `Unmark ${ship.name} as RSI Pledge`
                                      : `Mark ${ship.name} as RSI Pledge`
                                  }
                                  className={`inline-flex items-center justify-center rounded-[4px] border p-2 transition cursor-pointer ${
                                    ship.rsiPledge?.inHangar
                                      ? 'border-fd-olive/45 bg-fd-olive/12 text-fd-olive hover:border-fd-vermilion/50 hover:bg-fd-vermilion/10 hover:text-fd-vermilion dark:border-fd-olive-light/45 dark:bg-fd-olive/30 dark:text-fd-olive-pale'
                                      : 'border-transparent text-fd-khaki hover:border-fd-olive/40 hover:bg-fd-olive/10 hover:text-fd-olive dark:hover:text-fd-cream'
                                  }`}
                                >
                                  <Award className="h-4 w-4" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmRowDeleteId(ship.id)}
                                  title={`Delete ${ship.name}`}
                                  aria-label={`Delete ${ship.name}`}
                                  className="inline-flex items-center justify-center rounded-[4px] border border-transparent p-2 text-fd-khaki transition hover:border-fd-vermilion/40 hover:bg-fd-vermilion/10 hover:text-fd-vermilion cursor-pointer"
                                >
                                  <Trash2 className="h-4 w-4" />
                                </button>
                                <a
                                  href={shipUrl}
                                  onClick={handleNav}
                                  className="inline-flex items-center gap-1.5 rounded-[4px] border border-slate-200 bg-fd-cream px-3 py-1.5 font-display text-xs font-semibold uppercase tracking-[0.06em] text-fd-charcoal transition hover:border-fd-vermilion hover:bg-fd-vermilion hover:text-fd-cream dark:border-fd-steel dark:bg-fd-steel dark:text-fd-cream dark:hover:border-fd-vermilion dark:hover:bg-fd-vermilion"
                                >
                                  <span>Inspect</span>
                                  <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" />
                                </a>
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  },
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}
      {/* Duplicate Cleanup Review Modal */}
      {dedupeModalOpen && duplicateGroups.length > 0 && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-fd-charcoal/75 p-4 backdrop-blur-xs">
          <div className="flex max-h-[88vh] w-full max-w-3xl flex-col overflow-hidden rounded-[6px] border border-slate-200 bg-fd-cream-card shadow-2xl dark:border-fd-steel dark:bg-fd-carbon">
            <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4 dark:border-fd-steel">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-[4px] bg-fd-pending/15 text-fd-pending">
                  <AlertTriangle className="h-5 w-5" />
                </div>
                <div>
                  <h2 className="font-display text-lg font-bold uppercase tracking-[0.05em] text-fd-charcoal dark:text-fd-cream">
                    Clean Up Duplicate Ships
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-fd-khaki">
                    The newest upgraded copy of each ship is kept by default. Uncheck any copy you want to keep.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setDedupeModalOpen(false)}
                className="rounded-[4px] p-2 text-fd-khaki hover:bg-fd-cream-subtle hover:text-fd-charcoal dark:hover:bg-fd-steel dark:hover:text-fd-cream cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex-1 space-y-4 overflow-y-auto px-6 py-5">
              {duplicateGroups.map((group) => {
                const keptCount = group.rows.filter((r) => !dedupeDeleteIds.has(r.ship.id)).length;
                return (
                  <div
                    key={group.key}
                    className="overflow-hidden rounded-[4px] border border-slate-200 dark:border-fd-steel"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-fd-cream-subtle/80 px-4 py-2.5 dark:border-fd-steel dark:bg-fd-charcoal/70">
                      <div className="flex items-center gap-2">
                        <span className="font-display text-sm font-bold uppercase tracking-[0.04em] text-fd-charcoal dark:text-fd-cream">
                          {group.modelName}
                        </span>
                        <span className="rounded-[2px] bg-fd-pending/15 px-2 py-0.5 font-mono text-xs font-semibold tabular-nums text-fd-pending">
                          {group.rows.length}×
                        </span>
                      </div>
                      <span className="font-mono text-xs tabular-nums text-slate-500 dark:text-fd-khaki">
                        Keeping {keptCount} · Deleting {group.rows.length - keptCount}
                      </span>
                    </div>

                    <div className="divide-y divide-slate-200/70 dark:divide-fd-steel">
                      {group.rows.map((row) => {
                        const markedForDelete = dedupeDeleteIds.has(row.ship.id);
                        const isRecommended = row.ship.id === group.recommendedKeepId;
                        return (
                          <div
                            key={row.ship.id}
                            className={`flex flex-wrap items-center justify-between gap-3 px-4 py-3 transition ${
                              markedForDelete
                                ? 'bg-fd-vermilion/6 dark:bg-fd-vermilion/10'
                                : 'bg-fd-olive/6 dark:bg-fd-olive/15'
                            }`}
                          >
                            <label className="flex min-w-0 flex-1 items-start gap-3 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={markedForDelete}
                                onChange={() => toggleDedupeDelete(row.ship.id)}
                                className="mt-1 h-4 w-4 rounded-[2px] border-slate-300 accent-fd-vermilion focus:ring-fd-vermilion dark:border-fd-khaki/50 dark:bg-fd-steel"
                              />
                              <div className="min-w-0 flex-1">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span
                                    className={`font-display text-sm font-semibold uppercase tracking-[0.03em] ${
                                      markedForDelete
                                        ? 'text-fd-khaki line-through'
                                        : 'text-fd-charcoal dark:text-fd-cream'
                                    }`}
                                  >
                                    {row.ship.name}
                                    {row.ship.nickname ? ` (“${row.ship.nickname}”)` : ''}
                                  </span>
                                  {markedForDelete ? (
                                    <span className="rounded-[2px] bg-fd-vermilion/15 px-2 py-0.5 font-mono text-[11px] font-semibold uppercase text-fd-vermilion dark:text-fd-cream">
                                      Will Delete
                                    </span>
                                  ) : (
                                    <span className="inline-flex items-center gap-1 rounded-[2px] bg-fd-olive/18 px-2 py-0.5 font-mono text-[11px] font-semibold uppercase text-fd-olive dark:bg-fd-olive/40 dark:text-fd-cream">
                                      <Check className="h-3 w-3" />
                                      {isRecommended ? 'Keeping (Recommended)' : 'Keeping'}
                                    </span>
                                  )}
                                </div>
                                <div className="mt-1 flex flex-wrap items-center gap-2 font-mono text-xs text-slate-500 dark:text-fd-khaki">
                                  {row.isNotUpdated ? (
                                    <span>Not Updated</span>
                                  ) : (
                                    <>
                                      <span>
                                        {row.upgradedPartsCount > 0
                                          ? `${row.upgradedPartsCount} upgraded parts`
                                          : '0 (Stock)'}
                                      </span>
                                      <span>·</span>
                                      <span>
                                        {row.hasLivery
                                          ? row.summary.liveries.map((l) => l.name).join(', ')
                                          : 'No livery'}
                                      </span>
                                      {row.ship.replacementFee != null && (
                                        <>
                                          <span>·</span>
                                          <span>
                                            {row.ship.replacementFee.toLocaleString()} aUEC
                                          </span>
                                        </>
                                      )}
                                    </>
                                  )}
                                  <span>·</span>
                                  <span title={formatExactDate(row.ship.updatedAt || row.ship.savedAt)}>
                                    Updated {formatTimeAgo(row.ship.updatedAt || row.ship.savedAt)}
                                  </span>
                                </div>
                              </div>
                            </label>

                            {markedForDelete && (
                              <button
                                type="button"
                                onClick={() => keepOnlyInGroup(group.key, row.ship.id)}
                                className="shrink-0 rounded-[4px] border border-slate-200 bg-fd-cream-card px-2.5 py-1 font-display text-xs font-semibold uppercase tracking-[0.04em] text-fd-charcoal hover:border-fd-olive dark:border-fd-steel dark:bg-fd-steel dark:text-fd-cream cursor-pointer"
                              >
                                Keep This One
                              </button>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-fd-cream-subtle/70 px-6 py-4 dark:border-fd-steel dark:bg-fd-charcoal/70">
              <div className="font-mono text-xs tabular-nums text-slate-600 dark:text-fd-khaki">
                {dedupeDeleteIds.size}{' '}
                {dedupeDeleteIds.size === 1 ? 'duplicate ship' : 'duplicate ships'} selected for
                removal
              </div>
              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => setDedupeModalOpen(false)}
                  className="rounded-[4px] border border-slate-300 bg-fd-cream-card px-4 py-2 font-display text-xs font-semibold uppercase tracking-[0.05em] text-fd-charcoal hover:bg-fd-cream-subtle dark:border-fd-steel dark:bg-fd-steel dark:text-fd-cream cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleConfirmDedupe}
                  disabled={dedupeDeleteIds.size === 0}
                  className="inline-flex items-center gap-2 rounded-[4px] bg-fd-vermilion px-5 py-2 font-display text-xs font-bold uppercase tracking-[0.06em] text-fd-cream shadow-xs transition hover:bg-fd-vermilion-hover disabled:opacity-50 cursor-pointer"
                >
                  <Trash2 className="h-4 w-4" />
                  Delete {dedupeDeleteIds.size}{' '}
                  {dedupeDeleteIds.size === 1 ? 'Duplicate' : 'Duplicates'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function SortIcon({ active, dir }: { active: boolean; dir: SortDir }) {
  if (!active) return <ArrowUpDown className="h-3.5 w-3.5 opacity-40" />;
  return dir === 'asc' ? (
    <ArrowUp className="h-3.5 w-3.5 text-fd-vermilion" />
  ) : (
    <ArrowDown className="h-3.5 w-3.5 text-fd-vermilion" />
  );
}

function StatCard({
  icon,
  label,
  value,
  subtext,
  accent = 'neutral',
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
  subtext: string;
  accent?: 'olive' | 'vermilion' | 'neutral';
}) {
  const topBarMap = {
    olive: 'bg-fd-olive dark:bg-fd-olive-light',
    vermilion: 'bg-fd-vermilion',
    neutral: 'bg-fd-khaki',
  };

  const iconBoxMap = {
    olive: 'border-fd-olive/30 bg-fd-olive/12 dark:border-fd-olive-light/30 dark:bg-fd-olive/30',
    vermilion: 'border-fd-vermilion/30 bg-fd-vermilion/12 dark:border-fd-vermilion/35 dark:bg-fd-vermilion/20',
    neutral: 'border-slate-200 bg-fd-cream-subtle dark:border-fd-steel dark:bg-fd-steel',
  };

  return (
    <div className="relative overflow-hidden rounded-[4px] border border-slate-200 bg-fd-cream-card p-5 shadow-xs dark:border-fd-steel dark:bg-fd-carbon">
      <div className={`absolute inset-x-0 top-0 h-[2px] ${topBarMap[accent]}`} />
      <div className="flex items-center justify-between">
        <span className="font-display text-xs font-semibold uppercase tracking-[0.07em] text-fd-khaki-dark dark:text-fd-khaki">
          {label}
        </span>
        <div
          className={`flex h-9 w-9 items-center justify-center rounded-[4px] border ${iconBoxMap[accent]}`}
        >
          {icon}
        </div>
      </div>
      <div className="mt-3 font-mono text-3xl font-bold tracking-tight tabular-nums text-fd-charcoal dark:text-fd-cream">
        {value}
      </div>
      <div className="mt-1 text-xs text-fd-khaki-dark dark:text-fd-khaki">{subtext}</div>
    </div>
  );
}

function FilterPill({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      onClick={onClick}
      className={`rounded-[4px] px-3 py-2 font-display text-xs font-semibold uppercase tracking-[0.05em] transition cursor-pointer ${
        active
          ? 'bg-fd-vermilion text-fd-cream shadow-xs'
          : 'border border-slate-200 bg-fd-cream-card text-slate-600 hover:border-fd-olive hover:text-fd-charcoal dark:border-fd-steel dark:bg-fd-carbon dark:text-fd-khaki dark:hover:border-fd-khaki/50 dark:hover:text-fd-cream'
      }`}
    >
      {children}
    </button>
  );
}
