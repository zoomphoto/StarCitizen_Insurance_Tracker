import { doc, getDoc, setDoc } from 'firebase/firestore';
import type { GlobalApiSyncConfig, WikiGameVersion } from '../types';
import { getFirebaseServices } from './firebase';

const API_BASE = 'https://api.star-citizen.wiki/api';
const LOCAL_CONFIG_STORAGE_KEY = 'hangar_ledger_api_sync_config_v1';
const LOCAL_APPLIED_EPOCH_KEY = 'hangar_ledger_api_applied_epoch_v1';

const DEFAULT_CONFIG: GlobalApiSyncConfig = {
  pinnedVersion: null,
  cacheEpoch: 1,
};

let memoryConfig: GlobalApiSyncConfig | null = null;
const configListeners = new Set<(config: GlobalApiSyncConfig) => void>();

export function subscribeToApiSyncConfig(
  listener: (config: GlobalApiSyncConfig) => void,
): () => void {
  configListeners.add(listener);
  return () => {
    configListeners.delete(listener);
  };
}

function notifyConfigListeners(config: GlobalApiSyncConfig): void {
  for (const listener of configListeners) {
    try {
      listener(config);
    } catch {
      // Ignore subscriber errors
    }
  }
}

function normalizeConfig(raw: Partial<GlobalApiSyncConfig> | null | undefined): GlobalApiSyncConfig {
  const pinned =
    typeof raw?.pinnedVersion === 'string' && raw.pinnedVersion.trim().length > 0
      ? raw.pinnedVersion.trim()
      : null;
  const cacheEpoch =
    typeof raw?.cacheEpoch === 'number' && Number.isFinite(raw.cacheEpoch) && raw.cacheEpoch >= 1
      ? Math.floor(raw.cacheEpoch)
      : 1;
  return {
    pinnedVersion: pinned,
    cacheEpoch,
    detectedApiVersion:
      typeof raw?.detectedApiVersion === 'string' && raw.detectedApiVersion.trim()
        ? raw.detectedApiVersion.trim()
        : undefined,
    syncedManifestExtractedAt:
      typeof raw?.syncedManifestExtractedAt === 'string' && raw.syncedManifestExtractedAt.trim()
        ? raw.syncedManifestExtractedAt.trim()
        : undefined,
    lastSyncedAt: typeof raw?.lastSyncedAt === 'string' ? raw.lastSyncedAt : undefined,
    lastSyncedBy: typeof raw?.lastSyncedBy === 'string' ? raw.lastSyncedBy : undefined,
    notes: typeof raw?.notes === 'string' && raw.notes.trim() ? raw.notes.trim() : undefined,
  };
}

export function getLocalApiSyncConfig(): GlobalApiSyncConfig {
  if (memoryConfig) return memoryConfig;
  try {
    const raw = localStorage.getItem(LOCAL_CONFIG_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<GlobalApiSyncConfig>;
      memoryConfig = normalizeConfig(parsed);
      return memoryConfig;
    }
  } catch {
    // Ignore malformed config
  }
  memoryConfig = { ...DEFAULT_CONFIG };
  return memoryConfig;
}

export function setLocalApiSyncConfig(
  config: Partial<GlobalApiSyncConfig>,
): GlobalApiSyncConfig {
  const normalized = normalizeConfig(config);
  memoryConfig = normalized;
  try {
    localStorage.setItem(LOCAL_CONFIG_STORAGE_KEY, JSON.stringify(normalized));
  } catch {
    // Ignore storage quota errors
  }
  notifyConfigListeners(normalized);
  return normalized;
}

export function getAppliedCacheEpoch(): number {
  try {
    const raw = localStorage.getItem(LOCAL_APPLIED_EPOCH_KEY);
    const num = raw ? Number(raw) : NaN;
    if (Number.isFinite(num) && num >= 1) return Math.floor(num);
  } catch {
    // ignore
  }
  return 0;
}

export function setAppliedCacheEpoch(epoch: number): void {
  try {
    localStorage.setItem(LOCAL_APPLIED_EPOCH_KEY, String(Math.max(1, Math.floor(epoch))));
  } catch {
    // ignore
  }
}

/**
 * Returns the currently active pinned Star Citizen Wiki API game version code,
 * or undefined when set to Auto (always use API default live version).
 */
export function getActiveWikiVersion(): string | undefined {
  return getLocalApiSyncConfig().pinnedVersion ?? undefined;
}

/**
 * Appends `version=<code>` to URLSearchParams when a specific patch version is pinned.
 */
export function applyWikiVersionToParams(params: URLSearchParams, overrideVersion?: string | null): void {
  const version = overrideVersion === undefined ? getActiveWikiVersion() : overrideVersion || undefined;
  if (version) {
    params.set('version', version);
  }
}

/**
 * Appends `&version=<code>` (or `?version=<code>`) to a Wiki API URL when a specific version is pinned.
 */
export function applyWikiVersionToUrl(url: string, overrideVersion?: string | null): string {
  const version = overrideVersion === undefined ? getActiveWikiVersion() : overrideVersion || undefined;
  if (!version) return url;
  const sep = url.includes('?') ? '&' : '?';
  return `${url}${sep}version=${encodeURIComponent(version)}`;
}

interface RawGameVersion {
  code?: string;
  channel?: string;
  released_at?: string;
  is_default?: boolean;
}

/**
 * Queries live Star Citizen game versions currently available on api.star-citizen.wiki.
 */
export async function fetchWikiGameVersions(): Promise<WikiGameVersion[]> {
  const res = await fetch(`${API_BASE}/game-versions?limit=30`, {
    cache: 'no-store',
  });
  if (!res.ok) {
    throw new Error(`Wiki game-versions API error (${res.status})`);
  }
  const json = await res.json();
  const rows: RawGameVersion[] = Array.isArray(json?.data) ? json.data : [];
  return rows
    .filter((r): r is RawGameVersion & { code: string } => typeof r?.code === 'string' && r.code.trim().length > 0)
    .map((r) => ({
      code: r.code.trim(),
      channel: (r.channel || 'live').trim(),
      releasedAt: typeof r.released_at === 'string' ? r.released_at : undefined,
      isDefault: Boolean(r.is_default),
    }));
}

export interface RemoteApiConfigResult {
  config: GlobalApiSyncConfig;
  source: 'appConfig' | 'admin' | 'local';
  appConfigRulesNeedDeploy: boolean;
}

/**
 * Reads the global API sync configuration from Firestore (`appConfig/wikiData`).
 * Falls back to `admin/wikiData` (for admins before deploying updated Firestore rules)
 * and finally local storage.
 */
export async function fetchGlobalApiSyncConfig(allowAdminFallback = false): Promise<RemoteApiConfigResult> {
  const local = getLocalApiSyncConfig();
  const services = getFirebaseServices();
  if (!services) {
    return { config: local, source: 'local', appConfigRulesNeedDeploy: false };
  }

  try {
    const snap = await getDoc(doc(services.db, 'appConfig', 'wikiData'));
    if (snap.exists()) {
      const normalized = setLocalApiSyncConfig(snap.data() as Partial<GlobalApiSyncConfig>);
      return { config: normalized, source: 'appConfig', appConfigRulesNeedDeploy: false };
    }
    return { config: local, source: 'appConfig', appConfigRulesNeedDeploy: false };
  } catch (err) {
    const code =
      typeof err === 'object' && err !== null && 'code' in err
        ? String((err as { code?: unknown }).code)
        : '';
    const isPerm = code.includes('permission');

    if (allowAdminFallback) {
      try {
        const adminSnap = await getDoc(doc(services.db, 'admin', 'wikiData'));
        if (adminSnap.exists()) {
          const normalized = setLocalApiSyncConfig(adminSnap.data() as Partial<GlobalApiSyncConfig>);
          return { config: normalized, source: 'admin', appConfigRulesNeedDeploy: isPerm };
        }
      } catch {
        // Ignore fallback failure
      }
    }

    return { config: local, source: 'local', appConfigRulesNeedDeploy: isPerm };
  }
}

export interface SaveGlobalApiConfigResult {
  config: GlobalApiSyncConfig;
  savedTo: 'appConfig' | 'admin' | 'local';
  appConfigRulesNeedDeploy: boolean;
}

/**
 * Persists global API sync configuration (pinned patch version + cache invalidation epoch)
 * so all users automatically refresh stale API caches on their next visit.
 */
export async function saveGlobalApiSyncConfig(
  next: GlobalApiSyncConfig,
): Promise<SaveGlobalApiConfigResult> {
  const normalized = setLocalApiSyncConfig(next);
  setAppliedCacheEpoch(normalized.cacheEpoch);

  const services = getFirebaseServices();
  if (!services) {
    return { config: normalized, savedTo: 'local', appConfigRulesNeedDeploy: false };
  }

  const payload: Record<string, unknown> = {
    pinnedVersion: normalized.pinnedVersion,
    cacheEpoch: normalized.cacheEpoch,
    detectedApiVersion: normalized.detectedApiVersion ?? null,
    syncedManifestExtractedAt: normalized.syncedManifestExtractedAt ?? null,
    lastSyncedAt: normalized.lastSyncedAt ?? new Date().toISOString(),
    lastSyncedBy: normalized.lastSyncedBy ?? null,
    notes: normalized.notes ?? null,
  };

  try {
    await setDoc(doc(services.db, 'appConfig', 'wikiData'), payload, { merge: true });
    return { config: normalized, savedTo: 'appConfig', appConfigRulesNeedDeploy: false };
  } catch (err) {
    const code =
      typeof err === 'object' && err !== null && 'code' in err
        ? String((err as { code?: unknown }).code)
        : '';
    const isPerm = code.includes('permission');
    if (isPerm) {
      try {
        await setDoc(doc(services.db, 'admin', 'wikiData'), payload, { merge: true });
        return { config: normalized, savedTo: 'admin', appConfigRulesNeedDeploy: true };
      } catch {
        // Fall through to local only
      }
    }
    return { config: normalized, savedTo: 'local', appConfigRulesNeedDeploy: isPerm };
  }
}
