import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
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

const {
    buildEvaluationCacheKey,
    calcFitnessV2,
    alignEvaluatorResults,
    InvalidEvaluationError,
    SearchCancelledError,
    runTriggerSearch,
    createEvaluationCache,
} = await import("../src/triggerSearchCore.js");

function makeSpecs(dim = 3, values = [1, 501, 1001, 2001, 5001]) {
    return Array.from({ length: dim }, (_, i) => ({
        id: `d${i}`,
        playerHrid: `player${(i % 2) + 1}`,
        abilityHrid: `/abilities/a${i}`,
        values: values.slice(),
    }));
}

function makeOkRow(task, { score = 100, hours = task.hours, completed = null, wipes = 0, failed = 0, lastFinishRatio = 0.9 } = {}) {
    const effCompleted = completed !== null ? completed : score * hours;
    return {
        candidateId: task.candidateId,
        seed: task.seed,
        hours,
        status: "ok",
        isError: false,
        encounters: score * hours,
        completed: effCompleted,
        wipes,
        failed,
        deaths: 0,
        dps: score * 5,
        expPerHour: score * 10,
        lastDungeonFinishTimeNs: hours * 3600e9 * lastFinishRatio,
    };
}

function assertAccountingIdentities(res) {
    const s = res.search;
    for (const field of [
        "revision",
        "requestedTasks",
        "evaluations",
        "validEvaluations",
        "cacheHits",
        "duplicateTasks",
        "duplicateHours",
        "uniqueEvaluatedVectors",
        "retries",
        "failedEvaluations",
        "simHours",
        "actualElapsedMs",
        "stageMs",
        "limitedStages",
        "budgetStopReason",
        "actualThreads",
    ]) {
        assert.ok(field in s, `missing diagnostic field: search.${field}`);
    }
    assert.equal(s.requestedTasks, s.cacheHits + s.duplicateTasks + (s.evaluations - s.retries));
    assert.equal(s.evaluations, s.validEvaluations + s.failedEvaluations);
    assert.equal(s.actualThreads, res.config.threads);
    assert.equal(s.actualElapsedMs, res.budget.actualElapsedMs);
    assert.deepEqual(s.stageMs, res.budget.stageMs);
    const stageSum = Object.values(s.stageMs).reduce((a, b) => a + b, 0);
    assert.ok(Math.abs(stageSum - s.actualElapsedMs) < 1e-6);
}

test("A1 stats: stable positive gain adopted, zero gain and negative gain kept V0", async () => {
    for (const { delta, expectAdopt } of [
        { delta: 2.0, expectAdopt: true },
        { delta: 0.0, expectAdopt: false },
        { delta: -2.0, expectAdopt: false },
    ]) {
        const specs = makeSpecs(2);
        const centerVector = [1001, 1001];
        let clock = 0;
        let phase = "";
        const res = await runTriggerSearch({
            specs,
            centerVector,
            optimizerSeed: 11,
            budgetMs: 60000,
            mode: "planet",
            config: { threads: 4 },
            now: () => clock,
            overheadMs: 0,
            onProgress: (p) => { phase = p.phase; },
            evaluateTasks: async (tasks) => {
                clock += Math.ceil(tasks.length / 4) * 4 * tasks[0].hours * 0.5;
                return tasks.map((t) => {
                    const isBase = t.vector[0] === 1001 && t.vector[1] === 1001;
                    // During search, make non-base look slightly better so review selects a challenger.
                    const score = phase === "safeguard" ? (isBase ? 100 : 100 + delta) : (isBase ? 100 : 105);
                    return makeOkRow(t, { score });
                });
            },
        });
        assert.equal(res.search.revision, "hybrid_v3.1");
        assert.ok(res.safeguard);
        assert.equal(res.recommendation.isOriginal, !expectAdopt);
        if (expectAdopt) {
            assert.ok(res.recommendation.lcb > 0);
        } else {
            assert.ok(res.recommendation.lcb <= 0);
        }
        assertAccountingIdentities(res);
    }
});

test("A1 noise: positive meanDiff with LCB <= 0 keeps V0 and reports exact probableGain", async () => {
    const specs = makeSpecs(2);
    const centerVector = [1001, 1001];
    let clock = 0;
    let phase = "";
    let guardPairIdx = new Map();
    const res = await runTriggerSearch({
        specs,
        centerVector,
        optimizerSeed: 17,
        budgetMs: 60000,
        mode: "planet",
        config: { threads: 4 },
        now: () => clock,
        overheadMs: 0,
        onProgress: (p) => { phase = p.phase; },
        evaluateTasks: async (tasks) => {
            clock += Math.ceil(tasks.length / 4) * 4 * tasks[0].hours * 0.5;
            if (phase === "safeguard") {
                const uniqueSeeds = [...new Set(tasks.map((t) => t.seed))];
                uniqueSeeds.forEach((s, i) => guardPairIdx.set(s, i));
            }
            return tasks.map((t) => {
                const isBase = t.vector[0] === 1001 && t.vector[1] === 1001;
                if (phase !== "safeguard") {
                    return makeOkRow(t, { score: isBase ? 100 : 104 });
                }
                const i = guardPairIdx.get(t.seed);
                const diff = i % 2 === 0 ? 5.0 : -4.8; // mean +0.1, huge variance => LCB <= 0
                return makeOkRow(t, { score: isBase ? 100 : 100 + diff });
            });
        },
    });
    assert.ok(res.safeguard);
    assert.ok(res.safeguard.stats.meanDiff > 0);
    assert.ok(res.safeguard.stats.lcb <= 0);
    assert.equal(res.recommendation.isOriginal, true);
    assert.ok(res.recommendation.probableGain);
    assert.equal(res.recommendation.probableGain.meanDiff, res.safeguard.stats.meanDiff);
    assertAccountingIdentities(res);
});

test("A2 dungeon objective: fixed duration resolves rating reversal while keeping legacy continuous mode", async () => {
    const schemeA = [
        { candidateId: "a0", seed: 1, status: "ok", hours: 10, encounters: 100, completed: 1, failed: 0, wipes: 0, lastDungeonFinishTimeNs: 6 * 3600e9 },
        { candidateId: "a1", seed: 2, status: "ok", hours: 10, encounters: 400, completed: 4, failed: 0, wipes: 0, lastDungeonFinishTimeNs: 10 * 3600e9 },
    ];
    const schemeB = [
        { candidateId: "b0", seed: 1, status: "ok", hours: 10, encounters: 300, completed: 3, failed: 0, wipes: 0, lastDungeonFinishTimeNs: 10 * 3600e9 },
        { candidateId: "b1", seed: 2, status: "ok", hours: 10, encounters: 300, completed: 3, failed: 0, wipes: 0, lastDungeonFinishTimeNs: 10 * 3600e9 },
    ];

    const aFixed = calcFitnessV2(schemeA, { mode: "dungeon", hours: 10, continuousDungeon: false });
    const bFixed = calcFitnessV2(schemeB, { mode: "dungeon", hours: 10, continuousDungeon: false });
    assert.ok(Math.abs(aFixed.score - 0.25) < 1e-12);
    assert.ok(Math.abs(bFixed.score - 0.30) < 1e-12);
    assert.ok(bFixed.score > aFixed.score);

    // Legacy continuous scoring remains preserved for comparison.
    const aLegacy = calcFitnessV2(schemeA, { mode: "dungeon", hours: 10, continuousDungeon: true });
    const bLegacy = calcFitnessV2(schemeB, { mode: "dungeon", hours: 10, continuousDungeon: true });
    assert.ok(Math.abs(aLegacy.score - 0.3125) < 1e-12);
    assert.ok(Math.abs(bLegacy.score - 0.30) < 1e-12);
    assert.ok(aLegacy.score > bLegacy.score);

    // End-to-end hybrid_v3 search ranks B (0.30) over A (0.25) across pilot, search, review, and safeguard.
    const specs = [{ id: "d0", values: [1, 2, 3] }]; // 1 = v0, 2 = A, 3 = B
    let clock = 0;
    const res = await runTriggerSearch({
        specs,
        centerVector: [1],
        optimizerSeed: 23,
        budgetMs: 60000,
        mode: "dungeon",
        config: { threads: 4 },
        now: () => clock,
        overheadMs: 0,
        evaluateTasks: async (tasks) => {
            clock += Math.ceil(tasks.length / 4) * 4 * tasks[0].hours * 0.2;
            return tasks.map((t, idx) => {
                const v = t.vector[0];
                const isFirst = idx % 2 === 0;
                if (v === 1) return makeOkRow(t, { score: 20, completed: 0.2 * t.hours, lastFinishRatio: 1.0 });
                if (v === 2) {
                    return makeOkRow(t, {
                        score: isFirst ? 10 : 40,
                        completed: (isFirst ? 0.1 : 0.4) * t.hours,
                        lastFinishRatio: isFirst ? 0.6 : 1.0,
                    });
                }
                return makeOkRow(t, { score: 30, completed: 0.3 * t.hours, lastFinishRatio: 1.0 });
            });
        },
    });
    assert.equal(res.recommendation.isOriginal, false);
    assert.deepEqual(res.recommendation.vector, [3]);
    assert.ok(Math.abs(res.baseline.fitness.score - 0.2) < 1e-9);
    assert.ok(Math.abs(res.safeguard.challengerSummary.successPerHour - 0.3) < 1e-9);
    assertAccountingIdentities(res);
});

test("A2 dungeon zero clears and planet EPH keep exact semantics", async () => {
    const zeroClears = calcFitnessV2(
        [{ status: "ok", hours: 30, encounters: 10, completed: 0, failed: 0, wipes: 0 }],
        { mode: "dungeon", hours: 30, continuousDungeon: false }
    );
    assert.equal(zeroClears.isCrash, false);
    assert.equal(zeroClears.score, 0);

    const planet = calcFitnessV2(
        [{ status: "ok", hours: 10, encounters: 1234, eph: 99999, deaths: 0, wipes: 0 }],
        { mode: "planet", hours: 10, continuousPlanetScreen: false }
    );
    assert.ok(Math.abs(planet.score - 123.4) < 1e-12);

    // Real Native event-boundary overshoot (~0.3s on 30h) must be accepted; short or wildly inflated durations rejected.
    const nativeOvershoot = calcFitnessV2(
        [{ status: "ok", hours: 30.00008025816752, encounters: 344, completed: 0, failed: 220, wipes: 220 }],
        { mode: "dungeon", hours: 30, continuousDungeon: false }
    );
    assert.equal(nativeOvershoot.isCrash, false);
    const tooShort = calcFitnessV2(
        [{ status: "ok", hours: 29.99, encounters: 344, completed: 0, failed: 0, wipes: 0 }],
        { mode: "dungeon", hours: 30, continuousDungeon: false }
    );
    assert.equal(tooShort.isCrash, true);
    const tooLong = calcFitnessV2(
        [{ status: "ok", hours: 30.5, encounters: 344, completed: 0, failed: 0, wipes: 0 }],
        { mode: "dungeon", hours: 30, continuousDungeon: false }
    );
    assert.equal(tooLong.isCrash, true);
});

test("A1 alignEvaluatorResults validates seed, candidateId, duplicates, missing, and InvalidEvaluationError", () => {
    const tasks = [
        { candidateId: "c0", seed: 100 },
        { candidateId: "c1", seed: 101 },
    ];
    assert.throws(() => alignEvaluatorResults(tasks, [{ candidateId: "c0", seed: null }, { candidateId: "c1", seed: 101 }]), InvalidEvaluationError);
    assert.throws(() => alignEvaluatorResults(tasks, [{ candidateId: "c0", seed: 100 }, { candidateId: "c0", seed: 100 }]), InvalidEvaluationError);
    assert.throws(() => alignEvaluatorResults(tasks, [{ candidateId: "c0", seed: 100 }]), InvalidEvaluationError);
    assert.throws(() => alignEvaluatorResults(tasks, [{ candidateId: "c9", seed: 100 }, { candidateId: "c1", seed: 101 }]), InvalidEvaluationError);
    // Collision test: candidateId containing '|'
    const pipeTasks = [
        { candidateId: "a|1", seed: 2 },
        { candidateId: "a", seed: 1 },
    ];
    const aligned = alignEvaluatorResults(pipeTasks, [
        { candidateId: "a", seed: 1, status: "ok" },
        { candidateId: "a|1", seed: 2, status: "ok" },
    ]);
    assert.equal(aligned[0].candidateId, "a|1");
    assert.equal(aligned[1].candidateId, "a");
});

test("A1 safeguard: retry recovers, retry fails again, retry skipped on budget, and wipe rejected", async () => {
    const runFault = async ({ fault, mode = "planet", rate = 0.5, budgetMs = 60000 }) => {
        const specs = makeSpecs(2);
        let clock = 0;
        let phase = "";
        let guardCalls = 0;
        let retriedTasks = [];
        let firstBadTask = null;
        const res = await runTriggerSearch({
            specs,
            centerVector: [1001, 1001],
            optimizerSeed: 29,
            budgetMs,
            mode,
            config: { threads: 4 },
            now: () => clock,
            overheadMs: 0,
            onProgress: (p) => { phase = p.phase; },
            evaluateTasks: async (tasks) => {
                clock += Math.ceil(tasks.length / 4) * 4 * tasks[0].hours * rate;
                if (phase === "safeguard") {
                    guardCalls++;
                    if (guardCalls === 1) {
                        firstBadTask = { ...tasks[0] };
                        if (fault === "budget_retry") {
                            // Push clock right below usableEnd so retry cannot fit.
                            clock = budgetMs - 1;
                        }
                    } else {
                        retriedTasks = tasks.map((t) => ({ ...t }));
                    }
                }
                return tasks.map((t) => {
                    const isBase = t.vector[0] === 1001 && t.vector[1] === 1001;
                    const isTarget = firstBadTask && t.candidateId === firstBadTask.candidateId && t.seed === firstBadTask.seed;
                    if (phase === "safeguard" && isTarget) {
                        if (fault === "recover" && guardCalls === 1) return { ...makeOkRow(t, { score: 102 }), status: "error" };
                        if (fault === "fail_twice") return { ...makeOkRow(t, { score: 102 }), status: "error" };
                        if (fault === "budget_retry") return { ...makeOkRow(t, { score: 102 }), status: "error" };
                        if (fault === "wrong_seed") return { ...makeOkRow(t, { score: 102 }), seed: t.seed + 999 };
                        if (fault === "duplicate_seed" && guardCalls === 1) return { ...makeOkRow(t, { score: 102 }), seed: tasks[1].seed };
                        if (fault === "wipe") return makeOkRow(t, { score: 102, wipes: 1 });
                    }
                    return makeOkRow(t, { score: isBase ? 100 : 102 });
                }).reverse();
            },
        });
        return { res, guardCalls, retriedTasks, firstBadTask };
    };

    const recovered = await runFault({ fault: "recover" });
    assert.equal(recovered.guardCalls, 2);
    assert.equal(recovered.retriedTasks.length, 1);
    assert.equal(recovered.retriedTasks[0].seed, recovered.firstBadTask.seed);
    assert.deepEqual(recovered.retriedTasks[0].vector, recovered.firstBadTask.vector);
    assert.equal(recovered.retriedTasks[0].hours, recovered.firstBadTask.hours);
    assert.equal(recovered.res.search.retries, 1);
    assert.equal(recovered.res.search.failedEvaluations, 1);
    assert.equal(recovered.res.recommendation.isOriginal, false);
    assertAccountingIdentities(recovered.res);

    const failedTwice = await runFault({ fault: "fail_twice" });
    assert.equal(failedTwice.guardCalls, 2);
    assert.equal(failedTwice.res.search.retries, 1);
    assert.equal(failedTwice.res.search.failedEvaluations, 2);
    assert.equal(failedTwice.res.search.budgetStopReason, "invalid_safeguard");
    assert.equal(failedTwice.res.recommendation.isOriginal, true);
    assert.equal(failedTwice.res.recommendation.stats, null);
    assert.ok(failedTwice.res.challenger);
    assert.ok(failedTwice.res.review);
    assertAccountingIdentities(failedTwice.res);

    const retryNoBudget = await runFault({ fault: "budget_retry" });
    assert.equal(retryNoBudget.guardCalls, 1);
    assert.equal(retryNoBudget.res.search.retries, 0);
    assert.equal(retryNoBudget.res.search.budgetStopReason, "invalid_safeguard");
    assert.match(retryNoBudget.res.recommendation.reason, /retry skipped|insufficient budget/i);
    assert.equal(retryNoBudget.res.recommendation.isOriginal, true);
    assertAccountingIdentities(retryNoBudget.res);

    const wrongSeed = await runFault({ fault: "wrong_seed" });
    assert.equal(wrongSeed.res.search.budgetStopReason, "invalid_safeguard");
    assert.equal(wrongSeed.res.recommendation.isOriginal, true);

    const dupSeed = await runFault({ fault: "duplicate_seed" });
    assert.equal(dupSeed.res.search.budgetStopReason, "invalid_safeguard");
    assert.equal(dupSeed.res.recommendation.isOriginal, true);

    const wiped = await runFault({ fault: "wipe", mode: "dungeon" });
    assert.equal(wiped.guardCalls, 1, "wipe is a valid outcome, not retried");
    assert.equal(wiped.res.recommendation.isOriginal, true);
    assert.match(wiped.res.recommendation.reason, /wiped/i);
});

test("A1 error discrimination: TypeError and SearchCancelledError rethrow; transport errors fail closed", async () => {
    const specs = makeSpecs(2);
    const makeRun = (onGuard) => {
        let clock = 0;
        let phase = "";
        return runTriggerSearch({
            specs,
            centerVector: [1001, 1001],
            optimizerSeed: 31,
            budgetMs: 60000,
            config: { threads: 4 },
            now: () => clock,
            overheadMs: 0,
            onProgress: (p) => { phase = p.phase; },
            evaluateTasks: async (tasks) => {
                clock += Math.ceil(tasks.length / 4) * 4 * tasks[0].hours * 0.5;
                if (phase === "safeguard") return onGuard(tasks);
                return tasks.map((t) => makeOkRow(t, { score: t.vector[0] === 1001 && t.vector[1] === 1001 ? 100 : 103 }));
            },
        });
    };

    await assert.rejects(() => makeRun(() => { throw new TypeError("bug in safeguard"); }), TypeError);
    await assert.rejects(() => makeRun(() => { throw new SearchCancelledError("user stop"); }), SearchCancelledError);

    const transportErr = await makeRun(() => { throw new Error("socket hang up"); });
    assert.equal(transportErr.search.budgetStopReason, "invalid_safeguard");
    assert.equal(transportErr.recommendation.isOriginal, true);
    assert.ok(transportErr.challenger);
    assert.ok(transportErr.review);
    assertAccountingIdentities(transportErr);
});

test("A3 deduplication, cache isolation, safeguard bypass, and exhausted tiny spaces", async () => {
    // Cache key isolation checks
    const kBase = buildEvaluationCacheKey({ vector: [1001], seed: 10, hours: 15, mode: "planet", server: "live", environmentFingerprint: "envA" });
    const kSeed = buildEvaluationCacheKey({ vector: [1001], seed: 11, hours: 15, mode: "planet", server: "live", environmentFingerprint: "envA" });
    const kHours = buildEvaluationCacheKey({ vector: [1001], seed: 10, hours: 30, mode: "planet", server: "live", environmentFingerprint: "envA" });
    const kServer = buildEvaluationCacheKey({ vector: [1001], seed: 10, hours: 15, mode: "planet", server: "test", environmentFingerprint: "envA" });
    const kEnv = buildEvaluationCacheKey({ vector: [1001], seed: 10, hours: 15, mode: "planet", server: "live", environmentFingerprint: "envB" });
    const kExtra = buildEvaluationCacheKey({ vector: [1001], seed: 10, hours: 15, mode: "planet", server: "live", environmentFingerprint: "envA", extra: { partyId: "p2" } });
    assert.equal(new Set([kBase, kSeed, kHours, kServer, kEnv, kExtra]).size, 6);

    // Exhausted 1x1 space finishes cleanly without infinite loop.
    let oneCalls = 0;
    const oneRes = await runTriggerSearch({
        specs: [{ id: "d0", values: [1001] }],
        centerVector: [1001],
        optimizerSeed: 7,
        budgetMs: 60000,
        config: { threads: 4 },
        overheadMs: 0,
        evaluateTasks: async (tasks) => {
            oneCalls++;
            return tasks.map((t) => makeOkRow(t, { score: 100 }));
        },
    });
    assert.equal(oneRes.recommendation.isOriginal, true);
    assert.equal(oneRes.search.budgetStopReason, "no_candidate");
    assert.ok(oneCalls <= 5);

    // Pre-seeded stale cache must be bypassed by safeguard.
    const cache = createEvaluationCache();
    let seenGuardCalls = 0;
    const first = await runTriggerSearch({
        specs: makeSpecs(1, [1001, 2001]),
        centerVector: [1001],
        optimizerSeed: 37,
        budgetMs: 60000,
        cache,
        cacheKeyBase: { server: "live", environmentFingerprint: "envA", partyTag: "team1" },
        config: { threads: 4 },
        overheadMs: 0,
        evaluateTasks: async (tasks) => tasks.map((t) => makeOkRow(t, { score: t.vector[0] === 1001 ? 100 : 105 })),
    });
    assert.equal(first.recommendation.isOriginal, false);

    // Second run with same seed and same cache: warmup/search hit cache, safeguard MUST re-execute.
    let phase = "";
    const second = await runTriggerSearch({
        specs: makeSpecs(1, [1001, 2001]),
        centerVector: [1001],
        optimizerSeed: 37,
        budgetMs: 60000,
        cache,
        cacheKeyBase: { server: "live", environmentFingerprint: "envA", partyTag: "team1" },
        config: { threads: 4 },
        overheadMs: 0,
        onProgress: (p) => { phase = p.phase; },
        evaluateTasks: async (tasks) => {
            if (phase === "safeguard") seenGuardCalls++;
            return tasks.map((t) => makeOkRow(t, { score: t.vector[0] === 1001 ? 100 : 95 }));
        },
    });
    assert.ok(second.search.cacheHits > 0);
    assert.ok(seenGuardCalls > 0);
    assert.equal(second.recommendation.isOriginal, true, "fresh safeguard score (95 vs 100) must override stale cache");
    assertAccountingIdentities(second);
});

test("A3 partial duplicate failures propagate with original candidateId and non-safeguard partial errors stay isolated", async () => {
    const specs = [{ id: "d0", values: [1, 2, 3, 4] }];
    let clock = 0;
    let phase = "";
    const res = await runTriggerSearch({
        specs,
        centerVector: [1],
        optimizerSeed: 41,
        budgetMs: 60000,
        config: { threads: 4 },
        now: () => clock,
        overheadMs: 0,
        onProgress: (p) => { phase = p.phase; },
        evaluateTasks: async (tasks) => {
            clock += Math.ceil(tasks.length / 4) * 4 * tasks[0].hours * 0.25;
            return tasks.map((t) => {
                // Only value 2 fails during non-safeguard phases; values 3 and 4 must survive.
                if (phase !== "safeguard" && t.vector[0] === 2) {
                    return { ...makeOkRow(t, { score: 100 }), status: "error" };
                }
                return makeOkRow(t, { score: t.vector[0] === 4 ? 110 : 100 });
            });
        },
    });
    assert.ok(res.search.failedEvaluations > 0);
    assert.equal(res.recommendation.isOriginal, false);
    assert.deepEqual(res.recommendation.vector, [4]);
    assertAccountingIdentities(res);
});

test("A4 budget: 9D and 18D low-throughput runs stay within 60s; review r2 shrinks cleanly", async () => {
    for (const dim of [9, 18]) {
        for (const rate of [1, 5, 10, 20]) {
            const specs = makeSpecs(dim);
            let clock = 0;
            const res = await runTriggerSearch({
                specs,
                centerVector: specs.map(() => 1001),
                optimizerSeed: 53,
                budgetMs: 60000,
                config: { threads: 12 },
                now: () => clock,
                overheadMs: 0,
                evaluateTasks: async (tasks) => {
                    clock += Math.ceil(tasks.length / 12) * 12 * tasks[0].hours * rate;
                    return tasks.map((t) => makeOkRow(t, { score: t.vector.every((v) => v === 1001) ? 100 : 102 }));
                },
            });
            assert.ok(clock <= 60000, `dim=${dim} rate=${rate} exceeded 60s: ${clock}`);
            if (!res.safeguard) assert.equal(res.recommendation.isOriginal, true);
            assertAccountingIdentities(res);
        }
    }
});

test("A4 timeout aborts signal and ignores late resolution without polluting cache", async () => {
    const cache = createEvaluationCache();
    let aborted = false;
    let lateResolve;
    let callCount = 0;
    const res = await runTriggerSearch({
        specs: makeSpecs(1, [1, 2]),
        centerVector: [1],
        budgetMs: 40,
        overheadMs: 0,
        cache,
        evaluateTasks: (tasks, opts) => {
            callCount++;
            opts.signal.addEventListener("abort", () => { aborted = true; }, { once: true });
            return new Promise((resolve) => {
                lateResolve = () => resolve(tasks.map((t) => makeOkRow(t, { score: 999 })));
            });
        },
    });
    assert.equal(aborted, true, "submit timeout must abort evaluator signal");
    assert.equal(callCount, 1, "no overlapping or subsequent batch after timeout");
    assert.equal(res.recommendation.isOriginal, true);
    assert.equal(res.search.budgetStopReason, "budget_exhausted");
    lateResolve();
    await new Promise((r) => setTimeout(r, 15));
    assert.equal(cache.size, 0, "late response must not pollute cache");
    assertAccountingIdentities(res);
});

test("A5 thread counts 1,2,3,4,6,8,12,16 all complete with valid DE and safeguard", async () => {
    for (const threads of [1, 2, 3, 4, 6, 8, 12, 16]) {
        const specs = makeSpecs(2, [1, 501, 1001]);
        let clock = 0;
        const res = await runTriggerSearch({
            specs,
            centerVector: [501, 501],
            optimizerSeed: 61,
            budgetMs: 120000,
            config: { threads },
            now: () => clock,
            overheadMs: 0,
            evaluateTasks: async (tasks) => {
                clock += Math.ceil(tasks.length / threads) * threads * tasks[0].hours * 0.2;
                return tasks.map((t) => makeOkRow(t, { score: t.vector[0] === 1001 ? 105 : 100 }));
            },
        });
        assert.equal(res.config.threads, threads);
        assert.equal(res.search.actualThreads, threads);
        assert.ok(res.safeguard && res.safeguard.stats.n >= 4, `threads=${threads} missing valid safeguard`);
        assertAccountingIdentities(res);
    }
});

test("A4/A5 search worker aborts fetch, cancels session, closes before done, and distinguishes user cancel vs error", async () => {
    const savedSelf = globalThis.self;
    const savedFetch = globalThis.fetch;
    const loadWorker = async (mockFetch) => {
        const messages = [];
        globalThis.self = {
            onmessage: null,
            postMessage: (msg) => messages.push(msg),
        };
        globalThis.fetch = mockFetch;
        const modUrl = new URL("../src/triggerOptimizerSearchWorker.js", import.meta.url);
        modUrl.searchParams.set("t", String(Math.random()));
        await import(modUrl.href);
        return { worker: globalThis.self, messages };
    };

    try {
        // Case 1: budget timeout aborts fetch, sends cancel, closes session before posting done.
        const ops1 = [];
        let fetchAborted = false;
        let closeBeforeDone = false;
        const { worker: w1, messages: m1 } = await loadWorker(async (url, init) => {
            const body = JSON.parse(init.body);
            ops1.push(body.op);
            if (body.op === "info") {
                return { ok: true, text: async () => JSON.stringify({ ok: true, result: { version: "0.1.0", threads: 4, servers: [{ name: "test", dataFingerprint: "fp" }] } }) };
            }
            if (body.op === "open") {
                return { ok: true, text: async () => JSON.stringify({ ok: true, result: { sessionId: "s-timeout", server: "test", environmentFingerprint: "env", threads: 3 } }) };
            }
            if (body.op === "evaluateBatch") {
                return new Promise((_, reject) => {
                    init.signal.addEventListener("abort", () => {
                        fetchAborted = true;
                        const err = new Error("aborted");
                        err.name = "AbortError";
                        reject(err);
                    });
                });
            }
            if (body.op === "cancel" || body.op === "close") {
                return { ok: true, text: async () => JSON.stringify({ ok: true, result: { closed: true } }) };
            }
            throw new Error(`unexpected op ${body.op}`);
        });
        const origPost1 = w1.postMessage;
        w1.postMessage = (msg) => {
            if (msg.type === "done") closeBeforeDone = ops1.includes("close");
            origPost1(msg);
        };
        w1.onmessage({
            data: {
                type: "start",
                jobId: "j1",
                mode: "planet",
                budgetMs: 60,
                overheadMs: 0,
                threads: 12,
                request: { zone: { zoneHrid: "/actions/combat/dragon_planet", difficultyTier: 0 }, players: [{ input: { hrid: "player1", levels: [100] } }] },
                coordinates: [{ id: "c0", playerHrid: "player1", abilityHrid: "/abilities/a", slots: [1], triggerIndex: 0, dependencyHrid: "/combat_trigger_dependencies/all_enemies", conditionHrid: "/combat_trigger_conditions/current_hp", comparatorHrid: "/combat_trigger_comparators/greater_than_equal", originalValue: 1000 }],
            },
        });
        await new Promise((r) => setTimeout(r, 180));
        assert.equal(fetchAborted, true);
        assert.ok(ops1.includes("cancel"));
        assert.equal(closeBeforeDone, true);
        const done1 = m1.find((x) => x.type === "done");
        assert.ok(done1);
        assert.equal(done1.result.search.actualThreads, 3);
        assert.equal(done1.result.recommendation.isOriginal, true);

        // Case 2: user cancel during evaluateBatch posts cancelled (not done / error).
        const ops2 = [];
        const { worker: w2, messages: m2 } = await loadWorker(async (url, init) => {
            const body = JSON.parse(init.body);
            ops2.push(body.op);
            if (body.op === "info") return { ok: true, text: async () => JSON.stringify({ ok: true, result: { version: "0.1.0", threads: 2, servers: [] } }) };
            if (body.op === "open") return { ok: true, text: async () => JSON.stringify({ ok: true, result: { sessionId: "s-cancel", server: "test", environmentFingerprint: "env", threads: 2 } }) };
            if (body.op === "evaluateBatch") {
                return new Promise((_, reject) => {
                    init.signal.addEventListener("abort", () => reject(Object.assign(new Error("aborted"), { name: "AbortError" })));
                });
            }
            return { ok: true, text: async () => JSON.stringify({ ok: true, result: { closed: true } }) };
        });
        w2.onmessage({
            data: {
                type: "start",
                jobId: "j2",
                mode: "planet",
                budgetMs: 5000,
                request: { zone: { zoneHrid: "/actions/combat/dragon_planet", difficultyTier: 0 }, players: [{ input: { hrid: "player1", levels: [100] } }] },
                coordinates: [{ id: "c0", playerHrid: "player1", abilityHrid: "/abilities/a", slots: [1], triggerIndex: 0, dependencyHrid: "/combat_trigger_dependencies/all_enemies", conditionHrid: "/combat_trigger_conditions/current_hp", comparatorHrid: "/combat_trigger_comparators/greater_than_equal", originalValue: 1000 }],
            },
        });
        await new Promise((r) => setTimeout(r, 30));
        w2.onmessage({ data: { type: "cancel" } });
        await new Promise((r) => setTimeout(r, 60));
        assert.ok(ops2.includes("cancel"));
        assert.ok(ops2.includes("close"));
        assert.ok(m2.some((x) => x.type === "cancelled"));
        assert.equal(m2.some((x) => x.type === "done" || x.type === "error"), false);

        // Case 3: native transport error posts error (not cancelled).
        const { worker: w3, messages: m3 } = await loadWorker(async (url, init) => {
            const body = JSON.parse(init.body);
            if (body.op === "info") return { ok: true, text: async () => JSON.stringify({ ok: true, result: { version: "0.1.0", threads: 2, servers: [] } }) };
            if (body.op === "open") return { ok: true, text: async () => JSON.stringify({ ok: true, result: { sessionId: "s-err", server: "test", environmentFingerprint: "env", threads: 2 } }) };
            if (body.op === "evaluateBatch") return { ok: false, status: 503, text: async () => JSON.stringify({ ok: false, error: { code: "native_exited", message: "boom" } }) };
            return { ok: true, text: async () => JSON.stringify({ ok: true, result: { closed: true } }) };
        });
        w3.onmessage({
            data: {
                type: "start",
                jobId: "j3",
                mode: "planet",
                budgetMs: 5000,
                request: { zone: { zoneHrid: "/actions/combat/dragon_planet", difficultyTier: 0 }, players: [{ input: { hrid: "player1", levels: [100] } }] },
                coordinates: [{ id: "c0", playerHrid: "player1", abilityHrid: "/abilities/a", slots: [1], triggerIndex: 0, dependencyHrid: "/combat_trigger_dependencies/all_enemies", conditionHrid: "/combat_trigger_conditions/current_hp", comparatorHrid: "/combat_trigger_comparators/greater_than_equal", originalValue: 1000 }],
            },
        });
        await new Promise((r) => setTimeout(r, 80));
        assert.ok(m3.some((x) => x.type === "error" && x.code === "native_exited"));
    } finally {
        globalThis.self = savedSelf;
        globalThis.fetch = savedFetch;
    }
});

test("Legacy strategy compatibility: bp1_grid, hybrid_v2, ils_v2, and bp0 still work", async () => {
    const specs = makeSpecs(2, [1, 501, 1001]);
    for (const strategy of ["bp0", "bp1_grid", "hybrid_v2", "ils_v2"]) {
        let clock = 0;
        const res = await runTriggerSearch({
            specs,
            centerVector: [501, 501],
            optimizerSeed: 71,
            budgetMs: 30000,
            mode: "planet",
            config: { strategy, threads: 4 },
            now: () => clock,
            overheadMs: 0,
            evaluateTasks: async (tasks) => {
                clock += Math.max(1, Math.ceil(tasks.length / 4) * 4 * tasks[0].hours * 0.25);
                return tasks.map((t) => makeOkRow(t, { score: t.vector[0] === 1001 ? 105 : 100 }));
            },
        });
        assert.ok(res.recommendation);
        assert.ok(res.search);
        if (strategy !== "bp0") {
            assert.equal(res.search.revision, strategy);
            assertAccountingIdentities(res);
        }
    }
});
