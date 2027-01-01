import {
  Activity,
  AlertTriangle,
  Award,
  Check,
  CheckCircle2,
  Clock,
  Coins,
  Compass,
  Copy,
  ExternalLink,
  Gauge,
  MapPin,
  Monitor,
  Navigation,
  Package,
  Pin,
  Radio,
  RefreshCw,
  RotateCcw,
  Route,
  Settings,
  Shield,
  Sparkles,
  Terminal,
  Trash2,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import {
  buildOptimizedRoute,
  enrichLiveMissions,
  type EnrichedLiveMission,
} from '../services/missionOptimizer';
import { buildAppUrl, type LiveTelemetryTab } from '../services/router';
import {
  DEFAULT_COMPANION_PORT,
  loadCompanionPrefs,
  sanitizeCompanionPort,
  saveCompanionPrefs,
  useTelemetryBridge,
  type CompanionMissionSort,
} from '../services/telemetryBridge';
import type {
  BlueprintDefinition,
  MissionDefinition,
  OwnedBlueprintEntry,
} from '../types';

interface LiveTelemetryViewProps {
  activeTab: LiveTelemetryTab;
  missions: MissionDefinition[];
  blueprints: BlueprintDefinition[];
  missionSlugById: Map<string, string>;
  ownedBlueprints: Record<string, OwnedBlueprintEntry>;
  huntingBlueprints: string[];
  onChangeTab: (tab: LiveTelemetryTab) => void;
  onOpenMission: (mission: MissionDefinition) => void;
  onOpenBlueprint: (blueprintId: string) => void;
}

function formatCountdown(endsAtMs: number | null, nowMs: number): { text: string; urgent: boolean } | null {
  if (!endsAtMs) return null;
  const diffSec = Math.floor((endsAtMs - nowMs) / 1000);
  if (diffSec <= 0) return { text: 'EXPIRED', urgent: true };
  const h = Math.floor(diffSec / 3600);
  const m = Math.floor((diffSec % 3600) / 60);
  const s = diffSec % 60;
  const pad = (v: number) => String(v).padStart(2, '0');
  const text = h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
  return { text, urgent: diffSec < 900 };
}

function formatDistanceMeters(m: number | null): string {
  if (m === null || !Number.isFinite(m)) return '';
  if (m >= 1_000_000) return `${(m / 1_000_000).toFixed(1)} Mm`;
  if (m >= 1_000) return `${Math.round(m / 1_000)} km`;
  return `${Math.round(m)} m`;
}

export function LiveTelemetryView({
  activeTab,
  missions,
  blueprints,
  missionSlugById,
  ownedBlueprints,
  huntingBlueprints,
  onChangeTab,
  onOpenMission,
  onOpenBlueprint,
}: LiveTelemetryViewProps) {
  const [prefs, setPrefs] = useState(() => loadCompanionPrefs());
  const [portInput, setPortInput] = useState(() => String(prefs.port));
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const { linkState, snapshot, lastError, sendCommand, reconnectNow } = useTelemetryBridge(
    prefs.autoConnect,
    prefs.port,
  );

  // Tick 1s timer so mission countdown clocks stay live
  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  const enrichedMissions = useMemo(
    () =>
      enrichLiveMissions(
        snapshot?.missions ?? [],
        snapshot?.location ?? null,
        missions,
        missionSlugById,
        blueprints,
        ownedBlueprints,
        huntingBlueprints,
        nowMs,
      ),
    [snapshot, missions, missionSlugById, blueprints, ownedBlueprints, huntingBlueprints, nowMs],
  );

  const trackedItem = useMemo(
    () =>
      enrichedMissions.find(
        (m) => m.live.key === snapshot?.tracked_contract_key && m.live.status === 'active',
      ) ?? enrichedMissions.find((m) => m.live.is_tracked && m.live.status === 'active'),
    [enrichedMissions, snapshot?.tracked_contract_key],
  );

  const sortedQueue = useMemo(() => {
    const sort = snapshot?.mission_sort ?? 'location';
    return [...enrichedMissions].sort((a, b) => {
      if (a.live.status !== b.live.status) return a.live.status === 'active' ? -1 : 1;
      if (a.live.pinned !== b.live.pinned) return a.live.pinned ? -1 : 1;
      if (sort === 'deadline') {
        const ta = a.live.ends_at_unix_ms ?? Number.MAX_SAFE_INTEGER;
        const tb = b.live.ends_at_unix_ms ?? Number.MAX_SAFE_INTEGER;
        if (ta !== tb) return ta - tb;
      } else if (sort === 'location') {
        if (a.proximityTier !== b.proximityTier) return a.proximityTier - b.proximityTier;
        const ta = a.live.ends_at_unix_ms ?? Number.MAX_SAFE_INTEGER;
        const tb = b.live.ends_at_unix_ms ?? Number.MAX_SAFE_INTEGER;
        if (ta !== tb) return ta - tb;
      }
      return b.live.last_seen_ms - a.live.last_seen_ms;
    });
  }, [enrichedMissions, snapshot?.mission_sort]);

  const routeStops = useMemo(() => buildOptimizedRoute(enrichedMissions), [enrichedMissions]);

  const activeMissions = useMemo(
    () => enrichedMissions.filter((m) => m.live.status === 'active'),
    [enrichedMissions],
  );

  const totals = useMemo(() => {
    let estUec = 0;
    let totalRep = 0;
    let totalScu = 0;
    let huntedBps = 0;
    for (const item of activeMissions) {
      estUec += item.estimatedPayoutUec ?? 0;
      totalRep += item.repTotal;
      totalScu += item.haulingMaxScu ?? 0;
      huntedBps += item.huntedBlueprints.length;
    }
    return { estUec, totalRep, totalScu, huntedBps };
  }, [activeMissions]);

  const xeneonUrl = `http://127.0.0.1:${prefs.port}/xeneon`;

  const handleSaveConnection = () => {
    const cleanPort = sanitizeCompanionPort(portInput);
    setPortInput(String(cleanPort));
    const next = { ...prefs, port: cleanPort };
    setPrefs(next);
    saveCompanionPrefs(next.port, next.autoConnect);
    reconnectNow();
  };

  const handleToggleAutoConnect = () => {
    const next = { ...prefs, autoConnect: !prefs.autoConnect };
    setPrefs(next);
    saveCompanionPrefs(next.port, next.autoConnect);
  };

  const handleCopyXeneonUrl = async () => {
    try {
      await navigator.clipboard.writeText(xeneonUrl);
      setCopiedUrl(true);
      window.setTimeout(() => setCopiedUrl(false), 2000);
    } catch {
      // ignore clipboard errors
    }
  };

  const renderStatusPill = () => {
    if (linkState !== 'connected' || !snapshot) {
      return (
        <span className="inline-flex items-center gap-1.5 rounded-[3px] border border-slate-300 bg-fd-cream-subtle px-2.5 py-1 font-mono text-[11px] font-bold uppercase tracking-[0.06em] text-slate-600 dark:border-fd-steel dark:bg-fd-charcoal dark:text-fd-khaki">
          <WifiOff className="h-3.5 w-3.5 text-fd-vermilion" />
          {linkState === 'connecting' ? 'Searching for Companion...' : 'Companion Offline'}
        </span>
      );
    }
    if (snapshot.connection_status === 'connected') {
      return (
        <span className="inline-flex items-center gap-1.5 rounded-[3px] border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-1 font-mono text-[11px] font-bold uppercase tracking-[0.06em] text-emerald-700 dark:text-emerald-300">
          <span className="h-2 w-2 rounded-full bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.8)]" />
          SC 5.0 Live
        </span>
      );
    }
    if (snapshot.connection_status === 'demo') {
      return (
        <span className="inline-flex items-center gap-1.5 rounded-[3px] border border-sky-500/40 bg-sky-500/10 px-2.5 py-1 font-mono text-[11px] font-bold uppercase tracking-[0.06em] text-sky-700 dark:text-sky-300">
          <span className="h-2 w-2 rounded-full bg-sky-400 shadow-[0_0_8px_rgba(56,189,248,0.8)]" />
          Demo Simulator
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1.5 rounded-[3px] border border-amber-500/40 bg-amber-500/10 px-2.5 py-1 font-mono text-[11px] font-bold uppercase tracking-[0.06em] text-amber-700 dark:text-amber-300">
        <AlertTriangle className="h-3.5 w-3.5" />
        {snapshot.connection_status.replace(/_/g, ' ')}
      </span>
    );
  };

  const renderMissionCardBadges = (item: EnrichedLiveMission) => (
    <div className="mt-2 flex flex-wrap items-center gap-1.5">
      {item.live.giver_name && (
        <span className="rounded-[2px] border border-fd-olive/40 bg-fd-olive/15 px-2 py-0.5 font-mono text-[11px] font-semibold text-fd-olive dark:border-fd-olive-light/40 dark:text-[#D8E2BF]">
          {item.live.giver_name}
        </span>
      )}
      <span
        className={`rounded-[2px] border px-2 py-0.5 font-mono text-[11px] font-semibold ${
          item.proximityTier <= 1
            ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
            : 'border-sky-500/35 bg-sky-500/10 text-sky-700 dark:text-sky-300'
        }`}
      >
        <MapPin className="mr-1 inline h-3 w-3" />
        {item.proximityLabel}
      </span>
      {item.estimatedPayoutUec !== null && (
        <span className="rounded-[2px] border border-amber-500/35 bg-amber-500/10 px-2 py-0.5 font-mono text-[11px] font-semibold tabular-nums text-amber-800 dark:text-amber-200">
          <Coins className="mr-1 inline h-3 w-3" />
          {item.payoutLabel}
        </span>
      )}
      {item.repTotal > 0 && (
        <span className="rounded-[2px] border border-slate-300 bg-fd-cream-subtle px-2 py-0.5 font-mono text-[11px] font-semibold tabular-nums text-slate-700 dark:border-fd-steel dark:bg-fd-steel/70 dark:text-fd-cream">
          <Award className="mr-1 inline h-3 w-3 text-fd-vermilion" />+{item.repTotal} Rep
        </span>
      )}
      {item.haulingMaxScu !== null && item.haulingMaxScu > 0 && (
        <span className="rounded-[2px] border border-slate-300 bg-fd-cream-subtle px-2 py-0.5 font-mono text-[11px] font-semibold tabular-nums text-slate-700 dark:border-fd-steel dark:bg-fd-steel/70 dark:text-fd-cream">
          <Package className="mr-1 inline h-3 w-3" />
          {item.haulingMaxScu} SCU
        </span>
      )}
      {item.huntedBlueprints.map((bp) => (
        <button
          key={bp.id}
          type="button"
          onClick={() => onOpenBlueprint(bp.id)}
          className="inline-flex items-center gap-1 rounded-[2px] border border-fd-vermilion/50 bg-fd-vermilion/15 px-2 py-0.5 font-mono text-[11px] font-bold text-fd-vermilion hover:bg-fd-vermilion/25 cursor-pointer"
        >
          <Sparkles className="h-3 w-3" />
          Hunted BP: {bp.name}
        </button>
      ))}
      {item.huntedBlueprints.length === 0 && item.unownedBlueprints.length > 0 && (
        <span className="rounded-[2px] border border-purple-500/35 bg-purple-500/10 px-2 py-0.5 font-mono text-[11px] font-semibold text-purple-700 dark:text-purple-300">
          {item.unownedBlueprints.length} Unowned BP Drop{item.unownedBlueprints.length > 1 ? 's' : ''}
        </span>
      )}
    </div>
  );

  return (
    <div className="space-y-5">
      {/* Live Telemetry Top Strip */}
      <section className="rounded-[6px] border border-slate-200 bg-fd-cream-card p-4 shadow-xs dark:border-fd-steel dark:bg-fd-carbon sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2.5">
              <Radio className="h-5 w-5 text-fd-vermilion" />
              <h1 className="font-display text-xl font-bold uppercase tracking-[0.06em] text-fd-charcoal dark:text-fd-cream">
                Live Telemetry &amp; Mission Optimizer
              </h1>
              {renderStatusPill()}
              {snapshot?.pilot?.handle && (
                <span className="rounded-[3px] border border-slate-200 bg-fd-cream-subtle px-2 py-0.5 font-mono text-[11px] font-bold text-fd-charcoal dark:border-fd-steel dark:bg-fd-charcoal dark:text-fd-cream">
                  {snapshot.pilot.handle}
                </span>
              )}
              {linkState === 'connected' && snapshot && (
                <span
                  title="FleetDock only receives updates when a major event occurs (contracts, actions, location, aUEC, ship/quantum state) rather than 20 Hz frame ticks."
                  className="rounded-[3px] border border-slate-200 bg-fd-cream-subtle px-2 py-0.5 font-mono text-[10px] font-semibold text-slate-600 dark:border-fd-steel dark:bg-fd-charcoal dark:text-fd-khaki"
                >
                  Event Sync #{snapshot.major_event_seq}
                  {snapshot.last_event_reason ? ` · ${snapshot.last_event_reason}` : ''}
                </span>
              )}
            </div>
            <p className="mt-1.5 text-xs text-slate-600 dark:text-fd-khaki">
              {snapshot?.connection_message ||
                'Connect the FleetDock Rust Companion app on your PC to stream Star Citizen 5.0 telemetry, match active contracts against FleetDock’s catalog, and drive your Corsair Xeneon Edge.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {snapshot?.demo_mode && (
              <>
                <button
                  type="button"
                  onClick={() => sendCommand({ action: 'cycle_demo_mission' })}
                  className="inline-flex items-center gap-1.5 rounded-[4px] border border-sky-500/40 bg-sky-500/10 px-3 py-1.5 font-display text-xs font-bold uppercase tracking-[0.05em] text-sky-700 hover:bg-sky-500/20 dark:text-sky-300 cursor-pointer"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  Next Demo Contract
                </button>
                <button
                  type="button"
                  onClick={() => sendCommand({ action: 'simulate_complete_tracked' })}
                  className="inline-flex items-center gap-1.5 rounded-[4px] border border-fd-olive-light/50 bg-fd-olive/20 px-3 py-1.5 font-display text-xs font-bold uppercase tracking-[0.05em] text-fd-olive hover:bg-fd-olive/30 dark:text-[#D8E2BF] cursor-pointer"
                >
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  Sim Complete
                </button>
              </>
            )}
            <a
              href={xeneonUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 rounded-[4px] border border-slate-300 bg-fd-cream-subtle px-3 py-1.5 font-display text-xs font-bold uppercase tracking-[0.05em] text-fd-charcoal hover:bg-slate-200/70 dark:border-fd-steel dark:bg-fd-steel dark:text-fd-cream dark:hover:bg-fd-steel/80"
            >
              <Monitor className="h-3.5 w-3.5 text-fd-vermilion" />
              Xeneon View
              <ExternalLink className="h-3 w-3 opacity-70" />
            </a>
            <button
              type="button"
              onClick={reconnectNow}
              className="inline-flex items-center gap-1.5 rounded-[4px] bg-fd-vermilion px-3 py-1.5 font-display text-xs font-bold uppercase tracking-[0.06em] text-fd-cream hover:bg-fd-vermilion-hover cursor-pointer"
            >
              <Wifi className="h-3.5 w-3.5" />
              Reconnect
            </button>
          </div>
        </div>

        {/* Live Ship / Location / Economy Strip when connected */}
        {linkState === 'connected' && snapshot && (
          <div className="mt-4 grid grid-cols-1 gap-3 border-t border-slate-200 pt-4 dark:border-fd-steel md:grid-cols-2 xl:grid-cols-4">
            {/* Location */}
            <div className="rounded-[4px] border border-slate-200 bg-fd-cream-subtle/60 p-3 dark:border-fd-steel dark:bg-fd-charcoal">
              <div className="flex items-center justify-between">
                <span className="font-mono text-[10px] font-bold uppercase tracking-[0.08em] text-slate-500 dark:text-fd-khaki">
                  Live Location
                </span>
                <div className="flex items-center gap-1">
                  {snapshot.location?.armistice_zone && (
                    <span className="rounded-[2px] bg-fd-olive/25 px-1.5 py-0.5 font-mono text-[10px] font-bold text-fd-olive dark:text-[#D8E2BF]">
                      ARMISTICE
                    </span>
                  )}
                  {snapshot.pilot && snapshot.pilot.crime_stat > 0 && (
                    <span className="rounded-[2px] bg-fd-vermilion/20 px-1.5 py-0.5 font-mono text-[10px] font-bold text-fd-vermilion">
                      CS {snapshot.pilot.crime_stat}
                    </span>
                  )}
                </div>
              </div>
              <div className="mt-1.5 flex items-center gap-1.5 font-display text-sm font-bold text-fd-charcoal dark:text-fd-cream">
                <Compass className="h-4 w-4 shrink-0 text-fd-vermilion" />
                <span className="truncate">
                  {snapshot.location?.summary || 'Unknown Location'}
                </span>
              </div>
              {snapshot.location?.jurisdiction && (
                <div className="mt-1 font-mono text-[11px] text-slate-500 dark:text-fd-khaki">
                  {snapshot.location.jurisdiction}
                </div>
              )}
            </div>

            {/* Active Ship */}
            <div className="rounded-[4px] border border-slate-200 bg-fd-cream-subtle/60 p-3 dark:border-fd-steel dark:bg-fd-charcoal">
              <div className="flex items-center justify-between">
                <span className="font-mono text-[10px] font-bold uppercase tracking-[0.08em] text-slate-500 dark:text-fd-khaki">
                  Active Vehicle
                </span>
                {snapshot.vehicle?.master_mode && (
                  <span className="rounded-[2px] bg-fd-vermilion/15 px-1.5 py-0.5 font-mono text-[10px] font-bold text-fd-vermilion">
                    {snapshot.vehicle.master_mode}
                  </span>
                )}
              </div>
              <div className="mt-1.5 truncate font-display text-sm font-bold text-fd-charcoal dark:text-fd-cream">
                {snapshot.vehicle?.name || snapshot.pilot?.locomotion || 'On Foot'}
              </div>
              <div className="mt-1.5 flex flex-wrap items-center gap-3 font-mono text-[11px] tabular-nums text-slate-600 dark:text-fd-khaki">
                <span>
                  <Shield className="mr-1 inline h-3 w-3 text-sky-400" />
                  {snapshot.vehicle?.shield_pct !== null && snapshot.vehicle?.shield_pct !== undefined
                    ? `${Math.round(snapshot.vehicle.shield_pct)}%`
                    : '--'}
                </span>
                <span>
                  <Activity className="mr-1 inline h-3 w-3 text-emerald-400" />
                  Hull{' '}
                  {snapshot.vehicle?.health_pct !== null && snapshot.vehicle?.health_pct !== undefined
                    ? `${Math.round(snapshot.vehicle.health_pct)}%`
                    : '--'}
                </span>
                <span>
                  <Gauge className="mr-1 inline h-3 w-3 text-amber-400" />
                  {snapshot.vehicle?.speed_mps !== null && snapshot.vehicle?.speed_mps !== undefined
                    ? `${Math.round(snapshot.vehicle.speed_mps)} m/s`
                    : '--'}
                </span>
              </div>
            </div>

            {/* Quantum Drive */}
            <div className="rounded-[4px] border border-slate-200 bg-fd-cream-subtle/60 p-3 dark:border-fd-steel dark:bg-fd-charcoal">
              <div className="flex items-center justify-between">
                <span className="font-mono text-[10px] font-bold uppercase tracking-[0.08em] text-slate-500 dark:text-fd-khaki">
                  Quantum Drive
                </span>
                <span className="rounded-[2px] bg-sky-500/15 px-1.5 py-0.5 font-mono text-[10px] font-bold text-sky-700 dark:text-sky-300">
                  {snapshot.vehicle?.quantum?.state || 'OFFLINE'}
                </span>
              </div>
              <div className="mt-1.5 flex items-center gap-1.5 truncate font-display text-sm font-bold text-fd-charcoal dark:text-fd-cream">
                <Navigation className="h-3.5 w-3.5 shrink-0 text-sky-400" />
                <span className="truncate">
                  {snapshot.vehicle?.quantum?.destination || 'No Destination'}
                </span>
              </div>
              <div className="mt-1 font-mono text-[11px] tabular-nums text-slate-500 dark:text-fd-khaki">
                {snapshot.vehicle?.quantum?.eta_seconds
                  ? `ETA ${Math.ceil(snapshot.vehicle.quantum.eta_seconds)}s • ${formatDistanceMeters(snapshot.vehicle.quantum.remaining_distance_m)}`
                  : snapshot.vehicle?.quantum_pct !== null &&
                      snapshot.vehicle?.quantum_pct !== undefined
                    ? `QT Fuel ${Math.round(snapshot.vehicle.quantum_pct)}% • H2 ${Math.round(snapshot.vehicle.hydrogen_pct ?? 0)}%`
                    : 'Enter pilot seat for flight instruments'}
              </div>
            </div>

            {/* Pilot Economy */}
            <div className="rounded-[4px] border border-slate-200 bg-fd-cream-subtle/60 p-3 dark:border-fd-steel dark:bg-fd-charcoal">
              <div className="flex items-center justify-between">
                <span className="font-mono text-[10px] font-bold uppercase tracking-[0.08em] text-slate-500 dark:text-fd-khaki">
                  Pilot Ledger
                </span>
                {snapshot.debug && (
                  <span className="font-mono text-[10px] text-slate-500 dark:text-fd-khaki">
                    {Math.round(snapshot.debug.fps)} FPS
                  </span>
                )}
              </div>
              <div className="mt-1.5 font-mono text-base font-bold tabular-nums text-fd-charcoal dark:text-fd-cream">
                {snapshot.pilot
                  ? `${snapshot.pilot.uec_balance.toLocaleString('en-US')} aUEC`
                  : '--'}
              </div>
              <div
                className={`mt-1 font-mono text-[11px] font-semibold tabular-nums ${
                  (snapshot.pilot?.session_uec_delta ?? 0) >= 0
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-red-600 dark:text-red-400'
                }`}
              >
                Session: {(snapshot.pilot?.session_uec_delta ?? 0) >= 0 ? '+' : ''}
                {(snapshot.pilot?.session_uec_delta ?? 0).toLocaleString('en-US')} aUEC
              </div>
            </div>
          </div>
        )}

        {/* Bookmarkable Sub-tabs */}
        <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-slate-200 pt-3 dark:border-fd-steel">
          {(
            [
              { id: 'tracker', label: `Mission Tracker (${activeMissions.length})`, icon: Activity },
              { id: 'optimizer', label: `Route Optimizer (${routeStops.length} Stops)`, icon: Route },
              { id: 'setup', label: 'Companion & Xeneon Setup', icon: Settings },
            ] as const
          ).map((t) => {
            const Icon = t.icon;
            const active = activeTab === t.id;
            return (
              <a
                key={t.id}
                href={buildAppUrl({ page: 'live', tab: t.id })}
                onClick={(e) => {
                  if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
                  e.preventDefault();
                  onChangeTab(t.id);
                }}
                className={`inline-flex items-center gap-1.5 rounded-[4px] px-3 py-1.5 font-display text-xs font-bold uppercase tracking-[0.06em] transition cursor-pointer ${
                  active
                    ? 'bg-fd-vermilion text-fd-cream'
                    : 'border border-slate-200 bg-fd-cream-subtle text-slate-700 hover:bg-slate-200/70 dark:border-fd-steel dark:bg-fd-charcoal dark:text-fd-khaki dark:hover:text-fd-cream'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {t.label}
              </a>
            );
          })}
        </div>
      </section>

      {/* TAB 1: MISSION TRACKER */}
      {activeTab === 'tracker' && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          {/* Active Tracked Contract Hero */}
          <div className="lg:col-span-5">
            <div className="rounded-[6px] border border-slate-200 bg-fd-cream-card p-5 shadow-xs dark:border-fd-steel dark:bg-fd-carbon">
              <div className="flex items-center justify-between gap-2">
                <span className="font-display text-xs font-bold uppercase tracking-[0.1em] text-slate-500 dark:text-fd-khaki">
                  Currently Tracked on HUD
                </span>
                {trackedItem && (
                  <span className="rounded-[2px] bg-fd-vermilion px-2 py-0.5 font-mono text-[10px] font-bold uppercase text-fd-cream">
                    LIVE HUD
                  </span>
                )}
              </div>

              {trackedItem ? (
                <div className="mt-3 space-y-4">
                  <div>
                    <h2 className="font-display text-xl font-bold text-fd-charcoal dark:text-fd-cream">
                      {trackedItem.live.title}
                    </h2>
                    {renderMissionCardBadges(trackedItem)}
                  </div>

                  <div className="rounded-[4px] border border-slate-200 border-l-4 border-l-fd-vermilion bg-fd-cream-subtle/70 p-3.5 dark:border-fd-steel dark:border-l-fd-vermilion dark:bg-fd-charcoal">
                    <div className="font-mono text-[10px] font-bold uppercase tracking-[0.08em] text-slate-500 dark:text-fd-khaki">
                      Active Objective
                    </div>
                    <div className="mt-1 text-sm font-semibold text-fd-charcoal dark:text-fd-cream">
                      {trackedItem.live.current_objective || 'Waiting for HUD objective text...'}
                    </div>
                  </div>

                  <div>
                    <div className="mb-1.5 flex items-center justify-between font-mono text-xs tabular-nums">
                      <span className="text-slate-500 dark:text-fd-khaki">OBJECTIVES</span>
                      <span className="font-bold text-fd-charcoal dark:text-fd-cream">
                        {trackedItem.live.objectives_completed} /{' '}
                        {Math.max(
                          trackedItem.live.objectives_total,
                          trackedItem.live.objectives_completed,
                        )}
                      </span>
                    </div>
                    <div className="h-2.5 w-full overflow-hidden rounded-[2px] bg-slate-200 dark:bg-fd-charcoal">
                      <div
                        className="h-full bg-fd-vermilion transition-all"
                        style={{
                          width: `${
                            Math.max(
                              trackedItem.live.objectives_total,
                              trackedItem.live.objectives_completed,
                            ) > 0
                              ? Math.min(
                                  100,
                                  Math.round(
                                    (trackedItem.live.objectives_completed /
                                      Math.max(
                                        trackedItem.live.objectives_total,
                                        trackedItem.live.objectives_completed,
                                      )) *
                                      100,
                                  ),
                                )
                              : 0
                          }%`,
                        }}
                      />
                    </div>
                  </div>

                  {(() => {
                    const cd = formatCountdown(trackedItem.live.ends_at_unix_ms, nowMs);
                    if (!cd) return null;
                    return (
                      <div
                        className={`flex items-center justify-between rounded-[4px] border px-3.5 py-2.5 font-mono ${
                          cd.urgent
                            ? 'border-fd-vermilion bg-fd-vermilion/15 text-fd-vermilion dark:text-red-200'
                            : 'border-slate-200 bg-fd-cream-subtle dark:border-fd-steel dark:bg-fd-charcoal dark:text-fd-cream'
                        }`}
                      >
                        <span className="inline-flex items-center gap-1.5 text-xs font-bold uppercase">
                          <Clock className="h-4 w-4" />
                          Deadline
                        </span>
                        <span className="text-lg font-bold tabular-nums">{cd.text}</span>
                      </div>
                    );
                  })()}

                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() =>
                        sendCommand({ action: 'complete_mission', key: trackedItem.live.key })
                      }
                      className="inline-flex items-center gap-1.5 rounded-[4px] bg-fd-olive px-3 py-1.5 font-display text-xs font-bold uppercase tracking-[0.06em] text-fd-cream hover:bg-fd-olive-soft cursor-pointer"
                    >
                      <Check className="h-3.5 w-3.5" />
                      Mark Done
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        sendCommand({ action: 'toggle_pin_mission', key: trackedItem.live.key })
                      }
                      className="inline-flex items-center gap-1.5 rounded-[4px] border border-slate-300 bg-fd-cream-subtle px-3 py-1.5 font-display text-xs font-bold uppercase tracking-[0.05em] text-fd-charcoal hover:bg-slate-200 dark:border-fd-steel dark:bg-fd-steel dark:text-fd-cream cursor-pointer"
                    >
                      <Pin className="h-3.5 w-3.5" />
                      {trackedItem.live.pinned ? 'Unpin' : 'Pin'}
                    </button>
                    {trackedItem.catalogMission && trackedItem.missionSlug && (
                      <a
                        href={buildAppUrl({
                          page: 'missions',
                          missionSlug: trackedItem.missionSlug,
                        })}
                        onClick={(e) => {
                          if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0)
                            return;
                          e.preventDefault();
                          onOpenMission(trackedItem.catalogMission!);
                        }}
                        className="inline-flex items-center gap-1.5 rounded-[4px] border border-fd-vermilion/40 bg-fd-vermilion/10 px-3 py-1.5 font-display text-xs font-bold uppercase tracking-[0.05em] text-fd-vermilion hover:bg-fd-vermilion/20 cursor-pointer"
                      >
                        Mission Intel
                        <ExternalLink className="h-3.5 w-3.5" />
                      </a>
                    )}
                  </div>
                </div>
              ) : (
                <div className="mt-6 rounded-[4px] border border-dashed border-slate-300 p-6 text-center dark:border-fd-steel">
                  <Radio className="mx-auto h-8 w-8 text-slate-400 dark:text-fd-khaki" />
                  <h3 className="mt-2 font-display text-sm font-bold uppercase tracking-[0.06em] text-fd-charcoal dark:text-fd-cream">
                    {linkState === 'connected'
                      ? 'No Contract Currently Tracked'
                      : 'Companion App Not Running'}
                  </h3>
                  <p className="mt-1.5 text-xs text-slate-600 dark:text-fd-khaki">
                    {linkState === 'connected'
                      ? 'Track any accepted contract in mobiGlas to stream it live here. Tap Track across each accepted contract once to fill your Active Mission Queue.'
                      : 'Start fleetdock-companion.exe on your PC (try --demo to preview without Star Citizen) to stream live missions here and on your Corsair Xeneon Edge.'}
                  </p>
                  {linkState !== 'connected' && (
                    <button
                      type="button"
                      onClick={() => onChangeTab('setup')}
                      className="mt-4 inline-flex items-center gap-1.5 rounded-[4px] bg-fd-vermilion px-4 py-2 font-display text-xs font-bold uppercase tracking-[0.06em] text-fd-cream hover:bg-fd-vermilion-hover cursor-pointer"
                    >
                      <Settings className="h-3.5 w-3.5" />
                      Open Companion Setup
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Active Mission Queue */}
          <div className="lg:col-span-7">
            <div className="rounded-[6px] border border-slate-200 bg-fd-cream-card p-5 shadow-xs dark:border-fd-steel dark:bg-fd-carbon">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="font-display text-sm font-bold uppercase tracking-[0.08em] text-fd-charcoal dark:text-fd-cream">
                    Active Session Mission Queue ({activeMissions.length} Active)
                  </h2>
                  <p className="text-[11px] text-slate-500 dark:text-fd-khaki">
                    Synced live with your Corsair Xeneon Edge screen. SC 5.0 streams the tracked contract—click Track on accepted contracts in mobiGlas to capture them here.
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  {(['location', 'deadline', 'recent'] as CompanionMissionSort[]).map((s) => (
                    <button
                      key={s}
                      type="button"
                      onClick={() => sendCommand({ action: 'set_sort', sort: s })}
                      className={`rounded-[3px] px-2.5 py-1 font-display text-[11px] font-bold uppercase tracking-[0.05em] cursor-pointer ${
                        (snapshot?.mission_sort ?? 'location') === s
                          ? 'bg-fd-vermilion text-fd-cream'
                          : 'border border-slate-200 bg-fd-cream-subtle text-slate-600 dark:border-fd-steel dark:bg-fd-charcoal dark:text-fd-khaki'
                      }`}
                    >
                      {s === 'location' ? 'Near Me' : s === 'deadline' ? 'Deadline' : 'Recent'}
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => sendCommand({ action: 'clear_completed' })}
                    className="inline-flex items-center gap-1 rounded-[3px] border border-slate-200 bg-fd-cream-subtle px-2.5 py-1 font-display text-[11px] font-bold uppercase tracking-[0.05em] text-slate-600 hover:text-fd-charcoal dark:border-fd-steel dark:bg-fd-charcoal dark:text-fd-khaki dark:hover:text-fd-cream cursor-pointer"
                  >
                    <Trash2 className="h-3 w-3" />
                    Clear Done
                  </button>
                </div>
              </div>

              {sortedQueue.length === 0 ? (
                <div className="mt-4 rounded-[4px] border border-dashed border-slate-300 p-8 text-center text-xs text-slate-500 dark:border-fd-steel dark:text-fd-khaki">
                  No captured contracts yet. Start the companion app in <code className="font-mono">--demo</code> mode or track a contract in Star Citizen 5.0+.
                </div>
              ) : (
                <div className="mt-4 space-y-2.5">
                  {sortedQueue.map((item) => {
                    const cd = formatCountdown(item.live.ends_at_unix_ms, nowMs);
                    const isDone = item.live.status === 'completed';
                    return (
                      <div
                        key={item.live.key}
                        className={`rounded-[4px] border p-3.5 transition ${
                          item.live.is_tracked
                            ? 'border-fd-vermilion bg-fd-vermilion/5 dark:bg-fd-vermilion/10'
                            : isDone
                              ? 'border-slate-200 bg-fd-cream-subtle/40 opacity-60 dark:border-fd-steel dark:bg-fd-charcoal/50'
                              : 'border-slate-200 bg-fd-cream-subtle/60 dark:border-fd-steel dark:bg-fd-charcoal'
                        }`}
                      >
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              {item.live.is_tracked && (
                                <span className="rounded-[2px] bg-fd-vermilion px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase text-fd-cream">
                                  LIVE
                                </span>
                              )}
                              {item.live.pinned && (
                                <span className="rounded-[2px] bg-amber-500/20 px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase text-amber-700 dark:text-amber-300">
                                  PINNED
                                </span>
                              )}
                              {item.catalogMission && item.missionSlug ? (
                                <a
                                  href={buildAppUrl({
                                    page: 'missions',
                                    missionSlug: item.missionSlug,
                                  })}
                                  onClick={(e) => {
                                    if (
                                      e.metaKey ||
                                      e.ctrlKey ||
                                      e.shiftKey ||
                                      e.altKey ||
                                      e.button !== 0
                                    )
                                      return;
                                    e.preventDefault();
                                    onOpenMission(item.catalogMission!);
                                  }}
                                  className="font-display text-sm font-bold text-fd-charcoal hover:text-fd-vermilion dark:text-fd-cream dark:hover:text-fd-vermilion"
                                >
                                  {item.live.title}
                                </a>
                              ) : (
                                <span className="font-display text-sm font-bold text-fd-charcoal dark:text-fd-cream">
                                  {item.live.title}
                                </span>
                              )}
                            </div>

                            {item.live.current_objective && (
                              <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">
                                {item.live.current_objective}
                              </p>
                            )}

                            {renderMissionCardBadges(item)}

                            <div className="mt-2 flex flex-wrap items-center gap-3 font-mono text-[11px] tabular-nums text-slate-500 dark:text-fd-khaki">
                              <span>
                                Objectives: {item.live.objectives_completed}/
                                {Math.max(
                                  item.live.objectives_total,
                                  item.live.objectives_completed,
                                )}
                              </span>
                              {cd && !isDone && (
                                <span className={cd.urgent ? 'font-bold text-fd-vermilion' : ''}>
                                  <Clock className="mr-1 inline h-3 w-3" />
                                  {cd.text}
                                </span>
                              )}
                              {isDone && (
                                <span className="font-bold text-emerald-600 dark:text-emerald-400">
                                  COMPLETED
                                </span>
                              )}
                            </div>
                          </div>

                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              title={item.live.pinned ? 'Unpin' : 'Pin to top'}
                              onClick={() =>
                                sendCommand({ action: 'toggle_pin_mission', key: item.live.key })
                              }
                              className="rounded-[3px] border border-slate-300 bg-fd-cream-card p-1.5 text-slate-600 hover:text-fd-charcoal dark:border-fd-steel dark:bg-fd-steel dark:text-fd-khaki dark:hover:text-fd-cream cursor-pointer"
                            >
                              <Pin className="h-3.5 w-3.5" />
                            </button>
                            {isDone ? (
                              <button
                                type="button"
                                title="Reactivate"
                                onClick={() =>
                                  sendCommand({ action: 'reactivate_mission', key: item.live.key })
                                }
                                className="rounded-[3px] border border-slate-300 bg-fd-cream-card p-1.5 text-slate-600 hover:text-fd-charcoal dark:border-fd-steel dark:bg-fd-steel dark:text-fd-khaki dark:hover:text-fd-cream cursor-pointer"
                              >
                                <RotateCcw className="h-3.5 w-3.5" />
                              </button>
                            ) : (
                              <button
                                type="button"
                                title="Mark Complete"
                                onClick={() =>
                                  sendCommand({ action: 'complete_mission', key: item.live.key })
                                }
                                className="rounded-[3px] bg-fd-olive p-1.5 text-fd-cream hover:bg-fd-olive-soft cursor-pointer"
                              >
                                <Check className="h-3.5 w-3.5" />
                              </button>
                            )}
                            <button
                              type="button"
                              title="Dismiss"
                              onClick={() =>
                                sendCommand({ action: 'dismiss_mission', key: item.live.key })
                              }
                              className="rounded-[3px] border border-slate-300 bg-fd-cream-card p-1.5 text-slate-600 hover:text-fd-vermilion dark:border-fd-steel dark:bg-fd-steel dark:text-fd-khaki cursor-pointer"
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: ROUTE OPTIMIZER */}
      {activeTab === 'optimizer' && (
        <div className="space-y-5">
          {/* Summary KPI Bar */}
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
            <div className="rounded-[5px] border border-slate-200 bg-fd-cream-card p-3.5 dark:border-fd-steel dark:bg-fd-carbon">
              <div className="font-mono text-[10px] font-bold uppercase tracking-[0.08em] text-slate-500 dark:text-fd-khaki">
                Active Contracts
              </div>
              <div className="mt-1 font-mono text-2xl font-bold tabular-nums text-fd-charcoal dark:text-fd-cream">
                {activeMissions.length}
              </div>
            </div>
            <div className="rounded-[5px] border border-slate-200 bg-fd-cream-card p-3.5 dark:border-fd-steel dark:bg-fd-carbon">
              <div className="font-mono text-[10px] font-bold uppercase tracking-[0.08em] text-slate-500 dark:text-fd-khaki">
                Est. Queue Payout
              </div>
              <div className="mt-1 font-mono text-2xl font-bold tabular-nums text-amber-700 dark:text-amber-300">
                {totals.estUec.toLocaleString('en-US')}
              </div>
            </div>
            <div className="rounded-[5px] border border-slate-200 bg-fd-cream-card p-3.5 dark:border-fd-steel dark:bg-fd-carbon">
              <div className="font-mono text-[10px] font-bold uppercase tracking-[0.08em] text-slate-500 dark:text-fd-khaki">
                Total Rep Gain
              </div>
              <div className="mt-1 font-mono text-2xl font-bold tabular-nums text-fd-charcoal dark:text-fd-cream">
                +{totals.totalRep.toLocaleString('en-US')}
              </div>
            </div>
            <div className="rounded-[5px] border border-slate-200 bg-fd-cream-card p-3.5 dark:border-fd-steel dark:bg-fd-carbon">
              <div className="font-mono text-[10px] font-bold uppercase tracking-[0.08em] text-slate-500 dark:text-fd-khaki">
                Catalog Hauling SCU
              </div>
              <div className="mt-1 font-mono text-2xl font-bold tabular-nums text-fd-charcoal dark:text-fd-cream">
                {totals.totalScu} SCU
              </div>
            </div>
            <div className="rounded-[5px] border border-slate-200 bg-fd-cream-card p-3.5 dark:border-fd-steel dark:bg-fd-carbon">
              <div className="font-mono text-[10px] font-bold uppercase tracking-[0.08em] text-slate-500 dark:text-fd-khaki">
                Hunted BP Chances
              </div>
              <div className="mt-1 font-mono text-2xl font-bold tabular-nums text-fd-vermilion">
                {totals.huntedBps}
              </div>
            </div>
          </div>

          {routeStops.length === 0 ? (
            <div className="rounded-[6px] border border-dashed border-slate-300 bg-fd-cream-card p-10 text-center dark:border-fd-steel dark:bg-fd-carbon">
              <Route className="mx-auto h-8 w-8 text-slate-400 dark:text-fd-khaki" />
              <h3 className="mt-2 font-display text-sm font-bold uppercase tracking-[0.06em] text-fd-charcoal dark:text-fd-cream">
                No Active Contracts to Optimize
              </h3>
              <p className="mt-1 text-xs text-slate-500 dark:text-fd-khaki">
                Capture active contracts via the Rust companion (or start with <code className="font-mono">--demo</code>) and FleetDock will group them into an optimal planetary flight plan from your current location.
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              {routeStops.map((stop, idx) => {
                const earliestCd = formatCountdown(stop.earliestDeadlineMs, nowMs);
                return (
                  <div
                    key={stop.clusterName}
                    className="rounded-[6px] border border-slate-200 bg-fd-cream-card p-5 shadow-xs dark:border-fd-steel dark:bg-fd-carbon"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3 dark:border-fd-steel">
                      <div className="flex items-center gap-3">
                        <span className="flex h-8 w-8 items-center justify-center rounded-[4px] bg-fd-vermilion font-mono text-sm font-bold text-fd-cream">
                          {idx + 1}
                        </span>
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <h3 className="font-display text-base font-bold uppercase tracking-[0.05em] text-fd-charcoal dark:text-fd-cream">
                              {stop.clusterName}
                            </h3>
                            <span className="rounded-[2px] border border-emerald-500/35 bg-emerald-500/10 px-2 py-0.5 font-mono text-[10px] font-bold uppercase text-emerald-700 dark:text-emerald-300">
                              {stop.proximityLabel}
                            </span>
                          </div>
                          <div className="mt-0.5 font-mono text-[11px] text-slate-500 dark:text-fd-khaki">
                            {stop.missions.length} contract{stop.missions.length > 1 ? 's' : ''} batched in this sector
                          </div>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-3 font-mono text-xs tabular-nums">
                        {stop.totalEstimatedUec > 0 && (
                          <span className="font-bold text-amber-700 dark:text-amber-300">
                            ~{stop.totalEstimatedUec.toLocaleString('en-US')} aUEC
                          </span>
                        )}
                        {stop.totalRep > 0 && (
                          <span className="text-slate-600 dark:text-fd-cream">
                            +{stop.totalRep} Rep
                          </span>
                        )}
                        {stop.totalHaulingScu > 0 && (
                          <span className="text-slate-600 dark:text-fd-khaki">
                            {stop.totalHaulingScu} SCU
                          </span>
                        )}
                        {earliestCd && (
                          <span
                            className={`rounded-[2px] px-2 py-0.5 font-bold ${
                              earliestCd.urgent
                                ? 'bg-fd-vermilion/20 text-fd-vermilion'
                                : 'bg-fd-cream-subtle text-slate-700 dark:bg-fd-charcoal dark:text-fd-cream'
                            }`}
                          >
                            ⏱ {earliestCd.text}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="mt-3 space-y-2.5">
                      {stop.missions.map((item) => (
                        <div
                          key={item.live.key}
                          className="flex flex-wrap items-center justify-between gap-3 rounded-[4px] border border-slate-200 bg-fd-cream-subtle/60 p-3 dark:border-fd-steel dark:bg-fd-charcoal"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              {item.live.is_tracked && (
                                <span className="rounded-[2px] bg-fd-vermilion px-1.5 py-0.5 font-mono text-[10px] font-bold text-fd-cream">
                                  TRACKED
                                </span>
                              )}
                              <span className="font-display text-sm font-bold text-fd-charcoal dark:text-fd-cream">
                                {item.live.title}
                              </span>
                            </div>
                            {item.live.current_objective && (
                              <div className="mt-0.5 text-xs text-slate-600 dark:text-slate-300">
                                {item.live.current_objective}
                              </div>
                            )}
                            {renderMissionCardBadges(item)}
                          </div>

                          <div className="flex items-center gap-2">
                            {item.catalogMission && item.missionSlug && (
                              <a
                                href={buildAppUrl({
                                  page: 'missions',
                                  missionSlug: item.missionSlug,
                                })}
                                onClick={(e) => {
                                  if (
                                    e.metaKey ||
                                    e.ctrlKey ||
                                    e.shiftKey ||
                                    e.altKey ||
                                    e.button !== 0
                                  )
                                    return;
                                  e.preventDefault();
                                  onOpenMission(item.catalogMission!);
                                }}
                                className="rounded-[3px] border border-slate-300 bg-fd-cream-card px-2.5 py-1 font-display text-[11px] font-bold uppercase text-fd-charcoal hover:border-fd-vermilion dark:border-fd-steel dark:bg-fd-steel dark:text-fd-cream"
                              >
                                Intel
                              </a>
                            )}
                            <button
                              type="button"
                              onClick={() =>
                                sendCommand({ action: 'complete_mission', key: item.live.key })
                              }
                              className="inline-flex items-center gap-1 rounded-[3px] bg-fd-olive px-2.5 py-1 font-display text-[11px] font-bold uppercase text-fd-cream hover:bg-fd-olive-soft cursor-pointer"
                            >
                              <Check className="h-3 w-3" />
                              Done
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 3: COMPANION & XENEON SETUP */}
      {activeTab === 'setup' && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          {/* Local Bridge Connection */}
          <div className="rounded-[6px] border border-slate-200 bg-fd-cream-card p-5 shadow-xs dark:border-fd-steel dark:bg-fd-carbon space-y-4">
            <div className="flex items-center gap-2">
              <Terminal className="h-5 w-5 text-fd-vermilion" />
              <h2 className="font-display text-base font-bold uppercase tracking-[0.06em] text-fd-charcoal dark:text-fd-cream">
                1. Local Rust Companion Connection
              </h2>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="sm:col-span-2">
                <label
                  htmlFor="companion-port"
                  className="block font-mono text-[11px] font-bold uppercase tracking-[0.06em] text-slate-500 dark:text-fd-khaki"
                >
                  Localhost Port (127.0.0.1)
                </label>
                <input
                  id="companion-port"
                  type="number"
                  min={1024}
                  max={65535}
                  value={portInput}
                  onChange={(e) => setPortInput(e.target.value)}
                  className="mt-1 w-full rounded-[4px] border border-slate-300 bg-white px-3 py-2 font-mono text-sm text-fd-charcoal dark:border-fd-steel dark:bg-fd-charcoal dark:text-fd-cream"
                />
              </div>
              <div className="flex items-end">
                <button
                  type="button"
                  onClick={handleSaveConnection}
                  className="w-full rounded-[4px] bg-fd-vermilion px-3 py-2 font-display text-xs font-bold uppercase tracking-[0.06em] text-fd-cream hover:bg-fd-vermilion-hover cursor-pointer"
                >
                  Apply &amp; Connect
                </button>
              </div>
            </div>

            <div className="flex items-center justify-between rounded-[4px] border border-slate-200 bg-fd-cream-subtle/60 px-3.5 py-2.5 dark:border-fd-steel dark:bg-fd-charcoal">
              <div>
                <div className="text-xs font-bold text-fd-charcoal dark:text-fd-cream">
                  Auto-Connect to Local Companion
                </div>
                <div className="text-[11px] text-slate-500 dark:text-fd-khaki">
                  Connects strictly to <code className="font-mono">ws://127.0.0.1:{prefs.port}/ws</code> (default {DEFAULT_COMPANION_PORT})
                </div>
              </div>
              <button
                type="button"
                onClick={handleToggleAutoConnect}
                className={`rounded-[3px] px-3 py-1 font-display text-xs font-bold uppercase cursor-pointer ${
                  prefs.autoConnect
                    ? 'bg-fd-olive text-fd-cream'
                    : 'border border-slate-300 bg-white text-slate-600 dark:border-fd-steel dark:bg-fd-steel dark:text-fd-khaki'
                }`}
              >
                {prefs.autoConnect ? 'Enabled' : 'Paused'}
              </button>
            </div>

            {lastError && linkState !== 'connected' && (
              <div className="rounded-[4px] border border-amber-500/40 bg-amber-500/10 p-3 font-mono text-xs text-amber-800 dark:text-amber-200">
                {lastError}
              </div>
            )}

            <div className="space-y-2 rounded-[4px] border border-slate-200 bg-fd-cream-subtle/60 p-3.5 text-xs dark:border-fd-steel dark:bg-fd-charcoal">
              <div className="font-display font-bold uppercase tracking-[0.06em] text-fd-charcoal dark:text-fd-cream">
                Build &amp; Run From This Repo
              </div>
              <pre className="overflow-x-auto rounded-[3px] bg-fd-charcoal p-2.5 font-mono text-[11px] text-fd-cream">
{`cd companion
cargo build --release

# Preview immediately without Star Citizen running:
.\\target\\release\\fleetdock-companion.exe --demo --open

# Or run live against Star Citizen 5.0+:
.\\target\\release\\fleetdock-companion.exe`}
              </pre>
              <p className="text-[11px] text-slate-600 dark:text-fd-khaki">
                In Star Citizen 5.0+, turn on <strong>Game Telemetry</strong> under{' '}
                <strong>Options → Comms, FOIP, VR &amp; Head Tracking</strong>, then paste your passphrase inside the local companion’s Setup modal. Your passphrase stays strictly on your PC and is never sent to FleetDock.
              </p>
            </div>
          </div>

          {/* Corsair Xeneon Edge Setup */}
          <div className="rounded-[6px] border border-slate-200 bg-fd-cream-card p-5 shadow-xs dark:border-fd-steel dark:bg-fd-carbon space-y-4">
            <div className="flex items-center gap-2">
              <Monitor className="h-5 w-5 text-fd-vermilion" />
              <h2 className="font-display text-base font-bold uppercase tracking-[0.06em] text-fd-charcoal dark:text-fd-cream">
                2. Corsair Xeneon Edge (2560×720) Display
              </h2>
            </div>

            <p className="text-xs leading-relaxed text-slate-600 dark:text-fd-khaki">
              The Rust companion serves a bespoke, touch-friendly 3-column <strong>32:9 ultrawide cockpit</strong> built specifically for the Corsair Xeneon Edge (2560×720). It runs alongside your existing Xeneon/Stream Deck apps because Star Citizen supports multiple simultaneous local telemetry connections.
            </p>

            <div className="rounded-[4px] border border-slate-200 bg-fd-cream-subtle/70 p-3 dark:border-fd-steel dark:bg-fd-charcoal">
              <div className="font-mono text-[10px] font-bold uppercase tracking-[0.08em] text-slate-500 dark:text-fd-khaki">
                iCUE Web URL / iFrame Widget Address
              </div>
              <div className="mt-1.5 flex items-center gap-2">
                <code className="flex-1 truncate rounded-[3px] border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs font-bold text-fd-charcoal dark:border-fd-steel dark:bg-fd-carbon dark:text-fd-cream">
                  {xeneonUrl}
                </code>
                <button
                  type="button"
                  onClick={handleCopyXeneonUrl}
                  className="inline-flex items-center gap-1 rounded-[3px] border border-slate-300 bg-fd-cream-card px-2.5 py-1.5 font-display text-xs font-bold uppercase text-fd-charcoal hover:border-fd-vermilion dark:border-fd-steel dark:bg-fd-steel dark:text-fd-cream cursor-pointer"
                >
                  {copiedUrl ? <Check className="h-3.5 w-3.5 text-emerald-500" /> : <Copy className="h-3.5 w-3.5" />}
                  {copiedUrl ? 'Copied' : 'Copy'}
                </button>
              </div>
            </div>

            <ol className="list-decimal space-y-2 pl-5 text-xs text-slate-600 dark:text-fd-khaki">
              <li>
                <strong>iCUE Widget Mode:</strong> In Corsair iCUE, add a <strong>Web URL</strong> or <strong>iFrame</strong> widget to your Xeneon Edge canvas and paste <code className="font-mono">{xeneonUrl}</code>.
              </li>
              <li>
                <strong>Secondary Monitor Mode:</strong> Or launch a borderless Chrome/Edge window on your Xeneon Edge using{' '}
                <code className="font-mono">msedge --app={xeneonUrl}</code> and press <kbd className="rounded border px-1 font-mono">F11</kbd>.
              </li>
              <li>
                <strong>Click-to-Queue Tip:</strong> Star Citizen 5.0 telemetry exposes the currently tracked contract. Click <strong>Track</strong> briefly down your accepted contracts in mobiGlas to load all of them into both your Xeneon strip and FleetDock’s Route Optimizer.
              </li>
            </ol>

            <div className="pt-1">
              <a
                href={xeneonUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-2 rounded-[4px] bg-fd-vermilion px-4 py-2 font-display text-xs font-bold uppercase tracking-[0.06em] text-fd-cream hover:bg-fd-vermilion-hover"
              >
                <Monitor className="h-4 w-4" />
                Open Xeneon Edge Dashboard
                <ExternalLink className="h-3.5 w-3.5" />
              </a>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
