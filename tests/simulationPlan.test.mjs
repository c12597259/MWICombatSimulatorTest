import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const experienceSource = await readFile(
    new URL("../src/experienceLevelCalculator.js", import.meta.url),
    "utf8",
);
const experienceModuleUrl = `data:text/javascript;base64,${Buffer.from(experienceSource).toString("base64")}`;
const planSource = (await readFile(
    new URL("../src/simulationPlan.js", import.meta.url),
    "utf8",
)).replace("./experienceLevelCalculator.js", experienceModuleUrl);
const planModuleUrl = `data:text/javascript;base64,${Buffer.from(planSource).toString("base64")}`;
const {
    SIMULATION_PLAN_MAPS,
    SIMULATION_PLAN_TARGETS,
    TEST_SERVER_PLAN_TARGETS,
    calculateSimulationPlan,
    calculateSimulationPlanStep,
    compareSimulationPlanMapKeys,
    createSimulationPlanHistorySource,
    createSimulationPlanStep,
    getDungeonChestExpectations,
    getSimulationPlanTargetDefinition,
    normalizeSimulationPlans,
    setSimulationPlanStepHistorySource,
    shouldHandleSimulationPlanControlEvent,
} = await import(planModuleUrl);

const MAPS = {
    blue: "zone:/actions/combat/aqua_planet",
    green: "zone:/actions/combat/jungle_planet",
    purple: "zone:/actions/combat/gobo_planet",
    white: "zone:/actions/combat/planet_of_the_eyes",
};

const FRAGMENTS = {
    [MAPS.blue]: "/items/blue_key_fragment",
    [MAPS.green]: "/items/green_key_fragment",
    [MAPS.purple]: "/items/purple_key_fragment",
    [MAPS.white]: "/items/white_key_fragment",
};

test("routes plan controls only through their intended DOM event", () => {
    assert.equal(shouldHandleSimulationPlanControlEvent("click", "quantity"), false);
    assert.equal(shouldHandleSimulationPlanControlEvent("click", "history-source"), false);
    assert.equal(shouldHandleSimulationPlanControlEvent("change", "quantity"), true);
    assert.equal(shouldHandleSimulationPlanControlEvent("change", "history-source"), true);
    assert.equal(shouldHandleSimulationPlanControlEvent("click", "up"), true);
    assert.equal(shouldHandleSimulationPlanControlEvent("click", "down"), true);
    assert.equal(shouldHandleSimulationPlanControlEvent("click", "remove"), true);
    assert.equal(shouldHandleSimulationPlanControlEvent("change", "remove"), false);
});

function createZoneRecord(mapKey = MAPS.blue, rates = [4, 2]) {
    const itemHrid = FRAGMENTS[mapKey];
    return {
        id: `${mapKey}-${rates.join("-")}`,
        createdAt: "2026-09-16T00:00:00.000Z",
        mapKey,
        mapType: "zone",
        mapHrid: mapKey.split(":")[1],
        difficulty: 3,
        encountersPerHour: 40,
        players: rates.map((rate, index) => ({
            slot: String(index + 1),
            name: index === 0 ? "Alice" : "Bob",
            loadoutName: index === 0 ? "Tank" : "Damage",
            expectedDropsPerHour: { [itemHrid]: rate },
            experiencePerHour: index === 0 ? { stamina: 33 } : { attack: 10 },
            consumablesPerHour: index === 0
                ? { "/items/food": 2 }
                : { "/items/drink": 1 },
        })),
    };
}

function createDungeonRecord(difficulty = 1) {
    return {
        id: `dungeon-record-${difficulty}`,
        createdAt: "2026-09-16T01:00:00.000Z",
        mapKey: "dungeon:/actions/combat/chimerical_den",
        mapType: "dungeon",
        mapHrid: "/actions/combat/chimerical_den",
        difficulty,
        encountersPerHour: 1.6,
        players: [{
            slot: "1",
            name: "Alice",
            loadoutName: "Dungeon",
            combatDropQuantity: 0,
            expectedDropsPerHour: {},
            experiencePerHour: { stamina: 100 },
            consumablesPerHour: { "/items/food": 0.5 },
        }],
    };
}

function sourceFor(record) {
    return createSimulationPlanHistorySource(record, {
        startingLevelsBySlot: {
            1: { stamina: 1 },
            2: { attack: 10 },
        },
    });
}

test("plan uses frozen XP once from first occurrence, not from each subsequent history source", () => {
    const record = createZoneRecord();
    const first = createSimulationPlanHistorySource(record, { startingLevelsBySlot: {1:{stamina:2}}, startingSkillExperienceBySlot: {1:{stamina:{startingExperience:50,source:"captured",capturedAt:"2026-09-24T00:00:00Z"}}} });
    const second = createSimulationPlanHistorySource(record, { startingLevelsBySlot: {1:{stamina:3}}, startingSkillExperienceBySlot: {1:{stamina:{startingExperience:90,source:"captured"}}} });
    const steps = [first,second].map(source => {
        const step = createSimulationPlanStep("/items/blue_key_fragment", {targetQuantity:2});
        setSimulationPlanStepHistorySource(step,MAPS.blue,source);
        return step;
    });
    const result = calculateSimulationPlan({steps});
    const alice = result.players.find(p=>p.name==="Alice");
    assert.equal(alice.skills.stamina.startingExperience,50);
    assert.equal(alice.skills.stamina.totalExperience,50+alice.experienceGained.stamina);
    first.players[0].startingSkillExperience.stamina.startingExperience = 70;
    assert.equal(alice.skills.stamina.startingExperience,50);
    const persisted = JSON.parse(JSON.stringify(steps));
    assert.equal(calculateSimulationPlan({steps:persisted}).players[0].skills.stamina.startingExperience,50);
});

test("plan production uses the first detached snapshot and sums only that character's combat time", () => {
    const profile = {schemaVersion:1,characterId:'test',loadouts:[{loadoutId:'life',loadoutName:'Life'}]};
    const first = createSimulationPlanHistorySource(createZoneRecord(), {productionSnapshotsBySlot:{1:profile}});
    const step = createSimulationPlanStep('/items/blue_key_fragment', {targetQuantity:2});
    setSimulationPlanStepHistorySource(step,MAPS.blue,first);
    profile.loadouts[0].loadoutName='mutated';
    const result = calculateSimulationPlan({steps:[step,JSON.parse(JSON.stringify(step))]});
    assert.equal(result.players[0].productionSnapshot.loadouts[0].loadoutName,'Life');
    assert.ok(Math.abs(result.players[0].combatHours-result.totalHours)<1e-8);
    const plan={id:'p',name:'P',steps:[step],productionSettings:{alice:{gatheringPercent:20,choices:{'/action_types/cooking':'life'}}}};
    assert.deepEqual(normalizeSimulationPlans([plan])[0].productionSettings,plan.productionSettings);
});

test("defines the twelve zones followed by the five dungeons in history order", () => {
    assert.equal(SIMULATION_PLAN_MAPS.length, 17);
    assert.deepEqual(
        SIMULATION_PLAN_MAPS.map((entry) => entry.code),
        ["图1", "图2", "图3", "图4", "图5", "图6", "图7", "图8", "图9", "图10", "图11", "图12", "D1", "D2", "D3", "D4", "D5"],
    );
    assert.ok(compareSimulationPlanMapKeys(
        "zone:/actions/combat/golem_cave",
        "dungeon:/actions/combat/chimerical_den",
    ) < 0);
});

test("both profiles support Dragon fragments, Temple chest keys and T1 refinement rewards", () => {
    const key = TEST_SERVER_PLAN_TARGETS.find(target => target.id === "/items/constellation_chest_key");
    assert.ok(SIMULATION_PLAN_TARGETS.includes(key));
    assert.deepEqual(key.sources.map(s => s.itemHrid), ["stone", "dark", "burning", "dragon"].map(n => "/items/" + n + "_key_fragment"));
    const source = createSimulationPlanHistorySource({
        mapKey: "test:dungeon:/actions/combat/constellation_temple", mapType: "dungeon",
        difficulty: 1, testServer: true, simulationHours: 1, completedDungeons: 1, players: [],
    });
    assert.equal(source.itemHrid, "/items/constellation_chest");
    assert.equal(source.refinementPerRegularChest, .36);
    assert.equal(getDungeonChestExpectations(1, 5).refinementPerRegularChest, .36);
});

test("counts direct runes over the entire party's farming time without increasing key demand", () => {
    const record = createDungeonRecord(2);
    record.testServer = true;
    record.players[0].expectedDropsPerHour = { "/items/chimerical_chest": 2, "/items/purity_rune": 0.098 };
    const step = createSimulationPlanStep("/items/chimerical_chest", { targetQuantity: 100 });
    setSimulationPlanStepHistorySource(step, record.mapKey, sourceFor(record));
    const result = calculateSimulationPlan({ steps: [step] });
    assert.equal(result.totalHours, 50);
    assert.equal(result.players[0].expectedDrops["/items/purity_rune"], 4.9);
    assert.equal(result.players[0].requiredKeys["/items/chimerical_chest_key"], 200);
});

test("offers ten fragment targets starting at Map 3", () => {
    const targets = SIMULATION_PLAN_TARGETS.filter((entry) => entry.type === "fragment");
    assert.equal(targets.length, 10);
    assert.deepEqual(
        targets.map((entry) => entry.code),
        ["图3", "图4", "图5", "图6", "图7", "图8", "图9", "图10", "图11", "图12"],
    );
    assert.equal(targets[0].itemHrid, "/items/blue_key_fragment");
    assert.equal(targets[1].itemHrid, "/items/green_key_fragment");
});

test("uses four mapped zones and 0.9 fragment per complete chest key", () => {
    const expectedMaps = {
        "/items/chimerical_chest_key": [3, 4, 5, 6],
        "/items/sinister_chest_key": [5, 7, 8, 10],
        "/items/enchanted_chest_key": [7, 8, 9, 11],
        "/items/pirate_chest_key": [6, 9, 10, 11],
    };
    for (const [targetId, mapNumbers] of Object.entries(expectedMaps)) {
        const target = getSimulationPlanTargetDefinition(targetId);
        assert.equal(target.type, "key");
        assert.deepEqual(
            target.sources.map((source) => (
                Number(SIMULATION_PLAN_MAPS.find(
                    (map) => map.mapKey === source.mapKey,
                ).code.slice(1))
            )),
            mapNumbers,
        );
        assert.deepEqual(
            target.sources.map((source) => source.quantityPerTarget),
            [0.9, 0.9, 0.9, 0.9],
        );
    }
});

test("bases refinement chests on regular chest quantity", () => {
    const perClear = 5 / 3 * 1.295;
    assert.deepEqual(getDungeonChestExpectations(0, 3, 0.295), {
        regularChestPerCompletion: perClear,
        refinementPerRegularChest: 0,
        refinementChestPerCompletion: 0,
    });
    assert.deepEqual(getDungeonChestExpectations(1, 3, 0.295), {
        regularChestPerCompletion: perClear,
        refinementPerRegularChest: 0.36,
        refinementChestPerCompletion: perClear * 0.36,
    });
    assert.deepEqual(getDungeonChestExpectations(2, 3, 0.295), {
        regularChestPerCompletion: perClear,
        refinementPerRegularChest: 1,
        refinementChestPerCompletion: perClear,
    });
});

test("dungeon plans use individual quantity bonuses and migrate an old 4/3 rate only once", () => {
    const record = createDungeonRecord(2);
    record.completedDungeons = 12;
    record.simulationHours = 6;
    record.players = [0, 0.295, 0.445].map((bonus, i) => ({
        ...record.players[0], slot: String(i + 1), name: 'Member' + i,
        combatDropQuantity: bonus, dropRateMultiplier: 4,
    }));
    const source = sourceFor(record);
    assert.deepEqual(source.players.map(p => p.itemRatePerHour), [3.33333333, 4.31666667, 4.81666667]);
    assert.equal(source.estimatedDungeonQuantity, false);
    const step = createSimulationPlanStep('/items/chimerical_chest');
    const legacy = { ...source, players: source.players.map(p => ({ ...p, itemRatePerHour: 8 })) };
    delete legacy.dungeonRewardVersion;
    setSimulationPlanStepHistorySource(step, source.mapKey, legacy);
    const migrated = normalizeSimulationPlans([{ id: 'p', name: 'Legacy', steps: [step] }]);
    const saved = migrated[0].steps[0].sources[0].historyRecord;
    assert.deepEqual(saved.players.map(p => p.itemRatePerHour), [12.95, 12.95, 12.95]);
    assert.equal(saved.estimatedDungeonQuantity, true);
    assert.deepEqual(normalizeSimulationPlans(migrated), migrated);
    for (const estimated of [true, false]) {
        const previous = { ...source, dungeonRewardVersion: 1, estimatedDungeonQuantity: estimated };
        setSimulationPlanStepHistorySource(step, source.mapKey, previous);
        const upgraded = normalizeSimulationPlans([{ id: 'p', name: 'Previous', steps: [step] }]);
        const rates = upgraded[0].steps[0].sources[0].historyRecord.players.map(p => p.itemRatePerHour);
        const expected = source.players.map(p => estimated ? Number((p.itemRatePerHour * 1.295).toFixed(8)) : p.itemRatePerHour);
        assert.deepEqual(rates, expected);
        assert.deepEqual(normalizeSimulationPlans(upgraded), upgraded);
    }
});

test("missing dungeon quantities use only the level 20 community bonus and respect saved rates", () => {
    const record = createDungeonRecord();
    const player = record.players[0];
    delete player.combatDropQuantity;
    assert.equal(sourceFor(record).players[0].itemRatePerHour, 10.36);
    player.expectedDropsPerHour["/items/chimerical_chest"] = 0;
    assert.equal(sourceFor(record).players[0].itemRatePerHour, 0);
    assert.equal(sourceFor(record).estimatedDungeonQuantity, false);
});

test("selects the slowest character for a fragment target", () => {
    const step = createSimulationPlanStep("/items/blue_key_fragment", {
        targetQuantity: 200,
    });
    setSimulationPlanStepHistorySource(step, MAPS.blue, sourceFor(createZoneRecord()));
    const result = calculateSimulationPlanStep(step);

    assert.equal(result.valid, true);
    assert.equal(result.durationHours, 100);
    assert.equal(result.players[0].expectedDrops["/items/blue_key_fragment"], 400);
    assert.equal(result.players[1].expectedDrops["/items/blue_key_fragment"], 200);
    assert.equal(result.players[0].experienceGained.stamina, 3300);
    assert.equal(result.players[0].consumablesUsed["/items/food"], 200);
});

test("expands a complete key target into four sequential map histories", () => {
    const step = createSimulationPlanStep("/items/chimerical_chest_key", {
        targetQuantity: 100,
    });
    for (const mapKey of [MAPS.blue, MAPS.green, MAPS.purple, MAPS.white]) {
        setSimulationPlanStepHistorySource(
            step,
            mapKey,
            sourceFor(createZoneRecord(mapKey, [10, 10])),
        );
    }
    const result = calculateSimulationPlanStep(step);

    assert.equal(result.valid, true);
    assert.equal(result.durationHours, 36);
    assert.deepEqual(result.sources.map((source) => source.requiredQuantity), [90, 90, 90, 90]);
    assert.equal(result.players[0].expectedDrops["/items/chimerical_chest_key"], 100);
    assert.equal(result.players[0].expectedDrops["/items/blue_key_fragment"], undefined);
    assert.equal(result.players[0].consumablesUsed["/items/food"], 72);
});

test("rejects a complete key target when source teams do not match", () => {
    const step = createSimulationPlanStep("/items/chimerical_chest_key", {
        targetQuantity: 100,
    });
    for (const mapKey of [MAPS.blue, MAPS.green, MAPS.purple, MAPS.white]) {
        const record = createZoneRecord(mapKey, [10, 10]);
        if (mapKey === MAPS.white) {
            record.players[1].name = "Charlie";
        }
        setSimulationPlanStepHistorySource(step, mapKey, sourceFor(record));
    }
    const result = calculateSimulationPlanStep(step);

    assert.equal(result.valid, false);
    assert.equal(result.invalidReason, "teamMismatch");
});

test("calculates refinement chests and opening keys from regular chest output", () => {
    const t1Step = createSimulationPlanStep("/items/chimerical_chest", {
        targetQuantity: 80,
    });
    setSimulationPlanStepHistorySource(
        t1Step,
        "dungeon:/actions/combat/chimerical_den",
        sourceFor(createDungeonRecord(1)),
    );
    const t2Step = createSimulationPlanStep("/items/chimerical_chest", {
        targetQuantity: 80,
    });
    setSimulationPlanStepHistorySource(
        t2Step,
        "dungeon:/actions/combat/chimerical_den",
        sourceFor(createDungeonRecord(2)),
    );

    const t1Result = calculateSimulationPlanStep(t1Step);
    const t2Result = calculateSimulationPlanStep(t2Step);
    assert.equal(t1Result.durationHours, 10);
    assert.equal(t1Result.players[0].expectedDrops["/items/chimerical_refinement_chest"], 26.4);
    assert.equal(t1Result.players[0].requiredKeys["/items/chimerical_chest_key"], 106.4);
    assert.equal(t2Result.players[0].expectedDrops["/items/chimerical_refinement_chest"], 80);
    assert.equal(t2Result.players[0].requiredKeys["/items/chimerical_chest_key"], 160);
});

test("aggregates sequential time and each player's consumables, experience, drops, keys, and final levels", () => {
    const fragmentStep = createSimulationPlanStep("/items/blue_key_fragment", {
        targetQuantity: 200,
    });
    setSimulationPlanStepHistorySource(fragmentStep, MAPS.blue, sourceFor(createZoneRecord()));
    const dungeonStep = createSimulationPlanStep("/items/chimerical_chest", {
        targetQuantity: 80,
    });
    setSimulationPlanStepHistorySource(
        dungeonStep,
        "dungeon:/actions/combat/chimerical_den",
        sourceFor(createDungeonRecord(1)),
    );

    const result = calculateSimulationPlan({ steps: [fragmentStep, dungeonStep] });
    const alice = result.players.find((player) => player.name === "Alice");
    assert.equal(result.valid, true);
    assert.equal(result.totalHours, 110);
    assert.equal(alice.experienceGained.stamina, 4300);
    assert.equal(alice.skills.stamina.level, 21);
    assert.equal(alice.consumablesUsed["/items/food"], 205);
    assert.equal(alice.expectedDrops["/items/blue_key_fragment"], 400);
    assert.equal(alice.expectedDrops["/items/chimerical_chest"], 80);
    assert.equal(alice.requiredKeys["/items/chimerical_chest_key"], 106.4);
    assert.equal("consumablesUsed" in result, false);
    assert.equal("requiredKeys" in result, false);
});

test("drops old-schema and unsupported steps while normalizing saved plans", () => {
    const validStep = createSimulationPlanStep("/items/blue_key_fragment");
    const [plan] = normalizeSimulationPlans([{
        id: "plan-1",
        name: "Route",
        steps: [
            validStep,
            { schemaVersion: 1, id: "old", targetId: "/items/blue_key_fragment" },
            { schemaVersion: 2, id: "bad", targetId: "/items/not_real" },
        ],
    }]);

    assert.equal(plan.steps.length, 1);
    assert.equal(plan.steps[0].targetId, validStep.targetId);
});

function inventoryFor(items, characterId = 'alice') {
    return { schemaVersion: 1, complete: true, characterId,
        capturedAt: '2026-09-27T00:00:00Z', items };
}

function stockedStep(targetId, quantity = 100, rates = [10]) {
    const step = createSimulationPlanStep(targetId, { targetQuantity: quantity });
    for (const source of step.sources) {
        const record = createZoneRecord(source.mapKey, rates);
        record.players.forEach((player, i) => {
            player.expectedDropsPerHour = { [source.itemHrid]: rates[i] };
        });
        setSimulationPlanStepHistorySource(step, source.mapKey, createSimulationPlanHistorySource(record, {
            productionSnapshotsBySlot: { 1: { characterId: 'alice' }, 2: { characterId: 'bob' } },
        }));
    }
    return step;
}

test('shares fragment inventory across D1 and D2 key targets and recomputes all outputs', () => {
    const steps = [stockedStep('/items/chimerical_chest_key'), stockedStep('/items/sinister_chest_key')];
    const inventory = inventoryFor({ '/items/purple_key_fragment': 100 });
    const inventories = new Map([['alice', inventory]]);
    const original = JSON.stringify({ steps, inventory });
    const result = calculateSimulationPlan({ steps }, { inventories });
    assert.equal(result.totalHours, 62); // 8 * 90 / 10 minus 100 / 10.
    assert.deepEqual(result.steps.map(step => step.durationHours), [27, 35]);
    const player = result.players[0];
    const purple = player.fragmentRequirements.find(row => row.itemHrid === '/items/purple_key_fragment');
    assert.deepEqual([purple.required, purple.available, purple.missing, purple.inventoryUsed, purple.gathered, purple.hours],
        [180, 100, 80, 100, 80, 8]);
    assert.equal(player.consumablesUsed['/items/food'], 124);
    assert.equal(player.experienceGained.stamina, 62 * 33);
    assert.equal(player.expectedDrops['/items/chimerical_chest_key'], 100);
    assert.equal(player.expectedDrops['/items/purple_key_fragment'], undefined);
    assert.equal(result.fragmentInventoryComplete, true);
    assert.equal(JSON.stringify({ steps, inventory }), original);
});

test('team duration uses per-character shortfalls and reuses earlier overproduction', () => {
    const steps = [stockedStep('/items/blue_key_fragment', 100, [10, 5]),
        stockedStep('/items/blue_key_fragment', 100, [10, 5])];
    const inventories = new Map([
        ['alice', inventoryFor({ '/items/blue_key_fragment': 0 })],
        ['bob', inventoryFor({ '/items/blue_key_fragment': 100 }, 'bob')],
    ]);
    const result = calculateSimulationPlan({ steps }, { inventories });
    assert.deepEqual(result.steps.map(step => step.durationHours), [10, 10]);
    assert.equal(result.totalHours, 20);
    assert.equal(result.steps[1].sources[0].players[1].previousSurplusUsed, 50);
    assert.equal(result.players[0].fragmentRequirements[0].missing, 200);
    assert.equal(result.players[1].fragmentRequirements[0].missing, 100);
    assert.equal(result.players[1].expectedDrops['/items/blue_key_fragment'], 100);
});

test('fully stocked targets take zero time even with zero drop rate; no negative drops', () => {
    const step = stockedStep('/items/chimerical_chest_key', 100, [0]);
    const items = Object.fromEntries(step.sources.map(source => [source.itemHrid, 100]));
    const result = calculateSimulationPlan({ steps: [step] }, {
        inventories: new Map([['alice', inventoryFor(items)]]),
    });
    assert.equal(result.valid, true);
    assert.equal(result.totalHours, 0);
    assert.deepEqual(result.players[0].expectedDrops, { '/items/chimerical_chest_key': 100 });
    assert.ok(Object.values(result.players[0].consumablesUsed).every(qty => qty === 0));
    assert.ok(result.players[0].fragmentRequirements.every(row => row.missing === 0 && row.gathered === 0));
});

test('unknown inventories are explicit and never borrowed from another character', () => {
    const step = stockedStep('/items/blue_key_fragment', 100, [10, 5]);
    const inventories = new Map([['alice', inventoryFor({ '/items/blue_key_fragment': 500 })]]);
    const result = calculateSimulationPlan({ steps: [step] }, { inventories });
    assert.equal(result.totalHours, 20);
    assert.equal(result.fragmentInventoryComplete, false);
    assert.equal(result.players[1].fragmentRequirements[0].available, null);
    assert.equal(result.players[1].fragmentRequirements[0].missing, null);
    inventories.set('bob', inventoryFor({ '/items/blue_key_fragment': 500 }, 'someone-else'));
    assert.equal(calculateSimulationPlan({ steps: [step] }, { inventories }).totalHours, 20);
});

test('disabling stock deduction is persisted and restores full farming demand', () => {
    const plan = { id: 'p', name: 'P', deductFragmentInventory: false,
        steps: [stockedStep('/items/blue_key_fragment', 100)] };
    const [persisted] = normalizeSimulationPlans([plan]);
    assert.equal(persisted.deductFragmentInventory, false);
    const result = calculateSimulationPlan(persisted, {
        inventories: new Map([['alice', inventoryFor({ '/items/blue_key_fragment': 100 })]]),
    });
    assert.equal(result.totalHours, 10);
    assert.equal(result.players[0].fragmentRequirements[0].missing, 100);
    assert.equal(result.players[0].fragmentRequirements[0].inventoryUsed, 0);
    assert.equal(normalizeSimulationPlans([{ ...plan, deductFragmentInventory: undefined }])[0].deductFragmentInventory, true);
});

test('invalid steps do not reserve stock and zero-rate characters remain available for inventory refresh', () => {
    const invalid = stockedStep('/items/chimerical_chest_key');
    invalid.sources[1].historyRecord = null;
    const next = stockedStep('/items/blue_key_fragment', 100);
    const result = calculateSimulationPlan({ steps: [invalid, next] }, {
        inventories: new Map([['alice', inventoryFor({ '/items/blue_key_fragment': 100 })]]),
    });
    assert.equal(result.valid, false);
    assert.equal(result.steps[1].durationHours, 0);
    assert.equal(result.players[0].fragmentRequirements[0].required, 100);
    const zero = calculateSimulationPlan({ steps: [stockedStep('/items/blue_key_fragment', 100, [0])] });
    assert.equal(zero.valid, false);
    assert.equal(zero.players[0].productionSnapshot.characterId, 'alice');
});

test('updating quantities recalculates later stock allocations without retaining prior calculation state', () => {
    const plan = { steps: [stockedStep('/items/blue_key_fragment', 100), stockedStep('/items/blue_key_fragment', 100)] };
    const options = { inventories: new Map([['alice', inventoryFor({ '/items/blue_key_fragment': 150 })]]) };
    assert.deepEqual(calculateSimulationPlan(plan, options).steps.map(s => s.durationHours), [0, 5]);
    plan.steps[0].targetQuantity = 200;
    assert.deepEqual(calculateSimulationPlan(plan, options).steps.map(s => s.durationHours), [5, 10]);
    plan.steps.reverse();
    assert.deepEqual(calculateSimulationPlan(plan, options).steps.map(s => s.durationHours), [0, 15]);
});

test('dungeon chest farming is unaffected by fragment or chest inventory', () => {
    const step = createSimulationPlanStep('/items/chimerical_chest', { targetQuantity: 80 });
    setSimulationPlanStepHistorySource(step, step.sources[0].mapKey,
        createSimulationPlanHistorySource(createDungeonRecord(1), { productionSnapshotsBySlot: { 1: { characterId: 'alice' } } }));
    const result = calculateSimulationPlan({ steps: [step] }, {
        inventories: new Map([['alice', inventoryFor({ '/items/chimerical_chest': 800, '/items/blue_key_fragment': 500 })]]),
    });
    assert.equal(result.totalHours, 10);
    assert.equal(result.players[0].requiredKeys['/items/chimerical_chest_key'], 106.4);
    assert.deepEqual(result.players[0].fragmentRequirements, []);
});

test('key targets consume earlier surplus without reporting the same leftover twice', () => {
    const steps = [stockedStep('/items/chimerical_chest_key', 100, [20, 10]),
        stockedStep('/items/sinister_chest_key', 100, [20, 10])];
    const result = calculateSimulationPlan({ steps }, { inventories: new Map([
        ['alice', inventoryFor({})],
        ['bob', inventoryFor({ '/items/purple_key_fragment': 90 }, 'bob')],
    ]) });
    assert.equal(result.totalHours, 63);
    const shared = result.steps[1].sources.find(s => s.itemHrid === '/items/purple_key_fragment');
    assert.equal(shared.players[1].previousSurplusUsed, 45);
    for (const player of result.players) {
        assert.equal(player.expectedDrops['/items/purple_key_fragment'], undefined);
        assert.ok(Object.values(player.expectedDrops).every(amount => amount >= 0));
    }
});

test('standalone fragment goals reserve their quantity instead of reusing it to craft keys', () => {
    const steps = [stockedStep('/items/blue_key_fragment', 100), stockedStep('/items/chimerical_chest_key', 100)];
    const result = calculateSimulationPlan({ steps }, {
        inventories: new Map([['alice', inventoryFor({ '/items/blue_key_fragment': 50 })]]),
    });
    const blue = result.players[0].fragmentRequirements.find(row => row.itemHrid === '/items/blue_key_fragment');
    assert.equal(blue.required, 190);
    assert.equal(blue.missing, 140);
    assert.equal(blue.gathered, 140);
    assert.equal(result.players[0].expectedDrops['/items/blue_key_fragment'], 50);
    assert.equal(result.players[0].expectedDrops['/items/chimerical_chest_key'], 100);
});
