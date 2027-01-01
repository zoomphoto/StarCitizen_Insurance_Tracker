import type { User } from 'firebase/auth';
import {
  ArrowLeft,
  Award,
  Ban,
  BookOpen,
  Box,
  Briefcase,
  Camera,
  CheckCircle2,
  Cloud,
  CloudOff,
  Loader2,
  Pickaxe,
  Radio,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AdminPanel } from './components/AdminPanel';
import { AuthModal, type CloudSyncState } from './components/AuthModal';
import { BlueprintsView } from './components/BlueprintsView';
import { DataDrawer } from './components/DataDrawer';
import { FleetDockLockup } from './components/FleetDockBrand';
import {
  CargoLoadoutIcon,
  DockingFleetIcon,
  InsuranceIcon,
  ManifestIcon,
  ScannerSearchIcon,
} from './components/FleetDockIcons';
import { FleetOverview } from './components/FleetOverview';
import { Footer } from './components/Footer';
import { ImportShipModal } from './components/ImportShipModal';
import { LiveTelemetryView } from './components/LiveTelemetryView';
import { MaterialFinderView } from './components/MaterialFinderView';
import { MiningView } from './components/MiningView';
import { MissionDetailView } from './components/MissionDetailView';
import { MissionsView } from './components/MissionsView';
import { PartFinderView } from './components/PartFinderView';
import { PilotManagerModal } from './components/PilotManagerModal';
import { PilotSwitcher } from './components/PilotSwitcher';
import {
  getPilotDisplayName,
  PILOT_ACCENT_OPTIONS,
  PILOT_ACCENT_STYLES,
} from './services/pilotStyles';
import { ReputationView } from './components/ReputationView';
import {
  RsiHangarSyncModal,
  type RsiSyncApplyPayload,
} from './components/RsiHangarSyncModal';
import { ShipDetailView } from './components/ShipDetailView';
import { ShoppingListView } from './components/ShoppingListView';
import { verifyAdminAccess } from './services/admin';
import {
  fetchGlobalApiSyncConfig,
  getAppliedCacheEpoch,
  setAppliedCacheEpoch,
} from './services/apiConfig';
import {
  clearAllLocalApiCaches,
  refreshStockBaselinesBatch,
  type MatchedShipUuidInfo,
} from './services/apiSyncManager';
import {
  fetchLiveUexPrices,
  fetchLocalBlueprints,
  fetchLocalFactions,
  fetchLocalManifest,
  fetchLocalMiningData,
  fetchLocalMissions,
  getCachedLocalManifest,
  getAppliedLocalBundleSig,
  getManifestSignature,
  setAppliedLocalBundleSig,
  shouldUseLocalGameData,
} from './services/localGameData';
import {
  deleteAltPilotFromCloud,
  deleteShipFromCloud,
  deleteShipsFromCloud,
  getCloudUserProfile,
  loadCloudAltPilotBlueprints,
  loadCloudHangar,
  loadCloudPilotRoster,
  saveCloudMeta,
  saveCloudPilotRoster,
  saveCloudStockCache,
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
import { sanitizeAvatarUrl } from './services/security';
import {
  buildAppUrl,
  getCurrentHistoryState,
  parseCurrentRoute,
  pushAppRoute,
  type AppRoute,
  type RouteHistoryState,
} from './services/router';
import { reconcileShoppingListForShip } from './services/shoppingReconciler';
import {
  buildFactionSlugMaps,
  buildMissionSlugMaps,
  ensureShipSlugs,
} from './services/slugs';
import {
  clearAllUserLocalDataOnSignOut,
  createDefaultPilotRoster,
  createUniquePilotId,
  deletePilotLocalData,
  getLastCloudUid,
  loadAltPilotBlueprintsLocal,
  loadPilotRoster,
  loadProgressionState,
  loadRsiMeta,
  loadShips,
  loadShoppingList,
  loadStockCache,
  normalizePilotHandle,
  PRIMARY_PILOT_ID,
  savePilotRoster,
  saveProgressionState,
  saveRsiMeta,
  saveShips,
  saveShoppingList,
  saveStockCache,
  setLastCloudUid,
} from './services/storage';
import { DEFAULT_PROGRESSION_STATE, makeScopeKey } from './services/progression';
import {
  fetchVehicleStockByUuid,
  findAndFetchVehicleStock,
  findStockProfileForShip,
  shipsMatchSameModel,
} from './services/wikiApi';
import type {
  AltPilotBlueprintSummary,
  BlueprintDefinition,
  CloudUserProfile,
  ComponentCatalogByCategory,
  ComponentCategory,
  FactionDefinition,
  MiningDataset,
  MissionDefinition,
  OwnedBlueprintEntry,
  PilotAccent,
  PilotProfile,
  PilotRosterState,
  ShipStockProfile,
  ShoppingListItem,
  TrackedShip,
  UserProgressionState,
} from './types';

const THEME_STORAGE_KEY = 'hangar_ledger_theme';

function mergeStockCaches(
  local: Record<string, ShipStockProfile>,
  remote: Record<string, ShipStockProfile>,
): Record<string, ShipStockProfile> {
  const merged: Record<string, ShipStockProfile> = { ...local };
  for (const [uuid, rProf] of Object.entries(remote)) {
    if (!rProf || !Array.isArray(rProf.stockComponents) || rProf.stockComponents.length === 0) {
      continue;
    }
    const lProf = merged[uuid];
    if (!lProf || lProf.stockComponents.length === 0) {
      merged[uuid] = rProf;
      continue;
    }
    const rTs = Date.parse(rProf.fetchedAt || '') || 0;
    const lTs = Date.parse(lProf.fetchedAt || '') || 0;
    if (rTs >= lTs) {
      merged[uuid] = {
        ...rProf,
        imageUrl: rProf.imageUrl || lProf.imageUrl,
        imageOriginalUrl: rProf.imageOriginalUrl || lProf.imageOriginalUrl,
      };
    } else if (!lProf.imageUrl && rProf.imageUrl) {
      merged[uuid] = {
        ...lProf,
        imageUrl: rProf.imageUrl,
        imageOriginalUrl: rProf.imageOriginalUrl,
      };
    }
  }
  return merged;
}

function stockCacheSignature(cache: Record<string, ShipStockProfile>): string {
  return Object.entries(cache)
    .filter(([, p]) => Boolean(p && p.uuid && p.stockComponents.length > 0))
    .map(([uuid, p]) => `${uuid}@${p.fetchedAt || ''}${p.imageUrl ? '#img' : ''}`)
    .sort()
    .join('|');
}

function getInitialTheme(): 'light' | 'dark' {
  try {
    const saved = localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === 'light') return 'light';
    if (saved === 'dark') return 'dark';
  } catch {
    // ignore
  }
  return 'dark';
}

export default function App() {
  const [theme, setTheme] = useState<'light' | 'dark'>(() => getInitialTheme());
  const [route, setRoute] = useState<AppRoute>(() => parseCurrentRoute());
  const [pilotRoster, setPilotRoster] = useState<PilotRosterState>(() => {
    if (isFirebaseConfigured) return createDefaultPilotRoster('');
    const initialRoute = parseCurrentRoute();
    const stored = loadPilotRoster();
    if (initialRoute.pilot && stored.pilots.some((p) => p.id === initialRoute.pilot)) {
      return { ...stored, activePilotId: initialRoute.pilot };
    }
    return stored;
  });
  const activePilotId = pilotRoster.activePilotId;
  const activePilot = useMemo(
    () => pilotRoster.pilots.find((p) => p.id === activePilotId) ?? pilotRoster.pilots[0],
    [pilotRoster, activePilotId],
  );
  const [isSwitchingPilot, setIsSwitchingPilot] = useState(false);
  const [altBlueprints, setAltBlueprints] = useState<AltPilotBlueprintSummary[]>(() =>
    isFirebaseConfigured ? [] : loadAltPilotBlueprintsLocal(pilotRoster.pilots, activePilotId),
  );

  const [ships, setShips] = useState<TrackedShip[]>(() =>
    isFirebaseConfigured ? [] : loadShips(activePilotId),
  );
  const [stockCache, setStockCache] = useState<Record<string, ShipStockProfile>>(() =>
    loadStockCache(),
  );
  const [componentCatalog, setComponentCatalog] = useState<ComponentCatalogByCategory>(() =>
    getCachedComponentCatalog(),
  );
  const [shoppingList, setShoppingList] = useState<ShoppingListItem[]>(() =>
    isFirebaseConfigured ? [] : loadShoppingList(activePilotId),
  );
  const [rsiMeta, setRsiMeta] = useState<CloudRsiMeta | undefined>(() =>
    isFirebaseConfigured ? undefined : loadRsiMeta(activePilotId),
  );
  const [progression, setProgression] = useState<UserProgressionState>(() =>
    isFirebaseConfigured ? { ...DEFAULT_PROGRESSION_STATE } : loadProgressionState(activePilotId),
  );

  // Progression game datasets (lazy-loaded from public/data/*.json on first visit to Reputation/Missions/Blueprints)
  const [factions, setFactions] = useState<FactionDefinition[]>([]);
  const [missions, setMissions] = useState<MissionDefinition[]>([]);
  const [blueprints, setBlueprints] = useState<BlueprintDefinition[]>([]);
  const [progressionDataLoaded, setProgressionDataLoaded] = useState(false);
  const [progressionDataError, setProgressionDataError] = useState<string | null>(null);

  // Mining & harvestable resource dataset (lazy-loaded from public/data/mining.json on first visit to Mining)
  const [miningData, setMiningData] = useState<MiningDataset | null>(null);
  const [miningDataError, setMiningDataError] = useState<string | null>(null);

  // Firebase Auth & Cloud Sync state
  const [authUser, setAuthUser] = useState<User | null>(null);
  const [authInitialized, setAuthInitialized] = useState(!isFirebaseConfigured);
  const [cloudSyncState, setCloudSyncState] = useState<CloudSyncState>('local');
  const [cloudError, setCloudError] = useState<string | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [adminRulesNeedDeploy, setAdminRulesNeedDeploy] = useState(false);
  const [isAccountBlocked, setIsAccountBlocked] = useState(false);
  const [blockedReason, setBlockedReason] = useState<string | null>(null);
  const authModalOpen = Boolean(route.authModal);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [syncingStockShipIds, setSyncingStockShipIds] = useState<Set<string>>(() => new Set());
  const hydratedUidRef = useRef<string | null>(null);
  const cloudReadyRef = useRef(false);
  const lastSyncedMetaJsonRef = useRef<string>('');
  const lastSyncedStockCacheSigRef = useRef<string>('');
  const userProfileRef = useRef<CloudUserProfile | null>(null);
  const lastSyncedProfileSigRef = useRef<string>('');
  const attemptedAutoStockRef = useRef<Set<string>>(new Set());
  const autoStockInflightRef = useRef(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // Refs to read latest local state during first-time sign-in migration & pilot switches without stale closures
  const pilotRosterRef = useRef(pilotRoster);
  const activePilotIdRef = useRef(activePilotId);
  const loadedPilotIdRef = useRef(activePilotId);
  const routeRef = useRef(route);
  const shipsRef = useRef(ships);
  const stockCacheRef = useRef(stockCache);
  const shoppingListRef = useRef(shoppingList);
  const rsiMetaRef = useRef(rsiMeta);
  const progressionRef = useRef(progression);

  useEffect(() => {
    pilotRosterRef.current = pilotRoster;
    activePilotIdRef.current = activePilotId;
    routeRef.current = route;
    shipsRef.current = ships;
    stockCacheRef.current = stockCache;
    shoppingListRef.current = shoppingList;
    rsiMetaRef.current = rsiMeta;
    progressionRef.current = progression;
  }, [pilotRoster, activePilotId, route, ships, stockCache, shoppingList, rsiMeta, progression]);

  // Persist pilot roster locally whenever it changes
  useEffect(() => {
    if (isFirebaseConfigured && (!authUser || !cloudReadyRef.current)) return;
    savePilotRoster(pilotRoster);
  }, [pilotRoster, authUser, cloudSyncState]);

  // Persist progression locally whenever it changes (guarded by loadedPilotIdRef so pilot switches never bleed)
  useEffect(() => {
    if (isFirebaseConfigured && (!authUser || !cloudReadyRef.current)) return;
    if (loadedPilotIdRef.current !== activePilotId) return;
    saveProgressionState(progression, activePilotId);
  }, [progression, activePilotId, authUser, cloudSyncState]);

  const needsProgressionData =
    route.page === 'reputation' ||
    route.page === 'missions' ||
    route.page === 'live' ||
    route.page === 'blueprints' ||
    route.page === 'materials' ||
    route.page === 'mining';

  // Lazy-load factions, missions, and blueprints when navigating to progression views.
  // Service-level inflight promises deduplicate concurrent calls (including React StrictMode remounts).
  useEffect(() => {
    if ((isFirebaseConfigured && !authUser) || !needsProgressionData || progressionDataLoaded) {
      return;
    }

    let cancelled = false;
    Promise.all([fetchLocalFactions(), fetchLocalMissions(), fetchLocalBlueprints()])
      .then(([facs, miss, bps]) => {
        if (cancelled) return;
        if (!facs && !miss && !bps) {
          setProgressionDataError(
            'Progression game data files not found. Run `npm run extract:gamedata` to generate factions, missions, and blueprints from Data.p4k.',
          );
          return;
        }
        setFactions(facs || []);
        setMissions(miss || []);
        setBlueprints(bps || []);
        setProgressionDataError(null);
        setProgressionDataLoaded(true);
      })
      .catch((err) => {
        if (cancelled) return;
        setProgressionDataError(
          err instanceof Error ? err.message : 'Failed to load progression datasets.',
        );
      });

    return () => {
      cancelled = true;
    };
  }, [authUser, needsProgressionData, progressionDataLoaded]);

  // Lazy-load mining & harvestable resource dataset when navigating to Mining or Blueprints tab.
  useEffect(() => {
    if (
      (isFirebaseConfigured && !authUser) ||
      (route.page !== 'mining' && route.page !== 'blueprints') ||
      miningData
    ) {
      return;
    }

    let cancelled = false;
    fetchLocalMiningData()
      .then((data) => {
        if (cancelled) return;
        if (!data) {
          if (route.page === 'mining') {
            setMiningDataError(
              'Mining game data file not found. Run `npm run extract:gamedata` to generate mining.json from Data.p4k.',
            );
          }
          return;
        }
        setMiningData(data);
        setMiningDataError(null);
      })
      .catch((err) => {
        if (cancelled) return;
        if (route.page === 'mining') {
          setMiningDataError(
            err instanceof Error ? err.message : 'Failed to load mining dataset.',
          );
        }
      });

    return () => {
      cancelled = true;
    };
  }, [authUser, route.page, miningData]);

  const miningMaterialSlugs = useMemo(
    () => (miningData ? new Set(miningData.materials.map((m) => m.slug)) : undefined),
    [miningData],
  );

  const staleMissionsRefreshAttemptedRef = useRef(false);

  // If an already-open tab (e.g. after Vite HMR or a fresh data deploy) still holds
  // missions from before per-material hauling items or ship cargo loot were extracted, force-refresh once.
  useEffect(() => {
    if (!progressionDataLoaded || staleMissionsRefreshAttemptedRef.current) return;
    const hasStaleHauling = missions.some(
      (m) =>
        m.hauling?.commodities &&
        m.hauling.commodities.length > 0 &&
        (!m.hauling.items || m.hauling.items.length === 0) &&
        (!m.hauling.alternatives || m.hauling.alternatives.length === 0),
    );
    const missingCargoLoot =
      missions.length > 0 && !missions.some((m) => (m.cargoLoot?.length ?? 0) > 0);
    if (!hasStaleHauling && !missingCargoLoot) return;

    staleMissionsRefreshAttemptedRef.current = true;
    let cancelled = false;
    fetchLocalMissions(true)
      .then((fresh) => {
        if (!cancelled && fresh && fresh.length > 0) {
          setMissions(fresh);
        }
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [progressionDataLoaded, missions]);

  // Modal state
  const [rsiModalOpen, setRsiModalOpen] = useState(false);
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [importInitialTab, setImportInitialTab] = useState<'screenshot' | 'asop' | 'wiki'>(
    'screenshot',
  );
  const [rescanTarget, setRescanTarget] = useState<TrackedShip | null>(null);
  const [dataDrawerOpen, setDataDrawerOpen] = useState(false);

  // Subscribe to Firebase Auth & hydrate cloud hangar automatically when signed in
  useEffect(() => {
    if (!isFirebaseConfigured) return;

    const unsubscribe = subscribeToAuth((user) => {
      setAuthUser(user);
      setAuthInitialized(true);

      if (!user) {
        const hadSignedInSession = Boolean(hydratedUidRef.current);
        hydratedUidRef.current = null;
        cloudReadyRef.current = false;
        lastSyncedMetaJsonRef.current = '';
        lastSyncedStockCacheSigRef.current = '';
        lastSyncedProfileSigRef.current = '';
        userProfileRef.current = null;
        setIsAdmin(false);
        setAdminRulesNeedDeploy(false);
        setIsAccountBlocked(false);
        setBlockedReason(null);
        setCloudSyncState('local');
        setCloudError(null);
        setImportModalOpen(false);
        setRsiModalOpen(false);
        setDataDrawerOpen(false);

        if (routeRef.current.authModal || routeRef.current.pilotsModal) {
          const { authModal: _a, pilotsModal: _p, ...cleanRoute } = routeRef.current;
          void _a;
          void _p;
          pushAppRoute(cleanRoute as AppRoute, true);
          setRoute(cleanRoute as AppRoute);
        }

        // Fix cross-account local state bleed: when actively signing out of a cloud account,
        // clear previous user's pilot data from memory and localStorage.
        if (hadSignedInSession) {
          clearAllUserLocalDataOnSignOut(pilotRosterRef.current.pilots);
          const freshRoster = createDefaultPilotRoster('');
          loadedPilotIdRef.current = PRIMARY_PILOT_ID;
          activePilotIdRef.current = PRIMARY_PILOT_ID;
          pilotRosterRef.current = freshRoster;
          shipsRef.current = [];
          shoppingListRef.current = [];
          rsiMetaRef.current = undefined;
          progressionRef.current = { ...DEFAULT_PROGRESSION_STATE };
          setPilotRoster(freshRoster);
          setShips([]);
          setShoppingList([]);
          setRsiMeta(undefined);
          setProgression({ ...DEFAULT_PROGRESSION_STATE });
          setAltBlueprints([]);
        }
        return;
      }

      if (hydratedUidRef.current === user.uid) return;
      hydratedUidRef.current = user.uid;
      cloudReadyRef.current = false;
      userProfileRef.current = null;
      lastSyncedProfileSigRef.current = '';
      lastSyncedStockCacheSigRef.current = '';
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
        // Prevent cross-account or pre-auth local bleed into any signed-in Firebase account
        const lastUid = getLastCloudUid();
        const isSwitchingOrFreshBrowser = !lastUid || lastUid !== user.uid;
        if (isSwitchingOrFreshBrowser) {
          clearAllUserLocalDataOnSignOut(pilotRosterRef.current.pilots);
          const cleanRoster = createDefaultPilotRoster('');
          loadedPilotIdRef.current = PRIMARY_PILOT_ID;
          activePilotIdRef.current = PRIMARY_PILOT_ID;
          pilotRosterRef.current = cleanRoster;
          shipsRef.current = [];
          shoppingListRef.current = [];
          rsiMetaRef.current = undefined;
          progressionRef.current = { ...DEFAULT_PROGRESSION_STATE };
          setPilotRoster(cleanRoster);
          setShips([]);
          setShoppingList([]);
          setRsiMeta(undefined);
          setProgression({ ...DEFAULT_PROGRESSION_STATE });
          setAltBlueprints([]);
        }
        setLastCloudUid(user.uid);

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

        // Load multi-pilot roster from cloud (falling back cleanly to default primary pilot)
        const cloudRoster = await loadCloudPilotRoster(
          user.uid,
          profile?.rsiHandle || '',
        ).catch(() => null);
        if (hydratedUidRef.current !== user.uid) return;

        let resolvedRoster: PilotRosterState =
          cloudRoster ?? createDefaultPilotRoster(profile?.rsiHandle || '');

        // Honor ?pilot=<id> query parameter on load when that pilot exists in the roster
        const urlPilot = routeRef.current.pilot;
        if (urlPilot && resolvedRoster.pilots.some((p) => p.id === urlPilot)) {
          resolvedRoster = { ...resolvedRoster, activePilotId: urlPilot };
        }
        const targetPilotId = resolvedRoster.activePilotId;

        const cloud = await loadCloudHangar(user.uid, targetPilotId);
        if (hydratedUidRef.current !== user.uid) return;

        // Auto-seed primary pilot handle from RSI sync metadata if not named yet
        if (
          targetPilotId === PRIMARY_PILOT_ID &&
          !resolvedRoster.pilots[0]?.handle &&
          (cloud.rsiMeta?.handle || profile?.rsiHandle)
        ) {
          const seededHandle = normalizePilotHandle(
            cloud.rsiMeta?.handle || profile?.rsiHandle || '',
          );
          if (seededHandle) {
            resolvedRoster = {
              ...resolvedRoster,
              pilots: resolvedRoster.pilots.map((p, idx) =>
                idx === 0 ? { ...p, handle: seededHandle } : p,
              ),
            };
          }
        }

        loadedPilotIdRef.current = targetPilotId;
        activePilotIdRef.current = targetPilotId;
        pilotRosterRef.current = resolvedRoster;
        setPilotRoster(resolvedRoster);

        if (!cloudRoster && Boolean(resolvedRoster.pilots[0]?.handle)) {
          saveCloudPilotRoster(user.uid, resolvedRoster).catch(() => {
            // Non-fatal if older Firestore rules are still deployed
          });
        }

        let activeShips = cloud.ships;
        let activeShopping = cloud.shoppingList;
        let activeRsiMeta = cloud.rsiMeta;

        const mergedStock = mergeStockCaches(stockCacheRef.current, cloud.stockCache || {});
        stockCacheRef.current = mergedStock;
        setStockCache(mergedStock);
        // Mark synced only if cloud already has every profile in mergedStock; otherwise let debounced sync push local additions up
        lastSyncedStockCacheSigRef.current = stockCacheSignature(cloud.stockCache || {});

        if (cloud.hasCloudData) {
          const activeProgression = cloud.progression ?? { ...DEFAULT_PROGRESSION_STATE };
          lastSyncedMetaJsonRef.current = JSON.stringify({
            pilotId: targetPilotId,
            shoppingList: cloud.shoppingList,
            rsiMeta: activeRsiMeta,
            progression: activeProgression,
          });
          setShips(cloud.ships);
          setShoppingList(cloud.shoppingList);
          setRsiMeta(cloud.rsiMeta);
          setProgression(activeProgression);
          cloudReadyRef.current = true;
          setCloudSyncState('synced');
        } else {
          // Brand-new Firebase account or clean empty alt pilot: always start with 0 ships
          const emptyProg = { ...DEFAULT_PROGRESSION_STATE };
          activeShips = [];
          activeShopping = [];
          activeRsiMeta = undefined;
          if (targetPilotId === PRIMARY_PILOT_ID) {
            setCloudSyncState('syncing');
            await saveCloudMeta(user.uid, [], undefined, emptyProg, PRIMARY_PILOT_ID);
            if (hydratedUidRef.current !== user.uid) return;
          }
          lastSyncedMetaJsonRef.current = JSON.stringify({
            pilotId: targetPilotId,
            shoppingList: [],
            rsiMeta: undefined,
            progression: emptyProg,
          });
          setShips([]);
          setShoppingList([]);
          setRsiMeta(undefined);
          setProgression(emptyProg);
          cloudReadyRef.current = true;
          setCloudSyncState('synced');
          if (targetPilotId === PRIMARY_PILOT_ID) {
            setToastMessage('Welcome to FleetDock! Your cloud hangar is ready.');
          }
        }

        // Load lightweight cross-alt blueprint ownership summaries in parallel
        loadCloudAltPilotBlueprints(user.uid, resolvedRoster.pilots, targetPilotId)
          .then((summaries) => {
            if (hydratedUidRef.current !== user.uid || activePilotIdRef.current !== targetPilotId) {
              return;
            }
            setAltBlueprints(summaries);
          })
          .catch(() => {
            // Non-fatal
          });

        // Upsert root user profile & live summary stats for the Admin Panel (only when on primary pilot)
        if (targetPilotId === PRIMARY_PILOT_ID) {
          try {
            const primaryHandle =
              resolvedRoster.pilots[0]?.handle || activeRsiMeta?.handle || undefined;
            const check = await syncCloudUserProfile(
              user,
              activeShips,
              activeShopping,
              primaryHandle ? { ...activeRsiMeta, handle: primaryHandle } : activeRsiMeta,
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
              handle: primaryHandle ?? null,
            });
          } catch {
            // Non-fatal until updated Firestore rules are deployed
          }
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

  // Keep `users/{uid}` aggregate counts up to date when primary pilot ships/shopping/RSI meta change
  useEffect(() => {
    if (!authUser || !cloudReadyRef.current || isAccountBlocked) return;
    if (activePilotId !== PRIMARY_PILOT_ID || loadedPilotIdRef.current !== PRIMARY_PILOT_ID) return;
    const primaryHandle = pilotRoster.pilots[0]?.handle || rsiMeta?.handle || null;
    const sig = JSON.stringify({
      ships: ships.length,
      updated: ships.filter((s) => s.loadoutUpdated !== false).length,
      pledged: ships.filter((s) => Boolean(s.rsiPledge?.inHangar)).length,
      shots: ships.filter((s) => Boolean(s.screenshotUrl || s.screenshotDataUrl)).length,
      shopping: shoppingList.filter((it) => it.status !== 'installed').length,
      handle: primaryHandle,
    });
    if (sig === lastSyncedProfileSigRef.current) return;

    const timer = window.setTimeout(() => {
      syncCloudUserProfile(
        authUser,
        ships,
        shoppingList,
        primaryHandle ? { ...rsiMeta, handle: primaryHandle } : rsiMeta,
        userProfileRef.current,
      )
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
  }, [authUser, isAccountBlocked, activePilotId, pilotRoster.pilots, ships, shoppingList, rsiMeta]);

  // Persist active pilot's shoppingList, rsiMeta & progression changes to Firestore (debounced)
  useEffect(() => {
    if (!authUser || !cloudReadyRef.current || isAccountBlocked) return;
    if (loadedPilotIdRef.current !== activePilotId) return;
    const pilotId = activePilotId;
    const serialized = JSON.stringify({ pilotId, shoppingList, rsiMeta, progression });
    if (serialized === lastSyncedMetaJsonRef.current) return;
    const uid = authUser.uid;
    const timer = window.setTimeout(() => {
      if (activePilotIdRef.current !== pilotId) return;
      setCloudSyncState('syncing');
      saveCloudMeta(uid, shoppingList, rsiMeta, progression, pilotId)
        .then(() => {
          if (activePilotIdRef.current === pilotId) {
            lastSyncedMetaJsonRef.current = serialized;
          }
          setCloudSyncState('synced');
          setCloudError(null);
        })
        .catch((err) => {
          setCloudSyncState('error');
          setCloudError(err instanceof Error ? err.message : 'Failed to save metadata to Firebase.');
        });
    }, 450);
    return () => window.clearTimeout(timer);
  }, [authUser, isAccountBlocked, activePilotId, shoppingList, rsiMeta, progression]);

  const persistShipsToCloud = useCallback(
    (targets: TrackedShip[]) => {
      if (!authUser || isAccountBlocked || targets.length === 0) return;
      const uid = authUser.uid;
      const pilotId = activePilotIdRef.current;
      setCloudSyncState('syncing');
      Promise.all(targets.map((s) => saveShipToCloud(uid, s, pilotId)))
        .then((uploadedShips) => {
          if (activePilotIdRef.current !== pilotId) return;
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

  // Merge newly fetched Wiki/local stock profiles, prune superseded or deleted UUIDs,
  // and permanently link missing/stale shipUuid on tracked ships
  const applyFetchedStockProfiles = useCallback(
    (
      updates: Record<string, ShipStockProfile>,
      matchedShipUuids?: Record<string, MatchedShipUuidInfo>,
      removedUuids?: string[],
    ) => {
      const mergedStockCache = { ...stockCacheRef.current };
      let removedAny = false;
      if (removedUuids && removedUuids.length > 0) {
        for (const staleUuid of removedUuids) {
          if (staleUuid in mergedStockCache && !(staleUuid in updates)) {
            delete mergedStockCache[staleUuid];
            removedAny = true;
          }
        }
      }
      Object.assign(mergedStockCache, updates);

      const hasStockChanges = Object.keys(updates).length > 0 || removedAny;
      if (hasStockChanges) {
        stockCacheRef.current = mergedStockCache;
        setStockCache(mergedStockCache);
      }

      const shipsToPersist: TrackedShip[] = [];
      const currentShips = shipsRef.current;
      const nextShips = currentShips.map((ship) => {
        const explicit = matchedShipUuids?.[ship.id];
        const resolved =
          explicit ??
          (() => {
            const prof = findStockProfileForShip(ship, mergedStockCache);
            return prof
              ? { uuid: prof.uuid, manufacturer: prof.manufacturer, role: prof.role }
              : undefined;
          })();
        if (!resolved) return ship;

        const needsUuidUpdate = ship.shipUuid !== resolved.uuid;
        const needsMfrUpdate =
          (!ship.manufacturer || ship.manufacturer === 'Unknown Manufacturer') &&
          Boolean(resolved.manufacturer);
        const needsRoleUpdate =
          (!ship.role || ship.role === 'Spaceship') && Boolean(resolved.role);
        if (!needsUuidUpdate && !needsMfrUpdate && !needsRoleUpdate) return ship;

        const updated: TrackedShip = {
          ...ship,
          shipUuid: resolved.uuid,
          manufacturer: needsMfrUpdate ? resolved.manufacturer! : ship.manufacturer,
          role: needsRoleUpdate ? resolved.role! : ship.role,
        };
        shipsToPersist.push(updated);
        return updated;
      });

      if (shipsToPersist.length > 0) {
        shipsRef.current = nextShips;
        setShips(nextShips);
        persistShipsToCloud(shipsToPersist);
      }

      // Immediately persist updated stock baselines to Firestore so reloading right after an Admin sync sticks
      if (authUser && cloudReadyRef.current && !isAccountBlocked && hasStockChanges) {
        const sig = stockCacheSignature(mergedStockCache);
        if (sig !== lastSyncedStockCacheSigRef.current) {
          saveCloudStockCache(authUser.uid, mergedStockCache, nextShips)
            .then(() => {
              lastSyncedStockCacheSigRef.current = sig;
            })
            .catch(() => {
              // Non-fatal; debounced sync will retry if needed
            });
        }
      }
    },
    [authUser, isAccountBlocked, persistShipsToCloud],
  );

  const applyFetchedStockProfilesRef = useRef(applyFetchedStockProfiles);
  useEffect(() => {
    applyFetchedStockProfilesRef.current = applyFetchedStockProfiles;
  }, [applyFetchedStockProfiles]);

  // Persist stockCache to Firestore (`users/{uid}/meta/stockCache`) so Admin/Wiki baseline updates stick across sessions & devices
  useEffect(() => {
    if (!authUser || !cloudReadyRef.current || isAccountBlocked) return;
    const sig = stockCacheSignature(stockCache);
    if (sig === lastSyncedStockCacheSigRef.current) return;
    const uid = authUser.uid;
    const timer = window.setTimeout(() => {
      saveCloudStockCache(uid, stockCache, shipsRef.current)
        .then(() => {
          lastSyncedStockCacheSigRef.current = sig;
        })
        .catch(() => {
          // Non-fatal
        });
    }, 600);
    return () => window.clearTimeout(timer);
  }, [authUser, isAccountBlocked, stockCache]);

  // Check server-hosted Data.p4k JSON bundle on startup so every user automatically upgrades
  // whenever a new patch (e.g. 5.0.0) is deployed, and warm live UEX Corp shop prices.
  useEffect(() => {
    let cancelled = false;
    fetchLocalManifest(false)
      .then((manifest) => {
        if (cancelled || !manifest || !shouldUseLocalGameData(manifest)) return;
        const sig = getManifestSignature(manifest);
        const appliedSig = getAppliedLocalBundleSig();

        // Silently warm live UEX Corp store prices in background
        fetchLiveUexPrices(false).catch(() => null);

        if (appliedSig === sig) return;

        clearAllLocalApiCaches();
        setAppliedLocalBundleSig(sig);
        setComponentCatalog({});
        setProgressionDataLoaded(false);
        setMiningData(null);
        setMiningDataError(null);
        attemptedAutoStockRef.current.clear();

        const targets = [
          ...Object.values(stockCacheRef.current).map((p) => ({
            uuid: p.uuid,
            name: p.name,
          })),
          ...shipsRef.current.map((s) => ({
            uuid: s.shipUuid,
            name: s.name,
            shipId: s.id,
          })),
        ];
        if (targets.length > 0) {
          refreshStockBaselinesBatch(targets)
            .then((batchRes) => {
              if (cancelled) return;
              if (
                Object.keys(batchRes.updatedProfiles).length > 0 ||
                batchRes.replacedUuids.length > 0
              ) {
                applyFetchedStockProfilesRef.current(
                  batchRes.updatedProfiles,
                  batchRes.matchedShipUuids,
                  batchRes.replacedUuids,
                );
              }
            })
            .catch(() => {
              // Non-fatal
            });
        }
      })
      .catch(() => {
        // Non-fatal
      });

    return () => {
      cancelled = true;
    };
  }, []);

  // Check global admin API sync config on startup so every user picks up newly pushed Star Citizen patches
  useEffect(() => {
    let cancelled = false;
    fetchGlobalApiSyncConfig(false)
      .then((res) => {
        if (cancelled) return;
        const appliedEpoch = getAppliedCacheEpoch();
        if (res.config.cacheEpoch <= Math.max(1, appliedEpoch)) {
          if (appliedEpoch === 0) {
            setAppliedCacheEpoch(res.config.cacheEpoch);
          }
          return;
        }
        clearAllLocalApiCaches();
        setAppliedCacheEpoch(res.config.cacheEpoch);
        setComponentCatalog({});
        setProgressionDataLoaded(false);
        setMiningData(null);
        setMiningDataError(null);
        attemptedAutoStockRef.current.clear();

        const targets = [
          ...Object.values(stockCacheRef.current).map((p) => ({
            uuid: p.uuid,
            name: p.name,
          })),
          ...shipsRef.current.map((s) => ({
            uuid: s.shipUuid,
            name: s.name,
            shipId: s.id,
          })),
        ];
        if (targets.length > 0) {
          refreshStockBaselinesBatch(targets)
            .then((batchRes) => {
              if (cancelled) return;
              if (
                Object.keys(batchRes.updatedProfiles).length > 0 ||
                batchRes.replacedUuids.length > 0
              ) {
                applyFetchedStockProfilesRef.current(
                  batchRes.updatedProfiles,
                  batchRes.matchedShipUuids,
                  batchRes.replacedUuids,
                );
              }
            })
            .catch(() => {
              // Non-fatal if offline
            });
        }
      })
      .catch(() => {
        // Non-fatal if offline or rules not yet deployed
      });

    return () => {
      cancelled = true;
    };
  }, []);

  const isCloudLoading = cloudSyncState === 'loading';

  // Auto-hydrate missing Wiki stock baselines for fleet ships so opening the site never leaves ships stuck on "(No Wiki stock)"
  useEffect(() => {
    if (!authInitialized || (isFirebaseConfigured && !authUser) || isCloudLoading) return;
    if (autoStockInflightRef.current) return;

    const missing = ships.filter((ship) => {
      if (findStockProfileForShip(ship, stockCache)) return false;
      const attemptKey = `${ship.id}::${ship.shipUuid || ''}::${ship.name.trim().toLowerCase()}`;
      return !attemptedAutoStockRef.current.has(attemptKey);
    });

    if (missing.length === 0) return;

    autoStockInflightRef.current = true;

    const missingIds = missing.map((s) => s.id);
    for (const s of missing) {
      attemptedAutoStockRef.current.add(
        `${s.id}::${s.shipUuid || ''}::${s.name.trim().toLowerCase()}`,
      );
    }

    setSyncingStockShipIds((prev) => {
      const next = new Set(prev);
      for (const id of missingIds) next.add(id);
      return next;
    });

    refreshStockBaselinesBatch(
      missing.map((s) => ({ uuid: s.shipUuid, name: s.name, shipId: s.id })),
    )
      .then((res) => {
        if (!mountedRef.current) return;
        if (
          Object.keys(res.updatedProfiles).length > 0 ||
          Object.keys(res.matchedShipUuids).length > 0
        ) {
          applyFetchedStockProfilesRef.current(res.updatedProfiles, res.matchedShipUuids);
        }
      })
      .catch(() => {
        // Non-fatal if offline
      })
      .finally(() => {
        autoStockInflightRef.current = false;
        if (mountedRef.current) {
          setSyncingStockShipIds((prev) => {
            const next = new Set(prev);
            for (const id of missingIds) next.delete(id);
            return next;
          });
        }
      });
  }, [authInitialized, authUser, isCloudLoading, ships, stockCache]);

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

  const navigate = useCallback(
    (
      nextRoute: AppRoute,
      replace = false,
      options?: {
        scrollTop?: boolean;
        historyState?: RouteHistoryState;
        clearPilot?: boolean;
      },
    ) => {
      const currentAltPilot =
        activePilotIdRef.current !== PRIMARY_PILOT_ID ? activePilotIdRef.current : undefined;
      const resolvedRoute: AppRoute = {
        ...nextRoute,
        pilot: options?.clearPilot ? undefined : (nextRoute.pilot ?? currentAltPilot),
      };
      pushAppRoute(resolvedRoute, replace, options?.historyState);
      setRoute((prev) => {
        const shouldScroll =
          options?.scrollTop !== undefined
            ? options.scrollTop
            : !replace &&
              (prev.page !== resolvedRoute.page ||
                (resolvedRoute.page === 'missions' &&
                  Boolean(resolvedRoute.missionSlug) &&
                  (prev.page !== 'missions' || prev.missionSlug !== resolvedRoute.missionSlug)) ||
                (resolvedRoute.page === 'ship' &&
                  (prev.page !== 'ship' || prev.slug !== resolvedRoute.slug)));
        if (shouldScroll) {
          window.scrollTo({ top: 0, behavior: 'instant' });
        }
        return resolvedRoute;
      });
    },
    [],
  );

  const pilotUrl = useCallback(
    (target: AppRoute): string =>
      buildAppUrl({
        ...target,
        pilot: activePilotId !== PRIMARY_PILOT_ID ? activePilotId : undefined,
      }),
    [activePilotId],
  );

  const persistPilotRoster = useCallback(
    (nextRoster: PilotRosterState) => {
      pilotRosterRef.current = nextRoster;
      setPilotRoster(nextRoster);
      savePilotRoster(nextRoster);
      if (authUser && !isAccountBlocked) {
        saveCloudPilotRoster(authUser.uid, nextRoster).catch((err) => {
          console.warn('Could not save pilot roster to Firestore:', err);
        });
      }
    },
    [authUser, isAccountBlocked],
  );

  const refreshAltBlueprints = useCallback(
    async (roster: PilotRosterState, excludePilotId: string) => {
      if (authUser && !isAccountBlocked) {
        try {
          const cloudSummaries = await loadCloudAltPilotBlueprints(
            authUser.uid,
            roster.pilots,
            excludePilotId,
          );
          if (activePilotIdRef.current === excludePilotId) {
            setAltBlueprints(cloudSummaries);
          }
          return;
        } catch {
          // Fall back to local cache
        }
      }
      setAltBlueprints(loadAltPilotBlueprintsLocal(roster.pilots, excludePilotId));
    },
    [authUser, isAccountBlocked],
  );

  const handleSwitchPilot = useCallback(
    async (
      targetPilotId: string,
      options?: { silent?: boolean; rosterOverride?: PilotRosterState; skipUrlSync?: boolean },
    ) => {
      const currentRoster = options?.rosterOverride ?? pilotRosterRef.current;
      const targetPilot = currentRoster.pilots.find((p) => p.id === targetPilotId);
      if (!targetPilot) return;
      const outgoingPilotId = activePilotIdRef.current;
      if (outgoingPilotId === targetPilotId && !options?.rosterOverride) return;

      // Flush outgoing pilot's local & cloud meta state before switching
      if (loadedPilotIdRef.current === outgoingPilotId) {
        saveShips(shipsRef.current, outgoingPilotId);
        saveShoppingList(shoppingListRef.current, outgoingPilotId);
        saveRsiMeta(rsiMetaRef.current, outgoingPilotId);
        saveProgressionState(progressionRef.current, outgoingPilotId);

        if (authUser && cloudReadyRef.current && !isAccountBlocked) {
          const outgoingMetaJson = JSON.stringify({
            pilotId: outgoingPilotId,
            shoppingList: shoppingListRef.current,
            rsiMeta: rsiMetaRef.current,
            progression: progressionRef.current,
          });
          if (outgoingMetaJson !== lastSyncedMetaJsonRef.current) {
            await saveCloudMeta(
              authUser.uid,
              shoppingListRef.current,
              rsiMetaRef.current,
              progressionRef.current,
              outgoingPilotId,
            ).catch(() => {
              // Non-fatal
            });
          }
        }
      }

      const nextRoster: PilotRosterState = {
        ...currentRoster,
        activePilotId: targetPilotId,
      };
      setIsSwitchingPilot(true);
      cloudReadyRef.current = false;

      let nextShips: TrackedShip[];
      let nextShopping: ShoppingListItem[];
      let nextRsiMeta: CloudRsiMeta | undefined;
      let nextProgression: UserProgressionState;

      if (authUser && !isAccountBlocked) {
        setCloudSyncState('loading');
        try {
          const cloud = await loadCloudHangar(authUser.uid, targetPilotId);
          nextShips = cloud.hasCloudData ? cloud.ships : [];
          nextShopping = cloud.hasCloudData ? cloud.shoppingList : [];
          nextRsiMeta = cloud.hasCloudData ? cloud.rsiMeta : undefined;
          nextProgression =
            cloud.progression ?? { ...DEFAULT_PROGRESSION_STATE };
          setCloudSyncState('synced');
          setCloudError(null);
        } catch (err) {
          nextShips = loadShips(targetPilotId);
          nextShopping = loadShoppingList(targetPilotId);
          nextRsiMeta = loadRsiMeta(targetPilotId);
          nextProgression = loadProgressionState(targetPilotId);
          setCloudSyncState('error');
          setCloudError(
            err instanceof Error
              ? err.message
              : 'Could not load alt pilot from Firebase. Check that updated Firestore rules are deployed.',
          );
        }
      } else {
        nextShips = loadShips(targetPilotId);
        nextShopping = loadShoppingList(targetPilotId);
        nextRsiMeta = loadRsiMeta(targetPilotId);
        nextProgression = loadProgressionState(targetPilotId);
      }

      loadedPilotIdRef.current = targetPilotId;
      activePilotIdRef.current = targetPilotId;
      shipsRef.current = nextShips;
      shoppingListRef.current = nextShopping;
      rsiMetaRef.current = nextRsiMeta;
      progressionRef.current = nextProgression;
      lastSyncedMetaJsonRef.current = JSON.stringify({
        pilotId: targetPilotId,
        shoppingList: nextShopping,
        rsiMeta: nextRsiMeta,
        progression: nextProgression,
      });

      setShips(nextShips);
      setShoppingList(nextShopping);
      setRsiMeta(nextRsiMeta);
      setProgression(nextProgression);
      persistPilotRoster(nextRoster);
      cloudReadyRef.current = true;
      setIsSwitchingPilot(false);

      void refreshAltBlueprints(nextRoster, targetPilotId);

      if (!options?.skipUrlSync) {
        const curRoute = routeRef.current;
        const nextPilotParam = targetPilotId !== PRIMARY_PILOT_ID ? targetPilotId : undefined;
        if (curRoute.page === 'ship') {
          navigate(
            {
              page: 'fleet',
              pilot: nextPilotParam,
              ...(curRoute.pilotsModal ? { pilotsModal: true } : {}),
            },
            false,
            { clearPilot: targetPilotId === PRIMARY_PILOT_ID },
          );
        } else {
          navigate(
            {
              ...curRoute,
              pilot: nextPilotParam,
            },
            true,
            { scrollTop: false, clearPilot: targetPilotId === PRIMARY_PILOT_ID },
          );
        }
      }

      if (!options?.silent) {
        setToastMessage(`Switched active pilot to ${getPilotDisplayName(targetPilot)}.`);
      }
    },
    [authUser, isAccountBlocked, navigate, persistPilotRoster, refreshAltBlueprints],
  );

  const handleUpdatePilot = useCallback(
    (
      pilotId: string,
      updates: { handle: string; label?: string; accent: PilotAccent },
    ) => {
      const now = new Date().toISOString();
      const nextRoster: PilotRosterState = {
        ...pilotRosterRef.current,
        pilots: pilotRosterRef.current.pilots.map((p) =>
          p.id === pilotId
            ? {
                ...p,
                handle: normalizePilotHandle(updates.handle),
                label: updates.label?.trim() || undefined,
                accent: updates.accent,
                updatedAt: now,
              }
            : p,
        ),
      };
      persistPilotRoster(nextRoster);
      setAltBlueprints((prev) =>
        prev.map((alt) =>
          alt.pilotId === pilotId
            ? {
                ...alt,
                handle: normalizePilotHandle(updates.handle) || alt.handle,
                accent: updates.accent,
              }
            : alt,
        ),
      );
      setToastMessage(`Updated pilot profile for ${normalizePilotHandle(updates.handle)}.`);
    },
    [persistPilotRoster],
  );

  const handleAddPilot = useCallback(
    (payload: {
      handle: string;
      label?: string;
      accent: PilotAccent;
      switchImmediately: boolean;
    }) => {
      const cleaned = normalizePilotHandle(payload.handle);
      if (!cleaned) return;
      const existing = pilotRosterRef.current.pilots;
      const newId = createUniquePilotId(
        cleaned,
        existing.map((p) => p.id),
      );
      const now = new Date().toISOString();
      const newPilot: PilotProfile = {
        id: newId,
        handle: cleaned,
        ...(payload.label?.trim() ? { label: payload.label.trim().slice(0, 32) } : {}),
        accent: payload.accent,
        isPrimary: false,
        createdAt: now,
      };
      const nextRoster: PilotRosterState = {
        pilots: [...existing, newPilot],
        activePilotId: pilotRosterRef.current.activePilotId,
      };
      if (payload.switchImmediately) {
        void handleSwitchPilot(newId, { rosterOverride: nextRoster });
      } else {
        persistPilotRoster(nextRoster);
        setToastMessage(`Added alt pilot "${cleaned}". Switch to it anytime from the top bar.`);
      }
    },
    [handleSwitchPilot, persistPilotRoster],
  );

  const handleQuickAddAlt = useCallback(
    (handle: string) => {
      const cleaned = normalizePilotHandle(handle);
      if (!cleaned) return;
      if (
        pilotRosterRef.current.pilots.some(
          (p) => p.handle.trim().toLowerCase() === cleaned.toLowerCase(),
        )
      ) {
        return;
      }
      const usedAccents = new Set(pilotRosterRef.current.pilots.map((p) => p.accent));
      const accent = PILOT_ACCENT_OPTIONS.find((a) => !usedAccents.has(a)) || 'sky';
      handleAddPilot({ handle: cleaned, label: 'Alt', accent, switchImmediately: false });
    },
    [handleAddPilot],
  );

  const handleDeletePilot = useCallback(
    async (pilotId: string) => {
      if (pilotId === PRIMARY_PILOT_ID) return;
      const target = pilotRosterRef.current.pilots.find((p) => p.id === pilotId);
      if (!target) return;

      const remainingPilots = pilotRosterRef.current.pilots.filter((p) => p.id !== pilotId);
      const nextRoster: PilotRosterState = {
        pilots: remainingPilots,
        activePilotId:
          pilotRosterRef.current.activePilotId === pilotId
            ? PRIMARY_PILOT_ID
            : pilotRosterRef.current.activePilotId,
      };

      if (activePilotIdRef.current === pilotId) {
        await handleSwitchPilot(PRIMARY_PILOT_ID, {
          silent: true,
          rosterOverride: nextRoster,
        });
      } else {
        persistPilotRoster(nextRoster);
      }

      deletePilotLocalData(pilotId);
      if (authUser && !isAccountBlocked) {
        await deleteAltPilotFromCloud(authUser.uid, pilotId);
      }
      setAltBlueprints((prev) => prev.filter((a) => a.pilotId !== pilotId));
      setToastMessage(`Removed alt pilot "${getPilotDisplayName(target)}".`);
    },
    [authUser, isAccountBlocked, handleSwitchPilot, persistPilotRoster],
  );

  const handleOpenManagePilots = useCallback(() => {
    navigate(
      { ...routeRef.current, pilotsModal: true },
      false,
      { scrollTop: false, historyState: { inApp: true, fromPage: routeRef.current.page } },
    );
  }, [navigate]);

  const handleCloseManagePilots = useCallback(() => {
    const { pilotsModal: _omit, ...rest } = routeRef.current;
    void _omit;
    navigate(rest as AppRoute, true, { scrollTop: false });
  }, [navigate]);

  const handleOpenAuthModal = useCallback(() => {
    navigate(
      { ...routeRef.current, authModal: true },
      false,
      { scrollTop: false, historyState: { inApp: true, fromPage: routeRef.current.page } },
    );
  }, [navigate]);

  const handleCloseAuthModal = useCallback(() => {
    const { authModal: _omit, ...rest } = routeRef.current;
    void _omit;
    navigate(rest as AppRoute, true, { scrollTop: false });
  }, [navigate]);

  // Redirect away from /login once signed in (or when Firebase auth is not configured)
  useEffect(() => {
    if (route.page === 'login' && (!isFirebaseConfigured || authUser)) {
      navigate({ page: 'fleet' }, true);
    }
  }, [route.page, authUser, navigate]);

  // Sync browser Back / Forward buttons (including ?pilot=<id> switches)
  useEffect(() => {
    const onPopState = () => {
      const parsed = parseCurrentRoute();
      setRoute(parsed);
      const desiredPilot = parsed.pilot ?? PRIMARY_PILOT_ID;
      if (
        desiredPilot !== activePilotIdRef.current &&
        pilotRosterRef.current.pilots.some((p) => p.id === desiredPilot)
      ) {
        void handleSwitchPilot(desiredPilot, { silent: true, skipUrlSync: true });
      }
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [handleSwitchPilot]);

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
    if (isFirebaseConfigured && (!authUser || !cloudReadyRef.current)) return;
    if (loadedPilotIdRef.current !== activePilotId) return;
    saveShips(ships, activePilotId);
  }, [ships, activePilotId, authUser, cloudSyncState]);

  useEffect(() => {
    saveStockCache(stockCache);
  }, [stockCache]);

  useEffect(() => {
    if (isFirebaseConfigured && (!authUser || !cloudReadyRef.current)) return;
    if (loadedPilotIdRef.current !== activePilotId) return;
    saveShoppingList(shoppingList, activePilotId);
  }, [shoppingList, activePilotId, authUser, cloudSyncState]);

  useEffect(() => {
    if (isFirebaseConfigured && (!authUser || !cloudReadyRef.current)) return;
    if (loadedPilotIdRef.current !== activePilotId) return;
    saveRsiMeta(rsiMeta, activePilotId);
  }, [rsiMeta, activePilotId, authUser, cloudSyncState]);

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

  const factionSlugs = useMemo(() => buildFactionSlugMaps(factions), [factions]);
  const missionSlugs = useMemo(() => buildMissionSlugMaps(missions), [missions]);

  const selectedMission = useMemo(() => {
    if (route.page !== 'missions' || !route.missionSlug) return null;
    return missionSlugs.bySlug.get(route.missionSlug.toLowerCase()) || null;
  }, [route, missionSlugs]);

  const selectedShip = useMemo(() => {
    if (route.page !== 'ship') return null;
    const slugLower = route.slug.toLowerCase();
    return ships.find((s) => s.slug.toLowerCase() === slugLower || s.id === route.slug) || null;
  }, [route, ships]);

  // Keep page title crisp and descriptive per route
  useEffect(() => {
    if (route.page === 'shopping') {
      document.title = 'Shopping List — FleetDock';
    } else if (route.page === 'parts') {
      document.title = 'Part Finder — FleetDock';
    } else if (route.page === 'mining') {
      const mat =
        route.materialSlug && miningData
          ? miningData.materials.find(
              (m) => m.slug.toLowerCase() === route.materialSlug?.toLowerCase(),
            )
          : undefined;
      const loc =
        route.locationSlug && miningData
          ? miningData.locations.find(
              (l) => l.slug.toLowerCase() === route.locationSlug?.toLowerCase(),
            )
          : undefined;
      document.title = mat
        ? `${mat.name} — Mining — FleetDock`
        : loc
          ? `${loc.name} — Mining — FleetDock`
          : 'Mining — FleetDock';
    } else if (route.page === 'reputation') {
      const fac = route.factionSlug
        ? factionSlugs.bySlug.get(route.factionSlug.toLowerCase())
        : undefined;
      document.title = fac ? `${fac.name} — Reputation — FleetDock` : 'Reputation — FleetDock';
    } else if (route.page === 'missions') {
      document.title = selectedMission
        ? `${selectedMission.title} — Missions — FleetDock`
        : 'Missions — FleetDock';
    } else if (route.page === 'live') {
      document.title = 'Live Telemetry — FleetDock';
    } else if (route.page === 'blueprints') {
      const bp = route.blueprintSlug
        ? blueprints.find((b) => b.slug.toLowerCase() === route.blueprintSlug?.toLowerCase())
        : undefined;
      document.title = bp ? `${bp.name} — Blueprints — FleetDock` : 'Blueprints — FleetDock';
    } else if (route.page === 'admin') {
      document.title = 'Admin Panel — FleetDock';
    } else if (route.page === 'ship' && selectedShip) {
      const label = selectedShip.nickname
        ? `${selectedShip.name} (${selectedShip.nickname})`
        : selectedShip.name;
      document.title = `${label} — FleetDock`;
    } else {
      document.title = 'FleetDock — Star Citizen Fleet & Insurance Tracker';
    }
  }, [route, selectedShip, selectedMission, factionSlugs, blueprints, miningData]);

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

  const handleSetShipsPledge = (shipIds: string[], pledged: boolean) => {
    const idSet = new Set(shipIds);
    if (idSet.size === 0) return;
    const now = new Date().toISOString();
    const touched: TrackedShip[] = [];

    setShips((prev) =>
      prev.map((ship) => {
        if (!idSet.has(ship.id)) return ship;
        if (pledged) {
          if (ship.rsiPledge?.inHangar) return ship;
          const updated: TrackedShip = {
            ...ship,
            rsiPledge: {
              pledgeId: `manual-${ship.id}`,
              pledgeName: ship.name,
              shipTitle: ship.name,
              manufacturer: ship.manufacturer,
              syncedAt: now,
              inHangar: true,
            },
          };
          touched.push(updated);
          return updated;
        }
        if (!ship.rsiPledge) return ship;
        const copy: TrackedShip = { ...ship };
        delete copy.rsiPledge;
        touched.push(copy);
        return copy;
      }),
    );

    if (touched.length > 0) {
      persistShipsToCloud(touched);
      setToastMessage(
        touched.length === 1
          ? `${touched[0].name} marked as ${pledged ? 'RSI Pledged' : 'In-Game'}.`
          : `Marked ${touched.length} ships as ${pledged ? 'RSI Pledged' : 'In-Game'}.`,
      );
    }
  };

  const handleDeleteShip = (shipId: string) => {
    const target = ships.find((s) => s.id === shipId);
    const remainingShips = ships.filter((s) => s.id !== shipId);
    setShips(remainingShips);
    setShoppingList((prev) => prev.filter((p) => p.shipId !== shipId));
    if (authUser && !isAccountBlocked && target) {
      const storageStillReferenced = Boolean(
        target.screenshotStoragePath &&
          remainingShips.some((s) => s.screenshotStoragePath === target.screenshotStoragePath),
      );
      setCloudSyncState('syncing');
      deleteShipFromCloud(authUser.uid, target, !storageStillReferenced, activePilotIdRef.current)
        .then(() => {
          setCloudSyncState('synced');
          setCloudError(null);
        })
        .catch((err) => {
          setCloudSyncState('error');
          setCloudError(err instanceof Error ? err.message : 'Failed to delete ship from Firebase.');
        });
    }
    if (target) {
      setToastMessage(`Removed ${target.name} from your hangar.`);
    }
    if (route.page === 'ship') {
      navigate({ page: 'fleet' });
    }
  };

  const handleDeleteShipsBulk = (shipIds: string[], reasonLabel?: string) => {
    const idSet = new Set(shipIds);
    const targets = ships.filter((s) => idSet.has(s.id));
    if (targets.length === 0) return;

    const remainingShips = ships.filter((s) => !idSet.has(s.id));
    setShips(remainingShips);
    setShoppingList((prev) => prev.filter((p) => !idSet.has(p.shipId)));

    if (authUser && !isAccountBlocked) {
      const remainingStoragePaths = new Set(
        remainingShips
          .map((s) => s.screenshotStoragePath)
          .filter((p): p is string => Boolean(p)),
      );
      setCloudSyncState('syncing');
      deleteShipsFromCloud(
        authUser.uid,
        targets,
        remainingStoragePaths,
        activePilotIdRef.current,
      )
        .then(() => {
          setCloudSyncState('synced');
          setCloudError(null);
        })
        .catch((err) => {
          setCloudSyncState('error');
          setCloudError(
            err instanceof Error ? err.message : 'Failed to delete ships from Firebase.',
          );
        });
    }

    const suffix = reasonLabel ? ` ${reasonLabel}` : '';
    setToastMessage(
      `Removed ${targets.length}${suffix} ${targets.length === 1 ? 'ship' : 'ships'} from your hangar.`,
    );
  };

  const handleForcePullFromCloud = async () => {
    if (!authUser || isAccountBlocked) return;
    const pilotId = activePilotIdRef.current;
    setCloudSyncState('loading');
    const cloud = await loadCloudHangar(authUser.uid, pilotId);
    const activeProgression = cloud.progression ?? progressionRef.current;
    lastSyncedMetaJsonRef.current = JSON.stringify({
      pilotId,
      shoppingList: cloud.shoppingList,
      rsiMeta: cloud.rsiMeta ?? rsiMetaRef.current,
      progression: activeProgression,
    });
    const mergedStock = mergeStockCaches(stockCacheRef.current, cloud.stockCache || {});
    stockCacheRef.current = mergedStock;
    setStockCache(mergedStock);
    lastSyncedStockCacheSigRef.current = stockCacheSignature(cloud.stockCache || {});
    setShips(cloud.ships);
    setShoppingList(cloud.shoppingList);
    setRsiMeta(cloud.rsiMeta);
    setProgression(activeProgression);
    void refreshAltBlueprints(pilotRosterRef.current, pilotId);
    setCloudSyncState('synced');
    setCloudError(null);
  };

  const handleForcePushToCloud = async () => {
    if (!authUser || isAccountBlocked) return;
    const pilotId = activePilotIdRef.current;
    setCloudSyncState('syncing');
    const uploaded = await syncFullHangarToCloud(
      authUser.uid,
      ships,
      shoppingList,
      rsiMeta,
      true,
      progression,
      pilotId,
    );
    const slugged = ensureShipSlugs(uploaded);
    setShips(slugged);
    lastSyncedMetaJsonRef.current = JSON.stringify({
      pilotId,
      shoppingList,
      rsiMeta,
      progression,
    });
    await saveCloudPilotRoster(authUser.uid, pilotRosterRef.current).catch(() => {});
    await saveCloudStockCache(authUser.uid, stockCache, slugged)
      .then(() => {
        lastSyncedStockCacheSigRef.current = stockCacheSignature(stockCache);
      })
      .catch(() => {});
    if (pilotId === PRIMARY_PILOT_ID) {
      const primaryHandle = pilotRosterRef.current.pilots[0]?.handle || rsiMeta?.handle;
      await syncCloudUserProfile(
        authUser,
        slugged,
        shoppingList,
        primaryHandle ? { ...rsiMeta, handle: primaryHandle } : rsiMeta,
        userProfileRef.current,
      ).catch(() => {});
    }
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

  const handleSavePurchaseOrder = (entries: ShoppingListItem[]) => {
    if (entries.length === 0) return;
    setShoppingList((prev) => {
      const next = [...prev];
      for (const entry of entries) {
        const idx = next.findIndex(
          (p) =>
            p.status !== 'installed' &&
            (p.id === entry.id ||
              (p.kind === 'material' &&
                p.missionId &&
                p.missionId === entry.missionId &&
                p.targetName.toLowerCase() === entry.targetName.toLowerCase())),
        );
        if (idx >= 0) {
          next[idx] = entry;
        } else {
          next.unshift(entry);
        }
      }
      return next;
    });
    setToastMessage(
      `Saved purchase order (${entries.length} ${entries.length === 1 ? 'material' : 'materials'}) to your Procurement Manifest.`,
    );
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
    if (plan.kind === 'material') {
      setShoppingList((prev) =>
        prev.map((p) =>
          p.id === plan.id
            ? { ...p, status: 'installed', installedAt: new Date().toISOString() }
            : p,
        ),
      );
      setToastMessage(`Marked ${plan.targetName} delivered and completed.`);
      return;
    }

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
    let profile: ShipStockProfile | null = null;
    if (ship.shipUuid) {
      try {
        const byUuid = await fetchVehicleStockByUuid(ship.shipUuid, true);
        if (byUuid && byUuid.stockComponents.length > 0) {
          profile = byUuid;
        }
      } catch {
        // Stale or removed UUID — fall back to name lookup
      }
    }
    if (!profile) {
      profile = await findAndFetchVehicleStock(ship.name, true);
    }
    if (!profile || profile.stockComponents.length === 0) {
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

  const handleSetReputationRank = useCallback(
    (factionId: string, scopeId: string, rankId: string) => {
      const key = makeScopeKey(factionId, scopeId);
      setProgression((prev) => ({
        ...prev,
        reputationRanks: { ...prev.reputationRanks, [key]: rankId },
      }));
    },
    [],
  );

  const handleResetReputationRanks = useCallback(() => {
    setProgression((prev) => ({
      ...prev,
      reputationRanks: { ...DEFAULT_PROGRESSION_STATE.reputationRanks },
    }));
    setToastMessage('Reset all faction reputation ranks to defaults.');
  }, []);

  const handleToggleOwnedBlueprint = useCallback((blueprintId: string) => {
    setProgression((prev) => {
      const next = { ...prev.ownedBlueprints };
      if (next[blueprintId]) {
        delete next[blueprintId];
      } else {
        next[blueprintId] = { ownedAt: new Date().toISOString(), source: 'manual' };
      }
      return { ...prev, ownedBlueprints: next };
    });
  }, []);

  const handleApplyBlueprintLogMatches = useCallback(
    (
      entries: Array<{ blueprintId: string; ownedAt?: string }>,
      scannedAt: string,
      options?: { replaceExisting?: boolean },
    ) => {
      const replaceExisting = Boolean(options?.replaceExisting);
      const prevOwned = progressionRef.current.ownedBlueprints;
      const incomingIds = new Set(entries.map((e) => e.blueprintId));

      let addedCount = 0;
      let removedCount = 0;
      if (replaceExisting) {
        for (const id of Object.keys(prevOwned)) {
          if (!incomingIds.has(id)) removedCount++;
        }
        for (const entry of entries) {
          if (!prevOwned[entry.blueprintId]) addedCount++;
        }
      } else {
        for (const entry of entries) {
          if (!prevOwned[entry.blueprintId]) addedCount++;
        }
      }

      setProgression((prev) => {
        const next: Record<string, OwnedBlueprintEntry> = replaceExisting
          ? {}
          : { ...prev.ownedBlueprints };

        for (const entry of entries) {
          const existing = prev.ownedBlueprints[entry.blueprintId];
          if (!existing || replaceExisting) {
            next[entry.blueprintId] = {
              ownedAt: entry.ownedAt || existing?.ownedAt || scannedAt,
              source: 'log',
            };
          } else if (entry.ownedAt && !existing.ownedAt) {
            next[entry.blueprintId] = { ...existing, ownedAt: entry.ownedAt };
          }
        }
        return {
          ...prev,
          ownedBlueprints: next,
          lastLogScanAt: scannedAt,
        };
      });

      if (replaceExisting) {
        setToastMessage(
          `Fresh reload complete: saved ${entries.length} owned blueprint${entries.length === 1 ? '' : 's'}${
            removedCount > 0 ? ` (removed ${removedCount} stale)` : ''
          }.`,
        );
      } else {
        setToastMessage(
          addedCount > 0
            ? `Log scan complete: added ${addedCount} newly unlocked blueprint${addedCount === 1 ? '' : 's'}.`
            : `Log scan complete: all ${entries.length} found blueprints were already tracked.`,
        );
      }
    },
    [],
  );

  const handleClearAllOwnedBlueprints = useCallback(() => {
    const count = Object.keys(progressionRef.current.ownedBlueprints).length;
    setProgression((prev) => ({
      ...prev,
      ownedBlueprints: {},
    }));
    setToastMessage(
      count > 0
        ? `Cleared all ${count} owned blueprint${count === 1 ? '' : 's'}.`
        : 'Owned blueprints list is already empty.',
    );
  }, []);

  const handleToggleHuntingBlueprint = useCallback((blueprintId: string) => {
    setProgression((prev) => {
      const exists = prev.huntingBlueprints.includes(blueprintId);
      return {
        ...prev,
        huntingBlueprints: exists
          ? prev.huntingBlueprints.filter((id) => id !== blueprintId)
          : [blueprintId, ...prev.huntingBlueprints],
      };
    });
  }, []);

  const handleToggleStarredMiningMaterial = useCallback((materialSlug: string) => {
    const clean = materialSlug.trim().toLowerCase();
    if (!clean) return;
    setProgression((prev) => {
      const current = prev.starredMiningMaterials || [];
      const exists = current.some((s) => s.toLowerCase() === clean);
      return {
        ...prev,
        starredMiningMaterials: exists
          ? current.filter((s) => s.toLowerCase() !== clean)
          : [...current, clean],
      };
    });
  }, []);

  const handleSetStarredMiningMaterials = useCallback((slugs: string[], starred: boolean) => {
    const normalized = slugs.map((s) => s.trim().toLowerCase()).filter(Boolean);
    if (normalized.length === 0) return;
    const targetSet = new Set(normalized);
    setProgression((prev) => {
      const current = prev.starredMiningMaterials || [];
      if (starred) {
        const existing = new Set(current.map((s) => s.toLowerCase()));
        const additions = normalized.filter((s) => !existing.has(s));
        if (additions.length === 0) return prev;
        return {
          ...prev,
          starredMiningMaterials: [...current, ...additions],
        };
      }
      return {
        ...prev,
        starredMiningMaterials: current.filter((s) => !targetSet.has(s.toLowerCase())),
      };
    });
  }, []);

  const handleClearStarredMiningMaterials = useCallback(() => {
    setProgression((prev) => ({
      ...prev,
      starredMiningMaterials: [],
    }));
  }, []);

  const isFleetModule = route.page === 'fleet' || route.page === 'ship';

  const ownedBlueprintCount = Object.keys(progression.ownedBlueprints).length;
  const starredMiningCount = (progression.starredMiningMaterials || []).length;

  // Require login when Firebase Auth is configured (no guest accounts)
  if (isFirebaseConfigured && !authInitialized) {
    return (
      <div className="fd-grid-bg flex min-h-screen flex-col bg-fd-cream text-fd-charcoal transition-colors duration-200 dark:bg-fd-charcoal dark:text-fd-cream">
        <div className="flex h-[2px] w-full">
          <div className="w-24 bg-fd-vermilion" />
          <div className="w-16 bg-fd-olive" />
          <div className="flex-1 bg-transparent" />
        </div>
        <div className="flex flex-1 flex-col items-center justify-center gap-5 px-4">
          <FleetDockLockup />
          <div className="inline-flex items-center gap-2.5 rounded-[4px] border border-slate-200 bg-fd-cream-card px-4 py-2.5 font-display text-xs font-semibold uppercase tracking-[0.08em] text-fd-charcoal shadow-xs dark:border-fd-steel dark:bg-fd-carbon dark:text-fd-cream">
            <Loader2 className="h-4 w-4 animate-spin text-fd-vermilion" />
            <span>Checking Pilot Session…</span>
          </div>
        </div>
      </div>
    );
  }

  if (isFirebaseConfigured && !authUser) {
    return (
      <AuthModal
        required
        user={null}
        cloudSyncState={cloudSyncState}
        cloudError={cloudError}
        shipCount={0}
        screenshotCount={0}
        theme={theme}
        onToggleTheme={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
        onOpenDataDrawer={() => {}}
        onForcePullFromCloud={async () => {}}
        onForcePushToCloud={async () => {}}
        onClose={() => {}}
      />
    );
  }

  return (
    <div className="fd-grid-bg flex min-h-screen flex-col bg-fd-cream text-fd-charcoal transition-colors duration-200 dark:bg-fd-charcoal dark:text-fd-cream">
      {/* Industrial Horizontal Top Navigation */}
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-fd-cream-card/95 backdrop-blur-md dark:border-fd-steel dark:bg-fd-charcoal/95">
        {/* Subtle brand accent rail */}
        <div className="flex h-[2px] w-full">
          <div className="w-24 bg-fd-vermilion" />
          <div className="w-16 bg-fd-olive" />
          <div className="flex-1 bg-transparent" />
        </div>

        <div className="mx-auto flex max-w-[1760px] items-center justify-between gap-3 px-4 py-3 sm:px-6 lg:px-8">
          <div className="flex min-w-0 items-center gap-4 xl:gap-6">
            <a
              href={pilotUrl({ page: 'fleet' })}
              onClick={(e) => {
                if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
                e.preventDefault();
                navigate({ page: 'fleet' });
              }}
              className="flex shrink-0 items-center text-left transition-opacity hover:opacity-90 cursor-pointer"
              aria-label="FleetDock Home"
            >
              <FleetDockLockup />
            </a>

            {/* Primary Main Menu: Fleet | Part Finder | Material Finder | Reputation | Missions | Blueprints | Manifest | Admin */}
            <nav
              aria-label="Main Menu"
              className="inline-flex min-w-0 items-center gap-1 overflow-x-auto rounded-[4px] border border-slate-200 bg-fd-cream-subtle/80 p-1 dark:border-fd-steel dark:bg-fd-carbon"
            >
              <a
                href={pilotUrl({ page: 'fleet' })}
                onClick={(e) => {
                  if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
                  e.preventDefault();
                  navigate({ page: 'fleet' });
                }}
                className={`relative inline-flex items-center gap-1.5 whitespace-nowrap rounded-[3px] px-2.5 py-1.5 font-display text-xs font-semibold uppercase tracking-[0.06em] transition xl:px-3 cursor-pointer ${
                  isFleetModule
                    ? 'bg-fd-cream-card text-fd-charcoal shadow-2xs ring-1 ring-slate-200 dark:bg-fd-steel dark:text-fd-cream dark:ring-fd-khaki/25'
                    : 'text-slate-600 hover:bg-fd-cream-card/60 hover:text-fd-charcoal dark:text-fd-khaki dark:hover:bg-fd-steel/50 dark:hover:text-fd-cream'
                }`}
              >
                <DockingFleetIcon
                  className={`h-4 w-4 shrink-0 ${
                    isFleetModule
                      ? 'text-fd-vermilion'
                      : 'text-fd-olive-light dark:text-fd-khaki'
                  }`}
                />
                <span>Fleet</span>
                {isFleetModule && (
                  <span className="absolute inset-x-2 -bottom-[5px] h-[2px] bg-fd-vermilion" />
                )}
              </a>

              <a
                href={pilotUrl({ page: 'parts' })}
                onClick={(e) => {
                  if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
                  e.preventDefault();
                  navigate({ page: 'parts' });
                }}
                className={`relative inline-flex items-center gap-1.5 whitespace-nowrap rounded-[3px] px-2.5 py-1.5 font-display text-xs font-semibold uppercase tracking-[0.06em] transition xl:px-3 cursor-pointer ${
                  route.page === 'parts'
                    ? 'bg-fd-cream-card text-fd-charcoal shadow-2xs ring-1 ring-slate-200 dark:bg-fd-steel dark:text-fd-cream dark:ring-fd-khaki/25'
                    : 'text-slate-600 hover:bg-fd-cream-card/60 hover:text-fd-charcoal dark:text-fd-khaki dark:hover:bg-fd-steel/50 dark:hover:text-fd-cream'
                }`}
              >
                <ScannerSearchIcon
                  className={`h-4 w-4 shrink-0 ${
                    route.page === 'parts'
                      ? 'text-fd-vermilion'
                      : 'text-fd-olive-light dark:text-fd-khaki'
                  }`}
                />
                <span>Parts</span>
                {route.page === 'parts' && (
                  <span className="absolute inset-x-2 -bottom-[5px] h-[2px] bg-fd-vermilion" />
                )}
              </a>

              <a
                href={pilotUrl({ page: 'materials' })}
                onClick={(e) => {
                  if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
                  e.preventDefault();
                  navigate({ page: 'materials' });
                }}
                className={`relative inline-flex items-center gap-1.5 whitespace-nowrap rounded-[3px] px-2.5 py-1.5 font-display text-xs font-semibold uppercase tracking-[0.06em] transition xl:px-3 cursor-pointer ${
                  route.page === 'materials'
                    ? 'bg-fd-cream-card text-fd-charcoal shadow-2xs ring-1 ring-slate-200 dark:bg-fd-steel dark:text-fd-cream dark:ring-fd-khaki/25'
                    : 'text-slate-600 hover:bg-fd-cream-card/60 hover:text-fd-charcoal dark:text-fd-khaki dark:hover:bg-fd-steel/50 dark:hover:text-fd-cream'
                }`}
              >
                <Box
                  className={`h-4 w-4 shrink-0 ${
                    route.page === 'materials'
                      ? 'text-fd-vermilion'
                      : 'text-fd-olive-light dark:text-fd-khaki'
                  }`}
                />
                <span>Materials</span>
                {route.page === 'materials' && (
                  <span className="absolute inset-x-2 -bottom-[5px] h-[2px] bg-fd-vermilion" />
                )}
              </a>

              <a
                href={pilotUrl({ page: 'mining' })}
                onClick={(e) => {
                  if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
                  e.preventDefault();
                  navigate({ page: 'mining' });
                }}
                className={`relative inline-flex items-center gap-1.5 whitespace-nowrap rounded-[3px] px-2.5 py-1.5 font-display text-xs font-semibold uppercase tracking-[0.06em] transition xl:px-3 cursor-pointer ${
                  route.page === 'mining'
                    ? 'bg-fd-cream-card text-fd-charcoal shadow-2xs ring-1 ring-slate-200 dark:bg-fd-steel dark:text-fd-cream dark:ring-fd-khaki/25'
                    : 'text-slate-600 hover:bg-fd-cream-card/60 hover:text-fd-charcoal dark:text-fd-khaki dark:hover:bg-fd-steel/50 dark:hover:text-fd-cream'
                }`}
              >
                <Pickaxe
                  className={`h-4 w-4 shrink-0 ${
                    route.page === 'mining'
                      ? 'text-fd-vermilion'
                      : 'text-fd-olive-light dark:text-fd-khaki'
                  }`}
                />
                <span>Mining</span>
                {starredMiningCount > 0 && (
                  <span
                    className="rounded-[2px] bg-amber-500/20 px-1.5 py-0.5 font-mono text-[10px] font-bold leading-none tabular-nums text-amber-700 dark:text-amber-300"
                    title={`${starredMiningCount} starred mining ${starredMiningCount === 1 ? 'material' : 'materials'}`}
                  >
                    ★ {starredMiningCount}
                  </span>
                )}
                {route.page === 'mining' && (
                  <span className="absolute inset-x-2 -bottom-[5px] h-[2px] bg-fd-vermilion" />
                )}
              </a>

              <a
                href={pilotUrl({ page: 'reputation' })}
                onClick={(e) => {
                  if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
                  e.preventDefault();
                  navigate({ page: 'reputation' });
                }}
                className={`relative inline-flex items-center gap-1.5 whitespace-nowrap rounded-[3px] px-2.5 py-1.5 font-display text-xs font-semibold uppercase tracking-[0.06em] transition xl:px-3 cursor-pointer ${
                  route.page === 'reputation'
                    ? 'bg-fd-cream-card text-fd-charcoal shadow-2xs ring-1 ring-slate-200 dark:bg-fd-steel dark:text-fd-cream dark:ring-fd-khaki/25'
                    : 'text-slate-600 hover:bg-fd-cream-card/60 hover:text-fd-charcoal dark:text-fd-khaki dark:hover:bg-fd-steel/50 dark:hover:text-fd-cream'
                }`}
              >
                <Award
                  className={`h-4 w-4 shrink-0 ${
                    route.page === 'reputation'
                      ? 'text-fd-vermilion'
                      : 'text-fd-olive-light dark:text-fd-khaki'
                  }`}
                />
                <span>Reputation</span>
                {route.page === 'reputation' && (
                  <span className="absolute inset-x-2 -bottom-[5px] h-[2px] bg-fd-vermilion" />
                )}
              </a>

              <a
                href={pilotUrl({ page: 'missions' })}
                onClick={(e) => {
                  if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
                  e.preventDefault();
                  navigate({ page: 'missions' });
                }}
                className={`relative inline-flex items-center gap-1.5 whitespace-nowrap rounded-[3px] px-2.5 py-1.5 font-display text-xs font-semibold uppercase tracking-[0.06em] transition xl:px-3 cursor-pointer ${
                  route.page === 'missions'
                    ? 'bg-fd-cream-card text-fd-charcoal shadow-2xs ring-1 ring-slate-200 dark:bg-fd-steel dark:text-fd-cream dark:ring-fd-khaki/25'
                    : 'text-slate-600 hover:bg-fd-cream-card/60 hover:text-fd-charcoal dark:text-fd-khaki dark:hover:bg-fd-steel/50 dark:hover:text-fd-cream'
                }`}
              >
                <Briefcase
                  className={`h-4 w-4 shrink-0 ${
                    route.page === 'missions'
                      ? 'text-fd-vermilion'
                      : 'text-fd-olive-light dark:text-fd-khaki'
                  }`}
                />
                <span>Missions</span>
                {route.page === 'missions' && (
                  <span className="absolute inset-x-2 -bottom-[5px] h-[2px] bg-fd-vermilion" />
                )}
              </a>

              <a
                href={pilotUrl({ page: 'live' })}
                onClick={(e) => {
                  if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
                  e.preventDefault();
                  navigate({ page: 'live' });
                }}
                className={`relative inline-flex items-center gap-1.5 whitespace-nowrap rounded-[3px] px-2.5 py-1.5 font-display text-xs font-semibold uppercase tracking-[0.06em] transition xl:px-3 cursor-pointer ${
                  route.page === 'live'
                    ? 'bg-fd-cream-card text-fd-charcoal shadow-2xs ring-1 ring-slate-200 dark:bg-fd-steel dark:text-fd-cream dark:ring-fd-khaki/25'
                    : 'text-slate-600 hover:bg-fd-cream-card/60 hover:text-fd-charcoal dark:text-fd-khaki dark:hover:bg-fd-steel/50 dark:hover:text-fd-cream'
                }`}
              >
                <Radio
                  className={`h-4 w-4 shrink-0 ${
                    route.page === 'live'
                      ? 'text-fd-vermilion'
                      : 'text-fd-olive-light dark:text-fd-khaki'
                  }`}
                />
                <span>Live</span>
                {route.page === 'live' && (
                  <span className="absolute inset-x-2 -bottom-[5px] h-[2px] bg-fd-vermilion" />
                )}
              </a>

              <a
                href={pilotUrl({ page: 'blueprints' })}
                onClick={(e) => {
                  if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
                  e.preventDefault();
                  navigate({ page: 'blueprints' });
                }}
                className={`relative inline-flex items-center gap-1.5 whitespace-nowrap rounded-[3px] px-2.5 py-1.5 font-display text-xs font-semibold uppercase tracking-[0.06em] transition xl:px-3 cursor-pointer ${
                  route.page === 'blueprints'
                    ? 'bg-fd-cream-card text-fd-charcoal shadow-2xs ring-1 ring-slate-200 dark:bg-fd-steel dark:text-fd-cream dark:ring-fd-khaki/25'
                    : 'text-slate-600 hover:bg-fd-cream-card/60 hover:text-fd-charcoal dark:text-fd-khaki dark:hover:bg-fd-steel/50 dark:hover:text-fd-cream'
                }`}
              >
                <BookOpen
                  className={`h-4 w-4 shrink-0 ${
                    route.page === 'blueprints'
                      ? 'text-fd-vermilion'
                      : 'text-fd-olive-light dark:text-fd-khaki'
                  }`}
                />
                <span>Blueprints</span>
                {ownedBlueprintCount > 0 && (
                  <span className="rounded-[2px] bg-emerald-600/20 px-1.5 py-0.5 font-mono text-[10px] font-bold leading-none tabular-nums text-emerald-700 dark:text-emerald-300">
                    {ownedBlueprintCount}
                  </span>
                )}
                {route.page === 'blueprints' && (
                  <span className="absolute inset-x-2 -bottom-[5px] h-[2px] bg-fd-vermilion" />
                )}
              </a>

              <a
                href={pilotUrl({ page: 'shopping' })}
                onClick={(e) => {
                  if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
                  e.preventDefault();
                  navigate({ page: 'shopping' });
                }}
                className={`relative inline-flex items-center gap-1.5 whitespace-nowrap rounded-[3px] px-2.5 py-1.5 font-display text-xs font-semibold uppercase tracking-[0.06em] transition xl:px-3 cursor-pointer ${
                  route.page === 'shopping'
                    ? 'bg-fd-cream-card text-fd-charcoal shadow-2xs ring-1 ring-slate-200 dark:bg-fd-steel dark:text-fd-cream dark:ring-fd-khaki/25'
                    : 'text-slate-600 hover:bg-fd-cream-card/60 hover:text-fd-charcoal dark:text-fd-khaki dark:hover:bg-fd-steel/50 dark:hover:text-fd-cream'
                }`}
              >
                <ManifestIcon
                  className={`h-4 w-4 shrink-0 ${
                    route.page === 'shopping'
                      ? 'text-fd-vermilion'
                      : 'text-fd-olive-light dark:text-fd-khaki'
                  }`}
                />
                <span>Manifest</span>
                {activeShoppingCount > 0 && (
                  <span className="rounded-[2px] bg-fd-vermilion px-1.5 py-0.5 font-mono text-[10px] font-bold leading-none tabular-nums text-fd-cream">
                    {activeShoppingCount}
                  </span>
                )}
                {route.page === 'shopping' && (
                  <span className="absolute inset-x-2 -bottom-[5px] h-[2px] bg-fd-vermilion" />
                )}
              </a>

              {authUser && isAdmin && (
                <a
                  href={pilotUrl({ page: 'admin' })}
                  onClick={(e) => {
                    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
                    e.preventDefault();
                    navigate({ page: 'admin' });
                  }}
                  className={`relative inline-flex items-center gap-1.5 whitespace-nowrap rounded-[3px] px-2.5 py-1.5 font-display text-xs font-semibold uppercase tracking-[0.06em] transition xl:px-3 cursor-pointer ${
                    route.page === 'admin'
                      ? 'bg-fd-cream-card text-fd-vermilion shadow-2xs ring-1 ring-slate-200 dark:bg-fd-steel dark:text-fd-cream dark:ring-fd-vermilion/40'
                      : 'text-slate-600 hover:bg-fd-cream-card/60 hover:text-fd-charcoal dark:text-fd-khaki dark:hover:bg-fd-steel/50 dark:hover:text-fd-cream'
                  }`}
                >
                  <InsuranceIcon
                    className={`h-4 w-4 shrink-0 ${
                      route.page === 'admin'
                        ? 'text-fd-vermilion'
                        : 'text-fd-olive-light dark:text-fd-khaki'
                    }`}
                  />
                  <span>Admin</span>
                  {route.page === 'admin' && (
                    <span className="absolute inset-x-2 -bottom-[5px] h-[2px] bg-fd-vermilion" />
                  )}
                </a>
              )}
            </nav>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <PilotSwitcher
              pilots={pilotRoster.pilots}
              activePilot={activePilot}
              isSwitching={isSwitchingPilot}
              onSelectPilot={(pilotId) => void handleSwitchPilot(pilotId)}
              onOpenManagePilots={handleOpenManagePilots}
            />

            <button
              onClick={handleOpenAuthModal}
              className="inline-flex shrink-0 items-center gap-2 whitespace-nowrap rounded-[4px] border border-slate-200 bg-fd-cream-card px-3 py-2 text-xs font-medium text-slate-700 transition hover:border-fd-olive hover:bg-fd-cream-subtle dark:border-fd-steel dark:bg-fd-carbon dark:text-fd-cream dark:hover:border-fd-khaki/50 dark:hover:bg-fd-steel cursor-pointer"
              title={
                authUser
                  ? `Account (${authUser.email || authUser.displayName}), Theme & Backup`
                  : isFirebaseConfigured
                    ? 'Sign in, Theme & Backup'
                    : 'Cloud Sync, Theme & Backup'
              }
            >
              {cloudSyncState === 'loading' || cloudSyncState === 'syncing' ? (
                <Loader2 className="h-4 w-4 shrink-0 animate-spin text-fd-vermilion" />
              ) : authUser ? (
                sanitizeAvatarUrl(authUser.photoURL) ? (
                  <img
                    src={sanitizeAvatarUrl(authUser.photoURL)}
                    alt=""
                    className="h-4 w-4 shrink-0 rounded-[2px] object-cover"
                    referrerPolicy="no-referrer"
                  />
                ) : (
                  <Cloud className="h-4 w-4 shrink-0 text-fd-olive-light" />
                )
              ) : isFirebaseConfigured ? (
                <Cloud className="h-4 w-4 shrink-0 text-fd-olive dark:text-fd-olive-pale" />
              ) : (
                <CloudOff className="h-4 w-4 shrink-0 text-fd-khaki" />
              )}
              <span className="hidden font-display uppercase tracking-[0.05em] xl:inline">
                {authUser
                  ? isAccountBlocked
                    ? 'Blocked'
                    : cloudSyncState === 'syncing'
                      ? 'Syncing…'
                      : 'Synced'
                  : 'Sign In'}
              </span>
            </button>
          </div>
        </div>

        {/* Fleet Module Sub-Navigation Bar */}
        {isFleetModule && (
          <div className="border-t border-slate-200/80 bg-fd-cream-subtle/50 dark:border-fd-steel/70 dark:bg-fd-carbon/70">
            <div className="mx-auto flex max-w-[1760px] flex-wrap items-center justify-between gap-2 px-4 py-2 sm:px-6 lg:px-8">
              <div className="flex items-center gap-2">
                <a
                  href={pilotUrl({ page: 'fleet' })}
                  onClick={(e) => {
                    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
                    e.preventDefault();
                    navigate({ page: 'fleet' });
                  }}
                  className={`inline-flex items-center gap-1.5 rounded-[3px] px-2.5 py-1 font-display text-[11px] font-semibold uppercase tracking-[0.06em] transition cursor-pointer ${
                    route.page === 'fleet' || route.page === 'ship'
                      ? 'bg-fd-cream-card text-fd-charcoal ring-1 ring-slate-300 dark:bg-fd-steel dark:text-fd-cream dark:ring-fd-khaki/30'
                      : 'text-slate-600 hover:text-fd-charcoal dark:text-fd-khaki dark:hover:text-fd-cream'
                  }`}
                >
                  <DockingFleetIcon className="h-3.5 w-3.5" />
                  <span>Fleet Manager</span>
                </a>
                {(pilotRoster.pilots.length > 1 || Boolean(activePilot.handle.trim())) && (
                  <button
                    type="button"
                    onClick={handleOpenManagePilots}
                    className={`inline-flex items-center gap-1.5 rounded-[3px] border px-2 py-0.5 font-mono text-[10px] font-bold transition hover:opacity-90 cursor-pointer ${
                      (PILOT_ACCENT_STYLES[activePilot.accent] || PILOT_ACCENT_STYLES.vermilion)
                        .pill
                    }`}
                    title="Active pilot hangar for Fleet & ASOP imports"
                  >
                    <span
                      className={`h-1.5 w-1.5 rounded-full ${
                        (PILOT_ACCENT_STYLES[activePilot.accent] || PILOT_ACCENT_STYLES.vermilion)
                          .dot
                      }`}
                    />
                    <span>Hangar: {getPilotDisplayName(activePilot)}</span>
                  </button>
                )}
              </div>

              <div className="flex items-center gap-2">
                <button
                  onClick={() => {
                    setRescanTarget(null);
                    setImportInitialTab('asop');
                    setImportModalOpen(true);
                  }}
                  className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[4px] border border-fd-olive/60 bg-fd-olive/12 px-2.5 py-1 font-display text-[11px] font-semibold uppercase tracking-[0.06em] text-fd-olive transition hover:bg-fd-olive hover:text-fd-cream dark:border-fd-olive-light/50 dark:bg-fd-olive/35 dark:text-fd-cream dark:hover:bg-fd-olive cursor-pointer"
                  title="Import multiple ships from ASOP Fleet Manager screenshots"
                >
                  <CargoLoadoutIcon className="h-3.5 w-3.5 shrink-0" />
                  <span>ASOP Import</span>
                </button>

                <button
                  onClick={() => {
                    setRescanTarget(null);
                    setImportInitialTab('screenshot');
                    setImportModalOpen(true);
                  }}
                  className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[4px] bg-fd-vermilion px-3 py-1 font-display text-[11px] font-bold uppercase tracking-[0.06em] text-fd-cream shadow-xs transition hover:bg-fd-vermilion-hover cursor-pointer"
                >
                  <Camera className="h-3.5 w-3.5 shrink-0" />
                  <span>Add Ship</span>
                </button>
              </div>
            </div>
          </div>
        )}
      </header>

      {/* Blocked Account Notice */}
      {authUser && isAccountBlocked && (
        <div className="mx-auto max-w-[1760px] px-4 pt-5 sm:px-6 lg:px-8">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-[4px] border border-fd-vermilion/50 border-l-4 border-l-fd-vermilion bg-fd-vermilion/10 px-5 py-3.5 text-sm font-medium text-fd-charcoal dark:bg-fd-vermilion/15 dark:text-fd-cream">
            <div className="flex items-center gap-2.5">
              <Ban className="h-5 w-5 shrink-0 text-fd-vermilion" />
              <span>
                Your cloud account ({authUser.email}) has been blocked by an administrator.
                {blockedReason ? ` Reason: ${blockedReason}` : ''} Cloud sync is disabled.
              </span>
            </div>
            <button
              onClick={handleOpenAuthModal}
              className="rounded-[4px] border border-fd-vermilion/40 bg-fd-cream-card px-3 py-1.5 font-display text-xs font-semibold uppercase tracking-[0.05em] text-fd-vermilion hover:bg-fd-vermilion hover:text-fd-cream dark:bg-fd-carbon dark:text-fd-cream cursor-pointer"
            >
              Account Details
            </button>
          </div>
        </div>
      )}

      {/* Auto-Reconcile Toast Banner */}
      {toastMessage && (
        <div className="mx-auto max-w-[1760px] px-4 pt-5 sm:px-6 lg:px-8">
          <div className="flex items-center justify-between gap-3 rounded-[4px] border border-fd-olive/40 border-l-4 border-l-fd-olive bg-fd-olive/10 px-5 py-3.5 text-sm font-medium text-fd-charcoal dark:border-fd-olive-light/40 dark:border-l-fd-olive-light dark:bg-fd-olive/25 dark:text-fd-cream">
            <div className="flex items-center gap-2.5">
              <CheckCircle2 className="h-5 w-5 shrink-0 text-fd-olive dark:text-fd-olive-pale" />
              <span>{toastMessage}</span>
            </div>
            <button
              onClick={() => setToastMessage(null)}
              className="rounded-[3px] p-1 text-fd-olive hover:bg-fd-olive/15 dark:text-fd-cream dark:hover:bg-fd-steel cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {/* Main Content */}
      <main className="mx-auto w-full max-w-[1760px] flex-1 px-4 py-7 sm:px-6 lg:px-8">
        {route.page === 'admin' ? (
          authUser && isAdmin ? (
            <AdminPanel
              currentUser={authUser}
              rulesNeedDeploy={adminRulesNeedDeploy}
              fleetShips={ships}
              stockCache={stockCache}
              activeTab={route.tab || 'users'}
              onChangeTab={(tab) => navigate({ page: 'admin', tab }, true)}
              onUpdateStockCache={(updates, matchedShipUuids, removedUuids) => {
                attemptedAutoStockRef.current.clear();
                applyFetchedStockProfiles(updates, matchedShipUuids, removedUuids);
              }}
              onUpdateComponentCatalog={(updated) => setComponentCatalog(updated)}
              onUpdateProgressionCatalog={(data) => {
                if (data) {
                  setFactions(data.factions);
                  setMissions(data.missions);
                  setBlueprints(data.blueprints);
                  setProgressionDataError(null);
                  setProgressionDataLoaded(true);
                } else {
                  setProgressionDataLoaded(false);
                }
              }}
              onUpdateMiningCatalog={(data) => {
                setMiningData(data);
                setMiningDataError(null);
              }}
              onNotify={(msg) => setToastMessage(msg)}
            />
          ) : (
            <div className="rounded-[6px] border border-slate-200 bg-fd-cream-card p-12 text-center shadow-xs dark:border-fd-steel dark:bg-fd-carbon">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-[4px] border border-fd-vermilion/30 bg-fd-vermilion/10 text-fd-vermilion">
                <InsuranceIcon className="h-6 w-6" />
              </div>
              <h2 className="mt-4 font-display text-2xl font-bold uppercase tracking-[0.04em] text-fd-charcoal dark:text-fd-cream">
                Admin Access Required
              </h2>
              <p className="mx-auto mt-2 max-w-md text-sm text-slate-500 dark:text-fd-khaki">
                {authUser
                  ? `Signed in as ${authUser.email || authUser.uid}, which does not have administrator permissions.`
                  : 'Sign in with an administrator account to access fleet statistics and user management.'}
              </p>
              <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
                {!authUser && (
                  <button
                    onClick={handleOpenAuthModal}
                    className="inline-flex items-center gap-2 rounded-[4px] bg-fd-vermilion px-5 py-2.5 font-display text-xs font-bold uppercase tracking-[0.06em] text-fd-cream hover:bg-fd-vermilion-hover cursor-pointer"
                  >
                    Sign In
                  </button>
                )}
                <button
                  onClick={() => navigate({ page: 'fleet' })}
                  className="inline-flex items-center gap-2 rounded-[4px] border border-slate-200 bg-fd-cream-card px-5 py-2.5 font-display text-xs font-semibold uppercase tracking-[0.05em] text-slate-700 hover:bg-fd-cream-subtle dark:border-fd-steel dark:bg-fd-steel dark:text-fd-cream dark:hover:bg-fd-olive/30 cursor-pointer"
                >
                  <ArrowLeft className="h-4 w-4" />
                  Back to Fleet
                </button>
              </div>
            </div>
          )
        ) : route.page === 'reputation' ||
          route.page === 'missions' ||
          route.page === 'live' ||
          route.page === 'blueprints' ? (
          !progressionDataLoaded && !progressionDataError ? (
            <div className="flex flex-col items-center justify-center rounded-[6px] border border-slate-200 bg-fd-cream-card p-16 text-center dark:border-fd-steel dark:bg-fd-carbon">
              <Loader2 className="h-7 w-7 animate-spin text-fd-vermilion" />
              <div className="mt-3 font-display text-sm font-bold uppercase tracking-[0.08em] text-fd-charcoal dark:text-fd-cream">
                Loading Star Citizen Game Data…
              </div>
              <p className="mt-1 text-xs text-slate-500 dark:text-fd-khaki">
                Fetching factions, missions, and crafting blueprints from Data.p4k bundle.
              </p>
            </div>
          ) : progressionDataError ? (
            <div className="rounded-[6px] border border-fd-vermilion/40 bg-fd-cream-card p-10 text-center dark:bg-fd-carbon">
              <h2 className="font-display text-lg font-bold uppercase tracking-[0.05em] text-fd-vermilion">
                Game Data Unavailable
              </h2>
              <p className="mx-auto mt-2 max-w-lg text-sm text-slate-600 dark:text-fd-khaki">
                {progressionDataError}
              </p>
            </div>
          ) : route.page === 'reputation' ? (
            <ReputationView
              factions={factions}
              missions={missions}
              blueprints={blueprints}
              factionSlugById={factionSlugs.slugById}
              factionsBySlug={factionSlugs.bySlug}
              selectedFactionSlug={route.factionSlug}
              userRanks={progression.reputationRanks}
              onSelectFactionSlug={(slug, replace = false) =>
                navigate({ page: 'reputation', factionSlug: slug }, replace, {
                  scrollTop: false,
                })
              }
              onSetRank={handleSetReputationRank}
              onResetAllRanks={handleResetReputationRanks}
              onOpenFactionMissions={(factionId) =>
                navigate({ page: 'missions', factionId })
              }
              onOpenFactionBlueprints={(factionId) =>
                navigate({ page: 'blueprints', factionId })
              }
            />
          ) : route.page === 'missions' ? (
            route.missionSlug ? (
              selectedMission ? (
                (() => {
                  const histState = getCurrentHistoryState();
                  const backLabel = histState?.fromLabel
                    ? `Back to ${histState.fromLabel}`
                    : histState?.fromPage === 'blueprints'
                      ? 'Back to Blueprints'
                      : 'Back to Missions';
                  const showAllMissionsLink = Boolean(
                    histState?.fromPage && histState.fromPage !== 'missions',
                  );
                  return (
                    <MissionDetailView
                      mission={selectedMission}
                      missionSlug={
                        missionSlugs.slugById.get(selectedMission.id) ||
                        route.missionSlug ||
                        selectedMission.id
                      }
                      allMissions={missions}
                      missionSlugById={missionSlugs.slugById}
                      factions={factions}
                      blueprints={blueprints}
                      userRanks={progression.reputationRanks}
                      ownedBlueprints={progression.ownedBlueprints}
                      shoppingItems={shoppingList}
                      activeTab={route.tab || 'overview'}
                      backLabel={backLabel}
                      showAllMissionsLink={showAllMissionsLink}
                      onSavePurchaseOrder={handleSavePurchaseOrder}
                      onOpenShoppingList={() => navigate({ page: 'shopping' })}
                      onChangeTab={(tab) =>
                        navigate(
                          {
                            page: 'missions',
                            missionSlug: route.missionSlug,
                            tab,
                          },
                          true,
                          { scrollTop: false },
                        )
                      }
                      onBack={() => {
                        if (histState?.inApp && window.history.length > 1) {
                          window.history.back();
                        } else {
                          navigate({ page: 'missions' });
                        }
                      }}
                      onOpenAllMissions={() => navigate({ page: 'missions' })}
                      onOpenMission={(target) => {
                        const targetSlug = missionSlugs.slugById.get(target.id) || target.id;
                        navigate(
                          { page: 'missions', missionSlug: targetSlug },
                          false,
                          {
                            scrollTop: true,
                            historyState: {
                              inApp: true,
                              fromLabel: selectedMission.title,
                              fromPage: 'missions',
                            },
                          },
                        );
                      }}
                      onSetRank={handleSetReputationRank}
                      onSelectBlueprint={(bp) =>
                        navigate({ page: 'blueprints', blueprintSlug: bp.slug })
                      }
                      onToggleOwnedBlueprint={handleToggleOwnedBlueprint}
                      onOpenFactionMissions={(factionId) =>
                        navigate({ page: 'missions', factionId })
                      }
                      onOpenFactionReputation={(factionSlug) =>
                        navigate({ page: 'reputation', factionSlug })
                      }
                      onOpenMaterial={(materialSlug) =>
                        navigate(
                          { page: 'materials', materialSlug, tab: 'loot' },
                          false,
                          {
                            scrollTop: true,
                            historyState: {
                              inApp: true,
                              fromLabel: selectedMission.title,
                              fromPage: 'missions',
                            },
                          },
                        )
                      }
                    />
                  );
                })()
              ) : (
                <div className="rounded-[6px] border border-slate-200 bg-fd-cream-card p-12 text-center shadow-xs dark:border-fd-steel dark:bg-fd-carbon">
                  <h2 className="font-display text-2xl font-bold uppercase tracking-[0.04em] text-fd-charcoal dark:text-fd-cream">
                    Mission Not Found
                  </h2>
                  <p className="mt-2 text-sm text-slate-500 dark:text-fd-khaki">
                    No contract matching{' '}
                    <code className="font-mono">/missions/{route.missionSlug}</code> was found in
                    the current game data.
                  </p>
                  <button
                    type="button"
                    onClick={() => navigate({ page: 'missions' })}
                    className="mt-6 inline-flex items-center gap-2 rounded-[4px] bg-fd-vermilion px-5 py-2.5 font-display text-xs font-bold uppercase tracking-[0.06em] text-fd-cream hover:bg-fd-vermilion-hover cursor-pointer"
                  >
                    <ArrowLeft className="h-4 w-4" />
                    Back to Missions
                  </button>
                </div>
              )
            ) : (
              <MissionsView
                factions={factions}
                missions={missions}
                blueprints={blueprints}
                missionSlugById={missionSlugs.slugById}
                userRanks={progression.reputationRanks}
                ownedBlueprints={progression.ownedBlueprints}
                initialFactionId={route.factionId}
                initialLootMaterial={route.loot}
                onChangeFactionFilter={(factionId) =>
                  navigate(
                    {
                      page: 'missions',
                      ...(factionId ? { factionId } : {}),
                      ...(route.loot ? { loot: route.loot } : {}),
                    },
                    true,
                    { scrollTop: false },
                  )
                }
                onChangeLootFilter={(loot) =>
                  navigate(
                    {
                      page: 'missions',
                      ...(route.factionId ? { factionId: route.factionId } : {}),
                      ...(loot ? { loot } : {}),
                    },
                    true,
                    { scrollTop: false },
                  )
                }
                onOpenMissionDetail={(mission, tab) => {
                  const missionSlug = missionSlugs.slugById.get(mission.id) || mission.id;
                  navigate(
                    { page: 'missions', missionSlug, ...(tab ? { tab } : {}) },
                    false,
                    {
                      scrollTop: true,
                      historyState: {
                        inApp: true,
                        fromLabel: 'Missions',
                        fromPage: 'missions',
                      },
                    },
                  );
                }}
                onSetRank={handleSetReputationRank}
                onSelectBlueprint={(blueprintId) => {
                  const targetBp = blueprints.find((b) => b.id === blueprintId);
                  navigate({
                    page: 'blueprints',
                    ...(targetBp?.slug
                      ? { blueprintSlug: targetBp.slug }
                      : { blueprintId }),
                  });
                }}
                onToggleOwnedBlueprint={handleToggleOwnedBlueprint}
                onOpenReputation={() => navigate({ page: 'reputation' })}
              />
            )
          ) : route.page === 'live' ? (
            <LiveTelemetryView
              activeTab={route.tab ?? 'tracker'}
              missions={missions}
              blueprints={blueprints}
              missionSlugById={missionSlugs.slugById}
              ownedBlueprints={progression.ownedBlueprints}
              huntingBlueprints={progression.huntingBlueprints}
              onChangeTab={(tab) =>
                navigate({ page: 'live', ...(tab !== 'tracker' ? { tab } : {}) }, false, {
                  scrollTop: false,
                })
              }
              onOpenMission={(mission) => {
                const missionSlug = missionSlugs.slugById.get(mission.id) || mission.id;
                navigate(
                  { page: 'missions', missionSlug },
                  false,
                  {
                    scrollTop: true,
                    historyState: {
                      inApp: true,
                      fromLabel: 'Live Telemetry',
                      fromPage: 'live',
                    },
                  },
                );
              }}
              onOpenBlueprint={(blueprintId) => {
                const targetBp = blueprints.find((b) => b.id === blueprintId);
                navigate({
                  page: 'blueprints',
                  ...(targetBp?.slug
                    ? { blueprintSlug: targetBp.slug }
                    : { blueprintId }),
                });
              }}
            />
          ) : (
            <BlueprintsView
              factions={factions}
              missions={missions}
              blueprints={blueprints}
              missionSlugById={missionSlugs.slugById}
              userRanks={progression.reputationRanks}
              ownedBlueprints={progression.ownedBlueprints}
              huntingBlueprints={progression.huntingBlueprints}
              lastLogScanAt={progression.lastLogScanAt}
              activePilot={activePilot}
              pilots={pilotRoster.pilots}
              altBlueprints={altBlueprints}
              onSwitchPilot={(pilotId) => void handleSwitchPilot(pilotId)}
              onOpenManagePilots={handleOpenManagePilots}
              onQuickAddAlt={handleQuickAddAlt}
              initialFactionId={route.factionId}
              selectedBlueprintSlug={route.blueprintSlug}
              selectedBlueprintId={route.blueprintId}
              scanModalOpen={Boolean(route.scan)}
              onOpenScanModal={() =>
                navigate(
                  {
                    page: 'blueprints',
                    ...(route.blueprintSlug ? { blueprintSlug: route.blueprintSlug } : {}),
                    ...(route.factionId ? { factionId: route.factionId } : {}),
                    scan: true,
                  },
                  false,
                  { scrollTop: false, historyState: { inApp: true, fromPage: 'blueprints' } },
                )
              }
              onCloseScanModal={() => {
                if (getCurrentHistoryState()?.inApp && window.history.length > 1) {
                  window.history.back();
                } else {
                  navigate(
                    {
                      page: 'blueprints',
                      ...(route.blueprintSlug ? { blueprintSlug: route.blueprintSlug } : {}),
                      ...(route.factionId ? { factionId: route.factionId } : {}),
                    },
                    true,
                    { scrollTop: false },
                  );
                }
              }}
              onSelectBlueprintSlug={(slug, replace = false) =>
                navigate(
                  {
                    page: 'blueprints',
                    blueprintSlug: slug,
                    ...(route.factionId ? { factionId: route.factionId } : {}),
                    ...(route.scan ? { scan: route.scan } : {}),
                  },
                  replace,
                  { scrollTop: false },
                )
              }
              onChangeFactionFilter={(factionId) =>
                navigate(
                  {
                    page: 'blueprints',
                    ...(route.blueprintSlug ? { blueprintSlug: route.blueprintSlug } : {}),
                    ...(factionId ? { factionId } : {}),
                    ...(route.scan ? { scan: route.scan } : {}),
                  },
                  true,
                  { scrollTop: false },
                )
              }
              onOpenMissionDetail={(mission, fromBp) => {
                const missionSlug = missionSlugs.slugById.get(mission.id) || mission.id;
                navigate(
                  { page: 'missions', missionSlug },
                  false,
                  {
                    scrollTop: true,
                    historyState: {
                      inApp: true,
                      fromLabel: fromBp?.name || 'Blueprints',
                      fromPage: 'blueprints',
                    },
                  },
                );
              }}
              onSetRank={handleSetReputationRank}
              onToggleOwned={handleToggleOwnedBlueprint}
              onApplyLogMatches={handleApplyBlueprintLogMatches}
              onClearAllOwnedBlueprints={handleClearAllOwnedBlueprints}
              onToggleHunting={handleToggleHuntingBlueprint}
              onOpenMissionFaction={(factionId) =>
                navigate({ page: 'missions', factionId })
              }
              miningMaterialSlugs={miningMaterialSlugs}
              starredMiningMaterials={progression.starredMiningMaterials}
              onToggleStarredMiningMaterial={handleToggleStarredMiningMaterial}
              onSetStarredMiningMaterials={handleSetStarredMiningMaterials}
              onOpenMiningMaterial={(materialSlug, fromBp) =>
                navigate({ page: 'mining', materialSlug }, false, {
                  scrollTop: true,
                  historyState: {
                    inApp: true,
                    fromLabel: fromBp?.name || 'Blueprints',
                    fromPage: 'blueprints',
                  },
                })
              }
            />
          )
        ) : route.page === 'parts' ? (
          <PartFinderView
            ships={ships}
            stockCache={stockCache}
            componentCatalog={componentCatalog}
            selectedPartSlug={route.partSlug}
            onSelectPartSlug={(partSlug, replace = false) =>
              navigate(
                { page: 'parts', ...(partSlug ? { partSlug } : {}) },
                replace,
                { scrollTop: false },
              )
            }
            onEnsureCatalogCategories={ensureCatalogCategories}
            onSelectShip={(slug) => navigate({ page: 'ship', slug })}
            onEquipPartOnShip={handleEquipPartOnShip}
          />
        ) : route.page === 'materials' ? (
          <MaterialFinderView
            selectedMaterialSlug={route.materialSlug}
            activeTab={route.tab}
            shoppingItems={shoppingList}
            missions={missions}
            missionSlugById={missionSlugs.slugById}
            onSelectMaterialSlug={(materialSlug, replace = false) =>
              navigate(
                {
                  page: 'materials',
                  ...(materialSlug ? { materialSlug } : {}),
                  ...(route.tab && route.tab !== 'buy' ? { tab: route.tab } : {}),
                },
                replace,
                { scrollTop: false },
              )
            }
            onChangeTab={(tab) =>
              navigate(
                {
                  page: 'materials',
                  ...(route.materialSlug ? { materialSlug: route.materialSlug } : {}),
                  ...(tab !== 'buy' ? { tab } : {}),
                },
                true,
                { scrollTop: false },
              )
            }
            onOpenMission={(mission, fromMaterialName) => {
              const missionSlug = missionSlugs.slugById.get(mission.id) || mission.id;
              navigate({ page: 'missions', missionSlug }, false, {
                scrollTop: true,
                historyState: {
                  inApp: true,
                  fromLabel: fromMaterialName || 'Materials',
                  fromPage: 'materials',
                },
              });
            }}
            onOpenMissionsByLoot={(loot) =>
              navigate({ page: 'missions', loot }, false, {
                scrollTop: true,
                historyState: {
                  inApp: true,
                  fromLabel: 'Materials',
                  fromPage: 'materials',
                },
              })
            }
            onSavePurchaseOrder={handleSavePurchaseOrder}
            onOpenShoppingList={() => navigate({ page: 'shopping' })}
          />
        ) : route.page === 'mining' ? (
          !miningData && !miningDataError ? (
            <div className="flex flex-col items-center justify-center rounded-[6px] border border-slate-200 bg-fd-cream-card p-16 text-center dark:border-fd-steel dark:bg-fd-carbon">
              <Loader2 className="h-7 w-7 animate-spin text-fd-vermilion" />
              <div className="mt-3 font-display text-sm font-bold uppercase tracking-[0.08em] text-fd-charcoal dark:text-fd-cream">
                Loading Mining &amp; Resource Data…
              </div>
              <p className="mt-1 text-xs text-slate-500 dark:text-fd-khaki">
                Fetching mineable deposits, spawn probabilities, and quality bands from Data.p4k.
              </p>
            </div>
          ) : miningDataError || !miningData ? (
            <div className="rounded-[6px] border border-fd-vermilion/40 bg-fd-cream-card p-10 text-center dark:bg-fd-carbon">
              <h2 className="font-display text-lg font-bold uppercase tracking-[0.05em] text-fd-vermilion">
                Mining Data Unavailable
              </h2>
              <p className="mx-auto mt-2 max-w-lg text-sm text-slate-600 dark:text-fd-khaki">
                {miningDataError || 'Mining dataset could not be loaded.'}
              </p>
            </div>
          ) : (
            <MiningView
              dataset={miningData}
              missions={missions}
              missionSlugById={missionSlugs.slugById}
              selectedMaterialSlug={route.materialSlug}
              selectedLocationSlug={route.locationSlug}
              selectedSystem={route.system}
              selectedMethod={route.method}
              starredOnly={route.starred}
              starredMaterials={progression.starredMiningMaterials}
              gameVersion={getCachedLocalManifest()?.gameVersion}
              onToggleStarredMaterial={handleToggleStarredMiningMaterial}
              onClearStarredMaterials={handleClearStarredMiningMaterials}
              onOpenMission={(mission, fromMaterialName) => {
                const missionSlug = missionSlugs.slugById.get(mission.id) || mission.id;
                navigate({ page: 'missions', missionSlug }, false, {
                  scrollTop: true,
                  historyState: {
                    inApp: true,
                    fromLabel: fromMaterialName || 'Mining',
                    fromPage: 'mining',
                  },
                });
              }}
              onOpenMaterialLoot={(materialSlug) =>
                navigate({ page: 'materials', materialSlug, tab: 'loot' }, false, {
                  scrollTop: true,
                  historyState: {
                    inApp: true,
                    fromLabel: 'Mining',
                    fromPage: 'mining',
                  },
                })
              }
              onUpdateRoute={(next, replace = false) =>
                navigate(
                  {
                    page: 'mining',
                    ...(next.materialSlug ? { materialSlug: next.materialSlug } : {}),
                    ...(next.locationSlug ? { locationSlug: next.locationSlug } : {}),
                    ...(next.system ? { system: next.system } : {}),
                    ...(next.method ? { method: next.method } : {}),
                    ...(next.starred ? { starred: true } : {}),
                  },
                  replace,
                  { scrollTop: false },
                )
              }
            />
          )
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
            onOpenMission={(missionSlug) => {
              navigate({ page: 'missions', missionSlug });
            }}
          />
        ) : route.page === 'ship' ? (
          selectedShip ? (
            <ShipDetailView
              ship={selectedShip}
              stockProfile={findStockProfileForShip(selectedShip, stockCache)}
              componentCatalog={componentCatalog}
              onEnsureCatalogCategories={ensureCatalogCategories}
              onCacheStock={handleCacheStock}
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
          ) : isCloudLoading ? (
            <div className="flex flex-col items-center justify-center rounded-[6px] border border-slate-200 bg-fd-cream-card p-16 text-center dark:border-fd-steel dark:bg-fd-carbon">
              <Loader2 className="h-7 w-7 animate-spin text-fd-vermilion" />
              <div className="mt-3 font-display text-sm font-bold uppercase tracking-[0.08em] text-fd-charcoal dark:text-fd-cream">
                Loading Cloud Hangar…
              </div>
              <p className="mt-1 text-xs text-slate-500 dark:text-fd-khaki">
                Syncing your fleet and loadout data from Firebase.
              </p>
            </div>
          ) : (
            <div className="rounded-[6px] border border-slate-200 bg-fd-cream-card p-12 text-center shadow-xs dark:border-fd-steel dark:bg-fd-carbon">
              <h2 className="font-display text-2xl font-bold uppercase tracking-[0.04em] text-fd-charcoal dark:text-fd-cream">
                Ship Not Found
              </h2>
              <p className="mt-2 text-base text-slate-500 dark:text-fd-khaki">
                No ship with URL <code className="font-mono">/ship/{route.slug}</code> is saved in
                this hangar.
              </p>
              <button
                onClick={() => navigate({ page: 'fleet' })}
                className="mt-6 inline-flex items-center gap-2 rounded-[4px] bg-fd-vermilion px-5 py-2.5 font-display text-xs font-bold uppercase tracking-[0.06em] text-fd-cream hover:bg-fd-vermilion-hover cursor-pointer"
              >
                <ArrowLeft className="h-4 w-4" />
                Back to Fleet
              </button>
            </div>
          )
        ) : isCloudLoading && ships.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-[6px] border border-slate-200 bg-fd-cream-card p-16 text-center dark:border-fd-steel dark:bg-fd-carbon">
            <Loader2 className="h-7 w-7 animate-spin text-fd-vermilion" />
            <div className="mt-3 font-display text-sm font-bold uppercase tracking-[0.08em] text-fd-charcoal dark:text-fd-cream">
              Loading Cloud Hangar…
            </div>
            <p className="mt-1 text-xs text-slate-500 dark:text-fd-khaki">
              Syncing your fleet and loadout data from Firebase.
            </p>
          </div>
        ) : (
          <FleetOverview
            ships={ships}
            stockCache={stockCache}
            componentCatalog={componentCatalog}
            shoppingItems={shoppingList}
            syncingStockShipIds={syncingStockShipIds}
            onSelectShip={(slug) => navigate({ page: 'ship', slug })}
            onDeleteShip={handleDeleteShip}
            onDeleteShipsBulk={handleDeleteShipsBulk}
            onSetShipsPledge={handleSetShipsPledge}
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

      <Footer />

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

      {/* Firebase Auth, Theme & Backup Modal */}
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
          theme={theme}
          onToggleTheme={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
          onOpenDataDrawer={() => {
            handleCloseAuthModal();
            setDataDrawerOpen(true);
          }}
          onForcePullFromCloud={handleForcePullFromCloud}
          onForcePushToCloud={handleForcePushToCloud}
          onOpenAdmin={() => navigate({ page: 'admin' })}
          onClose={handleCloseAuthModal}
        />
      )}

      {/* Manage Pilots & Alts Modal (URL-backed via ?pilots=1) */}
      {route.pilotsModal && (
        <PilotManagerModal
          pilots={pilotRoster.pilots}
          activePilotId={activePilotId}
          onSelectPilot={(pilotId) => void handleSwitchPilot(pilotId)}
          onUpdatePilot={handleUpdatePilot}
          onAddPilot={handleAddPilot}
          onDeletePilot={handleDeletePilot}
          onClose={handleCloseManagePilots}
        />
      )}

      {/* Local Storage & Stock Cache Drawer */}
      {dataDrawerOpen && (
        <DataDrawer
          ships={ships}
          stockCache={stockCache}
          shoppingList={shoppingList}
          rsiMeta={rsiMeta}
          progression={progression}
          activePilotLabel={activePilot.handle.trim() || getPilotDisplayName(activePilot)}
          isCloudSignedIn={Boolean(authUser && !isAccountBlocked)}
          onCacheStock={handleCacheStock}
          onImportSnapshot={(importedShips, importedCache, importedShopping, importedProgression) => {
            const slugged = ensureShipSlugs(importedShips);
            setShips(slugged);
            setStockCache((prev) => ({ ...prev, ...importedCache }));
            const nextShopping = importedShopping ?? shoppingList;
            if (importedShopping) setShoppingList(importedShopping);
            const nextProgression = importedProgression ?? progression;
            if (importedProgression) setProgression(importedProgression);
            if (authUser && !isAccountBlocked) {
              setCloudSyncState('syncing');
              syncFullHangarToCloud(
                authUser.uid,
                slugged,
                nextShopping,
                rsiMeta,
                true,
                nextProgression,
                activePilotIdRef.current,
              )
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
