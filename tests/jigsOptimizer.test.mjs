import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { registerHooks } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

registerHooks({
    load(url, context, nextLoad) {
        if (url.endsWith(".json") && !context.importAttributes?.type) {
            return {
                format: "json",
                shortCircuit: true,
                source: fs.readFileSync(fileURLToPath(url), "utf8"),
            };
        }
        return nextLoad(url, context);
    },
});

const {
    applyJigsPatchToPlayer,
    calculateCandidateCost,
    generatePresetCandidates,
    getCandidateSignature,
    getEquipmentMarketDots,
    getSlotForWeaponItem,
    parseGoldInput,
    recomputePartyLevelGapDebuffs,
} = await import("../src/jigsCostEngine.js");
const {
    buildJigsCsv,
    computeColumnHighlights,
    computeJigsRowRoi,
    costPer001Pct,
    extractJigsSimMetrics,
} = await import("../src/jigsMetrics.js");
const { calculatePlayerBuildScore, getAbilityExpPerBook } = await import("../src/buildScore.js");
const { loadMarketDataObject, clearManualPriceOverrides, setManualPriceOverride } = await import("../src/marketPrices.js");
const { normalizeSimulationRequest } = await import("../src/rustSimulationInput.js");
const { getTotalExperienceForLevel } = await import("../src/experienceLevelCalculator.js");

function makeBasePlayer() {
    return {
        hrid: "player1",
        player: {
            staminaLevel: 100,
            intelligenceLevel: 100,
            attackLevel: 100,
            meleeLevel: 100,
            defenseLevel: 100,
            rangedLevel: 80,
            magicLevel: 80,
            equipment: [
                { itemLocationHrid: "/item_locations/main_hand", itemHrid: "/items/cheese_sword", enhancementLevel: 5 },
                { itemLocationHrid: "/item_locations/off_hand", itemHrid: "/items/cheese_buckler", enhancementLevel: 5 },
                { itemLocationHrid: "/item_locations/head", itemHrid: "/items/cheese_helmet", enhancementLevel: 0 },
            ],
        },
        abilities: [
            { abilityHrid: "/abilities/mystic_aura", level: 20 },
            { abilityHrid: "/abilities/poke", level: 50 },
            { abilityHrid: "/abilities/cleave", level: 40 },
            { abilityHrid: "", level: 0 },
            { abilityHrid: "", level: 0 },
        ],
        houseRooms: {
            "/house_rooms/dojo": 4,
            "/house_rooms/gym": 2,
        },
        guildCombatBuffLevels: {
            force: 5,
            tempo: 4,
            spirit: 2,
            rarity: 1,
            scholar: 0,
        },
        food: { "/action_types/combat": [{ itemHrid: "/items/donut" }, { itemHrid: "" }, { itemHrid: "" }] },
        drinks: { "/action_types/combat": [{ itemHrid: "/items/attack_coffee" }, { itemHrid: "" }, { itemHrid: "" }] },
        personalBuffs: ["/items/seal_of_damage"],
    };
}

test("applyJigsPatchToPlayer enforces two_hand <-> main_hand/off_hand mutual exclusion and clamps bounds", () => {
    const base = makeBasePlayer();

    const withTwoHand = applyJigsPatchToPlayer(base, [
        { kind: "equipment", slot: "two_hand", itemHrid: "/items/cheese_bow", enhancementLevel: 7 },
    ]);
    const twoHandSlots = withTwoHand.player.equipment.map((e) => e.itemLocationHrid);
    assert.ok(twoHandSlots.includes("/item_locations/two_hand"));
    assert.ok(!twoHandSlots.includes("/item_locations/main_hand"));
    assert.ok(!twoHandSlots.includes("/item_locations/off_hand"));
    assert.equal(base.player.equipment.length, 3, "original playerData must not be mutated");

    const backToOffHand = applyJigsPatchToPlayer(withTwoHand, [
        { kind: "equipment", slot: "off_hand", itemHrid: "/items/cheese_buckler", enhancementLevel: 6 },
    ]);
    const backSlots = backToOffHand.player.equipment.map((e) => e.itemLocationHrid);
    assert.ok(!backSlots.includes("/item_locations/two_hand"));
    assert.ok(backSlots.includes("/item_locations/off_hand"));

    const clamped = applyJigsPatchToPlayer(base, [
        { kind: "house", roomHrid: "/house_rooms/dojo", level: 99 },
        { kind: "shrine", shrineKey: "force", level: 42 },
        { kind: "skill", skill: "attack", level: 250 },
        { kind: "food", slotIndex: 1, itemHrid: "/items/orange" },
        { kind: "drink", slotIndex: 2, itemHrid: "/items/defense_coffee" },
    ]);
    assert.equal(clamped.houseRooms["/house_rooms/dojo"], 8);
    assert.equal(clamped.guildCombatBuffLevels.force, 20);
    assert.equal(clamped.player.attackLevel, 200);
    assert.equal(clamped.food["/action_types/combat"][1].itemHrid, "/items/orange");
    assert.equal(clamped.drinks["/action_types/combat"][2].itemHrid, "/items/defense_coffee");
    assert.deepEqual(clamped.personalBuffs, ["/items/seal_of_damage"]);
});

test("recomputePartyLevelGapDebuffs matches main.js formula", () => {
    const high = applyJigsPatchToPlayer(makeBasePlayer(), [{ kind: "skill", skill: "attack", level: 150 }]);
    const low = applyJigsPatchToPlayer(makeBasePlayer(), [
        { kind: "skill", skill: "stamina", level: 50 },
        { kind: "skill", skill: "intelligence", level: 50 },
        { kind: "skill", skill: "attack", level: 50 },
        { kind: "skill", skill: "melee", level: 50 },
        { kind: "skill", skill: "defense", level: 50 },
        { kind: "skill", skill: "ranged", level: 50 },
        { kind: "skill", skill: "magic", level: 50 },
    ]);
    recomputePartyLevelGapDebuffs([high, low]);
    assert.equal(high.debuffOnLevelGap, 0);
    assert.ok(low.debuffOnLevelGap < 0 && low.debuffOnLevelGap >= -0.9);
});

test("calculateCandidateCost handles net/fair/gross, sell tax, two_hand refund, refined, books, house, and missing prices", () => {
    clearManualPriceOverrides();
    loadMarketDataObject({
        "/items/coin": { 0: { a: 1, b: 1 } },
        "/items/cheese_sword": {
            0: { a: 10000, b: 8000 },
            5: { a: 100000, b: 80000 },
            6: { a: 250000, b: 200000 },
        },
        "/items/cheese_buckler": {
            5: { a: 60000, b: 50000 },
        },
        "/items/cheese_bow": {
            7: { a: 400000, b: 350000 },
        },
        "/items/poke": { 0: { a: 1000, b: 800 } },
        "/items/cleave": { 0: { a: 10000, b: 8000 } },
        "/items/fireball": { 0: { a: 2000, b: 1500 } },
        "/items/ultra_enhancing_tea": { 0: { a: 5000, b: 4000 } },
        "/items/blessed_tea": { 0: { a: 3000, b: 2000 } },
        "/items/mirror_of_protection": { 0: { a: 200000, b: 180000 } },
        "/items/philosophers_mirror": { 0: { a: 10000000, b: 9000000 } },
        "/items/milk": { 0: { a: 20, b: 10 } },
        "/items/cheese": { 0: { a: 100, b: 80 } },
        "/items/lumber": { 0: { a: 50, b: 40 } },
        "/items/crimson_lumber": { 0: { a: 500, b: 400 } },
        "/items/ash_lumber": { 0: { a: 100, b: 80 } },
        "/items/birch_lumber": { 0: { a: 200, b: 180 } },
        "/items/cedar_lumber": { 0: { a: 300, b: 250 } },
        "/items/purpleheart_lumber": { 0: { a: 400, b: 350 } },
        "/items/ginkgo_lumber": { 0: { a: 450, b: 400 } },
        "/items/redwood_lumber": { 0: { a: 600, b: 550 } },
        "/items/bamboo_lumber": { 0: { a: 700, b: 650 } },
    });

    const base = makeBasePlayer();

    // Net vs sell tax vs gross for two_hand replacing main_hand + off_hand
    const twoHandChange = [{ kind: "equipment", slot: "two_hand", itemHrid: "/items/cheese_bow", enhancementLevel: 7 }];
    const netCost = calculateCandidateCost(base, twoHandChange, { pricingMode: "net", applySellTax: false });
    assert.equal(netCost.totalCost, 400000 - (80000 + 50000));
    const netTaxCost = calculateCandidateCost(base, twoHandChange, { pricingMode: "net", applySellTax: true });
    assert.equal(netTaxCost.totalCost, 400000 - (80000 + 50000) * 0.95);
    const grossCost = calculateCandidateCost(base, twoHandChange, { pricingMode: "gross" });
    assert.equal(grossCost.totalCost, 400000);

    // Fair value parity vs buildScore.js for single enhancement upgrade
    const enhChange = [{ kind: "equipment", slot: "main_hand", itemHrid: "/items/cheese_sword", enhancementLevel: 6 }];
    const fairCost = calculateCandidateCost(base, enhChange, { pricingMode: "fair" });
    const scoreBefore = calculatePlayerBuildScore(base);
    const scoreAfter = calculatePlayerBuildScore(applyJigsPatchToPlayer(base, enhChange));
    assert.ok(Math.abs(fairCost.totalCost - (scoreAfter.equipment - scoreBefore.equipment) * 1e6) < 1e-3);

    // Ability books: basic (50 exp/book) vs non-basic (500 exp/book) & swap from lv0
    assert.equal(getAbilityExpPerBook("/abilities/poke"), 50);
    assert.equal(getAbilityExpPerBook("/abilities/cleave"), 500);
    const pokeCost = calculateCandidateCost(base, [{ kind: "ability", slotIndex: 1, abilityHrid: "/abilities/poke", level: 51 }], { pricingMode: "net" });
    const expectedPokeBooks = Math.ceil((getTotalExperienceForLevel(51) - getTotalExperienceForLevel(50)) / 50);
    assert.equal(pokeCost.totalBooks, expectedPokeBooks);
    assert.equal(pokeCost.totalCost, expectedPokeBooks * 1000);

    const swapAbCost = calculateCandidateCost(base, [{ kind: "ability", slotIndex: 1, abilityHrid: "/abilities/fireball", level: 10 }], { pricingMode: "net" });
    const expectedSwapBooks = Math.ceil(getTotalExperienceForLevel(10) / 50) + 1;
    assert.equal(swapAbCost.totalBooks, expectedSwapBooks);
    assert.equal(swapAbCost.totalCost, expectedSwapBooks * 2000);

    // Manual override respected
    setManualPriceOverride("/items/poke", 2500);
    const pokeOverrideCost = calculateCandidateCost(base, [{ kind: "ability", slotIndex: 1, abilityHrid: "/abilities/poke", level: 51 }], { pricingMode: "net" });
    assert.equal(pokeOverrideCost.totalCost, expectedPokeBooks * 2500);
    clearManualPriceOverrides();

    // Missing price flagged when item has no market entry
    const missingItem = calculateCandidateCost(base, [{ kind: "equipment", slot: "head", itemHrid: "/items/unknown_fake_helmet", enhancementLevel: 0 }], { pricingMode: "net" });
    assert.equal(missingItem.hasMissingPrice, true);

    // Shrine & Skill default to 0 gold
    const shrineCost = calculateCandidateCost(base, [{ kind: "shrine", shrineKey: "force", level: 6 }], { pricingMode: "net" });
    assert.equal(shrineCost.totalCost, 0);
    assert.equal(shrineCost.hasMissingPrice, false);
    const skillCost = calculateCandidateCost(base, [{ kind: "skill", skill: "attack", level: 101 }], { pricingMode: "net" });
    assert.equal(skillCost.totalCost, 0);
    assert.equal(skillCost.skillHints.length, 1);
    assert.ok(skillCost.skillHints[0].expNeeded > 0);
});

test("ROI formulas, column highlights, presets, dedupe signature, and CSV export", () => {
    assert.deepEqual(costPer001Pct(100000, 1.0, false), { status: "ok", value: 1000 });
    assert.deepEqual(costPer001Pct(100000, 0, false), { status: "na", value: null });
    assert.deepEqual(costPer001Pct(100000, -0.5, false), { status: "na", value: null });
    assert.deepEqual(costPer001Pct(0, 1.0, false), { status: "free", value: 0 });
    assert.deepEqual(costPer001Pct(-5000, 1.0, false), { status: "net_gain", value: null });
    assert.deepEqual(costPer001Pct(100000, 1.0, true), { status: "missing_price", value: Infinity });

    const baseSim = {
        simulatedTime: 24 * 3600 * 1e9,
        encounters: 240,
        isDungeon: true,
        dungeonsCompleted: 30,
        dungeonsFailed: 1,
        lastDungeonFinishTime: 30 * 48 * 60 * 1e9,
        attacks: { player1: { "/monsters/fly": { "/abilities/auto": { "100": 3600 * 24 } } } },
        experienceGained: { player1: { attack: 24 * 100000 } },
        deaths: { player1: 2 },
        consumablesUsed: { player1: {} },
    };
    const candSim = {
        ...baseSim,
        encounters: 264,
        dungeonsCompleted: 32,
        dungeonsFailed: 0,
        lastDungeonFinishTime: 32 * 45 * 60 * 1e9,
        attacks: { player1: { "/monsters/fly": { "/abilities/auto": { "105": 3600 * 24 } } } },
        experienceGained: { player1: { attack: 24 * 110000 } },
        deaths: { player1: 1 },
    };

    const baseMetrics = extractJigsSimMetrics(baseSim, { targetPlayerHrid: "player1", participatingHrids: ["player1"] });
    const candMetrics = extractJigsSimMetrics(candSim, { targetPlayerHrid: "player1", participatingHrids: ["player1"] });
    const roi = computeJigsRowRoi(candMetrics, baseMetrics, { totalCost: 500000, hasMissingPrice: false, totalBooks: 10 }, { scope: "target" });
    assert.ok(Math.abs(roi.deltaDpsPct - 5) < 1e-6);
    assert.ok(Math.abs(roi.costPer001Dps.value - 1000) < 1e-6);
    assert.ok(roi.deltaClearTimePct < 0);
    assert.equal(roi.costPer001ClearTime.status, "ok");

    const rows = [
        { id: "base", label: "Baseline", roi: computeJigsRowRoi(baseMetrics, baseMetrics, null, { isBaseline: true }) },
        { id: "c1", label: "Sword +6", roi },
        { id: "c2", label: "Helm +1", roi: computeJigsRowRoi(candMetrics, baseMetrics, { totalCost: 2000000, hasMissingPrice: false }, { scope: "target" }) },
        { id: "c3", label: "Skill, \"Free\"", roi: computeJigsRowRoi(candMetrics, baseMetrics, { totalCost: 0, hasMissingPrice: false }, { scope: "target" }) },
    ];
    const hl = computeColumnHighlights(rows);
    assert.ok(hl.costPer001Dps.bestIds.has("c1"));
    assert.ok(hl.costPer001Dps.worstIds.has("c2"));
    assert.ok(!hl.costPer001Dps.bestIds.has("c3"), "free upgrade excluded from highlight");

    const csv = buildJigsCsv(rows, { isDungeon: true, scope: "target" });
    assert.ok(csv.startsWith("\uFEFF"));
    assert.ok(csv.includes("CostPer0.01%DPS"));
    assert.ok(csv.includes("AvgClearMin"));
    assert.ok(csv.includes('"Skill, ""Free"""'));

    // Presets & dedupe signature
    const base = makeBasePlayer();
    const presets = generatePresetCandidates(base, "equip_enh_plus1");
    assert.equal(presets.length, 3);
    assert.equal(generatePresetCandidates(base, "shrine_plus1").length, 5);
    assert.equal(generatePresetCandidates(base, "skill_plus1").length, 7);
    assert.equal(generatePresetCandidates(base, "house_plus1").length, 7);
    assert.equal(
        getCandidateSignature([{ kind: "skill", skill: "attack", level: 101 }, { kind: "shrine", shrineKey: "force", level: 6 }]),
        getCandidateSignature([{ kind: "shrine", shrineKey: "force", level: 6 }, { kind: "skill", skill: "attack", level: 101 }]),
    );
});

test("parseGoldInput, weapon slots, market dots, and extended JIGS 33.012 ROI metrics", () => {
    assert.equal(parseGoldInput("1.5m"), 1500000);
    assert.equal(parseGoldInput("250K"), 250000);
    assert.equal(parseGoldInput("2.3b"), 2300000000);
    assert.equal(parseGoldInput("1,200,000"), 1200000);
    assert.equal(parseGoldInput("-500k"), -500000);
    assert.equal(parseGoldInput(""), null);
    assert.equal(parseGoldInput("abc"), null);

    assert.equal(getSlotForWeaponItem("/items/cheese_sword"), "main_hand");
    assert.equal(getSlotForWeaponItem("/items/arcane_bow"), "two_hand");

    const dots = getEquipmentMarketDots("/items/cheese_sword", "/item_locations/main_hand");
    assert.equal(dots.length, 20);
    assert.equal(dots[4].level, 5);
    assert.equal(dots[4].onMarket, true);

    const baseSim = {
        simulatedTime: 24 * 3600 * 1e9,
        encounters: 240,
        isDungeon: true,
        dungeonsCompleted: 30,
        dungeonsFailed: 2,
        lastDungeonFinishTime: 30 * 48 * 60 * 1e9,
        attacks: {
            player1: { "/monsters/fly": { "/abilities/auto": { "100": 3600 * 24 } } },
            player2: { "/monsters/fly": { "/abilities/auto": { "50": 3600 * 24 } } },
        },
        experienceGained: { player1: { attack: 24 * 100000 }, player2: { attack: 24 * 80000 } },
        deaths: { player1: 4, player2: 2 },
        consumablesUsed: { player1: {} },
    };
    const candSim = {
        ...baseSim,
        encounters: 260,
        dungeonsCompleted: 32,
        dungeonsFailed: 1,
        lastDungeonFinishTime: 32 * 45 * 60 * 1e9,
        attacks: {
            player1: { "/monsters/fly": { "/abilities/auto": { "110": 3600 * 24 } } },
            player2: { "/monsters/fly": { "/abilities/auto": { "50": 3600 * 24 } } },
        },
        experienceGained: { player1: { attack: 24 * 110000 }, player2: { attack: 24 * 80000 } },
        deaths: { player1: 2, player2: 1 },
    };
    const bm = extractJigsSimMetrics(baseSim, { targetPlayerHrid: "player1", participatingHrids: ["player1", "player2"] });
    const cm = extractJigsSimMetrics(candSim, { targetPlayerHrid: "player1", participatingHrids: ["player1", "player2"] });
    const roi = computeJigsRowRoi(cm, bm, { totalCost: 500000, hasMissingPrice: false }, { scope: "target" });
    assert.equal(roi.costPer001Dph.status, "ok", "50% DPH reduction should yield positive ROI");
    assert.equal(roi.costPer001GroupDps.status, "ok");
    assert.equal(roi.deltaCompletions, 2);
    assert.equal(roi.deltaFailures, -1);
    assert.ok(roi.groupDps > roi.dps);
    assert.equal(roi.costPer001GroupExp.status, "ok");
    const csv = buildJigsCsv([{ id: "c1", label: "Test", roi }], { isDungeon: true, scope: "target" });
    assert.ok(csv.includes("TimeToPurchaseDays"));
    assert.ok(csv.includes("CostPer0.01%Profit"));
    assert.ok(csv.includes("CostPer0.01%DPH"));
    assert.ok(csv.includes("CostPer0.01%GDPS"));
});

test("real Rust WASM CRN produces bit-exact baseline replay and positive weapon +1 ROI", async () => {
    const ROOT = process.cwd();
    const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, ".wasm-build/manifest.json"), "utf8"));
    const glue = await import(pathToFileURL(path.join(ROOT, ".wasm-build/pkg/combat_wasm.js")).href);
    await glue.default({ module_or_path: fs.readFileSync(path.join(ROOT, ".wasm-build/pkg/combat_wasm_bg.wasm")) });
    const engine = new glue.PrototypeEngine(
        fs.readFileSync(path.join(ROOT, ".wasm-build/data/combat-data.json"), "utf8"),
        manifest.dataFingerprint
    );

    const playerRaw = makeBasePlayer();
    const runPlayer = (p) => {
        const req = normalizeSimulationRequest({
            players: [p],
            zone: { zoneHrid: "/actions/combat/smelly_planet", difficultyTier: 0 },
            labyrinth: null,
            simulationTimeLimit: 24 * 3600e9,
            extra: { testServer: false, personalBuffs: [] },
        }, 2026);
        const sim = engine.create_simulation(JSON.stringify(req));
        try {
            while (!sim.done()) sim.advance(10000);
            return JSON.parse(sim.finish()).result;
        } finally {
            sim.free();
        }
    };

    const baseRes1 = runPlayer(playerRaw);
    const baseRes2 = runPlayer(playerRaw);
    const baseM1 = extractJigsSimMetrics(baseRes1, { targetPlayerHrid: "player1", participatingHrids: ["player1"] });
    const baseM2 = extractJigsSimMetrics(baseRes2, { targetPlayerHrid: "player1", participatingHrids: ["player1"] });
    assert.ok(baseM1.targetDps > 0, `Expected real DPS > 0, got ${baseM1.targetDps}`);
    assert.ok(baseM1.eph > 0, `Expected real EPH > 0, got ${baseM1.eph}`);
    assert.equal(baseM1.targetDps, baseM2.targetDps, "CRN same-seed DPS must be bit-exact");
    assert.equal(baseM1.eph, baseM2.eph, "CRN same-seed EPH must be bit-exact");

    const enhChanges = [{ kind: "equipment", slot: "main_hand", itemHrid: "/items/cheese_sword", enhancementLevel: 10 }];
    const enhRes = runPlayer(applyJigsPatchToPlayer(playerRaw, enhChanges));
    const enhM = extractJigsSimMetrics(enhRes, { targetPlayerHrid: "player1", participatingHrids: ["player1"] });
    const roi = computeJigsRowRoi(enhM, baseM1, { totalCost: 500000, hasMissingPrice: false }, { scope: "target" });
    console.log(`Real WASM JIGS check: baseDps=${baseM1.targetDps.toFixed(2)}, enhDps=${enhM.targetDps.toFixed(2)}, ΔDPS=${roi.deltaDpsPct?.toFixed(2)}%, Cost/+0.01%DPS=${roi.costPer001Dps.value?.toFixed(2)}`);
    assert.ok(roi.deltaDpsPct > 0, `Expected +5->+10 sword to raise DPS, got ${roi.deltaDpsPct}`);
    assert.equal(roi.costPer001Dps.status, "ok");
    assert.ok(roi.costPer001Dps.value > 0 && Number.isFinite(roi.costPer001Dps.value));
});
