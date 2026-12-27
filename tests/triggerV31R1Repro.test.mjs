import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { createRequire, registerHooks } from "node:module";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

registerHooks({
    load(url, context, nextLoad) {
        if (url.endsWith(".json") && !context.importAttributes?.type) {
            return {
                format: "json",
                shortCircuit: true,
                source: readFileSync(fileURLToPath(url), "utf8"),
            };
        }
        return nextLoad(url, context);
    },
});

const require = createRequire(import.meta.url);
const { NativeBridge, attachNativeRoute } = require("../scripts/native-bridge.cjs");
const {
    alignEvaluatorResults,
    calcFitnessV2,
    normalizeNativeEvalEntry,
    runTriggerSearch,
    createEvaluationCache,
} = await import("../src/triggerSearchCore.js");

function makeRawNativeRow(task, {
    mode = "planet",
    hours = task.hours,
    encounters = Math.round(100 * hours),
    wipes = 0,
    completed = mode === "dungeon" ? Math.round(0.3 * hours) : 0,
    failed = 0,
    simulatedTimeNs = hours * 3600e9,
    lastDungeonFinishTimeNs = hours * 3600e9,
    metricsPatch = null,
} = {}) {
    const metrics = {
        statisticsMode: "lite",
        simulatedTimeNs,
        hours,
        seconds: hours * 3600,
        isDungeon: mode === "dungeon",
        isLabyrinth: false,
        encounters,
        dungeonsCompleted: completed,
        dungeonsFailed: failed,
        wipes,
        wipesPer100Hours: 0,
        lastDungeonFinishTimeNs,
        lastEncounterFinishTimeNs: simulatedTimeNs,
        eph: encounters / hours,
        avgCompletionMinutes: completed > 0 ? (60 * hours) / completed : null,
        teamDps: 500,
        totalDamage: 500 * hours * 3600,
        totalDeaths: 0,
        deathsPerHour: 0,
        expPerHourTotal: 1000,
        expPerHourPerPlayer: 200,
        playerCount: 1,
    };
    if (metricsPatch) metricsPatch(metrics);
    return {
        candidateId: task.candidateId,
        seed: task.seed,
        status: "ok",
        simulatedTimeNs: metrics.simulatedTimeNs,
        metrics,
    };
}

function makeSpecs(dim = 2, values = [1, 501, 1001, 2001]) {
    return Array.from({ length: dim }, (_, i) => ({
        id: `d${i}`,
        playerHrid: "player1",
        abilityHrid: `/abilities/a${i}`,
        values: values.slice(),
    }));
}

test("R1 raw Native validation rejects missing, coerced, non-finite, negative, non-integer, and mismatched fields while accepting legal 0", () => {
    const base = {
        candidateId: "c0s0",
        seed: 10,
        status: "ok",
        metrics: {
            hours: 10,
            simulatedTimeNs: 10 * 3600e9,
            isDungeon: true,
            encounters: 0,
            dungeonsCompleted: 0,
            dungeonsFailed: 0,
            wipes: 0,
        },
    };
    // Legal zeros must pass cleanly.
    const legal = normalizeNativeEvalEntry(base, { mode: "dungeon" });
    assert.equal(legal.isError, false);
    assert.equal(legal.encounters, 0);
    assert.equal(legal.completed, 0);
    assert.equal(legal.failed, 0);
    assert.equal(legal.wipes, 0);

    // Passing Array.map index must not break mode handling.
    const viaMap = [base].map(normalizeNativeEvalEntry);
    assert.equal(viaMap[0].isError, false);

    // Bad field cases that must ALL be rejected (never coerced to 0).
    const badCases = [
        ["missing encounters", (m) => { delete m.encounters; }],
        ["null encounters", (m) => { m.encounters = null; }],
        ["string encounters", (m) => { m.encounters = "100"; }],
        ["blank encounters", (m) => { m.encounters = " "; }],
        ["bool encounters", (m) => { m.encounters = true; }],
        ["array encounters", (m) => { m.encounters = [1]; }],
        ["object encounters", (m) => { m.encounters = {}; }],
        ["float encounters", (m) => { m.encounters = 1.5; }],
        ["negative encounters", (m) => { m.encounters = -1; }],
        ["NaN encounters", (m) => { m.encounters = NaN; }],
        ["Infinity hours", (m) => { m.hours = Infinity; }],
        ["zero hours", (m) => { m.hours = 0; }],
        ["missing wipes", (m) => { delete m.wipes; }],
        ["missing dungeonsCompleted", (m) => { delete m.dungeonsCompleted; }],
        ["missing dungeonsFailed", (m) => { delete m.dungeonsFailed; }],
        ["string completed", (m) => { m.dungeonsCompleted = "3"; }],
        ["simulatedTimeNs mismatch", (m) => { m.simulatedTimeNs = 5 * 3600e9; }],
    ];
    for (const [label, patch] of badCases) {
        const row = structuredClone(base);
        patch(row.metrics);
        const norm = normalizeNativeEvalEntry(row, { mode: "dungeon" });
        assert.equal(norm.isError, true, `expected ${label} to fail validation`);
        assert.equal(norm.candidateId, "c0s0");
        assert.equal(norm.seed, 10);
        assert.ok(norm.invalidField, `expected invalidField for ${label}`);
    }
});

test("R1 end-to-end: missing V0 encounters, challenger wipes, or dungeon completed in raw Native rows NEVER adopt challenger", async () => {
    const runFault = async ({ mode, targetBase, fault, recoverOnRetry = false }) => {
        const specs = makeSpecs(2);
        const centerVector = [1001, 1001];
        let clock = 0;
        let phase = "";
        let guardCalls = 0;
        let injected = false;
        let injectedKey = null;
        let retriedCount = 0;
        const cache = createEvaluationCache();
        const res = await runTriggerSearch({
            specs,
            centerVector,
            optimizerSeed: 101,
            budgetMs: 60000,
            mode,
            cache,
            config: { threads: 4 },
            now: () => clock,
            overheadMs: 0,
            onProgress: (p) => { phase = p.phase; },
            evaluateTasks: async (tasks) => {
                clock += Math.ceil(tasks.length / 4) * 4 * tasks[0].hours * 0.4;
                if (phase === "safeguard") {
                    guardCalls++;
                    if (guardCalls > 1) retriedCount += tasks.length;
                }
                const rawRows = tasks.map((t, idx) => {
                    const isBase = t.vector.every((v) => v === 1001);
                    const score = phase === "safeguard" ? 100 : (isBase ? 100 : 104);
                    const key = `${t.candidateId}|${t.seed}`;
                    const shouldInject =
                        phase === "safeguard" &&
                        isBase === targetBase &&
                        (recoverOnRetry
                            ? guardCalls === 1 && !injected
                            : (injectedKey === null ? true : key === injectedKey));
                    if (shouldInject) {
                        injected = true;
                        injectedKey ??= key;
                        return makeRawNativeRow(t, {
                            mode,
                            encounters: Math.round(score * t.hours),
                            completed: mode === "dungeon" ? Math.round(0.3 * t.hours) : 0,
                            metricsPatch: fault,
                        });
                    }
                    return makeRawNativeRow(t, {
                        mode,
                        encounters: Math.round(score * t.hours),
                        completed: mode === "dungeon" ? Math.round(0.3 * t.hours) : 0,
                    });
                }).reverse();
                const aligned = alignEvaluatorResults(tasks, rawRows);
                return aligned.map((entry) => normalizeNativeEvalEntry(entry, { mode }));
            },
        });
        assert.equal(injected, true, `fault must actually be injected in safeguard (${mode})`);
        return { res, guardCalls, retriedCount };
    };

    // Case A: V0 missing metrics.encounters => must NOT get fake +100 and adopt!
    const v0MissEnc = await runFault({
        mode: "planet",
        targetBase: true,
        fault: (m) => { delete m.encounters; },
    });
    assert.equal(v0MissEnc.res.recommendation.isOriginal, true);
    assert.equal(v0MissEnc.res.search.budgetStopReason, "invalid_safeguard");
    assert.equal(v0MissEnc.res.recommendation.stats, null);
    assert.equal(v0MissEnc.res.search.retries, 1);

    // Case B: Challenger missing metrics.wipes => fail closed!
    const chMissWipes = await runFault({
        mode: "planet",
        targetBase: false,
        fault: (m) => { delete m.wipes; },
    });
    assert.equal(chMissWipes.res.recommendation.isOriginal, true);
    assert.equal(chMissWipes.res.search.budgetStopReason, "invalid_safeguard");
    assert.equal(chMissWipes.res.recommendation.stats, null);

    // Case C: Dungeon missing dungeonsCompleted => fail closed!
    const dgMissComp = await runFault({
        mode: "dungeon",
        targetBase: true,
        fault: (m) => { delete m.dungeonsCompleted; },
    });
    assert.equal(dgMissComp.res.recommendation.isOriginal, true);
    assert.equal(dgMissComp.res.search.budgetStopReason, "invalid_safeguard");

    // Case D: Single bad item recovered on retry, other tasks NOT re-run!
    const recovered = await runFault({
        mode: "planet",
        targetBase: true,
        fault: (m) => { delete m.encounters; },
        recoverOnRetry: true,
    });
    assert.equal(recovered.guardCalls, 2);
    assert.equal(recovered.retriedCount, 1);
    assert.equal(recovered.res.search.retries, 1);
    assert.equal(recovered.res.safeguard.stats.n, recovered.res.safeguard.seeds.length);
    assert.equal(recovered.res.recommendation.isOriginal, true); // real diff is 0
    assert.ok(Math.abs(recovered.res.safeguard.stats.meanDiff) < 1e-12);
});

test("R2 dungeon fixed-duration ranking uses equal-weight mean of per-seed clears/hours", () => {
    const schemeA = [
        { candidateId: "a0", seed: 1, status: "ok", hours: 10, encounters: 100, completed: 2, failed: 0, wipes: 0 },
        { candidateId: "a1", seed: 2, status: "ok", hours: 10.009, encounters: 200, completed: 4, failed: 0, wipes: 0 },
    ];
    const schemeB = [
        { candidateId: "b0", seed: 1, status: "ok", hours: 10.005, encounters: 150, completed: 3, failed: 0, wipes: 0 },
        { candidateId: "b1", seed: 2, status: "ok", hours: 10.005, encounters: 150, completed: 3, failed: 0, wipes: 0 },
    ];
    const fitA = calcFitnessV2(schemeA, { mode: "dungeon", hours: 10, continuousDungeon: false });
    const fitB = calcFitnessV2(schemeB, { mode: "dungeon", hours: 10, continuousDungeon: false });
    assert.ok(Math.abs(fitA.score - 0.29982016185433114) < 1e-12, `A score=${fitA.score}`);
    assert.ok(Math.abs(fitB.score - 0.2998500749625187) < 1e-12, `B score=${fitB.score}`);
    assert.ok(fitB.score > fitA.score, "B must rank above A under equal-weight per-seed mean");
    const meanDiff = fitB.perSeedScores.reduce((acc, v, i) => acc + (v - fitA.perSeedScores[i]), 0) / 2;
    assert.ok(Math.abs(meanDiff - (fitB.score - fitA.score)) < 1e-12);
    // Audit totals remain raw sums.
    assert.equal(fitA.totalClears, 6);
    assert.ok(Math.abs(fitA.totalHours - 20.009) < 1e-12);
});

test("R3 attachNativeRoute closes orphan late open session once without affecting parallel active session", async () => {
    const activeSessions = new Set();
    const closedSessions = [];
    const cancelledSessions = [];
    let releaseOrphanOpen;
    let orphanOpenEntered;
    const orphanEnteredP = new Promise((r) => { orphanOpenEntered = r; });
    const orphanReleaseP = new Promise((r) => { releaseOrphanOpen = r; });
    let nextSid = 0;

    const fakeBridge = {
        async rpc(op, fields) {
            if (op === "open") {
                const sid = `s${++nextSid}`;
                if (fields?.tag === "orphan") {
                    orphanOpenEntered();
                    await orphanReleaseP;
                }
                activeSessions.add(sid);
                return { ok: true, result: { sessionId: sid, server: "live", environmentFingerprint: "env", threads: 2 } };
            }
            if (op === "evaluateBatch") {
                if (!activeSessions.has(fields.sessionId)) {
                    return { ok: false, error: { code: "unknown_session", message: "closed" } };
                }
                return { ok: true, result: { batchId: 1, cancelled: false, results: [] } };
            }
            if (op === "cancel") {
                cancelledSessions.push(fields.sessionId);
                return { ok: true, result: { cancelledBatchIds: [] } };
            }
            if (op === "close") {
                closedSessions.push(fields.sessionId);
                activeSessions.delete(fields.sessionId);
                return { ok: true, result: { closed: true, cancelledBatchIds: [] } };
            }
            return { ok: false, error: { code: "unknown_op", message: op } };
        },
        cancelSession(sid) {
            return this.rpc("cancel", { sessionId: sid });
        },
        closeSession(sid) {
            return this.rpc("close", { sessionId: sid });
        },
    };

    const routes = new Map();
    const fakeApp = { post(p, h) { routes.set(p, h); } };
    attachNativeRoute(fakeApp, { bridge: fakeBridge });
    const handler = routes.get("/api/v41f/native");
    const server = http.createServer((req, res) => handler(req, res));
    await new Promise((r) => server.listen(0, "127.0.0.1", r));
    const port = server.address().port;
    const url = `http://127.0.0.1:${port}/api/v41f/native`;

    try {
        // Open parallel active session first.
        const activeResp = await fetch(url, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ op: "open", tag: "active", request: {}, targets: [] }),
        }).then((r) => r.json());
        assert.equal(activeResp.ok, true);
        const activeSid = activeResp.result.sessionId;
        assert.equal(activeSessions.size, 1);

        // Start orphan open, wait until Native "entered", abort HTTP, then release late open reply.
        const ac = new AbortController();
        const orphanFetch = fetch(url, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ op: "open", tag: "orphan", request: {}, targets: [] }),
            signal: ac.signal,
        }).catch(() => null);
        await orphanEnteredP;
        ac.abort();
        await orphanFetch;
        await new Promise((r) => setTimeout(r, 30));
        releaseOrphanOpen();
        await new Promise((r) => setTimeout(r, 60));

        // Orphan session must be closed exactly once, active session untouched and still evaluable!
        assert.equal(closedSessions.length, 1, `expected 1 orphan close, got ${JSON.stringify(closedSessions)}`);
        assert.notEqual(closedSessions[0], activeSid);
        assert.equal(activeSessions.size, 1);
        assert.equal(activeSessions.has(activeSid), true);
        assert.equal(cancelledSessions.includes(activeSid), false);

        const evalActive = await fetch(url, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ op: "evaluateBatch", sessionId: activeSid, tasks: [] }),
        }).then((r) => r.json());
        assert.equal(evalActive.ok, true);
    } finally {
        server.closeAllConnections?.();
        await new Promise((r) => server.close(r));
    }
});

test("R4/R5 worker enforces unified wall-clock deadline across info/open/close and keeps cancel/close idempotent", async () => {
    const savedSelf = globalThis.self;
    const savedFetch = globalThis.fetch;
    const loadWorker = async (mockFetch) => {
        const messages = [];
        globalThis.self = { onmessage: null, postMessage: (msg) => messages.push(msg) };
        globalThis.fetch = mockFetch;
        const modUrl = new URL("../src/triggerOptimizerSearchWorker.js", import.meta.url);
        modUrl.searchParams.set("t", String(Math.random()));
        await import(modUrl.href);
        return { worker: globalThis.self, messages };
    };
    const req = { zone: { zoneHrid: "/actions/combat/dragon_planet", difficultyTier: 0 }, players: [{ input: { hrid: "player1", levels: [100] } }] };
    const coords = [{ id: "c0", playerHrid: "player1", abilityHrid: "/abilities/a", slots: [1], triggerIndex: 0, dependencyHrid: "/combat_trigger_dependencies/all_enemies", conditionHrid: "/combat_trigger_conditions/current_hp", comparatorHrid: "/combat_trigger_comparators/greater_than_equal", originalValue: 1000 }];

    try {
        // Case 1: info hangs past deadlineEpochMs => must NOT post unavailable (would trigger full WASM fallback!).
        const { worker: wInfo, messages: mInfo } = await loadWorker(async (url, init) => {
            const body = JSON.parse(init.body);
            if (body.op === "info") {
                return new Promise((_, reject) => {
                    init.signal?.addEventListener("abort", () => reject(Object.assign(new Error("aborted"), { name: "AbortError" })));
                });
            }
            return { ok: true, text: async () => JSON.stringify({ ok: true, result: {} }) };
        });
        const t0 = Date.now();
        wInfo.onmessage({
            data: {
                type: "start",
                jobId: "r4-info",
                mode: "planet",
                budgetMs: 80,
                deadlineEpochMs: t0 + 80,
                startedEpochMs: t0,
                cleanupReserveMs: 15,
                request: req,
                coordinates: coords,
            },
        });
        await new Promise((r) => setTimeout(r, 200));
        assert.equal(mInfo.some((x) => x.type === "unavailable"), false, "info budget timeout must NOT trigger WASM fallback");
        const infoTerm = mInfo.filter((x) => x.type === "done" || x.type === "cancelled" || x.type === "error");
        assert.equal(infoTerm.length, 1, `expected single terminal message, got ${JSON.stringify(mInfo)}`);
        assert.equal(infoTerm[0].type, "done");
        assert.equal(infoTerm[0].result.recommendation.isOriginal, true);
        assert.equal(infoTerm[0].result.search.budgetStopReason, "budget_exhausted");
        assert.ok(Number.isFinite(infoTerm[0].result.budget.initElapsedMs));
        assert.ok(Number.isFinite(infoTerm[0].result.budget.cleanupElapsedMs));
        assert.ok(Number.isFinite(infoTerm[0].result.budget.endToEndElapsedMs));

        // Case 2: R5 double cancel + cancel during close + stale cancel from old jobId => at most 1 cancel & 1 close RPC!
        const counts = { cancel: 0, close: 0 };
        const { worker: wIdem, messages: mIdem } = await loadWorker(async (url, init) => {
            const body = JSON.parse(init.body);
            if (body.op === "info") return { ok: true, text: async () => JSON.stringify({ ok: true, result: { version: "0.1.0", threads: 2, servers: [] } }) };
            if (body.op === "open") return { ok: true, text: async () => JSON.stringify({ ok: true, result: { sessionId: "s-idem", server: "live", environmentFingerprint: "env", threads: 2 } }) };
            if (body.op === "evaluateBatch") {
                return new Promise((_, reject) => {
                    init.signal?.addEventListener("abort", () => reject(Object.assign(new Error("aborted"), { name: "AbortError" })));
                });
            }
            if (body.op === "cancel") {
                counts.cancel++;
                return { ok: true, text: async () => JSON.stringify({ ok: true, result: { cancelledBatchIds: [1] } }) };
            }
            if (body.op === "close") {
                counts.close++;
                await new Promise((r) => setTimeout(r, 25));
                return { ok: true, text: async () => JSON.stringify({ ok: true, result: { closed: true } }) };
            }
            return { ok: true, text: async () => JSON.stringify({ ok: true, result: {} }) };
        });
        wIdem.onmessage({
            data: { type: "start", jobId: "r5-new", mode: "planet", budgetMs: 5000, request: req, coordinates: coords },
        });
        await new Promise((r) => setTimeout(r, 30));
        // Stale cancel for old jobId must be ignored.
        wIdem.onmessage({ data: { type: "cancel", jobId: "r5-old" } });
        await new Promise((r) => setTimeout(r, 10));
        assert.equal(counts.cancel, 0, "stale jobId cancel must be ignored");
        // Double cancel for active jobId must trigger at most 1 cancel RPC and 1 close RPC.
        wIdem.onmessage({ data: { type: "cancel", jobId: "r5-new" } });
        wIdem.onmessage({ data: { type: "cancel", jobId: "r5-new" } });
        await new Promise((r) => setTimeout(r, 120));
        assert.equal(counts.cancel, 1, `expected 1 cancel RPC, got ${counts.cancel}`);
        assert.equal(counts.close, 1, `expected 1 close RPC, got ${counts.close}`);
        const termIdem = mIdem.filter((x) => x.type === "done" || x.type === "cancelled" || x.type === "error");
        assert.equal(termIdem.length, 1);
        assert.equal(termIdem[0].type, "cancelled");

        // Case 3: open hangs past deadline AND close hangs => returns quickly within deadline without 5s extra wait!
        let closeCalled = 0;
        const { worker: wOpen, messages: mOpen } = await loadWorker(async (url, init) => {
            const body = JSON.parse(init.body);
            if (body.op === "info") return { ok: true, text: async () => JSON.stringify({ ok: true, result: { version: "0.1.0", threads: 2, servers: [] } }) };
            if (body.op === "open") {
                return new Promise((_, reject) => {
                    init.signal?.addEventListener("abort", () => reject(Object.assign(new Error("aborted"), { name: "AbortError" })));
                });
            }
            if (body.op === "close") {
                closeCalled++;
                return new Promise(() => {});
            }
            return { ok: true, text: async () => JSON.stringify({ ok: true, result: {} }) };
        });
        const tOpen = Date.now();
        wOpen.onmessage({
            data: { type: "start", jobId: "r4-open", mode: "planet", budgetMs: 80, deadlineEpochMs: tOpen + 80, startedEpochMs: tOpen, cleanupReserveMs: 15, request: req, coordinates: coords },
        });
        await new Promise((r) => setTimeout(r, 200));
        const openTerm = mOpen.filter((x) => x.type === "done" || x.type === "cancelled" || x.type === "error");
        assert.equal(openTerm.length, 1);
        assert.equal(openTerm[0].type, "done");
        assert.equal(openTerm[0].result.search.budgetStopReason, "budget_exhausted");
        assert.equal(openTerm[0].result.recommendation.isOriginal, true);
        assert.equal(closeCalled, 0, "aborted open without sessionId must not send bogus close");
        assert.ok(openTerm[0].result.budget.endToEndElapsedMs < 1000, "must not stall waiting 5s on cleanup");

        // Case 4: NativeBridge.onStdout reclaims timed-out open session automatically!
        const bridge = new NativeBridge({ root: process.cwd(), threads: 2 });
        const reclaimed = [];
        bridge.closeSession = (sid) => { reclaimed.push(sid); return Promise.resolve({ ok: true }); };
        bridge.pendingMeta.set("n99", { op: "open", sessionId: null, timedOut: true });
        bridge.onStdout(Buffer.from(JSON.stringify({ requestId: "n99", ok: true, result: { sessionId: "s-late-99" } }) + "\n"));
        assert.deepEqual(reclaimed, ["s-late-99"]);

        // Case 5: NativeBridge.cancelSession / closeSession reuse in-flight promises and skip already-closed sessions!
        const rpcOps = [];
        const b2 = new NativeBridge({ root: process.cwd(), threads: 2 });
        b2.rpc = (op, fields) => {
            rpcOps.push([op, fields.sessionId]);
            return new Promise((resolve) => setTimeout(() => resolve({ ok: true, result: {} }), 20));
        };
        await Promise.all([b2.cancelSession("sA"), b2.cancelSession("sA")]);
        assert.equal(rpcOps.filter(([op]) => op === "cancel").length, 1);
        await Promise.all([b2.closeSession("sA"), b2.closeSession("sA")]);
        assert.equal(rpcOps.filter(([op]) => op === "close").length, 1);
        // After close, further cancel/close are no-ops.
        await b2.cancelSession("sA");
        await b2.closeSession("sA");
        assert.equal(rpcOps.length, 2);
    } finally {
        globalThis.self = savedSelf;
        globalThis.fetch = savedFetch;
    }
});
