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

const {
    COWBELL_BAG_FALLBACK_PRICE,
    calculateDungeonProfit,
    calculateDungeonProfitFromSimResult,
    computeDungeonTokenValues,
    getCraftingMaterialSettings,
    getDungeonDirectPrice,
} = await import("../src/dungeonProfit.js");
const { getRecommendedWorkerCount } = await import("../src/simulationWorkerPool.js");
const { runTriggerSearch } = await import("../src/triggerSearchCore.js");

test("dungeonProfit: clears, chest formula, direct reward scaling, and artisan+guzzling crafting", () => {
    const market = {
        "/items/mirror_of_protection": { "0": { a: 10000000, b: 9000000, p: 9500000 } },
        "/items/bag_of_10_cowbells": { "0": { a: 1500000, b: 1400000, p: 1450000 } },
        "/items/purity_rune": { "0": { a: 50000, b: 40000, p: 45000 } },
        "/items/chimerical_entry_key": { "0": { a: 100000, b: 80000, p: 90000 } },
        "/items/chimerical_chest_key": { "0": { a: 120000, b: 100000, p: 110000 } },
    };
    const res = calculateDungeonProfit({
        actionHrid: "/actions/combat/chimerical_den",
        difficultyTier: 2,
        partySize: 5,
        clearMinutes: 30,
        combatDropQuantity: 0.295,
        dailyConsumablesCost: 2_000_000,
        keySource: "market",
        buySide: "ask",
        sellSide: "bid",
        applyMarketTax: true,
        marketData: market,
    });
    assert.ok(res);
    assert.equal(res.clears, 48);
    assert.ok(Math.abs(res.normalPerRun - 1.295) < 1e-9);
    assert.ok(Math.abs(res.refinementPerRun - 1.295) < 1e-9);
    assert.ok(Math.abs(res.ticketQuantity - res.normalQuantity) < 1e-9);
    // Direct reward (purity_rune) in Toolkit mode scales by clears (48), not chest count (48 * 1.295).
    const purity = res.directRewards.find((d) => d.itemHrid === "/items/purity_rune");
    assert.ok(purity);
    assert.ok(Math.abs(purity.quantity - 48 * 0.049) < 1e-9);

    const perChest = calculateDungeonProfit({
        actionHrid: "/actions/combat/chimerical_den",
        difficultyTier: 2,
        partySize: 5,
        clearMinutes: 30,
        combatDropQuantity: 0.295,
        directRewardScaling: "per_chest",
        marketData: market,
    });
    const purityChest = perChest.directRewards.find((d) => d.itemHrid === "/items/purity_rune");
    assert.ok(Math.abs(purityChest.quantity - 48 * 1.295 * 0.049) < 1e-9);

    // Artisan Tea + Guzzling Pouch lowers materialMultiplier vs no tea.
    const noTea = getCraftingMaterialSettings({ useArtisanTea: false });
    const withTea = getCraftingMaterialSettings({ useArtisanTea: true, useGuzzlingPouch: true, guzzlingLevel: 10 });
    assert.equal(noTea.materialMultiplier, 1);
    assert.ok(withTea.materialMultiplier < 1 && withTea.materialMultiplier > 0);
    assert.ok(withTea.drinkConcentration > 0);
});

test("dungeonProfit: cowbell 18% tax, fallback price, back-item mirror pricing, and exclusions", () => {
    const emptyMarket = {};
    // Fallback price when cowbell bag has no quotes.
    assert.equal(
        getDungeonDirectPrice("/items/cowbell", "bid", { applyMarketTax: false, marketData: emptyMarket }),
        COWBELL_BAG_FALLBACK_PRICE / 10
    );
    // 18% cowbell tax vs 4% regular tax; ask inferred from bid when ask missing.
    const market = {
        "/items/bag_of_10_cowbells": { "0": { b: 820000 } },
        "/items/mirror_of_protection": { "0": { a: 10_000_000, b: 9_000_000 } },
    };
    assert.equal(
        getDungeonDirectPrice("/items/bag_of_10_cowbells", "ask", { applyMarketTax: false, marketData: market }),
        1_000_000
    );
    assert.equal(
        getDungeonDirectPrice("/items/bag_of_10_cowbells", "bid", { applyMarketTax: true, marketData: market }),
        Math.floor(820_000 * 0.82)
    );
    assert.equal(
        getDungeonDirectPrice("/items/chimerical_quiver", "bid", { applyMarketTax: true, marketData: market }),
        Math.floor(9_000_000 * 0.96)
    );

    const included = calculateDungeonProfit({
        actionHrid: "/actions/combat/chimerical_den",
        difficultyTier: 0,
        partySize: 5,
        clearMinutes: 60,
        marketData: market,
        excludeBackEquipmentValue: false,
        excludeCowbellValue: false,
    });
    const excluded = calculateDungeonProfit({
        actionHrid: "/actions/combat/chimerical_den",
        difficultyTier: 0,
        partySize: 5,
        clearMinutes: 60,
        marketData: market,
        excludeBackEquipmentValue: true,
        excludeCowbellValue: true,
    });
    assert.ok(included.totalRevenueBid > excluded.totalRevenueBid);
    for (const row of excluded.expectedDrops) {
        if (row.itemHrid === "/items/cowbell" || row.itemHrid === "/items/bag_of_10_cowbells" || row.itemHrid === "/items/chimerical_quiver") {
            assert.equal(row.excluded, true);
            assert.equal(row.askValue, 0);
            assert.equal(row.bidValue, 0);
        }
    }
    assert.equal(excluded.missingPrices.includes("/items/cowbell"), false);
    assert.equal(excluded.missingPrices.includes("/items/bag_of_10_cowbells"), false);
    assert.equal(excluded.missingPrices.includes("/items/chimerical_quiver"), false);
});

test("dungeonProfit: calculates from real simResult shape preserving real dropQuantity, consumables, and wipes", () => {
    const market = {
        "/items/apple": { "0": { a: 1000, b: 900 } },
        "/items/chimerical_entry_key": { "0": { a: 100000, b: 90000 } },
        "/items/chimerical_chest_key": { "0": { a: 120000, b: 100000 } },
    };
    const res = calculateDungeonProfitFromSimResult(
        {
            isDungeon: true,
            zoneName: "/actions/combat/chimerical_den",
            difficultyTier: 1,
            numberOfPlayers: 4,
            simulatedTime: 24 * 3600e9,
            dungeonsCompleted: 24,
            dungeonsFailed: 2,
            wipeEvents: [{}, {}],
            combatDropQuantity: { player1: 0.4 },
            consumablesUsed: { player1: { "/items/apple": 500 } },
        },
        "player1",
        { marketData: market, keySource: "market", buySide: "ask", sellSide: "bid" }
    );
    assert.ok(res);
    assert.equal(res.partySize, 4);
    assert.equal(res.clears, 24);
    assert.equal(res.combatDropQuantity, 0.4);
    assert.equal(res.dailyConsumablesCost, 500_000);
    assert.equal(res.simStats.wipes, 2);
});

test("progress reports always include completedGenerations and popSize after gen 1; recommended worker count reserves core", async () => {
    assert.equal(getRecommendedWorkerCount(1, 16), 1);
    assert.equal(getRecommendedWorkerCount(4, 16), 3);
    assert.equal(getRecommendedWorkerCount(8, 4), 2);
    assert.equal(getRecommendedWorkerCount(8, 8), 3);
    assert.equal(getRecommendedWorkerCount(12, 16), 4);

    const events = [];
    let clock = 0;
    await runTriggerSearch({
        specs: [{ id: "d0", values: [1, 2, 3, 4] }, { id: "d1", values: [1, 2, 3, 4] }],
        centerVector: [2, 2],
        optimizerSeed: 7,
        budgetMs: 60000,
        config: { threads: 4 },
        now: () => clock,
        overheadMs: 0,
        onProgress: (p) => events.push(p),
        evaluateTasks: async (tasks) => {
            clock += Math.ceil(tasks.length / 4) * 4 * tasks[0].hours * 0.25;
            return tasks.map((t) => ({
                candidateId: t.candidateId,
                seed: t.seed,
                hours: t.hours,
                status: "ok",
                encounters: (t.vector[0] === 4 ? 105 : 100) * t.hours,
                wipes: 0,
            }));
        },
    });
    const maxGenSeen = Math.max(...events.map((e) => e.completedGenerations ?? -1));
    assert.ok(maxGenSeen >= 1, `expected completedGenerations >= 1, got ${maxGenSeen}`);
    let prev = 0;
    for (const e of events) {
        assert.equal(typeof e.completedGenerations, "number", `missing completedGenerations in phase=${e.phase} label=${e.phaseLabel}`);
        assert.ok(e.completedGenerations >= prev, `completedGenerations regressed from ${prev} to ${e.completedGenerations} in ${e.phase}/${e.phaseLabel}`);
        prev = e.completedGenerations;
    }
    assert.ok(events.some((e) => e.popSize >= 4));
});

test("dungeonProfit: token fixed-point valuation works when shopItems provided", () => {
    const market = {
        "/items/chimerical_essence": { "0": { a: 50000, b: 40000 } },
    };
    const shopItems = {
        "/shop_items/essence": {
            itemHrid: "/items/chimerical_essence",
            costs: [{ itemHrid: "/items/chimerical_token", count: 5 }],
        },
    };
    const tv = computeDungeonTokenValues({ applyMarketTax: true, marketData: market, shopItems });
    assert.equal(tv.ask.get("/items/chimerical_token"), Math.floor(50000 * 0.96) / 5);
    assert.equal(tv.bid.get("/items/chimerical_token"), Math.floor(40000 * 0.96) / 5);
});
