import type {
  BlueprintDefinition,
  FactionDefinition,
  MissionDefinition,
  MissionRankRequirement,
  ReputationRankDefinition,
  ReputationScopeDefinition,
  UserProgressionState,
} from '../types';

export function makeScopeKey(factionId: string, scopeId: string): string {
  return `${factionId}::${scopeId}`;
}

export function getUserRankForScope(
  faction: FactionDefinition | undefined,
  scope: ReputationScopeDefinition | undefined,
  userRanks: Record<string, string>,
): ReputationRankDefinition | undefined {
  if (!faction || !scope || scope.ranks.length === 0) return undefined;
  const savedRankId = userRanks[makeScopeKey(faction.id, scope.id)];
  if (savedRankId) {
    const found = scope.ranks.find((r) => r.id === savedRankId);
    if (found) return found;
  }
  return scope.ranks[scope.defaultRankIndex] || scope.ranks[0];
}

export function getUserRankByIds(
  factionId: string,
  scopeId: string,
  factionsById: Map<string, FactionDefinition>,
  userRanks: Record<string, string>,
): {
  faction?: FactionDefinition;
  scope?: ReputationScopeDefinition;
  rank?: ReputationRankDefinition;
} {
  const faction = factionsById.get(factionId);
  const scope = faction?.scopes.find((s) => s.id === scopeId);
  const rank = getUserRankForScope(faction, scope, userRanks);
  return { faction, scope, rank };
}

export interface RankRequirementCheck {
  requirement: MissionRankRequirement;
  userRankName: string;
  userRankIndex: number;
  met: boolean;
  label: string;
}

export interface MissionEligibilityResult {
  eligible: boolean;
  checks: RankRequirementCheck[];
}

export function formatRequirementShortLabel(req: MissionRankRequirement): string {
  if (req.comparison === 'eq') return `${req.minRankName} only`;
  if (req.comparison === 'lte') return `≤ ${req.minRankName}`;
  if (req.comparison === 'range' && req.maxRankName) {
    return `${req.minRankName} – ${req.maxRankName}`;
  }
  return `${req.minRankName}+`;
}

export function evaluateMissionEligibility(
  mission: MissionDefinition,
  factionsById: Map<string, FactionDefinition>,
  userRanks: Record<string, string>,
): MissionEligibilityResult {
  if (!mission.rankRequirements || mission.rankRequirements.length === 0) {
    return { eligible: true, checks: [] };
  }

  const checks: RankRequirementCheck[] = mission.rankRequirements.map((req) => {
    const { rank } = getUserRankByIds(req.factionId, req.scopeId, factionsById, userRanks);
    const userRankIndex = rank?.rankIndex ?? 0;
    const userRankName = rank?.name ?? 'Applicant';

    let met = false;
    if (req.comparison === 'eq') {
      met = userRankIndex === req.minRankIndex;
    } else if (req.comparison === 'lte') {
      met = userRankIndex <= req.minRankIndex;
    } else if (req.comparison === 'range' && req.maxRankIndex != null) {
      met = userRankIndex >= req.minRankIndex && userRankIndex <= req.maxRankIndex;
    } else {
      met = userRankIndex >= req.minRankIndex;
    }

    return {
      requirement: req,
      userRankName,
      userRankIndex,
      met,
      label: formatRequirementShortLabel(req),
    };
  });

  return {
    eligible: checks.every((c) => c.met),
    checks,
  };
}

export interface BlueprintEligibilitySummary {
  totalMissions: number;
  eligibleMissions: number;
  isOpenToUser: boolean;
  lowestRankName?: string;
}

export function evaluateBlueprintEligibility(
  blueprint: BlueprintDefinition,
  missionsById: Map<string, MissionDefinition>,
  factionsById: Map<string, FactionDefinition>,
  userRanks: Record<string, string>,
): BlueprintEligibilitySummary {
  let totalMissions = 0;
  let eligibleMissions = 0;
  let bestRankIndex = Infinity;
  let lowestRankName: string | undefined;

  for (const src of blueprint.missionSources) {
    const mission = missionsById.get(src.missionId);
    if (!mission) continue;
    totalMissions++;
    const res = evaluateMissionEligibility(mission, factionsById, userRanks);
    if (res.eligible) eligibleMissions++;

    if (mission.rankRequirements.length === 0) {
      if (-1 < bestRankIndex) {
        bestRankIndex = -1;
        lowestRankName = 'Any Rank';
      }
    } else {
      // Highest required rank across this mission's requirements represents the barrier to run it
      let missionBarrier = -1;
      let barrierName = mission.rankRequirements[0].minRankName;
      for (const req of mission.rankRequirements) {
        if (req.minRankIndex > missionBarrier) {
          missionBarrier = req.minRankIndex;
          barrierName = req.minRankName;
        }
      }
      if (missionBarrier < bestRankIndex) {
        bestRankIndex = missionBarrier;
        lowestRankName = barrierName;
      }
    }
  }

  return {
    totalMissions,
    eligibleMissions,
    isOpenToUser: eligibleMissions > 0,
    lowestRankName,
  };
}

export interface ComputedQualityBonus {
  propertyKey: string;
  propertyName: string;
  multiplier: number;
  deltaPercent: number;
}

/**
 * Computes aggregated stat multipliers across all recipe ingredient slots at a given
 * material quality (0..1000), matching Star Citizen's multiplicative slot modifier formula.
 */
export function computeRecipeQualityBonuses(
  blueprint: BlueprintDefinition,
  quality: number,
): ComputedQualityBonus[] {
  const clampedQ = Math.max(0, Math.min(1000, quality));
  const combined = new Map<string, { propertyName: string; multiplier: number }>();

  for (const slot of blueprint.recipe) {
    for (const mod of slot.modifiers) {
      const span = mod.endQuality - mod.startQuality;
      const t =
        span > 0
          ? Math.max(0, Math.min(1, (clampedQ - mod.startQuality) / span))
          : 1;
      const value = mod.modifierAtStart + t * (mod.modifierAtEnd - mod.modifierAtStart);
      const prev = combined.get(mod.propertyKey);
      if (prev) {
        prev.multiplier *= value;
      } else {
        combined.set(mod.propertyKey, {
          propertyName: mod.propertyName,
          multiplier: value,
        });
      }
    }
  }

  return Array.from(combined.entries())
    .map(([propertyKey, info]) => ({
      propertyKey,
      propertyName: info.propertyName,
      multiplier: info.multiplier,
      deltaPercent: (info.multiplier - 1) * 100,
    }))
    .sort((a, b) => a.propertyName.localeCompare(b.propertyName));
}

export function formatCraftTime(seconds: number): string {
  if (!seconds || seconds <= 0) return 'Instant';
  const hrs = Math.floor(seconds / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  const secs = Math.round(seconds % 60);
  const parts: string[] = [];
  if (hrs > 0) parts.push(`${hrs}H`);
  if (mins > 0) parts.push(`${mins}M`);
  if (secs > 0 && hrs === 0) parts.push(`${secs}S`);
  return parts.join(' ') || 'Instant';
}

export function formatDropOddsLabel(poolSize: number, weight: number, totalWeight: number, chance: number): string {
  if (poolSize <= 1 && chance >= 0.99) return 'ALWAYS THIS ONE';
  const prob = totalWeight > 0 ? (weight / totalWeight) * chance : chance;
  if (Math.abs(weight - 1) < 0.001 && Math.abs(totalWeight - poolSize) < 0.001 && chance >= 0.99) {
    return `1 OF ${poolSize}`;
  }
  return `${Math.round(prob * 100)}% (1 OF ${poolSize})`;
}

export const DEFAULT_PROGRESSION_STATE: UserProgressionState = {
  reputationRanks: {},
  ownedBlueprints: {},
  huntingBlueprints: [],
};
