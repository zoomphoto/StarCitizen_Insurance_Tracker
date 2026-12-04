import {
  ArrowDown,
  ArrowRight,
  ArrowUp,
  ArrowUpDown,
  Award,
  Camera,
  Clock,
  Coins,
  Layers,
  Link2,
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
  onOpenAsopImport: () => void;
  onOpenRsiSync?: () => void;
}

type FleetFilter = 'all' | 'upgraded' | 'stock' | 'not-updated' | 'pledged' | 'in-game';
type SortKey = 'name' | 'upgrades' | 'livery' | 'updated';
type SortDir = 'asc' | 'desc';

function formatShortInsurance(insurance?: string): string | null {
  if (!insurance) return null;
  if (/lifetime|lti/i.test(insurance)) return 'LTI';
  const months = insurance.match(/(\d+)\s*month/i);
  if (months) return `${months[1]}m`;
  const years = insurance.match(/(\d+)\s*year/i);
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
  onSelectShip,
  onOpenImport,
  onOpenAsopImport,
  onOpenRsiSync,
}: FleetOverviewProps) {
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<FleetFilter>('all');
  const [sortKey, setSortKey] = useState<SortKey>('name');
  const [sortDir, setSortDir] = useState<SortDir>('asc');

  const shipsWithDiffs = useMemo(() => {
    return ships.map((ship) => {
      const isNotUpdated = ship.loadoutUpdated === false;
      const stockProfile = ship.shipUuid ? stockCache[ship.shipUuid] : undefined;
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
  }, [shipsWithDiffs, search, filter, sortKey, sortDir]);

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortDir((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(key);
      setSortDir(key === 'name' ? 'asc' : 'desc');
    }
  };

  return (
    <div className="space-y-8">
      {/* Hero / Summary Stats */}
      <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          icon={<Layers className="h-5 w-5 text-slate-600 dark:text-slate-300" />}
          label="Fleet Ships"
          value={String(stats.totalShips)}
          subtext={
            stats.notUpdatedShips > 0
              ? `${stats.updatedShips} updated · ${stats.notUpdatedShips} not updated`
              : 'Saved in your hangar'
          }
        />
        <StatCard
          icon={<Sparkles className="h-5 w-5 text-amber-600 dark:text-amber-400" />}
          label="Ships Upgraded"
          value={String(stats.upgradedShips)}
          subtext={`of ${stats.updatedShips} updated`}
          accent="amber"
        />
        <StatCard
          icon={<Wrench className="h-5 w-5 text-indigo-600 dark:text-indigo-400" />}
          label="Upgraded Parts"
          value={String(stats.totalUpgradedParts)}
          subtext="Swapped or added slots"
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
            placeholder="Search ships or components (e.g. Polaris, Helix)..."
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
            All Stock ({stats.stockShips})
          </FilterPill>
          {stats.notUpdatedShips > 0 && (
            <FilterPill active={filter === 'not-updated'} onClick={() => setFilter('not-updated')}>
              Not Updated ({stats.notUpdatedShips})
            </FilterPill>
          )}
          {stats.pledgedShips > 0 && (
            <>
              <FilterPill active={filter === 'pledged'} onClick={() => setFilter('pledged')}>
                RSI Pledged ({stats.pledgedShips})
              </FilterPill>
              {stats.inGameShips > 0 && (
                <FilterPill active={filter === 'in-game'} onClick={() => setFilter('in-game')}>
                  In-Game ({stats.inGameShips})
                </FilterPill>
              )}
            </>
          )}
        </div>
      </section>

      {/* Fleet Ships Table */}
      {filteredAndSorted.length === 0 ? (
        <div className="rounded-2xl border-2 border-dashed border-slate-200 bg-white p-12 text-center dark:border-slate-800 dark:bg-slate-900">
          <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-amber-50 text-amber-600 dark:bg-amber-500/15 dark:text-amber-400">
            <Camera className="h-7 w-7" />
          </div>
          <h3 className="text-xl font-semibold text-slate-900 dark:text-white">
            {ships.length === 0 ? 'Your hangar is empty' : 'No ships match your filter'}
          </h3>
          <p className="mx-auto mt-2 max-w-md text-base text-slate-500 dark:text-slate-400">
            {ships.length === 0
              ? 'Import your fleet from ASOP Fleet Manager screenshots or scan a ship Loadout Estimate to start tracking upgrades.'
              : 'Try clearing your search term or switching filters.'}
          </p>
          {ships.length === 0 && (
            <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
              {onOpenRsiSync && (
                <button
                  onClick={onOpenRsiSync}
                  className="inline-flex items-center gap-2 rounded-xl border border-amber-300 bg-amber-50 px-5 py-3 text-base font-semibold text-amber-900 shadow-xs transition hover:bg-amber-100 dark:border-amber-500/40 dark:bg-amber-500/15 dark:text-amber-300 dark:hover:bg-amber-500/25 cursor-pointer"
                >
                  <Link2 className="h-5 w-5" />
                  Sync RSI Hangar
                </button>
              )}
              <button
                onClick={onOpenAsopImport}
                className="inline-flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-5 py-3 text-base font-medium text-slate-800 shadow-xs transition hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700 cursor-pointer"
              >
                <Layers className="h-5 w-5 text-amber-600 dark:text-amber-400" />
                Import ASOP Fleet
              </button>
              <button
                onClick={onOpenImport}
                className="inline-flex items-center gap-2 rounded-xl bg-slate-900 px-6 py-3 text-base font-medium text-white shadow-sm transition hover:bg-slate-800 dark:bg-amber-500 dark:text-slate-950 dark:hover:bg-amber-400 cursor-pointer"
              >
                <Camera className="h-5 w-5" />
                Import Loadout Screenshot
              </button>
            </div>
          )}
        </div>
      ) : (
        <section className="overflow-hidden rounded-2xl border border-slate-200/90 bg-white shadow-xs dark:border-slate-800 dark:bg-slate-900">
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left">
              <thead>
                <tr className="border-b border-slate-200/90 bg-slate-50/80 text-xs font-semibold uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:bg-slate-800/50 dark:text-slate-400">
                  <th className="px-6 py-4">
                    <button
                      type="button"
                      onClick={() => toggleSort('name')}
                      className="inline-flex items-center gap-1.5 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                    >
                      <span>Ship Name</span>
                      <SortIcon active={sortKey === 'name'} dir={sortDir} />
                    </button>
                  </th>
                  <th className="px-6 py-4">
                    <button
                      type="button"
                      onClick={() => toggleSort('upgrades')}
                      className="inline-flex items-center gap-1.5 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                    >
                      <span>Upgraded Parts</span>
                      <SortIcon active={sortKey === 'upgrades'} dir={sortDir} />
                    </button>
                  </th>
                  <th className="px-6 py-4">
                    <button
                      type="button"
                      onClick={() => toggleSort('livery')}
                      className="inline-flex items-center gap-1.5 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                    >
                      <span>Livery Added</span>
                      <SortIcon active={sortKey === 'livery'} dir={sortDir} />
                    </button>
                  </th>
                  <th className="px-6 py-4 whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => toggleSort('updated')}
                      className="inline-flex items-center gap-1.5 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                    >
                      <span>Last Updated</span>
                      <SortIcon active={sortKey === 'updated'} dir={sortDir} />
                    </button>
                  </th>
                  <th className="px-6 py-4 text-right">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {filteredAndSorted.map(
                  ({ ship, isNotUpdated, summary, upgradedPartsCount, hasLivery, plannedCount }) => {
                    const shipUrl = buildAppUrl({ page: 'ship', slug: ship.slug });
                    const handleNav = (e: React.MouseEvent<HTMLAnchorElement>) => {
                      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
                      e.preventDefault();
                      onSelectShip(ship.slug);
                    };

                    return (
                      <tr
                        key={ship.id}
                        className="group transition hover:bg-amber-50/40 dark:hover:bg-slate-800/50"
                      >
                        {/* Ship Name */}
                        <td className="px-6 py-4 align-middle">
                          <div className="flex flex-wrap items-center gap-2">
                            <a
                              href={shipUrl}
                              onClick={handleNav}
                              className="text-base font-bold text-slate-900 transition hover:text-amber-700 dark:text-white dark:hover:text-amber-400"
                            >
                              {ship.name}
                            </a>
                            {ship.nickname && (
                              <span className="rounded-md bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                                “{ship.nickname}”
                              </span>
                            )}
                            {ship.rsiPledge?.inHangar && (
                              <span
                                className="inline-flex items-center gap-1 rounded-full border border-indigo-200 bg-indigo-50 px-2.5 py-0.5 text-xs font-semibold text-indigo-800 dark:border-indigo-500/30 dark:bg-indigo-500/15 dark:text-indigo-300"
                                title={[
                                  `In RSI Hangar: ${ship.rsiPledge.pledgeName}`,
                                  ship.rsiPledge.insurance,
                                  ship.rsiPledge.pledgeDate,
                                ]
                                  .filter(Boolean)
                                  .join(' · ')}
                              >
                                <Award className="h-3 w-3 text-indigo-600 dark:text-indigo-400" />
                                Pledged
                                {formatShortInsurance(ship.rsiPledge.insurance)
                                  ? ` · ${formatShortInsurance(ship.rsiPledge.insurance)}`
                                  : ''}
                              </span>
                            )}
                            {plannedCount > 0 && (
                              <span className="inline-flex items-center gap-1 rounded-full bg-sky-100 px-2.5 py-0.5 text-xs font-semibold text-sky-900 dark:bg-sky-500/15 dark:text-sky-300">
                                <ShoppingCart className="h-3 w-3 text-sky-600 dark:text-sky-400" />
                                {plannedCount} planned
                              </span>
                            )}
                          </div>
                          <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                            {ship.role} · {ship.manufacturer}
                          </div>
                        </td>

                        {/* Upgraded Parts Count */}
                        <td className="px-6 py-4 align-middle">
                          {isNotUpdated ? (
                            <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-50 px-3 py-1 text-xs font-semibold text-amber-800 border border-amber-200/80 dark:bg-amber-500/10 dark:text-amber-300 dark:border-amber-500/30">
                              Not Updated
                            </span>
                          ) : !summary.hasStockProfile ? (
                            <span className="text-sm text-slate-500 dark:text-slate-400">
                              — <span className="text-xs">(No Wiki stock)</span>
                            </span>
                          ) : upgradedPartsCount > 0 ? (
                            <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-100/90 px-3 py-1 text-sm font-semibold text-amber-900 dark:bg-amber-500/15 dark:text-amber-300">
                              <Sparkles className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
                              {upgradedPartsCount}
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-3 py-1 text-sm font-semibold text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300">
                              <ShieldCheck className="h-3.5 w-3.5" />
                              0 <span className="font-normal opacity-80">(Stock)</span>
                            </span>
                          )}
                        </td>

                        {/* Livery Added */}
                        <td className="px-6 py-4 align-middle">
                          {isNotUpdated ? (
                            <span className="text-sm text-slate-400 dark:text-slate-500">—</span>
                          ) : hasLivery ? (
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="inline-flex items-center gap-1 rounded-full bg-violet-100 px-2.5 py-0.5 text-xs font-semibold text-violet-900 dark:bg-violet-500/15 dark:text-violet-300">
                                <Palette className="h-3.5 w-3.5 text-violet-600 dark:text-violet-400" />
                                Yes
                              </span>
                              <span className="text-sm text-slate-600 dark:text-slate-300">
                                {summary.liveries.map((l) => l.name).join(', ')}
                              </span>
                            </div>
                          ) : (
                            <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-500 dark:bg-slate-800 dark:text-slate-400">
                              No
                            </span>
                          )}
                        </td>

                        {/* Last Updated */}
                        <td className="px-6 py-4 align-middle whitespace-nowrap">
                          {isNotUpdated ? (
                            <span
                              className="text-sm text-slate-400 dark:text-slate-500"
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
                              className="inline-flex items-center gap-1.5 text-sm text-slate-600 dark:text-slate-300"
                              title={formatExactDate(ship.updatedAt || ship.savedAt)}
                            >
                              <Clock className="h-3.5 w-3.5 text-slate-400 dark:text-slate-500" />
                              {formatTimeAgo(ship.updatedAt || ship.savedAt)}
                            </span>
                          )}
                        </td>

                        {/* Link to Full Ship Details */}
                        <td className="px-6 py-4 text-right align-middle whitespace-nowrap">
                          <a
                            href={shipUrl}
                            onClick={handleNav}
                            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-sm font-semibold text-slate-700 shadow-2xs transition hover:border-amber-300 hover:bg-amber-50/70 hover:text-amber-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:border-amber-500/50 dark:hover:bg-amber-500/10 dark:hover:text-amber-300"
                          >
                            <span>View Details</span>
                            <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
                          </a>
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
    </div>
  );
}

function SortIcon({ active, dir }: { active: boolean; dir: SortDir }) {
  if (!active) return <ArrowUpDown className="h-3.5 w-3.5 opacity-40" />;
  return dir === 'asc' ? (
    <ArrowUp className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
  ) : (
    <ArrowDown className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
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
      className={`rounded-xl px-4 py-2.5 text-sm font-medium transition cursor-pointer ${active
          ? 'bg-slate-900 text-white shadow-xs dark:bg-amber-500 dark:text-slate-950 dark:font-semibold'
          : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-100 hover:text-slate-900 dark:bg-slate-900 dark:text-slate-300 dark:border-slate-800 dark:hover:bg-slate-800 dark:hover:text-white'
        }`}
    >
      {children}
    </button>
  );
}
