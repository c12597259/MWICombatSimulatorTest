import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

const require = createRequire(import.meta.url);
const webpack = require("webpack");
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const benchDir = path.join(root, ".bench");
fs.mkdirSync(benchDir, { recursive: true });

const FIXTURE_PATH = "C:\\Users\\shiyue\\Desktop\\水水自 盾.txt";
const ONE_MINUTE = 60 * 1e9;
const ONE_HOUR = 3600 * 1e9;
const ZONE_HRID = "/actions/combat/constellation_temple";

// Bundle pure JS modules cleanly via webpack so JSON imports match browser exactly.
const entryFile = path.join(benchDir, "verify-constellation-entry.js");
fs.writeFileSync(
    entryFile,
    [
        `export { normalizeSimulationRequest } from "../src/rustSimulationInput.js";`,
        `export { loadMarketDataObject, getPricesMap, resolveItemPrice, getTaxFactor } from "../src/marketPrices.js";`,
        `export { computeProfitSummary } from "../src/profitDisplay.js";`,
        `export { calculatePlayerBuildScore, formatScoreValue } from "../src/buildScore.js";`,
        `export { normalizeTalismans } from "../src/talismans.js";`,
    ].join("\n"),
    "utf8"
);

await new Promise((resolve, reject) => {
    const compiler = webpack({
        mode: "development",
        target: "node",
        devtool: false,
        context: root,
        entry: entryFile,
        output: { path: benchDir, filename: "verify-constellation.cjs", library: { type: "commonjs2" } },
    });
    compiler.run((err, stats) =>
        compiler.close(() =>
            err || stats.hasErrors() ? reject(err || new Error(stats.toString({ all: false, errors: true }))) : resolve()
        )
    );
});

const helpers = require(path.join(benchDir, "verify-constellation.cjs"));

// Load c1 compiled WASM engine (live data profile: testServer = false)
const manifest = JSON.parse(fs.readFileSync(path.join(root, ".wasm-build/manifest.json"), "utf8"));
const wasmBytes = fs.readFileSync(path.join(root, ".wasm-build/pkg/combat_wasm_bg.wasm"));
const liveDataStr = fs.readFileSync(path.join(root, ".wasm-build/data/combat-data.json"), "utf8");
const glue = await import(pathToFileURL(path.join(root, ".wasm-build/pkg/combat_wasm.js")).href);
await glue.default({ module_or_path: wasmBytes });
const engine = new glue.PrototypeEngine(liveDataStr, manifest.dataFingerprint);

// Load party fixture
const fixtureRaw = JSON.parse(fs.readFileSync(FIXTURE_PATH, "utf8"));
const players = [];
for (const slot of ["1", "2", "3", "4", "5"]) {
    if (!fixtureRaw[slot]) continue;
    const p = typeof fixtureRaw[slot] === "string" ? JSON.parse(fixtureRaw[slot]) : fixtureRaw[slot];
    const hasEquip = Array.isArray(p.player?.equipment) && p.player.equipment.some((e) => Boolean(e?.itemHrid));
    const hasLevel = ["attack", "melee", "ranged", "magic", "defense", "stamina", "intelligence"].some((s) => Number(p.player?.[`${s}Level`]) > 1);
    if (!hasEquip && !hasLevel) {
        console.log(`  Skipping empty slot player${slot}`);
        continue;
    }
    p.hrid = `player${slot}`;
    players.push(p);
}
console.log(`Loaded ${players.length} players from ${FIXTURE_PATH}`);

// Inspect fixture guild buffs / talismans / abilities briefly
for (const p of players) {
    const t = helpers.normalizeTalismans(p);
    const activeSlots = t.slots.filter((s) => s.modifiers.length > 0).length;
    console.log(`  ${p.hrid}: belt=${t.belt.hrid || "none"}+${t.belt.enhancementLevel}, activeTalismanSlots=${activeSlots}, shrines=${JSON.stringify(p.guildCombatBuffLevels)}`);
}

// Fetch live market prices (gracefully skip if offline)
let marketLoaded = false;
for (const url of [
    "https://www.milkywayidle.com/game_data/marketplace.json",
    "https://www.milkywayidlecn.com/game_data/marketplace.json",
]) {
    try {
        const res = await fetch(url);
        if (res.ok) {
            const payload = await res.json();
            marketLoaded = helpers.loadMarketDataObject(payload.marketData || payload, { sourceUrl: url });
            console.log(`Market prices loaded from ${url} (${Object.keys(payload.marketData || payload).length} items)`);
            break;
        }
    } catch (e) {
        console.warn(`Market fetch skipped for ${url}: ${e.message}`);
    }
}

// Build score report for all 5 players
console.log("\n=== 战力打造分 (Build Score) ===");
for (const p of players) {
    const s = helpers.calculatePlayerBuildScore(p);
    console.log(
        `  ${p.hrid}: total=${helpers.formatScoreValue(s.total)}  house=${helpers.formatScoreValue(s.house)}  ability=${helpers.formatScoreValue(s.ability)}  equip=${helpers.formatScoreValue(s.equipment)}  shrine=${helpers.formatScoreValue(s.shrine)}`
    );
}

function runDungeonSim(hours, seed) {
    const req = {
        players,
        zone: { zoneHrid: ZONE_HRID, difficultyTier: 0 },
        labyrinth: null,
        simulationTimeLimit: hours * ONE_HOUR,
        extra: { testServer: false, enableHpMpVisualization: false },
    };
    const input = helpers.normalizeSimulationRequest(req, seed);
    const t0 = performance.now();
    const sim = engine.create_simulation(JSON.stringify(input));
    while (!sim.done()) {
        sim.advance(10000);
    }
    const output = JSON.parse(sim.finish());
    sim.free();
    const elapsedMs = performance.now() - t0;
    const result = output.result;
    const simMinutes = result.simulatedTime / ONE_MINUTE;
    const completions = result.dungeonsCompleted || 0;
    const failures = result.dungeonsFailed || 0;
    const avgMin = completions > 0 ? simMinutes / completions : Infinity;
    const avgMinExclFail = completions > 0 && result.dungeonTimeSpentOnCompletions
        ? (result.dungeonTimeSpentOnCompletions / ONE_MINUTE) / completions
        : null;
    const playerDeaths = Object.fromEntries(
        players.map((p) => [p.hrid, result.deaths?.[p.hrid] || 0])
    );
    return { hours, seed, elapsedMs, completions, failures, simMinutes, avgMin, avgMinExclFail, playerDeaths, result };
}

console.log(`\n=== 星座神殿 T0 (${ZONE_HRID}) 模拟验证 ===`);
for (const hours of [240, 2400]) {
    const r = runDungeonSim(hours, 20261226);
    console.log(
        `  [${hours}h] seed=${r.seed} wall=${(r.elapsedMs / 1000).toFixed(2)}s completions=${r.completions} failed=${r.failures} avgMin(total/completed)=${r.avgMin.toFixed(2)} min deaths=${JSON.stringify(r.playerDeaths)}`
    );
    if (marketLoaded) {
        const profit = helpers.computeProfitSummary(r.result, "player1", { dropSetting: "bid", consumableSetting: "ask" });
        console.log(
            `    [player1 24h] 期望日利=${(profit.dailyNoRngRevenue / 1e6).toFixed(2)}M  吃喝消耗=${(profit.dailyExpenses / 1e6).toFixed(2)}M  期望利润=${(profit.dailyNoRngProfit / 1e6).toFixed(2)}M  税后期望日利=${(profit.dailyNoRngAfterTaxProfit / 1e6).toFixed(2)}M`
        );
    }
}
