// V4.1F v2 trigger search strategies (pure JS, no DOM / Worker / engine access).
// Implements:
// - Adaptive per-coordinate multi-scale grid index search
// - Variance-adaptive, thread-aligned CRN wave scheduling
// - Unbiased continuous dungeon fitness (falling back to full simHours on wipes/failures)
// - Strategies: bp1_grid (A1), hybrid_v2 (A2), ils_v2 (A3)
// - Diverse Top-K tournament + fixed-n strictly disjoint one-sided Student-t safeguard

import {
    Mulberry32,
    INVALID_SCORE,
    SearchCancelledError,
    vectorKey,
    mean,
    sampleSd,
} from "./triggerSearchCore.js";

export const V2_CORE_VERSION = "v41f-v2-1";

// Exact one-sided Student-t critical values for alpha = 0.05 by df (1..60+)
export function tCriticalOneSided05(df) {
    const table = {
        1: 6.313752, 2: 2.919986, 3: 2.353363, 4: 2.131847, 5: 2.015048,
        6: 1.943180, 7: 1.894579, 8: 1.859548, 9: 1.833113, 10: 1.812461,
        11: 1.795885, 12: 1.782288, 13: 1.770933, 14: 1.761310, 15: 1.753050,
        16: 1.745884, 17: 1.739607, 18: 1.734064, 19: 1.729133, 20: 1.724718,
        21: 1.720743, 22: 1.717144, 23: 1.713872, 24: 1.710882, 25: 1.708141,
        26: 1.705618, 27: 1.703288, 28: 1.701131, 29: 1.699127, 30: 1.697261,
        31: 1.695519, 32: 1.693889, 33: 1.692360, 34: 1.690924, 35: 1.689572,
        40: 1.683851, 47: 1.677927, 50: 1.675905, 60: 1.670649,
    };
    const safeDf = Math.max(1, Math.floor(Number(df) || 1));
    if (table[safeDf]) return table[safeDf];
    if (safeDf > 60) return 1.644854 + 1.54 / safeDf;
    const keys = Object.keys(table).map(Number).sort((a, b) => a - b);
    for (let i = 0; i < keys.length - 1; i++) {
        if (safeDf > keys[i] && safeDf < keys[i + 1]) {
            const frac = (safeDf - keys[i]) / (keys[i + 1] - keys[i]);
            return table[keys[i]] + frac * (table[keys[i + 1]] - table[keys[i]]);
        }
    }
    return 1.644854;
}

export function clampIndex(spec, idx) {
    const len = Array.isArray(spec.values) && spec.values.length > 0 ? spec.values.length : 1;
    return Math.max(0, Math.min(len - 1, Math.round(Number(idx) || 0)));
}

export function indexToValue(spec, idx) {
    if (Array.isArray(spec.values) && spec.values.length > 0) {
        return spec.values[clampIndex(spec, idx)];
    }
    const step = spec.step || 500;
    const v = Math.round((Number(idx) * step + spec.min));
    return Math.max(spec.min, Math.min(spec.max, v));
}

export function valueToNearestIndex(spec, value) {
    const target = Number(value);
    if (!Array.isArray(spec.values) || spec.values.length === 0) {
        const step = spec.step || 500;
        return Math.round((target - spec.min) / step);
    }
    let bestIdx = 0;
    let bestDist = Infinity;
    for (let i = 0; i < spec.values.length; i++) {
        const d = Math.abs(spec.values[i] - target);
        if (d < bestDist) {
            bestDist = d;
            bestIdx = i;
        }
    }
    return bestIdx;
}

export function idxVecToValues(specs, idxVec) {
    return specs.map((spec, d) => indexToValue(spec, idxVec[d]));
}

export function valuesToIdxVec(specs, values) {
    return specs.map((spec, d) => valueToNearestIndex(spec, values[d]));
}

export function alignEvaluatorResults(tasks, rawResults) {
    if (!Array.isArray(rawResults) || rawResults.length !== tasks.length) {
        throw new Error(`evaluateTasks result count mismatch: expected ${tasks.length}, got ${rawResults?.length}`);
    }
    const byKey = new Map();
    for (let i = 0; i < rawResults.length; i++) {
        const r = rawResults[i];
        if (!r || typeof r !== "object") throw new Error("Invalid evaluation result entry");
        const key = `${r.candidateId ?? ""}|${Number(r.seed)}`;
        if (byKey.has(key)) {
            throw new Error(`Duplicate evaluation result id: ${key}`);
        }
        byKey.set(key, r);
    }
    const aligned = new Array(tasks.length);
    for (let i = 0; i < tasks.length; i++) {
        const t = tasks[i];
        const key = `${t.candidateId ?? ""}|${Number(t.seed)}`;
        if (!byKey.has(key)) {
            throw new Error(`Missing evaluation result id: ${key}`);
        }
        aligned[i] = byKey.get(key);
    }
    return aligned;
}

function isValidEntry(entry) {
    if (!entry || entry.isError) return false;
    if (entry.status !== undefined && entry.status !== "ok") return false;
    return Number.isFinite(Number(entry.hours)) && Number(entry.hours) > 0;
}

export function calcFitnessV2(entries, { mode = "planet", hours, continuousDungeon = true, continuousPlanetScreen = false } = {}) {
    const arr = Array.isArray(entries) ? entries : [entries];
    const requestedHours = Number(hours);
    let validRuns = 0;
    let hasError = false;
    let lastError = null;
    let totalHours = 0;
    let totalEffectiveHours = 0;
    let totalEncounters = 0;
    let totalClears = 0;
    let totalFailed = 0;
    let totalWipes = 0;
    let totalDeaths = 0;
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
            !Number.isFinite(simHours) || simHours <= 0 ||
            !Number.isFinite(encounters) || encounters < 0 ||
            !(requestedHours > 0) || simHours < requestedHours * 0.999999
        ) {
            hasError = true;
            lastError = "incomplete or invalid simulation duration";
            continue;
        }
        const clears = mode === "dungeon" ? Number(res.completed ?? res.dungeonsCompleted ?? 0) : 0;
        const failed = mode === "dungeon" ? Number(res.failed ?? 0) : 0;
        const wipes = Number(res.wipes || 0);
        const deaths = Number(res.deaths || 0);
        if (mode === "dungeon" && (!Number.isFinite(clears) || clears < 0)) {
            hasError = true;
            lastError = "invalid clear count";
            continue;
        }

        let effHours = simHours;
        if (mode === "dungeon" && continuousDungeon && clears > 0 && failed === 0 && wipes === 0) {
            const lastFinHours = Number(res.lastDungeonFinishTimeNs || 0) / 3600e9;
            if (Number.isFinite(lastFinHours) && lastFinHours > simHours * 0.25 && lastFinHours <= simHours * 1.0001) {
                effHours = lastFinHours;
            }
        } else if (mode === "planet" && continuousPlanetScreen && encounters > 0 && deaths === 0 && wipes === 0) {
            const lastEncHours = Number(res.lastEncounterFinishTimeNs || 0) / 3600e9;
            if (Number.isFinite(lastEncHours) && lastEncHours > simHours * 0.5 && lastEncHours <= simHours * 1.0001) {
                effHours = lastEncHours;
            }
        }

        validRuns++;
        totalHours += simHours;
        totalEffectiveHours += effHours;
        totalEncounters += encounters;
        totalClears += clears;
        totalFailed += failed;
        totalWipes += wipes;
        totalDeaths += deaths;
        totalDps += Number(res.dps) || 0;
        totalExpPerHour += Number(res.expPerHour) || 0;

        if (mode === "dungeon") {
            perSeedScores.push(clears / effHours);
        } else {
            perSeedScores.push(encounters / effHours);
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

    const avgEph = totalEncounters / totalHours;
    const avgDps = totalDps / validRuns;
    const avgExpPerHour = totalExpPerHour / validRuns;
    let score;
    let successPerHour = null;
    let avgCompletionMinutes = null;
    if (mode === "dungeon") {
        // Pure unbiased clear rate across total effective hours (or full hours if any wipe/fail)
        const useEff = totalFailed === 0 && totalWipes === 0 && continuousDungeon && totalEffectiveHours > 0;
        const denom = useEff ? totalEffectiveHours : totalHours;
        score = totalClears / denom;
        successPerHour = score;
        avgCompletionMinutes = totalClears > 0 ? (60 * denom) / totalClears : null;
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

function summarizeEntriesV2(entries, mode, hours) {
    const valid = entries.filter(isValidEntry);
    if (valid.length === 0) return null;
    const totalHours = valid.reduce((a, e) => a + Number(e.hours), 0);
    const totalEncounters = valid.reduce((a, e) => a + Number(e.encounters || 0), 0);
    const totalClears = valid.reduce((a, e) => a + Number(e.completed || 0), 0);
    const totalFailed = valid.reduce((a, e) => a + Number(e.failed || 0), 0);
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
        failed: totalFailed,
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

function makeDisjointSeeds(rng, used, count, offset) {
    const out = [];
    while (out.length < count) {
        const s = offset + Math.floor(rng.next() * 900000);
        if (!used.has(s)) {
            used.add(s);
            out.push(s);
        }
    }
    return out;
}

export function deriveV2SeedPools(optimizerSeed, {
    pilotCount = 12,
    phase1Count = 12,
    screenCount = 12,
    refineCount = 12,
    rescoreCount = 12,
    tournamentCount = 12,
    safeguardCount = 24,
} = {}) {
    const base = optimizerSeed >>> 0;
    const used = new Set();
    const pilot = makeDisjointSeeds(new Mulberry32((base ^ 0x13579bdf) >>> 0), used, pilotCount, 100000);
    const phase1 = makeDisjointSeeds(new Mulberry32((base ^ 0x2468ace1) >>> 0), used, phase1Count, 1000000);
    const screen = makeDisjointSeeds(new Mulberry32((base ^ 0x369cf258) >>> 0), used, screenCount, 2000000);
    const refine = makeDisjointSeeds(new Mulberry32((base ^ 0x48ae159d) >>> 0), used, refineCount, 3000000);
    const rescoreRng = new Mulberry32((base ^ 0x5ad038c3) >>> 0);
    const rescore = makeDisjointSeeds(rescoreRng, used, rescoreCount, 4000000);
    const tournament = makeDisjointSeeds(new Mulberry32((base ^ 0x6cf25b07) >>> 0), used, tournamentCount, 5000000);
    const safeguard = makeDisjointSeeds(new Mulberry32((base ^ 0x7f147e4b) >>> 0), used, safeguardCount, 6000000);
    return { pilot, phase1, screen, refine, rescore, rescoreRng, tournament, safeguard, used };
}

function l1Distance(a, b) {
    let sum = 0;
    for (let i = 0; i < a.length; i++) sum += Math.abs(a[i] - b[i]);
    return sum;
}

function buildCoupledPairs(coordinates, sensitivityOrder = []) {
    const pairs = [];
    const seen = new Set();
    const addPair = (a, b, kind) => {
        if (a === b) return;
        const lo = Math.min(a, b);
        const hi = Math.max(a, b);
        const key = `${lo},${hi}`;
        if (seen.has(key)) return;
        seen.add(key);
        pairs.push({ a: lo, b: hi, kind });
    };
    const dim = coordinates.length;
    // Same-player pairs
    for (let i = 0; i < dim; i++) {
        for (let j = i + 1; j < dim; j++) {
            if (coordinates[i]?.playerHrid && coordinates[i].playerHrid === coordinates[j]?.playerHrid) {
                addPair(i, j, "same_player");
            }
        }
    }
    // Same-ability across players pairs
    for (let i = 0; i < dim; i++) {
        for (let j = i + 1; j < dim; j++) {
            if (coordinates[i]?.abilityHrid && coordinates[i].abilityHrid === coordinates[j]?.abilityHrid) {
                addPair(i, j, "same_ability");
            }
        }
    }
    // Top sensitivity pairs
    const top = sensitivityOrder.slice(0, Math.min(5, dim));
    for (let i = 0; i < top.length; i++) {
        for (let j = i + 1; j < top.length; j++) {
            addPair(top[i], top[j], "sensitivity");
        }
    }
    return pairs;
}

function pickQuantileIndices(len, count = 7, includeIdx = null) {
    const set = new Set([0, Math.max(0, len - 1)]);
    if (includeIdx !== null && includeIdx >= 0 && includeIdx < len) set.add(includeIdx);
    const k = Math.min(len, Math.max(3, count));
    for (let i = 1; i < k - 1; i++) {
        set.add(Math.round((i * (len - 1)) / (k - 1)));
    }
    return Array.from(set).sort((a, b) => a - b);
}

function pairedStats(candScores, baseScores, alpha05 = true) {
    const n = Math.min(candScores.length, baseScores.length);
    const diffs = [];
    for (let i = 0; i < n; i++) diffs.push(candScores[i] - baseScores[i]);
    const meanDiff = mean(diffs);
    const sd = n > 1 ? sampleSd(diffs) : 0;
    const se = n > 1 ? sd / Math.sqrt(n) : Infinity;
    const tCrit = alpha05 ? tCriticalOneSided05(n - 1) : 1.894579;
    return { n, meanDiff, sd, se, tCritical: tCrit, lcb: meanDiff - tCrit * se, pairwise: diffs };
}

function selectDiverseElites(candidates, centerKey, maxCount = 6, minL1 = 2, preferPanelRank = false) {
    const valid = candidates.filter((c) => c && c.key !== centerKey && Number.isFinite(c.score));
    valid.sort((a, b) => {
        if (preferPanelRank) {
            const pa = (a.panelRank || 0) >= 3 ? 1 : 0;
            const pb = (b.panelRank || 0) >= 3 ? 1 : 0;
            if (pb !== pa) return pb - pa;
            if ((b.panelRank || 0) !== (a.panelRank || 0)) return (b.panelRank || 0) - (a.panelRank || 0);
        }
        return b.score - a.score || a.enrollOrder - b.enrollOrder;
    });
    const picked = [];
    for (const c of valid) {
        if (picked.length >= maxCount) break;
        if (picked.every((p) => l1Distance(p.idxVec, c.idxVec) >= minL1)) {
            picked.push(c);
        }
    }
    if (picked.length < maxCount) {
        for (const c of valid) {
            if (picked.length >= maxCount) break;
            if (!picked.some((p) => p.key === c.key)) picked.push(c);
        }
    }
    return picked;
}

function selectTournamentElites(candidates, centerKey, maxCount = 8, minL1 = 2) {
    const valid = candidates.filter((c) => c && c.key !== centerKey && Number.isFinite(c.score));
    const picked = [];
    const pickedKeys = new Set();
    const canAddDiverse = (c) => !pickedKeys.has(c.key) && picked.every((p) => l1Distance(p.idxVec, c.idxVec) >= minL1);

    // Reserve up to min(5, maxCount) slots for panelRank >= 3 elites so polish neighbors cannot crowd out late-gen DE elites
    const rank3Cap = Math.min(5, maxCount);
    const rank3 = valid
        .filter((c) => (c.panelRank || 0) >= 3)
        .sort((a, b) => b.score - a.score || a.enrollOrder - b.enrollOrder);
    for (const c of rank3) {
        if (picked.length >= rank3Cap) break;
        if (canAddDiverse(c)) {
            picked.push(c);
            pickedKeys.add(c.key);
        }
    }

    // Fill remaining slots from all valid candidates (preferring panelRank >= 2 then >= 1, diverse first)
    const rest = valid
        .filter((c) => !pickedKeys.has(c.key))
        .sort((a, b) => {
            const pa = (a.panelRank || 0) >= 2 ? 2 : 1;
            const pb = (b.panelRank || 0) >= 2 ? 2 : 1;
            if (pb !== pa) return pb - pa;
            return b.score - a.score || a.enrollOrder - b.enrollOrder;
        });
    for (const c of rest) {
        if (picked.length >= maxCount) break;
        if (canAddDiverse(c)) {
            picked.push(c);
            pickedKeys.add(c.key);
        }
    }
    if (picked.length < maxCount) {
        for (const c of rest) {
            if (picked.length >= maxCount) break;
            if (!pickedKeys.has(c.key)) {
                picked.push(c);
                pickedKeys.add(c.key);
            }
        }
    }
    return picked;
}

function shuffleInPlace(arr, rng) {
    for (let i = arr.length - 1; i > 0; i--) {
        const j = Math.floor(rng.next() * (i + 1));
        const tmp = arr[i];
        arr[i] = arr[j];
        arr[j] = tmp;
    }
    return arr;
}

export async function runTriggerSearchV2({
    strategy = "hybrid_v2",
    specs,
    centerVector,
    optimizerSeed = 7,
    budgetMs = 360000,
    mode = "planet",
    config = {},
    evaluateTasks,
    cache = null,
    cacheKeyBase = {},
    now = () => (typeof performance !== "undefined" ? performance.now() : Date.now()),
    signal = { aborted: false },
    onProgress = () => {},
    onLog = () => {},
    displayReplayMs = 0,
    overheadMs = undefined,
    buildCacheKey,
    coreVersion = V2_CORE_VERSION,
}) {
    const assertNotCancelled = () => {
        if (signal && signal.aborted) throw new SearchCancelledError(signal.reason || "cancelled");
    };
    const startWall = now();
    const overhead = overheadMs !== undefined ? overheadMs : Math.min(4000, budgetMs * 0.02);
    const fixed = Math.min(budgetMs, overhead + Math.max(0, Number(displayReplayMs) || 0));
    const usableMs = Math.max(0, budgetMs - fixed);
    const usableEnd = startWall + usableMs;

    const W = Math.max(4, Math.min(16, Math.floor(Number(config.threads) || 12)));
    const dim = specs.length;
    const centerIdx = valuesToIdxVec(specs, centerVector);
    const centerKey = vectorKey(centerVector);
    const coordinates = Array.isArray(config.coordinates)
        ? config.coordinates
        : specs.map((s, i) => ({
              id: s.id || `d${i}`,
              playerHrid: s.playerHrid || "",
              abilityHrid: s.abilityHrid || "",
          }));

    const logs = [];
    const log = (msg) => {
        const line = String(msg);
        logs.push(line);
        onLog(line);
    };

    const evalCache = cache instanceof Map ? cache : new Map();
    const cacheEnabled = cache !== false;
    let evaluations = 0;
    let simHoursDone = 0;
    let cacheHits = 0;
    let msPerSimHour = null;
    let lastProgressWall = -Infinity;

    const updateThroughput = (elapsedMs, simh) => {
        if (!(elapsedMs > 0) || !(simh > 0)) return;
        const rate = elapsedMs / simh;
        msPerSimHour = msPerSimHour === null ? rate : 0.65 * msPerSimHour + 0.35 * rate;
    };

    const report = (phase, extra = {}, force = false) => {
        const t = now();
        if (!force && t - lastProgressWall < 200) return;
        lastProgressWall = t;
        onProgress({
            phase,
            elapsedMs: t - startWall,
            remainingMs: Math.max(0, usableEnd - t),
            budgetMs,
            evaluations,
            simHours: simHoursDone,
            cacheHits,
            msPerSimHour,
            ...extra,
        });
    };

    async function evalRaw(tasks, { statisticsMode = "lite" } = {}) {
        assertNotCancelled();
        const result = new Array(tasks.length);
        const misses = [];
        const missIdx = [];
        for (let i = 0; i < tasks.length; i++) {
            const t = tasks[i];
            const key = cacheEnabled && buildCacheKey
                ? buildCacheKey({
                      coreVersion,
                      dataFingerprint: cacheKeyBase.dataFingerprint ?? null,
                      server: cacheKeyBase.server ?? null,
                      environmentFingerprint: cacheKeyBase.environmentFingerprint ?? null,
                      vector: t.vector,
                      seed: t.seed,
                      hours: t.hours,
                      mode,
                  })
                : null;
            if (key && evalCache.has(key)) {
                result[i] = evalCache.get(key);
                cacheHits++;
            } else {
                misses.push({ ...t, candidateId: t.candidateId ?? `t${i}` });
                missIdx.push({ i, key });
            }
        }
        if (misses.length > 0) {
            const t0 = now();
            const raw = await evaluateTasks(misses, { statisticsMode });
            const elapsed = now() - t0;
            assertNotCancelled();
            const aligned = alignEvaluatorResults(misses, raw);
            for (let k = 0; k < misses.length; k++) {
                const entry = aligned[k];
                const outIdx = missIdx[k].i;
                result[outIdx] = entry;
                if (entry && !entry.isError && entry.status === "ok" && missIdx[k].key) {
                    evalCache.set(missIdx[k].key, entry);
                }
            }
            const simh = misses.reduce((a, t) => a + Number(t.hours || 0), 0);
            evaluations += misses.length;
            simHoursDone += simh;
            updateThroughput(elapsed, simh);
        }
        return result;
    }

    async function evalMatrix(idxVectors, seeds, hours, fitOpts = {}) {
        const flat = [];
        const valVectors = idxVectors.map((iv) => idxVecToValues(specs, iv));
        for (let c = 0; c < valVectors.length; c++) {
            for (let s = 0; s < seeds.length; s++) {
                flat.push({ candidateId: `c${c}s${s}`, vector: valVectors[c], seed: seeds[s], hours });
            }
        }
        const entries = await evalRaw(flat);
        const out = [];
        let cursor = 0;
        for (let c = 0; c < valVectors.length; c++) {
            const slice = entries.slice(cursor, cursor + seeds.length);
            cursor += seeds.length;
            const fit = calcFitnessV2(slice, { mode, hours, continuousDungeon: true, ...fitOpts });
            out.push({ idxVec: idxVectors[c].slice(), vector: valVectors[c], entries: slice, fit });
        }
        return out;
    }

    // Seed pools (strictly disjoint across every phase)
    const isV3 = strategy === "hybrid_v3";
    const safeguardTargetN = Math.max(12, Math.min(24, W * 2));
    const seedPools = deriveV2SeedPools(optimizerSeed, {
        pilotCount: W,
        phase1Count: W,
        screenCount: W,
        refineCount: W,
        rescoreCount: W,
        tournamentCount: isV3 ? Math.max(18, W * 2) : W,
        safeguardCount: safeguardTargetN,
    });
    const rng = new Mulberry32(((optimizerSeed >>> 0) ^ 0x9e3779b1) >>> 0);

    // Archive of evaluated candidates (always tracking panel tag for apples-to-apples ranking)
    const archive = new Map();
    let enrollSeq = 0;
    const recordArchive = (idxVec, fit, hours, gen, source, panelRank = 1) => {
        if (!fit || fit.isCrash || fit.hasError || !Number.isFinite(fit.score)) return;
        const values = idxVecToValues(specs, idxVec);
        const key = vectorKey(values);
        const existing = archive.get(key);
        if (!existing || panelRank > existing.panelRank || (panelRank === existing.panelRank && fit.score > existing.score)) {
            archive.set(key, {
                key,
                idxVec: idxVec.slice(),
                vector: values,
                enrollOrder: existing ? existing.enrollOrder : enrollSeq++,
                score: fit.score,
                avgEph: fit.avgEph,
                avgCompletionMinutes: fit.avgCompletionMinutes,
                wipes: fit.totalWipes,
                hours,
                gen,
                source,
                panelRank,
            });
        }
    };

    // ================= PHASE 0: Baseline Pilot & Variance Calibration =================
    const phaseTimes = {
        searchStart: startWall,
        searchEnd: null,
        reviewStart: null,
        reviewEnd: null,
        safeguardStart: null,
        safeguardEnd: null,
    };
    const isShortRun = usableMs <= 75000;
    let pilotHours = mode === "dungeon" ? 30 : 15;
    report("init", { phaseLabel: "pilot" }, true);
    let pilotRes = (await evalMatrix([centerIdx], seedPools.pilot, pilotHours))[0];
    const pilotMinClearsPerSeed = isV3 ? 2.5 : 2;
    const pilotBumpMinMs = isV3 ? 120000 : 90000;
    if (mode === "dungeon" && !pilotRes.fit.isCrash && pilotRes.fit.totalClears < seedPools.pilot.length * pilotMinClearsPerSeed && usableMs > pilotBumpMinMs) {
        pilotHours = 45;
        pilotRes = (await evalMatrix([centerIdx], seedPools.pilot, pilotHours))[0];
    }
    if (pilotRes.fit.isCrash || !Number.isFinite(pilotRes.fit.score)) {
        throw new Error("baseline evaluation is invalid");
    }
    const baselineFit = pilotRes.fit;
    const baselineEntries = pilotRes.entries;
    const baselineSummary = summarizeEntriesV2(baselineEntries, mode, pilotHours);

    const pilotScores = pilotRes.fit.perSeedScores;
    const pilotSd = pilotScores.length > 1 ? sampleSd(pilotScores) : 0;
    const sigma1h = pilotSd * Math.sqrt(pilotHours);
    const sigmaDiff1h = 1.25 * Math.sqrt(2) * Math.max(sigma1h, mode === "dungeon" ? 0.01 : 0.15);

    const estSimHoursTotal = msPerSimHour > 0 ? usableMs / msPerSimHour : 10000;
    const estScreenSeeds = isV3
        ? Math.min(2, W)
        : (!isShortRun && mode === "planet" && sigmaDiff1h < 5) ? Math.min(W, 6) : W;
    const screenSeeds = seedPools.screen.slice(0, estScreenSeeds);
    const screenHours = isV3
        ? (mode === "dungeon" ? 30 : 15)
        : mode === "dungeon"
        ? (isShortRun ? 30 : Math.min(45, pilotHours))
        : 15;
    const refineSeeds = isV3
        ? seedPools.refine.slice(0, Math.min(2, W))
        : seedPools.refine.slice(0, W);
    let refineHours;
    if (isV3) {
        refineHours = mode === "dungeon" ? 60 : 45;
    } else if (mode === "dungeon") {
        refineHours = isShortRun ? pilotHours : Math.max(45, Math.min(90, pilotHours * 2));
    } else {
        const needed = (sigmaDiff1h / 0.8) ** 2 / Math.max(1, W);
        refineHours = isShortRun ? 15 : Math.max(15, Math.min(45, Math.ceil(needed / 5) * 5));
    }

    // Budget slices (pre-reserve Phase 3 in Phase 0 for hybrid_v3 so low-noise savings flow into Phase 2)
    const remainingAfterPilot = Math.max(0, usableEnd - now());
    const minGuardH = mode === "dungeon" ? Math.max(30, pilotHours) : 15;
    let phase1Ratio;
    let phase1End;
    let phase2End;
    let phase3ReserveMs;
    let plannedGuardN = safeguardTargetN;
    let plannedGuardHours = minGuardH;
    let tournTargetSimH = 0;
    const tournMaxH = mode === "dungeon" ? 60 : (sigmaDiff1h >= 10 && !isShortRun ? 90 : 45);

    if (isV3) {
        phase1Ratio = 0.09;
        tournTargetSimH = Math.min(
            estSimHoursTotal * 0.08,
            (8 * 6 + 3 * 10) * tournMaxH
        );
        plannedGuardN = estSimHoursTotal * 0.18 >= 2 * 24 * minGuardH ? 24 : Math.min(12, W);
        const rawGuardHours = Math.floor((estSimHoursTotal * 0.18) / Math.max(1, 2 * plannedGuardN));
        plannedGuardHours = rawGuardHours;
        if (mode === "planet" && sigmaDiff1h > 0) {
            // Cap early on low-noise planets once SE_diff <= 0.08 EPH so saved slack feeds Phase 2
            plannedGuardHours = Math.min(
                rawGuardHours,
                Math.max(45, Math.ceil((sigmaDiff1h / 0.08) ** 2 / Math.max(1, plannedGuardN)))
            );
        }
        plannedGuardHours = Math.max(minGuardH, Math.min(480, plannedGuardHours));
        const rawReserveMs = msPerSimHour > 0
            ? msPerSimHour * (tournTargetSimH + 2 * plannedGuardN * plannedGuardHours) * 1.06
            : remainingAfterPilot * (isShortRun ? 0.24 : 0.28);
        phase3ReserveMs = Math.min(remainingAfterPilot * 0.36, Math.max(remainingAfterPilot * 0.12, rawReserveMs));
        phase1End = now() + remainingAfterPilot * phase1Ratio;
        phase2End = Math.max(phase1End, usableEnd - phase3ReserveMs);
    } else {
        phase1Ratio = strategy === "bp1_grid" ? 0 : 0.20;
        const phase3Ratio = isShortRun ? 0.24 : 0.28; // ~8-10% tournament + ~18-20% safeguard
        const phase2Ratio = Math.max(0.25, 1.0 - phase1Ratio - phase3Ratio);
        phase1End = now() + remainingAfterPilot * phase1Ratio;
        phase2End = phase1End + remainingAfterPilot * phase2Ratio;
        phase3ReserveMs = remainingAfterPilot * phase3Ratio;
    }

    log(
        `Phase0 done: strategy=${strategy} threads=${W} msPerSimH=${msPerSimHour?.toFixed(2)} estBudgetSimH=${estSimHoursTotal.toFixed(0)} pilot=${baselineFit.score.toFixed(4)} sd=${pilotSd.toFixed(4)} sigmaDiff1h=${sigmaDiff1h.toFixed(3)} screen=${screenSeeds.length}x${screenHours}h refine=${refineSeeds.length}x${refineHours}h${isV3 ? ` reserveMs=${phase3ReserveMs.toFixed(0)} guard=${plannedGuardN}x${plannedGuardHours}h` : ""}`
    );

    const screenSimHEst = screenSeeds.length * screenHours;
    const refineSimHEst = refineSeeds.length * refineHours;
    const phase1Seeds = isV3
        ? seedPools.phase1.slice(0, Math.min(2, W))
        : seedPools.phase1.slice(0, isShortRun && mode === "planet" ? Math.min(W, 6) : W);
    const phase1Hours = screenHours;

    // Track current best incumbent on refine panel
    let incumbentIdx = centerIdx.slice();
    let incumbentFit = baselineFit;
    let sensitivityOrder = Array.from({ length: dim }, (_, i) => i);
    const roundDiagnostics = [];
    let completedGenerations = 0;
    let skippedGenerations = 0;
    const bestFromPhase1 = [];

    const hasBudgetFor = (simHoursNeeded, safety = 1.08, endCap = phase2End) => {
        if (msPerSimHour === null) return now() < endCap;
        return now() + msPerSimHour * simHoursNeeded * safety <= Math.min(endCap, usableEnd - phase3ReserveMs);
    };

    // ================= PHASE 1: 2-Stage Coordinate Warm-Start (hybrid_v2 & ils_v2) =================
    if (phase1Ratio > 0) {
        report("search", { phaseLabel: "phase1-1d-sweep", currentGen: 0, bestScore: baselineFit.score }, true);
        const probeTasks = [{ idxVec: centerIdx.slice(), tag: "v0" }];
        const probeMeta = [{ d: -1, idx: -1 }];
        for (let d = 0; d < dim; d++) {
            const qCount = isV3 ? (isShortRun && mode === "dungeon" ? 4 : (isShortRun ? 6 : 7)) : (isShortRun ? 5 : 7);
            const qIdxs = pickQuantileIndices(specs[d].values.length, qCount, centerIdx[d]);
            for (const q of qIdxs) {
                if (q === centerIdx[d]) continue;
                const iv = centerIdx.slice();
                iv[d] = q;
                probeTasks.push({ idxVec: iv, tag: `d${d}:${q}` });
                probeMeta.push({ d, idx: q });
            }
        }
        // Only run full 1D sweep if it fits in Phase 1 (or shrink seeds to fit cleanly)
        const estSweepCost = msPerSimHour * probeTasks.length * phase1Seeds.length * phase1Hours;
        const p1AvailMs = Math.max(0, phase1End - now());
        const useP1Seeds = estSweepCost > p1AvailMs * 1.1
            ? phase1Seeds.slice(0, Math.max(2, Math.min(phase1Seeds.length, Math.floor((p1AvailMs * 0.6) / Math.max(1, msPerSimHour * probeTasks.length * phase1Hours)))))
            : phase1Seeds;

        const sweepRes = await evalMatrix(probeTasks.map((t) => t.idxVec), useP1Seeds, phase1Hours);
        const baseP1Score = sweepRes[0].fit.score;
        const dimBestIdx = centerIdx.slice();
        const dimBestScore = new Array(dim).fill(baseP1Score);
        const dimWorstScore = new Array(dim).fill(baseP1Score);
        for (let i = 1; i < sweepRes.length; i++) {
            const { d, idx } = probeMeta[i];
            const fit = sweepRes[i].fit;
            if (fit.isCrash || !Number.isFinite(fit.score)) continue;
            recordArchive(sweepRes[i].idxVec, fit, phase1Hours, 0, "p1_sweep", 1);
            if (fit.score > dimBestScore[d]) {
                dimBestScore[d] = fit.score;
                dimBestIdx[d] = idx;
            }
            if (fit.score < dimWorstScore[d]) {
                dimWorstScore[d] = fit.score;
            }
        }
        // Sort dims by gain (falling back to span)
        sensitivityOrder = Array.from({ length: dim }, (_, d) => d).sort((a, b) => {
            const ga = dimBestScore[a] - baseP1Score;
            const gb = dimBestScore[b] - baseP1Score;
            if (Math.abs(gb - ga) > 1e-9) return gb - ga;
            return (dimBestScore[b] - dimWorstScore[b]) - (dimBestScore[a] - dimWorstScore[a]);
        });

        // Evaluate cumulative greedy prefixes + boundary anchors in 1 parallel wave!
        const prefixVecs = [centerIdx.slice()];
        const seenKeys = new Set([vectorKey(idxVecToValues(specs, centerIdx))]);
        const addUnique = (iv) => {
            const k = vectorKey(idxVecToValues(specs, iv));
            if (!seenKeys.has(k)) {
                seenKeys.add(k);
                prefixVecs.push(iv.slice());
            }
        };
        const running = centerIdx.slice();
        for (const d of sensitivityOrder) {
            if (dimBestIdx[d] !== running[d]) {
                running[d] = dimBestIdx[d];
                addUnique(running);
            }
        }
        // Boundary anchors
        addUnique(specs.map(() => 0));
        addUnique(specs.map((s) => Math.min(s.values.length - 1, Math.max(0, Math.floor(s.values.length * 0.25)))));

        const prefixSeeds = isV3
            ? seedPools.phase1.slice(0, Math.min(4, W))
            : refineSeeds.slice(0, isShortRun ? Math.min(W, 6) : W);
        const prefixHours = isV3 ? screenHours : refineHours;
        const prefixRes = await evalMatrix(prefixVecs, prefixSeeds, prefixHours);
        prefixRes.sort((a, b) => b.fit.score - a.fit.score);
        for (const item of prefixRes) {
            recordArchive(item.idxVec, item.fit, prefixHours, 0, "p1_prefix", isV3 ? 1 : 2);
            if (bestFromPhase1.length < 6) bestFromPhase1.push(item.idxVec.slice());
        }
        if (prefixRes[0] && !prefixRes[0].fit.isCrash && prefixRes[0].fit.score > -99999) {
            incumbentIdx = prefixRes[0].idxVec.slice();
            incumbentFit = prefixRes[0].fit;
        }
        log(`Phase1a done: baseP1=${baseP1Score.toFixed(4)} incumbent=${incumbentFit.score.toFixed(4)} topDims=[${sensitivityOrder.slice(0, 4).join(",")}]`);

        // Stage 1b: sequential fine coordinate refinement along sensitivity order (skipped in hybrid_v3)
        const maxSweeps = isV3 ? 0 : (isShortRun ? 1 : 2);
        for (let sweep = 0; sweep < maxSweeps; sweep++) {
            let improvedAny = false;
            for (const d of sensitivityOrder) {
                assertNotCancelled();
                if (now() >= phase1End) break;
                const candIdxs = [];
                const seenLocal = new Set([incumbentIdx[d]]);
                for (const delta of [-4, -2, -1, 1, 2, 4]) {
                    const ni = clampIndex(specs[d], incumbentIdx[d] + delta);
                    if (!seenLocal.has(ni)) {
                        seenLocal.add(ni);
                        const iv = incumbentIdx.slice();
                        iv[d] = ni;
                        candIdxs.push(iv);
                    }
                }
                if (candIdxs.length === 0) continue;
                const cost = candIdxs.length * prefixSeeds.length * phase1Hours;
                if (msPerSimHour !== null && now() + msPerSimHour * cost > phase1End) break;
                report("search", { phaseLabel: `phase1b-s${sweep + 1}-d${d}`, bestScore: incumbentFit.score });
                // Screen + verify best if improved
                const batch = [incumbentIdx.slice(), ...candIdxs];
                const res = await evalMatrix(batch, prefixSeeds, phase1Hours);
                const cur = res[0].fit.score;
                let bestItem = res[0];
                for (let k = 1; k < res.length; k++) {
                    recordArchive(res[k].idxVec, res[k].fit, phase1Hours, sweep + 1, "p1b_fine", 1);
                    if (res[k].fit.score > bestItem.fit.score) bestItem = res[k];
                }
                if (bestItem !== res[0] && bestItem.fit.score > cur + 1e-6) {
                    const verify = await evalMatrix([incumbentIdx, bestItem.idxVec], refineSeeds, refineHours);
                    recordArchive(verify[0].idxVec, verify[0].fit, refineHours, sweep + 1, "p1b_verify", 2);
                    recordArchive(verify[1].idxVec, verify[1].fit, refineHours, sweep + 1, "p1b_verify", 2);
                    if (verify[1].fit.score > verify[0].fit.score) {
                        incumbentIdx = verify[1].idxVec.slice();
                        incumbentFit = verify[1].fit;
                        improvedAny = true;
                        bestFromPhase1.unshift(incumbentIdx.slice());
                    }
                }
            }
            if (!improvedAny) break;
        }
        if (maxSweeps > 0) {
            log(`Phase1b done: incumbent=${incumbentFit.score.toFixed(4)} vec=[${idxVecToValues(specs, incumbentIdx).join(",")}]`);
        }
    }

    const coupledPairs = buildCoupledPairs(coordinates, sensitivityOrder);

    // ================= PHASE 2: Main Search Engine (bp1_grid | hybrid_v2 | hybrid_v3 | ils_v2) =================
    const polishReserveMs = strategy === "bp1_grid"
        ? 0
        : isV3
        ? Math.max(0, (phase2End - now()) * 0.12)
        : Math.min(35000, Math.max(0, (phase2End - now()) * 0.16));
    const mainSearchEnd = Math.max(now(), phase2End - polishReserveMs);
    let actualPopSize = W * 2;

    if (strategy === "bp1_grid" || strategy === "hybrid_v2" || isV3) {
        const popSize = isV3
            ? ((usableMs >= 180000 && mode === "planet") ? W * 3 : W * 2)
            : Math.max(W, strategy === "bp1_grid" ? W * 2 : (isShortRun ? W : W * 2));
        actualPopSize = popSize;
        const isWarm = strategy === "hybrid_v2" || isV3;
        const pop = [];
        pop.push(isWarm ? incumbentIdx.slice() : centerIdx.slice());
        if (isWarm) {
            if (vectorKey(idxVecToValues(specs, centerIdx)) !== vectorKey(idxVecToValues(specs, incumbentIdx))) {
                pop.push(centerIdx.slice());
            }
            const seedLimit = isV3 ? 4 : bestFromPhase1.length;
            let seeded = 0;
            for (const p1 of bestFromPhase1) {
                if (pop.length >= popSize || seeded >= seedLimit) break;
                const k = vectorKey(idxVecToValues(specs, p1));
                if (!pop.some((existing) => vectorKey(idxVecToValues(specs, existing)) === k)) {
                    pop.push(p1.slice());
                    seeded++;
                }
            }
        }
        // Fill remaining slots
        while (pop.length < popSize) {
            const iv = (isWarm ? incumbentIdx : centerIdx).slice();
            const r = rng.next();
            if (!isWarm && r < 0.45) {
                // Low-zone / finisher prior across adaptive grid (first 40% of indices)
                for (let d = 0; d < dim; d++) {
                    if (rng.next() < 0.75) {
                        const cap = Math.max(1, Math.floor(specs[d].values.length * 0.45));
                        iv[d] = Math.floor(rng.next() * cap);
                    } else {
                        iv[d] = Math.floor(rng.next() * specs[d].values.length);
                    }
                }
            } else if (isWarm && r < 0.50) {
                // Local perturbation around incumbent (±1..±3 grid steps)
                const numChanges = 1 + Math.floor(rng.next() * Math.min(3, dim));
                for (let c = 0; c < numChanges; c++) {
                    const d = rng.next() < 0.7 ? sensitivityOrder[Math.floor(rng.next() * Math.min(5, dim))] : Math.floor(rng.next() * dim);
                    const delta = (rng.next() < 0.5 ? -1 : 1) * (1 + Math.floor(rng.next() * 3));
                    iv[d] = clampIndex(specs[d], iv[d] + delta);
                }
            } else if (coupledPairs.length > 0 && r < 0.78) {
                // Coupled pair jump
                const pair = coupledPairs[Math.floor(rng.next() * coupledPairs.length)];
                iv[pair.a] = clampIndex(specs[pair.a], iv[pair.a] + (rng.next() < 0.5 ? -1 : 1) * (1 + Math.floor(rng.next() * 4)));
                iv[pair.b] = clampIndex(specs[pair.b], iv[pair.b] + (rng.next() < 0.5 ? -1 : 1) * (1 + Math.floor(rng.next() * 4)));
            } else {
                // Full diverse sample across entire adaptive grid
                for (let d = 0; d < dim; d++) {
                    iv[d] = Math.floor(rng.next() * specs[d].values.length);
                }
            }
            pop.push(iv);
        }

        const initEval = await evalMatrix(pop, refineSeeds, refineHours);
        const fitness = initEval.map((x) => (x.fit.isCrash ? -999999 : x.fit.score));
        const fitnessAge = new Array(popSize).fill(0);
        if (isV3 && initEval[0] && !initEval[0].fit.isCrash && Number.isFinite(initEval[0].fit.score)) {
            // Anchor incumbent strictly on refine panel scale so a lucky 15h Phase 1 score cannot block improvements
            incumbentFit = initEval[0].fit;
            incumbentIdx = pop[0].slice();
        }
        for (let i = 0; i < popSize; i++) {
            recordArchive(pop[i], initEval[i].fit, refineHours, 0, "p2_init", 2);
            if (fitness[i] > incumbentFit.score) {
                incumbentFit = initEval[i].fit;
                incumbentIdx = pop[i].slice();
            }
        }

        // SHADE-style success-history memory (bimodal for hybrid_v3, low-CR for v2)
        const H = 6;
        const memCR = isV3 ? [0.20, 0.35, 0.55, 0.75, 0.85, 0.90] : new Array(H).fill(isWarm ? 0.25 : 0.35);
        const memF = isV3 ? [0.45, 0.55, 0.65, 0.50, 0.70, 0.60] : new Array(H).fill(0.45);
        const crMin = isV3 ? 0.05 : 0.08;
        const crMax = isV3 ? 0.95 : 0.85;
        let memIdx = 0;
        let stagnation = 0;

        for (let gen = 1; gen <= 120; gen++) {
            assertNotCancelled();
            const promoteCap = Math.max(2, Math.ceil(popSize * 0.5));
            const estGenSimH = popSize * screenSimHEst + promoteCap * refineSimHEst;
            if (!hasBudgetFor(estGenSimH, 1.05, mainSearchEnd)) {
                log(`Phase2 stop before gen ${gen} (time limit)`);
                break;
            }

            // Build top-pbest pool
            const order = Array.from({ length: popSize }, (_, i) => i).sort((a, b) => fitness[b] - fitness[a]);
            const pbestK = Math.max(2, Math.ceil(0.25 * popSize));
            const topSlots = order.slice(0, pbestK);

            const trials = [];
            const trialCR = [];
            const trialF = [];
            for (let i = 0; i < popSize; i++) {
                const mSlot = Math.floor(rng.next() * H);
                const cr = Math.max(crMin, Math.min(crMax, memCR[mSlot] + (rng.next() - 0.5) * 0.2));
                const f = Math.max(0.2, Math.min(0.85, memF[mSlot] + (rng.next() - 0.5) * 0.2));
                trialCR.push(cr);
                trialF.push(f);
                const cand = pop[i].slice();
                const opRoll = rng.next();
                const oneDCap = isV3 ? 0.10 : 0.22;
                const pairCap = isV3 ? 0.20 : 0.42;

                if (opRoll < (coupledPairs.length > 0 ? oneDCap : pairCap)) {
                    // Grouped 1D step along sensitivity or random dim
                    const d = rng.next() < 0.7 ? sensitivityOrder[Math.floor(rng.next() * Math.min(5, dim))] : Math.floor(rng.next() * dim);
                    const step = (rng.next() < 0.5 ? -1 : 1) * (1 + Math.floor(rng.next() * (stagnation >= 3 ? 5 : 2)));
                    cand[d] = clampIndex(specs[d], pop[topSlots[Math.floor(rng.next() * pbestK)]][d] + step);
                } else if (coupledPairs.length > 0 && opRoll < pairCap) {
                    // Coupled pair move
                    const pair = coupledPairs[Math.floor(rng.next() * coupledPairs.length)];
                    const baseVec = pop[topSlots[Math.floor(rng.next() * pbestK)]];
                    cand[pair.a] = clampIndex(specs[pair.a], baseVec[pair.a] + (rng.next() < 0.5 ? -1 : 1) * (1 + Math.floor(rng.next() * 3)));
                    cand[pair.b] = clampIndex(specs[pair.b], baseVec[pair.b] + (rng.next() < 0.5 ? -1 : 1) * (1 + Math.floor(rng.next() * 3)));
                } else if (stagnation >= 4 && i === popSize - 1) {
                    // Stagnation diversity kick
                    for (let d = 0; d < dim; d++) cand[d] = Math.floor(rng.next() * specs[d].values.length);
                } else {
                    // SHADE pbest DE in grid-index space
                    const guide = topSlots[Math.floor(rng.next() * pbestK)];
                    let r1;
                    let r2;
                    do { r1 = Math.floor(rng.next() * popSize); } while (r1 === i);
                    do { r2 = Math.floor(rng.next() * popSize); } while (r2 === i || r2 === r1);
                    const jrand = Math.floor(rng.next() * dim);
                    for (let d = 0; d < dim; d++) {
                        if (rng.next() < cr || d === jrand) {
                            const nextIdx = pop[i][d] + f * (pop[guide][d] - pop[i][d]) + f * (pop[r1][d] - pop[r2][d]);
                            cand[d] = clampIndex(specs[d], nextIdx);
                        }
                    }
                }
                trials.push(cand);
            }

            report("search", { phaseLabel: `gen${gen}-screen`, currentGen: gen, bestScore: incumbentFit.score });
            const screenRes = await evalMatrix(trials, screenSeeds, screenHours);
            const seScreen = sigmaDiff1h / Math.sqrt(Math.max(1, screenSeeds.length * screenHours));
            const dropGate = (mode === "dungeon" || isV3) ? null : Math.max(2.5 * seScreen, 0.5);

            const rankedIdx = Array.from({ length: popSize }, (_, i) => i)
                .filter((i) => !screenRes[i].fit.isCrash && Number.isFinite(screenRes[i].fit.score))
                .sort((a, b) => screenRes[b].fit.score - screenRes[a].fit.score);
            const promotedIdx = rankedIdx
                .slice(0, promoteCap)
                .filter((i) => dropGate === null || screenRes[i].fit.score >= fitness[i] - dropGate);

            if (promotedIdx.length === 0) {
                skippedGenerations++;
                stagnation++;
                continue;
            }

            report("search", { phaseLabel: `gen${gen}-refine`, currentGen: gen, bestScore: incumbentFit.score });
            const promotedRes = await evalMatrix(promotedIdx.map((i) => trials[i]), refineSeeds, refineHours);
            const succCR = [];
            const succF = [];
            const succGain = [];
            let improvedGen = false;

            for (let k = 0; k < promotedIdx.length; k++) {
                const slot = promotedIdx[k];
                const item = promotedRes[k];
                if (item.fit.isCrash || !Number.isFinite(item.fit.score)) continue;
                recordArchive(item.idxVec, item.fit, refineHours, gen, "p2_trial", 2);
                const gain = item.fit.score - fitness[slot];
                if (gain >= 0) {
                    if (gain > 0) {
                        succCR.push(trialCR[slot]);
                        succF.push(trialF[slot]);
                        succGain.push(gain);
                    }
                    pop[slot] = item.idxVec.slice();
                    fitness[slot] = item.fit.score;
                    fitnessAge[slot] = 0;
                    if (item.fit.score > incumbentFit.score) {
                        incumbentFit = item.fit;
                        incumbentIdx = item.idxVec.slice();
                        improvedGen = true;
                    }
                } else {
                    fitnessAge[slot]++;
                }
            }

            if (succCR.length > 0) {
                const wSum = succGain.reduce((a, b) => a + b, 0);
                const wCR = succCR.reduce((a, c, idx) => a + (succGain[idx] / wSum) * c, 0);
                const fNum = succF.reduce((a, f, idx) => a + (succGain[idx] / wSum) * f * f, 0);
                const fDen = succF.reduce((a, f, idx) => a + (succGain[idx] / wSum) * f, 0);
                memCR[memIdx] = Math.max(crMin, Math.min(crMax, wCR));
                memF[memIdx] = fDen > 0 ? Math.max(0.2, Math.min(0.85, fNum / fDen)) : 0.45;
                memIdx = (memIdx + 1) % H;
            }

            // Periodic fresh-seed elite re-scoring (fixes old cache-hit bug!)
            const rescoreEvery = isV3 ? 5 : 4;
            const rescoreTopN = isV3 ? Math.min(8, popSize) : Math.min(6, popSize);
            const rescoreSeedN = isV3 ? Math.min(4, W) : seedPools.rescore.length;
            if (gen % rescoreEvery === 0 && hasBudgetFor(rescoreTopN * rescoreSeedN * refineHours, 1.05, mainSearchEnd)) {
                const freshSeeds = makeDisjointSeeds(seedPools.rescoreRng, seedPools.used, rescoreSeedN, 4000000);
                const topK = Array.from({ length: popSize }, (_, i) => i).sort((a, b) => fitness[b] - fitness[a]).slice(0, rescoreTopN);
                const reRes = await evalMatrix(topK.map((i) => pop[i]), freshSeeds, refineHours);
                for (let k = 0; k < topK.length; k++) {
                    const slot = topK[k];
                    if (reRes[k].fit.isCrash || !Number.isFinite(reRes[k].fit.score)) continue;
                    // Blend old + fresh to reduce winner's curse without throwing away information
                    fitness[slot] = 0.5 * fitness[slot] + 0.5 * reRes[k].fit.score;
                    fitnessAge[slot] = 0;
                    recordArchive(pop[slot], reRes[k].fit, refineHours, gen, "p2_rescore", isV3 ? 3 : 2);
                }
            }

            stagnation = improvedGen ? 0 : stagnation + 1;
            completedGenerations = gen;
            roundDiagnostics.push({ gen, promoted: promotedIdx.length, best: incumbentFit.score, stagnation });
            log(`Gen ${gen}: promoted=${promotedIdx.length}/${popSize} best=${incumbentFit.score.toFixed(4)} stag=${stagnation}`);
            report("search", { phaseLabel: `gen${gen}`, currentGen: gen, completedGenerations, bestScore: incumbentFit.score }, true);
        }
    } else if (strategy === "ils_v2") {
        // Multi-Start Iterated Block-Coordinate / Pairwise 2-Opt Local Search
        let iter = 0;
        let curBaseIdx = incumbentIdx.slice();
        while (now() < mainSearchEnd) {
            assertNotCancelled();
            iter++;
            const dimsOrder = shuffleInPlace(sensitivityOrder.slice(), rng);
            let basinImproved = false;

            // 1D fine sweep around curBaseIdx
            const oneDTasks = [];
            const oneDMeta = [];
            for (const d of dimsOrder) {
                for (const delta of [-2, -1, 1, 2]) {
                    const ni = clampIndex(specs[d], curBaseIdx[d] + delta);
                    if (ni === curBaseIdx[d]) continue;
                    const iv = curBaseIdx.slice();
                    iv[d] = ni;
                    oneDTasks.push(iv);
                    oneDMeta.push({ d, ni });
                }
            }
            if (oneDTasks.length > 0 && hasBudgetFor(oneDTasks.length * screenSimHEst, 1.02, mainSearchEnd)) {
                report("search", { phaseLabel: `ils${iter}-1d`, currentGen: iter, bestScore: incumbentFit.score });
                const res = await evalMatrix([curBaseIdx, ...oneDTasks], screenSeeds, screenHours);
                let bestItem = res[0];
                for (let i = 1; i < res.length; i++) {
                    recordArchive(res[i].idxVec, res[i].fit, screenHours, iter, "ils_1d", 1);
                    if (res[i].fit.score > bestItem.fit.score) bestItem = res[i];
                }
                if (bestItem !== res[0] && bestItem.fit.score > res[0].fit.score) {
                    // Take top 3 improving 1D candidates and check combined greedy prefix too!
                    const ranked = res.slice(1).filter((x) => x.fit.score > res[0].fit.score).sort((a, b) => b.fit.score - a.fit.score).slice(0, 4);
                    const combo = curBaseIdx.slice();
                    for (const r of ranked) {
                        for (let d = 0; d < dim; d++) if (r.idxVec[d] !== curBaseIdx[d]) combo[d] = r.idxVec[d];
                    }
                    const checkVecs = [curBaseIdx, bestItem.idxVec];
                    if (vectorKey(idxVecToValues(specs, combo)) !== vectorKey(idxVecToValues(specs, bestItem.idxVec))) checkVecs.push(combo);
                    if (hasBudgetFor(checkVecs.length * refineSimHEst, 1.02, mainSearchEnd)) {
                        const ver = await evalMatrix(checkVecs, refineSeeds, refineHours);
                        let top = ver[0];
                        for (const v of ver) {
                            recordArchive(v.idxVec, v.fit, refineHours, iter, "ils_1d_ver", 2);
                            if (v.fit.score > top.fit.score) top = v;
                        }
                        if (top !== ver[0] && top.fit.score > ver[0].fit.score) {
                            curBaseIdx = top.idxVec.slice();
                            basinImproved = true;
                            if (top.fit.score > incumbentFit.score) {
                                incumbentIdx = curBaseIdx.slice();
                                incumbentFit = top.fit;
                            }
                        }
                    }
                }
            } else {
                break;
            }

            // Coupled pair 3x3 block search (top 2 pairs per iter)
            if (coupledPairs.length > 0 && now() < mainSearchEnd) {
                const pairPick = shuffleInPlace(coupledPairs.slice(), rng).slice(0, Math.min(2, coupledPairs.length));
                const pairVecs = [];
                const seenP = new Set([vectorKey(idxVecToValues(specs, curBaseIdx))]);
                for (const p of pairPick) {
                    for (const da of [-1, 0, 1]) {
                        for (const db of [-1, 0, 1]) {
                            if (da === 0 && db === 0) continue;
                            const iv = curBaseIdx.slice();
                            iv[p.a] = clampIndex(specs[p.a], curBaseIdx[p.a] + da);
                            iv[p.b] = clampIndex(specs[p.b], curBaseIdx[p.b] + db);
                            const k = vectorKey(idxVecToValues(specs, iv));
                            if (!seenP.has(k)) { seenP.add(k); pairVecs.push(iv); }
                        }
                    }
                }
                if (pairVecs.length > 0 && hasBudgetFor(pairVecs.length * screenSimHEst, 1.02, mainSearchEnd)) {
                    report("search", { phaseLabel: `ils${iter}-2opt`, currentGen: iter, bestScore: incumbentFit.score });
                    const pRes = await evalMatrix([curBaseIdx, ...pairVecs], screenSeeds, screenHours);
                    let bestP = pRes[0];
                    for (let i = 1; i < pRes.length; i++) {
                        recordArchive(pRes[i].idxVec, pRes[i].fit, screenHours, iter, "ils_2opt", 1);
                        if (pRes[i].fit.score > bestP.fit.score) bestP = pRes[i];
                    }
                    if (bestP !== pRes[0] && bestP.fit.score > pRes[0].fit.score && hasBudgetFor(2 * refineSimHEst, 1.02, mainSearchEnd)) {
                        const ver = await evalMatrix([curBaseIdx, bestP.idxVec], refineSeeds, refineHours);
                        recordArchive(ver[1].idxVec, ver[1].fit, refineHours, iter, "ils_2opt_ver", 2);
                        if (ver[1].fit.score > ver[0].fit.score) {
                            curBaseIdx = ver[1].idxVec.slice();
                            basinImproved = true;
                            if (ver[1].fit.score > incumbentFit.score) {
                                incumbentIdx = curBaseIdx.slice();
                                incumbentFit = ver[1].fit;
                            }
                        }
                    }
                }
            }

            completedGenerations = iter;
            roundDiagnostics.push({ gen: iter, promoted: oneDTasks.length, best: incumbentFit.score, basinImproved });
            log(`ILS ${iter}: improved=${basinImproved} best=${incumbentFit.score.toFixed(4)}`);
            report("search", { phaseLabel: `ils${iter}`, currentGen: iter, completedGenerations, bestScore: incumbentFit.score }, true);

            // Perturbation / restart if local optimum reached
            if (!basinImproved) {
                if (iter % 3 === 0 && bestFromPhase1.length > 0) {
                    curBaseIdx = bestFromPhase1[Math.floor(rng.next() * bestFromPhase1.length)].slice();
                } else {
                    curBaseIdx = incumbentIdx.slice();
                }
                const kickDims = Math.min(dim, 2 + Math.floor(rng.next() * 2));
                const pick = shuffleInPlace(Array.from({ length: dim }, (_, i) => i), rng).slice(0, kickDims);
                for (const d of pick) {
                    const step = (rng.next() < 0.5 ? -1 : 1) * (1 + Math.floor(rng.next() * 4));
                    curBaseIdx[d] = clampIndex(specs[d], curBaseIdx[d] + step);
                }
            }
        }
    }

    // ================= Optional Final Local Polish (for hybrid_v2 & hybrid_v3) =================
    if (polishReserveMs > 0 && now() < phase2End) {
        const polishSeeds = isV3 ? makeDisjointSeeds(seedPools.rescoreRng, seedPools.used, Math.min(4, W), 4500000) : refineSeeds;
        const polishCostPerVec = polishSeeds.length * refineHours;
        const centers = isV3
            ? selectDiverseElites(Array.from(archive.values()), centerKey, 2, 2, true).map((e) => e.idxVec)
            : [incumbentIdx];
        if (centers.length === 0) centers.push(incumbentIdx);

        const polishVecs = [];
        const seenPol = new Set(centers.map((iv) => vectorKey(idxVecToValues(specs, iv))));
        const pushUniquePol = (iv) => {
            const k = vectorKey(idxVecToValues(specs, iv));
            if (!seenPol.has(k)) { seenPol.add(k); polishVecs.push(iv); }
        };
        for (const baseIdx of centers) {
            const deltas = isV3 ? [-1, 1] : [-1, 1];
            for (let d = 0; d < dim; d++) {
                for (const delta of deltas) {
                    const iv = baseIdx.slice();
                    iv[d] = clampIndex(specs[d], baseIdx[d] + delta);
                    pushUniquePol(iv);
                }
            }
            // Top 2 coupled pairs (±1, ±1)
            for (const p of coupledPairs.slice(0, 2)) {
                for (const da of [-1, 1]) {
                    for (const db of [-1, 1]) {
                        const iv = baseIdx.slice();
                        iv[p.a] = clampIndex(specs[p.a], baseIdx[p.a] + da);
                        iv[p.b] = clampIndex(specs[p.b], baseIdx[p.b] + db);
                        pushUniquePol(iv);
                    }
                }
            }
            if (isV3) {
                for (let d = 0; d < dim; d++) {
                    for (const delta of [-2, 2]) {
                        const iv = baseIdx.slice();
                        iv[d] = clampIndex(specs[d], baseIdx[d] + delta);
                        pushUniquePol(iv);
                    }
                }
            }
        }
        const maxPolCount = msPerSimHour > 0
            ? Math.max(0, Math.floor((phase2End - now()) / Math.max(1, msPerSimHour * polishCostPerVec)))
            : polishVecs.length;
        const runPolVecs = isV3
            ? [...centers.map((c) => c.slice()), ...polishVecs].slice(0, maxPolCount)
            : polishVecs;
        if (runPolVecs.length > 0 && hasBudgetFor(runPolVecs.length * polishCostPerVec, 1.0, phase2End)) {
            report("search", { phaseLabel: "local-polish", bestScore: incumbentFit.score });
            const pRes = await evalMatrix(runPolVecs, polishSeeds, refineHours);
            for (const item of pRes) {
                recordArchive(item.idxVec, item.fit, refineHours, completedGenerations, "p2_polish", isV3 ? 3 : 2);
                if (item.fit.score > incumbentFit.score) {
                    incumbentIdx = item.idxVec.slice();
                    incumbentFit = item.fit;
                }
            }
        }
    }
    phaseTimes.searchEnd = now();

    const buildResult = ({
        challenger = null,
        searchBest = null,
        review = null,
        safeguard = null,
        decision = null,
        recommendationVector = centerVector.slice(),
        fallbackReason = null,
        budgetStopReason = null,
        searchTruncated = false,
    }) => {
        const nowEnd = now();
        let baselineResultSummary = baselineSummary;
        let recommendedSummary = null;
        if (safeguard) {
            baselineResultSummary = summarizeEntriesV2(safeguard.v0Entries, mode, safeguard.hours) || baselineSummary;
            const recEntries = decision && !decision.keptV0 ? safeguard.challengerEntries : safeguard.v0Entries;
            recommendedSummary = summarizeEntriesV2(recEntries, mode, safeguard.hours);
        }
        const isOriginal = vectorKey(recommendationVector) === centerKey;
        const probableGain =
            decision && decision.keptV0 && decision.stats && decision.stats.meanDiff > 0
                ? {
                      meanDiff: decision.stats.meanDiff,
                      se: decision.stats.se,
                      lcb: decision.stats.lcb,
                      ci95Low: decision.stats.meanDiff - decision.stats.tCritical * decision.stats.se,
                      ci95High: decision.stats.meanDiff + decision.stats.tCritical * decision.stats.se,
                  }
                : null;

        return {
            coreVersion,
            mode,
            strategyLabel: config.strategyLabel || strategy,
            optimizerSeed,
            roundSeeds: [optimizerSeed >>> 0],
            trainSeeds: screenSeeds.slice(),
            reviewSeeds: seedPools.tournament.slice(),
            safeguardSeeds: safeguard ? safeguard.seeds.slice() : [],
            config: {
                strategy,
                threads: W,
                popSize: actualPopSize,
                screenHours,
                finalHours: refineHours,
                safeguardSeedCount: safeguard ? safeguard.seeds.length : safeguardTargetN,
                safeguardHours: safeguard ? safeguard.hours : 0,
            },
            baseline: {
                vector: centerVector.slice(),
                fitness: {
                    score: baselineFit.score,
                    avgEph: baselineFit.avgEph,
                    totalDeaths: baselineFit.totalDeaths,
                    totalWipes: baselineFit.totalWipes,
                    totalClears: baselineFit.totalClears,
                    avgCompletionMinutes: baselineFit.avgCompletionMinutes,
                },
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
                probableGain,
                approximate: mode === "dungeon",
                insufficientClears: mode === "dungeon" && safeguard ? safeguard.challengerFit.totalClears < 8 : false,
                summary: recommendedSummary,
            },
            safeguard: safeguard
                ? {
                      seeds: safeguard.seeds.slice(),
                      hours: safeguard.hours,
                      challengerScores: safeguard.challengerScores,
                      v0Scores: safeguard.v0Scores,
                      diff: safeguard.challengerScores.map((v, i) => v - safeguard.v0Scores[i]),
                      challengerClears: safeguard.challengerFit.totalClears,
                      v0Clears: safeguard.v0Fit.totalClears,
                      challengerWipes: safeguard.challengerFit.totalWipes,
                      v0Wipes: safeguard.v0Fit.totalWipes,
                      challengerSummary: summarizeEntriesV2(safeguard.challengerEntries, mode, safeguard.hours),
                      v0Summary: summarizeEntriesV2(safeguard.v0Entries, mode, safeguard.hours),
                      extendedHours: null,
                      lcb: decision ? decision.lcb : null,
                      stats: decision ? decision.stats : null,
                  }
                : null,
            review,
            search: {
                completedGenerations,
                skippedGenerations,
                evaluations,
                simHours: simHoursDone,
                cacheHits,
                truncatedByBudget: Boolean(searchTruncated),
                budgetStopReason,
                rounds: [{
                    roundSeed: optimizerSeed >>> 0,
                    completedGenerations,
                    skippedGenerations,
                    globalBestScore: incumbentFit.score,
                    diagnostics: roundDiagnostics,
                }],
                archiveUniqueCount: archive.size,
            },
            budget: {
                totalMs: budgetMs,
                overheadMs: overhead,
                displayReplayMs: Math.max(0, Number(displayReplayMs) || 0),
                usableMs,
                actualElapsedMs: nowEnd - startWall,
                idleMs: Math.max(0, usableEnd - nowEnd),
                searchElapsedMs: (phaseTimes.searchEnd ?? nowEnd) - phaseTimes.searchStart,
                reviewElapsedMs: phaseTimes.reviewStart !== null ? (phaseTimes.reviewEnd ?? nowEnd) - phaseTimes.reviewStart : 0,
                safeguardElapsedMs: phaseTimes.safeguardStart !== null ? (phaseTimes.safeguardEnd ?? nowEnd) - phaseTimes.safeguardStart : 0,
            },
            logs: logs.slice(),
        };
    };

    // ================= PHASE 3a: Diverse Tournament (Disjoint Seeds) =================
    const elites = isV3
        ? selectTournamentElites(Array.from(archive.values()), centerKey, 8, 2)
        : selectDiverseElites(Array.from(archive.values()), centerKey, 6, 2);
    if (elites.length === 0) {
        return buildResult({
            recommendationVector: centerVector.slice(),
            fallbackReason: "no valid challenger candidate found; keep v0",
            budgetStopReason: "no_candidate",
        });
    }
    const searchBest = {
        vector: elites[0].vector.slice(),
        searchScore: elites[0].score,
        searchAvgEph: elites[0].avgEph,
    };

    phaseTimes.reviewStart = now();
    report("review", { phaseLabel: `top-${elites.length}-tournament` }, true);
    const remMsForP3 = Math.max(0, usableEnd - now());
    const remSimHForP3 = msPerSimHour > 0 ? remMsForP3 / msPerSimHour : 1000;
    let tournSeeds;
    let tournHours;
    let reviewCandidates;

    if (isV3) {
        const r1Count = Math.min(6, seedPools.tournament.length);
        const r2Count = Math.min(10, Math.max(0, seedPools.tournament.length - r1Count));
        const r1Seeds = seedPools.tournament.slice(0, r1Count);
        const r2Seeds = seedPools.tournament.slice(r1Count, r1Count + r2Count);
        const tournBudgetSimH = Math.min(remSimHForP3 * 0.30, tournTargetSimH > 0 ? tournTargetSimH * 1.15 : remSimHForP3 * 0.30);
        const r2ElitesN = Math.min(3, elites.length);
        const totalCandSeeds = Math.max(1, elites.length * r1Count + r2ElitesN * r2Count);
        const minTH = mode === "dungeon" ? pilotHours : 15;
        const maxTH = tournMaxH;
        tournHours = Math.max(minTH, Math.min(maxTH, Math.floor(tournBudgetSimH / totalCandSeeds)));
        tournSeeds = [...r1Seeds, ...r2Seeds];

        const r1Res = await evalMatrix(elites.map((e) => e.idxVec), r1Seeds, tournHours, { continuousPlanetScreen: false });
        const r1List = r1Res
            .map((r, i) => ({
                key: elites[i].key,
                enrollOrder: elites[i].enrollOrder,
                idxVec: elites[i].idxVec,
                vector: elites[i].vector,
                searchScore: elites[i].score,
                searchAvgEph: elites[i].avgEph,
                r1Entries: r.entries,
                r1Score: r.fit.isCrash ? null : r.fit.score,
                reviewScore: r.fit.isCrash ? null : r.fit.score,
                reviewAvgEph: r.fit.avgEph,
                reviewClears: r.fit.totalClears,
                reviewWipes: r.fit.totalWipes,
                valid: !r.fit.isCrash && Number.isFinite(r.fit.score),
            }))
            .sort((a, b) => (b.valid ? 1 : 0) - (a.valid ? 1 : 0) || (b.r1Score ?? -Infinity) - (a.r1Score ?? -Infinity) || a.enrollOrder - b.enrollOrder);

        const finalists = r1List.filter((c) => c.valid).slice(0, r2ElitesN);
        if (finalists.length > 0 && r2Seeds.length > 0) {
            report("review", { phaseLabel: `top-${finalists.length}-final` }, true);
            const r2Res = await evalMatrix(finalists.map((f) => f.idxVec), r2Seeds, tournHours, { continuousPlanetScreen: false });
            for (let k = 0; k < finalists.length; k++) {
                const rr = r2Res[k];
                const pooledFit = calcFitnessV2(
                    [...finalists[k].r1Entries, ...rr.entries],
                    { mode, hours: tournHours, continuousDungeon: true, continuousPlanetScreen: false }
                );
                finalists[k].reviewScore = pooledFit.isCrash ? null : pooledFit.score;
                finalists[k].reviewAvgEph = pooledFit.avgEph;
                finalists[k].reviewClears = pooledFit.totalClears;
                finalists[k].reviewWipes = pooledFit.totalWipes;
                finalists[k].valid = !pooledFit.isCrash && Number.isFinite(pooledFit.score);
                finalists[k].finalRound = 2;
            }
        }
        reviewCandidates = r1List.sort(
            (a, b) =>
                (b.finalRound || 1) - (a.finalRound || 1) ||
                (b.valid ? 1 : 0) - (a.valid ? 1 : 0) ||
                (b.reviewScore ?? -Infinity) - (a.reviewScore ?? -Infinity) ||
                a.enrollOrder - b.enrollOrder
        );
    } else {
        const tournSimH = remSimHForP3 * 0.30;
        tournSeeds = seedPools.tournament.slice(0, Math.min(W, seedPools.tournament.length));
        tournHours = Math.max(
            mode === "dungeon" ? pilotHours : 15,
            Math.min(mode === "dungeon" ? 90 : 45, Math.floor(tournSimH / Math.max(1, elites.length * tournSeeds.length)))
        );
        const tournRes = await evalMatrix(elites.map((e) => e.idxVec), tournSeeds, tournHours, { continuousPlanetScreen: false });
        reviewCandidates = tournRes
            .map((r, i) => ({
                key: elites[i].key,
                enrollOrder: elites[i].enrollOrder,
                idxVec: elites[i].idxVec,
                vector: elites[i].vector,
                searchScore: elites[i].score,
                searchAvgEph: elites[i].avgEph,
                reviewScore: r.fit.isCrash ? null : r.fit.score,
                reviewAvgEph: r.fit.avgEph,
                reviewClears: r.fit.totalClears,
                reviewWipes: r.fit.totalWipes,
                valid: !r.fit.isCrash && Number.isFinite(r.fit.score),
            }))
            .sort((a, b) => (b.valid ? 1 : 0) - (a.valid ? 1 : 0) || (b.reviewScore ?? -Infinity) - (a.reviewScore ?? -Infinity) || a.enrollOrder - b.enrollOrder);
    }

    const challenger = reviewCandidates.find((c) => c.valid) || null;
    phaseTimes.reviewEnd = now();
    const reviewInfo = {
        seeds: tournSeeds.slice(),
        hours: tournHours,
        candidates: reviewCandidates.map(({ idxVec, r1Entries, ...rest }) => rest),
    };
    if (!challenger) {
        return buildResult({
            searchBest,
            review: reviewInfo,
            recommendationVector: centerVector.slice(),
            fallbackReason: "tournament review failed for every candidate",
            budgetStopReason: "review_failed",
        });
    }

    // ================= PHASE 3b: High-Power Fixed-n Disjoint Safeguard =================
    phaseTimes.safeguardStart = now();
    const remMsGuard = Math.max(0, usableEnd - now());
    const remSimHGuard = msPerSimHour > 0 ? remMsGuard / msPerSimHour : 1000;
    // Use n=24 when we have enough budget, else n=12
    let guardN = Math.min(seedPools.safeguard.length, (isV3 ? remSimHGuard * 0.92 : remSimHGuard) >= 2 * 24 * minGuardH ? 24 : Math.min(12, W));
    guardN = Math.max(4, guardN);
    let guardHours = Math.floor((isV3 ? remSimHGuard * 0.92 : remSimHGuard) / Math.max(1, 2 * guardN));
    if (mode === "planet" && sigmaDiff1h > 0) {
        // Cap early on low-noise planets once SE_diff <= 0.08 EPH
        const capH = Math.ceil((sigmaDiff1h / 0.08) ** 2 / Math.max(1, guardN));
        guardHours = Math.min(guardHours, Math.max(45, capH));
    }
    guardHours = Math.max(minGuardH, Math.min(480, guardHours));
    const guardSeeds = seedPools.safeguard.slice(0, guardN);

    report("safeguard", { phaseLabel: `${guardN}x${guardHours}h` }, true);
    const guardRes = await evalMatrix(
        [challenger.idxVec, centerIdx],
        guardSeeds,
        guardHours,
        { continuousPlanetScreen: false }
    );
    phaseTimes.safeguardEnd = now();

    const cItem = guardRes[0];
    const bItem = guardRes[1];
    const safeguard = {
        seeds: guardSeeds,
        hours: guardHours,
        challengerEntries: cItem.entries,
        v0Entries: bItem.entries,
        challengerFit: cItem.fit,
        v0Fit: bItem.fit,
        challengerScores: cItem.fit.perSeedScores,
        v0Scores: bItem.fit.perSeedScores,
    };

    let decision;
    if (cItem.fit.isCrash || bItem.fit.isCrash) {
        decision = { keptV0: true, reason: "safeguard evaluation invalid; keep v0", lcb: null, gain: null, stats: null };
    } else if (mode === "dungeon" && bItem.fit.totalWipes === 0 && cItem.fit.totalWipes > 0) {
        const stats = pairedStats(cItem.fit.perSeedScores, bItem.fit.perSeedScores, true);
        decision = { keptV0: true, reason: `challenger wiped ${cItem.fit.totalWipes}x vs v0 0x; keep v0`, lcb: stats.lcb, gain: stats.meanDiff, stats };
    } else {
        const stats = pairedStats(cItem.fit.perSeedScores, bItem.fit.perSeedScores, true);
        if (stats.lcb > 0) {
            decision = {
                keptV0: false,
                reason: `paired lower bound ${stats.lcb.toFixed(4)} > 0 (n=${stats.n}, alpha=0.05); adopt challenger`,
                lcb: stats.lcb,
                gain: stats.meanDiff,
                stats,
            };
        } else if (stats.meanDiff > 0) {
            decision = {
                keptV0: true,
                reason: `probable gain +${stats.meanDiff.toFixed(4)} (SE ${stats.se.toFixed(4)}, LCB95 ${stats.lcb.toFixed(4)} <= 0); keep v0`,
                lcb: stats.lcb,
                gain: stats.meanDiff,
                stats,
            };
        } else {
            decision = {
                keptV0: true,
                reason: `paired mean diff ${stats.meanDiff.toFixed(4)} <= 0 (LCB95 ${stats.lcb.toFixed(4)}); keep v0`,
                lcb: stats.lcb,
                gain: stats.meanDiff,
                stats,
            };
        }
    }

    report("done", { bestScore: decision.keptV0 ? bItem.fit.score : cItem.fit.score }, true);
    return buildResult({
        challenger,
        searchBest,
        review: reviewInfo,
        safeguard,
        decision,
        recommendationVector: decision.keptV0 ? centerVector.slice() : challenger.vector.slice(),
    });
}
