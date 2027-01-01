import type {
  BlueprintDefinition,
  BlueprintIngredientSlot,
  BlueprintQualityBand,
  BlueprintQualityModifier,
  FactionDefinition,
  MissionCargoLootGroup,
  MissionCargoLootSourceKind,
  MissionDefinition,
  MissionRankRequirement,
  ReputationRankDefinition,
  ReputationScopeDefinition,
  UserProgressionState,
} from '../types';

export function makeScopeKey(factionId: string, scopeId: string): string {
  return `${factionId}::${scopeId}`;
}

/**
 * Returns every faction/guild ID associated with a mission:
 * primary contractor, parent guild, rank requirement factions, and positive rep-reward factions.
 */
export function getMissionAssociatedFactionIds(mission: MissionDefinition): Set<string> {
  const fids = new Set<string>();
  if (mission.factionId) fids.add(mission.factionId);
  if (mission.guildFactionId) fids.add(mission.guildFactionId);
  for (const req of mission.rankRequirements) {
    if (req.factionId) fids.add(req.factionId);
  }
  for (const rep of mission.repRewards) {
    if (rep.factionId && rep.amount > 0) fids.add(rep.factionId);
  }
  return fids;
}

export function missionMatchesFaction(mission: MissionDefinition, factionId: string): boolean {
  if (mission.factionId === factionId || mission.guildFactionId === factionId) return true;
  if (mission.rankRequirements.some((r) => r.factionId === factionId)) return true;
  if (mission.repRewards.some((r) => r.factionId === factionId && r.amount > 0)) return true;
  return false;
}

/**
 * Returns positive rep gained from a mission, optionally narrowed to a specific faction/scope.
 */
export function getMissionRepAmount(
  mission: MissionDefinition,
  factionId?: string,
  scopeId?: string,
): number {
  let sum = 0;
  for (const rr of mission.repRewards) {
    if (rr.amount <= 0) continue;
    if (factionId && factionId !== 'all' && rr.factionId !== factionId) continue;
    if (scopeId && scopeId !== 'all' && rr.scopeId !== scopeId) continue;
    sum += rr.amount;
  }
  return sum;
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

export type QualityPreset = 'min' | 'base' | 'mid' | 'max';
export type SliderMode = 'snap' | 'free';

/**
 * Returns valid quantization bands for a slot, filtered to values >= slot.minQuality.
 */
export function getEligibleBandsForSlot(slot: BlueprintIngredientSlot): BlueprintQualityBand[] {
  const bands = slot.qualityBands || [];
  if (bands.length === 0) return [];
  const eligible = bands.filter((b) => b.value >= slot.minQuality);
  return eligible.length > 0 ? eligible : bands;
}

/**
 * Finds the band whose mapped value is nearest to the requested quality (or exact band).
 */
export function snapQualityToBand(
  quality: number,
  bands: BlueprintQualityBand[],
): BlueprintQualityBand | null {
  if (!bands || bands.length === 0) return null;
  let best = bands[0];
  let bestDist = Math.abs(quality - best.value);
  for (let i = 1; i < bands.length; i++) {
    const dist = Math.abs(quality - bands[i].value);
    if (dist < bestDist) {
      best = bands[i];
      bestDist = dist;
    }
  }
  return best;
}

/**
 * Finds the matching quantization band label for a given quality (in Snap mode or Free mode).
 */
export function findBandForQuality(
  quality: number,
  bands: BlueprintQualityBand[] | undefined,
): BlueprintQualityBand | null {
  if (!bands || bands.length === 0) return null;
  const exact = bands.find((b) => b.value === quality);
  if (exact) return exact;
  const inRange = bands.find((b) => quality >= b.start && quality <= b.end);
  return inRange || snapQualityToBand(quality, bands);
}

/**
 * Computes a preset quality value for an individual ingredient slot, honoring Snap mode bands.
 */
export function getPresetQualityForSlot(
  slot: BlueprintIngredientSlot,
  preset: QualityPreset,
  mode: SliderMode,
): number {
  const minQ = Math.max(0, slot.minQuality || 0);
  const bands = getEligibleBandsForSlot(slot);

  if (mode === 'snap' && bands.length > 0) {
    if (preset === 'min') return bands[0].value;
    if (preset === 'max') return bands[bands.length - 1].value;
    if (preset === 'base') {
      // Closest band to quality 500
      return (snapQualityToBand(500, bands) || bands[0]).value;
    }
    // 'mid' (50% of band steps, e.g. B4)
    const midIdx = Math.floor((bands.length - 1) / 2);
    return bands[midIdx].value;
  }

  if (preset === 'min') return minQ;
  if (preset === 'max') return 1000;
  if (preset === 'base') return Math.max(minQ, 500);
  return Math.round((minQ + 1000) / 2);
}

/**
 * Evaluates a single BlueprintQualityModifier (piecewise linear multiplier OR stepped additive integer)
 * at a given material quality (0..1000).
 */
export function evaluateModifierAtQuality(
  mod: BlueprintQualityModifier,
  quality: number,
): number {
  const q = Math.max(0, Math.min(1000, quality));
  const ranges = mod.ranges || [];
  if (ranges.length === 0) return mod.mode === 'additive' ? 0 : 1;

  // Find matching range (inclusive), or bridge gaps like 500 -> 501 cleanly
  let seg = ranges.find((r) => q >= r.startQuality && q <= r.endQuality);
  if (!seg) {
    if (q < ranges[0].startQuality) {
      seg = ranges[0];
    } else if (q > ranges[ranges.length - 1].endQuality) {
      seg = ranges[ranges.length - 1];
    } else {
      // Pick the first range whose endQuality >= q
      seg = ranges.find((r) => q <= r.endQuality) || ranges[ranges.length - 1];
    }
  }

  const span = seg.endQuality - seg.startQuality;
  const t = span > 0 ? Math.max(0, Math.min(1, (q - seg.startQuality) / span)) : 0;
  const rawVal = seg.startValue + t * (seg.endValue - seg.startValue);
  return mod.mode === 'additive' ? Math.round(rawVal) : rawVal;
}

export function formatAdditiveValue(val: number, unit?: string): string {
  const rounded = Math.round(val);
  const sign = rounded >= 0 ? '+' : '';
  if (!unit) return `${sign}${rounded}`;
  const plural = Math.abs(rounded) === 1 ? unit : unit.endsWith('s') ? unit : `${unit}s`;
  return `${sign}${rounded} ${plural}`;
}

export function formatModifierValueDisplay(mod: BlueprintQualityModifier, value: number): {
  primary: string;
  secondary?: string;
  tone: 'positive' | 'negative' | 'neutral';
} {
  if (mod.mode === 'additive') {
    const rounded = Math.round(value);
    return {
      primary: formatAdditiveValue(rounded, mod.unit),
      tone: rounded > 0 ? 'positive' : rounded < 0 ? 'negative' : 'neutral',
    };
  }
  const deltaPct = (value - 1) * 100;
  const sign = deltaPct >= 0 ? '+' : '';
  return {
    primary: `${sign}${deltaPct.toFixed(1)}%`,
    secondary: `×${value.toFixed(3)}`,
    tone: deltaPct > 0.05 ? 'positive' : deltaPct < -0.05 ? 'negative' : 'neutral',
  };
}

/**
 * Formats human-readable bracket/curve legend beneath a slot's modifier readout.
 * e.g. "Q: 0–1000 · ×0.8–1.2 · Base: 500" or "0–249: -2 pips | 250–499: -1 pip | ..."
 */
export function formatModifierLegend(mod: BlueprintQualityModifier): string {
  const ranges = mod.ranges || [];
  if (ranges.length === 0) return '';

  if (mod.mode === 'additive') {
    return ranges
      .map((r) => {
        const val =
          r.startValue === r.endValue
            ? formatAdditiveValue(r.startValue, mod.unit)
            : `${formatAdditiveValue(r.startValue, mod.unit)}..${formatAdditiveValue(r.endValue, mod.unit)}`;
        return `${r.startQuality}–${r.endQuality}: ${val}`;
      })
      .join(' | ');
  }

  const first = ranges[0];
  const last = ranges[ranges.length - 1];
  const baseSeg = ranges.find(
    (r) =>
      (r.startValue <= 1 && r.endValue >= 1) ||
      (r.startValue >= 1 && r.endValue <= 1),
  );
  let baseQuality: number | null = null;
  if (baseSeg) {
    if (Math.abs(baseSeg.endValue - 1) < 0.001) baseQuality = baseSeg.endQuality;
    else if (Math.abs(baseSeg.startValue - 1) < 0.001) baseQuality = baseSeg.startQuality;
    else if (baseSeg.endValue !== baseSeg.startValue) {
      const t = (1 - baseSeg.startValue) / (baseSeg.endValue - baseSeg.startValue);
      baseQuality = Math.round(baseSeg.startQuality + t * (baseSeg.endQuality - baseSeg.startQuality));
    }
  }

  return `Q: ${first.startQuality}–${last.endQuality} · ×${first.startValue}–${last.endValue}${
    baseQuality != null ? ` · Base: ${baseQuality}` : ''
  }`;
}

export interface ComputedCraftedStat {
  propertyKey: string;
  propertyName: string;
  mode: 'linear' | 'additive';
  unit?: string;
  /** Multiplicative factor (for linear) or integer sum (for additive) */
  value: number;
  deltaPercent: number;
}

/**
 * Computes combined crafted stat effects across all ingredient slots using each slot's
 * independent material quality. Multiplicative properties multiply across slots;
 * additive properties (like Power Pips) sum across slots.
 */
export function computeRecipeQualityBonuses(
  blueprint: BlueprintDefinition,
  slotQualities: number[],
): ComputedCraftedStat[] {
  const combined = new Map<
    string,
    { propertyName: string; mode: 'linear' | 'additive'; unit?: string; value: number }
  >();

  blueprint.recipe.forEach((slot, idx) => {
    const q = slotQualities[idx] ?? 500;
    for (const mod of slot.modifiers) {
      const val = evaluateModifierAtQuality(mod, q);
      const prev = combined.get(mod.propertyKey);
      if (prev) {
        if (mod.mode === 'additive') prev.value += val;
        else prev.value *= val;
      } else {
        combined.set(mod.propertyKey, {
          propertyName: mod.propertyName,
          mode: mod.mode,
          unit: mod.unit,
          value: val,
        });
      }
    }
  });

  return Array.from(combined.entries())
    .map(([propertyKey, info]) => ({
      propertyKey,
      propertyName: info.propertyName,
      mode: info.mode,
      unit: info.unit,
      value: info.value,
      deltaPercent: info.mode === 'linear' ? (info.value - 1) * 100 : 0,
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

export function formatMinutesShort(minutes: number | undefined): string {
  if (!minutes || minutes <= 0) return 'None';
  if (minutes < 60) {
    const rounded = Math.round(minutes * 10) / 10;
    return `${rounded}m`;
  }
  const hrs = Math.floor(minutes / 60);
  const mins = Math.round(minutes % 60);
  return mins > 0 ? `${hrs}h ${mins}m` : `${hrs}h`;
}

export function getMissionPayoutInfo(mission: MissionDefinition): {
  amount?: number;
  isEstimated: boolean;
  uecPerHour?: number;
  repPerHour?: number;
  totalRep: number;
} {
  const totalRep = mission.repRewards.reduce((sum, r) => sum + (r.amount > 0 ? r.amount : 0), 0);
  const amount = mission.rewardUec || mission.estimatedRewardUec;
  const isEstimated = !mission.rewardUec && Boolean(mission.estimatedRewardUec);
  const mins = mission.estimatedMinutes;
  const uecPerHour =
    amount && mins && mins > 0
      ? Math.round((amount * (60 / mins)) / 500) * 500
      : undefined;
  const repPerHour =
    totalRep > 0 && mins && mins > 0
      ? Math.round(totalRep * (60 / mins))
      : undefined;
  return { amount, isEstimated, uecPerHour, repPerHour, totalRep };
}

export interface RankCalculatorRow {
  rank: ReputationRankDefinition;
  startsAt: number;
  xpToNext: number | null;
  missionsNeeded: number | null;
  isMin: boolean;
  isMax: boolean;
  isUserRank: boolean;
}

/**
 * Builds the rank progression breakdown table for a given reputation scope
 * and per-mission XP gain (already divided by crew size if multicrew).
 */
export function buildRankCalculatorRows(
  scope: ReputationScopeDefinition,
  xpPerMission: number,
  options?: {
    minRankId?: string;
    maxRankId?: string;
    userRankId?: string;
  },
): RankCalculatorRow[] {
  // Show non-negative progression ranks (skip negative hostile ranks unless user is currently in one)
  const positiveRanks = scope.ranks.filter(
    (r) => r.minReputation >= 0 || r.id === options?.userRankId || r.id === options?.minRankId,
  );
  const list = positiveRanks.length > 0 ? positiveRanks : scope.ranks;

  return list.map((rank, idx) => {
    const next = list[idx + 1];
    const xpToNext = next ? Math.max(0, next.minReputation - rank.minReputation) : null;
    const missionsNeeded =
      xpToNext != null && xpPerMission > 0 ? Math.ceil(xpToNext / xpPerMission) : null;
    return {
      rank,
      startsAt: rank.minReputation,
      xpToNext,
      missionsNeeded,
      isMin: options?.minRankId === rank.id,
      isMax: options?.maxRankId === rank.id,
      isUserRank: options?.userRankId === rank.id,
    };
  });
}

export function getFactionInitials(name: string | undefined): string {
  if (!name) return 'SC';
  const words = name
    .replace(/[^A-Za-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) return 'SC';
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return `${words[0][0]}${words[1][0]}`.toUpperCase();
}

export const DEFAULT_PROGRESSION_STATE: UserProgressionState = {
  reputationRanks: {},
  ownedBlueprints: {},
  huntingBlueprints: [],
  starredMiningMaterials: [],
};

// ============================================================================
// Ship Cargo Loot Matching & Indexing (Salvage, Recover Cargo, Heist, Bounty)
// ============================================================================

const LOOT_MATERIAL_ALIASES: Record<string, string> = {
  aluminium: 'aluminum',
  rmc: 'recycledmaterialcomposite',
  recycledmaterialcomposite: 'recycledmaterialcomposite',
  widow: 'widow',
  etam: 'etam',
};

export function normalizeLootMaterialKey(raw: string): string {
  const cleaned = String(raw || '')
    .toLowerCase()
    .replace(/\((?:raw|ore)\)/g, '')
    .replace(/[^a-z0-9]+/g, '')
    .trim();
  return LOOT_MATERIAL_ALIASES[cleaned] || cleaned;
}

export const CARGO_LOOT_SOURCE_META: Record<
  MissionCargoLootSourceKind,
  {
    label: string;
    shortLabel: string;
    priority: number;
    badgeClass: string;
  }
> = {
  salvage: {
    label: 'Salvage Wreck Cargo',
    shortLabel: 'Salvage',
    priority: 0,
    badgeClass:
      'border-fd-vermilion/45 bg-fd-vermilion/12 text-fd-vermilion dark:border-fd-vermilion/50 dark:bg-fd-vermilion/20 dark:text-orange-300',
  },
  heist: {
    label: 'Ship Heist Cargo',
    shortLabel: 'Ship Heist',
    priority: 1,
    badgeClass:
      'border-amber-600/45 bg-amber-500/15 text-amber-800 dark:border-amber-400/45 dark:bg-amber-400/18 dark:text-amber-300',
  },
  recover_cargo: {
    label: 'Derelict Cargo Ship',
    shortLabel: 'Cargo Recovery',
    priority: 2,
    badgeClass:
      'border-fd-olive/45 bg-fd-olive/12 text-fd-olive dark:border-fd-olive-pale/45 dark:bg-fd-olive/28 dark:text-fd-cream',
  },
  bounty: {
    label: 'Bounty Target Cargo',
    shortLabel: 'Bounty',
    priority: 3,
    badgeClass:
      'border-sky-600/40 bg-sky-500/12 text-sky-800 dark:border-sky-400/45 dark:bg-sky-400/18 dark:text-sky-300',
  },
  combat: {
    label: 'Hostile Ship Cargo',
    shortLabel: 'Combat',
    priority: 4,
    badgeClass:
      'border-slate-400/50 bg-slate-500/12 text-slate-700 dark:border-fd-khaki/40 dark:bg-fd-steel/70 dark:text-fd-khaki',
  },
};

export interface MissionCargoLootMatch {
  mission: MissionDefinition;
  matchedGroups: MissionCargoLootGroup[];
  primarySourceKind: MissionCargoLootSourceKind;
  bestChancePct: number;
  maxBoxes?: number;
  maxFillPct?: number;
}

export interface LootableMaterialSummary {
  key: string;
  name: string;
  missionCount: number;
  salvageCount: number;
}

export function formatMissionCargoFill(group: MissionCargoLootGroup): string | null {
  if (group.minFillPct == null && group.maxFillPct == null) return null;
  const lo = group.minFillPct ?? 0;
  const hi = group.maxFillPct ?? lo;
  return lo === hi ? `${hi}% cargo fill` : `${lo}–${hi}% cargo fill`;
}

export function buildMissionLootIndex(missions: MissionDefinition[]): {
  byMaterialKey: Map<string, MissionCargoLootMatch[]>;
  materials: LootableMaterialSummary[];
} {
  const byMaterialKey = new Map<string, MissionCargoLootMatch[]>();
  const displayNameByKey = new Map<string, string>();

  for (const mission of missions) {
    if (!mission.cargoLoot || mission.cargoLoot.length === 0) continue;

    // Group matching loot groups per material for this mission
    const perMat = new Map<string, { name: string; groups: MissionCargoLootGroup[] }>();
    for (const group of mission.cargoLoot) {
      for (const item of group.items) {
        const key = normalizeLootMaterialKey(item.name);
        if (!key) continue;
        if (!displayNameByKey.has(key)) displayNameByKey.set(key, item.name);
        let entry = perMat.get(key);
        if (!entry) {
          entry = { name: item.name, groups: [] };
          perMat.set(key, entry);
        }
        if (!entry.groups.includes(group)) {
          entry.groups.push(group);
        }
      }
    }

    for (const [key, entry] of perMat) {
      let bestChancePct = 0;
      let maxBoxes: number | undefined;
      let maxFillPct: number | undefined;
      let primarySourceKind: MissionCargoLootSourceKind = entry.groups[0].sourceKind;

      for (const g of entry.groups) {
        if (
          CARGO_LOOT_SOURCE_META[g.sourceKind].priority <
          CARGO_LOOT_SOURCE_META[primarySourceKind].priority
        ) {
          primarySourceKind = g.sourceKind;
        }
        if (g.maxFillPct != null) {
          maxFillPct = maxFillPct != null ? Math.max(maxFillPct, g.maxFillPct) : g.maxFillPct;
        }
        for (const it of g.items) {
          if (normalizeLootMaterialKey(it.name) !== key) continue;
          if (it.chancePct > bestChancePct) bestChancePct = it.chancePct;
          if (it.boxes != null) {
            maxBoxes = maxBoxes != null ? Math.max(maxBoxes, it.boxes) : it.boxes;
          }
        }
      }

      let list = byMaterialKey.get(key);
      if (!list) {
        list = [];
        byMaterialKey.set(key, list);
      }
      list.push({
        mission,
        matchedGroups: entry.groups,
        primarySourceKind,
        bestChancePct,
        ...(maxBoxes != null ? { maxBoxes } : {}),
        ...(maxFillPct != null ? { maxFillPct } : {}),
      });
    }
  }

  for (const list of byMaterialKey.values()) {
    list.sort((a, b) => {
      const pa = CARGO_LOOT_SOURCE_META[a.primarySourceKind].priority;
      const pb = CARGO_LOOT_SOURCE_META[b.primarySourceKind].priority;
      if (pa !== pb) return pa - pb;
      if ((b.maxBoxes ?? 0) !== (a.maxBoxes ?? 0)) return (b.maxBoxes ?? 0) - (a.maxBoxes ?? 0);
      if (b.bestChancePct !== a.bestChancePct) return b.bestChancePct - a.bestChancePct;
      if ((b.maxFillPct ?? 0) !== (a.maxFillPct ?? 0)) {
        return (b.maxFillPct ?? 0) - (a.maxFillPct ?? 0);
      }
      return a.mission.title.localeCompare(b.mission.title);
    });
  }

  const materials: LootableMaterialSummary[] = Array.from(byMaterialKey.entries())
    .map(([key, list]) => ({
      key,
      name: displayNameByKey.get(key) || key,
      missionCount: list.length,
      salvageCount: list.filter((m) => m.primarySourceKind === 'salvage').length,
    }))
    .sort((a, b) => a.name.localeCompare(b.name));

  return { byMaterialKey, materials };
}

export function getMissionLootMaterialNames(mission: MissionDefinition): string[] {
  if (!mission.cargoLoot || mission.cargoLoot.length === 0) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const g of mission.cargoLoot) {
    for (const it of g.items) {
      const k = normalizeLootMaterialKey(it.name);
      if (k && !seen.has(k)) {
        seen.add(k);
        out.push(it.name);
      }
    }
  }
  return out;
}
