import {
  ArrowRight,
  Box,
  Briefcase,
  CheckCircle2,
  Coins,
  MapPin,
  PackageCheck,
  Ship,
  ShoppingCart,
  Trash2,
  Wrench,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { loadShoppingViewPrefs, saveShoppingViewPrefs } from '../services/storage';
import type { ShoppingListItem } from '../types';

interface ShoppingListViewProps {
  items: ShoppingListItem[];
  onTogglePurchased: (id: string) => void;
  onChangeShop: (id: string, terminalName: string, priceBuy: number) => void;
  onApplyToShip: (plan: ShoppingListItem) => void;
  onRemoveItem: (id: string) => void;
  onClearInstalled: () => void;
  onOpenShip: (shipId: string) => void;
  onOpenMission?: (missionSlug: string) => void;
}

type GroupMode = 'station' | 'ship';
type KindFilter = 'all' | 'upgrade' | 'material';

export function ShoppingListView({
  items,
  onTogglePurchased,
  onChangeShop,
  onApplyToShip,
  onRemoveItem,
  onClearInstalled,
  onOpenShip,
  onOpenMission,
}: ShoppingListViewProps) {
  const [groupBy, setGroupBy] = useState<GroupMode>(() => loadShoppingViewPrefs().groupBy);
  const [kindFilter, setKindFilter] = useState<KindFilter>('all');

  useEffect(() => {
    saveShoppingViewPrefs({ groupBy });
  }, [groupBy]);

  const allActiveItems = useMemo(
    () => items.filter((it) => it.status !== 'installed'),
    [items],
  );
  const hasMaterialOrders = useMemo(
    () => allActiveItems.some((it) => it.kind === 'material'),
    [allActiveItems],
  );
  const hasShipUpgrades = useMemo(
    () => allActiveItems.some((it) => it.kind !== 'material'),
    [allActiveItems],
  );
  const activeItems = useMemo(() => {
    if (kindFilter === 'material') return allActiveItems.filter((it) => it.kind === 'material');
    if (kindFilter === 'upgrade') return allActiveItems.filter((it) => it.kind !== 'material');
    return allActiveItems;
  }, [allActiveItems, kindFilter]);
  const installedItems = useMemo(
    () => items.filter((it) => it.status === 'installed'),
    [items],
  );

  const stats = useMemo(() => {
    let totalCost = 0;
    let remainingCost = 0;
    const stations = new Set<string>();

    for (const it of activeItems) {
      const lineTotal = (it.unitPrice || 0) * it.quantity;
      totalCost += lineTotal;
      if (it.status === 'planned') remainingCost += lineTotal;
      if (it.selectedShop) stations.add(it.selectedShop);
    }

    return {
      activeCount: activeItems.length,
      totalCost,
      remainingCost,
      stationCount: stations.size,
      installedCount: installedItems.length,
    };
  }, [activeItems, installedItems.length]);

  const grouped = useMemo(() => {
    const map = new Map<string, ShoppingListItem[]>();
    for (const it of activeItems) {
      const key =
        groupBy === 'station'
          ? it.selectedShop || (it.isLootOnly ? 'Loot / Contested Zones' : 'Location Not Set')
          : it.shipNickname
            ? `${it.shipName} (“${it.shipNickname}”)`
            : it.shipName;
      const list = map.get(key) || [];
      list.push(it);
      map.set(key, list);
    }
    return Array.from(map.entries()).sort((a, b) => a[0].localeCompare(b[0]));
  }, [activeItems, groupBy]);

  return (
    <div className="space-y-6">
      {/* Header Stats */}
      <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="relative overflow-hidden rounded-[4px] border border-slate-200 bg-fd-cream-card p-5 shadow-xs dark:border-fd-steel dark:bg-fd-carbon">
          <div className="absolute inset-x-0 top-0 h-[2px] bg-fd-vermilion" />
          <div className="flex items-center justify-between">
            <span className="font-display text-xs font-semibold uppercase tracking-[0.07em] text-fd-khaki-dark dark:text-fd-khaki">
              {hasMaterialOrders && !hasShipUpgrades ? 'Purchase Orders' : 'Planned Items'}
            </span>
            <div className="flex h-9 w-9 items-center justify-center rounded-[4px] border border-fd-vermilion/30 bg-fd-vermilion/12">
              <ShoppingCart className="h-4 w-4 text-fd-vermilion" />
            </div>
          </div>
          <div className="mt-3 font-mono text-3xl font-bold tabular-nums text-fd-charcoal dark:text-fd-cream">
            {stats.activeCount}
          </div>
          <div className="mt-1 text-xs text-fd-khaki-dark dark:text-fd-khaki">
            Waiting to buy or deliver
          </div>
        </div>

        <div className="relative overflow-hidden rounded-[4px] border border-slate-200 bg-fd-cream-card p-5 shadow-xs dark:border-fd-steel dark:bg-fd-carbon">
          <div className="absolute inset-x-0 top-0 h-[2px] bg-fd-olive dark:bg-fd-olive-light" />
          <div className="flex items-center justify-between">
            <span className="font-display text-xs font-semibold uppercase tracking-[0.07em] text-fd-khaki-dark dark:text-fd-khaki">
              Remaining Budget
            </span>
            <div className="flex h-9 w-9 items-center justify-center rounded-[4px] border border-fd-olive/30 bg-fd-olive/12 dark:bg-fd-olive/30">
              <Coins className="h-4 w-4 text-fd-olive dark:text-fd-olive-pale" />
            </div>
          </div>
          <div className="mt-3 font-mono text-3xl font-bold tabular-nums text-fd-charcoal dark:text-fd-cream">
            {stats.remainingCost.toLocaleString()}
          </div>
          <div className="mt-1 font-mono text-xs tabular-nums text-fd-khaki-dark dark:text-fd-khaki">
            aUEC ({stats.totalCost.toLocaleString()} total)
          </div>
        </div>

        <div className="relative overflow-hidden rounded-[4px] border border-slate-200 bg-fd-cream-card p-5 shadow-xs dark:border-fd-steel dark:bg-fd-carbon">
          <div className="absolute inset-x-0 top-0 h-[2px] bg-fd-khaki" />
          <div className="flex items-center justify-between">
            <span className="font-display text-xs font-semibold uppercase tracking-[0.07em] text-fd-khaki-dark dark:text-fd-khaki">
              Shop Stops
            </span>
            <div className="flex h-9 w-9 items-center justify-center rounded-[4px] border border-slate-200 bg-fd-cream-subtle dark:border-fd-steel dark:bg-fd-steel">
              <MapPin className="h-4 w-4 text-fd-olive dark:text-fd-cream" />
            </div>
          </div>
          <div className="mt-3 font-mono text-3xl font-bold tabular-nums text-fd-charcoal dark:text-fd-cream">
            {stats.stationCount}
          </div>
          <div className="mt-1 text-xs text-fd-khaki-dark dark:text-fd-khaki">
            Unique stations to visit
          </div>
        </div>

        <div className="relative overflow-hidden rounded-[4px] border border-slate-200 bg-fd-cream-card p-5 shadow-xs dark:border-fd-steel dark:bg-fd-carbon">
          <div className="absolute inset-x-0 top-0 h-[2px] bg-fd-olive dark:bg-fd-olive-light" />
          <div className="flex items-center justify-between">
            <span className="font-display text-xs font-semibold uppercase tracking-[0.07em] text-fd-khaki-dark dark:text-fd-khaki">
              Installed
            </span>
            <div className="flex h-9 w-9 items-center justify-center rounded-[4px] border border-fd-olive/30 bg-fd-olive/12 dark:bg-fd-olive/30">
              <PackageCheck className="h-4 w-4 text-fd-olive dark:text-fd-olive-pale" />
            </div>
          </div>
          <div className="mt-3 font-mono text-3xl font-bold tabular-nums text-fd-charcoal dark:text-fd-cream">
            {stats.installedCount}
          </div>
          <div className="mt-1 text-xs text-fd-khaki-dark dark:text-fd-khaki">
            Auto-checked after re-insuring
          </div>
        </div>
      </section>

      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold uppercase tracking-[0.04em] text-fd-charcoal dark:text-fd-cream">
            Procurement Manifest
          </h1>
          <p className="text-sm text-slate-500 dark:text-fd-khaki">
            Re-insure your ship with a new screenshot after upgrading and items check themselves off automatically.
          </p>
        </div>

        {allActiveItems.length > 0 && (
          <div className="flex flex-wrap items-center gap-2.5">
            {hasMaterialOrders && hasShipUpgrades && (
              <div className="inline-flex rounded-[4px] border border-slate-200 bg-fd-cream-subtle p-1 dark:border-fd-steel dark:bg-fd-carbon">
                {(
                  [
                    { id: 'all', label: 'All' },
                    { id: 'material', label: 'Purchase Orders' },
                    { id: 'upgrade', label: 'Ship Parts' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setKindFilter(opt.id)}
                    className={`rounded-[3px] px-3 py-1.5 font-display text-xs font-semibold uppercase tracking-[0.05em] transition cursor-pointer ${
                      kindFilter === opt.id
                        ? 'bg-fd-olive text-fd-cream shadow-xs'
                        : 'text-slate-600 hover:text-fd-charcoal dark:text-fd-khaki dark:hover:text-fd-cream'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            )}

            <div className="inline-flex rounded-[4px] border border-slate-200 bg-fd-cream-subtle p-1 dark:border-fd-steel dark:bg-fd-carbon">
              <button
                onClick={() => setGroupBy('station')}
                className={`inline-flex items-center gap-1.5 rounded-[3px] px-3.5 py-1.5 font-display text-xs font-semibold uppercase tracking-[0.05em] transition cursor-pointer ${
                  groupBy === 'station'
                    ? 'bg-fd-vermilion text-fd-cream shadow-xs'
                    : 'text-slate-600 hover:text-fd-charcoal dark:text-fd-khaki dark:hover:text-fd-cream'
                }`}
              >
                <MapPin className="h-3.5 w-3.5" />
                By Station
              </button>
              <button
                onClick={() => setGroupBy('ship')}
                className={`inline-flex items-center gap-1.5 rounded-[3px] px-3.5 py-1.5 font-display text-xs font-semibold uppercase tracking-[0.05em] transition cursor-pointer ${
                  groupBy === 'ship'
                    ? 'bg-fd-vermilion text-fd-cream shadow-xs'
                    : 'text-slate-600 hover:text-fd-charcoal dark:text-fd-khaki dark:hover:text-fd-cream'
                }`}
              >
                {hasMaterialOrders ? (
                  <Briefcase className="h-3.5 w-3.5" />
                ) : (
                  <Ship className="h-3.5 w-3.5" />
                )}
                {hasMaterialOrders ? 'By Source' : 'By Ship'}
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Active Shopping List Groups */}
      {activeItems.length === 0 ? (
        <div className="rounded-[6px] border border-dashed border-slate-300 bg-fd-cream-card p-12 text-center dark:border-fd-steel dark:bg-fd-carbon">
          <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-[4px] border border-fd-vermilion/30 bg-fd-vermilion/10 text-fd-vermilion">
            <ShoppingCart className="h-7 w-7" />
          </div>
          <h3 className="font-display text-xl font-bold uppercase tracking-[0.05em] text-fd-charcoal dark:text-fd-cream">
            Your Manifest Is Clear
          </h3>
          <p className="mx-auto mt-2 max-w-md text-sm text-slate-500 dark:text-fd-khaki">
            Open any ship in your fleet and click <strong>Plan Upgrade</strong> next to a Quantum
            Drive, Shield, Weapon, or other part to look up prices and add it here.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {grouped.map(([groupTitle, list]) => {
            const groupTotal = list.reduce(
              (sum, it) => sum + (it.unitPrice || 0) * it.quantity,
              0,
            );
            return (
              <section
                key={groupTitle}
                className="overflow-hidden rounded-[6px] border border-slate-200 bg-fd-cream-card shadow-xs dark:border-fd-steel dark:bg-fd-carbon"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-fd-cream-subtle/80 px-6 py-3.5 dark:border-fd-steel dark:bg-fd-charcoal/70">
                  <div className="flex items-center gap-2.5">
                    {groupBy === 'station' ? (
                      <MapPin className="h-4 w-4 text-fd-vermilion" />
                    ) : (
                      <Ship className="h-4 w-4 text-fd-vermilion" />
                    )}
                    <h2 className="font-display text-sm font-bold uppercase tracking-[0.05em] text-fd-charcoal dark:text-fd-cream">
                      {groupTitle}
                    </h2>
                    <span className="rounded-[2px] bg-fd-olive/15 px-2 py-0.5 font-mono text-xs font-semibold tabular-nums text-fd-olive dark:bg-fd-olive/35 dark:text-fd-cream">
                      {list.length} {list.length === 1 ? 'item' : 'items'}
                    </span>
                  </div>
                  {groupTotal > 0 && (
                    <span className="font-mono text-sm font-bold tabular-nums text-fd-olive dark:text-fd-cream">
                      {groupTotal.toLocaleString()} aUEC
                    </span>
                  )}
                </div>

                <div className="divide-y divide-slate-200/70 dark:divide-fd-steel">
                  {list.map((plan) => {
                    const isPurchased = plan.status === 'purchased';
                    const linePrice = plan.unitPrice ? plan.unitPrice * plan.quantity : null;

                    return (
                      <div
                        key={plan.id}
                        className={`flex flex-col gap-4 px-6 py-4 transition lg:flex-row lg:items-center lg:justify-between ${
                          isPurchased
                            ? 'bg-fd-olive/10 dark:bg-fd-olive/15'
                            : 'hover:bg-fd-cream-subtle/50 dark:hover:bg-fd-steel/50'
                        }`}
                      >
                        <div className="min-w-0 flex-1 space-y-1.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              onClick={() => onTogglePurchased(plan.id)}
                              className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-[3px] border transition cursor-pointer ${
                                isPurchased
                                  ? 'border-fd-olive bg-fd-olive text-fd-cream'
                                  : 'border-slate-300 bg-fd-cream hover:border-fd-vermilion dark:border-fd-khaki/60 dark:bg-fd-steel'
                              }`}
                              title={isPurchased ? 'Mark as not bought yet' : 'Mark as bought in game'}
                            >
                              {isPurchased && <CheckCircle2 className="h-3.5 w-3.5" />}
                            </button>

                            <span
                              className={`font-display text-base font-bold uppercase tracking-[0.03em] ${
                                isPurchased
                                  ? 'line-through text-fd-khaki'
                                  : 'text-fd-charcoal dark:text-fd-cream'
                              }`}
                            >
                              {plan.targetName}
                            </span>

                            <span className="rounded-[2px] bg-fd-cream-subtle px-2 py-0.5 font-mono text-xs font-bold tabular-nums text-fd-charcoal dark:bg-fd-steel dark:text-fd-cream">
                              {plan.kind === 'material' && plan.unit === 'SCU'
                                ? `${plan.quantity} SCU`
                                : `×${plan.quantity}`}
                            </span>

                            {plan.size != null && (
                              <span className="rounded-[2px] bg-fd-cream-subtle px-2 py-0.5 font-mono text-xs font-semibold tabular-nums text-slate-600 dark:bg-fd-steel dark:text-fd-khaki">
                                S{plan.size}
                              </span>
                            )}
                            {plan.grade && (
                              <span className="rounded-[2px] border border-fd-olive/40 bg-fd-olive/12 px-2 py-0.5 font-mono text-xs font-semibold text-fd-olive dark:border-fd-olive-light/40 dark:bg-fd-olive/30 dark:text-fd-cream">
                                GR-{plan.grade}
                              </span>
                            )}
                            {plan.kind === 'material' ? (
                              <span className="inline-flex items-center gap-1 rounded-[2px] border border-amber-500/40 bg-amber-500/12 px-2 py-0.5 font-mono text-[11px] font-semibold uppercase text-amber-800 dark:border-amber-400/35 dark:text-amber-300">
                                <Box className="h-3 w-3" />
                                Purchase Order
                              </span>
                            ) : (
                              <span className="rounded-[2px] border border-slate-200 bg-fd-cream px-2 py-0.5 font-mono text-[11px] uppercase text-slate-500 dark:border-fd-steel dark:bg-fd-charcoal dark:text-fd-khaki">
                                {plan.category}
                              </span>
                            )}
                          </div>

                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pl-7 text-sm text-slate-500 dark:text-fd-khaki">
                            {plan.kind === 'material' ? (
                              plan.missionSlug && onOpenMission ? (
                                <button
                                  type="button"
                                  onClick={() => onOpenMission(plan.missionSlug!)}
                                  className="inline-flex items-center gap-1.5 font-display font-semibold uppercase tracking-[0.03em] text-fd-charcoal hover:text-fd-vermilion hover:underline dark:text-fd-cream dark:hover:text-fd-vermilion-hover cursor-pointer"
                                >
                                  <Briefcase className="h-3.5 w-3.5 text-fd-olive dark:text-fd-olive-pale" />
                                  {plan.missionTitle || plan.shipName}
                                </button>
                              ) : (
                                <span className="inline-flex items-center gap-1.5 font-display font-semibold uppercase tracking-[0.03em] text-fd-charcoal dark:text-fd-cream">
                                  <Briefcase className="h-3.5 w-3.5 text-fd-olive dark:text-fd-olive-pale" />
                                  {plan.missionTitle || plan.shipName}
                                </span>
                              )
                            ) : (
                              <button
                                onClick={() => onOpenShip(plan.shipId)}
                                className="font-display font-semibold uppercase tracking-[0.03em] text-fd-charcoal hover:text-fd-vermilion hover:underline dark:text-fd-cream dark:hover:text-fd-vermilion-hover cursor-pointer"
                              >
                                {plan.shipName}
                                {plan.shipNickname ? ` (“${plan.shipNickname}”)` : ''}
                              </button>
                            )}
                            {plan.replacesName && (
                              <span className="inline-flex items-center gap-1 text-xs">
                                <span>replaces {plan.replacesName}</span>
                                <ArrowRight className="h-3 w-3" />
                                <span className="font-semibold text-fd-vermilion">
                                  {plan.targetName}
                                </span>
                              </span>
                            )}
                          </div>

                          {/* Station Selector if multiple shops carry it */}
                          <div className="pl-7 pt-0.5">
                            {plan.shops.length > 1 ? (
                              <select
                                value={plan.selectedShop || ''}
                                onChange={(e) => {
                                  const found = plan.shops.find(
                                    (s) => s.terminalName === e.target.value,
                                  );
                                  if (found) {
                                    onChangeShop(plan.id, found.terminalName, found.priceBuy);
                                  }
                                }}
                                className="max-w-full rounded-[4px] border border-slate-200 bg-fd-cream px-3 py-1.5 font-mono text-xs text-fd-charcoal focus:border-fd-vermilion focus:outline-none dark:border-fd-steel dark:bg-fd-steel dark:text-fd-cream"
                              >
                                {plan.shops.map((shop, idx) => (
                                  <option key={`${shop.terminalName}-${idx}`} value={shop.terminalName}>
                                    {shop.terminalName}
                                    {shop.starSystem ? ` (${shop.starSystem})` : ''} —{' '}
                                    {shop.priceBuy.toLocaleString()} aUEC
                                  </option>
                                ))}
                              </select>
                            ) : plan.selectedShop ? (
                              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 dark:text-fd-khaki">
                                <MapPin className="h-3.5 w-3.5" />
                                {plan.selectedShop}
                                {plan.shops[0]?.starSystem ? ` (${plan.shops[0].starSystem})` : ''}
                              </span>
                            ) : (
                              <span className="text-xs font-medium text-fd-pending">
                                Loot / Contested Zone (not sold in shops)
                              </span>
                            )}
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-3 pl-7 lg:justify-end lg:pl-0">
                          <div className="text-left lg:text-right">
                            {linePrice != null && linePrice > 0 ? (
                              <>
                                <div className="font-mono text-base font-bold tabular-nums text-fd-olive dark:text-fd-cream">
                                  {linePrice.toLocaleString()} <span className="text-xs font-normal text-fd-khaki">aUEC</span>
                                </div>
                                {plan.quantity > 1 && plan.unitPrice && (
                                  <div className="font-mono text-xs tabular-nums text-fd-khaki">
                                    {plan.unitPrice.toLocaleString()}{' '}
                                    {plan.kind === 'material' && plan.unit === 'SCU' ? '/ SCU' : 'each'}
                                  </div>
                                )}
                              </>
                            ) : (
                              <span className="font-mono text-xs text-fd-khaki">LOOT / TBD</span>
                            )}
                          </div>

                          <div className="flex items-center gap-2">
                            <button
                              onClick={() => onApplyToShip(plan)}
                              className="inline-flex items-center gap-1.5 rounded-[4px] border border-fd-olive/50 bg-fd-olive/12 px-3 py-1.5 font-display text-xs font-semibold uppercase tracking-[0.05em] text-fd-olive transition hover:bg-fd-olive hover:text-fd-cream dark:border-fd-olive-light/50 dark:bg-fd-olive/30 dark:text-fd-cream dark:hover:bg-fd-olive cursor-pointer"
                              title={
                                plan.kind === 'material'
                                  ? 'Mark this purchase order as delivered'
                                  : 'Install directly on the ship record now'
                              }
                            >
                              {plan.kind === 'material' ? (
                                <>
                                  <CheckCircle2 className="h-3.5 w-3.5" />
                                  Mark Delivered
                                </>
                              ) : (
                                <>
                                  <Wrench className="h-3.5 w-3.5" />
                                  Mark Installed
                                </>
                              )}
                            </button>

                            <button
                              onClick={() => onRemoveItem(plan.id)}
                              className="rounded-[4px] p-2 text-fd-khaki hover:bg-fd-vermilion/10 hover:text-fd-vermilion cursor-pointer"
                              title="Remove from shopping list"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            );
          })}
        </div>
      )}

      {/* Recently Installed / Auto-Matched History */}
      {installedItems.length > 0 && (
        <section className="overflow-hidden rounded-[6px] border border-slate-200 bg-fd-cream-card/90 dark:border-fd-steel dark:bg-fd-carbon/80">
          <div className="flex items-center justify-between border-b border-slate-200 px-6 py-3.5 dark:border-fd-steel">
            <div className="flex items-center gap-2">
              <PackageCheck className="h-4 w-4 text-fd-olive dark:text-fd-olive-pale" />
              <h3 className="font-display text-sm font-bold uppercase tracking-[0.05em] text-fd-charcoal dark:text-fd-cream">
                Installed &amp; Completed (<span className="font-mono tabular-nums">{installedItems.length}</span>)
              </h3>
            </div>
            <button
              onClick={onClearInstalled}
              className="font-display text-xs font-semibold uppercase tracking-[0.05em] text-fd-khaki-dark hover:text-fd-vermilion dark:text-fd-khaki dark:hover:text-fd-vermilion cursor-pointer"
            >
              Clear completed
            </button>
          </div>
          <div className="divide-y divide-slate-200/70 dark:divide-fd-steel">
            {installedItems.map((plan) => (
              <div
                key={plan.id}
                className="flex flex-wrap items-center justify-between gap-3 px-6 py-3 text-sm"
              >
                <div className="flex flex-wrap items-center gap-2.5">
                  <CheckCircle2 className="h-4 w-4 text-fd-olive dark:text-fd-olive-pale" />
                  <span className="font-semibold text-fd-charcoal dark:text-fd-cream">
                    {plan.kind === 'material' && plan.unit === 'SCU'
                      ? `${plan.quantity} SCU `
                      : plan.quantity > 1
                        ? `${plan.quantity}× `
                        : ''}
                    {plan.targetName}
                  </span>
                  <span className="text-fd-khaki">{plan.kind === 'material' ? 'for' : 'on'}</span>
                  {plan.kind === 'material' && plan.missionSlug && onOpenMission ? (
                    <button
                      type="button"
                      onClick={() => onOpenMission(plan.missionSlug!)}
                      className="font-display text-xs font-semibold uppercase tracking-[0.04em] text-slate-600 hover:text-fd-vermilion hover:underline dark:text-fd-cream/85 cursor-pointer"
                    >
                      {plan.missionTitle || plan.shipName}
                    </button>
                  ) : (
                    <button
                      onClick={() => onOpenShip(plan.shipId)}
                      className="font-display text-xs font-semibold uppercase tracking-[0.04em] text-slate-600 hover:text-fd-vermilion hover:underline dark:text-fd-cream/85 cursor-pointer"
                    >
                      {plan.shipName}
                    </button>
                  )}
                </div>
                <span className="font-mono text-xs tabular-nums text-fd-khaki">
                  {plan.kind === 'material' ? 'Delivered' : 'Installed'}{' '}
                  {plan.installedAt ? new Date(plan.installedAt).toLocaleDateString() : ''}
                </span>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
