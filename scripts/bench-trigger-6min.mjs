import fs from "node:fs";
import path from "node:path";
import moduleApi from "node:module";
import { execSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { performance } from "node:perf_hooks";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { NativeBridge } = require("./native-bridge.cjs");

moduleApi.registerHooks({
    load(url, ctx, next) {
        if (url.endsWith(".json") && !ctx.importAttributes?.type) {
            return {
                format: "json",
                shortCircuit: true,
                source: fs.readFileSync(fileURLToPath(url), "utf8"),
            };
        }
        return next(url, ctx);
    },
});

const { normalizeSimulationRequest } = await import("../src/rustSimulationInput.js");
const { enumerateHpTriggerCoordinates } = await import("../src/triggerOptimizerCore.js");
const {
    buildParamSpecs,
    alignEvaluatorResults,
    normalizeNativeEvalEntry,
    runTriggerSearch,
    createEvaluationCache,
    calcFitnessV2,
    tCriticalOneSided05,
    mean,
    sampleSd,
} = await import("../src/triggerSearchCore.js");

const args = process.argv.slice(2);
const stage = args.includes("--stage") ? args[args.indexOf("--stage") + 1] : "5a";
const armsArg = args.includes("--arms") ? args[args.indexOf("--arms") + 1].split(",") : null;
const budgetMs = Number(args.includes("--budget-ms") ? args[args.indexOf("--budget-ms") + 1] : stage === "5b" ? 360000 : 60000);
const scenarioFilter = args.includes("--scenarios") ? args[args.indexOf("--scenarios") + 1].split(",") : null;
const optSeed = Number(args.includes("--seed") ? args[args.indexOf("--seed") + 1] : 2026);
const holdoutCount = stage === "5b" ? 32 : 24;
const holdoutStart = 9100001;
const oracleStart = 9500001;

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const outPath = path.join(ROOT, "scripts", "fixtures", `trigger_v2_benchmark_${stage}.json`);

// Load real fixtures
const fix3p = JSON.parse(execSync("git show feat/v41f-round2:scripts/fixtures/task8_realistic_3p.json", { encoding: "utf8" }));
const d5Raw = JSON.parse(fs.readFileSync("C:\\Users\\shiyue\\Desktop\\水水自 盾.txt", "utf8"));
const d5Players4 = ["1", "2", "3", "4"].map((k) => {
    const p = JSON.parse(d5Raw[k]);
    p.hrid = "player" + k;
    return p;
});
const d5Players3 = ["1", "2", "3"].map((k) => {
    const p = JSON.parse(d5Raw[k]);
    p.hrid = "player" + k;
    return p;
});

const SCENARIOS = [
    {
        name: "dragon_planet_t0_3p",
        label: "Dragon Planet T0 (3p geared live, clipping stress test)",
        mode: "planet",
        holdoutHours: 45,
        request: normalizeSimulationRequest({
            players: d5Players3,
            zone: { zoneHrid: "/actions/combat/dragon_planet", difficultyTier: 0 },
            labyrinth: null,
            extra: { testServer: false },
            simulationTimeLimit: 45 * 3600e9,
        }, 42),
    },
    {
        name: "infernal_abyss_t4_3p",
        label: "Infernal Abyss T4 (3p live, high-noise round2 continuity)",
        mode: "planet",
        holdoutHours: 45,
        request: normalizeSimulationRequest({
            players: fix3p.players,
            zone: fix3p.zone || { zoneHrid: "/actions/combat/infernal_abyss", difficultyTier: 4 },
            labyrinth: null,
            extra: { testServer: false },
            simulationTimeLimit: 45 * 3600e9,
        }, 42),
    },
    {
        name: "constellation_temple_t0_4p",
        label: "Constellation Temple T0 (4p 水水自 盾.txt live)",
        mode: "dungeon",
        holdoutHours: stage === "5b" ? 120 : 60,
        request: normalizeSimulationRequest({
            players: d5Players4,
            zone: { zoneHrid: "/actions/combat/constellation_temple", difficultyTier: 0 },
            labyrinth: null,
            extra: { testServer: false },
            simulationTimeLimit: 45 * 3600e9,
        }, 42),
    },
].filter((s) => !scenarioFilter || scenarioFilter.includes(s.name));

function buildTargets(coords) {
    return coords.map((c) => ({
        playerHrid: c.playerHrid,
        abilityHrid: c.abilityHrid,
        slots: c.slots,
        triggerIndex: c.triggerIndex,
        dependencyHrid: c.dependencyHrid,
        conditionHrid: c.conditionHrid,
        comparatorHrid: c.comparatorHrid,
        originalValue: c.originalValue,
    }));
}

function pairStats(aScores, bScores) {
    const n = Math.min(aScores.length, bScores.length);
    const diffs = [];
    for (let i = 0; i < n; i++) diffs.push(aScores[i] - bScores[i]);
    const m = mean(diffs);
    const sd = n > 1 ? sampleSd(diffs) : 0;
    const se = n > 1 ? sd / Math.sqrt(n) : 0;
    const t = tCriticalOneSided05(n - 1);
    return { n, mean: m, sd, se, ci95Low: m - t * se, ci95High: m + t * se };
}

function fmt(v, d = 3) {
    return v === null || v === undefined || !Number.isFinite(Number(v)) ? "--" : Number(v).toFixed(d);
}

async function runOraclePolish(bridge, sid, scenario, coords, specs, candidatePool) {
    // Score all distinct candidates from all arms on disjoint oracle seeds, then run fine polish around the winner
    const isDungeon = scenario.mode === "dungeon";
    const oracleSeeds = Array.from({ length: 8 }, (_, i) => oracleStart + i * 2);
    const hours = isDungeon ? 60 : 45;
    const unique = [];
    const seen = new Set();
    for (const vec of candidatePool) {
        if (!Array.isArray(vec)) continue;
        const rounded = vec.map((v) => Math.round(Number(v)));
        const k = rounded.join(",");
        if (!seen.has(k)) {
            seen.add(k);
            unique.push(rounded);
        }
    }
    const evalSet = async (vecs, seeds, h) => {
        const tasks = [];
        for (let i = 0; i < vecs.length; i++) {
            for (let s = 0; s < seeds.length; s++) {
                tasks.push({ candidateId: `o${i}s${s}`, seed: seeds[s], hours: h, thresholds: vecs[i], statisticsMode: "lite" });
            }
        }
        const reply = await bridge.rpc("evaluateBatch", { sessionId: sid, statisticsMode: "lite", tasks });
        const aligned = alignEvaluatorResults(tasks, reply.result.results).map(normalizeNativeEvalEntry);
        const out = [];
        for (let i = 0; i < vecs.length; i++) {
            const slice = aligned.slice(i * seeds.length, (i + 1) * seeds.length);
            const fit = calcFitnessV2(slice, { mode: scenario.mode, hours: h, continuousDungeon: true });
            out.push({ vector: vecs[i], fit });
        }
        return out;
    };

    const scored = await evalSet(unique, oracleSeeds, hours);
    scored.sort((a, b) => b.fit.score - a.fit.score);
    let best = scored[0];

    // 1D fine neighbor polish around pooled winner on oracle seeds
    const polishVecs = [];
    for (let d = 0; d < coords.length; d++) {
        const vals = specs[d].values;
        let idx = vals.indexOf(best.vector[d]);
        if (idx < 0) {
            idx = 0;
            let bd = Infinity;
            for (let i = 0; i < vals.length; i++) if (Math.abs(vals[i] - best.vector[d]) < bd) { bd = Math.abs(vals[i] - best.vector[d]); idx = i; }
        }
        for (const delta of isDungeon ? [-1, 1] : [-2, -1, 1, 2]) {
            const ni = Math.max(0, Math.min(vals.length - 1, idx + delta));
            if (vals[ni] === best.vector[d]) continue;
            const nv = best.vector.slice();
            nv[d] = vals[ni];
            const k = nv.join(",");
            if (!seen.has(k)) {
                seen.add(k);
                polishVecs.push(nv);
            }
        }
    }
    if (polishVecs.length > 0) {
        const polScored = await evalSet(polishVecs, oracleSeeds, hours);
        const improved = polScored.filter((x) => x.fit.score > best.fit.score).sort((a, b) => b.fit.score - a.fit.score);
        if (improved.length > 0) {
            // Check single best and combined greedy polish
            const combo = best.vector.slice();
            for (const item of improved.slice(0, 4)) {
                for (let d = 0; d < coords.length; d++) if (item.vector[d] !== best.vector[d]) combo[d] = item.vector[d];
            }
            const finals = await evalSet([best.vector, improved[0].vector, combo], Array.from({ length: 8 }, (_, i) => oracleStart + 1000 + i * 2), hours);
            finals.sort((a, b) => b.fit.score - a.fit.score);
            if (finals[0].fit.score > best.fit.score) best = finals[0];
        }
    }
    return best.vector;
}

const bridge = new NativeBridge({ root: ROOT });
console.log(`=== Trigger v2 Benchmark Stage=${stage} budget=${budgetMs}ms threads=${bridge.threads} holdout=${holdoutCount} ===`);
const report = {
    generatedAt: new Date().toISOString(),
    stage,
    budgetMs,
    threads: bridge.threads,
    holdoutCount,
    optimizerSeed: optSeed,
    scenarios: [],
};

try {
    for (const sc of SCENARIOS) {
        const coords = enumerateHpTriggerCoordinates(sc.request).coordinates;
        const centerVector = coords.map((c) => Math.round(c.originalValue));
        const adaptiveSpecs = buildParamSpecs(coords, sc.request);
        const legacySpecs = buildParamSpecs(coords, null);
        const targets = buildTargets(coords);
        const opened = await bridge.rpc("open", { request: sc.request, targets });
        const sid = opened.result.sessionId;

        const defaultArms = stage === "5a_v3"
            ? ["bp0", "hybrid_v3"]
            : stage === "5b"
            ? ["bp0", "hybrid_v3"]
            : sc.mode === "dungeon"
            ? ["bp0", "hybrid_v2", "ils_v2"]
            : ["bp0", "bp1_grid", "hybrid_v2", "ils_v2"];
        const arms = armsArg ? armsArg : defaultArms;

        console.log(`\n--- ${sc.label} (dims=${coords.length}, arms=${arms.join(",")}) ---`);
        const armResults = [];
        const pool = [centerVector];

        for (const arm of arms) {
            const cache = createEvaluationCache();
            const isLegacy = arm === "bp0";
            const specs = isLegacy ? legacySpecs : adaptiveSpecs;
            const evaluateTasks = async (tasks, opts = {}) => {
                const batchTasks = tasks.map((t, i) => ({
                    candidateId: t.candidateId || `t${i}`,
                    seed: Number(t.seed) >>> 0,
                    hours: Number(t.hours),
                    thresholds: t.vector.map((v) => Math.round(Number(v))),
                    statisticsMode: opts.statisticsMode === "full" ? "full" : "lite",
                }));
                const reply = await bridge.rpc("evaluateBatch", {
                    sessionId: sid,
                    statisticsMode: opts.statisticsMode === "full" ? "full" : "lite",
                    tasks: batchTasks,
                });
                return alignEvaluatorResults(batchTasks, reply.result.results).map(normalizeNativeEvalEntry);
            };
            const t0 = performance.now();
            const res = await runTriggerSearch({
                specs,
                centerVector,
                optimizerSeed: optSeed,
                budgetMs,
                mode: sc.mode,
                config: {
                    strategy: arm,
                    threads: bridge.threads,
                    coordinates: coords,
                },
                evaluateTasks,
                cache,
                cacheKeyBase: { server: "live", scenario: sc.name, arm },
                displayReplayMs: 0,
            });
            const wallMs = performance.now() - t0;
            const incVec = res.challenger?.vector || res.searchBest?.vector || res.recommendation?.vector || centerVector;
            const recVec = res.recommendation?.vector || centerVector;
            pool.push(incVec, recVec);
            if (res.searchBest?.vector) pool.push(res.searchBest.vector);

            console.log(
                `  [${arm}] wall=${(wallMs / 1000).toFixed(1)}s idle=${((res.budget?.idleMs ?? 0) / 1000).toFixed(1)}s evals=${res.search.evaluations} simH=${res.search.simHours.toFixed(0)} gens=${res.search.completedGenerations} adopted=${!res.recommendation.isOriginal} reason="${res.recommendation.reason}"`
            );
            armResults.push({
                arm,
                wallMs,
                idleMs: res.budget?.idleMs ?? null,
                evaluations: res.search.evaluations,
                simHours: res.search.simHours,
                cacheHits: res.search.cacheHits,
                completedGenerations: res.search.completedGenerations,
                adopted: !res.recommendation.isOriginal,
                reason: res.recommendation.reason,
                probableGain: res.recommendation.probableGain || null,
                incumbentVector: incVec,
                recommendedVector: recVec,
                logsTail: res.logs.slice(-6),
            });
        }

        // Build near-global oracle reference on disjoint oracle seeds
        const oracleVec = await runOraclePolish(bridge, sid, sc, coords, adaptiveSpecs, pool);

        // Strictly disjoint holdout evaluation (v0, oracleRef, each arm's incumbent & recommended)
        const holdSeeds = Array.from({ length: holdoutCount }, (_, i) => holdoutStart + i * 2);
        const holdVecMap = new Map();
        const addHold = (tag, vec) => {
            const k = vec.map((v) => Math.round(Number(v))).join(",");
            if (!holdVecMap.has(k)) holdVecMap.set(k, { vec: vec.map((v) => Math.round(Number(v))), tags: [] });
            holdVecMap.get(k).tags.push(tag);
        };
        addHold("v0", centerVector);
        addHold("oracle", oracleVec);
        for (const ar of armResults) {
            addHold(`${ar.arm}:inc`, ar.incumbentVector);
            addHold(`${ar.arm}:rec`, ar.recommendedVector);
        }
        const uniqueHold = Array.from(holdVecMap.values());
        const holdTasks = [];
        for (let i = 0; i < uniqueHold.length; i++) {
            for (let s = 0; s < holdSeeds.length; s++) {
                holdTasks.push({
                    candidateId: `h${i}s${s}`,
                    seed: holdSeeds[s],
                    hours: sc.holdoutHours,
                    thresholds: uniqueHold[i].vec,
                    statisticsMode: "lite",
                });
            }
        }
        const holdReply = await bridge.rpc("evaluateBatch", { sessionId: sid, statisticsMode: "lite", tasks: holdTasks });
        const holdAligned = alignEvaluatorResults(holdTasks, holdReply.result.results).map(normalizeNativeEvalEntry);

        const scoresByTag = {};
        const fitByTag = {};
        for (let i = 0; i < uniqueHold.length; i++) {
            const slice = holdAligned.slice(i * holdSeeds.length, (i + 1) * holdSeeds.length);
            const fit = calcFitnessV2(slice, { mode: sc.mode, hours: sc.holdoutHours, continuousDungeon: false });
            for (const tag of uniqueHold[i].tags) {
                scoresByTag[tag] = fit.perSeedScores;
                fitByTag[tag] = fit;
            }
        }

        const v0Fit = fitByTag.v0;
        const oracleFit = fitByTag.oracle;
        const v0Scores = scoresByTag.v0;
        const oracleScores = scoresByTag.oracle;
        const unit = sc.mode === "dungeon" ? "clr/h" : "EPH";
        console.log(`  HOLDOUT (${holdoutCount}x${sc.holdoutHours}h): v0=${fmt(v0Fit.score, 4)} ${unit}${sc.mode === "dungeon" ? ` (${fmt(v0Fit.avgCompletionMinutes, 2)}m, wipes=${v0Fit.totalWipes})` : ""} | oracle=${fmt(oracleFit.score, 4)} ${unit}${sc.mode === "dungeon" ? ` (${fmt(oracleFit.avgCompletionMinutes, 2)}m, wipes=${oracleFit.totalWipes})` : ""} | oracle-v0=${fmt(oracleFit.score - v0Fit.score, 4)}`);

        const armHoldout = [];
        for (const ar of armResults) {
            const incFit = fitByTag[`${ar.arm}:inc`];
            const recFit = fitByTag[`${ar.arm}:rec`];
            const incVsV0 = pairStats(scoresByTag[`${ar.arm}:inc`], v0Scores);
            const recVsV0 = pairStats(scoresByTag[`${ar.arm}:rec`], v0Scores);
            const gapOracle = pairStats(oracleScores, scoresByTag[`${ar.arm}:inc`]);
            console.log(
                `    ${ar.arm.padEnd(10)} | inc=${fmt(incFit.score, 4)} (vs v0: ${incVsV0.mean >= 0 ? "+" : ""}${fmt(incVsV0.mean, 4)}, gapToOracle=${fmt(gapOracle.mean, 4)} [${fmt(gapOracle.ci95Low, 3)}, ${fmt(gapOracle.ci95High, 3)}])${sc.mode === "dungeon" ? ` ${fmt(incFit.avgCompletionMinutes, 2)}m w=${incFit.totalWipes}` : ""} | rec=${fmt(recFit.score, 4)} (adopted=${ar.adopted})`
            );
            armHoldout.push({
                ...ar,
                holdoutInc: { score: incFit.score, avgMin: incFit.avgCompletionMinutes, wipes: incFit.totalWipes, vsV0: incVsV0, gapToOracle: gapOracle },
                holdoutRec: { score: recFit.score, avgMin: recFit.avgCompletionMinutes, wipes: recFit.totalWipes, vsV0: recVsV0 },
            });
        }

        report.scenarios.push({
            name: sc.name,
            label: sc.label,
            mode: sc.mode,
            dims: coords.length,
            holdoutHours: sc.holdoutHours,
            v0: { score: v0Fit.score, avgMin: v0Fit.avgCompletionMinutes, wipes: v0Fit.totalWipes },
            oracle: { score: oracleFit.score, avgMin: oracleFit.avgCompletionMinutes, wipes: oracleFit.totalWipes, vector: oracleVec },
            arms: armHoldout,
        });

        await bridge.rpc("close", { sessionId: sid });
    }
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, JSON.stringify(report, null, 2));
    console.log(`\nSaved benchmark report -> ${outPath}`);
} finally {
    bridge.stop();
}
