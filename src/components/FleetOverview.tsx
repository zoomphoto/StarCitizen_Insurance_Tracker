import {
  ArrowRight,
  Camera,
  CheckCircle2,
  Coins,
  Layers,
  Palette,
  Search,
  ShieldCheck,
  ShoppingCart,
  Sparkles,
  Wrench,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { normalizeLoadoutItems } from '../services/componentCatalog';
import { compareLoadoutToStock } from '../services/diffEngine';
import { buildAppUrl } from '../services/router';
import type {
  ComponentCatalogByCategory,
  ShipDiffSummary,
  ShipStockProfile,
  ShoppingListItem,
  TrackedShip,
} from '../types';

interface FleetOverviewProps {
  ships: TrackedShip[];
  stockCache: Record<string, ShipStockProfile>;
  componentCatalog: ComponentCatalogByCategory;
  shoppingItems: ShoppingListItem[];
  onSelectShip: (slug: string) => void;
  onOpenImport: () => void;
}

type FleetFilter = 'all' | 'upgraded' | 'stock';

function formatAuec(amount?: number): string {
  if (amount == null) return '—';
  return `${amount.toLocaleString()} aUEC`;
}

export function FleetOverview({
  ships,
  stockCache,
  componentCatalog,
  shoppingItems,
  onSelectShip,
  onOpenImport,
}: FleetOverviewProps) {
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<FleetFilter>('all');

  const shipsWithDiffs = useMemo(() => {
    return ships.map((ship) => {
      const stockProfile = ship.shipUuid ? stockCache[ship.shipUuid] : undefined;
      const normalizedItems = normalizeLoadoutItems(
        ship.items,
        componentCatalog,
        stockProfile?.stockComponents,
      );
      const summary = compareLoadoutToStock(normalizedItems, stockProfile);
      return { ship, stockProfile, summary };
    });
  }, [ships, stockCache, componentCatalog]);

  const stats = useMemo(() => {
    let upgradedShips = 0;
    let totalUpgradedParts = 0;
    let totalFee = 0;

    for (const { ship, summary } of shipsWithDiffs) {
      if (summary.hasUpgrades) upgradedShips++;
      totalUpgradedParts += summary.upgradedCount + summary.addedCount;
      totalFee += ship.replacementFee || 0;
    }

    return {
      totalShips: ships.length,
      upgradedShips,
      totalUpgradedParts,
      totalFee,
    };
  }, [ships.length, shipsWithDiffs]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return shipsWithDiffs.filter(({ ship, summary }) => {
      if (filter === 'upgraded' && !summary.hasUpgrades) return false;
      if (filter === 'stock' && summary.hasUpgrades) return false;
      if (!q) return true;
      const matchShip =
        ship.name.toLowerCase().includes(q) ||
        ship.role.toLowerCase().includes(q) ||
        ship.manufacturer.toLowerCase().includes(q) ||
        (ship.nickname || '').toLowerCase().includes(q);
      if (matchShip) return true;
      return ship.items.some((item) => item.name.toLowerCase().includes(q));
    });
  }, [shipsWithDiffs, search, filter]);

  return (
    <div className="space-y-8">
      {/* Hero / Summary Stats */}
      <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          icon={<Layers className="h-5 w-5 text-slate-600 dark:text-slate-300" />}
          label="Insured Ships"
          value={String(stats.totalShips)}
          subtext="Saved in your hangar"
        />
        <StatCard
          icon={<Sparkles className="h-5 w-5 text-amber-600 dark:text-amber-400" />}
          label="Ships Upgraded"
          value={String(stats.upgradedShips)}
          subtext={`of ${stats.totalShips} tracked`}
          accent="amber"
        />
        <StatCard
          icon={<Wrench className="h-5 w-5 text-indigo-600 dark:text-indigo-400" />}
          label="Upgraded Items"
          value={String(stats.totalUpgradedParts)}
          subtext="Swapped or added parts"
          accent="indigo"
        />
        <StatCard
          icon={<Coins className="h-5 w-5 text-emerald-600 dark:text-emerald-400" />}
          label="Replacement Total"
          value={stats.totalFee > 0 ? `${stats.totalFee.toLocaleString()}` : '0'}
          subtext="Combined aUEC fee"
          accent="emerald"
        />
      </section>

      {/* Search & Filter Toolbar */}
      <section className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative flex-1 max-w-md">
          <Search className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-slate-400 dark:text-slate-500" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search ships or components (e.g. Helix, AllStop)..."
            className="w-full rounded-xl border border-slate-200 bg-white py-3 pl-12 pr-4 text-base text-slate-900 placeholder:text-slate-400 shadow-xs transition focus:border-amber-500 focus:outline-none focus:ring-4 focus:ring-amber-500/10 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100 dark:placeholder:text-slate-500 dark:focus:border-amber-400"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <FilterPill active={filter === 'all'} onClick={() => setFilter('all')}>
            All Ships ({ships.length})
          </FilterPill>
          <FilterPill active={filter === 'upgraded'} onClick={() => setFilter('upgraded')}>
            Upgraded ({stats.upgradedShips})
          </FilterPill>
          <FilterPill active={filter === 'stock'} onClick={() => setFilter('stock')}>
            All Stock ({ships.length - stats.upgradedShips})
          </FilterPill>
        </div>
      </section>

      {/* Ship Cards Grid */}
      {filtered.length === 0 ? (
        <div className="rounded-2xl border-2 border-dashed border-slate-200 bg-white p-12 text-center dark:border-slate-800 dark:bg-slate-900">
          <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-amber-50 text-amber-600 dark:bg-amber-500/15 dark:text-amber-400">
            <Camera className="h-7 w-7" />
          </div>
          <h3 className="text-xl font-semibold text-slate-900 dark:text-white">
            {ships.length === 0 ? 'Your hangar is empty' : 'No ships match your filter'}
          </h3>
          <p className="mx-auto mt-2 max-w-md text-base text-slate-500 dark:text-slate-400">
            {ships.length === 0
              ? 'Drop a Star Citizen Loadout Estimate screenshot or pick a ship from the Star Citizen Wiki to start tracking your upgrades.'
              : 'Try clearing your search term or switching filters.'}
          </p>
          {ships.length === 0 && (
            <button
              onClick={onOpenImport}
              className="mt-6 inline-flex items-center gap-2 rounded-xl bg-slate-900 px-6 py-3 text-base font-medium text-white shadow-sm transition hover:bg-slate-800 dark:bg-amber-500 dark:text-slate-950 dark:hover:bg-amber-400 cursor-pointer"
            >
              <Camera className="h-5 w-5" />
              Import Loadout Screenshot
            </button>
          )}
        </div>
      ) : (
        <section className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          {filtered.map(({ ship, summary }) => (
            <ShipCard
              key={ship.id}
              ship={ship}
              summary={summary}
              plannedCount={
                shoppingItems.filter((p) => p.shipId === ship.id && p.status !== 'installed').length
              }
              onClick={() => onSelectShip(ship.slug)}
            />
          ))}
        </section>
      )}
    </div>
  );
}

function StatCard({
  icon,
  label,
  value,
  subtext,
  accent = 'slate',
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
  subtext: string;
  accent?: 'slate' | 'amber' | 'indigo' | 'emerald';
}) {
  const bgMap = {
    slate: 'bg-slate-100 dark:bg-slate-800',
    amber: 'bg-amber-50 dark:bg-amber-500/15',
    indigo: 'bg-indigo-50 dark:bg-indigo-500/15',
    emerald: 'bg-emerald-50 dark:bg-emerald-500/15',
  };

  return (
    <div className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900">
      <div className="flex items-center justify-between">
        <span className="text-sm font-medium text-slate-500 dark:text-slate-400">{label}</span>
        <div className={`flex h-10 w-10 items-center justify-center rounded-xl ${bgMap[accent]}`}>
          {icon}
        </div>
      </div>
      <div className="mt-3 text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
        {value}
      </div>
      <div className="mt-1 text-sm text-slate-500 dark:text-slate-400">{subtext}</div>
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
      className={`rounded-xl px-4 py-2.5 text-sm font-medium transition cursor-pointer ${
        active
          ? 'bg-slate-900 text-white shadow-xs dark:bg-amber-500 dark:text-slate-950 dark:font-semibold'
          : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-100 hover:text-slate-900 dark:bg-slate-900 dark:text-slate-300 dark:border-slate-800 dark:hover:bg-slate-800 dark:hover:text-white'
      }`}
    >
      {children}
    </button>
  );
}

function ShipCard({
  ship,
  summary,
  plannedCount,
  onClick,
}: {
  ship: TrackedShip;
  summary: ShipDiffSummary;
  plannedCount: number;
  onClick: () => void;
}) {
  const upgradedRows = summary.diffs.filter(
    (d) =>
      d.item.category !== 'Livery' &&
      (d.status === 'upgraded' || d.status === 'partial' || d.status === 'added'),
  );
  const nonLiveryUpgrades = upgradedRows.length;
  const hasCustomLivery = summary.liveries.length > 0;

  const shipUrl = buildAppUrl({ page: 'ship', slug: ship.slug });

  return (
    <a
      href={shipUrl}
      onClick={(e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
        e.preventDefault();
        onClick();
      }}
      className="group flex flex-col justify-between rounded-2xl border border-slate-200/90 bg-white p-6 text-left shadow-xs transition hover:-translate-y-0.5 hover:border-amber-300 hover:shadow-md dark:border-slate-800 dark:bg-slate-900 dark:hover:border-amber-500/50 dark:hover:shadow-black/30 cursor-pointer"
    >
      <div>
        {/* Card Header */}
        <div className="flex items-start justify-between gap-4">
          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              <h2 className="text-xl font-bold text-slate-900 group-hover:text-amber-700 transition dark:text-white dark:group-hover:text-amber-400">
                {ship.name}
              </h2>
              {ship.nickname && (
                <span className="rounded-lg bg-slate-100 px-2.5 py-0.5 text-sm font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                  “{ship.nickname}”
                </span>
              )}
            </div>
            <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
              {ship.role} · {ship.manufacturer}
            </p>
          </div>

          <div className="shrink-0 text-right">
            <div className="text-base font-semibold text-slate-900 dark:text-slate-100">
              {formatAuec(ship.replacementFee)}
            </div>
            <div className="text-xs text-slate-400 dark:text-slate-500">Replacement fee</div>
          </div>
        </div>

        {/* Status Summary Bar */}
        <div className="mt-5 flex flex-wrap items-center gap-2.5">
          {!summary.hasStockProfile ? (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-slate-100 px-3 py-1 text-sm font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300">
              No Wiki stock matched yet
            </span>
          ) : nonLiveryUpgrades > 0 ? (
            <>
              <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-100/90 px-3.5 py-1 text-sm font-semibold text-amber-900 dark:bg-amber-500/15 dark:text-amber-300">
                <Sparkles className="h-4 w-4 text-amber-600 dark:text-amber-400" />
                {nonLiveryUpgrades} upgraded {nonLiveryUpgrades === 1 ? 'slot' : 'slots'}
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-full bg-slate-100 px-3 py-1 text-sm font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                <CheckCircle2 className="h-4 w-4 text-slate-400 dark:text-slate-500" />
                {summary.stockCount} stock
              </span>
            </>
          ) : (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-3.5 py-1 text-sm font-semibold text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300">
              <ShieldCheck className="h-4 w-4" />
              All Components Stock ({summary.stockCount})
            </span>
          )}

          {hasCustomLivery ? (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-violet-100 px-3.5 py-1 text-sm font-semibold text-violet-900 dark:bg-violet-500/15 dark:text-violet-300">
              <Palette className="h-4 w-4 text-violet-600 dark:text-violet-400" />
              {summary.liveries.map((l) => l.name).join(', ')}
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-slate-100/80 px-3 py-1 text-sm font-medium text-slate-500 dark:bg-slate-800/80 dark:text-slate-400">
              <Palette className="h-3.5 w-3.5 text-slate-400 dark:text-slate-500" />
              Stock Livery
            </span>
          )}

          {plannedCount > 0 && (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-sky-100 px-3 py-1 text-sm font-semibold text-sky-900 dark:bg-sky-500/15 dark:text-sky-300">
              <ShoppingCart className="h-3.5 w-3.5 text-sky-600 dark:text-sky-400" />
              {plannedCount} planned
            </span>
          )}
        </div>

        {/* Highlighted Upgraded Components */}
        {upgradedRows.length > 0 && (
          <div className="mt-5 border-t border-slate-100 pt-4 dark:border-slate-800">
            <div className="mb-2.5 text-xs font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
              Upgraded & Added Components
            </div>
            <div className="flex flex-wrap gap-2">
              {upgradedRows.slice(0, 6).map((diff) => {
                const isAdded = diff.status === 'added';
                const qtyLabel =
                  diff.status === 'partial'
                    ? `+${diff.upgradedQty}×`
                    : diff.item.quantity > 1
                      ? `${diff.item.quantity}×`
                      : '';
                return (
                  <span
                    key={diff.item.id}
                    className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium ${
                      isAdded
                        ? 'bg-indigo-50 text-indigo-800 border border-indigo-200/70 dark:bg-indigo-500/15 dark:text-indigo-200 dark:border-indigo-500/30'
                        : 'bg-amber-50 text-amber-900 border border-amber-200/80 dark:bg-amber-500/10 dark:text-amber-200 dark:border-amber-500/30'
                    }`}
                  >
                    {qtyLabel && <span className="font-bold opacity-80">{qtyLabel}</span>}
                    <span>{diff.item.name}</span>
                  </span>
                );
              })}
              {upgradedRows.length > 6 && (
                <span className="inline-flex items-center rounded-lg bg-slate-100 px-3 py-1.5 text-sm font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                  +{upgradedRows.length - 6} more
                </span>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Footer */}
      <div className="mt-6 flex items-center justify-between border-t border-slate-100 pt-4 text-sm text-slate-500 dark:border-slate-800 dark:text-slate-400">
        <span>
          {ship.totalItems ? `${ship.totalItems} insured items` : `${ship.items.length} entries`}
        </span>
        <span className="inline-flex items-center gap-1 font-medium text-slate-700 group-hover:text-amber-700 transition dark:text-slate-300 dark:group-hover:text-amber-400">
          View full loadout
          <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
        </span>
      </div>
    </a>
  );
}
