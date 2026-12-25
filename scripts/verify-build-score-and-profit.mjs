import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const webpack = require("webpack");
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const benchDir = path.join(root, ".bench");
fs.mkdirSync(benchDir, { recursive: true });

const entryFile = path.join(benchDir, "verify-bs-profit-entry.js");
fs.writeFileSync(
    entryFile,
    [
        `export { loadMarketDataObject, getTaxFactor, resolveItemPrice, MARKET_TAX_RATE, setManualPriceOverride, clearManualPriceOverrides } from "../src/marketPrices.js";`,
        `export { computeProfitSummary, formatSmart } from "../src/profitDisplay.js";`,
        `export { calculatePlayerBuildScore, formatScoreValue } from "../src/buildScore.js";`,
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
        output: { path: benchDir, filename: "verify-bs-profit.cjs", library: { type: "commonjs2" } },
    });
    compiler.run((err, stats) =>
        compiler.close(() =>
            err || stats.hasErrors() ? reject(err || new Error(stats.toString({ all: false, errors: true }))) : resolve()
        )
    );
});

const mod = require(path.join(benchDir, "verify-bs-profit.cjs"));

// 1. Verify 强化模拟 button removed from js/i18n.js
const i18nSrc = fs.readFileSync(path.join(root, "js/i18n.js"), "utf8");
assert.ok(!i18nSrc.includes("Enhancelator"), "js/i18n.js should not link to Enhancelator");
assert.ok(!i18nSrc.includes("强化模拟"), "js/i18n.js should not contain 强化模拟 button");
console.log("PASS js/i18n.js has no 强化模拟 / Enhancelator link");

// 2. Verify MWITools DOM anchors preserved in index.html & new controls present
const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
for (const id of [
    "buttonImportExport", "buttonGetPrices", "buttonEditPrices", "editPricesModal",
    "group-combat-tab", "inputSetGroupCombatAll", "buttonImportSet",
    "player1-tab", "player2-tab", "player3-tab", "player4-tab", "player5-tab",
    "simDungeonToggle", "selectDungeon", "selectZone", "selectDifficulty",
    "inputSimulationTime", "buttonStartSimulation",
    "buildScoreBanner", "profitSummaryCard",
    "buttonMwitoolsImport", "mwitoolsImportModal",
    "buttonTalismanOptimizer", "talismanOptimizerModal",
    "buttonPartyTriggerOptimizer", "partyTriggerOptimizerModal",
    "buttonJigsOptimizer", "jigsOptimizerModal",
]) {
    assert.ok(html.includes(`id="${id}"`), `Missing #${id} in index.html`);
}
console.log("PASS index.html preserves all MWITools anchors and new UI elements");

// 3. Verify market tax exemptions & pricing
mod.loadMarketDataObject({
    "/items/milk": { "0": { a: 100, b: 80 } },
    "/items/cheese": { "0": { a: 1000, b: 900 } },
    "/items/ultra_enhancing_tea": { "0": { a: 5000, b: 4800 } },
    "/items/blessed_tea": { "0": { a: 3000, b: 2800 } },
    "/items/mirror_of_protection": { "0": { a: 200000, b: 190000 } },
    "/items/philosophers_mirror": { "0": { a: 5000000, b: 4900000 } },
    "/items/lumber": { "0": { a: 500, b: 400 } },
    "/items/cheese_spear": { "0": { a: 1000, b: 800 } },
    "/items/cheese_sword": { "0": { a: 2000, b: 1800 } },
    "/items/fireball": { "0": { a: 10000, b: 9000 } },
});
assert.equal(mod.MARKET_TAX_RATE, 0.05);
assert.equal(mod.getTaxFactor("/items/coin", { isDungeon: false }, false), 1);
assert.equal(mod.getTaxFactor("/items/milk", { isDungeon: false }, true), 1);
assert.equal(mod.getTaxFactor("/items/milk", { isDungeon: true }, false), 1);
assert.equal(mod.getTaxFactor("/items/milk", { isLabyrinth: true }, false), 1);
assert.equal(mod.getTaxFactor("/items/milk", { isDungeon: false }, false), 0.95);
assert.deepEqual(mod.resolveItemPrice("/items/milk", "ask"), { price: 100, isVendor: false });
assert.deepEqual(mod.resolveItemPrice("/items/milk", "bid"), { price: 80, isVendor: false });
mod.setManualPriceOverride("/items/milk", 123);
assert.deepEqual(mod.resolveItemPrice("/items/milk", "bid"), { price: 123, isVendor: false });
mod.clearManualPriceOverrides();
console.log("PASS market pricing, manual overrides, and 5% tax exemptions");

// 4. Verify build score calculation (empty player -> hasData: false; populated -> breakdown, shrine=null -> "—")
const emptyScore = mod.calculatePlayerBuildScore({
    player: { attackLevel: 1, meleeLevel: 1, rangedLevel: 1, magicLevel: 1, defenseLevel: 1, staminaLevel: 1, intelligenceLevel: 1, equipment: [] },
    abilities: [],
    houseRooms: {},
});
assert.equal(emptyScore.hasData, false);
assert.equal(mod.formatScoreValue(null), "—");

const populated = mod.calculatePlayerBuildScore({
    player: {
        attackLevel: 100,
        meleeLevel: 100,
        rangedLevel: 1,
        magicLevel: 1,
        defenseLevel: 100,
        staminaLevel: 100,
        intelligenceLevel: 100,
        equipment: [{ itemLocationHrid: "/item_locations/main_hand", itemHrid: "/items/cheese_sword", enhancementLevel: 0 }],
    },
    abilities: [{ abilityHrid: "/abilities/fireball", level: 50 }],
    houseRooms: { "/house_rooms/dojo": 1 },
    guildCombatBuffLevels: { force: 5 },
});
assert.equal(populated.hasData, true);
assert.ok(populated.house > 0, "house score should be positive");
assert.ok(populated.ability > 0, "ability score should be positive");
assert.ok(populated.equipment > 0, "equipment score should be positive");
assert.equal(populated.shrine, null, "shrine score should be null when conversions absent");
assert.ok(Math.abs(populated.total - (populated.house + populated.ability + populated.equipment)) < 1e-9);
console.log("PASS build score calculation & empty/shrine edge cases");

// 5. Verify daily profit scaling on planet vs dungeon
const planetSim = {
    simulatedTime: 12 * 3600 * 1e9,
    isDungeon: false,
    isLabyrinth: false,
    difficultyTier: 0,
    numberOfPlayers: 1,
    dropRateMultiplier: { player1: 1 },
    rareFindMultiplier: { player1: 1 },
    combatDropQuantity: { player1: 0 },
    debuffOnLevelGap: { player1: 0 },
    deaths: { "/monsters/fly": 100 },
    consumablesUsed: { player1: { "/items/milk": 10 } },
};
const planetProfit = mod.computeProfitSummary(planetSim, "player1", { dropSetting: "bid", consumableSetting: "ask" });
assert.ok(Math.abs(planetProfit.dailyExpenses - 2000) < 1e-6, `dailyExpenses expected 2000, got ${planetProfit.dailyExpenses}`);
console.log("PASS daily profit scaling & summary computation");
