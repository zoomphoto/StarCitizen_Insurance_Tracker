import type { User } from 'firebase/auth';
import {
  collection,
  collectionGroup,
  deleteDoc,
  deleteField,
  doc,
  getDoc,
  getDocs,
  setDoc,
  writeBatch,
} from 'firebase/firestore';
import { deleteObject, listAll, ref } from 'firebase/storage';
import type { CloudUserProfile, ShoppingListItem, TrackedShip } from '../types';
import type { CloudRsiMeta } from './cloudSync';
import { getFirebaseServices } from './firebase';
import { escapeCsvCell, isValidUserScreenshotPath } from './security';

export interface AdminUserRecord {
  uid: string;
  email: string;
  displayName?: string;
  photoURL?: string;
  emailVerified?: boolean;
  providerIds: string[];
  rsiHandle?: string;
  shipCount: number;
  updatedShipCount: number;
  notUpdatedShipCount: number;
  pledgedShipCount: number;
  screenshotCount: number;
  shoppingItemCount: number;
  activeShoppingCount: number;
  ships: TrackedShip[];
  createdAt?: string;
  lastSeenAt?: string;
  lastSyncedAt?: string;
  blocked: boolean;
  blockedAt?: string;
  blockedReason?: string;
  blockedBy?: string;
  adminNotes?: string;
  hasProfileDoc: boolean;
  isSelf: boolean;
  isAdmin: boolean;
}

export interface AdminCountBreakdown {
  label: string;
  count: number;
}

export interface AdminGlobalStats {
  totalUsers: number;
  activeUsers7d: number;
  activeUsers30d: number;
  blockedUsers: number;
  usersWithShips: number;
  totalShips: number;
  updatedShips: number;
  notUpdatedShips: number;
  pledgedShips: number;
  totalScreenshots: number;
  totalShoppingItems: number;
  activeShoppingItems: number;
  avgShipsPerUser: number;
  topShipModels: AdminCountBreakdown[];
  topManufacturers: AdminCountBreakdown[];
}

export interface AdminDashboardData {
  stats: AdminGlobalStats;
  users: AdminUserRecord[];
  fetchedAt: string;
}

export interface AdminAccessCheck {
  isAdmin: boolean;
  rulesNeedDeploy: boolean;
}

/**
 * Verifies admin access directly against Firestore Security Rules by attempting
 * a read on `admin/access`. Authoritative admin status is never bundled into
 * client-side environment variables.
 */
export async function verifyAdminAccess(user: User | null): Promise<AdminAccessCheck> {
  if (!user) {
    return { isAdmin: false, rulesNeedDeploy: false };
  }

  const services = getFirebaseServices();
  if (!services) {
    return { isAdmin: false, rulesNeedDeploy: false };
  }

  try {
    await getDoc(doc(services.db, 'admin', 'access'));
    return { isAdmin: true, rulesNeedDeploy: false };
  } catch {
    return { isAdmin: false, rulesNeedDeploy: false };
  }
}

/**
 * Fetches all user profiles, ships across all hangars, and meta documents,
 * merging them into a complete global stats snapshot and per-user roster.
 */
export async function fetchAdminDashboardData(
  currentUser: User,
): Promise<AdminDashboardData> {
  const services = getFirebaseServices();
  if (!services) {
    throw new Error('Firebase is not configured.');
  }

  const [usersSnap, shipsSnap, metaSnap, moderationSnap] = await Promise.all([
    getDocs(collection(services.db, 'users')),
    getDocs(collectionGroup(services.db, 'ships')),
    getDocs(collectionGroup(services.db, 'meta')),
    getDocs(collection(services.db, 'admin', 'moderation', 'users')).catch(() => null),
  ]);

  const moderationByUid = new Map<
    string,
    { blockedBy?: string | null; adminNotes?: string | null }
  >();
  if (moderationSnap) {
    moderationSnap.forEach((docSnap) => {
      const d = docSnap.data() as { blockedBy?: string | null; adminNotes?: string | null };
      moderationByUid.set(docSnap.id, {
        blockedBy: d.blockedBy ?? null,
        adminNotes: d.adminNotes ?? null,
      });
    });
  }

  const profilesByUid = new Map<string, CloudUserProfile>();
  usersSnap.forEach((docSnap) => {
    const data = docSnap.data() as Partial<CloudUserProfile>;
    profilesByUid.set(docSnap.id, {
      uid: docSnap.id,
      email: (data.email || '').trim() || null,
      displayName: data.displayName ?? null,
      photoURL: data.photoURL ?? null,
      emailVerified: Boolean(data.emailVerified),
      providerIds: Array.isArray(data.providerIds) ? data.providerIds : [],
      role: data.role,
      shipCount: typeof data.shipCount === 'number' ? data.shipCount : 0,
      updatedShipCount: typeof data.updatedShipCount === 'number' ? data.updatedShipCount : 0,
      pledgedShipCount: typeof data.pledgedShipCount === 'number' ? data.pledgedShipCount : 0,
      screenshotCount: typeof data.screenshotCount === 'number' ? data.screenshotCount : 0,
      shoppingItemCount: typeof data.shoppingItemCount === 'number' ? data.shoppingItemCount : 0,
      rsiHandle: data.rsiHandle ?? null,
      createdAt: data.createdAt || '',
      lastSeenAt: data.lastSeenAt || data.lastSyncedAt || '',
      lastSyncedAt: data.lastSyncedAt,
      blocked: data.blocked === true,
      blockedAt: data.blockedAt ?? null,
      blockedReason: data.blockedReason ?? null,
      blockedBy: data.blockedBy ?? null,
      adminNotes: data.adminNotes ?? null,
      deletedAt: data.deletedAt ?? null,
    });
  });

  const shipsByUid = new Map<string, TrackedShip[]>();
  shipsSnap.forEach((docSnap) => {
    // Path is either `users/{uid}/ships/{shipId}` or `users/{uid}/pilots/{pilotId}/ships/{shipId}`
    const segments = docSnap.ref.path.split('/');
    const uid = segments[0] === 'users' ? segments[1] : undefined;
    if (!uid) return;
    const data = docSnap.data() as TrackedShip;
    if (!data || !data.name) return;
    const list = shipsByUid.get(uid) || [];
    list.push({
      ...data,
      id: data.id || docSnap.id,
      items: Array.isArray(data.items) ? data.items : [],
    });
    shipsByUid.set(uid, list);
  });

  const metaByUid = new Map<
    string,
    { shoppingList: ShoppingListItem[]; rsiMeta?: CloudRsiMeta; updatedAt?: string }
  >();
  metaSnap.forEach((docSnap) => {
    if (docSnap.id !== 'state') return;
    const segments = docSnap.ref.path.split('/');
    const uid = segments[0] === 'users' ? segments[1] : undefined;
    if (!uid) return;
    const isPrimaryMeta = segments.length === 4;
    const data = docSnap.data() as {
      shoppingList?: ShoppingListItem[];
      rsiMeta?: CloudRsiMeta;
      updatedAt?: string;
    };
    const items = Array.isArray(data.shoppingList) ? data.shoppingList : [];
    const existing = metaByUid.get(uid);
    if (!existing) {
      metaByUid.set(uid, {
        shoppingList: [...items],
        rsiMeta: isPrimaryMeta ? data.rsiMeta : undefined,
        updatedAt: data.updatedAt,
      });
    } else {
      existing.shoppingList.push(...items);
      if (isPrimaryMeta && data.rsiMeta) {
        existing.rsiMeta = data.rsiMeta;
      }
      if (data.updatedAt && (!existing.updatedAt || data.updatedAt > existing.updatedAt)) {
        existing.updatedAt = data.updatedAt;
      }
    }
  });

  const allUids = new Set<string>([
    ...profilesByUid.keys(),
    ...shipsByUid.keys(),
    ...metaByUid.keys(),
  ]);

  const nowMs = Date.now();
  const ms7d = 7 * 24 * 60 * 60 * 1000;
  const ms30d = 30 * 24 * 60 * 60 * 1000;

  let activeUsers7d = 0;
  let activeUsers30d = 0;
  let blockedUsers = 0;
  let usersWithShips = 0;
  let totalShips = 0;
  let updatedShips = 0;
  let notUpdatedShips = 0;
  let pledgedShips = 0;
  let totalScreenshots = 0;
  let totalShoppingItems = 0;
  let activeShoppingItems = 0;

  const modelCounts = new Map<string, number>();
  const manufacturerCounts = new Map<string, number>();
  const users: AdminUserRecord[] = [];

  for (const uid of allUids) {
    const profile = profilesByUid.get(uid);
    const userShips = shipsByUid.get(uid) || [];
    const meta = metaByUid.get(uid);

    // Sort user's ships deterministically by updatedAt desc
    userShips.sort((a, b) => {
      const bt = Date.parse(b.updatedAt || b.savedAt || '') || 0;
      const at = Date.parse(a.updatedAt || a.savedAt || '') || 0;
      return bt - at;
    });

    const userUpdatedShips = userShips.filter((s) => s.loadoutUpdated !== false).length;
    const userNotUpdatedShips = userShips.length - userUpdatedShips;
    const userPledgedShips = userShips.filter((s) => Boolean(s.rsiPledge?.inHangar)).length;
    const userScreenshots = userShips.filter((s) =>
      Boolean(s.screenshotUrl || s.screenshotStoragePath),
    ).length;
    const userShoppingAll = meta ? meta.shoppingList.length : profile?.shoppingItemCount || 0;
    const userShoppingActive = meta
      ? meta.shoppingList.filter((it) => it.status !== 'installed').length
      : profile?.shoppingItemCount || 0;

    // Derive latest activity timestamp from profile, meta, or ship timestamps
    let latestActivityIso = profile?.lastSeenAt || profile?.lastSyncedAt || meta?.updatedAt;
    if (!latestActivityIso && userShips.length > 0) {
      latestActivityIso = userShips[0].updatedAt || userShips[0].savedAt;
    }

    const latestTs = latestActivityIso ? Date.parse(latestActivityIso) : NaN;
    if (!Number.isNaN(latestTs)) {
      if (nowMs - latestTs <= ms7d) activeUsers7d++;
      if (nowMs - latestTs <= ms30d) activeUsers30d++;
    }

    const isBlocked = profile?.blocked === true;
    if (isBlocked) blockedUsers++;
    if (userShips.length > 0) usersWithShips++;

    totalShips += userShips.length;
    updatedShips += userUpdatedShips;
    notUpdatedShips += userNotUpdatedShips;
    pledgedShips += userPledgedShips;
    totalScreenshots += userScreenshots;
    totalShoppingItems += userShoppingAll;
    activeShoppingItems += userShoppingActive;

    for (const s of userShips) {
      const modelName = (s.name || 'Unknown').trim();
      modelCounts.set(modelName, (modelCounts.get(modelName) || 0) + 1);
      const mfr = (s.manufacturer || 'Unknown').trim();
      manufacturerCounts.set(mfr, (manufacturerCounts.get(mfr) || 0) + 1);
    }

    const email = profile?.email || (uid === currentUser.uid ? currentUser.email || '' : '');
    const isSelf = uid === currentUser.uid;
    const isAdmin = isSelf || profile?.role === 'admin';
    const moderation = moderationByUid.get(uid);

    users.push({
      uid,
      email,
      displayName:
        profile?.displayName ||
        meta?.rsiMeta?.displayName ||
        (isSelf ? currentUser.displayName || undefined : undefined),
      photoURL: profile?.photoURL || (isSelf ? currentUser.photoURL || undefined : undefined),
      emailVerified: profile?.emailVerified,
      providerIds: profile?.providerIds || [],
      rsiHandle: profile?.rsiHandle || meta?.rsiMeta?.handle,
      shipCount: userShips.length,
      updatedShipCount: userUpdatedShips,
      notUpdatedShipCount: userNotUpdatedShips,
      pledgedShipCount: userPledgedShips,
      screenshotCount: userScreenshots,
      shoppingItemCount: userShoppingAll,
      activeShoppingCount: userShoppingActive,
      ships: userShips,
      createdAt: profile?.createdAt || undefined,
      lastSeenAt: latestActivityIso,
      lastSyncedAt: profile?.lastSyncedAt || meta?.updatedAt,
      blocked: isBlocked,
      blockedAt: profile?.blockedAt || undefined,
      blockedReason: profile?.blockedReason || undefined,
      blockedBy: (moderation?.blockedBy ?? profile?.blockedBy) || undefined,
      adminNotes: (moderation?.adminNotes ?? profile?.adminNotes) || undefined,
      hasProfileDoc: Boolean(profile),
      isSelf,
      isAdmin,
    });
  }

  users.sort((a, b) => {
    if (b.shipCount !== a.shipCount) return b.shipCount - a.shipCount;
    const bt = Date.parse(b.lastSeenAt || '') || 0;
    const at = Date.parse(a.lastSeenAt || '') || 0;
    return bt - at;
  });

  const topShipModels = Array.from(modelCounts.entries())
    .map(([label, count]) => ({ label, count }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label))
    .slice(0, 8);

  const topManufacturers = Array.from(manufacturerCounts.entries())
    .map(([label, count]) => ({ label, count }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label))
    .slice(0, 8);

  const totalUsers = users.length;
  const avgShipsPerUser = totalUsers > 0 ? Math.round((totalShips / totalUsers) * 10) / 10 : 0;

  return {
    stats: {
      totalUsers,
      activeUsers7d,
      activeUsers30d,
      blockedUsers,
      usersWithShips,
      totalShips,
      updatedShips,
      notUpdatedShips,
      pledgedShips,
      totalScreenshots,
      totalShoppingItems,
      activeShoppingItems,
      avgShipsPerUser,
      topShipModels,
      topManufacturers,
    },
    users,
    fetchedAt: new Date().toISOString(),
  };
}

/**
 * Blocks or unblocks a user server-side by setting `blocked` on `users/{targetUid}`.
 * Firestore Security Rules deny all subcollection reads/writes and profile updates for blocked users.
 * Operator identity (`blockedBy`) is stored strictly in the admin-only `admin/moderation/users/{uid}` doc.
 */
export async function setUserBlockedAsAdmin(
  targetUid: string,
  blocked: boolean,
  adminEmail: string,
  reason?: string,
): Promise<void> {
  const services = getFirebaseServices();
  if (!services) throw new Error('Firebase is not configured.');

  const profileRef = doc(services.db, 'users', targetUid);
  const moderationRef = doc(services.db, 'admin', 'moderation', 'users', targetUid);
  const now = new Date().toISOString();

  if (blocked) {
    const cleanReason = reason?.trim() || 'Blocked by administrator';
    await Promise.all([
      setDoc(
        profileRef,
        {
          uid: targetUid,
          blocked: true,
          blockedAt: now,
          blockedReason: cleanReason,
          blockedBy: deleteField(),
        },
        { merge: true },
      ),
      setDoc(
        moderationRef,
        {
          uid: targetUid,
          blocked: true,
          blockedAt: now,
          blockedBy: adminEmail,
          blockedReason: cleanReason,
          updatedAt: now,
        },
        { merge: true },
      ),
    ]);
  } else {
    await Promise.all([
      setDoc(
        profileRef,
        {
          uid: targetUid,
          blocked: false,
          blockedAt: null,
          blockedReason: null,
          blockedBy: deleteField(),
        },
        { merge: true },
      ),
      setDoc(
        moderationRef,
        {
          uid: targetUid,
          blocked: false,
          blockedAt: null,
          blockedBy: null,
          blockedReason: null,
          updatedAt: now,
        },
        { merge: true },
      ),
    ]);
  }
}

/**
 * Saves admin-only internal notes in `admin/moderation/users/{targetUid}`
 * and scrubs any legacy `adminNotes` field from the user-readable `users/{targetUid}` doc.
 */
export async function saveUserAdminNotes(targetUid: string, adminNotes: string): Promise<void> {
  const services = getFirebaseServices();
  if (!services) throw new Error('Firebase is not configured.');

  const profileRef = doc(services.db, 'users', targetUid);
  const moderationRef = doc(services.db, 'admin', 'moderation', 'users', targetUid);
  const trimmed = adminNotes.trim();

  await Promise.all([
    setDoc(
      moderationRef,
      {
        uid: targetUid,
        adminNotes: trimmed,
        updatedAt: new Date().toISOString(),
      },
      { merge: true },
    ),
    setDoc(
      profileRef,
      {
        adminNotes: deleteField(),
      },
      { merge: true },
    ).catch(() => {
      // Non-fatal if user profile doc does not exist yet
    }),
  ]);
}

/**
 * Deletes a single ship (and its Storage screenshot if any) from a target user's hangar.
 */
export async function deleteUserShipAsAdmin(targetUid: string, ship: TrackedShip): Promise<void> {
  const services = getFirebaseServices();
  if (!services) throw new Error('Firebase is not configured.');

  await deleteDoc(doc(services.db, 'users', targetUid, 'ships', ship.id));

  if (isValidUserScreenshotPath(targetUid, ship.screenshotStoragePath)) {
    try {
      await deleteObject(ref(services.storage, ship.screenshotStoragePath!));
    } catch {
      // Ignore missing or already-deleted objects
    }
  }

  // Re-sync summary counts on the user's root profile if it exists
  try {
    const remainingSnap = await getDocs(collection(services.db, 'users', targetUid, 'ships'));
    let updatedCount = 0;
    let pledgedCount = 0;
    let screenshotCount = 0;
    remainingSnap.forEach((d) => {
      const s = d.data() as TrackedShip;
      if (s.loadoutUpdated !== false) updatedCount++;
      if (s.rsiPledge?.inHangar) pledgedCount++;
      if (s.screenshotUrl || s.screenshotStoragePath) screenshotCount++;
    });
    await setDoc(
      doc(services.db, 'users', targetUid),
      {
        shipCount: remainingSnap.size,
        updatedShipCount: updatedCount,
        pledgedShipCount: pledgedCount,
        screenshotCount,
      },
      { merge: true },
    );
  } catch {
    // Non-fatal
  }
}

export type AdminDeleteMode = 'wipe-and-block' | 'delete-all';

/**
 * Deletes all Firestore ships, meta docs, and Firebase Storage screenshots for `targetUid`.
 * - `wipe-and-block`: keeps a blocked tombstone at `users/{uid}` so the user cannot sync again.
 * - `delete-all`: removes the `users/{uid}` profile document completely as well.
 */
export async function deleteUserAccountDataAsAdmin(
  targetUid: string,
  mode: AdminDeleteMode,
  adminEmail: string,
  reason?: string,
): Promise<{ deletedShips: number; deletedScreenshots: number }> {
  const services = getFirebaseServices();
  if (!services) throw new Error('Firebase is not configured.');

  const shipsSnap = await getDocs(collection(services.db, 'users', targetUid, 'ships'));
  const metaSnap = await getDocs(collection(services.db, 'users', targetUid, 'meta'));

  // Discover any alt pilots registered in `users/{targetUid}/meta/pilots`
  const altPilotIds: string[] = [];
  const pilotsDoc = metaSnap.docs.find((d) => d.id === 'pilots');
  if (pilotsDoc) {
    const rawPilots = pilotsDoc.data()?.pilots;
    if (Array.isArray(rawPilots)) {
      for (const p of rawPilots) {
        const pid = typeof p?.id === 'string' ? p.id.trim().toLowerCase() : '';
        if (pid && pid !== 'primary' && /^[a-z0-9][a-z0-9_-]{0,31}$/.test(pid)) {
          altPilotIds.push(pid);
        }
      }
    }
  }

  const altShipsDocs: typeof shipsSnap.docs = [];
  const altMetaDocs: typeof metaSnap.docs = [];
  for (const pid of altPilotIds) {
    try {
      const [altShipsSnap, altMetaSnap] = await Promise.all([
        getDocs(collection(services.db, 'users', targetUid, 'pilots', pid, 'ships')),
        getDocs(collection(services.db, 'users', targetUid, 'pilots', pid, 'meta')),
      ]);
      altShipsDocs.push(...altShipsSnap.docs);
      altMetaDocs.push(...altMetaSnap.docs);
    } catch {
      // Non-fatal
    }
  }

  const allShipDocs = [...shipsSnap.docs, ...altShipsDocs];

  // Collect screenshot paths strictly scoped to `users/{targetUid}/screenshots/*`
  const storagePaths = new Set<string>();
  allShipDocs.forEach((d) => {
    const s = d.data() as TrackedShip;
    if (isValidUserScreenshotPath(targetUid, s.screenshotStoragePath)) {
      storagePaths.add(s.screenshotStoragePath!);
    }
  });

  try {
    const listRes = await listAll(ref(services.storage, `users/${targetUid}/screenshots`));
    for (const itemRef of listRes.items) {
      if (isValidUserScreenshotPath(targetUid, itemRef.fullPath)) {
        storagePaths.add(itemRef.fullPath);
      }
    }
  } catch {
    // Folder may not exist or be empty
  }

  let deletedScreenshots = 0;
  for (const path of storagePaths) {
    try {
      await deleteObject(ref(services.storage, path));
      deletedScreenshots++;
    } catch {
      // Ignore already-deleted files
    }
  }

  // Batch-delete primary + alt ships & meta docs in chunks of 400
  const refsToDelete = [
    ...allShipDocs.map((d) => d.ref),
    ...metaSnap.docs.map((d) => d.ref),
    ...altMetaDocs.map((d) => d.ref),
  ];
  const CHUNK_SIZE = 400;
  for (let i = 0; i < refsToDelete.length; i += CHUNK_SIZE) {
    const chunk = refsToDelete.slice(i, i + CHUNK_SIZE);
    const batch = writeBatch(services.db);
    for (const r of chunk) {
      batch.delete(r);
    }
    await batch.commit();
  }

  const profileRef = doc(services.db, 'users', targetUid);
  const moderationRef = doc(services.db, 'admin', 'moderation', 'users', targetUid);
  if (mode === 'delete-all') {
    await deleteDoc(profileRef);
    await deleteDoc(moderationRef).catch(() => {
      // Ignore if moderation doc does not exist
    });
  } else {
    const now = new Date().toISOString();
    const cleanReason = reason?.trim() || 'Account data wiped and blocked by administrator';
    await Promise.all([
      setDoc(
        profileRef,
        {
          uid: targetUid,
          shipCount: 0,
          updatedShipCount: 0,
          pledgedShipCount: 0,
          screenshotCount: 0,
          shoppingItemCount: 0,
          blocked: true,
          blockedAt: now,
          blockedReason: cleanReason,
          blockedBy: deleteField(),
          adminNotes: deleteField(),
        },
        { merge: true },
      ),
      setDoc(
        moderationRef,
        {
          uid: targetUid,
          blocked: true,
          blockedAt: now,
          blockedBy: adminEmail,
          blockedReason: cleanReason,
          updatedAt: now,
        },
        { merge: true },
      ),
    ]);
  }

  return {
    deletedShips: allShipDocs.length,
    deletedScreenshots,
  };
}

export function buildUsersCsv(users: AdminUserRecord[]): string {
  const headers = [
    'UID',
    'Email',
    'Display Name',
    'RSI Handle',
    'Status',
    'Total Ships',
    'Updated Loadouts',
    'Not Updated',
    'Pledged Ships',
    'Screenshots',
    'Active Shopping Items',
    'Last Seen',
    'Joined',
    'Blocked Reason',
    'Ships List',
  ];

  const rows = users.map((u) => [
    u.uid,
    u.email || '(legacy / no profile)',
    u.displayName || '',
    u.rsiHandle || '',
    u.blocked ? 'Blocked' : u.isAdmin ? 'Admin' : 'Active',
    u.shipCount,
    u.updatedShipCount,
    u.notUpdatedShipCount,
    u.pledgedShipCount,
    u.screenshotCount,
    u.activeShoppingCount,
    u.lastSeenAt || '',
    u.createdAt || '',
    u.blockedReason || '',
    u.ships.map((s) => (s.nickname ? `${s.name} (${s.nickname})` : s.name)).join('; '),
  ]);

  return [headers, ...rows].map((row) => row.map(escapeCsvCell).join(',')).join('\n');
}
