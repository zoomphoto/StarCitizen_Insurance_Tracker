import {
  ArrowLeft,
  ArrowUpRight,
  Award,
  Box,
  Briefcase,
  Calculator,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Circle,
  Coins,
  Compass,
  FileText,
  Layers,
  Link2,
  Lock,
  MapPin,
  Minus,
  Package,
  Plus,
  Route,
  ShieldAlert,
  ShieldCheck,
  ShoppingCart,
  Sparkles,
  Terminal,
  Users,
  Wrench,
} from 'lucide-react';
import { Fragment, useEffect, useMemo, useState } from 'react';
import {
  buildRankCalculatorRows,
  CARGO_LOOT_SOURCE_META,
  evaluateMissionEligibility,
  formatDropOddsLabel,
  formatMinutesShort,
  formatMissionCargoFill,
  getMissionPayoutInfo,
  getUserRankForScope,
  normalizeLootMaterialKey,
} from '../services/progression';
import { buildAppUrl, type MissionDetailTab } from '../services/router';
import { buildFactionSlugMaps, toUrlSlug } from '../services/slugs';
import { loadMissionsViewPrefs, saveMissionsViewPrefs } from '../services/storage';
import type {
  BlueprintDefinition,
  FactionDefinition,
  MissionBlueprintDrop,
  MissionDefinition,
  MissionHaulingItem,
  OwnedBlueprintEntry,
  ReputationScopeDefinition,
  ShoppingListItem,
} from '../types';
import { MaterialSourcingModal } from './MaterialSourcingModal';
import { MissionUnlockPathPanel } from './MissionUnlockPathPanel';

export interface MissionDetailViewProps {
  mission: MissionDefinition;
  missionSlug: string;
  allMissions: MissionDefinition[];
  missionSlugById: Map<string, string>;
  factions: FactionDefinition[];
  blueprints: BlueprintDefinition[];
  userRanks: Record<string, string>;
  ownedBlueprints: Record<string, OwnedBlueprintEntry>;
  shoppingItems: ShoppingListItem[];
  activeTab: MissionDetailTab;
  backLabel?: string;
  showAllMissionsLink?: boolean;
  onChangeTab: (tab: MissionDetailTab) => void;
  onBack: () => void;
  onOpenAllMissions: () => void;
  onOpenMission: (mission: MissionDefinition) => void;
  onSetRank: (factionId: string, scopeId: string, rankId: string) => void;
  onSelectBlueprint: (blueprint: BlueprintDefinition) => void;
  onToggleOwnedBlueprint: (blueprintId: string) => void;
  onOpenFactionMissions: (factionId: string) => void;
  onOpenFactionReputation: (factionSlug: string) => void;
  onOpenMaterial?: (materialSlug: string) => void;
  onSavePurchaseOrder: (entries: ShoppingListItem[]) => void;
  onOpenShoppingList: () => void;
}

function formatHaulingItemAmount(item: MissionHaulingItem): string {
  const hasRange = item.maxAmount != null && item.maxAmount > item.minAmount;
  if (item.unit === 'SCU') {
    return hasRange ? `${item.minAmount}–${item.maxAmount} SCU` : `${item.minAmount} SCU`;
  }
  return hasRange ? `${item.minAmount}–${item.maxAmount}×` : `${item.minAmount}×`;
}

/**
 * Renders mission briefing text, turning bracketed dynamic tokens like [Item1], [Location],
 * [Destination] into FleetDock monospace badges and styling > Section Headers < cleanly.
 */
function FormattedBriefing({ text }: { text: string }) {
  const lines = text.split('\n');
  return (
    <div className="space-y-2.5 text-[13.5px] leading-relaxed text-slate-700 dark:text-fd-cream/90">
      {lines.map((line, lineIdx) => {
        const trimmed = line.trim();
        if (!trimmed) return <div key={lineIdx} className="h-1" />;

        if (/^>\s*.+\s*<$/.test(trimmed)) {
          return (
            <div
              key={lineIdx}
              className="pt-2 font-display text-xs font-bold uppercase tracking-[0.09em] text-fd-vermilion dark:text-amber-400"
            >
              {trimmed}
            </div>
          );
        }

        const parts = line.split(/(\[[A-Za-z0-9 _-]{2,32}\])/g);
        return (
          <p key={lineIdx} className={/^\s*-/.test(line) ? 'pl-3' : undefined}>
            {parts.map((part, pIdx) => {
              if (/^\[[A-Za-z0-9 _-]{2,32}\]$/.test(part)) {
                return (
                  <span
                    key={pIdx}
                    className="mx-0.5 inline-block rounded-[2px] border border-fd-olive/45 bg-fd-olive/12 px-1.5 py-0.5 font-mono text-[11px] font-bold uppercase text-fd-olive dark:border-fd-olive-pale/45 dark:bg-fd-olive/30 dark:text-fd-cream"
                  >
                    {part}
                  </span>
                );
              }
              return <Fragment key={pIdx}>{part}</Fragment>;
            })}
          </p>
        );
      })}
    </div>
  );
}

export function MissionDetailView({
  mission,
  missionSlug,
  allMissions,
  missionSlugById,
  factions,
  blueprints,
  userRanks,
  ownedBlueprints,
  shoppingItems,
  activeTab,
  backLabel = 'Back to Missions',
  showAllMissionsLink = false,
  onChangeTab,
  onBack,
  onOpenAllMissions,
  onOpenMission,
  onSetRank,
  onSelectBlueprint,
  onToggleOwnedBlueprint,
  onOpenFactionMissions,
  onOpenFactionReputation,
  onOpenMaterial,
  onSavePurchaseOrder,
  onOpenShoppingList,
}: MissionDetailViewProps) {
  const [crewSize, setCrewSize] = useState<number>(() => {
    const saved = loadMissionsViewPrefs().crewSize;
    return mission.canBeShared ? saved : 1;
  });
  const [guildTableExpanded, setGuildTableExpanded] = useState(true);
  const [copiedLink, setCopiedLink] = useState(false);
  const [sourcingModal, setSourcingModal] = useState<{
    items: MissionHaulingItem[];
    initialMaterialName: string | null;
  } | null>(null);

  const missionOrders = useMemo(
    () =>
      shoppingItems.filter(
        (it) => it.kind === 'material' && it.missionId === mission.id && it.status !== 'installed',
      ),
    [shoppingItems, mission.id],
  );

  const orderByMaterial = useMemo(() => {
    const map = new Map<string, ShoppingListItem>();
    for (const o of missionOrders) {
      map.set(o.targetName.toLowerCase(), o);
    }
    return map;
  }, [missionOrders]);

  // If mission isn't shareable, keep crew size at 1
  const effectiveCrewSize = mission.canBeShared ? crewSize : 1;

  useEffect(() => {
    if (!copiedLink) return;
    const t = window.setTimeout(() => setCopiedLink(false), 2000);
    return () => window.clearTimeout(t);
  }, [copiedLink]);

  const handleSetCrewSize = (n: number) => {
    setCrewSize(n);
    saveMissionsViewPrefs({ crewSize: n });
  };

  const handleCopyLink = () => {
    if (typeof window === 'undefined' || !navigator.clipboard) return;
    navigator.clipboard
      .writeText(window.location.href)
      .then(() => setCopiedLink(true))
      .catch(() => {});
  };

  const factionsById = useMemo(
    () => new Map(factions.map((f) => [f.id, f])),
    [factions],
  );
  const factionSlugs = useMemo(() => buildFactionSlugMaps(factions), [factions]);
  const blueprintsById = useMemo(
    () => new Map(blueprints.map((b) => [b.id, b])),
    [blueprints],
  );

  const craftingMaterialKeys = useMemo(() => {
    const keys = new Set<string>();
    for (const bp of blueprints) {
      for (const slot of bp.recipe || []) {
        if (slot.materialName) keys.add(normalizeLootMaterialKey(slot.materialName));
      }
    }
    return keys;
  }, [blueprints]);

  const cargoLootGroups = useMemo(() => mission.cargoLoot ?? [], [mission.cargoLoot]);
  const distinctLootCount = useMemo(() => {
    const s = new Set<string>();
    for (const g of cargoLootGroups) {
      for (const it of g.items) s.add(normalizeLootMaterialKey(it.name));
    }
    return s.size;
  }, [cargoLootGroups]);

  const eligibility = useMemo(
    () => evaluateMissionEligibility(mission, factionsById, userRanks),
    [mission, factionsById, userRanks],
  );

  const payout = useMemo(() => getMissionPayoutInfo(mission), [mission]);

  // Group blueprint drops by poolName so multi-item pools display together cleanly
  const blueprintPools = useMemo(() => {
    const pools = new Map<
      string,
      {
        poolName: string;
        poolLabel?: string;
        chance: number;
        poolSize: number;
        drops: Array<{ drop: MissionBlueprintDrop; bp: BlueprintDefinition }>;
      }
    >();

    for (const drop of mission.blueprintDrops) {
      const bp = blueprintsById.get(drop.blueprintId);
      if (!bp) continue;
      const key = drop.poolName || 'Reward Pool';
      let pool = pools.get(key);
      if (!pool) {
        pool = {
          poolName: key,
          poolLabel: drop.poolLabel,
          chance: drop.chance,
          poolSize: drop.poolSize,
          drops: [],
        };
        pools.set(key, pool);
      }
      pool.drops.push({ drop, bp });
    }

    return Array.from(pools.values());
  }, [mission.blueprintDrops, blueprintsById]);

  const missionBpOwnership = useMemo(() => {
    const uniqueIds = new Set<string>();
    for (const pool of blueprintPools) {
      for (const { bp } of pool.drops) {
        uniqueIds.add(bp.id);
      }
    }
    let owned = 0;
    for (const id of uniqueIds) {
      if (ownedBlueprints[id]) owned++;
    }
    return { owned, total: uniqueIds.size };
  }, [blueprintPools, ownedBlueprints]);

  // Primary faction rep & guild rep for the Rep Calculator tab
  const repBreakdown = useMemo(() => {
    const entries = mission.repRewards
      .map((rr) => {
        const fac = factionsById.get(rr.factionId);
        const scope = fac?.scopes.find((s) => s.id === rr.scopeId) || fac?.scopes[0];
        return { rr, fac, scope, isGuild: Boolean(fac?.isGuild) };
      })
      .filter((x) => x.rr.amount > 0);

    const primary =
      entries.find((e) => !e.isGuild && e.rr.factionId === mission.factionId) ||
      entries.find((e) => !e.isGuild) ||
      entries[0];
    const guild = entries.find((e) => e.isGuild && e !== primary);
    return { primary, guild, all: entries };
  }, [mission.repRewards, mission.factionId, factionsById]);

  const primaryReq = useMemo(() => {
    if (!repBreakdown.primary) return mission.rankRequirements[0];
    return (
      mission.rankRequirements.find(
        (r) =>
          r.factionId === repBreakdown.primary?.rr.factionId &&
          r.scopeId === repBreakdown.primary?.rr.scopeId,
      ) || mission.rankRequirements[0]
    );
  }, [mission.rankRequirements, repBreakdown.primary]);

  const primaryCalcRows = useMemo(() => {
    if (!repBreakdown.primary?.scope) return [];
    const { fac, scope, rr } = repBreakdown.primary;
    const perPlayerXp = rr.amount / Math.max(1, effectiveCrewSize);
    const userRank = getUserRankForScope(fac, scope, userRanks);
    return buildRankCalculatorRows(scope, perPlayerXp, {
      minRankId: primaryReq?.minRankId,
      maxRankId: primaryReq?.maxRankId,
      userRankId: userRank?.id,
    });
  }, [repBreakdown.primary, effectiveCrewSize, userRanks, primaryReq]);

  const guildCalcRows = useMemo(() => {
    if (!repBreakdown.guild?.scope) return [];
    const { fac, scope, rr } = repBreakdown.guild;
    const perPlayerXp = rr.amount / Math.max(1, effectiveCrewSize);
    const userRank = getUserRankForScope(fac, scope, userRanks);
    return buildRankCalculatorRows(scope, perPlayerXp, {
      userRankId: userRank?.id,
    });
  }, [repBreakdown.guild, effectiveCrewSize, userRanks]);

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

  const spawnLabel = mission.systems.length > 0 ? mission.systems.join(' / ') : 'Multi-System';
  const acceptAt = mission.acceptAt;
  const rules = mission.rules;
  const isBoard = acceptAt?.kind === 'career_board' || acceptAt?.kind === 'notice_board';
  const isBoth = acceptAt?.kind === 'both';

  const acceptGuidance = isBoard
    ? acceptAt?.kind === 'notice_board'
      ? 'Accepted at the Personal Contracts notice board terminal (not in mobiGlas).'
      : 'Accepted at the guild career terminal (not in mobiGlas).'
    : isBoth
      ? 'Available at the station contracts terminal or in your mobiGlas Contracts Manager.'
      : 'Accepted directly from your mobiGlas Contracts Manager (F1 → Contracts).';

  const channelLabel = isBoard
    ? acceptAt?.boardType
      ? `${acceptAt.boardType} Board`
      : 'Station Board'
    : isBoth
      ? 'Board / mobiGlas'
      : 'mobiGlas';

  const perPlayerUec = payout.amount
    ? Math.round(payout.amount / Math.max(1, effectiveCrewSize))
    : undefined;

  const primaryFactionSlug = mission.factionId
    ? factionSlugs.slugById.get(mission.factionId)
    : undefined;
  const guildFactionSlug = mission.guildFactionId
    ? factionSlugs.slugById.get(mission.guildFactionId)
    : undefined;

  const haulingItems = mission.hauling?.items ?? [];
  const haulingAlternatives = mission.hauling?.alternatives ?? [];
  const hasHaulingDetails = Boolean(
    mission.hauling &&
      (haulingItems.length > 0 ||
        haulingAlternatives.length > 0 ||
        mission.hauling.minScu != null ||
        mission.hauling.maxBoxScu != null ||
        mission.hauling.cargoGrade ||
        mission.hauling.cargoRoute ||
        (mission.hauling.commodities && mission.hauling.commodities.length > 0)),
  );

  return (
    <div className="mx-auto max-w-7xl space-y-5">
      {/* Top Utility Navigation */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-2 rounded-[4px] border border-slate-300 bg-fd-cream-card px-3.5 py-2 font-display text-xs font-bold uppercase tracking-[0.06em] text-fd-charcoal transition hover:border-fd-vermilion hover:text-fd-vermilion dark:border-fd-steel dark:bg-fd-carbon dark:text-fd-cream dark:hover:border-fd-vermilion cursor-pointer"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            {backLabel}
          </button>

          {showAllMissionsLink && (
            <a
              href={buildAppUrl({ page: 'missions' })}
              onClick={(e) => {
                if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
                e.preventDefault();
                onOpenAllMissions();
              }}
              className="inline-flex items-center gap-1.5 rounded-[4px] border border-slate-200 bg-fd-cream-subtle/60 px-3 py-2 font-display text-xs font-semibold uppercase tracking-[0.05em] text-slate-600 transition hover:border-fd-olive hover:text-fd-charcoal dark:border-fd-steel dark:bg-fd-charcoal dark:text-fd-khaki dark:hover:text-fd-cream cursor-pointer"
            >
              <Briefcase className="h-3.5 w-3.5" />
              All Missions
            </a>
          )}
        </div>

        <button
          type="button"
          onClick={handleCopyLink}
          className="inline-flex items-center gap-1.5 rounded-[4px] border border-slate-200 bg-fd-cream-card px-3 py-2 font-display text-[11px] font-semibold uppercase tracking-[0.06em] text-slate-600 transition hover:border-fd-olive hover:text-fd-charcoal dark:border-fd-steel dark:bg-fd-carbon dark:text-fd-khaki dark:hover:border-fd-khaki/60 dark:hover:text-fd-cream cursor-pointer"
        >
          {copiedLink ? (
            <>
              <Check className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
              Copied URL
            </>
          ) : (
            <>
              <Link2 className="h-3.5 w-3.5" />
              Copy Link
            </>
          )}
        </button>
      </div>

      {/* FleetDock Contract Dossier Hero */}
      <section className="relative overflow-hidden rounded-[6px] border border-slate-200 bg-fd-cream-card shadow-xs dark:border-fd-steel dark:bg-fd-carbon">
        {/* Signature FleetDock dual-tone top accent stripe */}
        <div className="flex h-[3px] w-full bg-slate-200/70 dark:bg-fd-steel/60">
          <div className="w-36 bg-fd-vermilion" />
          <div className="w-24 bg-fd-olive" />
        </div>

        <div className="p-5 sm:p-6">
          {/* Top Eyebrow + Status Stamps */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2 font-display text-[11px] font-bold uppercase tracking-[0.11em]">
              <span className="text-fd-vermilion">Contract Dossier</span>
              <span className="text-slate-300 dark:text-fd-steel">/</span>
              <span className="text-slate-600 dark:text-fd-khaki">{mission.missionType}</span>
              <span className="text-slate-300 dark:text-fd-steel">/</span>
              <span className="font-mono text-[11px] tracking-[0.04em] text-fd-charcoal dark:text-fd-cream">
                {spawnLabel}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {mission.lawful ? (
                <span className="inline-flex items-center gap-1 rounded-[2px] border border-fd-olive/45 bg-fd-olive/12 px-2 py-0.5 font-display text-[10px] font-bold uppercase tracking-[0.07em] text-fd-olive dark:border-fd-olive-pale/40 dark:bg-fd-olive/30 dark:text-fd-cream">
                  <ShieldCheck className="h-3 w-3" />
                  Lawful
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 rounded-[2px] border border-fd-vermilion/50 bg-fd-vermilion/15 px-2 py-0.5 font-display text-[10px] font-bold uppercase tracking-[0.07em] text-fd-vermilion dark:text-red-300">
                  <ShieldAlert className="h-3 w-3" />
                  Unlawful
                </span>
              )}

              {eligibility.eligible ? (
                <span className="inline-flex items-center gap-1 rounded-[2px] border border-emerald-600/40 bg-emerald-600/12 px-2.5 py-0.5 font-display text-[10px] font-bold uppercase tracking-[0.07em] text-emerald-700 dark:border-emerald-500/40 dark:bg-emerald-500/15 dark:text-emerald-300">
                  <CheckCircle2 className="h-3 w-3" />
                  Eligible
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 rounded-[2px] border border-amber-600/45 bg-amber-500/15 px-2.5 py-0.5 font-display text-[10px] font-bold uppercase tracking-[0.07em] text-amber-800 dark:border-amber-500/45 dark:text-amber-300">
                  <Lock className="h-3 w-3" />
                  Rank Locked
                </span>
              )}
            </div>
          </div>

          {/* Mission Title */}
          <h1 className="mt-2.5 font-display text-2xl font-bold uppercase leading-tight tracking-[0.03em] text-fd-charcoal sm:text-3xl dark:text-fd-cream">
            {mission.title}
          </h1>

          {/* Structured Spec Strip (Replaces pill soup) */}
          <div className="mt-4 grid grid-cols-2 gap-x-6 gap-y-3 border-t border-slate-200/80 pt-4 sm:grid-cols-4 dark:border-fd-steel">
            <div className="min-w-0">
              <div className="font-mono text-[10px] font-semibold uppercase tracking-[0.09em] text-slate-500 dark:text-fd-khaki">
                Contractor
              </div>
              <div className="mt-0.5 truncate text-xs font-semibold text-fd-charcoal dark:text-fd-cream">
                {mission.factionName ? (
                  primaryFactionSlug ? (
                    <a
                      href={buildAppUrl({ page: 'reputation', factionSlug: primaryFactionSlug })}
                      onClick={(e) => {
                        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0)
                          return;
                        e.preventDefault();
                        onOpenFactionReputation(primaryFactionSlug);
                      }}
                      className="text-fd-vermilion hover:underline dark:text-fd-vermilion-hover"
                    >
                      {mission.factionName}
                    </a>
                  ) : (
                    mission.factionName
                  )
                ) : (
                  mission.missionGiver || 'Independent'
                )}
              </div>
            </div>

            {mission.guildFactionName ? (
              <div className="min-w-0">
                <div className="font-mono text-[10px] font-semibold uppercase tracking-[0.09em] text-slate-500 dark:text-fd-khaki">
                  Guild Standing
                </div>
                <div className="mt-0.5 truncate text-xs font-semibold text-fd-charcoal dark:text-fd-cream">
                  {guildFactionSlug ? (
                    <a
                      href={buildAppUrl({ page: 'reputation', factionSlug: guildFactionSlug })}
                      onClick={(e) => {
                        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0)
                          return;
                        e.preventDefault();
                        onOpenFactionReputation(guildFactionSlug);
                      }}
                      className="text-fd-olive hover:underline dark:text-fd-olive-pale"
                    >
                      {mission.guildFactionName}
                    </a>
                  ) : (
                    mission.guildFactionName
                  )}
                </div>
              </div>
            ) : (
              <div className="min-w-0">
                <div className="font-mono text-[10px] font-semibold uppercase tracking-[0.09em] text-slate-500 dark:text-fd-khaki">
                  Region
                </div>
                <div className="mt-0.5 truncate text-xs font-semibold text-fd-charcoal dark:text-fd-cream">
                  {mission.regions && mission.regions.length > 0
                    ? mission.regions.join(', ')
                    : spawnLabel}
                </div>
              </div>
            )}

            <div className="min-w-0">
              <div className="font-mono text-[10px] font-semibold uppercase tracking-[0.09em] text-slate-500 dark:text-fd-khaki">
                Access Channel
              </div>
              <div className="mt-0.5 inline-flex items-center gap-1.5 text-xs font-semibold text-fd-charcoal dark:text-fd-cream">
                <Terminal className="h-3.5 w-3.5 shrink-0 text-fd-olive dark:text-fd-olive-pale" />
                <span className="truncate">{channelLabel}</span>
              </div>
            </div>

            <div className="min-w-0">
              <div className="font-mono text-[10px] font-semibold uppercase tracking-[0.09em] text-slate-500 dark:text-fd-khaki">
                Crew Sharing
              </div>
              <div className="mt-0.5 inline-flex items-center gap-1.5 text-xs font-semibold text-fd-charcoal dark:text-fd-cream">
                <Users className="h-3.5 w-3.5 shrink-0 text-slate-400 dark:text-fd-khaki" />
                <span>{mission.canBeShared ? 'Shareable' : 'Solo Only'}</span>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* FleetDock Segmented Navigation Rail */}
      <div
        role="tablist"
        aria-label="Contract sections"
        className="flex flex-wrap items-center gap-1.5 rounded-[5px] border border-slate-200 bg-fd-cream-subtle/80 p-1.5 dark:border-fd-steel dark:bg-fd-charcoal"
      >
        {(
          [
            { id: 'overview', label: 'Contract Overview', icon: FileText },
            {
              id: 'requirements',
              label: 'Clearance & Rules',
              icon: ShieldCheck,
              badge: eligibility.checks.length > 0 ? String(eligibility.checks.length) : undefined,
            },
            ...(mission.rankRequirements.length > 0
              ? [
                  {
                    id: 'unlock' as const,
                    label: 'Unlock Path',
                    icon: Route,
                    badge: !eligibility.eligible
                      ? `${eligibility.checks.filter((c) => !c.met).length} locked`
                      : undefined,
                    highlight: !eligibility.eligible,
                  },
                ]
              : []),
            { id: 'calculator', label: 'Rep Calculator', icon: Calculator },
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          const highlight = 'highlight' in tab && Boolean(tab.highlight);
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => onChangeTab(tab.id)}
              className={`inline-flex flex-1 items-center justify-center gap-2 rounded-[4px] px-4 py-2 font-display text-xs font-bold uppercase tracking-[0.07em] transition sm:flex-initial cursor-pointer ${
                active
                  ? 'bg-fd-olive text-fd-cream shadow-2xs dark:bg-fd-olive-soft'
                  : highlight
                    ? 'text-fd-vermilion hover:bg-fd-cream-card dark:text-red-300 dark:hover:bg-fd-carbon'
                    : 'text-slate-600 hover:bg-fd-cream-card hover:text-fd-charcoal dark:text-fd-khaki dark:hover:bg-fd-carbon dark:hover:text-fd-cream'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              <span>{tab.label}</span>
              {'badge' in tab && tab.badge && (
                <span
                  className={`rounded-[2px] px-1.5 py-0.5 font-mono text-[10px] leading-none ${
                    active
                      ? 'bg-fd-charcoal/25 text-fd-cream'
                      : highlight
                        ? 'bg-fd-vermilion/15 text-fd-vermilion dark:text-red-300'
                        : 'bg-slate-200/80 text-slate-600 dark:bg-fd-steel dark:text-fd-khaki'
                  }`}
                >
                  {tab.badge}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* ==================================================================== */}
      {/* TAB 1: CONTRACT OVERVIEW (Asymmetric 2-Column FleetDock Dossier)     */}
      {/* ==================================================================== */}
      {activeTab === 'overview' && (
        <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_330px] lg:items-start">
          {/* LEFT MAIN COLUMN: Materials Manifest, Briefing, Blueprints */}
          <div className="space-y-5">
            {/* Required Cargo & Materials Manifest (Individual Per-Material Totals) */}
            {hasHaulingDetails && mission.hauling && (
              <section className="overflow-hidden rounded-[6px] border border-slate-200 bg-fd-cream-card dark:border-fd-steel dark:bg-fd-carbon">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-fd-cream-subtle/70 px-4 py-2.5 dark:border-fd-steel dark:bg-fd-charcoal/85">
                  <div className="inline-flex items-center gap-2 font-display text-xs font-bold uppercase tracking-[0.08em] text-fd-charcoal dark:text-fd-cream">
                    <Box className="h-4 w-4 text-fd-vermilion" />
                    <span>Required Cargo &amp; Materials</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {haulingItems.length > 0 && (
                      <span className="font-mono text-[10px] uppercase tracking-[0.06em] text-slate-500 dark:text-fd-khaki">
                        {haulingItems.length}{' '}
                        {haulingItems.length === 1 ? 'material' : 'distinct materials'}
                      </span>
                    )}
                    {mission.hauling.cargoGrade && (
                      <span className="rounded-[2px] border border-fd-olive/40 bg-fd-olive/12 px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase text-fd-olive dark:border-fd-olive-pale/40 dark:bg-fd-olive/30 dark:text-fd-cream">
                        {mission.hauling.cargoGrade}
                      </span>
                    )}
                    {missionOrders.length > 0 && (
                      <button
                        type="button"
                        onClick={onOpenShoppingList}
                        className="inline-flex items-center gap-1 rounded-[3px] border border-emerald-600/45 bg-emerald-600/12 px-2 py-1 font-display text-[10px] font-bold uppercase tracking-[0.06em] text-emerald-700 transition hover:bg-emerald-600 hover:text-fd-cream dark:border-emerald-500/40 dark:bg-emerald-500/15 dark:text-emerald-300 cursor-pointer"
                        title="View active purchase order in Procurement Manifest"
                      >
                        <CheckCircle2 className="h-3 w-3" />
                        PO ({missionOrders.length})
                      </button>
                    )}
                    {haulingItems.length > 0 && (
                      <button
                        type="button"
                        onClick={() =>
                          setSourcingModal({
                            items: haulingItems,
                            initialMaterialName:
                              haulingItems.length === 1 ? haulingItems[0].name : null,
                          })
                        }
                        className="inline-flex items-center gap-1.5 rounded-[3px] bg-fd-vermilion px-2.5 py-1 font-display text-[11px] font-bold uppercase tracking-[0.06em] text-fd-cream shadow-2xs transition hover:bg-fd-vermilion-hover cursor-pointer"
                      >
                        <ShoppingCart className="h-3 w-3" />
                        {haulingItems.length > 1 ? 'Source All' : 'Find Buy Locations'}
                      </button>
                    )}
                  </div>
                </div>

                <div className="p-4">
                  {/* Individual per-material clickable cards */}
                  {haulingItems.length > 0 && (
                    <div
                      className={`grid gap-2.5 ${
                        haulingItems.length > 1 ? 'sm:grid-cols-2' : 'grid-cols-1'
                      }`}
                    >
                      {haulingItems.map((item, idx) => {
                        const existingPo = orderByMaterial.get(item.name.toLowerCase());
                        return (
                          <button
                            key={`${item.name}-${item.unit}-${idx}`}
                            type="button"
                            onClick={() =>
                              setSourcingModal({
                                items: haulingItems,
                                initialMaterialName: item.name,
                              })
                            }
                            className="group flex w-full items-center justify-between gap-3 rounded-[4px] border border-slate-200 border-l-3 border-l-fd-olive bg-fd-cream-subtle/50 px-3.5 py-2.5 text-left transition hover:border-fd-vermilion hover:bg-fd-cream-subtle dark:border-fd-steel dark:border-l-fd-olive-pale dark:bg-fd-charcoal/75 dark:hover:border-fd-vermilion dark:hover:bg-fd-steel/50 cursor-pointer"
                            title={`Click to view buy locations and create a purchase order for ${item.name}`}
                          >
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5">
                                <span className="truncate font-display text-sm font-bold text-fd-charcoal transition group-hover:text-fd-vermilion dark:text-fd-cream dark:group-hover:text-fd-cream">
                                  {item.name}
                                </span>
                                <ArrowUpRight className="h-3.5 w-3.5 shrink-0 text-slate-400 transition group-hover:text-fd-vermilion dark:text-fd-khaki" />
                              </div>

                              <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-[10px]">
                                {existingPo ? (
                                  <span className="inline-flex items-center gap-1 font-semibold text-emerald-700 dark:text-emerald-400">
                                    <MapPin className="h-2.5 w-2.5" />
                                    PO: {existingPo.selectedShop || 'Planned'}
                                  </span>
                                ) : (
                                  <span className="text-slate-500 transition group-hover:text-fd-vermilion dark:text-fd-khaki dark:group-hover:text-fd-cream/90">
                                    Click to find buy locations
                                  </span>
                                )}
                                {item.maxBoxScu ? (
                                  <span className="text-slate-500 dark:text-fd-khaki">
                                    · Max {item.maxBoxScu} SCU crate
                                  </span>
                                ) : null}
                              </div>
                            </div>

                            <div className="shrink-0 rounded-[3px] border border-amber-500/35 bg-amber-500/12 px-2.5 py-1 font-mono text-sm font-bold tabular-nums text-amber-800 dark:border-amber-400/30 dark:bg-amber-400/12 dark:text-amber-300">
                              {formatHaulingItemAmount(item)}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  )}

                  {/* Alternative deliverable options (e.g., deliver any one of these) */}
                  {haulingAlternatives.length > 0 && (
                    <div className={haulingItems.length > 0 ? 'mt-4' : ''}>
                      <div className="mb-2 inline-flex items-center gap-1.5 font-mono text-[10px] font-bold uppercase tracking-[0.08em] text-slate-500 dark:text-fd-khaki">
                        <Layers className="h-3.5 w-3.5 text-fd-olive dark:text-fd-olive-pale" />
                        <span>Deliver Any One Option</span>
                      </div>
                      <div className="grid gap-2 sm:grid-cols-2">
                        {haulingAlternatives.map((optItems, optIdx) => (
                          <button
                            key={optIdx}
                            type="button"
                            onClick={() =>
                              setSourcingModal({
                                items: optItems,
                                initialMaterialName: optItems.length === 1 ? optItems[0].name : null,
                              })
                            }
                            className="rounded-[4px] border border-dashed border-slate-300 bg-fd-cream-subtle/40 px-3 py-2 text-left transition hover:border-fd-vermilion hover:bg-fd-cream-subtle dark:border-fd-steel dark:bg-fd-charcoal/60 dark:hover:border-fd-vermilion cursor-pointer"
                          >
                            <div className="flex items-center justify-between font-mono text-[10px] font-bold uppercase tracking-[0.06em] text-slate-500 dark:text-fd-khaki">
                              <span>Option {optIdx + 1}</span>
                              <span className="text-[9px] text-fd-vermilion">Source →</span>
                            </div>
                            <div className="mt-1 space-y-1">
                              {optItems.map((it, i) => (
                                <div
                                  key={`${it.name}-${i}`}
                                  className="flex items-center justify-between gap-2 text-xs"
                                >
                                  <span className="truncate font-medium text-fd-charcoal dark:text-fd-cream">
                                    {it.name}
                                  </span>
                                  <span className="shrink-0 font-mono font-bold text-amber-700 dark:text-amber-300">
                                    {formatHaulingItemAmount(it)}
                                  </span>
                                </div>
                              ))}
                            </div>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Fallback for legacy hauling entries that only specify container size / volume without item breakdown */}
                  {haulingItems.length === 0 && haulingAlternatives.length === 0 && (
                    <div className="flex flex-wrap items-center gap-3 text-xs text-fd-charcoal dark:text-fd-cream">
                      {mission.hauling.minScu != null && (
                        <span className="rounded-[3px] border border-amber-500/35 bg-amber-500/10 px-2.5 py-1 font-mono font-bold text-amber-800 dark:text-amber-300">
                          {mission.hauling.maxScu &&
                          mission.hauling.maxScu !== mission.hauling.minScu
                            ? `${mission.hauling.minScu}–${mission.hauling.maxScu} SCU`
                            : `${mission.hauling.minScu} SCU`}
                        </span>
                      )}
                      {mission.hauling.maxBoxScu && (
                        <span className="font-mono text-slate-600 dark:text-fd-khaki">
                          Max container: {mission.hauling.maxBoxScu} SCU
                        </span>
                      )}
                      {mission.hauling.commodities && mission.hauling.commodities.length > 0 && (
                        <span className="text-slate-600 dark:text-fd-khaki">
                          Commodities: {mission.hauling.commodities.join(', ')}
                        </span>
                      )}
                    </div>
                  )}

                  {mission.hauling.cargoRoute && (
                    <div className="mt-3 border-t border-slate-200/70 pt-2.5 font-mono text-[11px] text-slate-500 dark:border-fd-steel dark:text-fd-khaki">
                      Route: {mission.hauling.cargoRoute}
                    </div>
                  )}
                </div>
              </section>
            )}

            {/* Possible Ship Cargo Loot (from Game2.dcb CargoManifest tables) */}
            {cargoLootGroups.length > 0 && (
              <section className="overflow-hidden rounded-[6px] border border-slate-200 bg-fd-cream-card dark:border-fd-steel dark:bg-fd-carbon">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-fd-cream-subtle/70 px-4 py-2.5 dark:border-fd-steel dark:bg-fd-charcoal/85">
                  <div className="inline-flex items-center gap-2 font-display text-xs font-bold uppercase tracking-[0.08em] text-fd-charcoal dark:text-fd-cream">
                    <Package className="h-4 w-4 text-fd-vermilion" />
                    <span>Possible Ship Cargo Loot</span>
                  </div>
                  <span className="font-mono text-[10px] uppercase tracking-[0.06em] text-slate-500 dark:text-fd-khaki">
                    {distinctLootCount} {distinctLootCount === 1 ? 'commodity' : 'commodities'} · rolled on ship spawn
                  </span>
                </div>

                <div className="space-y-4 p-4">
                  {cargoLootGroups.map((group, gIdx) => {
                    const sourceMeta = CARGO_LOOT_SOURCE_META[group.sourceKind];
                    const fillLabel = formatMissionCargoFill(group);
                    const hasFixedBoxes = group.items.some((i) => i.boxes != null);
                    return (
                      <div
                        key={`${group.sourceKind}-${group.legality}-${group.shipPoolLabel || gIdx}-${gIdx}`}
                        className="rounded-[5px] border border-slate-200/90 bg-fd-cream-subtle/45 p-3.5 dark:border-fd-steel dark:bg-fd-charcoal/70"
                      >
                        {/* Group Meta Row */}
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span
                              className={`inline-flex items-center rounded-[2px] border px-1.5 py-0.5 font-display text-[10px] font-bold uppercase tracking-[0.05em] ${sourceMeta.badgeClass}`}
                            >
                              {sourceMeta.label}
                            </span>
                            {group.legality !== 'Custom' && (
                              <span
                                className={`rounded-[2px] border px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase ${
                                  group.legality === 'Illegal'
                                    ? 'border-fd-vermilion/40 bg-fd-vermilion/10 text-fd-vermilion dark:text-red-300'
                                    : group.legality === 'Mixed'
                                      ? 'border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-300'
                                      : 'border-emerald-600/35 bg-emerald-600/10 text-emerald-700 dark:text-emerald-300'
                                }`}
                              >
                                {group.legality} Cargo
                              </span>
                            )}
                            {group.shipPoolLabel && (
                              <span className="rounded-[2px] border border-slate-300 bg-fd-cream-card px-1.5 py-0.5 font-mono text-[10px] font-semibold text-fd-charcoal dark:border-fd-steel dark:bg-fd-carbon dark:text-fd-cream">
                                {group.shipPoolLabel}
                              </span>
                            )}
                          </div>

                          {fillLabel ? (
                            <span className="font-mono text-[11px] font-semibold text-slate-600 dark:text-fd-khaki">
                              {fillLabel}
                            </span>
                          ) : hasFixedBoxes ? (
                            <span className="font-mono text-[11px] font-semibold text-amber-700 dark:text-amber-300">
                              Fixed container loadout
                            </span>
                          ) : null}
                        </div>

                        {/* Possible Ships Pool (e.g. C2/M2/A2/Carrack/890 Jump) */}
                        {group.exampleShips && group.exampleShips.length > 0 && (
                          <div className="mt-2 flex flex-wrap items-center gap-1">
                            <span className="mr-1 font-mono text-[10px] font-semibold uppercase tracking-[0.05em] text-slate-500 dark:text-fd-khaki">
                              Ships:
                            </span>
                            {group.exampleShips.map((shipName) => (
                              <span
                                key={shipName}
                                className="rounded-[2px] border border-slate-200 bg-fd-cream-card px-1.5 py-0.5 font-mono text-[10px] text-slate-700 dark:border-fd-steel dark:bg-fd-carbon dark:text-fd-cream/90"
                              >
                                {shipName}
                              </span>
                            ))}
                          </div>
                        )}

                        {/* Lootable Commodities Grid */}
                        <div className="mt-3 grid gap-2 sm:grid-cols-2 md:grid-cols-3">
                          {group.items.map((item) => {
                            const matSlug = toUrlSlug(item.name);
                            const matHref = buildAppUrl({
                              page: 'materials',
                              materialSlug: matSlug,
                              tab: 'loot',
                            });
                            const isCraftingMat = craftingMaterialKeys.has(
                              normalizeLootMaterialKey(item.name),
                            );
                            return (
                              <a
                                key={`${item.name}-${item.chancePct}-${item.boxes ?? 0}`}
                                href={matHref}
                                onClick={(e) => {
                                  if (
                                    !onOpenMaterial ||
                                    e.metaKey ||
                                    e.ctrlKey ||
                                    e.shiftKey ||
                                    e.altKey ||
                                    e.button !== 0
                                  ) {
                                    return;
                                  }
                                  e.preventDefault();
                                  onOpenMaterial(matSlug);
                                }}
                                className="group flex items-center justify-between gap-2 rounded-[4px] border border-slate-200 bg-fd-cream-card px-3 py-2 text-left transition hover:border-fd-vermilion hover:bg-fd-cream-subtle dark:border-fd-steel dark:bg-fd-carbon dark:hover:border-fd-vermilion dark:hover:bg-fd-steel/50"
                                title={`View ${item.name} market prices and all mission loot sources`}
                              >
                                <div className="min-w-0">
                                  <div className="flex items-center gap-1.5">
                                    <span className="truncate font-display text-xs font-bold text-fd-charcoal transition group-hover:text-fd-vermilion dark:text-fd-cream">
                                      {item.name}
                                    </span>
                                    <ArrowUpRight className="h-3 w-3 shrink-0 text-slate-400 transition group-hover:text-fd-vermilion dark:text-fd-khaki" />
                                  </div>
                                  {isCraftingMat && (
                                    <span className="mt-0.5 inline-block rounded-[2px] border border-fd-olive/40 bg-fd-olive/12 px-1 py-0.2 font-mono text-[9px] font-bold uppercase tracking-[0.04em] text-fd-olive dark:border-fd-olive-pale/40 dark:bg-fd-olive/30 dark:text-fd-cream">
                                      Crafting Mat
                                    </span>
                                  )}
                                </div>

                                <div className="shrink-0 text-right font-mono tabular-nums">
                                  {item.boxes != null ? (
                                    <span className="rounded-[3px] border border-amber-500/40 bg-amber-500/12 px-1.5 py-0.5 text-[11px] font-bold text-amber-800 dark:border-amber-400/35 dark:bg-amber-400/15 dark:text-amber-300">
                                      {item.boxes} {item.boxes === 1 ? 'box' : 'boxes'}
                                    </span>
                                  ) : (
                                    <span className="rounded-[3px] border border-slate-300 bg-fd-cream-subtle px-1.5 py-0.5 text-[11px] font-bold text-fd-charcoal dark:border-fd-steel dark:bg-fd-charcoal dark:text-fd-cream">
                                      {item.chancePct}%
                                    </span>
                                  )}
                                </div>
                              </a>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            )}

            {/* Target Items (if any) */}
            {mission.missionItems && mission.missionItems.length > 0 && (
              <section className="overflow-hidden rounded-[6px] border border-slate-200 bg-fd-cream-card dark:border-fd-steel dark:bg-fd-carbon">
                <div className="border-b border-slate-200 bg-fd-cream-subtle/70 px-4 py-2.5 dark:border-fd-steel dark:bg-fd-charcoal/85">
                  <div className="inline-flex items-center gap-2 font-display text-xs font-bold uppercase tracking-[0.08em] text-fd-charcoal dark:text-fd-cream">
                    <Package className="h-4 w-4 text-fd-olive dark:text-fd-olive-pale" />
                    <span>Target Item{mission.missionItems.length === 1 ? '' : 's'}</span>
                  </div>
                </div>
                <div className="flex flex-wrap gap-2 p-4">
                  {mission.missionItems.map((item) => (
                    <span
                      key={item}
                      className="rounded-[3px] border border-slate-300 bg-fd-cream-subtle/70 px-2.5 py-1 text-xs font-semibold text-fd-charcoal dark:border-fd-steel dark:bg-fd-charcoal dark:text-fd-cream"
                    >
                      {item}
                    </span>
                  ))}
                </div>
              </section>
            )}

            {/* Contract Briefing Dispatch */}
            <section className="overflow-hidden rounded-[6px] border border-slate-200 bg-fd-cream-card dark:border-fd-steel dark:bg-fd-carbon">
              <div className="flex items-center justify-between border-b border-slate-200 bg-fd-cream-subtle/70 px-4 py-2.5 dark:border-fd-steel dark:bg-fd-charcoal/85">
                <div className="inline-flex items-center gap-2 font-display text-xs font-bold uppercase tracking-[0.08em] text-fd-charcoal dark:text-fd-cream">
                  <FileText className="h-4 w-4 text-fd-vermilion" />
                  <span>Contract Dispatch</span>
                </div>
              </div>

              <div className="border-l-3 border-l-fd-vermilion/70 p-4 sm:p-5">
                {mission.description ? (
                  <FormattedBriefing text={mission.description} />
                ) : (
                  <p className="text-xs italic text-slate-500 dark:text-fd-khaki">
                    No contract briefing text recorded in game data for this mission.
                  </p>
                )}
              </div>
            </section>

            {/* Blueprint Reward Pools */}
            {blueprintPools.length > 0 && (
              <section className="overflow-hidden rounded-[6px] border border-slate-200 bg-fd-cream-card dark:border-fd-steel dark:bg-fd-carbon">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-fd-cream-subtle/70 px-4 py-2.5 dark:border-fd-steel dark:bg-fd-charcoal/85">
                  <div className="inline-flex items-center gap-2 font-display text-xs font-bold uppercase tracking-[0.08em] text-fd-charcoal dark:text-fd-cream">
                    <Sparkles className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                    <span>Blueprint Rewards</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span
                      className={`inline-flex items-center gap-1 rounded-[2px] border px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-[0.05em] ${
                        missionBpOwnership.total > 0 &&
                        missionBpOwnership.owned === missionBpOwnership.total
                          ? 'border-emerald-600/50 bg-emerald-600/15 text-emerald-700 dark:border-emerald-500/50 dark:bg-emerald-500/20 dark:text-emerald-300'
                          : missionBpOwnership.owned > 0
                            ? 'border-emerald-600/35 bg-emerald-600/10 text-emerald-700 dark:border-emerald-500/35 dark:bg-emerald-500/12 dark:text-emerald-300'
                            : 'border-slate-200 bg-fd-cream-card text-slate-500 dark:border-fd-steel dark:bg-fd-carbon dark:text-fd-khaki'
                      }`}
                    >
                      <CheckCircle2 className="h-3 w-3" />
                      {missionBpOwnership.owned}/{missionBpOwnership.total} owned
                    </span>
                    <span className="font-mono text-[10px] uppercase tracking-[0.06em] text-slate-500 dark:text-fd-khaki">
                      {mission.blueprintDrops.length} blueprint
                      {mission.blueprintDrops.length === 1 ? '' : 's'}
                    </span>
                  </div>
                </div>

                <div className="space-y-3 p-4">
                  {blueprintPools.map((pool) => {
                    const poolOwnedCount = pool.drops.filter(({ bp }) =>
                      Boolean(ownedBlueprints[bp.id]),
                    ).length;
                    return (
                      <div
                        key={pool.poolName}
                        className="overflow-hidden rounded-[4px] border border-slate-200 bg-fd-cream-subtle/40 dark:border-fd-steel dark:bg-fd-charcoal/70"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-fd-cream-subtle/80 px-3.5 py-2 dark:border-fd-steel dark:bg-fd-charcoal">
                          <div className="min-w-0">
                            <div className="truncate font-display text-xs font-bold uppercase tracking-[0.05em] text-fd-charcoal dark:text-fd-cream">
                              {pool.poolLabel || pool.poolName}
                            </div>
                            {pool.poolLabel && (
                              <div className="truncate font-mono text-[10px] text-slate-500 dark:text-fd-khaki">
                                {pool.poolName}
                              </div>
                            )}
                          </div>
                          <div className="flex shrink-0 items-center gap-1.5">
                            {blueprintPools.length > 1 && (
                              <span
                                className={`rounded-[2px] border px-1.5 py-0.5 font-mono text-[10px] font-bold ${
                                  poolOwnedCount === pool.drops.length && pool.drops.length > 0
                                    ? 'border-emerald-600/45 bg-emerald-600/15 text-emerald-700 dark:border-emerald-500/45 dark:bg-emerald-500/20 dark:text-emerald-300'
                                    : 'border-slate-200 bg-fd-cream-card text-slate-500 dark:border-fd-steel dark:bg-fd-carbon dark:text-fd-khaki'
                                }`}
                              >
                                {poolOwnedCount}/{pool.drops.length} owned
                              </span>
                            )}
                            <span className="rounded-[2px] border border-fd-olive/40 bg-fd-olive/12 px-2 py-0.5 font-mono text-[10px] font-bold text-fd-olive dark:border-fd-olive-pale/35 dark:bg-fd-olive/30 dark:text-fd-cream">
                              {Math.round(pool.chance * 100)}% drop · 1 of {pool.poolSize}
                            </span>
                          </div>
                        </div>

                        <div className="divide-y divide-slate-200/70 dark:divide-fd-steel/70">
                          {pool.drops.map(({ drop, bp }) => {
                            const owned = Boolean(ownedBlueprints[bp.id]);
                            const bpHref = buildAppUrl({
                              page: 'blueprints',
                              blueprintSlug: bp.slug,
                            });
                            return (
                              <div
                                key={bp.id}
                                className={`flex w-full items-center justify-between gap-2.5 px-3.5 py-2 transition hover:bg-fd-cream-subtle dark:hover:bg-fd-steel/45 ${
                                  owned ? 'bg-emerald-600/[0.04] dark:bg-emerald-500/[0.07]' : ''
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
                                    onSelectBlueprint(bp);
                                  }}
                                  className="group flex min-w-0 flex-1 items-center gap-2 py-0.5 text-left cursor-pointer"
                                >
                                  <Wrench
                                    className={`h-3.5 w-3.5 shrink-0 transition ${
                                      owned
                                        ? 'text-emerald-600 dark:text-emerald-400'
                                        : 'text-slate-400 group-hover:text-fd-vermilion dark:text-fd-khaki'
                                    }`}
                                  />
                                  <span className="truncate text-xs font-semibold text-fd-charcoal group-hover:text-fd-vermilion group-hover:underline dark:text-fd-cream dark:group-hover:text-fd-cream">
                                    {bp.name}
                                  </span>
                                  <ArrowUpRight className="h-3.5 w-3.5 shrink-0 text-slate-400 opacity-70 transition group-hover:text-fd-vermilion group-hover:opacity-100 dark:text-fd-khaki" />
                                </a>

                                <div className="flex shrink-0 items-center gap-2">
                                  <span className="rounded-[2px] border border-slate-200 bg-fd-cream-card px-2 py-0.5 font-mono text-[10px] font-semibold text-slate-600 dark:border-fd-steel dark:bg-fd-carbon dark:text-fd-khaki">
                                    {formatDropOddsLabel(
                                      drop.poolSize,
                                      drop.weight,
                                      drop.totalWeight,
                                      drop.chance,
                                    )}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => onToggleOwnedBlueprint(bp.id)}
                                    aria-pressed={owned}
                                    title={
                                      owned
                                        ? `Owned — click to unmark ${bp.name}`
                                        : `Click to mark ${bp.name} as owned`
                                    }
                                    className={`inline-flex items-center gap-1 rounded-[3px] border px-2 py-1 font-display text-[10px] font-bold uppercase tracking-[0.06em] transition cursor-pointer ${
                                      owned
                                        ? 'border-emerald-600/55 bg-emerald-600/15 text-emerald-700 hover:bg-emerald-600/25 dark:border-emerald-500/55 dark:bg-emerald-500/20 dark:text-emerald-300 dark:hover:bg-emerald-500/30'
                                        : 'border-slate-300 bg-fd-cream-card text-slate-600 hover:border-emerald-600 hover:bg-emerald-600/10 hover:text-emerald-700 dark:border-fd-steel dark:bg-fd-carbon dark:text-fd-khaki dark:hover:border-emerald-500 dark:hover:bg-emerald-500/15 dark:hover:text-emerald-300'
                                    }`}
                                  >
                                    {owned ? (
                                      <>
                                        <CheckCircle2 className="h-3 w-3" />
                                        Owned
                                      </>
                                    ) : (
                                      <>
                                        <Circle className="h-3 w-3 opacity-60" />
                                        Unowned
                                      </>
                                    )}
                                  </button>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            )}
          </div>

          {/* RIGHT SIDEBAR: Telemetry Rail (Payout, Reputation, Terminal, Standing Check) */}
          <aside className="space-y-4 lg:sticky lg:top-6">
            {/* Compensation & Standing Card */}
            <section className="overflow-hidden rounded-[6px] border border-slate-200 bg-fd-cream-card dark:border-fd-steel dark:bg-fd-carbon">
              <div className="border-b border-slate-200 bg-fd-cream-subtle/70 px-4 py-2.5 dark:border-fd-steel dark:bg-fd-charcoal/85">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-display text-xs font-bold uppercase tracking-[0.08em] text-fd-charcoal dark:text-fd-cream">
                    Compensation
                  </span>
                  {payout.isEstimated && (
                    <span className="rounded-[2px] border border-amber-500/40 bg-amber-500/12 px-1.5 py-0.5 font-mono text-[9px] font-bold uppercase text-amber-700 dark:text-amber-300">
                      Dynamic
                    </span>
                  )}
                </div>
              </div>

              <div className="space-y-4 p-4">
                <div>
                  <div className="font-mono text-[10px] font-semibold uppercase tracking-[0.08em] text-slate-500 dark:text-fd-khaki">
                    {payout.isEstimated ? 'Estimated Payout' : 'Contract Payout'}
                  </div>
                  <div className="mt-1 flex items-center gap-2 font-mono text-2xl font-bold tabular-nums text-amber-600 dark:text-amber-400">
                    <Coins className="h-5 w-5 shrink-0" />
                    {payout.amount ? (
                      <span>
                        {payout.isEstimated ? '~' : ''}
                        {payout.amount.toLocaleString()}
                        <span className="ml-1 text-xs font-semibold uppercase text-amber-700/80 dark:text-amber-300/80">
                          aUEC
                        </span>
                      </span>
                    ) : (
                      <span className="text-sm font-semibold text-slate-500 dark:text-fd-khaki">
                        Dynamic / Rep Only
                      </span>
                    )}
                  </div>
                  {payout.isEstimated && (
                    <p className="mt-1 text-[11px] text-slate-500 dark:text-fd-khaki">
                      Calculated dynamically server-side.
                    </p>
                  )}
                  {mission.buyIn && mission.buyIn > 0 && (
                    <div className="mt-2 rounded-[3px] border border-fd-vermilion/40 bg-fd-vermilion/10 px-2.5 py-1.5 font-mono text-[11px] font-semibold text-fd-vermilion dark:text-red-300">
                      Buy-In Required: {mission.buyIn.toLocaleString()} aUEC
                    </div>
                  )}
                </div>

                {/* Reputation Rewards */}
                <div className="border-t border-slate-200 pt-3.5 dark:border-fd-steel">
                  <div className="mb-2 font-mono text-[10px] font-semibold uppercase tracking-[0.08em] text-slate-500 dark:text-fd-khaki">
                    Reputation Rewards
                  </div>
                  {mission.repRewards.length > 0 ? (
                    <div className="space-y-2">
                      {mission.repRewards.map((rr, idx) => {
                        const slug = factionSlugs.slugById.get(rr.factionId);
                        return (
                          <div
                            key={`${rr.factionId}-${rr.scopeId}-${idx}`}
                            className="flex items-center justify-between gap-2 rounded-[4px] border border-slate-200/80 bg-fd-cream-subtle/50 px-2.5 py-2 text-xs dark:border-fd-steel dark:bg-fd-charcoal/70"
                          >
                            <div className="min-w-0">
                              {slug ? (
                                <a
                                  href={buildAppUrl({ page: 'reputation', factionSlug: slug })}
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
                                    onOpenFactionReputation(slug);
                                  }}
                                  className="block truncate font-semibold text-fd-charcoal hover:text-fd-vermilion hover:underline dark:text-fd-cream dark:hover:text-fd-vermilion-hover"
                                >
                                  {rr.factionName}
                                </a>
                              ) : (
                                <div className="truncate font-semibold text-fd-charcoal dark:text-fd-cream">
                                  {rr.factionName}
                                </div>
                              )}
                              <div className="font-mono text-[10px] text-slate-500 dark:text-fd-khaki">
                                {rr.scopeName}
                              </div>
                            </div>
                            <span className="shrink-0 font-mono text-xs font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
                              +{rr.amount} XP
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <p className="text-xs text-slate-500 dark:text-fd-khaki">
                      No direct reputation reward listed.
                    </p>
                  )}
                </div>
              </div>
            </section>

            {/* Terminal & Dispatch Info Card */}
            <section className="overflow-hidden rounded-[6px] border border-slate-200 border-l-4 border-l-fd-olive bg-fd-cream-card dark:border-fd-steel dark:border-l-fd-olive-pale dark:bg-fd-carbon">
              <div className="border-b border-slate-200 bg-fd-cream-subtle/60 px-4 py-2.5 dark:border-fd-steel dark:bg-fd-charcoal/85">
                <div className="inline-flex items-center gap-2 font-display text-xs font-bold uppercase tracking-[0.08em] text-fd-charcoal dark:text-fd-cream">
                  <Terminal className="h-3.5 w-3.5 text-fd-olive dark:text-fd-olive-pale" />
                  <span>Where to Accept</span>
                </div>
              </div>

              <div className="space-y-3 p-4 text-xs">
                <div>
                  <div className="font-mono text-[10px] font-semibold uppercase tracking-[0.08em] text-slate-500 dark:text-fd-khaki">
                    Terminal
                  </div>
                  <div className="mt-0.5 font-display text-sm font-bold text-fd-charcoal dark:text-fd-cream">
                    {acceptAt?.primary || 'mobiGlas Contracts Manager'}
                  </div>
                  {acceptAt?.also && acceptAt.also.length > 0 && (
                    <div className="mt-0.5 text-[11px] text-slate-500 dark:text-fd-khaki">
                      Also available at: {acceptAt.also.join(', ')}
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-3 border-t border-slate-200/70 pt-3 dark:border-fd-steel">
                  {acceptAt?.reach && (
                    <div>
                      <div className="font-mono text-[10px] font-semibold uppercase tracking-[0.08em] text-slate-500 dark:text-fd-khaki">
                        Reach
                      </div>
                      <div className="mt-0.5 inline-flex items-center gap-1 font-display text-xs font-bold text-fd-olive dark:text-fd-olive-pale">
                        <Compass className="h-3.5 w-3.5" />
                        {acceptAt.reach}
                      </div>
                    </div>
                  )}

                  <div className={acceptAt?.reach ? '' : 'col-span-2'}>
                    <div className="font-mono text-[10px] font-semibold uppercase tracking-[0.08em] text-slate-500 dark:text-fd-khaki">
                      Spawn Area
                    </div>
                    <div className="mt-0.5 inline-flex items-center gap-1 font-semibold text-fd-charcoal dark:text-fd-cream">
                      <MapPin className="h-3.5 w-3.5 shrink-0 text-fd-vermilion" />
                      <span>
                        {mission.systems.length > 0
                          ? `${mission.systems.join(', ')}${
                              mission.regions &&
                              mission.regions.length > 0 &&
                              mission.regions.join(',') !== mission.systems.join(',')
                                ? ` (${mission.regions.join(', ')})`
                                : ''
                            }`
                          : 'Multi-system'}
                      </span>
                    </div>
                  </div>
                </div>

                <p className="border-t border-slate-200/70 pt-2.5 text-[11px] leading-relaxed text-slate-600 dark:border-fd-steel dark:text-fd-khaki">
                  {acceptGuidance}
                </p>
              </div>
            </section>

            {/* Quick Standing Clearance Summary */}
            <section className="overflow-hidden rounded-[6px] border border-slate-200 bg-fd-cream-card dark:border-fd-steel dark:bg-fd-carbon">
              <div className="flex items-center justify-between border-b border-slate-200 bg-fd-cream-subtle/60 px-4 py-2.5 dark:border-fd-steel dark:bg-fd-charcoal/85">
                <span className="font-display text-xs font-bold uppercase tracking-[0.08em] text-fd-charcoal dark:text-fd-cream">
                  Rank Clearance
                </span>
                <button
                  type="button"
                  onClick={() => onChangeTab('requirements')}
                  className="font-display text-[10px] font-bold uppercase tracking-[0.06em] text-fd-vermilion hover:underline cursor-pointer"
                >
                  Details →
                </button>
              </div>

              <div className="p-4">
                {eligibility.checks.length > 0 ? (
                  <div className="space-y-2">
                    {eligibility.checks.map((chk, idx) => (
                      <div
                        key={`${chk.requirement.factionId}-${chk.requirement.scopeId}-${idx}`}
                        className={`rounded-[4px] border px-3 py-2 text-xs ${
                          chk.met
                            ? 'border-emerald-600/30 bg-emerald-600/8 dark:border-emerald-500/30 dark:bg-emerald-500/10'
                            : 'border-fd-vermilion/40 bg-fd-vermilion/8 dark:border-fd-vermilion/40 dark:bg-fd-vermilion/12'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate font-semibold text-fd-charcoal dark:text-fd-cream">
                            {chk.requirement.factionName}
                          </span>
                          <span className="shrink-0 font-mono text-[11px] font-bold text-fd-charcoal dark:text-fd-cream">
                            {chk.label}
                          </span>
                        </div>
                        <div className="mt-1 flex items-center justify-between font-mono text-[10px]">
                          <span className="text-slate-500 dark:text-fd-khaki">
                            {chk.requirement.scopeName}
                          </span>
                          <span
                            className={`font-bold uppercase ${
                              chk.met
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : 'text-fd-vermilion dark:text-red-400'
                            }`}
                          >
                            You: {chk.userRankName}
                          </span>
                        </div>
                      </div>
                    ))}
                    {!eligibility.eligible && (
                      <a
                        href={buildAppUrl({ page: 'missions', missionSlug, tab: 'unlock' })}
                        onClick={(e) => {
                          if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0)
                            return;
                          e.preventDefault();
                          onChangeTab('unlock');
                        }}
                        className="mt-2.5 flex w-full items-center justify-center gap-1.5 rounded-[4px] bg-fd-vermilion px-3 py-2 font-display text-xs font-bold uppercase tracking-[0.06em] text-fd-cream shadow-2xs transition hover:bg-fd-vermilion-hover cursor-pointer"
                      >
                        <Route className="h-3.5 w-3.5" />
                        Plan Rep Grind to Unlock
                      </a>
                    )}
                  </div>
                ) : (
                  <p className="text-xs text-emerald-700 dark:text-emerald-400">
                    Open to all ranks — no minimum standing required.
                  </p>
                )}
              </div>
            </section>
          </aside>
        </div>
      )}

      {/* ==================================================================== */}
      {/* TAB 2: CLEARANCE & RULES (2-Column FleetDock Layout)                 */}
      {/* ==================================================================== */}
      {activeTab === 'requirements' && (
        <div className="grid gap-5 lg:grid-cols-2 lg:items-start">
          {/* Left: Required Standing + Quick Adjuster + Faction Jumps */}
          <section className="overflow-hidden rounded-[6px] border border-slate-200 bg-fd-cream-card dark:border-fd-steel dark:bg-fd-carbon">
            <div className="border-b border-slate-200 bg-fd-cream-subtle/70 px-4 py-2.5 dark:border-fd-steel dark:bg-fd-charcoal/85">
              <div className="inline-flex items-center gap-2 font-display text-xs font-bold uppercase tracking-[0.08em] text-fd-charcoal dark:text-fd-cream">
                <Award className="h-4 w-4 text-fd-vermilion" />
                <span>Required Standing</span>
              </div>
            </div>

            <div className="space-y-4 p-4 sm:p-5">
              {eligibility.checks.length > 0 ? (
                <div className="space-y-3">
                  {eligibility.checks.map((chk, idx) => {
                    const req = chk.requirement;
                    const fac = factionsById.get(req.factionId);
                    const scope = fac?.scopes.find((s) => s.id === req.scopeId);
                    const minRankObj = scope?.ranks.find((r) => r.id === req.minRankId);
                    const maxRankObj = req.maxRankId
                      ? scope?.ranks.find((r) => r.id === req.maxRankId)
                      : scope?.ranks[scope.ranks.length - 1];
                    const userRankObj = getUserRankForScope(fac, scope, userRanks);

                    return (
                      <div
                        key={`${req.factionId}-${req.scopeId}-${idx}`}
                        className="rounded-[5px] border border-slate-200 bg-fd-cream-subtle/50 p-4 dark:border-fd-steel dark:bg-fd-charcoal/70"
                      >
                        <div className="grid grid-cols-[105px_1fr] items-baseline gap-y-2 text-xs">
                          <span className="font-mono text-[10px] font-bold uppercase tracking-[0.06em] text-slate-500 dark:text-fd-khaki">
                            Faction
                          </span>
                          <span className="font-display text-sm font-bold text-fd-charcoal dark:text-fd-cream">
                            {req.factionName}{' '}
                            <span className="font-mono text-[11px] font-normal text-slate-500 dark:text-fd-khaki">
                              ({req.scopeName})
                            </span>
                          </span>

                          <span className="font-mono text-[10px] font-bold uppercase tracking-[0.06em] text-slate-500 dark:text-fd-khaki">
                            Min Rank
                          </span>
                          <div className="flex items-baseline gap-2">
                            <span className="font-display text-sm font-bold text-amber-700 dark:text-amber-300">
                              {req.minRankName}
                            </span>
                            {minRankObj && (
                              <span className="font-mono text-[11px] text-slate-500 dark:text-fd-khaki">
                                {minRankObj.minReputation.toLocaleString()} XP
                              </span>
                            )}
                          </div>

                          {maxRankObj && (
                            <>
                              <span className="font-mono text-[10px] font-bold uppercase tracking-[0.06em] text-slate-500 dark:text-fd-khaki">
                                Max Rank
                              </span>
                              <div className="flex items-baseline gap-2">
                                <span className="font-display text-sm font-bold text-amber-700 dark:text-amber-300">
                                  {maxRankObj.name}
                                </span>
                                <span className="font-mono text-[11px] text-slate-500 dark:text-fd-khaki">
                                  {maxRankObj.minReputation.toLocaleString()} XP
                                </span>
                              </div>
                            </>
                          )}

                          <span className="font-mono text-[10px] font-bold uppercase tracking-[0.06em] text-slate-500 dark:text-fd-khaki">
                            Shareable To
                          </span>
                          <span
                            className={`font-semibold ${
                              mission.canBeShared
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : 'text-slate-500 dark:text-fd-khaki'
                            }`}
                          >
                            {mission.canBeShared ? 'Any rank (party share enabled)' : 'Not shareable'}
                          </span>
                        </div>

                        {/* Live Your Standing + Quick Adjuster */}
                        {fac && scope && userRankObj && (
                          <div
                            className={`mt-3 flex flex-wrap items-center justify-between gap-2 rounded-[4px] border px-3 py-2 ${
                              chk.met
                                ? 'border-emerald-500/35 bg-emerald-500/10'
                                : 'border-fd-vermilion/40 bg-fd-vermilion/10'
                            }`}
                          >
                            <div className="flex items-center gap-2 text-xs">
                              {chk.met ? (
                                <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                              ) : (
                                <Lock className="h-4 w-4 text-fd-vermilion" />
                              )}
                              <span className="font-display text-[11px] font-bold uppercase tracking-[0.06em] text-fd-charcoal dark:text-fd-cream">
                                Your Standing:
                              </span>
                              <span
                                className={`font-display text-xs font-bold uppercase ${
                                  chk.met
                                    ? 'text-emerald-700 dark:text-emerald-300'
                                    : 'text-fd-vermilion dark:text-red-300'
                                }`}
                              >
                                {userRankObj.name}
                              </span>
                            </div>

                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                disabled={userRankObj.rankIndex <= 0}
                                onClick={() => stepScopeRank(fac, scope, -1)}
                                className="rounded border border-slate-300 bg-fd-cream-card p-1 text-slate-600 hover:border-fd-vermilion disabled:opacity-30 dark:border-fd-steel dark:bg-fd-carbon dark:text-fd-cream cursor-pointer"
                                title="Decrease your rank"
                              >
                                <Minus className="h-3 w-3" />
                              </button>
                              <button
                                type="button"
                                disabled={userRankObj.rankIndex >= scope.ranks.length - 1}
                                onClick={() => stepScopeRank(fac, scope, 1)}
                                className="rounded border border-slate-300 bg-fd-cream-card p-1 text-slate-600 hover:border-emerald-500 disabled:opacity-30 dark:border-fd-steel dark:bg-fd-carbon dark:text-fd-cream cursor-pointer"
                                title="Increase your rank"
                              >
                                <Plus className="h-3 w-3" />
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="rounded-[5px] border border-emerald-500/30 bg-emerald-500/8 p-3.5 text-xs text-emerald-800 dark:text-emerald-300">
                  No minimum reputation rank required — open to any rank.
                </div>
              )}

              {/* Quick Faction / Guild Mission Jump Buttons */}
              {(mission.factionId || mission.guildFactionId || !eligibility.eligible) && (
                <div className="flex flex-wrap items-center gap-2 border-t border-slate-200 pt-3.5 dark:border-fd-steel">
                  {!eligibility.eligible && (
                    <a
                      href={buildAppUrl({ page: 'missions', missionSlug, tab: 'unlock' })}
                      onClick={(e) => {
                        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0)
                          return;
                        e.preventDefault();
                        onChangeTab('unlock');
                      }}
                      className="inline-flex items-center gap-1.5 rounded-[4px] bg-fd-vermilion px-3 py-1.5 font-display text-[11px] font-bold uppercase tracking-[0.05em] text-fd-cream shadow-2xs transition hover:bg-fd-vermilion-hover cursor-pointer"
                    >
                      <Route className="h-3.5 w-3.5" />
                      Plan Rep Grind
                    </a>
                  )}
                  {mission.factionId && mission.factionName && (
                    <a
                      href={buildAppUrl({ page: 'missions', factionId: mission.factionId })}
                      onClick={(e) => {
                        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0)
                          return;
                        e.preventDefault();
                        onOpenFactionMissions(mission.factionId!);
                      }}
                      className="inline-flex items-center gap-1.5 rounded-[4px] border border-fd-olive/50 bg-fd-olive/10 px-3 py-1.5 font-display text-[11px] font-bold uppercase tracking-[0.05em] text-fd-olive transition hover:bg-fd-olive hover:text-fd-cream dark:border-fd-olive-pale/40 dark:bg-fd-olive/25 dark:text-fd-cream dark:hover:bg-fd-olive cursor-pointer"
                    >
                      <ArrowUpRight className="h-3.5 w-3.5" />
                      {mission.factionName} Missions
                    </a>
                  )}
                  {mission.guildFactionId &&
                    mission.guildFactionName &&
                    mission.guildFactionId !== mission.factionId && (
                      <a
                        href={buildAppUrl({
                          page: 'missions',
                          factionId: mission.guildFactionId,
                        })}
                        onClick={(e) => {
                          if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0)
                            return;
                          e.preventDefault();
                          onOpenFactionMissions(mission.guildFactionId!);
                        }}
                        className="inline-flex items-center gap-1.5 rounded-[4px] border border-slate-300 bg-fd-cream-subtle/70 px-3 py-1.5 font-display text-[11px] font-bold uppercase tracking-[0.05em] text-fd-charcoal transition hover:border-fd-vermilion hover:text-fd-vermilion dark:border-fd-steel dark:bg-fd-charcoal dark:text-fd-cream cursor-pointer"
                      >
                        <ArrowUpRight className="h-3.5 w-3.5" />
                        {mission.guildFactionName} Missions
                      </a>
                    )}
                </div>
              )}
            </div>
          </section>

          {/* Right: Contract Rules + Spawn Area */}
          <section className="overflow-hidden rounded-[6px] border border-slate-200 bg-fd-cream-card dark:border-fd-steel dark:bg-fd-carbon">
            <div className="border-b border-slate-200 bg-fd-cream-subtle/70 px-4 py-2.5 dark:border-fd-steel dark:bg-fd-charcoal/85">
              <div className="inline-flex items-center gap-2 font-display text-xs font-bold uppercase tracking-[0.08em] text-fd-charcoal dark:text-fd-cream">
                <ShieldCheck className="h-4 w-4 text-fd-olive dark:text-fd-olive-pale" />
                <span>Contract Rules &amp; Availability</span>
              </div>
            </div>

            <div className="space-y-4 p-4 sm:p-5">
              {/* Spawn Area */}
              <div>
                <div className="mb-2 font-mono text-[10px] font-bold uppercase tracking-[0.09em] text-slate-500 dark:text-fd-khaki">
                  Spawn Area
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {mission.systems.length > 0 ? (
                    mission.systems.map((sys) => (
                      <span
                        key={sys}
                        className="rounded-[2px] border border-fd-olive/45 bg-fd-olive/12 px-2.5 py-1 font-mono text-xs font-bold text-fd-olive dark:border-fd-olive-pale/40 dark:bg-fd-olive/30 dark:text-fd-cream"
                      >
                        {sys}
                      </span>
                    ))
                  ) : (
                    <span className="rounded-[2px] border border-fd-olive/45 bg-fd-olive/12 px-2.5 py-1 font-mono text-xs font-bold text-fd-olive dark:border-fd-olive-pale/40 dark:bg-fd-olive/30 dark:text-fd-cream">
                      Multi-System
                    </span>
                  )}
                  {mission.regions
                    ?.filter((r) => !mission.systems.includes(r))
                    .map((reg) => (
                      <span
                        key={reg}
                        className="rounded-[2px] border border-slate-300 bg-fd-cream-subtle px-2 py-1 font-mono text-xs text-slate-700 dark:border-fd-steel dark:bg-fd-charcoal dark:text-fd-cream"
                      >
                        {reg}
                      </span>
                    ))}
                </div>
                <p className="mt-1.5 text-xs text-slate-500 dark:text-fd-khaki">
                  {mission.systems.length > 0
                    ? `Spawns in ${mission.systems.join(' / ')}${
                        mission.regions &&
                        mission.regions.length > 0 &&
                        mission.regions.join(',') !== mission.systems.join(',')
                          ? ` (${mission.regions.join(', ')})`
                          : ''
                      }.`
                    : 'No specific location constraint — spawns in any system where this terminal/contract is offered.'}
                </p>
              </div>

              {/* Contract Rules Grid */}
              <div className="grid grid-cols-2 gap-2.5">
                <RuleTile
                  label="Shareable"
                  value={mission.canBeShared ? 'Yes' : 'No'}
                  tone={mission.canBeShared ? 'positive' : 'neutral'}
                />
                <RuleTile
                  label="Illegal"
                  value={mission.lawful ? 'No' : 'Yes'}
                  tone={mission.lawful ? 'positive' : 'negative'}
                />
                <RuleTile
                  label="Once Only"
                  value={rules?.onceOnly ? 'Yes' : 'No'}
                  tone={rules?.onceOnly ? 'warn' : 'neutral'}
                />
                <RuleTile
                  label="Re-Accept (Abandon)"
                  value={rules?.canReacceptAfterAbandoning ? 'Yes' : 'No'}
                  tone={rules?.canReacceptAfterAbandoning ? 'positive' : 'neutral'}
                />
                <RuleTile
                  label="Re-Accept (Fail)"
                  value={rules?.canReacceptAfterFailing ? 'Yes' : 'No'}
                  tone={rules?.canReacceptAfterFailing ? 'positive' : 'neutral'}
                />
                {mission.deadlineMinutes ? (
                  <RuleTile
                    label="Deadline"
                    value={formatMinutesShort(mission.deadlineMinutes)}
                    tone="warn"
                  />
                ) : rules?.respawnMinutes ? (
                  <RuleTile
                    label="Board Respawn"
                    value={formatMinutesShort(rules.respawnMinutes)}
                    tone="neutral"
                  />
                ) : null}

                {rules?.maxPlayersPerInstance && rules.maxPlayersPerInstance > 1 && (
                  <RuleTile
                    label="Max Players"
                    value={`${rules.maxPlayersPerInstance}`}
                    tone="neutral"
                  />
                )}
                {mission.buyIn && mission.buyIn > 0 && (
                  <RuleTile
                    label="Contract Buy-In"
                    value={`${mission.buyIn.toLocaleString()} aUEC`}
                    tone="warn"
                  />
                )}

                {/* Full-width Cooldown Box */}
                <div className="col-span-2 rounded-[4px] border border-slate-200 bg-fd-cream-subtle/50 p-3.5 dark:border-fd-steel dark:bg-fd-charcoal/70">
                  <div className="font-mono text-[10px] font-bold uppercase tracking-[0.08em] text-slate-500 dark:text-fd-khaki">
                    Cooldown
                  </div>
                  <div className="mt-1 font-mono text-sm font-bold text-fd-charcoal dark:text-fd-cream">
                    {rules?.cooldownMinutes ? formatMinutesShort(rules.cooldownMinutes) : 'None'}
                    {rules?.abandonCooldownMinutes &&
                    rules.abandonCooldownMinutes !== rules.cooldownMinutes
                      ? ` (${formatMinutesShort(rules.abandonCooldownMinutes)} after abandon)`
                      : ''}
                  </div>
                  <p className="mt-1 text-[11px] text-slate-500 dark:text-fd-khaki">
                    Minimum wait before re-accepting. Actual availability may depend on location
                    slots and server state.
                  </p>
                </div>
              </div>
            </div>
          </section>
        </div>
      )}

      {/* ==================================================================== */}
      {/* TAB 3: UNLOCK PATH (Multi-Stage Single-Hub Rep Grind Planner)        */}
      {/* ==================================================================== */}
      {activeTab === 'unlock' && (
        <MissionUnlockPathPanel
          mission={mission}
          allMissions={allMissions}
          missionSlugById={missionSlugById}
          factions={factions}
          factionsById={factionsById}
          blueprintsById={blueprintsById}
          userRanks={userRanks}
          ownedBlueprints={ownedBlueprints}
          crewSize={crewSize}
          onSetCrewSize={handleSetCrewSize}
          onSetRank={onSetRank}
          onOpenMission={onOpenMission}
        />
      )}

      {/* ==================================================================== */}
      {/* TAB 4: REP CALCULATOR                                                */}
      {/* ==================================================================== */}
      {activeTab === 'calculator' && (
        <div className="space-y-5">
          {/* Rewards Summary & Crew Split Bar */}
          <section className="overflow-hidden rounded-[6px] border border-slate-200 bg-fd-cream-card dark:border-fd-steel dark:bg-fd-carbon">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-fd-cream-subtle/70 px-4 py-3 dark:border-fd-steel dark:bg-fd-charcoal/85">
              <div className="inline-flex items-center gap-2 font-display text-xs font-bold uppercase tracking-[0.08em] text-fd-charcoal dark:text-fd-cream">
                <Calculator className="h-4 w-4 text-fd-vermilion" />
                <span>
                  Per-Player Split{' '}
                  {effectiveCrewSize > 1 ? `(${effectiveCrewSize} Crew)` : '(Solo)'}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1 font-mono text-[10px] font-bold uppercase tracking-[0.06em] text-slate-500 dark:text-fd-khaki">
                  <Users className="h-3.5 w-3.5" />
                  Crew:
                </span>
                <div className="inline-flex rounded-[4px] border border-slate-300 bg-fd-cream-card p-0.5 dark:border-fd-steel dark:bg-fd-carbon">
                  {[1, 2, 3, 4].map((n) => (
                    <button
                      key={n}
                      type="button"
                      disabled={n > 1 && !mission.canBeShared}
                      onClick={() => handleSetCrewSize(n)}
                      className={`rounded-[3px] px-2.5 py-1 font-display text-[11px] font-bold uppercase transition disabled:opacity-35 cursor-pointer ${
                        effectiveCrewSize === n
                          ? 'bg-fd-vermilion text-fd-cream'
                          : 'text-slate-600 hover:text-fd-charcoal dark:text-fd-khaki dark:hover:text-fd-cream'
                      }`}
                    >
                      {n === 1 ? 'Solo' : `${n} Crew`}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-4 p-4 sm:grid-cols-4">
              {perPlayerUec != null && (
                <div>
                  <div className="font-mono text-[10px] uppercase tracking-[0.07em] text-slate-500 dark:text-fd-khaki">
                    Payout / Player
                  </div>
                  <div className="mt-1 font-mono text-base font-bold tabular-nums text-amber-600 dark:text-amber-400">
                    {payout.isEstimated ? '~' : ''}
                    {perPlayerUec.toLocaleString()} aUEC
                  </div>
                </div>
              )}

              {repBreakdown.primary && (
                <>
                  <div>
                    <div className="font-mono text-[10px] uppercase tracking-[0.07em] text-slate-500 dark:text-fd-khaki">
                      Rep / Mission
                    </div>
                    <div className="mt-1 font-mono text-base font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
                      +{Math.round(repBreakdown.primary.rr.amount / effectiveCrewSize)} XP
                    </div>
                  </div>
                  <div>
                    <div className="font-mono text-[10px] uppercase tracking-[0.07em] text-slate-500 dark:text-fd-khaki">
                      Primary Faction
                    </div>
                    <div className="mt-1 truncate text-sm font-semibold text-fd-charcoal dark:text-fd-cream">
                      {repBreakdown.primary.rr.factionName}
                    </div>
                    <div className="font-mono text-[10px] text-slate-500 dark:text-fd-khaki">
                      {repBreakdown.primary.rr.scopeName}
                    </div>
                  </div>
                </>
              )}

              {repBreakdown.guild && (
                <div>
                  <div className="font-mono text-[10px] uppercase tracking-[0.07em] text-slate-500 dark:text-fd-khaki">
                    Guild Standing
                  </div>
                  <div className="mt-1 font-mono text-base font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
                    +{Math.round(repBreakdown.guild.rr.amount / effectiveCrewSize)} XP
                  </div>
                  <div className="truncate font-mono text-[10px] text-slate-500 dark:text-fd-khaki">
                    {repBreakdown.guild.rr.factionName}
                  </div>
                </div>
              )}
            </div>

            {!mission.canBeShared && (
              <div className="border-t border-slate-200 bg-fd-cream-subtle/40 px-4 py-2 text-[11px] text-slate-500 dark:border-fd-steel dark:bg-fd-charcoal/50 dark:text-fd-khaki">
                Solo only — this contract cannot be shared with party members.
              </div>
            )}
          </section>

          {/* Primary Faction Rank Progression Table */}
          {repBreakdown.primary && primaryCalcRows.length > 0 ? (
            <section className="overflow-hidden rounded-[6px] border border-slate-200 bg-fd-cream-card dark:border-fd-steel dark:bg-fd-carbon">
              <div className="grid grid-cols-[1fr_92px_92px_84px] items-center gap-2 border-b border-slate-200 bg-fd-cream-subtle/80 px-4 py-2.5 font-mono text-[10px] font-bold uppercase tracking-[0.07em] text-slate-500 dark:border-fd-steel dark:bg-fd-charcoal dark:text-fd-khaki">
                <span>
                  {repBreakdown.primary.rr.factionName} · {repBreakdown.primary.rr.scopeName}
                </span>
                <span className="text-right">Starts At</span>
                <span className="text-right">XP to Fill</span>
                <span className="text-right">Missions</span>
              </div>

              <div className="divide-y divide-slate-200/70 dark:divide-fd-steel/60">
                {primaryCalcRows.map((row) => (
                  <div
                    key={row.rank.id}
                    className={`grid grid-cols-[1fr_92px_92px_84px] items-center gap-2 px-4 py-2.5 text-xs ${
                      row.isUserRank
                        ? 'bg-emerald-500/10 font-semibold'
                        : row.isMin
                          ? 'bg-fd-olive/10 dark:bg-fd-olive/20'
                          : row.isMax
                            ? 'bg-amber-500/8'
                            : 'bg-fd-cream-card dark:bg-fd-carbon'
                    }`}
                  >
                    <div className="flex min-w-0 items-center gap-1.5">
                      <span className="truncate text-fd-charcoal dark:text-fd-cream">
                        {row.rank.name}
                      </span>
                      {row.isMin && (
                        <span className="rounded-[2px] border border-fd-olive/45 bg-fd-olive/15 px-1.5 py-0.5 font-mono text-[9px] font-bold uppercase text-fd-olive dark:border-fd-olive-pale/45 dark:bg-fd-olive/35 dark:text-fd-cream">
                          MIN
                        </span>
                      )}
                      {row.isMax && (
                        <span className="rounded-[2px] border border-amber-500/45 bg-amber-500/15 px-1.5 py-0.5 font-mono text-[9px] font-bold uppercase text-amber-700 dark:text-amber-300">
                          MAX
                        </span>
                      )}
                      {row.isUserRank && (
                        <span className="rounded-[2px] border border-emerald-500/45 bg-emerald-500/15 px-1.5 py-0.5 font-mono text-[9px] font-bold uppercase text-emerald-700 dark:text-emerald-300">
                          YOU
                        </span>
                      )}
                    </div>
                    <span className="text-right font-mono tabular-nums text-slate-500 dark:text-fd-khaki">
                      {row.startsAt.toLocaleString()}
                    </span>
                    <span className="text-right font-mono tabular-nums text-slate-700 dark:text-fd-cream/90">
                      {row.xpToNext != null ? row.xpToNext.toLocaleString() : '—'}
                    </span>
                    <span className="text-right font-mono font-bold tabular-nums text-fd-charcoal dark:text-fd-cream">
                      {row.missionsNeeded != null ? row.missionsNeeded.toLocaleString() : '—'}
                    </span>
                  </div>
                ))}
              </div>
            </section>
          ) : (
            <div className="rounded-[6px] border border-slate-200 bg-fd-cream-card p-6 text-center text-xs text-slate-500 dark:border-fd-steel dark:bg-fd-carbon dark:text-fd-khaki">
              <Award className="mx-auto mb-2 h-5 w-5 opacity-40" />
              This contract does not award tracked standing XP for a rank ladder.
            </div>
          )}

          {/* Guild XP Progression Table */}
          {repBreakdown.guild && guildCalcRows.length > 0 && (
            <section className="overflow-hidden rounded-[6px] border border-slate-200 bg-fd-cream-card dark:border-fd-steel dark:bg-fd-carbon">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-fd-cream-subtle/70 px-4 py-2.5 dark:border-fd-steel dark:bg-fd-charcoal/85">
                <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
                  <span className="font-display text-xs font-bold uppercase tracking-[0.08em] text-fd-charcoal dark:text-fd-cream">
                    Guild Ladder · {repBreakdown.guild.rr.factionName}
                  </span>
                  <span className="font-mono text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
                    +{Math.round(repBreakdown.guild.rr.amount / effectiveCrewSize)} XP / mission
                  </span>
                </div>

                <button
                  type="button"
                  onClick={() => setGuildTableExpanded((v) => !v)}
                  className="inline-flex items-center gap-1 font-mono text-[11px] font-semibold text-slate-500 hover:text-fd-charcoal dark:text-fd-khaki dark:hover:text-fd-cream cursor-pointer"
                >
                  {guildTableExpanded ? (
                    <ChevronDown className="h-3.5 w-3.5" />
                  ) : (
                    <ChevronRight className="h-3.5 w-3.5" />
                  )}
                  {guildCalcRows.length} ranks
                </button>
              </div>

              {guildTableExpanded && (
                <>
                  <div className="grid grid-cols-[1fr_92px_92px_84px] items-center gap-2 border-b border-slate-200 bg-fd-cream-subtle/40 px-4 py-2 font-mono text-[10px] font-bold uppercase tracking-[0.06em] text-slate-500 dark:border-fd-steel dark:bg-fd-charcoal/60 dark:text-fd-khaki">
                    <span>Rank</span>
                    <span className="text-right">Starts At</span>
                    <span className="text-right">XP to Next</span>
                    <span className="text-right">Missions</span>
                  </div>

                  <div className="divide-y divide-slate-200/70 dark:divide-fd-steel/60">
                    {guildCalcRows.map((row) => (
                      <div
                        key={row.rank.id}
                        className={`grid grid-cols-[1fr_92px_92px_84px] items-center gap-2 px-4 py-2.5 text-xs ${
                          row.isUserRank
                            ? 'bg-emerald-500/10 font-semibold'
                            : 'bg-fd-cream-card dark:bg-fd-carbon'
                        }`}
                      >
                        <div className="flex min-w-0 items-center gap-1.5">
                          <span className="truncate text-fd-charcoal dark:text-fd-cream">
                            {row.rank.name}
                          </span>
                          {row.isUserRank && (
                            <span className="rounded-[2px] border border-emerald-500/45 bg-emerald-500/15 px-1.5 py-0.5 font-mono text-[9px] font-bold uppercase text-emerald-700 dark:text-emerald-300">
                              YOU
                            </span>
                          )}
                        </div>
                        <span className="text-right font-mono tabular-nums text-slate-500 dark:text-fd-khaki">
                          {row.startsAt.toLocaleString()}
                        </span>
                        <span className="text-right font-mono tabular-nums text-slate-700 dark:text-fd-cream/90">
                          {row.xpToNext != null ? row.xpToNext.toLocaleString() : '—'}
                        </span>
                        <span className="text-right font-mono font-bold tabular-nums text-fd-charcoal dark:text-fd-cream">
                          {row.missionsNeeded != null ? row.missionsNeeded.toLocaleString() : '—'}
                        </span>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </section>
          )}
        </div>
      )}
      {/* Material Sourcing & Purchase Order Modal */}
      {sourcingModal && (
        <MaterialSourcingModal
          mission={mission}
          missionSlug={missionSlug}
          items={sourcingModal.items}
          initialMaterialName={sourcingModal.initialMaterialName}
          existingOrders={shoppingItems}
          onSavePurchaseOrder={onSavePurchaseOrder}
          onOpenShoppingList={onOpenShoppingList}
          onClose={() => setSourcingModal(null)}
        />
      )}
    </div>
  );
}

function RuleTile({
  label,
  value,
  tone,
}: {
  label: string;
  value: string;
  tone: 'positive' | 'negative' | 'warn' | 'neutral';
}) {
  const valueCls =
    tone === 'positive'
      ? 'text-emerald-700 dark:text-emerald-400'
      : tone === 'negative'
        ? 'text-fd-vermilion dark:text-red-400'
        : tone === 'warn'
          ? 'text-amber-700 dark:text-amber-400'
          : 'text-fd-charcoal dark:text-fd-cream';

  return (
    <div className="rounded-[4px] border border-slate-200 bg-fd-cream-subtle/50 p-3 dark:border-fd-steel dark:bg-fd-charcoal/70">
      <div className="font-mono text-[10px] font-bold uppercase tracking-[0.07em] text-slate-500 dark:text-fd-khaki">
        {label}
      </div>
      <div className={`mt-1 font-display text-sm font-bold ${valueCls}`}>{value}</div>
    </div>
  );
}
