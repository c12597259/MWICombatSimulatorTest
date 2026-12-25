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
                encounters: 1000,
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
