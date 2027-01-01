import {
  Award,
  BookOpen,
  Box,
  Briefcase,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Circle,
  Coins,
  ExternalLink,
  Lock,
  Minus,
  Package,
  Plus,
  RotateCcw,
  Route,
  Search,
  Sparkles,
  Terminal,
  Users,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  buildMissionLootIndex,
  evaluateMissionEligibility,
  formatDropOddsLabel,
  formatMinutesShort,
  getMissionAssociatedFactionIds,
  getMissionLootMaterialNames,
  getMissionPayoutInfo,
  getMissionRepAmount,
  getUserRankForScope,
  missionMatchesFaction,
  normalizeLootMaterialKey,
} from '../services/progression';
import { buildAppUrl, type MissionDetailTab } from '../services/router';
import {
  loadMissionsViewPrefs,
  saveMissionsViewPrefs,
  type MissionSortMode,
} from '../services/storage';
import type {
  BlueprintDefinition,
  FactionDefinition,
  MissionDefinition,
  OwnedBlueprintEntry,
  ReputationScopeDefinition,
} from '../types';

interface MissionsViewProps {
  factions: FactionDefinition[];
  missions: MissionDefinition[];
  blueprints: BlueprintDefinition[];
  missionSlugById: Map<string, string>;
  userRanks: Record<string, string>;
  ownedBlueprints: Record<string, OwnedBlueprintEntry>;
  initialFactionId?: string;
  initialLootMaterial?: string;
  onChangeFactionFilter: (factionId: string | undefined) => void;
  onChangeLootFilter?: (lootMaterial: string | undefined) => void;
  onOpenMissionDetail: (mission: MissionDefinition, tab?: MissionDetailTab) => void;
  onSetRank: (factionId: string, scopeId: string, rankId: string) => void;
  onSelectBlueprint: (blueprintId: string) => void;
  onToggleOwnedBlueprint: (blueprintId: string) => void;
  onOpenReputation: () => void;
}

const SYSTEMS = ['Stanton', 'Pyro', 'Nyx'] as const;
const PAGE_SIZE = 60;

export function MissionsView({
  factions,
  missions,
  blueprints,
  missionSlugById,
  userRanks,
  ownedBlueprints,
  initialFactionId,
  initialLootMaterial,
  onChangeFactionFilter,
  onChangeLootFilter,
  onOpenMissionDetail,
  onSetRank,
  onSelectBlueprint,
  onToggleOwnedBlueprint,
  onOpenReputation,
}: MissionsViewProps) {
  const [initialPrefs] = useState(() => loadMissionsViewPrefs());
  const startFactionId = initialFactionId || initialPrefs.selectedFactionId;
  const factionChangedOnMount = Boolean(
    initialFactionId && initialFactionId !== initialPrefs.selectedFactionId,
  );
  const [selectedFactionId, setSelectedFactionId] = useState<string>(startFactionId);
  const [selectedScopeId, setSelectedScopeId] = useState<string>(
    factionChangedOnMount ? 'all' : initialPrefs.selectedScopeId,
  );
  const [selectedSystem, setSelectedSystem] = useState<string>(initialPrefs.selectedSystem);
  const [selectedType, setSelectedType] = useState<string>(
    factionChangedOnMount ? 'all' : initialPrefs.selectedType,
  );
  const [localLootKey, setLocalLootKey] = useState<string>(
    initialLootMaterial ? normalizeLootMaterialKey(initialLootMaterial) : 'all',
  );
  const selectedLootKey = onChangeLootFilter
    ? initialLootMaterial
      ? normalizeLootMaterialKey(initialLootMaterial)
      : 'all'
    : localLootKey;
  const [openToMeOnly, setOpenToMeOnly] = useState(
    initialLootMaterial ? false : initialPrefs.openToMeOnly,
  );
  const [blueprintDropsOnly, setBlueprintDropsOnly] = useState(initialPrefs.blueprintDropsOnly);
  const [sortMode, setSortMode] = useState<MissionSortMode>(initialPrefs.sortMode);
  const [search, setSearch] = useState(initialPrefs.search);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [visibleLimit, setVisibleLimit] = useState(PAGE_SIZE);

  // Sync URL ?faction= changes (e.g. Back/Forward or navigating from Reputation/MissionDetail)
  const prevInitialFactionIdRef = useRef(initialFactionId);
  useEffect(() => {
    if (prevInitialFactionIdRef.current !== initialFactionId) {
      prevInitialFactionIdRef.current = initialFactionId;
      const next = initialFactionId || 'all';
      setSelectedFactionId(next);
      setSelectedScopeId('all');
      setSelectedType('all');
      setVisibleLimit(PAGE_SIZE);
    }
  }, [initialFactionId]);

  const applyFactionChange = (nextFactionId: string) => {
    setSelectedFactionId(nextFactionId);
    setSelectedScopeId('all');
    setSelectedType('all');
    setVisibleLimit(PAGE_SIZE);
    const urlVal = nextFactionId !== 'all' ? nextFactionId : undefined;
    prevInitialFactionIdRef.current = urlVal;
    onChangeFactionFilter(urlVal);
  };

  const applyLootChange = (nextKey: string) => {
    setLocalLootKey(nextKey);
    if (nextKey !== 'all') setOpenToMeOnly(false);
    setVisibleLimit(PAGE_SIZE);
    const urlVal = nextKey !== 'all' ? nextKey : undefined;
    onChangeLootFilter?.(urlVal);
  };

  // Persist all Missions filters & search across page navigations
  useEffect(() => {
    saveMissionsViewPrefs({
      search,
      selectedFactionId,
      selectedScopeId,
      selectedSystem,
      selectedType,
      openToMeOnly,
      blueprintDropsOnly,
      sortMode,
    });
  }, [
    search,
    selectedFactionId,
    selectedScopeId,
    selectedSystem,
    selectedType,
    openToMeOnly,
    blueprintDropsOnly,
    sortMode,
  ]);

  const hasActiveFilters =
    Boolean(search.trim()) ||
    selectedFactionId !== 'all' ||
    selectedScopeId !== 'all' ||
    selectedSystem !== 'all' ||
    selectedType !== 'all' ||
    selectedLootKey !== 'all' ||
    !openToMeOnly ||
    blueprintDropsOnly ||
    sortMode !== 'payout';

  const handleResetFilters = () => {
    setSearch('');
    applyFactionChange('all');
    applyLootChange('all');
    setSelectedSystem('all');
    setOpenToMeOnly(true);
    setBlueprintDropsOnly(false);
    setSortMode('payout');
  };

  const factionsById = useMemo(
    () => new Map(factions.map((f) => [f.id, f])),
    [factions],
  );
  const blueprintsById = useMemo(
    () => new Map(blueprints.map((b) => [b.id, b])),
    [blueprints],
  );
  const lootIndex = useMemo(() => buildMissionLootIndex(missions), [missions]);

  // Only show factions/guilds associated with at least one mission (contractor, guild, requirement, or positive rep reward)
  const missionFactions = useMemo(() => {
    const counts = new Map<string, number>();
    for (const m of missions) {
      const fids = getMissionAssociatedFactionIds(m);
      for (const fid of fids) counts.set(fid, (counts.get(fid) || 0) + 1);
    }
    return factions
      .filter((f) => (counts.get(f.id) || 0) > 0)
      .map((f) => ({ faction: f, count: counts.get(f.id) || 0 }))
      .sort((a, b) => a.faction.name.localeCompare(b.faction.name));
  }, [factions, missions]);

  const selectedFaction = selectedFactionId !== 'all' ? factionsById.get(selectedFactionId) : undefined;

  const missionTypes = useMemo(() => {
    const counts = new Map<string, number>();
    for (const m of missions) {
      if (selectedFactionId !== 'all' && !missionMatchesFaction(m, selectedFactionId)) {
        continue;
      }
      counts.set(m.missionType, (counts.get(m.missionType) || 0) + 1);
    }
    return Array.from(counts.entries()).sort((a, b) => b[1] - a[1]);
  }, [missions, selectedFactionId]);

  const evaluatedMissions = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list: Array<{
      mission: MissionDefinition;
      eligibility: ReturnType<typeof evaluateMissionEligibility>;
    }> = [];

    for (const m of missions) {
      if (selectedFactionId !== 'all' && !missionMatchesFaction(m, selectedFactionId)) {
        continue;
      }

      if (selectedScopeId !== 'all') {
        const matchesScope =
          m.rankRequirements.some((r) => r.scopeId === selectedScopeId) ||
          m.repRewards.some((r) => r.scopeId === selectedScopeId && r.amount > 0);
        if (!matchesScope) continue;
      }

      if (selectedSystem !== 'all') {
        if (m.systems.length > 0 && !m.systems.includes(selectedSystem)) continue;
      }

      if (selectedType !== 'all' && m.missionType !== selectedType) continue;
      if (blueprintDropsOnly && m.blueprintDrops.length === 0) continue;
      if (selectedLootKey !== 'all') {
        const hasLoot = (m.cargoLoot || []).some((g) =>
          g.items.some((it) => normalizeLootMaterialKey(it.name) === selectedLootKey),
        );
        if (!hasLoot) continue;
      }

      const eligibility = evaluateMissionEligibility(m, factionsById, userRanks);
      if (openToMeOnly && !eligibility.eligible) continue;

      if (q) {
        const hitTitle = m.title.toLowerCase().includes(q);
        const hitFac =
          m.factionName?.toLowerCase().includes(q) ||
          m.guildFactionName?.toLowerCase().includes(q) ||
          m.repRewards.some((r) => r.factionName.toLowerCase().includes(q));
        const hitType = m.missionType.toLowerCase().includes(q);
        const hitDesc = m.description?.toLowerCase().includes(q);
        const hitBp = m.blueprintDrops.some((d) =>
          blueprintsById.get(d.blueprintId)?.name.toLowerCase().includes(q),
        );
        const hitRank = m.rankRequirements.some((r) =>
          r.minRankName.toLowerCase().includes(q),
        );
        const hitCargoLoot = (m.cargoLoot || []).some(
          (g) =>
            g.shipPoolLabel?.toLowerCase().includes(q) ||
            g.exampleShips?.some((s) => s.toLowerCase().includes(q)) ||
            g.items.some((it) => it.name.toLowerCase().includes(q)),
        );
        if (!hitTitle && !hitFac && !hitType && !hitDesc && !hitBp && !hitRank && !hitCargoLoot) {
          continue;
        }
      }

      list.push({ mission: m, eligibility });
    }

    // Sort: eligible first, then by chosen sort mode
    list.sort((a, b) => {
      if (a.eligibility.eligible !== b.eligibility.eligible) {
        return a.eligibility.eligible ? -1 : 1;
      }

      if (sortMode === 'rep_rate' || sortMode === 'rep_amount') {
        const aRep = getMissionRepAmount(a.mission, selectedFactionId, selectedScopeId);
        const bRep = getMissionRepAmount(b.mission, selectedFactionId, selectedScopeId);
        if (sortMode === 'rep_rate') {
          const aRate =
            aRep > 0 && a.mission.estimatedMinutes && a.mission.estimatedMinutes > 0
              ? (aRep * 60) / a.mission.estimatedMinutes
              : -1;
          const bRate =
            bRep > 0 && b.mission.estimatedMinutes && b.mission.estimatedMinutes > 0
              ? (bRep * 60) / b.mission.estimatedMinutes
              : -1;
          if (aRate !== bRate) return bRate - aRate;
        }
        if (aRep !== bRep) return bRep - aRep;
      } else if (sortMode === 'fastest') {
        const aMins =
          a.mission.estimatedMinutes && a.mission.estimatedMinutes > 0
            ? a.mission.estimatedMinutes
            : Number.POSITIVE_INFINITY;
        const bMins =
          b.mission.estimatedMinutes && b.mission.estimatedMinutes > 0
            ? b.mission.estimatedMinutes
            : Number.POSITIVE_INFINITY;
        if (aMins !== bMins) return aMins - bMins;
      }

      const aUec = a.mission.rewardUec || a.mission.estimatedRewardUec || 0;
      const bUec = b.mission.rewardUec || b.mission.estimatedRewardUec || 0;
      if (aUec !== bUec) return bUec - aUec;
      if (a.mission.blueprintDrops.length !== b.mission.blueprintDrops.length) {
        return b.mission.blueprintDrops.length - a.mission.blueprintDrops.length;
      }
      return a.mission.title.localeCompare(b.mission.title);
    });

    return list;
  }, [
    missions,
    selectedFactionId,
    selectedScopeId,
    selectedSystem,
    selectedType,
    selectedLootKey,
    blueprintDropsOnly,
    openToMeOnly,
    sortMode,
    search,
    factionsById,
    userRanks,
    blueprintsById,
  ]);

  const stepScopeRank = (
    faction: FactionDefinition,
    scope: ReputationScopeDefinition,
    delta: -1 | 1,
  ) => {
    const current = getUserRankForScope(faction, scope, userRanks);
    if (!current) return;
    const nextIdx = Math.max(0, Math.min(scope.ranks.length - 1, current.rankIndex + delta));
    const nextRank = scope.ranks[nextIdx];
    if (nextRank) onSetRank(faction.id, scope.id, nextRank.id);
  };

  const visibleRows = evaluatedMissions.slice(0, visibleLimit);

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 pb-4 dark:border-fd-steel">
        <div>
          <div className="inline-flex items-center gap-2 font-display text-[11px] font-bold uppercase tracking-[0.12em] text-fd-vermilion">
            <Briefcase className="h-3.5 w-3.5" />
            <span>Contracts Database</span>
          </div>
          <h1 className="mt-1 font-display text-2xl font-bold uppercase tracking-[0.04em] text-fd-charcoal dark:text-fd-cream sm:text-3xl">
            Missions &amp; Contracts
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-fd-khaki">
            Browse all {missions.length.toLocaleString()} contracts from Data.p4k, filtered by faction, star system, blueprint drops, and your current rank.
          </p>
        </div>

        <button
          type="button"
          onClick={onOpenReputation}
          className="inline-flex items-center gap-2 rounded-[4px] border border-slate-300 bg-fd-cream-card px-3.5 py-2 font-display text-xs font-semibold uppercase tracking-[0.06em] text-fd-charcoal transition hover:border-fd-vermilion hover:text-fd-vermilion dark:border-fd-steel dark:bg-fd-carbon dark:text-fd-cream cursor-pointer"
        >
          <Award className="h-4 w-4 text-fd-vermilion" />
          Manage All Ranks
        </button>
      </div>

      {/* Filter Bar */}
      <div className="space-y-3 rounded-[6px] border border-slate-200 bg-fd-cream-card p-4 dark:border-fd-steel dark:bg-fd-carbon">
        <div className="flex flex-wrap items-center gap-2.5">
          {/* Search */}
          <div className="relative min-w-[220px] flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400 dark:text-fd-khaki" />
            <input
              type="text"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setVisibleLimit(PAGE_SIZE);
              }}
              placeholder="Search mission title, blueprint drop, rank..."
              className="w-full rounded-[4px] border border-slate-200 bg-fd-cream-subtle/60 py-2 pr-8 pl-9 text-sm text-fd-charcoal placeholder:text-slate-400 focus:border-fd-vermilion focus:outline-none dark:border-fd-steel dark:bg-fd-charcoal dark:text-fd-cream dark:placeholder:text-fd-khaki"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                className="absolute top-1/2 right-2.5 -translate-y-1/2 text-slate-400 hover:text-fd-charcoal dark:text-fd-khaki dark:hover:text-fd-cream cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          {/* Faction Select */}
          <select
            value={selectedFactionId}
            onChange={(e) => applyFactionChange(e.target.value)}
            aria-label="Filter by faction"
            className="rounded-[4px] border border-slate-200 bg-fd-cream-subtle/60 px-3 py-2 font-display text-xs font-semibold uppercase tracking-[0.04em] text-fd-charcoal focus:border-fd-vermilion focus:outline-none dark:border-fd-steel dark:bg-fd-charcoal dark:text-fd-cream cursor-pointer"
          >
            <option value="all">All Factions ({missionFactions.length})</option>
            {missionFactions.map(({ faction, count }) => (
              <option key={faction.id} value={faction.id}>
                {faction.name} ({count})
              </option>
            ))}
          </select>

          {/* Mission Type Select */}
          <select
            value={selectedType}
            onChange={(e) => {
              setSelectedType(e.target.value);
              setVisibleLimit(PAGE_SIZE);
            }}
            aria-label="Filter by mission type"
            className="rounded-[4px] border border-slate-200 bg-fd-cream-subtle/60 px-3 py-2 font-display text-xs font-semibold uppercase tracking-[0.04em] text-fd-charcoal focus:border-fd-vermilion focus:outline-none dark:border-fd-steel dark:bg-fd-charcoal dark:text-fd-cream cursor-pointer"
          >
            <option value="all">All Types</option>
            {missionTypes.map(([t, cnt]) => (
              <option key={t} value={t}>
                {t} ({cnt})
              </option>
            ))}
          </select>

          {/* Cargo Loot Material Select */}
          {lootIndex.materials.length > 0 && (
            <select
              value={selectedLootKey}
              onChange={(e) => applyLootChange(e.target.value)}
              aria-label="Filter by ship cargo loot"
              className="rounded-[4px] border border-slate-200 bg-fd-cream-subtle/60 px-3 py-2 font-display text-xs font-semibold uppercase tracking-[0.04em] text-fd-charcoal focus:border-fd-vermilion focus:outline-none dark:border-fd-steel dark:bg-fd-charcoal dark:text-fd-cream cursor-pointer"
            >
              <option value="all">All Cargo Loot</option>
              {lootIndex.materials.map((mat) => (
                <option key={mat.key} value={mat.key}>
                  Loot: {mat.name} ({mat.missionCount})
                </option>
              ))}
            </select>
          )}

          {/* Sort Mode Select */}
          <select
            value={sortMode}
            onChange={(e) => {
              setSortMode(e.target.value as MissionSortMode);
              setVisibleLimit(PAGE_SIZE);
            }}
            aria-label="Sort contracts"
            className="rounded-[4px] border border-slate-200 bg-fd-cream-subtle/60 px-3 py-2 font-display text-xs font-semibold uppercase tracking-[0.04em] text-fd-charcoal focus:border-fd-vermilion focus:outline-none dark:border-fd-steel dark:bg-fd-charcoal dark:text-fd-cream cursor-pointer"
          >
            <option value="payout">Sort: Best Payout</option>
            <option value="rep_rate">Sort: Fastest Rep / hr</option>
            <option value="rep_amount">Sort: Most Rep / Run</option>
            <option value="fastest">Sort: Shortest Time</option>
          </select>
        </div>

        {/* Second Row: System Chips + Toggles */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 pt-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setSelectedSystem('all')}
              className={`rounded-[3px] border px-2.5 py-1 font-display text-[11px] font-semibold uppercase tracking-[0.06em] transition cursor-pointer ${
                selectedSystem === 'all'
                  ? 'border-fd-vermilion bg-fd-vermilion text-fd-cream'
                  : 'border-slate-200 bg-fd-cream-subtle/60 text-slate-600 hover:border-fd-olive dark:border-fd-steel dark:bg-fd-charcoal dark:text-fd-khaki'
              }`}
            >
              All Systems
            </button>
            {SYSTEMS.map((sys) => (
              <button
                key={sys}
                type="button"
                onClick={() => setSelectedSystem(selectedSystem === sys ? 'all' : sys)}
                className={`rounded-[3px] border px-2.5 py-1 font-display text-[11px] font-semibold uppercase tracking-[0.06em] transition cursor-pointer ${
                  selectedSystem === sys
                    ? 'border-fd-vermilion bg-fd-vermilion text-fd-cream'
                    : 'border-slate-200 bg-fd-cream-subtle/60 text-slate-600 hover:border-fd-olive dark:border-fd-steel dark:bg-fd-charcoal dark:text-fd-khaki'
                }`}
              >
                {sys}
              </button>
            ))}

            {selectedFaction && selectedFaction.scopes.length > 1 && (
              <>
                <span className="mx-1 text-slate-300 dark:text-fd-steel">|</span>
                <button
                  type="button"
                  onClick={() => setSelectedScopeId('all')}
                  className={`rounded-[3px] border px-2.5 py-1 font-display text-[11px] font-semibold uppercase tracking-[0.06em] transition cursor-pointer ${
                    selectedScopeId === 'all'
                      ? 'border-fd-olive bg-fd-olive text-fd-cream'
                      : 'border-slate-200 bg-fd-cream-subtle/60 text-slate-600 dark:border-fd-steel dark:bg-fd-charcoal dark:text-fd-khaki'
                  }`}
                >
                  All Scopes
                </button>
                {selectedFaction.scopes.map((sc) => (
                  <button
                    key={sc.id}
                    type="button"
                    onClick={() => setSelectedScopeId(selectedScopeId === sc.id ? 'all' : sc.id)}
                    className={`rounded-[3px] border px-2.5 py-1 font-display text-[11px] font-semibold uppercase tracking-[0.06em] transition cursor-pointer ${
                      selectedScopeId === sc.id
                        ? 'border-fd-olive bg-fd-olive text-fd-cream'
                        : 'border-slate-200 bg-fd-cream-subtle/60 text-slate-600 dark:border-fd-steel dark:bg-fd-charcoal dark:text-fd-khaki'
                    }`}
                  >
                    {sc.name}
                  </button>
                ))}
              </>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setOpenToMeOnly((v) => !v)}
              className={`inline-flex items-center gap-1.5 rounded-[3px] border px-3 py-1 font-display text-[11px] font-semibold uppercase tracking-[0.06em] transition cursor-pointer ${
                openToMeOnly
                  ? 'border-emerald-600 bg-emerald-600/15 text-emerald-700 dark:border-emerald-500/60 dark:text-emerald-300'
                  : 'border-slate-200 bg-fd-cream-subtle/60 text-slate-600 dark:border-fd-steel dark:bg-fd-charcoal dark:text-fd-khaki'
              }`}
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
              Matches My Rank
            </button>

            <button
              type="button"
              onClick={() => setBlueprintDropsOnly((v) => !v)}
              className={`inline-flex items-center gap-1.5 rounded-[3px] border px-3 py-1 font-display text-[11px] font-semibold uppercase tracking-[0.06em] transition cursor-pointer ${
                blueprintDropsOnly
                  ? 'border-amber-500 bg-amber-500/15 text-amber-800 dark:border-amber-500/60 dark:text-amber-300'
                  : 'border-slate-200 bg-fd-cream-subtle/60 text-slate-600 dark:border-fd-steel dark:bg-fd-charcoal dark:text-fd-khaki'
              }`}
            >
              <BookOpen className="h-3.5 w-3.5" />
              Drops Blueprints
            </button>

            {hasActiveFilters && (
              <button
                type="button"
                onClick={handleResetFilters}
                className="inline-flex items-center gap-1 rounded-[3px] border border-slate-200 bg-fd-cream-subtle/60 px-2.5 py-1 font-display text-[11px] font-semibold uppercase tracking-[0.06em] text-slate-500 transition hover:border-fd-vermilion hover:text-fd-vermilion dark:border-fd-steel dark:bg-fd-charcoal dark:text-fd-khaki dark:hover:text-fd-cream cursor-pointer"
                title="Reset all mission filters"
              >
                <RotateCcw className="h-3 w-3" />
                Reset
              </button>
            )}
          </div>
        </div>

        {/* Inline Rank Adjuster when a specific Faction is selected */}
        {selectedFaction && selectedFaction.scopes.length > 0 && (
          <div className="mt-2 flex flex-wrap items-center gap-3 border-t border-slate-200 pt-3 dark:border-fd-steel">
            <span className="font-display text-[11px] font-bold uppercase tracking-[0.08em] text-slate-500 dark:text-fd-khaki">
              Your {selectedFaction.name} Rank:
            </span>
            {selectedFaction.scopes.map((sc) => {
              const cur = getUserRankForScope(selectedFaction, sc, userRanks);
              if (!cur) return null;
              return (
                <div
                  key={sc.id}
                  className="inline-flex items-center gap-2 rounded-[4px] border border-slate-200 bg-fd-cream-subtle/80 px-2.5 py-1 dark:border-fd-steel dark:bg-fd-charcoal"
                >
                  <span className="font-display text-[10px] font-semibold uppercase tracking-[0.06em] text-slate-500 dark:text-fd-khaki">
                    {sc.name}:
                  </span>
                  <button
                    type="button"
                    disabled={cur.rankIndex <= 0}
                    onClick={() => stepScopeRank(selectedFaction, sc, -1)}
                    className="rounded p-0.5 text-slate-600 hover:bg-slate-200 disabled:opacity-30 dark:text-fd-cream dark:hover:bg-fd-steel cursor-pointer"
                  >
                    <Minus className="h-3 w-3" />
                  </button>
                  <span className="font-display text-xs font-bold uppercase text-emerald-700 dark:text-emerald-400">
                    {cur.name}
                  </span>
                  <button
                    type="button"
                    disabled={cur.rankIndex >= sc.ranks.length - 1}
                    onClick={() => stepScopeRank(selectedFaction, sc, 1)}
                    className="rounded p-0.5 text-slate-600 hover:bg-slate-200 disabled:opacity-30 dark:text-fd-cream dark:hover:bg-fd-steel cursor-pointer"
                  >
                    <Plus className="h-3 w-3" />
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Results Summary */}
      <div className="flex items-center justify-between text-xs text-slate-500 dark:text-fd-khaki">
        <span>
          Showing <strong className="font-mono text-fd-charcoal dark:text-fd-cream">{visibleRows.length}</strong> of{' '}
          <strong className="font-mono text-fd-charcoal dark:text-fd-cream">
            {evaluatedMissions.length.toLocaleString()}
          </strong>{' '}
          matching contracts
          {openToMeOnly ? ' eligible at your current ranks' : ''}
        </span>
        {openToMeOnly && (
          <button
            type="button"
            onClick={() => setOpenToMeOnly(false)}
            className="text-fd-vermilion hover:underline cursor-pointer"
          >
            Show locked ranks too
          </button>
        )}
      </div>

      {/* Mission List */}
      <div className="space-y-3">
        {visibleRows.map(({ mission, eligibility }) => {
          const isExpanded = expandedId === mission.id;
          const missionSlug = missionSlugById.get(mission.id) || mission.id;
          const missionHref = buildAppUrl({ page: 'missions', missionSlug });
          return (
            <div
              key={mission.id}
              className={`rounded-[6px] border bg-fd-cream-card transition dark:bg-fd-carbon ${
                eligibility.eligible
                  ? 'border-slate-200 border-l-4 border-l-emerald-600 dark:border-fd-steel dark:border-l-emerald-500'
                  : 'border-slate-200 border-l-4 border-l-amber-500/80 opacity-90 dark:border-fd-steel dark:border-l-amber-500/70'
              }`}
            >
              <div className="p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded-[2px] border border-slate-200 bg-fd-cream-subtle px-1.5 py-0.5 font-display text-[10px] font-bold uppercase tracking-[0.06em] text-slate-600 dark:border-fd-steel dark:bg-fd-steel dark:text-fd-cream">
                        {mission.missionType}
                      </span>
                      {mission.factionName && (
                        <button
                          type="button"
                          onClick={() => {
                            if (mission.factionId) applyFactionChange(mission.factionId);
                          }}
                          className="font-display text-[11px] font-bold uppercase tracking-[0.06em] text-fd-vermilion hover:underline cursor-pointer"
                        >
                          {mission.factionName}
                        </button>
                      )}
                      {mission.guildFactionName &&
                        mission.guildFactionId !== mission.factionId && (
                          <button
                            type="button"
                            onClick={() => {
                              if (mission.guildFactionId)
                                applyFactionChange(mission.guildFactionId);
                            }}
                            className="rounded-[2px] border border-fd-olive/40 bg-fd-olive/10 px-1.5 py-0.5 font-display text-[10px] font-bold uppercase tracking-[0.05em] text-fd-olive hover:bg-fd-olive hover:text-fd-cream dark:border-fd-olive-pale/35 dark:bg-fd-olive/25 dark:text-fd-cream cursor-pointer"
                          >
                            {mission.guildFactionName}
                          </button>
                        )}
                      {mission.systems.length > 0 && (
                        <span className="font-mono text-[11px] uppercase text-slate-500 dark:text-fd-khaki">
                          · {mission.systems.join(' / ')}
                          {mission.regions && mission.regions.length > 0 && mission.regions[0] !== mission.systems[0]
                            ? ` (${mission.regions.join(', ')})`
                            : ''}
                        </span>
                      )}
                      {!mission.lawful && (
                        <span className="rounded-[2px] bg-fd-vermilion/15 px-1.5 py-0.5 font-display text-[10px] font-bold uppercase text-fd-vermilion">
                          Unlawful
                        </span>
                      )}
                    </div>

                    <a
                      href={missionHref}
                      onClick={(e) => {
                        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0)
                          return;
                        e.preventDefault();
                        onOpenMissionDetail(mission);
                      }}
                      className="mt-1 inline-block text-left font-display text-base font-bold text-fd-charcoal transition hover:text-fd-vermilion dark:text-fd-cream dark:hover:text-fd-vermilion-hover cursor-pointer"
                    >
                      {mission.title}
                    </a>
                  </div>

                  {/* Payout & Eligibility Pill */}
                  <div className="flex shrink-0 flex-wrap items-center gap-2">
                    {(() => {
                      const payout = getMissionPayoutInfo(mission);
                      if (payout.amount) {
                        return (
                          <div
                            title={
                              payout.isEstimated
                                ? 'Estimated dynamic payout'
                                : 'Fixed contract reward'
                            }
                            className="inline-flex items-center gap-1.5 rounded-[3px] border border-amber-500/35 bg-amber-500/10 px-2.5 py-1 font-mono text-xs font-bold text-amber-800 dark:text-amber-300"
                          >
                            <Coins className="h-3.5 w-3.5" />
                            {payout.isEstimated ? '~' : ''}
                            {payout.amount.toLocaleString()} aUEC
                          </div>
                        );
                      }
                      if (mission.isCalculatedReward) {
                        return (
                          <div className="inline-flex items-center gap-1.5 rounded-[3px] border border-slate-200 bg-fd-cream-subtle/70 px-2.5 py-1 font-mono text-xs text-slate-600 dark:border-fd-steel dark:bg-fd-charcoal dark:text-fd-khaki">
                            <Coins className="h-3.5 w-3.5" />
                            Dynamic aUEC
                          </div>
                        );
                      }
                      return null;
                    })()}

                    {eligibility.eligible ? (
                      <span className="inline-flex items-center gap-1 rounded-[3px] bg-emerald-600/15 px-2.5 py-1 font-display text-[11px] font-bold uppercase tracking-[0.05em] text-emerald-700 dark:text-emerald-300">
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        Eligible
                      </span>
                    ) : (
                      <div className="flex items-center gap-1.5">
                        <span className="inline-flex items-center gap-1 rounded-[3px] bg-amber-500/15 px-2.5 py-1 font-display text-[11px] font-bold uppercase tracking-[0.05em] text-amber-800 dark:text-amber-300">
                          <Lock className="h-3.5 w-3.5" />
                          Rank Locked
                        </span>
                        <a
                          href={buildAppUrl({ page: 'missions', missionSlug, tab: 'unlock' })}
                          onClick={(e) => {
                            if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0)
                              return;
                            e.preventDefault();
                            onOpenMissionDetail(mission, 'unlock');
                          }}
                          className="inline-flex items-center gap-1 rounded-[3px] border border-fd-vermilion/45 bg-fd-vermilion/10 px-2 py-1 font-display text-[10px] font-bold uppercase tracking-[0.06em] text-fd-vermilion transition hover:bg-fd-vermilion hover:text-fd-cream dark:text-red-300 dark:hover:text-fd-cream cursor-pointer"
                          title="View step-by-step reputation grind path to unlock this contract"
                        >
                          <Route className="h-3 w-3" />
                          Unlock Path
                        </a>
                      </div>
                    )}
                  </div>
                </div>

                {/* Metadata Badges: Rep Rewards, Rep/hr, Hauling SCU, Shareable, Blueprint Count */}
                <div className="mt-2.5 flex flex-wrap items-center gap-2 text-xs">
                  {mission.repRewards.map((rr, idx) => {
                    const isFocused =
                      selectedFactionId !== 'all' && rr.factionId === selectedFactionId;
                    const ratePerHr =
                      rr.amount > 0 && mission.estimatedMinutes && mission.estimatedMinutes > 0
                        ? Math.round((rr.amount * 60) / mission.estimatedMinutes)
                        : null;
                    return (
                      <span
                        key={`${rr.factionId}-${rr.scopeId}-${idx}`}
                        className={`rounded-[2px] border px-2 py-0.5 font-mono text-[11px] ${
                          isFocused
                            ? 'border-emerald-600/45 bg-emerald-600/12 font-semibold text-emerald-800 dark:border-emerald-500/45 dark:bg-emerald-500/15 dark:text-emerald-300'
                            : 'border-slate-200 bg-fd-cream-subtle/70 text-slate-700 dark:border-fd-steel dark:bg-fd-charcoal dark:text-fd-cream'
                        }`}
                      >
                        +{rr.amount} {rr.scopeName} ({rr.factionName})
                        {isFocused && ratePerHr ? ` · ~${ratePerHr}/hr` : ''}
                      </span>
                    );
                  })}

                  {mission.estimatedMinutes && mission.estimatedMinutes > 0 && (
                    <span className="rounded-[2px] border border-slate-200 bg-fd-cream-subtle/70 px-2 py-0.5 font-mono text-[11px] text-slate-500 dark:border-fd-steel dark:bg-fd-charcoal dark:text-fd-khaki">
                      ~{formatMinutesShort(mission.estimatedMinutes)}
                    </span>
                  )}

                  {mission.hauling &&
                    (mission.hauling.items && mission.hauling.items.length > 0 ? (
                      <>
                        {mission.hauling.items.slice(0, 3).map((item, idx) => {
                          const hasRange = item.maxAmount != null && item.maxAmount > item.minAmount;
                          const qtyLabel =
                            item.unit === 'SCU'
                              ? hasRange
                                ? `${item.minAmount}–${item.maxAmount} SCU`
                                : `${item.minAmount} SCU`
                              : hasRange
                                ? `${item.minAmount}–${item.maxAmount}×`
                                : `${item.minAmount}×`;
                          return (
                            <span
                              key={`${item.name}-${idx}`}
                              className="inline-flex items-center gap-1 rounded-[2px] border border-fd-olive/35 bg-fd-olive/10 px-2 py-0.5 font-mono text-[11px] text-fd-olive dark:border-fd-olive-pale/35 dark:bg-fd-olive/25 dark:text-fd-cream"
                            >
                              <Box className="h-3 w-3 shrink-0" />
                              <strong className="font-bold">{qtyLabel}</strong> {item.name}
                            </span>
                          );
                        })}
                        {mission.hauling.items.length > 3 && (
                          <span className="rounded-[2px] border border-slate-200 bg-fd-cream-subtle/70 px-1.5 py-0.5 font-mono text-[10px] text-slate-600 dark:border-fd-steel dark:bg-fd-charcoal dark:text-fd-khaki">
                            +{mission.hauling.items.length - 3} more
                          </span>
                        )}
                      </>
                    ) : mission.hauling.alternatives && mission.hauling.alternatives.length > 0 ? (
                      <span className="inline-flex items-center gap-1 rounded-[2px] border border-fd-olive/35 bg-fd-olive/10 px-2 py-0.5 font-mono text-[11px] text-fd-olive dark:border-fd-olive-pale/35 dark:bg-fd-olive/25 dark:text-fd-cream">
                        <Box className="h-3 w-3" />
                        {mission.hauling.alternatives.length} deliverable options
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 rounded-[2px] border border-fd-olive/35 bg-fd-olive/10 px-2 py-0.5 font-mono text-[11px] text-fd-olive dark:border-fd-olive-pale/35 dark:bg-fd-olive/25 dark:text-fd-cream">
                        <Box className="h-3 w-3" />
                        {mission.hauling.minScu != null
                          ? mission.hauling.maxScu &&
                            mission.hauling.maxScu !== mission.hauling.minScu
                            ? `${mission.hauling.minScu}–${mission.hauling.maxScu} SCU`
                            : `${mission.hauling.minScu} SCU`
                          : mission.hauling.cargoGrade || 'Hauling'}
                        {mission.hauling.maxBoxScu
                          ? ` (max ${mission.hauling.maxBoxScu} SCU box)`
                          : ''}
                      </span>
                    ))}

                  {(mission.acceptAt?.kind === 'career_board' ||
                    mission.acceptAt?.kind === 'notice_board') && (
                    <span className="inline-flex items-center gap-1 rounded-[2px] border border-slate-300 bg-fd-cream-subtle/80 px-2 py-0.5 font-mono text-[11px] font-semibold text-fd-charcoal dark:border-fd-steel dark:bg-fd-steel/70 dark:text-fd-cream">
                      <Terminal className="h-3 w-3 text-fd-olive dark:text-fd-olive-pale" />
                      {mission.acceptAt.primary}
                      {mission.acceptAt.reach ? ` · ${mission.acceptAt.reach}` : ''}
                    </span>
                  )}

                  {mission.canBeShared && (
                    <span className="inline-flex items-center gap-1 rounded-[2px] border border-slate-200 px-2 py-0.5 font-mono text-[11px] text-slate-500 dark:border-fd-steel dark:text-fd-khaki">
                      <Users className="h-3 w-3" />
                      Shareable
                    </span>
                  )}

                  {mission.blueprintDrops.length > 0 && (
                    <span className="inline-flex items-center gap-1 rounded-[2px] border border-emerald-500/35 bg-emerald-500/10 px-2 py-0.5 font-display text-[10px] font-bold uppercase tracking-[0.05em] text-emerald-700 dark:text-emerald-300">
                      <Sparkles className="h-3 w-3" />
                      Drops {mission.blueprintDrops.length} Blueprint{mission.blueprintDrops.length === 1 ? '' : 's'}
                    </span>
                  )}

                  {mission.cargoLoot &&
                    mission.cargoLoot.length > 0 &&
                    (() => {
                      const lootNames = getMissionLootMaterialNames(mission);
                      if (lootNames.length === 0) return null;
                      return (
                        <span
                          className="inline-flex items-center gap-1 rounded-[2px] border border-fd-vermilion/35 bg-fd-vermilion/8 px-2 py-0.5 font-mono text-[11px] font-semibold text-fd-vermilion dark:border-fd-vermilion/45 dark:bg-fd-vermilion/15 dark:text-orange-300"
                          title={`Possible ship cargo loot: ${lootNames.join(', ')}`}
                        >
                          <Package className="h-3 w-3 shrink-0" />
                          Loot: {lootNames.slice(0, 3).join(', ')}
                          {lootNames.length > 3 ? ` +${lootNames.length - 3}` : ''}
                        </span>
                      );
                    })()}
                </div>

                {/* Rank Requirements Strip */}
                {eligibility.checks.length > 0 && (
                  <div className="mt-3 grid gap-1.5 sm:grid-cols-2">
                    {eligibility.checks.map((chk, idx) => (
                      <div
                        key={`${chk.requirement.factionId}-${chk.requirement.scopeId}-${idx}`}
                        className={`flex items-center justify-between gap-2 rounded-[3px] border px-2.5 py-1.5 text-[11px] ${
                          chk.met
                            ? 'border-emerald-500/30 bg-emerald-500/5 dark:border-emerald-500/30 dark:bg-emerald-500/10'
                            : 'border-fd-vermilion/35 bg-fd-vermilion/5 dark:border-fd-vermilion/40 dark:bg-fd-vermilion/10'
                        }`}
                      >
                        <span className="font-display font-semibold uppercase tracking-[0.04em] text-slate-700 dark:text-fd-cream">
                          {chk.requirement.factionName} · {chk.requirement.scopeName}{' '}
                          <strong className="text-fd-charcoal dark:text-white">{chk.label}</strong>
                        </span>
                        <span
                          className={`shrink-0 font-display font-bold uppercase ${
                            chk.met
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-fd-vermilion dark:text-red-400'
                          }`}
                        >
                          YOU: {chk.userRankName}
                        </span>
                      </div>
                    ))}
                  </div>
                )}

                {/* Actions: Full Details Page + Inline Briefing Toggle */}
                <div className="mt-3 flex flex-wrap items-center gap-4">
                  <a
                    href={missionHref}
                    onClick={(e) => {
                      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0)
                        return;
                      e.preventDefault();
                      onOpenMissionDetail(mission);
                    }}
                    className="inline-flex items-center gap-1.5 font-display text-[11px] font-bold uppercase tracking-[0.06em] text-fd-vermilion hover:underline dark:text-fd-vermilion-hover cursor-pointer"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                    Full Details &amp; Rep Calculator
                  </a>

                  {(mission.description || mission.blueprintDrops.length > 0) && (
                    <button
                      type="button"
                      onClick={() => setExpandedId(isExpanded ? null : mission.id)}
                      className="inline-flex items-center gap-1 font-display text-[11px] font-semibold uppercase tracking-[0.05em] text-slate-500 hover:text-fd-vermilion dark:text-fd-khaki dark:hover:text-fd-cream cursor-pointer"
                    >
                      {isExpanded ? (
                        <>
                          <ChevronUp className="h-3.5 w-3.5" />
                          Hide Preview
                        </>
                      ) : (
                        <>
                          <ChevronDown className="h-3.5 w-3.5" />
                          Quick Preview{mission.blueprintDrops.length > 0 ? ` (${mission.blueprintDrops.length} BP)` : ''}
                        </>
                      )}
                    </button>
                  )}
                </div>
              </div>

              {/* Expanded Briefing & Blueprint Drops */}
              {isExpanded && (
                <div className="space-y-3 border-t border-slate-200 bg-fd-cream-subtle/50 p-4 dark:border-fd-steel dark:bg-fd-charcoal/60">
                  {mission.description && (
                    <div className="whitespace-pre-line text-xs leading-relaxed text-slate-700 dark:text-fd-cream/90">
                      {mission.description}
                    </div>
                  )}

                  {mission.blueprintDrops.length > 0 && (
                    <div>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-display text-[11px] font-bold uppercase tracking-[0.08em] text-slate-500 dark:text-fd-khaki">
                          Possible Blueprint Rewards
                        </span>
                        <span className="font-mono text-[10px] text-slate-500 dark:text-fd-khaki">
                          {
                            mission.blueprintDrops.filter(
                              (d) => Boolean(blueprintsById.get(d.blueprintId) && ownedBlueprints[d.blueprintId]),
                            ).length
                          }
                          /{mission.blueprintDrops.length} owned
                        </span>
                      </div>
                      <div className="mt-2 flex flex-wrap gap-2">
                        {mission.blueprintDrops.map((drop) => {
                          const bp = blueprintsById.get(drop.blueprintId);
                          if (!bp) return null;
                          const owned = Boolean(ownedBlueprints[bp.id]);
                          const bpHref = buildAppUrl({
                            page: 'blueprints',
                            blueprintSlug: bp.slug,
                          });
                          return (
                            <div
                              key={drop.blueprintId}
                              className={`inline-flex items-stretch overflow-hidden rounded-[3px] border text-xs transition ${
                                owned
                                  ? 'border-emerald-500/45 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300'
                                  : 'border-slate-300 bg-fd-cream-card text-fd-charcoal dark:border-fd-steel dark:bg-fd-carbon dark:text-fd-cream'
                              }`}
                            >
                              <a
                                href={bpHref}
                                onClick={(e) => {
                                  if (
                                    e.metaKey ||
                                    e.ctrlKey ||
                                    e.shiftKey ||
                                    e.altKey ||
                                    e.button !== 0
                                  )
                                    return;
                                  e.preventDefault();
                                  onSelectBlueprint(bp.id);
                                }}
                                className="inline-flex items-center gap-2 px-2.5 py-1.5 text-left transition hover:text-fd-vermilion dark:hover:text-fd-cream cursor-pointer"
                              >
                                <span className="font-medium">{bp.name}</span>
                                <span className="rounded-[2px] bg-slate-200/80 px-1.5 py-0.5 font-mono text-[10px] text-slate-600 dark:bg-fd-steel dark:text-fd-khaki">
                                  {formatDropOddsLabel(
                                    drop.poolSize,
                                    drop.weight,
                                    drop.totalWeight,
                                    drop.chance,
                                  )}
                                </span>
                              </a>
                              <button
                                type="button"
                                onClick={() => onToggleOwnedBlueprint(bp.id)}
                                aria-pressed={owned}
                                title={
                                  owned
                                    ? `Owned — click to unmark ${bp.name}`
                                    : `Click to mark ${bp.name} as owned`
                                }
                                className={`inline-flex items-center gap-1 border-l px-2 py-1.5 font-display text-[10px] font-bold uppercase tracking-[0.05em] transition cursor-pointer ${
                                  owned
                                    ? 'border-emerald-500/35 bg-emerald-600/15 text-emerald-700 hover:bg-emerald-600/25 dark:text-emerald-300 dark:hover:bg-emerald-500/30'
                                    : 'border-slate-200 bg-fd-cream-subtle/60 text-slate-500 hover:bg-emerald-600/10 hover:text-emerald-700 dark:border-fd-steel dark:bg-fd-charcoal dark:text-fd-khaki dark:hover:bg-emerald-500/15 dark:hover:text-emerald-300'
                                }`}
                              >
                                {owned ? (
                                  <>
                                    <CheckCircle2 className="h-3 w-3" />
                                    <span>Owned</span>
                                  </>
                                ) : (
                                  <>
                                    <Circle className="h-3 w-3 opacity-60" />
                                    <span>Unowned</span>
                                  </>
                                )}
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {evaluatedMissions.length > visibleLimit && (
        <div className="flex justify-center pt-2">
          <button
            type="button"
            onClick={() => setVisibleLimit((n) => n + PAGE_SIZE)}
            className="rounded-[4px] border border-slate-300 bg-fd-cream-card px-5 py-2 font-display text-xs font-semibold uppercase tracking-[0.06em] text-fd-charcoal transition hover:border-fd-vermilion hover:text-fd-vermilion dark:border-fd-steel dark:bg-fd-carbon dark:text-fd-cream cursor-pointer"
          >
            Load More ({(evaluatedMissions.length - visibleLimit).toLocaleString()} remaining)
          </button>
        </div>
      )}

      {evaluatedMissions.length === 0 && (
        <div className="rounded-[6px] border border-slate-200 bg-fd-cream-card p-10 text-center text-sm text-slate-500 dark:border-fd-steel dark:bg-fd-carbon dark:text-fd-khaki">
          No contracts match your current filters. Try toggling off <strong>Matches My Rank</strong> or broadening the system/type filter.
        </div>
      )}
    </div>
  );
}
