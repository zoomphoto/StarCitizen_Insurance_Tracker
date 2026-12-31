import {
  ArrowLeft,
  ArrowUpRight,
  Award,
  BookOpen,
  Box,
  Briefcase,
  Calculator,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Coins,
  Compass,
  FileText,
  Gauge,
  Link2,
  Lock,
  MapPin,
  Minus,
  Package,
  Plus,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Star,
  Terminal,
  Users,
  Wrench,
  Zap,
} from 'lucide-react';
import { Fragment, useEffect, useMemo, useState } from 'react';
import {
  buildRankCalculatorRows,
  evaluateMissionEligibility,
  formatDropOddsLabel,
  formatMinutesShort,
  getFactionInitials,
  getMissionPayoutInfo,
  getUserRankForScope,
} from '../services/progression';
import { buildAppUrl, type MissionDetailTab } from '../services/router';
import { buildFactionSlugMaps } from '../services/slugs';
import { loadMissionsViewPrefs, saveMissionsViewPrefs } from '../services/storage';
import type {
  BlueprintDefinition,
  FactionDefinition,
  MissionBlueprintDrop,
  MissionDefinition,
  OwnedBlueprintEntry,
  ReputationScopeDefinition,
} from '../types';

export interface MissionDetailViewProps {
  mission: MissionDefinition;
  factions: FactionDefinition[];
  blueprints: BlueprintDefinition[];
  userRanks: Record<string, string>;
  ownedBlueprints: Record<string, OwnedBlueprintEntry>;
  activeTab: MissionDetailTab;
  backLabel?: string;
  showAllMissionsLink?: boolean;
  onChangeTab: (tab: MissionDetailTab) => void;
  onBack: () => void;
  onOpenAllMissions: () => void;
  onSetRank: (factionId: string, scopeId: string, rankId: string) => void;
  onSelectBlueprint: (blueprint: BlueprintDefinition) => void;
  onOpenFactionMissions: (factionId: string) => void;
  onOpenFactionReputation: (factionSlug: string) => void;
}

/**
 * Renders mission briefing text, turning bracketed dynamic tokens like [Item1], [Location],
 * [Destination] into crisp highlighted badges and styling > Section Headers < cleanly.
 */
function FormattedBriefing({ text }: { text: string }) {
  const lines = text.split('\n');
  return (
    <div className="space-y-2 text-[13px] leading-relaxed text-slate-700 dark:text-fd-cream/90">
      {lines.map((line, lineIdx) => {
        const trimmed = line.trim();
        if (!trimmed) return <div key={lineIdx} className="h-1" />;

        if (/^>\s*.+\s*<$/.test(trimmed)) {
          return (
            <div
              key={lineIdx}
              className="pt-2 font-display text-xs font-bold uppercase tracking-[0.08em] text-fd-vermilion dark:text-amber-400"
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
                    className="mx-0.5 inline-block rounded-[3px] border border-sky-500/40 bg-sky-500/10 px-1.5 py-0.5 font-mono text-[11px] font-bold uppercase text-sky-700 dark:border-sky-400/40 dark:bg-sky-400/15 dark:text-sky-300"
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
  factions,
  blueprints,
  userRanks,
  ownedBlueprints,
  activeTab,
  backLabel = 'Back to Missions',
  showAllMissionsLink = false,
  onChangeTab,
  onBack,
  onOpenAllMissions,
  onSetRank,
  onSelectBlueprint,
  onOpenFactionMissions,
  onOpenFactionReputation,
}: MissionDetailViewProps) {
  const [crewSize, setCrewSize] = useState<number>(() => {
    const saved = loadMissionsViewPrefs().crewSize;
    return mission.canBeShared ? saved : 1;
  });
  const [guildTableExpanded, setGuildTableExpanded] = useState(true);
  const [copiedLink, setCopiedLink] = useState(false);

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

  const spawnLabel = mission.systems.length > 0 ? mission.systems.join(' / ') : 'Multi';
  const acceptAt = mission.acceptAt;
  const rules = mission.rules;
  const isBoard = acceptAt?.kind === 'career_board' || acceptAt?.kind === 'notice_board';
  const isBoth = acceptAt?.kind === 'both';

  const acceptGuidance = isBoard
    ? acceptAt?.kind === 'notice_board'
      ? 'Taken at the Personal Contracts notice board terminal, not in the mobiGlas.'
      : 'Taken at the guild career terminal, not in the mobiGlas.'
    : isBoth
      ? 'Available at the station contracts terminal or in your mobiGlas Contracts Manager.'
      : 'Accepted directly from your mobiGlas Contracts Manager (F1 → Contracts).';

  const perPlayerUec = payout.amount
    ? Math.round(payout.amount / Math.max(1, effectiveCrewSize))
    : undefined;

  const primaryFactionSlug = mission.factionId
    ? factionSlugs.slugById.get(mission.factionId)
    : undefined;
  const guildFactionSlug = mission.guildFactionId
    ? factionSlugs.slugById.get(mission.guildFactionId)
    : undefined;

  return (
    <div className="mx-auto max-w-4xl space-y-4">
      {/* Top Navigation / Back Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1.5 rounded-[4px] border border-slate-300 bg-fd-cream-card px-3 py-1.5 font-display text-xs font-bold uppercase tracking-[0.06em] text-fd-charcoal transition hover:border-fd-vermilion hover:text-fd-vermilion dark:border-fd-steel dark:bg-fd-carbon dark:text-fd-cream dark:hover:border-fd-vermilion cursor-pointer"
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
              className="inline-flex items-center gap-1.5 rounded-[4px] border border-slate-200 bg-fd-cream-subtle/60 px-3 py-1.5 font-display text-xs font-semibold uppercase tracking-[0.05em] text-slate-600 transition hover:border-fd-olive hover:text-fd-charcoal dark:border-fd-steel dark:bg-fd-charcoal dark:text-fd-khaki dark:hover:text-fd-cream cursor-pointer"
            >
              <Briefcase className="h-3.5 w-3.5" />
              All Missions
            </a>
          )}
        </div>

        <button
          type="button"
          onClick={handleCopyLink}
          className="inline-flex items-center gap-1.5 rounded-[4px] border border-slate-200 bg-fd-cream-card px-3 py-1.5 font-display text-[11px] font-semibold uppercase tracking-[0.06em] text-slate-600 transition hover:border-fd-vermilion hover:text-fd-vermilion dark:border-fd-steel dark:bg-fd-carbon dark:text-fd-khaki dark:hover:text-fd-cream cursor-pointer"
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

      {/* Main Mission Dossier Card */}
      <div className="overflow-hidden rounded-[6px] border border-slate-200 bg-fd-cream-card shadow-xs dark:border-fd-steel dark:bg-fd-carbon">
        {/* Header */}
        <div className="border-b border-slate-200 bg-fd-cream-subtle/60 px-5 pt-5 pb-4 dark:border-fd-steel dark:bg-fd-charcoal/85">
          <div className="flex items-start justify-between gap-3">
            <div className="flex min-w-0 items-start gap-3.5">
              {/* Faction Initials Tile */}
              <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-[5px] border border-slate-300 bg-fd-cream-card font-display text-base font-bold uppercase tracking-[0.06em] text-fd-charcoal shadow-2xs dark:border-fd-steel dark:bg-fd-steel/70 dark:text-fd-cream">
                {getFactionInitials(mission.factionName || mission.missionGiver)}
              </div>

              <div className="min-w-0">
                <h1 className="font-display text-xl font-bold leading-tight text-fd-charcoal sm:text-2xl dark:text-fd-cream">
                  {mission.title}
                </h1>
                <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500 dark:text-fd-khaki">
                  {mission.factionName &&
                    (primaryFactionSlug ? (
                      <a
                        href={buildAppUrl({ page: 'reputation', factionSlug: primaryFactionSlug })}
                        onClick={(e) => {
                          if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0)
                            return;
                          e.preventDefault();
                          onOpenFactionReputation(primaryFactionSlug);
                        }}
                        className="font-medium text-fd-vermilion hover:underline dark:text-sky-400"
                      >
                        {mission.factionName}
                      </a>
                    ) : (
                      <span className="font-medium text-slate-700 dark:text-fd-cream/90">
                        {mission.factionName}
                      </span>
                    ))}
                  {mission.guildFactionName && (
                    <>
                      <span>·</span>
                      <span>
                        reputation:{' '}
                        {guildFactionSlug ? (
                          <a
                            href={buildAppUrl({
                              page: 'reputation',
                              factionSlug: guildFactionSlug,
                            })}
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
                              onOpenFactionReputation(guildFactionSlug);
                            }}
                            className="text-fd-vermilion hover:underline dark:text-sky-400"
                          >
                            {mission.guildFactionName}
                          </a>
                        ) : (
                          <span className="text-slate-700 dark:text-fd-cream/90">
                            {mission.guildFactionName}
                          </span>
                        )}
                      </span>
                    </>
                  )}
                  {!mission.factionName && mission.missionGiver && (
                    <span className="font-medium text-slate-700 dark:text-fd-cream/90">
                      {mission.missionGiver}
                    </span>
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* Metadata Pill Row */}
          <div className="mt-3.5 flex flex-wrap items-center gap-1.5">
            <span className="rounded-[3px] border border-slate-300 bg-fd-cream-card px-2 py-0.5 font-mono text-[11px] font-semibold text-slate-700 dark:border-fd-steel dark:bg-fd-carbon dark:text-fd-cream">
              {spawnLabel}
            </span>

            <span className="rounded-[3px] border border-purple-500/35 bg-purple-500/10 px-2 py-0.5 font-display text-[11px] font-semibold text-purple-700 dark:border-purple-400/35 dark:text-purple-300">
              {mission.missionType}
            </span>

            {mission.lawful ? (
              <span className="inline-flex items-center gap-1 rounded-[3px] border border-emerald-500/40 bg-emerald-500/10 px-2 py-0.5 font-display text-[10px] font-bold uppercase tracking-[0.06em] text-emerald-700 dark:text-emerald-300">
                <ShieldCheck className="h-3 w-3" />
                Legal
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 rounded-[3px] border border-fd-vermilion/45 bg-fd-vermilion/15 px-2 py-0.5 font-display text-[10px] font-bold uppercase tracking-[0.06em] text-fd-vermilion dark:text-red-300">
                <ShieldAlert className="h-3 w-3" />
                Illegal
              </span>
            )}

            {isBoard || isBoth ? (
              <span className="inline-flex items-center gap-1 rounded-[3px] border border-sky-500/40 bg-sky-500/10 px-2 py-0.5 font-display text-[10px] font-bold uppercase tracking-[0.06em] text-sky-700 dark:text-sky-300">
                <Terminal className="h-3 w-3" />
                Board
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 rounded-[3px] border border-sky-500/35 bg-sky-500/10 px-2 py-0.5 font-display text-[10px] font-bold uppercase tracking-[0.06em] text-sky-700 dark:text-sky-300">
                mobiGlas
              </span>
            )}

            {acceptAt?.boardType && (
              <span className="rounded-[3px] border border-slate-300 bg-fd-cream-card px-2 py-0.5 font-display text-[10px] font-semibold uppercase tracking-[0.05em] text-slate-600 dark:border-fd-steel dark:bg-fd-carbon dark:text-fd-khaki">
                {acceptAt.boardType}
              </span>
            )}

            {payout.uecPerHour && (
              <span
                title={
                  payout.isEstimated
                    ? `Estimated from ~${mission.estimatedMinutes}m duration & difficulty score`
                    : `Based on ~${mission.estimatedMinutes}m estimated duration`
                }
                className="inline-flex items-center gap-1 rounded-[3px] border border-emerald-500/35 bg-emerald-500/10 px-2 py-0.5 font-mono text-[11px] font-semibold text-emerald-700 dark:text-emerald-300"
              >
                <Zap className="h-3 w-3 text-amber-500" />
                {payout.isEstimated ? '~' : ''}
                {payout.uecPerHour.toLocaleString()} aUEC/h
              </span>
            )}

            {payout.repPerHour && (
              <span className="inline-flex items-center gap-1 rounded-[3px] border border-emerald-500/35 bg-emerald-500/10 px-2 py-0.5 font-mono text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                <Star className="h-3 w-3 fill-current" />
                {payout.repPerHour.toLocaleString()} Rep/h
              </span>
            )}

            {mission.estimatedMinutes && (
              <span className="inline-flex items-center gap-1 rounded-[3px] border border-slate-300 bg-fd-cream-card px-2 py-0.5 font-mono text-[11px] text-slate-600 dark:border-fd-steel dark:bg-fd-carbon dark:text-fd-khaki">
                <Clock className="h-3 w-3" />
                ~{formatMinutesShort(mission.estimatedMinutes)}
              </span>
            )}

            {eligibility.eligible ? (
              <span className="ml-auto inline-flex items-center gap-1 rounded-[3px] bg-emerald-600/15 px-2.5 py-0.5 font-display text-[10px] font-bold uppercase tracking-[0.06em] text-emerald-700 dark:text-emerald-300">
                <CheckCircle2 className="h-3 w-3" />
                Eligible
              </span>
            ) : (
              <span className="ml-auto inline-flex items-center gap-1 rounded-[3px] bg-amber-500/15 px-2.5 py-0.5 font-display text-[10px] font-bold uppercase tracking-[0.06em] text-amber-800 dark:text-amber-300">
                <Lock className="h-3 w-3" />
                Rank Locked
              </span>
            )}
          </div>
        </div>

        {/* Navigation Tabs */}
        <div className="flex items-center gap-1 border-b border-slate-200 bg-fd-cream-card px-5 dark:border-fd-steel dark:bg-fd-carbon">
          {(
            [
              { id: 'overview', label: 'Overview', icon: FileText },
              { id: 'requirements', label: 'Requirements', icon: ShieldCheck },
              { id: 'calculator', label: 'Rep Calculator', icon: Calculator },
            ] as const
          ).map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => onChangeTab(tab.id)}
                className={`inline-flex items-center gap-1.5 border-b-2 px-3.5 py-2.5 font-display text-xs font-bold uppercase tracking-[0.08em] transition cursor-pointer ${
                  active
                    ? 'border-fd-vermilion text-fd-vermilion dark:border-sky-400 dark:text-sky-400'
                    : 'border-transparent text-slate-500 hover:text-fd-charcoal dark:text-fd-khaki dark:hover:text-fd-cream'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {tab.label}
              </button>
            );
          })}
        </div>

        {/* Body */}
        <div className="space-y-5 p-5 sm:p-6">
          {/* ============================================================== */}
          {/* TAB 1: OVERVIEW                                                */}
          {/* ============================================================== */}
          {activeTab === 'overview' && (
            <>
              {/* Accept At Callout */}
              <div className="rounded-[5px] border border-sky-500/35 bg-sky-500/5 p-3.5 dark:border-sky-400/30 dark:bg-sky-500/10">
                <div className="grid grid-cols-[96px_1fr] items-baseline gap-y-1.5 text-xs">
                  <span className="font-mono text-[10px] font-bold uppercase tracking-[0.08em] text-slate-500 dark:text-fd-khaki">
                    Accept At
                  </span>
                  <div className="flex flex-wrap items-baseline gap-x-2">
                    <span className="font-display text-sm font-bold text-sky-700 dark:text-sky-300">
                      {acceptAt?.primary || 'mobiGlas Contracts Manager'}
                    </span>
                    {acceptAt?.also && acceptAt.also.length > 0 && (
                      <span className="text-xs text-slate-500 dark:text-fd-khaki">
                        (also: {acceptAt.also.join(', ')})
                      </span>
                    )}
                  </div>

                  {acceptAt?.reach && (
                    <>
                      <span className="font-mono text-[10px] font-bold uppercase tracking-[0.08em] text-slate-500 dark:text-fd-khaki">
                        Reach
                      </span>
                      <span className="inline-flex items-center gap-1.5 font-display text-xs font-bold text-sky-700 dark:text-sky-300">
                        <Compass className="h-3.5 w-3.5" />
                        {acceptAt.reach}
                      </span>
                    </>
                  )}

                  <span className="font-mono text-[10px] font-bold uppercase tracking-[0.08em] text-slate-500 dark:text-fd-khaki">
                    Spawn Area
                  </span>
                  <span className="inline-flex items-center gap-1.5 font-medium text-fd-charcoal dark:text-fd-cream">
                    <MapPin className="h-3.5 w-3.5 text-fd-vermilion" />
                    {mission.systems.length > 0
                      ? `${mission.systems.join(', ')}${
                          mission.regions &&
                          mission.regions.length > 0 &&
                          mission.regions.join(',') !== mission.systems.join(',')
                            ? ` (${mission.regions.join(', ')})`
                            : ''
                        }`
                      : 'Multi-system (any star system with this terminal)'}
                  </span>
                </div>

                <p className="mt-2.5 border-t border-sky-500/20 pt-2 text-[11px] text-slate-600 dark:text-fd-khaki">
                  {acceptGuidance}
                </p>
              </div>

              {/* Mission Briefing */}
              <div>
                <div className="mb-2 font-mono text-[10px] font-bold uppercase tracking-[0.1em] text-slate-500 dark:text-fd-khaki">
                  Contract Briefing
                </div>
                {mission.description ? (
                  <div className="rounded-[5px] border border-slate-200 bg-fd-cream-subtle/50 p-4 dark:border-fd-steel dark:bg-fd-charcoal/70">
                    <FormattedBriefing text={mission.description} />
                  </div>
                ) : (
                  <div className="rounded-[5px] border border-slate-200 bg-fd-cream-subtle/40 p-4 text-xs italic text-slate-500 dark:border-fd-steel dark:bg-fd-charcoal/60 dark:text-fd-khaki">
                    No contract briefing text recorded in game data for this mission.
                  </div>
                )}
              </div>

              {/* Objective Items / Hauling / Difficulty Strip */}
              {(mission.missionItems?.length || mission.hauling || mission.difficulty) && (
                <div className="grid gap-3 sm:grid-cols-2">
                  {mission.missionItems && mission.missionItems.length > 0 && (
                    <div className="rounded-[5px] border border-slate-200 bg-fd-cream-subtle/40 p-3 dark:border-fd-steel dark:bg-fd-charcoal/70">
                      <div className="inline-flex items-center gap-1.5 font-mono text-[10px] font-bold uppercase tracking-[0.08em] text-slate-500 dark:text-fd-khaki">
                        <Package className="h-3.5 w-3.5 text-sky-500" />
                        Target Item
                      </div>
                      <div className="mt-1.5 flex flex-wrap gap-1.5">
                        {mission.missionItems.map((item) => (
                          <span
                            key={item}
                            className="rounded-[3px] border border-slate-300 bg-fd-cream-card px-2 py-0.5 text-xs font-semibold text-fd-charcoal dark:border-fd-steel dark:bg-fd-carbon dark:text-fd-cream"
                          >
                            {item}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}

                  {mission.hauling && (
                    <div className="rounded-[5px] border border-slate-200 bg-fd-cream-subtle/40 p-3 dark:border-fd-steel dark:bg-fd-charcoal/70">
                      <div className="inline-flex items-center gap-1.5 font-mono text-[10px] font-bold uppercase tracking-[0.08em] text-slate-500 dark:text-fd-khaki">
                        <Box className="h-3.5 w-3.5 text-sky-500" />
                        Cargo &amp; Hauling Specs
                      </div>
                      <div className="mt-1.5 space-y-1 text-xs text-fd-charcoal dark:text-fd-cream">
                        {mission.hauling.minScu != null && (
                          <div className="font-mono font-bold">
                            Volume:{' '}
                            {mission.hauling.maxScu && mission.hauling.maxScu !== mission.hauling.minScu
                              ? `${mission.hauling.minScu}–${mission.hauling.maxScu} SCU`
                              : `${mission.hauling.minScu} SCU`}
                            {mission.hauling.maxBoxScu
                              ? ` (max ${mission.hauling.maxBoxScu} SCU container)`
                              : ''}
                          </div>
                        )}
                        {mission.hauling.commodities && mission.hauling.commodities.length > 0 && (
                          <div className="text-[11px] text-slate-600 dark:text-fd-khaki">
                            Commodities: {mission.hauling.commodities.join(', ')}
                          </div>
                        )}
                        {mission.hauling.cargoGrade && (
                          <div className="text-[11px] text-slate-600 dark:text-fd-khaki">
                            Grade: {mission.hauling.cargoGrade}
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  {mission.difficulty && (
                    <div
                      className={`rounded-[5px] border border-slate-200 bg-fd-cream-subtle/40 p-3 dark:border-fd-steel dark:bg-fd-charcoal/70 ${
                        !mission.missionItems?.length && !mission.hauling ? 'sm:col-span-2' : ''
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <span className="inline-flex items-center gap-1.5 font-mono text-[10px] font-bold uppercase tracking-[0.08em] text-slate-500 dark:text-fd-khaki">
                          <Gauge className="h-3.5 w-3.5 text-amber-500" />
                          Difficulty Profile ({mission.difficulty.profile})
                        </span>
                        <span className="font-mono text-xs font-bold text-fd-charcoal dark:text-fd-cream">
                          {mission.difficulty.score.toFixed(2)} / 7
                        </span>
                      </div>
                      <div className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1.5 text-[11px]">
                        {(
                          [
                            ['Mechanical', mission.difficulty.mechanicalSkill],
                            ['Mental Load', mission.difficulty.mentalLoad],
                            ['Risk of Loss', mission.difficulty.riskOfLoss],
                            ['Knowledge', mission.difficulty.gameKnowledge],
                          ] as const
                        ).map(([label, val]) => (
                          <div key={label} className="flex items-center justify-between gap-2">
                            <span className="text-slate-500 dark:text-fd-khaki">{label}</span>
                            <div className="flex items-center gap-1">
                              <div className="flex gap-0.5">
                                {Array.from({ length: 7 }).map((_, i) => (
                                  <span
                                    key={i}
                                    className={`h-1.5 w-2 rounded-[1px] ${
                                      i < val
                                        ? val >= 5
                                          ? 'bg-fd-vermilion'
                                          : val >= 3
                                            ? 'bg-amber-500'
                                            : 'bg-emerald-500'
                                        : 'bg-slate-200 dark:bg-fd-steel'
                                    }`}
                                  />
                                ))}
                              </div>
                              <span className="w-3 text-right font-mono font-bold text-fd-charcoal dark:text-fd-cream">
                                {val}
                              </span>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Rewards Summary Cards */}
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="rounded-[5px] border border-slate-200 bg-fd-cream-subtle/50 p-3.5 dark:border-fd-steel dark:bg-fd-charcoal/80">
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-[10px] font-bold uppercase tracking-[0.08em] text-slate-500 dark:text-fd-khaki">
                      {payout.isEstimated ? 'Estimated Payout' : 'Reward'}
                    </span>
                    {payout.isEstimated && (
                      <span className="rounded-[2px] border border-amber-500/35 bg-amber-500/10 px-1.5 py-0.5 font-mono text-[9px] font-bold uppercase text-amber-700 dark:text-amber-300">
                        Dynamic
                      </span>
                    )}
                  </div>
                  <div className="mt-1.5 flex items-baseline gap-2 font-mono text-lg font-bold text-amber-600 dark:text-amber-400">
                    <Coins className="h-4 w-4 shrink-0 self-center" />
                    {payout.amount ? (
                      <span>
                        {payout.isEstimated ? '~' : ''}
                        {payout.amount.toLocaleString()} aUEC
                      </span>
                    ) : (
                      <span className="text-sm text-slate-500 dark:text-fd-khaki">
                        Dynamic / Reputation Only
                      </span>
                    )}
                  </div>
                  {payout.isEstimated && (
                    <p className="mt-1 text-[10px] text-slate-500 dark:text-fd-khaki">
                      Calculated server-side from difficulty &amp; ~{mission.estimatedMinutes}m duration.
                    </p>
                  )}
                  {mission.buyIn && mission.buyIn > 0 && (
                    <p className="mt-1 font-mono text-[11px] text-fd-vermilion">
                      Buy-In Required: {mission.buyIn.toLocaleString()} aUEC
                    </p>
                  )}
                </div>

                <div className="rounded-[5px] border border-slate-200 bg-fd-cream-subtle/50 p-3.5 dark:border-fd-steel dark:bg-fd-charcoal/80">
                  <div className="font-mono text-[10px] font-bold uppercase tracking-[0.08em] text-slate-500 dark:text-fd-khaki">
                    Reputation Rewards
                  </div>
                  {mission.repRewards.length > 0 ? (
                    <div className="mt-1.5 space-y-1.5">
                      {mission.repRewards.map((rr, idx) => (
                        <div
                          key={`${rr.factionId}-${rr.scopeId}-${idx}`}
                          className="flex items-center justify-between gap-2 text-xs"
                        >
                          <span className="truncate text-fd-charcoal dark:text-fd-cream">
                            {rr.factionName}{' '}
                            <span className="text-[11px] text-slate-500 dark:text-fd-khaki">
                              ({rr.scopeName})
                            </span>
                          </span>
                          <span className="shrink-0 font-mono font-bold text-emerald-700 dark:text-emerald-400">
                            +{rr.amount} XP
                          </span>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="mt-1.5 text-xs text-slate-500 dark:text-fd-khaki">
                      No direct reputation reward listed.
                    </div>
                  )}
                </div>
              </div>

              {/* Blueprint Rewards Pools */}
              {blueprintPools.length > 0 && (
                <div>
                  <div className="mb-2 flex items-center justify-between">
                    <span className="inline-flex items-center gap-1.5 font-mono text-[10px] font-bold uppercase tracking-[0.1em] text-slate-500 dark:text-fd-khaki">
                      <Sparkles className="h-3.5 w-3.5 text-emerald-500" />
                      Blueprint Rewards
                    </span>
                    <span className="font-mono text-[10px] text-slate-500 dark:text-fd-khaki">
                      {mission.blueprintDrops.length} blueprint
                      {mission.blueprintDrops.length === 1 ? '' : 's'}
                    </span>
                  </div>

                  <div className="space-y-3">
                    {blueprintPools.map((pool) => (
                      <div
                        key={pool.poolName}
                        className="overflow-hidden rounded-[5px] border border-slate-200 bg-fd-cream-subtle/40 dark:border-fd-steel dark:bg-fd-charcoal/70"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-fd-cream-subtle/70 px-3.5 py-2 dark:border-fd-steel dark:bg-fd-charcoal">
                          <div className="min-w-0">
                            <div className="truncate font-mono text-xs font-bold text-sky-700 dark:text-sky-400">
                              {pool.poolName}
                            </div>
                            {pool.poolLabel && (
                              <div className="truncate text-[11px] text-slate-500 dark:text-fd-khaki">
                                {pool.poolLabel}
                              </div>
                            )}
                          </div>
                          <span className="shrink-0 font-mono text-[11px] font-semibold text-slate-600 dark:text-fd-khaki">
                            {Math.round(pool.chance * 100)}% chance · 1 of {pool.poolSize}
                          </span>
                        </div>

                        <div className="divide-y divide-slate-200/60 dark:divide-fd-steel/60">
                          {pool.drops.map(({ drop, bp }) => {
                            const owned = Boolean(ownedBlueprints[bp.id]);
                            const bpHref = buildAppUrl({
                              page: 'blueprints',
                              blueprintSlug: bp.slug,
                            });
                            return (
                              <a
                                key={bp.id}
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
                                className="flex w-full items-center justify-between gap-3 px-3.5 py-2.5 text-left transition hover:bg-fd-cream-subtle/80 dark:hover:bg-fd-steel/50 cursor-pointer"
                              >
                                <div className="flex min-w-0 items-center gap-2">
                                  <Wrench className="h-3.5 w-3.5 shrink-0 text-slate-400 dark:text-fd-khaki" />
                                  <span className="truncate text-xs font-semibold text-fd-charcoal dark:text-fd-cream">
                                    {bp.name}
                                  </span>
                                  {owned && (
                                    <span className="inline-flex items-center gap-0.5 rounded-[2px] border border-sky-500/40 bg-sky-500/15 px-1.5 py-0.5 font-display text-[9px] font-bold uppercase text-sky-700 dark:text-sky-300">
                                      <CheckCircle2 className="h-2.5 w-2.5" />
                                      Owned
                                    </span>
                                  )}
                                </div>

                                <div className="flex shrink-0 items-center gap-2">
                                  <span className="rounded-[2px] border border-slate-200 bg-fd-cream-card px-1.5 py-0.5 font-mono text-[10px] text-slate-600 dark:border-fd-steel dark:bg-fd-carbon dark:text-fd-khaki">
                                    {formatDropOddsLabel(
                                      drop.poolSize,
                                      drop.weight,
                                      drop.totalWeight,
                                      drop.chance,
                                    )}
                                  </span>
                                  <ArrowUpRight className="h-3.5 w-3.5 text-slate-400 dark:text-fd-khaki" />
                                </div>
                              </a>
                            );
                          })}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}

          {/* ============================================================== */}
          {/* TAB 2: REQUIREMENTS                                            */}
          {/* ============================================================== */}
          {activeTab === 'requirements' && (
            <>
              {/* Required Standing Section */}
              <div>
                <div className="mb-2.5 font-mono text-[10px] font-bold uppercase tracking-[0.1em] text-slate-500 dark:text-fd-khaki">
                  Required Standing
                </div>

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
                          <div className="grid grid-cols-[110px_1fr] items-baseline gap-y-2 text-xs">
                            <span className="font-mono text-[10px] font-bold uppercase tracking-[0.06em] text-slate-500 dark:text-fd-khaki">
                              With
                            </span>
                            <span className="font-display text-sm font-bold text-amber-700 dark:text-amber-400">
                              {req.factionName}{' '}
                              <span className="font-mono text-[11px] font-normal text-slate-500 dark:text-fd-khaki">
                                ({req.scopeName})
                              </span>
                            </span>

                            <span className="font-mono text-[10px] font-bold uppercase tracking-[0.06em] text-slate-500 dark:text-fd-khaki">
                              Min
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
                                  Max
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
                  <div className="rounded-[5px] border border-emerald-500/30 bg-emerald-500/5 p-3.5 text-xs text-emerald-800 dark:text-emerald-300">
                    No minimum reputation rank required — open to any rank.
                  </div>
                )}

                {/* Quick Faction / Guild Mission Jump Buttons */}
                {(mission.factionId || mission.guildFactionId) && (
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    {mission.factionId && mission.factionName && (
                      <a
                        href={buildAppUrl({ page: 'missions', factionId: mission.factionId })}
                        onClick={(e) => {
                          if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0)
                            return;
                          e.preventDefault();
                          onOpenFactionMissions(mission.factionId!);
                        }}
                        className="inline-flex items-center gap-1.5 rounded-[4px] border border-dashed border-sky-500/60 bg-sky-500/5 px-3 py-1.5 font-mono text-[11px] font-semibold text-sky-700 transition hover:bg-sky-500/15 dark:border-sky-400/50 dark:text-sky-300 cursor-pointer"
                      >
                        <ArrowUpRight className="h-3.5 w-3.5" />
                        Show {mission.factionName} missions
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
                            if (
                              e.metaKey ||
                              e.ctrlKey ||
                              e.shiftKey ||
                              e.altKey ||
                              e.button !== 0
                            )
                              return;
                            e.preventDefault();
                            onOpenFactionMissions(mission.guildFactionId!);
                          }}
                          className="inline-flex items-center gap-1.5 rounded-[4px] border border-dashed border-sky-500/60 bg-sky-500/5 px-3 py-1.5 font-mono text-[11px] font-semibold text-sky-700 transition hover:bg-sky-500/15 dark:border-sky-400/50 dark:text-sky-300 cursor-pointer"
                        >
                          <ArrowUpRight className="h-3.5 w-3.5" />
                          Show {mission.guildFactionName} missions
                        </a>
                      )}
                  </div>
                )}
              </div>

              {/* Spawn Area */}
              <div>
                <div className="mb-2 font-mono text-[10px] font-bold uppercase tracking-[0.1em] text-slate-500 dark:text-fd-khaki">
                  Spawn Area
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {mission.systems.length > 0 ? (
                    mission.systems.map((sys) => (
                      <span
                        key={sys}
                        className="rounded-[3px] border border-sky-500/40 bg-sky-500/10 px-2.5 py-1 font-mono text-xs font-bold text-sky-700 dark:text-sky-300"
                      >
                        {sys}
                      </span>
                    ))
                  ) : (
                    <span className="rounded-[3px] border border-sky-500/40 bg-sky-500/10 px-2.5 py-1 font-mono text-xs font-bold text-sky-700 dark:text-sky-300">
                      Multi
                    </span>
                  )}
                  {mission.regions
                    ?.filter((r) => !mission.systems.includes(r))
                    .map((reg) => (
                      <span
                        key={reg}
                        className="rounded-[3px] border border-slate-300 bg-fd-cream-subtle px-2 py-1 font-mono text-xs text-slate-700 dark:border-fd-steel dark:bg-fd-charcoal dark:text-fd-cream"
                      >
                        {reg}
                      </span>
                    ))}
                </div>
                <p className="mt-1.5 text-xs italic text-slate-500 dark:text-fd-khaki">
                  {mission.systems.length > 0
                    ? `Spawns in ${mission.systems.join(' / ')}${
                        mission.regions &&
                        mission.regions.length > 0 &&
                        mission.regions.join(',') !== mission.systems.join(',')
                          ? ` (${mission.regions.join(', ')})`
                          : ''
                      }.`
                    : 'No specific location constraint — mission can spawn in any system where this terminal/contract is offered.'}
                </p>
              </div>

              {/* Contract Rules Grid */}
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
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
                  label="Re-Accept After Abandon"
                  value={rules?.canReacceptAfterAbandoning ? 'Yes' : 'No'}
                  tone={rules?.canReacceptAfterAbandoning ? 'positive' : 'neutral'}
                />
                <RuleTile
                  label="Re-Accept After Fail"
                  value={rules?.canReacceptAfterFailing ? 'Yes' : 'No'}
                  tone={rules?.canReacceptAfterFailing ? 'positive' : 'neutral'}
                />
                {mission.deadlineMinutes ? (
                  <RuleTile
                    label="Completion Deadline"
                    value={formatMinutesShort(mission.deadlineMinutes)}
                    tone="warn"
                  />
                ) : rules?.respawnMinutes ? (
                  <RuleTile
                    label="Board Respawn Time"
                    value={formatMinutesShort(rules.respawnMinutes)}
                    tone="neutral"
                  />
                ) : null}

                {rules?.maxPlayersPerInstance && rules.maxPlayersPerInstance > 1 && (
                  <RuleTile
                    label="Max Players / Instance"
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
                <div className="rounded-[5px] border border-slate-200 bg-fd-cream-subtle/40 p-3.5 sm:col-span-2 dark:border-fd-steel dark:bg-fd-charcoal/70">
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
                    Estimated minimum wait time before you can accept this mission again. Actual
                    availability may also depend on location availability and server state.
                  </p>
                </div>
              </div>
            </>
          )}

          {/* ============================================================== */}
          {/* TAB 3: REP CALCULATOR                                          */}
          {/* ============================================================== */}
          {activeTab === 'calculator' && (
            <>
              {/* Rewards Summary Header */}
              <div className="rounded-[5px] border border-slate-200 bg-fd-cream-subtle/50 p-4 dark:border-fd-steel dark:bg-fd-charcoal/70">
                <div className="font-mono text-[10px] font-bold uppercase tracking-[0.1em] text-sky-700 dark:text-sky-400">
                  Rewards{' '}
                  {effectiveCrewSize > 1 ? `(Per Player · ${effectiveCrewSize} Crew)` : '(Solo)'}
                </div>
                <div className="mt-2 flex flex-wrap items-baseline gap-x-5 gap-y-1.5 text-xs">
                  {perPlayerUec != null && (
                    <div>
                      <span className="font-mono text-[10px] uppercase text-slate-500 dark:text-fd-khaki">
                        UEC:{' '}
                      </span>
                      <span className="font-mono font-bold text-amber-600 dark:text-amber-400">
                        {payout.isEstimated ? '~' : ''}
                        {perPlayerUec.toLocaleString()} aUEC
                      </span>
                    </div>
                  )}
                  {repBreakdown.primary && (
                    <>
                      <div>
                        <span className="font-mono text-[10px] uppercase text-slate-500 dark:text-fd-khaki">
                          Rep/Mission:{' '}
                        </span>
                        <span className="font-mono font-bold text-fd-charcoal dark:text-fd-cream">
                          {Math.round(repBreakdown.primary.rr.amount / effectiveCrewSize)} XP
                        </span>
                      </div>
                      <div>
                        <span className="font-mono text-[10px] uppercase text-slate-500 dark:text-fd-khaki">
                          Faction:{' '}
                        </span>
                        <span className="font-semibold text-fd-charcoal dark:text-fd-cream">
                          {repBreakdown.primary.rr.factionName}
                        </span>
                      </div>
                      <div>
                        <span className="font-mono text-[10px] uppercase text-slate-500 dark:text-fd-khaki">
                          Scope:{' '}
                        </span>
                        <span className="font-semibold text-fd-charcoal dark:text-fd-cream">
                          {repBreakdown.primary.rr.scopeName}
                        </span>
                      </div>
                    </>
                  )}
                  {repBreakdown.guild && (
                    <div>
                      <span className="font-mono text-[10px] uppercase text-slate-500 dark:text-fd-khaki">
                        Guild XP:{' '}
                      </span>
                      <span className="font-mono font-bold text-emerald-700 dark:text-emerald-400">
                        +{Math.round(repBreakdown.guild.rr.amount / effectiveCrewSize)} (
                        {repBreakdown.guild.rr.factionName})
                      </span>
                    </div>
                  )}
                </div>

                {/* Solo / Multicrew Split Selector */}
                <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-slate-200 pt-3 dark:border-fd-steel">
                  <span className="inline-flex items-center gap-1 font-mono text-[10px] font-bold uppercase tracking-[0.06em] text-slate-500 dark:text-fd-khaki">
                    <Users className="h-3.5 w-3.5" />
                    Split:
                  </span>
                  <div className="inline-flex rounded-[4px] border border-slate-300 bg-fd-cream-card p-0.5 dark:border-fd-steel dark:bg-fd-carbon">
                    {[1, 2, 3, 4].map((n) => (
                      <button
                        key={n}
                        type="button"
                        disabled={n > 1 && !mission.canBeShared}
                        onClick={() => handleSetCrewSize(n)}
                        className={`rounded-[3px] px-2.5 py-1 font-display text-[11px] font-semibold transition disabled:opacity-35 cursor-pointer ${
                          effectiveCrewSize === n
                            ? 'bg-sky-600 text-white dark:bg-sky-500'
                            : 'text-slate-600 hover:text-fd-charcoal dark:text-fd-khaki dark:hover:text-fd-cream'
                        }`}
                      >
                        {n === 1 ? 'Solo' : `${n} Crew`}
                      </button>
                    ))}
                  </div>
                  {!mission.canBeShared && (
                    <span className="text-[11px] text-slate-500 dark:text-fd-khaki">
                      Solo only (contract cannot be shared)
                    </span>
                  )}
                </div>
              </div>

              {/* Primary Faction Rank Progression Table */}
              {repBreakdown.primary && primaryCalcRows.length > 0 ? (
                <div className="overflow-hidden rounded-[5px] border border-slate-200 dark:border-fd-steel">
                  <div className="grid grid-cols-[1fr_92px_92px_84px] items-center gap-2 border-b border-slate-200 bg-fd-cream-subtle/80 px-3.5 py-2 font-mono text-[10px] font-bold uppercase tracking-[0.06em] text-slate-500 dark:border-fd-steel dark:bg-fd-charcoal dark:text-fd-khaki">
                    <span>Rank · {repBreakdown.primary.rr.scopeName}</span>
                    <span className="text-right">Starts At</span>
                    <span className="text-right">XP to Fill</span>
                    <span className="text-right">Missions</span>
                  </div>

                  <div className="divide-y divide-slate-200/70 dark:divide-fd-steel/60">
                    {primaryCalcRows.map((row) => (
                      <div
                        key={row.rank.id}
                        className={`grid grid-cols-[1fr_92px_92px_84px] items-center gap-2 px-3.5 py-2 text-xs ${
                          row.isUserRank
                            ? 'bg-emerald-500/10 font-semibold'
                            : row.isMin
                              ? 'bg-sky-500/6'
                              : row.isMax
                                ? 'bg-amber-500/6'
                                : 'bg-fd-cream-card dark:bg-fd-carbon'
                        }`}
                      >
                        <div className="flex min-w-0 items-center gap-1.5">
                          <span className="truncate text-fd-charcoal dark:text-fd-cream">
                            {row.rank.name}
                          </span>
                          {row.isMin && (
                            <span className="rounded-[2px] border border-sky-500/45 bg-sky-500/15 px-1 py-0.5 font-mono text-[9px] font-bold uppercase text-sky-700 dark:text-sky-300">
                              MIN
                            </span>
                          )}
                          {row.isMax && (
                            <span className="rounded-[2px] border border-amber-500/45 bg-amber-500/15 px-1 py-0.5 font-mono text-[9px] font-bold uppercase text-amber-700 dark:text-amber-300">
                              MAX
                            </span>
                          )}
                          {row.isUserRank && (
                            <span className="rounded-[2px] border border-emerald-500/45 bg-emerald-500/15 px-1 py-0.5 font-mono text-[9px] font-bold uppercase text-emerald-700 dark:text-emerald-300">
                              YOU
                            </span>
                          )}
                        </div>
                        <span className="text-right font-mono text-slate-500 dark:text-fd-khaki">
                          {row.startsAt.toLocaleString()}
                        </span>
                        <span className="text-right font-mono text-slate-700 dark:text-fd-cream/90">
                          {row.xpToNext != null ? row.xpToNext.toLocaleString() : '—'}
                        </span>
                        <span className="text-right font-mono font-bold text-fd-charcoal dark:text-fd-cream">
                          {row.missionsNeeded != null ? row.missionsNeeded.toLocaleString() : '—'}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="rounded-[5px] border border-slate-200 bg-fd-cream-subtle/40 p-6 text-center text-xs text-slate-500 dark:border-fd-steel dark:bg-fd-charcoal/60 dark:text-fd-khaki">
                  <Award className="mx-auto mb-2 h-5 w-5 opacity-40" />
                  This contract does not award tracked standing XP for a rank ladder.
                </div>
              )}

              {/* Guild XP Progression Table */}
              {repBreakdown.guild && guildCalcRows.length > 0 && (
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="font-mono text-[10px] font-bold uppercase tracking-[0.1em] text-sky-700 dark:text-sky-400">
                        Guild XP
                      </div>
                      <div className="mt-0.5 text-xs text-slate-600 dark:text-fd-khaki">
                        XP/Mission:{' '}
                        <strong className="font-mono text-fd-charcoal dark:text-fd-cream">
                          {Math.round(repBreakdown.guild.rr.amount / effectiveCrewSize)} XP
                        </strong>{' '}
                        · Guild:{' '}
                        <strong className="text-fd-charcoal dark:text-fd-cream">
                          {repBreakdown.guild.rr.factionName}
                        </strong>
                      </div>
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
                      Missions per guild rank ({guildCalcRows.length} ranks)
                    </button>
                  </div>

                  {guildTableExpanded && (
                    <div className="overflow-hidden rounded-[5px] border border-slate-200 dark:border-fd-steel">
                      <div className="grid grid-cols-[1fr_92px_92px_84px] items-center gap-2 border-b border-slate-200 bg-fd-cream-subtle/80 px-3.5 py-2 font-mono text-[10px] font-bold uppercase tracking-[0.06em] text-slate-500 dark:border-fd-steel dark:bg-fd-charcoal dark:text-fd-khaki">
                        <span>Rank</span>
                        <span className="text-right">Starts At</span>
                        <span className="text-right">XP to Next</span>
                        <span className="text-right">Missions</span>
                      </div>

                      <div className="divide-y divide-slate-200/70 dark:divide-fd-steel/60">
                        {guildCalcRows.map((row) => (
                          <div
                            key={row.rank.id}
                            className={`grid grid-cols-[1fr_92px_92px_84px] items-center gap-2 px-3.5 py-2 text-xs ${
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
                                <span className="rounded-[2px] border border-emerald-500/45 bg-emerald-500/15 px-1 py-0.5 font-mono text-[9px] font-bold uppercase text-emerald-700 dark:text-emerald-300">
                                  YOU
                                </span>
                              )}
                            </div>
                            <span className="text-right font-mono text-slate-500 dark:text-fd-khaki">
                              {row.startsAt.toLocaleString()}
                            </span>
                            <span className="text-right font-mono text-slate-700 dark:text-fd-cream/90">
                              {row.xpToNext != null ? row.xpToNext.toLocaleString() : '—'}
                            </span>
                            <span className="text-right font-mono font-bold text-fd-charcoal dark:text-fd-cream">
                              {row.missionsNeeded != null ? row.missionsNeeded.toLocaleString() : '—'}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-fd-cream-subtle/50 px-5 py-3 dark:border-fd-steel dark:bg-fd-charcoal/80">
          <div className="flex items-center gap-2 font-mono text-[10px] text-slate-500 dark:text-fd-khaki">
            <BookOpen className="h-3.5 w-3.5" />
            <span className="truncate max-w-[400px]" title={mission.debugName}>
              {mission.debugName}
            </span>
          </div>

          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1.5 rounded-[4px] border border-slate-300 bg-fd-cream-card px-3.5 py-1.5 font-display text-xs font-bold uppercase tracking-[0.06em] text-fd-charcoal transition hover:border-fd-vermilion hover:text-fd-vermilion dark:border-fd-steel dark:bg-fd-carbon dark:text-fd-cream cursor-pointer"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            {backLabel}
          </button>
        </div>
      </div>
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
    <div className="rounded-[5px] border border-slate-200 bg-fd-cream-subtle/40 p-3.5 dark:border-fd-steel dark:bg-fd-charcoal/70">
      <div className="font-mono text-[10px] font-bold uppercase tracking-[0.08em] text-slate-500 dark:text-fd-khaki">
        {label}
      </div>
      <div className={`mt-1 font-display text-sm font-bold ${valueCls}`}>{value}</div>
    </div>
  );
}
