use mwi_combat_core::{
    attributes::UnitInput,
    data::DefinitionSet,
    encounter::EncounterRun,
    simulation::SimulationInput,
};
use serde_json::{json, Value};
use std::collections::{HashMap, VecDeque};
use std::fs;
use std::rc::Rc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

#[derive(Clone)]
pub struct Target {
    pub player_index: usize,
    pub slots: Vec<usize>,
    pub trigger_index: usize,
    pub dependency_hrid: String,
    pub condition_hrid: String,
    pub comparator_hrid: String,
    pub old_value: f64,
    pub player_hrid: String,
    pub ability_hrid: String,
}

pub struct Job {
    pub job_key: u64,
    pub batch_key: u64,
    pub order_index: usize,
    pub candidate_id: String,
    pub seed: u32,
    pub time_limit_ns: f64,
    pub lite: bool,
    pub values: Vec<i64>,
    pub session_id: String,
    pub request_json: Arc<str>,
    pub targets: Arc<Vec<Target>>,
    pub server_test: bool,
    pub cancel: Arc<AtomicBool>,
}

#[derive(Clone)]
pub struct WorkerConfig {
    pub test_data: String,
    pub test_sha: String,
    pub live_data: String,
    pub live_sha: String,
}

pub struct WorkerState {
    config: WorkerConfig,
    data: HashMap<bool, Rc<DefinitionSet>>,
    sessions: HashMap<String, SimulationInput>,
    order: VecDeque<String>,
}

impl WorkerState {
    pub fn new(config: WorkerConfig) -> Self {
        Self {
            config,
            data: HashMap::new(),
            sessions: HashMap::new(),
            order: VecDeque::new(),
        }
    }

    fn get_data(&mut self, test_server: bool) -> Result<Rc<DefinitionSet>, String> {
        if let Some(d) = self.data.get(&test_server) {
            return Ok(d.clone());
        }
        let (path, sha) = if test_server {
            (&self.config.test_data, &self.config.test_sha)
        } else {
            (&self.config.live_data, &self.config.live_sha)
        };
        let text = fs::read_to_string(path).map_err(|_| "Cannot read definition data".to_string())?;
        let parsed = DefinitionSet::parse(&text, sha)?;
        let data = Rc::new(parsed);
        self.data.insert(test_server, data.clone());
        Ok(data)
    }

    fn get_session(&mut self, job: &Job) -> Result<SimulationInput, String> {
        if !self.sessions.contains_key(&job.session_id) {
            let parsed: SimulationInput = serde_json::from_str(&job.request_json)
                .map_err(|_| "Invalid stored simulation input".to_string())?;
            self.sessions.insert(job.session_id.clone(), parsed);
            self.order.push_back(job.session_id.clone());
            while self.order.len() > 8 {
                if let Some(old) = self.order.pop_front() {
                    self.sessions.remove(&old);
                }
            }
        }
        Ok(self.sessions.get(&job.session_id).unwrap().clone())
    }
}

fn cancelled_entry(job: &Job) -> Value {
    json!({
        "candidateId": job.candidate_id,
        "seed": job.seed,
        "status": "cancelled",
    })
}

fn error_entry(job: &Job, code: &str, message: &str) -> Value {
    json!({
        "candidateId": job.candidate_id,
        "seed": job.seed,
        "status": "error",
        "error": { "code": code, "message": message },
    })
}

pub fn run_job(state: &mut WorkerState, job: &Job) -> Value {
    if job.cancel.load(Ordering::Relaxed) {
        return cancelled_entry(job);
    }
    let mut sim = match state.get_session(job) {
        Ok(sim) => sim,
        Err(message) => return error_entry(job, "invalid_input", &message),
    };
    if job.values.len() != job.targets.len() {
        return error_entry(job, "threshold_count", "threshold count mismatch");
    }
    sim.seed = job.seed;
    sim.time_limit = job.time_limit_ns;
    if job.lite {
        sim.visualization = false;
    }
    for (target, value) in job.targets.iter().zip(job.values.iter()) {
        if target.player_index >= sim.players.len() {
            return error_entry(job, "target_mismatch", "player index out of range");
        }
        let UnitInput::Player(player) = &mut sim.players[target.player_index].input else {
            return error_entry(job, "target_mismatch", "target is not a player");
        };
        for slot in &target.slots {
            let Some(Some(selection)) = player.abilities.get_mut(*slot) else {
                return error_entry(job, "target_mismatch", "ability slot missing");
            };
            let Some(array) = selection.triggers.as_mut().and_then(Value::as_array_mut) else {
                return error_entry(job, "target_mismatch", "trigger list missing");
            };
            let Some(trigger) = array.get_mut(target.trigger_index) else {
                return error_entry(job, "target_mismatch", "trigger index missing");
            };
            let same_meta = trigger.get("dependencyHrid").and_then(Value::as_str)
                == Some(target.dependency_hrid.as_str())
                && trigger.get("conditionHrid").and_then(Value::as_str)
                    == Some(target.condition_hrid.as_str())
                && trigger.get("comparatorHrid").and_then(Value::as_str)
                    == Some(target.comparator_hrid.as_str());
            if !same_meta {
                return error_entry(job, "target_mismatch", "trigger metadata changed");
            }
            trigger["value"] = json!(*value as f64);
        }
    }
    let data = match state.get_data(job.server_test) {
        Ok(data) => data,
        Err(message) => return error_entry(job, "data_error", &message),
    };
    let player_names: Vec<String> = sim
        .players
        .iter()
        .filter_map(|p| match &p.input {
            UnitInput::Player(pl) => Some(pl.hrid.clone()),
            _ => None,
        })
        .collect();
    let mut run = match EncounterRun::simulation(sim, data) {
        Ok(run) => run,
        Err(message) => return error_entry(job, "simulation_error", &message),
    };
    loop {
        if job.cancel.load(Ordering::Relaxed) {
            return cancelled_entry(job);
        }
        if run.done() {
            break;
        }
        if let Err(message) = run.advance(1000) {
            return error_entry(job, "simulation_error", &message);
        }
    }
    if job.cancel.load(Ordering::Relaxed) {
        return cancelled_entry(job);
    }
    let summary = match run.simulation_summary() {
        Ok(summary) => summary,
        Err(message) => return error_entry(job, "metrics_error", &message),
    };
    let summary_val = match serde_json::to_value(&summary) {
        Ok(value) => value,
        Err(_) => return error_entry(job, "encode_error", "Cannot encode summary"),
    };
    let metrics = compute_metrics_from_result(&summary_val["result"], &player_names, job.lite);
    let mut entry = json!({
        "candidateId": job.candidate_id,
        "seed": job.seed,
        "status": "ok",
        "simulatedTimeNs": metrics["simulatedTimeNs"],
        "metrics": metrics,
    });
    if !job.lite {
        entry["full"] = summary_val;
    }
    entry
}

fn compute_metrics_from_result(result: &Value, player_names: &[String], lite: bool) -> Value {
    let sim_ns = result["simulatedTime"].as_f64().unwrap_or(0.0);
    let hours = sim_ns / 3_600_000_000_000.0;
    let seconds = sim_ns / 1_000_000_000.0;
    let dungeon = result["isDungeon"].as_bool().unwrap_or(false);
    let labyrinth = result["isLabyrinth"].as_bool().unwrap_or(false);
    let encounters = result["encounters"].as_f64().unwrap_or(0.0);
    let completed = result["dungeonsCompleted"].as_u64().unwrap_or(0);
    let failed = result["dungeonsFailed"].as_u64().unwrap_or(0);
    let wipes = result["wipeEvents"].as_array().map_or(0, |a| a.len() as u64);
    let eph = if hours > 0.0 { encounters / hours } else { 0.0 };
    let avg_completion_minutes = if completed > 0 && hours > 0.0 {
        Some(60.0 * hours / completed as f64)
    } else {
        None
    };

    let mut damage_by_player = serde_json::Map::new();
    let mut total_damage = 0.0f64;
    if let Some(attacks) = result["attacks"].as_object() {
        for name in player_names {
            let mut dmg = 0.0f64;
            if let Some(targets) = attacks.get(name).and_then(Value::as_object) {
                for abilities in targets.values().filter_map(Value::as_object) {
                    for hist in abilities.values().filter_map(Value::as_object) {
                        for (dmg_key, count_val) in hist {
                            if let (Ok(d), Some(c)) = (dmg_key.parse::<f64>(), count_val.as_f64()) {
                                if d.is_finite() {
                                    dmg += d * c;
                                }
                            }
                        }
                    }
                }
            }
            damage_by_player.insert(name.clone(), json!(dmg));
            total_damage += dmg;
        }
    }

    let mut deaths = serde_json::Map::new();
    let mut total_deaths = 0.0f64;
    for name in player_names {
        let v = result["deaths"][name].as_f64().unwrap_or(0.0);
        deaths.insert(name.clone(), json!(v));
        total_deaths += v;
    }

    let skill_keys = ["stamina", "intelligence", "attack", "melee", "defense", "ranged", "magic"];
    let mut experience = serde_json::Map::new();
    let mut exp_per_hour = serde_json::Map::new();
    let mut total_exp = 0.0f64;
    for name in player_names {
        let mut skills = Vec::with_capacity(7);
        let mut hourly = Vec::with_capacity(7);
        for sk in &skill_keys {
            let v = result["experienceGained"][name][sk].as_f64().unwrap_or(0.0);
            skills.push(v);
            hourly.push(if hours > 0.0 { v / hours } else { 0.0 });
            total_exp += v;
        }
        experience.insert(name.clone(), json!(skills));
        exp_per_hour.insert(name.clone(), json!(hourly));
    }

    let mut mana_used = serde_json::Map::new();
    let mut mana_used_per_hour = serde_json::Map::new();
    for name in player_names {
        let total: f64 = result["manaUsed"][name]
            .as_object()
            .map_or(0.0, |m| m.values().filter_map(Value::as_f64).sum());
        mana_used.insert(name.clone(), json!(total));
        mana_used_per_hour.insert(name.clone(), json!(if hours > 0.0 { total / hours } else { 0.0 }));
    }

    let mut ran_out_of_mana = serde_json::Map::new();
    let mut oom_time_seconds = serde_json::Map::new();
    for name in player_names {
        let flag = result["playerRanOutOfMana"][name].as_bool().unwrap_or(false);
        ran_out_of_mana.insert(name.clone(), json!(flag));
        let total_ns = result["playerRanOutOfManaTime"][name]["totalTimeForOutOfMana"]
            .as_f64()
            .unwrap_or(0.0);
        oom_time_seconds.insert(name.clone(), json!(total_ns / 1_000_000_000.0));
    }

    let player_count = player_names.len().max(1) as f64;
    json!({
        "statisticsMode": if lite { "lite" } else { "full" },
        "simulatedTimeNs": sim_ns,
        "hours": hours,
        "seconds": seconds,
        "isDungeon": dungeon,
        "isLabyrinth": labyrinth,
        "encounters": encounters,
        "dungeonsCompleted": completed,
        "dungeonsFailed": failed,
        "wipes": wipes,
        "wipesPer100Hours": if hours > 0.0 { wipes as f64 * 100.0 / hours } else { 0.0 },
        "eph": eph,
        "avgCompletionMinutes": avg_completion_minutes,
        "teamDps": if seconds > 0.0 { total_damage / seconds } else { 0.0 },
        "totalDamage": total_damage,
        "damageByPlayer": Value::Object(damage_by_player),
        "deaths": Value::Object(deaths),
        "totalDeaths": total_deaths,
        "deathsPerHour": if hours > 0.0 { total_deaths / hours } else { 0.0 },
        "experience": Value::Object(experience),
        "expPerHourByPlayerSkills": Value::Object(exp_per_hour),
        "expPerHourTotal": if hours > 0.0 { total_exp / hours } else { 0.0 },
        "expPerHourPerPlayer": if hours > 0.0 { total_exp / hours / player_count } else { 0.0 },
        "manaUsed": Value::Object(mana_used),
        "manaUsedPerHour": Value::Object(mana_used_per_hour),
        "ranOutOfMana": Value::Object(ran_out_of_mana),
        "oomTimeSeconds": Value::Object(oom_time_seconds),
        "playerCount": player_names.len(),
    })
}

fn fnv1a64(bytes: &[u8]) -> u64 {
    let mut hash: u64 = 0xcbf29ce484222325;
    for byte in bytes {
        hash ^= u64::from(*byte);
        hash = hash.wrapping_mul(0x100000001b3);
    }
    hash
}

pub fn environment_fingerprint(
    request: &Value,
    targets: &[Target],
    server_test: bool,
    config: &WorkerConfig,
) -> String {
    let players: Vec<Value> = request["players"]
        .as_array()
        .map(|list| {
            list.iter()
                .map(|p| {
                    let input = &p["input"];
                    let abilities: Vec<Value> = input["abilities"]
                        .as_array()
                        .map(|list| {
                            list.iter()
                                .map(|a| {
                                    json!([
                                        a["hrid"],
                                        a["level"],
                                        a["triggers"],
                                    ])
                                })
                                .collect()
                        })
                        .unwrap_or_default();
                    json!({
                        "hrid": input["hrid"],
                        "abilities": abilities,
                        "extra": {
                            "testServer": p["extra"]["testServer"],
                            "personalBuffs": p["extra"]["personalBuffs"],
                        }
                    })
                })
                .collect()
        })
        .unwrap_or_default();
    let target_list: Vec<Value> = targets
        .iter()
        .map(|t| {
            json!({
                "playerHrid": t.player_hrid,
                "abilityHrid": t.ability_hrid,
                "slots": t.slots,
                "triggerIndex": t.trigger_index,
                "dependencyHrid": t.dependency_hrid,
                "conditionHrid": t.condition_hrid,
                "comparatorHrid": t.comparator_hrid,
                "oldValue": t.old_value,
            })
        })
        .collect();
    let payload = json!({
        "server": if server_test { "test" } else { "live" },
        "dataSha": if server_test { &config.test_sha } else { &config.live_sha },
        "zone": request["zone"],
        "labyrinth": request["labyrinth"],
        "timeLimit": request["timeLimit"],
        "players": players,
        "targets": target_list,
    });
    format!("fnv1a64:{:016x}", fnv1a64(payload.to_string().as_bytes()))
}
