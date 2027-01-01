import {
  ArrowLeft,
  ArrowUpRight,
  ChevronDown,
  ChevronRight,
  Compass,
  Filter,
  Gem,
  Layers,
  MapPin,
  Package,
  Pickaxe,
  Radio,
  Search,
  Sparkles,
  Star,
  Wrench,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import {
  buildMissionLootIndex,
  CARGO_LOOT_SOURCE_META,
  formatMissionCargoFill,
  normalizeLootMaterialKey,
} from '../services/progression';
import { buildAppUrl, type AppRoute } from '../services/router';
import { toUrlSlug } from '../services/slugs';
import type {
  MiningCompositionPart,
  MiningDataset,
  MiningDeposit,
  MiningDifficulty,
  MiningLocation,
  MiningMaterialCategory,
  MiningMaterialSummary,
  MiningMethod,
  MissionDefinition,
} from '../types';

interface MiningViewProps {
  dataset: MiningDataset;
  missions?: MissionDefinition[];
  missionSlugById?: Map<string, string>;
  selectedMaterialSlug?: string;
  selectedLocationSlug?: string;
  selectedSystem?: string;
  selectedMethod?: MiningMethod;
  starredOnly?: boolean;
  starredMaterials: string[];
  gameVersion?: string;
  onToggleStarredMaterial: (materialSlug: string) => void;
  onClearStarredMaterials: () => void;
  onOpenMission?: (mission: MissionDefinition, fromMaterialName: string) => void;
  onOpenMaterialLoot?: (materialSlug: string) => void;
  onUpdateRoute: (
    next: {
      materialSlug?: string;
      locationSlug?: string;
      system?: string;
      method?: MiningMethod;
      starred?: boolean;
    },
    replace?: boolean,
  ) => void;
}

const STAR_SYSTEMS = ['All', 'Stanton', 'Pyro', 'Nyx'] as const;

const METHOD_META: Record<
  MiningMethod,
  { label: string; shortLabel: string; badgeClass: string }
> = {
  ship: {
    label: 'Ship Mining',
    shortLabel: 'Ship',
    badgeClass:
      'border-fd-vermilion/40 bg-fd-vermilion/12 text-fd-vermilion dark:border-fd-vermilion/50 dark:bg-fd-vermilion/20 dark:text-orange-300',
  },
  roc: {
    label: 'ROC / Vehicle',
    shortLabel: 'ROC',
    badgeClass:
      'border-amber-600/40 bg-amber-500/12 text-amber-800 dark:border-amber-400/45 dark:bg-amber-400/18 dark:text-amber-300',
  },
  fps: {
    label: 'FPS / Hand',
    shortLabel: 'FPS',
    badgeClass:
      'border-sky-600/40 bg-sky-500/12 text-sky-800 dark:border-sky-400/45 dark:bg-sky-400/18 dark:text-sky-300',
  },
  harvest: {
    label: 'Harvestables',
    shortLabel: 'Harvest',
    badgeClass:
      'border-emerald-600/40 bg-emerald-500/12 text-emerald-800 dark:border-emerald-400/45 dark:bg-emerald-400/18 dark:text-emerald-300',
  },
  salvage: {
    label: 'Salvage',
    shortLabel: 'Salvage',
    badgeClass:
      'border-slate-400/50 bg-slate-500/12 text-slate-700 dark:border-fd-khaki/40 dark:bg-fd-steel/70 dark:text-fd-khaki',
  },
};

const CATEGORY_LABELS: Record<MiningMaterialCategory, string> = {
  ore: 'Ship Ores',
  roc: 'Vehicle / ROC',
  fps: 'FPS / Hand Gems',
  harvest: 'Plants & Harvestables',
  salvage: 'Salvage & Wrecks',
  other: 'Other',
};

const CATEGORY_ORDER: MiningMaterialCategory[] = ['ore', 'roc', 'fps', 'harvest', 'salvage', 'other'];

type MaterialSortMode = 'probability' | 'quality' | 'location';

interface MaterialSpawnHit {
  location: MiningLocation;
  groupLabel: string;
  groupSharePct: number;
  deposit: MiningDeposit;
  isPrimary: boolean;
  matchedParts: MiningCompositionPart[];
  maxQuality: number;
  minQuality: number;
}

function formatPct(value: number): string {
  if (!Number.isFinite(value)) return '0%';
  if (value >= 10) return `${value.toFixed(1)}%`;
  if (value >= 1) return `${value.toFixed(1)}%`;
  return `${value.toFixed(2)}%`;
}

function formatResistance(res?: number): string {
  if (res == null || !Number.isFinite(res)) return '—';
  const pct = Math.round(res * 100);
  return pct > 0 ? `+${pct}%` : `${pct}%`;
}

function DifficultyBadge({ difficulty }: { difficulty?: MiningDifficulty }) {
  if (!difficulty) return null;
  const styles: Record<MiningDifficulty, string> = {
    Easy: 'border-emerald-600/40 bg-emerald-600/12 text-emerald-800 dark:border-emerald-400/45 dark:bg-emerald-400/15 dark:text-emerald-300',
    Medium:
      'border-amber-600/40 bg-amber-500/12 text-amber-800 dark:border-amber-400/45 dark:bg-amber-400/15 dark:text-amber-300',
    Hard: 'border-fd-vermilion/50 bg-fd-vermilion/12 text-fd-vermilion dark:border-fd-vermilion/55 dark:bg-fd-vermilion/20 dark:text-orange-300',
    Extreme:
      'border-rose-600/50 bg-rose-600/14 text-rose-800 dark:border-rose-400/55 dark:bg-rose-500/22 dark:text-rose-300',
  };
  return (
    <span
      className={`inline-flex items-center rounded-[2px] border px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase leading-none ${styles[difficulty]}`}
    >
      {difficulty}
    </span>
  );
}

function SystemBadge({ system }: { system: string }) {
  const styles: Record<string, string> = {
    Stanton:
      'border-sky-600/40 bg-sky-500/12 text-sky-800 dark:border-sky-400/40 dark:bg-sky-400/15 dark:text-sky-300',
    Pyro: 'border-fd-vermilion/45 bg-fd-vermilion/12 text-fd-vermilion dark:border-fd-vermilion/50 dark:bg-fd-vermilion/20 dark:text-orange-300',
    Nyx: 'border-violet-600/40 bg-violet-500/12 text-violet-800 dark:border-violet-400/45 dark:bg-violet-400/18 dark:text-violet-300',
  };
  return (
    <span
      className={`inline-flex items-center rounded-[2px] border px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase leading-none ${
        styles[system] ||
        'border-slate-300 bg-slate-100 text-slate-700 dark:border-fd-steel dark:bg-fd-steel dark:text-fd-cream'
      }`}
    >
      {system}
    </span>
  );
}

function makeMiningUrl(opts: {
  materialSlug?: string;
  locationSlug?: string;
  system?: string;
  method?: MiningMethod;
  starred?: boolean;
}): string {
  const route: AppRoute = {
    page: 'mining',
    ...(opts.materialSlug ? { materialSlug: opts.materialSlug } : {}),
    ...(opts.locationSlug ? { locationSlug: opts.locationSlug } : {}),
    ...(opts.system ? { system: opts.system } : {}),
    ...(opts.method ? { method: opts.method } : {}),
    ...(opts.starred ? { starred: true } : {}),
  };
  return buildAppUrl(route);
}

export function MiningView({
  dataset,
  missions = [],
  missionSlugById,
  selectedMaterialSlug,
  selectedLocationSlug,
  selectedSystem,
  selectedMethod,
  starredOnly = false,
  starredMaterials,
  gameVersion,
  onToggleStarredMaterial,
  onClearStarredMaterials,
  onOpenMission,
  onOpenMaterialLoot,
  onUpdateRoute,
}: MiningViewProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<'all' | MiningMaterialCategory>('all');
  const [includeSecondary, setIncludeSecondary] = useState(true);
  const [sortMode, setSortMode] = useState<MaterialSortMode>('probability');
  const [expandedDepositIds, setExpandedDepositIds] = useState<Set<string>>(() => new Set());
  const missionLootIndex = useMemo(() => buildMissionLootIndex(missions), [missions]);

  const activeSystem =
    selectedSystem && STAR_SYSTEMS.includes(selectedSystem as (typeof STAR_SYSTEMS)[number])
      ? selectedSystem
      : 'All';

  const materialBySlug = useMemo(() => {
    const map = new Map<string, MiningMaterialSummary>();
    for (const m of dataset.materials) {
      map.set(m.slug.toLowerCase(), m);
    }
    return map;
  }, [dataset.materials]);

  const locationBySlug = useMemo(() => {
    const map = new Map<string, MiningLocation>();
    for (const loc of dataset.locations) {
      map.set(loc.slug.toLowerCase(), loc);
    }
    return map;
  }, [dataset.locations]);

  const selectedMaterial = useMemo(() => {
    if (!selectedMaterialSlug) return null;
    return materialBySlug.get(selectedMaterialSlug.toLowerCase()) || null;
  }, [selectedMaterialSlug, materialBySlug]);

  const selectedLocation = useMemo(() => {
    if (!selectedLocationSlug) return null;
    return locationBySlug.get(selectedLocationSlug.toLowerCase()) || null;
  }, [selectedLocationSlug, locationBySlug]);

  const starredSet = useMemo(
    () => new Set(starredMaterials.map((s) => s.toLowerCase())),
    [starredMaterials],
  );

  const starredMaterialObjects = useMemo(() => {
    const out: MiningMaterialSummary[] = [];
    for (const slug of starredMaterials) {
      const mat = materialBySlug.get(slug.toLowerCase());
      if (mat) out.push(mat);
    }
    return out;
  }, [starredMaterials, materialBySlug]);

  // If user opens bare `/mining` (without starred overview, material, or location),
  // sync a default mineable material cleanly to the URL (`replace: true`).
  useEffect(() => {
    if (dataset.materials.length === 0) return;
    if (selectedMaterialSlug || selectedLocationSlug || starredOnly) return;
    const preferred =
      starredMaterialObjects[0] ||
      dataset.materials.find((m) => m.slug === 'quantainium') ||
      dataset.materials.find((m) => m.category === 'ore') ||
      dataset.materials[0];
    if (preferred) {
      onUpdateRoute(
        {
          materialSlug: preferred.slug,
          system: activeSystem !== 'All' ? activeSystem : undefined,
          method: selectedMethod,
        },
        true,
      );
    }
  }, [
    dataset.materials,
    selectedMaterialSlug,
    selectedLocationSlug,
    starredOnly,
    starredMaterialObjects,
    activeSystem,
    selectedMethod,
    onUpdateRoute,
  ]);

  // Locations available in the active System & Method filter (for dropdown + counts)
  const locationsForDropdown = useMemo(() => {
    return dataset.locations.filter((loc) => {
      if (activeSystem !== 'All' && loc.system !== activeSystem) return false;
      if (selectedMethod && !loc.methods.includes(selectedMethod)) return false;
      return true;
    });
  }, [dataset.locations, activeSystem, selectedMethod]);

  const locationsGroupedBySystem = useMemo(() => {
    const groups = new Map<string, MiningLocation[]>();
    for (const loc of locationsForDropdown) {
      const list = groups.get(loc.system) || [];
      list.push(loc);
      groups.set(loc.system, list);
    }
    return [...groups.entries()];
  }, [locationsForDropdown]);

  // Precompute spawn hits per material under the active System, Location, and Method filters
  // so sidebar material rows show accurate live probability % and location counts!
  const filteredStatsByMaterial = useMemo(() => {
    const map = new Map<
      string,
      {
        maxPrimaryProb: number;
        maxAnyProb: number;
        locationSlugs: Set<string>;
        primaryLocationSlugs: Set<string>;
      }
    >();

    const touch = (slug: string) => {
      let s = map.get(slug);
      if (!s) {
        s = {
          maxPrimaryProb: 0,
          maxAnyProb: 0,
          locationSlugs: new Set(),
          primaryLocationSlugs: new Set(),
        };
        map.set(slug, s);
      }
      return s;
    };

    for (const loc of dataset.locations) {
      if (activeSystem !== 'All' && loc.system !== activeSystem) continue;
      if (selectedLocation && loc.slug !== selectedLocation.slug) continue;

      for (const group of loc.groups) {
        if (selectedMethod && group.method !== selectedMethod) continue;

        for (const dep of group.deposits) {
          const primaryStat = touch(dep.primaryMaterialSlug);
          primaryStat.maxPrimaryProb = Math.max(
            primaryStat.maxPrimaryProb,
            dep.groupProbabilityPct,
          );
          primaryStat.maxAnyProb = Math.max(primaryStat.maxAnyProb, dep.groupProbabilityPct);
          primaryStat.locationSlugs.add(loc.slug);
          primaryStat.primaryLocationSlugs.add(loc.slug);

          if (includeSecondary && dep.composition.length > 0) {
            for (const part of dep.composition) {
              if (part.materialSlug === dep.primaryMaterialSlug) continue;
              const secStat = touch(part.materialSlug);
              secStat.maxAnyProb = Math.max(secStat.maxAnyProb, dep.groupProbabilityPct);
              secStat.locationSlugs.add(loc.slug);
            }
          }
        }
      }
    }

    return map;
  }, [dataset.locations, activeSystem, selectedLocation, selectedMethod, includeSecondary]);

  // Filter sidebar materials by starred-only, search query, category filter, and active system/location/method
  const filteredMaterials = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const hasSpatialOrMethodFilter =
      activeSystem !== 'All' || Boolean(selectedLocation) || Boolean(selectedMethod);

    return dataset.materials.filter((m) => {
      if (starredOnly && !starredSet.has(m.slug.toLowerCase())) return false;
      if (categoryFilter !== 'all' && m.category !== categoryFilter) return false;
      if (q) {
        const hay = `${m.name} ${m.displayName} ${m.category} ${m.systems.join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      if (hasSpatialOrMethodFilter) {
        const stat = filteredStatsByMaterial.get(m.slug);
        if (!stat || stat.locationSlugs.size === 0) return false;
      }
      return true;
    });
  }, [
    dataset.materials,
    starredOnly,
    starredSet,
    categoryFilter,
    searchQuery,
    activeSystem,
    selectedLocation,
    selectedMethod,
    filteredStatsByMaterial,
  ]);

  const groupedSidebarMaterials = useMemo(() => {
    const buckets = new Map<MiningMaterialCategory, MiningMaterialSummary[]>();
    for (const m of filteredMaterials) {
      const list = buckets.get(m.category) || [];
      list.push(m);
      buckets.set(m.category, list);
    }
    return CATEGORY_ORDER.filter((cat) => (buckets.get(cat)?.length || 0) > 0).map((cat) => ({
      category: cat,
      label: CATEGORY_LABELS[cat],
      items: buckets.get(cat)!,
    }));
  }, [filteredMaterials]);

  // Compute all spawn hits for the selected Material under the active System, Location & Method filters
  const materialSpawns = useMemo<MaterialSpawnHit[]>(() => {
    if (!selectedMaterial) return [];
    const targetSlug = selectedMaterial.slug;
    const hits: MaterialSpawnHit[] = [];

    for (const loc of dataset.locations) {
      if (activeSystem !== 'All' && loc.system !== activeSystem) continue;
      if (selectedLocation && loc.slug !== selectedLocation.slug) continue;

      for (const group of loc.groups) {
        if (selectedMethod && group.method !== selectedMethod) continue;

        for (const dep of group.deposits) {
          const isPrimary = dep.primaryMaterialSlug === targetSlug;
          const matchedParts = dep.composition.filter((p) => p.materialSlug === targetSlug);

          if (!isPrimary && (!includeSecondary || matchedParts.length === 0)) continue;

          let minQ = Infinity;
          let maxQ = 0;
          for (const part of matchedParts) {
            if (part.minQuality != null) minQ = Math.min(minQ, part.minQuality);
            if (part.maxQuality != null) maxQ = Math.max(maxQ, part.maxQuality);
          }

          hits.push({
            location: loc,
            groupLabel: group.groupLabel,
            groupSharePct: group.groupSharePct,
            deposit: dep,
            isPrimary,
            matchedParts,
            minQuality: Number.isFinite(minQ) ? minQ : 0,
            maxQuality: maxQ,
          });
        }
      }
    }

    hits.sort((a, b) => {
      if (sortMode === 'probability') {
        if (a.isPrimary !== b.isPrimary) return a.isPrimary ? -1 : 1;
        if (b.deposit.groupProbabilityPct !== a.deposit.groupProbabilityPct) {
          return b.deposit.groupProbabilityPct - a.deposit.groupProbabilityPct;
        }
        return b.deposit.overallProbabilityPct - a.deposit.overallProbabilityPct;
      }
      if (sortMode === 'quality') {
        if (b.maxQuality !== a.maxQuality) return b.maxQuality - a.maxQuality;
        return b.deposit.groupProbabilityPct - a.deposit.groupProbabilityPct;
      }
      const sysCmp = a.location.system.localeCompare(b.location.system);
      if (sysCmp !== 0) return sysCmp;
      return a.location.name.localeCompare(b.location.name);
    });

    return hits;
  }, [
    selectedMaterial,
    dataset.locations,
    activeSystem,
    selectedLocation,
    selectedMethod,
    includeSecondary,
    sortMode,
  ]);

  const hasSecondaryHits = useMemo(() => {
    if (!selectedMaterial) return false;
    for (const loc of dataset.locations) {
      for (const group of loc.groups) {
        for (const dep of group.deposits) {
          if (
            dep.primaryMaterialSlug !== selectedMaterial.slug &&
            dep.composition.some((p) => p.materialSlug === selectedMaterial.slug)
          ) {
            return true;
          }
        }
      }
    }
    return false;
  }, [selectedMaterial, dataset.locations]);

  const systemCounts = useMemo(() => {
    const counts: Record<string, number> = {
      All: dataset.locations.length,
      Stanton: 0,
      Pyro: 0,
      Nyx: 0,
    };
    for (const loc of dataset.locations) {
      counts[loc.system] = (counts[loc.system] || 0) + 1;
    }
    return counts;
  }, [dataset.locations]);

  const bestSpawnInView = useMemo(() => {
    if (materialSpawns.length === 0) return null;
    return materialSpawns.reduce(
      (best, cur) =>
        cur.deposit.groupProbabilityPct > best.deposit.groupProbabilityPct ? cur : best,
      materialSpawns[0],
    );
  }, [materialSpawns]);

  const maxProbForBar = useMemo(() => {
    if (materialSpawns.length === 0) return 100;
    return Math.max(
      25,
      ...materialSpawns.map((h) => h.deposit.groupProbabilityPct),
    );
  }, [materialSpawns]);

  // Distinct base RS signatures & cluster multiples for the selected material (shown prominently in header)
  const materialSignatureGroups = useMemo(() => {
    if (!selectedMaterial) return [];
    const byKey = new Map<
      string,
      {
        method: MiningMethod;
        baseRs: number;
        minCluster: number;
        maxCluster: number;
        hasCluster: boolean;
      }
    >();

    for (const loc of dataset.locations) {
      for (const group of loc.groups) {
        if (selectedMethod && group.method !== selectedMethod) continue;
        for (const dep of group.deposits) {
          if (dep.primaryMaterialSlug !== selectedMaterial.slug) continue;
          if (!dep.rsSignature) continue;
          const key = `${dep.method}:${dep.rsSignature}`;
          let entry = byKey.get(key);
          if (!entry) {
            entry = {
              method: dep.method,
              baseRs: dep.rsSignature,
              minCluster: Infinity,
              maxCluster: 0,
              hasCluster: false,
            };
            byKey.set(key, entry);
          }
          if (dep.cluster?.minSize != null && dep.cluster?.maxSize != null) {
            entry.hasCluster = true;
            entry.minCluster = Math.min(entry.minCluster, dep.cluster.minSize);
            entry.maxCluster = Math.max(entry.maxCluster, dep.cluster.maxSize);
          }
        }
      }
    }

    const methodOrder: Record<MiningMethod, number> = {
      ship: 0,
      roc: 1,
      fps: 2,
      harvest: 3,
      salvage: 4,
    };

    return [...byKey.values()]
      .sort((a, b) => methodOrder[a.method] - methodOrder[b.method] || a.baseRs - b.baseRs)
      .map((entry) => {
        const displayMax = entry.hasCluster
          ? Math.min(Math.max(entry.maxCluster, 2), 8)
          : entry.method === 'salvage' || entry.method === 'harvest'
            ? 1
            : 4;
        const counts = Array.from({ length: displayMax }, (_, i) => i + 1);
        return {
          ...entry,
          counts,
          overflowMax: entry.hasCluster && entry.maxCluster > 8 ? entry.maxCluster : undefined,
        };
      });
  }, [selectedMaterial, dataset.locations, selectedMethod]);

  const toggleDepositExpand = (id: string) => {
    setExpandedDepositIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const hasActiveFilters =
    activeSystem !== 'All' ||
    Boolean(selectedLocation) ||
    Boolean(selectedMethod) ||
    starredOnly ||
    categoryFilter !== 'all' ||
    Boolean(searchQuery.trim());

  // Multi-material ranked locations for all Starred Materials (used at `/mining?starred=1`)
  const starredLocationMatches = useMemo(() => {
    if (starredMaterialObjects.length === 0) return [];
    const results: Array<{
      location: MiningLocation;
      matchedSlugs: Set<string>;
      hits: Array<{
        material: MiningMaterialSummary;
        deposit: MiningDeposit;
        groupLabel: string;
        isPrimary: boolean;
        minQuality: number;
        maxQuality: number;
      }>;
      combinedPrimaryPct: number;
    }> = [];

    for (const loc of dataset.locations) {
      if (activeSystem !== 'All' && loc.system !== activeSystem) continue;
      if (selectedLocation && loc.slug !== selectedLocation.slug) continue;

      const matchedSlugs = new Set<string>();
      const hits: Array<{
        material: MiningMaterialSummary;
        deposit: MiningDeposit;
        groupLabel: string;
        isPrimary: boolean;
        minQuality: number;
        maxQuality: number;
      }> = [];
      const seenDepositMat = new Set<string>();

      for (const group of loc.groups) {
        if (selectedMethod && group.method !== selectedMethod) continue;
        for (const dep of group.deposits) {
          // Check primary match
          if (starredSet.has(dep.primaryMaterialSlug.toLowerCase())) {
            const mat = materialBySlug.get(dep.primaryMaterialSlug.toLowerCase());
            const key = `${dep.id}::${dep.primaryMaterialSlug}`;
            if (mat && !seenDepositMat.has(key)) {
              seenDepositMat.add(key);
              matchedSlugs.add(mat.slug);
              const parts = dep.composition.filter((p) => p.materialSlug === mat.slug);
              const minQ = parts.reduce(
                (acc, p) => (p.minQuality != null ? Math.min(acc, p.minQuality) : acc),
                Infinity,
              );
              const maxQ = parts.reduce(
                (acc, p) => (p.maxQuality != null ? Math.max(acc, p.maxQuality) : acc),
                0,
              );
              hits.push({
                material: mat,
                deposit: dep,
                groupLabel: group.groupLabel,
                isPrimary: true,
                minQuality: Number.isFinite(minQ) ? minQ : 0,
                maxQuality: maxQ,
              });
            }
          }
          // Check secondary matches if enabled
          if (includeSecondary) {
            for (const part of dep.composition) {
              if (part.materialSlug === dep.primaryMaterialSlug) continue;
              if (!starredSet.has(part.materialSlug.toLowerCase())) continue;
              const mat = materialBySlug.get(part.materialSlug.toLowerCase());
              const key = `${dep.id}::${part.materialSlug}`;
              if (mat && !seenDepositMat.has(key)) {
                seenDepositMat.add(key);
                matchedSlugs.add(mat.slug);
                hits.push({
                  material: mat,
                  deposit: dep,
                  groupLabel: group.groupLabel,
                  isPrimary: false,
                  minQuality: part.minQuality ?? 0,
                  maxQuality: part.maxQuality ?? 0,
                });
              }
            }
          }
        }
      }

      if (matchedSlugs.size > 0) {
        hits.sort(
          (a, b) =>
            (a.isPrimary === b.isPrimary ? 0 : a.isPrimary ? -1 : 1) ||
            b.deposit.groupProbabilityPct - a.deposit.groupProbabilityPct,
        );
        // Combined primary probability across distinct primary deposits
        const seenPrimaryDep = new Set<string>();
        let combinedPrimaryPct = 0;
        for (const h of hits) {
          if (h.isPrimary && !seenPrimaryDep.has(h.deposit.id)) {
            seenPrimaryDep.add(h.deposit.id);
            combinedPrimaryPct += h.deposit.groupProbabilityPct;
          }
        }
        results.push({
          location: loc,
          matchedSlugs,
          hits,
          combinedPrimaryPct: Math.min(100, Math.round(combinedPrimaryPct * 10) / 10),
        });
      }
    }

    results.sort(
      (a, b) =>
        b.matchedSlugs.size - a.matchedSlugs.size ||
        b.combinedPrimaryPct - a.combinedPrimaryPct ||
        a.location.name.localeCompare(b.location.name),
    );
    return results;
  }, [
    starredMaterialObjects.length,
    dataset.locations,
    activeSystem,
    selectedLocation,
    selectedMethod,
    starredSet,
    materialBySlug,
    includeSecondary,
  ]);

  // Full Location Breakdown mode when a location is selected without a material
  const isLocationBreakdownMode = Boolean(selectedLocation && !selectedMaterial);
  // Starred Multi-Material Overview when `?starred=1` is active with neither a single material nor location selected
  const isStarredOverviewMode = Boolean(starredOnly && !selectedMaterial && !selectedLocation);

  return (
    <div className="space-y-5">
      {/* Header & Global Filter Bar */}
      <div className="rounded-[6px] border border-slate-200 bg-fd-cream-card p-5 shadow-2xs dark:border-fd-steel dark:bg-fd-carbon">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              <div className="flex h-8 w-8 items-center justify-center rounded-[4px] bg-fd-vermilion/12 text-fd-vermilion dark:bg-fd-vermilion/20">
                <Pickaxe className="h-4 w-4" />
              </div>
              <h1 className="font-display text-2xl font-bold uppercase tracking-[0.04em] text-fd-charcoal dark:text-fd-cream">
                Mining &amp; Resource Guide
              </h1>
              <span className="rounded-[3px] border border-fd-olive/35 bg-fd-olive/10 px-2 py-0.5 font-mono text-[11px] font-semibold text-fd-olive dark:border-fd-olive-pale/35 dark:bg-fd-olive/25 dark:text-fd-cream">
                {dataset.locations.length} Locations · {dataset.materials.length} Resources
              </span>
              {gameVersion && (
                <span className="rounded-[3px] border border-slate-200 bg-fd-cream-subtle px-2 py-0.5 font-mono text-[10px] font-semibold text-slate-600 dark:border-fd-steel dark:bg-fd-steel/70 dark:text-fd-khaki">
                  Data.p4k {gameVersion}
                </span>
              )}
            </div>
            <p className="mt-1.5 text-sm text-slate-600 dark:text-fd-khaki">
              Search any mineable ore, ROC/FPS gem, harvestable, or salvage target and filter by
              star system and location to compare exact spawn probabilities, RS signatures,
              clustering, and quality ranges.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <a
              href={makeMiningUrl({
                materialSlug: starredOnly ? selectedMaterial?.slug : undefined,
                locationSlug: selectedLocation?.slug,
                system: activeSystem !== 'All' ? activeSystem : undefined,
                method: selectedMethod,
                starred: !starredOnly ? true : undefined,
              })}
              onClick={(e) => {
                if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
                e.preventDefault();
                if (!starredOnly) {
                  // Enter starred-only mode; if multiple starred and no location locked, show Best Locations overview
                  const nextMat =
                    selectedMaterial && starredSet.has(selectedMaterial.slug.toLowerCase())
                      ? selectedMaterial.slug
                      : starredMaterialObjects.length === 1
                        ? starredMaterialObjects[0].slug
                        : undefined;
                  onUpdateRoute(
                    {
                      materialSlug: nextMat,
                      locationSlug: selectedLocation?.slug,
                      system: activeSystem !== 'All' ? activeSystem : undefined,
                      method: selectedMethod,
                      starred: true,
                    },
                    false,
                  );
                } else {
                  onUpdateRoute(
                    {
                      materialSlug:
                        selectedMaterial?.slug ||
                        starredMaterialObjects[0]?.slug ||
                        dataset.materials[0]?.slug,
                      locationSlug: selectedLocation?.slug,
                      system: activeSystem !== 'All' ? activeSystem : undefined,
                      method: selectedMethod,
                      starred: undefined,
                    },
                    false,
                  );
                }
              }}
              className={`inline-flex items-center gap-1.5 rounded-[4px] border px-3 py-1.5 font-display text-xs font-bold uppercase tracking-[0.05em] transition cursor-pointer ${
                starredOnly
                  ? 'border-amber-500 bg-amber-500 text-fd-charcoal shadow-2xs dark:border-amber-400 dark:bg-amber-400 dark:text-fd-charcoal'
                  : 'border-amber-500/45 bg-amber-500/10 text-amber-800 hover:border-amber-500 hover:bg-amber-500/20 dark:border-amber-400/45 dark:bg-amber-400/15 dark:text-amber-300'
              }`}
              title="Filter to only your starred mining materials"
            >
              <Star
                className={`h-3.5 w-3.5 ${
                  starredOnly
                    ? 'fill-fd-charcoal text-fd-charcoal'
                    : starredMaterialObjects.length > 0
                      ? 'fill-amber-500 text-amber-500 dark:fill-amber-400 dark:text-amber-400'
                      : ''
                }`}
              />
              <span>Starred Only</span>
              <span
                className={`rounded-[2px] px-1.5 py-0.5 font-mono text-[10px] font-bold leading-none tabular-nums ${
                  starredOnly
                    ? 'bg-fd-charcoal/15 text-fd-charcoal'
                    : 'bg-amber-500/20 text-amber-800 dark:bg-amber-400/25 dark:text-amber-200'
                }`}
              >
                {starredMaterialObjects.length}
              </span>
            </a>

            {hasActiveFilters && (
              <button
                onClick={() => {
                  setSearchQuery('');
                  setCategoryFilter('all');
                  onUpdateRoute(
                    {
                      materialSlug: selectedMaterial?.slug,
                      locationSlug: undefined,
                      system: undefined,
                      method: undefined,
                      starred: undefined,
                    },
                    false,
                  );
                }}
                className="inline-flex items-center gap-1.5 rounded-[4px] border border-slate-200 bg-fd-cream-subtle px-3 py-1.5 font-display text-xs font-semibold uppercase tracking-[0.05em] text-slate-700 transition hover:border-fd-vermilion hover:text-fd-vermilion dark:border-fd-steel dark:bg-fd-steel/60 dark:text-fd-cream dark:hover:border-fd-vermilion cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
                Reset Filters
              </button>
            )}
          </div>
        </div>

        {/* Active Starred Mining Watchlist Strip */}
        {starredMaterialObjects.length > 0 && (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-2.5 rounded-[4px] border border-amber-500/35 bg-amber-500/8 px-3.5 py-2.5 dark:border-amber-400/35 dark:bg-amber-400/10">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="inline-flex items-center gap-1.5 font-mono text-[10px] font-bold uppercase tracking-[0.07em] text-amber-800 dark:text-amber-300">
                <Star className="h-3.5 w-3.5 fill-amber-500 text-amber-500 dark:fill-amber-400 dark:text-amber-400" />
                Mining Watchlist:
              </span>
              {starredMaterialObjects.map((mat) => {
                const isSelected = selectedMaterial?.slug === mat.slug;
                const href = makeMiningUrl({
                  materialSlug: mat.slug,
                  locationSlug: selectedLocation?.slug,
                  system: activeSystem !== 'All' ? activeSystem : undefined,
                  method: selectedMethod,
                  starred: starredOnly || undefined,
                });
                return (
                  <span
                    key={mat.slug}
                    className={`inline-flex items-center overflow-hidden rounded-[3px] border text-xs font-semibold transition ${
                      isSelected
                        ? 'border-fd-vermilion bg-fd-vermilion text-fd-cream'
                        : 'border-amber-500/40 bg-fd-cream-card text-fd-charcoal dark:border-amber-400/35 dark:bg-fd-charcoal dark:text-fd-cream'
                    }`}
                  >
                    <a
                      href={href}
                      onClick={(e) => {
                        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) {
                          return;
                        }
                        e.preventDefault();
                        onUpdateRoute(
                          {
                            materialSlug: mat.slug,
                            locationSlug: selectedLocation?.slug,
                            system: activeSystem !== 'All' ? activeSystem : undefined,
                            method: selectedMethod,
                            starred: starredOnly || undefined,
                          },
                          false,
                        );
                      }}
                      className="px-2 py-0.5 hover:underline"
                    >
                      {mat.name}
                    </a>
                    <button
                      type="button"
                      onClick={() => onToggleStarredMaterial(mat.slug)}
                      title={`Remove ${mat.name} from Mining watchlist`}
                      aria-label={`Remove ${mat.name} from Mining watchlist`}
                      className={`px-1 py-0.5 transition cursor-pointer ${
                        isSelected
                          ? 'hover:bg-black/15'
                          : 'text-slate-400 hover:bg-fd-vermilion/15 hover:text-fd-vermilion dark:text-fd-khaki'
                      }`}
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </span>
                );
              })}
            </div>

            <div className="flex items-center gap-2">
              {starredMaterialObjects.length > 1 && (
                <a
                  href={makeMiningUrl({
                    materialSlug: undefined,
                    locationSlug: undefined,
                    system: activeSystem !== 'All' ? activeSystem : undefined,
                    method: selectedMethod,
                    starred: true,
                  })}
                  onClick={(e) => {
                    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
                    e.preventDefault();
                    onUpdateRoute(
                      {
                        materialSlug: undefined,
                        locationSlug: undefined,
                        system: activeSystem !== 'All' ? activeSystem : undefined,
                        method: selectedMethod,
                        starred: true,
                      },
                      false,
                    );
                  }}
                  className={`rounded-[3px] border px-2 py-1 font-mono text-[10px] font-bold uppercase tracking-[0.05em] transition cursor-pointer ${
                    isStarredOverviewMode
                      ? 'border-fd-vermilion bg-fd-vermilion text-fd-cream'
                      : 'border-amber-600/45 bg-fd-cream-card text-amber-800 hover:border-fd-vermilion hover:text-fd-vermilion dark:border-amber-400/40 dark:bg-fd-charcoal dark:text-amber-300'
                  }`}
                >
                  Best Locations for All {starredMaterialObjects.length}
                </a>
              )}
              <button
                type="button"
                onClick={() => {
                  onClearStarredMaterials();
                  if (starredOnly) {
                    onUpdateRoute(
                      {
                        materialSlug: selectedMaterial?.slug || dataset.materials[0]?.slug,
                        locationSlug: selectedLocation?.slug,
                        system: activeSystem !== 'All' ? activeSystem : undefined,
                        method: selectedMethod,
                        starred: undefined,
                      },
                      false,
                    );
                  }
                }}
                className="font-mono text-[10px] font-bold uppercase text-slate-500 hover:text-fd-vermilion dark:text-fd-khaki dark:hover:text-orange-300 cursor-pointer"
              >
                Clear Stars
              </button>
            </div>
          </div>
        )}

        {/* System, Location, and Method Filters */}
        <div className="mt-4 grid grid-cols-1 gap-3 border-t border-slate-200/80 pt-4 lg:grid-cols-12 dark:border-fd-steel/70">
          {/* Star System Pills */}
          <div className="lg:col-span-4">
            <label className="mb-1.5 flex items-center gap-1.5 font-mono text-[10px] font-bold uppercase tracking-[0.07em] text-slate-500 dark:text-fd-khaki">
              <Compass className="h-3.5 w-3.5" />
              Star System
            </label>
            <div className="flex flex-wrap gap-1.5">
              {STAR_SYSTEMS.map((sys) => {
                const isActive = activeSystem === sys;
                const nextSystem = sys === 'All' ? undefined : sys;
                // Clear location if switching to a system that doesn't contain it
                const keepLoc =
                  selectedLocation && (sys === 'All' || selectedLocation.system === sys)
                    ? selectedLocation.slug
                    : undefined;
                const href = makeMiningUrl({
                  materialSlug: selectedMaterial?.slug,
                  locationSlug: keepLoc,
                  system: nextSystem,
                  method: selectedMethod,
                  starred: starredOnly || undefined,
                });
                return (
                  <a
                    key={sys}
                    href={href}
                    onClick={(e) => {
                      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
                      e.preventDefault();
                      onUpdateRoute(
                        {
                          materialSlug: selectedMaterial?.slug,
                          locationSlug: keepLoc,
                          system: nextSystem,
                          method: selectedMethod,
                          starred: starredOnly || undefined,
                        },
                        false,
                      );
                    }}
                    className={`inline-flex items-center gap-1.5 rounded-[4px] border px-2.5 py-1.5 font-display text-xs font-semibold uppercase tracking-[0.05em] transition cursor-pointer ${
                      isActive
                        ? 'border-fd-vermilion bg-fd-vermilion text-fd-cream shadow-2xs'
                        : 'border-slate-200 bg-fd-cream-subtle text-slate-700 hover:border-fd-olive hover:text-fd-charcoal dark:border-fd-steel dark:bg-fd-steel/50 dark:text-fd-khaki dark:hover:border-fd-khaki/50 dark:hover:text-fd-cream'
                    }`}
                  >
                    <span>{sys}</span>
                    <span
                      className={`font-mono text-[10px] tabular-nums ${
                        isActive ? 'text-fd-cream/85' : 'text-slate-400 dark:text-fd-khaki/70'
                      }`}
                    >
                      {systemCounts[sys] ?? 0}
                    </span>
                  </a>
                );
              })}
            </div>
          </div>

          {/* Location Selector */}
          <div className="lg:col-span-4">
            <label
              htmlFor="mining-location-select"
              className="mb-1.5 flex items-center justify-between font-mono text-[10px] font-bold uppercase tracking-[0.07em] text-slate-500 dark:text-fd-khaki"
            >
              <span className="inline-flex items-center gap-1.5">
                <MapPin className="h-3.5 w-3.5" />
                Location ({locationsForDropdown.length})
              </span>
              {selectedLocation && selectedMaterial && (
                <a
                  href={makeMiningUrl({
                    locationSlug: selectedLocation.slug,
                    system: selectedLocation.system,
                    method: selectedMethod,
                  })}
                  onClick={(e) => {
                    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
                    e.preventDefault();
                    onUpdateRoute(
                      {
                        materialSlug: undefined,
                        locationSlug: selectedLocation.slug,
                        system: selectedLocation.system,
                        method: selectedMethod,
                      },
                      false,
                    );
                  }}
                  className="font-mono text-[10px] font-bold uppercase text-fd-vermilion hover:underline"
                >
                  Inspect Full Location →
                </a>
              )}
            </label>
            <div className="relative flex items-center gap-1.5">
              <select
                id="mining-location-select"
                value={selectedLocation?.slug || ''}
                onChange={(e) => {
                  const slug = e.target.value || undefined;
                  const picked = slug ? locationBySlug.get(slug.toLowerCase()) : undefined;
                    onUpdateRoute(
                      {
                        materialSlug: selectedMaterial?.slug,
                        locationSlug: slug,
                        system: picked ? picked.system : activeSystem !== 'All' ? activeSystem : undefined,
                        method: selectedMethod,
                        starred: starredOnly || undefined,
                      },
                      false,
                    );
                }}
                className="w-full rounded-[4px] border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-fd-charcoal outline-none transition focus:border-fd-vermilion dark:border-fd-steel dark:bg-fd-charcoal dark:text-fd-cream"
              >
                <option value="">
                  All Locations{activeSystem !== 'All' ? ` in ${activeSystem}` : ''}
                </option>
                {locationsGroupedBySystem.map(([sys, locs]) => (
                  <optgroup key={sys} label={`${sys} (${locs.length})`}>
                    {locs.map((loc) => {
                      const lCodes = (loc.qtLandmarks || [])
                        .map((q) => q.match(/\b(?:HUR|CRU|ARC|MIC|PYR\d)-L\d\b/i)?.[0])
                        .filter((v): v is string => Boolean(v));
                      const shortQt = lCodes.length > 0 ? ` [${lCodes.join(', ')}]` : '';
                      return (
                        <option key={loc.slug} value={loc.slug}>
                          {loc.name} — {loc.locationType}
                          {loc.parentName ? ` (${loc.parentName})` : ''}
                          {shortQt}
                        </option>
                      );
                    })}
                  </optgroup>
                ))}
              </select>
              {selectedLocation && (
                <button
                  onClick={() =>
                    onUpdateRoute(
                      {
                        materialSlug: selectedMaterial?.slug,
                        locationSlug: undefined,
                        system: activeSystem !== 'All' ? activeSystem : undefined,
                        method: selectedMethod,
                      },
                      false,
                    )
                  }
                  className="shrink-0 rounded-[4px] border border-slate-200 bg-fd-cream-subtle p-1.5 text-slate-600 hover:border-fd-vermilion hover:text-fd-vermilion dark:border-fd-steel dark:bg-fd-steel dark:text-fd-khaki cursor-pointer"
                  title="Clear location filter"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>
          </div>

          {/* Mining Method Filter */}
          <div className="lg:col-span-4">
            <label className="mb-1.5 flex items-center gap-1.5 font-mono text-[10px] font-bold uppercase tracking-[0.07em] text-slate-500 dark:text-fd-khaki">
              <Filter className="h-3.5 w-3.5" />
              Mining Method
            </label>
            <div className="flex flex-wrap gap-1.5">
              {(['all', 'ship', 'roc', 'fps', 'harvest', 'salvage'] as const).map((m) => {
                const isActive = m === 'all' ? !selectedMethod : selectedMethod === m;
                const nextMethod = m === 'all' ? undefined : m;
                const href = makeMiningUrl({
                  materialSlug: selectedMaterial?.slug,
                  locationSlug: selectedLocation?.slug,
                  system: activeSystem !== 'All' ? activeSystem : undefined,
                  method: nextMethod,
                  starred: starredOnly || undefined,
                });
                return (
                  <a
                    key={m}
                    href={href}
                    onClick={(e) => {
                      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
                      e.preventDefault();
                      onUpdateRoute(
                        {
                          materialSlug: selectedMaterial?.slug,
                          locationSlug: selectedLocation?.slug,
                          system: activeSystem !== 'All' ? activeSystem : undefined,
                          method: nextMethod,
                          starred: starredOnly || undefined,
                        },
                        false,
                      );
                    }}
                    className={`rounded-[4px] border px-2.5 py-1.5 font-display text-xs font-semibold uppercase tracking-[0.05em] transition cursor-pointer ${
                      isActive
                        ? 'border-fd-olive bg-fd-olive text-fd-cream dark:border-fd-olive-light dark:bg-fd-olive'
                        : 'border-slate-200 bg-fd-cream-subtle text-slate-700 hover:border-fd-olive dark:border-fd-steel dark:bg-fd-steel/50 dark:text-fd-khaki dark:hover:text-fd-cream'
                    }`}
                  >
                    {m === 'all' ? 'All' : METHOD_META[m].shortLabel}
                  </a>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      {/* Main Two-Column Master-Detail Layout */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Left Sidebar: Material Search & Selector */}
        <aside className="lg:col-span-4 xl:col-span-3">
          <div className="sticky top-20 flex max-h-[calc(100vh-6.5rem)] flex-col rounded-[6px] border border-slate-200 bg-fd-cream-card shadow-2xs dark:border-fd-steel dark:bg-fd-carbon">
            <div className="border-b border-slate-200 p-3.5 dark:border-fd-steel">
              <div className="relative">
                <Search className="pointer-events-none absolute top-1/2 left-2.5 h-4 w-4 -translate-y-1/2 text-slate-400 dark:text-fd-khaki" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search material (e.g. Torite, Quantainium)..."
                  aria-label="Search mineable material"
                  className="w-full rounded-[4px] border border-slate-300 bg-white py-2 pr-8 pl-8 text-sm text-fd-charcoal placeholder:text-slate-400 outline-none transition focus:border-fd-vermilion dark:border-fd-steel dark:bg-fd-charcoal dark:text-fd-cream dark:placeholder:text-fd-khaki/60"
                />
                {searchQuery && (
                  <button
                    onClick={() => setSearchQuery('')}
                    className="absolute top-1/2 right-2 -translate-y-1/2 rounded p-0.5 text-slate-400 hover:text-fd-vermilion cursor-pointer"
                    aria-label="Clear search"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>

              {/* Category quick tabs + Starred filter */}
              <div className="mt-2.5 flex flex-wrap gap-1">
                <button
                  type="button"
                  onClick={() =>
                    onUpdateRoute(
                      {
                        materialSlug: !starredOnly ? selectedMaterial?.slug : selectedMaterial?.slug,
                        locationSlug: selectedLocation?.slug,
                        system: activeSystem !== 'All' ? activeSystem : undefined,
                        method: selectedMethod,
                        starred: !starredOnly ? true : undefined,
                      },
                      false,
                    )
                  }
                  className={`inline-flex items-center gap-1 rounded-[3px] px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-[0.04em] transition cursor-pointer ${
                    starredOnly
                      ? 'bg-amber-500 text-fd-charcoal dark:bg-amber-400'
                      : 'bg-amber-500/12 text-amber-800 hover:bg-amber-500/20 dark:bg-amber-400/15 dark:text-amber-300'
                  }`}
                >
                  <Star
                    className={`h-2.5 w-2.5 ${
                      starredOnly
                        ? 'fill-fd-charcoal text-fd-charcoal'
                        : 'fill-amber-500 text-amber-500 dark:fill-amber-400 dark:text-amber-400'
                    }`}
                  />
                  <span>({starredMaterialObjects.length})</span>
                </button>
                {(
                  [
                    ['all', 'All'],
                    ['ore', 'Ores'],
                    ['roc', 'ROC'],
                    ['fps', 'FPS'],
                    ['harvest', 'Plants'],
                    ['salvage', 'Salvage'],
                  ] as const
                ).map(([cat, label]) => (
                  <button
                    key={cat}
                    onClick={() => setCategoryFilter(cat)}
                    className={`rounded-[3px] px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-[0.04em] transition cursor-pointer ${
                      categoryFilter === cat
                        ? 'bg-fd-vermilion text-fd-cream'
                        : 'bg-fd-cream-subtle text-slate-600 hover:text-fd-charcoal dark:bg-fd-steel/60 dark:text-fd-khaki dark:hover:text-fd-cream'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-2">
              {groupedSidebarMaterials.length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-500 dark:text-fd-khaki">
                  <p className="font-medium">
                    {starredOnly && starredMaterialObjects.length === 0
                      ? 'No materials starred yet. Click the ★ icon on any material here or on a Blueprint recipe.'
                      : 'No materials match the active filters.'}
                  </p>
                  <button
                    onClick={() => {
                      setSearchQuery('');
                      setCategoryFilter('all');
                      onUpdateRoute(
                        {
                          materialSlug: selectedMaterial?.slug,
                          starred: undefined,
                        },
                        false,
                      );
                    }}
                    className="mt-2 font-mono text-[11px] font-bold uppercase text-fd-vermilion hover:underline cursor-pointer"
                  >
                    {starredOnly ? 'Show All Materials' : 'Clear filters'}
                  </button>
                </div>
              ) : (
                <div className="space-y-3">
                  {groupedSidebarMaterials.map((group) => (
                    <div key={group.category}>
                      <div className="mb-1 flex items-center justify-between px-2 font-mono text-[10px] font-bold uppercase tracking-[0.08em] text-slate-500 dark:text-fd-khaki/80">
                        <span>{group.label}</span>
                        <span className="tabular-nums">{group.items.length}</span>
                      </div>
                      <div className="space-y-0.5">
                        {group.items.map((mat) => {
                          const isSelected = selectedMaterial?.slug === mat.slug;
                          const isStarred = starredSet.has(mat.slug.toLowerCase());
                          const stat = filteredStatsByMaterial.get(mat.slug);
                          const bestProb = stat
                            ? stat.maxPrimaryProb > 0
                              ? stat.maxPrimaryProb
                              : stat.maxAnyProb
                            : mat.maxGroupProbabilityPct;
                          const locCount = stat ? stat.locationSlugs.size : mat.locationCount;
                          const href = makeMiningUrl({
                            materialSlug: mat.slug,
                            locationSlug: selectedLocation?.slug,
                            system: activeSystem !== 'All' ? activeSystem : undefined,
                            method: selectedMethod,
                            starred: starredOnly || undefined,
                          });

                          return (
                            <div
                              key={mat.slug}
                              className={`flex items-center gap-1 rounded-[4px] border pr-2 transition ${
                                isSelected
                                  ? 'border-fd-vermilion/60 bg-fd-vermilion/10 text-fd-charcoal dark:border-fd-vermilion/60 dark:bg-fd-vermilion/18 dark:text-fd-cream'
                                  : 'border-transparent text-slate-700 hover:bg-fd-cream-subtle dark:text-fd-cream/90 dark:hover:bg-fd-steel/50'
                              }`}
                            >
                              <button
                                type="button"
                                onClick={() => onToggleStarredMaterial(mat.slug)}
                                aria-pressed={isStarred}
                                aria-label={
                                  isStarred
                                    ? `Unstar ${mat.name}`
                                    : `Star ${mat.name}`
                                }
                                title={
                                  isStarred
                                    ? `Remove ${mat.name} from Mining watchlist`
                                    : `Star ${mat.name} on Mining watchlist`
                                }
                                className="shrink-0 p-2 pl-2 text-slate-400 transition hover:text-amber-500 dark:text-fd-khaki/60 dark:hover:text-amber-400 cursor-pointer"
                              >
                                <Star
                                  className={`h-3.5 w-3.5 ${
                                    isStarred
                                      ? 'fill-amber-500 text-amber-500 dark:fill-amber-400 dark:text-amber-400'
                                      : ''
                                  }`}
                                />
                              </button>

                              <a
                                href={href}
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
                                  onUpdateRoute(
                                    {
                                      materialSlug: mat.slug,
                                      locationSlug: selectedLocation?.slug,
                                      system: activeSystem !== 'All' ? activeSystem : undefined,
                                      method: selectedMethod,
                                      starred: starredOnly || undefined,
                                    },
                                    false,
                                  );
                                }}
                                className="flex min-w-0 flex-1 items-center justify-between gap-2 py-2 cursor-pointer"
                              >
                                <div className="min-w-0">
                                  <div className="flex items-center gap-1.5">
                                    <span className="truncate font-display text-sm font-semibold">
                                      {mat.name}
                                    </span>
                                    {mat.difficulty && (
                                      <span
                                        className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                                          mat.difficulty === 'Easy'
                                            ? 'bg-emerald-500'
                                            : mat.difficulty === 'Medium'
                                              ? 'bg-amber-500'
                                              : mat.difficulty === 'Hard'
                                                ? 'bg-fd-vermilion'
                                                : 'bg-rose-500'
                                        }`}
                                        title={`Difficulty: ${mat.difficulty}`}
                                      />
                                    )}
                                  </div>
                                  <div className="mt-0.5 flex items-center gap-1.5 font-mono text-[10px] text-slate-500 dark:text-fd-khaki">
                                    <span className="tabular-nums">
                                      {locCount} {locCount === 1 ? 'loc' : 'locs'}
                                    </span>
                                    <span>·</span>
                                    <span className="truncate">{mat.systems.join(', ')}</span>
                                  </div>
                                </div>

                                <div className="shrink-0 text-right">
                                  <div
                                    className={`font-mono text-xs font-bold tabular-nums ${
                                      isSelected
                                        ? 'text-fd-vermilion dark:text-orange-300'
                                        : 'text-fd-olive dark:text-fd-olive-pale'
                                    }`}
                                  >
                                    {formatPct(bestProb)}
                                  </div>
                                  <div className="font-mono text-[9px] uppercase text-slate-400 dark:text-fd-khaki/70">
                                    max
                                  </div>
                                </div>
                              </a>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </aside>

        {/* Right Panel: Starred Multi-Material Finder OR Location Breakdown OR Single Material */}
        <section className="space-y-4 lg:col-span-8 xl:col-span-9">
          {isStarredOverviewMode ? (
            <div className="space-y-4">
              <div className="rounded-[6px] border border-amber-500/40 bg-fd-cream-card p-5 shadow-2xs dark:border-amber-400/35 dark:bg-fd-carbon">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <Star className="h-5 w-5 fill-amber-500 text-amber-500 dark:fill-amber-400 dark:text-amber-400" />
                      <h2 className="font-display text-xl font-bold uppercase tracking-[0.04em] text-fd-charcoal dark:text-fd-cream">
                        Best Locations for Starred Materials
                      </h2>
                    </div>
                    <p className="mt-1 text-xs text-slate-600 dark:text-fd-khaki">
                      Ranked by how many of your {starredMaterialObjects.length} starred{' '}
                      {starredMaterialObjects.length === 1 ? 'material' : 'materials'} spawn at the
                      same spot, then by combined spawn probability.
                    </p>
                  </div>
                  <label className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-fd-khaki cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={includeSecondary}
                      onChange={(e) => setIncludeSecondary(e.target.checked)}
                      className="h-3.5 w-3.5 accent-fd-vermilion cursor-pointer"
                    />
                    <span>Include secondary / companion ores</span>
                  </label>
                </div>
              </div>

              {starredMaterialObjects.length === 0 ? (
                <div className="rounded-[6px] border border-slate-200 bg-fd-cream-card p-12 text-center dark:border-fd-steel dark:bg-fd-carbon">
                  <Star className="mx-auto h-8 w-8 text-amber-500/70" />
                  <h3 className="mt-3 font-display text-lg font-bold uppercase tracking-[0.04em] text-fd-charcoal dark:text-fd-cream">
                    Your Mining Watchlist Is Empty
                  </h3>
                  <p className="mx-auto mt-1.5 max-w-md text-sm text-slate-500 dark:text-fd-khaki">
                    Star any ore, gem, or harvestable on this page or directly on a Blueprint recipe
                    to track just the materials you are currently mining.
                  </p>
                  <button
                    type="button"
                    onClick={() =>
                      onUpdateRoute(
                        {
                          materialSlug: dataset.materials[0]?.slug,
                          starred: undefined,
                        },
                        false,
                      )
                    }
                    className="mt-4 inline-flex items-center gap-1.5 rounded-[4px] bg-fd-vermilion px-4 py-2 font-display text-xs font-bold uppercase tracking-[0.06em] text-fd-cream hover:bg-fd-vermilion-hover cursor-pointer"
                  >
                    Browse All Materials
                  </button>
                </div>
              ) : starredLocationMatches.length === 0 ? (
                <div className="rounded-[6px] border border-slate-200 bg-fd-cream-card p-10 text-center text-sm text-slate-500 dark:border-fd-steel dark:bg-fd-carbon dark:text-fd-khaki">
                  No locations match your starred materials under the current System / Method
                  filters.
                </div>
              ) : (
                <div className="space-y-3">
                  {starredLocationMatches.map((entry) => {
                    const locHref = makeMiningUrl({
                      locationSlug: entry.location.slug,
                      system: entry.location.system,
                      method: selectedMethod,
                      starred: true,
                    });
                    return (
                      <div
                        key={entry.location.slug}
                        className="rounded-[6px] border border-slate-200 bg-fd-cream-card p-4 shadow-2xs dark:border-fd-steel dark:bg-fd-carbon"
                      >
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <a
                                href={locHref}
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
                                  onUpdateRoute(
                                    {
                                      materialSlug: undefined,
                                      locationSlug: entry.location.slug,
                                      system: entry.location.system,
                                      method: selectedMethod,
                                      starred: true,
                                    },
                                    false,
                                  );
                                }}
                                className="font-display text-lg font-bold text-fd-charcoal hover:text-fd-vermilion dark:text-fd-cream dark:hover:text-orange-300"
                              >
                                {entry.location.name}
                              </a>
                              <SystemBadge system={entry.location.system} />
                              <span className="rounded-[2px] border border-slate-200 bg-fd-cream-subtle px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase text-slate-600 dark:border-fd-steel dark:bg-fd-steel/60 dark:text-fd-khaki">
                                {entry.location.locationType}
                                {entry.location.parentName ? ` · ${entry.location.parentName}` : ''}
                              </span>
                            </div>

                            {entry.location.qtLandmarks && entry.location.qtLandmarks.length > 0 && (
                              <div className="mt-2 flex flex-wrap items-center gap-1.5">
                                <span className="inline-flex items-center gap-1 font-mono text-[10px] font-bold uppercase tracking-[0.06em] text-slate-500 dark:text-fd-khaki">
                                  <MapPin className="h-3 w-3 text-fd-vermilion" />
                                  QT Points:
                                </span>
                                {entry.location.qtLandmarks.map((qt) => (
                                  <span
                                    key={qt}
                                    className="rounded-[2px] border border-slate-200/90 bg-fd-cream-subtle/80 px-1.5 py-0.5 font-mono text-[10px] font-medium text-slate-700 dark:border-fd-steel dark:bg-fd-charcoal/80 dark:text-fd-cream/90"
                                  >
                                    {qt}
                                  </span>
                                ))}
                              </div>
                            )}
                          </div>

                          <div className="shrink-0 text-right">
                            <div className="inline-flex items-center gap-1.5 rounded-[3px] border border-amber-500/45 bg-amber-500/12 px-2.5 py-1 font-mono text-xs font-bold text-amber-800 dark:border-amber-400/45 dark:bg-amber-400/18 dark:text-amber-300">
                              <Star className="h-3.5 w-3.5 fill-amber-500 text-amber-500 dark:fill-amber-400 dark:text-amber-400" />
                              {entry.matchedSlugs.size} / {starredMaterialObjects.length} Starred
                            </div>
                            {entry.combinedPrimaryPct > 0 && (
                              <div className="mt-1 font-mono text-[11px] font-bold tabular-nums text-fd-vermilion dark:text-orange-300">
                                {formatPct(entry.combinedPrimaryPct)} combined primary
                              </div>
                            )}
                          </div>
                        </div>

                        <div className="mt-3 space-y-1.5 border-t border-slate-200/70 pt-3 dark:border-fd-steel/60">
                          {entry.hits.map((h, idx) => {
                            const matHref = makeMiningUrl({
                              materialSlug: h.material.slug,
                              system: entry.location.system,
                              method: selectedMethod,
                              starred: true,
                            });
                            return (
                              <div
                                key={`${h.deposit.id}-${h.material.slug}-${idx}`}
                                className="flex flex-wrap items-center justify-between gap-2 rounded-[3px] bg-fd-cream-subtle/60 px-2.5 py-1.5 font-mono text-xs dark:bg-fd-charcoal/70"
                              >
                                <div className="flex flex-wrap items-center gap-2">
                                  <a
                                    href={matHref}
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
                                      onUpdateRoute(
                                        {
                                          materialSlug: h.material.slug,
                                          locationSlug: undefined,
                                          system: entry.location.system,
                                          method: selectedMethod,
                                          starred: true,
                                        },
                                        false,
                                      );
                                    }}
                                    className="font-display text-sm font-bold text-fd-charcoal hover:text-fd-vermilion dark:text-fd-cream dark:hover:text-orange-300"
                                  >
                                    {h.material.name}
                                  </a>
                                  <span
                                    className={`inline-flex items-center rounded-[2px] border px-1.5 py-0.5 text-[10px] font-bold uppercase leading-none ${METHOD_META[h.deposit.method].badgeClass}`}
                                  >
                                    {METHOD_META[h.deposit.method].shortLabel}
                                  </span>
                                  {h.deposit.rsSignature != null && (
                                    <span className="inline-flex items-center gap-1 rounded-[2px] border border-sky-600/30 bg-sky-500/10 px-1.5 py-0.5 text-[10px] font-bold tabular-nums text-sky-800 dark:border-sky-400/35 dark:bg-sky-400/15 dark:text-sky-300">
                                      <Radio className="h-2.5 w-2.5" />
                                      {h.deposit.rsSignature.toLocaleString()}
                                    </span>
                                  )}
                                  {!h.isPrimary && (
                                    <span className="text-[10px] text-amber-700 dark:text-amber-300">
                                      secondary in {h.deposit.name}
                                    </span>
                                  )}
                                </div>

                                <div className="flex items-center gap-2.5 tabular-nums">
                                  {h.minQuality > 0 && h.maxQuality > 0 && (
                                    <span className="rounded-[2px] border border-amber-500/40 bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-bold text-amber-800 dark:border-amber-400/45 dark:bg-amber-400/15 dark:text-amber-300">
                                      Q:{h.minQuality}–{h.maxQuality}
                                    </span>
                                  )}
                                  <span className="font-bold text-fd-vermilion dark:text-orange-300">
                                    {formatPct(h.deposit.groupProbabilityPct)}
                                  </span>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          ) : isLocationBreakdownMode && selectedLocation ? (
            <LocationBreakdownPanel
              location={selectedLocation}
              activeMethod={selectedMethod}
              starredSet={starredSet}
              onToggleStar={onToggleStarredMaterial}
              expandedDepositIds={expandedDepositIds}
              onToggleExpand={toggleDepositExpand}
              onSelectMaterial={(materialSlug) =>
                onUpdateRoute(
                  {
                    materialSlug,
                    locationSlug: undefined,
                    system: selectedLocation.system,
                    method: selectedMethod,
                    starred: starredOnly || undefined,
                  },
                  false,
                )
              }
              onClearLocation={() =>
                onUpdateRoute(
                  {
                    materialSlug: starredOnly ? undefined : dataset.materials[0]?.slug,
                    locationSlug: undefined,
                    system: activeSystem !== 'All' ? activeSystem : undefined,
                    method: selectedMethod,
                    starred: starredOnly || undefined,
                  },
                  false,
                )
              }
            />
          ) : selectedMaterial ? (
            <>
              {/* Material Hero Summary Card */}
              <div className="rounded-[6px] border border-slate-200 bg-fd-cream-card p-5 shadow-2xs dark:border-fd-steel dark:bg-fd-carbon">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <Gem className="h-5 w-5 text-fd-vermilion" />
                      <h2 className="font-display text-2xl font-bold uppercase tracking-[0.03em] text-fd-charcoal dark:text-fd-cream">
                        {selectedMaterial.name}
                      </h2>
                      {selectedMaterial.displayName !== selectedMaterial.name && (
                        <span className="font-mono text-xs text-slate-500 dark:text-fd-khaki">
                          ({selectedMaterial.displayName})
                        </span>
                      )}
                      <DifficultyBadge difficulty={selectedMaterial.difficulty} />
                      <button
                        type="button"
                        onClick={() => onToggleStarredMaterial(selectedMaterial.slug)}
                        aria-pressed={starredSet.has(selectedMaterial.slug.toLowerCase())}
                        title={
                          starredSet.has(selectedMaterial.slug.toLowerCase())
                            ? `Remove ${selectedMaterial.name} from Mining watchlist`
                            : `Star ${selectedMaterial.name} to track on your Mining watchlist`
                        }
                        className={`inline-flex items-center gap-1.5 rounded-[4px] border px-2.5 py-1 font-mono text-[11px] font-bold uppercase tracking-[0.05em] transition cursor-pointer ${
                          starredSet.has(selectedMaterial.slug.toLowerCase())
                            ? 'border-amber-500/60 bg-amber-500/15 text-amber-800 hover:bg-amber-500/25 dark:border-amber-400/60 dark:bg-amber-400/20 dark:text-amber-300'
                            : 'border-slate-300 bg-fd-cream-subtle text-slate-600 hover:border-amber-500/60 hover:text-amber-700 dark:border-fd-steel dark:bg-fd-charcoal dark:text-fd-khaki dark:hover:text-amber-300'
                        }`}
                      >
                        <Star
                          className={`h-3.5 w-3.5 ${
                            starredSet.has(selectedMaterial.slug.toLowerCase())
                              ? 'fill-amber-500 text-amber-500 dark:fill-amber-400 dark:text-amber-400'
                              : ''
                          }`}
                        />
                        <span>
                          {starredSet.has(selectedMaterial.slug.toLowerCase())
                            ? 'Starred'
                            : 'Star'}
                        </span>
                      </button>
                    </div>

                    <div className="mt-2 flex flex-wrap items-center gap-1.5">
                      {selectedMaterial.methods.map((m) => (
                        <span
                          key={m}
                          className={`inline-flex items-center rounded-[2px] border px-2 py-0.5 font-mono text-[10px] font-bold uppercase leading-none ${METHOD_META[m].badgeClass}`}
                        >
                          {METHOD_META[m].label}
                        </span>
                      ))}
                      {selectedMaterial.systems.map((sys) => (
                        <SystemBadge key={sys} system={sys} />
                      ))}
                    </div>
                  </div>

                  {bestSpawnInView && (
                    <div className="rounded-[4px] border border-fd-vermilion/35 bg-fd-vermilion/8 px-3.5 py-2 text-right dark:border-fd-vermilion/45 dark:bg-fd-vermilion/15">
                      <div className="font-mono text-[10px] font-bold uppercase tracking-[0.07em] text-slate-500 dark:text-fd-khaki">
                        Best Spawn Probability
                      </div>
                      <div className="mt-0.5 font-mono text-xl font-bold tabular-nums text-fd-vermilion dark:text-orange-300">
                        {formatPct(bestSpawnInView.deposit.groupProbabilityPct)}
                      </div>
                      <div className="text-xs font-medium text-fd-charcoal dark:text-fd-cream">
                        {bestSpawnInView.location.name} ({bestSpawnInView.location.system})
                      </div>
                    </div>
                  )}
                </div>

                {/* Large Radar Signatures Strip (1x .. Nx cluster multiples) */}
                {materialSignatureGroups.length > 0 && (
                  <div className="mt-4 space-y-2.5 border-t border-slate-200/80 pt-4 dark:border-fd-steel/70">
                    {materialSignatureGroups.map((sigGroup) => (
                      <div key={`${sigGroup.method}:${sigGroup.baseRs}`}>
                        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <Radio className="h-4 w-4 text-sky-600 dark:text-sky-400" />
                            <span className="font-mono text-[11px] font-bold uppercase tracking-[0.07em] text-slate-600 dark:text-fd-khaki">
                              Radar Signatures (RS)
                            </span>
                            {materialSignatureGroups.length > 1 && (
                              <span
                                className={`inline-flex items-center rounded-[2px] border px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase leading-none ${METHOD_META[sigGroup.method].badgeClass}`}
                              >
                                {METHOD_META[sigGroup.method].shortLabel}
                              </span>
                            )}
                          </div>
                          {sigGroup.hasCluster && (
                            <span className="font-mono text-[11px] text-slate-500 dark:text-fd-khaki">
                              Base {sigGroup.baseRs.toLocaleString()} · clusters{' '}
                              {sigGroup.minCluster === sigGroup.maxCluster
                                ? `${sigGroup.minCluster} rocks`
                                : `${sigGroup.minCluster}–${sigGroup.maxCluster} rocks`}
                            </span>
                          )}
                        </div>

                        <div className="flex flex-wrap items-stretch gap-2">
                          {sigGroup.counts.map((mult) => {
                            const val = sigGroup.baseRs * mult;
                            const isClusterTier =
                              sigGroup.hasCluster &&
                              mult >= sigGroup.minCluster &&
                              mult <= sigGroup.maxCluster;
                            return (
                              <div
                                key={mult}
                                className={`flex min-w-[104px] flex-col justify-center rounded-[4px] border px-3.5 py-2 ${
                                  isClusterTier
                                    ? 'border-sky-600/45 bg-sky-500/12 dark:border-sky-400/50 dark:bg-sky-400/15'
                                    : 'border-slate-200 bg-fd-cream-subtle/80 dark:border-fd-steel dark:bg-fd-charcoal/80'
                                }`}
                                title={
                                  mult === 1
                                    ? `Single rock / node signature (${val.toLocaleString()} RS)`
                                    : `${mult}-rock cluster signature (${val.toLocaleString()} RS)`
                                }
                              >
                                <span className="font-mono text-[10px] font-bold uppercase tracking-[0.06em] text-slate-500 dark:text-fd-khaki">
                                  {mult}× {mult === 1 ? 'Rock' : 'Rocks'}
                                </span>
                                <span
                                  className={`mt-0.5 font-mono text-xl font-bold leading-none tabular-nums sm:text-2xl ${
                                    isClusterTier
                                      ? 'text-sky-700 dark:text-sky-300'
                                      : 'text-fd-charcoal dark:text-fd-cream'
                                  }`}
                                >
                                  {val.toLocaleString()}
                                </span>
                              </div>
                            );
                          })}
                          {sigGroup.overflowMax && (
                            <div className="flex flex-col justify-center rounded-[4px] border border-dashed border-slate-300 bg-fd-cream-subtle/40 px-3 py-2 font-mono text-xs text-slate-500 dark:border-fd-steel dark:bg-fd-charcoal/40 dark:text-fd-khaki">
                              <span className="text-[10px] font-bold uppercase">
                                Up to {sigGroup.overflowMax}×
                              </span>
                              <span className="mt-0.5 text-sm font-bold tabular-nums text-fd-charcoal dark:text-fd-cream">
                                {(sigGroup.baseRs * sigGroup.overflowMax).toLocaleString()}
                              </span>
                            </div>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {/* Telemetry Stats Strip */}
                <div className="mt-4 grid grid-cols-2 gap-2.5 border-t border-slate-200/80 pt-4 sm:grid-cols-3 lg:grid-cols-5 dark:border-fd-steel/70">
                  <div className="rounded-[4px] border border-slate-200/80 bg-fd-cream-subtle/60 px-3 py-2 dark:border-fd-steel/70 dark:bg-fd-charcoal/70">
                    <div className="font-mono text-[10px] uppercase tracking-[0.06em] text-slate-500 dark:text-fd-khaki">
                      Matching Locations
                    </div>
                    <div className="mt-0.5 font-mono text-sm font-bold tabular-nums text-fd-charcoal dark:text-fd-cream">
                      {new Set(materialSpawns.map((s) => s.location.slug)).size}
                      <span className="ml-1 text-xs font-normal text-slate-400 dark:text-fd-khaki/70">
                        / {selectedMaterial.locationCount} total
                      </span>
                    </div>
                  </div>

                  <div className="rounded-[4px] border border-slate-200/80 bg-fd-cream-subtle/60 px-3 py-2 dark:border-fd-steel/70 dark:bg-fd-charcoal/70">
                    <div className="font-mono text-[10px] uppercase tracking-[0.06em] text-slate-500 dark:text-fd-khaki">
                      Quality Range
                    </div>
                    <div className="mt-0.5 font-mono text-sm font-bold tabular-nums text-fd-charcoal dark:text-fd-cream">
                      {selectedMaterial.minQuality != null && selectedMaterial.maxQuality != null
                        ? `Q:${selectedMaterial.minQuality}–${selectedMaterial.maxQuality}`
                        : '—'}
                    </div>
                  </div>

                  <div className="rounded-[4px] border border-slate-200/80 bg-fd-cream-subtle/60 px-3 py-2 dark:border-fd-steel/70 dark:bg-fd-charcoal/70">
                    <div className="font-mono text-[10px] uppercase tracking-[0.06em] text-slate-500 dark:text-fd-khaki">
                      Instability
                    </div>
                    <div className="mt-0.5 font-mono text-sm font-bold tabular-nums text-fd-charcoal dark:text-fd-cream">
                      {selectedMaterial.instability != null ? selectedMaterial.instability : '—'}
                    </div>
                  </div>

                  <div className="rounded-[4px] border border-slate-200/80 bg-fd-cream-subtle/60 px-3 py-2 dark:border-fd-steel/70 dark:bg-fd-charcoal/70">
                    <div className="font-mono text-[10px] uppercase tracking-[0.06em] text-slate-500 dark:text-fd-khaki">
                      Resistance
                    </div>
                    <div className="mt-0.5 font-mono text-sm font-bold tabular-nums text-fd-charcoal dark:text-fd-cream">
                      {formatResistance(selectedMaterial.resistance)}
                    </div>
                  </div>

                  <div className="rounded-[4px] border border-slate-200/80 bg-fd-cream-subtle/60 px-3 py-2 dark:border-fd-steel/70 dark:bg-fd-charcoal/70">
                    <div className="font-mono text-[10px] uppercase tracking-[0.06em] text-slate-500 dark:text-fd-khaki">
                      Density
                    </div>
                    <div className="mt-0.5 font-mono text-sm font-bold tabular-nums text-fd-charcoal dark:text-fd-cream">
                      {selectedMaterial.density != null ? `${selectedMaterial.density} g/cm³` : '—'}
                    </div>
                  </div>
                </div>

                {/* Controls Bar: Secondary toggle + Sort */}
                <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-slate-200/80 pt-3.5 dark:border-fd-steel/70">
                  <div className="flex flex-wrap items-center gap-3">
                    <span className="font-mono text-xs font-semibold text-slate-600 dark:text-fd-khaki">
                      Showing{' '}
                      <strong className="text-fd-charcoal dark:text-fd-cream">
                        {materialSpawns.length}
                      </strong>{' '}
                      {materialSpawns.length === 1 ? 'deposit spawn' : 'deposit spawns'}
                      {activeSystem !== 'All' ? ` in ${activeSystem}` : ''}
                      {selectedLocation ? ` at ${selectedLocation.name}` : ''}
                    </span>

                    {hasSecondaryHits && (
                      <label className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-fd-khaki cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={includeSecondary}
                          onChange={(e) => setIncludeSecondary(e.target.checked)}
                          className="h-3.5 w-3.5 accent-fd-vermilion cursor-pointer"
                        />
                        <span>Include secondary / companion ores</span>
                      </label>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5">
                    <span className="font-mono text-[10px] font-bold uppercase tracking-[0.06em] text-slate-500 dark:text-fd-khaki">
                      Sort:
                    </span>
                    {(
                      [
                        ['probability', 'Probability'],
                        ['quality', 'Max Quality'],
                        ['location', 'Location'],
                      ] as const
                    ).map(([mode, label]) => (
                      <button
                        key={mode}
                        onClick={() => setSortMode(mode)}
                        className={`rounded-[3px] border px-2 py-1 font-mono text-[10px] font-bold uppercase transition cursor-pointer ${
                          sortMode === mode
                            ? 'border-fd-vermilion bg-fd-vermilion/12 text-fd-vermilion dark:text-orange-300'
                            : 'border-slate-200 bg-fd-cream-subtle text-slate-600 hover:text-fd-charcoal dark:border-fd-steel dark:bg-fd-steel/40 dark:text-fd-khaki dark:hover:text-fd-cream'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Also Lootable from Salvage & Mission Ship Cargo */}
              {(() => {
                const allLootForMat =
                  missionLootIndex.byMaterialKey.get(
                    normalizeLootMaterialKey(selectedMaterial.name),
                  ) || [];
                if (allLootForMat.length === 0) return null;
                const filteredLoot =
                  activeSystem === 'All'
                    ? allLootForMat
                    : allLootForMat.filter(
                        (e) =>
                          e.mission.systems.length === 0 ||
                          e.mission.systems.includes(activeSystem),
                      );
                const shown = filteredLoot.slice(0, 6);
                const salvageCount = filteredLoot.filter(
                  (e) => e.primarySourceKind === 'salvage',
                ).length;
                const matSlug = toUrlSlug(selectedMaterial.name);
                const matLootHref = buildAppUrl({
                  page: 'materials',
                  materialSlug: matSlug,
                  tab: 'loot',
                });

                return (
                  <div className="overflow-hidden rounded-[6px] border border-fd-vermilion/35 bg-fd-cream-card shadow-2xs dark:border-fd-vermilion/40 dark:bg-fd-carbon">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-fd-vermilion/6 px-4 py-2.5 dark:border-fd-steel dark:bg-fd-vermilion/12">
                      <div className="flex flex-wrap items-center gap-2">
                        <Package className="h-4 w-4 text-fd-vermilion" />
                        <span className="font-display text-xs font-bold uppercase tracking-[0.08em] text-fd-charcoal dark:text-fd-cream">
                          Also Lootable via Salvage &amp; Mission Cargo
                        </span>
                        <span className="rounded-[2px] border border-fd-vermilion/40 bg-fd-vermilion/12 px-1.5 py-0.5 font-mono text-[10px] font-bold text-fd-vermilion dark:text-orange-300">
                          {filteredLoot.length}{' '}
                          {filteredLoot.length === 1 ? 'mission' : 'missions'}
                          {salvageCount > 0 ? ` · ${salvageCount} Salvage` : ''}
                        </span>
                      </div>

                      <a
                        href={matLootHref}
                        onClick={(e) => {
                          if (
                            !onOpenMaterialLoot ||
                            e.metaKey ||
                            e.ctrlKey ||
                            e.shiftKey ||
                            e.altKey ||
                            e.button !== 0
                          ) {
                            return;
                          }
                          e.preventDefault();
                          onOpenMaterialLoot(matSlug);
                        }}
                        className="inline-flex items-center gap-1 font-display text-[11px] font-bold uppercase tracking-[0.06em] text-fd-vermilion hover:underline dark:text-orange-300"
                      >
                        See All {allLootForMat.length} in Materials
                        <ArrowUpRight className="h-3.5 w-3.5" />
                      </a>
                    </div>

                    {shown.length === 0 ? (
                      <div className="px-4 py-3 text-xs text-slate-500 dark:text-fd-khaki">
                        No {selectedMaterial.name} mission cargo loot in {activeSystem} (
                        {allLootForMat.length} across other systems).
                      </div>
                    ) : (
                      <div className="grid gap-2 p-3.5 sm:grid-cols-2">
                        {shown.map((entry) => {
                          const m = entry.mission;
                          const mSlug = missionSlugById?.get(m.id) || m.id;
                          const mHref = buildAppUrl({ page: 'missions', missionSlug: mSlug });
                          const meta = CARGO_LOOT_SOURCE_META[entry.primarySourceKind];
                          const firstGroup = entry.matchedGroups[0];
                          const fillLabel = firstGroup ? formatMissionCargoFill(firstGroup) : null;
                          return (
                            <a
                              key={m.id}
                              href={mHref}
                              onClick={(e) => {
                                if (
                                  !onOpenMission ||
                                  e.metaKey ||
                                  e.ctrlKey ||
                                  e.shiftKey ||
                                  e.altKey ||
                                  e.button !== 0
                                ) {
                                  return;
                                }
                                e.preventDefault();
                                onOpenMission(m, selectedMaterial.name);
                              }}
                              className="group flex items-start justify-between gap-2 rounded-[4px] border border-slate-200 bg-fd-cream-subtle/50 px-3 py-2 text-left transition hover:border-fd-vermilion dark:border-fd-steel dark:bg-fd-charcoal/70 dark:hover:border-fd-vermilion"
                            >
                              <div className="min-w-0">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span
                                    className={`rounded-[2px] border px-1 py-0.2 font-display text-[9px] font-bold uppercase ${meta.badgeClass}`}
                                  >
                                    {meta.shortLabel}
                                  </span>
                                  <span className="truncate font-display text-xs font-bold text-fd-charcoal transition group-hover:text-fd-vermilion dark:text-fd-cream">
                                    {m.title}
                                  </span>
                                </div>
                                <div className="mt-0.5 truncate font-mono text-[10px] text-slate-500 dark:text-fd-khaki">
                                  {m.factionName ? `${m.factionName} · ` : ''}
                                  {m.systems.length > 0 ? m.systems.join(', ') : 'All Systems'}
                                  {firstGroup?.shipPoolLabel ? ` · ${firstGroup.shipPoolLabel}` : ''}
                                </div>
                              </div>
                              <div className="shrink-0 text-right font-mono text-[11px] font-bold tabular-nums text-fd-vermilion dark:text-orange-300">
                                {entry.maxBoxes != null
                                  ? `${entry.maxBoxes}×`
                                  : `${entry.bestChancePct}%`}
                                {fillLabel && (
                                  <div className="text-[9px] font-normal text-slate-500 dark:text-fd-khaki">
                                    {fillLabel.replace(' cargo fill', '')}
                                  </div>
                                )}
                              </div>
                            </a>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })()}

              {/* Spawn Probability Cards */}
              {materialSpawns.length === 0 ? (
                <div className="rounded-[6px] border border-slate-200 bg-fd-cream-card p-12 text-center dark:border-fd-steel dark:bg-fd-carbon">
                  <MapPin className="mx-auto h-8 w-8 text-slate-400 dark:text-fd-khaki/60" />
                  <h3 className="mt-3 font-display text-lg font-bold uppercase tracking-[0.04em] text-fd-charcoal dark:text-fd-cream">
                    No {selectedMaterial.name} Spawns Match Current Filters
                  </h3>
                  <p className="mx-auto mt-1.5 max-w-md text-sm text-slate-500 dark:text-fd-khaki">
                    {selectedMaterial.name} spawns in{' '}
                    <strong>{selectedMaterial.systems.join(', ')}</strong> across{' '}
                    {selectedMaterial.locationCount} locations. Try widening your System, Location,
                    or Method filter.
                  </p>
                  <button
                    onClick={() =>
                      onUpdateRoute(
                        {
                          materialSlug: selectedMaterial.slug,
                          locationSlug: undefined,
                          system: undefined,
                          method: undefined,
                        },
                        false,
                      )
                    }
                    className="mt-4 inline-flex items-center gap-1.5 rounded-[4px] bg-fd-vermilion px-4 py-2 font-display text-xs font-bold uppercase tracking-[0.06em] text-fd-cream hover:bg-fd-vermilion-hover cursor-pointer"
                  >
                    Show All {selectedMaterial.name} Locations
                  </button>
                </div>
              ) : (
                <div className="space-y-2.5">
                  {materialSpawns.map((hit) => {
                    const barWidthPct = Math.max(
                      3,
                      Math.min(100, (hit.deposit.groupProbabilityPct / maxProbForBar) * 100),
                    );
                    const locationHref = makeMiningUrl({
                      locationSlug: hit.location.slug,
                      system: hit.location.system,
                      method: selectedMethod,
                    });

                    return (
                      <div
                        key={`${hit.location.slug}::${hit.deposit.id}`}
                        className="rounded-[6px] border border-slate-200 bg-fd-cream-card p-4 shadow-2xs transition hover:border-fd-olive/60 dark:border-fd-steel dark:bg-fd-carbon dark:hover:border-fd-khaki/40"
                      >
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <a
                                href={locationHref}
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
                                  onUpdateRoute(
                                    {
                                      materialSlug: undefined,
                                      locationSlug: hit.location.slug,
                                      system: hit.location.system,
                                      method: selectedMethod,
                                    },
                                    false,
                                  );
                                }}
                                className="font-display text-lg font-bold text-fd-charcoal hover:text-fd-vermilion dark:text-fd-cream dark:hover:text-orange-300"
                              >
                                {hit.location.name}
                              </a>
                              <SystemBadge system={hit.location.system} />
                              <span className="rounded-[2px] border border-slate-200 bg-fd-cream-subtle px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase text-slate-600 dark:border-fd-steel dark:bg-fd-steel/60 dark:text-fd-khaki">
                                {hit.location.locationType}
                                {hit.location.parentName ? ` · ${hit.location.parentName}` : ''}
                              </span>
                              <span
                                className={`inline-flex items-center rounded-[2px] border px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase leading-none ${METHOD_META[hit.deposit.method].badgeClass}`}
                              >
                                {METHOD_META[hit.deposit.method].shortLabel}
                              </span>
                              {hit.groupLabel.includes('—') && (
                                <span className="rounded-[2px] border border-fd-olive/35 bg-fd-olive/10 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-fd-olive dark:border-fd-olive-pale/35 dark:bg-fd-olive/25 dark:text-fd-cream">
                                  {hit.groupLabel.split('—')[1]?.trim()}
                                </span>
                              )}
                              {!hit.isPrimary && (
                                <span className="rounded-[2px] border border-amber-500/45 bg-amber-500/12 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-amber-800 dark:text-amber-300">
                                  Secondary in {hit.deposit.name}
                                </span>
                              )}
                            </div>

                            {/* Cluster & Location Link */}
                            <div className="mt-2 flex flex-wrap items-center gap-2 font-mono text-xs text-slate-600 dark:text-fd-khaki">
                              {!hit.isPrimary && hit.deposit.rsSignature != null && (
                                <span
                                  className="inline-flex items-center gap-1 rounded-[3px] border border-sky-600/30 bg-sky-500/10 px-2 py-0.5 text-[11px] font-bold tabular-nums text-sky-800 dark:border-sky-400/35 dark:bg-sky-400/15 dark:text-sky-300"
                                  title="Host deposit base Radar Signature (RS)"
                                >
                                  <Radio className="h-3 w-3" />
                                  Host RS {hit.deposit.rsSignature.toLocaleString()}
                                </span>
                              )}
                              {hit.deposit.cluster && (
                                <span
                                  className="inline-flex items-center gap-1 rounded-[3px] border border-slate-200 bg-fd-cream-subtle px-2 py-0.5 text-[11px] font-semibold tabular-nums text-slate-700 dark:border-fd-steel dark:bg-fd-steel/60 dark:text-fd-cream"
                                  title="Cluster spawn chance and rock count range"
                                >
                                  <Layers className="h-3 w-3 text-fd-olive dark:text-fd-olive-pale" />
                                  {formatPct(hit.deposit.cluster.chancePct)} cluster
                                  {hit.deposit.cluster.minSize != null &&
                                  hit.deposit.cluster.maxSize != null
                                    ? hit.deposit.cluster.minSize === hit.deposit.cluster.maxSize
                                      ? ` · ${hit.deposit.cluster.minSize} rocks`
                                      : ` · ${hit.deposit.cluster.minSize}–${hit.deposit.cluster.maxSize} rocks`
                                    : ''}
                                </span>
                              )}
                              <a
                                href={locationHref}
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
                                  onUpdateRoute(
                                    {
                                      materialSlug: undefined,
                                      locationSlug: hit.location.slug,
                                      system: hit.location.system,
                                      method: selectedMethod,
                                    },
                                    false,
                                  );
                                }}
                                className="ml-auto text-[11px] font-semibold text-fd-olive hover:text-fd-vermilion hover:underline dark:text-fd-olive-pale dark:hover:text-orange-300"
                              >
                                View all {hit.location.name} spawns →
                              </a>
                            </div>

                            {/* QT Landmarks / Stations inside belt or region */}
                            {hit.location.qtLandmarks && hit.location.qtLandmarks.length > 0 && (
                              <div className="mt-2 flex flex-wrap items-center gap-1.5">
                                <span className="inline-flex items-center gap-1 font-mono text-[10px] font-bold uppercase tracking-[0.06em] text-slate-500 dark:text-fd-khaki">
                                  <MapPin className="h-3 w-3 text-fd-vermilion" />
                                  QT Points:
                                </span>
                                {hit.location.qtLandmarks.map((qt) => (
                                  <span
                                    key={qt}
                                    className="rounded-[2px] border border-slate-200/90 bg-fd-cream-subtle/80 px-1.5 py-0.5 font-mono text-[10px] font-medium text-slate-700 dark:border-fd-steel dark:bg-fd-charcoal/80 dark:text-fd-cream/90"
                                  >
                                    {qt}
                                  </span>
                                ))}
                              </div>
                            )}
                          </div>

                          {/* Spawn Probability Readout */}
                          <div className="shrink-0 text-right">
                            <div className="font-mono text-2xl font-bold leading-none tabular-nums text-fd-vermilion dark:text-orange-300">
                              {formatPct(hit.deposit.groupProbabilityPct)}
                            </div>
                            <div className="mt-1 font-mono text-[10px] uppercase tracking-[0.04em] text-slate-500 dark:text-fd-khaki">
                              of {METHOD_META[hit.deposit.method].shortLabel} spawns
                            </div>
                            {hit.deposit.overallProbabilityPct < hit.deposit.groupProbabilityPct && (
                              <div className="font-mono text-[10px] tabular-nums text-slate-400 dark:text-fd-khaki/70">
                                {formatPct(hit.deposit.overallProbabilityPct)} overall loc
                              </div>
                            )}
                          </div>
                        </div>

                        {/* Visual Probability Bar */}
                        <div className="mt-3 h-2 w-full overflow-hidden rounded-[2px] bg-slate-200/80 dark:bg-fd-steel/70">
                          <div
                            className={`h-full rounded-[2px] transition-all ${
                              hit.isPrimary
                                ? 'bg-fd-vermilion'
                                : 'bg-amber-500/80 dark:bg-amber-400/75'
                            }`}
                            style={{ width: `${barWidthPct}%` }}
                          />
                        </div>

                        {/* Composition & Quality Bands */}
                        {hit.matchedParts.length > 0 && (
                          <div className="mt-3 space-y-1 border-t border-slate-200/70 pt-2.5 dark:border-fd-steel/60">
                            {hit.matchedParts.map((part, idx) => (
                              <div
                                key={`${part.materialSlug}-${idx}`}
                                className="flex flex-wrap items-center justify-between gap-2 rounded-[3px] bg-fd-cream-subtle/60 px-2.5 py-1 font-mono text-xs dark:bg-fd-charcoal/70"
                              >
                                <div className="flex items-center gap-2">
                                  <span className="font-semibold text-fd-charcoal dark:text-fd-cream">
                                    {part.materialName}
                                  </span>
                                  <span className="text-[11px] text-slate-500 dark:text-fd-khaki">
                                    {formatPct(part.probabilityPct)} in rock
                                  </span>
                                </div>
                                <div className="flex flex-wrap items-center gap-2.5 tabular-nums">
                                  <span className="font-semibold text-fd-charcoal dark:text-fd-cream">
                                    {part.minPct}–{part.maxPct}% vol
                                  </span>
                                  <DifficultyBadge difficulty={part.difficulty} />
                                  {part.minQuality != null && part.maxQuality != null && (
                                    <span className="inline-flex items-center gap-1 rounded-[2px] border border-amber-500/40 bg-amber-500/10 px-1.5 py-0.5 text-[11px] font-bold text-amber-800 dark:border-amber-400/45 dark:bg-amber-400/15 dark:text-amber-300">
                                      <Sparkles className="h-3 w-3" />
                                      Q:{part.minQuality}–{part.maxQuality}
                                    </span>
                                  )}
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          ) : (
            <div className="rounded-[6px] border border-slate-200 bg-fd-cream-card p-12 text-center dark:border-fd-steel dark:bg-fd-carbon">
              <Pickaxe className="mx-auto h-8 w-8 text-fd-vermilion" />
              <h2 className="mt-3 font-display text-xl font-bold uppercase tracking-[0.04em] text-fd-charcoal dark:text-fd-cream">
                Select a Material or Location
              </h2>
              <p className="mx-auto mt-1.5 max-w-md text-sm text-slate-500 dark:text-fd-khaki">
                Pick any ore, gem, harvestable, or salvage target from the left directory, or choose
                a location from the dropdown above to see full spawn probabilities.
              </p>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

// ============================================================================
// Full Location Breakdown Sub-Panel (SCMDB-style per-location spawn table)
// ============================================================================

function LocationBreakdownPanel({
  location,
  activeMethod,
  starredSet,
  onToggleStar,
  expandedDepositIds,
  onToggleExpand,
  onSelectMaterial,
  onClearLocation,
}: {
  location: MiningLocation;
  activeMethod?: MiningMethod;
  starredSet: Set<string>;
  onToggleStar: (materialSlug: string) => void;
  expandedDepositIds: Set<string>;
  onToggleExpand: (id: string) => void;
  onSelectMaterial: (materialSlug: string) => void;
  onClearLocation: () => void;
}) {
  const visibleGroups = useMemo(() => {
    return location.groups.filter((g) => !activeMethod || g.method === activeMethod);
  }, [location.groups, activeMethod]);

  return (
    <div className="space-y-4">
      <div className="rounded-[6px] border border-slate-200 bg-fd-cream-card p-5 shadow-2xs dark:border-fd-steel dark:bg-fd-carbon">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              onClick={onClearLocation}
              className="inline-flex items-center gap-1 rounded-[4px] border border-slate-200 bg-fd-cream-subtle px-2.5 py-1.5 font-display text-xs font-semibold uppercase tracking-[0.05em] text-slate-700 hover:border-fd-vermilion hover:text-fd-vermilion dark:border-fd-steel dark:bg-fd-steel/60 dark:text-fd-cream cursor-pointer"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              All Locations
            </button>
            <h2 className="font-display text-2xl font-bold uppercase tracking-[0.03em] text-fd-charcoal dark:text-fd-cream">
              {location.name}
            </h2>
            <SystemBadge system={location.system} />
            <span className="rounded-[2px] border border-slate-200 bg-fd-cream-subtle px-2 py-0.5 font-mono text-[11px] font-semibold uppercase text-slate-600 dark:border-fd-steel dark:bg-fd-steel/60 dark:text-fd-khaki">
              {location.locationType}
              {location.parentName ? ` · ${location.parentName}` : ''}
            </span>
          </div>
          <span className="font-mono text-xs text-slate-500 dark:text-fd-khaki">
            {visibleGroups.length} {visibleGroups.length === 1 ? 'spawn group' : 'spawn groups'}
          </span>
        </div>

        {location.qtLandmarks && location.qtLandmarks.length > 0 && (
          <div className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-slate-200/80 pt-3 dark:border-fd-steel/70">
            <span className="inline-flex items-center gap-1 font-mono text-[10px] font-bold uppercase tracking-[0.06em] text-slate-500 dark:text-fd-khaki">
              <MapPin className="h-3 w-3 text-fd-vermilion" />
              QT Landmarks:
            </span>
            {location.qtLandmarks.map((qt) => (
              <span
                key={qt}
                className="rounded-[2px] border border-slate-200/90 bg-fd-cream-subtle/80 px-2 py-0.5 font-mono text-[11px] font-medium text-slate-700 dark:border-fd-steel dark:bg-fd-charcoal/80 dark:text-fd-cream/90"
              >
                {qt}
              </span>
            ))}
          </div>
        )}
      </div>

      {visibleGroups.length === 0 ? (
        <div className="rounded-[6px] border border-slate-200 bg-fd-cream-card p-10 text-center text-sm text-slate-500 dark:border-fd-steel dark:bg-fd-carbon dark:text-fd-khaki">
          No spawns match the active Mining Method filter at {location.name}.
        </div>
      ) : (
        visibleGroups.map((group) => {
          const maxDepositProb = Math.max(
            20,
            ...group.deposits.map((d) => d.groupProbabilityPct),
          );
          return (
            <div
              key={group.groupName}
              className="overflow-hidden rounded-[6px] border border-slate-200 bg-fd-cream-card shadow-2xs dark:border-fd-steel dark:bg-fd-carbon"
            >
              <div className="flex items-center justify-between gap-2 border-b border-slate-200 bg-fd-cream-subtle/80 px-4 py-2.5 dark:border-fd-steel dark:bg-fd-steel/40">
                <div className="flex items-center gap-2">
                  {group.method === 'salvage' ? (
                    <Wrench className="h-4 w-4 text-slate-500 dark:text-fd-khaki" />
                  ) : (
                    <Pickaxe className="h-4 w-4 text-fd-vermilion" />
                  )}
                  <h3 className="font-display text-sm font-bold uppercase tracking-[0.06em] text-fd-charcoal dark:text-fd-cream">
                    {group.groupLabel}
                  </h3>
                  <span
                    className={`inline-flex items-center rounded-[2px] border px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase leading-none ${METHOD_META[group.method].badgeClass}`}
                  >
                    {group.deposits.length}
                  </span>
                </div>
                <span className="font-mono text-xs font-bold tabular-nums text-slate-600 dark:text-fd-khaki">
                  {formatPct(group.groupSharePct)} of location
                </span>
              </div>

              <div className="divide-y divide-slate-200/70 dark:divide-fd-steel/60">
                {group.deposits.map((dep) => {
                  const hasComp = dep.composition.length > 0;
                  const isExpanded = expandedDepositIds.has(dep.id);
                  const barPct = Math.max(
                    2,
                    Math.min(100, (dep.groupProbabilityPct / maxDepositProb) * 100),
                  );
                  const matHref = makeMiningUrl({
                    materialSlug: dep.primaryMaterialSlug,
                    system: location.system,
                    method: activeMethod,
                  });

                  const isDepositStarred = starredSet.has(dep.primaryMaterialSlug.toLowerCase());
                  return (
                    <div
                      key={dep.id}
                      className={`px-4 py-3 ${
                        isDepositStarred ? 'bg-amber-500/6 dark:bg-amber-400/8' : ''
                      }`}
                    >
                      <div className="flex flex-wrap items-center gap-3">
                        <div className="flex min-w-[200px] flex-1 items-center gap-2">
                          {hasComp ? (
                            <button
                              onClick={() => onToggleExpand(dep.id)}
                              className="rounded p-0.5 text-slate-500 hover:bg-fd-cream-subtle hover:text-fd-vermilion dark:text-fd-khaki dark:hover:bg-fd-steel cursor-pointer"
                              aria-label={isExpanded ? 'Collapse composition' : 'Expand composition'}
                            >
                              {isExpanded ? (
                                <ChevronDown className="h-4 w-4" />
                              ) : (
                                <ChevronRight className="h-4 w-4" />
                              )}
                            </button>
                          ) : (
                            <span className="w-5" />
                          )}

                          <button
                            type="button"
                            onClick={() => onToggleStar(dep.primaryMaterialSlug)}
                            aria-pressed={isDepositStarred}
                            title={
                              isDepositStarred
                                ? `Remove ${dep.name} from Mining watchlist`
                                : `Star ${dep.name} on Mining watchlist`
                            }
                            className="shrink-0 rounded p-0.5 text-slate-400 transition hover:text-amber-500 dark:text-fd-khaki/60 dark:hover:text-amber-400 cursor-pointer"
                          >
                            <Star
                              className={`h-3.5 w-3.5 ${
                                isDepositStarred
                                  ? 'fill-amber-500 text-amber-500 dark:fill-amber-400 dark:text-amber-400'
                                  : ''
                              }`}
                            />
                          </button>

                          <a
                            href={matHref}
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
                              onSelectMaterial(dep.primaryMaterialSlug);
                            }}
                            className="font-display text-sm font-bold text-fd-charcoal hover:text-fd-vermilion dark:text-fd-cream dark:hover:text-orange-300"
                          >
                            {dep.name}
                          </a>

                          {dep.rsSignature != null && (
                            <span className="inline-flex items-center gap-1 rounded-[2px] border border-sky-600/30 bg-sky-500/10 px-1.5 py-0.5 font-mono text-[10px] font-bold tabular-nums text-sky-800 dark:border-sky-400/35 dark:bg-sky-400/15 dark:text-sky-300">
                              <Radio className="h-2.5 w-2.5" />
                              {dep.rsSignature.toLocaleString()}
                            </span>
                          )}

                          {dep.cluster && (
                            <span className="rounded-[2px] border border-slate-200 bg-fd-cream-subtle px-1.5 py-0.5 font-mono text-[10px] font-semibold tabular-nums text-slate-600 dark:border-fd-steel dark:bg-fd-steel/60 dark:text-fd-khaki">
                              {formatPct(dep.cluster.chancePct)}
                              {dep.cluster.minSize != null && dep.cluster.maxSize != null
                                ? dep.cluster.minSize === dep.cluster.maxSize
                                  ? ` · ${dep.cluster.minSize}`
                                  : ` · ${dep.cluster.minSize}–${dep.cluster.maxSize}`
                                : ''}
                            </span>
                          )}
                        </div>

                        {/* Bar + Probability */}
                        <div className="flex w-full items-center gap-3 sm:w-64 md:w-80">
                          <div className="h-2 flex-1 overflow-hidden rounded-[2px] bg-slate-200/80 dark:bg-fd-steel/70">
                            <div
                              className="h-full rounded-[2px] bg-fd-vermilion"
                              style={{ width: `${barPct}%` }}
                            />
                          </div>
                          <span className="w-14 text-right font-mono text-sm font-bold tabular-nums text-fd-charcoal dark:text-fd-cream">
                            {formatPct(dep.groupProbabilityPct)}
                          </span>
                        </div>
                      </div>

                      {hasComp && isExpanded && (
                        <div className="mt-2.5 ml-7 space-y-1">
                          {dep.composition.map((part, idx) => (
                            <div
                              key={`${part.materialSlug}-${idx}`}
                              className="flex flex-wrap items-center justify-between gap-2 rounded-[3px] bg-fd-cream-subtle/70 px-2.5 py-1 font-mono text-xs dark:bg-fd-charcoal/70"
                            >
                              <a
                                href={makeMiningUrl({
                                  materialSlug: part.materialSlug,
                                  system: location.system,
                                  method: activeMethod,
                                })}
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
                                  onSelectMaterial(part.materialSlug);
                                }}
                                className="font-semibold text-fd-charcoal hover:text-fd-vermilion dark:text-fd-cream dark:hover:text-orange-300"
                              >
                                {part.materialName}
                              </a>
                              <div className="flex flex-wrap items-center gap-2.5 tabular-nums">
                                <span className="text-slate-500 dark:text-fd-khaki">
                                  {formatPct(part.probabilityPct)}
                                </span>
                                <span className="font-semibold text-fd-charcoal dark:text-fd-cream">
                                  {part.minPct}–{part.maxPct}%
                                </span>
                                <DifficultyBadge difficulty={part.difficulty} />
                                {part.minQuality != null && part.maxQuality != null && (
                                  <span className="rounded-[2px] border border-amber-500/40 bg-amber-500/10 px-1.5 py-0.5 text-[11px] font-bold text-amber-800 dark:border-amber-400/45 dark:bg-amber-400/15 dark:text-amber-300">
                                    Q:{part.minQuality}–{part.maxQuality}
                                  </span>
                                )}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })
      )}
    </div>
  );
}
