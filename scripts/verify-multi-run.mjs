import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

const require = createRequire(import.meta.url);
const webpack = require("webpack");
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const benchDir = path.join(root, ".bench");
fs.mkdirSync(benchDir, { recursive: true });

const entryFile = path.join(benchDir, "verify-multi-run-entry.js");
fs.writeFileSync(
    entryFile,
    [
        `export * from "../src/multiRunSim.js";`,
        `export { normalizeSimulationRequest } from "../src/rustSimulationInput.js";`,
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
        output: { path: benchDir, filename: "verify-multi-run.cjs", library: { type: "commonjs2" } },
    });
    compiler.run((err, stats) =>
        compiler.close(() =>
            err || stats.hasErrors() ? reject(err || new Error(stats.toString({ all: false, errors: true }))) : resolve()
        )
    );
});

const mod = require(path.join(benchDir, "verify-multi-run.cjs"));

// 1. Seed resolution
assert.deepEqual(mod.resolveRunSeeds({ runs: 1, useFixedSeed: true, baseSeed: 2026 }), [2026]);
assert.deepEqual(mod.resolveRunSeeds({ runs: 5, useFixedSeed: true, baseSeed: 2026 }), [2026, 2027, 2028, 2029, 2030]);
assert.deepEqual(mod.resolveRunSeeds({ runs: 2, useFixedSeed: true, baseSeed: 0xffffffff }), [0xffffffff, 0]);
assert.equal(mod.resolveRunSeeds({ runs: 3, useFixedSeed: false, randomUint32: () => 123 }).length, 3);
assert.equal(mod.normalizeRunCount(0), 1);
assert.equal(mod.normalizeRunCount(999), 500);
console.log("PASS resolveRunSeeds & normalizeRunCount");

// 2. Real c1 WASM 24h x 3 merge math + deterministic replay
const manifest = JSON.parse(fs.readFileSync(path.join(root, ".wasm-build/manifest.json"), "utf8"));
const glue = await import(pathToFileURL(path.join(root, ".wasm-build/pkg/combat_wasm.js")).href);
await glue.default({ module_or_path: fs.readFileSync(path.join(root, ".wasm-build/pkg/combat_wasm_bg.wasm")) });
const engine = new glue.PrototypeEngine(fs.readFileSync(path.join(root, ".wasm-build/data/combat-data.json"), "utf8"), manifest.dataFingerprint);

const raw = JSON.parse(fs.readFileSync("C:\\Users\\shiyue\\Desktop\\水水自 盾.txt", "utf8"));
const players = ["1", "2", "3", "4"].map((s) => {
    const p = JSON.parse(raw[s]);
    p.hrid = `player${s}`;
    return p;
});

function runOne(seed, hours = 24) {
    const input = mod.normalizeSimulationRequest({
        players,
        zone: { zoneHrid: "/actions/combat/constellation_temple", difficultyTier: 0 },
        labyrinth: null,
        simulationTimeLimit: hours * 3600 * 1e9,
        extra: { testServer: false, enableHpMpVisualization: false },
    }, seed);
    const sim = engine.create_simulation(JSON.stringify(input));
    try {
        while (!sim.done()) sim.advance(10000);
        return JSON.parse(sim.finish()).result;
    } finally {
        sim.free();
    }
}

const seeds = mod.resolveRunSeeds({ runs: 3, useFixedSeed: true, baseSeed: 2026 });
const runs = seeds.map((s) => runOne(s, 24));
const merged = mod.mergeSimResults(runs, { runs: 3, useFixedSeed: true, baseSeed: 2026, seeds });
const mergedReplay = mod.mergeSimResults(seeds.map((s) => runOne(s, 24)), { runs: 3, useFixedSeed: true, baseSeed: 2026, seeds });

assert.equal(merged.simulatedTime, runs.reduce((a, r) => a + r.simulatedTime, 0));
assert.equal(merged.dungeonsCompleted, runs.reduce((a, r) => a + r.dungeonsCompleted, 0));
assert.equal(merged.dungeonsFailed, runs.reduce((a, r) => a + r.dungeonsFailed, 0));
assert.equal(merged.lastDungeonFinishTime, runs.reduce((a, r) => a + r.lastDungeonFinishTime, 0));
assert.equal(merged.deaths["/monsters/draco"], runs.reduce((a, r) => a + (r.deaths["/monsters/draco"] || 0), 0));
assert.ok(
    Math.abs(
        merged.experienceGained.player1.magic -
        runs.reduce((a, r) => a + (r.experienceGained.player1?.magic || 0), 0)
    ) < 1e-6
);
assert.ok(
    Math.abs(
        merged.consumablesUsed.player1["/items/ultra_magic_coffee"] -
        runs.reduce((a, r) => a + (r.consumablesUsed.player1?.["/items/ultra_magic_coffee"] || 0), 0)
    ) < 1e-6
);
assert.equal(merged.multiRunMeta.runs, 3);
assert.equal(JSON.stringify(merged), JSON.stringify(mergedReplay), "Merged fixed-seed replay must match exactly");
const avgMin = (merged.lastDungeonFinishTime / 60e9) / merged.dungeonsCompleted;
console.log(`PASS 24h x 3 merged exact & deterministic: completed=${merged.dungeonsCompleted} failed=${merged.dungeonsFailed} avgMin=${avgMin.toFixed(2)}`);
