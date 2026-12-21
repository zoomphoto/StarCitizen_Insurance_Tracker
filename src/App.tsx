import type { User } from 'firebase/auth';
import {
  ArrowLeft,
  Ban,
  Camera,
  CheckCircle2,
  Cloud,
  CloudOff,
  Cpu,
  Database,
  Layers,
  Loader2,
  Moon,
  Shield,
  ShieldCheck,
  ShoppingCart,
  Sun,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AdminPanel } from './components/AdminPanel';
import { AuthModal, type CloudSyncState } from './components/AuthModal';
import { DataDrawer } from './components/DataDrawer';
import { FleetOverview } from './components/FleetOverview';
import { ImportShipModal } from './components/ImportShipModal';
import { PartFinderView } from './components/PartFinderView';
import {
  RsiHangarSyncModal,
  type RsiSyncApplyPayload,
} from './components/RsiHangarSyncModal';
import { ShipDetailView } from './components/ShipDetailView';
import { ShoppingListView } from './components/ShoppingListView';
import { verifyAdminAccess } from './services/admin';
import {
  deleteShipFromCloud,
  getCloudUserProfile,
  loadCloudHangar,
  saveCloudMeta,
  saveShipToCloud,
  syncCloudUserProfile,
  syncFullHangarToCloud,
  type CloudRsiMeta,
} from './services/cloudSync';
import {
  ensureCategoriesLoaded,
  getCachedComponentCatalog,
} from './services/componentCatalog';
import { isAdminUser, isFirebaseConfigured, subscribeToAuth } from './services/firebase';
import {
  buildAppUrl,
  parseCurrentRoute,
  pushAppRoute,
  type AppRoute,
} from './services/router';
import { reconcileShoppingListForShip } from './services/shoppingReconciler';
import { ensureShipSlugs } from './services/slugs';
import {
  loadRsiMeta,
  loadShips,
  loadShoppingList,
  loadStockCache,
  saveRsiMeta,
  saveShips,
  saveShoppingList,
  saveStockCache,
} from './services/storage';
import {
  fetchVehicleStockByUuid,
  findAndFetchVehicleStock,
  shipsMatchSameModel,
} from './services/wikiApi';
import type {
  CloudUserProfile,
  ComponentCatalogByCategory,
  ComponentCategory,
  ShipStockProfile,
  ShoppingListItem,
  TrackedShip,
} from './types';

const THEME_STORAGE_KEY = 'hangar_ledger_theme';

function getInitialTheme(): 'light' | 'dark' {
  try {
    const saved = localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === 'dark' || saved === 'light') return saved;
    if (window.matchMedia('(prefers-color-scheme: dark)').matches) return 'dark';
  } catch {
    // ignore
  }
  return 'light';
}

export default function App() {
  const [theme, setTheme] = useState<'light' | 'dark'>(() => getInitialTheme());
  const [route, setRoute] = useState<AppRoute>(() => parseCurrentRoute());
  const [ships, setShips] = useState<TrackedShip[]>(() => loadShips());
  const [stockCache, setStockCache] = useState<Record<string, ShipStockProfile>>(() =>
    loadStockCache(),
  );
  const [componentCatalog, setComponentCatalog] = useState<ComponentCatalogByCategory>(() =>
    getCachedComponentCatalog(),
  );
  const [shoppingList, setShoppingList] = useState<ShoppingListItem[]>(() => loadShoppingList());
  const [rsiMeta, setRsiMeta] = useState<CloudRsiMeta | undefined>(() => loadRsiMeta());

  // Firebase Auth & Cloud Sync state
  const [authUser, setAuthUser] = useState<User | null>(null);
  const [cloudSyncState, setCloudSyncState] = useState<CloudSyncState>('local');
  const [cloudError, setCloudError] = useState<string | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [adminRulesNeedDeploy, setAdminRulesNeedDeploy] = useState(false);
  const [isAccountBlocked, setIsAccountBlocked] = useState(false);
  const [blockedReason, setBlockedReason] = useState<string | null>(null);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const hydratedUidRef = useRef<string | null>(null);
  const cloudReadyRef = useRef(false);
  const lastSyncedMetaJsonRef = useRef<string>('');
  const userProfileRef = useRef<CloudUserProfile | null>(null);
  const lastSyncedProfileSigRef = useRef<string>('');

  // Refs to read latest local state during first-time sign-in migration without stale closures
  const shipsRef = useRef(ships);
  const shoppingListRef = useRef(shoppingList);
  const rsiMetaRef = useRef(rsiMeta);

  useEffect(() => {
    shipsRef.current = ships;
    shoppingListRef.current = shoppingList;
    rsiMetaRef.current = rsiMeta;
  }, [ships, shoppingList, rsiMeta]);

  // RSI Hangar sync modal state (header button hidden for now; re-add button to trigger)
  const [rsiModalOpen, setRsiModalOpen] = useState(false);

  // Subscribe to Firebase Auth & hydrate cloud hangar automatically when signed in
  useEffect(() => {
    if (!isFirebaseConfigured) return;

    const unsubscribe = subscribeToAuth((user) => {
      setAuthUser(user);

      if (!user) {
        hydratedUidRef.current = null;
        cloudReadyRef.current = false;
        lastSyncedMetaJsonRef.current = '';
        lastSyncedProfileSigRef.current = '';
        userProfileRef.current = null;
        setIsAdmin(false);
        setAdminRulesNeedDeploy(false);
        setIsAccountBlocked(false);
        setBlockedReason(null);
        setCloudSyncState('local');
        setCloudError(null);
        return;
      }

      if (hydratedUidRef.current === user.uid) return;
      hydratedUidRef.current = user.uid;
      cloudReadyRef.current = false;
      userProfileRef.current = null;
      lastSyncedProfileSigRef.current = '';
      setIsAccountBlocked(false);
      setBlockedReason(null);
      setIsAdmin(isAdminUser(user));
      setAdminRulesNeedDeploy(false);
      setCloudSyncState('loading');
      setCloudError(null);

      // Verify admin permissions against Firestore security rules in parallel
      verifyAdminAccess(user)
        .then((access) => {
          if (hydratedUidRef.current !== user.uid) return;
          setIsAdmin(access.isAdmin || isAdminUser(user, userProfileRef.current?.role));
          setAdminRulesNeedDeploy(access.rulesNeedDeploy);
        })
        .catch(() => {
          // Non-fatal
        });

      const hydrateUser = async () => {
        let profile: CloudUserProfile | null = null;
        try {
          profile = await getCloudUserProfile(user.uid);
        } catch {
          // Non-fatal if older rules without root `users/{uid}` are still deployed
        }

        if (hydratedUidRef.current !== user.uid) return;
        userProfileRef.current = profile;
        if (profile?.role === 'admin') {
          setIsAdmin(true);
        }

        if (profile?.blocked) {
          setIsAccountBlocked(true);
          setBlockedReason(profile.blockedReason ?? null);
          cloudReadyRef.current = false;
          setCloudSyncState('error');
          setCloudError(
            profile.blockedReason
              ? `Account blocked: ${profile.blockedReason}`
              : 'Your cloud account has been blocked by an administrator.',
          );
          return;
        }

        const cloud = await loadCloudHangar(user.uid);
        if (hydratedUidRef.current !== user.uid) return;

        let activeShips = cloud.ships;
        let activeShopping = cloud.shoppingList;
        let activeRsiMeta = cloud.rsiMeta ?? rsiMetaRef.current;

        if (cloud.hasCloudData) {
          lastSyncedMetaJsonRef.current = JSON.stringify({
            shoppingList: cloud.shoppingList,
            rsiMeta: activeRsiMeta,
          });
          setShips(cloud.ships);
          setShoppingList(cloud.shoppingList);
          if (cloud.rsiMeta) setRsiMeta(cloud.rsiMeta);
          cloudReadyRef.current = true;
          setCloudSyncState('synced');
        } else {
          // Brand-new Firebase account: seed cloud from current local hangar + upload screenshots
          setCloudSyncState('syncing');
          const syncedShips = await syncFullHangarToCloud(
            user.uid,
            shipsRef.current,
            shoppingListRef.current,
            rsiMetaRef.current,
            false,
          );
          if (hydratedUidRef.current !== user.uid) return;
          activeShips = ensureShipSlugs(syncedShips);
          activeShopping = shoppingListRef.current;
          activeRsiMeta = rsiMetaRef.current;
          lastSyncedMetaJsonRef.current = JSON.stringify({
            shoppingList: activeShopping,
            rsiMeta: activeRsiMeta,
          });
          setShips(activeShips);
          cloudReadyRef.current = true;
          setCloudSyncState('synced');
          setToastMessage('Connected to Firebase! Uploaded your fleet and screenshots to the cloud.');
        }

        // Upsert root user profile & live summary stats for the Admin Panel
        try {
          const check = await syncCloudUserProfile(
            user,
            activeShips,
            activeShopping,
            activeRsiMeta,
            profile,
          );
          if (hydratedUidRef.current !== user.uid) return;
          userProfileRef.current = check.profile;
          lastSyncedProfileSigRef.current = JSON.stringify({
            ships: activeShips.length,
            updated: activeShips.filter((s) => s.loadoutUpdated !== false).length,
            pledged: activeShips.filter((s) => Boolean(s.rsiPledge?.inHangar)).length,
            shots: activeShips.filter((s) => Boolean(s.screenshotUrl || s.screenshotDataUrl)).length,
            shopping: activeShopping.filter((it) => it.status !== 'installed').length,
            handle: activeRsiMeta?.handle ?? null,
          });
        } catch {
          // Non-fatal until updated Firestore rules are deployed
        }
      };

      hydrateUser().catch((err) => {
        if (hydratedUidRef.current !== user.uid) return;
        cloudReadyRef.current = true;
        setCloudSyncState('error');
        setCloudError(
          err instanceof Error
            ? err.message
            : 'Could not sync with Firebase. Check your Firestore/Storage rules.',
        );
      });
    });

    return () => unsubscribe();
  }, []);

  // Keep `users/{uid}` aggregate counts up to date when ships/shopping/RSI meta change
  useEffect(() => {
    if (!authUser || !cloudReadyRef.current || isAccountBlocked) return;
    const sig = JSON.stringify({
      ships: ships.length,
      updated: ships.filter((s) => s.loadoutUpdated !== false).length,
      pledged: ships.filter((s) => Boolean(s.rsiPledge?.inHangar)).length,
      shots: ships.filter((s) => Boolean(s.screenshotUrl || s.screenshotDataUrl)).length,
      shopping: shoppingList.filter((it) => it.status !== 'installed').length,
      handle: rsiMeta?.handle ?? null,
    });
    if (sig === lastSyncedProfileSigRef.current) return;

    const timer = window.setTimeout(() => {
      syncCloudUserProfile(authUser, ships, shoppingList, rsiMeta, userProfileRef.current)
        .then((check) => {
          userProfileRef.current = check.profile;
          if (check.blocked) {
            setIsAccountBlocked(true);
            setBlockedReason(check.blockedReason ?? null);
            cloudReadyRef.current = false;
            setCloudSyncState('error');
            setCloudError(
              check.blockedReason
                ? `Account blocked: ${check.blockedReason}`
                : 'Your cloud account has been blocked by an administrator.',
            );
          } else {
            lastSyncedProfileSigRef.current = sig;
          }
        })
        .catch(() => {
          // Non-fatal
        });
    }, 800);

    return () => window.clearTimeout(timer);
  }, [authUser, isAccountBlocked, ships, shoppingList, rsiMeta]);

  // Persist shoppingList & rsiMeta changes to Firestore only when changed locally (debounced)
  useEffect(() => {
    if (!authUser || !cloudReadyRef.current || isAccountBlocked) return;
    const serialized = JSON.stringify({ shoppingList, rsiMeta });
    if (serialized === lastSyncedMetaJsonRef.current) return;
    const uid = authUser.uid;
    const timer = window.setTimeout(() => {
      setCloudSyncState('syncing');
      saveCloudMeta(uid, shoppingList, rsiMeta)
        .then(() => {
          lastSyncedMetaJsonRef.current = serialized;
          setCloudSyncState('synced');
          setCloudError(null);
        })
        .catch((err) => {
          setCloudSyncState('error');
          setCloudError(err instanceof Error ? err.message : 'Failed to save metadata to Firebase.');
        });
    }, 450);
    return () => window.clearTimeout(timer);
  }, [authUser, isAccountBlocked, shoppingList, rsiMeta]);

  const persistShipsToCloud = useCallback(
    (targets: TrackedShip[]) => {
      if (!authUser || isAccountBlocked || targets.length === 0) return;
      const uid = authUser.uid;
      setCloudSyncState('syncing');
      Promise.all(targets.map((s) => saveShipToCloud(uid, s)))
        .then((uploadedShips) => {
          // Patch any freshly uploaded Firebase Storage URLs back into local React state
          const byId = new Map(uploadedShips.map((s) => [s.id, s]));
          setShips((prev) =>
            prev.map((s) => {
              const up = byId.get(s.id);
              if (!up) return s;
              if (
                up.screenshotUrl !== s.screenshotUrl ||
                up.screenshotStoragePath !== s.screenshotStoragePath ||
                (s.screenshotDataUrl && !up.screenshotDataUrl)
              ) {
                return {
                  ...s,
                  screenshotUrl: up.screenshotUrl,
                  screenshotStoragePath: up.screenshotStoragePath,
                  screenshotDataUrl: up.screenshotDataUrl,
                };
              }
              return s;
            }),
          );
          setCloudSyncState('synced');
          setCloudError(null);
        })
        .catch((err) => {
          setCloudSyncState('error');
          setCloudError(err instanceof Error ? err.message : 'Failed to sync ship to Firebase.');
        });
    },
    [authUser, isAccountBlocked],
  );

  const ensureCatalogCategories = useCallback((categories: ComponentCategory[]) => {
    if (categories.length === 0) return;
    ensureCategoriesLoaded(categories)
      .then((updated) => {
        setComponentCatalog((prev) => {
          const prevKeys = Object.keys(prev);
          const nextKeys = Object.keys(updated);
          if (
            prevKeys.length === nextKeys.length &&
            nextKeys.every((k) => prev[k as ComponentCategory] === updated[k as ComponentCategory])
          ) {
            return prev;
          }
          return updated;
        });
      })
      .catch(() => {
        // Non-fatal if offline
      });
  }, []);

  // Pre-warm Wiki component metadata for all categories used across the user's fleet
  useEffect(() => {
    const categories = new Set<ComponentCategory>();
    for (const s of ships) {
      for (const it of s.items) categories.add(it.category);
    }
    for (const profile of Object.values(stockCache)) {
      for (const sc of profile.stockComponents) categories.add(sc.category);
    }
    if (categories.size > 0) {
      ensureCatalogCategories(Array.from(categories));
    }
  }, [ships, stockCache, ensureCatalogCategories]);

  const [importModalOpen, setImportModalOpen] = useState(false);
  const [importInitialTab, setImportInitialTab] = useState<'screenshot' | 'asop' | 'wiki'>(
    'screenshot',
  );
  const [rescanTarget, setRescanTarget] = useState<TrackedShip | null>(null);
  const [dataDrawerOpen, setDataDrawerOpen] = useState(false);

  const navigate = useCallback((nextRoute: AppRoute, replace = false) => {
    pushAppRoute(nextRoute, replace);
    setRoute(nextRoute);
    window.scrollTo({ top: 0, behavior: 'instant' });
  }, []);

  // Sync browser Back / Forward buttons
  useEffect(() => {
    const onPopState = () => {
      setRoute(parseCurrentRoute());
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    try {
      localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // ignore
    }
  }, [theme]);

  useEffect(() => {
    saveShips(ships);
  }, [ships]);

  useEffect(() => {
    saveStockCache(stockCache);
  }, [stockCache]);

  useEffect(() => {
    saveShoppingList(shoppingList);
  }, [shoppingList]);

  useEffect(() => {
    saveRsiMeta(rsiMeta);
  }, [rsiMeta]);

  useEffect(() => {
    if (!toastMessage) return;
    const timer = setTimeout(() => setToastMessage(null), 6500);
    return () => clearTimeout(timer);
  }, [toastMessage]);

  const activeShoppingCount = useMemo(
    () => shoppingList.filter((it) => it.status !== 'installed').length,
    [shoppingList],
  );

  const cloudScreenshotCount = useMemo(
    () => ships.filter((s) => Boolean(s.screenshotUrl || s.screenshotDataUrl)).length,
    [ships],
  );

  const selectedShip = useMemo(() => {
    if (route.page !== 'ship') return null;
    const slugLower = route.slug.toLowerCase();
    return ships.find((s) => s.slug.toLowerCase() === slugLower || s.id === route.slug) || null;
  }, [route, ships]);

  // Keep page title crisp and descriptive per route
  useEffect(() => {
    if (route.page === 'shopping') {
      document.title = 'Shopping List — Hangar Ledger';
    } else if (route.page === 'parts') {
      document.title = 'Part Finder — Hangar Ledger';
    } else if (route.page === 'admin') {
      document.title = 'Admin Panel — Hangar Ledger';
    } else if (route.page === 'ship' && selectedShip) {
      const label = selectedShip.nickname
        ? `${selectedShip.name} (${selectedShip.nickname})`
        : selectedShip.name;
      document.title = `${label} — Hangar Ledger`;
    } else {
      document.title = 'Hangar Ledger — Star Citizen Insurance Tracker';
    }
  }, [route, selectedShip]);

  const handleCacheStock = (profile: ShipStockProfile) => {
    setStockCache((prev) => ({ ...prev, [profile.uuid]: profile }));
  };

  const reconcileAndNotify = (updatedShip: TrackedShip) => {
    setShoppingList((prev) => {
      const { updatedList, newlyInstalled } = reconcileShoppingListForShip(updatedShip, prev);
      if (newlyInstalled.length > 0) {
        const names = newlyInstalled.map((p) => p.targetName).join(', ');
        setToastMessage(
          `Shopping list updated! Marked ${names} as installed on ${updatedShip.name}.`,
        );
      }
      return updatedList;
    });
  };

  const handleSaveShip = (saved: TrackedShip) => {
    let savedWithSlug = saved;
    setShips((prev) => {
      const exists = prev.some((s) => s.id === saved.id);
      const next = exists ? prev.map((s) => (s.id === saved.id ? saved : s)) : [saved, ...prev];
      const normalized = ensureShipSlugs(next);
      savedWithSlug = normalized.find((s) => s.id === saved.id) || saved;
      return normalized;
    });
    persistShipsToCloud([savedWithSlug]);
    reconcileAndNotify(savedWithSlug);
    setImportModalOpen(false);
    setRescanTarget(null);
    navigate({ page: 'ship', slug: savedWithSlug.slug });
  };

  const handleSaveLoadoutsBulk = (savedShips: TrackedShip[]) => {
    if (savedShips.length === 0) {
      setImportModalOpen(false);
      setRescanTarget(null);
      return;
    }

    const existingIds = new Set(ships.map((s) => s.id));
    let updatedCount = 0;
    let addedCount = 0;
    for (const s of savedShips) {
      if (existingIds.has(s.id)) updatedCount++;
      else addedCount++;
    }

    let normalizedSaved: TrackedShip[] = savedShips;
    setShips((prev) => {
      const next = [...prev];
      for (const saved of savedShips) {
        const idx = next.findIndex((s) => s.id === saved.id);
        if (idx >= 0) {
          next[idx] = saved;
        } else {
          next.unshift(saved);
        }
      }
      const slugged = ensureShipSlugs(next);
      const savedIds = new Set(savedShips.map((s) => s.id));
      normalizedSaved = slugged.filter((s) => savedIds.has(s.id));
      return slugged;
    });
    persistShipsToCloud(normalizedSaved);

    // Reconcile shopping list across all saved ships
    let currentShopping = shoppingList;
    let installedCount = 0;
    for (const saved of savedShips) {
      const { updatedList, newlyInstalled } = reconcileShoppingListForShip(saved, currentShopping);
      currentShopping = updatedList;
      installedCount += newlyInstalled.length;
    }
    if (installedCount > 0) {
      setShoppingList(currentShopping);
    }

    setImportModalOpen(false);
    setRescanTarget(null);
    navigate({ page: 'fleet' });

    const parts: string[] = [];
    if (updatedCount > 0) parts.push(`${updatedCount} updated`);
    if (addedCount > 0) parts.push(`${addedCount} added`);
    const summary = parts.length > 0 ? ` (${parts.join(', ')})` : '';
    const shopNote =
      installedCount > 0
        ? ` · Marked ${installedCount} planned ${installedCount === 1 ? 'upgrade' : 'upgrades'} as installed.`
        : '';
    setToastMessage(
      `Loaded ${savedShips.length} ${savedShips.length === 1 ? 'ship' : 'ships'}${summary}${shopNote}`,
    );
  };

  const handleSaveShipsBulk = (incomingShips: TrackedShip[], skippedFromReview: number) => {
    const toInsert: TrackedShip[] = [];
    let extraSkipped = 0;

    for (const candidate of incomingShips) {
      const isDup =
        ships.some(
          (existing) =>
            (candidate.shipUuid && existing.shipUuid && candidate.shipUuid === existing.shipUuid) ||
            shipsMatchSameModel(existing.name, candidate.name),
        ) ||
        toInsert.some(
          (existing) =>
            (candidate.shipUuid && existing.shipUuid && candidate.shipUuid === existing.shipUuid) ||
            shipsMatchSameModel(existing.name, candidate.name),
        );
      if (isDup) {
        extraSkipped++;
        continue;
      }
      toInsert.push(candidate);
    }

    if (toInsert.length > 0) {
      let insertedSlugged: TrackedShip[] = toInsert;
      setShips((prev) => {
        const slugged = ensureShipSlugs([...prev, ...toInsert]);
        const insertedIds = new Set(toInsert.map((s) => s.id));
        insertedSlugged = slugged.filter((s) => insertedIds.has(s.id));
        return slugged;
      });
      persistShipsToCloud(insertedSlugged);
    }

    const addedCount = toInsert.length;
    const totalSkipped = skippedFromReview + extraSkipped;
    setImportModalOpen(false);
    setRescanTarget(null);
    navigate({ page: 'fleet' });

    if (addedCount > 0) {
      const skipPart =
        totalSkipped > 0
          ? ` (${totalSkipped} ${totalSkipped === 1 ? 'duplicate' : 'duplicates'} skipped)`
          : '';
      setToastMessage(
        `Added ${addedCount} ${addedCount === 1 ? 'ship' : 'ships'} from ASOP as Not Updated${skipPart}.`,
      );
    } else if (totalSkipped > 0) {
      setToastMessage(
        `All ${totalSkipped} detected ${totalSkipped === 1 ? 'ship is' : 'ships are'} already in your hangar.`,
      );
    }
  };

  const handleApplyRsiSync = (payload: RsiSyncApplyPayload) => {
    const matchedById = new Map(payload.markMatched.map((m) => [m.shipId, m.pledge]));
    const unmarkSet = new Set(payload.unmarkShipIds);
    const touchedIds = new Set<string>([
      ...payload.markMatched.map((m) => m.shipId),
      ...payload.unmarkShipIds,
      ...payload.addShips.map((s) => s.id),
    ]);

    let touchedShips: TrackedShip[] = [];
    setShips((prev) => {
      const updated = prev.map((ship) => {
        const pledge = matchedById.get(ship.id);
        if (pledge) {
          return { ...ship, rsiPledge: pledge };
        }
        if (unmarkSet.has(ship.id)) {
          const copy = { ...ship };
          delete copy.rsiPledge;
          return copy;
        }
        return ship;
      });
      const merged = ensureShipSlugs([...updated, ...payload.addShips]);
      touchedShips = merged.filter((s) => touchedIds.has(s.id));
      return merged;
    });

    setRsiMeta(payload.rsiMeta);
    persistShipsToCloud(touchedShips);
    setRsiModalOpen(false);

    const parts: string[] = [];
    if (payload.markMatched.length > 0) {
      parts.push(`${payload.markMatched.length} marked as Pledged`);
    }
    if (payload.addShips.length > 0) {
      parts.push(`${payload.addShips.length} added from RSI Hangar`);
    }
    if (payload.unmarkShipIds.length > 0) {
      parts.push(`${payload.unmarkShipIds.length} unmarked`);
    }
    setToastMessage(`RSI Hangar synced (${parts.join(', ') || 'up to date'}).`);
  };

  const handleUpdateShip = (updated: TrackedShip) => {
    setShips((prev) => prev.map((s) => (s.id === updated.id ? updated : s)));
    persistShipsToCloud([updated]);
    reconcileAndNotify(updated);
  };

  const handleDeleteShip = (shipId: string) => {
    const target = ships.find((s) => s.id === shipId);
    setShips((prev) => prev.filter((s) => s.id !== shipId));
    setShoppingList((prev) => prev.filter((p) => p.shipId !== shipId));
    if (authUser && !isAccountBlocked && target) {
      setCloudSyncState('syncing');
      deleteShipFromCloud(authUser.uid, target)
        .then(() => {
          setCloudSyncState('synced');
          setCloudError(null);
        })
        .catch((err) => {
          setCloudSyncState('error');
          setCloudError(err instanceof Error ? err.message : 'Failed to delete ship from Firebase.');
        });
    }
    navigate({ page: 'fleet' });
  };

  const handleForcePullFromCloud = async () => {
    if (!authUser || isAccountBlocked) return;
    setCloudSyncState('loading');
    const cloud = await loadCloudHangar(authUser.uid);
    lastSyncedMetaJsonRef.current = JSON.stringify({
      shoppingList: cloud.shoppingList,
      rsiMeta: cloud.rsiMeta ?? rsiMetaRef.current,
    });
    setShips(cloud.ships);
    setShoppingList(cloud.shoppingList);
    if (cloud.rsiMeta) setRsiMeta(cloud.rsiMeta);
    setCloudSyncState('synced');
    setCloudError(null);
  };

  const handleForcePushToCloud = async () => {
    if (!authUser || isAccountBlocked) return;
    setCloudSyncState('syncing');
    const uploaded = await syncFullHangarToCloud(
      authUser.uid,
      ships,
      shoppingList,
      rsiMeta,
      true,
    );
    const slugged = ensureShipSlugs(uploaded);
    setShips(slugged);
    await syncCloudUserProfile(authUser, slugged, shoppingList, rsiMeta, userProfileRef.current).catch(
      () => {},
    );
    setCloudSyncState('synced');
    setCloudError(null);
  };

  const handleAddShoppingPlan = (plan: ShoppingListItem) => {
    setShoppingList((prev) => {
      const existingIdx = prev.findIndex(
        (p) =>
          p.status !== 'installed' &&
          p.shipId === plan.shipId &&
          plan.replacesItemId &&
          p.replacesItemId === plan.replacesItemId,
      );
      if (existingIdx >= 0) {
        const next = [...prev];
        next[existingIdx] = plan;
        return next;
      }
      return [plan, ...prev];
    });
    setToastMessage(`Added ${plan.targetName} to your shopping list.`);
  };

  const handleTogglePurchased = (id: string) => {
    setShoppingList((prev) =>
      prev.map((p) =>
        p.id === id ? { ...p, status: p.status === 'purchased' ? 'planned' : 'purchased' } : p,
      ),
    );
  };

  const handleChangeShop = (id: string, terminalName: string, priceBuy: number) => {
    setShoppingList((prev) =>
      prev.map((p) =>
        p.id === id ? { ...p, selectedShop: terminalName, unitPrice: priceBuy } : p,
      ),
    );
  };

  const handleApplyPlanToShip = (plan: ShoppingListItem) => {
    const targetShip = ships.find((s) => s.id === plan.shipId);
    if (targetShip) {
      let replaced = false;
      const nextItems = targetShip.items.map((it) => {
        if (
          !replaced &&
          ((plan.replacesItemId && it.id === plan.replacesItemId) ||
            (plan.replacesName &&
              it.category === plan.category &&
              it.name.toLowerCase() === plan.replacesName.toLowerCase()))
        ) {
          replaced = true;
          return {
            ...it,
            name: plan.targetName,
            quantity: plan.quantity,
          };
        }
        return it;
      });

      if (!replaced) {
        nextItems.unshift({
          id: `installed-${Date.now()}`,
          name: plan.targetName,
          quantity: plan.quantity,
          category: plan.category,
          rawType: plan.category,
        });
      }

      const updatedShip: TrackedShip = {
        ...targetShip,
        items: nextItems,
        updatedAt: new Date().toISOString(),
      };
      setShips((prev) => prev.map((s) => (s.id === updatedShip.id ? updatedShip : s)));
      persistShipsToCloud([updatedShip]);
    }

    setShoppingList((prev) =>
      prev.map((p) =>
        p.id === plan.id
          ? { ...p, status: 'installed', installedAt: new Date().toISOString() }
          : p,
      ),
    );
    setToastMessage(`Installed ${plan.targetName} on ${plan.shipName} and updated shopping list.`);
  };

  const handleRemoveShoppingPlan = (id: string) => {
    setShoppingList((prev) => prev.filter((p) => p.id !== id));
  };

  const handleClearInstalled = () => {
    setShoppingList((prev) => prev.filter((p) => p.status !== 'installed'));
  };

  const handleEquipPartOnShip = (payload: {
    shipId: string;
    partName: string;
    category: ComponentCategory;
    quantity: number;
    replacesItemId?: string;
  }) => {
    const targetShip = ships.find((s) => s.id === payload.shipId);
    if (!targetShip) return;

    const qtyToInstall = Math.max(1, payload.quantity);
    const nextItems = [...targetShip.items];

    if (payload.replacesItemId) {
      const idx = nextItems.findIndex((it) => it.id === payload.replacesItemId);
      if (idx >= 0) {
        const existing = nextItems[idx];
        if (existing.quantity > qtyToInstall) {
          nextItems[idx] = { ...existing, quantity: existing.quantity - qtyToInstall };
        } else {
          nextItems.splice(idx, 1);
        }
      }
    }

    // Merge if this exact part is already in the ship's items
    const sameIdx = nextItems.findIndex(
      (it) =>
        it.category === payload.category &&
        it.name.trim().toLowerCase() === payload.partName.trim().toLowerCase(),
    );
    if (sameIdx >= 0) {
      nextItems[sameIdx] = {
        ...nextItems[sameIdx],
        quantity: nextItems[sameIdx].quantity + qtyToInstall,
      };
    } else {
      nextItems.unshift({
        id: `equipped-${Date.now()}`,
        name: payload.partName,
        quantity: qtyToInstall,
        category: payload.category,
        rawType: payload.category,
      });
    }

    const updatedShip: TrackedShip = {
      ...targetShip,
      items: nextItems,
      updatedAt: new Date().toISOString(),
    };
    setShips((prev) => prev.map((s) => (s.id === updatedShip.id ? updatedShip : s)));
    persistShipsToCloud([updatedShip]);
    reconcileAndNotify(updatedShip);
    setToastMessage(
      `Equipped ${qtyToInstall}× ${payload.partName} on ${targetShip.name}.`,
    );
  };

  const handleSyncStock = async (ship: TrackedShip) => {
    const profile = ship.shipUuid
      ? await fetchVehicleStockByUuid(ship.shipUuid)
      : await findAndFetchVehicleStock(ship.name);
    if (!profile) {
      throw new Error(`Could not find "${ship.name}" on api.star-citizen.wiki.`);
    }
    handleCacheStock(profile);
    if (ship.shipUuid !== profile.uuid) {
      handleUpdateShip({
        ...ship,
        shipUuid: profile.uuid,
        manufacturer: profile.manufacturer,
        role: ship.role || profile.role,
        updatedAt: new Date().toISOString(),
      });
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 transition-colors duration-200 dark:bg-slate-950 dark:text-slate-100">
      {/* Clean Top Navigation */}
      <header className="sticky top-0 z-30 border-b border-slate-200/80 bg-white/85 backdrop-blur-md dark:border-slate-800/80 dark:bg-slate-900/85">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-3.5 sm:px-6 lg:px-8">
          <div className="flex items-center gap-5">
            <a
              href={buildAppUrl({ page: 'fleet' })}
              onClick={(e) => {
                if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
                e.preventDefault();
                navigate({ page: 'fleet' });
              }}
              className="flex items-center gap-3 text-left cursor-pointer"
            >
              <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-slate-900 text-amber-400 shadow-xs dark:bg-amber-500/15 dark:ring-1 dark:ring-amber-400/30">
                <Shield className="h-5 w-5" />
              </div>
              <div className="hidden sm:block">
                <div className="text-lg font-bold tracking-tight text-slate-900 dark:text-white">
                  Hangar Ledger
                </div>
                <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                  Star Citizen Insurance &amp; Upgrades
                </div>
              </div>
            </a>

            {/* Primary View Switcher */}
            <nav className="inline-flex items-center rounded-xl bg-slate-100 p-1 dark:bg-slate-800/90">
              <a
                href={buildAppUrl({ page: 'fleet' })}
                onClick={(e) => {
                  if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
                  e.preventDefault();
                  navigate({ page: 'fleet' });
                }}
                className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-sm font-semibold transition cursor-pointer ${
                  route.page === 'fleet' || route.page === 'ship'
                    ? 'bg-white text-slate-900 shadow-2xs dark:bg-slate-900 dark:text-white'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
                }`}
              >
                <Layers className="h-4 w-4" />
                <span>Fleet</span>
              </a>

              <a
                href={buildAppUrl({ page: 'shopping' })}
                onClick={(e) => {
                  if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
                  e.preventDefault();
                  navigate({ page: 'shopping' });
                }}
                className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-sm font-semibold transition cursor-pointer ${
                  route.page === 'shopping'
                    ? 'bg-white text-slate-900 shadow-2xs dark:bg-slate-900 dark:text-white'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
                }`}
              >
                <ShoppingCart className="h-4 w-4" />
                <span>Shopping List</span>
                {activeShoppingCount > 0 && (
                  <span className="rounded-full bg-amber-500 px-2 py-0.5 text-xs font-bold text-white dark:text-slate-950">
                    {activeShoppingCount}
                  </span>
                )}
              </a>

              <a
                href={buildAppUrl({ page: 'parts' })}
                onClick={(e) => {
                  if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
                  e.preventDefault();
                  navigate({ page: 'parts' });
                }}
                className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-sm font-semibold transition cursor-pointer ${
                  route.page === 'parts'
                    ? 'bg-white text-slate-900 shadow-2xs dark:bg-slate-900 dark:text-white'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
                }`}
              >
                <Cpu className="h-4 w-4" />
                <span>Part Finder</span>
              </a>

              {authUser && isAdmin && (
                <a
                  href={buildAppUrl({ page: 'admin' })}
                  onClick={(e) => {
                    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
                    e.preventDefault();
                    navigate({ page: 'admin' });
                  }}
                  className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-sm font-semibold transition cursor-pointer ${
                    route.page === 'admin'
                      ? 'bg-white text-amber-700 shadow-2xs dark:bg-slate-900 dark:text-amber-400'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
                  }`}
                >
                  <ShieldCheck className="h-4 w-4" />
                  <span>Admin</span>
                </a>
              )}
            </nav>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
              className="inline-flex items-center justify-center rounded-xl border border-slate-200 bg-white p-2.5 text-slate-700 shadow-xs transition hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 cursor-pointer"
              title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
              aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
            >
              {theme === 'dark' ? (
                <Sun className="h-4 w-4 text-amber-400" />
              ) : (
                <Moon className="h-4 w-4 text-slate-600" />
              )}
            </button>

            <button
              onClick={() => setAuthModalOpen(true)}
              className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm font-medium text-slate-700 shadow-xs transition hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 cursor-pointer"
              title={
                authUser
                  ? `Signed in as ${authUser.email || authUser.displayName}`
                  : isFirebaseConfigured
                    ? 'Sign in to sync with Firebase'
                    : 'Cloud Sync (Firebase setup)'
              }
            >
              {cloudSyncState === 'loading' || cloudSyncState === 'syncing' ? (
                <Loader2 className="h-4 w-4 animate-spin text-amber-500" />
              ) : authUser ? (
                authUser.photoURL ? (
                  <img
                    src={authUser.photoURL}
                    alt=""
                    className="h-4 w-4 rounded-full object-cover"
                    referrerPolicy="no-referrer"
                  />
                ) : (
                  <Cloud className="h-4 w-4 text-emerald-500" />
                )
              ) : isFirebaseConfigured ? (
                <Cloud className="h-4 w-4 text-sky-600 dark:text-sky-400" />
              ) : (
                <CloudOff className="h-4 w-4 text-slate-400" />
              )}
              <span className="hidden lg:inline">
                {authUser
                  ? isAccountBlocked
                    ? 'Blocked'
                    : cloudSyncState === 'syncing'
                      ? 'Syncing…'
                      : 'Synced'
                  : 'Sign In'}
              </span>
            </button>

            <button
              onClick={() => setDataDrawerOpen(true)}
              className="inline-flex items-center justify-center rounded-xl border border-slate-200 bg-white p-2.5 text-slate-700 shadow-xs transition hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 cursor-pointer"
              title="Backup & Stock Cache"
              aria-label="Backup & Stock Cache"
            >
              <Database className="h-4 w-4 text-slate-500 dark:text-slate-400" />
            </button>

            <button
              onClick={() => {
                setRescanTarget(null);
                setImportInitialTab('asop');
                setImportModalOpen(true);
              }}
              className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm font-semibold text-slate-700 shadow-xs transition hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 cursor-pointer"
              title="Import multiple ships from ASOP Fleet Manager screenshots"
            >
              <Layers className="h-4 w-4 text-amber-600 dark:text-amber-400" />
              <span className="hidden lg:inline">ASOP</span>
            </button>

            <button
              onClick={() => {
                setRescanTarget(null);
                setImportInitialTab('screenshot');
                setImportModalOpen(true);
              }}
              className="inline-flex items-center gap-2 rounded-xl bg-slate-900 px-3.5 py-2.5 text-sm font-semibold text-white shadow-xs transition hover:bg-slate-800 dark:bg-amber-500 dark:text-slate-950 dark:hover:bg-amber-400 cursor-pointer"
            >
              <Camera className="h-4 w-4 text-amber-400 dark:text-slate-950" />
              <span className="hidden sm:inline">Add Ship</span>
            </button>
          </div>
        </div>
      </header>

      {/* Blocked Account Notice */}
      {authUser && isAccountBlocked && (
        <div className="mx-auto max-w-6xl px-4 pt-5 sm:px-6 lg:px-8">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-rose-200 bg-rose-50 px-5 py-3.5 text-sm font-medium text-rose-900 shadow-xs dark:border-rose-500/30 dark:bg-rose-500/15 dark:text-rose-200">
            <div className="flex items-center gap-2.5">
              <Ban className="h-5 w-5 shrink-0 text-rose-600 dark:text-rose-400" />
              <span>
                Your cloud account ({authUser.email}) has been blocked by an administrator.
                {blockedReason ? ` Reason: ${blockedReason}` : ''} Cloud sync is disabled.
              </span>
            </div>
            <button
              onClick={() => setAuthModalOpen(true)}
              className="rounded-xl border border-rose-300 bg-white px-3 py-1.5 text-xs font-semibold text-rose-800 hover:bg-rose-100 dark:border-rose-500/40 dark:bg-slate-900 dark:text-rose-200 cursor-pointer"
            >
              Account Details
            </button>
          </div>
        </div>
      )}

      {/* Auto-Reconcile Toast Banner */}
      {toastMessage && (
        <div className="mx-auto max-w-6xl px-4 pt-5 sm:px-6 lg:px-8">
          <div className="flex items-center justify-between gap-3 rounded-2xl border border-emerald-200 bg-emerald-50 px-5 py-3.5 text-sm font-medium text-emerald-900 shadow-xs dark:border-emerald-500/30 dark:bg-emerald-500/15 dark:text-emerald-200">
            <div className="flex items-center gap-2.5">
              <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-600 dark:text-emerald-400" />
              <span>{toastMessage}</span>
            </div>
            <button
              onClick={() => setToastMessage(null)}
              className="rounded-lg p-1 text-emerald-700 hover:bg-emerald-100 dark:text-emerald-300 dark:hover:bg-emerald-500/20 cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {/* Main Content */}
      <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6 lg:px-8">
        {route.page === 'admin' ? (
          authUser && isAdmin ? (
            <AdminPanel
              currentUser={authUser}
              rulesNeedDeploy={adminRulesNeedDeploy}
              onNotify={(msg) => setToastMessage(msg)}
            />
          ) : (
            <div className="rounded-2xl border border-slate-200 bg-white p-12 text-center shadow-xs dark:border-slate-800 dark:bg-slate-900">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-400">
                <ShieldCheck className="h-6 w-6" />
              </div>
              <h2 className="mt-4 text-2xl font-bold text-slate-900 dark:text-white">
                Admin Access Required
              </h2>
              <p className="mx-auto mt-2 max-w-md text-sm text-slate-500 dark:text-slate-400">
                {authUser
                  ? `Signed in as ${authUser.email || authUser.uid}, which does not have administrator permissions.`
                  : 'Sign in with an administrator account to access fleet statistics and user management.'}
              </p>
              <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
                {!authUser && (
                  <button
                    onClick={() => setAuthModalOpen(true)}
                    className="inline-flex items-center gap-2 rounded-xl bg-slate-900 px-5 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 dark:bg-amber-500 dark:text-slate-950 dark:hover:bg-amber-400 cursor-pointer"
                  >
                    Sign In
                  </button>
                )}
                <button
                  onClick={() => navigate({ page: 'fleet' })}
                  className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-5 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 cursor-pointer"
                >
                  <ArrowLeft className="h-4 w-4" />
                  Back to Fleet
                </button>
              </div>
            </div>
          )
        ) : route.page === 'parts' ? (
          <PartFinderView
            ships={ships}
            stockCache={stockCache}
            componentCatalog={componentCatalog}
            onEnsureCatalogCategories={ensureCatalogCategories}
            onSelectShip={(slug) => navigate({ page: 'ship', slug })}
            onEquipPartOnShip={handleEquipPartOnShip}
          />
        ) : route.page === 'shopping' ? (
          <ShoppingListView
            items={shoppingList}
            onTogglePurchased={handleTogglePurchased}
            onChangeShop={handleChangeShop}
            onApplyToShip={handleApplyPlanToShip}
            onRemoveItem={handleRemoveShoppingPlan}
            onClearInstalled={handleClearInstalled}
            onOpenShip={(shipId) => {
              const target = ships.find((s) => s.id === shipId);
              if (target) {
                navigate({ page: 'ship', slug: target.slug });
              } else {
                navigate({ page: 'fleet' });
              }
            }}
          />
        ) : route.page === 'ship' ? (
          selectedShip ? (
            <ShipDetailView
              ship={selectedShip}
              stockProfile={selectedShip.shipUuid ? stockCache[selectedShip.shipUuid] : undefined}
              componentCatalog={componentCatalog}
              onEnsureCatalogCategories={ensureCatalogCategories}
              shoppingItems={shoppingList}
              onBack={() => navigate({ page: 'fleet' })}
              onUpdateShip={handleUpdateShip}
              onDeleteShip={handleDeleteShip}
              onSyncStock={handleSyncStock}
              onRescanScreenshot={(ship) => {
                setRescanTarget(ship);
                setImportInitialTab('screenshot');
                setImportModalOpen(true);
              }}
              onAddShoppingPlan={handleAddShoppingPlan}
              onRemoveShoppingPlan={handleRemoveShoppingPlan}
              onOpenShoppingList={() => navigate({ page: 'shopping' })}
            />
          ) : (
            <div className="rounded-2xl border border-slate-200 bg-white p-12 text-center shadow-xs dark:border-slate-800 dark:bg-slate-900">
              <h2 className="text-2xl font-bold text-slate-900 dark:text-white">Ship not found</h2>
              <p className="mt-2 text-base text-slate-500 dark:text-slate-400">
                No ship with URL <code className="font-mono">/ship/{route.slug}</code> is saved in
                this hangar.
              </p>
              <button
                onClick={() => navigate({ page: 'fleet' })}
                className="mt-6 inline-flex items-center gap-2 rounded-xl bg-slate-900 px-5 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 dark:bg-amber-500 dark:text-slate-950 dark:hover:bg-amber-400 cursor-pointer"
              >
                <ArrowLeft className="h-4 w-4" />
                Back to Fleet
              </button>
            </div>
          )
        ) : (
          <FleetOverview
            ships={ships}
            stockCache={stockCache}
            componentCatalog={componentCatalog}
            shoppingItems={shoppingList}
            onSelectShip={(slug) => navigate({ page: 'ship', slug })}
            onOpenImport={() => {
              setRescanTarget(null);
              setImportInitialTab('screenshot');
              setImportModalOpen(true);
            }}
            onOpenAsopImport={() => {
              setRescanTarget(null);
              setImportInitialTab('asop');
              setImportModalOpen(true);
            }}
            onOpenRsiSync={() => setRsiModalOpen(true)}
          />
        )}
      </main>

      {/* Import / Screenshot OCR Modal */}
      {importModalOpen && (
        <ImportShipModal
          existingShip={rescanTarget}
          initialTab={importInitialTab}
          allShips={ships}
          stockCache={stockCache}
          onCacheStock={handleCacheStock}
          onSaveShip={handleSaveShip}
          onSaveLoadoutsBulk={handleSaveLoadoutsBulk}
          onSaveShipsBulk={handleSaveShipsBulk}
          onClose={() => {
            setImportModalOpen(false);
            setRescanTarget(null);
          }}
        />
      )}

      {/* RSI Hangar Sync Modal */}
      {rsiModalOpen && (
        <RsiHangarSyncModal
          existingShips={ships}
          lastRsiMeta={rsiMeta}
          onApplySync={handleApplyRsiSync}
          onClose={() => setRsiModalOpen(false)}
        />
      )}

      {/* Firebase Auth & Cloud Sync Modal */}
      {authModalOpen && (
        <AuthModal
          user={authUser}
          cloudSyncState={cloudSyncState}
          cloudError={cloudError}
          isAdmin={isAdmin}
          isBlocked={isAccountBlocked}
          blockedReason={blockedReason}
          shipCount={ships.length}
          screenshotCount={cloudScreenshotCount}
          onForcePullFromCloud={handleForcePullFromCloud}
          onForcePushToCloud={handleForcePushToCloud}
          onOpenAdmin={() => navigate({ page: 'admin' })}
          onClose={() => setAuthModalOpen(false)}
        />
      )}

      {/* Local Storage & Stock Cache Drawer */}
      {dataDrawerOpen && (
        <DataDrawer
          ships={ships}
          stockCache={stockCache}
          shoppingList={shoppingList}
          isCloudSignedIn={Boolean(authUser && !isAccountBlocked)}
          onCacheStock={handleCacheStock}
          onImportSnapshot={(importedShips, importedCache, importedShopping) => {
            const slugged = ensureShipSlugs(importedShips);
            setShips(slugged);
            setStockCache((prev) => ({ ...prev, ...importedCache }));
            const nextShopping = importedShopping ?? shoppingList;
            if (importedShopping) setShoppingList(importedShopping);
            if (authUser && !isAccountBlocked) {
              setCloudSyncState('syncing');
              syncFullHangarToCloud(authUser.uid, slugged, nextShopping, rsiMeta, true)
                .then((uploaded) => {
                  setShips(ensureShipSlugs(uploaded));
                  setCloudSyncState('synced');
                })
                .catch((err) => {
                  setCloudSyncState('error');
                  setCloudError(
                    err instanceof Error ? err.message : 'Failed to upload imported snapshot.',
                  );
                });
            }
          }}
          onClose={() => setDataDrawerOpen(false)}
        />
      )}
    </div>
  );
}
