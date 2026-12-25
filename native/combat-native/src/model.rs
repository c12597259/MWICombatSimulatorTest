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
        if let Err(message) = run.advance(10_000) {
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
    let (metrics, full_opt) = if job.lite {
        let metrics = match extract_lite_metrics(&summary, &player_names) {
            Ok(metrics) => metrics,
            Err(message) => return error_entry(job, "metrics_error", &message),
        };
        (metrics, None)
    } else {
        let summary_val = match serde_json::to_value(&summary) {
            Ok(value) => value,
            Err(_) => return error_entry(job, "encode_error", "Cannot encode summary"),
        };
        let metrics = compute_metrics_from_result(&summary_val["result"], &player_names, false);
        (metrics, Some(summary_val))
    };
    let mut entry = json!({
        "candidateId": job.candidate_id,
        "seed": job.seed,
        "status": "ok",
        "simulatedTimeNs": metrics["simulatedTimeNs"],
        "metrics": metrics,
    });
    if let Some(summary_val) = full_opt {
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

    let last_dungeon_finish_ns = result["lastDungeonFinishTime"].as_f64().unwrap_or(0.0);
    let last_encounter_finish_ns = result["lastEncounterFinishTime"].as_f64().unwrap_or(0.0);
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
        "lastDungeonFinishTimeNs": last_dungeon_finish_ns,
        "lastEncounterFinishTimeNs": last_encounter_finish_ns,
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

mod lite_extract {
    use serde::ser::{
        Error as SerError, SerializeMap, SerializeSeq, SerializeStruct, SerializeStructVariant,
        SerializeTuple, SerializeTupleStruct, SerializeTupleVariant,
    };
    use serde::{Serialize, Serializer};
    use std::fmt;

    #[derive(Debug)]
    pub struct ExtractErr(pub String);
    impl fmt::Display for ExtractErr {
        fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
            f.write_str(&self.0)
        }
    }
    impl std::error::Error for ExtractErr {}
    impl SerError for ExtractErr {
        fn custom<T: fmt::Display>(msg: T) -> Self {
            Self(msg.to_string())
        }
    }

    pub struct LiteStats {
        pub player_names: Vec<String>,
        pub sim_ns: f64,
        pub is_dungeon: bool,
        pub is_labyrinth: bool,
        pub encounters: f64,
        pub completed: u64,
        pub failed: u64,
        pub wipes: u64,
        pub last_dungeon_finish_ns: f64,
        pub last_encounter_finish_ns: f64,
        pub damage: Vec<f64>,
        pub deaths: Vec<f64>,
        pub experience: Vec<[f64; 7]>,
        pub mana_used: Vec<f64>,
        pub oom: Vec<bool>,
        pub oom_time_ns: Vec<f64>,
    }

    impl LiteStats {
        pub fn new(player_names: &[String]) -> Self {
            let n = player_names.len();
            Self {
                player_names: player_names.to_vec(),
                sim_ns: 0.0,
                is_dungeon: false,
                is_labyrinth: false,
                encounters: 0.0,
                completed: 0,
                failed: 0,
                wipes: 0,
                last_dungeon_finish_ns: 0.0,
                last_encounter_finish_ns: 0.0,
                damage: vec![0.0; n],
                deaths: vec![0.0; n],
                experience: vec![[0.0; 7]; n],
                mana_used: vec![0.0; n],
                oom: vec![false; n],
                oom_time_ns: vec![0.0; n],
            }
        }
        fn player_index(&self, name: &str) -> Option<usize> {
            self.player_names.iter().position(|p| p == name)
        }
    }

    fn skill_index(name: &str) -> Option<usize> {
        match name {
            "stamina" => Some(0),
            "intelligence" => Some(1),
            "attack" => Some(2),
            "melee" => Some(3),
            "defense" => Some(4),
            "ranged" => Some(5),
            "magic" => Some(6),
            _ => None,
        }
    }

    struct CaptureKey(String);
    impl Serializer for &mut CaptureKey {
        type Ok = ();
        type Error = ExtractErr;
        type SerializeSeq = IgnoreSer;
        type SerializeTuple = IgnoreSer;
        type SerializeTupleStruct = IgnoreSer;
        type SerializeTupleVariant = IgnoreSer;
        type SerializeMap = IgnoreSer;
        type SerializeStruct = IgnoreSer;
        type SerializeStructVariant = IgnoreSer;
        fn serialize_str(self, v: &str) -> Result<(), ExtractErr> {
            self.0.clear();
            self.0.push_str(v);
            Ok(())
        }
        fn serialize_bool(self, _v: bool) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_i8(self, _v: i8) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_i16(self, _v: i16) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_i32(self, _v: i32) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_i64(self, _v: i64) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_u8(self, _v: u8) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_u16(self, _v: u16) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_u32(self, _v: u32) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_u64(self, _v: u64) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_f32(self, _v: f32) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_f64(self, _v: f64) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_char(self, _v: char) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_bytes(self, _v: &[u8]) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_none(self) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_some<T: ?Sized + Serialize>(self, v: &T) -> Result<(), ExtractErr> { v.serialize(self) }
        fn serialize_unit(self) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_unit_struct(self, _n: &'static str) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_unit_variant(self, _n: &'static str, _i: u32, _v: &'static str) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_newtype_struct<T: ?Sized + Serialize>(self, _n: &'static str, v: &T) -> Result<(), ExtractErr> { v.serialize(self) }
        fn serialize_newtype_variant<T: ?Sized + Serialize>(self, _n: &'static str, _i: u32, _vn: &'static str, v: &T) -> Result<(), ExtractErr> { v.serialize(self) }
        fn serialize_seq(self, _l: Option<usize>) -> Result<IgnoreSer, ExtractErr> { Ok(IgnoreSer) }
        fn serialize_tuple(self, _l: usize) -> Result<IgnoreSer, ExtractErr> { Ok(IgnoreSer) }
        fn serialize_tuple_struct(self, _n: &'static str, _l: usize) -> Result<IgnoreSer, ExtractErr> { Ok(IgnoreSer) }
        fn serialize_tuple_variant(self, _n: &'static str, _i: u32, _vn: &'static str, _l: usize) -> Result<IgnoreSer, ExtractErr> { Ok(IgnoreSer) }
        fn serialize_map(self, _l: Option<usize>) -> Result<IgnoreSer, ExtractErr> { Ok(IgnoreSer) }
        fn serialize_struct(self, _n: &'static str, _l: usize) -> Result<IgnoreSer, ExtractErr> { Ok(IgnoreSer) }
        fn serialize_struct_variant(self, _n: &'static str, _i: u32, _vn: &'static str, _l: usize) -> Result<IgnoreSer, ExtractErr> { Ok(IgnoreSer) }
    }

    #[derive(Clone, Copy)]
    pub struct IgnoreSer;
    impl Serializer for IgnoreSer {
        type Ok = ();
        type Error = ExtractErr;
        type SerializeSeq = Self;
        type SerializeTuple = Self;
        type SerializeTupleStruct = Self;
        type SerializeTupleVariant = Self;
        type SerializeMap = Self;
        type SerializeStruct = Self;
        type SerializeStructVariant = Self;
        fn serialize_bool(self, _v: bool) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_i8(self, _v: i8) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_i16(self, _v: i16) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_i32(self, _v: i32) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_i64(self, _v: i64) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_u8(self, _v: u8) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_u16(self, _v: u16) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_u32(self, _v: u32) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_u64(self, _v: u64) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_f32(self, _v: f32) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_f64(self, _v: f64) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_char(self, _v: char) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_str(self, _v: &str) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_bytes(self, _v: &[u8]) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_none(self) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_some<T: ?Sized + Serialize>(self, v: &T) -> Result<(), ExtractErr> { v.serialize(self) }
        fn serialize_unit(self) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_unit_struct(self, _n: &'static str) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_unit_variant(self, _n: &'static str, _i: u32, _v: &'static str) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_newtype_struct<T: ?Sized + Serialize>(self, _n: &'static str, v: &T) -> Result<(), ExtractErr> { v.serialize(self) }
        fn serialize_newtype_variant<T: ?Sized + Serialize>(self, _n: &'static str, _i: u32, _vn: &'static str, v: &T) -> Result<(), ExtractErr> { v.serialize(self) }
        fn serialize_seq(self, _l: Option<usize>) -> Result<Self, ExtractErr> { Ok(self) }
        fn serialize_tuple(self, _l: usize) -> Result<Self, ExtractErr> { Ok(self) }
        fn serialize_tuple_struct(self, _n: &'static str, _l: usize) -> Result<Self, ExtractErr> { Ok(self) }
        fn serialize_tuple_variant(self, _n: &'static str, _i: u32, _vn: &'static str, _l: usize) -> Result<Self, ExtractErr> { Ok(self) }
        fn serialize_map(self, _l: Option<usize>) -> Result<Self, ExtractErr> { Ok(self) }
        fn serialize_struct(self, _n: &'static str, _l: usize) -> Result<Self, ExtractErr> { Ok(self) }
        fn serialize_struct_variant(self, _n: &'static str, _i: u32, _vn: &'static str, _l: usize) -> Result<Self, ExtractErr> { Ok(self) }
    }
    macro_rules! ignore_compound {
        ($trait:ident, $el_fn:ident) => {
            impl $trait for IgnoreSer {
                type Ok = ();
                type Error = ExtractErr;
                fn $el_fn<T: ?Sized + Serialize>(&mut self, _v: &T) -> Result<(), ExtractErr> { Ok(()) }
                fn end(self) -> Result<(), ExtractErr> { Ok(()) }
            }
        };
    }
    ignore_compound!(SerializeSeq, serialize_element);
    ignore_compound!(SerializeTuple, serialize_element);
    ignore_compound!(SerializeTupleStruct, serialize_field);
    ignore_compound!(SerializeTupleVariant, serialize_field);
    impl SerializeMap for IgnoreSer {
        type Ok = ();
        type Error = ExtractErr;
        fn serialize_key<T: ?Sized + Serialize>(&mut self, _k: &T) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_value<T: ?Sized + Serialize>(&mut self, _v: &T) -> Result<(), ExtractErr> { Ok(()) }
        fn end(self) -> Result<(), ExtractErr> { Ok(()) }
    }
    impl SerializeStruct for IgnoreSer {
        type Ok = ();
        type Error = ExtractErr;
        fn serialize_field<T: ?Sized + Serialize>(&mut self, _k: &'static str, _v: &T) -> Result<(), ExtractErr> { Ok(()) }
        fn end(self) -> Result<(), ExtractErr> { Ok(()) }
    }
    impl SerializeStructVariant for IgnoreSer {
        type Ok = ();
        type Error = ExtractErr;
        fn serialize_field<T: ?Sized + Serialize>(&mut self, _k: &'static str, _v: &T) -> Result<(), ExtractErr> { Ok(()) }
        fn end(self) -> Result<(), ExtractErr> { Ok(()) }
    }

    fn read_f64<T: ?Sized + Serialize>(v: &T) -> Result<f64, ExtractErr> {
        struct S(f64);
        impl Serializer for &mut S {
            type Ok = ();
            type Error = ExtractErr;
            type SerializeSeq = IgnoreSer;
            type SerializeTuple = IgnoreSer;
            type SerializeTupleStruct = IgnoreSer;
            type SerializeTupleVariant = IgnoreSer;
            type SerializeMap = IgnoreSer;
            type SerializeStruct = IgnoreSer;
            type SerializeStructVariant = IgnoreSer;
            fn serialize_bool(self, v: bool) -> Result<(), ExtractErr> { self.0 = if v { 1.0 } else { 0.0 }; Ok(()) }
            fn serialize_i8(self, v: i8) -> Result<(), ExtractErr> { self.0 = v as f64; Ok(()) }
            fn serialize_i16(self, v: i16) -> Result<(), ExtractErr> { self.0 = v as f64; Ok(()) }
            fn serialize_i32(self, v: i32) -> Result<(), ExtractErr> { self.0 = v as f64; Ok(()) }
            fn serialize_i64(self, v: i64) -> Result<(), ExtractErr> { self.0 = v as f64; Ok(()) }
            fn serialize_u8(self, v: u8) -> Result<(), ExtractErr> { self.0 = v as f64; Ok(()) }
            fn serialize_u16(self, v: u16) -> Result<(), ExtractErr> { self.0 = v as f64; Ok(()) }
            fn serialize_u32(self, v: u32) -> Result<(), ExtractErr> { self.0 = v as f64; Ok(()) }
            fn serialize_u64(self, v: u64) -> Result<(), ExtractErr> { self.0 = v as f64; Ok(()) }
            fn serialize_f32(self, v: f32) -> Result<(), ExtractErr> { self.0 = v as f64; Ok(()) }
            fn serialize_f64(self, v: f64) -> Result<(), ExtractErr> { self.0 = v; Ok(()) }
            fn serialize_char(self, _v: char) -> Result<(), ExtractErr> { Ok(()) }
            fn serialize_str(self, v: &str) -> Result<(), ExtractErr> { if let Ok(n) = v.parse::<f64>() { self.0 = n; } Ok(()) }
            fn serialize_bytes(self, _v: &[u8]) -> Result<(), ExtractErr> { Ok(()) }
            fn serialize_none(self) -> Result<(), ExtractErr> { Ok(()) }
            fn serialize_some<U: ?Sized + Serialize>(self, v: &U) -> Result<(), ExtractErr> { v.serialize(self) }
            fn serialize_unit(self) -> Result<(), ExtractErr> { Ok(()) }
            fn serialize_unit_struct(self, _n: &'static str) -> Result<(), ExtractErr> { Ok(()) }
            fn serialize_unit_variant(self, _n: &'static str, _i: u32, _v: &'static str) -> Result<(), ExtractErr> { Ok(()) }
            fn serialize_newtype_struct<U: ?Sized + Serialize>(self, _n: &'static str, v: &U) -> Result<(), ExtractErr> { v.serialize(self) }
            fn serialize_newtype_variant<U: ?Sized + Serialize>(self, _n: &'static str, _i: u32, _vn: &'static str, v: &U) -> Result<(), ExtractErr> { v.serialize(self) }
            fn serialize_seq(self, _l: Option<usize>) -> Result<IgnoreSer, ExtractErr> { Ok(IgnoreSer) }
            fn serialize_tuple(self, _l: usize) -> Result<IgnoreSer, ExtractErr> { Ok(IgnoreSer) }
            fn serialize_tuple_struct(self, _n: &'static str, _l: usize) -> Result<IgnoreSer, ExtractErr> { Ok(IgnoreSer) }
            fn serialize_tuple_variant(self, _n: &'static str, _i: u32, _vn: &'static str, _l: usize) -> Result<IgnoreSer, ExtractErr> { Ok(IgnoreSer) }
            fn serialize_map(self, _l: Option<usize>) -> Result<IgnoreSer, ExtractErr> { Ok(IgnoreSer) }
            fn serialize_struct(self, _n: &'static str, _l: usize) -> Result<IgnoreSer, ExtractErr> { Ok(IgnoreSer) }
            fn serialize_struct_variant(self, _n: &'static str, _i: u32, _vn: &'static str, _l: usize) -> Result<IgnoreSer, ExtractErr> { Ok(IgnoreSer) }
        }
        let mut s = S(0.0);
        v.serialize(&mut s)?;
        Ok(s.0)
    }

    fn read_bool<T: ?Sized + Serialize>(v: &T) -> Result<bool, ExtractErr> {
        struct S(bool);
        impl Serializer for &mut S {
            type Ok = ();
            type Error = ExtractErr;
            type SerializeSeq = IgnoreSer;
            type SerializeTuple = IgnoreSer;
            type SerializeTupleStruct = IgnoreSer;
            type SerializeTupleVariant = IgnoreSer;
            type SerializeMap = IgnoreSer;
            type SerializeStruct = IgnoreSer;
            type SerializeStructVariant = IgnoreSer;
            fn serialize_bool(self, v: bool) -> Result<(), ExtractErr> { self.0 = v; Ok(()) }
            fn serialize_i8(self, _v: i8) -> Result<(), ExtractErr> { Ok(()) }
            fn serialize_i16(self, _v: i16) -> Result<(), ExtractErr> { Ok(()) }
            fn serialize_i32(self, _v: i32) -> Result<(), ExtractErr> { Ok(()) }
            fn serialize_i64(self, _v: i64) -> Result<(), ExtractErr> { Ok(()) }
            fn serialize_u8(self, _v: u8) -> Result<(), ExtractErr> { Ok(()) }
            fn serialize_u16(self, _v: u16) -> Result<(), ExtractErr> { Ok(()) }
            fn serialize_u32(self, _v: u32) -> Result<(), ExtractErr> { Ok(()) }
            fn serialize_u64(self, _v: u64) -> Result<(), ExtractErr> { Ok(()) }
            fn serialize_f32(self, _v: f32) -> Result<(), ExtractErr> { Ok(()) }
            fn serialize_f64(self, _v: f64) -> Result<(), ExtractErr> { Ok(()) }
            fn serialize_char(self, _v: char) -> Result<(), ExtractErr> { Ok(()) }
            fn serialize_str(self, _v: &str) -> Result<(), ExtractErr> { Ok(()) }
            fn serialize_bytes(self, _v: &[u8]) -> Result<(), ExtractErr> { Ok(()) }
            fn serialize_none(self) -> Result<(), ExtractErr> { Ok(()) }
            fn serialize_some<U: ?Sized + Serialize>(self, v: &U) -> Result<(), ExtractErr> { v.serialize(self) }
            fn serialize_unit(self) -> Result<(), ExtractErr> { Ok(()) }
            fn serialize_unit_struct(self, _n: &'static str) -> Result<(), ExtractErr> { Ok(()) }
            fn serialize_unit_variant(self, _n: &'static str, _i: u32, _v: &'static str) -> Result<(), ExtractErr> { Ok(()) }
            fn serialize_newtype_struct<U: ?Sized + Serialize>(self, _n: &'static str, v: &U) -> Result<(), ExtractErr> { v.serialize(self) }
            fn serialize_newtype_variant<U: ?Sized + Serialize>(self, _n: &'static str, _i: u32, _vn: &'static str, v: &U) -> Result<(), ExtractErr> { v.serialize(self) }
            fn serialize_seq(self, _l: Option<usize>) -> Result<IgnoreSer, ExtractErr> { Ok(IgnoreSer) }
            fn serialize_tuple(self, _l: usize) -> Result<IgnoreSer, ExtractErr> { Ok(IgnoreSer) }
            fn serialize_tuple_struct(self, _n: &'static str, _l: usize) -> Result<IgnoreSer, ExtractErr> { Ok(IgnoreSer) }
            fn serialize_tuple_variant(self, _n: &'static str, _i: u32, _vn: &'static str, _l: usize) -> Result<IgnoreSer, ExtractErr> { Ok(IgnoreSer) }
            fn serialize_map(self, _l: Option<usize>) -> Result<IgnoreSer, ExtractErr> { Ok(IgnoreSer) }
            fn serialize_struct(self, _n: &'static str, _l: usize) -> Result<IgnoreSer, ExtractErr> { Ok(IgnoreSer) }
            fn serialize_struct_variant(self, _n: &'static str, _i: u32, _vn: &'static str, _l: usize) -> Result<IgnoreSer, ExtractErr> { Ok(IgnoreSer) }
        }
        let mut s = S(false);
        v.serialize(&mut s)?;
        Ok(s.0)
    }

    // Stream attacks -> targets -> abilities -> histogram -> accumulate directly into &mut f64
    struct HistSum<'a>(&'a mut f64);
    impl<'a> Serializer for HistSum<'a> {
        type Ok = ();
        type Error = ExtractErr;
        type SerializeSeq = IgnoreSer;
        type SerializeTuple = IgnoreSer;
        type SerializeTupleStruct = IgnoreSer;
        type SerializeTupleVariant = IgnoreSer;
        type SerializeMap = HistMap<'a>;
        type SerializeStruct = IgnoreSer;
        type SerializeStructVariant = IgnoreSer;
        fn serialize_bool(self, _v: bool) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_i8(self, _v: i8) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_i16(self, _v: i16) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_i32(self, _v: i32) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_i64(self, _v: i64) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_u8(self, _v: u8) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_u16(self, _v: u16) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_u32(self, _v: u32) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_u64(self, _v: u64) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_f32(self, _v: f32) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_f64(self, _v: f64) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_char(self, _v: char) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_str(self, _v: &str) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_bytes(self, _v: &[u8]) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_none(self) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_some<T: ?Sized + Serialize>(self, v: &T) -> Result<(), ExtractErr> { v.serialize(self) }
        fn serialize_unit(self) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_unit_struct(self, _n: &'static str) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_unit_variant(self, _n: &'static str, _i: u32, _v: &'static str) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_newtype_struct<T: ?Sized + Serialize>(self, _n: &'static str, v: &T) -> Result<(), ExtractErr> { v.serialize(self) }
        fn serialize_newtype_variant<T: ?Sized + Serialize>(self, _n: &'static str, _i: u32, _vn: &'static str, v: &T) -> Result<(), ExtractErr> { v.serialize(self) }
        fn serialize_seq(self, _l: Option<usize>) -> Result<IgnoreSer, ExtractErr> { Ok(IgnoreSer) }
        fn serialize_tuple(self, _l: usize) -> Result<IgnoreSer, ExtractErr> { Ok(IgnoreSer) }
        fn serialize_tuple_struct(self, _n: &'static str, _l: usize) -> Result<IgnoreSer, ExtractErr> { Ok(IgnoreSer) }
        fn serialize_tuple_variant(self, _n: &'static str, _i: u32, _vn: &'static str, _l: usize) -> Result<IgnoreSer, ExtractErr> { Ok(IgnoreSer) }
        fn serialize_map(self, _l: Option<usize>) -> Result<Self::SerializeMap, ExtractErr> {
            Ok(HistMap { out: self.0, dmg: None })
        }
        fn serialize_struct(self, _n: &'static str, _l: usize) -> Result<IgnoreSer, ExtractErr> { Ok(IgnoreSer) }
        fn serialize_struct_variant(self, _n: &'static str, _i: u32, _vn: &'static str, _l: usize) -> Result<IgnoreSer, ExtractErr> { Ok(IgnoreSer) }
    }
    struct HistMap<'a> { out: &'a mut f64, dmg: Option<f64> }
    impl SerializeMap for HistMap<'_> {
        type Ok = ();
        type Error = ExtractErr;
        fn serialize_key<T: ?Sized + Serialize>(&mut self, k: &T) -> Result<(), ExtractErr> {
            let mut buf = CaptureKey(String::new());
            k.serialize(&mut buf)?;
            self.dmg = buf.0.parse::<f64>().ok().filter(|d| d.is_finite());
            Ok(())
        }
        fn serialize_value<T: ?Sized + Serialize>(&mut self, v: &T) -> Result<(), ExtractErr> {
            if let Some(d) = self.dmg.take() {
                *self.out += d * read_f64(v)?;
            }
            Ok(())
        }
        fn end(self) -> Result<(), ExtractErr> { Ok(()) }
    }

    struct RecurseSum<'a>(&'a mut f64, u8);
    impl<'a> Serializer for RecurseSum<'a> {
        type Ok = ();
        type Error = ExtractErr;
        type SerializeSeq = IgnoreSer;
        type SerializeTuple = IgnoreSer;
        type SerializeTupleStruct = IgnoreSer;
        type SerializeTupleVariant = IgnoreSer;
        type SerializeMap = RecurseMap<'a>;
        type SerializeStruct = IgnoreSer;
        type SerializeStructVariant = IgnoreSer;
        fn serialize_bool(self, _v: bool) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_i8(self, _v: i8) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_i16(self, _v: i16) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_i32(self, _v: i32) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_i64(self, _v: i64) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_u8(self, _v: u8) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_u16(self, _v: u16) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_u32(self, _v: u32) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_u64(self, _v: u64) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_f32(self, _v: f32) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_f64(self, _v: f64) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_char(self, _v: char) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_str(self, _v: &str) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_bytes(self, _v: &[u8]) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_none(self) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_some<T: ?Sized + Serialize>(self, v: &T) -> Result<(), ExtractErr> { v.serialize(self) }
        fn serialize_unit(self) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_unit_struct(self, _n: &'static str) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_unit_variant(self, _n: &'static str, _i: u32, _v: &'static str) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_newtype_struct<T: ?Sized + Serialize>(self, _n: &'static str, v: &T) -> Result<(), ExtractErr> { v.serialize(self) }
        fn serialize_newtype_variant<T: ?Sized + Serialize>(self, _n: &'static str, _i: u32, _vn: &'static str, v: &T) -> Result<(), ExtractErr> { v.serialize(self) }
        fn serialize_seq(self, _l: Option<usize>) -> Result<IgnoreSer, ExtractErr> { Ok(IgnoreSer) }
        fn serialize_tuple(self, _l: usize) -> Result<IgnoreSer, ExtractErr> { Ok(IgnoreSer) }
        fn serialize_tuple_struct(self, _n: &'static str, _l: usize) -> Result<IgnoreSer, ExtractErr> { Ok(IgnoreSer) }
        fn serialize_tuple_variant(self, _n: &'static str, _i: u32, _vn: &'static str, _l: usize) -> Result<IgnoreSer, ExtractErr> { Ok(IgnoreSer) }
        fn serialize_map(self, _l: Option<usize>) -> Result<Self::SerializeMap, ExtractErr> {
            Ok(RecurseMap { out: self.0, depth: self.1 })
        }
        fn serialize_struct(self, _n: &'static str, _l: usize) -> Result<IgnoreSer, ExtractErr> { Ok(IgnoreSer) }
        fn serialize_struct_variant(self, _n: &'static str, _i: u32, _vn: &'static str, _l: usize) -> Result<IgnoreSer, ExtractErr> { Ok(IgnoreSer) }
    }
    struct RecurseMap<'a> { out: &'a mut f64, depth: u8 }
    impl SerializeMap for RecurseMap<'_> {
        type Ok = ();
        type Error = ExtractErr;
        fn serialize_key<T: ?Sized + Serialize>(&mut self, _k: &T) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_value<T: ?Sized + Serialize>(&mut self, v: &T) -> Result<(), ExtractErr> {
            if self.depth == 0 {
                v.serialize(HistSum(self.out))
            } else {
                v.serialize(RecurseSum(self.out, self.depth - 1))
            }
        }
        fn end(self) -> Result<(), ExtractErr> { Ok(()) }
    }

    // Specialized sub-serializers for result fields
    enum SubField {
        Attacks,
        Deaths,
        Experience,
        ManaUsed,
        OomFlag,
        OomTime,
        Wipes,
    }

    struct SubSer<'a>(&'a mut LiteStats, SubField);
    impl<'a> Serializer for SubSer<'a> {
        type Ok = ();
        type Error = ExtractErr;
        type SerializeSeq = SeqCount<'a>;
        type SerializeTuple = IgnoreSer;
        type SerializeTupleStruct = IgnoreSer;
        type SerializeTupleVariant = IgnoreSer;
        type SerializeMap = PlayerMap<'a>;
        type SerializeStruct = IgnoreSer;
        type SerializeStructVariant = IgnoreSer;
        fn serialize_bool(self, _v: bool) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_i8(self, _v: i8) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_i16(self, _v: i16) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_i32(self, _v: i32) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_i64(self, _v: i64) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_u8(self, _v: u8) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_u16(self, _v: u16) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_u32(self, _v: u32) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_u64(self, _v: u64) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_f32(self, _v: f32) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_f64(self, _v: f64) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_char(self, _v: char) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_str(self, _v: &str) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_bytes(self, _v: &[u8]) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_none(self) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_some<T: ?Sized + Serialize>(self, v: &T) -> Result<(), ExtractErr> { v.serialize(self) }
        fn serialize_unit(self) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_unit_struct(self, _n: &'static str) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_unit_variant(self, _n: &'static str, _i: u32, _v: &'static str) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_newtype_struct<T: ?Sized + Serialize>(self, _n: &'static str, v: &T) -> Result<(), ExtractErr> { v.serialize(self) }
        fn serialize_newtype_variant<T: ?Sized + Serialize>(self, _n: &'static str, _i: u32, _vn: &'static str, v: &T) -> Result<(), ExtractErr> { v.serialize(self) }
        fn serialize_seq(self, _l: Option<usize>) -> Result<SeqCount<'a>, ExtractErr> {
            Ok(SeqCount(&mut self.0.wipes))
        }
        fn serialize_tuple(self, _l: usize) -> Result<IgnoreSer, ExtractErr> { Ok(IgnoreSer) }
        fn serialize_tuple_struct(self, _n: &'static str, _l: usize) -> Result<IgnoreSer, ExtractErr> { Ok(IgnoreSer) }
        fn serialize_tuple_variant(self, _n: &'static str, _i: u32, _vn: &'static str, _l: usize) -> Result<IgnoreSer, ExtractErr> { Ok(IgnoreSer) }
        fn serialize_map(self, _l: Option<usize>) -> Result<PlayerMap<'a>, ExtractErr> {
            Ok(PlayerMap { stats: self.0, field: self.1, player_idx: None })
        }
        fn serialize_struct(self, _n: &'static str, _l: usize) -> Result<IgnoreSer, ExtractErr> { Ok(IgnoreSer) }
        fn serialize_struct_variant(self, _n: &'static str, _i: u32, _vn: &'static str, _l: usize) -> Result<IgnoreSer, ExtractErr> { Ok(IgnoreSer) }
    }

    struct SeqCount<'a>(&'a mut u64);
    impl SerializeSeq for SeqCount<'_> {
        type Ok = ();
        type Error = ExtractErr;
        fn serialize_element<T: ?Sized + Serialize>(&mut self, _v: &T) -> Result<(), ExtractErr> {
            *self.0 += 1;
            Ok(())
        }
        fn end(self) -> Result<(), ExtractErr> { Ok(()) }
    }

    struct PlayerMap<'a> { stats: &'a mut LiteStats, field: SubField, player_idx: Option<usize> }
    impl SerializeMap for PlayerMap<'_> {
        type Ok = ();
        type Error = ExtractErr;
        fn serialize_key<T: ?Sized + Serialize>(&mut self, k: &T) -> Result<(), ExtractErr> {
            let mut buf = CaptureKey(String::new());
            k.serialize(&mut buf)?;
            self.player_idx = self.stats.player_index(&buf.0);
            Ok(())
        }
        fn serialize_value<T: ?Sized + Serialize>(&mut self, v: &T) -> Result<(), ExtractErr> {
            let Some(idx) = self.player_idx.take() else { return Ok(()); };
            match self.field {
                SubField::Attacks => v.serialize(RecurseSum(&mut self.stats.damage[idx], 1)),
                SubField::Deaths => { self.stats.deaths[idx] = read_f64(v)?; Ok(()) }
                SubField::Experience => v.serialize(ExpSer(&mut self.stats.experience[idx])),
                SubField::ManaUsed => v.serialize(FlatSum(&mut self.stats.mana_used[idx])),
                SubField::OomFlag => { self.stats.oom[idx] = read_bool(v)?; Ok(()) }
                SubField::OomTime => v.serialize(OomTimeSer(&mut self.stats.oom_time_ns[idx])),
                SubField::Wipes => Ok(()),
            }
        }
        fn end(self) -> Result<(), ExtractErr> { Ok(()) }
    }

    struct ExpSer<'a>(&'a mut [f64; 7]);
    impl<'a> Serializer for ExpSer<'a> {
        type Ok = ();
        type Error = ExtractErr;
        type SerializeSeq = IgnoreSer;
        type SerializeTuple = IgnoreSer;
        type SerializeTupleStruct = IgnoreSer;
        type SerializeTupleVariant = IgnoreSer;
        type SerializeMap = ExpMap<'a>;
        type SerializeStruct = IgnoreSer;
        type SerializeStructVariant = IgnoreSer;
        fn serialize_bool(self, _v: bool) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_i8(self, _v: i8) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_i16(self, _v: i16) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_i32(self, _v: i32) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_i64(self, _v: i64) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_u8(self, _v: u8) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_u16(self, _v: u16) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_u32(self, _v: u32) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_u64(self, _v: u64) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_f32(self, _v: f32) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_f64(self, _v: f64) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_char(self, _v: char) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_str(self, _v: &str) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_bytes(self, _v: &[u8]) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_none(self) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_some<T: ?Sized + Serialize>(self, v: &T) -> Result<(), ExtractErr> { v.serialize(self) }
        fn serialize_unit(self) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_unit_struct(self, _n: &'static str) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_unit_variant(self, _n: &'static str, _i: u32, _v: &'static str) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_newtype_struct<T: ?Sized + Serialize>(self, _n: &'static str, v: &T) -> Result<(), ExtractErr> { v.serialize(self) }
        fn serialize_newtype_variant<T: ?Sized + Serialize>(self, _n: &'static str, _i: u32, _vn: &'static str, v: &T) -> Result<(), ExtractErr> { v.serialize(self) }
        fn serialize_seq(self, _l: Option<usize>) -> Result<IgnoreSer, ExtractErr> { Ok(IgnoreSer) }
        fn serialize_tuple(self, _l: usize) -> Result<IgnoreSer, ExtractErr> { Ok(IgnoreSer) }
        fn serialize_tuple_struct(self, _n: &'static str, _l: usize) -> Result<IgnoreSer, ExtractErr> { Ok(IgnoreSer) }
        fn serialize_tuple_variant(self, _n: &'static str, _i: u32, _vn: &'static str, _l: usize) -> Result<IgnoreSer, ExtractErr> { Ok(IgnoreSer) }
        fn serialize_map(self, _l: Option<usize>) -> Result<ExpMap<'a>, ExtractErr> { Ok(ExpMap { out: self.0, sk: None }) }
        fn serialize_struct(self, _n: &'static str, _l: usize) -> Result<IgnoreSer, ExtractErr> { Ok(IgnoreSer) }
        fn serialize_struct_variant(self, _n: &'static str, _i: u32, _vn: &'static str, _l: usize) -> Result<IgnoreSer, ExtractErr> { Ok(IgnoreSer) }
    }
    struct ExpMap<'a> { out: &'a mut [f64; 7], sk: Option<usize> }
    impl SerializeMap for ExpMap<'_> {
        type Ok = ();
        type Error = ExtractErr;
        fn serialize_key<T: ?Sized + Serialize>(&mut self, k: &T) -> Result<(), ExtractErr> {
            let mut buf = CaptureKey(String::new());
            k.serialize(&mut buf)?;
            self.sk = skill_index(&buf.0);
            Ok(())
        }
        fn serialize_value<T: ?Sized + Serialize>(&mut self, v: &T) -> Result<(), ExtractErr> {
            if let Some(i) = self.sk.take() {
                self.out[i] = read_f64(v)?;
            }
            Ok(())
        }
        fn end(self) -> Result<(), ExtractErr> { Ok(()) }
    }

    struct FlatSum<'a>(&'a mut f64);
    impl<'a> Serializer for FlatSum<'a> {
        type Ok = ();
        type Error = ExtractErr;
        type SerializeSeq = IgnoreSer;
        type SerializeTuple = IgnoreSer;
        type SerializeTupleStruct = IgnoreSer;
        type SerializeTupleVariant = IgnoreSer;
        type SerializeMap = FlatSumMap<'a>;
        type SerializeStruct = IgnoreSer;
        type SerializeStructVariant = IgnoreSer;
        fn serialize_bool(self, _v: bool) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_i8(self, _v: i8) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_i16(self, _v: i16) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_i32(self, _v: i32) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_i64(self, _v: i64) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_u8(self, _v: u8) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_u16(self, _v: u16) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_u32(self, _v: u32) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_u64(self, _v: u64) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_f32(self, _v: f32) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_f64(self, _v: f64) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_char(self, _v: char) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_str(self, _v: &str) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_bytes(self, _v: &[u8]) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_none(self) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_some<T: ?Sized + Serialize>(self, v: &T) -> Result<(), ExtractErr> { v.serialize(self) }
        fn serialize_unit(self) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_unit_struct(self, _n: &'static str) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_unit_variant(self, _n: &'static str, _i: u32, _v: &'static str) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_newtype_struct<T: ?Sized + Serialize>(self, _n: &'static str, v: &T) -> Result<(), ExtractErr> { v.serialize(self) }
        fn serialize_newtype_variant<T: ?Sized + Serialize>(self, _n: &'static str, _i: u32, _vn: &'static str, v: &T) -> Result<(), ExtractErr> { v.serialize(self) }
        fn serialize_seq(self, _l: Option<usize>) -> Result<IgnoreSer, ExtractErr> { Ok(IgnoreSer) }
        fn serialize_tuple(self, _l: usize) -> Result<IgnoreSer, ExtractErr> { Ok(IgnoreSer) }
        fn serialize_tuple_struct(self, _n: &'static str, _l: usize) -> Result<IgnoreSer, ExtractErr> { Ok(IgnoreSer) }
        fn serialize_tuple_variant(self, _n: &'static str, _i: u32, _vn: &'static str, _l: usize) -> Result<IgnoreSer, ExtractErr> { Ok(IgnoreSer) }
        fn serialize_map(self, _l: Option<usize>) -> Result<FlatSumMap<'a>, ExtractErr> { Ok(FlatSumMap(self.0)) }
        fn serialize_struct(self, _n: &'static str, _l: usize) -> Result<IgnoreSer, ExtractErr> { Ok(IgnoreSer) }
        fn serialize_struct_variant(self, _n: &'static str, _i: u32, _vn: &'static str, _l: usize) -> Result<IgnoreSer, ExtractErr> { Ok(IgnoreSer) }
    }
    struct FlatSumMap<'a>(&'a mut f64);
    impl SerializeMap for FlatSumMap<'_> {
        type Ok = ();
        type Error = ExtractErr;
        fn serialize_key<T: ?Sized + Serialize>(&mut self, _k: &T) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_value<T: ?Sized + Serialize>(&mut self, v: &T) -> Result<(), ExtractErr> {
            *self.0 += read_f64(v)?;
            Ok(())
        }
        fn end(self) -> Result<(), ExtractErr> { Ok(()) }
    }

    struct OomTimeSer<'a>(&'a mut f64);
    impl<'a> Serializer for OomTimeSer<'a> {
        type Ok = ();
        type Error = ExtractErr;
        type SerializeSeq = IgnoreSer;
        type SerializeTuple = IgnoreSer;
        type SerializeTupleStruct = IgnoreSer;
        type SerializeTupleVariant = IgnoreSer;
        type SerializeMap = OomTimeMap<'a>;
        type SerializeStruct = OomTimeMap<'a>;
        type SerializeStructVariant = IgnoreSer;
        fn serialize_bool(self, _v: bool) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_i8(self, _v: i8) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_i16(self, _v: i16) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_i32(self, _v: i32) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_i64(self, _v: i64) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_u8(self, _v: u8) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_u16(self, _v: u16) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_u32(self, _v: u32) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_u64(self, _v: u64) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_f32(self, _v: f32) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_f64(self, _v: f64) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_char(self, _v: char) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_str(self, _v: &str) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_bytes(self, _v: &[u8]) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_none(self) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_some<T: ?Sized + Serialize>(self, v: &T) -> Result<(), ExtractErr> { v.serialize(self) }
        fn serialize_unit(self) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_unit_struct(self, _n: &'static str) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_unit_variant(self, _n: &'static str, _i: u32, _v: &'static str) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_newtype_struct<T: ?Sized + Serialize>(self, _n: &'static str, v: &T) -> Result<(), ExtractErr> { v.serialize(self) }
        fn serialize_newtype_variant<T: ?Sized + Serialize>(self, _n: &'static str, _i: u32, _vn: &'static str, v: &T) -> Result<(), ExtractErr> { v.serialize(self) }
        fn serialize_seq(self, _l: Option<usize>) -> Result<IgnoreSer, ExtractErr> { Ok(IgnoreSer) }
        fn serialize_tuple(self, _l: usize) -> Result<IgnoreSer, ExtractErr> { Ok(IgnoreSer) }
        fn serialize_tuple_struct(self, _n: &'static str, _l: usize) -> Result<IgnoreSer, ExtractErr> { Ok(IgnoreSer) }
        fn serialize_tuple_variant(self, _n: &'static str, _i: u32, _vn: &'static str, _l: usize) -> Result<IgnoreSer, ExtractErr> { Ok(IgnoreSer) }
        fn serialize_map(self, _l: Option<usize>) -> Result<OomTimeMap<'a>, ExtractErr> { Ok(OomTimeMap { out: self.0, hit: false }) }
        fn serialize_struct(self, _n: &'static str, _l: usize) -> Result<OomTimeMap<'a>, ExtractErr> { Ok(OomTimeMap { out: self.0, hit: false }) }
        fn serialize_struct_variant(self, _n: &'static str, _i: u32, _vn: &'static str, _l: usize) -> Result<IgnoreSer, ExtractErr> { Ok(IgnoreSer) }
    }
    struct OomTimeMap<'a> { out: &'a mut f64, hit: bool }
    impl SerializeMap for OomTimeMap<'_> {
        type Ok = ();
        type Error = ExtractErr;
        fn serialize_key<T: ?Sized + Serialize>(&mut self, k: &T) -> Result<(), ExtractErr> {
            let mut buf = CaptureKey(String::new());
            k.serialize(&mut buf)?;
            self.hit = buf.0 == "totalTimeForOutOfMana";
            Ok(())
        }
        fn serialize_value<T: ?Sized + Serialize>(&mut self, v: &T) -> Result<(), ExtractErr> {
            if self.hit { *self.out = read_f64(v)?; self.hit = false; }
            Ok(())
        }
        fn end(self) -> Result<(), ExtractErr> { Ok(()) }
    }
    impl SerializeStruct for OomTimeMap<'_> {
        type Ok = ();
        type Error = ExtractErr;
        fn serialize_field<T: ?Sized + Serialize>(&mut self, k: &'static str, v: &T) -> Result<(), ExtractErr> {
            if k == "totalTimeForOutOfMana" { *self.out = read_f64(v)?; }
            Ok(())
        }
        fn end(self) -> Result<(), ExtractErr> { Ok(()) }
    }

    struct ResultSer<'a>(&'a mut LiteStats);
    impl<'a> Serializer for ResultSer<'a> {
        type Ok = ();
        type Error = ExtractErr;
        type SerializeSeq = IgnoreSer;
        type SerializeTuple = IgnoreSer;
        type SerializeTupleStruct = IgnoreSer;
        type SerializeTupleVariant = IgnoreSer;
        type SerializeMap = ResultMap<'a>;
        type SerializeStruct = IgnoreSer;
        type SerializeStructVariant = IgnoreSer;
        fn serialize_bool(self, _v: bool) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_i8(self, _v: i8) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_i16(self, _v: i16) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_i32(self, _v: i32) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_i64(self, _v: i64) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_u8(self, _v: u8) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_u16(self, _v: u16) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_u32(self, _v: u32) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_u64(self, _v: u64) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_f32(self, _v: f32) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_f64(self, _v: f64) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_char(self, _v: char) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_str(self, _v: &str) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_bytes(self, _v: &[u8]) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_none(self) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_some<T: ?Sized + Serialize>(self, v: &T) -> Result<(), ExtractErr> { v.serialize(self) }
        fn serialize_unit(self) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_unit_struct(self, _n: &'static str) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_unit_variant(self, _n: &'static str, _i: u32, _v: &'static str) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_newtype_struct<T: ?Sized + Serialize>(self, _n: &'static str, v: &T) -> Result<(), ExtractErr> { v.serialize(self) }
        fn serialize_newtype_variant<T: ?Sized + Serialize>(self, _n: &'static str, _i: u32, _vn: &'static str, v: &T) -> Result<(), ExtractErr> { v.serialize(self) }
        fn serialize_seq(self, _l: Option<usize>) -> Result<IgnoreSer, ExtractErr> { Ok(IgnoreSer) }
        fn serialize_tuple(self, _l: usize) -> Result<IgnoreSer, ExtractErr> { Ok(IgnoreSer) }
        fn serialize_tuple_struct(self, _n: &'static str, _l: usize) -> Result<IgnoreSer, ExtractErr> { Ok(IgnoreSer) }
        fn serialize_tuple_variant(self, _n: &'static str, _i: u32, _vn: &'static str, _l: usize) -> Result<IgnoreSer, ExtractErr> { Ok(IgnoreSer) }
        fn serialize_map(self, _l: Option<usize>) -> Result<ResultMap<'a>, ExtractErr> {
            Ok(ResultMap { stats: self.0, key: String::new() })
        }
        fn serialize_struct(self, _n: &'static str, _l: usize) -> Result<IgnoreSer, ExtractErr> { Ok(IgnoreSer) }
        fn serialize_struct_variant(self, _n: &'static str, _i: u32, _vn: &'static str, _l: usize) -> Result<IgnoreSer, ExtractErr> { Ok(IgnoreSer) }
    }
    struct ResultMap<'a> { stats: &'a mut LiteStats, key: String }
    impl SerializeMap for ResultMap<'_> {
        type Ok = ();
        type Error = ExtractErr;
        fn serialize_key<T: ?Sized + Serialize>(&mut self, k: &T) -> Result<(), ExtractErr> {
            let mut buf = CaptureKey(std::mem::take(&mut self.key));
            k.serialize(&mut buf)?;
            self.key = buf.0;
            Ok(())
        }
        fn serialize_value<T: ?Sized + Serialize>(&mut self, v: &T) -> Result<(), ExtractErr> {
            match self.key.as_str() {
                "simulatedTime" => self.stats.sim_ns = read_f64(v)?,
                "isDungeon" => self.stats.is_dungeon = read_bool(v)?,
                "isLabyrinth" => self.stats.is_labyrinth = read_bool(v)?,
                "encounters" => self.stats.encounters = read_f64(v)?,
                "dungeonsCompleted" => self.stats.completed = read_f64(v)?.max(0.0).round() as u64,
                "dungeonsFailed" => self.stats.failed = read_f64(v)?.max(0.0).round() as u64,
                "lastDungeonFinishTime" => self.stats.last_dungeon_finish_ns = read_f64(v)?,
                "lastEncounterFinishTime" => self.stats.last_encounter_finish_ns = read_f64(v)?,
                "attacks" => v.serialize(SubSer(self.stats, SubField::Attacks))?,
                "deaths" => v.serialize(SubSer(self.stats, SubField::Deaths))?,
                "experienceGained" => v.serialize(SubSer(self.stats, SubField::Experience))?,
                "manaUsed" => v.serialize(SubSer(self.stats, SubField::ManaUsed))?,
                "playerRanOutOfMana" => v.serialize(SubSer(self.stats, SubField::OomFlag))?,
                "playerRanOutOfManaTime" => v.serialize(SubSer(self.stats, SubField::OomTime))?,
                "wipeEvents" => v.serialize(SubSer(self.stats, SubField::Wipes))?,
                _ => {}
            }
            Ok(())
        }
        fn end(self) -> Result<(), ExtractErr> { Ok(()) }
    }

    pub struct TopSer<'a>(pub &'a mut LiteStats);
    impl<'a> Serializer for TopSer<'a> {
        type Ok = ();
        type Error = ExtractErr;
        type SerializeSeq = IgnoreSer;
        type SerializeTuple = IgnoreSer;
        type SerializeTupleStruct = IgnoreSer;
        type SerializeTupleVariant = IgnoreSer;
        type SerializeMap = TopMap<'a>;
        type SerializeStruct = IgnoreSer;
        type SerializeStructVariant = IgnoreSer;
        fn serialize_bool(self, _v: bool) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_i8(self, _v: i8) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_i16(self, _v: i16) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_i32(self, _v: i32) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_i64(self, _v: i64) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_u8(self, _v: u8) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_u16(self, _v: u16) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_u32(self, _v: u32) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_u64(self, _v: u64) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_f32(self, _v: f32) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_f64(self, _v: f64) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_char(self, _v: char) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_str(self, _v: &str) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_bytes(self, _v: &[u8]) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_none(self) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_some<T: ?Sized + Serialize>(self, v: &T) -> Result<(), ExtractErr> { v.serialize(self) }
        fn serialize_unit(self) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_unit_struct(self, _n: &'static str) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_unit_variant(self, _n: &'static str, _i: u32, _v: &'static str) -> Result<(), ExtractErr> { Ok(()) }
        fn serialize_newtype_struct<T: ?Sized + Serialize>(self, _n: &'static str, v: &T) -> Result<(), ExtractErr> { v.serialize(self) }
        fn serialize_newtype_variant<T: ?Sized + Serialize>(self, _n: &'static str, _i: u32, _vn: &'static str, v: &T) -> Result<(), ExtractErr> { v.serialize(self) }
        fn serialize_seq(self, _l: Option<usize>) -> Result<IgnoreSer, ExtractErr> { Ok(IgnoreSer) }
        fn serialize_tuple(self, _l: usize) -> Result<IgnoreSer, ExtractErr> { Ok(IgnoreSer) }
        fn serialize_tuple_struct(self, _n: &'static str, _l: usize) -> Result<IgnoreSer, ExtractErr> { Ok(IgnoreSer) }
        fn serialize_tuple_variant(self, _n: &'static str, _i: u32, _vn: &'static str, _l: usize) -> Result<IgnoreSer, ExtractErr> { Ok(IgnoreSer) }
        fn serialize_map(self, _l: Option<usize>) -> Result<TopMap<'a>, ExtractErr> {
            Ok(TopMap { stats: self.0, is_result: false })
        }
        fn serialize_struct(self, _n: &'static str, _l: usize) -> Result<IgnoreSer, ExtractErr> { Ok(IgnoreSer) }
        fn serialize_struct_variant(self, _n: &'static str, _i: u32, _vn: &'static str, _l: usize) -> Result<IgnoreSer, ExtractErr> { Ok(IgnoreSer) }
    }
    pub struct TopMap<'a> { stats: &'a mut LiteStats, is_result: bool }
    impl SerializeMap for TopMap<'_> {
        type Ok = ();
        type Error = ExtractErr;
        fn serialize_key<T: ?Sized + Serialize>(&mut self, k: &T) -> Result<(), ExtractErr> {
            let mut buf = CaptureKey(String::new());
            k.serialize(&mut buf)?;
            self.is_result = buf.0 == "result";
            Ok(())
        }
        fn serialize_value<T: ?Sized + Serialize>(&mut self, v: &T) -> Result<(), ExtractErr> {
            if self.is_result {
                v.serialize(ResultSer(self.stats))?;
                self.is_result = false;
            }
            Ok(())
        }
        fn end(self) -> Result<(), ExtractErr> { Ok(()) }
    }
}

fn extract_lite_metrics<T: serde::Serialize>(summary: &T, player_names: &[String]) -> Result<Value, String> {
    let mut stats = lite_extract::LiteStats::new(player_names);
    summary
        .serialize(lite_extract::TopSer(&mut stats))
        .map_err(|e| e.0)?;
    let hours = stats.sim_ns / 3_600_000_000_000.0;
    let seconds = stats.sim_ns / 1_000_000_000.0;
    let eph = if hours > 0.0 { stats.encounters / hours } else { 0.0 };
    let avg_completion_minutes = if stats.completed > 0 && hours > 0.0 {
        Some(60.0 * hours / stats.completed as f64)
    } else {
        None
    };

    let mut damage_by_player = serde_json::Map::new();
    let mut deaths = serde_json::Map::new();
    let mut experience = serde_json::Map::new();
    let mut exp_per_hour = serde_json::Map::new();
    let mut mana_used = serde_json::Map::new();
    let mut mana_used_per_hour = serde_json::Map::new();
    let mut ran_out_of_mana = serde_json::Map::new();
    let mut oom_time_seconds = serde_json::Map::new();
    let mut total_damage = 0.0f64;
    let mut total_deaths = 0.0f64;
    let mut total_exp = 0.0f64;

    for (i, name) in player_names.iter().enumerate() {
        let dmg = stats.damage[i];
        damage_by_player.insert(name.clone(), json!(dmg));
        total_damage += dmg;

        let d = stats.deaths[i];
        deaths.insert(name.clone(), json!(d));
        total_deaths += d;

        let skills = stats.experience[i].to_vec();
        let hourly: Vec<f64> = skills
            .iter()
            .map(|v| if hours > 0.0 { *v / hours } else { 0.0 })
            .collect();
        total_exp += skills.iter().sum::<f64>();
        experience.insert(name.clone(), json!(skills));
        exp_per_hour.insert(name.clone(), json!(hourly));

        let m = stats.mana_used[i];
        mana_used.insert(name.clone(), json!(m));
        mana_used_per_hour.insert(name.clone(), json!(if hours > 0.0 { m / hours } else { 0.0 }));

        ran_out_of_mana.insert(name.clone(), json!(stats.oom[i]));
        oom_time_seconds.insert(name.clone(), json!(stats.oom_time_ns[i] / 1_000_000_000.0));
    }

    let player_count = player_names.len().max(1) as f64;
    Ok(json!({
        "statisticsMode": "lite",
        "simulatedTimeNs": stats.sim_ns,
        "hours": hours,
        "seconds": seconds,
        "isDungeon": stats.is_dungeon,
        "isLabyrinth": stats.is_labyrinth,
        "encounters": stats.encounters,
        "dungeonsCompleted": stats.completed,
        "dungeonsFailed": stats.failed,
        "wipes": stats.wipes,
        "wipesPer100Hours": if hours > 0.0 { stats.wipes as f64 * 100.0 / hours } else { 0.0 },
        "lastDungeonFinishTimeNs": stats.last_dungeon_finish_ns,
        "lastEncounterFinishTimeNs": stats.last_encounter_finish_ns,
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
    }))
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
