import {
  AlertCircle,
  ArrowLeft,
  ArrowUpRight,
  Award,
  Camera,
  Check,
  CheckCircle2,
  Image as ImageIcon,
  Palette,
  Pencil,
  Plus,
  RefreshCw,
  ShoppingCart,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { ALL_CATEGORIES, KNOWN_COMPONENTS_BY_CATEGORY } from '../data/seedData';
import {
  formatComponentType,
  normalizeLoadoutItems,
  resolveComponentInfo,
} from '../services/componentCatalog';
import { compareLoadoutToStock } from '../services/diffEngine';
import type {
  ComponentCatalogByCategory,
  ComponentCategory,
  ComponentDiff,
  LoadoutItem,
  ReplacedStockInfo,
  ShipStockProfile,
  ShoppingListItem,
  TrackedShip,
} from '../types';
import { PlanUpgradeModal } from './PlanUpgradeModal';

interface ShipDetailViewProps {
  ship: TrackedShip;
  stockProfile?: ShipStockProfile;
  componentCatalog: ComponentCatalogByCategory;
  onEnsureCatalogCategories: (categories: ComponentCategory[]) => void;
  shoppingItems: ShoppingListItem[];
  onBack: () => void;
  onUpdateShip: (updated: TrackedShip) => void;
  onDeleteShip: (shipId: string) => void;
  onSyncStock: (ship: TrackedShip) => Promise<void>;
  onRescanScreenshot: (ship: TrackedShip) => void;
  onAddShoppingPlan: (plan: ShoppingListItem) => void;
  onRemoveShoppingPlan: (id: string) => void;
  onOpenShoppingList: () => void;
}

type DetailTab = 'all' | 'upgrades' | 'stock' | 'replaced';

export function ShipDetailView({
  ship,
  stockProfile,
  componentCatalog,
  onEnsureCatalogCategories,
  shoppingItems,
  onBack,
  onUpdateShip,
  onDeleteShip,
  onSyncStock,
  onRescanScreenshot,
  onAddShoppingPlan,
  onRemoveShoppingPlan,
  onOpenShoppingList,
}: ShipDetailViewProps) {
  const [activeTab, setActiveTab] = useState<DetailTab>('all');
  const [showSystemItems, setShowSystemItems] = useState(false);
  const [showScreenshot, setShowScreenshot] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [upgradeTargetItem, setUpgradeTargetItem] = useState<LoadoutItem | null>(null);

  const shipActivePlans = useMemo(
    () => shoppingItems.filter((p) => p.shipId === ship.id && p.status !== 'installed'),
    [shoppingItems, ship.id],
  );

  // Simple inline editing for a single component row
  const [editingItemId, setEditingItemId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editQty, setEditQty] = useState(1);
  const [editCategory, setEditCategory] = useState<ComponentCategory>('Weapon');

  // Simple "Add component" panel
  const [addingItem, setAddingItem] = useState(false);
  const [newName, setNewName] = useState('');
  const [newQty, setNewQty] = useState(1);
  const [newCategory, setNewCategory] = useState<ComponentCategory>('Shield Generator');

  // Notes & Nickname editing
  const [editingNotes, setEditingNotes] = useState(false);
  const [notesDraft, setNotesDraft] = useState(ship.notes || '');
  const [editingNickname, setEditingNickname] = useState(false);
  const [nicknameDraft, setNicknameDraft] = useState(ship.nickname || '');

  // Ensure Wiki component metadata is fetched for every category on this ship & its stock profile
  useEffect(() => {
    const categories = new Set<ComponentCategory>();
    for (const it of ship.items) categories.add(it.category);
    if (stockProfile) {
      for (const sc of stockProfile.stockComponents) categories.add(sc.category);
    }
    if (categories.size > 0) {
      onEnsureCatalogCategories(Array.from(categories));
    }
  }, [ship.items, stockProfile, onEnsureCatalogCategories]);

  const normalizedItems = useMemo(
    () => normalizeLoadoutItems(ship.items, componentCatalog, stockProfile?.stockComponents),
    [ship.items, componentCatalog, stockProfile],
  );

  const summary = useMemo(
    () => compareLoadoutToStock(normalizedItems, stockProfile),
    [normalizedItems, stockProfile],
  );

  const visibleDiffs = useMemo(() => {
    let list = summary.diffs.filter((d) => showSystemItems || d.status !== 'system');
    if (activeTab === 'upgrades') {
      list = list.filter(
        (d) => d.status === 'upgraded' || d.status === 'partial' || d.status === 'added',
      );
    } else if (activeTab === 'stock') {
      list = list.filter((d) => d.status === 'stock');
    }

    const priority: Record<ComponentDiff['status'], number> = {
      upgraded: 0,
      partial: 1,
      added: 2,
      stock: 3,
      system: 4,
    };
    return [...list].sort((a, b) => {
      const pDiff = priority[a.status] - priority[b.status];
      if (pDiff !== 0) return pDiff;
      return a.item.category.localeCompare(b.item.category);
    });
  }, [summary.diffs, activeTab, showSystemItems]);

  const handleSync = async () => {
    setSyncing(true);
    setSyncError(null);
    try {
      await onSyncStock(ship);
    } catch (err) {
      setSyncError(err instanceof Error ? err.message : 'Could not sync with Star Citizen Wiki API.');
    } finally {
      setSyncing(false);
    }
  };

  const startEditItem = (item: LoadoutItem) => {
    setEditingItemId(item.id);
    setEditName(item.name);
    setEditQty(item.quantity);
    setEditCategory(item.category);
  };

  const saveEditItem = () => {
    if (!editingItemId || !editName.trim()) return;
    const nextItems = ship.items.map((it) =>
      it.id === editingItemId
        ? { ...it, name: editName.trim(), quantity: Math.max(1, editQty), category: editCategory }
        : it,
    );
    onUpdateShip({ ...ship, items: nextItems, updatedAt: new Date().toISOString() });
    setEditingItemId(null);
  };

  const removeItem = (id: string) => {
    const nextItems = ship.items.filter((it) => it.id !== id);
    onUpdateShip({ ...ship, items: nextItems, updatedAt: new Date().toISOString() });
  };

  const handleAddItem = () => {
    if (!newName.trim()) return;
    const item: LoadoutItem = {
      id: `item-${Date.now()}`,
      name: newName.trim(),
      quantity: Math.max(1, newQty),
      category: newCategory,
      rawType: newCategory,
    };
    onUpdateShip({
      ...ship,
      items: [item, ...ship.items],
      updatedAt: new Date().toISOString(),
    });
    setNewName('');
    setNewQty(1);
    setAddingItem(false);
  };

  const saveNotes = () => {
    onUpdateShip({ ...ship, notes: notesDraft.trim() || undefined, updatedAt: new Date().toISOString() });
    setEditingNotes(false);
  };

  const saveNickname = () => {
    onUpdateShip({
      ...ship,
      nickname: nicknameDraft.trim() || undefined,
      updatedAt: new Date().toISOString(),
    });
    setEditingNickname(false);
  };

  const isNotUpdated = ship.loadoutUpdated === false;
  const totalUpgrades = isNotUpdated ? 0 : summary.upgradedCount + summary.addedCount;
  const datalistSuggestions = KNOWN_COMPONENTS_BY_CATEGORY[addingItem ? newCategory : editCategory] || [];

  return (
    <div className="space-y-6">
      {/* Top Navigation */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          onClick={onBack}
          className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-base font-medium text-slate-700 shadow-xs transition hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 cursor-pointer"
        >
          <ArrowLeft className="h-5 w-5" />
          Back to Fleet
        </button>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            onClick={handleSync}
            disabled={syncing}
            className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 shadow-xs transition hover:bg-slate-50 disabled:opacity-60 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 cursor-pointer"
          >
            <RefreshCw className={`h-4 w-4 ${syncing ? 'animate-spin' : ''}`} />
            {syncing ? 'Syncing Wiki...' : 'Sync Wiki Stock'}
          </button>

          <button
            onClick={() => onRescanScreenshot(ship)}
            className="inline-flex items-center gap-2 rounded-xl bg-amber-500 px-4 py-2.5 text-sm font-semibold text-white shadow-xs transition hover:bg-amber-600 dark:text-slate-950 dark:hover:bg-amber-400 cursor-pointer"
          >
            <Camera className="h-4 w-4" />
            Update via Screenshot
          </button>

          {!confirmDelete ? (
            <button
              onClick={() => setConfirmDelete(true)}
              className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm font-medium text-rose-600 transition hover:border-rose-200 hover:bg-rose-50 dark:border-slate-800 dark:bg-slate-900 dark:text-rose-400 dark:hover:border-rose-500/40 dark:hover:bg-rose-500/10 cursor-pointer"
              title="Remove ship from hangar"
            >
              <Trash2 className="h-4 w-4" />
            </button>
          ) : (
            <div className="flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-1.5 dark:border-rose-500/40 dark:bg-rose-500/15">
              <span className="text-sm font-medium text-rose-800 dark:text-rose-200">
                Delete ship?
              </span>
              <button
                onClick={() => onDeleteShip(ship.id)}
                className="rounded-lg bg-rose-600 px-3 py-1 text-sm font-semibold text-white hover:bg-rose-700 cursor-pointer"
              >
                Yes
              </button>
              <button
                onClick={() => setConfirmDelete(false)}
                className="rounded-lg bg-white px-2.5 py-1 text-sm font-medium text-slate-600 hover:bg-slate-100 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 cursor-pointer"
              >
                Cancel
              </button>
            </div>
          )}
        </div>
      </div>

      {syncError && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800 dark:border-rose-500/40 dark:bg-rose-500/15 dark:text-rose-200">
          {syncError}
        </div>
      )}

      {/* Not Updated Callout for ASOP-imported ships awaiting an insurance screenshot */}
      {isNotUpdated && (
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-amber-200 bg-amber-50/90 px-5 py-4 dark:border-amber-500/30 dark:bg-amber-500/10">
          <div className="flex items-start gap-3">
            <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-amber-100 text-amber-700 dark:bg-amber-500/20 dark:text-amber-300">
              <AlertCircle className="h-5 w-5" />
            </div>
            <div>
              <div className="text-sm font-bold text-amber-950 dark:text-amber-200">
                Insurance Loadout Not Updated Yet
              </div>
              <p className="mt-0.5 text-sm text-amber-900/80 dark:text-amber-200/80">
                This ship was imported from your ASOP Fleet Manager screen. Upload its insurance
                Loadout Estimate screenshot to populate components, upgraded parts, and livery.
              </p>
            </div>
          </div>
          <button
            onClick={() => onRescanScreenshot(ship)}
            className="inline-flex items-center gap-2 rounded-xl bg-amber-500 px-4 py-2.5 text-sm font-semibold text-white shadow-xs transition hover:bg-amber-600 dark:text-slate-950 dark:hover:bg-amber-400 cursor-pointer"
          >
            <Camera className="h-4 w-4" />
            Upload Insurance Screenshot
          </button>
        </div>
      )}

      {/* Active Planned Upgrades Banner for this Ship */}
      {shipActivePlans.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-sky-200 bg-sky-50/80 px-5 py-3.5 dark:border-sky-500/30 dark:bg-sky-500/10">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-sky-100 text-sky-700 dark:bg-sky-500/20 dark:text-sky-300">
              <ShoppingCart className="h-4 w-4" />
            </div>
            <div className="text-sm">
              <span className="font-bold text-slate-900 dark:text-white">
                {shipActivePlans.length} planned{' '}
                {shipActivePlans.length === 1 ? 'upgrade' : 'upgrades'}
              </span>{' '}
              <span className="text-slate-600 dark:text-slate-300">
                in your shopping list (
                {shipActivePlans
                  .reduce((sum, p) => sum + (p.unitPrice || 0) * p.quantity, 0)
                  .toLocaleString()}{' '}
                aUEC) — re-insure via screenshot after buying to auto-update!
              </span>
            </div>
          </div>
          <button
            onClick={onOpenShoppingList}
            className="inline-flex items-center gap-1.5 rounded-xl bg-sky-700 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-sky-800 dark:bg-sky-500 dark:text-slate-950 dark:hover:bg-sky-400 cursor-pointer"
          >
            View Shopping List
            <ArrowUpRight className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Ship Header Card */}
      <section className="rounded-2xl border border-slate-200/90 bg-white p-6 shadow-xs sm:p-8 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-col gap-6 lg:flex-row lg:items-start lg:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-3">
              <h1 className="text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
                {ship.name}
              </h1>
              {!editingNickname ? (
                ship.nickname ? (
                  <button
                    onClick={() => {
                      setNicknameDraft(ship.nickname || '');
                      setEditingNickname(true);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-slate-100 px-3 py-1 text-sm font-medium text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 cursor-pointer"
                    title="Edit ship label"
                  >
                    “{ship.nickname}”
                    <Pencil className="h-3.5 w-3.5 text-slate-400" />
                  </button>
                ) : (
                  <button
                    onClick={() => {
                      setNicknameDraft('');
                      setEditingNickname(true);
                    }}
                    className="rounded-xl border border-dashed border-slate-300 px-2.5 py-1 text-xs font-medium text-slate-500 hover:border-slate-400 hover:text-slate-700 dark:border-slate-700 dark:text-slate-400 dark:hover:border-slate-500 dark:hover:text-slate-200 cursor-pointer"
                  >
                    + Add label
                  </button>
                )
              ) : (
                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    value={nicknameDraft}
                    onChange={(e) => setNicknameDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') saveNickname();
                      if (e.key === 'Escape') setEditingNickname(false);
                    }}
                    placeholder="e.g. Quantanium Build"
                    className="rounded-xl border border-slate-300 bg-white px-3 py-1 text-sm text-slate-900 focus:border-amber-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                    autoFocus
                  />
                  <button
                    onClick={saveNickname}
                    className="rounded-xl bg-slate-900 px-3 py-1 text-sm font-medium text-white dark:bg-amber-500 dark:text-slate-950 cursor-pointer"
                  >
                    Save
                  </button>
                  <button
                    onClick={() => setEditingNickname(false)}
                    className="rounded-xl border border-slate-200 px-2.5 py-1 text-sm text-slate-500 dark:border-slate-700 dark:text-slate-300 cursor-pointer"
                  >
                    Cancel
                  </button>
                </div>
              )}
              {isNotUpdated ? (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-slate-100 px-3.5 py-1 text-sm font-semibold text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                  <AlertCircle className="h-4 w-4 text-amber-600 dark:text-amber-400" />
                  Not Updated
                </span>
              ) : totalUpgrades > 0 ? (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-100 px-3.5 py-1 text-sm font-semibold text-amber-900 dark:bg-amber-500/15 dark:text-amber-300">
                  <Sparkles className="h-4 w-4 text-amber-600 dark:text-amber-400" />
                  {totalUpgrades} Upgraded
                </span>
              ) : stockProfile ? (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-3.5 py-1 text-sm font-semibold text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300">
                  <CheckCircle2 className="h-4 w-4" />
                  All Stock
                </span>
              ) : null}
              {ship.rsiPledge?.inHangar && (
                <span
                  className="inline-flex items-center gap-1.5 rounded-full border border-indigo-200 bg-indigo-50 px-3 py-1 text-sm font-semibold text-indigo-800 dark:border-indigo-500/30 dark:bg-indigo-500/15 dark:text-indigo-300"
                  title={`Pledge: ${ship.rsiPledge.pledgeName}`}
                >
                  <Award className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
                  RSI Hangar Pledge
                  {ship.rsiPledge.insurance ? ` · ${ship.rsiPledge.insurance}` : ''}
                </span>
              )}
            </div>
            <p className="mt-1.5 text-base text-slate-500 dark:text-slate-400">
              {ship.role} · {ship.manufacturer}
            </p>
            {ship.rsiPledge?.inHangar && (
              <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
                <span>
                  Pledge:{' '}
                  <strong className="font-semibold text-slate-700 dark:text-slate-200">
                    {ship.rsiPledge.pledgeName}
                  </strong>
                </span>
                {ship.rsiPledge.pledgeDate && <span>· {ship.rsiPledge.pledgeDate}</span>}
                {ship.rsiPledge.meltValue && <span>· Value: {ship.rsiPledge.meltValue}</span>}
                <button
                  type="button"
                  onClick={() => {
                    const copy = { ...ship };
                    delete copy.rsiPledge;
                    onUpdateShip(copy);
                  }}
                  className="font-medium text-slate-400 hover:text-rose-600 hover:underline dark:hover:text-rose-400 cursor-pointer"
                >
                  Unlink pledge
                </button>
              </div>
            )}
            {stockProfile?.attachedVehicles && stockProfile.attachedVehicles.length > 0 && (
              <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">
                Includes stock comparison for attached sub-vessel:{' '}
                <span className="font-medium text-slate-700 dark:text-slate-200">
                  {stockProfile.attachedVehicles.join(', ')}
                </span>
              </p>
            )}
          </div>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="rounded-xl bg-slate-50 px-4 py-3 dark:bg-slate-800/70">
              <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Replacement Fee
              </div>
              <div className="mt-0.5 text-lg font-bold text-slate-900 dark:text-white">
                {ship.replacementFee != null ? `${ship.replacementFee.toLocaleString()} aUEC` : '—'}
              </div>
            </div>
            <div className="rounded-xl bg-slate-50 px-4 py-3 dark:bg-slate-800/70">
              <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Insured Items
              </div>
              <div className="mt-0.5 text-lg font-bold text-slate-900 dark:text-white">
                {ship.totalItems ?? ship.items.reduce((acc, it) => acc + it.quantity, 0)}
              </div>
            </div>
            <div
              className={`rounded-xl px-4 py-3 ${
                summary.liveries.length > 0
                  ? 'bg-violet-50 border border-violet-200/70 dark:bg-violet-500/15 dark:border-violet-500/30'
                  : 'bg-slate-50 dark:bg-slate-800/70'
              }`}
            >
              <div className="flex items-center gap-1.5 text-xs font-medium text-slate-500 dark:text-slate-400">
                <Palette
                  className={`h-3.5 w-3.5 ${
                    summary.liveries.length > 0
                      ? 'text-violet-600 dark:text-violet-400'
                      : 'text-slate-400 dark:text-slate-500'
                  }`}
                />
                Livery / Paint
              </div>
              {summary.liveries.length > 0 ? (
                <div className="mt-0.5 text-sm font-bold text-violet-900 dark:text-violet-200">
                  {summary.liveries.map((l) => l.name).join(', ')}
                </div>
              ) : (
                <div className="mt-0.5 flex items-center justify-between gap-2">
                  <span className="text-sm font-semibold text-slate-600 dark:text-slate-300">
                    Stock Paint
                  </span>
                  <button
                    onClick={() => {
                      setNewCategory('Livery');
                      setNewName('');
                      setNewQty(1);
                      setAddingItem(true);
                    }}
                    className="text-xs font-semibold text-violet-700 hover:underline dark:text-violet-400 cursor-pointer"
                  >
                    + Add
                  </button>
                </div>
              )}
            </div>
            <div className="rounded-xl bg-slate-50 px-4 py-3 dark:bg-slate-800/70">
              <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Wiki Stock Baseline
              </div>
              <div className="mt-0.5 text-sm font-semibold text-slate-800 dark:text-slate-200">
                {stockProfile ? `${stockProfile.name}` : 'Not synced'}
              </div>
            </div>
          </div>
        </div>

        {/* Notes & Screenshot Strip */}
        <div className="mt-6 flex flex-wrap items-center justify-between gap-4 border-t border-slate-100 pt-5 dark:border-slate-800">
          {!editingNotes ? (
            <div className="flex items-center gap-3 text-sm text-slate-600 dark:text-slate-400">
              <span>{ship.notes || 'No notes added for this ship yet.'}</span>
              <button
                onClick={() => {
                  setNotesDraft(ship.notes || '');
                  setEditingNotes(true);
                }}
                className="font-medium text-amber-700 hover:underline dark:text-amber-400 cursor-pointer"
              >
                {ship.notes ? 'Edit note' : 'Add note'}
              </button>
            </div>
          ) : (
            <div className="flex flex-1 flex-wrap items-center gap-2 max-w-xl">
              <input
                type="text"
                value={notesDraft}
                onChange={(e) => setNotesDraft(e.target.value)}
                placeholder="e.g. Quantanium mining build — keep Helix I + Rieger-C3"
                className="flex-1 rounded-xl border border-slate-300 bg-white px-4 py-2 text-base text-slate-900 focus:border-amber-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                autoFocus
              />
              <button
                onClick={saveNotes}
                className="rounded-xl bg-slate-900 px-4 py-2 text-sm font-medium text-white dark:bg-amber-500 dark:text-slate-950 cursor-pointer"
              >
                Save
              </button>
              <button
                onClick={() => setEditingNotes(false)}
                className="rounded-xl border border-slate-200 px-3 py-2 text-sm text-slate-600 dark:border-slate-700 dark:text-slate-300 cursor-pointer"
              >
                Cancel
              </button>
            </div>
          )}

          {(ship.screenshotUrl || ship.screenshotDataUrl) && (
            <button
              onClick={() => setShowScreenshot((v) => !v)}
              className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 cursor-pointer"
            >
              <ImageIcon className="h-4 w-4" />
              {showScreenshot ? 'Hide Screenshot' : 'View Saved Screenshot'}
            </button>
          )}
        </div>

        {showScreenshot && (ship.screenshotUrl || ship.screenshotDataUrl) && (
          <div className="mt-5 overflow-hidden rounded-xl border border-slate-200 bg-slate-950 p-3 dark:border-slate-800">
            <img
              src={ship.screenshotUrl || ship.screenshotDataUrl}
              alt={`${ship.name} Loadout Estimate`}
              className="mx-auto max-h-[420px] rounded-lg object-contain"
            />
          </div>
        )}
      </section>

      {/* Component Tabs + Add Button */}
      <section className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-2">
          <TabButton active={activeTab === 'all'} onClick={() => setActiveTab('all')}>
            All Components ({summary.diffs.filter((d) => showSystemItems || d.status !== 'system').length})
          </TabButton>
          <TabButton active={activeTab === 'upgrades'} onClick={() => setActiveTab('upgrades')}>
            Upgrades Only ({totalUpgrades})
          </TabButton>
          <TabButton active={activeTab === 'stock'} onClick={() => setActiveTab('stock')}>
            Stock ({summary.stockCount})
          </TabButton>
          {summary.missingStock.length > 0 && (
            <TabButton active={activeTab === 'replaced'} onClick={() => setActiveTab('replaced')}>
              Swapped-Out Stock ({summary.missingStock.length})
            </TabButton>
          )}
        </div>

        <div className="flex items-center gap-3">
          {summary.systemCount > 0 && activeTab !== 'replaced' && (
            <label className="inline-flex items-center gap-2 text-sm text-slate-500 dark:text-slate-400 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={showSystemItems}
                onChange={(e) => setShowSystemItems(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-amber-600 focus:ring-amber-500 dark:border-slate-700 dark:bg-slate-800"
              />
              Show fuses & system items ({summary.systemCount})
            </label>
          )}

          <button
            onClick={() => setAddingItem((v) => !v)}
            className="inline-flex items-center gap-2 rounded-xl bg-slate-900 px-4 py-2.5 text-sm font-medium text-white shadow-xs transition hover:bg-slate-800 dark:bg-amber-500 dark:text-slate-950 dark:font-semibold dark:hover:bg-amber-400 cursor-pointer"
          >
            <Plus className="h-4 w-4" />
            Add Component
          </button>
        </div>
      </section>

      {/* Clean Spacious Add Component Card */}
      {addingItem && (
        <div className="rounded-2xl border border-amber-200 bg-amber-50/50 p-5 shadow-xs dark:border-amber-500/30 dark:bg-amber-500/10">
          <div className="mb-3 flex items-center justify-between">
            <h3 className="text-base font-semibold text-slate-900 dark:text-white">
              Add Component to Loadout
            </h3>
            <button
              onClick={() => setAddingItem(false)}
              className="rounded-lg p-1 text-slate-500 hover:bg-white dark:text-slate-400 dark:hover:bg-slate-800 cursor-pointer"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-12">
            <div className="sm:col-span-5">
              <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">
                Component Name
              </label>
              <input
                type="text"
                list="component-suggestions"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && handleAddItem()}
                placeholder="e.g. FR-76, Helix I Mining Laser"
                className="w-full rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-base text-slate-900 focus:border-amber-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                autoFocus
              />
            </div>
            <div className="sm:col-span-4">
              <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">
                Category
              </label>
              <select
                value={newCategory}
                onChange={(e) => setNewCategory(e.target.value as ComponentCategory)}
                className="w-full rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-base text-slate-900 focus:border-amber-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-white"
              >
                {ALL_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            </div>
            <div className="sm:col-span-1">
              <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">
                Qty
              </label>
              <input
                type="number"
                min={1}
                max={99}
                value={newQty}
                onChange={(e) => setNewQty(Math.max(1, parseInt(e.target.value, 10) || 1))}
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-base text-center text-slate-900 focus:border-amber-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-white"
              />
            </div>
            <div className="flex items-end sm:col-span-2">
              <button
                onClick={handleAddItem}
                className="w-full rounded-xl bg-amber-600 px-4 py-2.5 text-base font-semibold text-white transition hover:bg-amber-700 dark:bg-amber-500 dark:text-slate-950 dark:hover:bg-amber-400 cursor-pointer"
              >
                Add
              </button>
            </div>
          </div>
        </div>
      )}

      <datalist id="component-suggestions">
        {datalistSuggestions.map((s) => (
          <option key={s} value={s} />
        ))}
      </datalist>

      {/* Main Component List */}
      {activeTab === 'replaced' ? (
        <section className="overflow-hidden rounded-2xl border border-slate-200/90 bg-white shadow-xs dark:border-slate-800 dark:bg-slate-900">
          <div className="border-b border-slate-100 bg-slate-50/70 px-6 py-4 dark:border-slate-800 dark:bg-slate-800/50">
            <h3 className="text-base font-semibold text-slate-900 dark:text-white">
              Factory Stock Parts No Longer Installed
            </h3>
            <p className="text-sm text-slate-500 dark:text-slate-400">
              These default components from the Star Citizen Wiki are not in your current insured loadout.
            </p>
          </div>
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {summary.missingStock.map((sc, idx) => {
              const resolvedStock = resolveComponentInfo(
                sc.name,
                sc.category,
                componentCatalog,
                stockProfile?.stockComponents,
              );
              const stockClass = sc.itemClass ?? resolvedStock.itemClass;
              const stockGrade = sc.grade ?? resolvedStock.grade;
              const stockSize = sc.size ?? resolvedStock.size;
              return (
                <div
                  key={`${sc.name}-${idx}`}
                  className="flex items-center justify-between gap-4 px-6 py-4"
                >
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-base font-semibold text-slate-800 dark:text-slate-100">
                        {resolvedStock.normalizedName}
                      </span>
                      {stockSize != null ? (
                        <ComponentSizeBadge sizeValue={stockSize} />
                      ) : null}
                      <ComponentTypeBadge itemClass={stockClass} grade={stockGrade} />
                    </div>
                    <div className="mt-0.5 text-sm text-slate-500 dark:text-slate-400">
                      {sc.category}
                      {sc.sourceShip ? ` · ${sc.sourceShip}` : ''}
                    </div>
                  </div>
                  <span className="rounded-full bg-slate-100 px-3 py-1 text-sm font-semibold text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                    ×{sc.quantity} stock
                  </span>
                </div>
              );
            })}
          </div>
        </section>
      ) : (
        <section className="overflow-hidden rounded-2xl border border-slate-200/90 bg-white shadow-xs dark:border-slate-800 dark:bg-slate-900">
          {visibleDiffs.length === 0 ? (
            <div className="p-12 text-center text-base text-slate-500 dark:text-slate-400">
              No components in this view.
            </div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {visibleDiffs.map((diff) => {
                const isEditing = editingItemId === diff.item.id;
                const installedInfo = resolveComponentInfo(
                  diff.item.name,
                  diff.item.category,
                  componentCatalog,
                  stockProfile?.stockComponents,
                );
                const installedSize =
                  diff.status !== 'system' && diff.item.category !== 'Livery'
                    ? installedInfo.size ??
                      (diff.matchedStockName
                        ? stockProfile?.stockComponents.find(
                            (sc) =>
                              sc.category === diff.item.category &&
                              sc.size != null &&
                              sc.name.toLowerCase() === diff.matchedStockName!.toLowerCase(),
                          )?.size
                        : undefined) ??
                      extractSizeFromName(diff.item.name)
                    : undefined;
                const rawReplaced: ReplacedStockInfo[] =
                  diff.replacedStock && diff.replacedStock.length > 0
                    ? diff.replacedStock
                    : (diff.replacedStockNames || []).map((name) => ({ name }));
                const replacedEntries = rawReplaced.map((rep) => {
                  const resolvedRep = resolveComponentInfo(
                    rep.name,
                    diff.item.category,
                    componentCatalog,
                    stockProfile?.stockComponents,
                  );
                  return {
                    name: resolvedRep.normalizedName,
                    size: rep.size ?? resolvedRep.size,
                    itemClass: rep.itemClass ?? resolvedRep.itemClass,
                    grade: rep.grade ?? resolvedRep.grade,
                  };
                });

                const plannedUpgrade = shipActivePlans.find(
                  (p) =>
                    p.replacesItemId === diff.item.id ||
                    (p.replacesName &&
                      p.replacesName.toLowerCase() === diff.item.name.toLowerCase() &&
                      p.category === diff.item.category),
                );
                const plannedResolved = plannedUpgrade
                  ? resolveComponentInfo(
                      plannedUpgrade.targetName,
                      plannedUpgrade.category,
                      componentCatalog,
                    )
                  : null;
                const plannedSize = plannedUpgrade?.size ?? plannedResolved?.size;
                const plannedClass = plannedUpgrade?.itemClass ?? plannedResolved?.itemClass;
                const plannedGrade = plannedUpgrade?.grade ?? plannedResolved?.grade;
                const canPlanUpgrade =
                  diff.status !== 'system' && diff.item.category !== 'Livery';
                if (isEditing) {
                  return (
                    <div
                      key={diff.item.id}
                      className="bg-amber-50/40 px-6 py-4 dark:bg-amber-500/10"
                    >
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-12">
                        <input
                          type="text"
                          list="component-suggestions"
                          value={editName}
                          onChange={(e) => setEditName(e.target.value)}
                          onKeyDown={(e) => e.key === 'Enter' && saveEditItem()}
                          className="sm:col-span-5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-base text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                          autoFocus
                        />
                        <select
                          value={editCategory}
                          onChange={(e) => setEditCategory(e.target.value as ComponentCategory)}
                          className="sm:col-span-3 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-base text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                        >
                          {ALL_CATEGORIES.map((cat) => (
                            <option key={cat} value={cat}>
                              {cat}
                            </option>
                          ))}
                        </select>
                        <input
                          type="number"
                          min={1}
                          max={99}
                          value={editQty}
                          onChange={(e) => setEditQty(Math.max(1, parseInt(e.target.value, 10) || 1))}
                          className="sm:col-span-1 rounded-xl border border-slate-300 bg-white px-2 py-2 text-center text-base text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                        />
                        <div className="flex items-center justify-end gap-2 sm:col-span-3">
                          <button
                            onClick={saveEditItem}
                            className="inline-flex items-center gap-1 rounded-xl bg-slate-900 px-3.5 py-2 text-sm font-medium text-white dark:bg-amber-500 dark:text-slate-950 cursor-pointer"
                          >
                            <Check className="h-4 w-4" />
                            Save
                          </button>
                          <button
                            onClick={() => setEditingItemId(null)}
                            className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 cursor-pointer"
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                }

                return (
                  <div
                    key={diff.item.id}
                    className={`group flex flex-col gap-3 px-6 py-4 transition sm:flex-row sm:items-center sm:justify-between ${
                      diff.item.category === 'Livery'
                        ? 'bg-violet-50/40 hover:bg-violet-50/70 dark:bg-violet-500/10 dark:hover:bg-violet-500/15'
                        : diff.status === 'upgraded' || diff.status === 'partial'
                          ? 'bg-amber-50/35 hover:bg-amber-50/60 dark:bg-amber-500/[0.07] dark:hover:bg-amber-500/[0.12]'
                          : diff.status === 'added'
                            ? 'bg-indigo-50/25 hover:bg-indigo-50/50 dark:bg-indigo-500/[0.08] dark:hover:bg-indigo-500/[0.14]'
                            : 'hover:bg-slate-50/80 dark:hover:bg-slate-800/60'
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-base font-semibold text-slate-900 dark:text-white">
                          {installedInfo.normalizedName}
                        </span>
                        <span className="rounded-lg bg-slate-100 px-2.5 py-0.5 text-sm font-semibold text-slate-700 dark:bg-slate-800 dark:text-slate-200">
                          ×{diff.item.quantity}
                        </span>
                        <span className="rounded-lg border border-slate-200/80 bg-white px-2.5 py-0.5 text-xs font-medium text-slate-500 dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-300">
                          {diff.item.category}
                        </span>
                        <ComponentSizeBadge sizeValue={installedSize} />
                        <ComponentTypeBadge
                          itemClass={installedInfo.itemClass}
                          grade={installedInfo.grade}
                        />
                      </div>

                      {/* Helpful Stock Replacement / Source Subline */}
                      <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-slate-500 dark:text-slate-400">
                        {diff.item.category === 'Livery' && (
                          <span className="font-medium text-violet-800 dark:text-violet-300">
                            Non-stock paint applied (stock ships have no livery item)
                          </span>
                        )}
                        {replacedEntries.length > 0 && (
                          <span className="inline-flex flex-wrap items-center gap-1.5 font-medium text-amber-800 dark:text-amber-300">
                            <span>Replaces stock:</span>
                            {replacedEntries.map((rep, idx) => (
                              <span
                                key={`${rep.name}-${idx}`}
                                className="inline-flex items-center gap-1.5"
                              >
                                <span>{rep.name}</span>
                                <ComponentSizeBadge sizeValue={rep.size} size="xs" />
                                <ComponentTypeBadge
                                  itemClass={rep.itemClass}
                                  grade={rep.grade}
                                  size="xs"
                                />
                                {idx < replacedEntries.length - 1 ? <span>,</span> : null}
                              </span>
                            ))}
                          </span>
                        )}
                        {diff.status === 'stock' &&
                          diff.matchedStockName &&
                          diff.matchedStockName.toLowerCase() !==
                            installedInfo.normalizedName.toLowerCase() && (
                            <span>Wiki name: {diff.matchedStockName}</span>
                          )}
                        {diff.sourceShip && (
                          <span className="text-slate-400 dark:text-slate-500">
                            Part of {diff.sourceShip}
                          </span>
                        )}
                      </div>

                      {/* Planned Shopping List Upgrade Pill */}
                      {plannedUpgrade && (
                        <div className="mt-2 inline-flex flex-wrap items-center gap-2 rounded-xl border border-sky-200 bg-sky-50 px-3 py-1.5 text-xs font-medium text-sky-900 dark:border-sky-500/30 dark:bg-sky-500/15 dark:text-sky-200">
                          <ShoppingCart className="h-3.5 w-3.5 text-sky-600 dark:text-sky-400" />
                          <span className="inline-flex flex-wrap items-center gap-1.5">
                            <span>
                              Planned upgrade →{' '}
                              <strong>{plannedResolved?.normalizedName || plannedUpgrade.targetName}</strong>
                            </span>
                            <ComponentSizeBadge sizeValue={plannedSize} size="xs" />
                            <ComponentTypeBadge
                              itemClass={plannedClass}
                              grade={plannedGrade}
                              size="xs"
                            />
                            <span>
                              {plannedUpgrade.unitPrice
                                ? `(${(plannedUpgrade.unitPrice * plannedUpgrade.quantity).toLocaleString()} aUEC)`
                                : ''}
                              {plannedUpgrade.selectedShop ? ` · ${plannedUpgrade.selectedShop}` : ''}
                            </span>
                          </span>
                          <button
                            onClick={onOpenShoppingList}
                            className="font-bold underline hover:text-sky-700 dark:hover:text-white cursor-pointer"
                          >
                            List
                          </button>
                          <button
                            onClick={() => onRemoveShoppingPlan(plannedUpgrade.id)}
                            className="rounded p-0.5 text-sky-600 hover:bg-sky-200/60 dark:text-sky-300 dark:hover:bg-sky-500/30 cursor-pointer"
                            title="Cancel planned upgrade"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      )}
                    </div>

                    <div className="flex items-center justify-between gap-3 sm:justify-end">
                      <StatusBadge diff={diff} />

                      {canPlanUpgrade && (
                        <button
                          onClick={() => setUpgradeTargetItem(diff.item)}
                          className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 shadow-2xs transition hover:border-sky-300 hover:bg-sky-50 hover:text-sky-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:border-sky-500/40 dark:hover:bg-sky-500/15 dark:hover:text-sky-300 cursor-pointer"
                          title="Plan an in-game upgrade and add it to your shopping list"
                        >
                          <ShoppingCart className="h-3.5 w-3.5" />
                          {plannedUpgrade ? 'Change Plan' : 'Plan Upgrade'}
                        </button>
                      )}

                      <div className="flex items-center gap-1 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition">
                        <button
                          onClick={() => startEditItem(diff.item)}
                          className="rounded-lg p-2 text-slate-400 hover:bg-white hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200 cursor-pointer"
                          title="Edit item"
                        >
                          <Pencil className="h-4 w-4" />
                        </button>
                        <button
                          onClick={() => removeItem(diff.item.id)}
                          className="rounded-lg p-2 text-slate-400 hover:bg-white hover:text-rose-600 dark:hover:bg-slate-800 dark:hover:text-rose-400 cursor-pointer"
                          title="Remove item"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {upgradeTargetItem && (
        <PlanUpgradeModal
          ship={ship}
          currentItem={upgradeTargetItem}
          stockProfile={stockProfile}
          componentCatalog={componentCatalog}
          onAddPlan={(plan) => {
            onAddShoppingPlan(plan);
            setUpgradeTargetItem(null);
          }}
          onClose={() => setUpgradeTargetItem(null)}
        />
      )}
    </div>
  );
}

function extractSizeFromName(name: string): number | undefined {
  const match = name.match(/\bS([1-9])\b/i);
  return match ? parseInt(match[1], 10) : undefined;
}

function ComponentSizeBadge({
  sizeValue,
  size = 'sm',
}: {
  sizeValue?: number;
  size?: 'sm' | 'xs';
}) {
  if (sizeValue == null) return null;

  const sizeClasses =
    size === 'xs'
      ? 'rounded-md px-1.5 py-0.5 text-[11px] font-semibold leading-none'
      : 'rounded-lg px-2 py-0.5 text-xs font-semibold';

  return (
    <span
      className={`inline-flex items-center border border-slate-200/90 bg-slate-100 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 ${sizeClasses}`}
    >
      S{sizeValue}
    </span>
  );
}

function ComponentTypeBadge({
  itemClass,
  grade,
  size = 'sm',
}: {
  itemClass?: string;
  grade?: string;
  size?: 'sm' | 'xs';
}) {
  const label = formatComponentType(itemClass, grade);
  if (!label) return null;

  const normalizedClass = (itemClass || '').toLowerCase();
  const colorClasses =
    normalizedClass === 'military'
      ? 'border-rose-200/80 bg-rose-50 text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/15 dark:text-rose-300'
      : normalizedClass === 'stealth'
        ? 'border-purple-200/80 bg-purple-50 text-purple-700 dark:border-purple-500/30 dark:bg-purple-500/15 dark:text-purple-300'
        : normalizedClass === 'industrial'
          ? 'border-orange-200/80 bg-orange-50 text-orange-800 dark:border-orange-500/30 dark:bg-orange-500/15 dark:text-orange-300'
          : normalizedClass === 'competition'
            ? 'border-cyan-200/80 bg-cyan-50 text-cyan-800 dark:border-cyan-500/30 dark:bg-cyan-500/15 dark:text-cyan-300'
            : 'border-slate-200/90 bg-slate-100 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300';

  const sizeClasses =
    size === 'xs'
      ? 'rounded-md px-1.5 py-0.5 text-[11px] font-semibold leading-none'
      : 'rounded-lg px-2.5 py-0.5 text-xs font-semibold';

  return (
    <span className={`inline-flex items-center border ${sizeClasses} ${colorClasses}`}>
      {label}
    </span>
  );
}

function TabButton({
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

function StatusBadge({ diff }: { diff: ComponentDiff }) {
  if (diff.item.category === 'Livery') {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full bg-violet-100 px-3.5 py-1 text-sm font-semibold text-violet-900 dark:bg-violet-500/15 dark:text-violet-300">
        <Palette className="h-3.5 w-3.5 text-violet-600 dark:text-violet-400" />
        Custom Livery
      </span>
    );
  }
  if (diff.status === 'upgraded') {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-100 px-3.5 py-1 text-sm font-semibold text-amber-900 dark:bg-amber-500/15 dark:text-amber-300">
        <Sparkles className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
        Upgraded
      </span>
    );
  }
  if (diff.status === 'partial') {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-100 px-3.5 py-1 text-sm font-semibold text-amber-900 dark:bg-amber-500/15 dark:text-amber-300">
        <Sparkles className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
        {diff.stockQty} Stock · {diff.upgradedQty} Upgraded
      </span>
    );
  }
  if (diff.status === 'added') {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full bg-indigo-100 px-3.5 py-1 text-sm font-semibold text-indigo-800 dark:bg-indigo-500/15 dark:text-indigo-300">
        <Plus className="h-3.5 w-3.5" />
        Added
      </span>
    );
  }
  if (diff.status === 'system') {
    return (
      <span className="inline-flex items-center rounded-full bg-slate-100 px-3 py-1 text-xs font-medium text-slate-500 dark:bg-slate-800 dark:text-slate-400">
        System
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full bg-slate-100 px-3.5 py-1 text-sm font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300">
      <CheckCircle2 className="h-3.5 w-3.5 text-slate-400 dark:text-slate-500" />
      Stock
    </span>
  );
}
