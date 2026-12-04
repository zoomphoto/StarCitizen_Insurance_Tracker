import type {
  RsiHangarPledgeShip,
  RsiHangarSyncResult,
  RsiPledgeInfo,
  RsiSyncProgress,
  TrackedShip,
} from '../types';
import {
  inferManufacturerFromName,
  shipsMatchSameModel,
  type WikiVehicleSummary,
} from './wikiApi';

const CHANNEL_OUT = 'HANGAR_LEDGER_TO_EXT';
const CHANNEL_IN = 'HANGAR_LEDGER_FROM_EXT';

let reqCounter = 0;
function nextRequestId(): string {
  reqCounter += 1;
  return `hl-req-${Date.now()}-${reqCounter}`;
}

export interface ExtensionPingResult {
  installed: boolean;
  version?: string;
}

export interface RsiSessionStatus {
  connected: boolean;
  loggedIn: boolean;
  handle?: string;
  displayName?: string;
  version?: string;
  error?: string;
}

export function onExtensionReady(callback: (version?: string) => void): () => void {
  const handler = (event: MessageEvent) => {
    if (event.source !== window) return;
    const data = event.data;
    if (data && data.channel === CHANNEL_IN && data.type === 'EXT_READY') {
      callback(data.version);
    }
  };
  window.addEventListener('message', handler);
  return () => window.removeEventListener('message', handler);
}

export function pingExtension(timeoutMs = 700): Promise<ExtensionPingResult> {
  return new Promise((resolve) => {
    const requestId = nextRequestId();
    let settled = false;

    const timer = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      window.removeEventListener('message', handler);
      resolve({ installed: false });
    }, timeoutMs);

    const handler = (event: MessageEvent) => {
      if (event.source !== window) return;
      const data = event.data;
      if (!data || data.channel !== CHANNEL_IN) return;
      if (data.type === 'PONG' && data.requestId === requestId) {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        window.removeEventListener('message', handler);
        resolve({ installed: true, version: data.version });
      }
    };

    window.addEventListener('message', handler);
    window.postMessage(
      { channel: CHANNEL_OUT, type: 'PING', requestId },
      window.location.origin,
    );
  });
}

export function checkRsiSession(timeoutMs = 15000): Promise<RsiSessionStatus> {
  return new Promise((resolve) => {
    const requestId = nextRequestId();
    let settled = false;

    const timer = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      window.removeEventListener('message', handler);
      resolve({
        connected: false,
        loggedIn: false,
        error: 'Timed out waiting for Hangar Ledger Connect extension.',
      });
    }, timeoutMs);

    const handler = (event: MessageEvent) => {
      if (event.source !== window) return;
      const data = event.data;
      if (!data || data.channel !== CHANNEL_IN) return;
      if (data.type === 'SESSION_STATUS' && data.requestId === requestId) {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        window.removeEventListener('message', handler);
        resolve({
          connected: Boolean(data.connected),
          loggedIn: Boolean(data.loggedIn),
          handle: data.handle,
          displayName: data.displayName,
          version: data.version,
          error: data.error,
        });
      }
    };

    window.addEventListener('message', handler);
    window.postMessage(
      { channel: CHANNEL_OUT, type: 'CHECK_SESSION', requestId },
      window.location.origin,
    );
  });
}

export function syncRsiHangar(
  onProgress?: (progress: RsiSyncProgress) => void,
): Promise<RsiHangarSyncResult> {
  return new Promise((resolve) => {
    const requestId = nextRequestId();
    let settled = false;

    // Generous timeout for massive hangars (up to 3 minutes)
    const timer = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      window.removeEventListener('message', handler);
      resolve({
        loggedIn: false,
        pagesScanned: 0,
        totalPledges: 0,
        ships: [],
        syncedAt: new Date().toISOString(),
        error: 'RSI Hangar sync timed out. Make sure the extension is enabled and try again.',
      });
    }, 180_000);

    const handler = (event: MessageEvent) => {
      if (event.source !== window) return;
      const data = event.data;
      if (!data || data.channel !== CHANNEL_IN || data.requestId !== requestId) return;

      if (data.type === 'SYNC_PROGRESS' && data.progress) {
        onProgress?.(data.progress as RsiSyncProgress);
        return;
      }

      if (data.type === 'SYNC_RESULT' && data.result) {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        window.removeEventListener('message', handler);
        resolve(data.result as RsiHangarSyncResult);
      }
    };

    window.addEventListener('message', handler);
    window.postMessage(
      { channel: CHANNEL_OUT, type: 'SYNC_HANGAR', requestId },
      window.location.origin,
    );
  });
}

export function abortRsiSync(): void {
  window.postMessage(
    { channel: CHANNEL_OUT, type: 'ABORT_SYNC' },
    window.location.origin,
  );
}

/**
 * Cleans up RSI pledge ship titles for reliable model matching.
 */
export function cleanRsiShipTitle(rawTitle: string): string {
  return rawTitle
    .replace(/\s*\([^)]*edition[^)]*\)/gi, '')
    .replace(/\s*-\s*(warbond|lti|iae|ilw|invictus|best in show).*$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function toRsiPledgeInfo(ship: RsiHangarPledgeShip, syncedAt: string): RsiPledgeInfo {
  return {
    pledgeId: ship.pledgeId,
    pledgeName: ship.pledgeName,
    shipTitle: ship.shipTitle,
    manufacturer: ship.manufacturer,
    insurance: ship.insurance,
    pledgeDate: ship.pledgeDate,
    meltValue: ship.meltValue,
    syncedAt,
    inHangar: true,
  };
}

export interface MatchedPledgeShip {
  pledgeShip: RsiHangarPledgeShip;
  existingShip: TrackedShip;
  alreadyMarked: boolean;
}

export interface NewPledgeShipCandidate {
  pledgeShip: RsiHangarPledgeShip;
  resolvedName: string;
  manufacturer: string;
  role: string;
  shipUuid?: string;
}

export interface PledgeReconcilePlan {
  matched: MatchedPledgeShip[];
  newShips: NewPledgeShipCandidate[];
  missingFromHangar: TrackedShip[];
}

function findWikiMatch(
  shipTitle: string,
  wikiCatalog: WikiVehicleSummary[],
): WikiVehicleSummary | undefined {
  const cleaned = cleanRsiShipTitle(shipTitle);
  // 1. Exact case-insensitive match
  const exact = wikiCatalog.find(
    (v) =>
      v.name.toLowerCase() === cleaned.toLowerCase() ||
      v.displayName.toLowerCase() === cleaned.toLowerCase(),
  );
  if (exact) return exact;

  // 2. Normalized model match using wikiApi's matching logic
  return wikiCatalog.find(
    (v) => shipsMatchSameModel(v.name, cleaned) || shipsMatchSameModel(v.displayName, cleaned),
  );
}

/**
 * Matches pulled RSI Hangar pledged ships against the user's current Hangar Ledger fleet
 * and Wiki vehicle catalog.
 */
export function buildPledgeReconcilePlan(
  pledgeShips: RsiHangarPledgeShip[],
  existingShips: TrackedShip[],
  wikiCatalog: WikiVehicleSummary[],
): PledgeReconcilePlan {
  const matched: MatchedPledgeShip[] = [];
  const newShips: NewPledgeShipCandidate[] = [];
  const claimedShipIds = new Set<string>();
  const claimedPledgeKeys = new Set<string>();

  // Pass 1: Match ships that were already linked to the exact same pledgeId
  for (const ps of pledgeShips) {
    const exactLink = existingShips.find(
      (es) => !claimedShipIds.has(es.id) && es.rsiPledge?.pledgeId === ps.pledgeId,
    );
    if (exactLink) {
      claimedShipIds.add(exactLink.id);
      claimedPledgeKeys.add(ps.key);
      matched.push({
        pledgeShip: ps,
        existingShip: exactLink,
        alreadyMarked: Boolean(exactLink.rsiPledge?.inHangar),
      });
    }
  }

  // Pass 2: Match remaining pledge ships by ship model name / Wiki UUID
  for (const ps of pledgeShips) {
    if (claimedPledgeKeys.has(ps.key)) continue;

    const cleanedTitle = cleanRsiShipTitle(ps.shipTitle);
    const wikiMatch = findWikiMatch(cleanedTitle, wikiCatalog);

    const modelMatch = existingShips.find((es) => {
      if (claimedShipIds.has(es.id)) return false;
      if (wikiMatch && es.shipUuid && es.shipUuid === wikiMatch.uuid) return true;
      if (shipsMatchSameModel(es.name, cleanedTitle)) return true;
      if (wikiMatch && shipsMatchSameModel(es.name, wikiMatch.name)) return true;
      return false;
    });

    if (modelMatch) {
      claimedShipIds.add(modelMatch.id);
      claimedPledgeKeys.add(ps.key);
      matched.push({
        pledgeShip: ps,
        existingShip: modelMatch,
        alreadyMarked: Boolean(modelMatch.rsiPledge?.inHangar),
      });
    } else {
      const cleanedMfr =
        wikiMatch?.manufacturer ||
        (ps.manufacturer ? ps.manufacturer.replace(/\s*\([A-Z0-9]+\)\s*$/, '').trim() : '') ||
        inferManufacturerFromName(cleanedTitle);

      newShips.push({
        pledgeShip: ps,
        resolvedName: wikiMatch?.displayName || cleanedTitle,
        manufacturer: cleanedMfr || 'Unknown Manufacturer',
        role: wikiMatch?.role || ps.kind || 'Ship',
        shipUuid: wikiMatch?.uuid,
      });
    }
  }

  // Pass 3: Detect ships previously marked as In RSI Hangar that didn't show up in this fresh scan
  const seenPledgeIds = new Set(pledgeShips.map((p) => p.pledgeId));
  const missingFromHangar = existingShips.filter(
    (es) =>
      es.rsiPledge?.inHangar &&
      !claimedShipIds.has(es.id) &&
      !seenPledgeIds.has(es.rsiPledge.pledgeId),
  );

  return {
    matched,
    newShips,
    missingFromHangar,
  };
}
