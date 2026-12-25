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

const entryFile = path.join(benchDir, "verify-talisman-opt-entry.js");
fs.writeFileSync(
    entryFile,
    [
        `export * from "../src/talismanOptimizer.js";`,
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
        module: {
            parser: { javascript: { worker: false } },
            rules: [{ oneOf: [{ test: /\.wasm$/, type: "asset/resource" }, { resourceQuery: /asset/, type: "asset/resource" }] }],
        },
        output: { path: benchDir, filename: "verify-talisman-opt.cjs", library: { type: "commonjs2" } },
    });
    compiler.run((err, stats) =>
        compiler.close(() =>
            err || stats.hasErrors() ? reject(err || new Error(stats.toString({ all: false, errors: true }))) : resolve()
        )
    );
});

const mod = require(path.join(benchDir, "verify-talisman-opt.cjs"));

// 1. Modifier filter & weapon style recommendation
const validMods = mod.getValidCombatModifiers();
assert.ok(validMods.length >= 40, `Expected >=40 valid combat modifiers, got ${validMods.length}`);
for (const excluded of mod.EXCLUDED_EXPERIENCE_MODIFIER_HRIDS) {
    assert.ok(!validMods.some((m) => m.hrid === excluded), `Excluded modifier leaked: ${excluded}`);
}
assert.ok(validMods.some((m) => m.hrid === "/talisman_modifiers/combat_experience"));

const magicRec = mod.getRecommendedOffenseModifiers({
    combatStyleHrid: "/combat_styles/magic",
    damageType: "/damage_types/water",
});
assert.ok(magicRec.includes("/talisman_modifiers/magic_damage"));
assert.ok(!magicRec.includes("/talisman_modifiers/melee_damage"));
assert.ok(!magicRec.includes("/talisman_modifiers/ranged_damage"));
console.log("PASS modifier filtering and weapon-style recommendations");

// 2. Single-modifier tests & exact combination cap
const fiveNormals = [
    "/talisman_modifiers/auto_attack_damage",
    "/talisman_modifiers/ability_damage",
    "/talisman_modifiers/attack_speed",
    "/talisman_modifiers/critical_rate",
    "/talisman_modifiers/critical_damage",
];
const singles = mod.generateSingleModifierTests(fiveNormals, 6);
assert.equal(singles.length, 5);
const capped = mod.generateExactCombinations({
    modifierHrids: validMods.slice(0, 12).map((m) => m.hrid),
    slotCount: 3,
    grade: 6,
    allowNormalRepeat: true,
    maxCombinations: 50,
});
assert.ok(capped.capped && capped.totalCount === 50);
console.log("PASS single-modifier and exact combination cap checks");

// 3. Real c1 WASM smoke run with talismans on smelly_planet (deterministic seed replay)
const manifest = JSON.parse(fs.readFileSync(path.join(root, ".wasm-build/manifest.json"), "utf8"));
const wasmBytes = fs.readFileSync(path.join(root, ".wasm-build/pkg/combat_wasm_bg.wasm"));
const liveDataStr = fs.readFileSync(path.join(root, ".wasm-build/data/combat-data.json"), "utf8");
const glue = await import(pathToFileURL(path.join(root, ".wasm-build/pkg/combat_wasm.js")).href);
await glue.default({ module_or_path: wasmBytes });
const engine = new glue.PrototypeEngine(liveDataStr, manifest.dataFingerprint);

const fixtureRaw = JSON.parse(fs.readFileSync("C:\\Users\\shiyue\\Desktop\\水水自 盾.txt", "utf8"));
const p1 = JSON.parse(fixtureRaw["1"]);
p1.hrid = "player1";

function runWithTalismans(slots) {
    const clone = structuredClone(p1);
    clone.talismans = {
        belt: { hrid: "/items/orions_belt", enhancementLevel: 0 },
        slots: slots.map((entry, idx) => ({
            slotIndex: idx + 1,
            talismanTypeHrid: "/talisman_types/combat",
            modifiers: entry.modifiers,
        })),
    };
    const req = mod.normalizeSimulationRequest({
        players: [clone],
        zone: { zoneHrid: "/actions/combat/smelly_planet", difficultyTier: 0 },
        labyrinth: null,
        simulationTimeLimit: 2 * 3600 * 1e9,
        extra: { testServer: false, enableHpMpVisualization: false },
    }, 20261206);
    const sim = engine.create_simulation(JSON.stringify(req));
    try {
        while (!sim.done()) sim.advance(10000);
        return mod.extractSimMetrics(JSON.parse(sim.finish()).result, "player1");
    } finally {
        sim.free();
    }
}

const empty = runWithTalismans([]);
const boosted = runWithTalismans([
    { modifiers: [{ hrid: "/talisman_modifiers/magic_damage", grade: 6 }, { hrid: "/talisman_modifiers/cast_speed", grade: 6 }] },
]);
const replay = runWithTalismans([
    { modifiers: [{ hrid: "/talisman_modifiers/magic_damage", grade: 6 }, { hrid: "/talisman_modifiers/cast_speed", grade: 6 }] },
]);
assert.equal(boosted.dps, replay.dps, "Fixed seed replay must be deterministic");
assert.ok(boosted.dps > 0 && empty.dps > 0);
console.log(`PASS WASM talisman run deterministic: empty DPS=${empty.dps.toFixed(1)}, boosted DPS=${boosted.dps.toFixed(1)}`);
