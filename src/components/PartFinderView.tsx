import {
  ArrowRight,
  Award,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Coins,
  Cpu,
  ExternalLink,
  Filter,
  Hammer,
  Layers,
  Loader2,
  Lock,
  MapPin,
  Package,
  Search,
  ShieldCheck,
  Ship,
  Sparkles,
  Wrench,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import {
  PART_FINDER_CATEGORIES,
  PART_FINDER_CORE_CATEGORIES,
  PART_FINDER_EXTENDED_CATEGORIES,
  formatComponentType,
  isSkinVariantName,
} from '../services/componentCatalog';
import {
  evaluateFleetCompatibility,
  evaluateOtherShipsCompatibility,
  fetchPartDetail,
  fetchVehicleCompatibilityIndex,
  findShipsWithStockPart,
  getCachedVehicleCompatibilityIndex,
  type FleetCompatibilityMatch,
} from '../services/partFinderApi';
import { buildAppUrl } from '../services/router';
import { sanitizeWikiUrl } from '../services/security';
import { buildPartSlugMaps, getComponentSpecKey } from '../services/slugs';
import {
  loadPartFinderViewPrefs,
  savePartFinderViewPrefs,
  type PartSizeFilter as SizeFilter,
} from '../services/storage';
import type {
  ComponentCatalogByCategory,
  ComponentCategory,
  ComponentSpec,
  PartDetail,
  ShipStockProfile,
  TrackedShip,
  VehicleCompatibilityEntry,
} from '../types';

interface PartFinderViewProps {
  ships: TrackedShip[];
  stockCache: Record<string, ShipStockProfile>;
  componentCatalog: ComponentCatalogByCategory;
  selectedPartSlug?: string;
  onSelectPartSlug: (slug: string | undefined, replace?: boolean) => void;
  onEnsureCatalogCategories: (categories: ComponentCategory[]) => void;
  onSelectShip: (slug: string) => void;
  onEquipPartOnShip: (payload: {
    shipId: string;
    partName: string;
    category: ComponentCategory;
    quantity: number;
    replacesItemId?: string;
  }) => void;
}

const SIZE_OPTIONS: Array<{ value: SizeFilter; label: string }> = [
  { value: 'all', label: 'All Sizes' },
  { value: 0, label: 'S0' },
  { value: 1, label: 'S1' },
  { value: 2, label: 'S2' },
  { value: 3, label: 'S3' },
  { value: 4, label: 'S4' },
  { value: 5, label: 'S5' },
  { value: '6+', label: 'S6+' },
];

const QUERY_SYNONYMS: Record<string, string[]> = {
  mil: ['military'],
  ind: ['industrial'],
  civ: ['civilian'],
  comp: ['competition'],
  stl: ['stealth'],
  qd: ['quantum', 'drive'],
  qt: ['quantum', 'drive'],
  pp: ['power', 'plant'],
  shd: ['shield'],
};

function getClassBadgeColors(itemClass?: string): string {
  switch ((itemClass || '').toLowerCase()) {
    case 'military':
      return 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-500/15 dark:text-rose-300 dark:border-rose-500/30';
    case 'industrial':
      return 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/30';
    case 'stealth':
      return 'bg-violet-50 text-violet-700 border-violet-200 dark:bg-violet-500/15 dark:text-violet-300 dark:border-violet-500/30';
    case 'competition':
      return 'bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-500/15 dark:text-sky-300 dark:border-sky-500/30';
    case 'civilian':
      return 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/30';
    default:
      return 'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700';
  }
}

function getSpecKey(spec: ComponentSpec): string {
  return getComponentSpecKey(spec);
}

function matchesSizeFilter(size: number | undefined, filter: SizeFilter): boolean {
  if (filter === 'all') return true;
  if (size == null) return false;
  if (filter === '6+') return size >= 6;
  return size === filter;
}

function matchesSearchTokens(spec: ComponentSpec, tokens: string[]): boolean {
  if (tokens.length === 0) return true;
  const sizeStr = spec.size != null ? `s${spec.size} size${spec.size}` : '';
  const typeLabel = formatComponentType(spec.itemClass, spec.grade) || '';
  const haystack = [
    spec.name,
    spec.category,
    spec.itemClass || '',
    spec.grade ? `grade ${spec.grade} ${spec.grade}` : '',
    typeLabel,
    sizeStr,
    spec.manufacturer || '',
  ]
    .join(' ')
    .toLowerCase();

  return tokens.every((tok) => {
    if (haystack.includes(tok)) return true;
    const expanded = QUERY_SYNONYMS[tok];
    if (expanded) {
      return expanded.every((e) => haystack.includes(e));
    }
    return false;
  });
}

function formatGradeComparison(
  foundClass?: string,
  foundGrade?: string,
  installedClass?: string,
  installedGrade?: string,
): { label: string; tone: 'better' | 'lower' | 'same' | 'neutral' } | null {
  if (!foundGrade || !installedGrade) return null;
  const order: Record<string, number> = { A: 4, B: 3, C: 2, D: 1 };
  const fScore = order[foundGrade.toUpperCase()];
  const iScore = order[installedGrade.toUpperCase()];
  if (!fScore || !iScore) return null;

  const sameClass =
    foundClass && installedClass && foundClass.toLowerCase() === installedClass.toLowerCase();

  if (fScore > iScore) {
    return {
      label: sameClass
        ? `Higher Grade (${installedGrade} → ${foundGrade})`
        : `Higher Grade (${foundGrade} vs ${installedGrade})`,
      tone: 'better',
    };
  }
  if (fScore < iScore) {
    return {
      label: sameClass
        ? `Lower Grade (${installedGrade} → ${foundGrade})`
        : `Grade ${foundGrade} vs ${installedGrade}`,
      tone: 'lower',
    };
  }
  if (sameClass) {
    return { label: `Same Tier (${foundClass} ${foundGrade})`, tone: 'same' };
  }
  if (foundClass && installedClass) {
    return { label: `${foundClass} vs ${installedClass} (both ${foundGrade})`, tone: 'neutral' };
  }
  return null;
}

export function PartFinderView({
  ships,
  stockCache,
  componentCatalog,
  selectedPartSlug,
  onSelectPartSlug,
  onEnsureCatalogCategories,
  onSelectShip,
  onEquipPartOnShip,
}: PartFinderViewProps) {
  const [initialPrefs] = useState(() => loadPartFinderViewPrefs());
  const [searchQuery, setSearchQuery] = useState(initialPrefs.searchQuery);
  const [selectedCategory, setSelectedCategory] = useState<ComponentCategory | 'all'>(
    initialPrefs.selectedCategory,
  );
  const [selectedSize, setSelectedSize] = useState<SizeFilter>(initialPrefs.selectedSize);
  const [manualSelectedKey, setManualSelectedKey] = useState<string | null>(null);
  const [showSkinVariants, setShowSkinVariants] = useState(initialPrefs.showSkinVariants);
  const [clearedSavedSlug, setClearedSavedSlug] = useState(false);

  // Full item details ("What is it?")
  const [partDetailState, setPartDetailState] = useState<{
    key: string;
    detail: PartDetail | null;
    error: string | null;
  }>({ key: '', detail: null, error: null });
  const [shopsExpandedKey, setShopsExpandedKey] = useState<string | null>(null);
  const [stockShipsExpandedKey, setStockShipsExpandedKey] = useState<string | null>(null);
  const [failedImageUrl, setFailedImageUrl] = useState<string | null>(null);

  // Full Star Citizen ship compatibility index ("What ships will it fit in?")
  const [vehicleIndex, setVehicleIndex] = useState<VehicleCompatibilityEntry[]>(() =>
    getCachedVehicleCompatibilityIndex(),
  );
  const [vehicleIndexLoading, setVehicleIndexLoading] = useState(
    () => getCachedVehicleCompatibilityIndex().length === 0,
  );
  const [vehicleIndexError, setVehicleIndexError] = useState<string | null>(null);
  const [otherShipsFilter, setOtherShipsFilter] = useState(initialPrefs.otherShipsFilter);
  const [exactSizeOnly, setExactSizeOnly] = useState(initialPrefs.exactSizeOnly);
  const [showAllOtherShips, setShowAllOtherShips] = useState(false);

  // Inline "Equip on Ship" confirmation state
  const [equippingTarget, setEquippingTarget] = useState<{
    partKey: string;
    shipId: string;
  } | null>(null);
  const [equipQty, setEquipQty] = useState(1);
  const [equipReplacesId, setEquipReplacesId] = useState<string>('');

  // Pre-warm core component categories immediately, then extended categories
  useEffect(() => {
    onEnsureCatalogCategories(PART_FINDER_CORE_CATEGORIES);
    const timer = window.setTimeout(() => {
      onEnsureCatalogCategories(PART_FINDER_EXTENDED_CATEGORIES);
    }, 350);
    return () => window.clearTimeout(timer);
  }, [onEnsureCatalogCategories]);

  // Also ensure a specifically clicked category is loaded immediately
  useEffect(() => {
    if (selectedCategory !== 'all') {
      onEnsureCatalogCategories([selectedCategory]);
    }
  }, [selectedCategory, onEnsureCatalogCategories]);

  // Load full Star Citizen vehicle port compatibility index (cached for 7 days in localStorage)
  useEffect(() => {
    if (vehicleIndex.length > 0) return;
    let cancelled = false;
    fetchVehicleCompatibilityIndex()
      .then((list) => {
        if (!cancelled) {
          setVehicleIndex(list);
          setVehicleIndexError(null);
          setVehicleIndexLoading(false);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setVehicleIndexError(
            err instanceof Error ? err.message : 'Could not load full Star Citizen ship catalog.',
          );
          setVehicleIndexLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [vehicleIndex.length]);

  // Flatten catalog into a clean searchable list
  const allCatalogSpecs = useMemo(() => {
    const list: ComponentSpec[] = [];
    for (const cat of PART_FINDER_CATEGORIES) {
      const items = componentCatalog[cat];
      if (!Array.isArray(items)) continue;
      for (const spec of items) {
        list.push(spec);
      }
    }
    return list;
  }, [componentCatalog]);

  const coreLoadedCount = useMemo(
    () => PART_FINDER_CORE_CATEGORIES.filter((c) => (componentCatalog[c]?.length || 0) > 0).length,
    [componentCatalog],
  );
  const catalogLoading = coreLoadedCount < PART_FINDER_CORE_CATEGORIES.length;

  const queryTokens = useMemo(
    () =>
      searchQuery
        .trim()
        .toLowerCase()
        .split(/\s+/)
        .filter(Boolean),
    [searchQuery],
  );

  // Filter & rank matching parts as the user types
  const filteredParts = useMemo(() => {
    const qLower = searchQuery.trim().toLowerCase();
    const matches = allCatalogSpecs.filter((spec) => {
      if (selectedCategory !== 'all' && spec.category !== selectedCategory) return false;
      if (!matchesSizeFilter(spec.size, selectedSize)) return false;
      if (!showSkinVariants && isSkinVariantName(spec.name) && qLower.length < 4) {
        return false;
      }
      if (
        !showSkinVariants &&
        isSkinVariantName(spec.name) &&
        !spec.name.toLowerCase().includes(qLower)
      ) {
        return false;
      }
      return matchesSearchTokens(spec, queryTokens);
    });

    const coreSet = new Set<ComponentCategory>(PART_FINDER_CORE_CATEGORIES);
    const gradeOrder: Record<string, number> = { A: 0, B: 1, C: 2, D: 3 };

    matches.sort((a, b) => {
      if (qLower) {
        const an = a.name.toLowerCase();
        const bn = b.name.toLowerCase();
        const aExact = an === qLower ? 0 : an.startsWith(qLower) ? 1 : an.includes(qLower) ? 2 : 3;
        const bExact = bn === qLower ? 0 : bn.startsWith(qLower) ? 1 : bn.includes(qLower) ? 2 : 3;
        if (aExact !== bExact) return aExact - bExact;
      }
      const aSkin = isSkinVariantName(a.name) ? 1 : 0;
      const bSkin = isSkinVariantName(b.name) ? 1 : 0;
      if (aSkin !== bSkin) return aSkin - bSkin;

      const aCore = coreSet.has(a.category) ? 0 : 1;
      const bCore = coreSet.has(b.category) ? 0 : 1;
      if (aCore !== bCore) return aCore - bCore;

      const aSize = a.size ?? 99;
      const bSize = b.size ?? 99;
      if (aSize !== bSize) return aSize - bSize;

      const aGrade = a.grade ? (gradeOrder[a.grade] ?? 4) : 4;
      const bGrade = b.grade ? (gradeOrder[b.grade] ?? 4) : 4;
      if (aGrade !== bGrade) return aGrade - bGrade;

      return a.name.localeCompare(b.name);
    });

    return matches;
  }, [allCatalogSpecs, selectedCategory, selectedSize, queryTokens, searchQuery, showSkinVariants]);

  const partSlugs = useMemo(() => buildPartSlugMaps(allCatalogSpecs), [allCatalogSpecs]);

  // Determine active selected part: URL slug, explicit click, remembered slug, OR automatic selection
  const selectedPart = useMemo<ComponentSpec | null>(() => {
    if (selectedPartSlug) {
      const fromUrl = partSlugs.bySlug.get(selectedPartSlug.toLowerCase());
      if (fromUrl) return fromUrl;
    }

    if (manualSelectedKey) {
      const found = filteredParts.find((p) => getSpecKey(p) === manualSelectedKey);
      if (found) return found;
      const anyFound = allCatalogSpecs.find((p) => getSpecKey(p) === manualSelectedKey);
      if (anyFound && !searchQuery.trim() && selectedCategory === 'all' && selectedSize === 'all') {
        return anyFound;
      }
    }

    if (!clearedSavedSlug && initialPrefs.lastSelectedPartSlug) {
      const remembered = partSlugs.bySlug.get(initialPrefs.lastSelectedPartSlug.toLowerCase());
      if (
        remembered &&
        (filteredParts.some((p) => getSpecKey(p) === getSpecKey(remembered)) ||
          (!searchQuery.trim() && selectedCategory === 'all' && selectedSize === 'all'))
      ) {
        return remembered;
      }
    }

    if (filteredParts.length === 1) {
      return filteredParts[0];
    }

    const qLower = searchQuery.trim().toLowerCase();
    if (qLower.length >= 2) {
      const exactName = filteredParts.find((p) => p.name.toLowerCase() === qLower);
      if (exactName) return exactName;
    }

    return null;
  }, [
    selectedPartSlug,
    partSlugs.bySlug,
    manualSelectedKey,
    clearedSavedSlug,
    initialPrefs.lastSelectedPartSlug,
    filteredParts,
    allCatalogSpecs,
    searchQuery,
    selectedCategory,
    selectedSize,
  ]);

  const selectedPartKey = selectedPart ? getSpecKey(selectedPart) : '';
  const activePartSlug = selectedPart ? partSlugs.slugByKey.get(selectedPartKey) || null : null;

  // Persist Part Finder search, filters & last selected part
  useEffect(() => {
    const slugToSave =
      allCatalogSpecs.length > 0
        ? activePartSlug
        : selectedPartSlug || (clearedSavedSlug ? null : initialPrefs.lastSelectedPartSlug);
    savePartFinderViewPrefs({
      searchQuery,
      selectedCategory,
      selectedSize,
      showSkinVariants,
      otherShipsFilter,
      exactSizeOnly,
      lastSelectedPartSlug: slugToSave,
    });
  }, [
    searchQuery,
    selectedCategory,
    selectedSize,
    showSkinVariants,
    otherShipsFilter,
    exactSizeOnly,
    activePartSlug,
    allCatalogSpecs.length,
    selectedPartSlug,
    clearedSavedSlug,
    initialPrefs.lastSelectedPartSlug,
  ]);

  // If landing on bare /parts with a remembered part, reflect its slug in the URL cleanly (replaceState)
  useEffect(() => {
    if (!selectedPartSlug && !clearedSavedSlug && initialPrefs.lastSelectedPartSlug && activePartSlug) {
      onSelectPartSlug(activePartSlug, true);
    }
  }, [
    selectedPartSlug,
    clearedSavedSlug,
    initialPrefs.lastSelectedPartSlug,
    activePartSlug,
    onSelectPartSlug,
  ]);

  // Fetch full rich detail ("What is it?") whenever selectedPart changes
  useEffect(() => {
    if (!selectedPart) return;
    const key = getSpecKey(selectedPart);
    let cancelled = false;

    fetchPartDetail(selectedPart)
      .then((detail) => {
        if (!cancelled) {
          setPartDetailState({ key, detail, error: null });
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setPartDetailState({
            key,
            detail: null,
            error: err instanceof Error ? err.message : 'Could not load part details.',
          });
        }
      });

    return () => {
      cancelled = true;
    };
  }, [selectedPart]);

  const shopsExpanded = Boolean(selectedPartKey && shopsExpandedKey === selectedPartKey);
  const stockShipsExpanded = Boolean(selectedPartKey && stockShipsExpandedKey === selectedPartKey);
  const equippingShipId =
    selectedPartKey && equippingTarget?.partKey === selectedPartKey
      ? equippingTarget.shipId
      : null;

  const activeDetail: PartDetail | null =
    selectedPart && partDetailState.key === selectedPartKey ? partDetailState.detail : null;
  const detailLoading = Boolean(selectedPart && partDetailState.key !== selectedPartKey);

  // Target used for compatibility checks: either the selected part, OR generic Type + Size preview when browsing!
  const compatTarget = useMemo(() => {
    if (selectedPart) {
      return {
        uuid: activeDetail?.uuid ?? selectedPart.uuid,
        name: activeDetail?.name || selectedPart.name,
        category: activeDetail?.category || selectedPart.category,
        size: activeDetail?.size ?? selectedPart.size,
        grade: activeDetail?.grade ?? selectedPart.grade,
        itemClass: activeDetail?.itemClass ?? selectedPart.itemClass,
        isGenericSlotPreview: false,
      };
    }
    if (selectedCategory !== 'all' && typeof selectedSize === 'number') {
      return {
        uuid: undefined,
        name: `Any S${selectedSize} ${selectedCategory}`,
        category: selectedCategory,
        size: selectedSize,
        grade: undefined,
        itemClass: undefined,
        isGenericSlotPreview: true,
      };
    }
    return null;
  }, [selectedPart, activeDetail, selectedCategory, selectedSize]);

  // Ships across the entire game that come stock with this exact part
  const stockOnShips = useMemo(() => {
    if (!selectedPart || vehicleIndex.length === 0) return [];
    return findShipsWithStockPart(
      {
        uuid: activeDetail?.uuid ?? selectedPart.uuid,
        name: activeDetail?.name || selectedPart.name,
        category: activeDetail?.category || selectedPart.category,
        size: activeDetail?.size ?? selectedPart.size,
      },
      ships,
      vehicleIndex,
    );
  }, [selectedPart, activeDetail, ships, vehicleIndex]);

  const ownedStockShipCount = useMemo(
    () => stockOnShips.filter((m) => Boolean(m.ownedShip)).length,
    [stockOnShips],
  );
  const STOCK_SHIPS_PREVIEW_LIMIT = 8;

  // 1. Evaluate compatibility with YOUR FLEET (shown at the top!)
  const fleetMatches = useMemo(() => {
    if (!compatTarget) return [];
    return evaluateFleetCompatibility(
      compatTarget,
      ships,
      stockCache,
      componentCatalog,
      vehicleIndex,
    );
  }, [compatTarget, ships, stockCache, componentCatalog, vehicleIndex]);

  // 2. Evaluate compatibility with ALL OTHER STAR CITIZEN SHIPS
  const otherShipMatches = useMemo(() => {
    if (!compatTarget || vehicleIndex.length === 0) return [];
    return evaluateOtherShipsCompatibility(compatTarget, ships, vehicleIndex);
  }, [compatTarget, ships, vehicleIndex]);

  const hasLargerHardpointOptions = useMemo(
    () => otherShipMatches.some((m) => !m.isExactFit) || fleetMatches.some((m) => !m.isExactFit),
    [otherShipMatches, fleetMatches],
  );

  const visibleFleetMatches = useMemo(() => {
    if (!exactSizeOnly || !hasLargerHardpointOptions) return fleetMatches;
    const exactOnly = fleetMatches.filter((m) => m.isExactFit);
    return exactOnly.length > 0 ? exactOnly : fleetMatches;
  }, [fleetMatches, exactSizeOnly, hasLargerHardpointOptions]);

  const filteredOtherShips = useMemo(() => {
    const q = otherShipsFilter.trim().toLowerCase();
    return otherShipMatches.filter((m) => {
      if (exactSizeOnly && hasLargerHardpointOptions && !m.isExactFit) return false;
      if (!q) return true;
      return (
        m.vehicle.displayName.toLowerCase().includes(q) ||
        m.vehicle.manufacturer.toLowerCase().includes(q) ||
        m.vehicle.role.toLowerCase().includes(q) ||
        m.stockItems.some((st) => st.name.toLowerCase().includes(q))
      );
    });
  }, [otherShipMatches, otherShipsFilter, exactSizeOnly, hasLargerHardpointOptions]);

  const visibleOtherShips = showAllOtherShips
    ? filteredOtherShips
    : filteredOtherShips.slice(0, 24);

  const startEquipFlow = (match: FleetCompatibilityMatch) => {
    setEquippingTarget({ partKey: selectedPartKey, shipId: match.ship.id });
    setEquipQty(1);
    const replaceable = match.installedItems.find((it) => !it.isSameAsTarget);
    setEquipReplacesId(replaceable?.item.id || match.installedItems[0]?.item.id || '');
  };

  const confirmEquip = (match: FleetCompatibilityMatch) => {
    if (!selectedPart) return;
    onEquipPartOnShip({
      shipId: match.ship.id,
      partName: activeDetail?.name || selectedPart.name,
      category: activeDetail?.category || selectedPart.category,
      quantity: Math.max(1, Math.min(match.slotCount, equipQty)),
      replacesItemId: equipReplacesId || undefined,
    });
    setEquippingTarget(null);
  };

  const clearSelectionForFilterEdit = () => {
    setManualSelectedKey(null);
    setClearedSavedSlug(true);
    if (selectedPartSlug) {
      onSelectPartSlug(undefined, true);
    }
  };

  const resetFilters = () => {
    setSearchQuery('');
    setSelectedCategory('all');
    setSelectedSize('all');
    setManualSelectedKey(null);
    setClearedSavedSlug(true);
    setOtherShipsFilter('');
    if (selectedPartSlug) {
      onSelectPartSlug(undefined, false);
    }
  };

  const displayName = activeDetail?.name || selectedPart?.name || '';
  const displayCategory = activeDetail?.category || selectedPart?.category;
  const displaySize = activeDetail?.size ?? selectedPart?.size;
  const displayClass = activeDetail?.itemClass ?? selectedPart?.itemClass;
  const displayGrade = activeDetail?.grade ?? selectedPart?.grade;
  const displayTypeLabel = formatComponentType(displayClass, displayGrade);
  const displayManufacturer = activeDetail?.manufacturer ?? selectedPart?.manufacturer;
  const displayImage =
    activeDetail?.imageUrl && activeDetail.imageUrl !== failedImageUrl
      ? activeDetail.imageUrl
      : undefined;

  return (
    <div className="space-y-6">
      {/* Top Search & Filter Card */}
      <section className="relative overflow-hidden rounded-[6px] border border-slate-200 bg-fd-cream-card p-5 shadow-xs sm:p-6 dark:border-fd-steel dark:bg-fd-carbon">
        <div className="absolute inset-x-0 top-0 flex h-[2px]">
          <div className="w-24 bg-fd-vermilion" />
          <div className="w-16 bg-fd-olive" />
        </div>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="inline-flex items-center gap-2 font-display text-xs font-bold uppercase tracking-[0.08em] text-fd-vermilion">
              <Cpu className="h-4 w-4" />
              <span>Loot &amp; Salvage Part Scanner</span>
            </div>
            <h1 className="mt-1 font-display text-2xl font-bold uppercase tracking-[0.04em] text-fd-charcoal dark:text-fd-cream">
              Found a part in the wild?
            </h1>
            <p className="mt-1 text-sm text-slate-500 dark:text-fd-khaki">
              Search by name or filter by type &amp; size to see what it is, which ships in{' '}
              <strong className="font-semibold text-fd-charcoal dark:text-fd-cream">
                your fleet
              </strong>{' '}
              it fits, and what you currently have installed.
            </p>
          </div>

          {(searchQuery || selectedCategory !== 'all' || selectedSize !== 'all' || selectedPart) && (
            <button
              type="button"
              onClick={resetFilters}
              className="inline-flex items-center gap-1.5 rounded-[4px] border border-slate-200 bg-fd-cream px-3 py-1.5 font-display text-xs font-semibold uppercase tracking-[0.05em] text-fd-charcoal transition hover:border-fd-vermilion hover:text-fd-vermilion dark:border-fd-steel dark:bg-fd-steel dark:text-fd-cream cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
              Reset Filters
            </button>
          )}
        </div>

        {/* Instant Search Input */}
        <div className="mt-5 relative">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-fd-khaki" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => {
              setSearchQuery(e.target.value);
              clearSelectionForFilterEdit();
            }}
            placeholder="Type part name, size, or class (e.g. Mercury, s3 mil cooler, FR-76, XL-1, JS-400)..."
            className="w-full rounded-[4px] border border-slate-200 bg-fd-cream py-3 pl-10 pr-11 text-sm text-fd-charcoal placeholder:text-fd-khaki-dark/70 transition focus:border-fd-vermilion focus:bg-fd-cream-card focus:outline-none focus:ring-2 focus:ring-fd-vermilion/20 dark:border-fd-steel dark:bg-fd-charcoal/80 dark:text-fd-cream dark:placeholder:text-fd-khaki dark:focus:border-fd-vermilion dark:focus:bg-fd-charcoal"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => {
                setSearchQuery('');
                clearSelectionForFilterEdit();
              }}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-[3px] p-1.5 text-fd-khaki hover:bg-fd-cream-subtle hover:text-fd-charcoal dark:hover:bg-fd-steel dark:hover:text-fd-cream cursor-pointer"
              aria-label="Clear search"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>

        {/* Type Filter Pills */}
        <div className="mt-4 space-y-2.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="mr-1 inline-flex items-center gap-1 font-display text-[11px] font-bold uppercase tracking-[0.07em] text-fd-khaki-dark dark:text-fd-khaki">
              <Filter className="h-3.5 w-3.5" />
              Type:
            </span>
            <FilterChip
              active={selectedCategory === 'all'}
              onClick={() => {
                setSelectedCategory('all');
                clearSelectionForFilterEdit();
              }}
            >
              All Types
            </FilterChip>
            {PART_FINDER_CATEGORIES.map((cat) => (
              <FilterChip
                key={cat}
                active={selectedCategory === cat}
                onClick={() => {
                  setSelectedCategory(cat);
                  clearSelectionForFilterEdit();
                }}
              >
                {cat}
              </FilterChip>
            ))}
          </div>

          {/* Size Filter Pills (0, 1, 2, 3, 4, 5, 6+) */}
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="mr-1 font-display text-[11px] font-bold uppercase tracking-[0.07em] text-fd-khaki-dark dark:text-fd-khaki">
              Size:
            </span>
            {SIZE_OPTIONS.map((opt) => (
              <FilterChip
                key={String(opt.value)}
                active={selectedSize === opt.value}
                onClick={() => {
                  setSelectedSize(opt.value);
                  clearSelectionForFilterEdit();
                }}
              >
                {opt.label}
              </FilterChip>
            ))}
          </div>
        </div>
      </section>

      {/* Main Split Workspace: Matching Parts (Left) + Part Info & Ship Compatibility (Right) */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-start">
        {/* Left Column: Live-Filtered Parts List */}
        <aside className="lg:col-span-4 rounded-[6px] border border-slate-200 bg-fd-cream-card shadow-xs overflow-hidden dark:border-fd-steel dark:bg-fd-carbon">
          <div className="flex items-center justify-between gap-2 border-b border-slate-200 bg-fd-cream-subtle/80 px-4 py-3 dark:border-fd-steel dark:bg-fd-charcoal/70">
            <div className="font-display text-xs font-bold uppercase tracking-[0.07em] text-fd-charcoal dark:text-fd-cream">
              Matching Parts
              <span className="ml-2 rounded-[2px] bg-fd-olive/15 px-2 py-0.5 font-mono text-xs font-semibold tabular-nums text-fd-olive dark:bg-fd-olive/35 dark:text-fd-cream">
                {filteredParts.length}
              </span>
            </div>
            {catalogLoading && (
              <span className="inline-flex items-center gap-1.5 font-mono text-xs text-fd-vermilion">
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                Loading…
              </span>
            )}
          </div>

          {filteredParts.length === 0 ? (
            <div className="p-8 text-center">
              {catalogLoading ? (
                <div className="flex flex-col items-center gap-2 text-slate-500 dark:text-fd-khaki">
                  <Loader2 className="h-6 w-6 animate-spin text-fd-vermilion" />
                  <span className="text-sm">Loading Star Citizen component catalog…</span>
                </div>
              ) : (
                <>
                  <p className="text-sm font-medium text-slate-600 dark:text-fd-cream/85">
                    No matching components found.
                  </p>
                  <p className="mt-1 text-xs text-fd-khaki">
                    Try broadening your search or clearing the type/size filter.
                  </p>
                </>
              )}
            </div>
          ) : (
            <div className="max-h-[420px] lg:max-h-[72vh] overflow-y-auto divide-y divide-slate-200/70 dark:divide-fd-steel">
              {filteredParts.slice(0, 120).map((spec) => {
                const key = getSpecKey(spec);
                const slug = partSlugs.slugByKey.get(key);
                const isSelected = selectedPartKey === key;
                const typeLabel = formatComponentType(spec.itemClass, spec.grade);

                return (
                  <a
                    key={key}
                    href={buildAppUrl({ page: 'parts', ...(slug ? { partSlug: slug } : {}) })}
                    onClick={(e) => {
                      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0)
                        return;
                      e.preventDefault();
                      setManualSelectedKey(key);
                      setClearedSavedSlug(false);
                      setShowAllOtherShips(false);
                      if (slug) {
                        onSelectPartSlug(slug, false);
                      }
                    }}
                    className={`block w-full px-4 py-3 text-left transition cursor-pointer ${
                      isSelected
                        ? 'bg-fd-vermilion/10 border-l-4 border-l-fd-vermilion dark:bg-fd-vermilion/16'
                        : 'hover:bg-fd-cream-subtle/60 border-l-4 border-l-transparent dark:hover:bg-fd-steel/60'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span
                        className={`font-display text-sm font-bold uppercase tracking-[0.03em] leading-snug ${
                          isSelected
                            ? 'text-fd-vermilion dark:text-fd-cream'
                            : 'text-fd-charcoal dark:text-fd-cream'
                        }`}
                      >
                        {spec.name}
                      </span>
                      {spec.size != null && (
                        <span className="shrink-0 rounded-[2px] bg-fd-cream-subtle px-1.5 py-0.5 font-mono text-xs font-bold tabular-nums text-fd-charcoal dark:bg-fd-steel dark:text-fd-cream">
                          S{spec.size}
                        </span>
                      )}
                    </div>

                    <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                      <span className="text-xs font-medium text-fd-khaki-dark dark:text-fd-khaki">
                        {spec.category}
                      </span>
                      {typeLabel && (
                        <span
                          className={`rounded-[2px] border px-1.5 py-0.5 font-mono text-[11px] font-semibold ${getClassBadgeColors(
                            spec.itemClass,
                          )}`}
                        >
                          {typeLabel}
                        </span>
                      )}
                    </div>
                  </a>
                );
              })}

              {filteredParts.length > 120 && (
                <div className="px-4 py-3 text-center font-mono text-xs text-fd-khaki">
                  Showing first 120 of {filteredParts.length} parts — type to narrow results.
                </div>
              )}
            </div>
          )}

          <div className="flex items-center justify-between border-t border-slate-200 bg-fd-cream-subtle/60 px-4 py-2.5 text-xs text-slate-600 dark:border-fd-steel dark:bg-fd-charcoal/50 dark:text-fd-khaki">
            <label className="inline-flex items-center gap-2 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={showSkinVariants}
                onChange={(e) => setShowSkinVariants(e.target.checked)}
                className="rounded-[2px] border-slate-300 accent-fd-vermilion focus:ring-fd-vermilion dark:border-fd-khaki/50 dark:bg-fd-steel"
              />
              <span>Include cosmetic/skin variants</span>
            </label>
          </div>
        </aside>

        {/* Right Column: Question 1 (What is it?) + Question 2 (What ships will it fit in?) */}
        <div className="lg:col-span-8 space-y-6">
          {!compatTarget ? (
            <div className="rounded-[6px] border border-dashed border-slate-300 bg-fd-cream-card p-10 text-center dark:border-fd-steel dark:bg-fd-carbon">
              <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-[4px] border border-fd-vermilion/30 bg-fd-vermilion/10 text-fd-vermilion">
                <Package className="h-7 w-7" />
              </div>
              <h2 className="font-display text-xl font-bold uppercase tracking-[0.05em] text-fd-charcoal dark:text-fd-cream">
                Select or Search a Component
              </h2>
              <p className="mx-auto mt-2 max-w-md text-sm text-slate-500 dark:text-fd-khaki">
                Type a component name like <strong>Mercury</strong>, <strong>FR-76</strong>, or{' '}
                <strong>XL-1</strong> — or pick a <strong>Type</strong> and <strong>Size</strong>{' '}
                above to see what it is and which ships in your fleet can fit it.
              </p>

              {/* Quick example chips */}
              <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
                <span className="font-display text-xs font-semibold uppercase tracking-[0.05em] text-fd-khaki">
                  Try:
                </span>
                {['Mercury', 'FR-76', 'JS-400', 'XL-1', 'Snowblind', 'CF-337'].map((example) => (
                  <button
                    key={example}
                    type="button"
                    onClick={() => {
                      setSelectedCategory('all');
                      setSelectedSize('all');
                      setSearchQuery(example);
                      setManualSelectedKey(null);
                    }}
                    className="rounded-[4px] border border-slate-200 bg-fd-cream px-3 py-1.5 font-mono text-xs font-semibold text-fd-charcoal transition hover:border-fd-vermilion hover:bg-fd-vermilion hover:text-fd-cream dark:border-fd-steel dark:bg-fd-steel dark:text-fd-cream dark:hover:border-fd-vermilion dark:hover:bg-fd-vermilion cursor-pointer"
                  >
                    {example}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <>
              {/* QUESTION 1: WHAT IS IT? */}
              {selectedPart ? (
                <section className="overflow-hidden rounded-[6px] border border-slate-200 bg-fd-cream-card shadow-xs dark:border-fd-steel dark:bg-fd-carbon">
                  <div className="p-5 sm:p-6">
                    <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                      <div className="flex items-start gap-4 min-w-0">
                        {sanitizeWikiUrl(displayImage) ? (
                          <img
                            src={sanitizeWikiUrl(displayImage)}
                            alt={displayName}
                            onError={() => setFailedImageUrl(displayImage ?? null)}
                            className="h-16 w-16 shrink-0 rounded-[4px] border border-slate-200 bg-fd-charcoal object-contain p-1.5 dark:border-fd-steel"
                          />
                        ) : (
                          <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-[4px] border border-fd-vermilion/35 bg-fd-charcoal text-fd-vermilion">
                            <Cpu className="h-7 w-7" />
                          </div>
                        )}

                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <h2 className="font-display text-2xl font-bold uppercase tracking-[0.04em] text-fd-charcoal dark:text-fd-cream">
                              {displayName}
                            </h2>
                            {displaySize != null && (
                              <span className="rounded-[2px] bg-fd-vermilion px-2 py-0.5 font-mono text-xs font-bold tabular-nums text-fd-cream">
                                S{displaySize}
                              </span>
                            )}
                            {displayTypeLabel && (
                              <span
                                className={`rounded-[2px] border px-2 py-0.5 font-mono text-xs font-bold ${getClassBadgeColors(
                                  displayClass,
                                )}`}
                              >
                                {displayTypeLabel}
                              </span>
                            )}
                            {displayCategory && (
                              <span className="rounded-[2px] border border-slate-200 bg-fd-cream px-2 py-0.5 font-mono text-xs uppercase text-slate-600 dark:border-fd-steel dark:bg-fd-steel dark:text-fd-khaki">
                                {displayCategory}
                              </span>
                            )}
                          </div>

                          <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-slate-500 dark:text-fd-khaki">
                            {displayManufacturer && <span>{displayManufacturer}</span>}
                            {activeDetail?.isCraftable && (
                              <span className="inline-flex items-center gap-1 rounded-[2px] bg-fd-olive/15 px-2 py-0.5 font-mono text-xs font-semibold text-fd-olive dark:bg-fd-olive/35 dark:text-fd-cream">
                                <Hammer className="h-3 w-3" />
                                Craftable
                              </span>
                            )}
                            {activeDetail?.isLootable && (
                              <span className="inline-flex items-center gap-1 rounded-[2px] bg-fd-vermilion/12 px-2 py-0.5 font-mono text-xs font-semibold text-fd-vermilion dark:text-fd-cream">
                                <Sparkles className="h-3 w-3 text-fd-vermilion" />
                                Lootable
                              </span>
                            )}
                          </div>
                        </div>
                      </div>

                      {/* Price / Acquisition Summary */}
                      <div className="shrink-0 sm:text-right">
                        {detailLoading ? (
                          <div className="inline-flex items-center gap-2 font-mono text-xs text-fd-khaki">
                            <Loader2 className="h-4 w-4 animate-spin text-fd-vermilion" />
                            Fetching specs…
                          </div>
                        ) : activeDetail?.lowestPrice ? (
                          <div>
                            <div className="inline-flex items-center gap-1.5 font-mono text-lg font-bold tabular-nums text-fd-olive dark:text-fd-cream">
                              <Coins className="h-4 w-4 text-fd-olive dark:text-fd-olive-pale" />
                              {activeDetail.lowestPrice.toLocaleString()} aUEC
                            </div>
                            <div className="font-mono text-xs tabular-nums text-slate-500 dark:text-fd-khaki">
                              Sold at {activeDetail.shops.length}{' '}
                              {activeDetail.shops.length === 1 ? 'shop' : 'shops'}
                            </div>
                          </div>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 rounded-[2px] border border-fd-pending/40 bg-fd-pending/12 px-3 py-1 font-display text-xs font-semibold uppercase tracking-[0.04em] text-fd-pending">
                            <Sparkles className="h-3.5 w-3.5" />
                            Loot / Salvage Only
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Lore / Description */}
                    {activeDetail?.description && (
                      <p className="mt-4 text-sm leading-relaxed text-slate-600 dark:text-fd-cream/85">
                        {activeDetail.description}
                      </p>
                    )}

                    {/* Key Performance Stats */}
                    {activeDetail && activeDetail.stats.length > 0 && (
                      <div className="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                        {activeDetail.stats.map((st) => (
                          <div
                            key={st.label}
                            className="rounded-[4px] border border-slate-200/80 bg-fd-cream px-3.5 py-2.5 dark:border-fd-steel dark:bg-fd-charcoal/70"
                          >
                            <div className="font-display text-[11px] font-semibold uppercase tracking-[0.06em] text-fd-khaki-dark dark:text-fd-khaki">
                              {st.label}
                            </div>
                            <div className="mt-0.5 font-mono text-sm font-bold tabular-nums text-fd-charcoal dark:text-fd-cream">
                              {st.value}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}

                    {/* Stock on Ships in the Game */}
                    {vehicleIndexLoading ? (
                      <div className="mt-4 flex items-center gap-2 rounded-[4px] border border-slate-200 bg-fd-cream px-3.5 py-2.5 text-xs text-slate-500 dark:border-fd-steel dark:bg-fd-charcoal/60 dark:text-fd-khaki">
                        <Loader2 className="h-3.5 w-3.5 animate-spin text-fd-vermilion" />
                        <span>Checking if this part is stock on any ship…</span>
                      </div>
                    ) : vehicleIndexError && vehicleIndex.length === 0 ? (
                      <div className="mt-4 flex items-center gap-2 rounded-[4px] border border-slate-200 bg-fd-cream px-3.5 py-2.5 text-xs text-slate-500 dark:border-fd-steel dark:bg-fd-charcoal/60 dark:text-fd-khaki">
                        <Ship className="h-3.5 w-3.5 shrink-0 text-fd-khaki" />
                        <span>Could not check stock ships (ship catalog unavailable).</span>
                      </div>
                    ) : stockOnShips.length === 0 ? (
                      <div className="mt-4 flex items-center gap-2 rounded-[4px] border border-slate-200 bg-fd-cream px-3.5 py-2.5 text-xs text-slate-500 dark:border-fd-steel dark:bg-fd-charcoal/60 dark:text-fd-khaki">
                        <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-fd-khaki" />
                        <span>Not stock on any ship in the game</span>
                      </div>
                    ) : (
                      <div className="mt-4 rounded-[4px] border border-fd-olive/40 bg-fd-olive/10 px-3.5 py-3 dark:border-fd-olive-light/40 dark:bg-fd-olive/20">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <ShieldCheck className="h-4 w-4 shrink-0 text-fd-olive dark:text-fd-olive-pale" />
                            <span className="font-display text-xs font-bold uppercase tracking-[0.05em] text-fd-charcoal dark:text-fd-cream">
                              Stock on <span className="font-mono tabular-nums">{stockOnShips.length}</span>{' '}
                              {stockOnShips.length === 1 ? 'ship' : 'ships'}
                            </span>
                            {ownedStockShipCount > 0 && (
                              <span className="rounded-[2px] bg-fd-vermilion px-2 py-0.5 font-mono text-[11px] font-bold tabular-nums text-fd-cream">
                                {ownedStockShipCount} in your fleet
                              </span>
                            )}
                          </div>

                          {stockOnShips.length > STOCK_SHIPS_PREVIEW_LIMIT && (
                            <button
                              type="button"
                              onClick={() =>
                                setStockShipsExpandedKey((prev) =>
                                  prev === selectedPartKey ? null : selectedPartKey,
                                )
                              }
                              className="inline-flex items-center gap-1 font-display text-xs font-semibold uppercase tracking-[0.04em] text-fd-olive hover:text-fd-vermilion dark:text-fd-cream cursor-pointer"
                            >
                              <span>
                                {stockShipsExpanded
                                  ? 'Show fewer'
                                  : `Show all ${stockOnShips.length}`}
                              </span>
                              {stockShipsExpanded ? (
                                <ChevronUp className="h-3.5 w-3.5" />
                              ) : (
                                <ChevronDown className="h-3.5 w-3.5" />
                              )}
                            </button>
                          )}
                        </div>

                        <div className="mt-2.5 flex flex-wrap gap-1.5">
                          {(stockShipsExpanded
                            ? stockOnShips
                            : stockOnShips.slice(0, STOCK_SHIPS_PREVIEW_LIMIT)
                          ).map((m) => {
                            const chipContent = (
                              <>
                                {m.ownedShip && (
                                  <span
                                    className="h-1.5 w-1.5 shrink-0 rounded-full bg-fd-vermilion"
                                    title="In your fleet"
                                  />
                                )}
                                <span className="font-semibold">{m.vehicle.displayName}</span>
                                <span
                                  className={`rounded-[2px] px-1.5 py-0.5 font-mono text-[11px] leading-none font-bold tabular-nums ${
                                    m.ownedShip
                                      ? 'bg-fd-vermilion/20 text-fd-vermilion dark:text-fd-cream'
                                      : 'bg-fd-cream-subtle text-slate-700 dark:bg-fd-steel dark:text-fd-cream'
                                  }`}
                                >
                                  {m.quantity}×
                                </span>
                                {m.locked && (
                                  <span
                                    title="Locked / non-editable stock mount"
                                    className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-fd-khaki"
                                  >
                                    <Lock className="h-2.5 w-2.5" />
                                    Bespoke
                                  </span>
                                )}
                              </>
                            );

                            if (m.ownedShip) {
                              const ownedSlug = m.ownedShip.slug;
                              const ownedUrl = buildAppUrl({ page: 'ship', slug: ownedSlug });
                              return (
                                <a
                                  key={m.vehicle.uuid}
                                  href={ownedUrl}
                                  onClick={(e) => {
                                    if (
                                      e.metaKey ||
                                      e.ctrlKey ||
                                      e.shiftKey ||
                                      e.altKey ||
                                      e.button !== 0
                                    ) {
                                      return;
                                    }
                                    e.preventDefault();
                                    onSelectShip(ownedSlug);
                                  }}
                                  title={`${m.vehicle.displayName} (In your fleet — click to view)`}
                                  className="inline-flex items-center gap-1.5 rounded-[3px] border border-fd-vermilion/50 bg-fd-vermilion/10 px-2.5 py-1 text-xs text-fd-charcoal transition hover:bg-fd-vermilion/20 dark:bg-fd-vermilion/20 dark:text-fd-cream"
                                >
                                  {chipContent}
                                </a>
                              );
                            }

                            return (
                              <span
                                key={m.vehicle.uuid}
                                title={`${m.vehicle.displayName} · ${m.vehicle.role} (${m.vehicle.manufacturer})`}
                                className="inline-flex items-center gap-1.5 rounded-[3px] border border-slate-200 bg-fd-cream-card px-2.5 py-1 text-xs text-fd-charcoal dark:border-fd-steel dark:bg-fd-charcoal dark:text-fd-cream"
                              >
                                {chipContent}
                              </span>
                            );
                          })}

                          {!stockShipsExpanded &&
                            stockOnShips.length > STOCK_SHIPS_PREVIEW_LIMIT && (
                              <button
                                type="button"
                                onClick={() => setStockShipsExpandedKey(selectedPartKey)}
                                className="inline-flex items-center rounded-[3px] border border-fd-olive/40 bg-fd-olive/15 px-2.5 py-1 font-mono text-xs font-semibold text-fd-olive transition hover:bg-fd-olive hover:text-fd-cream dark:text-fd-cream cursor-pointer"
                              >
                                +{stockOnShips.length - STOCK_SHIPS_PREVIEW_LIMIT} more
                              </button>
                            )}
                        </div>
                      </div>
                    )}

                    {/* Shop Locations + Wiki Link Footer */}
                    {activeDetail && (activeDetail.shops.length > 0 || activeDetail.webUrl) && (
                      <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-3.5 dark:border-fd-steel">
                        {activeDetail.shops.length > 0 ? (
                          <button
                            type="button"
                            onClick={() =>
                              setShopsExpandedKey((prev) =>
                                prev === selectedPartKey ? null : selectedPartKey,
                              )
                            }
                            className="inline-flex items-center gap-1.5 font-display text-xs font-semibold uppercase tracking-[0.05em] text-fd-charcoal hover:text-fd-vermilion dark:text-fd-cream dark:hover:text-fd-vermilion-hover cursor-pointer"
                          >
                            <MapPin className="h-3.5 w-3.5 text-fd-vermilion" />
                            <span>
                              {shopsExpanded ? 'Hide' : 'View'} {activeDetail.shops.length} shop{' '}
                              {activeDetail.shops.length === 1 ? 'location' : 'locations'}
                            </span>
                            {shopsExpanded ? (
                              <ChevronUp className="h-3.5 w-3.5" />
                            ) : (
                              <ChevronDown className="h-3.5 w-3.5" />
                            )}
                          </button>
                        ) : (
                          <span className="text-xs text-fd-khaki">
                            Found via looting, salvaging ships, or crafting
                          </span>
                        )}

                        {sanitizeWikiUrl(activeDetail.webUrl) && (
                          <a
                            href={sanitizeWikiUrl(activeDetail.webUrl)}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 font-display text-xs font-semibold uppercase tracking-[0.05em] text-fd-khaki-dark hover:text-fd-vermilion dark:text-fd-khaki dark:hover:text-fd-cream"
                          >
                            <span>Star Citizen Wiki</span>
                            <ExternalLink className="h-3.5 w-3.5" />
                          </a>
                        )}
                      </div>
                    )}

                    {shopsExpanded && activeDetail && activeDetail.shops.length > 0 && (
                      <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
                        {activeDetail.shops.slice(0, 12).map((shop, idx) => (
                          <div
                            key={`${shop.terminalName}-${idx}`}
                            className="flex items-center justify-between gap-2 rounded-[4px] border border-slate-200 bg-fd-cream px-3 py-2 text-xs dark:border-fd-steel dark:bg-fd-charcoal/70"
                          >
                            <span className="truncate font-medium text-fd-charcoal dark:text-fd-cream">
                              {shop.terminalName}
                              {shop.starSystem ? (
                                <span className="text-fd-khaki"> ({shop.starSystem})</span>
                              ) : null}
                            </span>
                            <span className="shrink-0 font-mono font-bold tabular-nums text-fd-olive dark:text-fd-cream">
                              {shop.priceBuy.toLocaleString()} aUEC
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </section>
              ) : (
                <section className="rounded-[4px] border border-fd-vermilion/40 border-l-4 border-l-fd-vermilion bg-fd-vermilion/8 px-5 py-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-sm font-semibold text-fd-charcoal dark:text-fd-cream">
                      Showing ships compatible with{' '}
                      <span className="font-display font-bold uppercase">
                        Size {compatTarget.size} {compatTarget.category}
                      </span>
                    </div>
                    <span className="text-xs text-slate-600 dark:text-fd-khaki">
                      Pick a specific part on the left for full specs &amp; grade comparison
                    </span>
                  </div>
                </section>
              )}

              {/* QUESTION 2A: YOUR FLEET SHIPS (AT THE TOP!) */}
              <section className="overflow-hidden rounded-[6px] border border-fd-vermilion/55 bg-fd-cream-card shadow-xs dark:border-fd-vermilion/50 dark:bg-fd-carbon">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-fd-vermilion/30 bg-fd-vermilion/10 px-5 py-3.5 dark:bg-fd-vermilion/15">
                  <div className="flex items-center gap-2.5">
                    <div className="flex h-9 w-9 items-center justify-center rounded-[4px] bg-fd-vermilion text-fd-cream">
                      <Layers className="h-4 w-4" />
                    </div>
                    <div>
                      <h3 className="font-display text-sm font-bold uppercase tracking-[0.06em] text-fd-charcoal dark:text-fd-cream">
                        Your Fleet — Compatible Ships
                      </h3>
                      <p className="text-xs text-slate-600 dark:text-fd-cream/80">
                        Ships in your hangar that fit{' '}
                        {compatTarget.size != null ? `Size ${compatTarget.size} ` : ''}
                        {compatTarget.category}s &amp; what you currently have installed
                      </p>
                    </div>
                  </div>

                  <span className="rounded-[2px] bg-fd-vermilion px-2.5 py-1 font-mono text-xs font-bold tabular-nums text-fd-cream">
                    {visibleFleetMatches.length} / {ships.length}{' '}
                    {ships.length === 1 ? 'ship' : 'ships'}
                  </span>
                </div>

                {ships.length === 0 ? (
                  <div className="p-8 text-center text-sm text-slate-500 dark:text-fd-khaki">
                    You don’t have any ships saved in your fleet yet. Add ships in the{' '}
                    <strong>Fleet</strong> tab to see your installed components here.
                  </div>
                ) : visibleFleetMatches.length === 0 ? (
                  <div className="p-7 text-center">
                    <p className="text-sm font-semibold text-fd-charcoal dark:text-fd-cream">
                      None of your {ships.length} fleet ships have a{' '}
                      {compatTarget.size != null ? `Size ${compatTarget.size} ` : ''}
                      {compatTarget.category} slot.
                    </p>
                    <p className="mt-1 text-xs text-slate-500 dark:text-fd-khaki">
                      Check the compatible Star Citizen ships list below — you could sell, stash, or
                      save it for a future ship.
                    </p>
                  </div>
                ) : (
                  <div className="divide-y divide-slate-200/70 dark:divide-fd-steel">
                    {visibleFleetMatches.map((match) => {
                      const shipUrl = buildAppUrl({ page: 'ship', slug: match.ship.slug });
                      const isEquipping = equippingShipId === match.ship.id;
                      const allSlotsHavePart =
                        !compatTarget.isGenericSlotPreview &&
                        match.alreadyInstalledQty >= match.slotCount;

                      return (
                        <div
                          key={match.ship.id}
                          className="p-5 transition hover:bg-fd-cream-subtle/50 dark:hover:bg-fd-steel/45"
                        >
                          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                            {/* Ship Identity + Slot Fit */}
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <a
                                  href={shipUrl}
                                  onClick={(e) => {
                                    if (
                                      e.metaKey ||
                                      e.ctrlKey ||
                                      e.shiftKey ||
                                      e.altKey ||
                                      e.button !== 0
                                    ) {
                                      return;
                                    }
                                    e.preventDefault();
                                    onSelectShip(match.ship.slug);
                                  }}
                                  className="font-display text-base font-bold uppercase tracking-[0.03em] text-fd-charcoal hover:text-fd-vermilion dark:text-fd-cream dark:hover:text-fd-vermilion-hover"
                                >
                                  {match.ship.name}
                                </a>
                                {match.ship.nickname && (
                                  <span className="rounded-[2px] bg-fd-cream-subtle px-2 py-0.5 text-xs font-medium text-slate-600 dark:bg-fd-steel dark:text-fd-cream/90">
                                    “{match.ship.nickname}”
                                  </span>
                                )}
                                {match.ship.rsiPledge?.inHangar && (
                                  <span className="inline-flex items-center gap-1 rounded-[2px] border border-fd-olive/50 bg-fd-olive/15 px-2 py-0.5 font-mono text-[11px] font-semibold uppercase text-fd-olive dark:bg-fd-olive/35 dark:text-fd-cream">
                                    <Award className="h-3 w-3" />
                                    Pledged
                                  </span>
                                )}
                                <span
                                  className={`rounded-[2px] px-2 py-0.5 font-mono text-xs font-bold tabular-nums ${
                                    match.isExactFit
                                      ? 'bg-fd-olive/18 text-fd-olive dark:bg-fd-olive/40 dark:text-fd-cream'
                                      : 'bg-fd-cream-subtle text-slate-700 dark:bg-fd-steel dark:text-fd-khaki'
                                  }`}
                                >
                                  {match.slotCount}×{' '}
                                  {match.isExactFit
                                    ? `S${compatTarget.size ?? '?'} ${compatTarget.category} ${
                                        match.slotCount === 1 ? 'slot' : 'slots'
                                      }`
                                    : `Fits S${match.maxHardpointSize} hardpoint`}
                                </span>
                                {match.sourceShips.length > 0 && (
                                  <span className="rounded-[2px] bg-fd-cream-subtle px-2 py-0.5 text-[11px] font-medium text-slate-600 dark:bg-fd-steel dark:text-fd-khaki">
                                    via {match.sourceShips.join(', ')}
                                  </span>
                                )}
                                {match.comesStockWithPart && !compatTarget.isGenericSlotPreview && (
                                  <span className="inline-flex items-center gap-1 rounded-[2px] bg-fd-olive/15 px-2 py-0.5 font-mono text-[11px] font-semibold text-fd-olive dark:bg-fd-olive/35 dark:text-fd-cream">
                                    <ShieldCheck className="h-3 w-3" />
                                    Comes Stock
                                  </span>
                                )}
                              </div>

                              <div className="mt-0.5 text-xs text-fd-khaki-dark dark:text-fd-khaki">
                                {match.ship.role} · {match.ship.manufacturer}
                              </div>

                              {/* CURRENTLY INSTALLED COMPONENT(S) */}
                              <div className="mt-3 rounded-[4px] border border-slate-200 bg-fd-cream p-3 dark:border-fd-steel dark:bg-fd-charcoal/70">
                                <div className="font-display text-[11px] font-bold uppercase tracking-[0.07em] text-fd-khaki-dark dark:text-fd-khaki">
                                  Currently Installed
                                </div>

                                {match.isLoadoutNotUpdated ? (
                                  <div className="mt-1.5 flex flex-wrap items-center gap-2 text-sm">
                                    <span className="rounded-[2px] border border-fd-pending/40 bg-fd-pending/12 px-2 py-0.5 font-display text-xs font-semibold uppercase text-fd-pending">
                                      Loadout Not Scanned Yet
                                    </span>
                                    {match.stockItems.length > 0 && (
                                      <span className="text-xs text-slate-500 dark:text-fd-khaki">
                                        Stock default:{' '}
                                        <strong className="font-semibold text-fd-charcoal dark:text-fd-cream">
                                          {match.stockItems
                                            .map((st) => {
                                              const lbl = formatComponentType(
                                                st.itemClass,
                                                st.grade,
                                              );
                                              return lbl ? `${st.name} (${lbl})` : st.name;
                                            })
                                            .join(', ')}
                                        </strong>
                                      </span>
                                    )}
                                  </div>
                                ) : match.installedItems.length === 0 ? (
                                  <div className="mt-1 text-sm text-slate-500 dark:text-fd-khaki">
                                    No {compatTarget.size != null ? `S${compatTarget.size} ` : ''}
                                    {compatTarget.category} currently recorded in this ship’s
                                    loadout.
                                    {match.stockItems.length > 0 && (
                                      <span className="ml-1.5 text-xs">
                                        (Stock:{' '}
                                        {match.stockItems.map((s) => s.name).join(', ')})
                                      </span>
                                    )}
                                  </div>
                                ) : (
                                  <div className="mt-1.5 space-y-2">
                                    {match.installedItems.map((inst) => {
                                      const cmp = !compatTarget.isGenericSlotPreview
                                        ? formatGradeComparison(
                                            compatTarget.itemClass,
                                            compatTarget.grade,
                                            inst.itemClass,
                                            inst.grade,
                                          )
                                        : null;

                                      return (
                                        <div
                                          key={inst.item.id}
                                          className="flex flex-wrap items-center justify-between gap-2"
                                        >
                                          <div className="flex flex-wrap items-center gap-2">
                                            <span className="rounded-[2px] bg-fd-cream-card px-2 py-0.5 font-mono text-xs font-bold tabular-nums text-fd-charcoal ring-1 ring-slate-200 dark:bg-fd-steel dark:text-fd-cream dark:ring-fd-khaki/25">
                                              {inst.item.quantity}×
                                            </span>
                                            <span className="font-display text-sm font-bold uppercase tracking-[0.03em] text-fd-charcoal dark:text-fd-cream">
                                              {inst.normalizedName}
                                            </span>
                                            {inst.size != null && (
                                              <span className="rounded-[2px] bg-fd-cream-subtle px-1.5 py-0.5 font-mono text-[11px] font-semibold text-fd-charcoal dark:bg-fd-steel dark:text-fd-cream">
                                                S{inst.size}
                                              </span>
                                            )}
                                            {inst.typeLabel && (
                                              <span
                                                className={`rounded-[2px] border px-2 py-0.5 font-mono text-xs font-semibold ${getClassBadgeColors(
                                                  inst.itemClass,
                                                )}`}
                                              >
                                                {inst.typeLabel}
                                              </span>
                                            )}

                                            {inst.isSameAsTarget &&
                                            !compatTarget.isGenericSlotPreview ? (
                                              <span className="inline-flex items-center gap-1 rounded-[2px] bg-fd-olive/18 px-2 py-0.5 font-display text-xs font-bold uppercase text-fd-olive dark:bg-fd-olive/40 dark:text-fd-cream">
                                                <CheckCircle2 className="h-3.5 w-3.5" />
                                                Installed
                                              </span>
                                            ) : inst.status === 'stock' ? (
                                              <span className="inline-flex items-center gap-1 rounded-[2px] bg-fd-cream-subtle px-2 py-0.5 font-mono text-[11px] font-semibold uppercase text-slate-600 dark:bg-fd-steel dark:text-fd-khaki">
                                                <ShieldCheck className="h-3 w-3" />
                                                Stock
                                              </span>
                                            ) : (
                                              <span className="inline-flex items-center gap-1 rounded-[2px] bg-fd-vermilion/15 px-2 py-0.5 font-mono text-[11px] font-semibold uppercase text-fd-vermilion dark:text-fd-cream">
                                                <Sparkles className="h-3 w-3 text-fd-vermilion" />
                                                Upgraded
                                              </span>
                                            )}
                                          </div>

                                          {!inst.isSameAsTarget && cmp && (
                                            <span
                                              className={`rounded-[2px] px-2 py-0.5 font-mono text-[11px] font-semibold ${
                                                cmp.tone === 'better'
                                                  ? 'bg-fd-olive/18 text-fd-olive dark:bg-fd-olive/40 dark:text-fd-cream'
                                                  : cmp.tone === 'lower'
                                                    ? 'bg-fd-cream-subtle text-fd-khaki-dark dark:bg-fd-steel dark:text-fd-khaki'
                                                    : 'bg-fd-vermilion/12 text-fd-vermilion dark:text-fd-cream'
                                              }`}
                                            >
                                              {cmp.label}
                                            </span>
                                          )}
                                        </div>
                                      );
                                    })}
                                  </div>
                                )}
                              </div>
                            </div>

                            {/* Actions */}
                            <div className="flex shrink-0 flex-wrap items-center gap-2 sm:flex-col sm:items-end">
                              <a
                                href={shipUrl}
                                onClick={(e) => {
                                  if (
                                    e.metaKey ||
                                    e.ctrlKey ||
                                    e.shiftKey ||
                                    e.altKey ||
                                    e.button !== 0
                                  ) {
                                    return;
                                  }
                                  e.preventDefault();
                                  onSelectShip(match.ship.slug);
                                }}
                                className="inline-flex items-center gap-1.5 rounded-[4px] border border-slate-200 bg-fd-cream px-3 py-1.5 font-display text-xs font-semibold uppercase tracking-[0.05em] text-fd-charcoal transition hover:border-fd-vermilion hover:text-fd-vermilion dark:border-fd-steel dark:bg-fd-steel dark:text-fd-cream"
                              >
                                <span>Inspect</span>
                                <ArrowRight className="h-3.5 w-3.5" />
                              </a>

                              {selectedPart &&
                                !match.isLoadoutNotUpdated &&
                                !allSlotsHavePart && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      isEquipping
                                        ? setEquippingTarget(null)
                                        : startEquipFlow(match)
                                    }
                                    className="inline-flex items-center gap-1.5 rounded-[4px] bg-fd-vermilion px-3 py-1.5 font-display text-xs font-bold uppercase tracking-[0.05em] text-fd-cream transition hover:bg-fd-vermilion-hover cursor-pointer"
                                  >
                                    <Wrench className="h-3.5 w-3.5" />
                                    <span>Equip on Ship</span>
                                  </button>
                                )}
                            </div>
                          </div>

                          {/* Compact Inline Equip Confirmation */}
                          {isEquipping && selectedPart && (
                            <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-[4px] border border-fd-vermilion/45 bg-fd-vermilion/10 px-4 py-3 text-xs">
                              <div className="flex flex-wrap items-center gap-2.5 text-fd-charcoal dark:text-fd-cream">
                                <span className="font-semibold">
                                  Install {displayName} on {match.ship.name}:
                                </span>
                                <label className="inline-flex items-center gap-1.5">
                                  <span>Qty</span>
                                  <input
                                    type="number"
                                    min={1}
                                    max={Math.max(1, match.slotCount)}
                                    value={equipQty}
                                    onChange={(e) =>
                                      setEquipQty(
                                        Math.max(
                                          1,
                                          Math.min(
                                            match.slotCount,
                                            parseInt(e.target.value, 10) || 1,
                                          ),
                                        ),
                                      )
                                    }
                                    className="w-14 rounded-[3px] border border-slate-300 bg-fd-cream-card px-2 py-1 text-center font-mono font-bold text-fd-charcoal dark:border-fd-steel dark:bg-fd-carbon dark:text-fd-cream"
                                  />
                                </label>
                                {match.installedItems.length > 0 && (
                                  <label className="inline-flex items-center gap-1.5">
                                    <span>replacing</span>
                                    <select
                                      value={equipReplacesId}
                                      onChange={(e) => setEquipReplacesId(e.target.value)}
                                      className="rounded-[3px] border border-slate-300 bg-fd-cream-card px-2 py-1 font-medium text-fd-charcoal dark:border-fd-steel dark:bg-fd-carbon dark:text-fd-cream"
                                    >
                                      {match.installedItems.map((it) => (
                                        <option key={it.item.id} value={it.item.id}>
                                          {it.normalizedName} (×{it.item.quantity})
                                        </option>
                                      ))}
                                      <option value="">Add without removing existing</option>
                                    </select>
                                  </label>
                                )}
                              </div>

                              <div className="flex items-center gap-2">
                                <button
                                  type="button"
                                  onClick={() => setEquippingTarget(null)}
                                  className="rounded-[4px] border border-slate-300 bg-fd-cream-card px-3 py-1.5 font-display text-xs font-semibold uppercase text-slate-600 hover:bg-fd-cream-subtle dark:border-fd-steel dark:bg-fd-steel dark:text-fd-cream cursor-pointer"
                                >
                                  Cancel
                                </button>
                                <button
                                  type="button"
                                  onClick={() => confirmEquip(match)}
                                  className="inline-flex items-center gap-1 rounded-[4px] bg-fd-olive px-3 py-1.5 font-display text-xs font-bold uppercase tracking-[0.05em] text-fd-cream hover:bg-fd-olive-soft cursor-pointer"
                                >
                                  <Check className="h-3.5 w-3.5" />
                                  Confirm
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>

              {/* QUESTION 2B: ALL OTHER STAR CITIZEN SHIPS */}
              <section className="overflow-hidden rounded-[6px] border border-slate-200 bg-fd-cream-card shadow-xs dark:border-fd-steel dark:bg-fd-carbon">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-fd-cream-subtle/80 px-5 py-3.5 dark:border-fd-steel dark:bg-fd-charcoal/70">
                  <div className="flex items-center gap-2.5">
                    <Ship className="h-5 w-5 text-fd-olive dark:text-fd-olive-pale" />
                    <div>
                      <h3 className="font-display text-sm font-bold uppercase tracking-[0.06em] text-fd-charcoal dark:text-fd-cream">
                        All Other Star Citizen Ships
                      </h3>
                      <p className="text-xs text-slate-500 dark:text-fd-khaki">
                        {vehicleIndexLoading
                          ? 'Building ship hardpoint compatibility index from Star Citizen Wiki…'
                          : `${filteredOtherShips.length} other ${
                              filteredOtherShips.length === 1 ? 'ship' : 'ships'
                            } can fit ${
                              compatTarget.size != null ? `Size ${compatTarget.size} ` : ''
                            }${compatTarget.category}s`}
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {hasLargerHardpointOptions && (
                      <button
                        type="button"
                        onClick={() => setExactSizeOnly((v) => !v)}
                        className={`rounded-[4px] px-3 py-1.5 font-display text-xs font-semibold uppercase tracking-[0.05em] transition cursor-pointer ${
                          exactSizeOnly
                            ? 'bg-fd-vermilion text-fd-cream'
                            : 'border border-slate-200 bg-fd-cream-card text-slate-600 dark:border-fd-steel dark:bg-fd-steel dark:text-fd-cream'
                        }`}
                      >
                        {exactSizeOnly ? `Exact S${compatTarget.size} Only` : 'All Fitting Slots'}
                      </button>
                    )}

                    {otherShipMatches.length > 6 && (
                      <div className="relative">
                        <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-fd-khaki" />
                        <input
                          type="text"
                          value={otherShipsFilter}
                          onChange={(e) => setOtherShipsFilter(e.target.value)}
                          placeholder="Filter ships…"
                          className="w-40 sm:w-48 rounded-[4px] border border-slate-200 bg-fd-cream py-1.5 pl-8 pr-3 text-xs text-fd-charcoal focus:border-fd-vermilion focus:outline-none dark:border-fd-steel dark:bg-fd-charcoal dark:text-fd-cream"
                        />
                      </div>
                    )}
                  </div>
                </div>

                {vehicleIndexLoading ? (
                  <div className="flex items-center justify-center gap-3 py-10 text-sm text-slate-500 dark:text-fd-khaki">
                    <Loader2 className="h-5 w-5 animate-spin text-fd-vermilion" />
                    <span>Loading all Star Citizen ship hardpoints (cached for 7 days)…</span>
                  </div>
                ) : vehicleIndexError ? (
                  <div className="p-6 text-center text-sm text-fd-vermilion">
                    {vehicleIndexError}
                  </div>
                ) : filteredOtherShips.length === 0 ? (
                  <div className="p-8 text-center text-sm text-slate-500 dark:text-fd-khaki">
                    No other Star Citizen ships match this filter.
                  </div>
                ) : (
                  <>
                    <div className="divide-y divide-slate-200/70 dark:divide-fd-steel">
                      {visibleOtherShips.map((match) => (
                        <div
                          key={match.vehicle.uuid}
                          className="flex flex-col gap-2 px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between hover:bg-fd-cream-subtle/50 dark:hover:bg-fd-steel/50"
                        >
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-display text-sm font-bold uppercase tracking-[0.03em] text-fd-charcoal dark:text-fd-cream">
                                {match.vehicle.displayName}
                              </span>
                              <span
                                className={`rounded-[2px] px-2 py-0.5 font-mono text-xs font-semibold tabular-nums ${
                                  match.isExactFit
                                    ? 'bg-fd-cream-subtle text-fd-charcoal dark:bg-fd-steel dark:text-fd-cream'
                                    : 'bg-fd-olive/15 text-fd-olive dark:bg-fd-olive/35 dark:text-fd-cream'
                                }`}
                              >
                                {match.slotCount}×{' '}
                                {match.isExactFit
                                  ? `S${compatTarget.size ?? '?'}`
                                  : `S${match.maxHardpointSize} slot`}
                              </span>
                              {match.comesStockWithPart && !compatTarget.isGenericSlotPreview && (
                                <span className="inline-flex items-center gap-1 rounded-[2px] bg-fd-olive/15 px-2 py-0.5 font-mono text-[11px] font-semibold text-fd-olive dark:bg-fd-olive/35 dark:text-fd-cream">
                                  <ShieldCheck className="h-3 w-3" />
                                  Comes Stock
                                </span>
                              )}
                            </div>
                            <div className="mt-0.5 text-xs text-fd-khaki-dark dark:text-fd-khaki">
                              {match.vehicle.role} · {match.vehicle.manufacturer}
                            </div>
                          </div>

                          {match.stockItems.length > 0 && (
                            <div className="shrink-0 text-xs text-slate-500 dark:text-fd-khaki sm:text-right">
                              <span className="text-fd-khaki">Stock: </span>
                              {match.stockItems.slice(0, 2).map((st, idx) => {
                                const lbl = formatComponentType(st.itemClass, st.grade);
                                return (
                                  <span key={st.name}>
                                    {idx > 0 ? ', ' : ''}
                                    <span className="font-semibold text-fd-charcoal dark:text-fd-cream">
                                      {st.name}
                                    </span>
                                    {lbl ? (
                                      <span className="font-mono text-fd-khaki"> ({lbl})</span>
                                    ) : null}
                                  </span>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>

                    {filteredOtherShips.length > 24 && (
                      <div className="border-t border-slate-200 bg-fd-cream-subtle/60 px-5 py-3 text-center dark:border-fd-steel dark:bg-fd-charcoal/50">
                        <button
                          type="button"
                          onClick={() => setShowAllOtherShips((v) => !v)}
                          className="font-display text-xs font-semibold uppercase tracking-[0.05em] text-fd-vermilion hover:underline cursor-pointer"
                        >
                          {showAllOtherShips
                            ? 'Show fewer ships'
                            : `Show all ${filteredOtherShips.length} compatible ships`}
                        </button>
                      </div>
                    )}
                  </>
                )}
              </section>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function FilterChip({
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
      type="button"
      onClick={onClick}
      className={`rounded-[3px] px-2.5 py-1.5 font-display text-xs font-semibold uppercase tracking-[0.04em] transition cursor-pointer ${
        active
          ? 'bg-fd-vermilion text-fd-cream shadow-2xs'
          : 'border border-slate-200 bg-fd-cream text-slate-600 hover:border-fd-olive hover:text-fd-charcoal dark:border-fd-steel dark:bg-fd-steel dark:text-fd-khaki dark:hover:border-fd-khaki/50 dark:hover:text-fd-cream'
      }`}
    >
      {children}
    </button>
  );
}
