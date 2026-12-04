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
import type { ShoppingListItem, TrackedShip } from '../types';
import { getFirebaseServices } from './firebase';
import { ensureShipSlugs } from './slugs';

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
  const contentType = match[1] || 'image/jpeg';
  const base64 = match[2];
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const ext = contentType.includes('png')
    ? 'png'
    : contentType.includes('webp')
      ? 'webp'
      : 'jpg';
  return {
    blob: new Blob([bytes], { type: contentType }),
    contentType,
    ext,
  };
}

function sanitizeStorageKey(id: string): string {
  return id.replace(/[^a-zA-Z0-9_-]/g, '_');
}

/**
 * Uploads a ship's base64 screenshot data URL to Firebase Storage under
 * `users/{uid}/screenshots/{shipId}.{ext}` and returns the updated ship object
 * with `screenshotUrl` and `screenshotStoragePath` populated.
 */
export async function uploadShipScreenshotIfNeeded(
  uid: string,
  ship: TrackedShip,
): Promise<TrackedShip> {
  if (!ship.screenshotDataUrl || !ship.screenshotDataUrl.startsWith('data:image/')) {
    return ship;
  }

  const services = getFirebaseServices();
  if (!services) return ship;

  const { blob, contentType, ext } = dataUrlToBlob(ship.screenshotDataUrl);
  const storagePath = `users/${uid}/screenshots/${sanitizeStorageKey(ship.id)}.${ext}`;
  const fileRef = ref(services.storage, storagePath);

  await uploadBytes(fileRef, blob, {
    contentType,
    cacheControl: 'public, max-age=31536000',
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
 * Loads all ships and meta state (shopping list + RSI sync metadata) for a user from Firestore.
 */
export async function loadCloudHangar(uid: string): Promise<CloudHangarData> {
  const services = getFirebaseServices();
  if (!services) {
    return { ships: [], shoppingList: [], hasCloudData: false };
  }

  const shipsCol = collection(services.db, 'users', uid, 'ships');
  const metaRef = doc(services.db, 'users', uid, 'meta', 'state');

  const [shipsSnap, metaSnap] = await Promise.all([getDocs(shipsCol), getDoc(metaRef)]);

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

  const hasCloudData = loadedShips.length > 0 || metaSnap.exists();

  return {
    ships: ensureShipSlugs(loadedShips),
    shoppingList,
    rsiMeta,
    hasCloudData,
  };
}

/**
 * Uploads any pending base64 screenshot to Firebase Storage and writes a single ship doc to Firestore.
 * Returns the updated TrackedShip (with `screenshotUrl` set if a screenshot was uploaded).
 */
export async function saveShipToCloud(uid: string, ship: TrackedShip): Promise<TrackedShip> {
  const services = getFirebaseServices();
  if (!services) return ship;

  const uploaded = await uploadShipScreenshotIfNeeded(uid, ship);
  const shipRef = doc(services.db, 'users', uid, 'ships', uploaded.id);
  await setDoc(shipRef, toFirestoreShipDoc(uploaded));
  return uploaded;
}

/**
 * Deletes a ship document from Firestore and its associated screenshot from Firebase Storage.
 */
export async function deleteShipFromCloud(uid: string, ship: TrackedShip): Promise<void> {
  const services = getFirebaseServices();
  if (!services) return;

  const shipRef = doc(services.db, 'users', uid, 'ships', ship.id);
  await deleteDoc(shipRef);

  if (ship.screenshotStoragePath) {
    try {
      await deleteObject(ref(services.storage, ship.screenshotStoragePath));
    } catch {
      // Ignore if already deleted or missing
    }
  }
}

/**
 * Saves the user's shopping list and RSI sync metadata into `users/{uid}/meta/state`.
 */
export async function saveCloudMeta(
  uid: string,
  shoppingList: ShoppingListItem[],
  rsiMeta?: CloudRsiMeta,
): Promise<void> {
  const services = getFirebaseServices();
  if (!services) return;

  const metaRef = doc(services.db, 'users', uid, 'meta', 'state');
  await setDoc(
    metaRef,
    stripUndefined({
      shoppingList,
      rsiMeta,
      updatedAt: new Date().toISOString(),
    }),
    { merge: true },
  );
}

/**
 * Uploads all ships (including any local base64 screenshots) and meta state to Firebase.
 * Optionally prunes remote ship docs that are no longer in `ships` (useful on full snapshot restore).
 */
export async function syncFullHangarToCloud(
  uid: string,
  ships: TrackedShip[],
  shoppingList: ShoppingListItem[],
  rsiMeta?: CloudRsiMeta,
  pruneRemoved = false,
): Promise<TrackedShip[]> {
  const services = getFirebaseServices();
  if (!services) return ships;

  // Upload screenshots sequentially-in-small-batches to stay gentle on browser/network
  const processedShips: TrackedShip[] = [];
  for (const ship of ships) {
    try {
      const uploaded = await uploadShipScreenshotIfNeeded(uid, ship);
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
      const shipRef = doc(services.db, 'users', uid, 'ships', ship.id);
      batch.set(shipRef, toFirestoreShipDoc(ship));
    }
    await batch.commit();
  }

  if (pruneRemoved) {
    const keepIds = new Set(processedShips.map((s) => s.id));
    const existingSnap = await getDocs(collection(services.db, 'users', uid, 'ships'));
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

  await saveCloudMeta(uid, shoppingList, rsiMeta);
  return processedShips;
}
