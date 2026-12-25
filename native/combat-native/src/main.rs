mod model;

use model::{environment_fingerprint, run_job, Job, Target, WorkerConfig, WorkerState};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::io::{BufRead, Write};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{self, Receiver, Sender};
use std::sync::{Arc, Mutex};
use std::thread;

const MAX_REQUEST_BYTES: usize = 8 * 1024 * 1024;
const MAX_TASKS_PER_BATCH: usize = 4096;
const MAX_QUEUED_TASKS: usize = 8192;
const MAX_SESSIONS: usize = 64;
const MAX_TARGETS: usize = 128;
const MAX_HOURS: f64 = 720.0;
const MAX_THREADS: usize = 16;

struct Config {
    worker: WorkerConfig,
    threads: usize,
}

fn parse_args() -> Result<Config, String> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let mut test_data = None;
    let mut test_sha = None;
    let mut live_data = None;
    let mut live_sha = None;
    let mut threads = 4usize;
    let mut i = 0;
    while i < args.len() {
        let key = args[i].as_str();
        if i + 1 >= args.len() {
            return Err(format!("Missing value for {key}"));
        }
        let value = args[i + 1].clone();
        match key {
            "--test-data" => test_data = Some(value),
            "--test-sha" => test_sha = Some(value),
            "--live-data" => live_data = Some(value),
            "--live-sha" => live_sha = Some(value),
            "--threads" => {
                threads = value.parse::<usize>().map_err(|_| "Invalid --threads")?;
            }
            _ => return Err(format!("Unknown argument: {key}")),
        }
        i += 2;
    }
    if threads == 0 || threads > MAX_THREADS {
        return Err(format!("Threads must be 1..={MAX_THREADS}"));
    }
    Ok(Config {
        worker: WorkerConfig {
            test_data: test_data.ok_or("Missing --test-data")?,
            test_sha: test_sha.ok_or("Missing --test-sha")?,
            live_data: live_data.ok_or("Missing --live-data")?,
            live_sha: live_sha.ok_or("Missing --live-sha")?,
        },
        threads,
    })
}

enum InMsg {
    Line(String),
    Done { job_key: u64, result: Value },
    Eof,
}

struct SessionRec {
    targets: Arc<Vec<Target>>,
    request_json: Arc<str>,
    server_test: bool,
    fingerprint: String,
}

struct BatchRec {
    request_id: Value,
    session_id: String,
    cancel: Arc<AtomicBool>,
    results: Vec<Option<Value>>,
    remaining: usize,
}

struct Central {
    sessions: HashMap<String, SessionRec>,
    batches: HashMap<u64, BatchRec>,
    job_batch: HashMap<u64, (u64, usize)>,
    next_session: u64,
    next_batch: u64,
    next_job: u64,
    queued: usize,
    cfg: Config,
    jobs: Sender<Job>,
    out: Sender<String>,
}

fn send_reply(state: &Central, request_id: &Value, result: Value) {
    let line = json!({ "requestId": request_id, "ok": true, "result": result }).to_string();
    let _ = state.out.send(line);
}

fn send_error(state: &Central, request_id: &Value, code: &str, message: &str) {
    let line = json!({
        "requestId": request_id,
        "ok": false,
        "error": { "code": code, "message": message }
    })
    .to_string();
    let _ = state.out.send(line);
}

fn parse_usize_field(value: &Value, key: &str) -> Result<usize, String> {
    value
        .get(key)
        .and_then(Value::as_u64)
        .map(|v| v as usize)
        .ok_or_else(|| format!("Invalid {key}"))
}

fn parse_targets(request: &Value, raw_targets: &Value) -> Result<Vec<Target>, String> {
    let list = raw_targets.as_array().ok_or("targets must be an array")?;
    if list.len() > MAX_TARGETS {
        return Err("Too many targets".into());
    }
    let players = request
        .get("players")
        .and_then(Value::as_array)
        .ok_or("request.players missing")?;
    let mut targets = Vec::with_capacity(list.len());
    for (index, raw) in list.iter().enumerate() {
        let player_hrid = raw
            .get("playerHrid")
            .and_then(Value::as_str)
            .ok_or_else(|| format!("target[{index}] playerHrid"))?;
        let ability_hrid = raw
            .get("abilityHrid")
            .and_then(Value::as_str)
            .ok_or_else(|| format!("target[{index}] abilityHrid"))?;
        let dependency_hrid = raw
            .get("dependencyHrid")
            .and_then(Value::as_str)
            .ok_or_else(|| format!("target[{index}] dependencyHrid"))?;
        let condition_hrid = raw
            .get("conditionHrid")
            .and_then(Value::as_str)
            .ok_or_else(|| format!("target[{index}] conditionHrid"))?;
        let comparator_hrid = raw
            .get("comparatorHrid")
            .and_then(Value::as_str)
            .ok_or_else(|| format!("target[{index}] comparatorHrid"))?;
        let trigger_index = parse_usize_field(raw, "triggerIndex")?;
        let old_value = raw
            .get("originalValue")
            .and_then(Value::as_f64)
            .filter(|v| v.is_finite())
            .ok_or_else(|| format!("target[{index}] originalValue"))?;
        let slots: Vec<usize> = raw
            .get("slots")
            .and_then(Value::as_array)
            .and_then(|slots| {
                slots
                    .iter()
                    .map(|s| s.as_u64().map(|v| v as usize))
                    .collect::<Option<Vec<_>>>()
            })
            .filter(|slots| !slots.is_empty())
            .ok_or_else(|| format!("target[{index}] slots"))?;
        let player_index = players
            .iter()
            .position(|p| p.pointer("/input/hrid").and_then(Value::as_str) == Some(player_hrid))
            .ok_or_else(|| format!("target[{index}] player not found"))?;
        let input = &players[player_index]["input"];
        for slot in &slots {
            let ability = &input["abilities"][*slot];
            if ability.get("hrid").and_then(Value::as_str) != Some(ability_hrid) {
                return Err(format!("target[{index}] ability mismatch at slot"));
            }
            let trigger = ability
                .get("triggers")
                .and_then(Value::as_array)
                .and_then(|list| list.get(trigger_index))
                .ok_or_else(|| format!("target[{index}] trigger missing"))?;
            let same_meta = trigger.get("dependencyHrid").and_then(Value::as_str)
                == Some(dependency_hrid)
                && trigger.get("conditionHrid").and_then(Value::as_str) == Some(condition_hrid)
                && trigger.get("comparatorHrid").and_then(Value::as_str) == Some(comparator_hrid);
            if !same_meta {
                return Err(format!("target[{index}] trigger metadata mismatch"));
            }
            let current = trigger
                .get("value")
                .and_then(Value::as_f64)
                .ok_or_else(|| format!("target[{index}] trigger value missing"))?;
            if current != old_value {
                return Err(format!("target[{index}] original value mismatch"));
            }
        }
        targets.push(Target {
            player_index,
            slots,
            trigger_index,
            dependency_hrid: dependency_hrid.to_owned(),
            condition_hrid: condition_hrid.to_owned(),
            comparator_hrid: comparator_hrid.to_owned(),
            old_value,
            player_hrid: player_hrid.to_owned(),
            ability_hrid: ability_hrid.to_owned(),
        });
    }
    Ok(targets)
}

fn parse_mode(value: Option<&Value>, default_lite: bool) -> Result<bool, String> {
    match value {
        None => Ok(default_lite),
        Some(v) => match v.as_str() {
            Some("lite") => Ok(true),
            Some("full") => Ok(false),
            _ => Err("Invalid statisticsMode".into()),
        },
    }
}

fn json_int(value: &Value) -> Option<i64> {
    if let Some(n) = value.as_i64() {
        return Some(n);
    }
    let f = value.as_f64()?;
    if f.is_finite() && f.fract() == 0.0 && f.abs() <= 1e12 {
        Some(f as i64)
    } else {
        None
    }
}

fn handle_info(state: &Central, request_id: &Value) {
    let cfg = &state.cfg;
    send_reply(
        state,
        request_id,
        json!({
            "version": env!("CARGO_PKG_VERSION"),
            "threads": cfg.threads,
            "statisticsModes": ["full", "lite"],
            "servers": [
                { "name": "test", "dataFingerprint": cfg.worker.test_sha },
                { "name": "live", "dataFingerprint": cfg.worker.live_sha }
            ],
            "limits": {
                "maxRequestBytes": MAX_REQUEST_BYTES,
                "maxTasksPerBatch": MAX_TASKS_PER_BATCH,
                "maxQueuedTasks": MAX_QUEUED_TASKS,
                "maxHours": MAX_HOURS,
                "maxSessions": MAX_SESSIONS,
                "maxTargets": MAX_TARGETS
            }
        }),
    );
}

fn handle_open(state: &mut Central, request_id: &Value, msg: &Value) {
    let request = msg.get("request").cloned().unwrap_or(Value::Null);
    if !request.is_object() {
        send_error(state, request_id, "invalid_request", "request must be an object");
        return;
    }
    let raw_targets = msg.get("targets").cloned().unwrap_or_else(|| json!([]));
    let targets = match parse_targets(&request, &raw_targets) {
        Ok(t) => t,
        Err(message) => {
            send_error(state, request_id, "invalid_target", &message);
            return;
        }
    };
    if let Err(message) =
        serde_json::from_value::<mwi_combat_core::simulation::SimulationInput>(request.clone())
    {
        send_error(state, request_id, "invalid_request", &message.to_string());
        return;
    }
    if state.sessions.len() >= MAX_SESSIONS {
        send_error(state, request_id, "busy", "Too many sessions");
        return;
    }
    let server_test = request
        .pointer("/players/0/extra/testServer")
        .and_then(Value::as_bool)
        .unwrap_or(true);
    let fingerprint = environment_fingerprint(&request, &targets, server_test, &state.cfg.worker);
    state.next_session += 1;
    let session_id = format!("s{}", state.next_session);
    let request_json: Arc<str> = Arc::from(request.to_string());
    state.sessions.insert(
        session_id.clone(),
        SessionRec {
            targets: Arc::new(targets.clone()),
            request_json,
            server_test,
            fingerprint: fingerprint.clone(),
        },
    );
    send_reply(
        state,
        request_id,
        json!({
            "sessionId": session_id,
            "environmentFingerprint": fingerprint,
            "targetCount": targets.len(),
            "server": if server_test { "test" } else { "live" }
        }),
    );
}

struct PreparedTask {
    candidate_id: String,
    seed: u32,
    time_limit_ns: f64,
    lite: bool,
    values: Vec<i64>,
}

fn prepare_tasks(
    msg: &Value,
    target_count: usize,
) -> Result<(bool, Vec<PreparedTask>), String> {
    let default_lite = parse_mode(msg.get("statisticsMode"), true)?;
    let tasks = msg
        .get("tasks")
        .and_then(Value::as_array)
        .ok_or("tasks must be an array")?;
    if tasks.is_empty() || tasks.len() > MAX_TASKS_PER_BATCH {
        return Err("Invalid task count".into());
    }
    let mut prepared = Vec::with_capacity(tasks.len());
    for (index, task) in tasks.iter().enumerate() {
        let candidate_id = task
            .get("candidateId")
            .and_then(Value::as_str)
            .ok_or_else(|| format!("task[{index}] candidateId"))?
            .to_owned();
        let seed_val = task
            .get("seed")
            .and_then(Value::as_u64)
            .filter(|v| *v <= u64::from(u32::MAX))
            .ok_or_else(|| format!("task[{index}] seed"))?;
        let hours = task
            .get("hours")
            .and_then(Value::as_f64)
            .filter(|v| v.is_finite() && *v > 0.0 && *v <= MAX_HOURS)
            .ok_or_else(|| format!("task[{index}] hours"))?;
        let thresholds = task
            .get("thresholds")
            .and_then(Value::as_array)
            .ok_or_else(|| format!("task[{index}] thresholds"))?;
        if thresholds.len() != target_count {
            return Err(format!("task[{index}] threshold count"));
        }
        let mut values = Vec::with_capacity(target_count);
        for threshold in thresholds {
            values.push(json_int(threshold).ok_or_else(|| format!("task[{index}] threshold"))?);
        }
        let lite = parse_mode(task.get("statisticsMode"), default_lite)?;
        prepared.push(PreparedTask {
            candidate_id,
            seed: seed_val as u32,
            time_limit_ns: hours * 3_600_000_000_000.0,
            lite,
            values,
        });
    }
    Ok((default_lite, prepared))
}

fn handle_evaluate(state: &mut Central, request_id: &Value, msg: &Value) {
    let session_id = match msg.get("sessionId").and_then(Value::as_str) {
        Some(id) => id.to_owned(),
        None => {
            send_error(state, request_id, "invalid_request", "Missing sessionId");
            return;
        }
    };
    let Some(session) = state.sessions.get(&session_id) else {
        send_error(state, request_id, "unknown_session", "Unknown sessionId");
        return;
    };
    let targets = session.targets.clone();
    let request_json = session.request_json.clone();
    let server_test = session.server_test;
    let (batch_lite, prepared) = match prepare_tasks(msg, targets.len()) {
        Ok(v) => v,
        Err(message) => {
            send_error(state, request_id, "invalid_request", &message.to_string());
            return;
        }
    };
    if state.queued + prepared.len() > MAX_QUEUED_TASKS {
        send_error(state, request_id, "busy", "Too many queued tasks");
        return;
    }
    state.next_batch += 1;
    let batch_key = state.next_batch;
    let cancel = Arc::new(AtomicBool::new(false));
    let task_count = prepared.len();
    state.batches.insert(
        batch_key,
        BatchRec {
            request_id: request_id.clone(),
            session_id: session_id.clone(),
            cancel: cancel.clone(),
            results: vec![None; task_count],
            remaining: task_count,
        },
    );
    let jobs_tx = state.jobs.clone();
    let pending = Arc::new(AtomicBool::new(true));
    let _ = batch_lite;
    for (order, task) in prepared.into_iter().enumerate() {
        state.next_job += 1;
        let job_key = state.next_job;
        state.job_batch.insert(job_key, (batch_key, order));
        state.queued += 1;
        let job = Job {
            job_key,
            batch_key,
            order_index: order,
            candidate_id: task.candidate_id,
            seed: task.seed,
            time_limit_ns: task.time_limit_ns,
            lite: task.lite,
            values: task.values,
            session_id: session_id.clone(),
            request_json: request_json.clone(),
            targets: targets.clone(),
            server_test,
            cancel: cancel.clone(),
        };
        if jobs_tx.send(job).is_err() {
            pending.store(false, Ordering::Relaxed);
            break;
        }
    }
    if !pending.load(Ordering::Relaxed) {
        send_error(state, request_id, "internal_error", "Worker queue unavailable");
    }
}

fn cancel_batches(state: &mut Central, session_id: &str, batch_id: Option<u64>) -> Vec<u64> {
    let mut ids = Vec::new();
    for (id, batch) in state.batches.iter() {
        if batch.session_id == session_id && batch_id.map_or(true, |wanted| wanted == *id) {
            batch.cancel.store(true, Ordering::Relaxed);
            ids.push(*id);
        }
    }
    ids
}

fn handle_cancel(state: &mut Central, request_id: &Value, msg: &Value) {
    let Some(session_id) = msg.get("sessionId").and_then(Value::as_str) else {
        send_error(state, request_id, "invalid_request", "Missing sessionId");
        return;
    };
    let batch_id = msg.get("batchId").and_then(Value::as_u64);
    let cancelled = cancel_batches(state, session_id, batch_id);
    send_reply(state, request_id, json!({ "cancelledBatchIds": cancelled }));
}

fn handle_close(state: &mut Central, request_id: &Value, msg: &Value) {
    let Some(session_id) = msg.get("sessionId").and_then(Value::as_str) else {
        send_error(state, request_id, "invalid_request", "Missing sessionId");
        return;
    };
    let cancelled = cancel_batches(state, session_id, None);
    state.sessions.remove(session_id);
    send_reply(
        state,
        request_id,
        json!({ "closed": true, "cancelledBatchIds": cancelled }),
    );
}

fn handle_done(state: &mut Central, job_key: u64, result: Value) {
    state.queued = state.queued.saturating_sub(1);
    let Some((batch_key, order_index)) = state.job_batch.remove(&job_key) else {
        return;
    };
    let mut complete = false;
    if let Some(batch) = state.batches.get_mut(&batch_key) {
        if order_index < batch.results.len() {
            batch.results[order_index] = Some(result);
        }
        batch.remaining = batch.remaining.saturating_sub(1);
        complete = batch.remaining == 0;
    }
    if complete {
        if let Some(batch) = state.batches.remove(&batch_key) {
            let results: Vec<Value> = batch
                .results
                .into_iter()
                .map(|entry| {
                    entry.unwrap_or_else(|| {
                        json!({
                            "status": "error",
                            "error": { "code": "missing_result", "message": "Missing result" }
                        })
                    })
                })
                .collect();
            send_reply(
                state,
                &batch.request_id,
                json!({
                    "batchId": batch_key,
                    "cancelled": batch.cancel.load(Ordering::Relaxed),
                    "results": results
                }),
            );
        }
    }
}

fn handle_line(state: &mut Central, line: &str) {
    if line.len() > MAX_REQUEST_BYTES {
        send_error(state, &Value::Null, "request_too_large", "Request exceeds size limit");
        return;
    }
    let msg: Value = match serde_json::from_str(line) {
        Ok(value) => value,
        Err(_) => {
            send_error(state, &Value::Null, "invalid_json", "Invalid JSON line");
            return;
        }
    };
    let request_id = msg.get("requestId").cloned().unwrap_or(Value::Null);
    let op = msg.get("op").and_then(Value::as_str).unwrap_or("");
    match op {
        "info" => handle_info(state, &request_id),
        "open" => handle_open(state, &request_id, &msg),
        "evaluateBatch" => handle_evaluate(state, &request_id, &msg),
        "cancel" => handle_cancel(state, &request_id, &msg),
        "close" => handle_close(state, &request_id, &msg),
        _ => send_error(state, &request_id, "unknown_op", "Unknown op"),
    }
}

fn main() {
    let cfg = match parse_args() {
        Ok(cfg) => cfg,
        Err(message) => {
            eprintln!("[native] {message}");
            std::process::exit(2);
        }
    };
    let threads = cfg.threads;
    let (in_tx, in_rx): (Sender<InMsg>, Receiver<InMsg>) = mpsc::channel();
    let (job_tx, job_rx): (Sender<Job>, Receiver<Job>) = mpsc::channel();
    let shared_job_rx = Arc::new(Mutex::new(job_rx));
    let (out_tx, out_rx): (Sender<String>, Receiver<String>) = mpsc::channel();
    let writer = thread::spawn(move || {
        let stdout = std::io::stdout();
        let mut lock = stdout.lock();
        while let Ok(line) = out_rx.recv() {
            if writeln!(lock, "{line}").is_err() {
                break;
            }
            let _ = lock.flush();
        }
    });
    for _ in 0..threads {
        let rx = shared_job_rx.clone();
        let tx = in_tx.clone();
        let worker_cfg = cfg.worker.clone();
        thread::spawn(move || {
            let mut state = WorkerState::new(worker_cfg);
            loop {
                let job = {
                    let guard = match rx.lock() {
                        Ok(guard) => guard,
                        Err(poisoned) => poisoned.into_inner(),
                    };
                    match guard.recv() {
                        Ok(job) => job,
                        Err(_) => break,
                    }
                };
                let result = run_job(&mut state, &job);
                if tx.send(InMsg::Done { job_key: job.job_key, result }).is_err() {
                    break;
                }
            }
        });
    }
    let stdin_tx = in_tx.clone();
    thread::spawn(move || {
        let stdin = std::io::stdin();
        let mut reader = stdin.lock();
        loop {
            let mut line = String::new();
            match reader.read_line(&mut line) {
                Ok(0) => {
                    let _ = stdin_tx.send(InMsg::Eof);
                    break;
                }
                Ok(_) => {
                    let trimmed = line.trim_end_matches(['\r', '\n']);
                    if trimmed.is_empty() {
                        continue;
                    }
                    if stdin_tx.send(InMsg::Line(trimmed.to_owned())).is_err() {
                        break;
                    }
                }
                Err(_) => {
                    let _ = stdin_tx.send(InMsg::Eof);
                    break;
                }
            }
        }
    });
    let mut state = Central {
        sessions: HashMap::new(),
        batches: HashMap::new(),
        job_batch: HashMap::new(),
        next_session: 0,
        next_batch: 0,
        next_job: 0,
        queued: 0,
        cfg,
        jobs: job_tx,
        out: out_tx,
    };
    eprintln!("[native] started threads={threads}");
    drop(in_tx);
    while let Ok(msg) = in_rx.recv() {
        match msg {
            InMsg::Line(line) => handle_line(&mut state, &line),
            InMsg::Done { job_key, result } => handle_done(&mut state, job_key, result),
            InMsg::Eof => {
                for batch in state.batches.values() {
                    batch.cancel.store(true, Ordering::Relaxed);
                }
                break;
            }
        }
    }
    drop(state);
    let _ = writer.join();
    std::process::exit(0);
}
