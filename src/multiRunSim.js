/**
 * Multi-run simulation seed resolution and exact `simResult` merging.
 * Enables running e.g. 24h × 10 runs in parallel across CPU cores to eliminate RNG noise
 * while supporting deterministic fixed-seed replay (default seed 2026).
 */

export const DEFAULT_SIMULATION_SEED = 2026;
export const MAX_SIMULATION_RUNS = 500;
const MAX_MERGED_WIPE_EVENTS = 200;

function defaultRandomUint32() {
    if (globalThis.crypto?.getRandomValues) {
        return globalThis.crypto.getRandomValues(new Uint32Array(1))[0] >>> 0;
    }
    return Math.floor(Math.random() * 0x100000000) >>> 0;
}

export function normalizeRunCount(runs) {
    const n = Math.floor(Number(runs));
    if (!Number.isFinite(n) || n < 1) return 1;
    return Math.min(MAX_SIMULATION_RUNS, n);
}

export function normalizeSeed(seed, fallback = DEFAULT_SIMULATION_SEED) {
    if (seed === "" || seed === null || seed === undefined) {
        return fallback >>> 0;
    }
    const n = Number(seed);
    if (!Number.isFinite(n)) return fallback >>> 0;
    return (Math.trunc(n) >>> 0);
}

export function resolveRunSeeds({
    runs = 1,
    useFixedSeed = true,
    baseSeed = DEFAULT_SIMULATION_SEED,
    randomUint32 = defaultRandomUint32,
} = {}) {
    const count = normalizeRunCount(runs);
    if (useFixedSeed) {
        const start = normalizeSeed(baseSeed);
        return Array.from({ length: count }, (_, idx) => (start + idx) >>> 0);
    }
    return Array.from({ length: count }, () => randomUint32() >>> 0);
}

function addNumericMap(target, source) {
    if (!source || typeof source !== "object") return;
    for (const [key, value] of Object.entries(source)) {
        const num = Number(value) || 0;
        target[key] = (target[key] || 0) + num;
    }
}

function addNestedMap(target, source, depth) {
    if (!source || typeof source !== "object") return;
    for (const [key, value] of Object.entries(source)) {
        if (depth <= 1) {
            target[key] = (target[key] || 0) + (Number(value) || 0);
        } else if (value && typeof value === "object") {
            if (!target[key] || typeof target[key] !== "object") {
                target[key] = {};
            }
            addNestedMap(target[key], value, depth - 1);
        }
    }
}

export function mergeSimResults(results, meta = null) {
    if (!Array.isArray(results) || results.length === 0) {
        throw new Error("mergeSimResults requires at least one simulation result.");
    }
    if (results.length === 1) {
        const single = structuredClone(results[0]);
        if (meta) single.multiRunMeta = meta;
        return single;
    }

    const first = results[0];
    const merged = {
        deaths: {},
        experienceGained: {},
        encounters: 0,
        attacks: {},
        consumablesUsed: {},
        hitpointsGained: {},
        manapointsGained: {},
        debuffOnLevelGap: structuredClone(first.debuffOnLevelGap ?? {}),
        dropRateMultiplier: structuredClone(first.dropRateMultiplier ?? {}),
        rareFindMultiplier: structuredClone(first.rareFindMultiplier ?? {}),
        combatDropQuantity: structuredClone(first.combatDropQuantity ?? {}),
        playerRanOutOfMana: {
            player1: false,
            player2: false,
            player3: false,
            player4: false,
            player5: false,
            ...structuredClone(first.playerRanOutOfMana ?? {}),
        },
        playerRanOutOfManaTime: {},
        manaUsed: {},
        timeSpentAlive: [],
        bossSpawns: [],
        hitpointsSpent: {},
        zoneName: first.zoneName,
        difficultyTier: first.difficultyTier,
        labyrinthName: first.labyrinthName,
        roomLevel: first.roomLevel,
        isDungeon: Boolean(first.isDungeon),
        isLabyrinth: Boolean(first.isLabyrinth),
        dungeonsCompleted: 0,
        dungeonsFailed: 0,
        maxWaveReached: 0,
        numberOfPlayers: first.numberOfPlayers,
        maxEnrageStack: 0,
        minDungenonTime: 0,
        maxDungenonTime: 0,
        lastDungeonFinishTime: 0,
        lastEncounterFinishTime: 0,
        labyAttemptCount: 0,
        wipeEvents: [],
        timeSeriesData: structuredClone(first.timeSeriesData ?? { timestamps: [], players: {} }),
        simulatedTime: 0,
        ...(first.testServer !== undefined ? { testServer: first.testServer } : {}),
    };

    const aliveByName = new Map();
    const bossSpawnSet = new Set();

    for (let idx = 0; idx < results.length; idx++) {
        const res = results[idx];
        if (!res || typeof res !== "object") continue;

        merged.simulatedTime += Number(res.simulatedTime) || 0;
        merged.encounters += Number(res.encounters) || 0;
        merged.dungeonsCompleted += Number(res.dungeonsCompleted) || 0;
        merged.dungeonsFailed += Number(res.dungeonsFailed) || 0;
        merged.labyAttemptCount += Number(res.labyAttemptCount) || 0;

        const lastDungeon = Number(res.lastDungeonFinishTime) || 0;
        if (lastDungeon > 0) merged.lastDungeonFinishTime += lastDungeon;
        const lastEncounter = Number(res.lastEncounterFinishTime) || 0;
        if (lastEncounter > 0) merged.lastEncounterFinishTime += lastEncounter;

        merged.maxWaveReached = Math.max(merged.maxWaveReached, Number(res.maxWaveReached) || 0);
        merged.maxEnrageStack = Math.max(merged.maxEnrageStack, Number(res.maxEnrageStack) || 0);
        merged.maxDungenonTime = Math.max(merged.maxDungenonTime, Number(res.maxDungenonTime) || 0);

        const minDungeon = Number(res.minDungenonTime) || 0;
        if (minDungeon > 0 && (merged.minDungenonTime === 0 || minDungeon < merged.minDungenonTime)) {
            merged.minDungenonTime = minDungeon;
        }

        if (res.playerRanOutOfMana && typeof res.playerRanOutOfMana === "object") {
            for (const [playerKey, ranOut] of Object.entries(res.playerRanOutOfMana)) {
                merged.playerRanOutOfMana[playerKey] = Boolean(merged.playerRanOutOfMana[playerKey] || ranOut);
            }
        }

        if (res.playerRanOutOfManaTime && typeof res.playerRanOutOfManaTime === "object") {
            for (const [playerKey, info] of Object.entries(res.playerRanOutOfManaTime)) {
                if (!info || typeof info !== "object") continue;
                const prev = merged.playerRanOutOfManaTime[playerKey] || {
                    isOutOfMana: false,
                    startTimeForOutOfMana: 0,
                    totalTimeForOutOfMana: 0,
                };
                prev.isOutOfMana = Boolean(prev.isOutOfMana || info.isOutOfMana);
                prev.totalTimeForOutOfMana += Number(info.totalTimeForOutOfMana) || 0;
                merged.playerRanOutOfManaTime[playerKey] = prev;
            }
        }

        addNumericMap(merged.deaths, res.deaths);
        addNestedMap(merged.experienceGained, res.experienceGained, 2);
        addNestedMap(merged.consumablesUsed, res.consumablesUsed, 2);
        addNestedMap(merged.hitpointsGained, res.hitpointsGained, 2);
        addNestedMap(merged.manapointsGained, res.manapointsGained, 2);
        addNestedMap(merged.manaUsed, res.manaUsed, 2);
        addNestedMap(merged.hitpointsSpent, res.hitpointsSpent, 2);
        addNestedMap(merged.attacks, res.attacks, 4);

        if (Array.isArray(res.timeSpentAlive)) {
            for (const entry of res.timeSpentAlive) {
                if (!entry?.name) continue;
                const prev = aliveByName.get(entry.name);
                if (!prev) {
                    const copy = {
                        name: entry.name,
                        timeSpentAlive: Number(entry.timeSpentAlive) || 0,
                        spawnedAt: Number(entry.spawnedAt) || 0,
                        alive: Boolean(entry.alive),
                        count: Number(entry.count) || 0,
                    };
                    aliveByName.set(entry.name, copy);
                    merged.timeSpentAlive.push(copy);
                } else {
                    prev.timeSpentAlive += Number(entry.timeSpentAlive) || 0;
                    prev.count += Number(entry.count) || 0;
                }
            }
        }

        if (Array.isArray(res.bossSpawns)) {
            for (const spawn of res.bossSpawns) {
                if (!bossSpawnSet.has(spawn)) {
                    bossSpawnSet.add(spawn);
                    merged.bossSpawns.push(spawn);
                }
            }
        }

        if (Array.isArray(res.wipeEvents) && merged.wipeEvents.length < MAX_MERGED_WIPE_EVENTS) {
            for (const ev of res.wipeEvents) {
                if (merged.wipeEvents.length >= MAX_MERGED_WIPE_EVENTS) break;
                merged.wipeEvents.push({
                    ...structuredClone(ev),
                    runIndex: idx + 1,
                });
            }
        }
    }

    merged.multiRunMeta = {
        runs: results.length,
        ...(meta || {}),
    };
    return merged;
}
