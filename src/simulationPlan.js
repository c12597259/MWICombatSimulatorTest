import { calculateLevelAfterExperience } from "./experienceLevelCalculator.js";

export const SIMULATION_PLAN_SCHEMA_VERSION = 2;
export const SIMULATION_PLAN_STORAGE_KEY = "mwiCombatSimulatorPlans_v2";
export const SIMULATION_PLAN_LEGACY_STORAGE_KEYS = Object.freeze([
    "mwiCombatSimulatorPlans_v1",
]);
export const SIMULATION_PLAN_DEFAULT_TARGET_QUANTITY = 200;
export function shouldHandleSimulationPlanControlEvent(eventType, action) {
    if (eventType === "click") {
        return action === "up" || action === "down" || action === "remove";
    }
    if (eventType === "change") {
        return action === "quantity" || action === "history-source";
    }
    return false;
}

export const SIMULATION_PLAN_SKILLS = Object.freeze([
    "stamina",
    "intelligence",
    "attack",
    "melee",
    "defense",
    "ranged",
    "magic",
]);

const ALL_MAPS = Object.freeze([
    { code: "图1", mapKey: "zone:/actions/combat/smelly_planet" },
    { code: "图2", mapKey: "zone:/actions/combat/swamp_planet" },
    {
        code: "图3",
        mapKey: "zone:/actions/combat/aqua_planet",
        fragmentItemHrid: "/items/blue_key_fragment",
    },
    {
        code: "图4",
        mapKey: "zone:/actions/combat/jungle_planet",
        fragmentItemHrid: "/items/green_key_fragment",
    },
    {
        code: "图5",
        mapKey: "zone:/actions/combat/gobo_planet",
        fragmentItemHrid: "/items/purple_key_fragment",
    },
    {
        code: "图6",
        mapKey: "zone:/actions/combat/planet_of_the_eyes",
        fragmentItemHrid: "/items/white_key_fragment",
    },
    {
        code: "图7",
        mapKey: "zone:/actions/combat/sorcerers_tower",
        fragmentItemHrid: "/items/orange_key_fragment",
    },
    {
        code: "图8",
        mapKey: "zone:/actions/combat/bear_with_it",
        fragmentItemHrid: "/items/brown_key_fragment",
    },
    {
        code: "图9",
        mapKey: "zone:/actions/combat/golem_cave",
        fragmentItemHrid: "/items/stone_key_fragment",
    },
    {
        code: "图10",
        mapKey: "zone:/actions/combat/twilight_zone",
        fragmentItemHrid: "/items/dark_key_fragment",
    },
    {
        code: "图11",
        mapKey: "zone:/actions/combat/infernal_abyss",
        fragmentItemHrid: "/items/burning_key_fragment",
    },
    { code: "图12", mapKey: "zone:/actions/combat/dragon_planet", fragmentItemHrid: "/items/dragon_key_fragment", testOnly: true },
    { code: "D1", mapKey: "dungeon:/actions/combat/chimerical_den" },
    { code: "D2", mapKey: "dungeon:/actions/combat/sinister_circus" },
    { code: "D3", mapKey: "dungeon:/actions/combat/enchanted_fortress" },
    { code: "D4", mapKey: "dungeon:/actions/combat/pirate_cove" },
    { code: "D5", mapKey: "dungeon:/actions/combat/constellation_temple", testOnly: true },
].map((definition, index) => Object.freeze({
    ...definition,
    order: index,
    mapType: definition.mapKey.split(":", 1)[0],
    mapHrid: definition.mapKey.slice(definition.mapKey.indexOf(":") + 1),
})));

export const SIMULATION_PLAN_MAPS = Object.freeze(ALL_MAPS.filter(map => !map.testOnly));
const MAP_DEFINITION_BY_KEY = new Map(
    ALL_MAPS.map((definition) => [definition.mapKey, definition]),
);

const FRAGMENT_TARGETS = ALL_MAPS
    .filter((definition) => definition.fragmentItemHrid)
    .map((definition) => ({
        id: definition.fragmentItemHrid,
        type: "fragment",
        testOnly: definition.testOnly,
        code: definition.code,
        itemHrid: definition.fragmentItemHrid,
        sources: [{
            mapKey: definition.mapKey,
            itemHrid: definition.fragmentItemHrid,
            quantityPerTarget: 1,
        }],
    }));

const KEY_TARGETS = [
    {
        id: "/items/chimerical_chest_key",
        type: "key",
        code: "D1",
        itemHrid: "/items/chimerical_chest_key",
        sourceMapKeys: [
            "zone:/actions/combat/aqua_planet",
            "zone:/actions/combat/jungle_planet",
            "zone:/actions/combat/gobo_planet",
            "zone:/actions/combat/planet_of_the_eyes",
        ],
    },
    {
        id: "/items/sinister_chest_key",
        type: "key",
        code: "D2",
        itemHrid: "/items/sinister_chest_key",
        sourceMapKeys: [
            "zone:/actions/combat/gobo_planet",
            "zone:/actions/combat/sorcerers_tower",
            "zone:/actions/combat/bear_with_it",
            "zone:/actions/combat/twilight_zone",
        ],
    },
    {
        id: "/items/enchanted_chest_key",
        type: "key",
        code: "D3",
        itemHrid: "/items/enchanted_chest_key",
        sourceMapKeys: [
            "zone:/actions/combat/sorcerers_tower",
            "zone:/actions/combat/bear_with_it",
            "zone:/actions/combat/golem_cave",
            "zone:/actions/combat/infernal_abyss",
        ],
    },
    {
        id: "/items/pirate_chest_key",
        type: "key",
        code: "D4",
        itemHrid: "/items/pirate_chest_key",
        sourceMapKeys: [
            "zone:/actions/combat/planet_of_the_eyes",
            "zone:/actions/combat/golem_cave",
            "zone:/actions/combat/twilight_zone",
            "zone:/actions/combat/infernal_abyss",
        ],
    },
    {
        id: "/items/constellation_chest_key",
        type: "key",
        code: "D5",
        testOnly: true,
        itemHrid: "/items/constellation_chest_key",
        sourceMapKeys: [
            "zone:/actions/combat/golem_cave",
            "zone:/actions/combat/twilight_zone",
            "zone:/actions/combat/infernal_abyss",
            "zone:/actions/combat/dragon_planet",
        ],
    },
].map((definition) => ({
    ...definition,
    sources: definition.sourceMapKeys.map((mapKey) => ({
        mapKey,
        itemHrid: MAP_DEFINITION_BY_KEY.get(mapKey).fragmentItemHrid,
        quantityPerTarget: 0.9,
    })),
}));

const DUNGEON_TARGETS = [
    {
        id: "/items/chimerical_chest",
        type: "dungeon",
        code: "D1",
        itemHrid: "/items/chimerical_chest",
        refinementItemHrid: "/items/chimerical_refinement_chest",
        keyItemHrid: "/items/chimerical_chest_key",
        mapKey: "dungeon:/actions/combat/chimerical_den",
    },
    {
        id: "/items/sinister_chest",
        type: "dungeon",
        code: "D2",
        itemHrid: "/items/sinister_chest",
        refinementItemHrid: "/items/sinister_refinement_chest",
        keyItemHrid: "/items/sinister_chest_key",
        mapKey: "dungeon:/actions/combat/sinister_circus",
    },
    {
        id: "/items/enchanted_chest",
        type: "dungeon",
        code: "D3",
        itemHrid: "/items/enchanted_chest",
        refinementItemHrid: "/items/enchanted_refinement_chest",
        keyItemHrid: "/items/enchanted_chest_key",
        mapKey: "dungeon:/actions/combat/enchanted_fortress",
    },
    {
        id: "/items/pirate_chest",
        type: "dungeon",
        code: "D4",
        itemHrid: "/items/pirate_chest",
        refinementItemHrid: "/items/pirate_refinement_chest",
        keyItemHrid: "/items/pirate_chest_key",
        mapKey: "dungeon:/actions/combat/pirate_cove",
    },
    {
        id: "/items/constellation_chest",
        type: "dungeon",
        code: "D5",
        testOnly: true,
        itemHrid: "/items/constellation_chest",
        refinementItemHrid: "/items/constellation_refinement_chest",
        keyItemHrid: "/items/constellation_chest_key",
        mapKey: "dungeon:/actions/combat/constellation_temple",
    },
].map((definition) => ({
    ...definition,
    sources: [{
        mapKey: definition.mapKey,
        itemHrid: definition.itemHrid,
        quantityPerTarget: 1,
    }],
}));

export const TEST_SERVER_PLAN_TARGETS = Object.freeze([
    ...FRAGMENT_TARGETS,
    ...KEY_TARGETS,
    ...DUNGEON_TARGETS,
].map((definition) => Object.freeze({
    ...definition,
    sources: Object.freeze(definition.sources.map((source) => Object.freeze({ ...source }))),
})));

export const SIMULATION_PLAN_TARGETS = Object.freeze(TEST_SERVER_PLAN_TARGETS.filter(target => !target.testOnly));
const TARGET_DEFINITION_BY_ID = new Map(
    TEST_SERVER_PLAN_TARGETS.map((definition) => [definition.id, definition]),
);

function toFiniteNumber(value, fallback = 0) {
    const number = Number(value);
    return Number.isFinite(number) ? number : fallback;
}

function roundNumber(value, digits = 8) {
    const factor = 10 ** digits;
    return Math.round(toFiniteNumber(value) * factor) / factor;
}

function normalizeRateMap(value) {
    if (!value || typeof value !== "object") {
        return {};
    }
    return Object.fromEntries(Object.entries(value)
        .map(([key, amount]) => [key, roundNumber(Math.max(0, amount))])
        .filter(([, amount]) => amount > 0));
}

function addRateMap(target, source, multiplier = 1) {
    for (const [key, value] of Object.entries(source ?? {})) {
        target[key] = roundNumber(
            toFiniteNumber(target[key]) + toFiniteNumber(value) * multiplier,
        );
        if (Math.abs(target[key]) < 1e-8) {
            delete target[key];
        }
    }
}

function normalizeStartingLevels(value) {
    return Object.fromEntries(SIMULATION_PLAN_SKILLS.map((skill) => [
        skill,
        Math.max(1, Math.min(200, Math.trunc(toFiniteNumber(value?.[skill], 1)))),
    ]));
}

function normalizePlayerIdentity(name, slot) {
    const normalizedName = String(name ?? "").trim().toLocaleLowerCase();
    return normalizedName || `slot:${slot}`;
}

function createId(prefix) {
    if (globalThis.crypto?.randomUUID) {
        return globalThis.crypto.randomUUID();
    }
    return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

function getIdentitySet(players) {
    return new Set((players ?? []).map((player) => player.identity));
}

function identitySetsEqual(left, right) {
    return left.size === right.size && [...left].every((identity) => right.has(identity));
}

function getOrCreatePlayerSummary(playerMap, player) {
    let summary = playerMap.get(player.identity);
    if (!summary) {
        summary = {
            identity: player.identity,
            name: player.name,
            startingLevels: normalizeStartingLevels(player.startingLevels),
            startingSkillExperience: JSON.parse(JSON.stringify(player.startingSkillExperience || {})),
            productionSnapshot: player.productionSnapshot ? JSON.parse(JSON.stringify(player.productionSnapshot)) : null,
            combatHours: 0,
            experienceGained: {},
            consumablesUsed: {},
            expectedDrops: {},
            requiredKeys: {},
            stepCount: 0,
        };
        playerMap.set(player.identity, summary);
    }
    return summary;
}

export function getSimulationPlanMapDefinition(mapKey) {
    return MAP_DEFINITION_BY_KEY.get(String(mapKey ?? "").replace(/^test:/, "")) ?? null;
}

export function getSimulationPlanTargetDefinition(targetId) {
    return TARGET_DEFINITION_BY_ID.get(String(targetId ?? "")) ?? null;
}

export function getSimulationPlanMapOrder(mapKey) {
    return getSimulationPlanMapDefinition(mapKey)?.order ?? Number.POSITIVE_INFINITY;
}

export function compareSimulationPlanMapKeys(leftMapKey, rightMapKey) {
    const leftOrder = getSimulationPlanMapOrder(leftMapKey);
    const rightOrder = getSimulationPlanMapOrder(rightMapKey);
    if (leftOrder === rightOrder) {
        return 0;
    }
    if (!Number.isFinite(leftOrder)) {
        return 1;
    }
    if (!Number.isFinite(rightOrder)) {
        return -1;
    }
    return leftOrder - rightOrder;
}

export function getDungeonTarget(mapKey) {
    return DUNGEON_TARGETS.find(target => target.mapKey === mapKey?.replace(/^test:/, ""));
}

export function getDungeonChestExpectations(difficulty, partySize, dropQuantity = 0, testServer = false) {
    const normalizedDifficulty = Math.max(0, Math.trunc(toFiniteNumber(difficulty)));
    const regularChestPerCompletion = 5 / Math.max(1, partySize) * (1 + dropQuantity);
    const refinementPerRegularChest = normalizedDifficulty >= 2
        ? 1
        : normalizedDifficulty >= 1
            ? (testServer ? 0.36 : 0.33)
            : 0;
    return {
        regularChestPerCompletion,
        refinementPerRegularChest,
        refinementChestPerCompletion: regularChestPerCompletion * refinementPerRegularChest,
    };
}

const LEGACY_DUNGEON_DROP_QUANTITY = 0.295; // Level 20 community buff, no personal scroll.
const DUNGEON_REWARD_VERSION = 2;

export function dungeonHistoryChestRate(record, player, dungeon) {
    const savedRate = player.expectedDropsPerHour?.[dungeon.itemHrid];
    if (Number.isFinite(savedRate)) return savedRate;
    const clearsPerHour = record.simulationHours > 0 && Number.isFinite(record.completedDungeons)
        ? record.completedDungeons / record.simulationHours : record.encountersPerHour;
    return toFiniteNumber(clearsPerHour) * getDungeonChestExpectations(record.difficulty,
        record.players.length, Number.isFinite(player.combatDropQuantity)
            ? player.combatDropQuantity : LEGACY_DUNGEON_DROP_QUANTITY).regularChestPerCompletion;
}

export function createSimulationPlanHistorySource(record, { startingLevelsBySlot = {}, startingSkillExperienceBySlot = {}, productionSnapshotsBySlot = {} } = {}) {
    const mapDefinition = getSimulationPlanMapDefinition(record?.mapKey);
    if (!mapDefinition) {
        throw new Error("This history map is not supported by simulation plans.");
    }

    const isDungeon = record.mapType === "dungeon";
    const dungeonTarget = getDungeonTarget(record.mapKey);
    const itemHrid = isDungeon ? dungeonTarget?.itemHrid : mapDefinition.fragmentItemHrid;

    if (!itemHrid) {
        throw new Error("This history map cannot produce a plan target.");
    }

    return {
        recordId: String(record.id ?? ""),
        sourceCreatedAt: String(record.createdAt ?? ""),
        mapKey: mapDefinition.mapKey,
        mapType: String(record.mapType ?? mapDefinition.mapType),
        mapHrid: String(record.mapHrid ?? mapDefinition.mapHrid),
        difficulty: Math.max(0, Math.trunc(toFiniteNumber(record.difficulty))),
        itemHrid,
        refinementPerRegularChest: isDungeon
            ? getDungeonChestExpectations(record.difficulty, record.players.length, 0, record.testServer).refinementPerRegularChest
            : 0,
        ...(isDungeon && { dungeonRewardVersion: DUNGEON_REWARD_VERSION, estimatedDungeonQuantity: record.players.some(p => !Number.isFinite(p.combatDropQuantity)
            && !Number.isFinite(p.expectedDropsPerHour?.[itemHrid])) }),
        players: (record.players ?? []).map((player) => ({
            identity: normalizePlayerIdentity(player.name, player.slot),
            slot: String(player.slot ?? ""),
            name: String(player.name ?? player.playerKey ?? "").trim(),
            loadoutName: String(player.loadoutName ?? "").trim(),
            startingLevels: normalizeStartingLevels(startingLevelsBySlot[player.slot]),
            startingSkillExperience: JSON.parse(JSON.stringify(startingSkillExperienceBySlot[player.slot] || {})),
            productionSnapshot: productionSnapshotsBySlot[player.slot] ? JSON.parse(JSON.stringify(productionSnapshotsBySlot[player.slot])) : null,
            itemRatePerHour: roundNumber(Math.max(
                0,
                isDungeon
                    ? dungeonHistoryChestRate(record, player, dungeonTarget)
                    : toFiniteNumber(player.expectedDropsPerHour?.[itemHrid]),
            )),
            experiencePerHour: normalizeRateMap(player.experiencePerHour),
            runeDropsPerHour: normalizeRateMap(Object.fromEntries(
                Object.entries(player.expectedDropsPerHour ?? {}).filter(([item]) => item.endsWith("_rune")),
            )),
            consumablesPerHour: normalizeRateMap(player.consumablesPerHour),
        })),
    };
}

export function createSimulationPlanStep(
    targetId,
    {
        id = createId("plan-step"),
        targetQuantity = SIMULATION_PLAN_DEFAULT_TARGET_QUANTITY,
    } = {},
) {
    const definition = getSimulationPlanTargetDefinition(targetId);
    if (!definition) {
        throw new Error("This target is not supported by simulation plans.");
    }
    return {
        schemaVersion: SIMULATION_PLAN_SCHEMA_VERSION,
        id,
        targetId: definition.id,
        targetQuantity: Math.max(0, toFiniteNumber(targetQuantity)),
        sources: definition.sources.map((source) => ({
            ...source,
            historyRecord: null,
        })),
    };
}

export function setSimulationPlanStepHistorySource(step, mapKey, historySource) {
    const source = step?.sources?.find((entry) => entry.mapKey === mapKey);
    if (!source) {
        throw new Error("This map is not required by the selected target.");
    }
    if (historySource && historySource.mapKey !== mapKey) {
        throw new Error("The selected history record belongs to a different map.");
    }
    source.historyRecord = historySource ? JSON.parse(JSON.stringify(historySource)) : null;
    return step;
}

function fragmentLedgerKey(player) {
    const id = player.productionSnapshot?.characterId;
    return id ? `character:${id}` : `history:${player.identity}`;
}

function getFragmentBalance(ledger, player, itemHrid, inventories, enabled) {
    const key = fragmentLedgerKey(player);
    if (!ledger.has(key)) ledger.set(key, new Map());
    const items = ledger.get(key);
    if (!items.has(itemHrid)) {
        const id = String(player.productionSnapshot?.characterId || '');
        const inventory = inventories.get(id);
        const known = Boolean(id && inventory?.complete === true
            && inventory.schemaVersion === 1 && String(inventory.characterId) === id
            && Number.isFinite(Date.parse(inventory.capturedAt)) && inventory.items);
        const amount = known ? Number(inventory.items[itemHrid] || 0) : 0;
        const available = known && Number.isFinite(amount) && amount >= 0 ? amount : null;
        items.set(itemHrid, { itemHrid, available, capturedAt: known ? inventory.capturedAt : null,
            deductionEnabled: enabled, remaining: enabled ? available || 0 : 0,
            surplus: 0, required: 0, inventoryUsed: 0, gathered: 0, hours: 0, keyConsumption: 0 });
    }
    return items.get(itemHrid);
}

function calculateSimulationPlanSource(source, targetQuantity, context) {
    const requiredQuantity = roundNumber(
        Math.max(0, targetQuantity) * Math.max(0, toFiniteNumber(source.quantityPerTarget)),
    );
    const historyRecord = source.historyRecord;
    const players = (historyRecord?.players ?? []).map(player => {
        if (!context) return { ...player, missingQuantity: requiredQuantity };
        const balance = getFragmentBalance(context.ledger, player, source.itemHrid,
            context.inventories, context.enabled);
        const inventoryUsed = Math.min(requiredQuantity, balance.remaining);
        const previousSurplusUsed = Math.min(requiredQuantity - inventoryUsed, balance.surplus);
        return { ...player, requiredQuantity, inventoryAvailable: balance.available, inventoryUsed,
            previousSurplusUsed, missingQuantity: roundNumber(requiredQuantity - inventoryUsed - previousSurplusUsed) };
    });
    const missingRatePlayers = players.filter(
        (player) => player.missingQuantity > 0 && toFiniteNumber(player.itemRatePerHour) <= 0,
    );
    const selected = Boolean(historyRecord);
    const durationHours = selected && players.length > 0 && missingRatePlayers.length === 0
        ? Math.max(...players.map(
            (player) => player.missingQuantity === 0 ? 0 : player.missingQuantity / toFiniteNumber(player.itemRatePerHour),
        ))
        : Number.POSITIVE_INFINITY;

    if (context && Number.isFinite(durationHours)) {
        for (const player of players) {
            const balance = getFragmentBalance(context.ledger, player, source.itemHrid,
                context.inventories, context.enabled);
            const gathered = Math.max(0, toFiniteNumber(player.itemRatePerHour)) * durationHours;
            balance.remaining = roundNumber(balance.remaining - player.inventoryUsed);
            balance.surplus = roundNumber(balance.surplus - player.previousSurplusUsed + gathered - player.missingQuantity);
            balance.required = roundNumber(balance.required + requiredQuantity);
            balance.inventoryUsed = roundNumber(balance.inventoryUsed + player.inventoryUsed);
            balance.gathered = roundNumber(balance.gathered + gathered);
            balance.hours = roundNumber(balance.hours + durationHours);
            if (context.isKey) balance.keyConsumption = roundNumber(balance.keyConsumption
                + player.previousSurplusUsed + player.missingQuantity);
        }
    }

    return {
        ...source,
        requiredQuantity,
        selected,
        valid: Number.isFinite(durationHours),
        durationHours,
        missingRatePlayers: missingRatePlayers.map((player) => player.name),
        players: players.map((player) => ({
            ...player,
            gatheredAmount: Number.isFinite(durationHours)
                ? roundNumber(Math.max(0, toFiniteNumber(player.itemRatePerHour)) * durationHours)
                : 0,
            experienceGained: Number.isFinite(durationHours)
                ? Object.fromEntries(Object.entries(player.experiencePerHour ?? {}).map(
                    ([skill, rate]) => [skill, roundNumber(rate * durationHours)],
                ))
                : {},
            consumablesUsed: Number.isFinite(durationHours)
                ? Object.fromEntries(Object.entries(player.consumablesPerHour ?? {}).map(
                    ([itemHrid, rate]) => [itemHrid, roundNumber(rate * durationHours)],
                ))
                : {},
        })),
    };
}

export function calculateSimulationPlanStep(step, {
    inventories = new Map(), deductFragmentInventory = true, fragmentLedger = new Map(),
} = {}) {
    const definition = getSimulationPlanTargetDefinition(step?.targetId);
    const targetQuantity = Math.max(0, toFiniteNumber(step?.targetQuantity));
    if (!definition) {
        return {
            ...step,
            targetQuantity,
            valid: false,
            invalidReason: "unsupportedTarget",
            durationHours: Number.POSITIVE_INFINITY,
            sources: [],
            players: [],
        };
    }

    // Invalid/incomplete steps must never consume stock needed by a later step.
    const ledger = new Map([...fragmentLedger].map(([key, items]) => [key,
        new Map([...items].map(([item, balance]) => [item, { ...balance }]))]));
    const context = definition.type === 'fragment' || definition.type === 'key'
        ? { ledger, inventories, enabled: deductFragmentInventory, isKey: definition.type === 'key' } : null;
    const sources = (step.sources ?? []).map((source) => (
        calculateSimulationPlanSource(source, targetQuantity, context)
    ));
    const allSourcesValid = sources.length === definition.sources.length
        && sources.every((source) => source.valid);
    const sourceIdentitySets = sources.map((source) => getIdentitySet(source.players));
    const teamsMatch = definition.type !== "key"
        || sourceIdentitySets.length === 0
        || sourceIdentitySets.every((set) => identitySetsEqual(set, sourceIdentitySets[0]));
    const valid = allSourcesValid && teamsMatch;
    const durationHours = valid
        ? roundNumber(sources.reduce((total, source) => total + source.durationHours, 0))
        : Number.POSITIVE_INFINITY;
    const playerMap = new Map();

    if (valid) {
        for (const [key, items] of ledger) fragmentLedger.set(key, items);
        for (const source of sources) {
            for (const player of source.players) {
                const summary = getOrCreatePlayerSummary(playerMap, player);
                summary.combatHours += source.durationHours;
                addRateMap(summary.experienceGained, player.experienceGained);
                addRateMap(summary.consumablesUsed, player.consumablesUsed);
                addRateMap(summary.expectedDrops, player.runeDropsPerHour, source.durationHours);
                addRateMap(summary.expectedDrops, {
                    [source.itemHrid]: player.gatheredAmount,
                });

                if (definition.type === "dungeon") {
                    const refinementAmount = roundNumber(
                        player.gatheredAmount
                            * toFiniteNumber(source.historyRecord.refinementPerRegularChest),
                    );
                    addRateMap(summary.expectedDrops, {
                        [definition.refinementItemHrid]: refinementAmount,
                    });
                    addRateMap(summary.requiredKeys, {
                        [definition.keyItemHrid]: player.gatheredAmount + refinementAmount,
                    });
                }
            }
        }

        if (definition.type === "key") {
            for (const summary of playerMap.values()) {
                addRateMap(summary.expectedDrops, {
                    [definition.itemHrid]: targetQuantity,
                });
                for (const source of sources) {
                    const player = source.players.find(entry => entry.identity === summary.identity);
                    addRateMap(summary.expectedDrops, {
                        [source.itemHrid]: -(player?.missingQuantity ?? source.requiredQuantity),
                    });
                }
            }
        }
    }

    for (const summary of playerMap.values()) {
        summary.stepCount = 1;
    }

    return {
        ...step,
        targetQuantity,
        targetDefinition: definition,
        valid,
        invalidReason: !allSourcesValid
            ? "missingHistoryOrRate"
            : !teamsMatch
                ? "teamMismatch"
                : "",
        durationHours,
        sources,
        players: [...playerMap.values()],
    };
}

export function calculateSimulationPlan(plan, { inventories = new Map() } = {}) {
    const fragmentLedger = new Map();
    const deductFragmentInventory = plan?.deductFragmentInventory !== false;
    const steps = (plan?.steps ?? []).map(step => calculateSimulationPlanStep(step,
        { inventories, deductFragmentInventory, fragmentLedger }));
    const valid = steps.every((step) => step.valid);
    const totalHours = valid
        ? roundNumber(steps.reduce((total, step) => total + step.durationHours, 0))
        : Number.POSITIVE_INFINITY;
    const playerMap = new Map();

    for (const step of steps) {
        if (!step.valid) {
            continue;
        }
        for (const player of step.players) {
            const summary = getOrCreatePlayerSummary(playerMap, player);
            summary.stepCount += 1;
            summary.combatHours += player.combatHours;
            addRateMap(summary.experienceGained, player.experienceGained);
            addRateMap(summary.consumablesUsed, player.consumablesUsed);
            addRateMap(summary.expectedDrops, player.expectedDrops);
            addRateMap(summary.requiredKeys, player.requiredKeys);
        }
    }

    // A zero-rate record can become usable once stock is loaded. Keep its
    // characters reachable by the inventory bridge even while the plan is invalid.
    for (const step of steps.filter(entry => !entry.valid)) {
        for (const source of step.sources) {
            for (const player of source.players) getOrCreatePlayerSummary(playerMap, player);
        }
    }

    const players = [...playerMap.values()].map((summary) => {
        const fragmentRequirements = [...(fragmentLedger.get(fragmentLedgerKey(summary))?.values() || [])]
            .map(balance => ({ itemHrid: balance.itemHrid, required: balance.required,
                available: balance.available, inventoryUsed: balance.inventoryUsed,
                missing: balance.available === null && deductFragmentInventory ? null
                    : roundNumber(Math.max(0, balance.required - (deductFragmentInventory ? balance.available : 0))),
                gathered: balance.gathered, hours: balance.hours, capturedAt: balance.capturedAt }));
        // Previously over-produced fragments may be used by later key targets.
        for (const balance of fragmentLedger.get(fragmentLedgerKey(summary))?.values() || []) {
            const retained = roundNumber(Math.max(0, balance.gathered - balance.keyConsumption));
            if (retained > 0) summary.expectedDrops[balance.itemHrid] = retained;
            else delete summary.expectedDrops[balance.itemHrid];
        }
        return {
            ...summary,
            fragmentRequirements,
            skills: Object.fromEntries(SIMULATION_PLAN_SKILLS.map((skill) => [
                skill,
                calculateLevelAfterExperience({
                    currentLevel: summary.startingLevels[skill],
                    currentExperience: summary.startingSkillExperience?.[skill]?.startingExperience,
                    gainedExperience: toFiniteNumber(summary.experienceGained[skill]),
                }),
            ])),
        };
    });

    return {
        valid,
        totalHours,
        steps,
        players,
        deductFragmentInventory,
        fragmentInventoryComplete: !deductFragmentInventory || players.every(player =>
            player.fragmentRequirements.every(row => row.available !== null)),
    };
}

function normalizeHistorySource(value, expectedMapKey) {
    if (!value || typeof value !== "object" || value.mapKey !== expectedMapKey) {
        return null;
    }
    const players = Array.isArray(value.players) ? JSON.parse(JSON.stringify(value.players)) : [];
    if (getDungeonTarget(expectedMapKey) && (value.dungeonRewardVersion ?? 0) < DUNGEON_REWARD_VERSION && players.length) {
        const estimatedDungeonQuantity = !value.dungeonRewardVersion || Boolean(value.estimatedDungeonQuantity);
        if (estimatedDungeonQuantity) {
            // Unversioned plans used 4/3 per clear. Version 1 already accounted for party size.
            const multiplier = value.dungeonRewardVersion
                ? 1 + LEGACY_DUNGEON_DROP_QUANTITY
                : getDungeonChestExpectations(value.difficulty, players.length, LEGACY_DUNGEON_DROP_QUANTITY)
                    .regularChestPerCompletion / (4 / 3);
            for (const player of players) player.itemRatePerHour = roundNumber(player.itemRatePerHour * multiplier);
        }
        return { ...value, players, dungeonRewardVersion: DUNGEON_REWARD_VERSION, estimatedDungeonQuantity };
    }
    return {
        ...value,
        players,
    };
}

function normalizeStep(value) {
    const definition = getSimulationPlanTargetDefinition(value?.targetId);
    if (
        !definition
        || value?.schemaVersion !== SIMULATION_PLAN_SCHEMA_VERSION
        || !value.id
    ) {
        return null;
    }
    return {
        schemaVersion: SIMULATION_PLAN_SCHEMA_VERSION,
        id: String(value.id),
        targetId: definition.id,
        targetQuantity: Math.max(0, toFiniteNumber(value.targetQuantity)),
        sources: definition.sources.map((requiredSource) => {
            const savedSource = value.sources?.find(
                (source) => source?.mapKey === requiredSource.mapKey,
            );
            return {
                ...requiredSource,
                historyRecord: normalizeHistorySource(
                    savedSource?.historyRecord,
                    requiredSource.mapKey,
                ),
            };
        }),
    };
}

export function normalizeSimulationPlans(value) {
    if (!Array.isArray(value)) {
        return [];
    }
    return value.filter((plan) => plan && typeof plan === "object")
        .map((plan) => ({
            schemaVersion: SIMULATION_PLAN_SCHEMA_VERSION,
            id: String(plan.id ?? ""),
            name: String(plan.name ?? "").trim(),
            createdAt: String(plan.createdAt ?? ""),
            updatedAt: String(plan.updatedAt ?? ""),
            productionSettings: JSON.parse(JSON.stringify(plan.productionSettings || {})),
            deductFragmentInventory: plan.deductFragmentInventory !== false,
            steps: Array.isArray(plan.steps)
                ? plan.steps.map(normalizeStep).filter(Boolean)
                : [],
        }))
        .filter((plan) => plan.id && plan.name);
}
