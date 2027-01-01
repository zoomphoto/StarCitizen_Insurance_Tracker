import type { User } from 'firebase/auth';
import {
  AlertCircle,
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Award,
  Ban,
  Camera,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Database,
  Download,
  ExternalLink,
  Eye,
  Layers,
  Loader2,
  RefreshCw,
  Save,
  Search,
  ShieldAlert,
  ShieldCheck,
  ShoppingCart,
  Trash2,
  Unlock,
  Users,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  buildUsersCsv,
  deleteUserAccountDataAsAdmin,
  deleteUserShipAsAdmin,
  fetchAdminDashboardData,
  saveUserAdminNotes,
  setUserBlockedAsAdmin,
  type AdminDashboardData,
  type AdminDeleteMode,
  type AdminUserRecord,
} from '../services/admin';
import type { MatchedShipUuidInfo } from '../services/apiSyncManager';
import { firebaseProjectId } from '../services/firebase';
import type { AdminRouteTab } from '../services/router';
import { sanitizeAvatarUrl, sanitizeScreenshotUrl } from '../services/security';
import {
  loadAdminViewPrefs,
  saveAdminViewPrefs,
  type AdminUserFilter as UserFilter,
  type AdminUserSortKey as SortKey,
} from '../services/storage';
import type {
  BlueprintDefinition,
  ComponentCatalogByCategory,
  FactionDefinition,
  MiningDataset,
  MissionDefinition,
  ShipStockProfile,
  TrackedShip,
} from '../types';
import { AdminApiDataPanel } from './AdminApiDataPanel';

interface AdminPanelProps {
  currentUser: User;
  rulesNeedDeploy?: boolean;
  fleetShips: TrackedShip[];
  stockCache: Record<string, ShipStockProfile>;
  activeTab?: AdminRouteTab;
  onChangeTab?: (tab: AdminRouteTab) => void;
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
}

type AdminTab = AdminRouteTab;
type SortDir = 'asc' | 'desc';

function formatTimeAgo(iso?: string): string {
  if (!iso) return '—';
  const ts = Date.parse(iso);
  if (Number.isNaN(ts) || ts <= 0) return '—';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return 'Just now';
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}d ago`;
  const months = Math.floor(days / 30);
  if (months < 12) return `${months}mo ago`;
  return `${Math.floor(days / 365)}yr ago`;
}

function formatExactDate(iso?: string): string | undefined {
  if (!iso) return undefined;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime()) || d.getTime() <= 0) return undefined;
  return d.toLocaleString();
}

export function AdminPanel({
  currentUser,
  rulesNeedDeploy = false,
  fleetShips,
  stockCache,
  activeTab: routeActiveTab,
  onChangeTab,
  onUpdateStockCache,
  onUpdateComponentCatalog,
  onUpdateProgressionCatalog,
  onUpdateMiningCatalog,
  onNotify,
}: AdminPanelProps) {
  const [localTab, setLocalTab] = useState<AdminTab>(routeActiveTab || 'users');
  const activeTab = routeActiveTab ?? localTab;
  const setActiveTab = (next: AdminTab) => {
    setLocalTab(next);
    onChangeTab?.(next);
  };
  const [apiLiveVersion, setApiLiveVersion] = useState<string | undefined>(undefined);
  const [apiHasStaleCaches, setApiHasStaleCaches] = useState(false);

  const [data, setData] = useState<AdminDashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isPermissionError, setIsPermissionError] = useState(rulesNeedDeploy);

  // Filters & sorting (persisted)
  const [initialPrefs] = useState(() => loadAdminViewPrefs());
  const [search, setSearch] = useState(initialPrefs.search);
  const [filter, setFilter] = useState<UserFilter>(initialPrefs.filter);
  const [sortKey, setSortKey] = useState<SortKey>(initialPrefs.sortKey);
  const [sortDir, setSortDir] = useState<SortDir>(initialPrefs.sortDir);
  const [copiedUid, setCopiedUid] = useState<string | null>(null);

  useEffect(() => {
    saveAdminViewPrefs({ search, filter, sortKey, sortDir });
  }, [search, filter, sortKey, sortDir]);

  // Inspect modal
  const [inspectUid, setInspectUid] = useState<string | null>(null);
  const [inspectShipSearch, setInspectShipSearch] = useState('');
  const [notesDraft, setNotesDraft] = useState('');
  const [savingNotes, setSavingNotes] = useState(false);
  const [deletingShipId, setDeletingShipId] = useState<string | null>(null);

  // Block modal
  const [blockTarget, setBlockTarget] = useState<AdminUserRecord | null>(null);
  const [blockReason, setBlockReason] = useState('');
  const [actionBusy, setActionBusy] = useState(false);

  // Delete modal
  const [deleteTarget, setDeleteTarget] = useState<AdminUserRecord | null>(null);
  const [deleteMode, setDeleteMode] = useState<AdminDeleteMode>('wipe-and-block');
  const [deleteReason, setDeleteReason] = useState('');
  const [deleteConfirmText, setDeleteConfirmText] = useState('');

  const loadDashboard = useCallback(async () => {
    setRefreshing(true);
    setErrorMsg(null);
    setIsPermissionError(false);

    try {
      const result = await fetchAdminDashboardData(currentUser);
      setData(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to load admin statistics.';
      setErrorMsg(msg);
      if (/permission|insufficient/i.test(msg)) {
        setIsPermissionError(true);
      }
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [currentUser]);

  useEffect(() => {
    let cancelled = false;
    fetchAdminDashboardData(currentUser)
      .then((result) => {
        if (cancelled) return;
        setData(result);
        setErrorMsg(null);
        setIsPermissionError(false);
      })
      .catch((err) => {
        if (cancelled) return;
        const msg = err instanceof Error ? err.message : 'Failed to load admin statistics.';
        setErrorMsg(msg);
        if (/permission|insufficient/i.test(msg)) {
          setIsPermissionError(true);
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [currentUser]);

  const inspectUser = useMemo(
    () => (inspectUid && data ? data.users.find((u) => u.uid === inspectUid) || null : null),
    [inspectUid, data],
  );

  const openInspectModal = (user: AdminUserRecord) => {
    setInspectUid(user.uid);
    setInspectShipSearch('');
    setNotesDraft(user.adminNotes || '');
  };

  const handleCopyUid = (uid: string) => {
    navigator.clipboard?.writeText(uid).catch(() => {});
    setCopiedUid(uid);
    window.setTimeout(() => setCopiedUid((prev) => (prev === uid ? null : prev)), 1800);
  };

  const handleExportCsv = () => {
    if (!data) return;
    const csv = buildUsersCsv(data.users);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `fleetdock-admin-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    onNotify(`Exported ${data.users.length} user records to CSV.`);
  };

  const handleSaveNotes = async () => {
    if (!inspectUser) return;
    setSavingNotes(true);
    try {
      await saveUserAdminNotes(inspectUser.uid, notesDraft);
      setData((prev) =>
        prev
          ? {
              ...prev,
              users: prev.users.map((u) =>
                u.uid === inspectUser.uid ? { ...u, adminNotes: notesDraft.trim() || undefined } : u,
              ),
            }
          : prev,
      );
      onNotify(`Saved admin notes for ${inspectUser.email || inspectUser.uid}.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save admin notes.');
    } finally {
      setSavingNotes(false);
    }
  };

  const handleConfirmBlock = async () => {
    if (!blockTarget) return;
    setActionBusy(true);
    try {
      await setUserBlockedAsAdmin(
        blockTarget.uid,
        true,
        currentUser.email || 'admin',
        blockReason,
      );
      onNotify(`Blocked account ${blockTarget.email || blockTarget.uid}.`);
      setBlockTarget(null);
      setBlockReason('');
      await loadDashboard();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to block user.');
    } finally {
      setActionBusy(false);
    }
  };

  const handleUnblock = async (user: AdminUserRecord) => {
    setActionBusy(true);
    try {
      await setUserBlockedAsAdmin(user.uid, false, currentUser.email || 'admin');
      onNotify(`Unblocked account ${user.email || user.uid}.`);
      await loadDashboard();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to unblock user.');
    } finally {
      setActionBusy(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setActionBusy(true);
    try {
      const res = await deleteUserAccountDataAsAdmin(
        deleteTarget.uid,
        deleteMode,
        currentUser.email || 'admin',
        deleteReason,
      );
      onNotify(
        `Deleted ${res.deletedShips} ships & ${res.deletedScreenshots} screenshots for ${
          deleteTarget.email || deleteTarget.uid
        }${deleteMode === 'wipe-and-block' ? ' (account blocked)' : ' (profile removed)'}.`,
      );
      if (inspectUid === deleteTarget.uid && deleteMode === 'delete-all') {
        setInspectUid(null);
      }
      setDeleteTarget(null);
      setDeleteConfirmText('');
      setDeleteReason('');
      await loadDashboard();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to delete user data.');
    } finally {
      setActionBusy(false);
    }
  };

  const handleDeleteSingleShip = async (uid: string, ship: TrackedShip) => {
    if (!window.confirm(`Delete "${ship.name}" from this user's hangar?`)) return;
    setDeletingShipId(ship.id);
    try {
      await deleteUserShipAsAdmin(uid, ship);
      onNotify(`Removed ${ship.name} from user's hangar.`);
      await loadDashboard();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to delete ship.');
    } finally {
      setDeletingShipId(null);
    }
  };

  const toggleSort = (nextKey: SortKey) => {
    if (sortKey === nextKey) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(nextKey);
      setSortDir(nextKey === 'email' ? 'asc' : 'desc');
    }
  };

  const filterCounts = useMemo(() => {
    const users = data?.users ?? [];
    return {
      all: users.length,
      active: users.filter((u) => !u.blocked).length,
      blocked: users.filter((u) => u.blocked).length,
      'with-ships': users.filter((u) => u.shipCount > 0).length,
    };
  }, [data]);

  const filteredUsers = useMemo(() => {
    const users = data?.users ?? [];
    const q = search.trim().toLowerCase();

    const matched = users.filter((u) => {
      if (filter === 'active' && u.blocked) return false;
      if (filter === 'blocked' && !u.blocked) return false;
      if (filter === 'with-ships' && u.shipCount === 0) return false;

      if (!q) return true;
      return (
        (u.email || '').toLowerCase().includes(q) ||
        (u.displayName || '').toLowerCase().includes(q) ||
        (u.rsiHandle || '').toLowerCase().includes(q) ||
        u.uid.toLowerCase().includes(q) ||
        u.ships.some((s) => s.name.toLowerCase().includes(q))
      );
    });

    const mult = sortDir === 'asc' ? 1 : -1;
    matched.sort((a, b) => {
      switch (sortKey) {
        case 'ships':
          return (a.shipCount - b.shipCount) * mult;
        case 'joined':
          return ((Date.parse(a.createdAt || '') || 0) - (Date.parse(b.createdAt || '') || 0)) * mult;
        case 'email':
          return (a.email || a.uid).localeCompare(b.email || b.uid) * mult;
        case 'lastSeen':
        default:
          return (
            ((Date.parse(a.lastSeenAt || '') || 0) - (Date.parse(b.lastSeenAt || '') || 0)) * mult
          );
      }
    });

    return matched;
  }, [data, search, filter, sortKey, sortDir]);

  const inspectFilteredShips = useMemo(() => {
    const ships = inspectUser?.ships ?? [];
    const q = inspectShipSearch.trim().toLowerCase();
    if (!q) return ships;
    return ships.filter(
      (s) =>
        s.name.toLowerCase().includes(q) ||
        (s.nickname || '').toLowerCase().includes(q) ||
        (s.manufacturer || '').toLowerCase().includes(q) ||
        (s.role || '').toLowerCase().includes(q),
    );
  }, [inspectUser, inspectShipSearch]);

  const stats = data?.stats;
  const maxShipModelCount = Math.max(1, ...(stats?.topShipModels.map((x) => x.count) ?? [1]));
  const maxManufacturerCount = Math.max(
    1,
    ...(stats?.topManufacturers.map((x) => x.count) ?? [1]),
  );

  const firebaseAuthConsoleUrl = firebaseProjectId
    ? `https://console.firebase.google.com/project/${firebaseProjectId}/authentication/users`
    : null;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="relative overflow-hidden flex flex-col gap-4 rounded-[6px] border border-slate-200 bg-fd-cream-card p-6 shadow-xs sm:flex-row sm:items-center sm:justify-between dark:border-fd-steel dark:bg-fd-carbon">
        <div className="absolute inset-x-0 top-0 flex h-[2px]">
          <div className="w-24 bg-fd-vermilion" />
          <div className="w-16 bg-fd-olive" />
        </div>
        <div className="flex items-start gap-4">
          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-[4px] border border-fd-vermilion/35 bg-fd-vermilion/12 text-fd-vermilion">
            <ShieldAlert className="h-6 w-6" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="font-display text-2xl font-bold uppercase tracking-[0.04em] text-fd-charcoal dark:text-fd-cream">
                Admin Panel
              </h1>
              <span className="inline-flex items-center gap-1 rounded-[2px] bg-fd-vermilion/15 px-2 py-0.5 font-mono text-xs font-bold uppercase text-fd-vermilion dark:text-fd-cream">
                <ShieldCheck className="h-3.5 w-3.5 text-fd-vermilion" />
                Administrator
              </span>
            </div>
            <p className="mt-1 font-mono text-xs text-fd-khaki-dark dark:text-fd-khaki">
              Signed in as{' '}
              <span className="font-semibold text-fd-charcoal dark:text-fd-cream">
                {currentUser.email}
              </span>
              {data?.fetchedAt && <> · Refreshed {formatTimeAgo(data.fetchedAt)}</>}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {firebaseAuthConsoleUrl && (
            <a
              href={firebaseAuthConsoleUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-2 rounded-[4px] border border-slate-200 bg-fd-cream px-3.5 py-2 font-display text-xs font-semibold uppercase tracking-[0.05em] text-fd-charcoal transition hover:border-fd-olive dark:border-fd-steel dark:bg-fd-steel dark:text-fd-cream"
              title="Open Firebase Authentication Console"
            >
              <ExternalLink className="h-3.5 w-3.5 text-fd-khaki" />
              Firebase Auth
            </a>
          )}
          {activeTab === 'users' && (
            <>
              <button
                type="button"
                onClick={handleExportCsv}
                disabled={!data || data.users.length === 0}
                className="inline-flex items-center gap-2 rounded-[4px] border border-fd-olive/50 bg-fd-olive/12 px-3.5 py-2 font-display text-xs font-semibold uppercase tracking-[0.05em] text-fd-olive transition hover:bg-fd-olive hover:text-fd-cream disabled:opacity-50 dark:border-fd-olive-light/50 dark:bg-fd-olive/30 dark:text-fd-cream cursor-pointer"
              >
                <Download className="h-3.5 w-3.5" />
                Export CSV
              </button>
              <button
                type="button"
                onClick={() => void loadDashboard()}
                disabled={loading || refreshing}
                className="inline-flex items-center gap-2 rounded-[4px] bg-fd-vermilion px-4 py-2 font-display text-xs font-bold uppercase tracking-[0.06em] text-fd-cream shadow-xs transition hover:bg-fd-vermilion-hover disabled:opacity-50 cursor-pointer"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${loading || refreshing ? 'animate-spin' : ''}`}
                />
                Refresh Stats
              </button>
            </>
          )}
        </div>
      </div>

      {/* Admin Section Switcher */}
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 pb-3 dark:border-fd-steel">
        <button
          type="button"
          onClick={() => setActiveTab('users')}
          className={`inline-flex items-center gap-2 rounded-[4px] px-4 py-2 font-display text-xs font-bold uppercase tracking-[0.06em] transition cursor-pointer ${
            activeTab === 'users'
              ? 'bg-fd-charcoal text-fd-cream shadow-xs dark:bg-fd-vermilion dark:text-fd-cream'
              : 'border border-slate-200 bg-fd-cream-card text-slate-600 hover:border-fd-olive hover:text-fd-charcoal dark:border-fd-steel dark:bg-fd-carbon dark:text-fd-khaki dark:hover:text-fd-cream'
          }`}
        >
          <Users className="h-4 w-4" />
          Users &amp; Fleet
          {stats && (
            <span
              className={`rounded-[2px] px-1.5 py-0.5 font-mono text-[11px] ${
                activeTab === 'users'
                  ? 'bg-white/20 text-fd-cream'
                  : 'bg-slate-100 text-slate-700 dark:bg-fd-steel dark:text-fd-cream'
              }`}
            >
              {stats.totalUsers}
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('api-data')}
          className={`inline-flex items-center gap-2 rounded-[4px] px-4 py-2 font-display text-xs font-bold uppercase tracking-[0.06em] transition cursor-pointer ${
            activeTab === 'api-data'
              ? 'bg-fd-charcoal text-fd-cream shadow-xs dark:bg-fd-vermilion dark:text-fd-cream'
              : 'border border-slate-200 bg-fd-cream-card text-slate-600 hover:border-fd-olive hover:text-fd-charcoal dark:border-fd-steel dark:bg-fd-carbon dark:text-fd-khaki dark:hover:text-fd-cream'
          }`}
        >
          <Database className="h-4 w-4" />
          API Data &amp; Patches
          {apiLiveVersion && (
            <span
              className={`rounded-[2px] px-1.5 py-0.5 font-mono text-[10px] ${
                activeTab === 'api-data'
                  ? 'bg-white/20 text-fd-cream'
                  : 'bg-fd-olive/15 text-fd-olive dark:bg-fd-olive/35 dark:text-fd-cream'
              }`}
            >
              {apiLiveVersion.split('-')[0]}
            </span>
          )}
          {apiHasStaleCaches && (
            <span
              className="h-2 w-2 rounded-full bg-amber-500"
              title="Some cached datasets are behind the target patch version"
            />
          )}
        </button>
      </div>

      {activeTab === 'api-data' ? (
        <AdminApiDataPanel
          currentUser={currentUser}
          fleetShips={fleetShips}
          stockCache={stockCache}
          onUpdateStockCache={onUpdateStockCache}
          onUpdateComponentCatalog={onUpdateComponentCatalog}
          onUpdateProgressionCatalog={onUpdateProgressionCatalog}
          onUpdateMiningCatalog={onUpdateMiningCatalog}
          onNotify={onNotify}
          onLiveVersionDetected={(info) => {
            setApiLiveVersion(info.liveDefaultVersion);
            setApiHasStaleCaches(info.hasStaleCaches);
          }}
        />
      ) : (
        <>

      {/* Email Verification Warning */}
      {!currentUser.emailVerified && (
        <div className="flex items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600 dark:text-amber-400" />
          <div>
            <div className="font-semibold">Admin email is not verified in Firebase Auth</div>
            <p className="mt-0.5 text-amber-800 dark:text-amber-300/90">
              Firestore rules require <code className="font-mono">email_verified == true</code> for
              admin access. Sign in with Google or verify this email address in Firebase Auth.
            </p>
          </div>
        </div>
      )}

      {/* Error Banner */}
      {(errorMsg || isPermissionError) && (
        <div className="rounded-2xl border border-rose-200 bg-rose-50 p-5 text-sm text-rose-900 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-200">
          <div className="flex items-start gap-3">
            <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-rose-600 dark:text-rose-400" />
            <div className="space-y-2">
              <div className="font-semibold">Could not load live Admin data from Firestore</div>
              {errorMsg && <p>{errorMsg}</p>}
              {isPermissionError && (
                <div className="rounded-xl border border-rose-200/80 bg-white/80 p-3 text-xs text-slate-700 dark:border-rose-500/20 dark:bg-slate-900/60 dark:text-slate-300">
                  <div className="font-semibold text-slate-900 dark:text-white">
                    Deploy the updated Firestore &amp; Storage rules
                  </div>
                  <p className="mt-1">
                    Make sure <code className="font-mono">{currentUser.email}</code> is in{' '}
                    <code className="font-mono">isAdmin()</code> inside{' '}
                    <code className="font-mono">firebase/firestore.local.rules</code> and{' '}
                    <code className="font-mono">firebase/storage.local.rules</code>, then run:
                  </p>
                  <pre className="mt-2 overflow-x-auto rounded-lg bg-slate-900 px-3 py-2 font-mono text-xs text-amber-300">
                    npm run deploy:firebase:all
                  </pre>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Loading */}
      {loading && !data ? (
        <div className="flex flex-col items-center justify-center rounded-2xl border border-slate-200 bg-white py-20 text-slate-500 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
          <Loader2 className="h-8 w-8 animate-spin text-amber-500" />
          <p className="mt-3 text-sm font-medium">
            Loading all users, ships, and hangar stats from Firestore…
          </p>
        </div>
      ) : stats ? (
        <>
          {/* KPI Summary Cards */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Total Users
                </span>
                <div className="rounded-xl bg-sky-100 p-2 text-sky-600 dark:bg-sky-500/15 dark:text-sky-400">
                  <Users className="h-4 w-4" />
                </div>
              </div>
              <div className="mt-3 text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
                {stats.totalUsers.toLocaleString()}
              </div>
              <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                <span className="font-medium text-emerald-600 dark:text-emerald-400">
                  {stats.totalUsers - stats.blockedUsers} active
                </span>
                <span>·</span>
                <span
                  className={
                    stats.blockedUsers > 0 ? 'font-medium text-rose-600 dark:text-rose-400' : ''
                  }
                >
                  {stats.blockedUsers} blocked
                </span>
                <span>·</span>
                <span>{stats.usersWithShips} w/ ships</span>
              </div>
            </div>

            <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Total Ships
                </span>
                <div className="rounded-xl bg-amber-100 p-2 text-amber-600 dark:bg-amber-500/15 dark:text-amber-400">
                  <Layers className="h-4 w-4" />
                </div>
              </div>
              <div className="mt-3 text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
                {stats.totalShips.toLocaleString()}
              </div>
              <div className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
                Avg{' '}
                <span className="font-semibold text-slate-700 dark:text-slate-200">
                  {stats.avgShipsPerUser.toFixed(1)}
                </span>{' '}
                / user · {stats.updatedShips} scanned · {stats.notUpdatedShips} pending
              </div>
            </div>

            <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Screenshots &amp; Pledges
                </span>
                <div className="rounded-xl bg-emerald-100 p-2 text-emerald-600 dark:bg-emerald-500/15 dark:text-emerald-400">
                  <Camera className="h-4 w-4" />
                </div>
              </div>
              <div className="mt-3 text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
                {stats.totalScreenshots.toLocaleString()}
              </div>
              <div className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
                {stats.pledgedShips.toLocaleString()} RSI pledged ships across all hangars
              </div>
            </div>

            <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Active (7 Days)
                </span>
                <div className="rounded-xl bg-violet-100 p-2 text-violet-600 dark:bg-violet-500/15 dark:text-violet-400">
                  <Clock className="h-4 w-4" />
                </div>
              </div>
              <div className="mt-3 text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
                {stats.activeUsers7d.toLocaleString()}
              </div>
              <div className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
                {stats.activeUsers30d} in 30d · {stats.activeShoppingItems} active shopping plans
              </div>
            </div>
          </div>

          {/* Fleet Breakdown Charts */}
          {stats.totalShips > 0 && (
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900">
                <div className="mb-4 flex items-center justify-between">
                  <h2 className="text-sm font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200">
                    Top Ship Models
                  </h2>
                  <span className="text-xs text-slate-400">All users</span>
                </div>
                <div className="space-y-2.5">
                  {stats.topShipModels.map((entry) => (
                    <div key={entry.label} className="space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <span className="truncate font-medium text-slate-700 dark:text-slate-200">
                          {entry.label}
                        </span>
                        <span className="ml-2 shrink-0 font-bold text-slate-900 dark:text-white">
                          {entry.count}
                        </span>
                      </div>
                      <div className="h-2 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                        <div
                          className="h-full rounded-full bg-amber-500"
                          style={{
                            width: `${Math.max(
                              6,
                              Math.round((entry.count / maxShipModelCount) * 100),
                            )}%`,
                          }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900">
                <div className="mb-4 flex items-center justify-between">
                  <h2 className="text-sm font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200">
                    Top Manufacturers
                  </h2>
                  <span className="text-xs text-slate-400">By tracked ships</span>
                </div>
                <div className="space-y-2.5">
                  {stats.topManufacturers.map((entry) => (
                    <div key={entry.label} className="space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <span className="truncate font-medium text-slate-700 dark:text-slate-200">
                          {entry.label}
                        </span>
                        <span className="ml-2 shrink-0 font-bold text-slate-900 dark:text-white">
                          {entry.count}
                        </span>
                      </div>
                      <div className="h-2 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                        <div
                          className="h-full rounded-full bg-sky-500"
                          style={{
                            width: `${Math.max(
                              6,
                              Math.round((entry.count / maxManufacturerCount) * 100),
                            )}%`,
                          }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* Users Directory Table */}
          <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xs dark:border-slate-800 dark:bg-slate-900">
            <div className="border-b border-slate-200 p-5 dark:border-slate-800">
              <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
                <div>
                  <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                    Users &amp; Fleet Counts
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Inspect individual hangars, block/unblock access, or delete user cloud data.
                  </p>
                </div>

                <div className="relative w-full lg:w-80">
                  <Search className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Search email, name, RSI handle, UID, ship…"
                    className="w-full rounded-xl border border-slate-200 bg-slate-50 py-2 pr-9 pl-10 text-sm text-slate-900 focus:border-amber-500 focus:bg-white focus:outline-none focus:ring-4 focus:ring-amber-500/10 dark:border-slate-700 dark:bg-slate-800 dark:text-white dark:focus:bg-slate-900"
                  />
                  {search && (
                    <button
                      type="button"
                      onClick={() => setSearch('')}
                      className="absolute top-1/2 right-2.5 -translate-y-1/2 rounded-lg p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>

              <div className="mt-4 flex flex-wrap items-center gap-2">
                {(
                  [
                    ['all', 'All Users'],
                    ['active', 'Active'],
                    ['blocked', 'Blocked'],
                    ['with-ships', 'With Ships'],
                  ] as [UserFilter, string][]
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setFilter(key)}
                    className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition cursor-pointer ${
                      filter === key
                        ? 'bg-slate-900 text-white dark:bg-amber-500 dark:text-slate-950'
                        : 'bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700'
                    }`}
                  >
                    <span>{label}</span>
                    <span
                      className={`rounded-full px-1.5 py-0.5 text-[11px] ${
                        filter === key
                          ? 'bg-white/20 text-white dark:bg-slate-950/20 dark:text-slate-950'
                          : 'bg-white text-slate-600 dark:bg-slate-900 dark:text-slate-400'
                      }`}
                    >
                      {filterCounts[key]}
                    </span>
                  </button>
                ))}
              </div>
            </div>

            {filteredUsers.length === 0 ? (
              <div className="px-6 py-14 text-center text-sm text-slate-500 dark:text-slate-400">
                No user accounts match the current search or filter.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[840px] border-collapse text-left text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50/80 text-xs font-semibold uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:bg-slate-800/40 dark:text-slate-400">
                      <th className="px-5 py-3.5">
                        <button
                          type="button"
                          onClick={() => toggleSort('email')}
                          className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                        >
                          User
                          {sortKey === 'email' &&
                            (sortDir === 'asc' ? (
                              <ArrowUp className="h-3.5 w-3.5" />
                            ) : (
                              <ArrowDown className="h-3.5 w-3.5" />
                            ))}
                        </button>
                      </th>
                      <th className="px-4 py-3.5">Status</th>
                      <th className="px-4 py-3.5">
                        <button
                          type="button"
                          onClick={() => toggleSort('ships')}
                          className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                        >
                          Ships &amp; Hangar
                          {sortKey === 'ships' &&
                            (sortDir === 'asc' ? (
                              <ArrowUp className="h-3.5 w-3.5" />
                            ) : (
                              <ArrowDown className="h-3.5 w-3.5" />
                            ))}
                        </button>
                      </th>
                      <th className="px-4 py-3.5">
                        <button
                          type="button"
                          onClick={() => toggleSort('lastSeen')}
                          className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                        >
                          Activity
                          {sortKey === 'lastSeen' &&
                            (sortDir === 'asc' ? (
                              <ArrowUp className="h-3.5 w-3.5" />
                            ) : (
                              <ArrowDown className="h-3.5 w-3.5" />
                            ))}
                        </button>
                      </th>
                      <th className="px-5 py-3.5 text-right">Admin Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                    {filteredUsers.map((user) => (
                      <tr
                        key={user.uid}
                        className="transition hover:bg-slate-50/70 dark:hover:bg-slate-800/35"
                      >
                        {/* Identity */}
                        <td className="px-5 py-4 align-top">
                          <div className="flex items-start gap-3">
                            {sanitizeAvatarUrl(user.photoURL) ? (
                              <img
                                src={sanitizeAvatarUrl(user.photoURL)}
                                alt=""
                                className="mt-0.5 h-9 w-9 shrink-0 rounded-full border border-slate-200 object-cover dark:border-slate-700"
                                referrerPolicy="no-referrer"
                              />
                            ) : (
                              <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-slate-900 text-xs font-bold text-amber-400 dark:bg-amber-500/20 dark:text-amber-300">
                                {(user.displayName || user.email || 'U').charAt(0).toUpperCase()}
                              </div>
                            )}
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="font-semibold text-slate-900 dark:text-white">
                                  {user.displayName || 'Hangar Pilot'}
                                </span>
                                {user.isAdmin && (
                                  <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-bold text-amber-800 dark:bg-amber-500/20 dark:text-amber-300">
                                    Admin
                                  </span>
                                )}
                                {user.isSelf && (
                                  <span className="rounded-full bg-sky-100 px-2 py-0.5 text-[11px] font-semibold text-sky-700 dark:bg-sky-500/20 dark:text-sky-300">
                                    You
                                  </span>
                                )}
                              </div>
                              <div className="truncate text-xs text-slate-600 dark:text-slate-300">
                                {user.email || (
                                  <span className="italic text-slate-400">
                                    Legacy hangar (profile syncs on next login)
                                  </span>
                                )}
                              </div>
                              <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-slate-400">
                                <button
                                  type="button"
                                  onClick={() => handleCopyUid(user.uid)}
                                  className="inline-flex items-center gap-1 font-mono hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
                                  title="Copy Firebase UID"
                                >
                                  {user.uid.slice(0, 14)}…
                                  {copiedUid === user.uid ? (
                                    <Check className="h-3 w-3 text-emerald-500" />
                                  ) : (
                                    <Copy className="h-3 w-3" />
                                  )}
                                </button>
                                {user.rsiHandle && (
                                  <span className="rounded bg-slate-100 px-1.5 py-0.5 font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                                    RSI: {user.rsiHandle}
                                  </span>
                                )}
                              </div>
                            </div>
                          </div>
                        </td>

                        {/* Status */}
                        <td className="px-4 py-4 align-top">
                          {user.blocked ? (
                            <div className="space-y-1">
                              <span className="inline-flex items-center gap-1 rounded-full bg-rose-100 px-2.5 py-1 text-xs font-semibold text-rose-800 dark:bg-rose-500/20 dark:text-rose-300">
                                <Ban className="h-3 w-3" />
                                Blocked
                              </span>
                              {user.blockedReason && (
                                <p className="max-w-[200px] text-[11px] text-slate-500 dark:text-slate-400">
                                  {user.blockedReason}
                                </p>
                              )}
                            </div>
                          ) : (
                            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2.5 py-1 text-xs font-semibold text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300">
                              <CheckCircle2 className="h-3 w-3" />
                              Active
                            </span>
                          )}
                        </td>

                        {/* Ships */}
                        <td className="px-4 py-4 align-top">
                          <div className="flex items-baseline gap-2">
                            <span className="text-lg font-bold text-slate-900 dark:text-white">
                              {user.shipCount}
                            </span>
                            <span className="text-xs text-slate-500 dark:text-slate-400">
                              {user.shipCount === 1 ? 'ship' : 'ships'}
                            </span>
                          </div>
                          <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                            <span>{user.updatedShipCount} scanned</span>
                            {user.pledgedShipCount > 0 && (
                              <span className="inline-flex items-center gap-0.5 text-amber-600 dark:text-amber-400">
                                <Award className="h-3 w-3" />
                                {user.pledgedShipCount} pledged
                              </span>
                            )}
                            {user.screenshotCount > 0 && (
                              <span className="inline-flex items-center gap-0.5">
                                <Camera className="h-3 w-3" />
                                {user.screenshotCount}
                              </span>
                            )}
                            {user.activeShoppingCount > 0 && (
                              <span className="inline-flex items-center gap-0.5">
                                <ShoppingCart className="h-3 w-3" />
                                {user.activeShoppingCount}
                              </span>
                            )}
                          </div>
                          {user.ships.length > 0 && (
                            <div className="mt-2 flex max-w-xs flex-wrap gap-1">
                              {user.ships.slice(0, 3).map((ship) => (
                                <span
                                  key={ship.id}
                                  className="rounded-md bg-slate-100 px-1.5 py-0.5 text-[11px] font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300"
                                >
                                  {ship.name}
                                </span>
                              ))}
                              {user.ships.length > 3 && (
                                <span className="rounded-md bg-slate-100 px-1.5 py-0.5 text-[11px] font-medium text-slate-400 dark:bg-slate-800">
                                  +{user.ships.length - 3} more
                                </span>
                              )}
                            </div>
                          )}
                        </td>

                        {/* Activity */}
                        <td className="px-4 py-4 align-top text-xs text-slate-600 dark:text-slate-300">
                          <div title={formatExactDate(user.lastSeenAt)}>
                            <span className="text-slate-400">Seen: </span>
                            <span className="font-medium">{formatTimeAgo(user.lastSeenAt)}</span>
                          </div>
                          <div
                            className="mt-1 text-slate-500 dark:text-slate-400"
                            title={formatExactDate(user.createdAt)}
                          >
                            <span className="text-slate-400">Joined: </span>
                            {formatTimeAgo(user.createdAt)}
                          </div>
                        </td>

                        {/* Actions */}
                        <td className="px-5 py-4 text-right align-top">
                          <div className="inline-flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => openInspectModal(user)}
                              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 cursor-pointer"
                              title="Inspect user's ships and notes"
                            >
                              <Eye className="h-3.5 w-3.5" />
                              Inspect
                            </button>

                            {!user.isSelf &&
                              (user.blocked ? (
                                <button
                                  type="button"
                                  disabled={actionBusy}
                                  onClick={() => void handleUnblock(user)}
                                  className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-xs font-semibold text-emerald-700 transition hover:bg-emerald-100 disabled:opacity-50 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300 dark:hover:bg-emerald-500/20 cursor-pointer"
                                  title="Unblock user account"
                                >
                                  <Unlock className="h-3.5 w-3.5" />
                                  Unblock
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  disabled={actionBusy}
                                  onClick={() => {
                                    setBlockTarget(user);
                                    setBlockReason('');
                                  }}
                                  className="inline-flex items-center gap-1 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-xs font-semibold text-amber-800 transition hover:bg-amber-100 disabled:opacity-50 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-300 dark:hover:bg-amber-500/20 cursor-pointer"
                                  title="Block user account"
                                >
                                  <Ban className="h-3.5 w-3.5" />
                                  Block
                                </button>
                              ))}

                            {!user.isSelf && (
                              <button
                                type="button"
                                disabled={actionBusy}
                                onClick={() => {
                                  setDeleteTarget(user);
                                  setDeleteMode('wipe-and-block');
                                  setDeleteReason('');
                                  setDeleteConfirmText('');
                                }}
                                className="inline-flex items-center justify-center rounded-lg border border-rose-200 bg-rose-50 p-1.5 text-rose-700 transition hover:bg-rose-100 disabled:opacity-50 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300 dark:hover:bg-rose-500/20 cursor-pointer"
                                title="Delete user's cloud data / account"
                                aria-label={`Delete ${user.email || user.uid}`}
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      ) : null}
        </>
      )}

      {/* Inspect User Fleet Modal */}
      {inspectUser && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-xs dark:bg-black/75">
          <div className="flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-3xl bg-white shadow-2xl dark:border dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between border-b border-slate-100 px-6 py-4 dark:border-slate-800">
              <div className="min-w-0">
                <h3 className="truncate text-lg font-bold text-slate-900 dark:text-white">
                  {inspectUser.displayName || inspectUser.email || 'User Hangar'}
                </h3>
                <p className="truncate text-xs text-slate-500 dark:text-slate-400">
                  {inspectUser.email || 'No email'} ·{' '}
                  <span className="font-mono">{inspectUser.uid}</span>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setInspectUid(null)}
                className="rounded-xl p-2 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200 cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex-1 space-y-5 overflow-y-auto px-6 py-5">
              {/* Summary Grid */}
              <div className="grid grid-cols-2 gap-3 rounded-2xl border border-slate-200 bg-slate-50/70 p-4 text-xs sm:grid-cols-4 dark:border-slate-800 dark:bg-slate-800/40">
                <div>
                  <div className="text-slate-400">Status</div>
                  <div className="mt-0.5 font-semibold text-slate-900 dark:text-white">
                    {inspectUser.blocked ? 'Blocked' : 'Active'}
                  </div>
                </div>
                <div>
                  <div className="text-slate-400">Ships</div>
                  <div className="mt-0.5 font-semibold text-slate-900 dark:text-white">
                    {inspectUser.shipCount} ({inspectUser.updatedShipCount} scanned)
                  </div>
                </div>
                <div>
                  <div className="text-slate-400">Shopping Items</div>
                  <div className="mt-0.5 font-semibold text-slate-900 dark:text-white">
                    {inspectUser.activeShoppingCount} active
                  </div>
                </div>
                <div>
                  <div className="text-slate-400">RSI Handle</div>
                  <div className="mt-0.5 font-semibold text-slate-900 dark:text-white">
                    {inspectUser.rsiHandle || '—'}
                  </div>
                </div>
                <div className="col-span-2">
                  <div className="text-slate-400">Joined</div>
                  <div className="mt-0.5 font-medium text-slate-700 dark:text-slate-200">
                    {formatExactDate(inspectUser.createdAt) || '—'}
                  </div>
                </div>
                <div className="col-span-2">
                  <div className="text-slate-400">Last Seen</div>
                  <div className="mt-0.5 font-medium text-slate-700 dark:text-slate-200">
                    {formatExactDate(inspectUser.lastSeenAt) || '—'}
                  </div>
                </div>
              </div>

              {/* Admin Notes */}
              <div className="space-y-2">
                <label className="block text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Private Admin Notes
                </label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={notesDraft}
                    onChange={(e) => setNotesDraft(e.target.value)}
                    placeholder="Add internal notes for this account…"
                    className="flex-1 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-sm text-slate-900 focus:border-amber-500 focus:outline-none focus:ring-4 focus:ring-amber-500/10 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                  />
                  <button
                    type="button"
                    disabled={savingNotes}
                    onClick={() => void handleSaveNotes()}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 dark:bg-amber-500 dark:text-slate-950 dark:hover:bg-amber-400 cursor-pointer"
                  >
                    {savingNotes ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Save className="h-3.5 w-3.5" />
                    )}
                    Save
                  </button>
                </div>
              </div>

              {/* Ships List */}
              <div className="space-y-3">
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                  <h4 className="text-sm font-bold text-slate-900 dark:text-white">
                    Tracked Ships ({inspectUser.ships.length})
                  </h4>
                  {inspectUser.ships.length > 5 && (
                    <input
                      type="text"
                      value={inspectShipSearch}
                      onChange={(e) => setInspectShipSearch(e.target.value)}
                      placeholder="Filter ships…"
                      className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs text-slate-900 focus:border-amber-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                    />
                  )}
                </div>

                {inspectFilteredShips.length === 0 ? (
                  <div className="rounded-2xl border border-dashed border-slate-200 py-8 text-center text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
                    No ships stored in this user&apos;s cloud hangar.
                  </div>
                ) : (
                  <div className="divide-y divide-slate-100 rounded-2xl border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
                    {inspectFilteredShips.map((ship) => (
                      <div
                        key={ship.id}
                        className="flex items-center justify-between gap-3 px-4 py-3 text-sm"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-semibold text-slate-900 dark:text-white">
                              {ship.name}
                            </span>
                            {ship.nickname && (
                              <span className="text-xs italic text-slate-500 dark:text-slate-400">
                                &ldquo;{ship.nickname}&rdquo;
                              </span>
                            )}
                            {ship.rsiPledge?.inHangar && (
                              <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-800 dark:bg-amber-500/20 dark:text-amber-300">
                                Pledged
                              </span>
                            )}
                            {ship.loadoutUpdated === false && (
                              <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-600 dark:bg-slate-800 dark:text-slate-400">
                                Not Scanned
                              </span>
                            )}
                          </div>
                          <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                            {ship.manufacturer || 'Unknown'} · {ship.items.length} items · Updated{' '}
                            {formatTimeAgo(ship.updatedAt || ship.savedAt)}
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5">
                          {sanitizeScreenshotUrl(ship.screenshotUrl) && (
                            <a
                              href={sanitizeScreenshotUrl(ship.screenshotUrl)}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="rounded-lg border border-slate-200 p-1.5 text-slate-500 hover:bg-slate-50 hover:text-slate-800 dark:border-slate-700 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white"
                              title="Open screenshot"
                            >
                              <Camera className="h-3.5 w-3.5" />
                            </a>
                          )}
                          <button
                            type="button"
                            disabled={deletingShipId === ship.id}
                            onClick={() => void handleDeleteSingleShip(inspectUser.uid, ship)}
                            className="rounded-lg border border-rose-200 p-1.5 text-rose-600 hover:bg-rose-50 disabled:opacity-50 dark:border-rose-500/30 dark:text-rose-400 dark:hover:bg-rose-500/10 cursor-pointer"
                            title="Delete ship from user's hangar"
                          >
                            {deletingShipId === ship.id ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <Trash2 className="h-3.5 w-3.5" />
                            )}
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Block Account Modal */}
      {blockTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-xs dark:bg-black/75">
          <div className="w-full max-w-md overflow-hidden rounded-3xl bg-white shadow-2xl dark:border dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between border-b border-slate-100 px-6 py-4 dark:border-slate-800">
              <div className="flex items-center gap-2.5">
                <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-400">
                  <Ban className="h-5 w-5" />
                </div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  Block User Account
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setBlockTarget(null)}
                className="rounded-xl p-1.5 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="space-y-4 px-6 py-5 text-sm">
              <p className="text-slate-600 dark:text-slate-300">
                Blocking{' '}
                <strong className="text-slate-900 dark:text-white">
                  {blockTarget.email || blockTarget.uid}
                </strong>{' '}
                immediately prevents all Firestore &amp; Storage reads and writes via Firebase
                Security Rules. Their existing ships remain stored unless you also delete them.
              </p>
              <div>
                <label className="mb-1 block text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Reason (optional — shown to user)
                </label>
                <input
                  type="text"
                  value={blockReason}
                  onChange={(e) => setBlockReason(e.target.value)}
                  placeholder="Blocked by administrator"
                  className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-amber-500 focus:outline-none focus:ring-4 focus:ring-amber-500/10 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setBlockTarget(null)}
                  className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={actionBusy}
                  onClick={() => void handleConfirmBlock()}
                  className="inline-flex items-center gap-2 rounded-xl bg-amber-600 px-4 py-2 text-sm font-semibold text-white hover:bg-amber-700 disabled:opacity-50 cursor-pointer"
                >
                  {actionBusy && <Loader2 className="h-4 w-4 animate-spin" />}
                  Block Account
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Delete Account / Wipe Data Modal */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-xs dark:bg-black/75">
          <div className="w-full max-w-md overflow-hidden rounded-3xl bg-white shadow-2xl dark:border dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between border-b border-slate-100 px-6 py-4 dark:border-slate-800">
              <div className="flex items-center gap-2.5">
                <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-rose-100 text-rose-700 dark:bg-rose-500/15 dark:text-rose-400">
                  <Trash2 className="h-5 w-5" />
                </div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  Delete User Data &amp; Account
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="rounded-xl p-1.5 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="space-y-4 px-6 py-5 text-sm">
              <div className="rounded-2xl border border-rose-200 bg-rose-50 p-3.5 text-xs text-rose-900 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-200">
                This permanently deletes <strong>{deleteTarget.shipCount} ships</strong>,{' '}
                <strong>{deleteTarget.screenshotCount} screenshots</strong>, and all cloud shopping
                &amp; RSI data for <strong>{deleteTarget.email || deleteTarget.uid}</strong>. This
                cannot be undone.
              </div>

              <div className="space-y-2 text-xs">
                <label className="flex items-start gap-2.5 rounded-xl border border-slate-200 p-3 dark:border-slate-700 cursor-pointer">
                  <input
                    type="radio"
                    name="deleteMode"
                    checked={deleteMode === 'wipe-and-block'}
                    onChange={() => setDeleteMode('wipe-and-block')}
                    className="mt-0.5 text-rose-600 focus:ring-rose-500"
                  />
                  <span className="text-slate-600 dark:text-slate-300">
                    <strong className="text-slate-900 dark:text-white">
                      Wipe data &amp; keep UID blocked (recommended)
                    </strong>
                    <br />
                    Deletes all ships &amp; screenshots and keeps a blocked tombstone so they cannot
                    sign back in and recreate cloud data.
                  </span>
                </label>

                <label className="flex items-start gap-2.5 rounded-xl border border-slate-200 p-3 dark:border-slate-700 cursor-pointer">
                  <input
                    type="radio"
                    name="deleteMode"
                    checked={deleteMode === 'delete-all'}
                    onChange={() => setDeleteMode('delete-all')}
                    className="mt-0.5 text-rose-600 focus:ring-rose-500"
                  />
                  <span className="text-slate-600 dark:text-slate-300">
                    <strong className="text-slate-900 dark:text-white">
                      Delete all data &amp; remove Firestore user record
                    </strong>
                    <br />
                    Completely removes the user&apos;s document from Firestore (they could sign in
                    again as a fresh account unless also removed in Firebase Auth).
                  </span>
                </label>
              </div>

              {deleteMode === 'wipe-and-block' && (
                <div>
                  <label className="mb-1 block text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Reason (optional)
                  </label>
                  <input
                    type="text"
                    value={deleteReason}
                    onChange={(e) => setDeleteReason(e.target.value)}
                    placeholder="Account data wiped and blocked by administrator"
                    className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-sm text-slate-900 focus:border-rose-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                  />
                </div>
              )}

              <div>
                <label className="mb-1 block text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Type <code className="font-mono text-rose-600 dark:text-rose-400">DELETE</code> to
                  confirm
                </label>
                <input
                  type="text"
                  value={deleteConfirmText}
                  onChange={(e) => setDeleteConfirmText(e.target.value)}
                  placeholder="DELETE"
                  className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2 font-mono text-sm text-slate-900 focus:border-rose-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                />
              </div>

              {firebaseAuthConsoleUrl && (
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Note: Firebase client SDK cannot delete another user&apos;s Firebase Auth login
                  record directly. To also remove their login credential, delete them in{' '}
                  <a
                    href={firebaseAuthConsoleUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="font-semibold text-amber-700 underline dark:text-amber-400"
                  >
                    Firebase Console → Authentication
                  </a>
                  .
                </p>
              )}

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setDeleteTarget(null)}
                  className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={actionBusy || deleteConfirmText.trim().toUpperCase() !== 'DELETE'}
                  onClick={() => void handleConfirmDelete()}
                  className="inline-flex items-center gap-2 rounded-xl bg-rose-600 px-4 py-2 text-sm font-semibold text-white hover:bg-rose-700 disabled:opacity-40 cursor-pointer"
                >
                  {actionBusy && <Loader2 className="h-4 w-4 animate-spin" />}
                  {deleteMode === 'wipe-and-block' ? 'Wipe Data & Block' : 'Delete Permanently'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
