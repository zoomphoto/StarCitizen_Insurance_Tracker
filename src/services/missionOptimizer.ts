import type {
  BlueprintDefinition,
  MissionDefinition,
  OwnedBlueprintEntry,
} from '../types';
import { getMissionPayoutInfo, getMissionRepAmount } from './progression';
import type { CompanionLocation, CompanionTrackedMission } from './telemetryBridge';

export interface EnrichedLiveMission {
  live: CompanionTrackedMission;
  catalogMission?: MissionDefinition;
  missionSlug?: string;
  estimatedPayoutUec: number | null;
  payoutLabel: string;
  repTotal: number;
  haulingMaxScu: number | null;
  unownedBlueprints: BlueprintDefinition[];
  huntedBlueprints: BlueprintDefinition[];
  proximityTier: 0 | 1 | 2 | 3;
  proximityLabel: string;
  clusterName: string;
  targetLocation: string;
  minutesRemaining: number | null;
}

export interface RouteStopGroup {
  clusterName: string;
  proximityTier: 0 | 1 | 2 | 3;
  proximityLabel: string;
  missions: EnrichedLiveMission[];
  totalEstimatedUec: number;
  totalRep: number;
  totalHaulingScu: number;
  huntedBlueprintCount: number;
  earliestDeadlineMs: number | null;
}

interface PlanetaryCluster {
  name: string;
  system: string;
  keywords: string[];
}

const PLANETARY_CLUSTERS: PlanetaryCluster[] = [
  {
    name: 'Hurston Sector',
    system: 'Stanton',
    keywords: ['hurston', 'lorville', 'everus harbor', 'arial', 'aberdeen', 'magda', 'ita', 'hur-l'],
  },
  {
    name: 'Crusader Sector',
    system: 'Stanton',
    keywords: ['crusader', 'orison', 'seraphim station', 'cellin', 'daymar', 'yela', 'grim hex', 'cru-l'],
  },
  {
    name: 'ArcCorp Sector',
    system: 'Stanton',
    keywords: ['arccorp', 'area18', 'baijini point', 'lyria', 'wala', 'arc-l'],
  },
  {
    name: 'microTech Sector',
    system: 'Stanton',
    keywords: ['microtech', 'new babbage', 'port tressler', 'calliope', 'clio', 'euterpe', 'mic-l'],
  },
  {
    name: 'Pyro Core',
    system: 'Pyro',
    keywords: ['pyro', 'monox', 'bloom', 'terminus', 'ruin station', 'checkmate', 'orbituary', 'patch city', 'gaslight'],
  },
  {
    name: 'Nyx / Levski',
    system: 'Nyx',
    keywords: ['nyx', 'levski', 'delamar'],
  },
];

function normalizeKey(s: string): string {
  return s.trim().toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

export function buildMissionLookup(missions: MissionDefinition[]) {
  const byId = new Map<string, MissionDefinition>();
  const byDebug = new Map<string, MissionDefinition>();
  const byTitle = new Map<string, MissionDefinition[]>();

  for (const m of missions) {
    byId.set(m.id.toLowerCase(), m);
    if (m.debugName) {
      byDebug.set(m.debugName.toLowerCase(), m);
    }
    const normTitle = normalizeKey(m.title);
    if (normTitle && !m.title.startsWith('~')) {
      const list = byTitle.get(normTitle);
      if (list) list.push(m);
      else byTitle.set(normTitle, [m]);
    }
  }
  return { byId, byDebug, byTitle };
}

export function matchCatalogMission(
  live: CompanionTrackedMission,
  lookup: ReturnType<typeof buildMissionLookup>,
): MissionDefinition | undefined {
  const cid = live.contract_id.trim().toLowerCase();
  if (cid) {
    const exactId = lookup.byId.get(cid) ?? lookup.byDebug.get(cid);
    if (exactId) return exactId;
  }

  const normTitle = normalizeKey(live.title);
  if (normTitle) {
    const candidates = lookup.byTitle.get(normTitle);
    if (candidates && candidates.length > 0) {
      const giverNorm = normalizeKey(live.giver_name);
      if (giverNorm) {
        const giverMatch = candidates.find(
          (c) =>
            normalizeKey(c.factionName || '').includes(giverNorm) ||
            normalizeKey(c.missionGiver || '').includes(giverNorm),
        );
        if (giverMatch) return giverMatch;
      }
      return candidates[0];
    }
  }

  return undefined;
}

function detectCluster(tokens: string[], catalogMission?: MissionDefinition): {
  clusterName: string;
  systemName: string | null;
} {
  const lowerTokens = tokens.map((t) => t.toLowerCase());
  for (const cluster of PLANETARY_CLUSTERS) {
    if (
      lowerTokens.some((tok) => cluster.keywords.some((kw) => tok.includes(kw) || kw.includes(tok)))
    ) {
      return { clusterName: cluster.name, systemName: cluster.system };
    }
  }
  if (catalogMission?.regions && catalogMission.regions.length > 0) {
    const reg = catalogMission.regions[0];
    const lowerReg = reg.toLowerCase();
    for (const cluster of PLANETARY_CLUSTERS) {
      if (cluster.keywords.some((kw) => lowerReg.includes(kw))) {
        return { clusterName: cluster.name, systemName: cluster.system };
      }
    }
    return { clusterName: reg, systemName: catalogMission.systems[0] ?? null };
  }
  if (catalogMission?.systems && catalogMission.systems.length > 0) {
    return {
      clusterName: `${catalogMission.systems[0]} System`,
      systemName: catalogMission.systems[0],
    };
  }
  return { clusterName: 'Unassigned Sector', systemName: null };
}

function computeProximity(
  live: CompanionTrackedMission,
  playerLocation: CompanionLocation | null,
  catalogMission?: MissionDefinition,
): { tier: 0 | 1 | 2 | 3; label: string; clusterName: string; targetLocation: string } {
  const detected = live.detected_locations;
  const targetLocation =
    detected[detected.length - 1] ||
    catalogMission?.regions?.[0] ||
    catalogMission?.systems?.[0] ||
    'Location TBD';
  const missionCluster = detectCluster(detected, catalogMission);

  if (!playerLocation || playerLocation.hierarchy.length === 0) {
    return {
      tier: 3,
      label: targetLocation,
      clusterName: missionCluster.clusterName,
      targetLocation,
    };
  }

  const playerNames = playerLocation.hierarchy.map((n) => n.display_name.toLowerCase());
  const localSite = playerNames[playerNames.length - 1] || '';
  const playerSystem = playerNames[0] || '';
  const playerCluster = detectCluster(playerNames);

  if (
    localSite &&
    detected.some((d) => {
      const dl = d.toLowerCase();
      return dl === localSite || localSite.includes(dl) || dl.includes(localSite);
    })
  ) {
    return {
      tier: 0,
      label: 'At Location',
      clusterName: missionCluster.clusterName,
      targetLocation,
    };
  }

  if (
    missionCluster.clusterName !== 'Unassigned Sector' &&
    playerCluster.clusterName === missionCluster.clusterName
  ) {
    return {
      tier: 1,
      label: 'Local Sector',
      clusterName: missionCluster.clusterName,
      targetLocation,
    };
  }

  if (
    playerSystem &&
    missionCluster.systemName &&
    missionCluster.systemName.toLowerCase() === playerSystem
  ) {
    return {
      tier: 2,
      label: `Same System (${missionCluster.systemName})`,
      clusterName: missionCluster.clusterName,
      targetLocation,
    };
  }

  return {
    tier: 3,
    label: missionCluster.systemName ? `${missionCluster.systemName} System` : targetLocation,
    clusterName: missionCluster.clusterName,
    targetLocation,
  };
}

export function enrichLiveMissions(
  liveMissions: CompanionTrackedMission[],
  playerLocation: CompanionLocation | null,
  catalogMissions: MissionDefinition[],
  missionSlugById: Map<string, string>,
  blueprints: BlueprintDefinition[],
  ownedBlueprints: Record<string, OwnedBlueprintEntry>,
  huntingBlueprints: string[],
  nowMs: number,
): EnrichedLiveMission[] {
  const lookup = buildMissionLookup(catalogMissions);
  const bpById = new Map(blueprints.map((b) => [b.id, b]));
  const huntedSet = new Set(huntingBlueprints);

  return liveMissions.map((live) => {
    const catalogMission = matchCatalogMission(live, lookup);
    const missionSlug = catalogMission
      ? missionSlugById.get(catalogMission.id) || catalogMission.id
      : undefined;

    let estimatedPayoutUec: number | null = null;
    let payoutLabel = 'Variable / Unlisted';
    let repTotal = 0;
    let haulingMaxScu: number | null = null;
    const unownedBlueprints: BlueprintDefinition[] = [];
    const huntedBps: BlueprintDefinition[] = [];

    if (catalogMission) {
      const payout = getMissionPayoutInfo(catalogMission);
      estimatedPayoutUec = payout.amount ?? null;
      payoutLabel = payout.amount ? `${payout.isEstimated ? '~' : ''}${payout.amount.toLocaleString('en-US')} aUEC` : 'Variable';
      repTotal = getMissionRepAmount(catalogMission);
      haulingMaxScu = catalogMission.hauling?.maxScu ?? catalogMission.hauling?.minScu ?? null;

      for (const drop of catalogMission.blueprintDrops || []) {
        const bp = bpById.get(drop.blueprintId);
        if (!bp) continue;
        if (!ownedBlueprints[bp.id]) {
          unownedBlueprints.push(bp);
        }
        if (huntedSet.has(bp.id)) {
          huntedBps.push(bp);
        }
      }
    }

    const prox = computeProximity(live, playerLocation, catalogMission);
    const minutesRemaining =
      live.ends_at_unix_ms !== null
        ? Math.max(0, Math.round((live.ends_at_unix_ms - nowMs) / 60_000))
        : null;

    return {
      live,
      catalogMission,
      missionSlug,
      estimatedPayoutUec,
      payoutLabel,
      repTotal,
      haulingMaxScu,
      unownedBlueprints,
      huntedBlueprints: huntedBps,
      proximityTier: prox.tier,
      proximityLabel: prox.label,
      clusterName: prox.clusterName,
      targetLocation: prox.targetLocation,
      minutesRemaining,
    };
  });
}

export function buildOptimizedRoute(enriched: EnrichedLiveMission[]): RouteStopGroup[] {
  const active = enriched.filter((m) => m.live.status === 'active');
  const map = new Map<string, RouteStopGroup>();

  for (const item of active) {
    const existing = map.get(item.clusterName);
    if (existing) {
      existing.missions.push(item);
      existing.proximityTier = Math.min(existing.proximityTier, item.proximityTier) as 0 | 1 | 2 | 3;
      if (item.proximityTier <= existing.proximityTier) {
        existing.proximityLabel = item.proximityLabel;
      }
      existing.totalEstimatedUec += item.estimatedPayoutUec ?? 0;
      existing.totalRep += item.repTotal;
      existing.totalHaulingScu += item.haulingMaxScu ?? 0;
      existing.huntedBlueprintCount += item.huntedBlueprints.length;
      if (item.live.ends_at_unix_ms !== null) {
        existing.earliestDeadlineMs =
          existing.earliestDeadlineMs === null
            ? item.live.ends_at_unix_ms
            : Math.min(existing.earliestDeadlineMs, item.live.ends_at_unix_ms);
      }
    } else {
      map.set(item.clusterName, {
        clusterName: item.clusterName,
        proximityTier: item.proximityTier,
        proximityLabel: item.proximityLabel,
        missions: [item],
        totalEstimatedUec: item.estimatedPayoutUec ?? 0,
        totalRep: item.repTotal,
        totalHaulingScu: item.haulingMaxScu ?? 0,
        huntedBlueprintCount: item.huntedBlueprints.length,
        earliestDeadlineMs: item.live.ends_at_unix_ms,
      });
    }
  }

  const groups = Array.from(map.values());
  for (const g of groups) {
    g.missions.sort((a, b) => {
      if (a.live.pinned !== b.live.pinned) return a.live.pinned ? -1 : 1;
      const ta = a.live.ends_at_unix_ms ?? Number.MAX_SAFE_INTEGER;
      const tb = b.live.ends_at_unix_ms ?? Number.MAX_SAFE_INTEGER;
      if (ta !== tb) return ta - tb;
      return (b.estimatedPayoutUec ?? 0) - (a.estimatedPayoutUec ?? 0);
    });
  }

  groups.sort((a, b) => {
    const aPinned = a.missions.some((m) => m.live.pinned);
    const bPinned = b.missions.some((m) => m.live.pinned);
    if (aPinned !== bPinned) return aPinned ? -1 : 1;
    if (a.proximityTier !== b.proximityTier) return a.proximityTier - b.proximityTier;
    const ta = a.earliestDeadlineMs ?? Number.MAX_SAFE_INTEGER;
    const tb = b.earliestDeadlineMs ?? Number.MAX_SAFE_INTEGER;
    if (ta !== tb) return ta - tb;
    return b.totalEstimatedUec - a.totalEstimatedUec;
  });

  return groups;
}
