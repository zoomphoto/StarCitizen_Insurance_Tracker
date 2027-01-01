import { useCallback, useEffect, useRef, useState } from 'react';

export const DEFAULT_COMPANION_PORT = 41942;
const COMPANION_PORT_STORAGE_KEY = 'fleetdock_companion_port';
const COMPANION_AUTO_STORAGE_KEY = 'fleetdock_companion_autoconnect';

export interface CompanionLocationNode {
  id: string;
  display_name: string;
}

export interface CompanionLocation {
  hierarchy: CompanionLocationNode[];
  jurisdiction: string | null;
  armistice_zone: boolean;
  summary: string;
}

export interface CompanionPilotVitals {
  health_pct: number | null;
  oxygen_pct: number | null;
  hunger_pct: number | null;
  thirst_pct: number | null;
  body_temp_c: number | null;
  heart_rate: number | null;
}

export interface CompanionPilot {
  handle: string;
  uec_balance: number;
  session_uec_delta: number;
  crime_stat: number;
  locomotion: string;
  seat_name: string;
  operator_mode: string | null;
  vitals: CompanionPilotVitals | null;
}

export interface CompanionQuantum {
  state: string;
  spool_pct: number;
  calibration_pct: number;
  destination: string | null;
  eta_seconds: number | null;
  remaining_distance_m: number | null;
}

export interface CompanionVehicle {
  name: string;
  class_name: string;
  manufacturer: string;
  vehicle_type: string;
  health_pct: number | null;
  shield_pct: number | null;
  shield_faces: number[];
  master_mode: string | null;
  master_mode_spooled: boolean | null;
  speed_mps: number | null;
  hydrogen_pct: number | null;
  quantum_pct: number | null;
  boost_pct: number | null;
  altitude_m: number | null;
  is_landed: boolean | null;
  landing_gear: string | null;
  lights_enabled: boolean;
  quantum: CompanionQuantum | null;
}

export interface CompanionDebug {
  fps: number;
  ping_ms: number | null;
  server_fps: number | null;
  shard_name: string | null;
}

export type CompanionMissionStatus = 'active' | 'completed' | 'dismissed';
export type CompanionMissionSort = 'location' | 'deadline' | 'recent';

export interface CompanionTrackedMission {
  key: string;
  contract_id: string;
  title: string;
  giver_name: string;
  current_objective: string | null;
  objectives_completed: number;
  objectives_total: number;
  ends_at_unix_ms: number | null;
  revision: number;
  is_tracked: boolean;
  status: CompanionMissionStatus;
  detected_locations: string[];
  first_seen_ms: number;
  last_seen_ms: number;
  completed_at_ms: number | null;
  pinned: boolean;
}

export interface CompanionSnapshot {
  schema_version: number;
  companion_version: string;
  timestamp_ms: number;
  connection_status: string;
  connection_message: string;
  demo_mode: boolean;
  has_passphrase: boolean;
  telemetry_addr: string;
  frame_sequence: number;
  game_state: string;
  game_mode: string;
  menu_open: boolean;
  debug: CompanionDebug | null;
  pilot: CompanionPilot | null;
  location: CompanionLocation | null;
  vehicle: CompanionVehicle | null;
  tracked_contract_key: string | null;
  missions: CompanionTrackedMission[];
  mission_sort: CompanionMissionSort;
  major_event_seq: number;
  last_event_reason: string;
}

export type CompanionCommand =
  | { action: 'complete_mission'; key: string }
  | { action: 'reactivate_mission'; key: string }
  | { action: 'dismiss_mission'; key: string }
  | { action: 'toggle_pin_mission'; key: string }
  | { action: 'clear_completed' }
  | { action: 'clear_all_missions' }
  | { action: 'set_sort'; sort: CompanionMissionSort }
  | { action: 'cycle_demo_mission' }
  | { action: 'simulate_complete_tracked' };

export type BridgeLinkState = 'offline' | 'connecting' | 'connected';

export function sanitizeCompanionPort(raw: unknown): number {
  const num = typeof raw === 'number' ? raw : Number.parseInt(String(raw ?? ''), 10);
  if (Number.isInteger(num) && num >= 1024 && num <= 65535) {
    return num;
  }
  return DEFAULT_COMPANION_PORT;
}

export function loadCompanionPrefs(): { port: number; autoConnect: boolean } {
  try {
    const port = sanitizeCompanionPort(localStorage.getItem(COMPANION_PORT_STORAGE_KEY));
    const rawAuto = localStorage.getItem(COMPANION_AUTO_STORAGE_KEY);
    const autoConnect = rawAuto === null ? true : rawAuto === '1';
    return { port, autoConnect };
  } catch {
    return { port: DEFAULT_COMPANION_PORT, autoConnect: true };
  }
}

export function saveCompanionPrefs(port: number, autoConnect: boolean): void {
  try {
    localStorage.setItem(COMPANION_PORT_STORAGE_KEY, String(sanitizeCompanionPort(port)));
    localStorage.setItem(COMPANION_AUTO_STORAGE_KEY, autoConnect ? '1' : '0');
  } catch {
    // ignore storage errors
  }
}

function asStr(v: unknown, fallback = ''): string {
  return typeof v === 'string' ? v.slice(0, 512) : fallback;
}

function asOptStr(v: unknown): string | null {
  return typeof v === 'string' && v.length > 0 ? v.slice(0, 512) : null;
}

function asNum(v: unknown, fallback = 0): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}

function asOptNum(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

function asBool(v: unknown, fallback = false): boolean {
  return typeof v === 'boolean' ? v : fallback;
}

/**
 * Defensively validates an untrusted JSON message received from the local companion WebSocket.
 */
export function parseCompanionSnapshot(rawText: string): CompanionSnapshot | null {
  if (!rawText || rawText.length > 512_000) return null;
  let obj: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(rawText);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    obj = parsed as Record<string, unknown>;
  } catch {
    return null;
  }

  if (asNum(obj.schema_version, 0) !== 1) return null;

  const rawLoc = obj.location && typeof obj.location === 'object'
    ? (obj.location as Record<string, unknown>)
    : null;
  const location: CompanionLocation | null = rawLoc
    ? {
        hierarchy: Array.isArray(rawLoc.hierarchy)
          ? rawLoc.hierarchy
              .slice(0, 12)
              .filter((n): n is Record<string, unknown> => Boolean(n && typeof n === 'object'))
              .map((n) => ({
                id: asStr(n.id),
                display_name: asStr(n.display_name),
              }))
          : [],
        jurisdiction: asOptStr(rawLoc.jurisdiction),
        armistice_zone: asBool(rawLoc.armistice_zone),
        summary: asStr(rawLoc.summary),
      }
    : null;

  const rawPilot = obj.pilot && typeof obj.pilot === 'object'
    ? (obj.pilot as Record<string, unknown>)
    : null;
  const rawVitals =
    rawPilot?.vitals && typeof rawPilot.vitals === 'object'
      ? (rawPilot.vitals as Record<string, unknown>)
      : null;
  const pilot: CompanionPilot | null = rawPilot
    ? {
        handle: asStr(rawPilot.handle),
        uec_balance: asNum(rawPilot.uec_balance),
        session_uec_delta: asNum(rawPilot.session_uec_delta),
        crime_stat: asNum(rawPilot.crime_stat),
        locomotion: asStr(rawPilot.locomotion, 'Unknown'),
        seat_name: asStr(rawPilot.seat_name),
        operator_mode: asOptStr(rawPilot.operator_mode),
        vitals: rawVitals
          ? {
              health_pct: asOptNum(rawVitals.health_pct),
              oxygen_pct: asOptNum(rawVitals.oxygen_pct),
              hunger_pct: asOptNum(rawVitals.hunger_pct),
              thirst_pct: asOptNum(rawVitals.thirst_pct),
              body_temp_c: asOptNum(rawVitals.body_temp_c),
              heart_rate: asOptNum(rawVitals.heart_rate),
            }
          : null,
      }
    : null;

  const rawVeh = obj.vehicle && typeof obj.vehicle === 'object'
    ? (obj.vehicle as Record<string, unknown>)
    : null;
  const rawQt =
    rawVeh?.quantum && typeof rawVeh.quantum === 'object'
      ? (rawVeh.quantum as Record<string, unknown>)
      : null;
  const vehicle: CompanionVehicle | null = rawVeh
    ? {
        name: asStr(rawVeh.name),
        class_name: asStr(rawVeh.class_name),
        manufacturer: asStr(rawVeh.manufacturer),
        vehicle_type: asStr(rawVeh.vehicle_type, 'Vehicle'),
        health_pct: asOptNum(rawVeh.health_pct),
        shield_pct: asOptNum(rawVeh.shield_pct),
        shield_faces: Array.isArray(rawVeh.shield_faces)
          ? rawVeh.shield_faces.slice(0, 8).map((v) => asNum(v))
          : [],
        master_mode: asOptStr(rawVeh.master_mode),
        master_mode_spooled:
          typeof rawVeh.master_mode_spooled === 'boolean' ? rawVeh.master_mode_spooled : null,
        speed_mps: asOptNum(rawVeh.speed_mps),
        hydrogen_pct: asOptNum(rawVeh.hydrogen_pct),
        quantum_pct: asOptNum(rawVeh.quantum_pct),
        boost_pct: asOptNum(rawVeh.boost_pct),
        altitude_m: asOptNum(rawVeh.altitude_m),
        is_landed: typeof rawVeh.is_landed === 'boolean' ? rawVeh.is_landed : null,
        landing_gear: asOptStr(rawVeh.landing_gear),
        lights_enabled: asBool(rawVeh.lights_enabled),
        quantum: rawQt
          ? {
              state: asStr(rawQt.state, 'IDLE'),
              spool_pct: asNum(rawQt.spool_pct),
              calibration_pct: asNum(rawQt.calibration_pct),
              destination: asOptStr(rawQt.destination),
              eta_seconds: asOptNum(rawQt.eta_seconds),
              remaining_distance_m: asOptNum(rawQt.remaining_distance_m),
            }
          : null,
      }
    : null;

  const rawDbg = obj.debug && typeof obj.debug === 'object'
    ? (obj.debug as Record<string, unknown>)
    : null;
  const debug: CompanionDebug | null = rawDbg
    ? {
        fps: asNum(rawDbg.fps),
        ping_ms: asOptNum(rawDbg.ping_ms),
        server_fps: asOptNum(rawDbg.server_fps),
        shard_name: asOptStr(rawDbg.shard_name),
      }
    : null;

  const missions: CompanionTrackedMission[] = Array.isArray(obj.missions)
    ? obj.missions
        .slice(0, 100)
        .filter((m): m is Record<string, unknown> => Boolean(m && typeof m === 'object'))
        .map((m) => {
          const st = asStr(m.status, 'active');
          const status: CompanionMissionStatus =
            st === 'completed' || st === 'dismissed' ? st : 'active';
          return {
            key: asStr(m.key),
            contract_id: asStr(m.contract_id),
            title: asStr(m.title),
            giver_name: asStr(m.giver_name),
            current_objective: asOptStr(m.current_objective),
            objectives_completed: asNum(m.objectives_completed),
            objectives_total: asNum(m.objectives_total),
            ends_at_unix_ms: asOptNum(m.ends_at_unix_ms),
            revision: asNum(m.revision),
            is_tracked: asBool(m.is_tracked),
            status,
            detected_locations: Array.isArray(m.detected_locations)
              ? m.detected_locations.slice(0, 12).map((l) => asStr(l)).filter(Boolean)
              : [],
            first_seen_ms: asNum(m.first_seen_ms),
            last_seen_ms: asNum(m.last_seen_ms),
            completed_at_ms: asOptNum(m.completed_at_ms),
            pinned: asBool(m.pinned),
          };
        })
        .filter((m) => m.key.length > 0)
    : [];

  const rawSort = asStr(obj.mission_sort, 'location');
  const mission_sort: CompanionMissionSort =
    rawSort === 'deadline' || rawSort === 'recent' ? rawSort : 'location';

  return {
    schema_version: 1,
    companion_version: asStr(obj.companion_version, '0.1.0'),
    timestamp_ms: asNum(obj.timestamp_ms),
    connection_status: asStr(obj.connection_status, 'connecting'),
    connection_message: asStr(obj.connection_message),
    demo_mode: asBool(obj.demo_mode),
    has_passphrase: asBool(obj.has_passphrase),
    telemetry_addr: asStr(obj.telemetry_addr, 'http://127.0.0.1:2942'),
    frame_sequence: asNum(obj.frame_sequence),
    game_state: asStr(obj.game_state, 'unknown'),
    game_mode: asStr(obj.game_mode),
    menu_open: asBool(obj.menu_open),
    debug,
    pilot,
    location,
    vehicle,
    tracked_contract_key: asOptStr(obj.tracked_contract_key),
    missions,
    mission_sort,
    major_event_seq: asNum(obj.major_event_seq, 0),
    last_event_reason: asStr(obj.last_event_reason),
  };
}

export interface UseTelemetryBridgeResult {
  linkState: BridgeLinkState;
  snapshot: CompanionSnapshot | null;
  lastError: string | null;
  sendCommand: (cmd: CompanionCommand) => void;
  reconnectNow: () => void;
}

export function useTelemetryBridge(enabled: boolean, port: number): UseTelemetryBridgeResult {
  const safePort = sanitizeCompanionPort(port);
  const [rawLinkState, setRawLinkState] = useState<BridgeLinkState>('connecting');
  const [snapshot, setSnapshot] = useState<CompanionSnapshot | null>(null);
  const [lastError, setLastError] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);
  const wsRef = useRef<WebSocket | null>(null);

  useEffect(() => {
    if (!enabled) {
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
      return;
    }

    let cancelled = false;
    let reconnectTimer: number | null = null;
    let activeSocket: WebSocket | null = null;

    const connect = () => {
      if (cancelled) return;
      const wsUrl = `ws://127.0.0.1:${safePort}/ws?mode=events`;
      try {
        activeSocket = new WebSocket(wsUrl);
        wsRef.current = activeSocket;
      } catch (err) {
        setRawLinkState('offline');
        setLastError(err instanceof Error ? err.message : 'Unable to open WebSocket');
        reconnectTimer = window.setTimeout(connect, 3000);
        return;
      }

      activeSocket.onopen = () => {
        if (cancelled) return;
        setRawLinkState('connected');
        setLastError(null);
      };

      activeSocket.onmessage = (event) => {
        if (cancelled || typeof event.data !== 'string') return;
        const parsed = parseCompanionSnapshot(event.data);
        if (parsed) {
          setSnapshot(parsed);
        }
      };

      activeSocket.onerror = () => {
        if (cancelled) return;
        setLastError(`Companion app not reachable on 127.0.0.1:${safePort}`);
      };

      activeSocket.onclose = () => {
        if (cancelled) return;
        if (wsRef.current === activeSocket) {
          wsRef.current = null;
        }
        setRawLinkState('offline');
        reconnectTimer = window.setTimeout(() => {
          if (!cancelled) {
            setRawLinkState('connecting');
            connect();
          }
        }, 2500);
      };
    };

    connect();

    return () => {
      cancelled = true;
      if (reconnectTimer !== null) {
        window.clearTimeout(reconnectTimer);
      }
      if (activeSocket) {
        activeSocket.close();
      }
      wsRef.current = null;
    };
  }, [enabled, safePort, nonce]);

  const sendCommand = useCallback(
    (cmd: CompanionCommand) => {
      const sock = wsRef.current;
      if (sock && sock.readyState === WebSocket.OPEN) {
        sock.send(JSON.stringify(cmd));
        return;
      }
      fetch(`http://127.0.0.1:${safePort}/api/missions/action`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(cmd),
      })
        .then((r) => (r.ok ? r.text() : ''))
        .then((txt) => {
          const parsed = parseCompanionSnapshot(txt);
          if (parsed) setSnapshot(parsed);
        })
        .catch(() => {});
    },
    [safePort],
  );

  const reconnectNow = useCallback(() => {
    setRawLinkState('connecting');
    setNonce((n) => n + 1);
  }, []);

  const linkState: BridgeLinkState = enabled ? rawLinkState : 'offline';
  return { linkState, snapshot, lastError, sendCommand, reconnectNow };
}
