import {
  Award,
  BookOpen,
  Briefcase,
  Minus,
  Plus,
  RotateCcw,
  Search,
  Shield,
  Skull,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import {
  evaluateMissionEligibility,
  getUserRankForScope,
  makeScopeKey,
} from '../services/progression';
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
  userRanks: Record<string, string>;
  onSetRank: (factionId: string, scopeId: string, rankId: string) => void;
  onResetAllRanks: () => void;
  onOpenFactionMissions: (factionId: string) => void;
  onOpenFactionBlueprints: (factionId: string) => void;
}

type FactionFilterMode = 'all' | 'active' | 'guilds' | 'lawful' | 'unlawful' | 'blueprints';

export function ReputationView({
  factions,
  missions,
  blueprints,
  userRanks,
  onSetRank,
  onResetAllRanks,
  onOpenFactionMissions,
  onOpenFactionBlueprints,
}: ReputationViewProps) {
  const [search, setSearch] = useState('');
  const [filterMode, setFilterMode] = useState<FactionFilterMode>('active');

  const factionsById = useMemo(
    () => new Map(factions.map((f) => [f.id, f])),
    [factions],
  );
  const missionsById = useMemo(
    () => new Map(missions.map((m) => [m.id, m])),
    [missions],
  );

  // Precompute per-faction mission & blueprint stats
  const factionStats = useMemo(() => {
    const stats = new Map<
      string,
      {
        totalMissions: number;
        eligibleMissions: number;
        totalBlueprints: number;
        eligibleBlueprints: number;
        scopeMissionCounts: Map<string, { total: number; eligible: number }>;
      }
    >();

    const ensure = (fid: string) => {
      let s = stats.get(fid);
      if (!s) {
        s = {
          totalMissions: 0,
          eligibleMissions: 0,
          totalBlueprints: 0,
          eligibleBlueprints: 0,
          scopeMissionCounts: new Map(),
        };
        stats.set(fid, s);
      }
      return s;
    };

    const missionEligibilityMap = new Map<string, boolean>();
    for (const m of missions) {
      const elig = evaluateMissionEligibility(m, factionsById, userRanks).eligible;
      missionEligibilityMap.set(m.id, elig);

      // Associate mission with its primary faction AND any faction in its rankRequirements
      const touchedFactions = new Set<string>();
      if (m.factionId) touchedFactions.add(m.factionId);
      for (const req of m.rankRequirements) {
        touchedFactions.add(req.factionId);
        const fs = ensure(req.factionId);
        const sc = fs.scopeMissionCounts.get(req.scopeId) || { total: 0, eligible: 0 };
        sc.total++;
        if (elig) sc.eligible++;
        fs.scopeMissionCounts.set(req.scopeId, sc);
      }
      for (const fid of touchedFactions) {
        const fs = ensure(fid);
        fs.totalMissions++;
        if (elig) fs.eligibleMissions++;
      }
    }

    // Blueprint availability per faction
    const facBpTotal = new Map<string, Set<string>>();
    const facBpElig = new Map<string, Set<string>>();
    for (const bp of blueprints) {
      for (const src of bp.missionSources) {
        const m = missionsById.get(src.missionId);
        if (!m) continue;
        const elig = missionEligibilityMap.get(m.id) ?? false;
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

    return stats;
  }, [factionsById, missions, blueprints, missionsById, userRanks]);

  const filteredFactions = useMemo(() => {
    const q = search.trim().toLowerCase();
    return factions
      .filter((f) => {
        const st = factionStats.get(f.id);
        if (filterMode === 'active' && (!st || (st.totalMissions === 0 && st.totalBlueprints === 0))) {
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
        return f.scopes.some(
          (sc) =>
            sc.name.toLowerCase().includes(q) ||
            sc.ranks.some((r) => r.name.toLowerCase().includes(q)),
        );
      })
      .sort((a, b) => {
        const sa = factionStats.get(a.id)?.totalMissions || 0;
        const sb = factionStats.get(b.id)?.totalMissions || 0;
        if ((sa > 0) !== (sb > 0)) return sa > 0 ? -1 : 1;
        return a.name.localeCompare(b.name);
      });
  }, [factions, factionStats, search, filterMode]);

  const customizedCount = Object.keys(userRanks).length;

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
      onSetRank(faction.id, scope.id, nextRank.id);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 pb-5 dark:border-fd-steel">
        <div>
          <div className="inline-flex items-center gap-2 font-display text-[11px] font-bold uppercase tracking-[0.12em] text-fd-vermilion">
            <Award className="h-3.5 w-3.5" />
            <span>Delphi Standing Tracker</span>
          </div>
          <h1 className="mt-1 font-display text-2xl font-bold uppercase tracking-[0.04em] text-fd-charcoal dark:text-fd-cream sm:text-3xl">
            Faction Reputation
          </h1>
          <p className="mt-1 max-w-2xl text-sm text-slate-600 dark:text-fd-khaki">
            Star Citizen doesn&apos;t expose your live reputation in local files, so set your current rank per faction below. Missions and Blueprints automatically update to show what&apos;s open to you.
          </p>
        </div>

        {customizedCount > 0 && (
          <button
            type="button"
            onClick={onResetAllRanks}
            className="inline-flex items-center gap-2 rounded-[4px] border border-slate-300 bg-fd-cream-card px-3.5 py-2 font-display text-xs font-semibold uppercase tracking-[0.06em] text-slate-700 transition hover:border-fd-vermilion hover:text-fd-vermilion dark:border-fd-steel dark:bg-fd-carbon dark:text-fd-khaki dark:hover:border-fd-vermilion dark:hover:text-fd-cream cursor-pointer"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Reset Ranks ({customizedCount})
          </button>
        )}
      </div>

      {/* Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="relative min-w-[240px] flex-1 max-w-md">
          <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400 dark:text-fd-khaki" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search faction, rank title (e.g. Covalex, Jr. Contractor)..."
            className="w-full rounded-[4px] border border-slate-200 bg-fd-cream-card py-2 pr-3 pl-9 text-sm text-fd-charcoal placeholder:text-slate-400 focus:border-fd-vermilion focus:outline-none dark:border-fd-steel dark:bg-fd-carbon dark:text-fd-cream dark:placeholder:text-fd-khaki"
          />
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              ['active', 'Active Contractors'],
              ['blueprints', 'Has Blueprints'],
              ['guilds', 'Guilds'],
              ['lawful', 'Lawful'],
              ['unlawful', 'Unlawful'],
              ['all', `All (${factions.length})`],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setFilterMode(id)}
              className={`rounded-[3px] border px-3 py-1.5 font-display text-[11px] font-semibold uppercase tracking-[0.06em] transition cursor-pointer ${
                filterMode === id
                  ? 'border-fd-vermilion bg-fd-vermilion text-fd-cream'
                  : 'border-slate-200 bg-fd-cream-card text-slate-600 hover:border-fd-olive hover:text-fd-charcoal dark:border-fd-steel dark:bg-fd-carbon dark:text-fd-khaki dark:hover:text-fd-cream'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* Faction Cards Grid */}
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {filteredFactions.map((faction) => {
          const st = factionStats.get(faction.id);
          return (
            <div
              key={faction.id}
              className="flex flex-col justify-between rounded-[6px] border border-slate-200 bg-fd-cream-card p-4 shadow-2xs transition hover:border-slate-300 dark:border-fd-steel dark:bg-fd-carbon dark:hover:border-fd-khaki/40"
            >
              <div>
                {/* Faction Title Row */}
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="font-display text-base font-bold uppercase tracking-[0.04em] text-fd-charcoal dark:text-fd-cream">
                        {faction.name}
                      </h2>
                      {faction.isGuild && (
                        <span className="rounded-[2px] border border-amber-500/40 bg-amber-500/10 px-1.5 py-0.5 font-display text-[10px] font-bold uppercase tracking-[0.05em] text-amber-700 dark:text-amber-300">
                          Guild
                        </span>
                      )}
                      {faction.lawful === true && (
                        <span
                          className="inline-flex items-center gap-0.5 text-[11px] text-emerald-700 dark:text-emerald-400"
                          title="Lawful Organization"
                        >
                          <Shield className="h-3 w-3" />
                        </span>
                      )}
                      {faction.lawful === false && (
                        <span
                          className="inline-flex items-center gap-0.5 text-[11px] text-fd-vermilion"
                          title="Unlawful Organization"
                        >
                          <Skull className="h-3 w-3" />
                        </span>
                      )}
                    </div>
                    {(faction.area || faction.focus) && (
                      <p className="mt-0.5 truncate text-xs text-slate-500 dark:text-fd-khaki">
                        {[faction.focus, faction.area].filter(Boolean).join(' · ')}
                      </p>
                    )}
                  </div>
                </div>

                {/* Scopes & Rank Steppers */}
                <div className="mt-3.5 space-y-2.5">
                  {faction.scopes.map((scope) => {
                    const current = getUserRankForScope(faction, scope, userRanks);
                    if (!current) return null;
                    const nextRank = scope.ranks[current.rankIndex + 1];
                    const isTop = current.rankIndex >= scope.ranks.length - 1;
                    const isMin = current.rankIndex <= 0;
                    const isCustomized = Boolean(userRanks[makeScopeKey(faction.id, scope.id)]);
                    const scopeMissions = st?.scopeMissionCounts.get(scope.id);
                    const pct =
                      scope.ranks.length > 1
                        ? Math.round((current.rankIndex / (scope.ranks.length - 1)) * 100)
                        : 100;

                    return (
                      <div
                        key={scope.id}
                        className={`rounded-[4px] border p-3 transition ${
                          isCustomized
                            ? 'border-emerald-500/40 bg-emerald-500/5 dark:border-emerald-500/35 dark:bg-emerald-500/10'
                            : 'border-slate-200 bg-fd-cream-subtle/50 dark:border-fd-steel dark:bg-fd-charcoal/70'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="min-w-0">
                            <div className="font-display text-[10px] font-bold uppercase tracking-[0.08em] text-slate-500 dark:text-fd-khaki">
                              {scope.name}
                              {scopeMissions ? (
                                <span className="ml-1.5 font-mono font-normal text-slate-400 dark:text-fd-khaki/80">
                                  · {scopeMissions.eligible}/{scopeMissions.total} open
                                </span>
                              ) : null}
                            </div>
                            <div className="mt-0.5 flex items-baseline gap-2">
                              <span className="font-display text-sm font-bold uppercase tracking-[0.03em] text-emerald-700 dark:text-emerald-400">
                                {current.name}
                              </span>
                            </div>
                            <div className="font-mono text-[10px] uppercase text-slate-500 dark:text-fd-khaki">
                              {isTop
                                ? 'TOP RANK'
                                : `NEXT: ${nextRank.name} (${nextRank.minReputation.toLocaleString()} REP)`}
                            </div>
                          </div>

                          <div className="flex shrink-0 items-center gap-1">
                            <button
                              type="button"
                              disabled={isMin}
                              onClick={() => stepScopeRank(faction, scope, -1)}
                              className="flex h-8 w-8 items-center justify-center rounded-[3px] border border-slate-300 bg-fd-cream-card text-fd-charcoal transition hover:border-fd-vermilion hover:text-fd-vermilion disabled:opacity-35 dark:border-fd-steel dark:bg-fd-steel dark:text-fd-cream cursor-pointer"
                              aria-label={`Decrease ${faction.name} ${scope.name} rank`}
                            >
                              <Minus className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={isTop}
                              onClick={() => stepScopeRank(faction, scope, 1)}
                              className="flex h-8 w-8 items-center justify-center rounded-[3px] border border-slate-300 bg-fd-cream-card text-fd-charcoal transition hover:border-emerald-500 hover:text-emerald-600 disabled:opacity-35 dark:border-fd-steel dark:bg-fd-steel dark:text-fd-cream cursor-pointer"
                              aria-label={`Increase ${faction.name} ${scope.name} rank`}
                            >
                              <Plus className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>

                        {/* Rank Ladder Progress Bar + Direct Selector */}
                        <div className="mt-2.5 flex items-center gap-2">
                          <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-200 dark:bg-fd-steel">
                            <div
                              className="h-full bg-emerald-600 transition-all duration-200 dark:bg-emerald-500"
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                          <select
                            value={current.id}
                            onChange={(e) => onSetRank(faction.id, scope.id, e.target.value)}
                            aria-label={`Select ${faction.name} ${scope.name} rank`}
                            className="max-w-[130px] rounded-[3px] border border-slate-200 bg-fd-cream-card px-1.5 py-0.5 font-mono text-[10px] text-slate-700 focus:border-fd-vermilion focus:outline-none dark:border-fd-steel dark:bg-fd-carbon dark:text-fd-cream cursor-pointer"
                          >
                            {scope.ranks.map((r) => (
                              <option key={r.id} value={r.id}>
                                {r.name} ({r.minReputation.toLocaleString()})
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Footer Actions */}
              <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-3 dark:border-fd-steel/80">
                <div className="font-mono text-[11px] text-slate-500 dark:text-fd-khaki">
                  {st && st.totalMissions > 0 ? (
                    <span>
                      <strong className="text-fd-charcoal dark:text-fd-cream">
                        {st.eligibleMissions}/{st.totalMissions}
                      </strong>{' '}
                      missions
                      {st.totalBlueprints > 0 && (
                        <>
                          {' · '}
                          <strong className="text-emerald-700 dark:text-emerald-400">
                            {st.eligibleBlueprints}/{st.totalBlueprints}
                          </strong>{' '}
                          BPs
                        </>
                      )}
                    </span>
                  ) : (
                    <span>No active contracts</span>
                  )}
                </div>

                <div className="flex items-center gap-1.5">
                  {st && st.totalMissions > 0 && (
                    <button
                      type="button"
                      onClick={() => onOpenFactionMissions(faction.id)}
                      className="inline-flex items-center gap-1 rounded-[3px] border border-slate-200 bg-fd-cream-subtle/80 px-2.5 py-1 font-display text-[10px] font-semibold uppercase tracking-[0.05em] text-fd-charcoal transition hover:border-fd-vermilion hover:text-fd-vermilion dark:border-fd-steel dark:bg-fd-steel/70 dark:text-fd-cream dark:hover:border-fd-vermilion cursor-pointer"
                    >
                      <Briefcase className="h-3 w-3" />
                      Missions
                    </button>
                  )}
                  {st && st.totalBlueprints > 0 && (
                    <button
                      type="button"
                      onClick={() => onOpenFactionBlueprints(faction.id)}
                      className="inline-flex items-center gap-1 rounded-[3px] border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-1 font-display text-[10px] font-semibold uppercase tracking-[0.05em] text-emerald-700 transition hover:bg-emerald-500/20 dark:text-emerald-300 cursor-pointer"
                    >
                      <BookOpen className="h-3 w-3" />
                      Blueprints
                    </button>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {filteredFactions.length === 0 && (
        <div className="rounded-[6px] border border-slate-200 bg-fd-cream-card p-10 text-center text-sm text-slate-500 dark:border-fd-steel dark:bg-fd-carbon dark:text-fd-khaki">
          No factions match your current filter.
        </div>
      )}
    </div>
  );
}
