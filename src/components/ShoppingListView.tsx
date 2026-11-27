import {
  ArrowRight,
  CheckCircle2,
  Coins,
  MapPin,
  PackageCheck,
  Ship,
  ShoppingCart,
  Trash2,
  Wrench,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import type { ShoppingListItem } from '../types';

interface ShoppingListViewProps {
  items: ShoppingListItem[];
  onTogglePurchased: (id: string) => void;
  onChangeShop: (id: string, terminalName: string, priceBuy: number) => void;
  onApplyToShip: (plan: ShoppingListItem) => void;
  onRemoveItem: (id: string) => void;
  onClearInstalled: () => void;
  onOpenShip: (shipId: string) => void;
}

type GroupMode = 'station' | 'ship';

export function ShoppingListView({
  items,
  onTogglePurchased,
  onChangeShop,
  onApplyToShip,
  onRemoveItem,
  onClearInstalled,
  onOpenShip,
}: ShoppingListViewProps) {
  const [groupBy, setGroupBy] = useState<GroupMode>('station');

  const activeItems = useMemo(
    () => items.filter((it) => it.status !== 'installed'),
    [items],
  );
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
    <div className="space-y-8">
      {/* Header Stats */}
      <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between">
            <span className="text-sm font-medium text-slate-500 dark:text-slate-400">
              Planned Upgrades
            </span>
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-50 dark:bg-amber-500/15">
              <ShoppingCart className="h-5 w-5 text-amber-600 dark:text-amber-400" />
            </div>
          </div>
          <div className="mt-3 text-3xl font-bold text-slate-900 dark:text-white">
            {stats.activeCount}
          </div>
          <div className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            Waiting to buy or install
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between">
            <span className="text-sm font-medium text-slate-500 dark:text-slate-400">
              Remaining Budget
            </span>
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-50 dark:bg-emerald-500/15">
              <Coins className="h-5 w-5 text-emerald-600 dark:text-emerald-400" />
            </div>
          </div>
          <div className="mt-3 text-3xl font-bold text-slate-900 dark:text-white">
            {stats.remainingCost.toLocaleString()}
          </div>
          <div className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            aUEC ({stats.totalCost.toLocaleString()} total)
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between">
            <span className="text-sm font-medium text-slate-500 dark:text-slate-400">
              Shop Stops
            </span>
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-indigo-50 dark:bg-indigo-500/15">
              <MapPin className="h-5 w-5 text-indigo-600 dark:text-indigo-400" />
            </div>
          </div>
          <div className="mt-3 text-3xl font-bold text-slate-900 dark:text-white">
            {stats.stationCount}
          </div>
          <div className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            Unique stations to visit
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between">
            <span className="text-sm font-medium text-slate-500 dark:text-slate-400">
              Installed
            </span>
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-slate-100 dark:bg-slate-800">
              <PackageCheck className="h-5 w-5 text-slate-600 dark:text-slate-300" />
            </div>
          </div>
          <div className="mt-3 text-3xl font-bold text-slate-900 dark:text-white">
            {stats.installedCount}
          </div>
          <div className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            Auto-checked after re-insuring
          </div>
        </div>
      </section>

      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-white">
            In-Game Shopping List
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Re-insure your ship with a new screenshot after upgrading and items check themselves off automatically.
          </p>
        </div>

        {activeItems.length > 0 && (
          <div className="inline-flex rounded-xl bg-slate-200/70 p-1 dark:bg-slate-800">
            <button
              onClick={() => setGroupBy('station')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-sm font-semibold transition cursor-pointer ${
                groupBy === 'station'
                  ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-white'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
              }`}
            >
              <MapPin className="h-4 w-4" />
              By Station
            </button>
            <button
              onClick={() => setGroupBy('ship')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-sm font-semibold transition cursor-pointer ${
                groupBy === 'ship'
                  ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-white'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
              }`}
            >
              <Ship className="h-4 w-4" />
              By Ship
            </button>
          </div>
        )}
      </div>

      {/* Active Shopping List Groups */}
      {activeItems.length === 0 ? (
        <div className="rounded-2xl border-2 border-dashed border-slate-200 bg-white p-12 text-center dark:border-slate-800 dark:bg-slate-900">
          <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-amber-50 text-amber-600 dark:bg-amber-500/15 dark:text-amber-400">
            <ShoppingCart className="h-7 w-7" />
          </div>
          <h3 className="text-xl font-semibold text-slate-900 dark:text-white">
            Your shopping list is clear
          </h3>
          <p className="mx-auto mt-2 max-w-md text-base text-slate-500 dark:text-slate-400">
            Open any ship in your fleet and click <strong>Plan Upgrade</strong> next to a Quantum
            Drive, Shield, Weapon, or other part to look up prices and add it here.
          </p>
        </div>
      ) : (
        <div className="space-y-5">
          {grouped.map(([groupTitle, list]) => {
            const groupTotal = list.reduce(
              (sum, it) => sum + (it.unitPrice || 0) * it.quantity,
              0,
            );
            return (
              <section
                key={groupTitle}
                className="overflow-hidden rounded-2xl border border-slate-200/90 bg-white shadow-xs dark:border-slate-800 dark:bg-slate-900"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 bg-slate-50/80 px-6 py-4 dark:border-slate-800 dark:bg-slate-800/50">
                  <div className="flex items-center gap-2.5">
                    {groupBy === 'station' ? (
                      <MapPin className="h-5 w-5 text-amber-600 dark:text-amber-400" />
                    ) : (
                      <Ship className="h-5 w-5 text-amber-600 dark:text-amber-400" />
                    )}
                    <h2 className="text-base font-bold text-slate-900 dark:text-white">
                      {groupTitle}
                    </h2>
                    <span className="rounded-full bg-slate-200/70 px-2.5 py-0.5 text-xs font-semibold text-slate-600 dark:bg-slate-700 dark:text-slate-300">
                      {list.length} {list.length === 1 ? 'item' : 'items'}
                    </span>
                  </div>
                  {groupTotal > 0 && (
                    <span className="text-sm font-bold text-emerald-700 dark:text-emerald-400">
                      {groupTotal.toLocaleString()} aUEC
                    </span>
                  )}
                </div>

                <div className="divide-y divide-slate-100 dark:divide-slate-800">
                  {list.map((plan) => {
                    const isPurchased = plan.status === 'purchased';
                    const linePrice = plan.unitPrice ? plan.unitPrice * plan.quantity : null;

                    return (
                      <div
                        key={plan.id}
                        className={`flex flex-col gap-4 px-6 py-4 transition lg:flex-row lg:items-center lg:justify-between ${
                          isPurchased
                            ? 'bg-emerald-50/40 dark:bg-emerald-500/[0.06]'
                            : 'hover:bg-slate-50/70 dark:hover:bg-slate-800/40'
                        }`}
                      >
                        <div className="min-w-0 flex-1 space-y-1.5">
                          <div className="flex flex-wrap items-center gap-2.5">
                            <button
                              onClick={() => onTogglePurchased(plan.id)}
                              className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-lg border transition cursor-pointer ${
                                isPurchased
                                  ? 'border-emerald-600 bg-emerald-600 text-white'
                                  : 'border-slate-300 bg-white hover:border-amber-500 dark:border-slate-600 dark:bg-slate-800'
                              }`}
                              title={isPurchased ? 'Mark as not bought yet' : 'Mark as bought in game'}
                            >
                              {isPurchased && <CheckCircle2 className="h-4 w-4" />}
                            </button>

                            <span
                              className={`text-base font-bold ${
                                isPurchased
                                  ? 'line-through text-slate-400 dark:text-slate-500'
                                  : 'text-slate-900 dark:text-white'
                              }`}
                            >
                              {plan.targetName}
                            </span>

                            <span className="rounded-lg bg-slate-100 px-2.5 py-0.5 text-sm font-semibold text-slate-700 dark:bg-slate-800 dark:text-slate-200">
                              ×{plan.quantity}
                            </span>

                            {plan.size != null && (
                              <span className="rounded-md bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                                S{plan.size}
                              </span>
                            )}
                            {plan.grade && (
                              <span className="rounded-md bg-indigo-50 px-2 py-0.5 text-xs font-semibold text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300">
                                Grade {plan.grade}
                              </span>
                            )}
                            <span className="rounded-md border border-slate-200 bg-white px-2 py-0.5 text-xs font-medium text-slate-500 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-400">
                              {plan.category}
                            </span>
                          </div>

                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pl-8 text-sm text-slate-500 dark:text-slate-400">
                            <button
                              onClick={() => onOpenShip(plan.shipId)}
                              className="font-semibold text-slate-700 hover:text-amber-700 hover:underline dark:text-slate-200 dark:hover:text-amber-400 cursor-pointer"
                            >
                              {plan.shipName}
                              {plan.shipNickname ? ` (“${plan.shipNickname}”)` : ''}
                            </button>
                            {plan.replacesName && (
                              <span className="inline-flex items-center gap-1">
                                <span>replaces {plan.replacesName}</span>
                                <ArrowRight className="h-3.5 w-3.5" />
                                <span className="font-medium text-amber-700 dark:text-amber-400">
                                  {plan.targetName}
                                </span>
                              </span>
                            )}
                          </div>

                          {/* Station Selector if multiple shops carry it */}
                          <div className="pl-8 pt-0.5">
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
                                className="max-w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 focus:border-amber-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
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
                              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 dark:text-slate-400">
                                <MapPin className="h-3.5 w-3.5" />
                                {plan.selectedShop}
                                {plan.shops[0]?.starSystem ? ` (${plan.shops[0].starSystem})` : ''}
                              </span>
                            ) : (
                              <span className="text-xs font-medium text-amber-700 dark:text-amber-400">
                                Loot / Contested Zone (not sold in shops)
                              </span>
                            )}
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-3 pl-8 lg:justify-end lg:pl-0">
                          <div className="text-left lg:text-right">
                            {linePrice != null && linePrice > 0 ? (
                              <>
                                <div className="text-base font-bold text-emerald-700 dark:text-emerald-400">
                                  {linePrice.toLocaleString()} aUEC
                                </div>
                                {plan.quantity > 1 && plan.unitPrice && (
                                  <div className="text-xs text-slate-400">
                                    {plan.unitPrice.toLocaleString()} each
                                  </div>
                                )}
                              </>
                            ) : (
                              <span className="text-sm font-medium text-slate-400">Loot / TBD</span>
                            )}
                          </div>

                          <div className="flex items-center gap-2">
                            <button
                              onClick={() => onApplyToShip(plan)}
                              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 transition hover:border-emerald-300 hover:bg-emerald-50 hover:text-emerald-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:border-emerald-500/40 dark:hover:bg-emerald-500/15 dark:hover:text-emerald-300 cursor-pointer"
                              title="Install directly on the ship record now"
                            >
                              <Wrench className="h-3.5 w-3.5" />
                              Mark Installed
                            </button>

                            <button
                              onClick={() => onRemoveItem(plan.id)}
                              className="rounded-xl p-2 text-slate-400 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-500/15 dark:hover:text-rose-400 cursor-pointer"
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
        <section className="overflow-hidden rounded-2xl border border-slate-200/80 bg-white/80 dark:border-slate-800 dark:bg-slate-900/60">
          <div className="flex items-center justify-between border-b border-slate-100 px-6 py-4 dark:border-slate-800">
            <div className="flex items-center gap-2">
              <PackageCheck className="h-5 w-5 text-emerald-600 dark:text-emerald-400" />
              <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                Installed & Completed ({installedItems.length})
              </h3>
            </div>
            <button
              onClick={onClearInstalled}
              className="text-sm font-medium text-slate-500 hover:text-rose-600 dark:text-slate-400 dark:hover:text-rose-400 cursor-pointer"
            >
              Clear completed
            </button>
          </div>
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {installedItems.map((plan) => (
              <div
                key={plan.id}
                className="flex flex-wrap items-center justify-between gap-3 px-6 py-3.5 text-sm"
              >
                <div className="flex flex-wrap items-center gap-2.5">
                  <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                  <span className="font-semibold text-slate-700 dark:text-slate-200">
                    {plan.quantity > 1 ? `${plan.quantity}× ` : ''}
                    {plan.targetName}
                  </span>
                  <span className="text-slate-400">on</span>
                  <button
                    onClick={() => onOpenShip(plan.shipId)}
                    className="font-medium text-slate-600 hover:underline dark:text-slate-300 cursor-pointer"
                  >
                    {plan.shipName}
                  </button>
                </div>
                <span className="text-xs text-slate-400 dark:text-slate-500">
                  Installed {plan.installedAt ? new Date(plan.installedAt).toLocaleDateString() : ''}
                </span>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
