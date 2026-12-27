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

const { computeZoneHpProfile, buildAdaptiveGridValues } = await import("../src/triggerOptimizerCore.js");
const {
    buildParamSpecs,
    alignEvaluatorResults,
    calcFitnessV2,
    deriveV2SeedPools,
    DEFAULT_PLANET_CONFIG,
    DEFAULT_DUNGEON_CONFIG,
    runTriggerSearch,
} = await import("../src/triggerSearchCore.js");

test("computeZoneHpProfile & buildAdaptiveGridValues eliminate dead zones and avoid 21001 clipping", () => {
    // Low planet: smelly_planet T0 (mob HP <= 560ish)
    const lowProfile = computeZoneHpProfile({
        zone: { zoneHrid: "/actions/combat/smelly_planet", difficultyTier: 0 },
        players: [{ input: { hrid: "player1", levels: [50] } }],
    });
    assert.ok(lowProfile.maxWaveSumHp > 0 && lowProfile.maxWaveSumHp < 2000, `unexpected low maxWaveSumHp=${lowProfile.maxWaveSumHp}`);
    const lowGrid = buildAdaptiveGridValues(
        { playerHrid: "player1", dependencyHrid: "/combat_trigger_dependencies/all_enemies", originalValue: 100 },
        lowProfile
    );
    assert.equal(lowGrid[0], 1);
    assert.equal(lowGrid[lowGrid.length - 1], lowProfile.maxWaveSumHp + 1);
    assert.ok(lowGrid.includes(100));

    // infernal_abyss T4 (boss = 30700)
    const infernalProfile = computeZoneHpProfile({
        zone: { zoneHrid: "/actions/combat/infernal_abyss", difficultyTier: 4 },
        players: [{ input: { hrid: "player1", levels: [120] } }],
    });
    assert.ok(infernalProfile.maxSingleHp >= 30700, `expected boss >= 30700, got ${infernalProfile.maxSingleHp}`);
    const infernalGrid = buildAdaptiveGridValues(
        { playerHrid: "player1", dependencyHrid: "/combat_trigger_dependencies/all_enemies", originalValue: 2000 },
        infernalProfile
    );
    assert.ok(infernalGrid[infernalGrid.length - 1] > 30700);
    assert.ok(infernalGrid.includes(2000));

    // dragon_planet T0 (boss = 90000)
    const dragonProfile = computeZoneHpProfile({
        zone: { zoneHrid: "/actions/combat/dragon_planet", difficultyTier: 0 },
        players: [{ input: { hrid: "player1", levels: [130] } }],
    });
    assert.ok(dragonProfile.maxSingleHp >= 90000, `expected dragon boss >= 90000, got ${dragonProfile.maxSingleHp}`);
    const dragonGrid = buildAdaptiveGridValues(
        { playerHrid: "player1", dependencyHrid: "/combat_trigger_dependencies/all_enemies", originalValue: 3501 },
        dragonProfile
    );
    assert.ok(dragonGrid.includes(90000));
    assert.ok(dragonGrid[dragonGrid.length - 1] > 90000);

    // constellation_temple T0 (orion = 290000)
    const d5Profile = computeZoneHpProfile({
        zone: { zoneHrid: "/actions/combat/constellation_temple", difficultyTier: 0 },
        players: [{ input: { hrid: "player1", levels: [140] } }],
    });
    assert.ok(d5Profile.maxSingleHp >= 290000, `expected orion >= 290000, got ${d5Profile.maxSingleHp}`);
    assert.ok(d5Profile.waveLandmarks.includes(80000));
    assert.ok(d5Profile.waveLandmarks.includes(290000));
    const specs = buildParamSpecs(
        [{ id: "p1|a|0", playerHrid: "player1", dependencyHrid: "/combat_trigger_dependencies/all_enemies", originalValue: 2001 }],
        { zone: { zoneHrid: "/actions/combat/constellation_temple", difficultyTier: 0 }, players: [{ input: { hrid: "player1", levels: [140] } }] }
    );
    assert.ok(specs[0].adaptive);
    assert.ok(specs[0].values.includes(2001));
    assert.ok(specs[0].values.includes(290000));
});

test("calcFitnessV2 uses unbiased continuous dungeon finish time when wipe-free and falls back on wipes", () => {
    const clean = calcFitnessV2(
        [{ status: "ok", hours: 30, encounters: 500, completed: 39, failed: 0, wipes: 0, lastDungeonFinishTimeNs: 29.25 * 3600e9 }],
        { mode: "dungeon", hours: 30 }
    );
    assert.ok(Math.abs(clean.score - 39 / 29.25) < 1e-9);
    assert.ok(Math.abs(clean.avgCompletionMinutes - 45.0) < 1e-9);

    const wiped = calcFitnessV2(
        [{ status: "ok", hours: 30, encounters: 500, completed: 39, failed: 1, wipes: 1, lastDungeonFinishTimeNs: 25 * 3600e9 }],
        { mode: "dungeon", hours: 30 }
    );
    assert.ok(Math.abs(wiped.score - 39 / 30) < 1e-9, "Must fall back to full simHours on wipe/failure");
});

test("deriveV2SeedPools keeps all 7 phase seed pools strictly disjoint", () => {
    const pools = deriveV2SeedPools(2026);
    const all = [...pools.pilot, ...pools.phase1, ...pools.screen, ...pools.refine, ...pools.rescore, ...pools.tournament, ...pools.safeguard];
    assert.equal(new Set(all).size, all.length, "All seed pools must be strictly disjoint");
});

test("alignEvaluatorResults reorders by id+seed and rejects missing/duplicate entries", () => {
    const tasks = [
        { candidateId: "c0", seed: 10 },
        { candidateId: "c1", seed: 20 },
    ];
    const aligned = alignEvaluatorResults(tasks, [
        { candidateId: "c1", seed: 20, status: "ok" },
        { candidateId: "c0", seed: 10, status: "ok" },
    ]);
    assert.equal(aligned[0].candidateId, "c0");
    assert.equal(aligned[1].candidateId, "c1");
    assert.throws(() => alignEvaluatorResults(tasks, [{ candidateId: "c0", seed: 10 }, { candidateId: "c0", seed: 10 }]), /Duplicate/);
    assert.throws(() => alignEvaluatorResults(tasks, [{ candidateId: "c0", seed: 10 }, { candidateId: "c9", seed: 99 }]), /Missing/);
});

test("DEFAULT configs use hybrid_v3 and runTriggerSearch emits pooled tournament, disjoint safeguard, and probableGain", async () => {
    assert.equal(DEFAULT_PLANET_CONFIG.strategy, "hybrid_v3");
    assert.equal(DEFAULT_DUNGEON_CONFIG.strategy, "hybrid_v3");
    assert.equal(DEFAULT_PLANET_CONFIG.strategyLabel, "v41f_hybrid_v3_planet");
    assert.equal(DEFAULT_DUNGEON_CONFIG.strategyLabel, "v41f_hybrid_v3_dungeon");

    const coords = [
        { id: "p1|a|0", playerHrid: "p1", abilityHrid: "/abilities/a", dependencyHrid: "/combat_trigger_dependencies/all_enemies", originalValue: 2000 },
        { id: "p1|b|0", playerHrid: "p1", abilityHrid: "/abilities/b", dependencyHrid: "/combat_trigger_dependencies/all_enemies", originalValue: 2000 },
        { id: "p1|c|0", playerHrid: "p1", abilityHrid: "/abilities/c", dependencyHrid: "/combat_trigger_dependencies/all_enemies", originalValue: 2000 },
    ];
    const req = {
        zone: { zoneHrid: "/actions/combat/dragon_planet", difficultyTier: 0 },
        players: [{ input: { hrid: "p1", levels: [130] } }],
    };
    const specs = buildParamSpecs(coords, req);
    let clock = 0;
    const evaluateTasks = async (tasks) => {
        clock += Math.max(0.5, tasks.length * 0.15);
        return tasks.map((t) => {
            // Tiny positive true effect (+0.02 EPH) buried under symmetric noise so meanDiff > 0 && lcb <= 0
            const dist = Math.abs(t.vector[0] - 4000) / 10000;
            const noise = ((Math.imul(t.seed >>> 0, 2654435761) >>> 0) / 4294967296 - 0.5) * 6.0;
            const isBase = t.vector[0] === 2000 && t.vector[1] === 2000 && t.vector[2] === 2000;
            const signFlip = isBase ? -1 : 1;
            const eph = 100 + (0.04 - Math.min(0.03, dist * 0.01)) + signFlip * 0.01 + noise * (isBase ? 0.5 : 1.0);
            return {
                candidateId: t.candidateId,
                seed: t.seed,
                status: "ok",
                isError: false,
                hours: t.hours,
                simulatedTimeNs: t.hours * 3600e9,
                encounters: Math.round(eph * t.hours),
                eph,
                teamDps: 500,
                expPerHourTotal: 1000,
                deaths: 0,
                totalDeaths: 0,
                wipes: 0,
            };
        });
    };

    const res = await runTriggerSearch({
        specs,
        centerVector: [2000, 2000, 2000],
        optimizerSeed: 42,
        budgetMs: 60000,
        mode: "planet",
        config: { threads: 12, coordinates: coords },
        evaluateTasks,
        now: () => clock,
        overheadMs: 0,
        displayReplayMs: 0,
    });

    assert.equal(res.strategyLabel, "v41f_hybrid_v3_planet");
    assert.ok(res.review.seeds.length <= 16 && res.review.seeds.length >= 12);
    assert.ok(res.safeguard.seeds.length >= 12);
    const overlap = res.safeguard.seeds.filter((s) => res.review.seeds.includes(s) || res.trainSeeds.includes(s));
    assert.equal(overlap.length, 0, "safeguard seeds must be strictly disjoint from train and review seeds");
    assert.ok(res.recommendation.isOriginal || res.recommendation.lcb > 0);
    if (res.recommendation.isOriginal && res.safeguard.stats.meanDiff > 0) {
        assert.ok(res.recommendation.probableGain, "probableGain must be emitted when meanDiff > 0 and lcb <= 0");
        assert.equal(res.recommendation.probableGain.meanDiff, res.safeguard.stats.meanDiff);
    }
});

async function runPanel({threads = 12, dim = 3, rate = 1, overheadMs = 0, fault, mode = "planet", budgetMs = 60000} = {}) {
    const specs = Array.from({length: dim}, (_, i) => ({id: String(i), values: [1, 501, 1001, 2001, 5001]}));
    let clock = 0, phase, badSeed, calls = 0, sent = 0;
    const centerVector = specs.map(() => 1001);
    const result = await runTriggerSearch({
        specs, centerVector, mode, budgetMs, optimizerSeed: 42, config: {threads},
        now: () => clock, overheadMs, onProgress: p => { phase = p.phase; },
        evaluateTasks: async tasks => {
            const keys = tasks.map(t => JSON.stringify([t.vector, t.seed, t.hours]));
            assert.equal(new Set(keys).size, keys.length);
            sent += tasks.length;
            clock += Math.ceil(tasks.length / threads) * threads * tasks[0].hours * rate;
            const guard = phase === "safeguard";
            if (guard) {
                calls++;
                badSeed ??= tasks[0].seed;
                if (fault === "missing") return [];
            }
            return tasks.map((t, i) => {
                const base = t.vector.every(x => x === 1001);
                const score = guard && fault === "shift" ? 100 + (i % (tasks.length / 2)) : base ? 100 : 102;
                const row = {candidateId: t.candidateId, seed: t.seed, hours: t.hours, status: "ok",
                    encounters: score * t.hours, completed: score * t.hours, wipes: 0, failed: 0,
                    lastDungeonFinishTimeNs: t.hours * 3600e9 * (base ? 0.6 : 0.9)};
                if (guard && !base && t.seed === badSeed) {
                    if (fault === "shift" || (fault === "retry" && calls === 1)) row.status = "error";
                    if (fault === "short") row.hours /= 2;
                    if (fault === "wipe") row.wipes = 1;
                }
                return row;
            }).reverse();
        },
    });
    return {result, calls, sent, clock};
}

test("v3.1 fails closed on shifted, short and missing safeguard rows", async () => {
    for (const fault of ["shift", "short", "missing"]) {
        const {result} = await runPanel({fault});
        assert.equal(result.search.budgetStopReason, "invalid_safeguard");
        assert.equal(result.recommendation.isOriginal, true);
        assert.equal(result.recommendation.stats, null);
        if (fault !== "missing") assert.equal(result.search.retries, 1);
    }
});

test("v3.1 retries only the failed seed and restores complete pairs after reordering", async () => {
    const {result, calls, sent} = await runPanel({fault:"retry"});
    assert.equal(calls, 2);
    assert.equal(result.search.retries, 1);
    assert.equal(result.search.evaluations, sent);
    assert.equal(result.safeguard.stats.n, result.safeguard.seeds.length);
    assert.ok(result.safeguard.diff.every(x => x === 2));
    assert.equal(result.recommendation.isOriginal, false);
});

test("v3.1 dungeon ranking and paired decision use fixed duration including unfinished waves", async () => {
    const {result} = await runPanel({mode:"dungeon"});
    assert.equal(result.baseline.fitness.score, 100);
    assert.equal(result.challenger.reviewScore, 102);
    assert.equal(result.recommendation.meanDiff, 2);
    assert.equal(result.recommendation.isOriginal, false);
    const wiped = await runPanel({mode:"dungeon", fault:"wipe"});
    assert.equal(wiped.result.recommendation.isOriginal, true);
});

test("v3.1 deduplicates tasks and reports worker count, work and time", async () => {
    for (const threads of [1,2,3,4,12,16]) {
        const {result, sent, clock} = await runPanel({threads, dim:1});
        assert.equal(result.config.threads, threads);
        assert.ok(result.search.duplicateTasks > 0);
        assert.ok(result.search.duplicateHours > 0);
        assert.equal(result.search.validEvaluations, sent);
        assert.ok(result.search.uniqueEvaluatedVectors <= 5);
        assert.equal(Object.values(result.budget.stageMs).reduce((a,b)=>a+b,0), clock);
        assert.ok(result.safeguard.stats.n >= 4);
    }
});

test("v3.1 bounds simulation work at low throughput and skips unaffordable validation", async () => {
    for (const rate of [1,5,10,15,50]) {
        const {result, clock} = await runPanel({dim:18, rate});
        assert.ok(clock <= 60000);
        if (!result.safeguard) assert.equal(result.recommendation.isOriginal, true);
    }
    const {result, sent} = await runPanel({budgetMs:1, overheadMs:1});
    assert.equal(sent, 0);
    assert.equal(result.recommendation.isOriginal, true);
    assert.equal(result.search.truncatedByBudget, true);
});

test("v3.1 returns V0 when an in-flight pilot stalls", async () => {
    const result = await runTriggerSearch({specs:[{values:[1,2]}],centerVector:[1], budgetMs:30,
        evaluateTasks: () => new Promise(()=>{})});
    assert.equal(result.recommendation.isOriginal, true);
    assert.equal(result.search.budgetStopReason, "budget_exhausted");
});
