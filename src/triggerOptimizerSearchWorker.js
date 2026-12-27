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

async function nativeRpc(op, fields = {}, { signal = null } = {}) {
    let response;
    try {
        response = await fetch(NATIVE_ENDPOINT, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ ...fields, op }),
            ...(signal ? { signal } : {}),
        });
    } catch (e) {
        if (e?.name === "AbortError" || signal?.aborted) {
            const abortErr = new Error(String(signal?.reason || e?.message || "aborted"));
            abortErr.name = "AbortError";
            abortErr.code = "aborted";
            throw abortErr;
        }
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

function makeBudgetStopResult({ centerVector, mode, budgetMs, initElapsedMs, cleanupElapsedMs, endToEndElapsedMs, displayReplayMs, threads }) {
    return {
        coreVersion: "v41f-v2-1",
        mode,
        strategyLabel: mode === "dungeon" ? "v41f_hybrid_v3_dungeon" : "v41f_hybrid_v3_planet",
        optimizerSeed: 0,
        roundSeeds: [],
        trainSeeds: [],
        reviewSeeds: [],
        safeguardSeeds: [],
        config: { strategy: "hybrid_v3", threads, popSize: 0, screenHours: 0, finalHours: 0, safeguardSeedCount: 0, safeguardHours: 0 },
        baseline: { vector: centerVector.slice(), fitness: { score: -999999, avgEph: 0, totalDeaths: 0, totalWipes: 0, totalClears: 0, avgCompletionMinutes: null }, summary: null },
        challenger: null,
        searchBest: null,
        recommendation: { vector: centerVector.slice(), isOriginal: true, reason: "insufficient budget during setup; keep v0", lcb: null, meanDiff: null, stats: null, probableGain: null, approximate: mode === "dungeon", insufficientClears: false, summary: null },
        safeguard: null,
        review: null,
        search: {
            revision: "hybrid_v3.1",
            completedGenerations: 0,
            skippedGenerations: 0,
            requestedTasks: 0,
            evaluations: 0,
            validEvaluations: 0,
            failedEvaluations: 0,
            simHours: 0,
            cacheHits: 0,
            duplicateTasks: 0,
            duplicateHours: 0,
            retries: 0,
            uniqueEvaluatedVectors: 0,
            limitedStages: ["init"],
            truncatedByBudget: true,
            budgetStopReason: "budget_exhausted",
            actualThreads: threads,
            actualElapsedMs: 0,
            stageMs: {},
            rounds: [],
            archiveUniqueCount: 0,
        },
        budget: {
            totalMs: budgetMs,
            overheadMs: initElapsedMs,
            initElapsedMs,
            searchElapsedMs: 0,
            cleanupElapsedMs,
            endToEndElapsedMs,
            displayReplayMs,
            usableMs: 0,
            stageMs: {},
            actualElapsedMs: 0,
            idleMs: 0,
            reviewElapsedMs: 0,
            safeguardElapsedMs: 0,
        },
        logs: [],
    };
}

async function handleStart(data) {
    const workerStartMono = performance.now();
    const jobId = data.jobId;
    if (activeJob) {
        self.postMessage({ type: "error", jobId, code: "busy", message: "search worker is busy" });
        return;
    }
    const rawBudgetMs = Number(data.budgetMs);
    const budgetMs = Number.isFinite(rawBudgetMs) && rawBudgetMs > 0 ? rawBudgetMs : 180000;
    const startedEpochMs = Number.isFinite(Number(data.startedEpochMs)) ? Number(data.startedEpochMs) : Date.now();
    const deadlineEpochMs = Number.isFinite(Number(data.deadlineEpochMs)) ? Number(data.deadlineEpochMs) : Date.now() + budgetMs;
    const initialRemainingMs = Math.max(0, deadlineEpochMs - Date.now());
    const deadlineMono = workerStartMono + initialRemainingMs;
    const cleanupReserveMs =
        data.cleanupReserveMs !== undefined && Number.isFinite(Number(data.cleanupReserveMs))
            ? Math.max(0, Math.min(budgetMs, Number(data.cleanupReserveMs)))
            : (data.overheadMs === 0 ? 0 : Math.min(1500, Math.floor(budgetMs * 0.02)));
    const workDeadlineMono = Math.max(workerStartMono, deadlineMono - cleanupReserveMs);
    const remainingTotalMs = () => Math.max(0, deadlineMono - performance.now());
    const remainingWorkMs = () => Math.max(0, workDeadlineMono - performance.now());

    const job = {
        jobId,
        cancelled: false,
        sessionId: null,
        closed: false,
        closing: false,
        terminalPosted: false,
        setupController: null,
        batchController: null,
        cancelPromise: null,
        closePromise: null,
        cancel(reason = "cancelled") {
            job.cancelled = true;
            try {
                job.setupController?.abort(reason);
                job.batchController?.abort(reason);
            } catch {
                // ignore abort errors
            }
            if (!job.sessionId || job.closed || job.closing) return job.cancelPromise || Promise.resolve(null);
            if (!job.cancelPromise) {
                job.cancelPromise = nativeRpc("cancel", { sessionId: job.sessionId }).catch(() => null);
            }
            return job.cancelPromise;
        },
    };
    activeJob = job;
    const post = (msg) => {
        try {
            self.postMessage({ jobId, ...msg });
        } catch {
            // ignore post errors after worker termination
        }
    };
    const postTerminal = (msg) => {
        if (job.terminalPosted) return;
        job.terminalPosted = true;
        post(msg);
    };

    let sessionId = null;
    let initElapsedMs = 0;
    let cleanupElapsedMs = 0;
    const closeSession = () => {
        if (!sessionId) return Promise.resolve();
        if (job.closePromise) return job.closePromise;
        job.closing = true;
        const maxWaitMs = Math.max(0, Math.floor(remainingTotalMs()));
        const closeStart = performance.now();
        if (maxWaitMs <= 0) {
            job.closed = true;
            // Do not tack an unconditional wait onto an exhausted budget; let Bridge finish cleanup.
            job.closePromise = nativeRpc("close", { sessionId }).catch(() => null);
            cleanupElapsedMs = 0;
            return Promise.resolve();
        }
        const closeController = new AbortController();
        const closeTimer = setTimeout(() => closeController.abort(), Math.min(maxWaitMs, 5000));
        job.closePromise = nativeRpc("close", { sessionId }, { signal: closeController.signal })
            .catch(() => null)
            .finally(() => {
                clearTimeout(closeTimer);
                job.closed = true;
                cleanupElapsedMs = performance.now() - closeStart;
            });
        return job.closePromise;
    };

    const timedSetupRpc = async (op, fields = {}) => {
        const timeoutMs = remainingWorkMs();
        if (timeoutMs <= 0) {
            const err = new Error("budget_exhausted");
            err.code = "budget_exhausted";
            throw err;
        }
        const controller = new AbortController();
        job.setupController = controller;
        let timedOut = false;
        const timer = setTimeout(() => {
            timedOut = true;
            controller.abort("budget_exhausted");
        }, Math.ceil(timeoutMs));
        try {
            return await nativeRpc(op, fields, { signal: controller.signal });
        } catch (e) {
            if (job.cancelled) throw new SearchCancelledError("cancelled");
            if (timedOut) {
                const err = new Error("budget_exhausted");
                err.code = "budget_exhausted";
                throw err;
            }
            throw e;
        } finally {
            clearTimeout(timer);
            if (job.setupController === controller) job.setupController = null;
        }
    };

    const requestedDisplayReplayMs = Math.max(0, Number(data.displayReplayMs) || 0);
    let centerVector = [];
    let mode = "planet";
    let activeThreads = Number(data.threads) || 0;
    try {
        const coordinates = data.coordinates || [];
        if (coordinates.length === 0) throw new Error("No selected trigger coordinates");
        mode = data.mode === "dungeon" ? "dungeon" : "planet";
        const specs = buildParamSpecs(coordinates, data.request);
        centerVector = coordinates.map((c) => Number(c.originalValue));
        const targets = mapTargets(coordinates);
        if (targets.length !== centerVector.length) throw new Error("target count mismatch");

        let info;
        try {
            info = await timedSetupRpc("info");
        } catch (e) {
            if (job.cancelled) throw new SearchCancelledError("cancelled");
            if (e?.code === "budget_exhausted") {
                initElapsedMs = performance.now() - workerStartMono;
                await closeSession();
                postTerminal({
                    type: "done",
                    result: makeBudgetStopResult({
                        centerVector,
                        mode,
                        budgetMs,
                        initElapsedMs,
                        cleanupElapsedMs,
                        endToEndElapsedMs: Math.max(0, Date.now() - startedEpochMs),
                        displayReplayMs: 0,
                        threads: activeThreads,
                    }),
                    engine: null,
                });
                return;
            }
            postTerminal({ type: "unavailable", code: e.code || "native_unavailable", message: String(e?.message || e) });
            return;
        }
        if (job.cancelled) throw new SearchCancelledError("cancelled");
        post({ type: "info", info });

        let opened;
        try {
            opened = await timedSetupRpc("open", { request: data.request, targets, threads: data.threads });
        } catch (e) {
            if (job.cancelled) throw new SearchCancelledError("cancelled");
            if (e?.code === "budget_exhausted") {
                initElapsedMs = performance.now() - workerStartMono;
                await closeSession();
                postTerminal({
                    type: "done",
                    result: makeBudgetStopResult({
                        centerVector,
                        mode,
                        budgetMs,
                        initElapsedMs,
                        cleanupElapsedMs,
                        endToEndElapsedMs: Math.max(0, Date.now() - startedEpochMs),
                        displayReplayMs: 0,
                        threads: activeThreads,
                    }),
                    engine: null,
                });
                return;
            }
            throw e;
        }
        activeThreads = Number(opened.threads) || Number(data.threads) || Number(info?.threads) || 4;
        sessionId = opened.sessionId;
        job.sessionId = sessionId;
        if (job.cancelled) throw new SearchCancelledError("cancelled");
        post({ type: "opened", server: opened.server, environmentFingerprint: opened.environmentFingerprint, threads: activeThreads });
        const serverEntry = (info.servers || []).find((s) => s.name === opened.server);
        const cacheKeyBase = {
            dataFingerprint: serverEntry?.dataFingerprint ?? null,
            server: opened.server,
            environmentFingerprint: opened.environmentFingerprint,
        };

        const evaluateTasks = async (tasks, opts = {}) => {
            if (job.cancelled) throw new SearchCancelledError("cancelled");
            const externalSignal = opts.signal || null;
            if (externalSignal?.aborted) {
                const err = new Error("budget_timeout");
                err.code = "budget_timeout";
                throw err;
            }
            const batchTasks = tasks.map((task, idx) => ({
                candidateId: task.candidateId || `task-${idx}`,
                seed: Number(task.seed) >>> 0,
                hours: Number(task.hours),
                thresholds: task.vector.map((v) => Math.round(Number(v))),
                statisticsMode: opts.statisticsMode === "full" ? "full" : "lite",
            }));
            const batchController = new AbortController();
            job.batchController = batchController;
            const requestCancelOnce = () => {
                if (!sessionId || job.closed || job.closing || job.cancelPromise) return;
                job.cancelPromise = nativeRpc("cancel", { sessionId }).catch(() => null);
            };
            const onAbort = () => {
                if (!batchController.signal.aborted) batchController.abort(externalSignal?.reason);
                requestCancelOnce();
            };
            if (externalSignal) externalSignal.addEventListener("abort", onAbort, { once: true });
            try {
                const reply = await nativeRpc(
                    "evaluateBatch",
                    {
                        sessionId,
                        statisticsMode: opts.statisticsMode === "full" ? "full" : "lite",
                        tasks: batchTasks,
                    },
                    { signal: batchController.signal }
                );
                if (job.cancelled) throw new SearchCancelledError("cancelled");
                if (externalSignal?.aborted) {
                    const err = new Error("budget_timeout");
                    err.code = "budget_timeout";
                    throw err;
                }
                if (reply.cancelled) {
                    const err = new Error("native batch cancelled unexpectedly");
                    err.code = "batch_cancelled";
                    throw err;
                }
                if (!Array.isArray(reply.results) || reply.results.length !== batchTasks.length) {
                    throw new Error("native evaluateBatch result count mismatch");
                }
                const aligned = alignEvaluatorResults(batchTasks, reply.results);
                return aligned.map((entry) => normalizeNativeEvalEntry(entry, { mode }));
            } catch (e) {
                if (job.cancelled || e instanceof SearchCancelledError) {
                    requestCancelOnce();
                    throw new SearchCancelledError("cancelled");
                }
                if (externalSignal?.aborted) {
                    requestCancelOnce();
                    const err = new Error("budget_timeout");
                    err.code = "budget_timeout";
                    throw err;
                }
                throw e;
            } finally {
                if (externalSignal) externalSignal.removeEventListener("abort", onAbort);
                if (job.batchController === batchController) job.batchController = null;
            }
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
        // All remaining wall-clock budget is passed without double-subtracting initElapsedMs.
        initElapsedMs = performance.now() - workerStartMono;
        const searchBudgetMs = Math.max(0, remainingWorkMs());
        const effectiveDisplayReplayMs = Math.min(requestedDisplayReplayMs, searchBudgetMs);
        const result = await runTriggerSearch({
            specs,
            centerVector,
            optimizerSeed: Number(data.optimizerSeed ?? 7) >>> 0,
            budgetMs: Math.max(1, searchBudgetMs),
            mode,
            config,
            evaluateTasks,
            cache: sharedCache,
            cacheKeyBase,
            signal,
            onProgress: (progress) => post({ type: "progress", progress }),
            onLog: (line) => post({ type: "log", line }),
            displayReplayMs: effectiveDisplayReplayMs,
            overheadMs: searchBudgetMs <= 0 ? 1 : 0,
        });
        trimCache();
        await closeSession();
        if (result && result.budget) {
            result.budget.totalMs = budgetMs;
            result.budget.initElapsedMs = initElapsedMs;
            result.budget.cleanupElapsedMs = cleanupElapsedMs;
            result.budget.endToEndElapsedMs = Math.max(0, Date.now() - startedEpochMs);
        }
        if (job.cancelled) {
            postTerminal({ type: "cancelled", reason: "cancelled" });
        } else {
            postTerminal({ type: "done", result, engine: { server: opened.server, serviceVersion: info.version, threads: activeThreads } });
        }
    } catch (e) {
        await closeSession();
        if (e instanceof SearchCancelledError || job.cancelled) {
            postTerminal({ type: "cancelled", reason: String(e?.reason || e?.message || "cancelled") });
        } else {
            postTerminal({ type: "error", code: e?.code || "search_error", message: String(e?.message || e) });
        }
    } finally {
        job.setupController = null;
        job.batchController = null;
        await closeSession();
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
        if (data.jobId && data.jobId !== job.jobId) return;
        job.cancel("cancelled");
    }
};

