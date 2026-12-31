import {
  BookOpen,
  Check,
  CheckCircle2,
  Clock,
  FileSearch,
  Minus,
  Plus,
  Search,
  Star,
  X,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import {
  computeRecipeQualityBonuses,
  evaluateBlueprintEligibility,
  evaluateMissionEligibility,
  formatCraftTime,
  formatDropOddsLabel,
  getUserRankForScope,
} from '../services/progression';
import type {
  BlueprintCategory,
  BlueprintDefinition,
  FactionDefinition,
  MissionDefinition,
  OwnedBlueprintEntry,
  ReputationScopeDefinition,
} from '../types';
import { BlueprintLogScanModal } from './BlueprintLogScanModal';

interface BlueprintsViewProps {
  factions: FactionDefinition[];
  missions: MissionDefinition[];
  blueprints: BlueprintDefinition[];
  userRanks: Record<string, string>;
  ownedBlueprints: Record<string, OwnedBlueprintEntry>;
  huntingBlueprints: string[];
  lastLogScanAt?: string;
  initialFactionId?: string;
  initialBlueprintId?: string;
  onSetRank: (factionId: string, scopeId: string, rankId: string) => void;
  onToggleOwned: (blueprintId: string) => void;
  onApplyLogMatches: (
    entries: Array<{ blueprintId: string; ownedAt?: string }>,
    scannedAt: string,
  ) => void;
  onToggleHunting: (blueprintId: string) => void;
  onOpenMissionFaction: (factionId: string) => void;
}

const CATEGORY_TABS: Array<{ id: 'All' | BlueprintCategory; label: string }> = [
  { id: 'All', label: 'All' },
  { id: 'Weapons', label: 'Weapons' },
  { id: 'Armour', label: 'Armour' },
  { id: 'Ship Parts', label: 'Ship Parts' },
  { id: 'Ship Guns', label: 'Ship Guns' },
  { id: 'Ship Tools', label: 'Ship Tools' },
  { id: 'Ammo', label: 'Ammo' },
  { id: 'Utility', label: 'Utility' },
];

const SYSTEMS = ['Stanton', 'Pyro', 'Nyx'] as const;

export function BlueprintsView({
  factions,
  missions,
  blueprints,
  userRanks,
  ownedBlueprints,
  huntingBlueprints,
  lastLogScanAt,
  initialFactionId,
  initialBlueprintId,
  onSetRank,
  onToggleOwned,
  onApplyLogMatches,
  onToggleHunting,
  onOpenMissionFaction,
}: BlueprintsViewProps) {
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState<'All' | BlueprintCategory>('All');
  const [factionFilterId, setFactionFilterId] = useState<string | null>(initialFactionId || null);
  const [openToMeOnly, setOpenToMeOnly] = useState(false);
  const [includeNoMission, setIncludeNoMission] = useState(true);
  const [hideOwned, setHideOwned] = useState(false);
  const [myBlueprintsOnly, setMyBlueprintsOnly] = useState(false);

  const [selectedBpId, setSelectedBpId] = useState<string | null>(initialBlueprintId || null);
  const [materialQuality, setMaterialQuality] = useState<number>(830);
  const [missionSystemFilter, setMissionSystemFilter] = useState<string | null>(null);
  const [rightTab, setRightTab] = useState<'reputation' | 'hunting'>('reputation');
  const [scanModalOpen, setScanModalOpen] = useState(false);

  const factionsById = useMemo(
    () => new Map(factions.map((f) => [f.id, f])),
    [factions],
  );
  const missionsById = useMemo(
    () => new Map(missions.map((m) => [m.id, m])),
    [missions],
  );
  const blueprintsById = useMemo(
    () => new Map(blueprints.map((b) => [b.id, b])),
    [blueprints],
  );
  const huntingSet = useMemo(() => new Set(huntingBlueprints), [huntingBlueprints]);

  // Precompute eligibility summary for every blueprint
  const bpEligibilityMap = useMemo(() => {
    const map = new Map<string, ReturnType<typeof evaluateBlueprintEligibility>>();
    for (const bp of blueprints) {
      map.set(bp.id, evaluateBlueprintEligibility(bp, missionsById, factionsById, userRanks));
    }
    return map;
  }, [blueprints, missionsById, factionsById, userRanks]);

  // Precompute faction -> blueprint IDs (and open-to-you blueprint counts) for the right Reputation panel
  const bpFactions = useMemo(() => {
    const facTotalBps = new Map<string, Set<string>>();
    const facOpenBps = new Map<string, Set<string>>();
    const facScopeSet = new Map<string, Set<string>>();

    for (const bp of blueprints) {
      for (const src of bp.missionSources) {
        const m = missionsById.get(src.missionId);
        if (!m) continue;
        const elig = evaluateMissionEligibility(m, factionsById, userRanks).eligible;
        const fids = new Set<string>();
        if (m.factionId) fids.add(m.factionId);
        for (const req of m.rankRequirements) {
          fids.add(req.factionId);
          let scs = facScopeSet.get(req.factionId);
          if (!scs) {
            scs = new Set();
            facScopeSet.set(req.factionId, scs);
          }
          scs.add(req.scopeId);
        }
        for (const fid of fids) {
          let ts = facTotalBps.get(fid);
          if (!ts) {
            ts = new Set();
            facTotalBps.set(fid, ts);
          }
          ts.add(bp.id);
          if (elig) {
            let os = facOpenBps.get(fid);
            if (!os) {
              os = new Set();
              facOpenBps.set(fid, os);
            }
            os.add(bp.id);
          }
        }
      }
    }

    const rows: Array<{
      faction: FactionDefinition;
      scope: ReputationScopeDefinition;
      totalBps: number;
      openBps: number;
    }> = [];

    for (const f of factions) {
      const total = facTotalBps.get(f.id)?.size || 0;
      if (total === 0) continue;
      const open = facOpenBps.get(f.id)?.size || 0;
      const usedScopes = facScopeSet.get(f.id);
      const scopesToShow =
        usedScopes && usedScopes.size > 0
          ? f.scopes.filter((s) => usedScopes.has(s.id))
          : f.scopes.slice(0, 1);

      for (const sc of scopesToShow.length > 0 ? scopesToShow : f.scopes.slice(0, 1)) {
        rows.push({ faction: f, scope: sc, totalBps: total, openBps: open });
      }
    }

    return {
      rows: rows.sort((a, b) => a.faction.name.localeCompare(b.faction.name)),
      facTotalBps,
    };
  }, [blueprints, missionsById, factionsById, factions, userRanks]);

  // Filter blueprints list
  const filteredBlueprints = useMemo(() => {
    const q = search.trim().toLowerCase();
    const factionBpSet = factionFilterId ? bpFactions.facTotalBps.get(factionFilterId) : undefined;

    return blueprints.filter((bp) => {
      if (category !== 'All' && bp.category !== category) return false;
      if (factionBpSet && !factionBpSet.has(bp.id)) return false;

      const owned = Boolean(ownedBlueprints[bp.id]);
      if (myBlueprintsOnly && !owned) return false;
      if (hideOwned && owned) return false;

      const elig = bpEligibilityMap.get(bp.id);
      const hasMissions = (elig?.totalMissions || 0) > 0;
      if (!includeNoMission && !hasMissions) return false;
      if (openToMeOnly && !elig?.isOpenToUser) return false;

      if (q) {
        const hitName = bp.name.toLowerCase().includes(q);
        const hitMfr = bp.manufacturer?.toLowerCase().includes(q);
        const hitSub = bp.subType.toLowerCase().includes(q);
        const hitMat = bp.recipe.some((r) => r.materialName.toLowerCase().includes(q));
        const hitFac = bp.missionSources.some((s) =>
          missionsById.get(s.missionId)?.factionName?.toLowerCase().includes(q),
        );
        if (!hitName && !hitMfr && !hitSub && !hitMat && !hitFac) return false;
      }

      return true;
    });
  }, [
    blueprints,
    category,
    factionFilterId,
    bpFactions.facTotalBps,
    ownedBlueprints,
    myBlueprintsOnly,
    hideOwned,
    bpEligibilityMap,
    includeNoMission,
    openToMeOnly,
    search,
    missionsById,
  ]);

  // Keep a valid selected blueprint
  const selectedBp = useMemo(() => {
    if (selectedBpId && blueprintsById.has(selectedBpId)) {
      return blueprintsById.get(selectedBpId)!;
    }
    return filteredBlueprints[0] || blueprints[0] || null;
  }, [selectedBpId, blueprintsById, filteredBlueprints, blueprints]);

  const selectedBonuses = useMemo(
    () => (selectedBp ? computeRecipeQualityBonuses(selectedBp, materialQuality) : []),
    [selectedBp, materialQuality],
  );

  // Missions giving the selected blueprint
  const selectedMissionCards = useMemo(() => {
    if (!selectedBp) return [];
    return selectedBp.missionSources
      .map((src) => {
        const mission = missionsById.get(src.missionId);
        if (!mission) return null;
        if (missionSystemFilter && !mission.systems.includes(missionSystemFilter)) return null;
        const eligibility = evaluateMissionEligibility(mission, factionsById, userRanks);
        return { src, mission, eligibility };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null)
      .sort((a, b) => {
        if (a.eligibility.eligible !== b.eligibility.eligible) {
          return a.eligibility.eligible ? -1 : 1;
        }
        if (a.src.poolSize !== b.src.poolSize) return a.src.poolSize - b.src.poolSize;
        return a.mission.title.localeCompare(b.mission.title);
      });
  }, [selectedBp, missionsById, missionSystemFilter, factionsById, userRanks]);

  const ownedCount = Object.keys(ownedBlueprints).length;
  const activeFactionFilter = factionFilterId ? factionsById.get(factionFilterId) : undefined;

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

  return (
    <div className="space-y-4">
      {/* Top Toolbar */}
      <div className="space-y-3 rounded-[6px] border border-slate-200 bg-fd-cream-card p-3.5 dark:border-fd-steel dark:bg-fd-carbon">
        {/* Row 1: Search + Category Tabs */}
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative min-w-[230px] flex-1 max-w-sm">
            <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400 dark:text-fd-khaki" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search item, maker, material, or faction..."
              className="w-full rounded-[4px] border border-slate-200 bg-fd-cream-subtle/60 py-1.5 pr-8 pl-9 text-sm text-fd-charcoal placeholder:text-slate-400 focus:border-fd-vermilion focus:outline-none dark:border-fd-steel dark:bg-fd-charcoal dark:text-fd-cream dark:placeholder:text-fd-khaki"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                className="absolute top-1/2 right-2.5 -translate-y-1/2 text-slate-400 hover:text-fd-charcoal dark:text-fd-khaki cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1">
            {CATEGORY_TABS.map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setCategory(tab.id)}
                className={`rounded-[3px] border px-2.5 py-1.5 font-display text-[11px] font-semibold uppercase tracking-[0.06em] transition cursor-pointer ${
                  category === tab.id
                    ? 'border-fd-vermilion bg-fd-vermilion text-fd-cream'
                    : 'border-slate-200 bg-fd-cream-subtle/60 text-slate-600 hover:border-fd-olive hover:text-fd-charcoal dark:border-fd-steel dark:bg-fd-charcoal dark:text-fd-khaki dark:hover:text-fd-cream'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {/* Row 2: Quick Filter Chips + Scan Game Logs CTA */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-2.5 dark:border-fd-steel">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setOpenToMeOnly((v) => !v)}
              className={`rounded-[3px] border px-2.5 py-1 font-display text-[11px] font-semibold uppercase tracking-[0.06em] transition cursor-pointer ${
                openToMeOnly
                  ? 'border-emerald-600 bg-emerald-600/15 text-emerald-700 dark:border-emerald-500/60 dark:text-emerald-300'
                  : 'border-slate-200 bg-fd-cream-subtle/60 text-slate-600 dark:border-fd-steel dark:bg-fd-charcoal dark:text-fd-khaki'
              }`}
            >
              Open to Me
            </button>

            <button
              type="button"
              onClick={() => setIncludeNoMission((v) => !v)}
              className={`rounded-[3px] border px-2.5 py-1 font-display text-[11px] font-semibold uppercase tracking-[0.06em] transition cursor-pointer ${
                includeNoMission
                  ? 'border-fd-olive bg-fd-olive/15 text-fd-olive dark:border-fd-olive-light/60 dark:text-fd-cream'
                  : 'border-slate-200 bg-fd-cream-subtle/60 text-slate-600 dark:border-fd-steel dark:bg-fd-charcoal dark:text-fd-khaki'
              }`}
            >
              No Mission Too
            </button>

            <button
              type="button"
              onClick={() => {
                setHideOwned((v) => !v);
                setMyBlueprintsOnly(false);
              }}
              className={`rounded-[3px] border px-2.5 py-1 font-display text-[11px] font-semibold uppercase tracking-[0.06em] transition cursor-pointer ${
                hideOwned
                  ? 'border-fd-vermilion bg-fd-vermilion/15 text-fd-vermilion dark:text-fd-cream'
                  : 'border-slate-200 bg-fd-cream-subtle/60 text-slate-600 dark:border-fd-steel dark:bg-fd-charcoal dark:text-fd-khaki'
              }`}
            >
              Hide What I Have
            </button>

            <button
              type="button"
              onClick={() => {
                setMyBlueprintsOnly((v) => !v);
                setHideOwned(false);
              }}
              className={`inline-flex items-center gap-1.5 rounded-[3px] border px-2.5 py-1 font-display text-[11px] font-semibold uppercase tracking-[0.06em] transition cursor-pointer ${
                myBlueprintsOnly
                  ? 'border-emerald-600 bg-emerald-600 text-white'
                  : 'border-slate-200 bg-fd-cream-subtle/60 text-slate-700 dark:border-fd-steel dark:bg-fd-charcoal dark:text-fd-cream'
              }`}
            >
              My Blueprints
              <span className="rounded-[2px] bg-emerald-600/20 px-1.5 py-0.5 font-mono text-[10px] font-bold text-emerald-700 dark:text-emerald-300">
                {ownedCount}
              </span>
            </button>
          </div>

          <div className="flex items-center gap-2">
            {lastLogScanAt && (
              <span className="hidden font-mono text-[10px] text-slate-500 dark:text-fd-khaki lg:inline">
                Last scan: {new Date(lastLogScanAt).toLocaleDateString()}
              </span>
            )}
            <button
              type="button"
              onClick={() => setScanModalOpen(true)}
              className="inline-flex items-center gap-2 rounded-[4px] bg-fd-vermilion px-3.5 py-1.5 font-display text-xs font-bold uppercase tracking-[0.06em] text-fd-cream shadow-xs transition hover:bg-fd-vermilion-hover cursor-pointer"
            >
              <FileSearch className="h-3.5 w-3.5" />
              Scan Game Logs
            </button>
          </div>
        </div>
      </div>

      {/* Main 3-Column Workbench */}
      <div className="grid gap-4 lg:grid-cols-12">
        {/* Column 1: Blueprints List */}
        <div className="flex flex-col rounded-[6px] border border-slate-200 bg-fd-cream-card dark:border-fd-steel dark:bg-fd-carbon lg:col-span-3 lg:h-[calc(100vh-270px)] lg:min-h-[540px]">
          <div className="border-b border-slate-200 p-3 dark:border-fd-steel">
            <div className="flex items-center justify-between">
              <span className="font-mono text-[11px] font-semibold uppercase tracking-[0.06em] text-slate-500 dark:text-fd-khaki">
                {filteredBlueprints.length.toLocaleString()} Blueprints
              </span>
              {activeFactionFilter && (
                <button
                  type="button"
                  onClick={() => setFactionFilterId(null)}
                  className="inline-flex items-center gap-1 rounded-[2px] border border-fd-vermilion/50 bg-fd-vermilion/10 px-2 py-0.5 font-display text-[10px] font-bold uppercase tracking-[0.05em] text-fd-vermilion cursor-pointer"
                >
                  {activeFactionFilter.name}
                  <X className="h-3 w-3" />
                </button>
              )}
            </div>
          </div>

          <div className="flex-1 divide-y divide-slate-200/70 overflow-y-auto dark:divide-fd-steel/60">
            {filteredBlueprints.slice(0, 250).map((bp) => {
              const isSelected = selectedBp?.id === bp.id;
              const isOwned = Boolean(ownedBlueprints[bp.id]);
              const isHunting = huntingSet.has(bp.id);
              const elig = bpEligibilityMap.get(bp.id);

              return (
                <div
                  key={bp.id}
                  onClick={() => setSelectedBpId(bp.id)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setSelectedBpId(bp.id);
                    }
                  }}
                  className={`flex items-center justify-between gap-2 px-3 py-2.5 transition cursor-pointer ${
                    isSelected
                      ? 'bg-fd-vermilion/10 ring-1 ring-inset ring-fd-vermilion/50 dark:bg-fd-steel/90'
                      : 'hover:bg-fd-cream-subtle/60 dark:hover:bg-fd-steel/40'
                  }`}
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <span
                      className={`h-2 w-2 shrink-0 rounded-full ${
                        isOwned
                          ? 'bg-sky-500'
                          : elig?.isOpenToUser
                            ? 'bg-emerald-500'
                            : (elig?.totalMissions || 0) > 0
                              ? 'bg-amber-500'
                              : 'bg-slate-400/50'
                      }`}
                      title={
                        isOwned
                          ? 'Owned'
                          : elig?.isOpenToUser
                            ? 'Mission open to you'
                            : (elig?.totalMissions || 0) > 0
                              ? 'Mission rank locked'
                              : 'No mission drop'
                      }
                    />
                    <div className="min-w-0">
                      <div className="truncate text-xs font-semibold text-fd-charcoal dark:text-fd-cream">
                        {bp.name}
                      </div>
                      <div className="truncate font-mono text-[10px] uppercase text-slate-500 dark:text-fd-khaki">
                        {bp.subType}
                        {bp.size ? ` · S${bp.size}` : ''}
                        {bp.grade ? ` · ${bp.grade}` : ''}
                      </div>
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-1.5">
                    {elig?.lowestRankName && (
                      <span className="hidden max-w-[78px] truncate font-display text-[9px] font-semibold uppercase tracking-[0.04em] text-slate-500 dark:text-fd-khaki xl:inline">
                        {elig.lowestRankName}
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onToggleHunting(bp.id);
                      }}
                      className={`rounded p-0.5 transition cursor-pointer ${
                        isHunting
                          ? 'text-amber-500'
                          : 'text-slate-300 hover:text-amber-500 dark:text-fd-steel dark:hover:text-amber-400'
                      }`}
                      title={isHunting ? 'Remove from Hunting list' : 'Add to Hunting list'}
                    >
                      <Star className={`h-3.5 w-3.5 ${isHunting ? 'fill-current' : ''}`} />
                    </button>
                  </div>
                </div>
              );
            })}
            {filteredBlueprints.length > 250 && (
              <div className="p-3 text-center font-mono text-[11px] text-slate-500 dark:text-fd-khaki">
                Showing first 250 of {filteredBlueprints.length.toLocaleString()} — refine search or category to narrow down.
              </div>
            )}
            {filteredBlueprints.length === 0 && (
              <div className="p-6 text-center text-xs text-slate-500 dark:text-fd-khaki">
                No blueprints match these filters.
              </div>
            )}
          </div>
        </div>

        {/* Column 2: Selected Blueprint Details + Recipe + Material Quality Simulator */}
        <div className="space-y-4 lg:col-span-5 lg:h-[calc(100vh-270px)] lg:min-h-[540px] lg:overflow-y-auto lg:pr-1">
          {selectedBp ? (
            <>
              {/* Item Card */}
              <div className="rounded-[6px] border border-slate-200 bg-fd-cream-card p-4 dark:border-fd-steel dark:bg-fd-carbon">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="rounded-[2px] border border-slate-200 bg-fd-cream-subtle px-1.5 py-0.5 font-display text-[10px] font-bold uppercase tracking-[0.06em] text-slate-600 dark:border-fd-steel dark:bg-fd-steel dark:text-fd-cream">
                        {selectedBp.category}
                      </span>
                      <span className="font-mono text-[11px] uppercase text-slate-500 dark:text-fd-khaki">
                        {selectedBp.subType}
                        {selectedBp.size ? ` · S${selectedBp.size}` : ''}
                        {selectedBp.grade ? ` · Grade ${selectedBp.grade}` : ''}
                        {selectedBp.itemClass ? ` · ${selectedBp.itemClass}` : ''}
                      </span>
                    </div>
                    <h2 className="mt-1.5 font-display text-xl font-bold text-fd-charcoal dark:text-fd-cream">
                      {selectedBp.name}
                    </h2>
                    {selectedBp.manufacturer && (
                      <div className="font-display text-xs font-semibold uppercase tracking-[0.08em] text-slate-500 dark:text-fd-khaki">
                        {selectedBp.manufacturer}
                      </div>
                    )}
                  </div>
                </div>

                {/* Hunt & Owned Action Buttons */}
                <div className="mt-3.5 grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => onToggleHunting(selectedBp.id)}
                    className={`inline-flex items-center justify-center gap-2 rounded-[4px] border px-3 py-2 font-display text-xs font-bold uppercase tracking-[0.06em] transition cursor-pointer ${
                      huntingSet.has(selectedBp.id)
                        ? 'border-amber-500 bg-amber-500/15 text-amber-700 dark:text-amber-300'
                        : 'border-slate-300 bg-fd-cream-subtle/60 text-slate-700 hover:border-amber-500 dark:border-fd-steel dark:bg-fd-charcoal dark:text-fd-cream'
                    }`}
                  >
                    <Star
                      className={`h-3.5 w-3.5 ${huntingSet.has(selectedBp.id) ? 'fill-current' : ''}`}
                    />
                    {huntingSet.has(selectedBp.id) ? 'Hunting' : 'Hunt This'}
                  </button>

                  <button
                    type="button"
                    onClick={() => onToggleOwned(selectedBp.id)}
                    className={`inline-flex items-center justify-center gap-2 rounded-[4px] border px-3 py-2 font-display text-xs font-bold uppercase tracking-[0.06em] transition cursor-pointer ${
                      ownedBlueprints[selectedBp.id]
                        ? 'border-emerald-600 bg-emerald-600/15 text-emerald-700 dark:border-emerald-500 dark:text-emerald-300'
                        : 'border-slate-300 bg-fd-cream-subtle/60 text-slate-700 hover:border-emerald-500 dark:border-fd-steel dark:bg-fd-charcoal dark:text-fd-cream'
                    }`}
                  >
                    {ownedBlueprints[selectedBp.id] ? (
                      <>
                        <Check className="h-3.5 w-3.5" />
                        I Have It
                      </>
                    ) : (
                      "Don't Have It"
                    )}
                  </button>
                </div>

                {/* Stats Grid */}
                {selectedBp.stats && selectedBp.stats.length > 0 && (
                  <div className="mt-4 grid grid-cols-2 gap-2.5 border-t border-slate-200 pt-3.5 sm:grid-cols-3 dark:border-fd-steel">
                    {selectedBp.stats.map((st) => (
                      <div key={st.label}>
                        <div className="font-display text-[10px] font-semibold uppercase tracking-[0.06em] text-slate-500 dark:text-fd-khaki">
                          {st.label}
                        </div>
                        <div className="mt-0.5 font-mono text-xs font-bold text-fd-charcoal dark:text-fd-cream">
                          {st.value}
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {selectedBp.description && (
                  <p className="mt-3.5 border-t border-slate-200 pt-3 text-xs leading-relaxed text-slate-600 dark:border-fd-steel dark:text-fd-khaki">
                    {selectedBp.description}
                  </p>
                )}
              </div>

              {/* Recipe & Quality Card */}
              <div className="rounded-[6px] border border-slate-200 bg-fd-cream-card p-4 dark:border-fd-steel dark:bg-fd-carbon">
                <div className="flex items-center justify-between border-b border-slate-200 pb-2.5 dark:border-fd-steel">
                  <h3 className="font-display text-sm font-bold uppercase tracking-[0.08em] text-fd-charcoal dark:text-fd-cream">
                    Recipe
                  </h3>
                  <div className="inline-flex items-center gap-1.5 font-mono text-[11px] uppercase text-slate-500 dark:text-fd-khaki">
                    <Clock className="h-3.5 w-3.5" />
                    CRAFTS IN {formatCraftTime(selectedBp.craftTimeSeconds)} · {selectedBp.recipe.length} SLOTS
                  </div>
                </div>

                {selectedBp.recipe.length > 0 ? (
                  <div className="mt-3 space-y-2">
                    {selectedBp.recipe.map((slot, idx) => (
                      <div
                        key={`${slot.slotName}-${slot.materialName}-${idx}`}
                        className="flex items-center justify-between gap-3 rounded-[4px] border border-slate-200 bg-fd-cream-subtle/50 px-3 py-2.5 dark:border-fd-steel dark:bg-fd-charcoal/70"
                      >
                        <div>
                          <div className="font-display text-[10px] font-semibold uppercase tracking-[0.08em] text-slate-500 dark:text-fd-khaki">
                            {slot.slotName}
                            {slot.minQuality > 0 ? ` · MIN Q${slot.minQuality}` : ''}
                          </div>
                          <div className="text-sm font-semibold text-fd-charcoal dark:text-fd-cream">
                            {slot.materialName}
                          </div>
                        </div>
                        <div className="font-mono text-sm font-bold text-fd-charcoal dark:text-fd-cream">
                          {slot.kind === 'resource'
                            ? `${slot.scu ?? 0} SCU`
                            : `× ${slot.quantity ?? 1}`}
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="mt-3 text-xs text-slate-500 dark:text-fd-khaki">
                    No crafting materials recorded for this blueprint.
                  </p>
                )}

                {/* Quality of Your Materials Slider */}
                {selectedBonuses.length > 0 && (
                  <div className="mt-4 border-t border-slate-200 pt-3.5 dark:border-fd-steel">
                    <div className="flex items-center justify-between">
                      <label
                        htmlFor="bp-quality-slider"
                        className="font-display text-[11px] font-bold uppercase tracking-[0.08em] text-slate-600 dark:text-fd-khaki"
                      >
                        Quality of Your Materials
                      </label>
                      <span className="font-mono text-base font-bold text-fd-charcoal dark:text-fd-cream">
                        {materialQuality}
                      </span>
                    </div>
                    <input
                      id="bp-quality-slider"
                      type="range"
                      min={0}
                      max={1000}
                      step={5}
                      value={materialQuality}
                      onChange={(e) => setMaterialQuality(Number(e.target.value))}
                      className="mt-2 w-full accent-fd-vermilion cursor-pointer"
                    />
                    <div className="mt-3 grid grid-cols-2 gap-x-4 gap-y-1.5">
                      {selectedBonuses.map((b) => {
                        const positive = b.deltaPercent >= 0;
                        const sign = positive ? '+' : '';
                        return (
                          <div
                            key={b.propertyKey}
                            className="flex items-center justify-between text-xs"
                          >
                            <span className="truncate font-display text-[11px] uppercase tracking-[0.04em] text-slate-500 dark:text-fd-khaki">
                              {b.propertyName}
                            </span>
                            <span
                              className={`font-mono font-bold ${
                                b.deltaPercent > 0.05
                                  ? 'text-emerald-700 dark:text-emerald-400'
                                  : b.deltaPercent < -0.05
                                    ? 'text-fd-vermilion dark:text-red-400'
                                    : 'text-slate-600 dark:text-fd-cream'
                              }`}
                            >
                              {sign}
                              {b.deltaPercent.toFixed(1)}%
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            </>
          ) : (
            <div className="rounded-[6px] border border-slate-200 bg-fd-cream-card p-8 text-center text-sm text-slate-500 dark:border-fd-steel dark:bg-fd-carbon dark:text-fd-khaki">
              Select a blueprint to view its recipe and mission sources.
            </div>
          )}
        </div>

        {/* Column 3: Missions That Give It + Hunting/Reputation Switcher */}
        <div className="flex flex-col gap-4 lg:col-span-4 lg:h-[calc(100vh-270px)] lg:min-h-[540px]">
          {/* Missions That Give It */}
          <div className="flex min-h-[240px] flex-1 flex-col overflow-hidden rounded-[6px] border border-slate-200 bg-fd-cream-card dark:border-fd-steel dark:bg-fd-carbon">
            <div className="border-b border-slate-200 p-3 dark:border-fd-steel">
              <div className="flex items-center justify-between">
                <h3 className="font-display text-xs font-bold uppercase tracking-[0.08em] text-fd-charcoal dark:text-fd-cream">
                  Missions That Give It
                </h3>
                <span className="font-mono text-xs font-bold text-slate-500 dark:text-fd-khaki">
                  {selectedMissionCards.length}
                </span>
              </div>
              <div className="mt-2 flex items-center gap-1.5">
                {SYSTEMS.map((sys) => (
                  <button
                    key={sys}
                    type="button"
                    onClick={() =>
                      setMissionSystemFilter((prev) => (prev === sys ? null : sys))
                    }
                    className={`rounded-[2px] border px-2 py-0.5 font-display text-[10px] font-semibold uppercase tracking-[0.06em] transition cursor-pointer ${
                      missionSystemFilter === sys
                        ? 'border-fd-vermilion bg-fd-vermilion text-fd-cream'
                        : 'border-slate-200 bg-fd-cream-subtle/70 text-slate-600 dark:border-fd-steel dark:bg-fd-charcoal dark:text-fd-khaki'
                    }`}
                  >
                    {sys}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex-1 space-y-2.5 overflow-y-auto p-3">
              {selectedMissionCards.length > 0 ? (
                selectedMissionCards.map(({ src, mission, eligibility }) => {
                  const totalRep = mission.repRewards.reduce((sum, r) => sum + r.amount, 0);
                  return (
                    <div
                      key={mission.id}
                      className={`rounded-[4px] border bg-fd-cream-subtle/40 p-3 dark:bg-fd-charcoal/70 ${
                        eligibility.eligible
                          ? 'border-slate-200 border-l-3 border-l-emerald-600 dark:border-fd-steel dark:border-l-emerald-500'
                          : 'border-slate-200 border-l-3 border-l-amber-500 dark:border-fd-steel dark:border-l-amber-500'
                      }`}
                    >
                      <div className="text-xs font-bold text-fd-charcoal dark:text-fd-cream">
                        {mission.title}
                      </div>
                      {mission.factionName && (
                        <button
                          type="button"
                          onClick={() => {
                            if (mission.factionId) onOpenMissionFaction(mission.factionId);
                          }}
                          className="mt-0.5 font-display text-[10px] font-semibold uppercase tracking-[0.06em] text-fd-vermilion hover:underline cursor-pointer"
                        >
                          {mission.factionName}
                        </button>
                      )}

                      <div className="mt-2 flex flex-wrap items-center gap-1.5">
                        <span className="rounded-[2px] border border-slate-300 bg-fd-cream-card px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase text-fd-charcoal dark:border-fd-steel dark:bg-fd-carbon dark:text-fd-cream">
                          {formatDropOddsLabel(src.poolSize, src.weight, src.totalWeight, src.chance)}
                        </span>
                        {totalRep > 0 && (
                          <span className="rounded-[2px] border border-slate-300 bg-fd-cream-card px-1.5 py-0.5 font-mono text-[10px] text-slate-600 dark:border-fd-steel dark:bg-fd-carbon dark:text-fd-khaki">
                            +{totalRep} REP
                          </span>
                        )}
                        {mission.systems.length > 0 && (
                          <span className="font-mono text-[10px] uppercase text-slate-500 dark:text-fd-khaki">
                            {mission.systems.join(' / ')}
                          </span>
                        )}
                      </div>

                      {eligibility.checks.length > 0 && (
                        <div className="mt-2 space-y-1">
                          {eligibility.checks.map((chk, idx) => (
                            <div
                              key={`${chk.requirement.factionId}-${chk.requirement.scopeId}-${idx}`}
                              className={`flex items-center justify-between gap-2 rounded-[3px] border px-2 py-1 text-[10px] ${
                                chk.met
                                  ? 'border-emerald-500/30 bg-emerald-500/5 dark:bg-emerald-500/10'
                                  : 'border-fd-vermilion/35 bg-fd-vermilion/5 dark:bg-fd-vermilion/10'
                              }`}
                            >
                              <span className="truncate font-display uppercase tracking-[0.04em] text-slate-600 dark:text-fd-khaki">
                                {chk.requirement.factionName} · {chk.requirement.scopeName}{' '}
                                <strong className="text-fd-charcoal dark:text-fd-cream">
                                  {chk.label}
                                </strong>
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
                    </div>
                  );
                })
              ) : (
                <div className="flex h-full flex-col items-center justify-center p-4 text-center text-xs text-slate-500 dark:text-fd-khaki">
                  <BookOpen className="mb-1.5 h-5 w-5 opacity-40" />
                  {selectedBp && selectedBp.missionSources.length > 0
                    ? `No missions in ${missionSystemFilter} drop this blueprint.`
                    : 'Not currently linked to a contract reward pool (may be looted, purchased, or default-unlocked).'}
                </div>
              )}
            </div>
          </div>

          {/* Right Bottom Panel: Hunting | Reputation */}
          <div className="flex h-[270px] flex-col overflow-hidden rounded-[6px] border border-slate-200 bg-fd-cream-card dark:border-fd-steel dark:bg-fd-carbon">
            <div className="grid grid-cols-2 border-b border-slate-200 dark:border-fd-steel">
              <button
                type="button"
                onClick={() => setRightTab('hunting')}
                className={`flex items-center justify-center gap-1.5 py-2 font-display text-[11px] font-bold uppercase tracking-[0.07em] transition cursor-pointer ${
                  rightTab === 'hunting'
                    ? 'border-b-2 border-fd-vermilion bg-fd-cream-subtle/60 text-fd-charcoal dark:bg-fd-steel/70 dark:text-fd-cream'
                    : 'text-slate-500 hover:text-fd-charcoal dark:text-fd-khaki dark:hover:text-fd-cream'
                }`}
              >
                Hunting
                <span className="rounded-[2px] bg-amber-500/20 px-1.5 py-0.5 font-mono text-[10px] font-bold text-amber-700 dark:text-amber-300">
                  {huntingBlueprints.length}
                </span>
              </button>
              <button
                type="button"
                onClick={() => setRightTab('reputation')}
                className={`py-2 font-display text-[11px] font-bold uppercase tracking-[0.07em] transition cursor-pointer ${
                  rightTab === 'reputation'
                    ? 'border-b-2 border-fd-vermilion bg-fd-cream-subtle/60 text-fd-charcoal dark:bg-fd-steel/70 dark:text-fd-cream'
                    : 'text-slate-500 hover:text-fd-charcoal dark:text-fd-khaki dark:hover:text-fd-cream'
                }`}
              >
                Reputation
              </button>
            </div>

            {rightTab === 'reputation' ? (
              <div className="flex-1 space-y-2 overflow-y-auto p-2.5">
                <p className="px-1 text-[10px] uppercase tracking-[0.04em] text-slate-500 dark:text-fd-khaki">
                  Tap a faction name to filter its blueprints · adjust rank with − / +
                </p>
                {bpFactions.rows.map(({ faction, scope, totalBps, openBps }) => {
                  const cur = getUserRankForScope(faction, scope, userRanks);
                  if (!cur) return null;
                  const nextRank = scope.ranks[cur.rankIndex + 1];
                  const isFiltered = factionFilterId === faction.id;

                  return (
                    <div
                      key={`${faction.id}-${scope.id}`}
                      className={`flex items-center justify-between gap-2 rounded-[4px] border px-2.5 py-2 transition ${
                        isFiltered
                          ? 'border-fd-vermilion bg-fd-vermilion/10'
                          : 'border-slate-200 bg-fd-cream-subtle/40 dark:border-fd-steel dark:bg-fd-charcoal/70'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() =>
                          setFactionFilterId((prev) => (prev === faction.id ? null : faction.id))
                        }
                        className="min-w-0 flex-1 text-left cursor-pointer"
                      >
                        <div className="truncate text-xs font-bold text-fd-charcoal hover:text-fd-vermilion dark:text-fd-cream">
                          {faction.name}
                        </div>
                        <div className="truncate font-mono text-[10px] uppercase text-slate-500 dark:text-fd-khaki">
                          {scope.name} · {openBps} of {totalBps} open
                        </div>
                      </button>

                      <div className="flex shrink-0 items-center gap-1.5">
                        <button
                          type="button"
                          disabled={cur.rankIndex <= 0}
                          onClick={() => stepScopeRank(faction, scope, -1)}
                          className="rounded border border-slate-300 p-1 text-slate-600 hover:border-fd-vermilion disabled:opacity-30 dark:border-fd-steel dark:text-fd-cream cursor-pointer"
                        >
                          <Minus className="h-3 w-3" />
                        </button>
                        <div className="w-[96px] text-center">
                          <div className="truncate font-display text-[10px] font-bold uppercase text-emerald-700 dark:text-emerald-400">
                            {cur.name}
                          </div>
                          <div className="truncate font-mono text-[9px] text-slate-400 dark:text-fd-khaki">
                            {nextRank ? `NEXT ${nextRank.minReputation.toLocaleString()}` : 'TOP RANK'}
                          </div>
                        </div>
                        <button
                          type="button"
                          disabled={cur.rankIndex >= scope.ranks.length - 1}
                          onClick={() => stepScopeRank(faction, scope, 1)}
                          className="rounded border border-slate-300 p-1 text-slate-600 hover:border-emerald-500 disabled:opacity-30 dark:border-fd-steel dark:text-fd-cream cursor-pointer"
                        >
                          <Plus className="h-3 w-3" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="flex-1 divide-y divide-slate-200/70 overflow-y-auto dark:divide-fd-steel/60">
                {huntingBlueprints.length > 0 ? (
                  huntingBlueprints.map((id) => {
                    const bp = blueprintsById.get(id);
                    if (!bp) return null;
                    const elig = bpEligibilityMap.get(bp.id);
                    const owned = Boolean(ownedBlueprints[bp.id]);
                    return (
                      <div
                        key={id}
                        onClick={() => setSelectedBpId(bp.id)}
                        role="button"
                        tabIndex={0}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            setSelectedBpId(bp.id);
                          }
                        }}
                        className="flex items-center justify-between gap-2 px-3 py-2 hover:bg-fd-cream-subtle/60 dark:hover:bg-fd-steel/40 cursor-pointer"
                      >
                        <div className="min-w-0">
                          <div className="truncate text-xs font-semibold text-fd-charcoal dark:text-fd-cream">
                            {bp.name}
                          </div>
                          <div className="font-mono text-[10px] text-slate-500 dark:text-fd-khaki">
                            {owned ? (
                              <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400">
                                <CheckCircle2 className="h-3 w-3" /> Owned
                              </span>
                            ) : elig?.isOpenToUser ? (
                              `${elig.eligibleMissions} open mission${elig.eligibleMissions === 1 ? '' : 's'}`
                            ) : (
                              'Rank locked / No mission'
                            )}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onToggleHunting(bp.id);
                          }}
                          className="rounded p-1 text-slate-400 hover:text-fd-vermilion cursor-pointer"
                          title="Remove from Hunting"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    );
                  })
                ) : (
                  <div className="flex h-full items-center justify-center p-4 text-center text-xs text-slate-500 dark:text-fd-khaki">
                    Star any blueprint to track it in your Hunting list.
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Log Scanner Modal */}
      {scanModalOpen && (
        <BlueprintLogScanModal
          blueprints={blueprints}
          ownedBlueprints={ownedBlueprints}
          onApplyMatches={onApplyLogMatches}
          onClose={() => setScanModalOpen(false)}
        />
      )}
    </div>
  );
}
