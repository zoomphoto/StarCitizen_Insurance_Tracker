import {
  AlertTriangle,
  ArrowRight,
  ArrowUpRight,
  Award,
  Box,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Coins,
  Compass,
  Layers,
  MapPin,
  Minus,
  Plus,
  Route,
  ShieldCheck,
  Sparkles,
  Terminal,
  Users,
  Zap,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import {
  formatMinutesShort,
  getUserRankForScope,
} from '../services/progression';
import {
  buildUnlockPathPlan,
  type PlannedMissionOption,
  type RepPlannerCargoCap,
  type RepPlannerHubId,
  type RepPlannerStrategy,
} from '../services/repPlanner';
import { buildAppUrl } from '../services/router';
import type {
  BlueprintDefinition,
  FactionDefinition,
  MissionDefinition,
  OwnedBlueprintEntry,
  ReputationScopeDefinition,
} from '../types';

export interface MissionUnlockPathPanelProps {
  mission: MissionDefinition;
  allMissions: MissionDefinition[];
  missionSlugById: Map<string, string>;
  factions: FactionDefinition[];
  factionsById: Map<string, FactionDefinition>;
  blueprintsById: Map<string, BlueprintDefinition>;
  userRanks: Record<string, string>;
  ownedBlueprints: Record<string, OwnedBlueprintEntry>;
  crewSize: number;
  onSetCrewSize: (n: number) => void;
  onSetRank: (factionId: string, scopeId: string, rankId: string) => void;
  onOpenMission: (mission: MissionDefinition) => void;
}

export function MissionUnlockPathPanel({
  mission,
  allMissions,
  missionSlugById,
  factionsById,
  blueprintsById,
  userRanks,
  ownedBlueprints,
  crewSize,
  onSetCrewSize,
  onSetRank,
  onOpenMission,
}: MissionUnlockPathPanelProps) {
  const [strategy, setStrategy] = useState<RepPlannerStrategy>('fastest');
  const [hubId, setHubId] = useState<RepPlannerHubId>('best_single');
  const [cargoCap, setCargoCap] = useState<RepPlannerCargoCap>('any');
  const [lawfulOnly, setLawfulOnly] = useState(false);
  const [previewFromDefault, setPreviewFromDefault] = useState(false);
  const [expandedAlts, setExpandedAlts] = useState<Record<number, boolean>>({ 1: true });

  const plan = useMemo(
    () =>
      buildUnlockPathPlan(mission, allMissions, factionsById, userRanks, {
        crewSize,
        strategy,
        hubId,
        cargoCap,
        lawfulOnly,
        simulateFromDefault: previewFromDefault,
      }),
    [
      mission,
      allMissions,
      factionsById,
      userRanks,
      crewSize,
      strategy,
      hubId,
      cargoCap,
      lawfulOnly,
      previewFromDefault,
    ],
  );

  const stepScopeRank = (
    faction: FactionDefinition,
    scope: ReputationScopeDefinition,
    delta: -1 | 1,
  ) => {
    const current = getUserRankForScope(faction, scope, userRanks);
    if (!current) return;
    const nextIdx = Math.max(0, Math.min(scope.ranks.length - 1, current.rankIndex + delta));
    const nextRank = scope.ranks[nextIdx];
    if (nextRank) {
      setPreviewFromDefault(false);
      onSetRank(faction.id, scope.id, nextRank.id);
    }
  };

  const renderMissionLink = (opt: PlannedMissionOption, compact = false) => {
    const slug = missionSlugById.get(opt.mission.id) || opt.mission.id;
    const href = buildAppUrl({ page: 'missions', missionSlug: slug });
    return (
      <a
        href={href}
        onClick={(e) => {
          if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
          e.preventDefault();
          onOpenMission(opt.mission);
        }}
        className={`group inline-flex items-center gap-1.5 font-display font-bold text-fd-charcoal transition hover:text-fd-vermilion hover:underline dark:text-fd-cream dark:hover:text-fd-vermilion-hover ${
          compact ? 'text-xs' : 'text-sm sm:text-base'
        }`}
      >
        <span>{opt.mission.title}</span>
        <ArrowUpRight className="h-3.5 w-3.5 shrink-0 text-slate-400 transition group-hover:text-fd-vermilion dark:text-fd-khaki" />
      </a>
    );
  };

  const hasRequirements = mission.rankRequirements && mission.rankRequirements.length > 0;

  if (!hasRequirements) {
    return (
      <section className="rounded-[6px] border border-emerald-600/35 bg-emerald-600/8 p-6 text-center dark:border-emerald-500/35 dark:bg-emerald-500/10">
        <CheckCircle2 className="mx-auto h-7 w-7 text-emerald-600 dark:text-emerald-400" />
        <h3 className="mt-2 font-display text-base font-bold uppercase tracking-[0.05em] text-fd-charcoal dark:text-fd-cream">
          No Standing Requirements
        </h3>
        <p className="mt-1 text-xs text-slate-600 dark:text-fd-khaki">
          This contract is open at any rank — no reputation grind is needed to unlock it.
        </p>
      </section>
    );
  }

  return (
    <div className="space-y-5">
      {/* Already Eligible Banner (when user meets all ranks and isn't previewing from default) */}
      {plan.alreadyEligible && !previewFromDefault && (
        <section className="flex flex-wrap items-center justify-between gap-4 rounded-[6px] border border-emerald-600/40 bg-emerald-600/10 p-5 dark:border-emerald-500/40 dark:bg-emerald-500/12">
          <div className="flex items-start gap-3">
            <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600 dark:text-emerald-400" />
            <div>
              <h3 className="font-display text-sm font-bold uppercase tracking-[0.06em] text-emerald-800 dark:text-emerald-300">
                All Standing Requirements Met
              </h3>
              <p className="mt-0.5 text-xs text-slate-600 dark:text-fd-khaki">
                Your current tracked ranks already unlock this contract. Want to see the full grind
                route from starting ranks anyway?
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setPreviewFromDefault(true)}
            className="inline-flex items-center gap-1.5 rounded-[4px] border border-emerald-600/50 bg-fd-cream-card px-3.5 py-2 font-display text-xs font-bold uppercase tracking-[0.06em] text-emerald-800 transition hover:bg-emerald-600 hover:text-fd-cream dark:border-emerald-500/50 dark:bg-fd-carbon dark:text-emerald-300 dark:hover:bg-emerald-600 dark:hover:text-fd-cream cursor-pointer"
          >
            <Route className="h-3.5 w-3.5" />
            Preview From Default Ranks
          </button>
        </section>
      )}

      {/* Preview Mode Banner */}
      {previewFromDefault && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-[5px] border border-amber-500/45 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-900 dark:border-amber-400/40 dark:bg-amber-400/10 dark:text-amber-200">
          <span className="font-medium">
            Simulating full grind path from default starting ranks (ignoring your saved ranks).
          </span>
          <button
            type="button"
            onClick={() => setPreviewFromDefault(false)}
            className="font-display text-[11px] font-bold uppercase tracking-[0.06em] text-fd-vermilion hover:underline cursor-pointer"
          >
            Return to My Ranks
          </button>
        </div>
      )}

      {/* Goal Standing Tracker (with live +/- rank steppers) */}
      <section className="overflow-hidden rounded-[6px] border border-slate-200 bg-fd-cream-card dark:border-fd-steel dark:bg-fd-carbon">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-fd-cream-subtle/70 px-4 py-2.5 dark:border-fd-steel dark:bg-fd-charcoal/85">
          <div className="inline-flex items-center gap-2 font-display text-xs font-bold uppercase tracking-[0.08em] text-fd-charcoal dark:text-fd-cream">
            <Award className="h-4 w-4 text-fd-vermilion" />
            <span>Required Standing Targets</span>
          </div>
          <span className="font-mono text-[10px] uppercase tracking-[0.06em] text-slate-500 dark:text-fd-khaki">
            Adjust your current ranks live as you grind
          </span>
        </div>

        <div className="grid gap-3 p-4 sm:grid-cols-2">
          {plan.goals.map((g) => {
            const fac = factionsById.get(g.factionId);
            const scope = fac?.scopes.find((s) => s.id === g.scopeId);
            const liveRank = getUserRankForScope(fac, scope, userRanks);
            const pct =
              g.targetMinRep > 0
                ? Math.min(100, Math.max(0, Math.round((g.currentMinRep / g.targetMinRep) * 100)))
                : g.met
                  ? 100
                  : 0;

            return (
              <div
                key={g.scopeKey}
                className={`rounded-[5px] border p-3.5 ${
                  g.met
                    ? 'border-emerald-600/35 bg-emerald-600/8 dark:border-emerald-500/35 dark:bg-emerald-500/10'
                    : 'border-slate-200 bg-fd-cream-subtle/50 dark:border-fd-steel dark:bg-fd-charcoal/70'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="truncate font-display text-sm font-bold text-fd-charcoal dark:text-fd-cream">
                      {g.factionName}
                    </div>
                    <div className="font-mono text-[10px] uppercase tracking-[0.05em] text-slate-500 dark:text-fd-khaki">
                      {g.scopeName}
                    </div>
                  </div>

                  {fac && scope && liveRank && !previewFromDefault && (
                    <div className="flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        disabled={liveRank.rankIndex <= 0}
                        onClick={() => stepScopeRank(fac, scope, -1)}
                        className="rounded border border-slate-300 bg-fd-cream-card p-1 text-slate-600 hover:border-fd-vermilion disabled:opacity-30 dark:border-fd-steel dark:bg-fd-carbon dark:text-fd-cream cursor-pointer"
                        title={`Decrease ${g.factionName} rank`}
                      >
                        <Minus className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        disabled={liveRank.rankIndex >= scope.ranks.length - 1}
                        onClick={() => stepScopeRank(fac, scope, 1)}
                        className="rounded border border-slate-300 bg-fd-cream-card p-1 text-slate-600 hover:border-emerald-500 disabled:opacity-30 dark:border-fd-steel dark:bg-fd-carbon dark:text-fd-cream cursor-pointer"
                        title={`Increase ${g.factionName} rank`}
                      >
                        <Plus className="h-3 w-3" />
                      </button>
                    </div>
                  )}
                </div>

                <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-1.5 font-display font-bold uppercase">
                    <span
                      className={
                        g.met
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : 'text-fd-vermilion dark:text-red-400'
                      }
                    >
                      {g.currentRankName}
                    </span>
                    <ArrowRight className="h-3 w-3 text-slate-400" />
                    <span className="text-fd-charcoal dark:text-fd-cream">{g.targetRankName}+</span>
                  </div>

                  {g.met ? (
                    <span className="inline-flex items-center gap-1 font-mono text-[11px] font-bold text-emerald-700 dark:text-emerald-400">
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      Met
                    </span>
                  ) : (
                    <span className="font-mono text-[11px] font-bold tabular-nums text-amber-800 dark:text-amber-300">
                      +{g.repRemaining.toLocaleString()} XP needed
                    </span>
                  )}
                </div>

                {/* Progress bar */}
                <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-fd-steel">
                  <div
                    className={`h-full transition-all ${
                      g.met ? 'bg-emerald-600 dark:bg-emerald-400' : 'bg-fd-vermilion'
                    }`}
                    style={{ width: `${pct}%` }}
                  />
                </div>
                <div className="mt-1 flex items-center justify-between font-mono text-[10px] text-slate-500 dark:text-fd-khaki">
                  <span>{g.currentMinRep.toLocaleString()} XP</span>
                  <span>Target: {g.targetMinRep.toLocaleString()} XP</span>
                </div>

                {g.unachievableReason && (
                  <p className="mt-2 text-[11px] text-fd-vermilion dark:text-red-300">
                    {g.unachievableReason}
                  </p>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* Planner Controls & Results (shown whenever there's a grind to plan) */}
      {!plan.alreadyEligible && (
        <>
          {/* Tactical Filter & Strategy Controls */}
          <section className="overflow-hidden rounded-[6px] border border-slate-200 bg-fd-cream-card dark:border-fd-steel dark:bg-fd-carbon">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-fd-cream-subtle/70 px-4 py-3 dark:border-fd-steel dark:bg-fd-charcoal/85">
              <div className="inline-flex items-center gap-2 font-display text-xs font-bold uppercase tracking-[0.08em] text-fd-charcoal dark:text-fd-cream">
                <Route className="h-4 w-4 text-fd-vermilion" />
                <span>Rep Grind Planner</span>
              </div>

              {/* Priority Toggle */}
              <div className="inline-flex rounded-[4px] border border-slate-300 bg-fd-cream-card p-0.5 dark:border-fd-steel dark:bg-fd-carbon">
                <button
                  type="button"
                  onClick={() => setStrategy('fastest')}
                  className={`inline-flex items-center gap-1 rounded-[3px] px-2.5 py-1 font-display text-[11px] font-bold uppercase tracking-[0.04em] transition cursor-pointer ${
                    strategy === 'fastest'
                      ? 'bg-fd-vermilion text-fd-cream'
                      : 'text-slate-600 hover:text-fd-charcoal dark:text-fd-khaki dark:hover:text-fd-cream'
                  }`}
                >
                  <Zap className="h-3 w-3" />
                  Fastest (REP/hr)
                </button>
                <button
                  type="button"
                  onClick={() => setStrategy('fewest_runs')}
                  className={`inline-flex items-center gap-1 rounded-[3px] px-2.5 py-1 font-display text-[11px] font-bold uppercase tracking-[0.04em] transition cursor-pointer ${
                    strategy === 'fewest_runs'
                      ? 'bg-fd-vermilion text-fd-cream'
                      : 'text-slate-600 hover:text-fd-charcoal dark:text-fd-khaki dark:hover:text-fd-cream'
                  }`}
                >
                  <Layers className="h-3 w-3" />
                  Fewest Runs
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3 p-4">
              {/* Hub / Location Select */}
              <label className="flex min-w-[200px] flex-1 flex-col gap-1">
                <span className="font-mono text-[10px] font-bold uppercase tracking-[0.07em] text-slate-500 dark:text-fd-khaki">
                  Grind Location
                </span>
                <select
                  value={hubId}
                  onChange={(e) => setHubId(e.target.value as RepPlannerHubId)}
                  className="rounded-[4px] border border-slate-200 bg-fd-cream-subtle/60 px-3 py-1.5 font-display text-xs font-semibold uppercase tracking-[0.03em] text-fd-charcoal focus:border-fd-vermilion focus:outline-none dark:border-fd-steel dark:bg-fd-charcoal dark:text-fd-cream cursor-pointer"
                >
                  <option value="best_single">Best Single Location (Auto)</option>
                  {plan.availableHubs.map((h) => (
                    <option key={h.id} value={h.id}>
                      {h.label}{' '}
                      {h.canComplete
                        ? `(${h.totalRuns} runs · ~${formatMinutesShort(h.totalMinutes)})`
                        : '(partial)'}
                    </option>
                  ))}
                  <option value="all">All Locations Combined</option>
                </select>
              </label>

              {/* Max Ship Cargo Select */}
              <label className="flex min-w-[175px] flex-col gap-1">
                <span className="font-mono text-[10px] font-bold uppercase tracking-[0.07em] text-slate-500 dark:text-fd-khaki">
                  Ship Cargo Limit
                </span>
                <select
                  value={cargoCap}
                  onChange={(e) => setCargoCap(e.target.value as RepPlannerCargoCap)}
                  className="rounded-[4px] border border-slate-200 bg-fd-cream-subtle/60 px-3 py-1.5 font-display text-xs font-semibold uppercase tracking-[0.03em] text-fd-charcoal focus:border-fd-vermilion focus:outline-none dark:border-fd-steel dark:bg-fd-charcoal dark:text-fd-cream cursor-pointer"
                >
                  <option value="any">Any Cargo Capacity</option>
                  <option value="medium">Medium Ship (≤ 250 SCU)</option>
                  <option value="small">Small Ship (≤ 100 SCU)</option>
                  <option value="none">No Bulk Hauling (≤ 12 SCU)</option>
                </select>
              </label>

              {/* Crew Size */}
              <div className="flex flex-col gap-1">
                <span className="inline-flex items-center gap-1 font-mono text-[10px] font-bold uppercase tracking-[0.07em] text-slate-500 dark:text-fd-khaki">
                  <Users className="h-3 w-3" />
                  Crew Split
                </span>
                <div className="inline-flex rounded-[4px] border border-slate-200 bg-fd-cream-subtle/60 p-0.5 dark:border-fd-steel dark:bg-fd-charcoal">
                  {[1, 2, 3, 4].map((n) => (
                    <button
                      key={n}
                      type="button"
                      onClick={() => onSetCrewSize(n)}
                      className={`rounded-[3px] px-2.5 py-1 font-display text-[11px] font-bold uppercase transition cursor-pointer ${
                        crewSize === n
                          ? 'bg-fd-olive text-fd-cream dark:bg-fd-olive-soft'
                          : 'text-slate-600 hover:text-fd-charcoal dark:text-fd-khaki dark:hover:text-fd-cream'
                      }`}
                    >
                      {n === 1 ? 'Solo' : `${n}P`}
                    </button>
                  ))}
                </div>
              </div>

              {/* Lawful Only Toggle */}
              <div className="flex flex-col gap-1">
                <span className="font-mono text-[10px] font-bold uppercase tracking-[0.07em] text-slate-500 dark:text-fd-khaki">
                  Alignment
                </span>
                <button
                  type="button"
                  onClick={() => setLawfulOnly((v) => !v)}
                  className={`inline-flex items-center gap-1.5 rounded-[4px] border px-3 py-1.5 font-display text-xs font-bold uppercase tracking-[0.04em] transition cursor-pointer ${
                    lawfulOnly
                      ? 'border-emerald-600/50 bg-emerald-600/12 text-emerald-700 dark:border-emerald-500/50 dark:bg-emerald-500/15 dark:text-emerald-300'
                      : 'border-slate-200 bg-fd-cream-subtle/60 text-slate-600 hover:border-fd-olive dark:border-fd-steel dark:bg-fd-charcoal dark:text-fd-khaki'
                  }`}
                >
                  <ShieldCheck className="h-3.5 w-3.5" />
                  Lawful Only
                </button>
              </div>
            </div>

            {/* Summary KPI Strip */}
            <div className="grid grid-cols-2 gap-3 border-t border-slate-200 bg-fd-cream-subtle/45 p-4 sm:grid-cols-4 dark:border-fd-steel dark:bg-fd-charcoal/60">
              <div>
                <div className="font-mono text-[10px] font-semibold uppercase tracking-[0.07em] text-slate-500 dark:text-fd-khaki">
                  Base Hub
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-1.5">
                  <span className="inline-flex items-center gap-1 font-display text-sm font-bold text-fd-charcoal dark:text-fd-cream">
                    <MapPin className="h-3.5 w-3.5 text-fd-vermilion" />
                    {plan.resolvedHub.label}
                  </span>
                  {plan.resolvedHub.isSingleLocation && plan.complete && (
                    <span className="rounded-[2px] border border-emerald-600/40 bg-emerald-600/12 px-1.5 py-0.5 font-mono text-[9px] font-bold uppercase text-emerald-700 dark:border-emerald-500/40 dark:bg-emerald-500/15 dark:text-emerald-300">
                      1 Hub
                    </span>
                  )}
                </div>
                {plan.resolvedHub.primaryBoards.length > 0 && (
                  <div className="mt-0.5 truncate font-mono text-[10px] text-slate-500 dark:text-fd-khaki">
                    {plan.resolvedHub.primaryBoards.join(' + ')}
                  </div>
                )}
              </div>

              <div>
                <div className="font-mono text-[10px] font-semibold uppercase tracking-[0.07em] text-slate-500 dark:text-fd-khaki">
                  Total Contracts
                </div>
                <div className="mt-1 font-mono text-lg font-bold tabular-nums text-fd-charcoal dark:text-fd-cream">
                  {plan.totalRuns}{' '}
                  <span className="text-xs font-normal text-slate-500 dark:text-fd-khaki">
                    run{plan.totalRuns === 1 ? '' : 's'}
                  </span>
                </div>
                <div className="font-mono text-[10px] text-slate-500 dark:text-fd-khaki">
                  {plan.stages.length} stage{plan.stages.length === 1 ? '' : 's'}
                </div>
              </div>

              <div>
                <div className="font-mono text-[10px] font-semibold uppercase tracking-[0.07em] text-slate-500 dark:text-fd-khaki">
                  Est. Grind Time
                </div>
                <div className="mt-1 inline-flex items-center gap-1.5 font-mono text-lg font-bold tabular-nums text-fd-charcoal dark:text-fd-cream">
                  <Clock className="h-4 w-4 text-fd-olive dark:text-fd-olive-pale" />
                  <span>
                    {plan.totalMinutes > 0 ? `~${formatMinutesShort(plan.totalMinutes)}` : '—'}
                  </span>
                </div>
                {plan.hasPartialTiming && (
                  <div className="font-mono text-[10px] text-amber-700 dark:text-amber-300">
                    partial estimates
                  </div>
                )}
              </div>

              <div>
                <div className="font-mono text-[10px] font-semibold uppercase tracking-[0.07em] text-slate-500 dark:text-fd-khaki">
                  Est. Earnings
                </div>
                <div className="mt-1 inline-flex items-center gap-1 font-mono text-lg font-bold tabular-nums text-amber-600 dark:text-amber-400">
                  <Coins className="h-4 w-4 shrink-0" />
                  <span>
                    {plan.totalEstimatedUec > 0
                      ? `~${plan.totalEstimatedUec.toLocaleString()}`
                      : '—'}
                  </span>
                </div>
                <div className="font-mono text-[10px] text-slate-500 dark:text-fd-khaki">
                  aUEC {crewSize > 1 ? '/ player' : 'solo'}
                </div>
              </div>
            </div>

            {plan.notes.length > 0 && (
              <div className="space-y-1 border-t border-slate-200 px-4 py-2.5 text-[11px] text-slate-600 dark:border-fd-steel dark:text-fd-khaki">
                {plan.notes.map((note, idx) => (
                  <div key={idx} className="flex items-start gap-1.5">
                    <Compass className="mt-0.5 h-3.5 w-3.5 shrink-0 text-fd-olive dark:text-fd-olive-pale" />
                    <span>{note}</span>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Incomplete Warning */}
          {!plan.complete && (
            <div className="flex items-start gap-2.5 rounded-[5px] border border-amber-500/45 bg-amber-500/10 p-4 text-xs text-amber-900 dark:border-amber-400/40 dark:bg-amber-400/10 dark:text-amber-200">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
              <div>
                <div className="font-display font-bold uppercase tracking-[0.05em]">
                  Partial Path Under Current Filters
                </div>
                <p className="mt-0.5">
                  Still unmet after simulated contracts:{' '}
                  {plan.unmetAfterPlan
                    .map(
                      (u) =>
                        `${u.factionName} ${u.scopeName} (${u.repRemaining.toLocaleString()} XP left)`,
                    )
                    .join(', ')}
                  . Try switching Grind Location to <strong>All Locations Combined</strong> or
                  raising your Ship Cargo Limit.
                </p>
              </div>
            </div>
          )}

          {/* Ordered Stage-by-Stage Grind Cards */}
          {plan.stages.length > 0 ? (
            <div className="space-y-4">
              {plan.stages.map((stage) => {
                const altsOpen = Boolean(expandedAlts[stage.stageNumber]);
                const primaryBonusBps = stage.primary.bonusBlueprintIds
                  .map((id) => blueprintsById.get(id))
                  .filter((bp): bp is BlueprintDefinition => Boolean(bp));

                return (
                  <section
                    key={stage.stageNumber}
                    className="overflow-hidden rounded-[6px] border border-slate-200 border-l-4 border-l-fd-vermilion bg-fd-cream-card shadow-2xs dark:border-fd-steel dark:border-l-fd-vermilion dark:bg-fd-carbon"
                  >
                    {/* Stage Header */}
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-fd-cream-subtle/75 px-4 py-2.5 dark:border-fd-steel dark:bg-fd-charcoal/85">
                      <div className="flex min-w-0 items-center gap-2.5">
                        <span className="inline-flex h-6 min-w-6 items-center justify-center rounded-[3px] bg-fd-vermilion px-1.5 font-mono text-xs font-bold text-fd-cream">
                          {String(stage.stageNumber).padStart(2, '0')}
                        </span>
                        <h3 className="truncate font-display text-sm font-bold uppercase tracking-[0.04em] text-fd-charcoal dark:text-fd-cream">
                          {stage.title}
                        </h3>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] text-slate-600 dark:text-fd-khaki">
                        <span className="font-bold text-fd-charcoal dark:text-fd-cream">
                          {stage.runs}× run{stage.runs === 1 ? '' : 's'}
                        </span>
                        <span>·</span>
                        <span>
                          {stage.hasPartialTiming ? '~' : ''}
                          {formatMinutesShort(stage.estimatedMinutes)}
                        </span>
                        {stage.estimatedUec > 0 && (
                          <>
                            <span>·</span>
                            <span className="text-amber-700 dark:text-amber-300">
                              ~{stage.estimatedUec.toLocaleString()} aUEC
                            </span>
                          </>
                        )}
                      </div>
                    </div>

                    {/* Primary Contract Body */}
                    <div className="p-4">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="rounded-[3px] border border-fd-vermilion/45 bg-fd-vermilion/12 px-2 py-0.5 font-mono text-xs font-bold text-fd-vermilion dark:text-red-300">
                              Run {stage.runs}×
                            </span>
                            <span className="rounded-[2px] border border-slate-200 bg-fd-cream-subtle px-1.5 py-0.5 font-display text-[10px] font-bold uppercase tracking-[0.06em] text-slate-600 dark:border-fd-steel dark:bg-fd-steel dark:text-fd-cream">
                              {stage.primary.mission.missionType}
                            </span>
                            {stage.primary.mission.factionName && (
                              <span className="font-display text-[11px] font-bold uppercase tracking-[0.05em] text-fd-olive dark:text-fd-olive-pale">
                                {stage.primary.mission.factionName}
                              </span>
                            )}
                            {stage.primary.variantCount > 1 && (
                              <span className="rounded-[2px] border border-slate-200 bg-fd-cream-subtle/80 px-1.5 py-0.5 font-mono text-[10px] text-slate-600 dark:border-fd-steel dark:bg-fd-charcoal dark:text-fd-khaki">
                                {stage.primary.variantCount} board variants
                              </span>
                            )}
                            {stage.primary.onceOnly && (
                              <span className="rounded-[2px] border border-amber-500/45 bg-amber-500/15 px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase text-amber-800 dark:text-amber-300">
                                One-Time Cert
                              </span>
                            )}
                            {!stage.primary.mission.lawful && (
                              <span className="rounded-[2px] bg-fd-vermilion/15 px-1.5 py-0.5 font-display text-[10px] font-bold uppercase text-fd-vermilion">
                                Unlawful
                              </span>
                            )}
                          </div>

                          <div className="mt-1.5">{renderMissionLink(stage.primary)}</div>

                          {/* Where to Accept + Cargo Info */}
                          <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-slate-600 dark:text-fd-khaki">
                            <span className="inline-flex items-center gap-1 font-medium text-fd-charcoal dark:text-fd-cream">
                              <Terminal className="h-3.5 w-3.5 text-fd-olive dark:text-fd-olive-pale" />
                              {stage.primary.channelLabel}
                              {stage.primary.reach ? ` (${stage.primary.reach})` : ''}
                            </span>
                            <span className="inline-flex items-center gap-1 font-mono text-[11px]">
                              <MapPin className="h-3 w-3 text-fd-vermilion" />
                              {stage.primary.systemsLabel}
                            </span>
                            {stage.primary.haulingScu != null && (
                              <span className="inline-flex items-center gap-1 rounded-[2px] border border-amber-500/35 bg-amber-500/10 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-amber-800 dark:text-amber-300">
                                <Box className="h-3 w-3" />
                                {stage.primary.haulingScu} SCU
                                {stage.primary.maxBoxScu
                                  ? ` · ${stage.primary.maxBoxScu} SCU boxes`
                                  : ''}
                              </span>
                            )}
                          </div>
                        </div>

                        {/* Per-run rate telemetry */}
                        <div className="flex shrink-0 flex-wrap items-center gap-2">
                          {stage.primary.goalRepPerHour != null && (
                            <div className="rounded-[4px] border border-emerald-600/40 bg-emerald-600/12 px-2.5 py-1 text-right dark:border-emerald-500/40 dark:bg-emerald-500/15">
                              <div className="font-mono text-xs font-bold tabular-nums text-emerald-700 dark:text-emerald-300">
                                ~{stage.primary.goalRepPerHour.toLocaleString()} XP/hr
                              </div>
                              <div className="font-mono text-[10px] text-emerald-800/80 dark:text-emerald-300/80">
                                ~{formatMinutesShort(stage.primary.estimatedMinutes)} / run
                              </div>
                            </div>
                          )}
                        </div>
                      </div>

                      {/* Bonus Blueprint Drops on Grind Mission */}
                      {primaryBonusBps.length > 0 && (
                        <div className="mt-2.5 flex flex-wrap items-center gap-1.5 text-[11px]">
                          <span className="inline-flex items-center gap-1 font-display font-bold uppercase tracking-[0.05em] text-emerald-700 dark:text-emerald-400">
                            <Sparkles className="h-3 w-3" />
                            Bonus Blueprint:
                          </span>
                          {primaryBonusBps.map((bp) => {
                            const owned = Boolean(ownedBlueprints[bp.id]);
                            return (
                              <span
                                key={bp.id}
                                className={`rounded-[2px] border px-1.5 py-0.5 font-mono text-[10px] ${
                                  owned
                                    ? 'border-slate-200 bg-fd-cream-subtle text-slate-500 dark:border-fd-steel dark:bg-fd-charcoal dark:text-fd-khaki'
                                    : 'border-emerald-600/40 bg-emerald-600/12 font-semibold text-emerald-800 dark:border-emerald-500/40 dark:bg-emerald-500/15 dark:text-emerald-300'
                                }`}
                              >
                                {bp.name}
                                {owned ? ' (owned)' : ''}
                              </span>
                            );
                          })}
                        </div>
                      )}

                      {/* Stage Rep Progress Breakdown */}
                      <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-slate-200/80 pt-3 dark:border-fd-steel/80">
                        {stage.repGains.map((rg) => (
                          <div
                            key={rg.scopeKey}
                            className={`rounded-[3px] border px-2.5 py-1 font-mono text-[11px] ${
                              rg.isGoalTrack
                                ? 'border-emerald-600/35 bg-emerald-600/10 text-emerald-800 dark:border-emerald-500/35 dark:bg-emerald-500/12 dark:text-emerald-300'
                                : 'border-slate-200 bg-fd-cream-subtle/60 text-slate-600 dark:border-fd-steel dark:bg-fd-charcoal dark:text-fd-khaki'
                            }`}
                          >
                            <span className="font-bold">+{rg.gained.toLocaleString()}</span>{' '}
                            {rg.factionName} ({rg.scopeName})
                            {rg.targetRep != null ? (
                              <span className="opacity-80">
                                {' '}
                                → {rg.endRep.toLocaleString()}/{rg.targetRep.toLocaleString()}
                              </span>
                            ) : (
                              <span className="opacity-75"> → {rg.endRep.toLocaleString()}</span>
                            )}
                          </div>
                        ))}
                      </div>

                      {/* Milestones Unlocked at End of Stage */}
                      {stage.milestones.length > 0 && (
                        <div className="mt-2.5 flex flex-wrap items-center gap-2">
                          {stage.milestones.map((ms, mIdx) => (
                            <span
                              key={`${ms.factionId}-${ms.scopeName}-${mIdx}`}
                              className={`inline-flex items-center gap-1 rounded-[3px] border px-2 py-0.5 font-display text-[10px] font-bold uppercase tracking-[0.05em] ${
                                ms.isGoalCompleted
                                  ? 'border-emerald-600/50 bg-emerald-600/18 text-emerald-800 dark:border-emerald-500/50 dark:bg-emerald-500/20 dark:text-emerald-300'
                                  : 'border-fd-olive/45 bg-fd-olive/12 text-fd-olive dark:border-fd-olive-pale/40 dark:bg-fd-olive/30 dark:text-fd-cream'
                              }`}
                            >
                              <CheckCircle2 className="h-3 w-3" />
                              {ms.isGoalCompleted ? 'Goal Met: ' : 'Unlocks: '}
                              {ms.factionName} {ms.toRankName}
                            </span>
                          ))}
                        </div>
                      )}

                      {/* Stackable Alternatives for this Stage */}
                      {stage.alternatives.length > 0 && (
                        <div className="mt-3 border-t border-slate-200/70 pt-2.5 dark:border-fd-steel/70">
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedAlts((prev) => ({
                                ...prev,
                                [stage.stageNumber]: !prev[stage.stageNumber],
                              }))
                            }
                            className="inline-flex items-center gap-1.5 font-display text-[11px] font-bold uppercase tracking-[0.06em] text-slate-500 transition hover:text-fd-charcoal dark:text-fd-khaki dark:hover:text-fd-cream cursor-pointer"
                          >
                            {altsOpen ? (
                              <ChevronDown className="h-3.5 w-3.5" />
                            ) : (
                              <ChevronRight className="h-3.5 w-3.5" />
                            )}
                            <span>
                              Also Stackable at This Rank ({stage.alternatives.length} contract
                              {stage.alternatives.length === 1 ? '' : 's'})
                            </span>
                          </button>

                          {altsOpen && (
                            <div className="mt-2 grid gap-2 sm:grid-cols-2">
                              {stage.alternatives.map((alt) => (
                                <div
                                  key={alt.canonicalKey}
                                  className="flex flex-col justify-between gap-1.5 rounded-[4px] border border-slate-200/90 bg-fd-cream-subtle/50 px-3 py-2 dark:border-fd-steel dark:bg-fd-charcoal/70"
                                >
                                  <div>
                                    <div className="flex items-center justify-between gap-2">
                                      <span className="truncate font-mono text-[10px] font-semibold uppercase text-slate-500 dark:text-fd-khaki">
                                        {alt.mission.factionName || alt.mission.missionType}
                                        {alt.variantCount > 1 ? ` · ${alt.variantCount}v` : ''}
                                      </span>
                                      <span className="shrink-0 font-mono text-[10px] font-bold text-emerald-700 dark:text-emerald-400">
                                        +{alt.goalRepPerRun} XP
                                        {alt.goalRepPerHour
                                          ? ` (${alt.goalRepPerHour.toLocaleString()}/hr)`
                                          : ''}
                                      </span>
                                    </div>
                                    <div className="mt-0.5">{renderMissionLink(alt, true)}</div>
                                  </div>

                                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-[10px] text-slate-500 dark:text-fd-khaki">
                                    <span>{alt.channelLabel}</span>
                                    {alt.reach && <span>· {alt.reach}</span>}
                                    {alt.estimatedMinutes && (
                                      <span>· ~{formatMinutesShort(alt.estimatedMinutes)}</span>
                                    )}
                                    {alt.haulingScu != null && (
                                      <span className="text-amber-700 dark:text-amber-300">
                                        · {alt.haulingScu} SCU
                                      </span>
                                    )}
                                  </div>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  </section>
                );
              })}

              {/* Final Unlock Card */}
              {plan.complete && (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-[6px] border border-emerald-600/45 bg-emerald-600/10 px-4 py-3.5 dark:border-emerald-500/45 dark:bg-emerald-500/12">
                  <div className="flex items-center gap-2.5">
                    <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                    <div>
                      <div className="font-display text-xs font-bold uppercase tracking-[0.07em] text-emerald-800 dark:text-emerald-300">
                        Contract Unlocked
                      </div>
                      <div className="text-xs font-semibold text-fd-charcoal dark:text-fd-cream">
                        {mission.title}
                        {mission.hauling?.minScu
                          ? ` — bring ${mission.hauling.minScu} SCU capacity${
                              mission.hauling.maxBoxScu
                                ? ` (${mission.hauling.maxBoxScu} SCU boxes)`
                                : ''
                            }`
                          : ''}
                      </div>
                    </div>
                  </div>
                  <span className="rounded-[3px] border border-emerald-600/40 bg-fd-cream-card px-2.5 py-1 font-mono text-[11px] font-bold text-emerald-700 dark:border-emerald-500/40 dark:bg-fd-carbon dark:text-emerald-300">
                    Accept at {mission.acceptAt?.primary || 'mobiGlas'}
                  </span>
                </div>
              )}
            </div>
          ) : (
            <div className="rounded-[6px] border border-slate-200 bg-fd-cream-card p-8 text-center text-xs text-slate-500 dark:border-fd-steel dark:bg-fd-carbon dark:text-fd-khaki">
              <AlertTriangle className="mx-auto mb-2 h-5 w-5 opacity-50" />
              No eligible grinding contracts matched the selected location/cargo filters. Try
              broadening your filters above.
            </div>
          )}
        </>
      )}
    </div>
  );
}
