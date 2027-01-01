import type { User } from 'firebase/auth';
import {
  AlertTriangle,
  Award,
  BookOpen,
  Briefcase,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Cpu,
  Database,
  ExternalLink,
  HardDrive,
  Info,
  Layers,
  Loader2,
  MapPin,
  Package,
  Pickaxe,
  Radio,
  RefreshCw,
  Rocket,
  Search,
  ShieldCheck,
  Sparkles,
  Trash2,
  Wrench,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  fetchGlobalApiSyncConfig,
  fetchWikiGameVersions,
  getLocalApiSyncConfig,
  saveGlobalApiSyncConfig,
  setLocalApiSyncConfig,
} from '../services/apiConfig';
import {
  clearAllLocalApiCaches,
  getApiCacheSnapshot,
  refreshStockBaselinesBatch,
  syncAllApiDatasets,
  type ApiCacheSnapshot,
  type FullApiSyncProgress,
  type MatchedShipUuidInfo,
} from '../services/apiSyncManager';
import {
  clearComponentCatalogCache,
  getCachedComponentCatalog,
  refreshAllComponentCategories,
  refreshComponentCategory,
} from '../services/componentCatalog';
import {
  clearMiningCatalogCache,
  clearProgressionCatalogCache,
  fetchLiveUexPrices,
  fetchLocalManifest,
  fetchLocalMiningData,
  fetchLocalProgressionBundle,
  shouldUseLocalGameData,
  type LocalGameDataManifest,
} from '../services/localGameData';
import {
  clearPartDetailCache,
  clearVehicleCompatibilityCache,
  fetchVehicleCompatibilityIndex,
} from '../services/partFinderApi';
import {
  clearUpgradeCatalogCache,
  clearVehiclesCatalogCache,
  fetchAllVehiclesCatalog,
  fetchVehicleStockByUuid,
  findStockProfileForShip,
} from '../services/wikiApi';
import type {
  BlueprintDefinition,
  ComponentCatalogByCategory,
  ComponentCategory,
  FactionDefinition,
  GlobalApiSyncConfig,
  MiningDataset,
  MissionDefinition,
  ShipStockProfile,
  TrackedShip,
  WikiGameVersion,
} from '../types';

interface AdminApiDataPanelProps {
  currentUser: User;
  fleetShips: TrackedShip[];
  stockCache: Record<string, ShipStockProfile>;
  onUpdateStockCache: (
    updates: Record<string, ShipStockProfile>,
    matchedShipUuids?: Record<string, MatchedShipUuidInfo>,
    removedUuids?: string[],
  ) => void;
  onUpdateComponentCatalog: (catalog: ComponentCatalogByCategory) => void;
  onUpdateProgressionCatalog?: (
    data: {
      factions: FactionDefinition[];
      missions: MissionDefinition[];
      blueprints: BlueprintDefinition[];
    } | null,
  ) => void;
  onUpdateMiningCatalog?: (data: MiningDataset | null) => void;
  onNotify: (message: string) => void;
  onLiveVersionDetected?: (info: {
    liveDefaultVersion?: string;
    hasStaleCaches: boolean;
  }) => void;
}

function formatTimeAgo(tsOrIso?: number | string | null): string {
  if (!tsOrIso) return 'Never';
  const ts = typeof tsOrIso === 'number' ? tsOrIso : Date.parse(tsOrIso);
  if (Number.isNaN(ts) || ts <= 0) return 'Never';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return 'Just now';
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}d ago`;
  return new Date(ts).toLocaleDateString();
}

function formatReleaseDate(iso?: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

function shortPatchLabel(code?: string): string {
  if (!code) return 'Unknown';
  return code;
}

export function AdminApiDataPanel({
  currentUser,
  fleetShips,
  stockCache,
  onUpdateStockCache,
  onUpdateComponentCatalog,
  onUpdateProgressionCatalog,
  onUpdateMiningCatalog,
  onNotify,
  onLiveVersionDetected,
}: AdminApiDataPanelProps) {
  const [versions, setVersions] = useState<WikiGameVersion[]>([]);
  const [checkingVersions, setCheckingVersions] = useState(true);
  const [versionsError, setVersionsError] = useState<string | null>(null);
  const [versionsCheckedAt, setVersionsCheckedAt] = useState<number | null>(null);
  const [localManifest, setLocalManifest] = useState<LocalGameDataManifest | null>(null);

  const [apiConfig, setApiConfig] = useState<GlobalApiSyncConfig>(() => getLocalApiSyncConfig());
  const [appConfigRulesNeedDeploy, setAppConfigRulesNeedDeploy] = useState(false);
  const [snapshotTick, setSnapshotTick] = useState(0);

  // Busy states
  const [fullSyncProgress, setFullSyncProgress] = useState<FullApiSyncProgress | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [batchStatusMsg, setBatchStatusMsg] = useState<string | null>(null);
  const [pushingGlobal, setPushingGlobal] = useState(false);
  const [patchNotesDraft, setPatchNotesDraft] = useState('');

  // Expandable sections
  const [componentsExpanded, setComponentsExpanded] = useState(true);
  const [baselinesExpanded, setBaselinesExpanded] = useState(false);
  const [versionsListExpanded, setVersionsListExpanded] = useState(false);
  const [baselineSearch, setBaselineSearch] = useState('');

  const snapshot: ApiCacheSnapshot = useMemo(() => {
    void snapshotTick;
    return getApiCacheSnapshot(stockCache);
  }, [stockCache, snapshotTick]);

  const refreshSnapshot = useCallback(() => {
    setSnapshotTick((t) => t + 1);
  }, []);

  const checkLiveVersions = useCallback(async (showToast = false) => {
    setCheckingVersions(true);
    setVersionsError(null);
    try {
      const list = await fetchWikiGameVersions();
      setVersions(list);
      setVersionsCheckedAt(Date.now());
      if (showToast) {
        const def = list.find((v) => v.isDefault) || list[0];
        onNotify(
          def
            ? `Star Citizen Wiki API is currently serving ${def.code} (${list.length} versions available).`
            : 'Checked api.star-citizen.wiki game versions.',
        );
      }
    } catch (err) {
      setVersionsError(
        err instanceof Error ? err.message : 'Could not reach api.star-citizen.wiki.',
      );
    } finally {
      setCheckingVersions(false);
    }
  }, [onNotify]);

  useEffect(() => {
    let cancelled = false;
    fetchWikiGameVersions()
      .then((list) => {
        if (cancelled) return;
        setVersions(list);
        setVersionsCheckedAt(Date.now());
        setVersionsError(null);
      })
      .catch((err) => {
        if (cancelled) return;
        setVersionsError(
          err instanceof Error ? err.message : 'Could not reach api.star-citizen.wiki.',
        );
      })
      .finally(() => {
        if (!cancelled) setCheckingVersions(false);
      });

    fetchLocalManifest(false)
      .then((m) => {
        if (cancelled) return;
        setLocalManifest(m);
        refreshSnapshot();
      })
      .catch(() => {
        // Non-fatal
      });

    fetchGlobalApiSyncConfig(true)
      .then((res) => {
        if (cancelled) return;
        setApiConfig(res.config);
        setPatchNotesDraft(res.config.notes || '');
        setAppConfigRulesNeedDeploy(res.appConfigRulesNeedDeploy);
      })
      .catch(() => {
        // Non-fatal
      });

    return () => {
      cancelled = true;
    };
  }, [refreshSnapshot]);

  const liveDefaultVersion = useMemo(
    () => versions.find((v) => v.isDefault) || versions[0] || null,
    [versions],
  );

  const usingLocalBundle = Boolean(localManifest && shouldUseLocalGameData(localManifest));
  const effectiveTargetVersion =
    apiConfig.pinnedVersion ||
    (usingLocalBundle ? localManifest?.gameVersion : liveDefaultVersion?.code);

  // Detect if a newer server Data.p4k manifest has been deployed since the last admin sync/push
  const hasNewerServerBundle = useMemo(() => {
    if (!localManifest?.extractedAt) return false;
    if (apiConfig.syncedManifestExtractedAt) {
      return apiConfig.syncedManifestExtractedAt !== localManifest.extractedAt;
    }
    const extractedTs = Date.parse(localManifest.extractedAt);
    const syncedTs = apiConfig.lastSyncedAt ? Date.parse(apiConfig.lastSyncedAt) : NaN;
    if (Number.isNaN(extractedTs)) return false;
    if (Number.isNaN(syncedTs)) return true;
    return extractedTs > syncedTs + 60_000;
  }, [localManifest, apiConfig.syncedManifestExtractedAt, apiConfig.lastSyncedAt]);

  // Detect any dataset whose cached version lags behind the target patch version or server bundle
  const driftReasons = useMemo(() => {
    if (!effectiveTargetVersion) return [];
    const reasons: string[] = [];
    if (hasNewerServerBundle && localManifest?.extractedAt) {
      reasons.push(`Newer Server Bundle (extracted ${formatTimeAgo(localManifest.extractedAt)})`);
    }
    if (
      snapshot.vehicles.count > 0 &&
      snapshot.vehicles.gameVersion &&
      snapshot.vehicles.gameVersion !== effectiveTargetVersion
    ) {
      reasons.push(`Ships Index (${snapshot.vehicles.gameVersion})`);
    }
    if (
      snapshot.compatibility.count > 0 &&
      snapshot.compatibility.gameVersion &&
      snapshot.compatibility.gameVersion !== effectiveTargetVersion
    ) {
      reasons.push(`Ship Ports Index (${snapshot.compatibility.gameVersion})`);
    }
    if (
      snapshot.components.totalItems > 0 &&
      snapshot.components.gameVersion &&
      snapshot.components.gameVersion !== effectiveTargetVersion
    ) {
      reasons.push(`Components Catalog (${snapshot.components.gameVersion})`);
    }
    if (localManifest?.counts?.blueprints) {
      if (snapshot.progression.blueprintsCount === 0) {
        reasons.push('Reputation, Missions & Blueprints (not yet synced)');
      } else if (
        snapshot.progression.extractedAt &&
        localManifest.extractedAt &&
        snapshot.progression.extractedAt !== localManifest.extractedAt
      ) {
        reasons.push(
          `Reputation & Blueprints (${snapshot.progression.gameVersion || 'older bundle'})`,
        );
      }
    }
    if (localManifest?.counts?.miningLocations) {
      if (snapshot.mining.locationsCount === 0) {
        reasons.push('Mining & Resource Guide (not yet synced)');
      } else if (
        snapshot.mining.extractedAt &&
        localManifest.extractedAt &&
        snapshot.mining.extractedAt !== localManifest.extractedAt
      ) {
        reasons.push(`Mining & Resources (${snapshot.mining.gameVersion || 'older bundle'})`);
      }
    }
    const staleBaselineCount = Object.values(stockCache).filter(
      (p) => !p.gameVersion || p.gameVersion !== effectiveTargetVersion,
    ).length;
    if (staleBaselineCount > 0) {
      reasons.push(`${staleBaselineCount} Ship Stock Baseline${staleBaselineCount === 1 ? '' : 's'}`);
    }
    return reasons;
  }, [effectiveTargetVersion, hasNewerServerBundle, localManifest, snapshot, stockCache]);

  useEffect(() => {
    onLiveVersionDetected?.({
      liveDefaultVersion: effectiveTargetVersion || liveDefaultVersion?.code,
      hasStaleCaches: driftReasons.length > 0,
    });
  }, [effectiveTargetVersion, liveDefaultVersion, driftReasons.length, onLiveVersionDetected]);

  const isAnyBusy = fullSyncProgress !== null || busyKey !== null || pushingGlobal;

  const handleSelectTargetVersion = async (nextPinned: string | null) => {
    const updatedLocal = setLocalApiSyncConfig({
      ...apiConfig,
      pinnedVersion: nextPinned,
    });
    setApiConfig(updatedLocal);
    // Clear volatile memory caches immediately when switching target version
    clearUpgradeCatalogCache();
    clearPartDetailCache();
    refreshSnapshot();
    onNotify(
      nextPinned
        ? `Target API version switched to ${nextPinned}. Click "Sync All API Data" to pull this patch.`
        : 'Target API version set to Auto (always latest Star Citizen Wiki live version).',
    );
  };

  const handleSyncAll = async (alsoPushToAllUsers = false) => {
    setBatchStatusMsg(null);
    setFullSyncProgress({
      stepIndex: 1,
      totalSteps: 6,
      label: 'Starting Full Data Sync',
      detail:
        'Preparing to pull latest ships, ports, components, reputation, missions, blueprints, and stock baselines…',
      percent: 4,
    });

    try {
      const result = await syncAllApiDatasets({
        stockCache,
        fleetShips,
        onProgress: (prog) => setFullSyncProgress(prog),
      });

      onUpdateComponentCatalog(result.componentCatalog);
      onUpdateProgressionCatalog?.(result.progressionData);
      onUpdateMiningCatalog?.(result.miningData);
      onUpdateStockCache(
        result.updatedStockProfiles,
        result.matchedShipUuids,
        result.replacedStockUuids,
      );
      const freshManifest = await fetchLocalManifest(false).catch(() => null);
      if (freshManifest) setLocalManifest(freshManifest);
      refreshSnapshot();

      const activeVer = result.detectedVersion || effectiveTargetVersion;
      const nextConfig: GlobalApiSyncConfig = {
        ...apiConfig,
        detectedApiVersion: activeVer,
        syncedManifestExtractedAt:
          result.manifestExtractedAt ||
          freshManifest?.extractedAt ||
          localManifest?.extractedAt ||
          apiConfig.syncedManifestExtractedAt,
        cacheEpoch: alsoPushToAllUsers ? apiConfig.cacheEpoch + 1 : apiConfig.cacheEpoch,
        lastSyncedAt: new Date().toISOString(),
        lastSyncedBy: currentUser.email || currentUser.uid,
        notes: patchNotesDraft.trim() || apiConfig.notes,
      };

      const saved = await saveGlobalApiSyncConfig(nextConfig);
      setApiConfig(saved.config);
      setAppConfigRulesNeedDeploy(saved.appConfigRulesNeedDeploy);

      const prunedSuffix =
        result.replacedStockUuids.length > 0
          ? ` · replaced ${result.replacedStockUuids.length} old UUID${result.replacedStockUuids.length === 1 ? '' : 's'}`
          : '';
      const failSuffix =
        result.stockFailed > 0
          ? ` (${result.stockFailed} failed: ${result.stockFailedNames.slice(0, 4).join(', ')}${result.stockFailedNames.length > 4 ? '…' : ''})`
          : '';
      const pushSuffix = alsoPushToAllUsers
        ? ` · Published Epoch #${saved.config.cacheEpoch} to all users`
        : '';
      const progressionSuffix =
        result.blueprintsCount > 0 || result.factionsCount > 0
          ? `, ${result.factionsCount} factions, ${result.missionsCount.toLocaleString()} missions, ${result.blueprintsCount.toLocaleString()} blueprints`
          : '';
      const miningSuffix =
        result.miningLocationsCount > 0
          ? `, ${result.miningLocationsCount} mining locations (${result.miningMaterialsCount} resources)`
          : '';
      const summary = `Synced ${result.vehiclesCount} ships, ${result.compatCount} port maps, ${result.componentsCount} components${progressionSuffix}${miningSuffix}, and ${result.stockSucceeded} stock baselines${
        activeVer ? ` (${activeVer})` : ''
      }${prunedSuffix}${failSuffix}${pushSuffix}. All user hangars, ranks & owned blueprints preserved.`;
      setBatchStatusMsg(summary);
      onNotify(summary);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Full API sync failed.';
      setBatchStatusMsg(`Error: ${msg}`);
      onNotify(msg);
    } finally {
      setFullSyncProgress(null);
    }
  };

  const handlePushGlobalRefresh = async () => {
    setPushingGlobal(true);
    setBatchStatusMsg(null);
    try {
      const nextEpoch = (apiConfig.cacheEpoch || 1) + 1;
      const nextConfig: GlobalApiSyncConfig = {
        ...apiConfig,
        cacheEpoch: nextEpoch,
        detectedApiVersion: effectiveTargetVersion || apiConfig.detectedApiVersion,
        syncedManifestExtractedAt:
          localManifest?.extractedAt || apiConfig.syncedManifestExtractedAt,
        lastSyncedAt: new Date().toISOString(),
        lastSyncedBy: currentUser.email || currentUser.uid,
        notes: patchNotesDraft.trim() || undefined,
      };
      const res = await saveGlobalApiSyncConfig(nextConfig);
      setApiConfig(res.config);
      setAppConfigRulesNeedDeploy(res.appConfigRulesNeedDeploy);
      if (res.savedTo === 'appConfig') {
        const msg = `Published cache refresh Epoch #${nextEpoch} (${
          res.config.pinnedVersion || localManifest?.gameVersion || liveDefaultVersion?.code || 'Auto'
        }). All users will automatically pull the newest ships, components, factions, missions & blueprints on their next visit without losing any personal progress.`;
        setBatchStatusMsg(msg);
        onNotify(msg);
      } else if (res.appConfigRulesNeedDeploy) {
        const msg = `Saved Epoch #${nextEpoch} locally/admin-only. Deploy updated Firestore rules (npm run deploy:firebase:all) so all users receive automatic cache invalidation.`;
        setBatchStatusMsg(msg);
        onNotify(msg);
      } else {
        onNotify(`Saved Epoch #${nextEpoch} locally.`);
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to publish refresh epoch.');
    } finally {
      setPushingGlobal(false);
    }
  };

  const recordAdminDataUpdate = useCallback(
    async (manifestExtractedAt?: string) => {
      try {
        const nextConfig: GlobalApiSyncConfig = {
          ...apiConfig,
          detectedApiVersion: effectiveTargetVersion || apiConfig.detectedApiVersion,
          syncedManifestExtractedAt:
            manifestExtractedAt ||
            localManifest?.extractedAt ||
            apiConfig.syncedManifestExtractedAt,
          lastSyncedAt: new Date().toISOString(),
          lastSyncedBy: currentUser.email || currentUser.uid,
        };
        const saved = await saveGlobalApiSyncConfig(nextConfig);
        setApiConfig(saved.config);
        setAppConfigRulesNeedDeploy(saved.appConfigRulesNeedDeploy);
      } catch {
        // Non-fatal
      }
    },
    [apiConfig, effectiveTargetVersion, localManifest, currentUser],
  );

  const handleRefreshVehicles = async () => {
    setBusyKey('vehicles');
    setBatchStatusMsg(null);
    try {
      const list = await fetchAllVehiclesCatalog(true);
      refreshSnapshot();
      await recordAdminDataUpdate();
      onNotify(`Refreshed Ships Index (${list.length} ships) from api.star-citizen.wiki.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to refresh Ships Index.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleClearVehicles = () => {
    clearVehiclesCatalogCache();
    refreshSnapshot();
    onNotify('Cleared Ships Index cache.');
  };

  const handleRefreshCompat = async () => {
    setBusyKey('compat');
    setBatchStatusMsg(null);
    try {
      const list = await fetchVehicleCompatibilityIndex(true);
      refreshSnapshot();
      await recordAdminDataUpdate();
      onNotify(`Refreshed Ship Ports & Compatibility Index (${list.length} ships).`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to refresh Ship Ports Index.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleClearCompat = () => {
    clearVehicleCompatibilityCache();
    refreshSnapshot();
    onNotify('Cleared Ship Ports & Compatibility cache.');
  };

  const handleFlushMemoryCaches = () => {
    const upCleared = clearUpgradeCatalogCache();
    const pdCleared = clearPartDetailCache();
    refreshSnapshot();
    onNotify(
      `Flushed in-memory caches (${upCleared} upgrade catalog & ${pdCleared} part detail entries).`,
    );
  };

  const handleRefreshAllComponents = async () => {
    setBusyKey('components-all');
    setBatchStatusMsg('Refreshing all 14 component categories…');
    try {
      clearUpgradeCatalogCache();
      clearPartDetailCache();
      const updated = await refreshAllComponentCategories((done, total, cat) => {
        setBatchStatusMsg(`Refreshing components: ${cat} (${done}/${total})…`);
      });
      onUpdateComponentCatalog(updated);
      refreshSnapshot();
      await recordAdminDataUpdate();
      const totalItems = Object.values(updated).reduce((sum, list) => sum + (list?.length || 0), 0);
      const msg = `Refreshed all 14 component categories (${totalItems.toLocaleString()} items).`;
      setBatchStatusMsg(msg);
      onNotify(msg);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to refresh components.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleRefreshSingleCategory = async (category: ComponentCategory) => {
    setBusyKey(`cat:${category}`);
    try {
      clearUpgradeCatalogCache();
      clearPartDetailCache();
      const updated = await refreshComponentCategory(category);
      onUpdateComponentCatalog(updated);
      refreshSnapshot();
      await recordAdminDataUpdate();
      const count = updated[category]?.length || 0;
      onNotify(`Refreshed ${category} (${count} components) from api.star-citizen.wiki.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : `Failed to refresh ${category}.`);
    } finally {
      setBusyKey(null);
    }
  };

  const handleClearAllComponents = () => {
    clearComponentCatalogCache();
    clearUpgradeCatalogCache();
    clearPartDetailCache();
    onUpdateComponentCatalog(getCachedComponentCatalog());
    refreshSnapshot();
    onNotify('Cleared all cached component categories.');
  };

  const handleRefreshAllBaselines = async (includeFleetMissing = true) => {
    setBusyKey('baselines-all');
    const targets = [
      ...Object.values(stockCache).map((p) => ({ uuid: p.uuid, name: p.name })),
      ...(includeFleetMissing
        ? fleetShips.map((s) => ({ uuid: s.shipUuid, name: s.name, shipId: s.id }))
        : []),
    ];
    if (targets.length === 0) {
      setBusyKey(null);
      onNotify('No ship stock baselines to refresh.');
      return;
    }

    setBatchStatusMsg(`Refreshing ${targets.length} ship stock baselines…`);
    try {
      const res = await refreshStockBaselinesBatch(targets, (done, total, name) => {
        setBatchStatusMsg(`Refreshing stock baseline: ${name} (${done}/${total})…`);
      });
      onUpdateStockCache(res.updatedProfiles, res.matchedShipUuids, res.replacedUuids);
      refreshSnapshot();
      await recordAdminDataUpdate();
      const failedNames = res.failed.map((f) => f.name);
      const prunedSuffix =
        res.replacedUuids.length > 0
          ? ` · replaced ${res.replacedUuids.length} old UUID${res.replacedUuids.length === 1 ? '' : 's'}`
          : '';
      const failDetail =
        failedNames.length > 0
          ? ` (${failedNames.length} failed: ${failedNames.slice(0, 4).join(', ')}${failedNames.length > 4 ? '…' : ''})`
          : '';
      const msg = `Refreshed ${res.succeeded} ship stock baseline${
        res.succeeded === 1 ? '' : 's'
      }${prunedSuffix}${failDetail}.`;
      setBatchStatusMsg(msg);
      onNotify(msg);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to refresh stock baselines.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleRefreshSingleBaseline = async (profile: ShipStockProfile) => {
    setBusyKey(`stock:${profile.uuid}`);
    try {
      const fresh = await fetchVehicleStockByUuid(profile.uuid, true, profile.name);
      const staleUuids = fresh.uuid !== profile.uuid ? [profile.uuid] : undefined;
      onUpdateStockCache({ [fresh.uuid]: fresh }, undefined, staleUuids);
      refreshSnapshot();
      await recordAdminDataUpdate();
      onNotify(
        `Refreshed ${fresh.name} stock baseline (${fresh.stockComponents.length} components${
          fresh.gameVersion ? ` · ${fresh.gameVersion}` : ''
        }).`,
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : `Failed to refresh ${profile.name}.`);
    } finally {
      setBusyKey(null);
    }
  };

  const handleRemoveSingleBaseline = (profile: ShipStockProfile) => {
    onUpdateStockCache({}, undefined, [profile.uuid]);
    refreshSnapshot();
    onNotify(`Removed cached stock baseline for ${profile.name}.`);
  };

  const handlePruneOutdatedBaselines = () => {
    if (!effectiveTargetVersion) return;
    const staleUuids = Object.values(stockCache)
      .filter((p) => !p.gameVersion || p.gameVersion !== effectiveTargetVersion)
      .map((p) => p.uuid);
    if (staleUuids.length === 0) return;
    onUpdateStockCache({}, undefined, staleUuids);
    refreshSnapshot();
    const msg = `Pruned ${staleUuids.length} outdated ship stock baseline${
      staleUuids.length === 1 ? '' : 's'
    }.`;
    setBatchStatusMsg(msg);
    onNotify(msg);
  };

  const handleRefreshUexPrices = async () => {
    setBusyKey('uex-prices');
    setBatchStatusMsg(null);
    try {
      clearUpgradeCatalogCache();
      clearPartDetailCache();
      const idx = await fetchLiveUexPrices(true);
      refreshSnapshot();
      if (idx) {
        await recordAdminDataUpdate();
        onNotify(
          `Refreshed live store prices from UEX Corp API v2 (${idx.totalRows.toLocaleString()} listings across ${idx.uniqueItems.toLocaleString()} items).`,
        );
      } else {
        onNotify('Could not reach UEX Corp API v2 — using snapshot prices in server bundle.');
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to refresh UEX store prices.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleRefreshProgressionData = async () => {
    setBusyKey('progression');
    setBatchStatusMsg(null);
    const prevFactions = snapshot.progression.factionsCount;
    const prevMissions = snapshot.progression.missionsCount;
    const prevBlueprints = snapshot.progression.blueprintsCount;
    try {
      const fresh = await fetchLocalProgressionBundle(true);
      const manifest = await fetchLocalManifest(false).catch(() => null);
      if (manifest) setLocalManifest(manifest);
      onUpdateProgressionCatalog?.({
        factions: fresh.factions,
        missions: fresh.missions,
        blueprints: fresh.blueprints,
      });
      refreshSnapshot();
      await recordAdminDataUpdate(fresh.extractedAt || manifest?.extractedAt);

      const deltas: string[] = [];
      if (prevFactions > 0 && fresh.factions.length > prevFactions) {
        deltas.push(`+${fresh.factions.length - prevFactions} factions`);
      }
      if (prevMissions > 0 && fresh.missions.length > prevMissions) {
        deltas.push(`+${fresh.missions.length - prevMissions} missions`);
      }
      if (prevBlueprints > 0 && fresh.blueprints.length > prevBlueprints) {
        deltas.push(`+${fresh.blueprints.length - prevBlueprints} blueprints`);
      }
      const deltaSuffix = deltas.length > 0 ? ` (${deltas.join(', ')} added)` : '';
      const msg = `Synced ${fresh.factions.length} factions, ${fresh.missions.length.toLocaleString()} missions, and ${fresh.blueprints.length.toLocaleString()} crafting blueprints${deltaSuffix}${
        fresh.gameVersion ? ` [${fresh.gameVersion}]` : ''
      }. User ranks, owned blueprints & watchlists untouched.`;
      setBatchStatusMsg(msg);
      onNotify(msg);
    } catch (err) {
      onNotify(
        err instanceof Error
          ? err.message
          : 'Failed to refresh Reputation, Missions & Blueprints data.',
      );
    } finally {
      setBusyKey(null);
    }
  };

  const handleClearProgressionCache = () => {
    clearProgressionCatalogCache();
    onUpdateProgressionCatalog?.(null);
    refreshSnapshot();
    onNotify(
      'Cleared local Reputation, Missions & Blueprints catalog cache (user ranks & owned blueprints are untouched).',
    );
  };

  const handleRefreshMiningData = async () => {
    setBusyKey('mining');
    setBatchStatusMsg(null);
    const prevLocs = snapshot.mining.locationsCount;
    const prevMats = snapshot.mining.materialsCount;
    try {
      const fresh = await fetchLocalMiningData(true);
      const manifest = await fetchLocalManifest(false).catch(() => null);
      if (manifest) setLocalManifest(manifest);
      if (!fresh) {
        onNotify(
          'Mining data file (/data/mining.json) not found. Run `npm run extract:gamedata` to generate it from Data.p4k.',
        );
        return;
      }
      onUpdateMiningCatalog?.(fresh);
      refreshSnapshot();
      await recordAdminDataUpdate(manifest?.extractedAt);

      const deltas: string[] = [];
      if (prevLocs > 0 && fresh.locations.length !== prevLocs) {
        const d = fresh.locations.length - prevLocs;
        deltas.push(`${d > 0 ? '+' : ''}${d} locations`);
      }
      if (prevMats > 0 && fresh.materials.length !== prevMats) {
        const d = fresh.materials.length - prevMats;
        deltas.push(`${d > 0 ? '+' : ''}${d} resources`);
      }
      const deltaSuffix = deltas.length > 0 ? ` (${deltas.join(', ')})` : '';
      const msg = `Synced Mining & Resource Guide: ${fresh.locations.length} locations and ${fresh.materials.length} resources${deltaSuffix}${
        manifest?.gameVersion ? ` [${manifest.gameVersion}]` : ''
      }.`;
      setBatchStatusMsg(msg);
      onNotify(msg);
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Failed to refresh Mining & Resource Guide data.',
      );
    } finally {
      setBusyKey(null);
    }
  };

  const handleClearMiningCache = () => {
    clearMiningCatalogCache();
    onUpdateMiningCatalog?.(null);
    refreshSnapshot();
    onNotify('Cleared local Mining & Resource Guide cache.');
  };

  const handleClearAllLocalCaches = () => {
    clearAllLocalApiCaches();
    onUpdateComponentCatalog(getCachedComponentCatalog());
    onUpdateProgressionCatalog?.(null);
    onUpdateMiningCatalog?.(null);
    refreshSnapshot();
    setBatchStatusMsg(
      'Cleared all local ships, ports, component, progression, mining, and detail caches. All user hangars, ranks & owned blueprints remain intact.',
    );
    onNotify('Cleared all local game data caches (user data preserved).');
  };

  const cachedBaselinesList = useMemo(() => {
    const q = baselineSearch.trim().toLowerCase();
    return Object.values(stockCache)
      .filter((p) => {
        if (!q) return true;
        return (
          p.name.toLowerCase().includes(q) ||
          (p.manufacturer || '').toLowerCase().includes(q) ||
          (p.gameVersion || '').toLowerCase().includes(q)
        );
      })
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [stockCache, baselineSearch]);

  const missingFleetBaselineCount = useMemo(() => {
    return fleetShips.filter((s) => !findStockProfileForShip(s, stockCache)).length;
  }, [fleetShips, stockCache]);

  const staleBaselineCount = useMemo(() => {
    if (!effectiveTargetVersion) return 0;
    return Object.values(stockCache).filter(
      (p) => !p.gameVersion || p.gameVersion !== effectiveTargetVersion,
    ).length;
  }, [stockCache, effectiveTargetVersion]);

  return (
    <div className="space-y-6">
      {/* Live Patch & Version Status Command Card */}
      <div className="relative overflow-hidden rounded-[6px] border border-slate-200 bg-fd-cream-card p-6 shadow-xs dark:border-fd-steel dark:bg-fd-carbon">
        <div className="absolute inset-x-0 top-0 flex h-[2px]">
          <div className="w-28 bg-fd-olive" />
          <div className="w-16 bg-fd-vermilion" />
        </div>

        <div className="flex flex-col gap-5 lg:flex-row lg:items-start lg:justify-between">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2.5">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[4px] border border-fd-olive/40 bg-fd-olive/15 text-fd-olive dark:border-fd-olive-light/40 dark:bg-fd-olive/30 dark:text-fd-cream">
                <Database className="h-5 w-5" />
              </div>
              <div>
                <h2 className="font-display text-lg font-bold uppercase tracking-[0.04em] text-fd-charcoal dark:text-fd-cream">
                  Game Data Bundle &amp; Live API Sync
                </h2>
                <p className="font-mono text-xs text-fd-khaki-dark dark:text-fd-khaki">
                  {usingLocalBundle && localManifest ? (
                    <>
                      Data:{' '}
                      <strong className="text-fd-olive dark:text-fd-olive-pale">
                        Server JSON ({localManifest.gameVersion})
                      </strong>{' '}
                      · Store Prices: <strong>UEX Corp API v2</strong> · Images:{' '}
                      <a
                        href="https://api.star-citizen.wiki/api/game-versions"
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 underline hover:text-fd-vermilion"
                      >
                        api.star-citizen.wiki
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    </>
                  ) : (
                    <>
                      Source:{' '}
                      <a
                        href="https://api.star-citizen.wiki/api/game-versions"
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 underline hover:text-fd-vermilion"
                      >
                        api.star-citizen.wiki
                        <ExternalLink className="h-3 w-3" />
                      </a>
                      {versionsCheckedAt && <> · Checked {formatTimeAgo(versionsCheckedAt)}</>}
                    </>
                  )}
                </p>
              </div>
            </div>

            <p className="max-w-2xl text-xs leading-relaxed text-slate-600 dark:text-fd-khaki">
              Pull the newest Star Citizen patch bundle — ships, port compatibility maps, all 14
              component categories, stock loadouts, plus factions/reputation, missions, and crafting
              blueprints — and publish a global cache refresh so every user receives new additions
              without ever overwriting their hangar, ranks, or owned blueprints.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void checkLiveVersions(true)}
              disabled={checkingVersions || isAnyBusy}
              className="inline-flex items-center gap-2 rounded-[4px] border border-slate-200 bg-fd-cream px-3.5 py-2 font-display text-xs font-semibold uppercase tracking-[0.05em] text-fd-charcoal transition hover:border-fd-olive disabled:opacity-50 dark:border-fd-steel dark:bg-fd-steel dark:text-fd-cream cursor-pointer"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${checkingVersions ? 'animate-spin' : ''}`} />
              Check for New Patch
            </button>

            <button
              type="button"
              onClick={() => void handleSyncAll(false)}
              disabled={isAnyBusy}
              className="inline-flex items-center gap-2 rounded-[4px] bg-fd-vermilion px-4 py-2 font-display text-xs font-bold uppercase tracking-[0.06em] text-fd-cream shadow-xs transition hover:bg-fd-vermilion-hover disabled:opacity-50 cursor-pointer"
            >
              {fullSyncProgress ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Sparkles className="h-3.5 w-3.5" />
              )}
              Sync All API Data
            </button>
          </div>
        </div>

        {/* Version Status Strip */}
        <div className="mt-5 grid grid-cols-1 gap-3 md:grid-cols-3">
          {/* Server Game Data Bundle / Live Wiki Default */}
          <div className="rounded-[4px] border border-slate-200 bg-fd-cream p-4 dark:border-fd-steel dark:bg-fd-charcoal/80">
            <div className="flex items-center justify-between">
              <span className="font-display text-[11px] font-bold uppercase tracking-[0.06em] text-fd-khaki-dark dark:text-fd-khaki">
                {usingLocalBundle ? 'Server Data.p4k Bundle' : 'Wiki API Live Default'}
              </span>
              {usingLocalBundle && localManifest ? (
                <span className="rounded-[2px] bg-fd-olive/15 px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase text-fd-olive dark:bg-fd-olive/40 dark:text-fd-cream">
                  {localManifest.channel} · LOCAL JSON
                </span>
              ) : (
                liveDefaultVersion && (
                  <span className="rounded-[2px] bg-fd-olive/15 px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase text-fd-olive dark:bg-fd-olive/40 dark:text-fd-cream">
                    {liveDefaultVersion.channel}
                  </span>
                )
              )}
            </div>
            <div className="mt-2 font-mono text-sm font-bold text-fd-charcoal dark:text-fd-cream">
              {usingLocalBundle && localManifest ? (
                localManifest.gameVersion
              ) : checkingVersions && !liveDefaultVersion ? (
                <span className="inline-flex items-center gap-2 text-xs text-fd-khaki">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" /> Checking API…
                </span>
              ) : versionsError ? (
                <span className="text-xs text-rose-600 dark:text-rose-400">{versionsError}</span>
              ) : (
                liveDefaultVersion?.code || 'Unknown'
              )}
            </div>
            <div className="mt-1 font-mono text-[11px] text-fd-khaki-dark dark:text-fd-khaki">
              {usingLocalBundle && localManifest ? (
                <>
                  {localManifest.counts.vehicles} ships · {localManifest.counts.components} parts
                  {localManifest.counts.factions != null && (
                    <> · {localManifest.counts.factions} factions</>
                  )}
                  {localManifest.counts.blueprints != null && (
                    <> · {localManifest.counts.blueprints.toLocaleString()} blueprints</>
                  )}
                  {localManifest.counts.miningLocations != null && (
                    <> · {localManifest.counts.miningLocations} mining locs</>
                  )}
                  {' · '}Extracted {formatTimeAgo(localManifest.extractedAt)}
                </>
              ) : liveDefaultVersion?.releasedAt ? (
                `Released ${formatReleaseDate(liveDefaultVersion.releasedAt)}`
              ) : (
                'Live data feed'
              )}
            </div>
          </div>

          {/* Active Target Version Selector */}
          <div className="rounded-[4px] border border-slate-200 bg-fd-cream p-4 dark:border-fd-steel dark:bg-fd-charcoal/80">
            <label
              htmlFor="admin-wiki-version-select"
              className="block font-display text-[11px] font-bold uppercase tracking-[0.06em] text-fd-khaki-dark dark:text-fd-khaki"
            >
              Active Target Version
            </label>
            <select
              id="admin-wiki-version-select"
              value={apiConfig.pinnedVersion || ''}
              disabled={isAnyBusy}
              onChange={(e) => void handleSelectTargetVersion(e.target.value || null)}
              className="mt-1.5 w-full rounded-[4px] border border-slate-300 bg-fd-cream-card px-2.5 py-1.5 font-mono text-xs font-semibold text-fd-charcoal focus:border-fd-vermilion focus:outline-none dark:border-fd-steel dark:bg-fd-carbon dark:text-fd-cream"
            >
              <option value="">
                Auto — {localManifest ? `Server Bundle (${localManifest.gameVersion})` : `Latest Live (${liveDefaultVersion?.code || 'API Default'})`}
              </option>
              {versions.map((v) => (
                <option key={v.code} value={v.code}>
                  Wiki: {v.code} {v.isDefault ? '(Default)' : ''} — {formatReleaseDate(v.releasedAt)}
                </option>
              ))}
            </select>
            <div className="mt-1.5 flex items-center justify-between gap-2 font-mono text-[11px] text-fd-khaki-dark dark:text-fd-khaki">
              <span>
                {apiConfig.pinnedVersion
                  ? 'Pinned to Wiki build via ?version='
                  : usingLocalBundle
                    ? `Live UEX prices ${snapshot.uexPrices.fetchedAt ? formatTimeAgo(snapshot.uexPrices.fetchedAt) : 'snapshot'}`
                    : 'Follows API default automatically'}
              </span>
              {usingLocalBundle && (
                <button
                  type="button"
                  onClick={() => void handleRefreshUexPrices()}
                  disabled={isAnyBusy}
                  className="underline hover:text-fd-vermilion disabled:opacity-50 cursor-pointer"
                >
                  {busyKey === 'uex-prices' ? 'Refreshing…' : 'Refresh UEX'}
                </button>
              )}
            </div>
          </div>

          {/* Global Client Cache Epoch */}
          <div className="rounded-[4px] border border-slate-200 bg-fd-cream p-4 dark:border-fd-steel dark:bg-fd-charcoal/80">
            <div className="flex items-center justify-between">
              <span className="font-display text-[11px] font-bold uppercase tracking-[0.06em] text-fd-khaki-dark dark:text-fd-khaki">
                Global Client Cache Epoch
              </span>
              <span className="rounded-[2px] bg-fd-vermilion/15 px-1.5 py-0.5 font-mono text-[10px] font-bold text-fd-vermilion dark:text-fd-cream">
                Epoch #{apiConfig.cacheEpoch}
              </span>
            </div>
            <div className="mt-2 font-mono text-xs font-semibold text-fd-charcoal dark:text-fd-cream">
              {apiConfig.lastSyncedAt
                ? `Last pushed ${formatTimeAgo(apiConfig.lastSyncedAt)}`
                : 'Not yet published'}
            </div>
            <div className="mt-1 truncate font-mono text-[11px] text-fd-khaki-dark dark:text-fd-khaki">
              {hasNewerServerBundle && localManifest ? (
                <span className="font-semibold text-amber-700 dark:text-amber-300">
                  Newer bundle extracted {formatTimeAgo(localManifest.extractedAt)} — ready to push
                </span>
              ) : apiConfig.detectedApiVersion ? (
                `Last synced: ${apiConfig.detectedApiVersion}`
              ) : (
                'Push to auto-clear all users’ stale caches'
              )}
            </div>
          </div>
        </div>

        {/* Informational note about hybrid local Data.p4k + live APIs */}
        <div className="mt-4 flex items-start gap-2.5 rounded-[4px] border border-slate-200 bg-fd-cream-subtle/60 px-3.5 py-2.5 text-xs text-slate-700 dark:border-fd-steel dark:bg-fd-steel/40 dark:text-fd-khaki">
          <Info className="mt-0.5 h-4 w-4 shrink-0 text-fd-olive dark:text-fd-olive-pale" />
          <span>
            <strong className="text-fd-charcoal dark:text-fd-cream">
              Live Patch Pipeline &amp; User Data Safety:
            </strong>{' '}
            Running <code className="font-mono">npm run extract:gamedata</code> against a new{' '}
            <code className="font-mono">Data.p4k</code> extracts everything into{' '}
            <code className="font-mono">/data/*.json</code> — ships, hardpoints, stock loadouts,
            components,{' '}
            <strong>factions/reputation, missions, crafting blueprints, and mining spawn tables</strong>.
            Clients detect the updated <code className="font-mono">manifest.json</code>{' '}
            automatically on load (or immediately via <strong>Sync All &amp; Push</strong>).
            Refreshing catalogs is strictly additive and <strong>never overwrites</strong> any
            user’s fleet, reputation ranks, owned blueprints, or hunting watchlist.
          </span>
        </div>

        {/* Drift Warning or Up-to-date Banner */}
        {effectiveTargetVersion && driftReasons.length > 0 ? (
          <div className="mt-4 flex flex-col gap-3 rounded-[4px] border border-amber-300 bg-amber-50 p-4 text-xs text-amber-950 sm:flex-row sm:items-center sm:justify-between dark:border-amber-500/35 dark:bg-amber-500/12 dark:text-amber-200">
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
              <div>
                <div className="font-semibold">
                  {hasNewerServerBundle
                    ? `Newer game data bundle ready for ${effectiveTargetVersion}`
                    : `Cached data is behind target patch ${effectiveTargetVersion}`}
                </div>
                <p className="mt-0.5 opacity-90">Needs refresh: {driftReasons.join(' · ')}</p>
              </div>
            </div>
            <button
              type="button"
              disabled={isAnyBusy}
              onClick={() => void handleSyncAll(true)}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-[4px] bg-amber-600 px-3.5 py-2 font-display text-xs font-bold uppercase tracking-[0.05em] text-white transition hover:bg-amber-700 disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Sync All &amp; Push
            </button>
          </div>
        ) : effectiveTargetVersion &&
          snapshot.vehicles.count > 0 &&
          snapshot.components.totalItems > 0 ? (
          <div className="mt-4 flex items-center gap-2.5 rounded-[4px] border border-fd-olive/40 bg-fd-olive/10 px-4 py-2.5 text-xs font-medium text-fd-charcoal dark:border-fd-olive-light/40 dark:bg-fd-olive/25 dark:text-fd-cream">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-fd-olive dark:text-fd-olive-pale" />
            <span>
              Cached ships, ports, components, reputation, missions, blueprints, and baselines match
              target patch <code className="font-mono font-bold">{effectiveTargetVersion}</code>.
            </span>
          </div>
        ) : null}

        {/* Full Sync Progress Bar */}
        {fullSyncProgress && (
          <div className="mt-4 space-y-2 rounded-[4px] border border-fd-vermilion/35 bg-fd-vermilion/8 p-4 dark:bg-fd-vermilion/15">
            <div className="flex items-center justify-between text-xs">
              <span className="inline-flex items-center gap-2 font-display font-bold uppercase tracking-[0.04em] text-fd-charcoal dark:text-fd-cream">
                <Loader2 className="h-3.5 w-3.5 animate-spin text-fd-vermilion" />
                Step {fullSyncProgress.stepIndex}/{fullSyncProgress.totalSteps}:{' '}
                {fullSyncProgress.label}
              </span>
              <span className="font-mono font-bold tabular-nums text-fd-vermilion dark:text-fd-cream">
                {fullSyncProgress.percent}%
              </span>
            </div>
            <div className="h-2 overflow-hidden rounded-full bg-slate-200 dark:bg-fd-steel">
              <div
                className="h-full rounded-full bg-fd-vermilion transition-all duration-300"
                style={{ width: `${Math.min(100, Math.max(4, fullSyncProgress.percent))}%` }}
              />
            </div>
            {fullSyncProgress.detail && (
              <div className="font-mono text-[11px] text-fd-khaki-dark dark:text-fd-khaki">
                {fullSyncProgress.detail}
              </div>
            )}
          </div>
        )}

        {/* Live Status Message */}
        {batchStatusMsg && !fullSyncProgress && (
          <div className="mt-4 rounded-[4px] border border-fd-olive/40 border-l-4 border-l-fd-olive bg-fd-olive/10 px-4 py-2.5 text-xs font-medium text-fd-charcoal dark:text-fd-cream">
            {batchStatusMsg}
          </div>
        )}

        {/* Global Push & Maintenance Row */}
        <div className="mt-5 flex flex-col gap-3 border-t border-slate-200 pt-4 sm:flex-row sm:items-center sm:justify-between dark:border-fd-steel">
          <div className="flex flex-1 flex-wrap items-center gap-2">
            <input
              type="text"
              value={patchNotesDraft}
              onChange={(e) => setPatchNotesDraft(e.target.value)}
              placeholder="Optional patch note (e.g. Updated for Alpha 5.0 live)…"
              className="w-full max-w-sm rounded-[4px] border border-slate-200 bg-fd-cream px-3 py-1.5 text-xs text-fd-charcoal focus:border-fd-olive focus:outline-none dark:border-fd-steel dark:bg-fd-charcoal dark:text-fd-cream"
            />
            <button
              type="button"
              disabled={isAnyBusy}
              onClick={() => void handlePushGlobalRefresh()}
              className="inline-flex items-center gap-1.5 rounded-[4px] border border-fd-olive/60 bg-fd-olive/15 px-3.5 py-1.5 font-display text-xs font-bold uppercase tracking-[0.05em] text-fd-olive transition hover:bg-fd-olive hover:text-fd-cream disabled:opacity-50 dark:border-fd-olive-light/50 dark:bg-fd-olive/35 dark:text-fd-cream cursor-pointer"
              title="Increment global cache epoch in Firestore so all users automatically refresh stale data"
            >
              {pushingGlobal ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Radio className="h-3.5 w-3.5" />
              )}
              Push Refresh to All Users
            </button>
          </div>

          <button
            type="button"
            disabled={isAnyBusy}
            onClick={handleClearAllLocalCaches}
            className="inline-flex items-center gap-1.5 rounded-[4px] border border-rose-200 bg-rose-50 px-3 py-1.5 font-display text-xs font-semibold uppercase tracking-[0.05em] text-rose-700 transition hover:bg-rose-100 disabled:opacity-50 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300 dark:hover:bg-rose-500/20 cursor-pointer"
          >
            <Trash2 className="h-3.5 w-3.5" />
            Clear All Local Caches
          </button>
        </div>

        {/* Optional rules notice for public appConfig read */}
        {appConfigRulesNeedDeploy && (
          <div className="mt-3 rounded-[4px] border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
            <strong>Deploy Firestore rules for global user sync:</strong> Local &amp; admin sync is
            working now, and to propagate global cache invalidation to all visitors automatically,
            run <code className="font-mono font-semibold">npm run deploy:firebase:all</code> to
            enable public read access on <code className="font-mono">appConfig/wikiData</code>.
          </div>
        )}
      </div>

      {/* Individual API Dataset Cards */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        {/* 1. Ships Index */}
        <div className="flex flex-col justify-between rounded-[6px] border border-slate-200 bg-fd-cream-card p-5 shadow-xs dark:border-fd-steel dark:bg-fd-carbon">
          <div>
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <div className="flex h-9 w-9 items-center justify-center rounded-[4px] bg-sky-100 text-sky-700 dark:bg-sky-500/15 dark:text-sky-400">
                  <Rocket className="h-4 w-4" />
                </div>
                <div>
                  <h3 className="font-display text-sm font-bold uppercase tracking-[0.04em] text-fd-charcoal dark:text-fd-cream">
                    Ships Index
                  </h3>
                  <p className="text-[11px] text-fd-khaki-dark dark:text-fd-khaki">
                    ASOP OCR, RSI Sync &amp; Search
                  </p>
                </div>
              </div>
              {snapshot.vehicles.gameVersion && (
                <span className="rounded-[2px] bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-slate-600 dark:bg-fd-steel dark:text-fd-khaki">
                  {shortPatchLabel(snapshot.vehicles.gameVersion)}
                </span>
              )}
            </div>

            <div className="mt-4 flex items-baseline justify-between">
              <div className="font-mono text-2xl font-bold tabular-nums text-fd-charcoal dark:text-fd-cream">
                {snapshot.vehicles.count.toLocaleString()}
                <span className="ml-1.5 font-sans text-xs font-normal text-fd-khaki-dark dark:text-fd-khaki">
                  ships cached
                </span>
              </div>
              <span className="font-mono text-[11px] text-fd-khaki-dark dark:text-fd-khaki">
                {formatTimeAgo(snapshot.vehicles.fetchedAt)}
              </span>
            </div>
            <p className="mt-1 text-[11px] text-slate-500 dark:text-fd-khaki">
              Endpoint: <code className="font-mono">/api/vehicles</code> · 7-day TTL
            </p>
          </div>

          <div className="mt-4 flex items-center gap-2 border-t border-slate-200/70 pt-3 dark:border-fd-steel">
            <button
              type="button"
              disabled={isAnyBusy}
              onClick={() => void handleRefreshVehicles()}
              className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-[4px] bg-fd-olive px-3 py-1.5 font-display text-xs font-bold uppercase tracking-[0.05em] text-fd-cream transition hover:bg-fd-olive-soft disabled:opacity-50 cursor-pointer"
            >
              {busyKey === 'vehicles' ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <RefreshCw className="h-3.5 w-3.5" />
              )}
              Refresh Ships
            </button>
            <button
              type="button"
              disabled={isAnyBusy || snapshot.vehicles.count === 0}
              onClick={handleClearVehicles}
              className="rounded-[4px] border border-slate-200 p-1.5 text-slate-500 hover:border-rose-300 hover:text-rose-600 disabled:opacity-40 dark:border-fd-steel dark:text-fd-khaki dark:hover:text-rose-400 cursor-pointer"
              title="Clear Ships Index cache"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {/* 2. Ship Ports & Compatibility Index */}
        <div className="flex flex-col justify-between rounded-[6px] border border-slate-200 bg-fd-cream-card p-5 shadow-xs dark:border-fd-steel dark:bg-fd-carbon">
          <div>
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <div className="flex h-9 w-9 items-center justify-center rounded-[4px] bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-400">
                  <Wrench className="h-4 w-4" />
                </div>
                <div>
                  <h3 className="font-display text-sm font-bold uppercase tracking-[0.04em] text-fd-charcoal dark:text-fd-cream">
                    Ship Ports &amp; Hardpoints
                  </h3>
                  <p className="text-[11px] text-fd-khaki-dark dark:text-fd-khaki">
                    Part Finder Fitment &amp; Stock Ships
                  </p>
                </div>
              </div>
              {snapshot.compatibility.gameVersion && (
                <span className="rounded-[2px] bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-slate-600 dark:bg-fd-steel dark:text-fd-khaki">
                  {shortPatchLabel(snapshot.compatibility.gameVersion)}
                </span>
              )}
            </div>

            <div className="mt-4 flex items-baseline justify-between">
              <div className="font-mono text-2xl font-bold tabular-nums text-fd-charcoal dark:text-fd-cream">
                {snapshot.compatibility.count.toLocaleString()}
                <span className="ml-1.5 font-sans text-xs font-normal text-fd-khaki-dark dark:text-fd-khaki">
                  port maps
                </span>
              </div>
              <span className="font-mono text-[11px] text-fd-khaki-dark dark:text-fd-khaki">
                {formatTimeAgo(snapshot.compatibility.fetchedAt)}
              </span>
            </div>
            <p className="mt-1 text-[11px] text-slate-500 dark:text-fd-khaki">
              Endpoint: <code className="font-mono">/api/vehicles?include=ports</code> · 7-day TTL
            </p>
          </div>

          <div className="mt-4 flex items-center gap-2 border-t border-slate-200/70 pt-3 dark:border-fd-steel">
            <button
              type="button"
              disabled={isAnyBusy}
              onClick={() => void handleRefreshCompat()}
              className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-[4px] bg-fd-olive px-3 py-1.5 font-display text-xs font-bold uppercase tracking-[0.05em] text-fd-cream transition hover:bg-fd-olive-soft disabled:opacity-50 cursor-pointer"
            >
              {busyKey === 'compat' ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <RefreshCw className="h-3.5 w-3.5" />
              )}
              Refresh Ports
            </button>
            <button
              type="button"
              disabled={isAnyBusy || snapshot.compatibility.count === 0}
              onClick={handleClearCompat}
              className="rounded-[4px] border border-slate-200 p-1.5 text-slate-500 hover:border-rose-300 hover:text-rose-600 disabled:opacity-40 dark:border-fd-steel dark:text-fd-khaki dark:hover:text-rose-400 cursor-pointer"
              title="Clear Ship Ports Index cache"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {/* 3. In-Memory Detail & UEX Shop Prices */}
        <div className="flex flex-col justify-between rounded-[6px] border border-slate-200 bg-fd-cream-card p-5 shadow-xs dark:border-fd-steel dark:bg-fd-carbon">
          <div>
            <div className="flex items-center gap-2.5">
              <div className="flex h-9 w-9 items-center justify-center rounded-[4px] bg-violet-100 text-violet-700 dark:bg-violet-500/15 dark:text-violet-400">
                <HardDrive className="h-4 w-4" />
              </div>
              <div>
                <h3 className="font-display text-sm font-bold uppercase tracking-[0.04em] text-fd-charcoal dark:text-fd-cream">
                  Stats &amp; Shop Price Cache
                </h3>
                <p className="text-[11px] text-fd-khaki-dark dark:text-fd-khaki">
                  Upgrade Planner &amp; Part Details (Session)
                </p>
              </div>
            </div>

            <div className="mt-4 flex items-baseline gap-4">
              <div>
                <div className="font-mono text-2xl font-bold tabular-nums text-fd-charcoal dark:text-fd-cream">
                  {snapshot.memoryCaches.upgradeCatalogEntries +
                    snapshot.memoryCaches.partDetailEntries}
                </div>
                <div className="text-[11px] text-fd-khaki-dark dark:text-fd-khaki">
                  {snapshot.memoryCaches.upgradeCatalogEntries} upgrade queries ·{' '}
                  {snapshot.memoryCaches.partDetailEntries} part details
                </div>
              </div>
            </div>
            <p className="mt-1 text-[11px] text-slate-500 dark:text-fd-khaki">
              Flushes cached item stats &amp; UEX aUEC shop prices immediately.
            </p>
          </div>

          <div className="mt-4 flex items-center gap-2 border-t border-slate-200/70 pt-3 dark:border-fd-steel">
            <button
              type="button"
              disabled={isAnyBusy}
              onClick={handleFlushMemoryCaches}
              className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-[4px] border border-slate-200 bg-fd-cream px-3 py-1.5 font-display text-xs font-bold uppercase tracking-[0.05em] text-fd-charcoal transition hover:border-fd-olive disabled:opacity-50 dark:border-fd-steel dark:bg-fd-steel dark:text-fd-cream cursor-pointer"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Flush Stats &amp; Prices Cache
            </button>
          </div>
        </div>
      </div>

      {/* 3b. Progression Data: Reputation, Missions & Crafting Blueprints */}
      <div className="overflow-hidden rounded-[6px] border border-slate-200 bg-fd-cream-card shadow-xs dark:border-fd-steel dark:bg-fd-carbon">
        <div className="flex flex-col gap-3 border-b border-slate-200 p-5 sm:flex-row sm:items-center sm:justify-between dark:border-fd-steel">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[4px] bg-fd-olive/15 text-fd-olive dark:bg-fd-olive/35 dark:text-fd-olive-pale">
              <BookOpen className="h-5 w-5" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="font-display text-base font-bold uppercase tracking-[0.04em] text-fd-charcoal dark:text-fd-cream">
                  Reputation, Missions &amp; Blueprints
                </h3>
                {(snapshot.progression.gameVersion || localManifest?.gameVersion) && (
                  <span className="rounded-[2px] bg-fd-olive/15 px-2 py-0.5 font-mono text-[11px] font-semibold text-fd-olive dark:bg-fd-olive/35 dark:text-fd-cream">
                    {snapshot.progression.gameVersion || localManifest?.gameVersion}
                  </span>
                )}
                {snapshot.progression.extractedAt &&
                  localManifest?.extractedAt &&
                  snapshot.progression.extractedAt !== localManifest.extractedAt && (
                    <span className="rounded-[2px] bg-amber-100 px-2 py-0.5 font-mono text-[11px] font-bold text-amber-800 dark:bg-amber-500/20 dark:text-amber-300">
                      Update Available
                    </span>
                  )}
              </div>
              <p className="mt-0.5 text-xs text-fd-khaki-dark dark:text-fd-khaki">
                Server <code className="font-mono">/data/factions.json</code>,{' '}
                <code className="font-mono">missions.json</code> &amp;{' '}
                <code className="font-mono">blueprints.json</code> extracted from{' '}
                <code className="font-mono">Data.p4k</code>.
                {snapshot.progression.fetchedAt
                  ? ` Last synced ${formatTimeAgo(snapshot.progression.fetchedAt)}.`
                  : localManifest?.extractedAt
                    ? ` Server bundle extracted ${formatTimeAgo(localManifest.extractedAt)}.`
                    : ''}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={isAnyBusy}
              onClick={() => void handleRefreshProgressionData()}
              className="inline-flex items-center gap-1.5 rounded-[4px] bg-fd-olive px-3.5 py-2 font-display text-xs font-bold uppercase tracking-[0.05em] text-fd-cream transition hover:bg-fd-olive-soft disabled:opacity-50 cursor-pointer"
            >
              {busyKey === 'progression' ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <RefreshCw className="h-3.5 w-3.5" />
              )}
              Refresh Progression Data
            </button>
            <button
              type="button"
              disabled={
                isAnyBusy ||
                (snapshot.progression.blueprintsCount === 0 &&
                  snapshot.progression.factionsCount === 0)
              }
              onClick={handleClearProgressionCache}
              className="inline-flex items-center gap-1.5 rounded-[4px] border border-slate-200 px-3 py-2 font-display text-xs font-semibold uppercase tracking-[0.05em] text-slate-600 hover:border-rose-300 hover:text-rose-600 disabled:opacity-40 dark:border-fd-steel dark:text-fd-khaki dark:hover:text-rose-400 cursor-pointer"
              title="Clear local catalog cache only (never touches user ranks or owned blueprints)"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Clear Catalog
            </button>
          </div>
        </div>

        <div className="space-y-4 p-5">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="rounded-[4px] border border-slate-200 bg-fd-cream/80 p-3.5 dark:border-fd-steel dark:bg-fd-charcoal/70">
              <div className="flex items-center justify-between">
                <span className="font-display text-[11px] font-bold uppercase tracking-[0.05em] text-fd-khaki-dark dark:text-fd-khaki">
                  Factions &amp; Reputation
                </span>
                <Award className="h-4 w-4 text-fd-olive dark:text-fd-olive-pale" />
              </div>
              <div className="mt-2 font-mono text-2xl font-bold tabular-nums text-fd-charcoal dark:text-fd-cream">
                {(
                  snapshot.progression.factionsCount ||
                  localManifest?.counts?.factions ||
                  0
                ).toLocaleString()}
              </div>
              <div className="mt-0.5 font-mono text-[11px] text-fd-khaki-dark dark:text-fd-khaki">
                {localManifest?.counts?.factions != null
                  ? `Server bundle: ${localManifest.counts.factions} factions`
                  : 'factions.json'}
              </div>
            </div>

            <div className="rounded-[4px] border border-slate-200 bg-fd-cream/80 p-3.5 dark:border-fd-steel dark:bg-fd-charcoal/70">
              <div className="flex items-center justify-between">
                <span className="font-display text-[11px] font-bold uppercase tracking-[0.05em] text-fd-khaki-dark dark:text-fd-khaki">
                  Missions &amp; Contracts
                </span>
                <Briefcase className="h-4 w-4 text-sky-600 dark:text-sky-400" />
              </div>
              <div className="mt-2 font-mono text-2xl font-bold tabular-nums text-fd-charcoal dark:text-fd-cream">
                {(
                  snapshot.progression.missionsCount ||
                  localManifest?.counts?.missions ||
                  0
                ).toLocaleString()}
              </div>
              <div className="mt-0.5 font-mono text-[11px] text-fd-khaki-dark dark:text-fd-khaki">
                {localManifest?.counts?.missions != null
                  ? `Server bundle: ${localManifest.counts.missions.toLocaleString()} missions`
                  : 'missions.json'}
              </div>
            </div>

            <div className="rounded-[4px] border border-slate-200 bg-fd-cream/80 p-3.5 dark:border-fd-steel dark:bg-fd-charcoal/70">
              <div className="flex items-center justify-between">
                <span className="font-display text-[11px] font-bold uppercase tracking-[0.05em] text-fd-khaki-dark dark:text-fd-khaki">
                  Crafting Blueprints
                </span>
                <BookOpen className="h-4 w-4 text-fd-vermilion" />
              </div>
              <div className="mt-2 font-mono text-2xl font-bold tabular-nums text-fd-charcoal dark:text-fd-cream">
                {(
                  snapshot.progression.blueprintsCount ||
                  localManifest?.counts?.blueprints ||
                  0
                ).toLocaleString()}
              </div>
              <div className="mt-0.5 font-mono text-[11px] text-fd-khaki-dark dark:text-fd-khaki">
                {(
                  snapshot.progression.blueprintsWithMissions ||
                  localManifest?.counts?.blueprintsWithMissions ||
                  0
                ).toLocaleString()}{' '}
                mission-linked drops
              </div>
            </div>
          </div>

          <div className="flex items-start gap-2.5 rounded-[4px] border border-fd-olive/35 bg-fd-olive/8 px-3.5 py-2.5 text-xs text-slate-700 dark:border-fd-olive-light/35 dark:bg-fd-olive/20 dark:text-fd-cream/90">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-fd-olive dark:text-fd-olive-pale" />
            <span>
              <strong>Additive &amp; User-Safe:</strong> User progress (reputation ranks, owned
              blueprints, and hunting watchlists) is stored separately by stable Star Citizen record
              IDs in each user’s account. Refreshing or deploying a new LIVE patch only adds new
              blueprints, factions, and missions to the catalog and never overwrites anyone’s
              progress.
            </span>
          </div>
        </div>
      </div>

      {/* 3c. Mining & Resource Guide (Data.p4k Spawn Probabilities & Signatures) */}
      <div className="overflow-hidden rounded-[6px] border border-slate-200 bg-fd-cream-card shadow-xs dark:border-fd-steel dark:bg-fd-carbon">
        <div className="flex flex-col gap-3 border-b border-slate-200 p-5 sm:flex-row sm:items-center sm:justify-between dark:border-fd-steel">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[4px] bg-fd-vermilion/12 text-fd-vermilion dark:bg-fd-vermilion/25">
              <Pickaxe className="h-5 w-5" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="font-display text-base font-bold uppercase tracking-[0.04em] text-fd-charcoal dark:text-fd-cream">
                  Mining &amp; Resource Guide
                </h3>
                {(snapshot.mining.gameVersion || localManifest?.gameVersion) && (
                  <span className="rounded-[2px] bg-fd-olive/15 px-2 py-0.5 font-mono text-[11px] font-semibold text-fd-olive dark:bg-fd-olive/35 dark:text-fd-cream">
                    {snapshot.mining.gameVersion || localManifest?.gameVersion}
                  </span>
                )}
                {snapshot.mining.extractedAt &&
                  localManifest?.extractedAt &&
                  snapshot.mining.extractedAt !== localManifest.extractedAt && (
                    <span className="rounded-[2px] bg-amber-100 px-2 py-0.5 font-mono text-[11px] font-bold text-amber-800 dark:bg-amber-500/20 dark:text-amber-300">
                      Update Available
                    </span>
                  )}
              </div>
              <p className="mt-0.5 text-xs text-fd-khaki-dark dark:text-fd-khaki">
                Server <code className="font-mono">/data/mining.json</code> — spawn probabilities,
                RS signatures, clusters, rock compositions, quality bands &amp; QT landmarks
                extracted from <code className="font-mono">Data.p4k</code>.
                {snapshot.mining.fetchedAt
                  ? ` Last synced ${formatTimeAgo(snapshot.mining.fetchedAt)}.`
                  : localManifest?.extractedAt
                    ? ` Server bundle extracted ${formatTimeAgo(localManifest.extractedAt)}.`
                    : ''}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={isAnyBusy}
              onClick={() => void handleRefreshMiningData()}
              className="inline-flex items-center gap-1.5 rounded-[4px] bg-fd-olive px-3.5 py-2 font-display text-xs font-bold uppercase tracking-[0.05em] text-fd-cream transition hover:bg-fd-olive-soft disabled:opacity-50 cursor-pointer"
            >
              {busyKey === 'mining' ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <RefreshCw className="h-3.5 w-3.5" />
              )}
              Refresh Mining Data
            </button>
            <button
              type="button"
              disabled={isAnyBusy || snapshot.mining.locationsCount === 0}
              onClick={handleClearMiningCache}
              className="inline-flex items-center gap-1.5 rounded-[4px] border border-slate-200 px-3 py-2 font-display text-xs font-semibold uppercase tracking-[0.05em] text-slate-600 hover:border-rose-300 hover:text-rose-600 disabled:opacity-40 dark:border-fd-steel dark:text-fd-khaki dark:hover:text-rose-400 cursor-pointer"
              title="Clear local Mining & Resource Guide cache"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Clear Cache
            </button>
          </div>
        </div>

        <div className="p-5">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="rounded-[4px] border border-slate-200 bg-fd-cream/80 p-3.5 dark:border-fd-steel dark:bg-fd-charcoal/70">
              <div className="flex items-center justify-between">
                <span className="font-display text-[11px] font-bold uppercase tracking-[0.05em] text-fd-khaki-dark dark:text-fd-khaki">
                  Mining Locations &amp; Sites
                </span>
                <MapPin className="h-4 w-4 text-fd-vermilion" />
              </div>
              <div className="mt-2 font-mono text-2xl font-bold tabular-nums text-fd-charcoal dark:text-fd-cream">
                {(
                  snapshot.mining.locationsCount ||
                  localManifest?.counts?.miningLocations ||
                  0
                ).toLocaleString()}
              </div>
              <div className="mt-0.5 font-mono text-[11px] text-fd-khaki-dark dark:text-fd-khaki">
                Planets, moons, belts, Lagrange clusters, Breaker Stations &amp; caves
              </div>
            </div>

            <div className="rounded-[4px] border border-slate-200 bg-fd-cream/80 p-3.5 dark:border-fd-steel dark:bg-fd-charcoal/70">
              <div className="flex items-center justify-between">
                <span className="font-display text-[11px] font-bold uppercase tracking-[0.05em] text-fd-khaki-dark dark:text-fd-khaki">
                  Resources &amp; Materials
                </span>
                <Pickaxe className="h-4 w-4 text-amber-600 dark:text-amber-400" />
              </div>
              <div className="mt-2 font-mono text-2xl font-bold tabular-nums text-fd-charcoal dark:text-fd-cream">
                {(
                  snapshot.mining.materialsCount ||
                  localManifest?.counts?.miningMaterials ||
                  0
                ).toLocaleString()}
              </div>
              <div className="mt-0.5 font-mono text-[11px] text-fd-khaki-dark dark:text-fd-khaki">
                Ship ores, ROC/FPS gems, plants &amp; salvage targets
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* 4. Components Catalog (All 14 Categories — Granular Per-Category Refresh) */}
      <div className="overflow-hidden rounded-[6px] border border-slate-200 bg-fd-cream-card shadow-xs dark:border-fd-steel dark:bg-fd-carbon">
        <div className="flex flex-col gap-3 border-b border-slate-200 p-5 sm:flex-row sm:items-center sm:justify-between dark:border-fd-steel">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[4px] bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-400">
              <Cpu className="h-5 w-5" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="font-display text-base font-bold uppercase tracking-[0.04em] text-fd-charcoal dark:text-fd-cream">
                  Components Catalog
                </h3>
                <span className="rounded-[2px] bg-slate-100 px-2 py-0.5 font-mono text-[11px] font-bold text-slate-700 dark:bg-fd-steel dark:text-fd-cream">
                  {snapshot.components.totalItems.toLocaleString()} items ·{' '}
                  {snapshot.components.categoriesLoaded}/{snapshot.components.totalCategories}{' '}
                  categories
                </span>
                {snapshot.components.gameVersion && (
                  <span className="rounded-[2px] bg-fd-olive/15 px-2 py-0.5 font-mono text-[11px] font-semibold text-fd-olive dark:bg-fd-olive/35 dark:text-fd-cream">
                    {snapshot.components.gameVersion}
                  </span>
                )}
              </div>
              <p className="mt-0.5 text-xs text-fd-khaki-dark dark:text-fd-khaki">
                Powers OCR normalization, Grade/Class badges, and Part Finder search. Update all or
                refresh any individual component type below.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={isAnyBusy}
              onClick={() => void handleRefreshAllComponents()}
              className="inline-flex items-center gap-1.5 rounded-[4px] bg-fd-olive px-3.5 py-2 font-display text-xs font-bold uppercase tracking-[0.05em] text-fd-cream transition hover:bg-fd-olive-soft disabled:opacity-50 cursor-pointer"
            >
              {busyKey === 'components-all' ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <RefreshCw className="h-3.5 w-3.5" />
              )}
              Refresh All 14
            </button>
            <button
              type="button"
              disabled={isAnyBusy || snapshot.components.totalItems === 0}
              onClick={handleClearAllComponents}
              className="inline-flex items-center gap-1.5 rounded-[4px] border border-slate-200 px-3 py-2 font-display text-xs font-semibold uppercase tracking-[0.05em] text-slate-600 hover:border-rose-300 hover:text-rose-600 disabled:opacity-40 dark:border-fd-steel dark:text-fd-khaki dark:hover:text-rose-400 cursor-pointer"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Clear
            </button>
            <button
              type="button"
              onClick={() => setComponentsExpanded((v) => !v)}
              className="inline-flex items-center gap-1 rounded-[4px] border border-slate-200 bg-fd-cream px-2.5 py-2 text-xs font-semibold text-fd-charcoal dark:border-fd-steel dark:bg-fd-steel dark:text-fd-cream cursor-pointer"
            >
              {componentsExpanded ? (
                <>
                  Hide <ChevronUp className="h-3.5 w-3.5" />
                </>
              ) : (
                <>
                  Categories <ChevronDown className="h-3.5 w-3.5" />
                </>
              )}
            </button>
          </div>
        </div>

        {componentsExpanded && (
          <div className="grid grid-cols-1 gap-2.5 p-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {snapshot.components.categories.map((cat) => {
              const isOutdated =
                Boolean(effectiveTargetVersion) &&
                Boolean(cat.gameVersion) &&
                cat.gameVersion !== effectiveTargetVersion;
              const isRefreshingThis = busyKey === `cat:${cat.category}`;
              return (
                <div
                  key={cat.category}
                  className={`flex items-center justify-between gap-2 rounded-[4px] border px-3.5 py-2.5 ${
                    isOutdated
                      ? 'border-amber-300 bg-amber-50/50 dark:border-amber-500/40 dark:bg-amber-500/10'
                      : 'border-slate-200 bg-fd-cream/80 dark:border-fd-steel dark:bg-fd-charcoal/70'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="truncate font-display text-xs font-bold uppercase tracking-[0.03em] text-fd-charcoal dark:text-fd-cream">
                      {cat.category}
                    </div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-1.5 font-mono text-[11px] text-fd-khaki-dark dark:text-fd-khaki">
                      <span className="font-semibold tabular-nums text-fd-charcoal dark:text-fd-cream">
                        {cat.count}
                      </span>
                      <span>·</span>
                      <span>{formatTimeAgo(cat.fetchedAt)}</span>
                    </div>
                    {cat.gameVersion && (
                      <div
                        className={`mt-0.5 truncate font-mono text-[10px] ${
                          isOutdated
                            ? 'font-semibold text-amber-700 dark:text-amber-300'
                            : 'text-fd-khaki-dark dark:text-fd-khaki'
                        }`}
                      >
                        {cat.gameVersion}
                      </div>
                    )}
                  </div>
                  <button
                    type="button"
                    disabled={isAnyBusy}
                    onClick={() => void handleRefreshSingleCategory(cat.category)}
                    className="shrink-0 rounded-[4px] border border-slate-200 bg-fd-cream-card p-2 text-fd-charcoal transition hover:border-fd-olive hover:text-fd-olive disabled:opacity-40 dark:border-fd-steel dark:bg-fd-steel dark:text-fd-cream dark:hover:border-fd-olive-light cursor-pointer"
                    title={`Refresh ${cat.category} from Star Citizen Wiki`}
                  >
                    {isRefreshingThis ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin text-fd-vermilion" />
                    ) : (
                      <RefreshCw className="h-3.5 w-3.5" />
                    )}
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* 5. Cached Ship Stock Baselines */}
      <div className="overflow-hidden rounded-[6px] border border-slate-200 bg-fd-cream-card shadow-xs dark:border-fd-steel dark:bg-fd-carbon">
        <div className="flex flex-col gap-3 border-b border-slate-200 p-5 sm:flex-row sm:items-center sm:justify-between dark:border-fd-steel">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[4px] bg-fd-vermilion/15 text-fd-vermilion">
              <Layers className="h-5 w-5" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="font-display text-base font-bold uppercase tracking-[0.04em] text-fd-charcoal dark:text-fd-cream">
                  Ship Stock Baselines
                </h3>
                <span className="rounded-[2px] bg-slate-100 px-2 py-0.5 font-mono text-[11px] font-bold text-slate-700 dark:bg-fd-steel dark:text-fd-cream">
                  {snapshot.stockBaselines.count} cached
                </span>
                {staleBaselineCount > 0 && (
                  <span className="rounded-[2px] bg-amber-100 px-2 py-0.5 font-mono text-[11px] font-bold text-amber-800 dark:bg-amber-500/20 dark:text-amber-300">
                    {staleBaselineCount} outdated / pre-tag
                  </span>
                )}
              </div>
              <p className="mt-0.5 text-xs text-fd-khaki-dark dark:text-fd-khaki">
                Stock factory loadouts used to diff Stock vs Upgraded components on every ship.
                Refresh after balance patches change default ship equipment.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={isAnyBusy}
              onClick={() => void handleRefreshAllBaselines(true)}
              className="inline-flex items-center gap-1.5 rounded-[4px] bg-fd-olive px-3.5 py-2 font-display text-xs font-bold uppercase tracking-[0.05em] text-fd-cream transition hover:bg-fd-olive-soft disabled:opacity-50 cursor-pointer"
            >
              {busyKey === 'baselines-all' ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <RefreshCw className="h-3.5 w-3.5" />
              )}
              Refresh All ({snapshot.stockBaselines.count}
              {missingFleetBaselineCount > 0 ? ` + ${missingFleetBaselineCount} fleet` : ''})
            </button>
            {missingFleetBaselineCount > 0 && (
              <button
                type="button"
                disabled={isAnyBusy}
                onClick={() => void handleRefreshAllBaselines(true)}
                className="inline-flex items-center gap-1.5 rounded-[4px] border border-fd-olive/50 bg-fd-olive/12 px-3 py-2 font-display text-xs font-semibold uppercase tracking-[0.05em] text-fd-olive transition hover:bg-fd-olive hover:text-fd-cream disabled:opacity-50 dark:border-fd-olive-light/50 dark:bg-fd-olive/30 dark:text-fd-cream cursor-pointer"
              >
                <Package className="h-3.5 w-3.5" />
                + {missingFleetBaselineCount} Missing Fleet
              </button>
            )}
            {staleBaselineCount > 0 && (
              <button
                type="button"
                disabled={isAnyBusy}
                onClick={handlePruneOutdatedBaselines}
                className="inline-flex items-center gap-1.5 rounded-[4px] border border-amber-300 bg-amber-50 px-3 py-2 font-display text-xs font-semibold uppercase tracking-[0.05em] text-amber-800 transition hover:bg-amber-100 disabled:opacity-50 dark:border-amber-500/40 dark:bg-amber-500/15 dark:text-amber-300 dark:hover:bg-amber-500/25 cursor-pointer"
                title="Remove cached baselines that do not match the current target patch"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Prune Outdated ({staleBaselineCount})
              </button>
            )}
            <button
              type="button"
              onClick={() => setBaselinesExpanded((v) => !v)}
              className="inline-flex items-center gap-1 rounded-[4px] border border-slate-200 bg-fd-cream px-2.5 py-2 text-xs font-semibold text-fd-charcoal dark:border-fd-steel dark:bg-fd-steel dark:text-fd-cream cursor-pointer"
            >
              {baselinesExpanded ? (
                <>
                  Hide <ChevronUp className="h-3.5 w-3.5" />
                </>
              ) : (
                <>
                  Inspect ({snapshot.stockBaselines.count}) <ChevronDown className="h-3.5 w-3.5" />
                </>
              )}
            </button>
          </div>
        </div>

        {baselinesExpanded && (
          <div className="space-y-3 p-5">
            {Object.keys(stockCache).length > 5 && (
              <div className="relative max-w-sm">
                <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-fd-khaki" />
                <input
                  type="text"
                  value={baselineSearch}
                  onChange={(e) => setBaselineSearch(e.target.value)}
                  placeholder="Filter cached ships…"
                  className="w-full rounded-[4px] border border-slate-200 bg-fd-cream py-1.5 pr-3 pl-9 text-xs text-fd-charcoal focus:border-fd-olive focus:outline-none dark:border-fd-steel dark:bg-fd-charcoal dark:text-fd-cream"
                />
              </div>
            )}

            {cachedBaselinesList.length === 0 ? (
              <div className="rounded-[4px] border border-dashed border-slate-200 py-6 text-center text-xs text-fd-khaki dark:border-fd-steel">
                No cached ship stock baselines match your filter.
              </div>
            ) : (
              <div className="divide-y divide-slate-200/70 rounded-[4px] border border-slate-200 dark:divide-fd-steel dark:border-fd-steel">
                {cachedBaselinesList.map((profile) => {
                  const isOutdated =
                    Boolean(effectiveTargetVersion) &&
                    (!profile.gameVersion || profile.gameVersion !== effectiveTargetVersion);
                  const isRefreshingThis = busyKey === `stock:${profile.uuid}`;
                  return (
                    <div
                      key={profile.uuid}
                      className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-display font-bold uppercase tracking-[0.03em] text-fd-charcoal dark:text-fd-cream">
                            {profile.name}
                          </span>
                          <span
                            className={`rounded-[2px] px-1.5 py-0.5 font-mono text-[10px] font-semibold ${
                              isOutdated
                                ? 'bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-300'
                                : 'bg-fd-olive/15 text-fd-olive dark:bg-fd-olive/35 dark:text-fd-cream'
                            }`}
                          >
                            {profile.gameVersion || 'Pre-versioned cache'}
                          </span>
                        </div>
                        <div className="mt-0.5 font-mono text-[11px] text-fd-khaki-dark dark:text-fd-khaki">
                          {profile.manufacturer} · {profile.stockComponents.length} stock items ·
                          Updated {formatTimeAgo(profile.fetchedAt)}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={isAnyBusy}
                          onClick={() => void handleRefreshSingleBaseline(profile)}
                          className="inline-flex items-center gap-1.5 rounded-[4px] border border-slate-200 bg-fd-cream px-2.5 py-1.5 font-display text-[11px] font-semibold uppercase tracking-[0.04em] text-fd-charcoal hover:border-fd-olive disabled:opacity-40 dark:border-fd-steel dark:bg-fd-steel dark:text-fd-cream cursor-pointer"
                        >
                          {isRefreshingThis ? (
                            <Loader2 className="h-3 w-3 animate-spin text-fd-vermilion" />
                          ) : (
                            <RefreshCw className="h-3 w-3" />
                          )}
                          Refresh
                        </button>
                        <button
                          type="button"
                          disabled={isAnyBusy}
                          onClick={() => handleRemoveSingleBaseline(profile)}
                          className="inline-flex items-center justify-center rounded-[4px] border border-rose-200 bg-rose-50 p-1.5 text-rose-700 hover:bg-rose-100 disabled:opacity-40 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300 dark:hover:bg-rose-500/20 cursor-pointer"
                          title={`Remove ${profile.name} from cached baselines`}
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>

      {/* 6. Available Star Citizen Wiki Game Versions Reference */}
      <div className="overflow-hidden rounded-[6px] border border-slate-200 bg-fd-cream-card shadow-xs dark:border-fd-steel dark:bg-fd-carbon">
        <button
          type="button"
          onClick={() => setVersionsListExpanded((v) => !v)}
          className="flex w-full items-center justify-between px-5 py-4 text-left hover:bg-fd-cream-subtle/50 dark:hover:bg-fd-steel/35 cursor-pointer"
        >
          <div>
            <h3 className="font-display text-sm font-bold uppercase tracking-[0.04em] text-fd-charcoal dark:text-fd-cream">
              Available Game Versions on Star Citizen Wiki ({versions.length})
            </h3>
            <p className="text-xs text-fd-khaki-dark dark:text-fd-khaki">
              Inspect every patch build currently indexed by api.star-citizen.wiki.
            </p>
          </div>
          {versionsListExpanded ? (
            <ChevronUp className="h-4 w-4 text-fd-khaki" />
          ) : (
            <ChevronDown className="h-4 w-4 text-fd-khaki" />
          )}
        </button>

        {versionsListExpanded && (
          <div className="border-t border-slate-200 dark:border-fd-steel">
            {versions.length === 0 ? (
              <div className="px-5 py-6 text-center text-xs text-fd-khaki">
                {checkingVersions
                  ? 'Fetching available game versions…'
                  : 'No game versions returned by api.star-citizen.wiki.'}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 bg-fd-cream/80 font-display text-[11px] uppercase tracking-[0.05em] text-fd-khaki-dark dark:border-fd-steel dark:bg-fd-charcoal/70 dark:text-fd-khaki">
                      <th className="px-5 py-2.5">Version Code</th>
                      <th className="px-4 py-2.5">Channel</th>
                      <th className="px-4 py-2.5">Released</th>
                      <th className="px-5 py-2.5 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200/60 dark:divide-fd-steel">
                    {versions.map((v) => {
                      const isPinned = apiConfig.pinnedVersion === v.code;
                      return (
                        <tr key={v.code}>
                          <td className="px-5 py-2.5 font-mono font-semibold text-fd-charcoal dark:text-fd-cream">
                            <span>{v.code}</span>
                            {v.isDefault && (
                              <span className="ml-2 rounded-[2px] bg-fd-olive/15 px-1.5 py-0.5 text-[10px] font-bold uppercase text-fd-olive dark:bg-fd-olive/40 dark:text-fd-cream">
                                API Default
                              </span>
                            )}
                            {isPinned && (
                              <span className="ml-2 rounded-[2px] bg-fd-vermilion/15 px-1.5 py-0.5 text-[10px] font-bold uppercase text-fd-vermilion dark:text-fd-cream">
                                Pinned
                              </span>
                            )}
                          </td>
                          <td className="px-4 py-2.5 font-mono uppercase text-fd-khaki-dark dark:text-fd-khaki">
                            {v.channel}
                          </td>
                          <td className="px-4 py-2.5 font-mono text-fd-khaki-dark dark:text-fd-khaki">
                            {formatReleaseDate(v.releasedAt)}
                          </td>
                          <td className="px-5 py-2.5 text-right">
                            {isPinned ? (
                              <button
                                type="button"
                                disabled={isAnyBusy}
                                onClick={() => void handleSelectTargetVersion(null)}
                                className="rounded-[4px] border border-slate-200 px-2.5 py-1 font-display text-[11px] font-semibold uppercase text-slate-600 hover:border-fd-olive dark:border-fd-steel dark:text-fd-khaki cursor-pointer"
                              >
                                Reset to Auto
                              </button>
                            ) : (
                              <button
                                type="button"
                                disabled={isAnyBusy}
                                onClick={() => void handleSelectTargetVersion(v.code)}
                                className="rounded-[4px] border border-fd-olive/40 bg-fd-olive/10 px-2.5 py-1 font-display text-[11px] font-semibold uppercase text-fd-olive hover:bg-fd-olive hover:text-fd-cream dark:border-fd-olive-light/40 dark:bg-fd-olive/30 dark:text-fd-cream cursor-pointer"
                              >
                                Pin Version
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
