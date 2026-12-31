import {
  ArrowUpRight,
  Award,
  BookOpen,
  Briefcase,
  ChevronDown,
  ChevronRight,
  MapPin,
  Minus,
  Plus,
  RotateCcw,
  Search,
  Shield,
  Skull,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import {
  evaluateMissionEligibility,
  getUserRankForScope,
  makeScopeKey,
} from '../services/progression';
import {
  loadReputationViewPrefs,
  saveReputationViewPrefs,
  type ReputationFilterMode as FactionFilterMode,
  type ReputationSortMode as FactionSortMode,
} from '../services/storage';
import type {
  BlueprintDefinition,
  FactionDefinition,
  MissionDefinition,
  ReputationScopeDefinition,
} from '../types';

interface ReputationViewProps {
  factions: FactionDefinition[];
  missions: MissionDefinition[];
  blueprints: BlueprintDefinition[];
  factionSlugById: Map<string, string>;
  factionsBySlug: Map<string, FactionDefinition>;
  selectedFactionSlug?: string;
  userRanks: Record<string, string>;
  onSelectFactionSlug: (slug: string, replace?: boolean) => void;
  onSetRank: (factionId: string, scopeId: string, rankId: string) => void;
  onResetAllRanks: () => void;
  onOpenFactionMissions: (factionId: string) => void;
  onOpenFactionBlueprints: (factionId: string) => void;
}

interface ScopeMissionStat {
  total: number;
  eligible: number;
  repRewards: number;
}

interface FactionStatSummary {
  totalMissions: number;
  eligibleMissions: number;
  totalBlueprints: number;
  eligibleBlueprints: number;
  scopeStats: Map<string, ScopeMissionStat>;
}

function cleanMetaValue(value?: string): string | undefined {
  if (!value) return undefined;
  const trimmed = value.trim();
  if (!trimmed || /^(n\/a|tbd|none|unknown)$/i.test(trimmed)) return undefined;
  return trimmed;
}

function formatScopeLabel(name: string): string {
  if (!name.includes('_') && !/[a-z][A-Z]/.test(name)) return name;
  return name
    .replace(/_/g, ' · ')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/\s+/g, ' ')
    .trim();
}

function isScopeModified(
  faction: FactionDefinition,
  scope: ReputationScopeDefinition,
  userRanks: Record<string, string>,
): boolean {
  const savedRankId = userRanks[makeScopeKey(faction.id, scope.id)];
  if (!savedRankId) return false;
  const defaultRank = scope.ranks[scope.defaultRankIndex] || scope.ranks[0];
  return defaultRank ? savedRankId !== defaultRank.id : true;
}

function partitionScopes(
  faction: FactionDefinition,
  st: FactionStatSummary | undefined,
  userRanks: Record<string, string>,
): {
  primaryScope: ReputationScopeDefinition | undefined;
  activeScopes: ReputationScopeDefinition[];
  secondaryScopes: ReputationScopeDefinition[];
} {
  if (faction.scopes.length === 0) {
    return { primaryScope: undefined, activeScopes: [], secondaryScopes: [] };
  }

  const scored = faction.scopes.map((scope, idx) => {
    const ss = st?.scopeStats.get(scope.id);
    const reqCount = ss?.total ?? 0;
    const repCount = ss?.repRewards ?? 0;
    const modified = isScopeModified(faction, scope, userRanks);
    const isStanding = scope.scopeKey === 'FactionReputation' || scope.name === 'Standing';
    return { scope, idx, reqCount, repCount, modified, isStanding };
  });

  scored.sort((a, b) => {
    if (a.reqCount !== b.reqCount) return b.reqCount - a.reqCount;
    if (a.repCount !== b.repCount) return b.repCount - a.repCount;
    if (a.modified !== b.modified) return a.modified ? -1 : 1;
    if (a.isStanding !== b.isStanding) return a.isStanding ? -1 : 1;
    return a.idx - b.idx;
  });

  const active = scored.filter((s) => s.reqCount > 0 || s.repCount > 0 || s.modified);
  const activeScopes = active.length > 0 ? active.map((s) => s.scope) : [scored[0].scope];
  const activeIds = new Set(activeScopes.map((s) => s.id));
  const secondaryScopes = scored.filter((s) => !activeIds.has(s.scope.id)).map((s) => s.scope);

  return {
    primaryScope: activeScopes[0],
    activeScopes,
    secondaryScopes,
  };
}

interface ScopeLadderEditorProps {
  faction: FactionDefinition;
  scope: ReputationScopeDefinition;
  userRanks: Record<string, string>;
  scopeStat?: ScopeMissionStat;
  onSetRank: (factionId: string, scopeId: string, rankId: string) => void;
  compact?: boolean;
}

function ScopeLadderEditor({
  faction,
  scope,
  userRanks,
  scopeStat,
  onSetRank,
  compact = false,
}: ScopeLadderEditorProps) {
  const current = getUserRankForScope(faction, scope, userRanks);
  if (!current) return null;

  const defaultRank = scope.ranks[scope.defaultRankIndex] || scope.ranks[0];
  const modified = isScopeModified(faction, scope, userRanks);
  const isMin = current.rankIndex <= 0;
  const isTop = current.rankIndex >= scope.ranks.length - 1;
  const nextRank = scope.ranks[current.rankIndex + 1];

  const stepRank = (delta: -1 | 1) => {
    const nextIdx = Math.max(0, Math.min(scope.ranks.length - 1, current.rankIndex + delta));
    const target = scope.ranks[nextIdx];
    if (target) onSetRank(faction.id, scope.id, target.id);
  };

  return (
    <div className={compact ? 'py-3 first:pt-0 last:pb-0' : 'py-4 first:pt-0 last:pb-0'}>
      {/* Track Header */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <span className="font-display text-[11px] font-bold uppercase tracking-[0.09em] text-slate-600 dark:text-fd-khaki">
            {formatScopeLabel(scope.name)}
          </span>
          {scopeStat && scopeStat.total > 0 ? (
            <span className="rounded-[2px] bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] text-slate-600 dark:bg-fd-steel/80 dark:text-fd-khaki">
              {scopeStat.eligible}/{scopeStat.total} open
            </span>
          ) : scopeStat && scopeStat.repRewards > 0 ? (
            <span className="rounded-[2px] bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] text-slate-500 dark:bg-fd-steel/60 dark:text-fd-khaki">
              rep reward track
            </span>
          ) : null}
        </div>

        {modified && defaultRank && (
          <button
            type="button"
            onClick={() => onSetRank(faction.id, scope.id, defaultRank.id)}
            className="inline-flex items-center gap-1 font-display text-[10px] font-semibold uppercase tracking-[0.06em] text-slate-500 transition hover:text-fd-vermilion dark:text-fd-khaki dark:hover:text-fd-cream cursor-pointer"
            title={`Reset to default (${defaultRank.name})`}
          >
            <RotateCcw className="h-2.5 w-2.5" />
            Default
          </button>
        )}
      </div>

      {/* Current Rank Readout + Stepper */}
      <div className="mt-2 flex items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-baseline gap-2">
            <span
              className={`font-display text-base font-bold uppercase tracking-[0.03em] ${
                modified
                  ? 'text-emerald-700 dark:text-emerald-400'
                  : 'text-fd-charcoal dark:text-fd-cream'
              }`}
            >
              {current.name}
            </span>
            <span className="font-mono text-[11px] text-slate-500 dark:text-fd-khaki">
              Tier {current.rankIndex + 1}/{scope.ranks.length}
            </span>
          </div>
          <div className="mt-0.5 font-mono text-[11px] text-slate-500 dark:text-fd-khaki">
            {isTop
              ? `Max standing · ${current.minReputation.toLocaleString()} REP`
              : `Next: ${nextRank.name} (${nextRank.minReputation.toLocaleString()} REP)`}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            disabled={isMin}
            onClick={() => stepRank(-1)}
            className="flex h-8 w-8 items-center justify-center rounded-[4px] border border-slate-300 bg-fd-cream-subtle/60 text-fd-charcoal transition hover:border-fd-vermilion hover:text-fd-vermilion disabled:opacity-30 dark:border-fd-steel dark:bg-fd-charcoal dark:text-fd-cream dark:hover:border-fd-vermilion cursor-pointer"
            aria-label={`Decrease ${faction.name} ${scope.name} rank`}
          >
            <Minus className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            disabled={isTop}
            onClick={() => stepRank(1)}
            className="flex h-8 w-8 items-center justify-center rounded-[4px] border border-slate-300 bg-fd-cream-subtle/60 text-fd-charcoal transition hover:border-emerald-600 hover:text-emerald-600 disabled:opacity-30 dark:border-fd-steel dark:bg-fd-charcoal dark:text-fd-cream dark:hover:border-emerald-500 cursor-pointer"
            aria-label={`Increase ${faction.name} ${scope.name} rank`}
          >
            <Plus className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Interactive Segmented Progress Bar */}
      <div className="mt-3 flex gap-1" role="group" aria-label={`${scope.name} rank progress`}>
        {scope.ranks.map((rank) => {
          const isReached = rank.rankIndex <= current.rankIndex;
          const isCurrent = rank.id === current.id;
          return (
            <button
              key={rank.id}
              type="button"
              onClick={() => onSetRank(faction.id, scope.id, rank.id)}
              title={`${rank.name} (${rank.minReputation.toLocaleString()} REP)`}
              className={`h-2 flex-1 rounded-[2px] transition cursor-pointer ${
                isCurrent
                  ? modified
                    ? 'bg-emerald-600 dark:bg-emerald-400'
                    : 'bg-fd-vermilion'
                  : isReached
                    ? modified
                      ? 'bg-emerald-600/45 hover:bg-emerald-600/70 dark:bg-emerald-500/45'
                      : 'bg-fd-olive/60 hover:bg-fd-olive dark:bg-fd-olive-light/55'
                    : 'bg-slate-200 hover:bg-slate-300 dark:bg-fd-steel dark:hover:bg-fd-khaki/40'
              }`}
              aria-label={`Set ${scope.name} to ${rank.name}`}
            />
          );
        })}
      </div>

      {/* Direct Clickable Rank Pills */}
      <div className="mt-2.5 grid grid-cols-2 gap-1.5">
        {scope.ranks.map((rank) => {
          const isCurrent = rank.id === current.id;
          const isReached = rank.rankIndex < current.rankIndex;
          return (
            <button
              key={rank.id}
              type="button"
              onClick={() => onSetRank(faction.id, scope.id, rank.id)}
              className={`flex items-center justify-between gap-2 rounded-[4px] border px-2.5 py-1.5 text-left transition cursor-pointer ${
                isCurrent
                  ? modified
                    ? 'border-emerald-600/60 bg-emerald-600/12 text-emerald-800 dark:border-emerald-500/60 dark:bg-emerald-500/15 dark:text-emerald-300'
                    : 'border-fd-vermilion/60 bg-fd-vermilion/10 text-fd-charcoal dark:border-fd-vermilion/70 dark:bg-fd-vermilion/15 dark:text-fd-cream'
                  : isReached
                    ? 'border-slate-200/90 bg-fd-cream-subtle/40 text-slate-700 hover:border-slate-300 dark:border-fd-steel/70 dark:bg-fd-charcoal/50 dark:text-fd-cream/80 dark:hover:border-fd-khaki/40'
                    : 'border-transparent bg-transparent text-slate-500 hover:border-slate-200 hover:bg-fd-cream-subtle/40 hover:text-fd-charcoal dark:text-fd-khaki dark:hover:border-fd-steel dark:hover:bg-fd-charcoal/40 dark:hover:text-fd-cream'
              }`}
            >
              <span className="truncate font-display text-[11px] font-semibold uppercase tracking-[0.03em]">
                {rank.name}
              </span>
              <span className="shrink-0 font-mono text-[10px] opacity-75">
                {rank.minReputation.toLocaleString()}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

interface FactionDossierContentProps {
  faction: FactionDefinition;
  stat: FactionStatSummary | undefined;
  userRanks: Record<string, string>;
  onSetRank: (factionId: string, scopeId: string, rankId: string) => void;
  onOpenFactionMissions: (factionId: string) => void;
  onOpenFactionBlueprints: (factionId: string) => void;
  showSecondary: boolean;
  onToggleSecondary: () => void;
  showFullDescription: boolean;
  onToggleDescription: () => void;
  embedded?: boolean;
}

function FactionDossierContent({
  faction,
  stat,
  userRanks,
  onSetRank,
  onOpenFactionMissions,
  onOpenFactionBlueprints,
  showSecondary,
  onToggleSecondary,
  showFullDescription,
  onToggleDescription,
  embedded = false,
}: FactionDossierContentProps) {
  const { activeScopes, secondaryScopes } = useMemo(
    () => partitionScopes(faction, stat, userRanks),
    [faction, stat, userRanks],
  );

  const focus = cleanMetaValue(faction.focus);
  const area = cleanMetaValue(faction.area);
  const hq = cleanMetaValue(faction.headquarters);
  const founded = cleanMetaValue(faction.founded);
  const description = cleanMetaValue(faction.description);

  const totalMissions = stat?.totalMissions ?? 0;
  const eligibleMissions = stat?.eligibleMissions ?? 0;
  const totalBlueprints = stat?.totalBlueprints ?? 0;
  const eligibleBlueprints = stat?.eligibleBlueprints ?? 0;

  return (
    <div className={embedded ? 'space-y-4' : 'space-y-5'}>
      {/* Identity Header (shown in side pane; mobile embedded already sits under the row) */}
      {!embedded && (
        <div>
          <div className="flex flex-wrap items-center gap-2">
            {faction.lawful === true && (
              <span className="inline-flex items-center gap-1 rounded-[2px] border border-emerald-600/35 bg-emerald-600/10 px-1.5 py-0.5 font-display text-[10px] font-bold uppercase tracking-[0.06em] text-emerald-700 dark:text-emerald-400">
                <Shield className="h-3 w-3" />
                Lawful
              </span>
            )}
            {faction.lawful === false && (
              <span className="inline-flex items-center gap-1 rounded-[2px] border border-fd-vermilion/40 bg-fd-vermilion/10 px-1.5 py-0.5 font-display text-[10px] font-bold uppercase tracking-[0.06em] text-fd-vermilion">
                <Skull className="h-3 w-3" />
                Unlawful
              </span>
            )}
            {faction.isGuild && (
              <span className="rounded-[2px] border border-amber-500/40 bg-amber-500/10 px-1.5 py-0.5 font-display text-[10px] font-bold uppercase tracking-[0.06em] text-amber-700 dark:text-amber-300">
                Guild
              </span>
            )}
            {founded && (
              <span className="font-mono text-[10px] text-slate-400 dark:text-fd-khaki">
                EST. {founded}
              </span>
            )}
          </div>

          <h2 className="mt-2 font-display text-xl font-bold uppercase tracking-[0.04em] text-fd-charcoal dark:text-fd-cream">
            {faction.name}
          </h2>

          {(focus || area || hq) && (
            <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500 dark:text-fd-khaki">
              {focus && <span>{focus}</span>}
              {(area || hq) && (
                <span className="inline-flex items-center gap-1">
                  <MapPin className="h-3 w-3 opacity-70" />
                  {hq || area}
                </span>
              )}
            </div>
          )}

          {description && (
            <div className="mt-2.5">
              <p
                className={`text-xs leading-relaxed text-slate-600 dark:text-fd-khaki/90 ${
                  showFullDescription ? '' : 'line-clamp-2'
                }`}
              >
                {description}
              </p>
              {description.length > 140 && (
                <button
                  type="button"
                  onClick={onToggleDescription}
                  className="mt-1 font-display text-[10px] font-semibold uppercase tracking-[0.06em] text-fd-vermilion hover:underline cursor-pointer"
                >
                  {showFullDescription ? 'Show less' : 'Read brief'}
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {/* Action Links */}
      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          disabled={totalMissions === 0}
          onClick={() => onOpenFactionMissions(faction.id)}
          className="group flex items-center justify-between rounded-[4px] border border-slate-200 bg-fd-cream-subtle/60 px-3 py-2 text-left transition hover:border-fd-vermilion disabled:cursor-not-allowed disabled:opacity-45 dark:border-fd-steel dark:bg-fd-charcoal dark:hover:border-fd-vermilion cursor-pointer"
        >
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 font-display text-[10px] font-bold uppercase tracking-[0.08em] text-slate-500 group-hover:text-fd-vermilion dark:text-fd-khaki">
              <Briefcase className="h-3 w-3" />
              Missions
            </div>
            <div className="mt-0.5 font-mono text-sm font-semibold text-fd-charcoal dark:text-fd-cream">
              {totalMissions > 0 ? `${eligibleMissions} / ${totalMissions}` : 'None'}
            </div>
          </div>
          {totalMissions > 0 && (
            <ArrowUpRight className="h-4 w-4 shrink-0 text-slate-400 transition group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-fd-vermilion dark:text-fd-khaki" />
          )}
        </button>

        <button
          type="button"
          disabled={totalBlueprints === 0}
          onClick={() => onOpenFactionBlueprints(faction.id)}
          className="group flex items-center justify-between rounded-[4px] border border-slate-200 bg-fd-cream-subtle/60 px-3 py-2 text-left transition hover:border-emerald-600 disabled:cursor-not-allowed disabled:opacity-45 dark:border-fd-steel dark:bg-fd-charcoal dark:hover:border-emerald-500 cursor-pointer"
        >
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 font-display text-[10px] font-bold uppercase tracking-[0.08em] text-slate-500 group-hover:text-emerald-700 dark:text-fd-khaki dark:group-hover:text-emerald-400">
              <BookOpen className="h-3 w-3" />
              Blueprints
            </div>
            <div className="mt-0.5 font-mono text-sm font-semibold text-emerald-700 dark:text-emerald-400">
              {totalBlueprints > 0 ? `${eligibleBlueprints} / ${totalBlueprints}` : 'None'}
            </div>
          </div>
          {totalBlueprints > 0 && (
            <ArrowUpRight className="h-4 w-4 shrink-0 text-slate-400 transition group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-emerald-600 dark:text-fd-khaki" />
          )}
        </button>
      </div>

      {/* Active Standing Tracks */}
      <div className="divide-y divide-slate-200 border-t border-slate-200 pt-4 dark:divide-fd-steel dark:border-fd-steel">
        {activeScopes.map((scope) => (
          <ScopeLadderEditor
            key={scope.id}
            faction={faction}
            scope={scope}
            userRanks={userRanks}
            scopeStat={stat?.scopeStats.get(scope.id)}
            onSetRank={onSetRank}
            compact={embedded}
          />
        ))}
      </div>

      {/* Secondary / Unused Tracks Disclosure */}
      {secondaryScopes.length > 0 && (
        <div className="border-t border-slate-200 pt-3 dark:border-fd-steel">
          <button
            type="button"
            onClick={onToggleSecondary}
            className="flex w-full items-center justify-between rounded-[4px] px-1 py-1 text-left font-display text-[11px] font-semibold uppercase tracking-[0.07em] text-slate-500 transition hover:text-fd-charcoal dark:text-fd-khaki dark:hover:text-fd-cream cursor-pointer"
          >
            <span className="inline-flex items-center gap-1.5">
              {showSecondary ? (
                <ChevronDown className="h-3.5 w-3.5" />
              ) : (
                <ChevronRight className="h-3.5 w-3.5" />
              )}
              {secondaryScopes.length} Additional{' '}
              {secondaryScopes.length === 1 ? 'Track' : 'Tracks'}
            </span>
            <span className="font-mono text-[10px] font-normal normal-case opacity-75">
              No active contracts
            </span>
          </button>

          {showSecondary && (
            <div className="mt-3 divide-y divide-slate-200 rounded-[4px] border border-slate-200/80 bg-fd-cream-subtle/35 px-3 py-2 dark:divide-fd-steel dark:border-fd-steel/80 dark:bg-fd-charcoal/50">
              {secondaryScopes.map((scope) => (
                <ScopeLadderEditor
                  key={scope.id}
                  faction={faction}
                  scope={scope}
                  userRanks={userRanks}
                  scopeStat={stat?.scopeStats.get(scope.id)}
                  onSetRank={onSetRank}
                  compact
                />
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export function ReputationView({
  factions,
  missions,
  blueprints,
  factionSlugById,
  factionsBySlug,
  selectedFactionSlug,
  userRanks,
  onSelectFactionSlug,
  onSetRank,
  onResetAllRanks,
  onOpenFactionMissions,
  onOpenFactionBlueprints,
}: ReputationViewProps) {
  const [initialPrefs] = useState(() => loadReputationViewPrefs());
  const [search, setSearch] = useState(initialPrefs.search);
  const [filterMode, setFilterMode] = useState<FactionFilterMode>(initialPrefs.filterMode);
  const [sortMode, setSortMode] = useState<FactionSortMode>(initialPrefs.sortMode);
  const [expandedSecondaryByFaction, setExpandedSecondaryByFaction] = useState<
    Record<string, boolean>
  >({});
  const [expandedDescByFaction, setExpandedDescByFaction] = useState<Record<string, boolean>>({});

  const hasActiveFilters =
    Boolean(search.trim()) || filterMode !== 'active' || sortMode !== 'name';

  const handleResetFilters = () => {
    setSearch('');
    setFilterMode('active');
    setSortMode('name');
  };

  const factionsById = useMemo(
    () => new Map(factions.map((f) => [f.id, f])),
    [factions],
  );
  const missionsById = useMemo(
    () => new Map(missions.map((m) => [m.id, m])),
    [missions],
  );

  // Precompute per-faction & global mission / blueprint stats
  const { factionStats, globalTotals } = useMemo(() => {
    const stats = new Map<string, FactionStatSummary>();

    const ensure = (fid: string) => {
      let s = stats.get(fid);
      if (!s) {
        s = {
          totalMissions: 0,
          eligibleMissions: 0,
          totalBlueprints: 0,
          eligibleBlueprints: 0,
          scopeStats: new Map(),
        };
        stats.set(fid, s);
      }
      return s;
    };

    const ensureScope = (fs: FactionStatSummary, scopeId: string) => {
      let sc = fs.scopeStats.get(scopeId);
      if (!sc) {
        sc = { total: 0, eligible: 0, repRewards: 0 };
        fs.scopeStats.set(scopeId, sc);
      }
      return sc;
    };

    let globalEligibleMissions = 0;
    const missionEligibilityMap = new Map<string, boolean>();
    for (const m of missions) {
      const elig = evaluateMissionEligibility(m, factionsById, userRanks).eligible;
      missionEligibilityMap.set(m.id, elig);
      if (elig) globalEligibleMissions++;

      const touchedFactions = new Set<string>();
      if (m.factionId) touchedFactions.add(m.factionId);
      for (const req of m.rankRequirements) {
        touchedFactions.add(req.factionId);
        const fs = ensure(req.factionId);
        const sc = ensureScope(fs, req.scopeId);
        sc.total++;
        if (elig) sc.eligible++;
      }
      for (const rep of m.repRewards) {
        const fs = ensure(rep.factionId);
        const sc = ensureScope(fs, rep.scopeId);
        sc.repRewards++;
      }
      for (const fid of touchedFactions) {
        const fs = ensure(fid);
        fs.totalMissions++;
        if (elig) fs.eligibleMissions++;
      }
    }

    const facBpTotal = new Map<string, Set<string>>();
    const facBpElig = new Map<string, Set<string>>();
    const globalBpWithMissions = new Set<string>();
    const globalBpElig = new Set<string>();

    for (const bp of blueprints) {
      for (const src of bp.missionSources) {
        const m = missionsById.get(src.missionId);
        if (!m) continue;
        globalBpWithMissions.add(bp.id);
        const elig = missionEligibilityMap.get(m.id) ?? false;
        if (elig) globalBpElig.add(bp.id);

        const fids = new Set<string>();
        if (m.factionId) fids.add(m.factionId);
        for (const req of m.rankRequirements) fids.add(req.factionId);
        for (const fid of fids) {
          let ts = facBpTotal.get(fid);
          if (!ts) {
            ts = new Set();
            facBpTotal.set(fid, ts);
          }
          ts.add(bp.id);
          if (elig) {
            let es = facBpElig.get(fid);
            if (!es) {
              es = new Set();
              facBpElig.set(fid, es);
            }
            es.add(bp.id);
          }
        }
      }
    }

    for (const [fid, ts] of facBpTotal) {
      const fs = ensure(fid);
      fs.totalBlueprints = ts.size;
      fs.eligibleBlueprints = facBpElig.get(fid)?.size || 0;
    }

    return {
      factionStats: stats,
      globalTotals: {
        totalMissions: missions.length,
        eligibleMissions: globalEligibleMissions,
        totalBlueprints: globalBpWithMissions.size,
        eligibleBlueprints: globalBpElig.size,
      },
    };
  }, [factionsById, missions, blueprints, missionsById, userRanks]);

  // Count how many scopes are actively modified away from their default rank
  const { modifiedScopeCount, modifiedFactionIds } = useMemo(() => {
    let count = 0;
    const facIds = new Set<string>();
    for (const faction of factions) {
      for (const scope of faction.scopes) {
        if (isScopeModified(faction, scope, userRanks)) {
          count++;
          facIds.add(faction.id);
        }
      }
    }
    return { modifiedScopeCount: count, modifiedFactionIds: facIds };
  }, [factions, userRanks]);

  const filterCounts = useMemo(() => {
    let active = 0;
    let bp = 0;
    let guilds = 0;
    let lawful = 0;
    let unlawful = 0;
    for (const f of factions) {
      const st = factionStats.get(f.id);
      if (st && (st.totalMissions > 0 || st.totalBlueprints > 0)) active++;
      if (st && st.totalBlueprints > 0) bp++;
      if (f.isGuild) guilds++;
      if (f.lawful === true) lawful++;
      if (f.lawful === false) unlawful++;
    }
    return { active, blueprints: bp, guilds, lawful, unlawful, all: factions.length };
  }, [factions, factionStats]);

  const filteredFactions = useMemo(() => {
    const q = search.trim().toLowerCase();
    return factions
      .filter((f) => {
        const st = factionStats.get(f.id);
        if (
          filterMode === 'active' &&
          (!st || (st.totalMissions === 0 && st.totalBlueprints === 0))
        ) {
          return false;
        }
        if (filterMode === 'guilds' && !f.isGuild) return false;
        if (filterMode === 'lawful' && f.lawful !== true) return false;
        if (filterMode === 'unlawful' && f.lawful !== false) return false;
        if (filterMode === 'blueprints' && (!st || st.totalBlueprints === 0)) return false;

        if (!q) return true;
        if (f.name.toLowerCase().includes(q)) return true;
        if (f.focus?.toLowerCase().includes(q)) return true;
        if (f.area?.toLowerCase().includes(q)) return true;
        if (f.headquarters?.toLowerCase().includes(q)) return true;
        return f.scopes.some(
          (sc) =>
            sc.name.toLowerCase().includes(q) ||
            sc.ranks.some((r) => r.name.toLowerCase().includes(q)),
        );
      })
      .sort((a, b) => {
        const sa = factionStats.get(a.id);
        const sb = factionStats.get(b.id);
        if (sortMode === 'missions') {
          const dm = (sb?.totalMissions || 0) - (sa?.totalMissions || 0);
          if (dm !== 0) return dm;
        } else if (sortMode === 'blueprints') {
          const db = (sb?.totalBlueprints || 0) - (sa?.totalBlueprints || 0);
          if (db !== 0) return db;
        } else if (sortMode === 'modified') {
          const ma = modifiedFactionIds.has(a.id) ? 1 : 0;
          const mb = modifiedFactionIds.has(b.id) ? 1 : 0;
          if (ma !== mb) return mb - ma;
        }
        const aHas = (sa?.totalMissions || 0) > 0;
        const bHas = (sb?.totalMissions || 0) > 0;
        if (aHas !== bHas) return aHas ? -1 : 1;
        return a.name.localeCompare(b.name);
      });
  }, [factions, factionStats, search, filterMode, sortMode, modifiedFactionIds]);

  const activeFaction = useMemo(() => {
    if (selectedFactionSlug) {
      const fromRoute = factionsBySlug.get(selectedFactionSlug.toLowerCase());
      if (fromRoute) return fromRoute;
    }
    if (initialPrefs.lastSelectedFactionSlug) {
      const remembered = factionsBySlug.get(initialPrefs.lastSelectedFactionSlug.toLowerCase());
      if (remembered && filteredFactions.some((f) => f.id === remembered.id)) {
        return remembered;
      }
    }
    return filteredFactions[0] || factions[0];
  }, [
    selectedFactionSlug,
    factionsBySlug,
    initialPrefs.lastSelectedFactionSlug,
    filteredFactions,
    factions,
  ]);

  const activeFactionSlug = activeFaction ? factionSlugById.get(activeFaction.id) : undefined;

  // Persist Reputation filters, search, sort & last selected faction
  useEffect(() => {
    saveReputationViewPrefs({
      search,
      filterMode,
      sortMode,
      lastSelectedFactionSlug: activeFactionSlug || initialPrefs.lastSelectedFactionSlug,
    });
  }, [search, filterMode, sortMode, activeFactionSlug, initialPrefs.lastSelectedFactionSlug]);

  // Sync URL to /reputation/<slug> when landing on bare /reputation (replaceState so Back works)
  useEffect(() => {
    if (!activeFactionSlug) return;
    if (!selectedFactionSlug) {
      onSelectFactionSlug(activeFactionSlug, true);
    }
  }, [activeFactionSlug, selectedFactionSlug, onSelectFactionSlug]);

  const selectFaction = (faction: FactionDefinition) => {
    const slug = factionSlugById.get(faction.id);
    if (slug && slug !== selectedFactionSlug) {
      onSelectFactionSlug(slug, false);
    }
  };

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

  const hasAnySavedRanks = Object.keys(userRanks).length > 0;

  return (
    <div className="space-y-5">
      {/* Header + Live Telemetry Strip */}
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 pb-4 dark:border-fd-steel">
        <div>
          <div className="inline-flex items-center gap-2 font-display text-[11px] font-bold uppercase tracking-[0.12em] text-fd-vermilion">
            <Award className="h-3.5 w-3.5" />
            <span>Delphi Standing Tracker</span>
          </div>
          <h1 className="mt-1 font-display text-2xl font-bold uppercase tracking-[0.04em] text-fd-charcoal dark:text-fd-cream sm:text-3xl">
            Faction Reputation
          </h1>
          <p className="mt-1 max-w-2xl text-sm text-slate-600 dark:text-fd-khaki">
            Set your current rank per organization — Missions and Blueprints automatically update to show what&apos;s unlocked.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center divide-x divide-slate-200 rounded-[4px] border border-slate-200 bg-fd-cream-card dark:divide-fd-steel dark:border-fd-steel dark:bg-fd-carbon">
            <div className="px-3 py-1.5">
              <div className="font-display text-[9px] font-bold uppercase tracking-[0.1em] text-slate-500 dark:text-fd-khaki">
                Open Contracts
              </div>
              <div className="font-data text-xs font-semibold text-fd-charcoal dark:text-fd-cream">
                {globalTotals.eligibleMissions.toLocaleString()}
                <span className="font-normal text-slate-400 dark:text-fd-khaki">
                  {' '}
                  / {globalTotals.totalMissions.toLocaleString()}
                </span>
              </div>
            </div>
            <div className="px-3 py-1.5">
              <div className="font-display text-[9px] font-bold uppercase tracking-[0.1em] text-slate-500 dark:text-fd-khaki">
                Unlocked BPs
              </div>
              <div className="font-data text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                {globalTotals.eligibleBlueprints.toLocaleString()}
                <span className="font-normal text-slate-400 dark:text-fd-khaki">
                  {' '}
                  / {globalTotals.totalBlueprints.toLocaleString()}
                </span>
              </div>
            </div>
            <div className="px-3 py-1.5">
              <div className="font-display text-[9px] font-bold uppercase tracking-[0.1em] text-slate-500 dark:text-fd-khaki">
                Modified
              </div>
              <div className="font-data text-xs font-semibold text-fd-charcoal dark:text-fd-cream">
                {modifiedScopeCount}
              </div>
            </div>
          </div>

          {(modifiedScopeCount > 0 || hasAnySavedRanks) && (
            <button
              type="button"
              onClick={onResetAllRanks}
              className="inline-flex items-center gap-1.5 rounded-[4px] border border-slate-300 bg-fd-cream-card px-3 py-2 font-display text-[11px] font-semibold uppercase tracking-[0.06em] text-slate-700 transition hover:border-fd-vermilion hover:text-fd-vermilion dark:border-fd-steel dark:bg-fd-carbon dark:text-fd-khaki dark:hover:border-fd-vermilion dark:hover:text-fd-cream cursor-pointer"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Reset All
            </button>
          )}
        </div>
      </div>

      {/* Unified Filter & Sort Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-[6px] border border-slate-200 bg-fd-cream-card p-3 dark:border-fd-steel dark:bg-fd-carbon">
        <div className="relative min-w-[220px] flex-1 max-w-sm">
          <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400 dark:text-fd-khaki" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search faction, area, or rank title..."
            className="w-full rounded-[4px] border border-slate-200 bg-fd-cream-subtle/60 py-1.5 pr-8 pl-9 text-sm text-fd-charcoal placeholder:text-slate-400 focus:border-fd-vermilion focus:outline-none dark:border-fd-steel dark:bg-fd-charcoal dark:text-fd-cream dark:placeholder:text-fd-khaki"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch('')}
              aria-label="Clear search"
              className="absolute top-1/2 right-2.5 -translate-y-1/2 text-slate-400 hover:text-fd-charcoal dark:text-fd-khaki dark:hover:text-fd-cream cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex flex-wrap items-center gap-1">
            {(
              [
                ['active', 'Active', filterCounts.active],
                ['blueprints', 'Blueprints', filterCounts.blueprints],
                ['guilds', 'Guilds', filterCounts.guilds],
                ['lawful', 'Lawful', filterCounts.lawful],
                ['unlawful', 'Unlawful', filterCounts.unlawful],
                ['all', 'All', filterCounts.all],
              ] as const
            ).map(([id, label, count]) => (
              <button
                key={id}
                type="button"
                onClick={() => setFilterMode(id)}
                className={`inline-flex items-center gap-1.5 rounded-[3px] border px-2.5 py-1 font-display text-[11px] font-semibold uppercase tracking-[0.06em] transition cursor-pointer ${
                  filterMode === id
                    ? 'border-fd-vermilion bg-fd-vermilion text-fd-cream'
                    : 'border-slate-200 bg-fd-cream-subtle/50 text-slate-600 hover:border-fd-olive hover:text-fd-charcoal dark:border-fd-steel dark:bg-fd-charcoal dark:text-fd-khaki dark:hover:text-fd-cream'
                }`}
              >
                <span>{label}</span>
                <span
                  className={`font-mono text-[10px] ${
                    filterMode === id ? 'text-fd-cream/80' : 'text-slate-400 dark:text-fd-khaki/75'
                  }`}
                >
                  {count}
                </span>
              </button>
            ))}
          </div>

          <select
            value={sortMode}
            onChange={(e) => setSortMode(e.target.value as FactionSortMode)}
            aria-label="Sort factions"
            className="rounded-[3px] border border-slate-200 bg-fd-cream-subtle/50 px-2.5 py-1 font-display text-[11px] font-semibold uppercase tracking-[0.05em] text-slate-600 focus:border-fd-vermilion focus:outline-none dark:border-fd-steel dark:bg-fd-charcoal dark:text-fd-khaki cursor-pointer"
          >
            <option value="name">Sort: A–Z</option>
            <option value="missions">Sort: Most Missions</option>
            <option value="blueprints">Sort: Most Blueprints</option>
            <option value="modified">Sort: Modified First</option>
          </select>

          {hasActiveFilters && (
            <button
              type="button"
              onClick={handleResetFilters}
              className="inline-flex items-center gap-1 rounded-[3px] border border-slate-200 bg-fd-cream-subtle/50 px-2 py-1 font-display text-[10px] font-semibold uppercase tracking-[0.06em] text-slate-500 transition hover:border-fd-vermilion hover:text-fd-vermilion dark:border-fd-steel dark:bg-fd-charcoal dark:text-fd-khaki dark:hover:text-fd-cream cursor-pointer"
              title="Reset search, filter, and sort"
            >
              <RotateCcw className="h-3 w-3" />
              Reset
            </button>
          )}
        </div>
      </div>

      {/* Main Split Workspace: Clean Roster (Left) + Sticky Faction Dossier (Right) */}
      {filteredFactions.length === 0 ? (
        <div className="rounded-[6px] border border-slate-200 bg-fd-cream-card p-12 text-center text-sm text-slate-500 dark:border-fd-steel dark:bg-fd-carbon dark:text-fd-khaki">
          No factions match your current filter.
        </div>
      ) : (
        <div className="grid items-start gap-5 lg:grid-cols-12">
          {/* Left: Structured Faction Roster */}
          <div className="overflow-hidden rounded-[6px] border border-slate-200 bg-fd-cream-card dark:border-fd-steel dark:bg-fd-carbon lg:col-span-7">
            {/* Roster Column Header */}
            <div className="grid grid-cols-[minmax(0,1fr)_164px] items-center gap-3 border-b border-slate-200 bg-fd-cream-subtle/60 px-4 py-2 font-display text-[10px] font-bold uppercase tracking-[0.1em] text-slate-500 dark:border-fd-steel dark:bg-fd-charcoal/70 dark:text-fd-khaki sm:grid-cols-[minmax(0,1fr)_215px_144px]">
              <span>Organization ({filteredFactions.length})</span>
              <span className="text-left">Primary Standing</span>
              <span className="hidden text-right sm:block">Contracts / BPs</span>
            </div>

            {/* Uniform Faction Rows */}
            <div className="divide-y divide-slate-200/80 dark:divide-fd-steel/70">
              {filteredFactions.map((faction) => {
                const st = factionStats.get(faction.id);
                const { primaryScope, activeScopes } = partitionScopes(faction, st, userRanks);
                const primaryRank = primaryScope
                  ? getUserRankForScope(faction, primaryScope, userRanks)
                  : undefined;
                const primaryModified = primaryScope
                  ? isScopeModified(faction, primaryScope, userRanks)
                  : false;
                const anyModified = modifiedFactionIds.has(faction.id);
                const isSelected = activeFaction?.id === faction.id;
                const extraActiveTracks = Math.max(0, activeScopes.length - 1);
                const subtitle = [cleanMetaValue(faction.focus), cleanMetaValue(faction.area)]
                  .filter(Boolean)
                  .join(' · ');

                const isMin = !primaryRank || primaryRank.rankIndex <= 0;
                const isTop =
                  !primaryRank ||
                  !primaryScope ||
                  primaryRank.rankIndex >= primaryScope.ranks.length - 1;

                return (
                  <div key={faction.id}>
                    <div
                      role="button"
                      tabIndex={0}
                      onClick={() => selectFaction(faction)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          selectFaction(faction);
                        }
                      }}
                      className={`group relative grid grid-cols-[minmax(0,1fr)_164px] items-center gap-3 px-4 py-3 text-left transition sm:grid-cols-[minmax(0,1fr)_215px_144px] cursor-pointer ${
                        isSelected
                          ? 'bg-fd-cream-subtle/80 dark:bg-fd-steel/45'
                          : 'hover:bg-fd-cream-subtle/40 dark:hover:bg-fd-steel/25'
                      }`}
                    >
                      {/* Left State Accent Bar */}
                      <span
                        className={`absolute inset-y-0 left-0 w-[3px] transition ${
                          isSelected
                            ? 'bg-fd-vermilion'
                            : anyModified
                              ? 'bg-emerald-600/70 dark:bg-emerald-500/70'
                              : 'bg-transparent'
                        }`}
                      />

                      {/* Organization Identity */}
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span
                            className={`truncate font-display text-sm font-bold uppercase tracking-[0.03em] ${
                              isSelected
                                ? 'text-fd-charcoal dark:text-fd-cream'
                                : 'text-fd-charcoal/90 dark:text-fd-cream/95'
                            }`}
                          >
                            {faction.name}
                          </span>
                          {faction.lawful === true && (
                            <span
                              className="shrink-0 text-emerald-700/80 dark:text-emerald-400/85"
                              title="Lawful Organization"
                            >
                              <Shield className="h-3 w-3" />
                            </span>
                          )}
                          {faction.lawful === false && (
                            <span
                              className="shrink-0 text-fd-vermilion/90"
                              title="Unlawful Organization"
                            >
                              <Skull className="h-3 w-3" />
                            </span>
                          )}
                          {faction.isGuild && (
                            <span className="shrink-0 rounded-[2px] border border-amber-500/35 bg-amber-500/10 px-1 py-[1px] font-display text-[9px] font-bold uppercase tracking-[0.05em] text-amber-700 dark:text-amber-300">
                              Guild
                            </span>
                          )}
                        </div>
                        {subtitle && (
                          <p className="mt-0.5 truncate text-xs text-slate-500 dark:text-fd-khaki">
                            {subtitle}
                          </p>
                        )}
                      </div>

                      {/* Primary Standing + Compact Stepper */}
                      <div className="flex items-center justify-between gap-2">
                        {primaryScope && primaryRank ? (
                          <>
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5">
                                <span
                                  className={`truncate font-display text-xs font-bold uppercase tracking-[0.03em] ${
                                    primaryModified
                                      ? 'text-emerald-700 dark:text-emerald-400'
                                      : 'text-slate-700 dark:text-fd-cream/90'
                                  }`}
                                >
                                  {primaryRank.name}
                                </span>
                                {extraActiveTracks > 0 && (
                                  <span
                                    className="shrink-0 rounded-[2px] bg-slate-200/80 px-1 py-[1px] font-mono text-[9px] text-slate-600 dark:bg-fd-steel dark:text-fd-khaki"
                                    title={`${activeScopes.length} active tracks`}
                                  >
                                    +{extraActiveTracks}
                                  </span>
                                )}
                              </div>
                              {/* Segmented Mini Pips */}
                              <div className="mt-1.5 flex items-center gap-[3px]">
                                {primaryScope.ranks.map((r) => (
                                  <span
                                    key={r.id}
                                    className={`h-1 flex-1 rounded-[1px] ${
                                      r.rankIndex <= primaryRank.rankIndex
                                        ? primaryModified
                                          ? 'bg-emerald-600 dark:bg-emerald-400'
                                          : 'bg-fd-olive/70 dark:bg-fd-olive-light/70'
                                        : 'bg-slate-200 dark:bg-fd-steel'
                                    }`}
                                  />
                                ))}
                              </div>
                            </div>

                            <div
                              className="flex shrink-0 items-center gap-1"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <button
                                type="button"
                                disabled={isMin}
                                onClick={() => {
                                  selectFaction(faction);
                                  stepScopeRank(faction, primaryScope, -1);
                                }}
                                className="flex h-6 w-6 items-center justify-center rounded-[3px] border border-slate-300/90 bg-fd-cream-card text-fd-charcoal transition hover:border-fd-vermilion hover:text-fd-vermilion disabled:opacity-25 dark:border-fd-steel dark:bg-fd-charcoal dark:text-fd-cream dark:hover:border-fd-vermilion cursor-pointer"
                                aria-label={`Decrease ${faction.name} rank`}
                              >
                                <Minus className="h-3 w-3" />
                              </button>
                              <button
                                type="button"
                                disabled={isTop}
                                onClick={() => {
                                  selectFaction(faction);
                                  stepScopeRank(faction, primaryScope, 1);
                                }}
                                className="flex h-6 w-6 items-center justify-center rounded-[3px] border border-slate-300/90 bg-fd-cream-card text-fd-charcoal transition hover:border-emerald-600 hover:text-emerald-600 disabled:opacity-25 dark:border-fd-steel dark:bg-fd-charcoal dark:text-fd-cream dark:hover:border-emerald-500 cursor-pointer"
                                aria-label={`Increase ${faction.name} rank`}
                              >
                                <Plus className="h-3 w-3" />
                              </button>
                            </div>
                          </>
                        ) : (
                          <span className="font-mono text-xs text-slate-400 dark:text-fd-khaki">
                            —
                          </span>
                        )}
                      </div>

                      {/* Quiet Telemetry + Quick Links (Desktop/Tablet) */}
                      <div
                        className="hidden items-center justify-end gap-1.5 whitespace-nowrap sm:flex"
                        onClick={(e) => e.stopPropagation()}
                      >
                        {st && st.totalMissions > 0 ? (
                          <button
                            type="button"
                            onClick={() => onOpenFactionMissions(faction.id)}
                            title={`Open ${faction.name} missions (${st.eligibleMissions} of ${st.totalMissions} open)`}
                            className="inline-flex items-center gap-1 whitespace-nowrap rounded-[3px] px-1.5 py-0.5 font-data text-[11px] text-slate-600 transition hover:bg-fd-vermilion/10 hover:text-fd-vermilion dark:text-fd-khaki dark:hover:text-fd-cream cursor-pointer"
                          >
                            <Briefcase className="h-3 w-3 shrink-0 opacity-65" />
                            <span>
                              <strong className="font-semibold text-fd-charcoal dark:text-fd-cream">
                                {st.eligibleMissions}
                              </strong>
                              /{st.totalMissions}
                            </span>
                          </button>
                        ) : (
                          <span className="font-data text-[11px] text-slate-300 dark:text-fd-steel">
                            —
                          </span>
                        )}

                        {st && st.totalBlueprints > 0 ? (
                          <button
                            type="button"
                            onClick={() => onOpenFactionBlueprints(faction.id)}
                            title={`Open ${faction.name} blueprints (${st.eligibleBlueprints} of ${st.totalBlueprints} open)`}
                            className="inline-flex items-center gap-1 whitespace-nowrap rounded-[3px] px-1.5 py-0.5 font-data text-[11px] text-emerald-700 transition hover:bg-emerald-600/12 dark:text-emerald-400 cursor-pointer"
                          >
                            <BookOpen className="h-3 w-3 shrink-0 opacity-70" />
                            <span>{st.eligibleBlueprints}</span>
                          </button>
                        ) : (
                          <span className="w-8 text-right font-data text-[11px] text-slate-300 dark:text-fd-steel">
                            —
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Mobile / Tablet Inline Expanded Dossier */}
                    {isSelected && (
                      <div className="border-t border-slate-200 bg-fd-cream-subtle/35 px-4 py-4 dark:border-fd-steel dark:bg-fd-charcoal/55 lg:hidden">
                        <FactionDossierContent
                          faction={faction}
                          stat={st}
                          userRanks={userRanks}
                          onSetRank={onSetRank}
                          onOpenFactionMissions={onOpenFactionMissions}
                          onOpenFactionBlueprints={onOpenFactionBlueprints}
                          showSecondary={Boolean(expandedSecondaryByFaction[faction.id])}
                          onToggleSecondary={() =>
                            setExpandedSecondaryByFaction((prev) => ({
                              ...prev,
                              [faction.id]: !prev[faction.id],
                            }))
                          }
                          showFullDescription={Boolean(expandedDescByFaction[faction.id])}
                          onToggleDescription={() =>
                            setExpandedDescByFaction((prev) => ({
                              ...prev,
                              [faction.id]: !prev[faction.id],
                            }))
                          }
                          embedded
                        />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Right: Sticky Faction Standing Dossier (Desktop) */}
          {activeFaction && (
            <aside className="hidden rounded-[6px] border border-slate-200 bg-fd-cream-card p-5 dark:border-fd-steel dark:bg-fd-carbon lg:sticky lg:top-20 lg:col-span-5 lg:block lg:max-h-[calc(100vh-6.5rem)] lg:overflow-y-auto">
              <FactionDossierContent
                faction={activeFaction}
                stat={factionStats.get(activeFaction.id)}
                userRanks={userRanks}
                onSetRank={onSetRank}
                onOpenFactionMissions={onOpenFactionMissions}
                onOpenFactionBlueprints={onOpenFactionBlueprints}
                showSecondary={Boolean(expandedSecondaryByFaction[activeFaction.id])}
                onToggleSecondary={() =>
                  setExpandedSecondaryByFaction((prev) => ({
                    ...prev,
                    [activeFaction.id]: !prev[activeFaction.id],
                  }))
                }
                showFullDescription={Boolean(expandedDescByFaction[activeFaction.id])}
                onToggleDescription={() =>
                  setExpandedDescByFaction((prev) => ({
                    ...prev,
                    [activeFaction.id]: !prev[activeFaction.id],
                  }))
                }
              />
            </aside>
          )}
        </div>
      )}
    </div>
  );
}
