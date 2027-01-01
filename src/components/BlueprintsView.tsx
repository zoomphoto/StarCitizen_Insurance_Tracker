import {
  BookOpen,
  Check,
  CheckCircle2,
  ChevronRight,
  Clock,
  Coins,
  FileSearch,
  Grid2x2,
  Minus,
  Pickaxe,
  Plus,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Star,
  Terminal,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  computeRecipeQualityBonuses,
  evaluateBlueprintEligibility,
  evaluateMissionEligibility,
  evaluateModifierAtQuality,
  findBandForQuality,
  formatAdditiveValue,
  formatCraftTime,
  formatDropOddsLabel,
  formatModifierLegend,
  formatModifierValueDisplay,
  getEligibleBandsForSlot,
  getMissionPayoutInfo,
  getPresetQualityForSlot,
  getUserRankForScope,
  snapQualityToBand,
  type QualityPreset,
  type SliderMode,
} from '../services/progression';
import { buildAppUrl } from '../services/router';
import { resolveMiningMaterialSlug } from '../services/slugs';
import { loadBlueprintsViewPrefs, saveBlueprintsViewPrefs } from '../services/storage';
import type {
  AltPilotBlueprintSummary,
  BlueprintCategory,
  BlueprintDefinition,
  BlueprintIngredientSlot,
  FactionDefinition,
  MissionDefinition,
  OwnedBlueprintEntry,
  PilotProfile,
  ReputationScopeDefinition,
} from '../types';
import { BlueprintLogScanModal } from './BlueprintLogScanModal';
import { getPilotDisplayName, PILOT_ACCENT_STYLES } from '../services/pilotStyles';

interface BlueprintsViewProps {
  factions: FactionDefinition[];
  missions: MissionDefinition[];
  blueprints: BlueprintDefinition[];
  missionSlugById: Map<string, string>;
  userRanks: Record<string, string>;
  ownedBlueprints: Record<string, OwnedBlueprintEntry>;
  huntingBlueprints: string[];
  lastLogScanAt?: string;
  activePilot: PilotProfile;
  pilots: PilotProfile[];
  altBlueprints: AltPilotBlueprintSummary[];
  onSwitchPilot: (pilotId: string) => void;
  onOpenManagePilots: () => void;
  onQuickAddAlt?: (handle: string) => void;
  initialFactionId?: string;
  selectedBlueprintSlug?: string;
  selectedBlueprintId?: string;
  scanModalOpen: boolean;
  onOpenScanModal: () => void;
  onCloseScanModal: () => void;
  onSelectBlueprintSlug: (slug: string, replace?: boolean) => void;
  onChangeFactionFilter: (factionId: string | null) => void;
  onOpenMissionDetail: (mission: MissionDefinition, fromBlueprint?: BlueprintDefinition) => void;
  onSetRank: (factionId: string, scopeId: string, rankId: string) => void;
  onToggleOwned: (blueprintId: string) => void;
  onApplyLogMatches: (
    entries: Array<{ blueprintId: string; ownedAt?: string }>,
    scannedAt: string,
    options?: { replaceExisting?: boolean },
  ) => void;
  onClearAllOwnedBlueprints: () => void;
  onToggleHunting: (blueprintId: string) => void;
  onOpenMissionFaction: (factionId: string) => void;
  miningMaterialSlugs?: Set<string>;
  starredMiningMaterials?: string[];
  onToggleStarredMiningMaterial?: (materialSlug: string) => void;
  onSetStarredMiningMaterials?: (materialSlugs: string[], starred: boolean) => void;
  onOpenMiningMaterial?: (materialSlug: string, fromBlueprint?: BlueprintDefinition) => void;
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

const QUALITY_PRESETS: Array<{ id: QualityPreset; label: string }> = [
  { id: 'min', label: 'Min' },
  { id: 'base', label: 'Base' },
  { id: 'mid', label: '50%' },
  { id: 'max', label: 'Max' },
];

function buildDefaultSlotQualities(
  bp: BlueprintDefinition,
  mode: SliderMode,
  preset: QualityPreset = 'mid',
): number[] {
  return bp.recipe.map((slot) => getPresetQualityForSlot(slot, preset, mode));
}

export function BlueprintsView({
  factions,
  missions,
  blueprints,
  missionSlugById,
  userRanks,
  ownedBlueprints,
  huntingBlueprints,
  lastLogScanAt,
  activePilot,
  pilots,
  altBlueprints,
  onSwitchPilot,
  onOpenManagePilots,
  onQuickAddAlt,
  initialFactionId,
  selectedBlueprintSlug,
  selectedBlueprintId,
  scanModalOpen,
  onOpenScanModal,
  onCloseScanModal,
  onSelectBlueprintSlug,
  onChangeFactionFilter,
  onOpenMissionDetail,
  onSetRank,
  onToggleOwned,
  onApplyLogMatches,
  onClearAllOwnedBlueprints,
  onToggleHunting,
  onOpenMissionFaction,
  miningMaterialSlugs,
  starredMiningMaterials = [],
  onToggleStarredMiningMaterial,
  onSetStarredMiningMaterials,
  onOpenMiningMaterial,
}: BlueprintsViewProps) {
  const [initialPrefs] = useState(() => loadBlueprintsViewPrefs());
  const [search, setSearch] = useState(initialPrefs.search);
  const [category, setCategory] = useState<'All' | BlueprintCategory>(initialPrefs.category);
  const [factionFilterId, setFactionFilterId] = useState<string | null>(
    initialFactionId !== undefined ? initialFactionId : initialPrefs.factionFilterId,
  );
  const [openToMeOnly, setOpenToMeOnly] = useState(initialPrefs.openToMeOnly);
  const [includeNoMission, setIncludeNoMission] = useState(initialPrefs.includeNoMission);
  const [hideOwned, setHideOwned] = useState(initialPrefs.hideOwned);
  const [myBlueprintsOnly, setMyBlueprintsOnly] = useState(initialPrefs.myBlueprintsOnly);

  const [sliderMode, setSliderMode] = useState<SliderMode>(initialPrefs.sliderMode);
  /** Keyed by `${blueprintId}::${slotIndex}` so each blueprint remembers its per-slot material qualities */
  const [slotQualityOverrides, setSlotQualityOverrides] = useState<Record<string, number>>(
    initialPrefs.slotQualityOverrides,
  );
  const [missionSystemFilter, setMissionSystemFilter] = useState<string | null>(
    initialPrefs.missionSystemFilter,
  );
  const [rightTab, setRightTab] = useState<'reputation' | 'hunting'>(initialPrefs.rightTab);

  // Sync factionFilterId when route's ?faction= changes (e.g. via browser Back/Forward or Reputation jump)
  const prevInitialFactionIdRef = useRef(initialFactionId);
  useEffect(() => {
    if (prevInitialFactionIdRef.current !== initialFactionId) {
      prevInitialFactionIdRef.current = initialFactionId;
      setFactionFilterId(initialFactionId || null);
    }
  }, [initialFactionId]);

  const applyFactionFilter = (nextFactionId: string | null) => {
    setFactionFilterId(nextFactionId);
    prevInitialFactionIdRef.current = nextFactionId || undefined;
    onChangeFactionFilter(nextFactionId);
  };

  const hasActiveFilters =
    Boolean(search.trim()) ||
    category !== 'All' ||
    Boolean(factionFilterId) ||
    openToMeOnly ||
    !includeNoMission ||
    hideOwned ||
    myBlueprintsOnly;

  const handleResetFilters = () => {
    setSearch('');
    setCategory('All');
    if (factionFilterId) applyFactionFilter(null);
    setOpenToMeOnly(false);
    setIncludeNoMission(true);
    setHideOwned(false);
    setMyBlueprintsOnly(false);
  };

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
  const blueprintsBySlug = useMemo(
    () => new Map(blueprints.map((b) => [b.slug.toLowerCase(), b])),
    [blueprints],
  );
  const huntingSet = useMemo(() => new Set(huntingBlueprints), [huntingBlueprints]);

  // Precompute blueprintId -> list of alt pilots who own it (for cross-alt hints)
  const altOwnersByBpId = useMemo(() => {
    const map = new Map<string, AltPilotBlueprintSummary[]>();
    for (const alt of altBlueprints) {
      for (const bpId of alt.ownedBlueprintIds) {
        let list = map.get(bpId);
        if (!list) {
          list = [];
          map.set(bpId, list);
        }
        list.push(alt);
      }
    }
    return map;
  }, [altBlueprints]);

  const activePilotStyle = PILOT_ACCENT_STYLES[activePilot.accent] || PILOT_ACCENT_STYLES.vermilion;
  const activePilotDisplayName = getPilotDisplayName(activePilot);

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
        if (m.guildFactionId) fids.add(m.guildFactionId);
        for (const rep of m.repRewards) {
          if (rep.amount > 0) fids.add(rep.factionId);
        }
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
        const hitFac = bp.missionSources.some((s) => {
          const m = missionsById.get(s.missionId);
          return (
            m?.factionName?.toLowerCase().includes(q) ||
            m?.guildFactionName?.toLowerCase().includes(q)
          );
        });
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

  // Resolve selected blueprint from route slug -> route id -> last remembered slug -> first filtered item
  const selectedBp = useMemo(() => {
    if (selectedBlueprintSlug) {
      const bySlug = blueprintsBySlug.get(selectedBlueprintSlug.toLowerCase());
      if (bySlug) return bySlug;
    }
    if (selectedBlueprintId) {
      const byId = blueprintsById.get(selectedBlueprintId);
      if (byId) return byId;
    }
    if (initialPrefs.lastSelectedBlueprintSlug) {
      const remembered = blueprintsBySlug.get(
        initialPrefs.lastSelectedBlueprintSlug.toLowerCase(),
      );
      if (remembered) {
        // Honor remembered blueprint if it's in the current filtered set (or no faction override pushed us elsewhere)
        if (!initialFactionId || filteredBlueprints.some((b) => b.id === remembered.id)) {
          return remembered;
        }
      }
    }
    return filteredBlueprints[0] || blueprints[0] || null;
  }, [
    selectedBlueprintSlug,
    selectedBlueprintId,
    initialPrefs.lastSelectedBlueprintSlug,
    initialFactionId,
    blueprintsBySlug,
    blueprintsById,
    filteredBlueprints,
    blueprints,
  ]);

  // Persist all Blueprints filters, search, workbench settings & last selected blueprint
  useEffect(() => {
    saveBlueprintsViewPrefs({
      search,
      category,
      factionFilterId,
      openToMeOnly,
      includeNoMission,
      hideOwned,
      myBlueprintsOnly,
      sliderMode,
      missionSystemFilter,
      rightTab,
      lastSelectedBlueprintSlug: selectedBp?.slug || initialPrefs.lastSelectedBlueprintSlug,
      slotQualityOverrides,
    });
  }, [
    search,
    category,
    factionFilterId,
    openToMeOnly,
    includeNoMission,
    hideOwned,
    myBlueprintsOnly,
    sliderMode,
    missionSystemFilter,
    rightTab,
    selectedBp?.slug,
    initialPrefs.lastSelectedBlueprintSlug,
    slotQualityOverrides,
  ]);

  // Sync browser URL to /blueprints/<slug> when landing on bare /blueprints or legacy ?bp=id
  useEffect(() => {
    if (!selectedBp) return;
    if (selectedBlueprintSlug?.toLowerCase() !== selectedBp.slug.toLowerCase()) {
      onSelectBlueprintSlug(selectedBp.slug, true);
    }
  }, [selectedBp, selectedBlueprintSlug, onSelectBlueprintSlug]);

  // Per-slot active qualities for the selected blueprint
  const activeSlotQualities = useMemo(() => {
    if (!selectedBp) return [];
    const defaults = buildDefaultSlotQualities(selectedBp, sliderMode, 'mid');
    return selectedBp.recipe.map((slot, idx) => {
      const key = `${selectedBp.id}::${idx}`;
      const raw = slotQualityOverrides[key] ?? defaults[idx];
      if (sliderMode === 'snap') {
        const bands = getEligibleBandsForSlot(slot);
        if (bands.length > 0) {
          return (snapQualityToBand(raw, bands) || bands[0]).value;
        }
      }
      return Math.max(slot.minQuality || 0, Math.min(1000, raw));
    });
  }, [selectedBp, sliderMode, slotQualityOverrides]);

  const combinedCraftedStats = useMemo(
    () => (selectedBp ? computeRecipeQualityBonuses(selectedBp, activeSlotQualities) : []),
    [selectedBp, activeSlotQualities],
  );

  const handleSetSlotQuality = (slotIndex: number, quality: number) => {
    if (!selectedBp) return;
    const key = `${selectedBp.id}::${slotIndex}`;
    setSlotQualityOverrides((prev) => ({ ...prev, [key]: quality }));
  };

  const handleApplyPresetAllSlots = (preset: QualityPreset) => {
    if (!selectedBp) return;
    setSlotQualityOverrides((prev) => {
      const next = { ...prev };
      selectedBp.recipe.forEach((slot, idx) => {
        next[`${selectedBp.id}::${idx}`] = getPresetQualityForSlot(slot, preset, sliderMode);
      });
      return next;
    });
  };

  const handleSwitchSliderMode = (nextMode: SliderMode) => {
    setSliderMode(nextMode);
    if (nextMode === 'snap' && selectedBp) {
      setSlotQualityOverrides((prev) => {
        const next = { ...prev };
        selectedBp.recipe.forEach((slot, idx) => {
          const key = `${selectedBp.id}::${idx}`;
          const bands = getEligibleBandsForSlot(slot);
          if (bands.length > 0 && key in next) {
            next[key] = (snapQualityToBand(next[key], bands) || bands[0]).value;
          }
        });
        return next;
      });
    }
  };

  // Missions giving the selected blueprint
  const selectedMissionCards = useMemo(() => {
    if (!selectedBp) return [];
    return selectedBp.missionSources
      .map((src) => {
        const mission = missionsById.get(src.missionId);
        if (!mission) return null;
        if (
          missionSystemFilter &&
          mission.systems.length > 0 &&
          !mission.systems.includes(missionSystemFilter)
        ) {
          return null;
        }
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
  const anySlotHasBands = Boolean(
    selectedBp?.recipe.some((s) => (s.qualityBands?.length || 0) > 0),
  );

  const starredMiningSet = useMemo(
    () => new Set(starredMiningMaterials.map((s) => s.toLowerCase())),
    [starredMiningMaterials],
  );

  const selectedBpMineableSlugs = useMemo(() => {
    if (!selectedBp || !miningMaterialSlugs) return [];
    const seen = new Set<string>();
    const list: string[] = [];
    for (const slot of selectedBp.recipe) {
      const slug = resolveMiningMaterialSlug(slot.materialName, miningMaterialSlugs);
      if (slug && !seen.has(slug)) {
        seen.add(slug);
        list.push(slug);
      }
    }
    return list;
  }, [selectedBp, miningMaterialSlugs]);

  const allBpMineablesStarred =
    selectedBpMineableSlugs.length > 0 &&
    selectedBpMineableSlugs.every((s) => starredMiningSet.has(s.toLowerCase()));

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
                className={`rounded-[3px] border px-2.5 py-1.5 font-display text-[11px] font-semibold uppercase tracking-[0.06em] transition cursor-pointer ${category === tab.id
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
              className={`rounded-[3px] border px-2.5 py-1 font-display text-[11px] font-semibold uppercase tracking-[0.06em] transition cursor-pointer ${openToMeOnly
                ? 'border-emerald-600 bg-emerald-600/15 text-emerald-700 dark:border-emerald-500/60 dark:text-emerald-300'
                : 'border-slate-200 bg-fd-cream-subtle/60 text-slate-600 dark:border-fd-steel dark:bg-fd-charcoal dark:text-fd-khaki'
                }`}
            >
              Open to Me
            </button>

            <button
              type="button"
              onClick={() => setIncludeNoMission((v) => !v)}
              className={`rounded-[3px] border px-2.5 py-1 font-display text-[11px] font-semibold uppercase tracking-[0.06em] transition cursor-pointer ${includeNoMission
                ? 'border-fd-olive bg-fd-olive/15 text-fd-olive dark:border-fd-olive-light/60 dark:text-fd-cream'
                : 'border-slate-200 bg-fd-cream-subtle/60 text-slate-600 dark:border-fd-steel dark:bg-fd-charcoal dark:text-fd-khaki'
                }`}
            >
              Earnable In Game
            </button>

            <button
              type="button"
              onClick={() => {
                setHideOwned((v) => !v);
                setMyBlueprintsOnly(false);
              }}
              className={`rounded-[3px] border px-2.5 py-1 font-display text-[11px] font-semibold uppercase tracking-[0.06em] transition cursor-pointer ${hideOwned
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
              className={`inline-flex items-center gap-1.5 rounded-[3px] border px-2.5 py-1 font-display text-[11px] font-semibold uppercase tracking-[0.06em] transition cursor-pointer ${myBlueprintsOnly
                ? 'border-emerald-600 bg-emerald-600 text-white'
                : 'border-slate-200 bg-fd-cream-subtle/60 text-slate-700 dark:border-fd-steel dark:bg-fd-charcoal dark:text-fd-cream'
                }`}
            >
              My Blueprints
              <span className="rounded-[2px] bg-emerald-600/20 px-1.5 py-0.5 font-mono text-[10px] font-bold text-emerald-700 dark:text-emerald-300">
                {ownedCount}
              </span>
            </button>

            {hasActiveFilters && (
              <button
                type="button"
                onClick={handleResetFilters}
                className="inline-flex items-center gap-1 rounded-[3px] border border-slate-200 bg-fd-cream-subtle/60 px-2 py-1 font-display text-[10px] font-semibold uppercase tracking-[0.06em] text-slate-500 transition hover:border-fd-vermilion hover:text-fd-vermilion dark:border-fd-steel dark:bg-fd-charcoal dark:text-fd-khaki dark:hover:text-fd-cream cursor-pointer"
                title="Clear all search and filter selections"
              >
                <RotateCcw className="h-3 w-3" />
                Reset
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onOpenManagePilots}
              className={`inline-flex items-center gap-1.5 rounded-[3px] border px-2.5 py-1 font-mono text-[11px] font-bold transition hover:opacity-90 cursor-pointer ${activePilotStyle.pill}`}
              title={
                activePilot.handle.trim()
                  ? `Currently tracking blueprints & reputation for ${activePilot.handle} — click to manage or add alts`
                  : 'Set your Star Citizen handle so logs & blueprints stay tagged to your character'
              }
            >
              <span className={`h-2 w-2 rounded-full ${activePilotStyle.dot}`} />
              <span>
                {activePilot.handle.trim() ? `Tracking: ${activePilotDisplayName}` : 'Set Pilot Handle'}
              </span>
            </button>
            {lastLogScanAt && (
              <span className="hidden font-mono text-[10px] text-slate-500 dark:text-fd-khaki lg:inline">
                Last scan: {new Date(lastLogScanAt).toLocaleDateString()}
              </span>
            )}
            <button
              type="button"
              onClick={onOpenScanModal}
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
                  onClick={() => applyFactionFilter(null)}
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
              const altOwners = altOwnersByBpId.get(bp.id);

              return (
                <div
                  key={bp.id}
                  onClick={() => onSelectBlueprintSlug(bp.slug, false)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onSelectBlueprintSlug(bp.slug, false);
                    }
                  }}
                  className={`flex items-center justify-between gap-2 px-3 py-2.5 transition cursor-pointer ${isSelected
                    ? 'bg-fd-vermilion/10 ring-1 ring-inset ring-fd-vermilion/50 dark:bg-fd-steel/90'
                    : 'hover:bg-fd-cream-subtle/60 dark:hover:bg-fd-steel/40'
                    }`}
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <span
                      className={`h-2 w-2 shrink-0 rounded-full ${isOwned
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
                    {!isOwned && altOwners && altOwners.length > 0 && (
                      <span
                        className="rounded-[2px] border border-violet-500/40 bg-violet-500/12 px-1 py-0.5 font-mono text-[9px] font-bold uppercase leading-none text-violet-700 dark:text-violet-300"
                        title={`Owned on alt: ${altOwners.map((a) => a.handle).join(', ')}`}
                      >
                        ALT
                      </span>
                    )}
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
                      className={`rounded p-0.5 transition cursor-pointer ${isHunting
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

        {/* Column 2: Selected Blueprint Details + Per-Slot Recipe & Snap/Free Quality Workbench */}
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
                    className={`inline-flex items-center justify-center gap-2 rounded-[4px] border px-3 py-2 font-display text-xs font-bold uppercase tracking-[0.06em] transition cursor-pointer ${huntingSet.has(selectedBp.id)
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
                    className={`inline-flex items-center justify-center gap-2 rounded-[4px] border px-3 py-2 font-display text-xs font-bold uppercase tracking-[0.06em] transition cursor-pointer ${ownedBlueprints[selectedBp.id]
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

                {/* Cross-Alt Blueprint Ownership Hint */}
                {(() => {
                  const selectedAltOwners = altOwnersByBpId.get(selectedBp.id);
                  if (!selectedAltOwners || selectedAltOwners.length === 0) return null;
                  const activeOwns = Boolean(ownedBlueprints[selectedBp.id]);
                  return (
                    <div className="mt-2.5 flex flex-wrap items-center gap-1.5 rounded-[4px] border border-violet-500/35 bg-violet-500/8 px-3 py-2 text-xs text-slate-700 dark:border-violet-400/35 dark:bg-violet-500/12 dark:text-fd-cream">
                      <span className="font-display text-[10px] font-bold uppercase tracking-[0.06em] text-violet-700 dark:text-violet-300">
                        {activeOwns ? 'Also owned by:' : 'Owned on alt:'}
                      </span>
                      {selectedAltOwners.map((alt) => {
                        const style = PILOT_ACCENT_STYLES[alt.accent] || PILOT_ACCENT_STYLES.sky;
                        return (
                          <button
                            key={alt.pilotId}
                            type="button"
                            onClick={() => onSwitchPilot(alt.pilotId)}
                            className={`inline-flex items-center gap-1 rounded-[3px] border px-1.5 py-0.5 font-mono text-[10px] font-bold transition hover:opacity-85 cursor-pointer ${style.pill}`}
                            title={`Switch active pilot to ${alt.handle}`}
                          >
                            <span className={`h-1.5 w-1.5 rounded-full ${style.dot}`} />
                            {alt.handle}
                          </button>
                        );
                      })}
                    </div>
                  );
                })()}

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

              {/* Recipe & Per-Material Quality Workbench */}
              <div className="rounded-[6px] border border-slate-200 bg-fd-cream-card p-4 dark:border-fd-steel dark:bg-fd-carbon">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-2.5 dark:border-fd-steel">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="font-display text-sm font-bold uppercase tracking-[0.08em] text-fd-charcoal dark:text-fd-cream">
                      Recipe &amp; Material Quality
                    </h3>
                    {selectedBpMineableSlugs.length > 1 && onSetStarredMiningMaterials && (
                      <button
                        type="button"
                        onClick={() =>
                          onSetStarredMiningMaterials(
                            selectedBpMineableSlugs,
                            !allBpMineablesStarred,
                          )
                        }
                        title={
                          allBpMineablesStarred
                            ? 'Remove all mineable ingredients in this recipe from your Mining watchlist'
                            : 'Star all mineable ingredients in this recipe on your Mining watchlist'
                        }
                        className={`inline-flex items-center gap-1 rounded-[3px] border px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-[0.05em] transition cursor-pointer ${
                          allBpMineablesStarred
                            ? 'border-amber-500/60 bg-amber-500/15 text-amber-700 hover:bg-amber-500/25 dark:border-amber-400/55 dark:bg-amber-400/18 dark:text-amber-300'
                            : 'border-slate-300 bg-fd-cream-subtle text-slate-600 hover:border-amber-500/60 hover:text-amber-700 dark:border-fd-steel dark:bg-fd-charcoal dark:text-fd-khaki dark:hover:text-amber-300'
                        }`}
                      >
                        <Star
                          className={`h-3 w-3 ${allBpMineablesStarred ? 'fill-amber-500 text-amber-500 dark:fill-amber-400 dark:text-amber-400' : ''}`}
                        />
                        {allBpMineablesStarred
                          ? `All ${selectedBpMineableSlugs.length} Starred`
                          : `Star All (${selectedBpMineableSlugs.length})`}
                      </button>
                    )}
                  </div>
                  <div className="inline-flex items-center gap-1.5 font-mono text-[11px] uppercase text-slate-500 dark:text-fd-khaki">
                    <Clock className="h-3.5 w-3.5" />
                    {formatCraftTime(selectedBp.craftTimeSeconds)} · {selectedBp.recipe.length} SLOTS
                  </div>
                </div>

                {/* Slider Mode (Snap / Free) & Quality Presets Bar */}
                {selectedBp.recipe.length > 0 && (
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-[4px] border border-slate-200 bg-fd-cream-subtle/50 px-3 py-2 dark:border-fd-steel dark:bg-fd-charcoal/70">
                    <div className="flex items-center gap-2">
                      <span className="font-display text-[10px] font-bold uppercase tracking-[0.07em] text-slate-500 dark:text-fd-khaki">
                        Slider:
                      </span>
                      <div className="inline-flex rounded-[3px] border border-slate-300 bg-fd-cream-card p-0.5 dark:border-fd-steel dark:bg-fd-carbon">
                        <button
                          type="button"
                          onClick={() => handleSwitchSliderMode('free')}
                          className={`inline-flex items-center gap-1 rounded-[2px] px-2 py-0.5 font-display text-[10px] font-semibold uppercase tracking-[0.05em] transition cursor-pointer ${sliderMode === 'free'
                            ? 'bg-fd-vermilion text-fd-cream'
                            : 'text-slate-600 hover:text-fd-charcoal dark:text-fd-khaki dark:hover:text-fd-cream'
                            }`}
                        >
                          <SlidersHorizontal className="h-3 w-3" />
                          Free
                        </button>
                        <button
                          type="button"
                          disabled={!anySlotHasBands}
                          onClick={() => handleSwitchSliderMode('snap')}
                          title={
                            anySlotHasBands
                              ? 'Snap each material slider strictly to its real obtainable quality bands (B1–B8)'
                              : 'No material quantization bands for this recipe'
                          }
                          className={`inline-flex items-center gap-1 rounded-[2px] px-2 py-0.5 font-display text-[10px] font-semibold uppercase tracking-[0.05em] transition disabled:opacity-40 cursor-pointer ${sliderMode === 'snap'
                            ? 'bg-sky-600 text-white dark:bg-sky-500'
                            : 'text-slate-600 hover:text-fd-charcoal dark:text-fd-khaki dark:hover:text-fd-cream'
                            }`}
                        >
                          <Grid2x2 className="h-3 w-3" />
                          Snap
                        </button>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5">
                      <span className="font-display text-[10px] font-bold uppercase tracking-[0.07em] text-slate-500 dark:text-fd-khaki">
                        Presets:
                      </span>
                      {QUALITY_PRESETS.map((p) => (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => handleApplyPresetAllSlots(p.id)}
                          className="rounded-[3px] border border-slate-300 bg-fd-cream-card px-2 py-0.5 font-display text-[10px] font-semibold uppercase tracking-[0.05em] text-slate-700 transition hover:border-fd-vermilion hover:text-fd-vermilion dark:border-fd-steel dark:bg-fd-carbon dark:text-fd-cream dark:hover:border-fd-vermilion cursor-pointer"
                        >
                          {p.label}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {/* Per-Slot Independent Material Cards */}
                {selectedBp.recipe.length > 0 ? (
                  <div className="mt-3 space-y-3">
                    {selectedBp.recipe.map((slot, idx) => {
                      const miningSlug = miningMaterialSlugs
                        ? resolveMiningMaterialSlug(slot.materialName, miningMaterialSlugs)
                        : null;
                      const isStarred = miningSlug
                        ? starredMiningSet.has(miningSlug.toLowerCase())
                        : false;
                      return (
                        <RecipeSlotCard
                          key={`${selectedBp.id}-${slot.slotName}-${slot.materialName}-${idx}`}
                          slot={slot}
                          quality={activeSlotQualities[idx] ?? 500}
                          sliderMode={sliderMode}
                          miningSlug={miningSlug}
                          isStarred={isStarred}
                          onChangeQuality={(q) => handleSetSlotQuality(idx, q)}
                          onToggleStar={
                            miningSlug && onToggleStarredMiningMaterial
                              ? () => onToggleStarredMiningMaterial(miningSlug)
                              : undefined
                          }
                          onOpenMiningMaterial={
                            miningSlug && onOpenMiningMaterial
                              ? () => onOpenMiningMaterial(miningSlug, selectedBp)
                              : undefined
                          }
                        />
                      );
                    })}
                  </div>
                ) : (
                  <p className="mt-3 text-xs text-slate-500 dark:text-fd-khaki">
                    No crafting materials recorded for this blueprint.
                  </p>
                )}

                {/* Combined Crafted Totals Summary */}
                {combinedCraftedStats.length > 0 && (
                  <div className="mt-4 rounded-[4px] border border-slate-200 bg-fd-cream-subtle/60 p-3 dark:border-fd-steel dark:bg-fd-charcoal/80">
                    <div className="font-display text-[10px] font-bold uppercase tracking-[0.08em] text-slate-500 dark:text-fd-khaki">
                      Combined Crafted Output
                    </div>
                    <div className="mt-2 grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                      {combinedCraftedStats.map((stat) => {
                        const isAdditive = stat.mode === 'additive';
                        const positive = isAdditive
                          ? stat.value > 0
                          : stat.deltaPercent > 0.05;
                        const negative = isAdditive
                          ? stat.value < 0
                          : stat.deltaPercent < -0.05;
                        const toneCls = positive
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : negative
                            ? 'text-fd-vermilion dark:text-red-400'
                            : 'text-slate-600 dark:text-fd-cream';

                        // Check if this additive Power Pips modifier maps to the item's base Power Gen stat
                        let computedPowerNote: string | null = null;
                        if (
                          isAdditive &&
                          stat.propertyKey === 'GPP_ItemResource_PowerGeneration'
                        ) {
                          const basePower = selectedBp.stats?.find(
                            (s) => s.label === 'Power Gen',
                          );
                          const baseNum = basePower ? Number(basePower.value) : NaN;
                          if (Number.isFinite(baseNum)) {
                            computedPowerNote = `${baseNum} → ${baseNum + stat.value}`;
                          }
                        }

                        return (
                          <div
                            key={stat.propertyKey}
                            className="flex items-center justify-between gap-2 rounded-[3px] border border-slate-200/80 bg-fd-cream-card px-2.5 py-1.5 text-xs dark:border-fd-steel/80 dark:bg-fd-carbon"
                          >
                            <span className="truncate font-display text-[11px] font-semibold uppercase tracking-[0.04em] text-slate-600 dark:text-fd-khaki">
                              {stat.propertyName}
                            </span>
                            <div className="flex shrink-0 items-baseline gap-1.5 font-mono font-bold">
                              {!isAdditive && (
                                <span className="text-[10px] font-normal text-slate-400 dark:text-fd-khaki">
                                  ×{stat.value.toFixed(3)}
                                </span>
                              )}
                              <span className={toneCls}>
                                {isAdditive
                                  ? formatAdditiveValue(stat.value, stat.unit)
                                  : `${stat.deltaPercent >= 0 ? '+' : ''}${stat.deltaPercent.toFixed(1)}%`}
                              </span>
                              {computedPowerNote && (
                                <span className="text-[10px] font-normal text-slate-500 dark:text-fd-khaki">
                                  ({computedPowerNote})
                                </span>
                              )}
                            </div>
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
                    className={`rounded-[2px] border px-2 py-0.5 font-display text-[10px] font-semibold uppercase tracking-[0.06em] transition cursor-pointer ${missionSystemFilter === sys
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
                  const payout = getMissionPayoutInfo(mission);
                  const isBoard =
                    mission.acceptAt?.kind === 'career_board' ||
                    mission.acceptAt?.kind === 'notice_board';
                  const missionSlug = missionSlugById.get(mission.id) || mission.id;
                  const missionHref = buildAppUrl({ page: 'missions', missionSlug });
                  return (
                    <a
                      key={mission.id}
                      href={missionHref}
                      onClick={(e) => {
                        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) {
                          return;
                        }
                        e.preventDefault();
                        onOpenMissionDetail(mission, selectedBp || undefined);
                      }}
                      className={`group block rounded-[4px] border bg-fd-cream-subtle/40 p-3 transition hover:border-fd-vermilion/70 hover:bg-fd-cream-subtle/80 focus:outline-none focus:ring-1 focus:ring-fd-vermilion dark:bg-fd-charcoal/70 dark:hover:border-sky-400/60 dark:hover:bg-fd-steel/50 cursor-pointer ${eligibility.eligible
                        ? 'border-slate-200 border-l-3 border-l-emerald-600 dark:border-fd-steel dark:border-l-emerald-500'
                        : 'border-slate-200 border-l-3 border-l-amber-500 dark:border-fd-steel dark:border-l-amber-500'
                        }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-xs font-bold text-fd-charcoal group-hover:text-fd-vermilion dark:text-fd-cream dark:group-hover:text-sky-300">
                            {mission.title}
                          </div>
                          {mission.factionName && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.preventDefault();
                                e.stopPropagation();
                                if (mission.factionId) onOpenMissionFaction(mission.factionId);
                              }}
                              className="mt-0.5 font-display text-[10px] font-semibold uppercase tracking-[0.06em] text-fd-vermilion hover:underline cursor-pointer"
                            >
                              {mission.factionName}
                            </button>
                          )}
                        </div>
                        <span className="inline-flex shrink-0 items-center gap-0.5 font-display text-[10px] font-semibold uppercase tracking-[0.05em] text-slate-400 transition group-hover:text-fd-vermilion dark:text-fd-khaki dark:group-hover:text-sky-300">
                          Details
                          <ChevronRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" />
                        </span>
                      </div>

                      <div className="mt-2 flex flex-wrap items-center gap-1.5">
                        <span className="rounded-[2px] border border-slate-300 bg-fd-cream-card px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase text-fd-charcoal dark:border-fd-steel dark:bg-fd-carbon dark:text-fd-cream">
                          {formatDropOddsLabel(src.poolSize, src.weight, src.totalWeight, src.chance)}
                        </span>
                        {payout.amount && (
                          <span className="inline-flex items-center gap-1 rounded-[2px] border border-amber-500/35 bg-amber-500/10 px-1.5 py-0.5 font-mono text-[10px] font-bold text-amber-800 dark:text-amber-300">
                            <Coins className="h-2.5 w-2.5" />
                            {payout.isEstimated ? '~' : ''}
                            {payout.amount.toLocaleString()} aUEC
                          </span>
                        )}
                        {payout.totalRep > 0 && (
                          <span className="rounded-[2px] border border-slate-300 bg-fd-cream-card px-1.5 py-0.5 font-mono text-[10px] text-slate-600 dark:border-fd-steel dark:bg-fd-carbon dark:text-fd-khaki">
                            +{payout.totalRep} REP
                          </span>
                        )}
                        {isBoard && mission.acceptAt?.primary && (
                          <span className="inline-flex items-center gap-1 rounded-[2px] border border-sky-500/35 bg-sky-500/10 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-sky-700 dark:text-sky-300">
                            <Terminal className="h-2.5 w-2.5" />
                            {mission.acceptAt.primary}
                          </span>
                        )}
                        <span className="font-mono text-[10px] uppercase text-slate-500 dark:text-fd-khaki">
                          {mission.systems.length > 0 ? mission.systems.join(' / ') : 'MULTI'}
                        </span>
                      </div>

                      {eligibility.checks.length > 0 && (
                        <div className="mt-2 space-y-1">
                          {eligibility.checks.map((chk, idx) => (
                            <div
                              key={`${chk.requirement.factionId}-${chk.requirement.scopeId}-${idx}`}
                              className={`flex items-center justify-between gap-2 rounded-[3px] border px-2 py-1 text-[10px] ${chk.met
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
                                className={`shrink-0 font-display font-bold uppercase ${chk.met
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
                    </a>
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
                className={`flex items-center justify-center gap-1.5 py-2 font-display text-[11px] font-bold uppercase tracking-[0.07em] transition cursor-pointer ${rightTab === 'hunting'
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
                className={`py-2 font-display text-[11px] font-bold uppercase tracking-[0.07em] transition cursor-pointer ${rightTab === 'reputation'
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
                      className={`flex items-center justify-between gap-2 rounded-[4px] border px-2.5 py-2 transition ${isFiltered
                        ? 'border-fd-vermilion bg-fd-vermilion/10'
                        : 'border-slate-200 bg-fd-cream-subtle/40 dark:border-fd-steel dark:bg-fd-charcoal/70'
                        }`}
                    >
                      <button
                        type="button"
                        onClick={() =>
                          applyFactionFilter(factionFilterId === faction.id ? null : faction.id)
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
                        onClick={() => onSelectBlueprintSlug(bp.slug, false)}
                        role="button"
                        tabIndex={0}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            onSelectBlueprintSlug(bp.slug, false);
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

      {/* Log Scanner Modal (URL-backed via ?scan=1) */}
      {scanModalOpen && (
        <BlueprintLogScanModal
          blueprints={blueprints}
          ownedBlueprints={ownedBlueprints}
          activePilot={activePilot}
          pilots={pilots}
          onApplyMatches={onApplyLogMatches}
          onClearAllOwned={onClearAllOwnedBlueprints}
          onOpenManagePilots={onOpenManagePilots}
          onQuickAddAlt={onQuickAddAlt}
          onClose={onCloseScanModal}
        />
      )}
    </div>
  );
}

// ============================================================================
// Per-Slot Material Quality Card
// ============================================================================

interface RecipeSlotCardProps {
  slot: BlueprintIngredientSlot;
  quality: number;
  sliderMode: SliderMode;
  miningSlug?: string | null;
  isStarred?: boolean;
  onChangeQuality: (quality: number) => void;
  onToggleStar?: () => void;
  onOpenMiningMaterial?: () => void;
}

function RecipeSlotCard({
  slot,
  quality,
  sliderMode,
  miningSlug,
  isStarred = false,
  onChangeQuality,
  onToggleStar,
  onOpenMiningMaterial,
}: RecipeSlotCardProps) {
  const bands = useMemo(() => getEligibleBandsForSlot(slot), [slot]);
  const useSnap = sliderMode === 'snap' && bands.length > 0;
  const activeBand = findBandForQuality(quality, bands);

  const snapIndex = useMemo(() => {
    if (!useSnap) return 0;
    const exactIdx = bands.findIndex((b) => b.value === quality);
    if (exactIdx !== -1) return exactIdx;
    const nearest = snapQualityToBand(quality, bands);
    const nearIdx = nearest ? bands.findIndex((b) => b.value === nearest.value) : 0;
    return Math.max(0, nearIdx);
  }, [useSnap, bands, quality]);

  const minFreeQ = Math.max(0, slot.minQuality || 0);

  return (
    <div className="rounded-[5px] border border-slate-200 bg-fd-cream-subtle/40 p-3 dark:border-fd-steel dark:bg-fd-charcoal/70">
      {/* Slot Title + Material + Quantity */}
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <div className="font-display text-xs font-bold uppercase tracking-[0.06em] text-sky-700 dark:text-sky-400">
            {slot.slotName}
          </div>
          <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-sm font-semibold text-fd-charcoal dark:text-fd-cream">
            {miningSlug ? (
              <>
                <a
                  href={buildAppUrl({ page: 'mining', materialSlug: miningSlug })}
                  onClick={(e) => {
                    if (
                      !onOpenMiningMaterial ||
                      e.metaKey ||
                      e.ctrlKey ||
                      e.shiftKey ||
                      e.altKey ||
                      e.button !== 0
                    ) {
                      return;
                    }
                    e.preventDefault();
                    onOpenMiningMaterial();
                  }}
                  title={`View where to mine ${slot.materialName} in the Mining Guide`}
                  className="group inline-flex items-center gap-1.5 text-fd-charcoal transition hover:text-fd-vermilion dark:text-fd-cream dark:hover:text-orange-300"
                >
                  <Pickaxe className="h-3.5 w-3.5 text-amber-600 transition group-hover:text-fd-vermilion dark:text-amber-400 dark:group-hover:text-orange-300" />
                  <span className="underline decoration-dotted decoration-slate-400/70 underline-offset-4 group-hover:decoration-fd-vermilion dark:decoration-fd-khaki/50 dark:group-hover:decoration-orange-300">
                    {slot.materialName}
                  </span>
                  <span className="inline-flex items-center gap-0.5 rounded-[2px] border border-fd-olive/35 bg-fd-olive/10 px-1.5 py-0.5 font-mono text-[9px] font-bold uppercase tracking-[0.05em] text-fd-olive transition group-hover:border-fd-vermilion/60 group-hover:bg-fd-vermilion/15 group-hover:text-fd-vermilion dark:border-fd-olive-pale/35 dark:bg-fd-olive/25 dark:text-fd-cream dark:group-hover:border-orange-300/60 dark:group-hover:text-orange-300">
                    Mine
                    <ChevronRight className="h-2.5 w-2.5" />
                  </span>
                </a>
                {onToggleStar && (
                  <button
                    type="button"
                    onClick={onToggleStar}
                    aria-pressed={isStarred}
                    aria-label={
                      isStarred
                        ? `Unstar ${slot.materialName} from Mining watchlist`
                        : `Star ${slot.materialName} on Mining watchlist`
                    }
                    title={
                      isStarred
                        ? `Starred for mining — click to remove ${slot.materialName}`
                        : `Star ${slot.materialName} to track on the Mining page`
                    }
                    className={`inline-flex items-center gap-1 rounded-[3px] border px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase transition cursor-pointer ${
                      isStarred
                        ? 'border-amber-500/60 bg-amber-500/15 text-amber-700 hover:bg-amber-500/25 dark:border-amber-400/55 dark:bg-amber-400/18 dark:text-amber-300'
                        : 'border-slate-300/80 bg-fd-cream-card/70 text-slate-400 hover:border-amber-500/60 hover:text-amber-600 dark:border-fd-steel dark:bg-fd-carbon dark:text-fd-khaki/70 dark:hover:text-amber-300'
                    }`}
                  >
                    <Star
                      className={`h-3 w-3 ${isStarred ? 'fill-amber-500 text-amber-500 dark:fill-amber-400 dark:text-amber-400' : ''}`}
                    />
                    {isStarred && <span>Starred</span>}
                  </button>
                )}
              </>
            ) : (
              <span className="inline-flex items-center gap-1.5">
                <Pickaxe className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
                <span>{slot.materialName}</span>
              </span>
            )}
          </div>
        </div>

        <div className="text-right font-mono">
          <span className="text-sm font-bold text-fd-charcoal dark:text-fd-cream">
            {slot.kind === 'resource' ? `${slot.scu ?? 0} SCU` : `× ${slot.quantity ?? 1}`}
          </span>
          {slot.minQuality > 0 && (
            <span className="ml-1.5 text-[10px] text-slate-500 dark:text-fd-khaki">
              (min Q{slot.minQuality})
            </span>
          )}
        </div>
      </div>

      {/* Independent Material Quality Slider */}
      {slot.modifiers.length > 0 && (
        <div className="mt-2.5">
          <div className="flex items-center gap-3">
            <span className="font-display text-[10px] font-semibold uppercase tracking-[0.08em] text-slate-500 dark:text-fd-khaki">
              Quality
            </span>

            {useSnap ? (
              <input
                type="range"
                min={0}
                max={Math.max(0, bands.length - 1)}
                step={1}
                value={snapIndex}
                onChange={(e) => {
                  const b = bands[Number(e.target.value)];
                  if (b) onChangeQuality(b.value);
                }}
                aria-label={`${slot.materialName} quality band`}
                className="flex-1 accent-sky-500 cursor-pointer"
              />
            ) : (
              <input
                type="range"
                min={minFreeQ}
                max={1000}
                step={1}
                value={Math.max(minFreeQ, Math.min(1000, quality))}
                onChange={(e) => onChangeQuality(Number(e.target.value))}
                aria-label={`${slot.materialName} quality`}
                className="flex-1 accent-fd-vermilion cursor-pointer"
              />
            )}

            <div className="flex w-[72px] shrink-0 items-baseline justify-end gap-1.5 font-mono">
              <span className="text-sm font-bold text-sky-700 dark:text-sky-400">
                {quality}
              </span>
              {activeBand && (
                <span className="text-[10px] font-semibold text-slate-500 dark:text-fd-khaki">
                  {activeBand.band}
                </span>
              )}
            </div>
          </div>

          {/* Clickable Material Snap Band Pills (B1..B8) */}
          {bands.length > 0 && (
            <div className="mt-1.5 flex flex-wrap items-center gap-1">
              {bands.map((b) => {
                const isActive = useSnap
                  ? b.value === quality
                  : activeBand?.band === b.band;
                return (
                  <button
                    key={b.band}
                    type="button"
                    onClick={() => onChangeQuality(b.value)}
                    title={`${b.band}: Quality ${b.value} (band ${b.start}–${b.end})`}
                    className={`rounded-[2px] border px-1.5 py-0.5 font-mono text-[10px] transition cursor-pointer ${isActive
                      ? 'border-sky-500 bg-sky-500/20 font-bold text-sky-800 dark:text-sky-300'
                      : 'border-slate-200/80 bg-fd-cream-card/70 text-slate-500 hover:border-sky-500/50 hover:text-fd-charcoal dark:border-fd-steel dark:bg-fd-carbon dark:text-fd-khaki dark:hover:text-fd-cream'
                      }`}
                  >
                    {b.value}
                  </button>
                );
              })}
            </div>
          )}

          {/* Per-Slot Stat Modifiers & Bracket Legend */}
          <div className="mt-2.5 space-y-2 border-t border-slate-200/70 pt-2 dark:border-fd-steel/70">
            {slot.modifiers.map((mod) => {
              const val = evaluateModifierAtQuality(mod, quality);
              const disp = formatModifierValueDisplay(mod, val);
              const legend = formatModifierLegend(mod);
              const toneCls =
                disp.tone === 'positive'
                  ? 'text-emerald-700 dark:text-emerald-400'
                  : disp.tone === 'negative'
                    ? 'text-fd-vermilion dark:text-red-400'
                    : 'text-slate-600 dark:text-fd-cream';

              return (
                <div key={mod.propertyKey}>
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-medium text-fd-charcoal dark:text-fd-cream">
                      {mod.propertyName}
                    </span>
                    <div className="flex items-baseline gap-2 font-mono font-bold">
                      {disp.secondary && (
                        <span className="text-[11px] font-normal text-slate-500 dark:text-fd-khaki">
                          {disp.secondary}
                        </span>
                      )}
                      <span className={toneCls}>{disp.primary}</span>
                    </div>
                  </div>
                  {legend && (
                    <div className="mt-0.5 text-center font-mono text-[10px] text-slate-500 dark:text-fd-khaki/90">
                      {legend}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
