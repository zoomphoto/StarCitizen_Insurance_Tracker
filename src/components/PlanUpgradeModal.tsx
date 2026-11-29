import {
  ArrowRight,
  Check,
  Coins,
  Loader2,
  MapPin,
  Search,
  ShoppingCart,
  Sparkles,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { formatComponentType, resolveComponentInfo } from '../services/componentCatalog';
import { fetchUpgradeCatalog } from '../services/wikiApi';
import type {
  CatalogItem,
  ComponentCatalogByCategory,
  LoadoutItem,
  ShipStockProfile,
  ShoppingListItem,
  TrackedShip,
} from '../types';
import { namesMatch } from '../services/diffEngine';

interface PlanUpgradeModalProps {
  ship: TrackedShip;
  currentItem: LoadoutItem;
  stockProfile?: ShipStockProfile;
  componentCatalog?: ComponentCatalogByCategory;
  onAddPlan: (plan: ShoppingListItem) => void;
  onClose: () => void;
}

function inferSlotSize(
  item: LoadoutItem,
  stockProfile?: ShipStockProfile,
): number | undefined {
  // 1. Check direct size hint in item name (e.g. "S1", "S3")
  const nameSize = item.name.match(/\bS([1-9])\b/i);
  if (nameSize) return parseInt(nameSize[1], 10);

  if (!stockProfile) return undefined;

  // 2. Match exact stock component first
  const exactStock = stockProfile.stockComponents.find(
    (sc) => sc.category === item.category && sc.size && namesMatch(item.name, sc.name),
  );
  if (exactStock?.size) return exactStock.size;

  // 3. Fallback: if all stock components in this category share a single size, use it!
  const catSizes = Array.from(
    new Set(
      stockProfile.stockComponents
        .filter((sc) => sc.category === item.category && sc.size)
        .map((sc) => sc.size!),
    ),
  );
  if (catSizes.length === 1) return catSizes[0];

  return undefined;
}

export function PlanUpgradeModal({
  ship,
  currentItem,
  stockProfile,
  componentCatalog,
  onAddPlan,
  onClose,
}: PlanUpgradeModalProps) {
  const currentResolved = useMemo(
    () =>
      resolveComponentInfo(
        currentItem.name,
        currentItem.category,
        componentCatalog || {},
        stockProfile?.stockComponents,
      ),
    [currentItem, componentCatalog, stockProfile],
  );

  const inferredSize = useMemo(
    () => currentResolved.size ?? inferSlotSize(currentItem, stockProfile),
    [currentResolved.size, currentItem, stockProfile],
  );

  const [filterBySize, setFilterBySize] = useState<boolean>(inferredSize != null);
  const [search, setSearch] = useState('');
  const [catalogState, setCatalogState] = useState<{
    key: string;
    items: CatalogItem[];
    error: string | null;
  }>({ key: '', items: [], error: null });

  const [selectedItem, setSelectedItem] = useState<CatalogItem | null>(null);
  const [selectedShopIdx, setSelectedShopIdx] = useState(0);
  const [quantity, setQuantity] = useState(currentItem.quantity || 1);

  // Manual entry fallback
  const [manualMode, setManualMode] = useState(false);
  const [manualName, setManualName] = useState('');
  const [manualPrice, setManualPrice] = useState('');
  const [manualShop, setManualShop] = useState('');

  const requestKey = `${currentItem.category}::${filterBySize ? inferredSize ?? 'all' : 'all'}`;
  const loading = catalogState.key !== requestKey;
  const catalog = catalogState.items;
  const error = catalogState.error;

  useEffect(() => {
    let cancelled = false;
    fetchUpgradeCatalog(currentItem.category, {
      size: filterBySize ? inferredSize : undefined,
    })
      .then((items) => {
        if (!cancelled) setCatalogState({ key: requestKey, items, error: null });
      })
      .catch((err) => {
        if (!cancelled) {
          setCatalogState({
            key: requestKey,
            items: [],
            error: err instanceof Error ? err.message : 'Could not load Wiki catalog.',
          });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [currentItem.category, filterBySize, inferredSize, requestKey]);

  const filteredCatalog = useMemo(() => {
    const q = search.trim().toLowerCase();
    return catalog.filter((it) => {
      if (!q) return true;
      return (
        it.name.toLowerCase().includes(q) ||
        (it.itemClass || '').toLowerCase().includes(q) ||
        (it.grade || '').toLowerCase().includes(q) ||
        it.shops.some((s) => s.terminalName.toLowerCase().includes(q))
      );
    });
  }, [catalog, search]);

  const handleConfirm = () => {
    const now = new Date().toISOString();

    if (manualMode) {
      if (!manualName.trim()) return;
      const parsedPrice = manualPrice.trim()
        ? parseInt(manualPrice.replace(/[^\d]/g, ''), 10)
        : undefined;
      const validPrice = parsedPrice && !Number.isNaN(parsedPrice) ? parsedPrice : undefined;
      const shops =
        manualShop.trim() && validPrice
          ? [{ terminalName: manualShop.trim(), priceBuy: validPrice }]
          : manualShop.trim()
            ? [{ terminalName: manualShop.trim(), priceBuy: 0 }]
            : [];

      onAddPlan({
        id: `shop-${Date.now()}`,
        shipId: ship.id,
        shipName: ship.name,
        shipNickname: ship.nickname,
        replacesItemId: currentItem.id,
        replacesName: currentItem.name,
        targetName: manualName.trim(),
        category: currentItem.category,
        size: inferredSize,
        quantity: Math.max(1, quantity),
        unitPrice: validPrice,
        shops,
        selectedShop: manualShop.trim() || undefined,
        status: 'planned',
        createdAt: now,
      });
      return;
    }

    if (!selectedItem) return;
    const chosenShop = selectedItem.shops[selectedShopIdx] || selectedItem.shops[0];

    onAddPlan({
      id: `shop-${Date.now()}`,
      shipId: ship.id,
      shipName: ship.name,
      shipNickname: ship.nickname,
      replacesItemId: currentItem.id,
      replacesName: currentItem.name,
      targetName: selectedItem.name,
      targetUuid: selectedItem.uuid,
      category: currentItem.category,
      size: selectedItem.size ?? inferredSize,
      grade: selectedItem.grade,
      itemClass: selectedItem.itemClass,
      quantity: Math.max(1, quantity),
      unitPrice: chosenShop?.priceBuy ?? selectedItem.lowestPrice,
      shops: selectedItem.shops,
      selectedShop: chosenShop?.terminalName,
      isLootOnly: selectedItem.shops.length === 0,
      status: 'planned',
      createdAt: now,
    });
  };

  const activeShop = selectedItem ? selectedItem.shops[selectedShopIdx] || selectedItem.shops[0] : null;
  const estTotal =
    !manualMode && activeShop?.priceBuy
      ? activeShop.priceBuy * Math.max(1, quantity)
      : manualMode && manualPrice.trim()
        ? (parseInt(manualPrice.replace(/[^\d]/g, ''), 10) || 0) * Math.max(1, quantity)
        : null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-xs dark:bg-black/75">
      <div className="flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-3xl bg-white shadow-2xl dark:border dark:border-slate-800 dark:bg-slate-900">
        {/* Header */}
        <div className="flex items-start justify-between gap-4 border-b border-slate-100 px-6 py-5 dark:border-slate-800">
          <div>
            <div className="flex flex-wrap items-center gap-2 text-sm font-medium text-amber-700 dark:text-amber-400">
              <Sparkles className="h-4 w-4" />
              <span>Plan In-Game Upgrade · {ship.name}</span>
            </div>
            <h2 className="mt-1 flex flex-wrap items-center gap-2 text-xl font-bold text-slate-900 dark:text-white">
              <span>Replace {currentResolved.normalizedName}</span>
              {currentResolved.typeLabel && (
                <span className="rounded-lg border border-slate-200 bg-slate-100 px-2.5 py-0.5 text-xs font-semibold text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
                  {currentResolved.typeLabel}
                </span>
              )}
            </h2>
            <p className="mt-0.5 text-sm text-slate-500 dark:text-slate-400">
              Pick the {currentItem.category.toLowerCase()} you want to buy — we’ll add its price
              and shop location to your shopping list and auto-check it off when you re-insure.
            </p>
          </div>
          <button
            onClick={onClose}
            className="rounded-xl p-2 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200 cursor-pointer"
          >
            <X className="h-6 w-6" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-5 overflow-y-auto px-6 py-5">
          {/* Mode Toggle + Search */}
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            {!manualMode ? (
              <div className="relative flex-1">
                <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder={`Search ${currentItem.category}s (e.g. Atlas, Hemera, FR-66)...`}
                  className="w-full rounded-xl border border-slate-200 bg-white py-2.5 pl-10 pr-4 text-base text-slate-900 focus:border-amber-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                  autoFocus
                />
              </div>
            ) : (
              <div className="text-sm font-medium text-slate-600 dark:text-slate-300">
                Enter custom upgrade details manually
              </div>
            )}

            <div className="flex items-center gap-2 shrink-0">
              {!manualMode && inferredSize != null && (
                <button
                  onClick={() => setFilterBySize((v) => !v)}
                  className={`rounded-xl px-3.5 py-2 text-sm font-semibold transition cursor-pointer ${
                    filterBySize
                      ? 'bg-slate-900 text-white dark:bg-amber-500 dark:text-slate-950'
                      : 'border border-slate-200 bg-white text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
                  }`}
                >
                  {filterBySize ? `Size ${inferredSize} Only` : 'All Sizes'}
                </button>
              )}
              <button
                onClick={() => setManualMode((v) => !v)}
                className="rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-sm font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700 cursor-pointer"
              >
                {manualMode ? 'Browse Wiki Catalog' : 'Enter Manually'}
              </button>
            </div>
          </div>

          {error && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800 dark:border-rose-500/40 dark:bg-rose-500/15 dark:text-rose-200">
              {error}
            </div>
          )}

          {manualMode ? (
            <div className="grid grid-cols-1 gap-4 rounded-2xl border border-slate-200 bg-slate-50/70 p-5 sm:grid-cols-2 dark:border-slate-800 dark:bg-slate-800/50">
              <div className="sm:col-span-2">
                <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                  New Component Name
                </label>
                <input
                  type="text"
                  value={manualName}
                  onChange={(e) => setManualName(e.target.value)}
                  placeholder="e.g. Atlas, XL-1, FR-76"
                  className="w-full rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-base text-slate-900 focus:border-amber-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                  autoFocus
                />
              </div>
              <div>
                <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                  Price Each (aUEC)
                </label>
                <input
                  type="text"
                  value={manualPrice}
                  onChange={(e) => setManualPrice(e.target.value)}
                  placeholder="e.g. 84000"
                  className="w-full rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-base text-slate-900 focus:border-amber-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                />
              </div>
              <div>
                <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                  Quantity
                </label>
                <input
                  type="number"
                  min={1}
                  max={99}
                  value={quantity}
                  onChange={(e) => setQuantity(Math.max(1, parseInt(e.target.value, 10) || 1))}
                  className="w-full rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-base text-slate-900 focus:border-amber-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                  Where to Buy / Find
                </label>
                <input
                  type="text"
                  value={manualShop}
                  onChange={(e) => setManualShop(e.target.value)}
                  placeholder="e.g. Platinum Bay - HUR-L5, Contested Zone"
                  className="w-full rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-base text-slate-900 focus:border-amber-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                />
              </div>
            </div>
          ) : loading ? (
            <div className="flex flex-col items-center justify-center py-12 text-slate-500 dark:text-slate-400">
              <Loader2 className="mb-3 h-7 w-7 animate-spin text-amber-500" />
              <span className="text-base">
                Loading {currentItem.category}s & live shop prices from Star Citizen Wiki...
              </span>
            </div>
          ) : filteredCatalog.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-200 p-10 text-center dark:border-slate-800">
              <p className="text-base text-slate-500 dark:text-slate-400">
                No matching {currentItem.category}s found.
              </p>
              {filterBySize && (
                <button
                  onClick={() => setFilterBySize(false)}
                  className="mt-3 text-sm font-semibold text-amber-700 hover:underline dark:text-amber-400 cursor-pointer"
                >
                  Show all sizes instead
                </button>
              )}
            </div>
          ) : (
            <div className="space-y-2 max-h-[38vh] overflow-y-auto pr-1">
              {filteredCatalog.map((item) => {
                const isSelected = selectedItem?.uuid === item.uuid;
                const isCurrent = namesMatch(currentItem.name, item.name);
                const topShop = item.shops[0];

                return (
                  <button
                    key={item.uuid}
                    type="button"
                    onClick={() => {
                      setSelectedItem(item);
                      setSelectedShopIdx(0);
                    }}
                    className={`flex w-full flex-col gap-2 rounded-2xl border p-4 text-left transition sm:flex-row sm:items-center sm:justify-between cursor-pointer ${
                      isSelected
                        ? 'border-amber-500 bg-amber-50/70 ring-2 ring-amber-500/20 dark:border-amber-400 dark:bg-amber-500/15'
                        : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50/70 dark:border-slate-800 dark:bg-slate-900 dark:hover:border-slate-700 dark:hover:bg-slate-800/60'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-base font-bold text-slate-900 dark:text-white">
                          {item.name}
                        </span>
                        {item.size != null && (
                          <span className="rounded-md bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                            S{item.size}
                          </span>
                        )}
                        {formatComponentType(item.itemClass, item.grade) ? (
                          <span className="rounded-md bg-indigo-50 px-2 py-0.5 text-xs font-semibold text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300">
                            {formatComponentType(item.itemClass, item.grade)}
                          </span>
                        ) : null}
                        {isCurrent && (
                          <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-semibold text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-300">
                            Currently Equipped
                          </span>
                        )}
                      </div>

                      <div className="mt-1.5 flex items-center gap-1.5 text-sm text-slate-500 dark:text-slate-400">
                        <MapPin className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                        {topShop ? (
                          <span className="truncate">
                            {topShop.terminalName}
                            {topShop.starSystem ? ` (${topShop.starSystem})` : ''}
                            {item.shops.length > 1 ? ` · +${item.shops.length - 1} more shops` : ''}
                          </span>
                        ) : (
                          <span className="text-amber-700 dark:text-amber-400">
                            Loot / Contested Zone (not sold in shops)
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="shrink-0 text-left sm:text-right">
                      {topShop ? (
                        <div className="inline-flex items-center gap-1 text-base font-bold text-emerald-700 dark:text-emerald-400">
                          <Coins className="h-4 w-4" />
                          {topShop.priceBuy.toLocaleString()} aUEC
                        </div>
                      ) : (
                        <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold text-slate-500 dark:bg-slate-800 dark:text-slate-400">
                          Loot Only
                        </span>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          )}

          {/* Selected Upgrade Configuration Bar */}
          {!manualMode && selectedItem && (
            <div className="rounded-2xl border border-amber-200 bg-amber-50/50 p-4 space-y-3 dark:border-amber-500/30 dark:bg-amber-500/10">
              <div className="flex flex-wrap items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
                <span>{currentResolved.normalizedName}</span>
                {currentResolved.typeLabel && (
                  <span className="rounded-md bg-white/80 px-1.5 py-0.5 text-xs font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                    {currentResolved.typeLabel}
                  </span>
                )}
                <ArrowRight className="h-4 w-4 text-amber-600 dark:text-amber-400" />
                <span className="text-amber-800 dark:text-amber-300">{selectedItem.name}</span>
                {formatComponentType(selectedItem.itemClass, selectedItem.grade) && (
                  <span className="rounded-md bg-amber-100/90 px-1.5 py-0.5 text-xs font-semibold text-amber-900 dark:bg-amber-500/20 dark:text-amber-200">
                    {formatComponentType(selectedItem.itemClass, selectedItem.grade)}
                  </span>
                )}
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-12">
                <div className="sm:col-span-3">
                  <label className="mb-1 block text-xs font-semibold text-slate-600 dark:text-slate-300">
                    Quantity to Buy
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={99}
                    value={quantity}
                    onChange={(e) => setQuantity(Math.max(1, parseInt(e.target.value, 10) || 1))}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-base font-semibold text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                  />
                </div>

                <div className="sm:col-span-9">
                  <label className="mb-1 block text-xs font-semibold text-slate-600 dark:text-slate-300">
                    Preferred Shop / Location
                  </label>
                  {selectedItem.shops.length > 0 ? (
                    <select
                      value={selectedShopIdx}
                      onChange={(e) => setSelectedShopIdx(parseInt(e.target.value, 10) || 0)}
                      className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                    >
                      {selectedItem.shops.map((shop, idx) => (
                        <option key={`${shop.terminalName}-${idx}`} value={idx}>
                          {shop.terminalName}
                          {shop.starSystem ? ` (${shop.starSystem})` : ''} —{' '}
                          {shop.priceBuy.toLocaleString()} aUEC
                        </option>
                      ))}
                    </select>
                  ) : (
                    <div className="rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-sm text-amber-700 dark:border-slate-700 dark:bg-slate-900 dark:text-amber-400">
                      Not sold in stores — must be looted or acquired from players
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 bg-slate-50/70 px-6 py-4 dark:border-slate-800 dark:bg-slate-900/90">
          <div className="text-sm text-slate-600 dark:text-slate-400">
            {estTotal != null && estTotal > 0 ? (
              <span>
                Est. total:{' '}
                <strong className="text-base text-slate-900 dark:text-white">
                  {estTotal.toLocaleString()} aUEC
                </strong>
              </span>
            ) : (
              <span>Added items auto-clear once installed & re-insured.</span>
            )}
          </div>

          <div className="flex items-center gap-2.5">
            <button
              onClick={onClose}
              className="rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 cursor-pointer"
            >
              Cancel
            </button>
            <button
              onClick={handleConfirm}
              disabled={manualMode ? !manualName.trim() : !selectedItem}
              className="inline-flex items-center gap-2 rounded-xl bg-slate-900 px-5 py-2.5 text-sm font-semibold text-white shadow-xs transition hover:bg-slate-800 disabled:opacity-45 dark:bg-amber-500 dark:text-slate-950 dark:hover:bg-amber-400 cursor-pointer"
            >
              {manualMode || selectedItem ? (
                <ShoppingCart className="h-4 w-4" />
              ) : (
                <Check className="h-4 w-4" />
              )}
              Add to Shopping List
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
