import type { User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  setDoc,
  writeBatch,
} from 'firebase/firestore';
import {
  deleteObject,
  getDownloadURL,
  ref,
  uploadBytes,
} from 'firebase/storage';
import type {
  AltPilotBlueprintSummary,
  CloudUserProfile,
  PilotProfile,
  PilotRosterState,
  ShipStockProfile,
  ShoppingListItem,
  TrackedShip,
  UserProgressionState,
} from '../types';
import { getFirebaseServices } from './firebase';
import { isAllowedImageMimeType, isValidUserScreenshotPath } from './security';
import { ensureShipSlugs } from './slugs';
import { isValidPilotId, PRIMARY_PILOT_ID, sanitizePilotRoster } from './storage';

export interface CloudRsiMeta {
  handle?: string;
  displayName?: string;
  lastSyncedAt?: string;
  pledgeCount?: number;
}

export interface CloudHangarData {
  ships: TrackedShip[];
  shoppingList: ShoppingListItem[];
  rsiMeta?: CloudRsiMeta;
  progression?: UserProgressionState;
  stockCache: Record<string, ShipStockProfile>;
  hasCloudData: boolean;
}

/**
 * Recursively strips `undefined` values because Firestore rejects `undefined` fields.
 */
function stripUndefined<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) => stripUndefined(item)) as unknown as T;
  }
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v !== undefined) {
        out[k] = stripUndefined(v);
      }
    }
    return out as T;
  }
  return value;
}

function dataUrlToBlob(dataUrl: string): { blob: Blob; contentType: string; ext: string } {
  const match = dataUrl.match(/^data:([^;]+);base64,(.+)$/);
  if (!match) {
    throw new Error('Invalid image data URL.');
  }
  const contentType = (match[1] || '').trim().toLowerCase();
  if (!isAllowedImageMimeType(contentType)) {
    throw new Error('Unsupported image format. Only PNG, JPEG, and WebP screenshots are allowed.');
  }
  const base64 = match[2];
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const ext =
    contentType === 'image/png' ? 'png' : contentType === 'image/webp' ? 'webp' : 'jpg';
  return {
    blob: new Blob([bytes], { type: contentType }),
    contentType,
    ext,
  };
}

function sanitizeStorageKey(id: string): string {
  return id.replace(/[^a-zA-Z0-9_-]/g, '_');
}

function isAltPilot(pilotId: string | undefined): pilotId is string {
  return Boolean(pilotId && pilotId !== PRIMARY_PILOT_ID && isValidPilotId(pilotId));
}

function getPilotShipsCollection(
  db: NonNullable<ReturnType<typeof getFirebaseServices>>['db'],
  uid: string,
  pilotId: string = PRIMARY_PILOT_ID,
) {
  return isAltPilot(pilotId)
    ? collection(db, 'users', uid, 'pilots', pilotId, 'ships')
    : collection(db, 'users', uid, 'ships');
}

function getPilotShipDoc(
  db: NonNullable<ReturnType<typeof getFirebaseServices>>['db'],
  uid: string,
  shipId: string,
  pilotId: string = PRIMARY_PILOT_ID,
) {
  return isAltPilot(pilotId)
    ? doc(db, 'users', uid, 'pilots', pilotId, 'ships', shipId)
    : doc(db, 'users', uid, 'ships', shipId);
}

function getPilotMetaStateDoc(
  db: NonNullable<ReturnType<typeof getFirebaseServices>>['db'],
  uid: string,
  pilotId: string = PRIMARY_PILOT_ID,
) {
  return isAltPilot(pilotId)
    ? doc(db, 'users', uid, 'pilots', pilotId, 'meta', 'state')
    : doc(db, 'users', uid, 'meta', 'state');
}

function buildScreenshotStoragePath(
  uid: string,
  shipId: string,
  ext: string,
  pilotId: string = PRIMARY_PILOT_ID,
): string {
  const safeShip = sanitizeStorageKey(shipId);
  if (isAltPilot(pilotId)) {
    return `users/${uid}/screenshots/p_${sanitizeStorageKey(pilotId)}_${safeShip}.${ext}`;
  }
  return `users/${uid}/screenshots/${safeShip}.${ext}`;
}

/**
 * Uploads a ship's base64 screenshot data URL to Firebase Storage under
 * `users/{uid}/screenshots/{shipId}.{ext}` (or `p_{pilotId}_{shipId}.{ext}` for alts)
 * and returns the updated ship object with `screenshotUrl` and `screenshotStoragePath` populated.
 */
export async function uploadShipScreenshotIfNeeded(
  uid: string,
  ship: TrackedShip,
  pilotId: string = PRIMARY_PILOT_ID,
): Promise<TrackedShip> {
  if (!ship.screenshotDataUrl || !ship.screenshotDataUrl.startsWith('data:image/')) {
    return ship;
  }

  const services = getFirebaseServices();
  if (!services) return ship;

  const { blob, contentType, ext } = dataUrlToBlob(ship.screenshotDataUrl);
  const storagePath = buildScreenshotStoragePath(uid, ship.id, ext, pilotId);
  const fileRef = ref(services.storage, storagePath);

  await uploadBytes(fileRef, blob, {
    contentType,
    cacheControl: 'private, max-age=3600',
  });
  const downloadUrl = await getDownloadURL(fileRef);

  return {
    ...ship,
    screenshotUrl: downloadUrl,
    screenshotStoragePath: storagePath,
    screenshotDataUrl: undefined,
  };
}

/**
 * Converts a TrackedShip into a compact Firestore-safe document (never storing huge base64 blobs).
 */
function toFirestoreShipDoc(ship: TrackedShip): Record<string, unknown> {
  const copy: TrackedShip = { ...ship };
  delete copy.screenshotDataUrl;
  return stripUndefined(copy) as unknown as Record<string, unknown>;
}

/**
 * Loads all ships and meta state (shopping list + RSI sync metadata + progression)
 * for a specific pilot (`primary` or an alt `pilotId`) from Firestore.
 */
export async function loadCloudHangar(
  uid: string,
  pilotId: string = PRIMARY_PILOT_ID,
): Promise<CloudHangarData> {
  const services = getFirebaseServices();
  if (!services) {
    return { ships: [], shoppingList: [], stockCache: {}, hasCloudData: false };
  }

  const shipsCol = getPilotShipsCollection(services.db, uid, pilotId);
  const metaRef = getPilotMetaStateDoc(services.db, uid, pilotId);
  const stockCacheRef = doc(services.db, 'users', uid, 'meta', 'stockCache');

  const [shipsSnap, metaSnap, stockSnap] = await Promise.all([
    getDocs(shipsCol),
    getDoc(metaRef),
    getDoc(stockCacheRef).catch(() => null),
  ]);

  const loadedShips: TrackedShip[] = [];
  shipsSnap.forEach((docSnap) => {
    const data = docSnap.data() as TrackedShip;
    if (data && data.name) {
      loadedShips.push({
        ...data,
        id: data.id || docSnap.id,
        items: Array.isArray(data.items) ? data.items : [],
      });
    }
  });

  // Sort deterministically by most recently updated first
  loadedShips.sort((a, b) => {
    const bt = Date.parse(b.updatedAt || b.savedAt || '') || 0;
    const at = Date.parse(a.updatedAt || a.savedAt || '') || 0;
    return bt - at;
  });

  const metaData = metaSnap.exists() ? metaSnap.data() : null;
  const shoppingList = Array.isArray(metaData?.shoppingList)
    ? (metaData.shoppingList as ShoppingListItem[])
    : [];
  const rsiMeta = metaData?.rsiMeta as CloudRsiMeta | undefined;
  const rawProg = metaData?.progression as Partial<UserProgressionState> | undefined;
  const progression: UserProgressionState | undefined =
    rawProg && typeof rawProg === 'object'
      ? {
          reputationRanks:
            rawProg.reputationRanks && typeof rawProg.reputationRanks === 'object'
              ? rawProg.reputationRanks
              : {},
          ownedBlueprints:
            rawProg.ownedBlueprints && typeof rawProg.ownedBlueprints === 'object'
              ? rawProg.ownedBlueprints
              : {},
          huntingBlueprints: Array.isArray(rawProg.huntingBlueprints)
            ? rawProg.huntingBlueprints.filter((x): x is string => typeof x === 'string')
            : [],
          starredMiningMaterials: Array.isArray(rawProg.starredMiningMaterials)
            ? rawProg.starredMiningMaterials.filter((x): x is string => typeof x === 'string')
            : [],
          ...(typeof rawProg.lastLogScanAt === 'string'
            ? { lastLogScanAt: rawProg.lastLogScanAt }
            : {}),
        }
      : undefined;

  const stockCache: Record<string, ShipStockProfile> = {};
  if (stockSnap && stockSnap.exists()) {
    const rawProfiles = stockSnap.data()?.profiles;
    if (rawProfiles && typeof rawProfiles === 'object') {
      for (const [uuid, prof] of Object.entries(
        rawProfiles as Record<string, Partial<ShipStockProfile>>,
      )) {
        if (prof && typeof prof.uuid === 'string' && Array.isArray(prof.stockComponents)) {
          stockCache[uuid] = prof as ShipStockProfile;
        }
      }
    }
  }

  const hasCloudData = loadedShips.length > 0 || metaSnap.exists();

  return {
    ships: ensureShipSlugs(loadedShips),
    shoppingList,
    rsiMeta,
    progression,
    stockCache,
    hasCloudData,
  };
}

/**
 * Loads the user's multi-pilot roster from `users/{uid}/meta/pilots`.
 */
export async function loadCloudPilotRoster(
  uid: string,
  fallbackPrimaryHandle = '',
): Promise<PilotRosterState | null> {
  const services = getFirebaseServices();
  if (!services) return null;

  const rosterRef = doc(services.db, 'users', uid, 'meta', 'pilots');
  const snap = await getDoc(rosterRef);
  if (!snap.exists()) return null;
  return sanitizePilotRoster(snap.data(), fallbackPrimaryHandle);
}

/**
 * Persists the user's multi-pilot roster to `users/{uid}/meta/pilots`.
 */
export async function saveCloudPilotRoster(
  uid: string,
  roster: PilotRosterState,
): Promise<void> {
  const services = getFirebaseServices();
  if (!services) return;

  const rosterRef = doc(services.db, 'users', uid, 'meta', 'pilots');
  await setDoc(
    rosterRef,
    stripUndefined({
      pilots: roster.pilots,
      activePilotId: roster.activePilotId,
      updatedAt: new Date().toISOString(),
    }),
  );
}

/**
 * Fetches lightweight owned-blueprint sets for all non-active pilots so BlueprintsView
 * can show cross-alt ownership hints ("Owned by photonglitch") without loading every alt's ships.
 */
export async function loadCloudAltPilotBlueprints(
  uid: string,
  pilots: PilotProfile[],
  excludePilotId: string,
): Promise<AltPilotBlueprintSummary[]> {
  const services = getFirebaseServices();
  if (!services) return [];

  const targets = pilots.filter((p) => p.id !== excludePilotId);
  if (targets.length === 0) return [];

  const results = await Promise.all(
    targets.map(async (pilot): Promise<AltPilotBlueprintSummary | null> => {
      try {
        const metaSnap = await getDoc(getPilotMetaStateDoc(services.db, uid, pilot.id));
        if (!metaSnap.exists()) return null;
        const rawProg = metaSnap.data()?.progression as Partial<UserProgressionState> | undefined;
        const ownedObj =
          rawProg?.ownedBlueprints && typeof rawProg.ownedBlueprints === 'object'
            ? rawProg.ownedBlueprints
            : {};
        const ownedIds = new Set(Object.keys(ownedObj));
        if (ownedIds.size === 0) return null;
        return {
          pilotId: pilot.id,
          handle: pilot.handle || pilot.label || pilot.id,
          accent: pilot.accent,
          ownedBlueprintIds: ownedIds,
        };
      } catch {
        return null;
      }
    }),
  );

  return results.filter((r): r is AltPilotBlueprintSummary => r !== null);
}

/**
 * Deletes an alt pilot's Firestore ships, meta doc, and owned screenshots from Firebase.
 * Primary pilot cannot be deleted.
 */
export async function deleteAltPilotFromCloud(uid: string, pilotId: string): Promise<void> {
  const services = getFirebaseServices();
  if (!services || !isAltPilot(pilotId)) return;

  const shipsCol = getPilotShipsCollection(services.db, uid, pilotId);
  const metaRef = getPilotMetaStateDoc(services.db, uid, pilotId);
  const shipsSnap = await getDocs(shipsCol);

  const storagePaths = new Set<string>();
  shipsSnap.forEach((docSnap) => {
    const data = docSnap.data() as Partial<TrackedShip>;
    if (isValidUserScreenshotPath(uid, data.screenshotStoragePath)) {
      storagePaths.add(data.screenshotStoragePath!);
    }
  });

  const CHUNK_SIZE = 400;
  for (let i = 0; i < shipsSnap.docs.length; i += CHUNK_SIZE) {
    const chunk = shipsSnap.docs.slice(i, i + CHUNK_SIZE);
    const batch = writeBatch(services.db);
    for (const d of chunk) batch.delete(d.ref);
    await batch.commit();
  }

  await deleteDoc(metaRef).catch(() => {
    // Ignore if meta doc never existed
  });

  await Promise.all(
    Array.from(storagePaths).map(async (storagePath) => {
      try {
        await deleteObject(ref(services.storage, storagePath));
      } catch {
        // Ignore if already deleted
      }
    }),
  );
}

/**
 * Uploads any pending base64 screenshot to Firebase Storage and writes a single ship doc to Firestore.
 * Returns the updated TrackedShip (with `screenshotUrl` set if a screenshot was uploaded).
 */
export async function saveShipToCloud(
  uid: string,
  ship: TrackedShip,
  pilotId: string = PRIMARY_PILOT_ID,
): Promise<TrackedShip> {
  const services = getFirebaseServices();
  if (!services) return ship;

  const uploaded = await uploadShipScreenshotIfNeeded(uid, ship, pilotId);
  const shipRef = getPilotShipDoc(services.db, uid, uploaded.id, pilotId);
  await setDoc(shipRef, toFirestoreShipDoc(uploaded));
  return uploaded;
}

/**
 * Deletes a ship document from Firestore and its associated screenshot from Firebase Storage.
 */
export async function deleteShipFromCloud(
  uid: string,
  ship: TrackedShip,
  deleteStorageObject = true,
  pilotId: string = PRIMARY_PILOT_ID,
): Promise<void> {
  const services = getFirebaseServices();
  if (!services) return;

  const shipRef = getPilotShipDoc(services.db, uid, ship.id, pilotId);
  await deleteDoc(shipRef);

  if (deleteStorageObject && isValidUserScreenshotPath(uid, ship.screenshotStoragePath)) {
    try {
      await deleteObject(ref(services.storage, ship.screenshotStoragePath!));
    } catch {
      // Ignore if already deleted or missing
    }
  }
}

/**
 * Deletes multiple ship documents from Firestore in batches and cleans up any
 * Firebase Storage screenshots not still referenced by remaining ships.
 */
export async function deleteShipsFromCloud(
  uid: string,
  shipsToDelete: TrackedShip[],
  remainingStoragePaths: Set<string> = new Set(),
  pilotId: string = PRIMARY_PILOT_ID,
): Promise<void> {
  const services = getFirebaseServices();
  if (!services || shipsToDelete.length === 0) return;

  const CHUNK_SIZE = 400;
  for (let i = 0; i < shipsToDelete.length; i += CHUNK_SIZE) {
    const chunk = shipsToDelete.slice(i, i + CHUNK_SIZE);
    const batch = writeBatch(services.db);
    for (const ship of chunk) {
      batch.delete(getPilotShipDoc(services.db, uid, ship.id, pilotId));
    }
    await batch.commit();
  }

  const pathsToRemove = new Set<string>();
  for (const ship of shipsToDelete) {
    if (
      isValidUserScreenshotPath(uid, ship.screenshotStoragePath) &&
      !remainingStoragePaths.has(ship.screenshotStoragePath!)
    ) {
      pathsToRemove.add(ship.screenshotStoragePath!);
    }
  }

  await Promise.all(
    Array.from(pathsToRemove).map(async (storagePath) => {
      try {
        await deleteObject(ref(services.storage, storagePath));
      } catch {
        // Ignore if already deleted or missing
      }
    }),
  );
}

/**
 * Saves the pilot's shopping list, RSI sync metadata, and progression state into `meta/state`.
 * Uses top-level `mergeFields` (instead of deep `merge: true`) so removing keys inside nested maps
 * like `progression.ownedBlueprints` or `progression.reputationRanks` actually deletes them in Firestore.
 */
export async function saveCloudMeta(
  uid: string,
  shoppingList: ShoppingListItem[],
  rsiMeta?: CloudRsiMeta,
  progression?: UserProgressionState,
  pilotId: string = PRIMARY_PILOT_ID,
): Promise<void> {
  const services = getFirebaseServices();
  if (!services) return;

  const metaRef = getPilotMetaStateDoc(services.db, uid, pilotId);
  const payload = stripUndefined({
    shoppingList,
    rsiMeta,
    ...(progression ? { progression } : {}),
    updatedAt: new Date().toISOString(),
  });
  await setDoc(metaRef, payload, { mergeFields: Object.keys(payload) });
}

export async function saveCloudProgression(
  uid: string,
  progression: UserProgressionState,
  pilotId: string = PRIMARY_PILOT_ID,
): Promise<void> {
  const services = getFirebaseServices();
  if (!services) return;

  const metaRef = getPilotMetaStateDoc(services.db, uid, pilotId);
  const payload = stripUndefined({
    progression,
    updatedAt: new Date().toISOString(),
  });
  await setDoc(metaRef, payload, { mergeFields: Object.keys(payload) });
}

const MAX_CLOUD_STOCK_CACHE_BYTES = 750_000;

/**
 * Persists cached Wiki ship stock baselines to `users/{uid}/meta/stockCache`
 * so updates stick across browsers, devices, and cleared localStorage.
 * Stays safely under Firestore's 1 MB single-document limit by prioritizing fleet ships.
 */
export async function saveCloudStockCache(
  uid: string,
  stockCache: Record<string, ShipStockProfile>,
  fleetShips: TrackedShip[] = [],
): Promise<void> {
  const services = getFirebaseServices();
  if (!services) return;

  const fleetUuidSet = new Set(
    fleetShips.map((s) => s.shipUuid).filter((u): u is string => Boolean(u)),
  );
  const fleetNameSet = new Set(fleetShips.map((s) => s.name.trim().toLowerCase()));

  const entries = Object.entries(stockCache)
    .filter(([, p]) => Boolean(p && p.uuid && Array.isArray(p.stockComponents) && p.stockComponents.length > 0))
    .sort(([, a], [, b]) => {
      const aInFleet =
        fleetUuidSet.has(a.uuid) || fleetNameSet.has(a.name.trim().toLowerCase()) ? 0 : 1;
      const bInFleet =
        fleetUuidSet.has(b.uuid) || fleetNameSet.has(b.name.trim().toLowerCase()) ? 0 : 1;
      if (aInFleet !== bInFleet) return aInFleet - bInFleet;
      return (Date.parse(b.fetchedAt || '') || 0) - (Date.parse(a.fetchedAt || '') || 0);
    });

  const packed: Record<string, ShipStockProfile> = {};
  let approxBytes = 64;
  for (const [uuid, profile] of entries) {
    const clean = stripUndefined(profile);
    const size = JSON.stringify(clean).length + uuid.length + 8;
    if (approxBytes + size > MAX_CLOUD_STOCK_CACHE_BYTES) break;
    packed[uuid] = clean;
    approxBytes += size;
  }

  const stockCacheRef = doc(services.db, 'users', uid, 'meta', 'stockCache');
  await setDoc(stockCacheRef, {
    profiles: packed,
    updatedAt: new Date().toISOString(),
  });
}

/**
 * Uploads all ships (including any local base64 screenshots) and meta state for a pilot to Firebase.
 * Optionally prunes remote ship docs that are no longer in `ships` (useful on full snapshot restore).
 */
export async function syncFullHangarToCloud(
  uid: string,
  ships: TrackedShip[],
  shoppingList: ShoppingListItem[],
  rsiMeta?: CloudRsiMeta,
  pruneRemoved = false,
  progression?: UserProgressionState,
  pilotId: string = PRIMARY_PILOT_ID,
): Promise<TrackedShip[]> {
  const services = getFirebaseServices();
  if (!services) return ships;

  // Upload screenshots sequentially-in-small-batches to stay gentle on browser/network
  const processedShips: TrackedShip[] = [];
  for (const ship of ships) {
    try {
      const uploaded = await uploadShipScreenshotIfNeeded(uid, ship, pilotId);
      processedShips.push(uploaded);
    } catch (err) {
      console.warn(`Failed to upload screenshot for ${ship.name}:`, err);
      processedShips.push(ship);
    }
  }

  // Write ships in batches (Firestore limit is 500 ops per batch)
  const CHUNK_SIZE = 400;
  for (let i = 0; i < processedShips.length; i += CHUNK_SIZE) {
    const chunk = processedShips.slice(i, i + CHUNK_SIZE);
    const batch = writeBatch(services.db);
    for (const ship of chunk) {
      const shipRef = getPilotShipDoc(services.db, uid, ship.id, pilotId);
      batch.set(shipRef, toFirestoreShipDoc(ship));
    }
    await batch.commit();
  }

  if (pruneRemoved) {
    const keepIds = new Set(processedShips.map((s) => s.id));
    const existingSnap = await getDocs(getPilotShipsCollection(services.db, uid, pilotId));
    const toDelete = existingSnap.docs.filter((d) => !keepIds.has(d.id));
    for (let i = 0; i < toDelete.length; i += CHUNK_SIZE) {
      const chunk = toDelete.slice(i, i + CHUNK_SIZE);
      const batch = writeBatch(services.db);
      for (const d of chunk) {
        batch.delete(d.ref);
      }
      await batch.commit();
    }
  }

  await saveCloudMeta(uid, shoppingList, rsiMeta, progression, pilotId);
  return processedShips;
}

export interface UserProfileBlockCheck {
  blocked: boolean;
  blockedReason?: string | null;
  profile: CloudUserProfile | null;
}

/**
 * Reads a user's root profile document (`users/{uid}`) to inspect block status & metadata.
 */
export async function getCloudUserProfile(uid: string): Promise<CloudUserProfile | null> {
  const services = getFirebaseServices();
  if (!services) return null;

  const userRef = doc(services.db, 'users', uid);
  const snap = await getDoc(userRef);
  if (!snap.exists()) return null;

  const data = snap.data() as Partial<CloudUserProfile>;
  return {
    uid: data.uid || uid,
    email: data.email ?? null,
    displayName: data.displayName ?? null,
    photoURL: data.photoURL ?? null,
    emailVerified: Boolean(data.emailVerified),
    providerIds: Array.isArray(data.providerIds) ? data.providerIds : [],
    shipCount: typeof data.shipCount === 'number' ? data.shipCount : 0,
    updatedShipCount: typeof data.updatedShipCount === 'number' ? data.updatedShipCount : 0,
    pledgedShipCount: typeof data.pledgedShipCount === 'number' ? data.pledgedShipCount : 0,
    screenshotCount: typeof data.screenshotCount === 'number' ? data.screenshotCount : 0,
    shoppingItemCount: typeof data.shoppingItemCount === 'number' ? data.shoppingItemCount : 0,
    rsiHandle: data.rsiHandle ?? null,
    createdAt: data.createdAt || new Date().toISOString(),
    lastSeenAt: data.lastSeenAt || data.createdAt || new Date().toISOString(),
    lastSyncedAt: data.lastSyncedAt,
    blocked: Boolean(data.blocked),
    blockedAt: data.blockedAt ?? null,
    blockedReason: data.blockedReason ?? null,
    deletedAt: data.deletedAt ?? null,
    role: data.role === 'admin' ? 'admin' : data.role === 'user' ? 'user' : undefined,
  };
}

/**
 * Upserts the signed-in user's root profile doc (`users/{uid}`) with current identity & fleet counts.
 * Never touches admin-managed fields (`blocked`, `adminNotes`, etc.) so Firestore rules stay strict.
 * Returns `{ blocked: true }` without writing if the account is currently blocked.
 */
export async function syncCloudUserProfile(
  user: User,
  ships: TrackedShip[],
  shoppingList: ShoppingListItem[],
  rsiMeta?: CloudRsiMeta,
  existingProfile?: CloudUserProfile | null,
): Promise<UserProfileBlockCheck> {
  const services = getFirebaseServices();
  if (!services) {
    return { blocked: false, blockedReason: null, profile: null };
  }

  const current =
    existingProfile !== undefined ? existingProfile : await getCloudUserProfile(user.uid);
  if (current?.blocked) {
    return {
      blocked: true,
      blockedReason: current.blockedReason ?? null,
      profile: current,
    };
  }

  const now = new Date().toISOString();
  const createdAt =
    current?.createdAt ||
    (user.metadata?.creationTime ? new Date(user.metadata.creationTime).toISOString() : now);

  const providerIds = user.providerData
    .map((p) => p?.providerId)
    .filter((id): id is string => Boolean(id));

  const payload = {
    uid: user.uid,
    email: user.email ?? null,
    displayName: user.displayName ?? null,
    photoURL: user.photoURL ?? null,
    emailVerified: Boolean(user.emailVerified),
    providerIds,
    shipCount: ships.length,
    updatedShipCount: ships.filter((s) => s.loadoutUpdated !== false).length,
    pledgedShipCount: ships.filter((s) => Boolean(s.rsiPledge?.inHangar)).length,
    screenshotCount: ships.filter((s) => Boolean(s.screenshotUrl || s.screenshotDataUrl)).length,
    shoppingItemCount: shoppingList.filter((it) => it.status !== 'installed').length,
    rsiHandle: rsiMeta?.handle ?? null,
    createdAt,
    lastSeenAt: now,
    lastSyncedAt: now,
  };

  const userRef = doc(services.db, 'users', user.uid);
  await setDoc(userRef, payload, { merge: true });

  return {
    blocked: false,
    blockedReason: null,
    profile: {
      ...(current ?? {}),
      ...payload,
    },
  };
}
