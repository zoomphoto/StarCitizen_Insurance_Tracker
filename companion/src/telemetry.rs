use std::time::Duration;

use tokio::sync::watch;
use tokio::time::sleep;
use tonic::metadata::MetadataValue;
use tonic::transport::Endpoint;
use tonic::{Code, Request};
use tracing::{info, warn};

use crate::config::CompanionConfig;
use crate::proto::sc::game::telemetry::v1::game_telemetry_service_client::GameTelemetryServiceClient;
use crate::proto::sc::game::telemetry::v1::{
    ActorLocomotionState, ActorOperatorMode, ContractDetails, GameState, Gauge, QuantumTravelState,
    TelemetryStreamRequest, TelemetryStreamResponse, VehicleComponentDeploymentState,
    VehicleMasterMode, VehicleType,
};
use crate::state::{
    now_unix_ms, DebugSnapshot, DemoAction, IncomingContract, LocationNode, LocationSnapshot,
    PilotSnapshot, PilotVitalsSnapshot, QuantumSnapshot, SharedState, VehicleSnapshot,
};

pub async fn run_telemetry_loop(state: SharedState, shutdown_rx: watch::Receiver<bool>) {
    let mut config_rx = state.config_tx.subscribe();

    loop {
        if *shutdown_rx.borrow() {
            break;
        }
        let cfg = state.get_config();
        let config_rx_clone = config_rx.clone();
        let shutdown_clone = shutdown_rx.clone();

        if cfg.demo_mode {
            info!("Starting Star Citizen demo telemetry simulator");
            run_demo_loop(state.clone(), config_rx_clone, shutdown_clone).await;
        } else {
            run_live_grpc_loop(state.clone(), cfg, config_rx_clone, shutdown_clone).await;
        }

        // Consume config change notification if that is why the inner loop returned
        let _ = config_rx.borrow_and_update();
    }
}

async fn run_live_grpc_loop(
    state: SharedState,
    cfg: CompanionConfig,
    mut config_rx: watch::Receiver<CompanionConfig>,
    mut shutdown_rx: watch::Receiver<bool>,
) {
    if cfg.passphrase.trim().is_empty() {
        state.set_connection_status(
            "auth_required",
            "Telemetry passphrase not set. Open Settings (gear icon) and paste your passphrase from Star Citizen Options > Comms, FOIP, VR & Head Tracking.",
        );
        tokio::select! {
            _ = config_rx.changed() => {},
            _ = shutdown_rx.changed() => {},
        }
        return;
    }

    let mut cached_revision: Option<u32> = None;
    let mut cached_details: Option<ContractDetails> = None;

    loop {
        if *shutdown_rx.borrow() {
            return;
        }

        state.set_connection_status(
            "connecting",
            format!("Connecting to Star Citizen on {}...", cfg.telemetry_addr),
        );

        let endpoint = match Endpoint::from_shared(cfg.telemetry_addr.clone()) {
            Ok(ep) => ep
                .connect_timeout(Duration::from_secs(3))
                .tcp_nodelay(true),
            Err(err) => {
                state.set_connection_status("error", format!("Invalid telemetry URL: {err}"));
                tokio::select! {
                    _ = config_rx.changed() => return,
                    _ = shutdown_rx.changed() => return,
                }
            }
        };

        let channel = tokio::select! {
            res = endpoint.connect() => match res {
                Ok(ch) => ch,
                Err(_) => {
                    state.set_connection_status(
                        "waiting_for_game",
                        format!(
                            "Waiting for Star Citizen telemetry server on {} (enable Game Telemetry in SC Options).",
                            cfg.telemetry_addr
                        ),
                    );
                    tokio::select! {
                        _ = sleep(Duration::from_secs(3)) => continue,
                        _ = config_rx.changed() => return,
                        _ = shutdown_rx.changed() => return,
                    }
                }
            },
            _ = config_rx.changed() => return,
            _ = shutdown_rx.changed() => return,
        };

        let mut client = GameTelemetryServiceClient::new(channel);
        let auth_header = format!("Bearer {}", cfg.passphrase.trim());
        let auth_val = match MetadataValue::try_from(auth_header.as_str()) {
            Ok(v) => v,
            Err(_) => {
                state.set_connection_status(
                    "auth_required",
                    "Passphrase contains invalid characters (must be printable ASCII).",
                );
                tokio::select! {
                    _ = config_rx.changed() => return,
                    _ = shutdown_rx.changed() => return,
                }
            }
        };

        let mut req = Request::new(TelemetryStreamRequest {});
        req.metadata_mut().insert("authorization", auth_val);

        let stream_res = tokio::select! {
            res = client.telemetry_stream(req) => res,
            _ = config_rx.changed() => return,
            _ = shutdown_rx.changed() => return,
        };

        let mut stream = match stream_res {
            Ok(resp) => {
                info!("Connected to Star Citizen TelemetryStream on {}", cfg.telemetry_addr);
                state.set_connection_status("connected", "Live telemetry streaming from Star Citizen");
                resp.into_inner()
            }
            Err(status) => {
                match status.code() {
                    Code::Unauthenticated => {
                        warn!("SC Telemetry rejected passphrase (UNAUTHENTICATED)");
                        state.set_connection_status(
                            "auth_required",
                            "Passphrase rejected by Star Citizen. Copy the current passphrase from Options > Comms, FOIP, VR & Head Tracking.",
                        );
                        // Per CIG docs: do NOT retry with the wrong passphrase; wait until config changes.
                        tokio::select! {
                            _ = config_rx.changed() => return,
                            _ = shutdown_rx.changed() => return,
                        }
                    }
                    Code::ResourceExhausted => {
                        warn!("SC Telemetry rate-limited auth (RESOURCE_EXHAUSTED)");
                        state.set_connection_status(
                            "connecting",
                            "Star Citizen briefly rate-limited connection attempts; retrying...",
                        );
                        tokio::select! {
                            _ = sleep(Duration::from_secs(2)) => continue,
                            _ = config_rx.changed() => return,
                            _ = shutdown_rx.changed() => return,
                        }
                    }
                    _ => {
                        state.set_connection_status(
                            "waiting_for_game",
                            format!("Star Citizen telemetry unavailable ({}). Retrying...", status.code()),
                        );
                        tokio::select! {
                            _ = sleep(Duration::from_secs(3)) => continue,
                            _ = config_rx.changed() => return,
                            _ = shutdown_rx.changed() => return,
                        }
                    }
                }
            }
        };

        loop {
            tokio::select! {
                msg = stream.message() => match msg {
                    Ok(Some(frame)) => {
                        ingest_proto_frame(&state, frame, &mut cached_revision, &mut cached_details);
                    }
                    Ok(None) => {
                        info!("Star Citizen telemetry stream ended");
                        cached_revision = None;
                        cached_details = None;
                        state.set_connection_status("waiting_for_game", "Telemetry stream closed by game. Reconnecting...");
                        break;
                    }
                    Err(status) => {
                        cached_revision = None;
                        cached_details = None;
                        if status.code() == Code::Unauthenticated {
                            state.set_connection_status(
                                "auth_required",
                                "Passphrase was regenerated in Star Citizen. Enter the new passphrase in Settings.",
                            );
                            tokio::select! {
                                _ = config_rx.changed() => return,
                                _ = shutdown_rx.changed() => return,
                            }
                        } else {
                            state.set_connection_status(
                                "waiting_for_game",
                                format!("Telemetry stream disconnected ({}). Reconnecting...", status.code()),
                            );
                            break;
                        }
                    }
                },
                _ = config_rx.changed() => return,
                _ = shutdown_rx.changed() => return,
            }
        }

        tokio::select! {
            _ = sleep(Duration::from_secs(2)) => {},
            _ = config_rx.changed() => return,
            _ = shutdown_rx.changed() => return,
        }
    }
}

fn gauge_pct(g: Option<&Gauge>) -> Option<f32> {
    let g = g?;
    if g.max <= 0.0 {
        return Some((g.current * 100.0).clamp(0.0, 100.0));
    }
    Some(((g.current / g.max) * 100.0).clamp(0.0, 100.0))
}

fn ingest_proto_frame(
    state: &SharedState,
    frame: TelemetryStreamResponse,
    cached_revision: &mut Option<u32>,
    cached_details: &mut Option<ContractDetails>,
) {
    let seq = frame.header.as_ref().map_or(0, |h| h.sequence);

    let (game_state, game_mode, menu_open, debug) = if let Some(g) = frame.game.as_ref() {
        let gs = match GameState::try_from(g.state).unwrap_or(GameState::Unspecified) {
            GameState::FrontEnd => "front_end",
            GameState::Loading => "loading",
            GameState::InGame => "in_game",
            GameState::Unspecified => "unknown",
        }
        .to_string();
        let dbg = g.debug.as_ref().map(|d| DebugSnapshot {
            fps: d.fps,
            ping_ms: d.network.as_ref().map(|n| n.ping_ms),
            server_fps: d.server.as_ref().map(|s| s.fps),
            shard_name: d.shard_name.clone(),
        });
        (gs, g.game_mode.clone(), g.menu_open, dbg)
    } else {
        ("unknown".to_string(), String::new(), false, None)
    };

    let (pilot, location, tracked_contract) = if let Some(actor) = frame.actor.as_ref() {
        let vitals = actor.vitals.as_ref().map(|v| PilotVitalsSnapshot {
            health_pct: gauge_pct(v.health.as_ref()),
            oxygen_pct: gauge_pct(v.oxygen.as_ref()),
            hunger_pct: gauge_pct(v.hunger.as_ref()),
            thirst_pct: gauge_pct(v.thirst.as_ref()),
            body_temp_c: v.body_temperature.as_ref().map(|t| t.current),
            heart_rate: Some(v.heart_rate),
        });

        if let Some(st) = actor.state.as_ref() {
            let loco = match ActorLocomotionState::try_from(st.locomotion)
                .unwrap_or(ActorLocomotionState::Unspecified)
            {
                ActorLocomotionState::OnFoot => "On Foot",
                ActorLocomotionState::Eva => "EVA",
                ActorLocomotionState::Seated => "Seated",
                ActorLocomotionState::Unspecified => "Unknown",
            }
            .to_string();

            let op_mode = st.operator_mode.map(|raw| {
                match ActorOperatorMode::try_from(raw).unwrap_or(ActorOperatorMode::Unspecified) {
                    ActorOperatorMode::Inactive => "Inactive",
                    ActorOperatorMode::Flight => "Flight",
                    ActorOperatorMode::Combat => "Combat",
                    ActorOperatorMode::Turret => "Turret",
                    ActorOperatorMode::Missile => "Missile",
                    ActorOperatorMode::Scanning => "Scanning",
                    ActorOperatorMode::Mining => "Mining",
                    ActorOperatorMode::QuantumNavigation => "Quantum",
                    ActorOperatorMode::Refuel => "Refuel",
                    ActorOperatorMode::Salvage => "Salvage",
                    ActorOperatorMode::Unspecified => "Default",
                }
                .to_string()
            });

            let loc = st.location.as_ref().map(|l| {
                let hierarchy: Vec<LocationNode> = l
                    .hierarchy
                    .iter()
                    .filter(|n| !n.display_name.trim().is_empty())
                    .map(|n| LocationNode {
                        id: n.id.clone(),
                        display_name: n.display_name.clone(),
                    })
                    .collect();
                let summary = hierarchy
                    .iter()
                    .map(|n| n.display_name.as_str())
                    .collect::<Vec<_>>()
                    .join(" › ");
                LocationSnapshot {
                    hierarchy,
                    jurisdiction: l
                        .jurisdiction
                        .as_ref()
                        .map(|j| j.display_name.clone())
                        .filter(|s| !s.trim().is_empty()),
                    armistice_zone: l.armistice_zone,
                    summary,
                }
            });

            // Per CIG spec: ActorContract.details is sent once per revision.
            let contract = if let Some(tc) = st.tracked_contract.as_ref() {
                if let Some(details) = tc.details.as_ref() {
                    *cached_revision = Some(tc.revision);
                    *cached_details = Some(details.clone());
                } else if *cached_revision != Some(tc.revision) {
                    *cached_revision = Some(tc.revision);
                }

                cached_details.as_ref().map(|d| IncomingContract {
                    contract_id: d.contract_id.clone(),
                    title: d.title.clone(),
                    giver_name: d.giver_name.clone(),
                    current_objective: d
                        .current_objective
                        .as_ref()
                        .map(|o| o.text.clone())
                        .filter(|t| !t.trim().is_empty()),
                    objectives_completed: d.objectives_completed,
                    objectives_total: d.objectives_total,
                    ends_at_unix_ms: d.ends_at_unix_ms,
                    revision: tc.revision,
                })
            } else {
                *cached_revision = None;
                *cached_details = None;
                None
            };

            let pilot_snap = PilotSnapshot {
                handle: st.player_name.clone(),
                uec_balance: st.uec_balance,
                session_uec_delta: 0,
                crime_stat: st.crime_stat,
                locomotion: loco,
                seat_name: st.seat_name.clone(),
                operator_mode: op_mode,
                vitals,
            };

            (Some(pilot_snap), loc, contract)
        } else {
            (None, None, None)
        }
    } else {
        (None, None, None)
    };

    let vehicle = frame.vehicle.as_ref().and_then(|vf| vf.state.as_ref()).map(|vs| {
        let vtype = match VehicleType::try_from(vs.r#type).unwrap_or(VehicleType::Unspecified) {
            VehicleType::Spaceship => "Spaceship",
            VehicleType::Ground => "Ground",
            VehicleType::Gravlev => "Gravlev",
            VehicleType::Boat => "Boat",
            VehicleType::Unspecified => "Vehicle",
        }
        .to_string();

        let (master_mode, master_mode_spooled) = match vs.master_mode.as_ref() {
            Some(mm) => {
                let name = match VehicleMasterMode::try_from(mm.mode)
                    .unwrap_or(VehicleMasterMode::Unspecified)
                {
                    VehicleMasterMode::Navigation => "NAV",
                    VehicleMasterMode::Scm => "SCM",
                    VehicleMasterMode::Stealth => "STEALTH",
                    VehicleMasterMode::Unspecified => "UNKNOWN",
                };
                (Some(name.to_string()), Some(mm.spooled))
            }
            None => (None, None),
        };

        let instruments = vs.flight.as_ref().and_then(|f| f.instruments.as_ref());
        let flight_state = vs.flight.as_ref().and_then(|f| f.state.as_ref());

        let landing_gear = flight_state.and_then(|fs| fs.gear).map(|raw| {
            match VehicleComponentDeploymentState::try_from(raw)
                .unwrap_or(VehicleComponentDeploymentState::Unspecified)
            {
                VehicleComponentDeploymentState::Retracted => "Retracted",
                VehicleComponentDeploymentState::Deploying => "Deploying",
                VehicleComponentDeploymentState::Deployed => "Deployed",
                VehicleComponentDeploymentState::Retracting => "Retracting",
                VehicleComponentDeploymentState::Unspecified => "Unknown",
            }
            .to_string()
        });

        let quantum = vs.quantum_travel.as_ref().map(|qt| {
            let qt_state = match QuantumTravelState::try_from(qt.state)
                .unwrap_or(QuantumTravelState::Unspecified)
            {
                QuantumTravelState::Off => "OFF",
                QuantumTravelState::Idle => "IDLE",
                QuantumTravelState::Aligning => "ALIGNING",
                QuantumTravelState::Traveling => "TRAVELING",
                QuantumTravelState::Cooldown => "COOLDOWN",
                QuantumTravelState::Unspecified => "UNKNOWN",
            }
            .to_string();
            QuantumSnapshot {
                state: qt_state,
                spool_pct: (qt.spool_ratio * 100.0).clamp(0.0, 100.0),
                calibration_pct: (qt.calibration_ratio * 100.0).clamp(0.0, 100.0),
                destination: qt
                    .destination
                    .as_ref()
                    .map(|d| d.display_name.clone())
                    .filter(|s| !s.trim().is_empty()),
                eta_seconds: qt.eta_seconds,
                remaining_distance_m: qt.remaining_distance_m,
            }
        });

        VehicleSnapshot {
            name: vs.name.clone(),
            class_name: vs.class_name.clone(),
            manufacturer: vs.manufacturer.clone(),
            vehicle_type: vtype,
            health_pct: vs.health.map(|h| (h * 100.0).clamp(0.0, 100.0)),
            shield_pct: vs.shields.as_ref().map(|s| (s.level * 100.0).clamp(0.0, 100.0)),
            shield_faces: vs
                .shields
                .as_ref()
                .map(|s| s.faces.iter().map(|f| (f * 100.0).clamp(0.0, 100.0)).collect())
                .unwrap_or_default(),
            master_mode,
            master_mode_spooled,
            speed_mps: instruments.map(|i| i.speed),
            hydrogen_pct: instruments.map(|i| (i.hydrogen_fuel * 100.0).clamp(0.0, 100.0)),
            quantum_pct: instruments
                .and_then(|i| i.quantum_fuel)
                .map(|q| (q * 100.0).clamp(0.0, 100.0)),
            boost_pct: instruments
                .and_then(|i| i.boost.as_ref())
                .map(|b| (b.reserves * 100.0).clamp(0.0, 100.0)),
            altitude_m: instruments.and_then(|i| i.altitude),
            is_landed: flight_state.map(|fs| fs.is_landed),
            landing_gear,
            lights_enabled: vs.lights_enabled,
            quantum,
        }
    });

    state.apply_frame(
        seq,
        game_state,
        game_mode,
        menu_open,
        debug,
        pilot,
        location,
        vehicle,
        tracked_contract,
    );
}

struct DemoMissionSpec {
    contract_id: &'static str,
    title: &'static str,
    giver: &'static str,
    objective: &'static str,
    completed: u32,
    total: u32,
    deadline_mins: Option<i64>,
    payout: i64,
    loc_planet: &'static str,
    loc_site: &'static str,
    qt_dest: &'static str,
}

const DEMO_MISSIONS: &[DemoMissionSpec] = &[
    DemoMissionSpec {
        contract_id: "c3d7f66e-ca09-45f7-97de-0e9121f58639",
        title: "Master Rank - Direct Bulk Cargo Haul",
        giver: "Covalex",
        objective: "Deliver 18/32 SCU Medical Supplies to Baijini Point",
        completed: 1,
        total: 3,
        deadline_mins: Some(42),
        payout: 379_000,
        loc_planet: "ArcCorp",
        loc_site: "Area18",
        qt_dest: "Baijini Point",
    },
    DemoMissionSpec {
        contract_id: "76ed5ffe-32b6-473a-9605-19f82c5d879e",
        title: "Adagio Holdings in Need of Salvagers",
        giver: "Adagio Holdings",
        objective: "Collect 1 SCU Recycled Material Composite near Lyria and deliver to Baijini Point",
        completed: 0,
        total: 2,
        deadline_mins: Some(19),
        payout: 54_000,
        loc_planet: "ArcCorp",
        loc_site: "Baijini Point",
        qt_dest: "Lyria",
    },
    DemoMissionSpec {
        contract_id: "811dbf1b-f021-4809-96ff-77fe8002b8e5",
        title: "Verified Bounty: Kael Vane at Daymar",
        giver: "Bounty Hunters Guild",
        objective: "Neutralize Kael Vane inside the Research Wing on Daymar",
        completed: 1,
        total: 2,
        deadline_mins: Some(11),
        payout: 60_500,
        loc_planet: "Crusader",
        loc_site: "Seraphim Station",
        qt_dest: "Daymar",
    },
    DemoMissionSpec {
        contract_id: "ccdb8a76-4772-4292-ab9f-ac5696d3d483",
        title: "Verified Bounty: Orin Voss at Hurston",
        giver: "Bounty Hunters Guild",
        objective: "Neutralize Orin Voss at the Engineering Wing near Lorville",
        completed: 0,
        total: 2,
        deadline_mins: None,
        payout: 72_500,
        loc_planet: "Hurston",
        loc_site: "Everus Harbor",
        qt_dest: "Lorville",
    },
];

async fn run_demo_loop(
    state: SharedState,
    mut config_rx: watch::Receiver<CompanionConfig>,
    mut shutdown_rx: watch::Receiver<bool>,
) {
    state.set_connection_status(
        "demo",
        "Demo Simulator active — streaming sample Star Citizen 5.0 telemetry & contracts",
    );

    let mut demo_rx = state.demo_action_tx.subscribe();
    let start_ms = now_unix_ms();
    let mut seq: u64 = 1;
    let mut uec_balance: i64 = 1_428_500;
    let mut active_idx: usize = 0;
    let mut tick: u64 = 0;
    let mut rev: u32 = 1;

    // Seed all 4 demo contracts quickly in the first 4 ticks so the queue & optimizer light up right away
    let mut seeded_count: usize = 0;

    loop {
        if *shutdown_rx.borrow() {
            return;
        }

        let spec = &DEMO_MISSIONS[active_idx % DEMO_MISSIONS.len()];
        let qt_phase = (tick % 120) as f32;
        let (qt_state, spool, cal, eta, rem_m, speed) = if qt_phase < 30.0 {
            ("ALIGNING", 100.0, (qt_phase / 30.0) * 100.0, None, Some(14_250_000.0), 192.0)
        } else if qt_phase < 95.0 {
            let progress = (qt_phase - 30.0) / 65.0;
            let eta_s = (65.0 - (qt_phase - 30.0)) * 0.25;
            let dist = (1.0 - progress) as f64 * 14_250_000.0;
            ("TRAVELING", 100.0, 100.0, Some(eta_s.max(0.5)), Some(dist.max(500.0)), 1_120.0)
        } else {
            ("IDLE", 0.0, 0.0, None, None, 145.0 + (qt_phase % 12.0) * 3.5)
        };

        let hierarchy = vec![
            LocationNode {
                id: "stanton".to_string(),
                display_name: "Stanton".to_string(),
            },
            LocationNode {
                id: spec.loc_planet.to_ascii_lowercase(),
                display_name: spec.loc_planet.to_string(),
            },
            LocationNode {
                id: spec.loc_site.to_ascii_lowercase().replace(' ', "_"),
                display_name: spec.loc_site.to_string(),
            },
        ];

        let location = LocationSnapshot {
            summary: hierarchy
                .iter()
                .map(|n| n.display_name.as_str())
                .collect::<Vec<_>>()
                .join(" › "),
            hierarchy,
            jurisdiction: Some(format!("{} Jurisdiction", spec.loc_planet)),
            armistice_zone: qt_state == "IDLE",
        };

        let pilot = PilotSnapshot {
            handle: "DemoPilot_FD".to_string(),
            uec_balance,
            session_uec_delta: 0,
            crime_stat: 0,
            locomotion: "Seated".to_string(),
            seat_name: "Pilot Seat".to_string(),
            operator_mode: Some(if qt_state == "IDLE" { "SCM" } else { "Quantum" }.to_string()),
            vitals: Some(PilotVitalsSnapshot {
                health_pct: Some(100.0),
                oxygen_pct: Some(98.5),
                hunger_pct: Some(84.0),
                thirst_pct: Some(76.0),
                body_temp_c: Some(36.9),
                heart_rate: Some(72.0 + (tick % 7) as f32),
            }),
        };

        let vehicle = VehicleSnapshot {
            name: "Crusader C1 Spirit".to_string(),
            class_name: "CRUS_Spirit_C1".to_string(),
            manufacturer: "Crusader Industries".to_string(),
            vehicle_type: "Spaceship".to_string(),
            health_pct: Some(96.4),
            shield_pct: Some(100.0),
            shield_faces: vec![100.0, 100.0],
            master_mode: Some(if qt_state == "IDLE" { "SCM" } else { "NAV" }.to_string()),
            master_mode_spooled: Some(true),
            speed_mps: Some(speed),
            hydrogen_pct: Some((88.0 - (tick % 200) as f32 * 0.04).max(15.0)),
            quantum_pct: Some((74.0 - (tick % 200) as f32 * 0.06).max(10.0)),
            boost_pct: Some(94.0),
            altitude_m: if qt_state == "IDLE" { Some(1_840.0) } else { None },
            is_landed: Some(false),
            landing_gear: Some("Retracted".to_string()),
            lights_enabled: true,
            quantum: Some(QuantumSnapshot {
                state: qt_state.to_string(),
                spool_pct: spool,
                calibration_pct: cal,
                destination: if qt_state != "IDLE" {
                    Some(spec.qt_dest.to_string())
                } else {
                    None
                },
                eta_seconds: eta,
                remaining_distance_m: rem_m,
            }),
        };

        let contract = IncomingContract {
            contract_id: spec.contract_id.to_string(),
            title: spec.title.to_string(),
            giver_name: spec.giver.to_string(),
            current_objective: Some(spec.objective.to_string()),
            objectives_completed: spec.completed,
            objectives_total: spec.total,
            ends_at_unix_ms: spec.deadline_mins.map(|m| start_ms + m * 60_000),
            revision: rev,
        };

        state.apply_frame(
            seq,
            "in_game".to_string(),
            "SC_Default".to_string(),
            false,
            Some(DebugSnapshot {
                fps: 78.4 + (tick % 5) as f32,
                ping_ms: Some(24.0),
                server_fps: Some(28.5),
                shard_name: Some("pub_us1b_demo_01".to_string()),
            }),
            Some(pilot),
            Some(location),
            Some(vehicle),
            Some(contract),
        );

        seq += 1;
        tick += 1;

        // During the first 4 ticks, cycle once through all 4 missions to simulate the pilot clicking Track
        if seeded_count < DEMO_MISSIONS.len() {
            seeded_count += 1;
            active_idx = seeded_count % DEMO_MISSIONS.len();
            rev += 1;
        }

        tokio::select! {
            _ = sleep(Duration::from_millis(250)) => {},
            action = demo_rx.recv() => {
                if let Ok(act) = action {
                    match act {
                        DemoAction::CycleMission => {
                            active_idx = (active_idx + 1) % DEMO_MISSIONS.len();
                            rev += 1;
                        }
                        DemoAction::CompleteTracked => {
                            let completed_spec = &DEMO_MISSIONS[active_idx % DEMO_MISSIONS.len()];
                            uec_balance += completed_spec.payout;
                            let key = format!("id:{}", completed_spec.contract_id);
                            state.apply_command(crate::state::ClientCommand::CompleteMission { key });
                            active_idx = (active_idx + 1) % DEMO_MISSIONS.len();
                            rev += 1;
                        }
                    }
                }
            }
            _ = config_rx.changed() => return,
            _ = shutdown_rx.changed() => return,
        }
    }
}
