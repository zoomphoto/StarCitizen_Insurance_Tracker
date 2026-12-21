import {
  AlertCircle,
  Award,
  Check,
  CheckCircle2,
  ExternalLink,
  Link2,
  Loader2,
  Puzzle,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { CloudRsiMeta } from '../services/cloudSync';
import {
  abortRsiSync,
  buildPledgeReconcilePlan,
  checkRsiSession,
  pingExtension,
  syncRsiHangar,
  toRsiPledgeInfo,
  type PledgeReconcilePlan,
  type RsiSessionStatus,
} from '../services/rsiBridge';
import { fetchAllVehiclesCatalog, getCachedVehiclesCatalog } from '../services/wikiApi';
import type { RsiHangarSyncResult, RsiSyncProgress, TrackedShip } from '../types';

export interface RsiSyncApplyPayload {
  /** Existing ships whose `rsiPledge` should be attached/updated */
  markMatched: Array<{ shipId: string; pledge: NonNullable<TrackedShip['rsiPledge']> }>;
  /** New ships selected by the user to import from RSI Hangar (as Not Updated) */
  addShips: TrackedShip[];
  /** Existing ships to unmark because they were no longer in RSI Hangar */
  unmarkShipIds: string[];
  /** Metadata about the completed RSI sync */
  rsiMeta: CloudRsiMeta;
}

interface RsiHangarSyncModalProps {
  existingShips: TrackedShip[];
  lastRsiMeta?: CloudRsiMeta;
  onApplySync: (payload: RsiSyncApplyPayload) => void;
  onClose: () => void;
}

type ModalPhase = 'checking' | 'no-extension' | 'ready' | 'syncing' | 'review';

export function RsiHangarSyncModal({
  existingShips,
  lastRsiMeta,
  onApplySync,
  onClose,
}: RsiHangarSyncModalProps) {
  const [phase, setPhase] = useState<ModalPhase>('checking');
  const [extVersion, setExtVersion] = useState<string | undefined>();
  const [session, setSession] = useState<RsiSessionStatus | null>(null);
  const [progress, setProgress] = useState<RsiSyncProgress | null>(null);
  const [syncResult, setSyncResult] = useState<RsiHangarSyncResult | null>(null);
  const [plan, setPlan] = useState<PledgeReconcilePlan | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Review selections
  const [selectedMatchIds, setSelectedMatchIds] = useState<Set<string>>(new Set());
  const [selectedNewKeys, setSelectedNewKeys] = useState<Set<string>>(new Set());
  const [selectedUnmarkIds, setSelectedUnmarkIds] = useState<Set<string>>(new Set());

  const runDetection = useCallback(async () => {
    setPhase('checking');
    setErrorMsg(null);
    const ping = await pingExtension(900);
    if (!ping.installed) {
      setPhase('no-extension');
      return;
    }
    setExtVersion(ping.version);
    const sess = await checkRsiSession();
    setSession(sess);
    setPhase('ready');
  }, []);

  useEffect(() => {
    let cancelled = false;
    pingExtension(900).then(async (ping) => {
      if (cancelled) return;
      if (!ping.installed) {
        setPhase('no-extension');
        return;
      }
      setExtVersion(ping.version);
      const sess = await checkRsiSession();
      if (cancelled) return;
      setSession(sess);
      setPhase('ready');
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const handleStartSync = async () => {
    setErrorMsg(null);
    setProgress({
      page: 1,
      pledgesFound: 0,
      shipsFound: 0,
      status: 'Connecting to robertsspaceindustries.com/en/account/pledges…',
    });
    setPhase('syncing');

    // Warm Wiki vehicles catalog in parallel for accurate UUID/manufacturer matching
    const catalogPromise = fetchAllVehiclesCatalog().catch(() => getCachedVehiclesCatalog());

    const result = await syncRsiHangar((prog) => {
      setProgress(prog);
    });

    if (!result.loggedIn) {
      setSession((prev) => ({
        connected: true,
        loggedIn: false,
        version: prev?.version || extVersion,
        error: result.error,
      }));
      setErrorMsg(
        'You are not signed into robertsspaceindustries.com in this browser. Sign in to RSI first, then click Sync again.',
      );
      setPhase('ready');
      return;
    }

    if (result.error && result.ships.length === 0) {
      setErrorMsg(result.error);
      setPhase('ready');
      return;
    }

    const wikiCatalog = await catalogPromise;
    const reconcilePlan = buildPledgeReconcilePlan(result.ships, existingShips, wikiCatalog);

    setSyncResult(result);
    setPlan(reconcilePlan);
    setSelectedMatchIds(new Set(reconcilePlan.matched.map((m) => m.existingShip.id)));
    setSelectedNewKeys(new Set(reconcilePlan.newShips.map((n) => n.pledgeShip.key)));
    setSelectedUnmarkIds(new Set(reconcilePlan.missingFromHangar.map((s) => s.id)));
    setPhase('review');
  };

  const handleCancelSync = () => {
    abortRsiSync();
    setPhase('ready');
  };

  const toggleInSet = (
    setter: React.Dispatch<React.SetStateAction<Set<string>>>,
    value: string,
  ) => {
    setter((prev) => {
      const next = new Set(prev);
      if (next.has(value)) next.delete(value);
      else next.add(value);
      return next;
    });
  };

  const totalActions = useMemo(() => {
    return selectedMatchIds.size + selectedNewKeys.size + selectedUnmarkIds.size;
  }, [selectedMatchIds, selectedNewKeys, selectedUnmarkIds]);

  const handleApply = () => {
    if (!plan || !syncResult) return;
    const now = syncResult.syncedAt || new Date().toISOString();

    const markMatched = plan.matched
      .filter((m) => selectedMatchIds.has(m.existingShip.id))
      .map((m) => ({
        shipId: m.existingShip.id,
        pledge: toRsiPledgeInfo(m.pledgeShip, now),
      }));

    const addShips: TrackedShip[] = plan.newShips
      .filter((n) => selectedNewKeys.has(n.pledgeShip.key))
      .map((n, idx) => ({
        id: `rsi-${n.pledgeShip.pledgeId}-${idx}-${Date.now()}`,
        slug: '',
        shipUuid: n.shipUuid,
        name: n.resolvedName,
        manufacturer: n.manufacturer,
        role: n.role,
        savedAt: now,
        updatedAt: now,
        loadoutUpdated: false,
        rsiPledge: toRsiPledgeInfo(n.pledgeShip, now),
        items: [],
      }));

    const unmarkShipIds = plan.missingFromHangar
      .filter((s) => selectedUnmarkIds.has(s.id))
      .map((s) => s.id);

    onApplySync({
      markMatched,
      addShips,
      unmarkShipIds,
      rsiMeta: {
        handle: syncResult.handle || session?.handle,
        displayName: syncResult.displayName || session?.displayName,
        lastSyncedAt: now,
        pledgeCount: syncResult.totalPledges,
      },
    });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-fd-charcoal/75 p-4 backdrop-blur-xs">
      <div className="flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-[6px] border border-slate-200 bg-fd-cream-card shadow-2xl dark:border-fd-steel dark:bg-fd-carbon">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4 dark:border-fd-steel">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-[4px] border border-fd-vermilion/35 bg-fd-vermilion/12 text-fd-vermilion">
              <Link2 className="h-5 w-5" />
            </div>
            <div>
              <h2 className="font-display text-base font-bold uppercase tracking-[0.05em] text-fd-charcoal dark:text-fd-cream">
                RSI Hangar Sync
              </h2>
              <p className="text-xs text-fd-khaki-dark dark:text-fd-khaki">
                Paginate your RSI pledges, mark pledged ships in your fleet, and import missing ships.
              </p>
            </div>
          </div>
          <button
            onClick={() => {
              if (phase === 'syncing') abortRsiSync();
              onClose();
            }}
            className="rounded-[4px] p-2 text-fd-khaki hover:bg-fd-cream-subtle hover:text-fd-charcoal dark:hover:bg-fd-steel dark:hover:text-fd-cream cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-5 overflow-y-auto px-6 py-6">
          {errorMsg && (
            <div className="flex items-start gap-2.5 rounded-[4px] border border-fd-vermilion/50 border-l-4 border-l-fd-vermilion bg-fd-vermilion/10 px-4 py-3.5 text-sm text-fd-vermilion dark:text-fd-cream">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-fd-vermilion" />
              <span>{errorMsg}</span>
            </div>
          )}

          {phase === 'checking' && (
            <div className="flex flex-col items-center justify-center py-14 text-center">
              <Loader2 className="h-8 w-8 animate-spin text-fd-vermilion" />
              <p className="mt-3 font-display text-base font-bold uppercase tracking-[0.04em] text-fd-charcoal dark:text-fd-cream">
                Checking FleetDock Connect extension…
              </p>
              <p className="mt-1 text-sm text-fd-khaki-dark dark:text-fd-khaki">
                Verifying your companion extension and active RSI login session.
              </p>
            </div>
          )}

          {phase === 'no-extension' && (
            <div className="space-y-5">
              <div className="rounded-2xl border border-amber-200 bg-amber-50/70 p-5 dark:border-amber-500/30 dark:bg-amber-500/10">
                <div className="flex items-start gap-3">
                  <Puzzle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600 dark:text-amber-400" />
                  <div>
                    <h3 className="text-base font-bold text-slate-900 dark:text-white">
                      Install the Companion Chrome Extension
                    </h3>
                    <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
                      Just like Hangar Link Connect, browsers block websites from reading{' '}
                      <code className="rounded bg-white/80 px-1.5 py-0.5 font-mono text-xs dark:bg-slate-800">
                        robertsspaceindustries.com
                      </code>{' '}
                      directly. The companion extension lives right in this repository’s{' '}
                      <code className="rounded bg-white/80 px-1.5 py-0.5 font-mono text-xs dark:bg-slate-800">
                        extension/
                      </code>{' '}
                      folder and uses your existing Chrome RSI login (your RSI password is never
                      touched).
                    </p>
                  </div>
                </div>
              </div>

              <ol className="space-y-3 rounded-2xl border border-slate-200 bg-slate-50/70 p-5 text-sm text-slate-700 dark:border-slate-800 dark:bg-slate-800/50 dark:text-slate-300">
                <li className="flex gap-3">
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-slate-900 text-xs font-bold text-white dark:bg-amber-500 dark:text-slate-950">
                    1
                  </span>
                  <span>
                    Open <code className="font-mono font-semibold">chrome://extensions</code> in
                    Chrome (or Edge/Brave) and turn on <strong>Developer mode</strong> in the top
                    right.
                  </span>
                </li>
                <li className="flex gap-3">
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-slate-900 text-xs font-bold text-white dark:bg-amber-500 dark:text-slate-950">
                    2
                  </span>
                  <span>
                    Click <strong>Load unpacked</strong> and select the{' '}
                    <code className="font-mono font-semibold">extension</code> folder inside your{' '}
                    <code className="font-mono">StarCitizen_Insurance_Tracker</code> project.
                  </span>
                </li>
                <li className="flex gap-3">
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-slate-900 text-xs font-bold text-white dark:bg-amber-500 dark:text-slate-950">
                    3
                  </span>
                  <span>
                    Refresh this tab (or click <strong>Re-check Connection</strong> below) while
                    logged into{' '}
                    <a
                      href="https://robertsspaceindustries.com/en/account/pledges"
                      target="_blank"
                      rel="noreferrer"
                      className="font-semibold text-amber-700 underline hover:text-amber-600 dark:text-amber-400"
                    >
                      RSI My Hangar
                    </a>
                    .
                  </span>
                </li>
              </ol>

              <div className="flex flex-wrap items-center justify-end gap-3">
                <a
                  href="https://robertsspaceindustries.com/en/account/pledges"
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                >
                  <ExternalLink className="h-4 w-4" />
                  Open RSI Hangar
                </a>
                <button
                  onClick={() => void runDetection()}
                  className="inline-flex items-center gap-2 rounded-xl bg-slate-900 px-5 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 dark:bg-amber-500 dark:text-slate-950 dark:hover:bg-amber-400 cursor-pointer"
                >
                  <RefreshCw className="h-4 w-4" />
                  Re-check Connection
                </button>
              </div>
            </div>
          )}

          {phase === 'ready' && (
            <div className="space-y-5">
              {/* Connection Status Card */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="rounded-2xl border border-emerald-200 bg-emerald-50/70 p-4 dark:border-emerald-500/30 dark:bg-emerald-500/10">
                  <div className="flex items-center gap-2 text-sm font-semibold text-emerald-900 dark:text-emerald-200">
                    <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                    Extension Connected
                  </div>
                  <p className="mt-1 text-xs text-emerald-800/80 dark:text-emerald-300/80">
                    FleetDock Connect v{extVersion || '1.0.0'} is active on this page.
                  </p>
                </div>

                <div
                  className={`rounded-2xl border p-4 ${
                    session?.loggedIn
                      ? 'border-emerald-200 bg-emerald-50/70 dark:border-emerald-500/30 dark:bg-emerald-500/10'
                      : 'border-amber-200 bg-amber-50/70 dark:border-amber-500/30 dark:bg-amber-500/10'
                  }`}
                >
                  <div
                    className={`flex items-center gap-2 text-sm font-semibold ${
                      session?.loggedIn
                        ? 'text-emerald-900 dark:text-emerald-200'
                        : 'text-amber-900 dark:text-amber-200'
                    }`}
                  >
                    {session?.loggedIn ? (
                      <ShieldCheck className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                    ) : (
                      <AlertCircle className="h-4 w-4 text-amber-600 dark:text-amber-400" />
                    )}
                    {session?.loggedIn
                      ? `RSI Signed In${session.handle ? ` (@${session.handle})` : ''}`
                      : 'Not Signed Into RSI'}
                  </div>
                  <p
                    className={`mt-1 text-xs ${
                      session?.loggedIn
                        ? 'text-emerald-800/80 dark:text-emerald-300/80'
                        : 'text-amber-800/80 dark:text-amber-300/80'
                    }`}
                  >
                    {session?.loggedIn
                      ? 'Ready to paginate your RSI pledges on demand.'
                      : 'Sign in on robertsspaceindustries.com first, then re-check.'}
                  </p>
                </div>
              </div>

              {lastRsiMeta?.lastSyncedAt && (
                <div className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-800/50 dark:text-slate-400">
                  Last synced{' '}
                  <strong>{new Date(lastRsiMeta.lastSyncedAt).toLocaleString()}</strong>
                  {lastRsiMeta.handle ? ` (@${lastRsiMeta.handle})` : ''}
                  {typeof lastRsiMeta.pledgeCount === 'number'
                    ? ` · ${lastRsiMeta.pledgeCount} pledges scanned`
                    : ''}
                </div>
              )}

              <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-5 dark:border-slate-800 dark:bg-slate-800/40">
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  What happens when you sync?
                </h3>
                <ul className="mt-2 space-y-1.5 text-sm text-slate-600 dark:text-slate-300">
                  <li>
                    • Paginates{' '}
                    <code className="font-mono text-xs">
                      robertsspaceindustries.com/en/account/pledges?page=1..N
                    </code>{' '}
                    automatically.
                  </li>
                  <li>
                    • Matches ships already in your fleet and marks them as{' '}
                    <strong>In RSI Hangar (Pledged)</strong> with pledge title &amp; insurance.
                  </li>
                  <li>
                    • Lets you review and pick which missing pledged ships to add to your fleet (as{' '}
                    <em>Not Updated</em> until you scan a loadout screenshot).
                  </li>
                </ul>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <div className="flex items-center gap-2">
                  <a
                    href="https://robertsspaceindustries.com/en/account/pledges"
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                  >
                    <ExternalLink className="h-4 w-4" />
                    Open RSI Hangar
                  </a>
                  <button
                    onClick={() => void runDetection()}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 cursor-pointer"
                  >
                    <RefreshCw className="h-4 w-4" />
                    Re-check
                  </button>
                </div>

                <button
                  onClick={() => void handleStartSync()}
                  className="inline-flex items-center gap-2 rounded-xl bg-slate-900 px-5 py-2.5 text-sm font-semibold text-white shadow-xs transition hover:bg-slate-800 dark:bg-amber-500 dark:text-slate-950 dark:hover:bg-amber-400 cursor-pointer"
                >
                  <Sparkles className="h-4 w-4 text-amber-400 dark:text-slate-950" />
                  Pull &amp; Paginate RSI Hangar
                </button>
              </div>
            </div>
          )}

          {phase === 'syncing' && (
            <div className="flex flex-col items-center justify-center py-12 text-center">
              <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-amber-50 text-amber-600 dark:bg-amber-500/15 dark:text-amber-400">
                <Loader2 className="h-7 w-7 animate-spin" />
              </div>
              <h3 className="mt-4 text-lg font-bold text-slate-900 dark:text-white">
                {progress?.status || 'Scanning RSI Hangar…'}
              </h3>
              <p className="mt-1.5 text-sm text-slate-500 dark:text-slate-400">
                Page {progress?.page || 1}
                {progress?.totalPages ? ` of ${progress.totalPages}` : ''} ·{' '}
                {progress?.pledgesFound || 0} pledges · {progress?.shipsFound || 0} ships found
              </p>

              {progress?.totalPages && progress.totalPages > 1 && (
                <div className="mt-5 h-2 w-full max-w-sm overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
                  <div
                    className="h-full rounded-full bg-amber-500 transition-all duration-300"
                    style={{
                      width: `${Math.min(100, Math.round((progress.page / progress.totalPages) * 100))}%`,
                    }}
                  />
                </div>
              )}

              <button
                onClick={handleCancelSync}
                className="mt-6 rounded-xl border border-slate-300 px-4 py-2 text-sm font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800 cursor-pointer"
              >
                Cancel
              </button>
            </div>
          )}

          {phase === 'review' && plan && syncResult && (
            <div className="space-y-6">
              {/* Scan Summary Strip */}
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-emerald-200 bg-emerald-50/70 px-5 py-3.5 text-sm text-emerald-900 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-200">
                <div className="flex items-center gap-2.5 font-semibold">
                  <CheckCircle2 className="h-5 w-5 text-emerald-600 dark:text-emerald-400" />
                  <span>
                    Scanned {syncResult.pagesScanned}{' '}
                    {syncResult.pagesScanned === 1 ? 'page' : 'pages'} · {syncResult.totalPledges}{' '}
                    pledges · {syncResult.ships.length} pledged{' '}
                    {syncResult.ships.length === 1 ? 'ship' : 'ships'}
                    {syncResult.handle ? ` (@${syncResult.handle})` : ''}
                  </span>
                </div>
                <button
                  onClick={() => void handleStartSync()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-white/80 px-3 py-1.5 text-xs font-semibold text-emerald-900 hover:bg-white dark:bg-slate-800 dark:text-emerald-300 cursor-pointer"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  Rescan
                </button>
              </div>

              {syncResult.ships.length === 0 && (
                <div className="rounded-2xl border border-slate-200 bg-slate-50 p-6 text-center text-sm text-slate-600 dark:border-slate-800 dark:bg-slate-800/50 dark:text-slate-300">
                  No ships or vehicles were found inside your RSI Hangar pledges.
                </div>
              )}

              {/* Section 1: Matched Fleet Ships */}
              {plan.matched.length > 0 && (
                <div>
                  <div className="mb-2.5 flex items-center justify-between">
                    <h3 className="text-sm font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                      Matched in Your Fleet ({plan.matched.length})
                    </h3>
                    <button
                      onClick={() =>
                        setSelectedMatchIds(
                          selectedMatchIds.size === plan.matched.length
                            ? new Set()
                            : new Set(plan.matched.map((m) => m.existingShip.id)),
                        )
                      }
                      className="text-xs font-semibold text-amber-700 hover:underline dark:text-amber-400 cursor-pointer"
                    >
                      {selectedMatchIds.size === plan.matched.length
                        ? 'Deselect all'
                        : 'Select all'}
                    </button>
                  </div>

                  <div className="divide-y divide-slate-100 overflow-hidden rounded-2xl border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
                    {plan.matched.map(({ existingShip, pledgeShip, alreadyMarked }) => {
                      const checked = selectedMatchIds.has(existingShip.id);
                      return (
                        <label
                          key={existingShip.id}
                          className="flex items-start gap-3 px-4 py-3.5 hover:bg-slate-50 dark:hover:bg-slate-800/50 cursor-pointer"
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleInSet(setSelectedMatchIds, existingShip.id)}
                            className="mt-1 h-4 w-4 rounded border-slate-300 text-amber-600 focus:ring-amber-500 dark:border-slate-700 dark:bg-slate-800"
                          />
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-semibold text-slate-900 dark:text-white">
                                {existingShip.name}
                              </span>
                              <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-900 dark:bg-amber-500/15 dark:text-amber-300">
                                <Award className="h-3 w-3" />
                                {alreadyMarked ? 'Refresh Pledge' : 'Mark as Pledged'}
                              </span>
                              {pledgeShip.insurance && (
                                <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-medium text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300">
                                  {pledgeShip.insurance}
                                </span>
                              )}
                            </div>
                            <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                              RSI Pledge: {pledgeShip.pledgeName}
                              {pledgeShip.pledgeDate ? ` · ${pledgeShip.pledgeDate}` : ''}
                            </div>
                          </div>
                        </label>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Section 2: New Ships Found in RSI Hangar */}
              {plan.newShips.length > 0 && (
                <div>
                  <div className="mb-2.5 flex items-center justify-between">
                    <h3 className="text-sm font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                      New Pledged Ships to Add ({plan.newShips.length})
                    </h3>
                    <button
                      onClick={() =>
                        setSelectedNewKeys(
                          selectedNewKeys.size === plan.newShips.length
                            ? new Set()
                            : new Set(plan.newShips.map((n) => n.pledgeShip.key)),
                        )
                      }
                      className="text-xs font-semibold text-amber-700 hover:underline dark:text-amber-400 cursor-pointer"
                    >
                      {selectedNewKeys.size === plan.newShips.length
                        ? 'Deselect all'
                        : 'Select all'}
                    </button>
                  </div>

                  <div className="divide-y divide-slate-100 overflow-hidden rounded-2xl border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
                    {plan.newShips.map((candidate) => {
                      const checked = selectedNewKeys.has(candidate.pledgeShip.key);
                      return (
                        <label
                          key={candidate.pledgeShip.key}
                          className="flex items-start gap-3 px-4 py-3.5 hover:bg-slate-50 dark:hover:bg-slate-800/50 cursor-pointer"
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleInSet(setSelectedNewKeys, candidate.pledgeShip.key)}
                            className="mt-1 h-4 w-4 rounded border-slate-300 text-amber-600 focus:ring-amber-500 dark:border-slate-700 dark:bg-slate-800"
                          />
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-semibold text-slate-900 dark:text-white">
                                {candidate.resolvedName}
                              </span>
                              <span className="rounded-full bg-sky-100 px-2 py-0.5 text-xs font-semibold text-sky-800 dark:bg-sky-500/15 dark:text-sky-300">
                                Add as Not Updated
                              </span>
                              {candidate.pledgeShip.insurance && (
                                <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-medium text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300">
                                  {candidate.pledgeShip.insurance}
                                </span>
                              )}
                            </div>
                            <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                              {candidate.role} · {candidate.manufacturer} · Pledge:{' '}
                              {candidate.pledgeShip.pledgeName}
                            </div>
                          </div>
                        </label>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Section 3: Previously Pledged Ships No Longer in RSI Hangar */}
              {plan.missingFromHangar.length > 0 && (
                <div>
                  <h3 className="mb-2.5 text-sm font-bold uppercase tracking-wider text-rose-600 dark:text-rose-400">
                    No Longer Found in RSI Hangar ({plan.missingFromHangar.length})
                  </h3>
                  <div className="divide-y divide-slate-100 overflow-hidden rounded-2xl border border-rose-200 dark:divide-slate-800 dark:border-rose-500/30">
                    {plan.missingFromHangar.map((ship) => {
                      const checked = selectedUnmarkIds.has(ship.id);
                      return (
                        <label
                          key={ship.id}
                          className="flex items-start gap-3 px-4 py-3.5 hover:bg-rose-50/40 dark:hover:bg-rose-500/10 cursor-pointer"
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleInSet(setSelectedUnmarkIds, ship.id)}
                            className="mt-1 h-4 w-4 rounded border-slate-300 text-rose-600 focus:ring-rose-500 dark:border-slate-700 dark:bg-slate-800"
                          />
                          <div className="min-w-0 flex-1">
                            <div className="font-semibold text-slate-900 dark:text-white">
                              {ship.name}
                            </div>
                            <div className="text-xs text-slate-500 dark:text-slate-400">
                              Previously linked to “{ship.rsiPledge?.pledgeName}”. Check to remove
                              the Pledged badge (keeps your loadout in FleetDock).
                            </div>
                          </div>
                        </label>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer for Review Phase */}
        {phase === 'review' && plan && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 bg-slate-50/80 px-6 py-4 dark:border-slate-800 dark:bg-slate-900/90">
            <div className="text-sm text-slate-600 dark:text-slate-400">
              {selectedMatchIds.size} marked pledged · {selectedNewKeys.size} new{' '}
              {selectedNewKeys.size === 1 ? 'ship' : 'ships'} to add
              {selectedUnmarkIds.size > 0 ? ` · ${selectedUnmarkIds.size} unmarked` : ''}
            </div>
            <div className="flex items-center gap-2.5">
              <button
                onClick={onClose}
                className="rounded-[4px] border border-slate-300 bg-fd-cream-card px-4 py-2 font-display text-xs font-semibold uppercase tracking-[0.05em] text-fd-charcoal hover:bg-fd-cream-subtle dark:border-fd-steel dark:bg-fd-steel dark:text-fd-cream cursor-pointer"
              >
                Cancel
              </button>
              <button
                onClick={handleApply}
                disabled={totalActions === 0}
                className="inline-flex items-center gap-2 rounded-[4px] bg-fd-vermilion px-5 py-2 font-display text-xs font-bold uppercase tracking-[0.06em] text-fd-cream shadow-xs transition hover:bg-fd-vermilion-hover disabled:opacity-50 cursor-pointer"
              >
                <Check className="h-4 w-4" />
                Apply Hangar Sync
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
