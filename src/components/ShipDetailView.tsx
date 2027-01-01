import {
  AlertCircle,
  ArrowLeft,
  ArrowUpRight,
  Award,
  Camera,
  Check,
  CheckCircle2,
  Image as ImageIcon,
  Maximize2,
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
import { sanitizeScreenshotUrl } from '../services/security';
import {
  loadShipDetailViewPrefs,
  saveShipDetailViewPrefs,
  type ShipDetailTab as DetailTab,
} from '../services/storage';
import { fetchVehicleImage } from '../services/wikiApi';
import type {
  ComponentCatalogByCategory,
  ComponentCategory,
  ComponentDiff,
  LoadoutItem,
  ReplacedStockInfo,
  RsiPledgeInfo,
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
  onCacheStock?: (profile: ShipStockProfile) => void;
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

const INSURANCE_PRESETS = [
  { label: 'LTI', value: 'Lifetime Insurance' },
  { label: '10 Year', value: '10 Year Insurance' },
  { label: '24 Month', value: '24 Month Insurance' },
  { label: '12 Month', value: '12 Month Insurance' },
  { label: '6 Month', value: '6 Month Insurance' },
  { label: '3 Month', value: '3 Month Insurance' },
] as const;

export function ShipDetailView({
  ship,
  stockProfile,
  componentCatalog,
  onEnsureCatalogCategories,
  onCacheStock,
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
  const [initialPrefs] = useState(() => loadShipDetailViewPrefs());
  const [activeTab, setActiveTab] = useState<DetailTab>(initialPrefs.activeTab);
  const [showSystemItems, setShowSystemItems] = useState(initialPrefs.showSystemItems);

  useEffect(() => {
    saveShipDetailViewPrefs({ activeTab, showSystemItems });
  }, [activeTab, showSystemItems]);
  const [showScreenshot, setShowScreenshot] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [upgradeTargetItem, setUpgradeTargetItem] = useState<LoadoutItem | null>(null);

  // Ship thumbnail from Star Citizen Wiki (auto-hydrates for older cached stock profiles)
  const [fetchedShipImage, setFetchedShipImage] = useState<{
    shipId: string;
    imageUrl?: string;
    imageOriginalUrl?: string;
  } | null>(null);
  const [brokenThumbnailUrl, setBrokenThumbnailUrl] = useState<string | null>(null);
  const [lightboxShipId, setLightboxShipId] = useState<string | null>(null);

  const shipThumbnailUrl =
    stockProfile?.imageUrl ||
    (fetchedShipImage?.shipId === ship.id ? fetchedShipImage.imageUrl : undefined);
  const shipFullImageUrl =
    stockProfile?.imageOriginalUrl ||
    (fetchedShipImage?.shipId === ship.id ? fetchedShipImage.imageOriginalUrl : undefined) ||
    shipThumbnailUrl;
  const thumbnailBroken = Boolean(shipThumbnailUrl && brokenThumbnailUrl === shipThumbnailUrl);
  const showShipImageLightbox = lightboxShipId === ship.id;

  useEffect(() => {
    if (stockProfile?.imageUrl) return;
    let cancelled = false;
    fetchVehicleImage({
      uuid: ship.shipUuid || stockProfile?.uuid,
      name: ship.name,
    }).then((res) => {
      if (cancelled || !res.imageUrl) return;
      setFetchedShipImage({
        shipId: ship.id,
        imageUrl: res.imageUrl,
        imageOriginalUrl: res.imageOriginalUrl,
      });
      if (stockProfile && onCacheStock) {
        onCacheStock({
          ...stockProfile,
          imageUrl: res.imageUrl,
          imageOriginalUrl: res.imageOriginalUrl,
        });
      }
    });
    return () => {
      cancelled = true;
    };
  }, [ship.id, ship.shipUuid, ship.name, stockProfile, onCacheStock]);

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

  // Manual RSI Pledge editing
  const [editingPledge, setEditingPledge] = useState(false);
  const [pledgeInsuranceDraft, setPledgeInsuranceDraft] = useState('');
  const [pledgeNameDraft, setPledgeNameDraft] = useState('');
  const [pledgeMeltDraft, setPledgeMeltDraft] = useState('');
  const [pledgeDateDraft, setPledgeDateDraft] = useState('');

  const openPledgeEditor = () => {
    setPledgeInsuranceDraft(ship.rsiPledge?.insurance || '');
    setPledgeNameDraft(
      ship.rsiPledge?.pledgeName && ship.rsiPledge.pledgeName !== ship.name
        ? ship.rsiPledge.pledgeName
        : '',
    );
    setPledgeMeltDraft(ship.rsiPledge?.meltValue || '');
    setPledgeDateDraft(ship.rsiPledge?.pledgeDate || '');
    setEditingPledge(true);
  };

  const savePledge = () => {
    const existing = ship.rsiPledge;
    const nextPledge: RsiPledgeInfo = {
      pledgeId: existing?.pledgeId || `manual-${ship.id}`,
      pledgeName: pledgeNameDraft.trim() || ship.name,
      shipTitle: existing?.shipTitle || ship.name,
      manufacturer: existing?.manufacturer || ship.manufacturer,
      insurance: pledgeInsuranceDraft.trim() || undefined,
      pledgeDate: pledgeDateDraft.trim() || undefined,
      meltValue: pledgeMeltDraft.trim() || undefined,
      syncedAt: new Date().toISOString(),
      inHangar: true,
    };
    onUpdateShip({
      ...ship,
      rsiPledge: nextPledge,
    });
    setEditingPledge(false);
  };

  const removePledge = () => {
    const copy = { ...ship };
    delete copy.rsiPledge;
    onUpdateShip(copy);
    setEditingPledge(false);
  };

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
          className="inline-flex items-center gap-2 rounded-[4px] border border-slate-200 bg-fd-cream-card px-4 py-2 font-display text-xs font-semibold uppercase tracking-[0.06em] text-fd-charcoal transition hover:border-fd-olive hover:bg-fd-cream-subtle dark:border-fd-steel dark:bg-fd-carbon dark:text-fd-cream dark:hover:border-fd-khaki/50 dark:hover:bg-fd-steel cursor-pointer"
        >
          <ArrowLeft className="h-4 w-4" />
          Back to Fleet
        </button>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            onClick={handleSync}
            disabled={syncing}
            className="inline-flex items-center gap-2 rounded-[4px] border border-fd-olive/60 bg-fd-olive/12 px-4 py-2 font-display text-xs font-semibold uppercase tracking-[0.06em] text-fd-olive transition hover:bg-fd-olive hover:text-fd-cream disabled:opacity-60 dark:border-fd-olive-light/50 dark:bg-fd-olive/30 dark:text-fd-cream dark:hover:bg-fd-olive cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`} />
            {syncing ? 'Syncing Wiki...' : 'Sync Wiki Stock'}
          </button>

          <button
            onClick={() => onRescanScreenshot(ship)}
            className="inline-flex items-center gap-2 rounded-[4px] bg-fd-vermilion px-4 py-2 font-display text-xs font-bold uppercase tracking-[0.06em] text-fd-cream shadow-xs transition hover:bg-fd-vermilion-hover cursor-pointer"
          >
            <Camera className="h-3.5 w-3.5" />
            Update via Screenshot
          </button>

          {!confirmDelete ? (
            <button
              onClick={() => setConfirmDelete(true)}
              className="inline-flex items-center gap-2 rounded-[4px] border border-slate-200 bg-fd-cream-card px-3 py-2 text-sm font-medium text-fd-vermilion transition hover:border-fd-vermilion/50 hover:bg-fd-vermilion/10 dark:border-fd-steel dark:bg-fd-carbon cursor-pointer"
              title="Remove ship from hangar"
            >
              <Trash2 className="h-4 w-4" />
            </button>
          ) : (
            <div className="flex items-center gap-2 rounded-[4px] border border-fd-vermilion/50 bg-fd-vermilion/12 px-3 py-1.5">
              <span className="font-display text-xs font-bold uppercase tracking-[0.04em] text-fd-vermilion dark:text-fd-cream">
                Delete ship?
              </span>
              <button
                onClick={() => onDeleteShip(ship.id)}
                className="rounded-[3px] bg-fd-vermilion px-3 py-1 font-display text-xs font-bold uppercase text-fd-cream hover:bg-fd-vermilion-hover cursor-pointer"
              >
                Yes
              </button>
              <button
                onClick={() => setConfirmDelete(false)}
                className="rounded-[3px] bg-fd-cream-card px-2.5 py-1 text-xs font-medium text-slate-600 hover:bg-fd-cream-subtle dark:bg-fd-steel dark:text-fd-cream cursor-pointer"
              >
                Cancel
              </button>
            </div>
          )}
        </div>
      </div>

      {syncError && (
        <div className="rounded-[4px] border border-fd-vermilion/50 border-l-4 border-l-fd-vermilion bg-fd-vermilion/10 px-4 py-3 text-sm text-fd-vermilion dark:text-fd-cream">
          {syncError}
        </div>
      )}

      {/* Not Updated Callout for ASOP-imported ships awaiting an insurance screenshot */}
      {isNotUpdated && (
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-[4px] border border-fd-pending/40 border-l-4 border-l-fd-pending bg-fd-pending/10 px-5 py-4">
          <div className="flex items-start gap-3">
            <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-[4px] bg-fd-pending/20 text-fd-pending">
              <AlertCircle className="h-5 w-5" />
            </div>
            <div>
              <div className="font-display text-sm font-bold uppercase tracking-[0.05em] text-fd-charcoal dark:text-fd-cream">
                Insurance Loadout Not Updated Yet
              </div>
              <p className="mt-0.5 text-sm text-slate-600 dark:text-fd-khaki">
                This ship was imported from your ASOP Fleet Manager screen. Upload its insurance
                Loadout Estimate screenshot to populate components, upgraded parts, and livery.
              </p>
            </div>
          </div>
          <button
            onClick={() => onRescanScreenshot(ship)}
            className="inline-flex items-center gap-2 rounded-[4px] bg-fd-vermilion px-4 py-2 font-display text-xs font-bold uppercase tracking-[0.06em] text-fd-cream shadow-xs transition hover:bg-fd-vermilion-hover cursor-pointer"
          >
            <Camera className="h-4 w-4" />
            Upload Insurance Screenshot
          </button>
        </div>
      )}

      {/* Active Planned Upgrades Banner for this Ship */}
      {shipActivePlans.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-[4px] border border-fd-olive/45 border-l-4 border-l-fd-olive bg-fd-olive/10 px-5 py-3.5 dark:border-fd-olive-light/45 dark:bg-fd-olive/20">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-[4px] bg-fd-olive/20 text-fd-olive dark:text-fd-olive-pale">
              <ShoppingCart className="h-4 w-4" />
            </div>
            <div className="text-sm">
              <span className="font-display font-bold uppercase tracking-[0.04em] text-fd-charcoal dark:text-fd-cream">
                <span className="font-mono tabular-nums">{shipActivePlans.length}</span> planned{' '}
                {shipActivePlans.length === 1 ? 'upgrade' : 'upgrades'}
              </span>{' '}
              <span className="text-slate-600 dark:text-fd-cream/80">
                in your manifest (
                <span className="font-mono font-semibold tabular-nums">
                  {shipActivePlans
                    .reduce((sum, p) => sum + (p.unitPrice || 0) * p.quantity, 0)
                    .toLocaleString()}
                </span>{' '}
                aUEC) — re-insure via screenshot after buying to auto-update!
              </span>
            </div>
          </div>
          <button
            onClick={onOpenShoppingList}
            className="inline-flex items-center gap-1.5 rounded-[4px] bg-fd-olive px-3.5 py-2 font-display text-xs font-bold uppercase tracking-[0.05em] text-fd-cream transition hover:bg-fd-olive-soft cursor-pointer"
          >
            View Manifest
            <ArrowUpRight className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Ship Header Card */}
      <section className="relative overflow-hidden rounded-[6px] border border-slate-200 bg-fd-cream-card p-6 shadow-xs sm:p-7 dark:border-fd-steel dark:bg-fd-carbon">
        <div className="absolute inset-x-0 top-0 flex h-[3px]">
          <div className="w-32 bg-fd-vermilion" />
          <div className="w-20 bg-fd-olive" />
        </div>
        <div className="flex flex-col gap-6">
          <div className="flex flex-col gap-5 sm:flex-row sm:items-start">
            {shipThumbnailUrl && !thumbnailBroken && (
              <button
                type="button"
                onClick={() => setLightboxShipId(ship.id)}
                title={`View full ${ship.name} image`}
                className="group relative aspect-video w-full shrink-0 overflow-hidden rounded-[4px] border border-slate-200 bg-fd-charcoal shadow-xs transition hover:border-fd-vermilion sm:w-52 md:w-60 dark:border-fd-steel cursor-pointer"
              >
                <img
                  src={shipThumbnailUrl}
                  alt={ship.name}
                  loading="eager"
                  onError={() => setBrokenThumbnailUrl(shipThumbnailUrl)}
                  className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                />
                <span className="pointer-events-none absolute right-2 bottom-2 inline-flex items-center gap-1 rounded-[3px] bg-fd-charcoal/80 px-1.5 py-1 font-mono text-[10px] font-semibold uppercase tracking-[0.04em] text-fd-cream opacity-0 backdrop-blur-xs transition group-hover:opacity-100">
                  <Maximize2 className="h-3 w-3" />
                  Expand
                </span>
              </button>
            )}
            <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-3">
              <h1 className="font-display text-3xl font-bold uppercase tracking-[0.04em] text-fd-charcoal dark:text-fd-cream">
                {ship.name}
              </h1>
              {!editingNickname ? (
                ship.nickname ? (
                  <button
                    onClick={() => {
                      setNicknameDraft(ship.nickname || '');
                      setEditingNickname(true);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-[4px] border border-slate-200 bg-fd-cream-subtle px-3 py-1 text-sm font-medium text-fd-charcoal hover:border-fd-olive dark:border-fd-steel dark:bg-fd-steel dark:text-fd-cream cursor-pointer"
                    title="Edit ship label"
                  >
                    “{ship.nickname}”
                    <Pencil className="h-3.5 w-3.5 text-fd-khaki" />
                  </button>
                ) : (
                  <button
                    onClick={() => {
                      setNicknameDraft('');
                      setEditingNickname(true);
                    }}
                    className="rounded-[4px] border border-dashed border-slate-300 px-2.5 py-1 font-display text-xs font-semibold uppercase tracking-[0.05em] text-fd-khaki-dark hover:border-fd-olive hover:text-fd-charcoal dark:border-fd-steel dark:text-fd-khaki dark:hover:border-fd-khaki dark:hover:text-fd-cream cursor-pointer"
                  >
                    + Add Label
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
                    className="rounded-[4px] border border-slate-300 bg-fd-cream px-3 py-1 text-sm text-fd-charcoal focus:border-fd-vermilion focus:outline-none dark:border-fd-steel dark:bg-fd-steel dark:text-fd-cream"
                    autoFocus
                  />
                  <button
                    onClick={saveNickname}
                    className="rounded-[4px] bg-fd-vermilion px-3 py-1 font-display text-xs font-bold uppercase tracking-[0.05em] text-fd-cream cursor-pointer"
                  >
                    Save
                  </button>
                  <button
                    onClick={() => setEditingNickname(false)}
                    className="rounded-[4px] border border-slate-200 px-2.5 py-1 text-xs text-slate-600 dark:border-fd-steel dark:text-fd-khaki cursor-pointer"
                  >
                    Cancel
                  </button>
                </div>
              )}
              {isNotUpdated ? (
                <span className="inline-flex items-center gap-1.5 rounded-[2px] border border-fd-pending/40 bg-fd-pending/12 px-3 py-1 font-display text-xs font-semibold uppercase tracking-[0.05em] text-fd-pending">
                  <AlertCircle className="h-3.5 w-3.5" />
                  Not Updated
                </span>
              ) : totalUpgrades > 0 ? (
                <span className="inline-flex items-center gap-1.5 rounded-[2px] border border-fd-vermilion/45 bg-fd-vermilion/15 px-3 py-1 font-mono text-xs font-bold uppercase tabular-nums text-fd-vermilion dark:text-fd-cream">
                  <Sparkles className="h-3.5 w-3.5 text-fd-vermilion" />
                  {totalUpgrades} Upgraded
                </span>
              ) : stockProfile ? (
                <span className="inline-flex items-center gap-1.5 rounded-[2px] border border-fd-olive/45 bg-fd-olive/15 px-3 py-1 font-display text-xs font-semibold uppercase tracking-[0.05em] text-fd-olive dark:bg-fd-olive/35 dark:text-fd-cream">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  All Stock
                </span>
              ) : null}
              {ship.rsiPledge?.inHangar ? (
                <button
                  type="button"
                  onClick={openPledgeEditor}
                  className={`inline-flex items-center gap-1.5 rounded-[2px] border px-3 py-1 font-mono text-xs font-semibold uppercase transition hover:brightness-110 cursor-pointer ${
                    /lifetime|lti/i.test(ship.rsiPledge.insurance || '')
                      ? 'border-fd-vermilion/50 bg-fd-vermilion/15 text-fd-vermilion dark:bg-fd-vermilion/25 dark:text-fd-cream'
                      : 'border-fd-olive/50 bg-fd-olive/15 text-fd-olive dark:bg-fd-olive/35 dark:text-fd-cream'
                  }`}
                  title={`Click to edit pledge (${ship.rsiPledge.pledgeName})`}
                >
                  <Award className="h-3.5 w-3.5" />
                  RSI Pledge
                  {ship.rsiPledge.insurance ? ` · ${ship.rsiPledge.insurance}` : ''}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={openPledgeEditor}
                  className="inline-flex items-center gap-1.5 rounded-[4px] border border-dashed border-slate-300 px-2.5 py-1 font-display text-xs font-semibold uppercase tracking-[0.05em] text-fd-khaki-dark transition hover:border-fd-vermilion hover:text-fd-vermilion dark:border-fd-steel dark:text-fd-khaki dark:hover:border-fd-vermilion dark:hover:text-fd-cream cursor-pointer"
                >
                  <Award className="h-3.5 w-3.5" />
                  + Mark as Pledge
                </button>
              )}
            </div>
            <p className="mt-1.5 text-sm text-fd-khaki-dark dark:text-fd-khaki">
              {ship.role} · {ship.manufacturer}
            </p>
            {ship.rsiPledge?.inHangar && !editingPledge && (
              <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-xs text-slate-500 dark:text-fd-khaki">
                <span>
                  Pledge:{' '}
                  <strong className="font-semibold text-fd-charcoal dark:text-fd-cream">
                    {ship.rsiPledge.pledgeName}
                  </strong>
                </span>
                {ship.rsiPledge.pledgeDate && <span>· {ship.rsiPledge.pledgeDate}</span>}
                {ship.rsiPledge.meltValue && <span>· Melt: {ship.rsiPledge.meltValue}</span>}
                <button
                  type="button"
                  onClick={openPledgeEditor}
                  className="font-sans font-medium text-fd-olive hover:underline dark:text-fd-olive-pale cursor-pointer"
                >
                  Edit pledge
                </button>
                <button
                  type="button"
                  onClick={removePledge}
                  className="font-sans font-medium text-fd-khaki hover:text-fd-vermilion hover:underline cursor-pointer"
                >
                  Unlink pledge
                </button>
              </div>
            )}
            {editingPledge && (
              <div className="mt-3 max-w-2xl rounded-[4px] border border-fd-olive/40 bg-fd-cream p-4 dark:border-fd-steel dark:bg-fd-charcoal/80">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 font-display text-xs font-bold uppercase tracking-[0.06em] text-fd-charcoal dark:text-fd-cream">
                    <Award className="h-4 w-4 text-fd-vermilion" />
                    {ship.rsiPledge?.inHangar ? 'Edit RSI Pledge Details' : 'Mark Ship as RSI Pledge'}
                  </div>
                  <button
                    type="button"
                    onClick={() => setEditingPledge(false)}
                    aria-label="Close pledge editor"
                    className="rounded-[3px] p-1 text-fd-khaki hover:text-fd-charcoal dark:hover:text-fd-cream cursor-pointer"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>

                <div className="mt-3 space-y-3">
                  <div>
                    <label className="mb-1.5 block font-display text-[11px] font-semibold uppercase tracking-[0.06em] text-fd-khaki-dark dark:text-fd-khaki">
                      Insurance (optional)
                    </label>
                    <div className="mb-2 flex flex-wrap gap-1.5">
                      {INSURANCE_PRESETS.map((preset) => {
                        const active =
                          pledgeInsuranceDraft.trim().toLowerCase() === preset.value.toLowerCase();
                        return (
                          <button
                            key={preset.label}
                            type="button"
                            onClick={() =>
                              setPledgeInsuranceDraft(active ? '' : preset.value)
                            }
                            className={`rounded-[3px] px-2.5 py-1 font-mono text-xs font-semibold transition cursor-pointer ${
                              active
                                ? 'bg-fd-vermilion text-fd-cream'
                                : 'border border-slate-200 bg-fd-cream-card text-slate-700 hover:border-fd-olive dark:border-fd-steel dark:bg-fd-steel dark:text-fd-cream'
                            }`}
                          >
                            {preset.label}
                          </button>
                        );
                      })}
                    </div>
                    <input
                      type="text"
                      value={pledgeInsuranceDraft}
                      onChange={(e) => setPledgeInsuranceDraft(e.target.value)}
                      placeholder="e.g. Lifetime Insurance, 120 Month Insurance, 6 Month Insurance"
                      className="w-full rounded-[4px] border border-slate-300 bg-fd-cream-card px-3 py-1.5 text-sm text-fd-charcoal placeholder:text-fd-khaki-dark/70 focus:border-fd-vermilion focus:outline-none dark:border-fd-steel dark:bg-fd-carbon dark:text-fd-cream dark:placeholder:text-fd-khaki"
                    />
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <div>
                      <label className="mb-1 block font-display text-[11px] font-semibold uppercase tracking-[0.06em] text-fd-khaki-dark dark:text-fd-khaki">
                        Pledge Name (optional)
                      </label>
                      <input
                        type="text"
                        value={pledgeNameDraft}
                        onChange={(e) => setPledgeNameDraft(e.target.value)}
                        placeholder={ship.name}
                        className="w-full rounded-[4px] border border-slate-300 bg-fd-cream-card px-3 py-1.5 text-sm text-fd-charcoal placeholder:text-fd-khaki-dark/70 focus:border-fd-vermilion focus:outline-none dark:border-fd-steel dark:bg-fd-carbon dark:text-fd-cream dark:placeholder:text-fd-khaki"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block font-display text-[11px] font-semibold uppercase tracking-[0.06em] text-fd-khaki-dark dark:text-fd-khaki">
                        Melt Value (optional)
                      </label>
                      <input
                        type="text"
                        value={pledgeMeltDraft}
                        onChange={(e) => setPledgeMeltDraft(e.target.value)}
                        placeholder="e.g. $175"
                        className="w-full rounded-[4px] border border-slate-300 bg-fd-cream-card px-3 py-1.5 text-sm text-fd-charcoal placeholder:text-fd-khaki-dark/70 focus:border-fd-vermilion focus:outline-none dark:border-fd-steel dark:bg-fd-carbon dark:text-fd-cream dark:placeholder:text-fd-khaki"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block font-display text-[11px] font-semibold uppercase tracking-[0.06em] text-fd-khaki-dark dark:text-fd-khaki">
                        Pledge Date (optional)
                      </label>
                      <input
                        type="text"
                        value={pledgeDateDraft}
                        onChange={(e) => setPledgeDateDraft(e.target.value)}
                        placeholder="e.g. Nov 2024"
                        className="w-full rounded-[4px] border border-slate-300 bg-fd-cream-card px-3 py-1.5 text-sm text-fd-charcoal placeholder:text-fd-khaki-dark/70 focus:border-fd-vermilion focus:outline-none dark:border-fd-steel dark:bg-fd-carbon dark:text-fd-cream dark:placeholder:text-fd-khaki"
                      />
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={savePledge}
                        className="rounded-[4px] bg-fd-vermilion px-3.5 py-1.5 font-display text-xs font-bold uppercase tracking-[0.05em] text-fd-cream hover:bg-fd-vermilion-hover cursor-pointer"
                      >
                        Save Pledge
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingPledge(false)}
                        className="rounded-[4px] border border-slate-200 bg-fd-cream-card px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-fd-cream-subtle dark:border-fd-steel dark:bg-fd-steel dark:text-fd-cream cursor-pointer"
                      >
                        Cancel
                      </button>
                    </div>
                    {ship.rsiPledge?.inHangar && (
                      <button
                        type="button"
                        onClick={removePledge}
                        className="text-xs font-medium text-fd-vermilion hover:underline cursor-pointer"
                      >
                        Mark as In-Game (Remove Pledge)
                      </button>
                    )}
                  </div>
                </div>
              </div>
            )}
            {stockProfile?.attachedVehicles && stockProfile.attachedVehicles.length > 0 && (
              <p className="mt-2 text-xs text-slate-500 dark:text-fd-khaki">
                Includes stock comparison for attached sub-vessel:{' '}
                <span className="font-semibold text-fd-charcoal dark:text-fd-cream">
                  {stockProfile.attachedVehicles.join(', ')}
                </span>
              </p>
            )}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="rounded-[4px] border border-slate-200/80 bg-fd-cream px-4 py-3 dark:border-fd-steel dark:bg-fd-charcoal/70">
              <div className="font-display text-[11px] font-semibold uppercase tracking-[0.06em] text-fd-khaki-dark dark:text-fd-khaki">
                Replacement Fee
              </div>
              <div className="mt-1 font-mono text-base font-bold tabular-nums text-fd-charcoal dark:text-fd-cream">
                {ship.replacementFee != null ? `${ship.replacementFee.toLocaleString()} aUEC` : '—'}
              </div>
            </div>
            <div className="rounded-[4px] border border-slate-200/80 bg-fd-cream px-4 py-3 dark:border-fd-steel dark:bg-fd-charcoal/70">
              <div className="font-display text-[11px] font-semibold uppercase tracking-[0.06em] text-fd-khaki-dark dark:text-fd-khaki">
                Insured Items
              </div>
              <div className="mt-1 font-mono text-base font-bold tabular-nums text-fd-charcoal dark:text-fd-cream">
                {ship.totalItems ?? ship.items.reduce((acc, it) => acc + it.quantity, 0)}
              </div>
            </div>
            <div
              className={`rounded-[4px] border px-4 py-3 ${
                summary.liveries.length > 0
                  ? 'border-fd-olive/50 bg-fd-olive/12 dark:border-fd-olive-light/50 dark:bg-fd-olive/25'
                  : 'border-slate-200/80 bg-fd-cream dark:border-fd-steel dark:bg-fd-charcoal/70'
              }`}
            >
              <div className="flex items-center gap-1.5 font-display text-[11px] font-semibold uppercase tracking-[0.06em] text-fd-khaki-dark dark:text-fd-khaki">
                <Palette
                  className={`h-3.5 w-3.5 ${
                    summary.liveries.length > 0 ? 'text-fd-olive dark:text-fd-olive-pale' : 'text-fd-khaki'
                  }`}
                />
                Livery / Paint
              </div>
              {summary.liveries.length > 0 ? (
                <div className="mt-1 text-sm font-bold text-fd-olive dark:text-fd-cream">
                  {summary.liveries.map((l) => l.name).join(', ')}
                </div>
              ) : (
                <div className="mt-1 flex items-center justify-between gap-2">
                  <span className="text-sm font-semibold text-slate-600 dark:text-fd-cream/80">
                    Stock Paint
                  </span>
                  <button
                    onClick={() => {
                      setNewCategory('Livery');
                      setNewName('');
                      setNewQty(1);
                      setAddingItem(true);
                    }}
                    className="font-display text-xs font-bold uppercase text-fd-vermilion hover:underline cursor-pointer"
                  >
                    + Add
                  </button>
                </div>
              )}
            </div>
            <div className="rounded-[4px] border border-slate-200/80 bg-fd-cream px-4 py-3 dark:border-fd-steel dark:bg-fd-charcoal/70">
              <div className="font-display text-[11px] font-semibold uppercase tracking-[0.06em] text-fd-khaki-dark dark:text-fd-khaki">
                Wiki Baseline
              </div>
              <div className="mt-1 text-sm font-semibold text-fd-charcoal dark:text-fd-cream">
                {stockProfile ? `${stockProfile.name}` : 'Not synced'}
              </div>
            </div>
          </div>
        </div>

        {/* Notes & Screenshot Strip */}
        <div className="mt-6 flex flex-wrap items-center justify-between gap-4 border-t border-slate-200 pt-4 dark:border-fd-steel">
          {!editingNotes ? (
            <div className="flex items-center gap-3 text-sm text-slate-600 dark:text-fd-khaki">
              <span>{ship.notes || 'No notes added for this ship yet.'}</span>
              <button
                onClick={() => {
                  setNotesDraft(ship.notes || '');
                  setEditingNotes(true);
                }}
                className="font-display text-xs font-semibold uppercase tracking-[0.05em] text-fd-vermilion hover:underline cursor-pointer"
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
                className="flex-1 rounded-[4px] border border-slate-300 bg-fd-cream px-3.5 py-2 text-sm text-fd-charcoal focus:border-fd-vermilion focus:outline-none dark:border-fd-steel dark:bg-fd-steel dark:text-fd-cream"
                autoFocus
              />
              <button
                onClick={saveNotes}
                className="rounded-[4px] bg-fd-vermilion px-4 py-2 font-display text-xs font-bold uppercase tracking-[0.05em] text-fd-cream cursor-pointer"
              >
                Save
              </button>
              <button
                onClick={() => setEditingNotes(false)}
                className="rounded-[4px] border border-slate-200 px-3 py-2 text-xs text-slate-600 dark:border-fd-steel dark:text-fd-khaki cursor-pointer"
              >
                Cancel
              </button>
            </div>
          )}

          {(sanitizeScreenshotUrl(ship.screenshotUrl) ||
            sanitizeScreenshotUrl(ship.screenshotDataUrl, true)) && (
            <button
              onClick={() => setShowScreenshot((v) => !v)}
              className="inline-flex items-center gap-2 rounded-[4px] border border-slate-200 bg-fd-cream px-3.5 py-2 font-display text-xs font-semibold uppercase tracking-[0.05em] text-fd-charcoal hover:border-fd-olive dark:border-fd-steel dark:bg-fd-steel dark:text-fd-cream cursor-pointer"
            >
              <ImageIcon className="h-3.5 w-3.5" />
              {showScreenshot ? 'Hide Screenshot' : 'View Saved Screenshot'}
            </button>
          )}
        </div>

        {showScreenshot &&
          (sanitizeScreenshotUrl(ship.screenshotUrl) ||
            sanitizeScreenshotUrl(ship.screenshotDataUrl, true)) && (
            <div className="mt-5 overflow-hidden rounded-[4px] border border-slate-200 bg-fd-charcoal p-3 dark:border-fd-steel">
              <img
                src={
                  sanitizeScreenshotUrl(ship.screenshotUrl) ||
                  sanitizeScreenshotUrl(ship.screenshotDataUrl, true)
                }
                alt={`${ship.name} Loadout Estimate`}
                className="mx-auto max-h-[420px] rounded-[2px] object-contain"
              />
            </div>
          )}
      </section>

      {/* Component Tabs + Add Button */}
      <section className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-1.5">
          <TabButton active={activeTab === 'all'} onClick={() => setActiveTab('all')}>
            All Components{' '}
            <span className="ml-1 font-mono tabular-nums opacity-80">
              {summary.diffs.filter((d) => showSystemItems || d.status !== 'system').length}
            </span>
          </TabButton>
          <TabButton active={activeTab === 'upgrades'} onClick={() => setActiveTab('upgrades')}>
            Upgrades Only <span className="ml-1 font-mono tabular-nums opacity-80">{totalUpgrades}</span>
          </TabButton>
          <TabButton active={activeTab === 'stock'} onClick={() => setActiveTab('stock')}>
            Stock <span className="ml-1 font-mono tabular-nums opacity-80">{summary.stockCount}</span>
          </TabButton>
          {summary.missingStock.length > 0 && (
            <TabButton active={activeTab === 'replaced'} onClick={() => setActiveTab('replaced')}>
              Swapped-Out Stock{' '}
              <span className="ml-1 font-mono tabular-nums opacity-80">{summary.missingStock.length}</span>
            </TabButton>
          )}
        </div>

        <div className="flex items-center gap-3">
          {summary.systemCount > 0 && activeTab !== 'replaced' && (
            <label className="inline-flex items-center gap-2 text-xs text-slate-500 dark:text-fd-khaki cursor-pointer select-none">
              <input
                type="checkbox"
                checked={showSystemItems}
                onChange={(e) => setShowSystemItems(e.target.checked)}
                className="h-4 w-4 rounded-[2px] border-slate-300 accent-fd-vermilion focus:ring-fd-vermilion dark:border-fd-khaki/50 dark:bg-fd-steel"
              />
              Show fuses &amp; system items (<span className="font-mono">{summary.systemCount}</span>)
            </label>
          )}

          <button
            onClick={() => setAddingItem((v) => !v)}
            className="inline-flex items-center gap-2 rounded-[4px] bg-fd-vermilion px-4 py-2 font-display text-xs font-bold uppercase tracking-[0.06em] text-fd-cream shadow-xs transition hover:bg-fd-vermilion-hover cursor-pointer"
          >
            <Plus className="h-4 w-4" />
            Add Component
          </button>
        </div>
      </section>

      {/* Clean Spacious Add Component Card */}
      {addingItem && (
        <div className="rounded-[4px] border border-fd-vermilion/40 bg-fd-vermilion/6 p-5 shadow-xs dark:border-fd-vermilion/35 dark:bg-fd-vermilion/10">
          <div className="mb-3 flex items-center justify-between">
            <h3 className="font-display text-sm font-bold uppercase tracking-[0.05em] text-fd-charcoal dark:text-fd-cream">
              Add Component to Loadout
            </h3>
            <button
              onClick={() => setAddingItem(false)}
              className="rounded-[4px] p-1 text-fd-khaki hover:bg-fd-cream-card dark:hover:bg-fd-steel cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-12">
            <div className="sm:col-span-5">
              <label className="mb-1 block font-display text-[11px] font-semibold uppercase tracking-[0.05em] text-slate-600 dark:text-fd-khaki">
                Component Name
              </label>
              <input
                type="text"
                list="component-suggestions"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && handleAddItem()}
                placeholder="e.g. FR-76, Helix I Mining Laser"
                className="w-full rounded-[4px] border border-slate-300 bg-fd-cream-card px-3.5 py-2 text-sm text-fd-charcoal focus:border-fd-vermilion focus:outline-none dark:border-fd-steel dark:bg-fd-carbon dark:text-fd-cream"
                autoFocus
              />
            </div>
            <div className="sm:col-span-4">
              <label className="mb-1 block font-display text-[11px] font-semibold uppercase tracking-[0.05em] text-slate-600 dark:text-fd-khaki">
                Category
              </label>
              <select
                value={newCategory}
                onChange={(e) => setNewCategory(e.target.value as ComponentCategory)}
                className="w-full rounded-[4px] border border-slate-300 bg-fd-cream-card px-3.5 py-2 text-sm text-fd-charcoal focus:border-fd-vermilion focus:outline-none dark:border-fd-steel dark:bg-fd-carbon dark:text-fd-cream"
              >
                {ALL_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            </div>
            <div className="sm:col-span-1">
              <label className="mb-1 block font-display text-[11px] font-semibold uppercase tracking-[0.05em] text-slate-600 dark:text-fd-khaki">
                Qty
              </label>
              <input
                type="number"
                min={1}
                max={99}
                value={newQty}
                onChange={(e) => setNewQty(Math.max(1, parseInt(e.target.value, 10) || 1))}
                className="w-full rounded-[4px] border border-slate-300 bg-fd-cream-card px-2 py-2 text-center font-mono text-sm text-fd-charcoal focus:border-fd-vermilion focus:outline-none dark:border-fd-steel dark:bg-fd-carbon dark:text-fd-cream"
              />
            </div>
            <div className="flex items-end sm:col-span-2">
              <button
                onClick={handleAddItem}
                className="w-full rounded-[4px] bg-fd-vermilion px-4 py-2 font-display text-xs font-bold uppercase tracking-[0.06em] text-fd-cream transition hover:bg-fd-vermilion-hover cursor-pointer"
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
        <section className="overflow-hidden rounded-[6px] border border-slate-200 bg-fd-cream-card shadow-xs dark:border-fd-steel dark:bg-fd-carbon">
          <div className="border-b border-slate-200 bg-fd-cream-subtle/80 px-6 py-4 dark:border-fd-steel dark:bg-fd-charcoal/70">
            <h3 className="font-display text-sm font-bold uppercase tracking-[0.05em] text-fd-charcoal dark:text-fd-cream">
              Factory Stock Parts No Longer Installed
            </h3>
            <p className="text-xs text-slate-500 dark:text-fd-khaki">
              These default components from the Star Citizen Wiki are not in your current insured loadout.
            </p>
          </div>
          <div className="divide-y divide-slate-200/70 dark:divide-fd-steel">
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
                      <span className="font-display text-base font-semibold uppercase tracking-[0.03em] text-fd-charcoal dark:text-fd-cream">
                        {resolvedStock.normalizedName}
                      </span>
                      {stockSize != null ? (
                        <ComponentSizeBadge sizeValue={stockSize} />
                      ) : null}
                      <ComponentTypeBadge itemClass={stockClass} grade={stockGrade} />
                    </div>
                    <div className="mt-0.5 text-xs text-fd-khaki-dark dark:text-fd-khaki">
                      {sc.category}
                      {sc.sourceShip ? ` · ${sc.sourceShip}` : ''}
                    </div>
                  </div>
                  <span className="rounded-[2px] bg-fd-cream-subtle px-2.5 py-1 font-mono text-xs font-semibold tabular-nums text-slate-600 dark:bg-fd-steel dark:text-fd-khaki">
                    ×{sc.quantity} stock
                  </span>
                </div>
              );
            })}
          </div>
        </section>
      ) : (
        <section className="overflow-hidden rounded-[6px] border border-slate-200 bg-fd-cream-card shadow-xs dark:border-fd-steel dark:bg-fd-carbon">
          {visibleDiffs.length === 0 ? (
            <div className="p-12 text-center text-sm text-slate-500 dark:text-fd-khaki">
              No components in this view.
            </div>
          ) : (
            <div className="divide-y divide-slate-200/70 dark:divide-fd-steel">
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
                      className="bg-fd-vermilion/8 px-6 py-4"
                    >
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-12">
                        <input
                          type="text"
                          list="component-suggestions"
                          value={editName}
                          onChange={(e) => setEditName(e.target.value)}
                          onKeyDown={(e) => e.key === 'Enter' && saveEditItem()}
                          className="sm:col-span-5 rounded-[4px] border border-slate-300 bg-fd-cream-card px-3 py-2 text-sm text-fd-charcoal dark:border-fd-steel dark:bg-fd-steel dark:text-fd-cream"
                          autoFocus
                        />
                        <select
                          value={editCategory}
                          onChange={(e) => setEditCategory(e.target.value as ComponentCategory)}
                          className="sm:col-span-3 rounded-[4px] border border-slate-300 bg-fd-cream-card px-3 py-2 text-sm text-fd-charcoal dark:border-fd-steel dark:bg-fd-steel dark:text-fd-cream"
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
                          className="sm:col-span-1 rounded-[4px] border border-slate-300 bg-fd-cream-card px-2 py-2 text-center font-mono text-sm text-fd-charcoal dark:border-fd-steel dark:bg-fd-steel dark:text-fd-cream"
                        />
                        <div className="flex items-center justify-end gap-2 sm:col-span-3">
                          <button
                            onClick={saveEditItem}
                            className="inline-flex items-center gap-1 rounded-[4px] bg-fd-vermilion px-3.5 py-2 font-display text-xs font-bold uppercase tracking-[0.05em] text-fd-cream cursor-pointer"
                          >
                            <Check className="h-3.5 w-3.5" />
                            Save
                          </button>
                          <button
                            onClick={() => setEditingItemId(null)}
                            className="rounded-[4px] border border-slate-200 bg-fd-cream-card px-3 py-2 text-xs text-slate-600 dark:border-fd-steel dark:bg-fd-steel dark:text-fd-cream cursor-pointer"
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
                        ? 'bg-fd-olive/8 hover:bg-fd-olive/12 dark:bg-fd-olive/18 dark:hover:bg-fd-olive/24'
                        : diff.status === 'upgraded' || diff.status === 'partial'
                          ? 'bg-fd-vermilion/6 hover:bg-fd-vermilion/10 dark:bg-fd-vermilion/10 dark:hover:bg-fd-vermilion/15'
                          : diff.status === 'added'
                            ? 'bg-fd-olive/6 hover:bg-fd-olive/12 dark:bg-fd-olive/15 dark:hover:bg-fd-olive/22'
                            : 'hover:bg-fd-cream-subtle/60 dark:hover:bg-fd-steel/55'
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-display text-base font-bold uppercase tracking-[0.03em] text-fd-charcoal dark:text-fd-cream">
                          {installedInfo.normalizedName}
                        </span>
                        <span className="rounded-[2px] bg-fd-cream-subtle px-2 py-0.5 font-mono text-xs font-bold tabular-nums text-fd-charcoal dark:bg-fd-steel dark:text-fd-cream">
                          ×{diff.item.quantity}
                        </span>
                        <span className="rounded-[2px] border border-slate-200 bg-fd-cream px-2 py-0.5 font-mono text-[11px] uppercase text-slate-500 dark:border-fd-steel dark:bg-fd-charcoal dark:text-fd-khaki">
                          {diff.item.category}
                        </span>
                        <ComponentSizeBadge sizeValue={installedSize} />
                        <ComponentTypeBadge
                          itemClass={installedInfo.itemClass}
                          grade={installedInfo.grade}
                        />
                      </div>

                      {/* Helpful Stock Replacement / Source Subline */}
                      <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500 dark:text-fd-khaki">
                        {diff.item.category === 'Livery' && (
                          <span className="font-medium text-fd-olive dark:text-fd-olive-pale">
                            Non-stock paint applied (stock ships have no livery item)
                          </span>
                        )}
                        {replacedEntries.length > 0 && (
                          <span className="inline-flex flex-wrap items-center gap-1.5 font-medium text-fd-vermilion dark:text-fd-cream/90">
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
                          <span className="text-fd-khaki">Part of {diff.sourceShip}</span>
                        )}
                      </div>

                      {/* Planned Shopping List Upgrade Pill */}
                      {plannedUpgrade && (
                        <div className="mt-2 inline-flex flex-wrap items-center gap-2 rounded-[4px] border border-fd-olive/45 bg-fd-olive/12 px-3 py-1.5 text-xs font-medium text-fd-charcoal dark:border-fd-olive-light/45 dark:bg-fd-olive/25 dark:text-fd-cream">
                          <ShoppingCart className="h-3.5 w-3.5 text-fd-olive dark:text-fd-olive-pale" />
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
                            <span className="font-mono tabular-nums">
                              {plannedUpgrade.unitPrice
                                ? `(${(plannedUpgrade.unitPrice * plannedUpgrade.quantity).toLocaleString()} aUEC)`
                                : ''}
                              {plannedUpgrade.selectedShop ? ` · ${plannedUpgrade.selectedShop}` : ''}
                            </span>
                          </span>
                          <button
                            onClick={onOpenShoppingList}
                            className="font-display font-bold uppercase tracking-[0.04em] text-fd-vermilion underline cursor-pointer"
                          >
                            Manifest
                          </button>
                          <button
                            onClick={() => onRemoveShoppingPlan(plannedUpgrade.id)}
                            className="rounded-[2px] p-0.5 text-fd-khaki hover:bg-fd-olive/25 hover:text-fd-cream cursor-pointer"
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
                          className="inline-flex items-center gap-1.5 rounded-[4px] border border-slate-200 bg-fd-cream px-3 py-1.5 font-display text-xs font-semibold uppercase tracking-[0.05em] text-fd-charcoal transition hover:border-fd-vermilion hover:bg-fd-vermilion hover:text-fd-cream dark:border-fd-steel dark:bg-fd-steel dark:text-fd-cream dark:hover:border-fd-vermilion dark:hover:bg-fd-vermilion cursor-pointer"
                          title="Plan an in-game upgrade and add it to your manifest"
                        >
                          <ShoppingCart className="h-3.5 w-3.5" />
                          {plannedUpgrade ? 'Change Plan' : 'Plan Upgrade'}
                        </button>
                      )}

                      <div className="flex items-center gap-1 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition">
                        <button
                          onClick={() => startEditItem(diff.item)}
                          className="rounded-[4px] p-2 text-fd-khaki hover:bg-fd-cream-subtle hover:text-fd-charcoal dark:hover:bg-fd-steel dark:hover:text-fd-cream cursor-pointer"
                          title="Edit item"
                        >
                          <Pencil className="h-4 w-4" />
                        </button>
                        <button
                          onClick={() => removeItem(diff.item.id)}
                          className="rounded-[4px] p-2 text-fd-khaki hover:bg-fd-vermilion/10 hover:text-fd-vermilion cursor-pointer"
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

      {showShipImageLightbox && shipFullImageUrl && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-fd-charcoal/85 p-4 backdrop-blur-xs"
          onClick={() => setLightboxShipId(null)}
          role="dialog"
          aria-modal="true"
          aria-label={`${ship.name} full image`}
        >
          <div
            className="relative max-h-[90vh] max-w-5xl overflow-hidden rounded-[6px] border border-fd-steel bg-fd-carbon shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-4 border-b border-fd-steel px-4 py-2.5">
              <div className="font-display text-sm font-bold uppercase tracking-[0.05em] text-fd-cream">
                {ship.name}
                <span className="ml-2 font-sans text-xs font-normal normal-case text-fd-khaki">
                  {ship.manufacturer}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setLightboxShipId(null)}
                aria-label="Close image preview"
                className="rounded-[4px] p-1 text-fd-khaki hover:bg-fd-steel hover:text-fd-cream cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <img
              src={shipFullImageUrl}
              alt={ship.name}
              className="max-h-[82vh] w-auto max-w-full object-contain bg-fd-charcoal"
            />
          </div>
        </div>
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
      ? 'rounded-[2px] px-1.5 py-0.5 text-[11px] font-semibold leading-none'
      : 'rounded-[2px] px-2 py-0.5 text-xs font-semibold';

  return (
    <span
      className={`inline-flex items-center border border-slate-200 bg-fd-cream-subtle font-mono tabular-nums text-fd-charcoal dark:border-fd-steel dark:bg-fd-steel dark:text-fd-cream ${sizeClasses}`}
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
      ? 'border-fd-vermilion/45 bg-fd-vermilion/12 text-fd-vermilion dark:border-fd-vermilion/50 dark:bg-fd-vermilion/22 dark:text-fd-cream'
      : normalizedClass === 'stealth'
        ? 'border-purple-400/40 bg-purple-500/12 text-purple-800 dark:text-purple-200'
        : normalizedClass === 'industrial'
          ? 'border-fd-pending/45 bg-fd-pending/12 text-amber-900 dark:text-amber-200'
          : normalizedClass === 'competition'
            ? 'border-sky-400/40 bg-sky-500/12 text-sky-900 dark:text-sky-200'
            : 'border-fd-olive/40 bg-fd-olive/12 text-fd-olive dark:border-fd-olive-light/40 dark:bg-fd-olive/30 dark:text-fd-cream';

  const sizeClasses =
    size === 'xs'
      ? 'rounded-[2px] px-1.5 py-0.5 text-[11px] font-semibold leading-none'
      : 'rounded-[2px] px-2 py-0.5 text-xs font-semibold';

  return (
    <span className={`inline-flex items-center border font-mono ${sizeClasses} ${colorClasses}`}>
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
      className={`rounded-[4px] px-3.5 py-2 font-display text-xs font-semibold uppercase tracking-[0.05em] transition cursor-pointer ${
        active
          ? 'bg-fd-vermilion text-fd-cream shadow-xs'
          : 'border border-slate-200 bg-fd-cream-card text-slate-600 hover:border-fd-olive hover:text-fd-charcoal dark:border-fd-steel dark:bg-fd-carbon dark:text-fd-khaki dark:hover:border-fd-khaki/50 dark:hover:text-fd-cream'
      }`}
    >
      {children}
    </button>
  );
}

function StatusBadge({ diff }: { diff: ComponentDiff }) {
  if (diff.item.category === 'Livery') {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-[2px] border border-fd-olive/45 bg-fd-olive/15 px-2.5 py-1 font-display text-xs font-semibold uppercase tracking-[0.05em] text-fd-olive dark:bg-fd-olive/35 dark:text-fd-cream">
        <Palette className="h-3.5 w-3.5" />
        Livery
      </span>
    );
  }
  if (diff.status === 'upgraded') {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-[2px] border border-fd-vermilion/45 bg-fd-vermilion/15 px-2.5 py-1 font-display text-xs font-bold uppercase tracking-[0.05em] text-fd-vermilion dark:bg-fd-vermilion/25 dark:text-fd-cream">
        <Sparkles className="h-3.5 w-3.5 text-fd-vermilion" />
        Upgraded
      </span>
    );
  }
  if (diff.status === 'partial') {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-[2px] border border-fd-vermilion/45 bg-fd-vermilion/15 px-2.5 py-1 font-mono text-xs font-bold tabular-nums text-fd-vermilion dark:bg-fd-vermilion/25 dark:text-fd-cream">
        <Sparkles className="h-3.5 w-3.5 text-fd-vermilion" />
        {diff.stockQty} Stock · {diff.upgradedQty} Upgraded
      </span>
    );
  }
  if (diff.status === 'added') {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-[2px] border border-fd-olive/45 bg-fd-olive/15 px-2.5 py-1 font-display text-xs font-semibold uppercase tracking-[0.05em] text-fd-olive dark:bg-fd-olive/35 dark:text-fd-cream">
        <Plus className="h-3.5 w-3.5" />
        Added
      </span>
    );
  }
  if (diff.status === 'system') {
    return (
      <span className="inline-flex items-center rounded-[2px] bg-fd-cream-subtle px-2.5 py-1 font-mono text-xs uppercase text-fd-khaki dark:bg-fd-steel">
        System
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 rounded-[2px] border border-slate-200 bg-fd-cream-subtle px-2.5 py-1 font-display text-xs font-semibold uppercase tracking-[0.05em] text-slate-600 dark:border-fd-steel dark:bg-fd-steel dark:text-fd-khaki">
      <CheckCircle2 className="h-3.5 w-3.5 text-fd-olive dark:text-fd-olive-pale" />
      Stock
    </span>
  );
}
