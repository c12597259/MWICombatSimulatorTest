// V4.1F Stage 42 trigger search core (pure JS, no DOM / Worker / engine access).
// Extracted from stage42-crn-racing-ablation B_P0 + arbitration.mjs for the
// product popup. The native service only evaluates; all search decisions happen here.
import { computeZoneHpProfile, buildAdaptiveGridValues, HP_GRID_VALUES } from "./triggerOptimizerCore.js";
import {
    runTriggerSearchV2,
    alignEvaluatorResults,
    calcFitnessV2,
    deriveV2SeedPools,
    tCriticalOneSided05,
    InvalidEvaluationError,
} from "./triggerSearchV2.js";

export { alignEvaluatorResults, calcFitnessV2, deriveV2SeedPools, tCriticalOneSided05, InvalidEvaluationError };

export const OPTIMIZER_CORE_VERSION = "v41f-stage42-bp0-1";
export const INVALID_SCORE = -1e9;
export const HP_SPEC_MIN = 1;
export const HP_SPEC_MAX = 21001;
export const HP_SPEC_STEP = 500;
export const SAFEGUARD_T95_DF7 = 1.894579;
export const REVIEW_SEED_COUNT = 2;
export const SAFEGUARD_SEED_COUNT = 8;
export const ONE_HOUR_NS = 3600e9;

export const DEFAULT_TRAIN_SEEDS = Object.freeze([42, 1007]);

export const DEFAULT_PLANET_CONFIG = Object.freeze({
    mode: "planet",
    strategy: "hybrid_v3",
    strategyLabel: "v41f_hybrid_v3_planet",
    popSize: 32,
    pbestFraction: 0.2,
    fMin: 0.5,
    fMax: 0.8,
    crMin: 0.8,
    crMax: 0.9,
    racingEnabled: true,
    screenHours: 15,
    finalHours: 45,
    promoteRatio: 0.5,
    dropThreshold: 2.2,
    agingPerGen: 0.02,
    rescoreEveryGens: 6,
    rescoreTopK: 7,
    rankingOnlyPromotion: false,
    deathThreshold: 0.1,
    deathPenaltyWeight: 3.0,
    reviewCandidatesCap: 3,
    reviewSeedCount: REVIEW_SEED_COUNT,
    reviewHours: 45,
    safeguardSeedCount: SAFEGUARD_SEED_COUNT,
    safeguardHours: 45,
    safeguardExtendHours: Object.freeze([]),
    safeguardT95: SAFEGUARD_T95_DF7,
    budgetRatios: Object.freeze({ search: 0.65, review: 0.15, safeguard: 0.2 }),
    overheadRatio: 0.03,
    maxGenerations: 999,
    trainSeeds: DEFAULT_TRAIN_SEEDS,
});

export const DEFAULT_DUNGEON_CONFIG = Object.freeze({
    mode: "dungeon",
    strategy: "hybrid_v3",
    strategyLabel: "v41f_hybrid_v3_dungeon",
    popSize: 32,
    pbestFraction: 0.2,
    fMin: 0.5,
    fMax: 0.8,
    crMin: 0.8,
    crMax: 0.9,
    racingEnabled: true,
    screenHours: 15,
    finalHours: 45,
    promoteRatio: 0.5,
    // Dungeon v0: ranking-only promotion, no planet drop threshold, no aging deduction.
    dropThreshold: null,
    agingPerGen: 0,
    rescoreEveryGens: 6,
    rescoreTopK: 7,
    rankingOnlyPromotion: true,
    deathThreshold: null,
    deathPenaltyWeight: 0,
    reviewCandidatesCap: 3,
    reviewSeedCount: REVIEW_SEED_COUNT,
    reviewHours: 45,
    safeguardSeedCount: SAFEGUARD_SEED_COUNT,
    safeguardHours: 120,
    safeguardExtendHours: Object.freeze([240]),
    safeguardT95: SAFEGUARD_T95_DF7,
    budgetRatios: Object.freeze({ search: 0.65, review: 0.15, safeguard: 0.2 }),
    overheadRatio: 0.03,
    maxGenerations: 999,
    trainSeeds: DEFAULT_TRAIN_SEEDS,
});

export class SearchCancelledError extends Error {
    constructor(reason = "cancelled") {
        super(String(reason));
        this.name = "SearchCancelledError";
        this.code = "cancelled";
    }
}

export class Mulberry32 {
    constructor(seed = 123456789) {
        this.seed = seed >>> 0;
    }

    next() {
        let t = (this.seed += 0x6d2b79f5);
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    }
}

export function buildParamSpecs(coordinates, request = null) {
    const hpProfile = request ? computeZoneHpProfile(request) : null;
    return (coordinates || []).map((coord) => {
        const orig = Number(coord.originalValue);
        if (!hpProfile) {
            const values = HP_GRID_VALUES.slice();
            const originalIndex = values.indexOf(Math.round(orig));
            return {
                id: coord.id,
                playerHrid: coord.playerHrid || "",
                abilityHrid: coord.abilityHrid || "",
                min: HP_SPEC_MIN,
                max: HP_SPEC_MAX,
                step: HP_SPEC_STEP,
                values,
                originalValue: orig,
                originalIndex: originalIndex >= 0 ? originalIndex : 0,
                dependencyMaxHp: null,
            };
        }
        const values = buildAdaptiveGridValues(coord, hpProfile);
        const originalIndex = values.indexOf(Math.round(orig));
        const dep = coord?.dependencyHrid || "";
        const dependencyMaxHp =
            dep === "/combat_trigger_dependencies/all_enemies"
                ? hpProfile.maxWaveSumHp
                : dep === "/combat_trigger_dependencies/targeted_enemy"
                ? hpProfile.maxSingleHp
                : dep === "/combat_trigger_dependencies/self"
                ? hpProfile.playerMaxHpByHrid?.[coord?.playerHrid] || hpProfile.maxPlayerHp
                : hpProfile.maxPlayerHp;
        return {
            id: coord.id,
            playerHrid: coord.playerHrid || "",
            abilityHrid: coord.abilityHrid || "",
            min: values[0],
            max: values[values.length - 1],
            step: 0,
            values,
            originalValue: orig,
            originalIndex: originalIndex >= 0 ? originalIndex : 0,
            dependencyMaxHp: dependencyMaxHp || null,
            adaptive: true,
        };
    });
}

export function clampAndSnap(spec, value) {
    if (Array.isArray(spec.values) && spec.values.length > 0 && spec.adaptive) {
        let best = spec.values[0];
        let bestDist = Math.abs(best - value);
        for (let i = 1; i < spec.values.length; i++) {
            const d = Math.abs(spec.values[i] - value);
            if (d < bestDist) {
                bestDist = d;
                best = spec.values[i];
            }
        }
        return best;
    }
    const step = spec.step || 1;
    const stepped = Math.round((value - spec.min) / step) * step + spec.min;
    return Math.max(spec.min, Math.min(spec.max, stepped));
}

export function vectorKey(vector) {
    return (vector || []).map((v) => Number(v)).join(",");
}

export function initializePopulation({ specs, center, popSize, rng }) {
    const pop = [center.slice()];
    for (let i = 1; i < popSize; i++) {
        const cand = center.slice();
        for (let d = 0; d < specs.length; d++) {
            const spec = specs[d];
            const span = spec.max - spec.min;
            if (rng.next() < 0.5) {
                const jitter = (rng.next() - 0.5) * (span > 0 ? span * 0.4 : 10);
                cand[d] = clampAndSnap(spec, center[d] + jitter);
            } else {
                cand[d] = clampAndSnap(spec, spec.min + rng.next() * span);
            }
        }
        pop.push(cand);
    }
    return pop;
}

export function agingAdjustedValue(fitness, age, agingPerGen) {
    return fitness - agingPerGen * age;
}

export function computePbestSelection({
    popSize,
    fitness,
    fitnessAge,
    agingPerGen,
    optimizerSeed,
    gen,
    makePrng = (s) => new Mulberry32(s),
}) {
    const pbestK = Math.min(popSize, Math.max(2, Math.ceil(0.2 * popSize)));
    const sortedSlots = Array.from({ length: popSize }, (_, idx) => idx);
    sortedSlots.sort((a, b) => {
        const fa = fitness[a] - agingPerGen * fitnessAge[a];
        const fb = fitness[b] - agingPerGen * fitnessAge[b];
        const faFin = Number.isFinite(fa);
        const fbFin = Number.isFinite(fb);
        if (faFin && !fbFin) return -1;
        if (!faFin && fbFin) return 1;
        if (!faFin && !fbFin) return a - b;
        if (fb !== fa) return fb - fa;
        return a - b;
    });
    const topSlots = sortedSlots.slice(0, pbestK);
    const pbestSeed = ((optimizerSeed >>> 0) ^ 0x50424553 ^ Math.imul(gen, 0x9e3779b9)) >>> 0;
    const pbestRng = makePrng(pbestSeed);
    const guideIdx = new Array(popSize);
    for (let slot = 0; slot < popSize; slot++) {
        guideIdx[slot] = topSlots[Math.floor(pbestRng.next() * pbestK)];
    }
    return { k: pbestK, seed: pbestSeed, topSlots, guideIdx };
}

export function proposeGeneration({
    pop,
    fitness,
    fitnessAge,
    specs,
    rng,
    gen,
    optimizerSeed,
    policy = "pbest_de",
    config,
}) {
    const popSize = pop.length;
    const dim = specs.length;
    if (dim <= 0) throw new Error("proposeGeneration requires at least one dimension");
    const CR = config.crMin + (config.crMax - config.crMin) * rng.next();
    const F = config.fMin + (config.fMax - config.fMin) * rng.next();

    let bestIdx = 0;
    for (let j = 1; j < popSize; j++) {
        if (fitness[j] > fitness[bestIdx]) bestIdx = j;
    }

    let pbest = null;
    if (policy === "pbest_de") {
        pbest = computePbestSelection({
            popSize,
            fitness,
            fitnessAge,
            agingPerGen: config.agingPerGen,
            optimizerSeed,
            gen,
        });
    }

    const trialPop = [];
    const contexts = [];
    for (let i = 0; i < popSize; i++) {
        let r1;
        let r2;
        let r3;
        do {
            r1 = Math.floor(rng.next() * popSize);
        } while (r1 === i);
        do {
            r2 = Math.floor(rng.next() * popSize);
        } while (r2 === i || r2 === r1);
        do {
            r3 = Math.floor(rng.next() * popSize);
        } while (r3 === i || r3 === r1 || r3 === r2);

        const jrand = Math.floor(rng.next() * dim);
        const trialVec = pop[i].slice();
        const masks = [];
        for (let d = 0; d < dim; d++) {
            const spec = specs[d];
            const crossed = rng.next() < CR || d === jrand;
            masks.push(crossed);
            if (crossed) {
                const guide = pbest ? pbest.guideIdx[i] : bestIdx;
                const v =
                    pop[i][d] +
                    F * (pop[guide][d] - pop[i][d]) +
                    F * (pop[r2][d] - pop[r3][d]);
                trialVec[d] = clampAndSnap(spec, v);
            } else {
                trialVec[d] = pop[i][d];
            }
        }
        trialPop.push(trialVec);
        contexts.push({ slot: i, r1, r2, r3, jrand, masks });
    }

    const proposalMeta = trialPop.map((_, idx) => ({
        slot: idx,
        proposalType: policy === "pbest_de" ? "pbest_de" : "legacy_de",
        guideIdx: pbest ? pbest.guideIdx[idx] : null,
        pbestK: pbest ? pbest.k : null,
        pbestSeed: pbest ? pbest.seed : null,
        r1: contexts[idx].r1,
        r2: contexts[idx].r2,
        r3: contexts[idx].r3,
        bestIdx,
        F,
        CR,
    }));

    return { trialPop, CR, F, bestIdx, pbest, contexts, proposalMeta };
}

export function selectPromotedSlots({
    screenScores,
    fitness,
    promoteRatio,
    dropThreshold,
    rankingOnly,
}) {
    const popSize = screenScores.length;
    const order = Array.from({ length: popSize }, (_, i) => i).sort(
        (a, b) => screenScores[b] - screenScores[a] || a - b
    );
    const promoteCount = Math.min(popSize, Math.max(2, Math.ceil(popSize * promoteRatio)));
    const top = order.slice(0, promoteCount);
    return top.filter((i) => {
        if (!(screenScores[i] > INVALID_SCORE)) return false;
        if (rankingOnly) return true;
        return screenScores[i] >= fitness[i] - dropThreshold;
    });
}

export function selectRescoreSlots({ fitness, fitnessAge, agingPerGen, topK }) {
    const popSize = fitness.length;
    return Array.from({ length: popSize }, (_, i) => i)
        .sort((a, b) => {
            const va = agingAdjustedValue(fitness[a], fitnessAge[a], agingPerGen);
            const vb = agingAdjustedValue(fitness[b], fitnessAge[b], agingPerGen);
            return vb - va || a - b;
        })
        .slice(0, Math.min(topK, popSize));
}

function isValidEntry(entry) {
    if (!entry || entry.isError) return false;
    if (entry.status !== undefined && entry.status !== "ok") return false;
    return Number.isFinite(Number(entry.hours)) && Number(entry.hours) > 0;
}

function isPlainObject(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isStrictFinitePositiveNumber(value) {
    return typeof value === "number" && Number.isFinite(value) && value > 0;
}

function isStrictNonNegativeSafeInt(value) {
    return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function isValidSimTimeConsistency(simulatedTimeNs, hours) {
    if (!isStrictFinitePositiveNumber(simulatedTimeNs) || !isStrictFinitePositiveNumber(hours)) return false;
    return Math.abs(simulatedTimeNs / ONE_HOUR_NS - hours) <= Math.max(1e-6, hours * 1e-6);
}

export function validateNativeMetrics(metrics, mode = undefined) {
    if (!isPlainObject(metrics)) {
        return { ok: false, field: "metrics", reason: "must be a plain object" };
    }
    if (!isStrictFinitePositiveNumber(metrics.hours)) {
        return { ok: false, field: "hours", reason: "must be a finite positive number" };
    }
    if (!isStrictNonNegativeSafeInt(metrics.encounters)) {
        return { ok: false, field: "encounters", reason: "must be a non-negative safe integer" };
    }
    if (!isStrictNonNegativeSafeInt(metrics.wipes)) {
        return { ok: false, field: "wipes", reason: "must be a non-negative safe integer" };
    }
    if (metrics.simulatedTimeNs !== undefined && !isValidSimTimeConsistency(metrics.simulatedTimeNs, metrics.hours)) {
        return { ok: false, field: "simulatedTimeNs", reason: "inconsistent with hours" };
    }
    const isDungeon = mode === "dungeon" || metrics.isDungeon === true;
    if (isDungeon) {
        if (!isStrictNonNegativeSafeInt(metrics.dungeonsCompleted)) {
            return { ok: false, field: "dungeonsCompleted", reason: "must be a non-negative safe integer" };
        }
        if (!isStrictNonNegativeSafeInt(metrics.dungeonsFailed)) {
            return { ok: false, field: "dungeonsFailed", reason: "must be a non-negative safe integer" };
        }
    }
    return { ok: true };
}

export function normalizeNativeEvalEntry(entry, modeOrOptions = undefined) {
    let mode = undefined;
    if (modeOrOptions === "planet" || modeOrOptions === "dungeon") {
        mode = modeOrOptions;
    } else if (isPlainObject(modeOrOptions) && (modeOrOptions.mode === "planet" || modeOrOptions.mode === "dungeon")) {
        mode = modeOrOptions.mode;
    }
    if (!isPlainObject(entry)) {
        return {
            candidateId: "",
            seed: undefined,
            status: "error",
            isError: true,
            invalidField: "entry",
            error: "evaluation entry must be a plain object",
        };
    }
    const candidateId = typeof entry.candidateId === "string" ? entry.candidateId : "";
    const seed = isStrictNonNegativeSafeInt(entry.seed) ? entry.seed : entry.seed;
    if (entry.status === "cancelled") {
        return {
            candidateId,
            seed,
            status: "cancelled",
            isError: true,
            isCancelled: true,
            invalidField: "status",
            error: "evaluation cancelled",
        };
    }
    if (entry.status !== "ok") {
        return {
            candidateId,
            seed,
            status: typeof entry.status === "string" ? entry.status : "error",
            isError: true,
            invalidField: "status",
            error: entry.error?.message || entry.error || entry.message || "evaluation failed",
        };
    }
    if (candidateId.length === 0) {
        return {
            candidateId,
            seed,
            status: "error",
            isError: true,
            invalidField: "candidateId",
            error: "invalid candidateId",
        };
    }
    if (!isStrictNonNegativeSafeInt(entry.seed)) {
        return {
            candidateId,
            seed,
            status: "error",
            isError: true,
            invalidField: "seed",
            error: "seed must be a non-negative safe integer",
        };
    }
    const check = validateNativeMetrics(entry.metrics, mode);
    if (!check.ok) {
        return {
            candidateId,
            seed: entry.seed,
            status: "error",
            isError: true,
            invalidField: check.field === "metrics" ? "metrics" : `metrics.${check.field}`,
            error: `invalid ${check.field === "metrics" ? "metrics" : `metrics.${check.field}`}: ${check.reason}`,
        };
    }
    const m = entry.metrics;
    const isDungeon = mode === "dungeon" || m.isDungeon === true;
    const displayNum = (v) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
    return {
        candidateId,
        seed: entry.seed,
        status: "ok",
        isError: false,
        hours: m.hours,
        simulatedTimeNs: m.simulatedTimeNs !== undefined ? m.simulatedTimeNs : m.hours * ONE_HOUR_NS,
        seconds: displayNum(m.seconds),
        encounters: m.encounters,
        ...(isDungeon || isStrictNonNegativeSafeInt(m.dungeonsCompleted) ? { completed: m.dungeonsCompleted } : {}),
        ...(isDungeon || isStrictNonNegativeSafeInt(m.dungeonsFailed) ? { failed: m.dungeonsFailed } : {}),
        wipes: m.wipes,
        wipesPer100Hours: displayNum(m.wipesPer100Hours),
        lastDungeonFinishTimeNs: displayNum(m.lastDungeonFinishTimeNs),
        lastEncounterFinishTimeNs: displayNum(m.lastEncounterFinishTimeNs),
        eph: typeof m.eph === "number" && Number.isFinite(m.eph) ? m.eph : m.encounters / m.hours,
        avgCompletionMinutes:
            typeof m.avgCompletionMinutes === "number" && Number.isFinite(m.avgCompletionMinutes)
                ? m.avgCompletionMinutes
                : null,
        deaths: displayNum(m.totalDeaths),
        deathsPerHour: displayNum(m.deathsPerHour),
        dps: displayNum(m.teamDps),
        expPerHour: displayNum(m.expPerHourTotal),
        expPerHourPerPlayer: displayNum(m.expPerHourPerPlayer),
        rawMetrics: m,
    };
}

export function calcFitness(entries, { mode = "planet", hours, config = DEFAULT_PLANET_CONFIG } = {}) {
    const arr = Array.isArray(entries) ? entries : [entries];
    const requestedHours = Number(hours);
    let validRuns = 0;
    let hasError = false;
    let lastError = null;
    let totalEph = 0;
    let totalEncounters = 0;
    let totalClears = 0;
    let totalFailed = 0;
    let totalWipes = 0;
    let totalDeaths = 0;
    let totalHours = 0;
    let totalDps = 0;
    let totalExpPerHour = 0;
    const perSeedScores = [];

    for (const res of arr) {
        if (!isValidEntry(res)) {
            hasError = true;
            lastError = res?.error || "invalid evaluation entry";
            continue;
        }
        const simHours = Number(res.hours);
        const encounters = Number(res.encounters);
        if (
            !Number.isFinite(simHours) ||
            simHours <= 0 ||
            !Number.isFinite(encounters) ||
            encounters < 0 ||
            !(requestedHours > 0) ||
            simHours < requestedHours * 0.999999
        ) {
            hasError = true;
            lastError = "incomplete or invalid simulation duration";
            continue;
        }
        const clears = mode === "dungeon" ? Number(res.completed ?? res.dungeonsCompleted ?? 0) : 0;
        if (mode === "dungeon" && (!Number.isFinite(clears) || clears < 0)) {
            hasError = true;
            lastError = "invalid clear count";
            continue;
        }
        const reportedEph = Number.isFinite(Number(res.eph)) ? Number(res.eph) : encounters / simHours;
        validRuns++;
        totalHours += simHours;
        totalEncounters += encounters;
        totalEph += reportedEph;
        totalDeaths += Number(res.deaths) || 0;
        totalWipes += Number(res.wipes) || 0;
        totalDps += Number(res.dps) || 0;
        totalExpPerHour += Number(res.expPerHour) || 0;
        if (mode === "dungeon") {
            totalClears += clears;
            totalFailed += Number(res.failed) || 0;
            perSeedScores.push(clears / simHours);
        } else {
            // R1 Pure EPH by default; legacy death penalty only when explicitly opted in.
            if (config.legacyDeathPenalty === true) {
                const effHours = requestedHours > 0 ? requestedHours : simHours;
                const dph = (Number(res.deaths) || 0) / effHours;
                const tol =
                    config.deathThreshold !== null && config.deathThreshold !== undefined
                        ? config.deathThreshold
                        : 0.1;
                let penalty = 0;
                if (dph > tol) {
                    penalty = (dph - tol) * (config.deathPenaltyWeight !== undefined ? config.deathPenaltyWeight : 3.0);
                }
                perSeedScores.push(reportedEph - penalty);
            } else {
                perSeedScores.push(reportedEph);
            }
        }
    }

    if (validRuns === 0) {
        return {
            isCrash: true,
            hasError,
            error: lastError,
            score: -999999,
            avgEph: 0,
            avgDps: 0,
            avgExpPerHour: 0,
            totalDeaths: 0,
            totalWipes: 0,
            totalClears: 0,
            totalFailed: 0,
            totalHours: 0,
            avgCompletionMinutes: null,
            successPerHour: 0,
            perSeedScores: [],
            validRuns: 0,
        };
    }

    const avgEph = totalEph / validRuns;
    const avgDps = totalDps / validRuns;
    const avgExpPerHour = totalExpPerHour / validRuns;
    let score;
    let successPerHour = null;
    let avgCompletionMinutes = null;
    if (mode === "dungeon") {
        score = totalClears / totalHours;
        successPerHour = score;
        avgCompletionMinutes = totalClears > 0 ? (60 * totalHours) / totalClears : null;
    } else {
        score = perSeedScores.reduce((a, b) => a + b, 0) / validRuns;
    }

    return {
        isCrash: false,
        hasError,
        error: lastError,
        score,
        avgEph,
        avgDps,
        avgExpPerHour,
        totalDeaths,
        totalWipes,
        totalClears,
        totalFailed,
        totalHours,
        avgCompletionMinutes,
        successPerHour,
        perSeedScores,
        validRuns,
    };
}

export function mean(values) {
    return values.reduce((a, b) => a + b, 0) / values.length;
}

export function sampleSd(values) {
    const m = mean(values);
    return Math.sqrt(values.reduce((acc, v) => acc + (v - m) * (v - m), 0) / (values.length - 1));
}

export function pairedLcb(candScores, baseScores, tCritical = SAFEGUARD_T95_DF7) {
    if (!Array.isArray(candScores) || !Array.isArray(baseScores)) {
        throw new Error("pairedLcb requires two score arrays");
    }
    if (candScores.length !== baseScores.length) {
        throw new Error("pairedLcb requires equal sample counts");
    }
    const n = candScores.length;
    if (n < 2) throw new Error("pairedLcb requires at least 2 samples");
    const pairwise = candScores.map((v, i) => v - baseScores[i]);
    const meanDiff = mean(pairwise);
    const sd = sampleSd(pairwise);
    const se = sd / Math.sqrt(n);
    return { n, meanDiff, sd, se, tCritical, lcb: meanDiff - tCritical * se, pairwise };
}

export function arbitrateWithLcb({
    challengerVector,
    v0Vector,
    challengerScores,
    v0Scores,
    tCritical = SAFEGUARD_T95_DF7,
}) {
    if (vectorKey(challengerVector) === vectorKey(v0Vector)) {
        return {
            keptV0: true,
            reason: "challenger equals v0",
            lcb: null,
            gain: 0,
            stats: null,
        };
    }
    const stats = pairedLcb(challengerScores, v0Scores, tCritical);
    if (!(stats.lcb > 0)) {
        return {
            keptV0: true,
            reason: `paired lower bound ${stats.lcb.toFixed(4)} <= 0; keep v0`,
            lcb: stats.lcb,
            gain: stats.meanDiff,
            stats,
        };
    }
    return {
        keptV0: false,
        reason: `paired lower bound ${stats.lcb.toFixed(4)} > 0; adopt challenger`,
        lcb: stats.lcb,
        gain: stats.meanDiff,
        stats,
    };
}

export function deriveIndependentSeeds(
    optimizerSeed,
    { trainSeeds = DEFAULT_TRAIN_SEEDS, reviewCount = REVIEW_SEED_COUNT, safeguardCount = SAFEGUARD_SEED_COUNT } = {}
) {
    const used = new Set((trainSeeds || []).map(Number));
    const reviewRng = new Mulberry32(((optimizerSeed >>> 0) ^ 0x51ed270b) >>> 0);
    const reviewSeeds = [];
    while (reviewSeeds.length < reviewCount) {
        const s = Math.floor(reviewRng.next() * 1000000) + 300000;
        if (!used.has(s)) {
            used.add(s);
            reviewSeeds.push(s);
        }
    }
    const guardRng = new Mulberry32(((optimizerSeed >>> 0) ^ 0x9e3779b9) >>> 0);
    const safeguardSeeds = [];
    while (safeguardSeeds.length < safeguardCount) {
        const s = Math.floor(guardRng.next() * 1000000) + 700000;
        if (!used.has(s)) {
            used.add(s);
            safeguardSeeds.push(s);
        }
    }
    return { trainSeeds: [...trainSeeds], reviewSeeds, safeguardSeeds };
}

export function buildEvaluationCacheKey({
    coreVersion = OPTIMIZER_CORE_VERSION,
    dataFingerprint = null,
    server = null,
    environmentFingerprint = null,
    vector,
    seed,
    hours,
    mode,
    extra = null,
}) {
    const key = {
        coreVersion,
        dataFingerprint,
        server,
        environmentFingerprint,
        vector: (vector || []).map(Number),
        seed: Number(seed),
        hours: Number(hours),
        mode,
    };
    if (extra && typeof extra === "object") {
        const extraKeys = Object.keys(extra).sort();
        if (extraKeys.length > 0) {
            const sorted = {};
            for (const k of extraKeys) sorted[k] = extra[k];
            key.extra = sorted;
        }
    }
    return JSON.stringify(key);
}

export function createEvaluationCache() {
    return new Map();
}

export function planBudget({ budgetMs, overheadMs, displayReplayMs = 0, ratios = DEFAULT_PLANET_CONFIG.budgetRatios }) {
    const total = Math.max(0, Number(budgetMs) || 0);
    const overhead = Math.max(0, Number(overheadMs) || 0);
    const replay = Math.max(0, Number(displayReplayMs) || 0);
    const fixed = Math.min(total, overhead + replay);
    const usable = Math.max(0, total - fixed);
    return {
        totalMs: total,
        overheadMs: overhead,
        displayReplayMs: replay,
        usableMs: usable,
        searchMs: usable * ratios.search,
        reviewMs: usable * ratios.review,
        safeguardMs: usable * ratios.safeguard,
    };
}

function assertNotCancelled(signal) {
    if (signal && signal.aborted) {
        throw new SearchCancelledError(signal.reason || "cancelled");
    }
}

function summarizeEntries(entries, mode, hours) {
    const valid = entries.filter((e) => isValidEntry(e));
    if (valid.length === 0) return null;
    const totalHours = valid.reduce((a, e) => a + Number(e.hours), 0);
    const totalEncounters = valid.reduce((a, e) => a + Number(e.encounters || 0), 0);
    const totalClears = valid.reduce((a, e) => a + Number(e.completed || 0), 0);
    const totalWipes = valid.reduce((a, e) => a + Number(e.wipes || 0), 0);
    const totalDeaths = valid.reduce((a, e) => a + Number(e.deaths || 0), 0);
    const avg = (field) => valid.reduce((a, e) => a + (Number(e[field]) || 0), 0) / valid.length;
    return {
        samples: valid.length,
        hours: totalHours,
        requestedHours: hours,
        encounters: totalEncounters,
        eph: totalHours > 0 ? totalEncounters / totalHours : 0,
        completed: totalClears,
        failed: valid.reduce((a, e) => a + Number(e.failed || 0), 0),
        wipes: totalWipes,
        wipesPer100Hours: totalHours > 0 ? (totalWipes * 100) / totalHours : 0,
        avgCompletionMinutes: mode === "dungeon" ? (totalClears > 0 ? (60 * totalHours) / totalClears : null) : null,
        successPerHour: mode === "dungeon" ? (totalHours > 0 ? totalClears / totalHours : 0) : null,
        deaths: totalDeaths,
        deathsPerHour: totalHours > 0 ? totalDeaths / totalHours : 0,
        dps: avg("dps"),
        expPerHour: avg("expPerHour"),
    };
}

/**
 * Core optimizer. `evaluateTasks(tasks, {statisticsMode})` must return one
 * normalized result per task in order and reject/throw on transport failures.
 * Each task is {candidateId, vector, seed, hours}.
 */
export async function runTriggerSearch({
    specs,
    centerVector,
    optimizerSeed = 7,
    budgetMs = 180000,
    mode = "planet",
    config: configOverrides = {},
    evaluateTasks,
    cache = null,
    cacheKeyBase = {},
    now = () => (typeof performance !== "undefined" ? performance.now() : Date.now()),
    signal = { aborted: false },
    onProgress = () => {},
    onLog = () => {},
    displayReplayMs = 0,
    overheadMs = undefined,
    testHooks = null,
} = {}) {
    if (typeof evaluateTasks !== "function") throw new Error("evaluateTasks required");
    if (!Array.isArray(specs) || specs.length === 0) throw new Error("No selected trigger coordinates");
    if (!Array.isArray(centerVector) || centerVector.length !== specs.length) {
        throw new Error("centerVector length mismatch");
    }
    if (!Number.isFinite(budgetMs) || budgetMs <= 0) throw new Error("budgetMs must be positive");

    const defaults = mode === "dungeon" ? DEFAULT_DUNGEON_CONFIG : DEFAULT_PLANET_CONFIG;
    const config = {
        ...defaults,
        ...configOverrides,
        budgetRatios: { ...defaults.budgetRatios, ...(configOverrides.budgetRatios || {}) },
        trainSeeds: [...(configOverrides.trainSeeds || defaults.trainSeeds)],
    };
    const requestedStrategy = config.strategy || "bp0";
    if (
        requestedStrategy === "bp1_grid" ||
        requestedStrategy === "hybrid_v2" ||
        requestedStrategy === "hybrid_v3" ||
        requestedStrategy === "ils_v2"
    ) {
        return runTriggerSearchV2({
            strategy: requestedStrategy,
            specs,
            centerVector,
            optimizerSeed,
            budgetMs,
            mode,
            config,
            evaluateTasks,
            cache,
            cacheKeyBase,
            now,
            signal,
            onProgress,
            onLog,
            displayReplayMs,
            overheadMs,
            buildCacheKey: buildEvaluationCacheKey,
        });
    }
    const roundsRequested = config.dualRound ? 2 : 1;

    const startWall = now();
    const overhead = overheadMs !== undefined ? overheadMs : Math.min(5000, budgetMs * (config.overheadRatio || 0));
    const budget = planBudget({
        budgetMs,
        overheadMs: overhead,
        displayReplayMs,
        ratios: config.budgetRatios,
    });
    const usableEnd = startWall + budget.usableMs;
    const searchSliceEnd = startWall + budget.searchMs;
    const phaseTimes = {
        searchStart: startWall,
        searchEnd: null,
        reviewStart: null,
        reviewEnd: null,
        safeguardStart: null,
        safeguardEnd: null,
    };
    const logs = [];
    const log = (msg) => {
        const line = String(msg);
        logs.push(line);
        onLog(line);
    };

    const derived = deriveIndependentSeeds(optimizerSeed, {
        trainSeeds: config.trainSeeds,
        reviewCount: config.reviewSeedCount,
        safeguardCount: config.safeguardSeedCount,
    });
    const trainSeeds = derived.trainSeeds;
    const reviewSeeds = derived.reviewSeeds;
    const safeguardSeeds = derived.safeguardSeeds;

    let evaluations = 0;
    let simHoursDone = 0;
    let cacheHits = 0;
    let msPerSimHour = null;
    let lastProgressWall = -Infinity;

    const evalCache = cache || createEvaluationCache();
    const cacheEnabled = Boolean(cacheKeyBase && Object.keys(cacheKeyBase).length > 0) || cache !== null;

    const updateThroughput = (elapsedMs, simHours) => {
        if (!(elapsedMs > 0) || !(simHours > 0)) return;
        const sample = elapsedMs / simHours;
        msPerSimHour = msPerSimHour === null ? sample : msPerSimHour * 0.6 + sample * 0.4;
    };

    const estimateCostMs = (simHours, safety = 1.25) => {
        if (msPerSimHour === null) return null;
        return msPerSimHour * safety * simHours;
    };

    const buildProgress = (phase, extra = {}) => ({
        phase,
        mode: config.mode,
        elapsedMs: now() - startWall,
        budgetMs: budget.totalMs,
        remainingMs: Math.max(0, usableEnd - now()),
        evaluations,
        simHours: simHoursDone,
        cacheHits,
        popSize: config.popSize,
        optimizerSeed,
        ...extra,
    });

    const report = (phase, extra = {}, force = false) => {
        const t = now();
        if (!force && t - lastProgressWall < 100) return;
        lastProgressWall = t;
        onProgress(buildProgress(phase, extra));
    };

    async function evalRaw(tasks) {
        assertNotCancelled(signal);
        const result = new Array(tasks.length);
        const misses = [];
        const missIdx = [];
        for (let i = 0; i < tasks.length; i++) {
            const t = tasks[i];
            const key = cacheEnabled
                ? buildEvaluationCacheKey({
                      coreVersion: OPTIMIZER_CORE_VERSION,
                      dataFingerprint: cacheKeyBase.dataFingerprint ?? null,
                      server: cacheKeyBase.server ?? null,
                      environmentFingerprint: cacheKeyBase.environmentFingerprint ?? null,
                      vector: t.vector,
                      seed: t.seed,
                      hours: t.hours,
                      mode: config.mode,
                  })
                : null;
            if (key && evalCache.has(key)) {
                result[i] = evalCache.get(key);
                cacheHits++;
            } else {
                misses.push({ ...t, candidateId: t.candidateId ?? `task-${i}` });
                missIdx.push({ i, key });
            }
        }
        if (misses.length > 0) {
            const t0 = now();
            const raw = await evaluateTasks(misses, { statisticsMode: "lite" });
            const elapsed = now() - t0;
            assertNotCancelled(signal);
            if (!Array.isArray(raw) || raw.length !== misses.length) {
                throw new Error("evaluateTasks returned unexpected result count");
            }
            for (let k = 0; k < misses.length; k++) {
                const entry = raw[k];
                const outIdx = missIdx[k].i;
                result[outIdx] = entry;
                if (entry && !entry.isError && entry.status === "ok") {
                    if (missIdx[k].key) evalCache.set(missIdx[k].key, entry);
                }
            }
            const simh = misses.reduce((a, t) => a + Number(t.hours || 0), 0);
            evaluations += misses.length;
            simHoursDone += simh;
            updateThroughput(elapsed, simh);
            if (testHooks?.onEvalBatch) testHooks.onEvalBatch({ misses: misses.length, elapsed, simh });
        }
        return result;
    }

    const evalMatrix = async (candidates, seeds, hours) => {
        const flat = [];
        for (let c = 0; c < candidates.length; c++) {
            for (let s = 0; s < seeds.length; s++) {
                flat.push({ candidateId: `c${c}s${s}`, vector: candidates[c], seed: seeds[s], hours });
            }
        }
        const entries = await evalRaw(flat);
        const matrix = [];
        let idx = 0;
        for (let c = 0; c < candidates.length; c++) {
            matrix.push(entries.slice(idx, idx + seeds.length));
            idx += seeds.length;
        }
        return matrix;
    };

    const archive = new Map();
    let archiveOrder = 0;
    const recordArchive = (vector, fit, hours, gen, source) => {
        if (!fit || fit.isCrash || fit.hasError) return;
        const key = vectorKey(vector);
        const existing = archive.get(key);
        if (!existing || existing.score === null || fit.score > existing.score) {
            archive.set(key, {
                key,
                vector: vector.slice(),
                enrollOrder: existing ? existing.enrollOrder : archiveOrder++,
                score: fit.score,
                avgEph: fit.avgEph,
                avgCompletionMinutes: fit.avgCompletionMinutes,
                wipes: fit.totalWipes,
                hours,
                gen,
                source,
            });
        }
    };
    const v0Key = vectorKey(centerVector);
    archive.set(v0Key, {
        key: v0Key,
        vector: centerVector.slice(),
        enrollOrder: archiveOrder++,
        score: null,
        avgEph: null,
        avgCompletionMinutes: null,
        wipes: 0,
        hours: config.finalHours,
        gen: 0,
        source: "v0",
    });

    let baselineFit = null;
    let baselineEntries = null;
    let baselineSummary = null;

    const makeRoundState = (roundSeed) => {
        const rng = new Mulberry32(roundSeed >>> 0);
        const pop = initializePopulation({ specs, center: centerVector, popSize: config.popSize, rng });
        return {
            roundSeed,
            rng,
            pop,
            fitness: new Array(config.popSize).fill(-9999),
            fitnessAge: new Array(config.popSize).fill(0),
            scoreGeneration: new Array(config.popSize).fill(0),
            globalBestFitness: -Infinity,
            globalBestVector: centerVector.slice(),
            globalBestFit: null,
            globalBestGen: 0,
            globalBestSource: "v0",
            completedGenerations: 0,
            skippedGenerations: 0,
            generationsDiagnostics: [],
            rescoreEvents: [],
            promotedCounts: [],
            proposalStats: { deProposedCount: 0, deAcceptedCount: 0, deNewBestCount: 0 },
        };
    };

    async function runRound(state, roundIndex, sliceEnd) {
        assertNotCancelled(signal);
        const gen0Tasks = state.pop.flatMap((vec) =>
            trainSeeds.map((seed) => ({ vector: vec, seed, hours: config.finalHours }))
        );
        report("init", { round: roundIndex, phaseLabel: "gen0" }, true);
        const gen0Flat = await evalRaw(gen0Tasks);
        const gen0Matrix = [];
        for (let i = 0; i < config.popSize; i++) {
            gen0Matrix.push(gen0Flat.slice(i * trainSeeds.length, (i + 1) * trainSeeds.length));
        }
        if (roundIndex === 0) {
            baselineEntries = gen0Matrix[0];
            const bad = baselineEntries.find((e) => !isValidEntry(e));
            if (bad) throw new Error(`baseline evaluation failed: ${bad.error || "invalid"}`);
            baselineFit = calcFitness(baselineEntries, { mode: config.mode, hours: config.finalHours, config });
            if (baselineFit.isCrash || !Number.isFinite(baselineFit.score)) {
                throw new Error("baseline evaluation is invalid");
            }
            baselineSummary = summarizeEntries(baselineEntries, config.mode, config.finalHours);
        }
        const baseFit = calcFitness(gen0Matrix[0], { mode: config.mode, hours: config.finalHours, config });
        state.fitness[0] = baseFit.isCrash ? -999999 : baseFit.score;
        state.globalBestFitness = state.fitness[0];
        state.globalBestVector = state.pop[0].slice();
        state.globalBestFit = baseFit;
        state.globalBestGen = 0;
        state.globalBestSource = "v0";
        recordArchive(state.pop[0], baseFit, config.finalHours, 0, "init");
        for (let i = 1; i < config.popSize; i++) {
            const fitRes = calcFitness(gen0Matrix[i], { mode: config.mode, hours: config.finalHours, config });
            state.fitness[i] = fitRes.isCrash ? -999999 : fitRes.score;
            if (!fitRes.isCrash && !fitRes.hasError) {
                recordArchive(state.pop[i], fitRes, config.finalHours, 0, "init");
                if (fitRes.score > state.globalBestFitness) {
                    state.globalBestFitness = fitRes.score;
                    state.globalBestVector = state.pop[i].slice();
                    state.globalBestFit = fitRes;
                    state.globalBestGen = 0;
                    state.globalBestSource = "init";
                }
            }
        }
        log(`Gen 0 done: baseline=${state.fitness[0].toFixed(4)} best=${state.globalBestFitness.toFixed(4)} (${config.mode})`);
        let progressState = {
            bestScore: state.globalBestFitness,
            bestAvgEph: state.globalBestFit?.avgEph ?? null,
            completedGenerations: 0,
            currentGen: 0,
            round: roundIndex,
        };
        report("search", progressState, true);

        const maxGens = Number.isFinite(config.maxGenerations) ? config.maxGenerations : 999;
        for (let gen = 1; gen <= maxGens; gen++) {
            assertNotCancelled(signal);
            const nowGen = now();
            if (nowGen >= sliceEnd) {
                log(`Budget slice reached before gen ${gen}; stop search round.`);
                break;
            }
            if (msPerSimHour !== null) {
                const promoteCap = Math.min(config.popSize, Math.max(2, Math.ceil(config.popSize * config.promoteRatio)));
                const genSimHours =
                    config.popSize * config.screenHours +
                    (config.racingEnabled ? promoteCap * config.finalHours : 0) +
                    (config.racingEnabled && config.rescoreEveryGens > 0 && gen % config.rescoreEveryGens === 0
                        ? Math.min(config.rescoreTopK, config.popSize) * config.finalHours
                        : 0);
                const reviewEst = config.reviewCandidatesCap * config.reviewSeedCount * config.reviewHours;
                const guardEst = 2 * config.safeguardSeedCount * config.safeguardHours;
                const required = estimateCostMs(genSimHours + reviewEst + guardEst, 1.25);
                if (required !== null && usableEnd - nowGen < required) {
                    log(`Budget check: remaining ${(usableEnd - nowGen).toFixed(0)}ms requires ${required.toFixed(0)}ms; truncate after gen ${gen - 1}.`);
                    break;
                }
            }
            const proposal = proposeGeneration({
                pop: state.pop,
                fitness: state.fitness,
                fitnessAge: state.fitnessAge,
                specs,
                rng: state.rng,
                gen,
                optimizerSeed: state.roundSeed,
                policy: "pbest_de",
                config,
            });
            const trialPop = proposal.trialPop;
            let trialMatrix = null;
            const screenScore = new Array(config.popSize).fill(INVALID_SCORE);
            let promotedIdx = [];

            if (config.racingEnabled) {
                report("search", { ...progressState, currentGen: gen, phaseLabel: `gen${gen}-screen` });
                const screenMatrix = await evalMatrix(trialPop, trainSeeds, config.screenHours);
                let screenCrash = false;
                for (let i = 0; i < config.popSize; i++) {
                    const arr = screenMatrix[i];
                    if (arr.some((x) => x && (x.isError || (x.status !== undefined && x.status !== "ok")))) {
                        screenCrash = true;
                        screenScore[i] = INVALID_SCORE;
                        continue;
                    }
                    const fit = calcFitness(arr, { mode: config.mode, hours: config.screenHours, config });
                    screenScore[i] = Number.isFinite(fit.score) && !fit.isCrash ? fit.score : INVALID_SCORE;
                }
                if (!screenScore.some((v) => v > INVALID_SCORE)) {
                    throw new Error("[Racing] all screen scores invalid");
                }
                if (screenCrash) {
                    log(`Gen ${gen}: screen evaluation had technical errors; discard generation.`);
                    break;
                }
                promotedIdx = selectPromotedSlots({
                    screenScores: screenScore,
                    fitness: state.fitness,
                    promoteRatio: config.promoteRatio,
                    dropThreshold: config.dropThreshold,
                    rankingOnly: config.rankingOnlyPromotion,
                });
                if (promotedIdx.length === 0) {
                    state.skippedGenerations++;
                    state.promotedCounts.push(0);
                    log(`Gen ${gen}: 0/${config.popSize} passed promotion gate; keep population.`);
                    continue;
                }
                state.promotedCounts.push(promotedIdx.length);
                report("search", { ...progressState, currentGen: gen, phaseLabel: `gen${gen}-final` });
                const promotedPop = promotedIdx.map((i) => trialPop[i]);
                const promotedMatrix = await evalMatrix(promotedPop, trainSeeds, config.finalHours);
                trialMatrix = new Array(config.popSize).fill(null);
                for (let k = 0; k < promotedIdx.length; k++) {
                    trialMatrix[promotedIdx[k]] = promotedMatrix[k];
                }
            } else {
                report("search", { ...progressState, currentGen: gen, phaseLabel: `gen${gen}` });
                trialMatrix = await evalMatrix(trialPop, trainSeeds, config.finalHours);
                promotedIdx = Array.from({ length: config.popSize }, (_, i) => i);
            }

            const remainingAfter = usableEnd - now();
            if (msPerSimHour !== null) {
                const reviewEst = config.reviewCandidatesCap * config.reviewSeedCount * config.reviewHours;
                const guardEst = 2 * config.safeguardSeedCount * config.safeguardHours;
                const need = estimateCostMs(reviewEst + guardEst, 1.25);
                if (need !== null && remainingAfter < need) {
                    log(`Gen ${gen} discarded: remaining ${remainingAfter.toFixed(0)}ms cannot keep complete review+safeguard panel.`);
                    break;
                }
            }

            const promotedSet = new Set(promotedIdx);
            let hasSimCrash = false;
            for (const idx of promotedSet) {
                const arr = trialMatrix[idx];
                if (!arr) continue;
                if (arr.some((x) => x && (x.isError || (x.status !== undefined && x.status !== "ok")))) {
                    hasSimCrash = true;
                    break;
                }
                const fit = calcFitness(arr, { mode: config.mode, hours: config.finalHours, config });
                if (fit.isCrash || fit.hasError) {
                    hasSimCrash = true;
                    break;
                }
            }
            if (hasSimCrash) {
                log(`Gen ${gen}: promoted evaluation failed; discard generation.`);
                break;
            }

            let genNewBests = 0;
            for (let i = 0; i < config.popSize; i++) {
                const wasScreenedOut = config.racingEnabled && !promotedSet.has(i);
                const fitRes = wasScreenedOut
                    ? {
                          isCrash: false,
                          hasError: false,
                          score: INVALID_SCORE,
                          avgEph: 0,
                          totalDeaths: 0,
                          totalWipes: 0,
                      }
                    : calcFitness(trialMatrix[i], { mode: config.mode, hours: config.finalHours, config });
                const f = fitRes.score;
                let childAccepted = false;
                if (!wasScreenedOut && f >= state.fitness[i]) {
                    childAccepted = true;
                    state.pop[i] = trialPop[i];
                    state.fitness[i] = f;
                    state.scoreGeneration[i] = gen;
                    state.fitnessAge[i] = 0;
                } else {
                    state.fitnessAge[i] += 1;
                }
                if (!wasScreenedOut) {
                    recordArchive(trialPop[i], fitRes, config.finalHours, gen, "trial");
                }
                const isNewGlobalBest = f > state.globalBestFitness;
                if (isNewGlobalBest) {
                    state.globalBestFitness = f;
                    state.globalBestVector = trialPop[i].slice();
                    state.globalBestFit = fitRes;
                    state.globalBestGen = gen;
                    state.globalBestSource = "pbest_de";
                    genNewBests++;
                }
                state.proposalStats.deProposedCount++;
                if (childAccepted) state.proposalStats.deAcceptedCount++;
                if (isNewGlobalBest) state.proposalStats.deNewBestCount++;
            }

            state.completedGenerations = gen;
            const curAges = state.pop.map((_, idx) => state.fitnessAge[idx]);
            state.generationsDiagnostics.push({
                gen,
                promotedCount: promotedIdx.length,
                skipped: false,
                newBests: genNewBests,
                bestFitness: state.fitness.reduce((a, v) => Math.max(a, v), -Infinity),
                globalBestFitness: state.globalBestFitness,
                maxAge: Math.max(...curAges),
            });
            log(
                `Gen ${gen} done: promoted=${promotedIdx.length}/${config.popSize} best=${state.globalBestFitness.toFixed(4)} newBests=${genNewBests}`
            );
            progressState = {
                bestScore: state.globalBestFitness,
                bestAvgEph: state.globalBestFit?.avgEph ?? null,
                completedGenerations: state.completedGenerations,
                currentGen: gen,
                round: roundIndex,
            };
            report("search", progressState, true);

            if (config.racingEnabled && config.rescoreEveryGens > 0 && gen % config.rescoreEveryGens === 0) {
                const ranked = selectRescoreSlots({
                    fitness: state.fitness,
                    fitnessAge: state.fitnessAge,
                    agingPerGen: config.agingPerGen,
                    topK: config.rescoreTopK,
                });
                const rescorePop = ranked.map((i) => state.pop[i]);
                const rescoreRng = new Mulberry32(((state.roundSeed >>> 0) ^ Math.imul(gen, 0x85ebca6b) ^ 0xc2b2ae35) >>> 0);
                const rescoreSeeds = trainSeeds.map((_, si) => 400000 + gen * 100 + si + Math.floor(rescoreRng.next() * 90000));
                const rescoreMatrix = await evalMatrix(rescorePop, rescoreSeeds, config.finalHours);
                let refreshed = 0;
                for (let k = 0; k < ranked.length; k++) {
                    const slot = ranked[k];
                    const arr = rescoreMatrix[k];
                    if (arr.some((x) => x && (x.isError || (x.status !== undefined && x.status !== "ok")))) continue;
                    const fit = calcFitness(arr, { mode: config.mode, hours: config.finalHours, config });
                    if (!Number.isFinite(fit.score) || fit.isCrash || fit.hasError) continue;
                    state.fitness[slot] = fit.score;
                    state.fitnessAge[slot] = 0;
                    refreshed++;
                    recordArchive(state.pop[slot], fit, config.finalHours, gen, "rescore");
                    if (fit.score > state.globalBestFitness) {
                        state.globalBestFitness = fit.score;
                        state.globalBestVector = state.pop[slot].slice();
                        state.globalBestFit = fit;
                        state.globalBestGen = gen;
                        state.globalBestSource = "rescore";
                    }
                }
                state.rescoreEvents.push({ gen, ranked: ranked.slice(), refreshed });
                if (refreshed === 0) {
                    throw new Error(`[Aging] Gen ${gen}: rescore refreshed 0`);
                }
                log(`Gen ${gen}: rescored top-${ranked.length} -> refreshed ${refreshed} (slots ${ranked.join(",")})`);
            }
        }
        return state;
    }

    const roundStates = [];
    const searchSliceTotal = searchSliceEnd - startWall;
    const roundSeeds =
        roundsRequested === 2
            ? [optimizerSeed >>> 0, ((optimizerSeed >>> 0) ^ 0x9e3779b9) >>> 0]
            : [optimizerSeed >>> 0];
    const roundSliceMs = searchSliceTotal / roundsRequested;
    for (let r = 0; r < roundsRequested; r++) {
        assertNotCancelled(signal);
        const state = makeRoundState(roundSeeds[r]);
        const roundEnd = startWall + roundSliceMs * (r + 1);
        await runRound(state, r, roundEnd);
        roundStates.push(state);
    }
    phaseTimes.searchEnd = now();

    const searchCompletedGenerations = roundStates.reduce((a, s) => a + s.completedGenerations, 0);
    const searchSkippedGenerations = roundStates.reduce((a, s) => a + s.skippedGenerations, 0);

    const buildResult = ({
        challenger = null,
        searchBest = null,
        review = null,
        safeguard = null,
        decision = null,
        recommendationVector = centerVector.slice(),
        fallbackReason = null,
        extendedHours = null,
        approximate = config.mode === "dungeon",
        insufficientClears = false,
        budgetStopReason = null,
        searchTruncated = false,
    }) => {
        const nowEnd = now();
        let recommendedEntry = null;
        let baselineResultSummary = baselineSummary;
        if (safeguard) {
            baselineResultSummary = summarizeEntries(safeguard.v0Entries, config.mode, safeguard.hours) || baselineSummary;
            const recEntries = decision && !decision.keptV0 ? safeguard.challengerEntries : safeguard.v0Entries;
            recommendedEntry = summarizeEntries(recEntries, config.mode, safeguard.hours);
        }
        const isOriginal = vectorKey(recommendationVector) === v0Key;
        return {
            coreVersion: OPTIMIZER_CORE_VERSION,
            mode: config.mode,
            strategyLabel: config.strategyLabel,
            optimizerSeed,
            roundSeeds,
            trainSeeds,
            reviewSeeds,
            safeguardSeeds,
            config: {
                popSize: config.popSize,
                pbestFraction: config.pbestFraction,
                fMin: config.fMin,
                fMax: config.fMax,
                crMin: config.crMin,
                crMax: config.crMax,
                racingEnabled: config.racingEnabled,
                screenHours: config.screenHours,
                finalHours: config.finalHours,
                promoteRatio: config.promoteRatio,
                dropThreshold: config.dropThreshold,
                agingPerGen: config.agingPerGen,
                rescoreEveryGens: config.rescoreEveryGens,
                rescoreTopK: config.rescoreTopK,
                rankingOnlyPromotion: config.rankingOnlyPromotion,
                deathThreshold: config.deathThreshold,
                deathPenaltyWeight: config.deathPenaltyWeight,
                reviewCandidatesCap: config.reviewCandidatesCap,
                reviewSeedCount: config.reviewSeedCount,
                reviewHours: config.reviewHours,
                safeguardSeedCount: config.safeguardSeedCount,
                safeguardHours: config.safeguardHours,
                safeguardExtendHours: [...(config.safeguardExtendHours || [])],
                safeguardT95: config.safeguardT95,
                dualRound: roundsRequested === 2,
                budgetRatios: { ...config.budgetRatios },
            },
            baseline: {
                vector: centerVector.slice(),
                fitness: baselineFit
                    ? {
                          score: baselineFit.score,
                          avgEph: baselineFit.avgEph,
                          totalDeaths: baselineFit.totalDeaths,
                          totalWipes: baselineFit.totalWipes,
                          totalClears: baselineFit.totalClears,
                          avgCompletionMinutes: baselineFit.avgCompletionMinutes,
                      }
                    : null,
                summary: baselineResultSummary,
            },
            challenger: challenger
                ? {
                      vector: challenger.vector.slice(),
                      searchScore: challenger.searchScore,
                      searchAvgEph: challenger.searchAvgEph,
                      reviewScore: challenger.reviewScore,
                      reviewAvgEph: challenger.reviewAvgEph,
                      enrollOrder: challenger.enrollOrder,
                  }
                : null,
            searchBest: searchBest
                ? {
                      vector: searchBest.vector.slice(),
                      searchScore: searchBest.searchScore,
                      searchAvgEph: searchBest.searchAvgEph,
                  }
                : null,
            recommendation: {
                vector: recommendationVector.slice(),
                isOriginal,
                reason: decision ? decision.reason : fallbackReason || "keep v0",
                lcb: decision ? decision.lcb : null,
                meanDiff: decision ? decision.gain : null,
                stats: decision ? decision.stats : null,
                approximate,
                insufficientClears,
                summary: recommendedEntry,
            },
            safeguard: safeguard
                ? {
                      seeds: safeguardSeeds.slice(),
                      hours: safeguard.hours,
                      challengerScores: safeguard.challengerScores,
                      v0Scores: safeguard.v0Scores,
                      diff: safeguard.challengerScores.map((v, i) => v - safeguard.v0Scores[i]),
                      challengerClears: safeguard.challengerFit.totalClears,
                      v0Clears: safeguard.v0Fit.totalClears,
                      challengerWipes: safeguard.challengerFit.totalWipes,
                      v0Wipes: safeguard.v0Fit.totalWipes,
                      challengerSummary: summarizeEntries(safeguard.challengerEntries, config.mode, safeguard.hours),
                      v0Summary: summarizeEntries(safeguard.v0Entries, config.mode, safeguard.hours),
                      extendedHours,
                      lcb: decision ? decision.lcb : null,
                      stats: decision ? decision.stats : null,
                  }
                : null,
            review,
            search: {
                completedGenerations: searchCompletedGenerations,
                skippedGenerations: searchSkippedGenerations,
                evaluations,
                simHours: simHoursDone,
                cacheHits,
                truncatedByBudget: Boolean(searchTruncated),
                budgetStopReason,
                rounds: roundStates.map((s) => ({
                    roundSeed: s.roundSeed,
                    completedGenerations: s.completedGenerations,
                    skippedGenerations: s.skippedGenerations,
                    globalBestScore: s.globalBestFitness,
                    globalBestGen: s.globalBestGen,
                    globalBestSource: s.globalBestSource,
                    promotedCounts: s.promotedCounts.slice(),
                    rescoreEvents: s.rescoreEvents.map((e) => ({ ...e, ranked: e.ranked.slice() })),
                    proposalStats: { ...s.proposalStats },
                })),
                archiveUniqueCount: archive.size,
            },
            budget: {
                ...budget,
                actualElapsedMs: nowEnd - startWall,
                searchElapsedMs: (phaseTimes.searchEnd ?? nowEnd) - phaseTimes.searchStart,
                reviewElapsedMs:
                    phaseTimes.reviewStart !== null ? (phaseTimes.reviewEnd ?? nowEnd) - phaseTimes.reviewStart : 0,
                safeguardElapsedMs:
                    phaseTimes.safeguardStart !== null
                        ? (phaseTimes.safeguardEnd ?? nowEnd) - phaseTimes.safeguardStart
                        : 0,
                phaseTimes: {
                    searchEnd: phaseTimes.searchEnd,
                    reviewStart: phaseTimes.reviewStart,
                    reviewEnd: phaseTimes.reviewEnd,
                    safeguardStart: phaseTimes.safeguardStart,
                    safeguardEnd: phaseTimes.safeguardEnd,
                },
            },
            logs: logs.slice(),
        };
    };

    // Review candidates: deduplicated archive entries (excluding v0), best search score first.
    const reviewPool = [...archive.values()]
        .filter((e) => e.key !== v0Key && e.score !== null)
        .sort((a, b) => b.score - a.score || a.enrollOrder - b.enrollOrder)
        .slice(0, config.reviewCandidatesCap);

    if (reviewPool.length === 0) {
        return buildResult({
            recommendationVector: centerVector.slice(),
            fallbackReason: "no valid challenger candidate found; keep v0",
            budgetStopReason: "no_candidate",
        });
    }

    const guardCostEstimate = (hours) => {
        if (msPerSimHour === null) return 0;
        return msPerSimHour * 1.25 * 2 * config.safeguardSeedCount * hours;
    };
    const reviewCostEstimate = msPerSimHour === null
        ? 0
        : msPerSimHour * 1.25 * reviewPool.length * config.reviewSeedCount * config.reviewHours;

    const bestFromReviewPool =
        reviewPool.length > 0
            ? {
                  vector: reviewPool[0].vector.slice(),
                  searchScore: reviewPool[0].score,
                  searchAvgEph: reviewPool[0].avgEph,
              }
            : null;

    const beforeReview = now();
    if (
        msPerSimHour !== null &&
        usableEnd - beforeReview < reviewCostEstimate + guardCostEstimate(config.safeguardHours)
    ) {
        return buildResult({
            searchBest: bestFromReviewPool,
            recommendationVector: centerVector.slice(),
            fallbackReason: `insufficient wall clock for complete review+safeguard panel (remaining ${Math.max(0, usableEnd - beforeReview).toFixed(0)}ms)`,
            budgetStopReason: "insufficient_budget_for_safeguard_panel",
            searchTruncated: true,
        });
    }

    phaseTimes.reviewStart = now();
    let reviewPoolRejected = null;
    let reviewPoolMatrix;
    try {
        reviewPoolMatrix = await evalMatrix(reviewPool.map((c) => c.vector), reviewSeeds, config.reviewHours);
    } catch (e) {
        if (e instanceof SearchCancelledError) throw e;
        throw e;
    }
    const reviewCandidates = reviewPool.map((c, idx) => {
        const arr = reviewPoolMatrix[idx];
        const allValid = arr.every(isValidEntry);
        const fit = calcFitness(arr, { mode: config.mode, hours: config.reviewHours, config });
        return {
            key: c.key,
            enrollOrder: c.enrollOrder,
            vector: c.vector.slice(),
            searchScore: c.score,
            searchAvgEph: c.avgEph,
            reviewScore: fit.isCrash || fit.hasError ? null : fit.score,
            reviewAvgEph: fit.avgEph,
            reviewClears: fit.totalClears,
            reviewWipes: fit.totalWipes,
            valid: allValid && !fit.isCrash && !fit.hasError && Number.isFinite(fit.score),
        };
    });
    reviewCandidates.sort(
        (a, b) =>
            (b.valid ? 1 : 0) - (a.valid ? 1 : 0) ||
            (b.reviewScore ?? -Infinity) - (a.reviewScore ?? -Infinity) ||
            a.enrollOrder - b.enrollOrder
    );
    const challenger = reviewCandidates.find((c) => c.valid);
    phaseTimes.reviewEnd = now();
    const reviewInfo = {
        seeds: reviewSeeds.slice(),
        hours: config.reviewHours,
        candidates: reviewCandidates.map((c) => ({
            key: c.key,
            enrollOrder: c.enrollOrder,
            vector: c.vector,
            searchScore: c.searchScore,
            reviewScore: c.reviewScore,
            reviewAvgEph: c.reviewAvgEph,
            reviewClears: c.reviewClears,
            reviewWipes: c.reviewWipes,
            valid: c.valid,
        })),
    };
    if (!challenger) {
        reviewPoolRejected = "all reviewed candidates failed";
        return buildResult({
            searchBest: bestFromReviewPool,
            review: reviewInfo,
            recommendationVector: centerVector.slice(),
            fallbackReason: "review failed for every deduplicated candidate; keep v0",
            budgetStopReason: "review_failed",
        });
    }
    log(`Challenger fixed after review: reviewScore=${challenger.reviewScore.toFixed(4)} (searchScore=${challenger.searchScore.toFixed(4)})`);

    const beforeGuard = now();
    if (
        msPerSimHour !== null &&
        usableEnd - beforeGuard < guardCostEstimate(config.safeguardHours)
    ) {
        return buildResult({
            challenger,
            searchBest: bestFromReviewPool,
            review: reviewInfo,
            recommendationVector: centerVector.slice(),
            fallbackReason: `insufficient wall clock for complete safeguard panel (remaining ${Math.max(0, usableEnd - beforeGuard).toFixed(0)}ms)`,
            budgetStopReason: "insufficient_budget_for_safeguard_panel",
            searchTruncated: true,
        });
    }

    phaseTimes.safeguardStart = now();
    const evalSafeguardPanel = async (hours) => {
        assertNotCancelled(signal);
        const tasks = [];
        for (const seed of safeguardSeeds) {
            tasks.push({ vector: challenger.vector, seed, hours });
            tasks.push({ vector: centerVector, seed, hours });
        }
        const entries = await evalRaw(tasks);
        const challengerEntries = [];
        const v0Entries = [];
        for (let i = 0; i < safeguardSeeds.length; i++) {
            const ci = entries[2 * i];
            const bi = entries[2 * i + 1];
            const cvalid = ci && !ci.isError && ci.status === "ok";
            const bvalid = bi && !bi.isError && bi.status === "ok";
            if (!cvalid) {
                return { hours, error: "challenger", detail: ci?.error || "invalid challenger result" };
            }
            if (!bvalid) {
                return { hours, error: "baseline", detail: bi?.error || "invalid baseline result" };
            }
            challengerEntries.push(ci);
            v0Entries.push(bi);
        }
        const cFit = calcFitness(challengerEntries, { mode: config.mode, hours, config });
        const bFit = calcFitness(v0Entries, { mode: config.mode, hours, config });
        if (cFit.hasError || cFit.isCrash) {
            return { hours, error: "challenger", detail: cFit.error || "invalid challenger metrics" };
        }
        if (bFit.hasError || bFit.isCrash) {
            return { hours, error: "baseline", detail: bFit.error || "invalid baseline metrics" };
        }
        return {
            hours,
            challengerEntries,
            v0Entries,
            challengerFit: cFit,
            v0Fit: bFit,
            challengerScores: cFit.perSeedScores.slice(),
            v0Scores: bFit.perSeedScores.slice(),
        };
    };

    let guardHours = config.safeguardHours;
    let active = await evalSafeguardPanel(guardHours);
    let extendedHours = null;
    const extendList = config.safeguardExtendHours || [];
    let extendIndex = 0;
    while (
        config.mode === "dungeon" &&
        active &&
        !active.error &&
        active.challengerFit.totalClears === 0 &&
        active.v0Fit.totalClears === 0 &&
        extendIndex < extendList.length
    ) {
        const nextHours = Number(extendList[extendIndex++]);
        if (!(nextHours > 0)) continue;
        const need = guardCostEstimate(nextHours);
        if (msPerSimHour !== null && usableEnd - now() < need) {
            log(`Dungeon both zero clears at ${guardHours}h; not enough budget to extend to ${nextHours}h.`);
            break;
        }
        guardHours = nextHours;
        extendedHours = nextHours;
        log(`Dungeon both zero clears; extending safeguard panel to ${nextHours}h.`);
        active = await evalSafeguardPanel(nextHours);
    }
    phaseTimes.safeguardEnd = now();

    if (active.error === "baseline") {
        throw new Error(`safeguard baseline evaluation failed: ${active.detail}`);
    }
    if (active.error === "challenger") {
        return buildResult({
            challenger,
            review: reviewInfo,
            recommendationVector: centerVector.slice(),
            fallbackReason: `safeguard challenger evaluation failed: ${active.detail}`,
            budgetStopReason: "safeguard_challenger_failed",
        });
    }
    if (
        config.mode === "dungeon" &&
        active.challengerFit.totalClears === 0 &&
        active.v0Fit.totalClears === 0
    ) {
        return buildResult({
            challenger,
            review: reviewInfo,
            safeguard: active,
            recommendationVector: centerVector.slice(),
            fallbackReason: `both v0 and challenger had zero clears at ${guardHours}h; keep v0`,
            budgetStopReason: "both_zero_clears",
            extendedHours,
            insufficientClears: true,
        });
    }

    const decision = arbitrateWithLcb({
        challengerVector: challenger.vector,
        v0Vector: centerVector,
        challengerScores: active.challengerScores,
        v0Scores: active.v0Scores,
        tCritical: config.safeguardT95,
    });
    const insufficientClears =
        config.mode === "dungeon" &&
        (active.challengerFit.totalClears < 2 || active.v0Fit.totalClears < 2);
    const recommendationVector = decision.keptV0 ? centerVector.slice() : challenger.vector.slice();
    log(
        `Safeguard ${guardHours}h x ${safeguardSeeds.length}: lcb=${decision.lcb === null ? "n/a" : decision.lcb.toFixed(4)} gain=${
            decision.lcb === null ? "n/a" : decision.gain.toFixed(4)
        } -> ${decision.keptV0 ? "keep v0" : "adopt challenger"}`
    );
    report(
        "done",
        {
            completedGenerations: searchCompletedGenerations,
            currentGen: searchCompletedGenerations,
            bestScore: challenger.searchScore,
            recommendation: { isOriginal: vectorKey(recommendationVector) === v0Key, lcb: decision.lcb },
        },
        true
    );

    return buildResult({
        challenger,
        review: reviewInfo,
        safeguard: active,
        decision,
        recommendationVector,
        extendedHours,
        approximate: config.mode === "dungeon",
        insufficientClears,
    });
}
