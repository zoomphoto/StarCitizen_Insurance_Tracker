use std::sync::{Arc, RwLock};
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use tokio::sync::{broadcast, watch};

use crate::config::CompanionConfig;

pub const SCHEMA_VERSION: u32 = 1;

pub fn now_unix_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LocationNode {
    pub id: String,
    pub display_name: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LocationSnapshot {
    pub hierarchy: Vec<LocationNode>,
    pub jurisdiction: Option<String>,
    pub armistice_zone: bool,
    pub summary: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PilotVitalsSnapshot {
    pub health_pct: Option<f32>,
    pub oxygen_pct: Option<f32>,
    pub hunger_pct: Option<f32>,
    pub thirst_pct: Option<f32>,
    pub body_temp_c: Option<f32>,
    pub heart_rate: Option<f32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PilotSnapshot {
    pub handle: String,
    pub uec_balance: i64,
    pub session_uec_delta: i64,
    pub crime_stat: u32,
    pub locomotion: String,
    pub seat_name: String,
    pub operator_mode: Option<String>,
    pub vitals: Option<PilotVitalsSnapshot>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct QuantumSnapshot {
    pub state: String,
    pub spool_pct: f32,
    pub calibration_pct: f32,
    pub destination: Option<String>,
    pub eta_seconds: Option<f32>,
    pub remaining_distance_m: Option<f64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VehicleSnapshot {
    pub name: String,
    pub class_name: String,
    pub manufacturer: String,
    pub vehicle_type: String,
    pub health_pct: Option<f32>,
    pub shield_pct: Option<f32>,
    pub shield_faces: Vec<f32>,
    pub master_mode: Option<String>,
    pub master_mode_spooled: Option<bool>,
    pub speed_mps: Option<f32>,
    pub hydrogen_pct: Option<f32>,
    pub quantum_pct: Option<f32>,
    pub boost_pct: Option<f32>,
    pub altitude_m: Option<f32>,
    pub is_landed: Option<bool>,
    pub landing_gear: Option<String>,
    pub lights_enabled: bool,
    pub quantum: Option<QuantumSnapshot>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DebugSnapshot {
    pub fps: f32,
    pub ping_ms: Option<f32>,
    pub server_fps: Option<f32>,
    pub shard_name: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TrackedMissionEntry {
    pub key: String,
    pub contract_id: String,
    pub title: String,
    pub giver_name: String,
    pub current_objective: Option<String>,
    pub objectives_completed: u32,
    pub objectives_total: u32,
    pub ends_at_unix_ms: Option<i64>,
    pub revision: u32,
    pub is_tracked: bool,
    pub status: String, // "active" | "completed" | "dismissed"
    pub detected_locations: Vec<String>,
    pub first_seen_ms: i64,
    pub last_seen_ms: i64,
    pub completed_at_ms: Option<i64>,
    pub pinned: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TelemetrySnapshot {
    pub schema_version: u32,
    pub companion_version: String,
    pub timestamp_ms: i64,
    pub connection_status: String,
    pub connection_message: String,
    pub demo_mode: bool,
    pub has_passphrase: bool,
    pub telemetry_addr: String,
    pub frame_sequence: u64,
    pub game_state: String,
    pub game_mode: String,
    pub menu_open: bool,
    pub debug: Option<DebugSnapshot>,
    pub pilot: Option<PilotSnapshot>,
    pub location: Option<LocationSnapshot>,
    pub vehicle: Option<VehicleSnapshot>,
    pub tracked_contract_key: Option<String>,
    pub missions: Vec<TrackedMissionEntry>,
    pub mission_sort: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(tag = "action", rename_all = "snake_case")]
pub enum ClientCommand {
    CompleteMission { key: String },
    ReactivateMission { key: String },
    DismissMission { key: String },
    TogglePinMission { key: String },
    ClearCompleted,
    ClearAllMissions,
    SetSort { sort: String },
    CycleDemoMission,
    SimulateCompleteTracked,
}

#[derive(Debug, Clone, Copy)]
pub enum DemoAction {
    CycleMission,
    CompleteTracked,
}

#[derive(Debug, Clone)]
pub struct SharedState {
    inner: Arc<RwLock<StateInner>>,
    /// Broadcasts live telemetry snapshots (up to 20 Hz + immediate on contract/action changes) to local displays.
    pub tx: broadcast::Sender<String>,
    pub config_tx: watch::Sender<CompanionConfig>,
    pub demo_action_tx: broadcast::Sender<DemoAction>,
}

#[derive(Debug)]
struct StateInner {
    snapshot: TelemetrySnapshot,
    config: CompanionConfig,
    session_start_uec: Option<i64>,
    last_broadcast_ms: i64,
}

impl SharedState {
    pub fn new(config: CompanionConfig) -> Self {
        let (tx, _) = broadcast::channel(64);
        let (config_tx, _) = watch::channel(config.clone());
        let (demo_action_tx, _) = broadcast::channel(16);

        let initial_status = if config.demo_mode {
            "demo".to_string()
        } else if config.passphrase.trim().is_empty() {
            "auth_required".to_string()
        } else {
            "connecting".to_string()
        };

        let initial_msg = if config.demo_mode {
            "Demo telemetry simulator active".to_string()
        } else if config.passphrase.trim().is_empty() {
            "Enter your Star Citizen telemetry passphrase in Setup".to_string()
        } else {
            format!("Connecting to Star Citizen on {}...", config.telemetry_addr)
        };

        let snapshot = TelemetrySnapshot {
            schema_version: SCHEMA_VERSION,
            companion_version: env!("CARGO_PKG_VERSION").to_string(),
            timestamp_ms: now_unix_ms(),
            connection_status: initial_status,
            connection_message: initial_msg,
            demo_mode: config.demo_mode,
            has_passphrase: !config.passphrase.trim().is_empty(),
            telemetry_addr: config.telemetry_addr.clone(),
            frame_sequence: 0,
            game_state: "unknown".to_string(),
            game_mode: String::new(),
            menu_open: false,
            debug: None,
            pilot: None,
            location: None,
            vehicle: None,
            tracked_contract_key: None,
            missions: Vec::new(),
            mission_sort: "location".to_string(),
        };

        Self {
            inner: Arc::new(RwLock::new(StateInner {
                snapshot,
                config,
                session_start_uec: None,
                last_broadcast_ms: 0,
            })),
            tx,
            config_tx,
            demo_action_tx,
        }
    }

    pub fn get_config(&self) -> CompanionConfig {
        self.inner.read().expect("state lock poisoned").config.clone()
    }

    pub fn get_snapshot(&self) -> TelemetrySnapshot {
        self.inner.read().expect("state lock poisoned").snapshot.clone()
    }

    pub fn get_snapshot_json(&self) -> String {
        let snap = self.get_snapshot();
        serde_json::to_string(&snap).unwrap_or_else(|_| "{}".to_string())
    }

    pub fn update_config(&self, new_cfg: CompanionConfig) {
        {
            let mut guard = self.inner.write().expect("state lock poisoned");
            guard.config = new_cfg.clone();
            guard.snapshot.demo_mode = new_cfg.demo_mode;
            guard.snapshot.has_passphrase = !new_cfg.passphrase.trim().is_empty();
            guard.snapshot.telemetry_addr = new_cfg.telemetry_addr.clone();
            guard.snapshot.timestamp_ms = now_unix_ms();
        }
        let _ = self.config_tx.send(new_cfg);
        self.broadcast_now();
    }

    pub fn set_connection_status(&self, status: &str, message: impl Into<String>) {
        let changed = {
            let mut guard = self.inner.write().expect("state lock poisoned");
            let msg = message.into();
            let same = guard.snapshot.connection_status == status
                && guard.snapshot.connection_message == msg;
            guard.snapshot.connection_status = status.to_string();
            guard.snapshot.connection_message = msg;
            guard.snapshot.timestamp_ms = now_unix_ms();
            !same
        };
        if changed {
            self.broadcast_now();
        }
    }

    #[allow(clippy::too_many_arguments)]
    pub fn apply_frame(
        &self,
        frame_sequence: u64,
        game_state: String,
        game_mode: String,
        menu_open: bool,
        debug: Option<DebugSnapshot>,
        mut pilot: Option<PilotSnapshot>,
        location: Option<LocationSnapshot>,
        vehicle: Option<VehicleSnapshot>,
        tracked_contract: Option<IncomingContract>,
    ) {
        let now = now_unix_ms();
        let should_broadcast;

        {
            let mut guard = self.inner.write().expect("state lock poisoned");
            let prev_location = guard.snapshot.location.as_ref().map(|l| l.summary.clone());
            let prev_tracked_key = guard.snapshot.tracked_contract_key.clone();
            let prev_uec = guard.snapshot.pilot.as_ref().map(|p| p.uec_balance);

            if let Some(ref mut p) = pilot {
                let start = match guard.session_start_uec {
                    Some(s) => s,
                    None => {
                        guard.session_start_uec = Some(p.uec_balance);
                        p.uec_balance
                    }
                };
                p.session_uec_delta = p.uec_balance.saturating_sub(start);
            }

            let mut mission_changed = false;
            let new_tracked_key = if let Some(c) = tracked_contract {
                let key = make_contract_key(&c.contract_id, &c.title, &c.giver_name);
                let detected = extract_locations(&c.title, c.current_objective.as_deref());

                for m in &mut guard.snapshot.missions {
                    if m.is_tracked && m.key != key {
                        m.is_tracked = false;
                        mission_changed = true;
                    }
                }

                if let Some(existing) = guard.snapshot.missions.iter_mut().find(|m| m.key == key) {
                    if existing.revision != c.revision
                        || existing.current_objective != c.current_objective
                        || existing.objectives_completed != c.objectives_completed
                        || existing.objectives_total != c.objectives_total
                        || existing.ends_at_unix_ms != c.ends_at_unix_ms
                        || !existing.is_tracked
                    {
                        mission_changed = true;
                    }
                    existing.contract_id = c.contract_id;
                    existing.title = c.title;
                    existing.giver_name = c.giver_name;
                    existing.current_objective = c.current_objective;
                    existing.objectives_completed = c.objectives_completed;
                    existing.objectives_total = c.objectives_total;
                    existing.ends_at_unix_ms = c.ends_at_unix_ms;
                    existing.revision = c.revision;
                    existing.is_tracked = true;
                    existing.last_seen_ms = now;
                    if existing.status == "dismissed" {
                        existing.status = "active".to_string();
                    }
                    if !detected.is_empty() {
                        existing.detected_locations = detected;
                    }
                } else {
                    mission_changed = true;
                    guard.snapshot.missions.push(TrackedMissionEntry {
                        key: key.clone(),
                        contract_id: c.contract_id,
                        title: c.title,
                        giver_name: c.giver_name,
                        current_objective: c.current_objective,
                        objectives_completed: c.objectives_completed,
                        objectives_total: c.objectives_total,
                        ends_at_unix_ms: c.ends_at_unix_ms,
                        revision: c.revision,
                        is_tracked: true,
                        status: "active".to_string(),
                        detected_locations: detected,
                        first_seen_ms: now,
                        last_seen_ms: now,
                        completed_at_ms: None,
                        pinned: false,
                    });
                    // Keep queue bounded to 60 entries
                    if guard.snapshot.missions.len() > 60 {
                        if let Some(idx) = guard
                            .snapshot
                            .missions
                            .iter()
                            .position(|m| m.status != "active" && !m.is_tracked)
                        {
                            guard.snapshot.missions.remove(idx);
                        }
                    }
                }
                Some(key)
            } else {
                for m in &mut guard.snapshot.missions {
                    if m.is_tracked {
                        m.is_tracked = false;
                        mission_changed = true;
                    }
                }
                None
            };

            let loc_changed = location.as_ref().map(|l| l.summary.clone()) != prev_location;
            let uec_changed = pilot.as_ref().map(|p| p.uec_balance) != prev_uec;

            guard.snapshot.timestamp_ms = now;
            guard.snapshot.frame_sequence = frame_sequence;
            guard.snapshot.game_state = game_state;
            guard.snapshot.game_mode = game_mode;
            guard.snapshot.menu_open = menu_open;
            guard.snapshot.debug = debug;
            guard.snapshot.pilot = pilot;
            guard.snapshot.location = location;
            guard.snapshot.vehicle = vehicle;
            guard.snapshot.tracked_contract_key = new_tracked_key.clone();

            // Full native local live rate (~20 Hz / 50 ms) plus instant push on contract/location/uEC changes
            should_broadcast = mission_changed
                || loc_changed
                || uec_changed
                || new_tracked_key != prev_tracked_key
                || now.saturating_sub(guard.last_broadcast_ms) >= 50;

            if should_broadcast {
                guard.last_broadcast_ms = now;
            }
        }

        if should_broadcast {
            self.broadcast_now();
        }
    }

    pub fn apply_command(&self, cmd: ClientCommand) {
        let now = now_unix_ms();
        match cmd {
            ClientCommand::CycleDemoMission => {
                let _ = self.demo_action_tx.send(DemoAction::CycleMission);
                return;
            }
            ClientCommand::SimulateCompleteTracked => {
                let _ = self.demo_action_tx.send(DemoAction::CompleteTracked);
                return;
            }
            _ => {}
        }

        {
            let mut guard = self.inner.write().expect("state lock poisoned");
            match cmd {
                ClientCommand::CompleteMission { key } => {
                    if let Some(m) = guard.snapshot.missions.iter_mut().find(|m| m.key == key) {
                        m.status = "completed".to_string();
                        m.completed_at_ms = Some(now);
                        m.is_tracked = false;
                    }
                }
                ClientCommand::ReactivateMission { key } => {
                    if let Some(m) = guard.snapshot.missions.iter_mut().find(|m| m.key == key) {
                        m.status = "active".to_string();
                        m.completed_at_ms = None;
                    }
                }
                ClientCommand::DismissMission { key } => {
                    guard.snapshot.missions.retain(|m| m.key != key);
                }
                ClientCommand::TogglePinMission { key } => {
                    if let Some(m) = guard.snapshot.missions.iter_mut().find(|m| m.key == key) {
                        m.pinned = !m.pinned;
                    }
                }
                ClientCommand::ClearCompleted => {
                    guard
                        .snapshot
                        .missions
                        .retain(|m| m.status == "active");
                }
                ClientCommand::ClearAllMissions => {
                    guard.snapshot.missions.clear();
                    guard.snapshot.tracked_contract_key = None;
                }
                ClientCommand::SetSort { sort } => {
                    if matches!(sort.as_str(), "location" | "deadline" | "recent") {
                        guard.snapshot.mission_sort = sort;
                    }
                }
                ClientCommand::CycleDemoMission | ClientCommand::SimulateCompleteTracked => {}
            }
            guard.snapshot.timestamp_ms = now;
            guard.last_broadcast_ms = now;
        }
        self.broadcast_now();
    }

    pub fn broadcast_now(&self) {
        if self.tx.receiver_count() == 0 {
            return;
        }
        let json = self.get_snapshot_json();
        let _ = self.tx.send(json);
    }
}

#[derive(Debug, Clone)]
pub struct IncomingContract {
    pub contract_id: String,
    pub title: String,
    pub giver_name: String,
    pub current_objective: Option<String>,
    pub objectives_completed: u32,
    pub objectives_total: u32,
    pub ends_at_unix_ms: Option<i64>,
    pub revision: u32,
}

fn make_contract_key(contract_id: &str, title: &str, giver: &str) -> String {
    let cid = contract_id.trim();
    if !cid.is_empty() {
        format!("id:{}", cid.to_ascii_lowercase())
    } else {
        format!(
            "t:{}::{}",
            title.trim().to_ascii_lowercase(),
            giver.trim().to_ascii_lowercase()
        )
    }
}

const KNOWN_SC_LOCATIONS: &[&str] = &[
    // Systems
    "Stanton",
    "Pyro",
    "Nyx",
    // Stanton Planets & Landing Zones
    "Hurston",
    "Lorville",
    "Everus Harbor",
    "Arial",
    "Aberdeen",
    "Magda",
    "Ita",
    "Crusader",
    "Orison",
    "Seraphim Station",
    "Cellin",
    "Daymar",
    "Yela",
    "Grim HEX",
    "GrimHEX",
    "ArcCorp",
    "Area18",
    "Baijini Point",
    "Lyria",
    "Wala",
    "microTech",
    "New Babbage",
    "Port Tressler",
    "Calliope",
    "Clio",
    "Euterpe",
    "HUR-L1",
    "HUR-L2",
    "HUR-L3",
    "HUR-L4",
    "HUR-L5",
    "CRU-L1",
    "CRU-L4",
    "CRU-L5",
    "ARC-L1",
    "ARC-L2",
    "ARC-L3",
    "ARC-L4",
    "ARC-L5",
    "MIC-L1",
    "MIC-L2",
    "MIC-L3",
    "MIC-L4",
    "MIC-L5",
    "Magnus Gateway",
    "Pyro Gateway",
    "Terra Gateway",
    // Pyro Locations
    "Pyro I",
    "Monox",
    "Bloom",
    "Pyro IV",
    "Pyro V",
    "Ignis",
    "Vatra",
    "Adir",
    "Fairo",
    "Fuego",
    "Vuur",
    "Terminus",
    "Ruin Station",
    "Checkmate",
    "Orbituary",
    "Patch City",
    "Gaslight",
    "Rod's Fuel",
    "Rat's Nest",
    "Endgame",
    "Dudley & Daughters",
    "Megumi Refueling",
    "Starlight Service",
    // Nyx Locations
    "Levski",
    "Delamar",
];

pub fn extract_locations(title: &str, objective: Option<&str>) -> Vec<String> {
    let mut combined = String::with_capacity(title.len() + objective.map_or(0, str::len) + 2);
    combined.push_str(title);
    if let Some(obj) = objective {
        combined.push(' ');
        combined.push_str(obj);
    }
    let lower = combined.to_ascii_lowercase();
    let mut found = Vec::new();
    for &loc in KNOWN_SC_LOCATIONS {
        if lower.contains(&loc.to_ascii_lowercase()) {
            let normalized = if loc == "GrimHEX" { "Grim HEX" } else { loc };
            if !found.iter().any(|existing: &String| existing.eq_ignore_ascii_case(normalized)) {
                found.push(normalized.to_string());
            }
        }
    }
    found
}
