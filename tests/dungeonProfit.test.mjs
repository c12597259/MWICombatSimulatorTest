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
const { computeDungeonProfitView, computePlayerOverviewMetrics } = await import("../src/profitDisplay.js");
const {
    DEFAULT_SIM_SETTINGS,
    buildIssueUrl,
    compareVersions,
    loadSimSettings,
    resetSimSettings,
    saveSimSettings,
} = await import("../src/simSettings.js");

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
    // Per-side consumable costs tracked for ask (左买) vs bid (右买).
    assert.equal(res.dailyConsumablesCostBySide.ask, 500_000);
    assert.equal(res.dailyConsumablesCostBySide.bid, 450_000);
    assert.equal(res.matrix.market.ask_bid.dailyConsumablesCost, 500_000);
    assert.equal(res.matrix.market.bid_ask.dailyConsumablesCost, 450_000);
});

test("dungeonProfit: exposes full 2x4 matrix (ask_bid / ask_ask / bid_bid / bid_ask) with pre-tax gross vs after-tax profit", () => {
    const market = {
        "/items/mirror_of_protection": { "0": { a: 10_000_000, b: 9_000_000 } },
        "/items/bag_of_10_cowbells": { "0": { a: 1_500_000, b: 1_400_000 } },
        "/items/purity_rune": { "0": { a: 50_000, b: 40_000 } },
        "/items/chimerical_entry_key": { "0": { a: 200_000, b: 150_000 } },
        "/items/chimerical_chest_key": { "0": { a: 240_000, b: 180_000 } },
    };
    const res = calculateDungeonProfit({
        actionHrid: "/actions/combat/chimerical_den",
        difficultyTier: 2,
        partySize: 5,
        clearMinutes: 30,
        combatDropQuantity: 0.295,
        dailyConsumablesCost: 1_000_000,
        applyMarketTax: true,
        marketData: market,
    });
    const expectedModes = ["ask_bid", "ask_ask", "bid_bid", "bid_ask"];
    for (const src of ["materials", "market"]) {
        for (const modeId of expectedModes) {
            const cell = res.matrix[src][modeId];
            assert.ok(cell, `missing matrix.${src}.${modeId}`);
            // Gross outputs are pre-tax and strictly higher than after-tax revenues when applyMarketTax=true.
            assert.ok(cell.grossTotalRevenue > cell.totalRevenue);
            assert.ok(Math.abs(cell.dailyProfit - (cell.totalRevenue - cell.totalCost)) < 1e-6);
            assert.ok(Math.abs(cell.profitPerRun - cell.dailyProfit / res.clears) < 1e-6);
        }
    }
    const m = res.matrix.market;
    // Left-sell (ask) gross revenue equals across ask_ask and bid_ask, and exceeds right-sell (bid).
    assert.equal(m.ask_ask.grossTotalRevenue, m.bid_ask.grossTotalRevenue);
    assert.equal(m.ask_bid.grossTotalRevenue, m.bid_bid.grossTotalRevenue);
    assert.ok(m.ask_ask.grossTotalRevenue > m.ask_bid.grossTotalRevenue);
    // Left-buy (ask) cost exceeds right-buy (bid) cost.
    assert.ok(m.ask_bid.totalCost > m.bid_bid.totalCost);
    assert.equal(m.ask_bid.totalCost, m.ask_ask.totalCost);
    assert.equal(m.bid_bid.totalCost, m.bid_ask.totalCost);
    // Ordering: ask_bid (左买右卖) is most conservative, bid_ask (右买左卖) is most optimistic.
    assert.ok(m.ask_bid.dailyProfit < m.ask_ask.dailyProfit);
    assert.ok(m.ask_bid.dailyProfit < m.bid_bid.dailyProfit);
    assert.ok(m.bid_ask.dailyProfit > m.ask_ask.dailyProfit);
    assert.ok(m.bid_ask.dailyProfit > m.bid_bid.dailyProfit);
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

test("profitDisplay: computeDungeonProfitView dynamically reads player speed, consumables, and guzzling pouch level", () => {
    const market = {
        "/items/apple": { "0": { a: 2000, b: 1800 } },
        "/items/chimerical_entry_key": { "0": { a: 150000, b: 120000 } },
        "/items/chimerical_chest_key": { "0": { a: 180000, b: 140000 } },
        "/items/mirror_of_protection": { "0": { a: 10_000_000, b: 9_000_000 } },
    };
    const simResult = {
        isDungeon: true,
        zoneName: "/actions/combat/chimerical_den",
        difficultyTier: 2,
        numberOfPlayers: 5,
        simulatedTime: 12 * 3600e9,
        dungeonsCompleted: 30,
        combatDropQuantity: { player1: 0.25, player2: 0.1 },
        consumablesUsed: {
            player1: { "/items/apple": 1000 },
            player2: { "/items/apple": 200 },
        },
    };
    const pouchByPlayer = {
        player1: { equipped: true, level: 12 },
        player2: { equipped: false, level: 0 },
    };
    const v1 = computeDungeonProfitView(simResult, "player1", {
        getPlayerGuzzlingPouchInfo: (p) => pouchByPlayer[p],
        useArtisanTea: true,
        marketData: market,
    });
    const v2 = computeDungeonProfitView(simResult, "player2", {
        getPlayerGuzzlingPouchInfo: (p) => pouchByPlayer[p],
        useArtisanTea: true,
        marketData: market,
    });
    assert.ok(v1 && v2);
    assert.equal(v1.calc.clearMinutes, 24);
    assert.equal(v1.calc.clears, 60);
    assert.equal(v1.useGuzzlingPouch, true);
    assert.equal(v1.guzzlingLevel, 12);
    assert.equal(v2.useGuzzlingPouch, false);
    assert.equal(v2.guzzlingLevel, 0);
    assert.ok(v1.calc.materialMultiplier < v2.calc.materialMultiplier);
    assert.equal(v1.calc.dailyConsumablesCostBySide.ask, 4_000_000);
    assert.equal(v1.calc.dailyConsumablesCostBySide.bid, 3_600_000);
    assert.equal(v2.calc.dailyConsumablesCostBySide.ask, 800_000);
    // Planet result returns null so non-dungeon panel stays hidden.
    assert.equal(computeDungeonProfitView({ ...simResult, isDungeon: false }, "player1"), null);
});

test("dungeonProfit: token valuation picks best redeemable item and separates pre-tax vs after-tax token values", () => {
    const market = {
        "/items/chimerical_essence": { "0": { a: 1000, b: 900 } }, // 1 token -> 1000 ask / 900 bid
        "/items/griffin_leather": { "0": { a: 1_200_000, b: 900_000 } }, // 600 tokens -> 2000 ask / 1500 bid (best!)
        "/items/manticore_sting": { "0": { a: 500_000, b: 400_000 } }, // 1000 tokens -> 500 ask / 400 bid
        "/items/chimerical_entry_key": { "0": { a: 100_000, b: 90_000 } },
        "/items/chimerical_chest_key": { "0": { a: 100_000, b: 90_000 } },
    };
    const res = calculateDungeonProfit({
        actionHrid: "/actions/combat/chimerical_den",
        difficultyTier: 0,
        partySize: 5,
        clearMinutes: 60,
        applyMarketTax: true,
        marketData: market,
    });
    assert.equal(res.tokenShopSource, "builtin");
    const tv = res.tokenValuations.find((t) => t.tokenHrid === "/items/chimerical_token");
    assert.ok(tv);
    assert.ok(tv.quantity > 0);
    // Best pre-tax redemption is griffin_leather (2000 ask / 1500 bid per token).
    assert.equal(tv.pretaxAsk.itemHrid, "/items/griffin_leather");
    assert.equal(tv.pretaxAsk.unitValue, 2000);
    assert.equal(tv.pretaxBid.itemHrid, "/items/griffin_leather");
    assert.equal(tv.pretaxBid.unitValue, 1500);
    // After-tax token value applies 4% tax to griffin_leather.
    assert.equal(tv.ask.unitValue, Math.floor(1_200_000 * 0.96) / 600);
    assert.equal(tv.bid.unitValue, Math.floor(900_000 * 0.96) / 600);
    // Gross token row uses pre-tax token value, net token row uses after-tax token value.
    const grossRow = res.grossExpectedDrops.find((r) => r.itemHrid === "/items/chimerical_token");
    const netRow = res.expectedDrops.find((r) => r.itemHrid === "/items/chimerical_token");
    assert.equal(grossRow.ask, 2000);
    assert.equal(netRow.ask, Math.floor(1_200_000 * 0.96) / 600);
    // Excluded back items (sinister_cape) are not used as best sinister_token redemption.
    const sinisterMarket = {
        "/items/sinister_essence": { "0": { a: 500, b: 400 } },
        "/items/mirror_of_protection": { "0": { a: 100_000_000, b: 90_000_000 } },
    };
    const sinisterExcl = calculateDungeonProfit({
        actionHrid: "/actions/combat/sinister_circus",
        difficultyTier: 0,
        partySize: 5,
        clearMinutes: 60,
        excludeBackEquipmentValue: true,
        applyMarketTax: false,
        marketData: sinisterMarket,
    });
    const stv = sinisterExcl.tokenValuations.find((t) => t.tokenHrid === "/items/sinister_token");
    assert.equal(stv.pretaxAsk.itemHrid, "/items/sinister_essence");
    assert.equal(stv.pretaxAsk.unitValue, 500);
});

test("profitDisplay: computePlayerOverviewMetrics returns EPH, XP/h, DPS, deaths, mana shortage, and dungeon clear time/wipes", () => {
    const planet = computePlayerOverviewMetrics(
        {
            isDungeon: false,
            simulatedTime: 10 * 3600e9,
            lastEncounterFinishTime: 10 * 3600e9,
            encounters: 1200,
            experienceGained: { player1: { melee: 500_000, stamina: 300_000 } },
            attacks: {
                player1: {
                    dragon: {
                        auto: { "100": 3600, miss: 100 },
                        skill: { "1000": 360 },
                    },
                },
            },
            deaths: { player1: 2 },
            playerRanOutOfMana: { player1: true },
            playerRanOutOfManaTime: {
                player1: { isOutOfMana: false, startTimeForOutOfMana: 0, totalTimeForOutOfMana: 1 * 3600e9 },
            },
        },
        "player1"
    );
    assert.equal(planet.isDungeon, false);
    assert.equal(planet.eph, 120);
    assert.equal(planet.xpPerHour, 80_000);
    assert.equal(planet.dps, (360_000 + 360_000) / 36_000);
    assert.equal(planet.deathsPerHour, 0.2);
    assert.equal(planet.ranOutOfMana, true);
    assert.equal(planet.outOfManaRatio, 10);

    const dungeon = computePlayerOverviewMetrics(
        {
            isDungeon: true,
            simulatedTime: 12 * 3600e9,
            lastDungeonFinishTime: 12 * 3600e9,
            dungeonsCompleted: 30,
            wipeEvents: [{}, {}],
            experienceGained: { player1: { magic: 1_200_000 } },
            attacks: {},
            deaths: { player1: 0 },
            playerRanOutOfMana: { player1: false },
        },
        "player1"
    );
    assert.equal(dungeon.isDungeon, true);
    assert.equal(dungeon.eph, 2.5);
    assert.equal(dungeon.avgClearMinutes, 24);
    assert.equal(dungeon.wipes, 2);
    assert.equal(dungeon.ranOutOfMana, false);
    assert.equal(dungeon.outOfManaRatio, 0);
});

test("simSettings: defaults enable artisan tea, exclude back & cowbell; round-trips storage and builds issue URLs", () => {
    assert.equal(DEFAULT_SIM_SETTINGS.dungeon.applyMarketTax, true);
    assert.equal(DEFAULT_SIM_SETTINGS.dungeon.useArtisanTea, true);
    assert.equal(DEFAULT_SIM_SETTINGS.dungeon.excludeBackEquipmentValue, true);
    assert.equal(DEFAULT_SIM_SETTINGS.dungeon.excludeCowbellValue, true);
    assert.equal(DEFAULT_SIM_SETTINGS.dungeon.expanded, false);

    const store = new Map();
    const storage = {
        getItem: (k) => (store.has(k) ? store.get(k) : null),
        setItem: (k, v) => store.set(k, String(v)),
        removeItem: (k) => store.delete(k),
    };
    const saved = saveSimSettings(
        { dungeon: { useArtisanTea: false, priceMode: "invalid", keySource: "market", expanded: true } },
        storage
    );
    assert.equal(saved.dungeon.useArtisanTea, false);
    assert.equal(saved.dungeon.priceMode, "all");
    assert.equal(saved.dungeon.keySource, "market");
    assert.equal(saved.dungeon.expanded, true);
    assert.equal(loadSimSettings(storage).dungeon.keySource, "market");

    const reset = resetSimSettings(storage);
    assert.equal(reset.dungeon.useArtisanTea, true);
    assert.equal(reset.dungeon.excludeBackEquipmentValue, true);
    assert.equal(reset.dungeon.excludeCowbellValue, true);

    assert.equal(compareVersions("2.1.1", "2.1.2"), -1);
    assert.equal(compareVersions("2.1.2", "2.1.2"), 0);
    assert.equal(compareVersions("2.2.0", "2.1.9"), 1);

    const bugUrl = buildIssueUrl({ kind: "bug", bridgeVersion: "2.1.2", pageUrl: "https://prprmoka.github.io/MWISimLab/" });
    assert.ok(bugUrl.startsWith("https://github.com/prprmoka/MWISimLab/issues/new?"));
    assert.ok(bugUrl.includes("labels=bug"));
    assert.ok(bugUrl.includes("2.1.2"));

    // computeDungeonProfitView inherits new defaults when not overridden.
    const defaultView = computeDungeonProfitView(
        {
            isDungeon: true,
            zoneName: "/actions/combat/sinister_circus",
            difficultyTier: 0,
            numberOfPlayers: 5,
            simulatedTime: 24 * 3600e9,
            dungeonsCompleted: 24,
            combatDropQuantity: { player1: 0.295 },
            consumablesUsed: { player1: {} },
        },
        "player1",
        { marketData: { "/items/mirror_of_protection": { "0": { a: 10_000_000, b: 9_000_000 } } } }
    );
    assert.equal(defaultView.calc.excludeBackEquipmentValue, true);
    assert.equal(defaultView.calc.excludeCowbellValue, true);
    assert.ok(defaultView.calc.artisan > 0);
    assert.ok(defaultView.calc.materialMultiplier < 1);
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
