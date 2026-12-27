import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import {
    WORKER_COUNT_STORAGE_KEY,
    getMaxWorkerCount,
    getDefaultWorkerCount,
    normalizeWorkerCount,
    getSavedWorkerCount,
    saveWorkerCount,
    getSimulationWorkerCount,
} from "../src/simulationWorkerPool.js";

function createMemoryStorage() {
    const map = new Map();
    return {
        getItem: (k) => (map.has(k) ? map.get(k) : null),
        setItem: (k, v) => map.set(k, String(v)),
        removeItem: (k) => map.delete(k),
    };
}

function loadBridgeSandbox({ hostname, gmStore, timerQueue = null }) {
    const scriptSource = fs.readFileSync("userscripts/mwi-sim-bridge.user.js", "utf8");
    const writes = [];
    const origJsonParse = JSON.parse;
    class MockMessageEvent {
        constructor(data, url) {
            this._data = data;
            this.currentTarget = { url, send() {} };
        }
        get data() {
            return this._data;
        }
    }
    const dispatched = [];
    const mockElements = {
        buttonMwitoolsImport: {},
        inputSetGroupCombatAll: {},
    };
    const sandbox = {
        location: { hostname },
        console,
        Date,
        Map,
        Set,
        WeakSet,
        Object,
        Array,
        String,
        Number,
        Boolean,
        JSON,
        CustomEvent: class CustomEvent {
            constructor(type) {
                this.type = type;
            }
        },
        MessageEvent: MockMessageEvent,
        document: {
            readyState: "complete",
            getElementById: (id) => mockElements[id] || null,
            addEventListener: () => {},
        },
        window: {
            MessageEvent: MockMessageEvent,
            dispatchEvent: (ev) => dispatched.push(ev.type),
            addEventListener: () => {},
        },
        GM_getValue: (k, def = null) => (gmStore.has(k) ? gmStore.get(k) : def),
        GM_setValue: (k, v) => {
            writes.push({ k, len: String(v).length });
            gmStore.set(k, v);
        },
        setTimeout: (fn) => {
            if (timerQueue) timerQueue.push(fn);
            else fn();
            return 1;
        },
        clearTimeout: () => {},
    };
    sandbox.unsafeWindow = sandbox.window;
    sandbox.globalThis = sandbox;
    const ctx = vm.createContext(sandbox);
    vm.runInContext(scriptSource, ctx);
    return {
        sandbox,
        writes,
        dispatched,
        origJsonParse,
        MockMessageEvent,
        flushTimers: () => {
            if (!timerQueue) return;
            while (timerQueue.length > 0) timerQueue.shift()();
        },
    };
}

test("bridge v2.0 never patches JSON.parse and ignores high-frequency battle_updated with zero GM writes", () => {
    const gmStore = new Map();
    const timerQueue = [];
    const env = loadBridgeSandbox({
        hostname: "www.milkywayidle.com",
        gmStore,
        timerQueue,
    });

    assert.equal(env.sandbox.JSON.parse, env.origJsonParse, "JSON.parse must never be monkey-patched");

    const wsUrl = "wss://api.milkywayidle.com/ws?token=abc";
    const sample = JSON.stringify({
        type: "battle_updated",
        battleId: 123,
        players: [{ hp: 1000, mp: 500 }],
        monsters: [{ hp: 9000 }],
    });

    const t0 = performance.now();
    for (let i = 0; i < 1000; i++) {
        const ev = new env.MockMessageEvent(sample, wsUrl);
        void ev.data;
        void ev.data; // duplicate read should be ignored by WeakSet
    }
    const elapsedMs = performance.now() - t0;
    env.flushTimers();

    assert.equal(env.writes.length, 0, "battle_updated must cause zero GM_setValue writes");
    assert.ok(elapsedMs < 50, `Expected < 50ms for 1000 frames, got ${elapsedMs.toFixed(2)}ms`);
});

test("bridge v2.0 captures self, party, teammates, shrines, battle consumables and exports missingTeammates", () => {
    const gmStore = new Map();
    const game = loadBridgeSandbox({ hostname: "www.milkywayidlecn.com", gmStore });
    const wsUrl = "wss://api.milkywayidlecn.com/ws";
    const pushFrame = (obj) => {
        const ev = new game.MockMessageEvent(JSON.stringify(obj), wsUrl);
        void ev.data;
    };

    pushFrame({
        type: "init_character_data",
        character: { id: 101, name: "HeroSelf" },
        characterSkills: [
            { skillHrid: "/skills/magic", level: 140 },
            { skillHrid: "/skills/stamina", level: 130 },
            { skillHrid: "/skills/milking", level: 99 }, // should be slimmed out
        ],
        characterItems: [
            { itemLocationHrid: "/item_locations/main_hand", itemHrid: "/items/celestial_staff", enhancementLevel: 12 },
            { itemLocationHrid: "/item_locations/inventory", itemHrid: "/items/coin", enhancementLevel: 0 },
        ],
        combatUnit: {
            combatAbilities: [
                { abilityHrid: "/abilities/frost_surge", level: 80 },
                { abilityHrid: "/abilities/mystic_aura", level: 60 },
            ],
        },
        actionTypeFoodSlotsMap: { "/action_types/combat": [{ itemHrid: "/items/spaceberry_cake" }] },
        actionTypeDrinkSlotsMap: { "/action_types/combat": [{ itemHrid: "/items/wisdom_coffee" }] },
        abilityCombatTriggersMap: { "/abilities/frost_surge": [{ value: 1001 }] },
        consumableCombatTriggersMap: {},
        characterHouseRoomMap: { "/house_rooms/library": { houseRoomHrid: "/house_rooms/library", level: 8 } },
        characterAchievements: { a1: { achievementHrid: "/achievements/foo", isCompleted: true } },
        characterTalismans: [{ id: "t1", slotIndex: 1, talismanTypeHrid: "/talisman_types/combat", modifiers: [] }],
        guildBuffLevelMap: { "/guild_buffs/combat_power": 5 },
        partyInfo: {
            partySlotMap: {
                0: { characterID: 101 },
                1: { characterID: 202 },
                2: { characterID: 303 },
                3: { characterID: 404 },
            },
            party: { actionHrid: "/actions/combat/constellation_temple", difficultyTier: 0 },
        },
    });

    pushFrame({
        type: "guild_buffs_updated",
        guildBuffLevelMap: { "/guild_buffs/combat_speed": 4 },
    });

    pushFrame({
        type: "profile_shared",
        profile: {
            sharableCharacter: { id: 202, name: "MateMage" },
            characterSkills: [
                { characterID: 202, skillHrid: "/skills/magic", level: 138 },
                { characterID: 202, skillHrid: "/skills/intelligence", level: 128 },
            ],
            wearableItemMap: {
                "/item_locations/two_hand": {
                    itemLocationHrid: "/item_locations/two_hand",
                    itemHrid: "/items/blazing_trident",
                    enhancementLevel: 10,
                },
            },
            equippedAbilities: [
                { abilityHrid: "/abilities/fireball", level: 70 },
                { abilityHrid: "/abilities/speed_aura", level: 55 },
            ],
            abilityCombatTriggersMap: { "/abilities/fireball": [{ value: 2001 }] },
            consumableCombatTriggersMap: {},
            characterHouseRoomMap: { "/house_rooms/observatory": { houseRoomHrid: "/house_rooms/observatory", level: 7 } },
            characterAchievements: {},
            guildBuffLevelMap: { "/guild_buffs/combat_power": 3 },
            slottedTalismans: [{ id: "m1", slotIndex: 1, talismanTypeHrid: "/talisman_types/combat", modifiers: [] }],
        },
    });

    pushFrame({
        type: "profile_shared",
        profile: {
            sharableCharacter: { id: 303, name: "MateTank" },
            characterSkills: [{ characterID: 303, skillHrid: "/skills/defense", level: 145 }],
            wearableItemMap: {
                "/item_locations/main_hand": {
                    itemLocationHrid: "/item_locations/main_hand",
                    itemHrid: "/items/holy_bulwark",
                    enhancementLevel: 11,
                },
            },
            equippedAbilities: [{ abilityHrid: "/abilities/provoke", level: 75 }],
            characterHouseRoomMap: {},
            characterAchievements: {},
        },
    });

    pushFrame({
        type: "new_battle",
        actionHrid: "/actions/combat/constellation_temple",
        difficultyTier: 0,
        players: [
            { character: { id: 101, name: "HeroSelf" }, combatConsumables: [] },
            {
                character: { id: 202, name: "MateMage" },
                combatConsumables: [
                    { itemHrid: "/items/spaceberry_cake" },
                    { itemHrid: "/items/channeling_coffee" },
                ],
            },
            { character: { id: 303, name: "MateTank" }, combatConsumables: [] },
            { character: { id: 404, name: "MateMissing" }, combatConsumables: [] },
        ],
    });

    // Duplicate new_battle frame must be deduped
    const writesBeforeDup = game.writes.length;
    pushFrame({
        type: "new_battle",
        actionHrid: "/actions/combat/constellation_temple",
        difficultyTier: 0,
        players: [
            { character: { id: 101, name: "HeroSelf" }, combatConsumables: [] },
            {
                character: { id: 202, name: "MateMage" },
                combatConsumables: [
                    { itemHrid: "/items/spaceberry_cake" },
                    { itemHrid: "/items/channeling_coffee" },
                ],
            },
            { character: { id: 303, name: "MateTank" }, combatConsumables: [] },
            { character: { id: 404, name: "MateMissing" }, combatConsumables: [] },
        ],
    });
    assert.equal(game.writes.length, writesBeforeDup, "duplicate new_battle signature must not rewrite storage");

    // Simulator side reads payload
    const sim = loadBridgeSandbox({ hostname: "127.0.0.1", gmStore });
    assert.equal(sim.sandbox.window.__MWI_SIM_BRIDGE__.version, "2.1.2");
    assert.ok(sim.dispatched.includes("mwi-sim-bridge-ready"));
    const payload = sim.sandbox.window.__MWI_SIM_BRIDGE__.getPayload();

    assert.equal(payload.isParty, true);
    assert.equal(payload.isZoneDungeon, true);
    assert.equal(payload.zone, "/actions/combat/constellation_temple");
    assert.deepEqual([...payload.importedPlayerPositions], [true, true, true, false, false]);
    assert.deepEqual([...payload.playerIDs], ["HeroSelf", "MateMage", "MateTank", "需点开资料", "Player 5"]);
    assert.equal(payload.missingTeammates.length, 1);
    assert.equal(payload.missingTeammates[0].name, "MateMissing");

    const p1 = JSON.parse(payload.exportObj[1]);
    assert.equal(p1.characterName, "HeroSelf");
    assert.equal(p1.abilities[0].abilityHrid, "/abilities/mystic_aura");
    assert.equal(p1.abilities[1].abilityHrid, "/abilities/frost_surge");
    assert.equal(p1.guildCombatBuffLevels["/guild_buffs/combat_power"], 5);
    assert.equal(p1.guildCombatBuffLevels["/guild_buffs/combat_speed"], 4);
    assert.equal(p1.talismans.length, 1);
    assert.equal(p1.player.equipment.length, 1);

    const p2 = JSON.parse(payload.exportObj[2]);
    assert.equal(p2.characterName, "MateMage");
    assert.equal(p2.abilities[0].abilityHrid, "/abilities/speed_aura");
    assert.equal(p2.abilities[1].abilityHrid, "/abilities/fireball");
    assert.deepEqual(p2.food["/action_types/combat"], [{ itemHrid: "/items/spaceberry_cake" }]);
    assert.deepEqual(p2.drinks["/action_types/combat"], [{ itemHrid: "/items/channeling_coffee" }]);
    assert.equal(p2.guildCombatBuffLevels["/guild_buffs/combat_power"], 3);
    assert.equal(p2.talismans.length, 1);

    const p3 = JSON.parse(payload.exportObj[3]);
    assert.equal(p3.characterName, "MateTank");
    assert.ok(p3.drinks["/action_types/combat"].some((d) => d.itemHrid === "/items/super_defense_coffee"));

    // party_updated disbanding party switches back to solo
    pushFrame({ type: "party_updated", partyInfo: null });
    const soloPayload = sim.sandbox.window.__MWI_SIM_BRIDGE__.getPayload();
    assert.equal(soloPayload.isParty, false);
    assert.deepEqual([...soloPayload.importedPlayerPositions], [true, false, false, false, false]);
});

test("bridge v2.1 preserves teammate combatConsumables from profile_shared when new_battle is absent", () => {
    const gmStore = new Map();
    const game = loadBridgeSandbox({ hostname: "www.milkywayidle.com", gmStore });
    const wsUrl = "wss://api.milkywayidle.com/ws";
    const pushFrame = (obj) => {
        const ev = new game.MockMessageEvent(JSON.stringify(obj), wsUrl);
        void ev.data;
    };

    pushFrame({
        type: "init_character_data",
        character: { id: 101, name: "HeroSelf" },
        characterSkills: [{ skillHrid: "/skills/magic", level: 100 }],
        characterItems: [],
        characterAbilities: [],
        actionTypeFoodSlotsMap: { "/action_types/combat": [{ itemHrid: "/items/apple" }] },
        actionTypeDrinkSlotsMap: { "/action_types/combat": [{ itemHrid: "/items/wisdom_coffee" }] },
        partyInfo: {
            partySlotMap: {
                0: { characterID: 101, name: "HeroSelf" },
                1: { characterID: 202, name: "MateShared" },
            },
            party: { actionHrid: "/actions/combat/dragon_planet", difficultyTier: 0 },
        },
    });
    pushFrame({
        type: "profile_shared",
        profile: {
            character: { id: 202, name: "MateShared" },
            characterSkills: [{ characterID: 202, skillHrid: "/skills/ranged", level: 110 }],
            wearableItemMap: { "/item_locations/main_hand": { itemHrid: "/items/crossbow", enhancementLevel: 5 } },
            equippedAbilities: [],
            combatConsumables: [
                { itemHrid: "/items/mooberry_cake" },
                { itemHrid: "/items/lucky_coffee" },
            ],
        },
    });

    const sim = loadBridgeSandbox({ hostname: "prprmoka.github.io", gmStore });
    const payload = sim.sandbox.window.__MWI_SIM_BRIDGE__.getPayload();
    const p2 = JSON.parse(payload.exportObj[2]);
    assert.deepEqual(p2.food["/action_types/combat"], [{ itemHrid: "/items/mooberry_cake" }]);
    assert.deepEqual(p2.drinks["/action_types/combat"], [{ itemHrid: "/items/lucky_coffee" }]);
});

test("bridge v2.1.1 responds over document CustomEvent channel when unsafeWindow is isolated", async () => {
    const gmStore = new Map();
    const docListeners = new Map();
    const docAttrs = new Map();
    const sharedDocument = {
        readyState: "complete",
        documentElement: {
            setAttribute: (k, v) => docAttrs.set(k, String(v)),
            getAttribute: (k) => (docAttrs.has(k) ? docAttrs.get(k) : null),
        },
        getElementById: (id) => (id === "buttonMwitoolsImport" || id === "inputSetGroupCombatAll" ? {} : null),
        addEventListener: (type, fn) => {
            if (!docListeners.has(type)) docListeners.set(type, new Set());
            docListeners.get(type).add(fn);
        },
        removeEventListener: (type, fn) => {
            docListeners.get(type)?.delete(fn);
        },
        dispatchEvent: (ev) => {
            for (const fn of [...(docListeners.get(ev.type) || [])]) fn(ev);
        },
    };
    const game = loadBridgeSandbox({ hostname: "www.milkywayidle.com", gmStore });
    const gameWs = "wss://api.milkywayidle.com/ws";
    const ev = new game.MockMessageEvent(
        JSON.stringify({
            type: "init_character_data",
            character: { id: 901, name: "EventHero" },
            characterSkills: [{ skillHrid: "/skills/magic", level: 100 }],
            characterItems: [],
            characterAbilities: [],
        }),
        gameWs
    );
    void ev.data;

    // Load simulator-side userscript where unsafeWindow throws on write
    const scriptSource = fs.readFileSync("userscripts/mwi-sim-bridge.user.js", "utf8");
    const restrictedUnsafeWindow = new Proxy(
        { CustomEvent: class CustomEvent { constructor(t, i) { this.type = t; this.detail = i?.detail; } }, dispatchEvent: () => {} },
        { set() { throw new Error("unsafeWindow blocked"); } }
    );
    const sandbox = {
        location: { hostname: "prprmoka.github.io" },
        console, Date, Map, Set, WeakSet, Object, Array, String, Number, Boolean, JSON,
        CustomEvent: class CustomEvent { constructor(type, init) { this.type = type; this.detail = init?.detail; } },
        MessageEvent: class MessageEvent {},
        document: sharedDocument,
        window: { addEventListener: () => {}, dispatchEvent: () => {} },
        unsafeWindow: restrictedUnsafeWindow,
        GM_getValue: (k, def = null) => (gmStore.has(k) ? gmStore.get(k) : def),
        GM_setValue: (k, v) => gmStore.set(k, v),
        setTimeout, clearTimeout,
    };
    sandbox.globalThis = sandbox;
    vm.runInContext(scriptSource, vm.createContext(sandbox));

    assert.equal(sharedDocument.documentElement.getAttribute("data-mwi-sim-bridge-version"), "2.1.2");

    const response = await new Promise((resolve) => {
        const handler = (e) => {
            sharedDocument.removeEventListener("mwi-sim-bridge-response", handler);
            resolve(JSON.parse(e.detail));
        };
        sharedDocument.addEventListener("mwi-sim-bridge-response", handler);
        sharedDocument.dispatchEvent({
            type: "mwi-sim-bridge-request",
            detail: JSON.stringify({ requestId: "req-1" }),
        });
    });
    assert.equal(response.requestId, "req-1");
    assert.equal(response.error, undefined);
    assert.equal(response.payload.playerIDs[0], "EventHero");
});

test("bridge v2.1.2 captures only dungeon token entries from init_client_data.shopItemDetailMap", () => {
    const gmStore = new Map();
    const game = loadBridgeSandbox({ hostname: "www.milkywayidle.com", gmStore });
    const pushFrame = (obj) => {
        const ev = new game.MockMessageEvent(JSON.stringify(obj), "wss://api.milkywayidle.com/ws");
        void ev.data;
    };
    pushFrame({
        type: "init_client_data",
        shopItemDetailMap: {
            "/shop_items/apple": { itemHrid: "/items/apple", costs: [{ itemHrid: "/items/coin", count: 100 }] },
            "/shop_items/kraken_fang": { itemHrid: "/items/kraken_fang", costs: [{ itemHrid: "/items/pirate_token", count: 2000 }] },
            "/shop_items/orions_star": { itemHrid: "/items/orions_star", costs: [{ itemHrid: "/items/constellation_token", count: 3000 }] },
        },
    });
    pushFrame({
        type: "init_character_data",
        character: { id: 7, name: "TokenHero" },
        characterSkills: [{ skillHrid: "/skills/magic", level: 100 }],
        characterItems: [],
        characterAbilities: [],
    });
    const sim = loadBridgeSandbox({ hostname: "prprmoka.github.io", gmStore });
    const payload = sim.sandbox.window.__MWI_SIM_BRIDGE__.getPayload();
    assert.ok(payload.shopItemDetailMap["/shop_items/kraken_fang"]);
    assert.ok(payload.shopItemDetailMap["/shop_items/orions_star"]);
    assert.equal(payload.shopItemDetailMap["/shop_items/apple"], undefined);
});

test("simulationWorkerPool manual worker helpers clamp properly and default to min(4, max)", () => {
    assert.equal(getMaxWorkerCount(12), 12);
    assert.equal(getMaxWorkerCount(4), 4);
    assert.equal(getMaxWorkerCount(undefined), 4);
    assert.equal(getDefaultWorkerCount(12), 4);
    assert.equal(getDefaultWorkerCount(4), 4);
    assert.equal(getDefaultWorkerCount(2), 2);
    assert.equal(normalizeWorkerCount(99, 12), 12);
    assert.equal(normalizeWorkerCount(0, 12), 1);
    assert.equal(normalizeWorkerCount("bad", 12), 4);

    const storage = createMemoryStorage();
    assert.equal(getSavedWorkerCount(12, storage), 4);
    assert.equal(saveWorkerCount(7, 12, storage), 7);
    assert.equal(storage.getItem(WORKER_COUNT_STORAGE_KEY), "7");
    assert.equal(getSavedWorkerCount(12, storage), 7);
    assert.equal(getSavedWorkerCount(4, storage), 4);
    assert.equal(getSimulationWorkerCount(12, 16, 6), 6);
    assert.equal(getSimulationWorkerCount(4, 16, 12), 4);
    // Backwards-compatible legacy call without requestedWorkers
    assert.equal(getSimulationWorkerCount(8, 4), 2);
    assert.equal(getSimulationWorkerCount(64, 16), 8);
});
