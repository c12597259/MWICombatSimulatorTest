// V4.1F Trigger search Worker: runs the Stage 42 JS algorithm and uses the
// persistent native service (POST /api/v41f/native) only for evaluation.
// Never falls back to the JS combat engine and never scores transport errors as 0.

import {
    alignEvaluatorResults,
    buildParamSpecs,
    createEvaluationCache,
    normalizeNativeEvalEntry,
    runTriggerSearch,
    SearchCancelledError,
} from "./triggerSearchCore.js";

const NATIVE_ENDPOINT = "/api/v41f/native";
const MAX_CACHE_ENTRIES = 20000;

const sharedCache = createEvaluationCache();
let activeJob = null;

function trimCache() {
    if (sharedCache.size <= MAX_CACHE_ENTRIES) return;
    const removeCount = sharedCache.size - MAX_CACHE_ENTRIES;
    let removed = 0;
    for (const key of sharedCache.keys()) {
        sharedCache.delete(key);
        removed++;
        if (removed >= removeCount) break;
    }
}

async function nativeRpc(op, fields = {}) {
    let response;
    try {
        response = await fetch(NATIVE_ENDPOINT, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ ...fields, op }),
        });
    } catch (e) {
        const err = new Error(`native service unreachable: ${e?.message || e}`);
        err.code = "native_unavailable";
        throw err;
    }
    let payload = null;
    const text = await response.text();
    try {
        payload = JSON.parse(text);
    } catch {
        payload = null;
    }
    if (!response.ok || !payload || payload.ok !== true) {
        const code = payload?.error?.code || `http_${response.status}`;
        const message = payload?.error?.message || `native ${op} failed (HTTP ${response.status})`;
        const err = new Error(message);
        err.code = code;
        throw err;
    }
    return payload.result;
}

function mapTargets(coordinates) {
    return (coordinates || []).map((coord) => {
        const target = {
            playerHrid: coord.playerHrid,
            abilityHrid: coord.abilityHrid,
            slots: (coord.slots || []).slice(),
            triggerIndex: coord.triggerIndex,
            dependencyHrid: coord.dependencyHrid,
            conditionHrid: coord.conditionHrid,
            comparatorHrid: coord.comparatorHrid,
            originalValue: coord.originalValue,
        };
        return target;
    });
}

async function handleStart(data) {
    const jobId = data.jobId;
    if (activeJob) {
        self.postMessage({ type: "error", jobId, code: "busy", message: "search worker is busy" });
        return;
    }
    const job = { jobId, cancelled: false, sessionId: null };
    activeJob = job;
    const post = (msg) => {
        try {
            self.postMessage({ jobId, ...msg });
        } catch {
            // ignore post errors after worker termination
        }
    };

    let sessionId = null;
    try {
        const coordinates = data.coordinates || [];
        if (coordinates.length === 0) throw new Error("No selected trigger coordinates");
        const mode = data.mode === "dungeon" ? "dungeon" : "planet";
        const specs = buildParamSpecs(coordinates, data.request);
        const centerVector = coordinates.map((c) => Number(c.originalValue));
        const targets = mapTargets(coordinates);
        if (targets.length !== centerVector.length) throw new Error("target count mismatch");

        let info;
        try {
            info = await nativeRpc("info");
        } catch (e) {
            post({ type: "unavailable", code: e.code || "native_unavailable", message: String(e?.message || e) });
            return;
        }
        post({ type: "info", info });

        const opened = await nativeRpc("open", { request: data.request, targets, threads: data.threads });
        const activeThreads = Number(opened.threads) || Number(data.threads) || Number(info?.threads) || 4;
        sessionId = opened.sessionId;
        job.sessionId = sessionId;
        post({ type: "opened", server: opened.server, environmentFingerprint: opened.environmentFingerprint, threads: activeThreads });
        const serverEntry = (info.servers || []).find((s) => s.name === opened.server);
        const cacheKeyBase = {
            dataFingerprint: serverEntry?.dataFingerprint ?? null,
            server: opened.server,
            environmentFingerprint: opened.environmentFingerprint,
        };

        const evaluateTasks = async (tasks, opts = {}) => {
            if (job.cancelled) throw new SearchCancelledError("cancelled");
            const batchTasks = tasks.map((task, idx) => ({
                candidateId: task.candidateId || `task-${idx}`,
                seed: Number(task.seed) >>> 0,
                hours: Number(task.hours),
                thresholds: task.vector.map((v) => Math.round(Number(v))),
                statisticsMode: opts.statisticsMode === "full" ? "full" : "lite",
            }));
            const reply = await nativeRpc("evaluateBatch", {
                sessionId,
                statisticsMode: opts.statisticsMode === "full" ? "full" : "lite",
                tasks: batchTasks,
            });
            if (!Array.isArray(reply.results) || reply.results.length !== batchTasks.length) {
                throw new Error("native evaluateBatch result count mismatch");
            }
            if (job.cancelled) throw new SearchCancelledError("cancelled");
            const aligned = alignEvaluatorResults(batchTasks, reply.results);
            return aligned.map(normalizeNativeEvalEntry);
        };

        const signal = {
            get aborted() {
                return job.cancelled;
            },
            get reason() {
                return "cancelled";
            },
        };
        const config = {
            ...(data.config && typeof data.config === "object" ? data.config : {}),
            threads: activeThreads,
            coordinates,
        };
        const result = await runTriggerSearch({
            specs,
            centerVector,
            optimizerSeed: Number(data.optimizerSeed ?? 7) >>> 0,
            budgetMs: Number(data.budgetMs) || 180000,
            mode,
            config,
            evaluateTasks,
            cache: sharedCache,
            cacheKeyBase,
            signal,
            onProgress: (progress) => post({ type: "progress", progress }),
            onLog: (line) => post({ type: "log", line }),
            displayReplayMs: Math.max(0, Number(data.displayReplayMs) || 0),
            overheadMs: data.overheadMs !== undefined ? Math.max(0, Number(data.overheadMs) || 0) : undefined,
        });
        trimCache();
        if (job.cancelled) {
            post({ type: "cancelled", reason: "cancelled" });
        } else {
            post({ type: "done", result, engine: { server: opened.server, serviceVersion: info.version, threads: activeThreads } });
        }
    } catch (e) {
        if (e instanceof SearchCancelledError || job.cancelled) {
            post({ type: "cancelled", reason: String(e?.reason || e?.message || "cancelled") });
        } else {
            post({ type: "error", code: e?.code || "search_error", message: String(e?.message || e) });
        }
    } finally {
        if (sessionId) {
            try {
                await nativeRpc("close", { sessionId });
            } catch {
                // ignore close errors
            }
        }
        if (activeJob === job) activeJob = null;
    }
}

self.onmessage = function (event) {
    const data = event.data || {};
    if (data.type === "start") {
        handleStart(data);
        return;
    }
    if (data.type === "cancel") {
        const job = activeJob;
        if (!job) return;
        job.cancelled = true;
        if (job.sessionId) {
            nativeRpc("cancel", { sessionId: job.sessionId }).catch(() => {});
        }
    }
};

