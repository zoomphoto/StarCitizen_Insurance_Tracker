import type {
  FactionDefinition,
  MissionDefinition,
  MissionRankRequirement,
  ReputationRankDefinition,
  ReputationScopeDefinition,
} from '../types';
import { getUserRankByIds, makeScopeKey } from './progression';

export type RepPlannerStrategy = 'fastest' | 'fewest_runs';
export type RepPlannerCargoCap = 'any' | 'medium' | 'small' | 'none';
export type RepPlannerHubId =
  | 'best_single'
  | 'all'
  | 'nyx'
  | 'pyro'
  | 'stanton_hurston'
  | 'stanton_crusader'
  | 'stanton_arccorp'
  | 'stanton_microtech'
  | (string & {});

export interface RepPlannerOptions {
  crewSize: number;
  strategy: RepPlannerStrategy;
  hubId: RepPlannerHubId;
  cargoCap: RepPlannerCargoCap;
  lawfulOnly: boolean;
  /** When true, ignores user's current ranks and simulates from each scope's default rank */
  simulateFromDefault?: boolean;
}

export interface UnlockGoalStatus {
  requirement: MissionRankRequirement;
  scopeKey: string;
  factionId: string;
  factionName: string;
  scopeId: string;
  scopeName: string;
  currentRankName: string;
  currentRankIndex: number;
  currentMinRep: number;
  targetRankName: string;
  targetRankIndex: number;
  targetMinRep: number;
  repRemaining: number;
  met: boolean;
  unachievableReason?: string;
}

export interface PlannedMissionRepGain {
  scopeKey: string;
  factionId: string;
  factionName: string;
  scopeName: string;
  amount: number;
  isGoalTrack: boolean;
}

export interface PlannedMissionOption {
  canonicalKey: string;
  mission: MissionDefinition;
  variantCount: number;
  variantMissions: MissionDefinition[];
  perPlayerReps: PlannedMissionRepGain[];
  goalRepPerRun: number;
  estimatedMinutes?: number;
  goalRepPerHour?: number;
  channelLabel: string;
  boardName: string;
  reach?: string;
  systemsLabel: string;
  haulingScu?: number;
  maxBoxScu?: number;
  estimatedUec: number;
  bonusBlueprintIds: string[];
  onceOnly: boolean;
}

export interface UnlockStageMilestone {
  factionId: string;
  factionName: string;
  scopeName: string;
  fromRankName: string;
  toRankName: string;
  reachedRep: number;
  isGoalCompleted: boolean;
}

export interface UnlockPlanStage {
  stageNumber: number;
  title: string;
  focusGoalLabels: string[];
  primary: PlannedMissionOption;
  runs: number;
  estimatedMinutes: number;
  hasPartialTiming: boolean;
  estimatedUec: number;
  repGains: Array<{
    scopeKey: string;
    factionId: string;
    factionName: string;
    scopeName: string;
    gained: number;
    endRep: number;
    targetRep?: number;
    isGoalTrack: boolean;
  }>;
  alternatives: PlannedMissionOption[];
  milestones: UnlockStageMilestone[];
}

export interface HubSummaryOption {
  id: string;
  label: string;
  system: string;
  region?: string;
  canComplete: boolean;
  totalRuns: number;
  totalMinutes: number;
  primaryBoards: string[];
}

export interface UnlockPathPlan {
  alreadyEligible: boolean;
  simulatedFromDefault: boolean;
  goals: UnlockGoalStatus[];
  resolvedHub: {
    id: string;
    label: string;
    isSingleLocation: boolean;
    primaryBoards: string[];
  };
  availableHubs: HubSummaryOption[];
  stages: UnlockPlanStage[];
  totalRuns: number;
  totalMinutes: number;
  hasPartialTiming: boolean;
  totalEstimatedUec: number;
  complete: boolean;
  unmetAfterPlan: UnlockGoalStatus[];
  notes: string[];
}

interface HubDefinition {
  id: string;
  label: string;
  system: string;
  region?: string;
}

const DEFAULT_SINGLE_HUBS: HubDefinition[] = [
  { id: 'nyx', label: 'Nyx', system: 'Nyx' },
  { id: 'pyro', label: 'Pyro', system: 'Pyro' },
  { id: 'stanton_hurston', label: 'Stanton · Hurston', system: 'Stanton', region: 'Hurston' },
  { id: 'stanton_crusader', label: 'Stanton · Crusader', system: 'Stanton', region: 'Crusader' },
  { id: 'stanton_arccorp', label: 'Stanton · ArcCorp', system: 'Stanton', region: 'ArcCorp' },
  {
    id: 'stanton_microtech',
    label: 'Stanton · microTech',
    system: 'Stanton',
    region: 'microTech',
  },
];

/**
 * Combines known single-location hubs with any newly added star systems discovered
 * in future Star Citizen patch data (e.g. Castra, Terra) so patch updates work automatically.
 */
function resolveSingleHubs(allMissions: MissionDefinition[]): HubDefinition[] {
  const knownSystems = new Set(DEFAULT_SINGLE_HUBS.map((h) => h.system.toLowerCase()));
  const extraHubs: HubDefinition[] = [];
  for (const m of allMissions) {
    for (const sys of m.systems || []) {
      const trimmed = sys.trim();
      const key = trimmed.toLowerCase();
      if (!trimmed || knownSystems.has(key)) continue;
      knownSystems.add(key);
      extraHubs.push({
        id: key.replace(/[^a-z0-9]+/g, '_'),
        label: trimmed,
        system: trimmed,
      });
    }
  }
  return extraHubs.length > 0 ? [...DEFAULT_SINGLE_HUBS, ...extraHubs] : DEFAULT_SINGLE_HUBS;
}

const DEFAULT_FALLBACK_MINUTES = 22;
const MAX_SIMULATION_RUNS = 350;

function getScopeInfo(
  factionsById: Map<string, FactionDefinition>,
  factionId: string,
  scopeId: string,
): { faction?: FactionDefinition; scope?: ReputationScopeDefinition } {
  const faction = factionsById.get(factionId);
  const scope = faction?.scopes.find((s) => s.id === scopeId);
  return { faction, scope };
}

function getRankAtRep(
  scope: ReputationScopeDefinition | undefined,
  rep: number,
): ReputationRankDefinition | undefined {
  if (!scope || scope.ranks.length === 0) return undefined;
  let current = scope.ranks[0];
  for (const r of scope.ranks) {
    if (rep >= r.minReputation) {
      current = r;
    } else {
      break;
    }
  }
  return current;
}

function isMissionEligibleAtSimRep(
  mission: MissionDefinition,
  factionsById: Map<string, FactionDefinition>,
  simRep: Map<string, number>,
): boolean {
  if (!mission.rankRequirements || mission.rankRequirements.length === 0) return true;
  for (const req of mission.rankRequirements) {
    const { scope } = getScopeInfo(factionsById, req.factionId, req.scopeId);
    const key = makeScopeKey(req.factionId, req.scopeId);
    const rep = simRep.get(key) ?? 0;
    const rank = getRankAtRep(scope, rep);
    const rankIdx = rank?.rankIndex ?? 0;

    if (req.comparison === 'eq') {
      if (rankIdx !== req.minRankIndex) return false;
    } else if (req.comparison === 'lte') {
      if (rankIdx > req.minRankIndex) return false;
    } else if (req.comparison === 'range' && req.maxRankIndex != null) {
      if (rankIdx < req.minRankIndex || rankIdx > req.maxRankIndex) return false;
    } else {
      if (rankIdx < req.minRankIndex) return false;
    }
  }
  return true;
}

function buildInferredSystemsMaps(allMissions: MissionDefinition[]): {
  boardSystems: Map<string, Set<string>>;
  guildSystems: Map<string, Set<string>>;
} {
  const boardSystems = new Map<string, Set<string>>();
  const guildSystems = new Map<string, Set<string>>();
  for (const m of allMissions) {
    if (!m.systems || m.systems.length === 0) continue;
    const board = m.acceptAt?.primary;
    if (board && m.acceptAt?.kind !== 'mobiglas') {
      let set = boardSystems.get(board);
      if (!set) {
        set = new Set();
        boardSystems.set(board, set);
      }
      for (const s of m.systems) set.add(s);
    }
    if (m.guildFactionId) {
      let gset = guildSystems.get(m.guildFactionId);
      if (!gset) {
        gset = new Set();
        guildSystems.set(m.guildFactionId, gset);
      }
      for (const s of m.systems) gset.add(s);
    }
  }
  return { boardSystems, guildSystems };
}

function missionMatchesHub(
  mission: MissionDefinition,
  hub: HubDefinition,
  boardSystems: Map<string, Set<string>>,
  guildSystems: Map<string, Set<string>>,
): boolean {
  if (!mission.systems || mission.systems.length === 0) {
    const board = mission.acceptAt?.primary;
    if (board && mission.acceptAt?.kind !== 'mobiglas') {
      const inferred = boardSystems.get(board);
      if (inferred && inferred.size > 0) {
        return inferred.has(hub.system);
      }
    }
    if (mission.guildFactionId) {
      const inferredGuild = guildSystems.get(mission.guildFactionId);
      if (inferredGuild && inferredGuild.size > 0) {
        return inferredGuild.has(hub.system);
      }
    }
    return true;
  }
  if (!mission.systems.includes(hub.system)) return false;
  if (hub.region) {
    if (!mission.regions || mission.regions.length === 0) return true;
    return mission.regions.includes(hub.region);
  }
  return true;
}

function getMissionCargoScu(mission: MissionDefinition): number | undefined {
  if (!mission.hauling) return undefined;
  if (mission.hauling.minScu != null) return mission.hauling.minScu;
  if (mission.hauling.items && mission.hauling.items.length > 0) {
    const scuSum = mission.hauling.items
      .filter((i) => i.unit === 'SCU')
      .reduce((s, i) => s + i.minAmount, 0);
    if (scuSum > 0) return scuSum;
  }
  return undefined;
}

function missionMatchesCargoCap(mission: MissionDefinition, cap: RepPlannerCargoCap): boolean {
  if (cap === 'any') return true;
  const scu = getMissionCargoScu(mission);
  if (cap === 'none') {
    if (mission.missionType === 'Hauling' && (scu == null || scu > 12)) return false;
    if (scu != null && scu > 12) return false;
    return true;
  }
  const limit = cap === 'medium' ? 250 : 100;
  if (scu != null && scu > limit) return false;
  return true;
}

function getPerPlayerRepForMission(
  mission: MissionDefinition,
  crewSize: number,
  goalScopeKeys: Set<string>,
): PlannedMissionRepGain[] {
  const divisor = mission.canBeShared ? Math.max(1, crewSize) : 1;
  return mission.repRewards
    .filter((rr) => rr.amount > 0)
    .map((rr) => {
      const scopeKey = makeScopeKey(rr.factionId, rr.scopeId);
      const amount = Math.max(1, Math.floor(rr.amount / divisor));
      return {
        scopeKey,
        factionId: rr.factionId,
        factionName: rr.factionName,
        scopeName: rr.scopeName,
        amount,
        isGoalTrack: goalScopeKeys.has(scopeKey),
      };
    });
}

function getChannelDisplay(mission: MissionDefinition): {
  channelLabel: string;
  boardName: string;
  reach?: string;
} {
  const acceptAt = mission.acceptAt;
  const boardName = acceptAt?.primary || 'mobiGlas Contracts Manager';
  const isBoard = acceptAt?.kind === 'career_board' || acceptAt?.kind === 'notice_board';
  const isBoth = acceptAt?.kind === 'both';
  const channelLabel = isBoard ? boardName : isBoth ? `${boardName} / mobiGlas` : 'mobiGlas';
  return { channelLabel, boardName, reach: acceptAt?.reach };
}

function buildCanonicalKey(mission: MissionDefinition, crewSize: number): string {
  const divisor = mission.canBeShared ? Math.max(1, crewSize) : 1;
  const repSig = mission.repRewards
    .filter((r) => r.amount > 0)
    .map((r) => `${r.factionId}:${r.scopeId}:${Math.floor(r.amount / divisor)}`)
    .sort()
    .join('|');
  const ch = getChannelDisplay(mission);
  const scu = getMissionCargoScu(mission) ?? '';
  const mins = mission.estimatedMinutes ?? '';
  return [
    mission.title.trim().toLowerCase(),
    mission.factionId || '',
    ch.channelLabel,
    ch.reach || '',
    repSig,
    scu,
    mins,
  ].join('::');
}

function toPlannedMissionOption(
  mission: MissionDefinition,
  variants: MissionDefinition[],
  crewSize: number,
  goalScopeKeys: Set<string>,
  unmetGoalKeys: Set<string>,
): PlannedMissionOption {
  const perPlayerReps = getPerPlayerRepForMission(mission, crewSize, goalScopeKeys);
  const goalRepPerRun = perPlayerReps
    .filter((r) => unmetGoalKeys.has(r.scopeKey))
    .reduce((sum, r) => sum + r.amount, 0);
  const mins =
    mission.estimatedMinutes && mission.estimatedMinutes > 0
      ? mission.estimatedMinutes
      : undefined;
  const goalRepPerHour =
    mins && goalRepPerRun > 0 ? Math.round((goalRepPerRun * 60) / mins) : undefined;
  const ch = getChannelDisplay(mission);
  const scu = getMissionCargoScu(mission);
  const divisor = mission.canBeShared ? Math.max(1, crewSize) : 1;
  const rawUec = mission.rewardUec || mission.estimatedRewardUec || 0;
  const estimatedUec = rawUec > 0 ? Math.round(rawUec / divisor) : 0;
  const bonusBlueprintIds = Array.from(
    new Set(variants.flatMap((v) => v.blueprintDrops.map((d) => d.blueprintId))),
  );

  return {
    canonicalKey: buildCanonicalKey(mission, crewSize),
    mission,
    variantCount: variants.length,
    variantMissions: variants,
    perPlayerReps,
    goalRepPerRun,
    estimatedMinutes: mins,
    goalRepPerHour,
    channelLabel: ch.channelLabel,
    boardName: ch.boardName,
    reach: ch.reach,
    systemsLabel: mission.systems.length > 0 ? mission.systems.join(' / ') : 'Any Hub / Board',
    haulingScu: scu,
    maxBoxScu: mission.hauling?.maxBoxScu,
    estimatedUec,
    bonusBlueprintIds,
    onceOnly: Boolean(mission.rules?.onceOnly),
  };
}

interface CandidateGroup {
  canonicalKey: string;
  representative: MissionDefinition;
  variants: MissionDefinition[];
  perPlayerReps: PlannedMissionRepGain[];
  repByScope: Map<string, number>;
  minsKnown: boolean;
  effectiveMins: number;
  riskScore: number;
  uec: number;
  onceOnly: boolean;
}

function buildCandidateGroups(
  missions: MissionDefinition[],
  crewSize: number,
  goalScopeKeys: Set<string>,
): CandidateGroup[] {
  const byKey = new Map<string, MissionDefinition[]>();
  for (const m of missions) {
    if (!m.repRewards || !m.repRewards.some((r) => r.amount > 0)) continue;
    const key = buildCanonicalKey(m, crewSize);
    let arr = byKey.get(key);
    if (!arr) {
      arr = [];
      byKey.set(key, arr);
    }
    arr.push(m);
  }

  const groups: CandidateGroup[] = [];
  for (const [canonicalKey, variants] of byKey.entries()) {
    // Pick deterministic representative (prefer one with blueprint drop, then shortest debugName)
    variants.sort((a, b) => {
      if (b.blueprintDrops.length !== a.blueprintDrops.length) {
        return b.blueprintDrops.length - a.blueprintDrops.length;
      }
      return a.id.localeCompare(b.id);
    });
    const rep = variants[0];
    const perPlayerReps = getPerPlayerRepForMission(rep, crewSize, goalScopeKeys);
    const repByScope = new Map<string, number>();
    for (const r of perPlayerReps) {
      repByScope.set(r.scopeKey, (repByScope.get(r.scopeKey) || 0) + r.amount);
    }
    const minsKnown = Boolean(rep.estimatedMinutes && rep.estimatedMinutes > 0);
    const effectiveMins = minsKnown ? rep.estimatedMinutes! : DEFAULT_FALLBACK_MINUTES;
    const riskScore = rep.difficulty?.riskOfLoss ?? (rep.lawful ? 2 : 4);
    const divisor = rep.canBeShared ? Math.max(1, crewSize) : 1;
    const uec = Math.round((rep.rewardUec || rep.estimatedRewardUec || 0) / divisor);

    groups.push({
      canonicalKey,
      representative: rep,
      variants,
      perPlayerReps,
      repByScope,
      minsKnown,
      effectiveMins,
      riskScore,
      uec,
      onceOnly: Boolean(rep.rules?.onceOnly),
    });
  }
  return groups;
}

interface SimulationResult {
  stages: UnlockPlanStage[];
  totalRuns: number;
  totalMinutes: number;
  hasPartialTiming: boolean;
  totalEstimatedUec: number;
  complete: boolean;
  unmetAfterPlan: UnlockGoalStatus[];
  primaryBoards: string[];
  usedOnceOnlyCount: number;
}

function runSimulationForPool(
  goals: UnlockGoalStatus[],
  poolMissions: MissionDefinition[],
  factionsById: Map<string, FactionDefinition>,
  baseSimRep: Map<string, number>,
  options: RepPlannerOptions,
): SimulationResult {
  const goalScopeKeys = new Set(goals.map((g) => g.scopeKey));
  const targetRepByScope = new Map<string, number>();
  for (const g of goals) {
    if (!g.met && !g.unachievableReason) {
      const prev = targetRepByScope.get(g.scopeKey) ?? 0;
      targetRepByScope.set(g.scopeKey, Math.max(prev, g.targetMinRep));
    }
  }

  const simRep = new Map(baseSimRep);
  const groups = buildCandidateGroups(poolMissions, options.crewSize, goalScopeKeys);

  // Precompute reference max rate / max rep per run for every goal scope across the pool
  // so multi-track double-dipping missions are weighted accurately.
  const bestRateByScope = new Map<string, number>();
  const bestRunRepByScope = new Map<string, number>();
  for (const g of groups) {
    for (const [scopeKey, amt] of g.repByScope.entries()) {
      if (!targetRepByScope.has(scopeKey)) continue;
      const rate = amt / g.effectiveMins;
      if (rate > (bestRateByScope.get(scopeKey) || 0)) {
        bestRateByScope.set(scopeKey, rate);
      }
      if (amt > (bestRunRepByScope.get(scopeKey) || 0)) {
        bestRunRepByScope.set(scopeKey, amt);
      }
    }
  }

  // Track used once-only missions (each variant of a onceOnly group can be used once)
  const usedVariantCount = new Map<string, number>();

  const getUnmetGoalNeeds = (): Map<string, number> => {
    const needs = new Map<string, number>();
    for (const [scopeKey, target] of targetRepByScope.entries()) {
      const cur = simRep.get(scopeKey) ?? 0;
      if (cur < target) {
        needs.set(scopeKey, target - cur);
      }
    }
    return needs;
  };

  const scoreGroup = (
    group: CandidateGroup,
    needs: Map<string, number>,
    prevCanonicalKey: string | null,
    justHitBreakpoint: boolean,
  ): { score: number; tracksHit: number; uncappedScore: number } => {
    let normalizedProgress = 0;
    let uncappedProgress = 0;
    let tracksHit = 0;
    for (const [scopeKey, need] of needs.entries()) {
      const gain = group.repByScope.get(scopeKey) || 0;
      if (gain <= 0) continue;
      tracksHit++;
      const useful = Math.min(need, gain);
      if (options.strategy === 'fastest') {
        const refRate = bestRateByScope.get(scopeKey) || 1;
        normalizedProgress += useful / refRate;
        uncappedProgress += gain / refRate;
      } else {
        const refRep = bestRunRepByScope.get(scopeKey) || 1;
        normalizedProgress += useful / refRep;
        uncappedProgress += gain / refRep;
      }
    }
    if (normalizedProgress <= 0) return { score: 0, tracksHit: 0, uncappedScore: 0 };

    let score =
      options.strategy === 'fastest'
        ? normalizedProgress / group.effectiveMins
        : normalizedProgress;
    let uncappedScore =
      options.strategy === 'fastest'
        ? uncappedProgress / group.effectiveMins
        : uncappedProgress;

    // Slight preference for missions with known timing data so unknown estimates don't override known fast runs
    if (options.strategy === 'fastest' && !group.minsKnown) {
      score *= 0.85;
      uncappedScore *= 0.85;
    }

    // Continuity bias: avoid choppy 1-run tail switches that only save 1-2 minutes when the current mission
    // already finishes (or steadily progresses) the same goal without a new rank breakpoint unlocking.
    if (!justHitBreakpoint && prevCanonicalKey && group.canonicalKey === prevCanonicalKey) {
      score = Math.max(score * 1.12, uncappedScore * 0.96);
    }

    return { score, tracksHit, uncappedScore };
  };

  const compareScored = (
    a: { group: CandidateGroup; score: number; tracksHit: number; directGain: number },
    b: { group: CandidateGroup; score: number; tracksHit: number; directGain: number },
  ): number => {
    // When multiple goal tracks are still unmet, prioritize multi-track synergy missions (progressing 2+ unmet tracks at once)
    // so secondary-track runs happen while their shared guild/primary XP still counts instead of being wasted later!
    const aMulti = a.tracksHit >= 2 ? 1 : 0;
    const bMulti = b.tracksHit >= 2 ? 1 : 0;
    if (aMulti !== bMulti) return bMulti - aMulti;

    if (Math.abs(b.score - a.score) > 0.015) return b.score - a.score;
    if (a.group.minsKnown !== b.group.minsKnown) return a.group.minsKnown ? -1 : 1;
    if (a.group.riskScore !== b.group.riskScore) return a.group.riskScore - b.group.riskScore;
    if (b.directGain !== a.directGain) return b.directGain - a.directGain;
    if (b.group.uec !== a.group.uec) return b.group.uec - a.group.uec;
    return a.group.canonicalKey.localeCompare(b.group.canonicalKey);
  };

  interface ActiveStage {
    group: CandidateGroup;
    runs: number;
    startRepSnapshot: Map<string, number>;
    focusGoalKeys: Set<string>;
    alternatives: CandidateGroup[];
    repGainedByScope: Map<string, number>;
    milestones: UnlockStageMilestone[];
  }

  const activeStages: ActiveStage[] = [];
  let prevCanonicalKey: string | null = null;
  let justHitBreakpoint = false;
  let totalRuns = 0;
  let usedOnceOnlyCount = 0;

  for (let step = 0; step < MAX_SIMULATION_RUNS; step++) {
    const needs = getUnmetGoalNeeds();
    if (needs.size === 0) break;

    const eligibleGroups = groups.filter((g) => {
      if (g.onceOnly && (usedVariantCount.get(g.canonicalKey) || 0) >= g.variants.length) {
        return false;
      }
      return isMissionEligibleAtSimRep(g.representative, factionsById, simRep);
    });

    // Direct progress candidates
    let scored = eligibleGroups
      .map((group) => {
        let directGain = 0;
        for (const [scopeKey, need] of needs.entries()) {
          const g = group.repByScope.get(scopeKey) || 0;
          if (g > 0) directGain += Math.min(need, g);
        }
        const evalRes = scoreGroup(group, needs, prevCanonicalKey, justHitBreakpoint);
        return {
          group,
          directGain,
          score: evalRes.score,
          tracksHit: evalRes.tracksHit,
        };
      })
      .filter((x) => x.score > 0);

    // 1-hop prerequisite fallback: if NO currently-eligible mission grants direct goal rep,
    // look for an eligible mission that builds rep for a locked requirement of a mission that DOES grant goal rep.
    if (scored.length === 0) {
      const lockedGoalMissions = groups.filter(
        (g) =>
          !isMissionEligibleAtSimRep(g.representative, factionsById, simRep) &&
          Array.from(needs.keys()).some((sk) => (g.repByScope.get(sk) || 0) > 0),
      );
      const prereqNeeds = new Map<string, number>();
      for (const lg of lockedGoalMissions) {
        for (const req of lg.representative.rankRequirements) {
          const sk = makeScopeKey(req.factionId, req.scopeId);
          const { scope } = getScopeInfo(factionsById, req.factionId, req.scopeId);
          const targetRank = scope?.ranks.find((r) => r.id === req.minRankId);
          const cur = simRep.get(sk) ?? 0;
          if (targetRank && cur < targetRank.minReputation) {
            const diff = targetRank.minReputation - cur;
            const existing = prereqNeeds.get(sk);
            if (existing == null || diff < existing) {
              prereqNeeds.set(sk, diff);
            }
          }
        }
      }
      if (prereqNeeds.size > 0) {
        scored = eligibleGroups
          .map((group) => {
            let gain = 0;
            for (const [sk, need] of prereqNeeds.entries()) {
              const g = group.repByScope.get(sk) || 0;
              if (g > 0) gain += Math.min(need, g);
            }
            const score =
              gain > 0
                ? options.strategy === 'fastest'
                  ? gain / group.effectiveMins
                  : gain
                : 0;
            return { group, directGain: gain, score, tracksHit: gain > 0 ? 1 : 0 };
          })
          .filter((x) => x.score > 0);
      }
    }

    if (scored.length === 0) break;
    scored.sort(compareScored);

    const best = scored[0].group;
    const altGroups = scored
      .slice(1)
      .filter((x) => x.group.canonicalKey !== best.canonicalKey)
      .slice(0, 4)
      .map((x) => x.group);

    // Apply 1 run of `best` and detect rank milestones crossed
    const milestonesThisRun: UnlockStageMilestone[] = [];
    let crossedAnyRank = false;
    const beforeSnapshot = new Map(simRep);

    for (const rr of best.perPlayerReps) {
      const prevRep = simRep.get(rr.scopeKey) ?? 0;
      const nextRep = prevRep + rr.amount;
      simRep.set(rr.scopeKey, nextRep);

      const { scope } = getScopeInfo(factionsById, rr.factionId, rr.scopeName ? rr.scopeKey.split('::')[1] : '');
      const scopeId = rr.scopeKey.split('::')[1];
      const resolvedScope = scope || getScopeInfo(factionsById, rr.factionId, scopeId).scope;
      const prevRank = getRankAtRep(resolvedScope, prevRep);
      const nextRank = getRankAtRep(resolvedScope, nextRep);
      const targetRep = targetRepByScope.get(rr.scopeKey);
      const goalCompletedNow = targetRep != null && prevRep < targetRep && nextRep >= targetRep;

      if (prevRank && nextRank && nextRank.rankIndex > prevRank.rankIndex) {
        crossedAnyRank = true;
        milestonesThisRun.push({
          factionId: rr.factionId,
          factionName: rr.factionName,
          scopeName: rr.scopeName,
          fromRankName: prevRank.name,
          toRankName: nextRank.name,
          reachedRep: nextRank.minReputation,
          isGoalCompleted: goalCompletedNow,
        });
      }
    }

    if (best.onceOnly) {
      usedVariantCount.set(best.canonicalKey, (usedVariantCount.get(best.canonicalKey) || 0) + 1);
      usedOnceOnlyCount++;
    }

    totalRuns++;

    const lastStage = activeStages[activeStages.length - 1];
    const canMergeWithLast =
      lastStage &&
      lastStage.group.canonicalKey === best.canonicalKey &&
      !best.onceOnly &&
      !lastStage.milestones.some((m) => m.isGoalCompleted);

    if (canMergeWithLast) {
      lastStage.runs++;
      for (const rr of best.perPlayerReps) {
        lastStage.repGainedByScope.set(
          rr.scopeKey,
          (lastStage.repGainedByScope.get(rr.scopeKey) || 0) + rr.amount,
        );
      }
      for (const ms of milestonesThisRun) {
        // Merge milestones cleanly by scope
        const existingIdx = lastStage.milestones.findIndex(
          (m) => m.factionId === ms.factionId && m.scopeName === ms.scopeName,
        );
        if (existingIdx >= 0) {
          lastStage.milestones[existingIdx] = {
            ...lastStage.milestones[existingIdx],
            toRankName: ms.toRankName,
            reachedRep: ms.reachedRep,
            isGoalCompleted: lastStage.milestones[existingIdx].isGoalCompleted || ms.isGoalCompleted,
          };
        } else {
          lastStage.milestones.push(ms);
        }
      }
    } else {
      const focusGoalKeys = new Set<string>();
      for (const [sk] of needs.entries()) {
        if ((best.repByScope.get(sk) || 0) > 0) focusGoalKeys.add(sk);
      }
      const repGainedByScope = new Map<string, number>();
      for (const rr of best.perPlayerReps) {
        repGainedByScope.set(rr.scopeKey, rr.amount);
      }
      activeStages.push({
        group: best,
        runs: 1,
        startRepSnapshot: beforeSnapshot,
        focusGoalKeys,
        alternatives: altGroups,
        repGainedByScope,
        milestones: milestonesThisRun,
      });
    }

    prevCanonicalKey = best.canonicalKey;
    justHitBreakpoint = crossedAnyRank;
  }

  // Convert activeStages into final UnlockPlanStage[]
  const boardCounts = new Map<string, number>();
  let totalMinutes = 0;
  let hasPartialTiming = false;
  let totalEstimatedUec = 0;

  const stages: UnlockPlanStage[] = activeStages.map((st, idx) => {
    const unmetAtStart = new Set<string>();
    for (const [sk, target] of targetRepByScope.entries()) {
      if ((st.startRepSnapshot.get(sk) ?? 0) < target) {
        unmetAtStart.add(sk);
      }
    }

    const primary = toPlannedMissionOption(
      st.group.representative,
      st.group.variants,
      options.crewSize,
      goalScopeKeys,
      unmetAtStart,
    );
    const alternatives = st.alternatives.map((ag) =>
      toPlannedMissionOption(
        ag.representative,
        ag.variants,
        options.crewSize,
        goalScopeKeys,
        unmetAtStart,
      ),
    );

    boardCounts.set(primary.channelLabel, (boardCounts.get(primary.channelLabel) || 0) + st.runs);

    const stageHasPartialTiming = !st.group.minsKnown;
    if (stageHasPartialTiming) hasPartialTiming = true;
    const stageMinutes = Math.round(st.group.effectiveMins * st.runs);
    const stageUec = st.group.uec * st.runs;
    totalMinutes += stageMinutes;
    totalEstimatedUec += stageUec;

    // Build rep gains breakdown
    const repGains = st.group.perPlayerReps.map((rr) => {
      const gained = st.repGainedByScope.get(rr.scopeKey) || rr.amount * st.runs;
      const startRep = st.startRepSnapshot.get(rr.scopeKey) ?? 0;
      const endRep = startRep + gained;
      return {
        scopeKey: rr.scopeKey,
        factionId: rr.factionId,
        factionName: rr.factionName,
        scopeName: rr.scopeName,
        gained,
        endRep,
        targetRep: targetRepByScope.get(rr.scopeKey),
        isGoalTrack: goalScopeKeys.has(rr.scopeKey),
      };
    });

    // Build human-friendly stage title
    const completedGoals = st.milestones.filter((m) => m.isGoalCompleted);
    const goalMilestones = st.milestones.filter((m) =>
      goals.some((g) => g.factionId === m.factionId && g.scopeName === m.scopeName),
    );

    let title: string;
    if (primary.onceOnly) {
      title = `Complete Certification · ${primary.mission.title}`;
    } else if (completedGoals.length === 1) {
      const m = completedGoals[0];
      title = `Unlock ${m.factionName} ${m.toRankName}`;
    } else if (completedGoals.length > 1) {
      title = `Unlock ${completedGoals.map((m) => `${m.factionName} ${m.toRankName}`).join(' & ')}`;
    } else if (goalMilestones.length > 0) {
      const m = goalMilestones[0];
      title = `Push ${m.factionName} → ${m.toRankName}`;
    } else {
      const focusNames = Array.from(st.focusGoalKeys)
        .map((sk) => goals.find((g) => g.scopeKey === sk)?.factionName)
        .filter(Boolean);
      title =
        focusNames.length > 0
          ? `Build ${focusNames.join(' & ')} Standing`
          : `Prerequisite Standing Grind`;
    }

    const focusGoalLabels = Array.from(st.focusGoalKeys)
      .map((sk) => {
        const g = goals.find((x) => x.scopeKey === sk);
        return g ? `${g.factionName} (${g.scopeName})` : null;
      })
      .filter((x): x is string => Boolean(x));

    return {
      stageNumber: idx + 1,
      title,
      focusGoalLabels,
      primary,
      runs: st.runs,
      estimatedMinutes: stageMinutes,
      hasPartialTiming: stageHasPartialTiming,
      estimatedUec: stageUec,
      repGains,
      alternatives,
      milestones: st.milestones,
    };
  });

  // Check remaining unmet goals
  const unmetAfterPlan: UnlockGoalStatus[] = [];
  for (const g of goals) {
    if (g.met) continue;
    const finalRep = simRep.get(g.scopeKey) ?? g.currentMinRep;
    if (g.unachievableReason || finalRep < g.targetMinRep) {
      unmetAfterPlan.push({
        ...g,
        currentMinRep: finalRep,
        repRemaining: Math.max(0, g.targetMinRep - finalRep),
      });
    }
  }

  const primaryBoards = Array.from(boardCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([name]) => name);

  return {
    stages,
    totalRuns,
    totalMinutes,
    hasPartialTiming,
    totalEstimatedUec,
    complete: unmetAfterPlan.length === 0,
    unmetAfterPlan,
    primaryBoards,
    usedOnceOnlyCount,
  };
}

/**
 * Builds a complete, multi-stage reputation grind plan to unlock `targetMission`
 * from the player's current ranks (or default ranks when `simulateFromDefault` is set).
 */
export function buildUnlockPathPlan(
  targetMission: MissionDefinition,
  allMissions: MissionDefinition[],
  factionsById: Map<string, FactionDefinition>,
  userRanks: Record<string, string>,
  options: RepPlannerOptions,
): UnlockPathPlan {
  const effectiveUserRanks = options.simulateFromDefault ? {} : userRanks;

  // Build baseline simulated rep map across all scopes
  const baseSimRep = new Map<string, number>();
  for (const fac of factionsById.values()) {
    for (const sc of fac.scopes) {
      const { rank } = getUserRankByIds(fac.id, sc.id, factionsById, effectiveUserRanks);
      const defaultRank = sc.ranks[sc.defaultRankIndex] || sc.ranks[0];
      baseSimRep.set(
        makeScopeKey(fac.id, sc.id),
        rank?.minReputation ?? defaultRank?.minReputation ?? 0,
      );
    }
  }

  // Evaluate each rank requirement on targetMission
  const goals: UnlockGoalStatus[] = (targetMission.rankRequirements || []).map((req) => {
    const { scope, rank: userRank } = getUserRankByIds(
      req.factionId,
      req.scopeId,
      factionsById,
      effectiveUserRanks,
    );
    const currentRankIndex = userRank?.rankIndex ?? 0;
    const currentRankName = userRank?.name ?? 'Applicant';
    const currentMinRep = userRank?.minReputation ?? 0;
    const targetRankObj = scope?.ranks.find((r) => r.id === req.minRankId);
    const targetMinRep = targetRankObj?.minReputation ?? 0;
    const scopeKey = makeScopeKey(req.factionId, req.scopeId);

    let met = false;
    let unachievableReason: string | undefined;
    if (req.comparison === 'eq') {
      met = currentRankIndex === req.minRankIndex;
      if (currentRankIndex > req.minRankIndex) {
        unachievableReason = `Current rank (${currentRankName}) exceeds exact requirement (${req.minRankName}).`;
      }
    } else if (req.comparison === 'lte') {
      met = currentRankIndex <= req.minRankIndex;
      if (!met) {
        unachievableReason = `Requires ${req.minRankName} or lower — cannot be reached by gaining rep.`;
      }
    } else if (req.comparison === 'range' && req.maxRankIndex != null) {
      met = currentRankIndex >= req.minRankIndex && currentRankIndex <= req.maxRankIndex;
      if (currentRankIndex > req.maxRankIndex) {
        unachievableReason = `Current rank (${currentRankName}) is above the maximum rank (${req.maxRankName}).`;
      }
    } else {
      met = currentRankIndex >= req.minRankIndex;
    }

    return {
      requirement: req,
      scopeKey,
      factionId: req.factionId,
      factionName: req.factionName,
      scopeId: req.scopeId,
      scopeName: req.scopeName,
      currentRankName,
      currentRankIndex,
      currentMinRep,
      targetRankName: req.minRankName,
      targetRankIndex: req.minRankIndex,
      targetMinRep,
      repRemaining: met ? 0 : Math.max(0, targetMinRep - currentMinRep),
      met,
      unachievableReason,
    };
  });

  const alreadyEligible = goals.every((g) => g.met);

  // Filter global candidate pool by lawfulOnly & cargoCap
  const basePool = allMissions.filter((m) => {
    if (options.lawfulOnly && !m.lawful) return false;
    if (!missionMatchesCargoCap(m, options.cargoCap)) return false;
    return m.repRewards && m.repRewards.some((r) => r.amount > 0);
  });

  if (alreadyEligible) {
    return {
      alreadyEligible: true,
      simulatedFromDefault: Boolean(options.simulateFromDefault),
      goals,
      resolvedHub: {
        id: 'none',
        label: 'Already Eligible',
        isSingleLocation: true,
        primaryBoards: [],
      },
      availableHubs: [],
      stages: [],
      totalRuns: 0,
      totalMinutes: 0,
      hasPartialTiming: false,
      totalEstimatedUec: 0,
      complete: true,
      unmetAfterPlan: [],
      notes: [],
    };
  }

  // Infer operating star systems for each career board and guild from allMissions
  const { boardSystems, guildSystems } = buildInferredSystemsMaps(allMissions);
  const singleHubs = resolveSingleHubs(allMissions);

  // Evaluate each single location hub that has at least 1 relevant mission
  const unmetGoalScopeKeys = new Set(
    goals.filter((g) => !g.met && !g.unachievableReason).map((g) => g.scopeKey),
  );

  const hubResults: Array<{ hub: HubDefinition; sim: SimulationResult }> = [];
  for (const hub of singleHubs) {
    const hubPool = basePool.filter((m) => missionMatchesHub(m, hub, boardSystems, guildSystems));
    const hasRelevant = hubPool.some((m) =>
      m.repRewards.some(
        (r) => r.amount > 0 && unmetGoalScopeKeys.has(makeScopeKey(r.factionId, r.scopeId)),
      ),
    );
    if (!hasRelevant) continue;

    const sim = runSimulationForPool(goals, hubPool, factionsById, baseSimRep, options);
    if (sim.stages.length > 0) {
      hubResults.push({ hub, sim });
    }
  }

  // Rank single hubs: complete plans first, then fastest time (or fewest runs)
  hubResults.sort((a, b) => {
    if (a.sim.complete !== b.sim.complete) return a.sim.complete ? -1 : 1;
    if (options.strategy === 'fewest_runs') {
      if (a.sim.totalRuns !== b.sim.totalRuns) return a.sim.totalRuns - b.sim.totalRuns;
      return a.sim.totalMinutes - b.sim.totalMinutes;
    }
    if (a.sim.totalMinutes !== b.sim.totalMinutes) return a.sim.totalMinutes - b.sim.totalMinutes;
    return a.sim.totalRuns - b.sim.totalRuns;
  });

  const availableHubs: HubSummaryOption[] = hubResults.map(({ hub, sim }) => ({
    id: hub.id,
    label: hub.label,
    system: hub.system,
    region: hub.region,
    canComplete: sim.complete,
    totalRuns: sim.totalRuns,
    totalMinutes: sim.totalMinutes,
    primaryBoards: sim.primaryBoards,
  }));

  // Resolve requested hub
  let chosenSim: SimulationResult;
  let resolvedHub: UnlockPathPlan['resolvedHub'];

  if (options.hubId === 'all') {
    chosenSim = runSimulationForPool(goals, basePool, factionsById, baseSimRep, options);
    resolvedHub = {
      id: 'all',
      label: 'All Systems & Boards',
      isSingleLocation: false,
      primaryBoards: chosenSim.primaryBoards,
    };
  } else if (options.hubId === 'best_single') {
    const bestCompleteSingle = hubResults.find((h) => h.sim.complete);
    if (bestCompleteSingle) {
      chosenSim = bestCompleteSingle.sim;
      resolvedHub = {
        id: bestCompleteSingle.hub.id,
        label: bestCompleteSingle.hub.label,
        isSingleLocation: true,
        primaryBoards: bestCompleteSingle.sim.primaryBoards,
      };
    } else {
      // Fallback to multi-system if no single hub can complete all tracks
      const allSim = runSimulationForPool(goals, basePool, factionsById, baseSimRep, options);
      if (allSim.complete || !hubResults[0]) {
        chosenSim = allSim;
        resolvedHub = {
          id: 'all',
          label: 'Multi-Location Required',
          isSingleLocation: false,
          primaryBoards: allSim.primaryBoards,
        };
      } else {
        chosenSim = hubResults[0].sim;
        resolvedHub = {
          id: hubResults[0].hub.id,
          label: hubResults[0].hub.label,
          isSingleLocation: true,
          primaryBoards: hubResults[0].sim.primaryBoards,
        };
      }
    }
  } else {
    const matched = hubResults.find((h) => h.hub.id === options.hubId);
    if (matched) {
      chosenSim = matched.sim;
      resolvedHub = {
        id: matched.hub.id,
        label: matched.hub.label,
        isSingleLocation: true,
        primaryBoards: matched.sim.primaryBoards,
      };
    } else {
      const hubDef = singleHubs.find((h) => h.id === options.hubId);
      const hubPool = hubDef
        ? basePool.filter((m) => missionMatchesHub(m, hubDef, boardSystems, guildSystems))
        : basePool;
      chosenSim = runSimulationForPool(goals, hubPool, factionsById, baseSimRep, options);
      resolvedHub = {
        id: options.hubId,
        label: hubDef?.label || 'Selected Location',
        isSingleLocation: true,
        primaryBoards: chosenSim.primaryBoards,
      };
    }
  }

  // Contextual tactical notes
  const notes: string[] = [];
  if (resolvedHub.isSingleLocation && chosenSim.complete) {
    const boardsText =
      chosenSim.primaryBoards.length > 0 ? ` via ${chosenSim.primaryBoards.join(' + ')}` : '';
    notes.push(`Full grind stays in ${resolvedHub.label}${boardsText} — no cross-system travel required.`);
  } else if (!resolvedHub.isSingleLocation && chosenSim.complete && options.hubId === 'best_single') {
    notes.push(
      'No single planet/system has contracts for every required track, so this plan combines locations.',
    );
  }
  if (chosenSim.usedOnceOnlyCount > 0) {
    notes.push(
      `Includes ${chosenSim.usedOnceOnlyCount} one-time certification contract${
        chosenSim.usedOnceOnlyCount === 1 ? '' : 's'
      } needed to open higher tiers.`,
    );
  }
  if (!chosenSim.complete && options.cargoCap !== 'any') {
    notes.push(
      'Some required tracks could not be completed under your current cargo size cap — try raising Max Cargo to Any Ship.',
    );
  }
  if (!chosenSim.complete && options.lawfulOnly) {
    notes.push(
      'Lawful Only is enabled — some tracks may require unlawful contracts to progress.',
    );
  }
  if (chosenSim.hasPartialTiming) {
    notes.push(
      'Some contracts lack Data.p4k duration estimates (~22m fallback used for time totals).',
    );
  }

  return {
    alreadyEligible: false,
    simulatedFromDefault: Boolean(options.simulateFromDefault),
    goals,
    resolvedHub,
    availableHubs,
    stages: chosenSim.stages,
    totalRuns: chosenSim.totalRuns,
    totalMinutes: chosenSim.totalMinutes,
    hasPartialTiming: chosenSim.hasPartialTiming,
    totalEstimatedUec: chosenSim.totalEstimatedUec,
    complete: chosenSim.complete,
    unmetAfterPlan: chosenSim.unmetAfterPlan,
    notes,
  };
}
