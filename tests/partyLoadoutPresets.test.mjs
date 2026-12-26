import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { registerHooks } from "node:module";
import { fileURLToPath } from "node:url";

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
    createEmptyRoster,
    extractCharacterIdentity,
    findLiveMatch,
    formatSyncSummary,
    isGenericPlayerName,
    syncAllPresetsAgainstRoster,
    syncPlayerProgression,
    syncPresetAgainstRoster,
    upsertLiveRosterEntry,
} = await import("../src/partyLoadoutPresets.js");

function makeNatureMage({ id = "10086", name = "niuniu18", abilities, triggerMap, weaponHrid, weaponEnh, offHandHrid = "/items/arcane_shield", talismanGrade = 5, beltEnh = 8, houseLv = 4, shrineForce = 7, skillLv = 120, abilityLevels = {} }) {
    return {
        characterId: id,
        characterName: name,
        player: {
            staminaLevel: skillLv,
            intelligenceLevel: skillLv,
            attackLevel: 100,
            meleeLevel: 90,
            defenseLevel: skillLv,
            rangedLevel: 85,
            magicLevel: skillLv,
            equipment: [
                { itemLocationHrid: "/item_locations/main_hand", itemHrid: weaponHrid, enhancementLevel: weaponEnh },
                { itemLocationHrid: "/item_locations/off_hand", itemHrid: offHandHrid, enhancementLevel: 10 },
            ],
        },
        abilities,
        abilityLevels,
        triggerMap,
        houseRooms: {
            "/house_rooms/mystical_study": houseLv,
            "/house_rooms/dining_room": 5,
        },
        guildCombatBuffLevels: {
            force: shrineForce,
            tempo: 6,
            spirit: 6,
            rarity: 2,
            scholar: 5,
        },
        talismans: {
            belt: { hrid: "/items/orions_belt", enhancementLevel: beltEnh },
            slots: [
                {
                    slotIndex: 1,
                    talismanTypeHrid: "/talisman_types/combat",
                    modifiers: [
                        { hrid: "/talisman_modifiers/magic_damage", grade: talismanGrade },
                        { hrid: "/talisman_modifiers/ability_haste", grade: talismanGrade },
                    ],
                },
            ],
        },
        achievements: { "/achievements/first_boss": true },
        food: { "/action_types/combat": [{ itemHrid: "/items/spaceberry_cake" }] },
        drinks: { "/action_types/combat": [{ itemHrid: "/items/channeling_coffee" }] },
        personalBuffs: ["/items/seal_of_damage"],
    };
}

test("syncPlayerProgression updates levels/refined/talismans/house/shrines without changing equipped skills or triggers", () => {
    const presetA = makeNatureMage({
        abilities: [
            { abilityHrid: "/abilities/elemental_affinity", level: 70 },
            { abilityHrid: "/abilities/quick_heal", level: 80 },
            { abilityHrid: "/abilities/natures_veil", level: 71 },
            { abilityHrid: "/abilities/toxic_pollen", level: 85 },
            { abilityHrid: "/abilities/entangle", level: 82 },
        ],
        triggerMap: { "/abilities/quick_heal": [{ dependencyHrid: "/combat_trigger_dependencies/self", conditionHrid: "/combat_trigger_conditions/current_hp", comparatorHrid: "/combat_trigger_comparators/less_than_equal", value: 60 }] },
        weaponHrid: "/items/ginkgo_nature_staff",
        weaponEnh: 10,
        offHandHrid: "/items/nature_buckler",
    });

    const presetB = makeNatureMage({
        abilities: [
            { abilityHrid: "/abilities/elemental_affinity", level: 70 },
            { abilityHrid: "/abilities/natures_veil", level: 71 },
            { abilityHrid: "/abilities/toxic_pollen", level: 85 },
            { abilityHrid: "/abilities/life_drain", level: 96 },
            { abilityHrid: "/abilities/entangle", level: 82 },
        ],
        triggerMap: { "/abilities/life_drain": [{ dependencyHrid: "/combat_trigger_dependencies/targeted_enemy", conditionHrid: "/combat_trigger_conditions/current_hp", comparatorHrid: "/combat_trigger_comparators/greater_than_equal", value: 100 }] },
        weaponHrid: "/items/ginkgo_nature_staff",
        weaponEnh: 10,
        offHandHrid: "/items/nature_buckler",
    });

    // Live game character is currently using Preset A skills, but has upgraded EVERYTHING
    // including life_drain (in abilityLevels) even though life_drain is not currently equipped!
    const liveData = makeNatureMage({
        abilities: [
            { abilityHrid: "/abilities/elemental_affinity", level: 75 },
            { abilityHrid: "/abilities/quick_heal", level: 84 },
            { abilityHrid: "/abilities/natures_veil", level: 76 },
            { abilityHrid: "/abilities/toxic_pollen", level: 88 },
            { abilityHrid: "/abilities/entangle", level: 86 },
        ],
        abilityLevels: {
            "/abilities/elemental_affinity": 75,
            "/abilities/quick_heal": 84,
            "/abilities/natures_veil": 76,
            "/abilities/toxic_pollen": 88,
            "/abilities/entangle": 86,
            "/abilities/life_drain": 100,
        },
        triggerMap: {},
        weaponHrid: "/items/ginkgo_nature_staff_refined",
        weaponEnh: 12,
        offHandHrid: "/items/totally_different_shield",
        talismanGrade: 6,
        beltEnh: 10,
        houseLv: 6,
        shrineForce: 9,
        skillLv: 125,
    });
    liveData.achievements["/achievements/dungeon_clear"] = true;

    const resA = syncPlayerProgression(presetA, liveData);
    assert.equal(resA.changed, true);
    assert.deepEqual(
        resA.updated.abilities.map((a) => `${a.abilityHrid}:${a.level}`),
        [
            "/abilities/elemental_affinity:75",
            "/abilities/quick_heal:84",
            "/abilities/natures_veil:76",
            "/abilities/toxic_pollen:88",
            "/abilities/entangle:86",
        ]
    );
    assert.equal(resA.updated.player.magicLevel, 125);
    assert.equal(resA.updated.player.equipment[0].itemHrid, "/items/ginkgo_nature_staff_refined");
    assert.equal(resA.updated.player.equipment[0].enhancementLevel, 12);
    assert.equal(resA.updated.player.equipment[1].itemHrid, "/items/nature_buckler", "unrelated gear swap must NOT overwrite preset slot");
    assert.equal(resA.updated.talismans.belt.enhancementLevel, 10);
    assert.equal(resA.updated.talismans.slots[0].modifiers[0].grade, 6);
    assert.equal(resA.updated.houseRooms["/house_rooms/mystical_study"], 6);
    assert.equal(resA.updated.guildCombatBuffLevels.force, 9);
    assert.equal(resA.updated.achievements["/achievements/dungeon_clear"], true);
    assert.deepEqual(resA.updated.personalBuffs, ["/items/seal_of_damage"]);
    assert.deepEqual(resA.updated.triggerMap, presetA.triggerMap);

    // Preset B MUST keep life_drain (not replaced with quick_heal!), yet update life_drain 96 -> 100
    const resB = syncPlayerProgression(presetB, liveData);
    assert.equal(resB.changed, true);
    assert.deepEqual(
        resB.updated.abilities.map((a) => `${a.abilityHrid}:${a.level}`),
        [
            "/abilities/elemental_affinity:75",
            "/abilities/natures_veil:76",
            "/abilities/toxic_pollen:88",
            "/abilities/life_drain:100",
            "/abilities/entangle:86",
        ]
    );
    assert.equal(resB.updated.player.equipment[0].itemHrid, "/items/ginkgo_nature_staff_refined");
    assert.equal(resB.updated.player.equipment[0].enhancementLevel, 12);
    assert.deepEqual(resB.updated.triggerMap, presetB.triggerMap);
    assert.equal(presetB.abilities[3].level, 96, "original preset object must not be mutated");
});

test("roster matches by characterId first (surviving rename), ignores generic Player N names, and preserves unequipped abilityLevels", () => {
    assert.equal(isGenericPlayerName("Player 1"), true);
    assert.equal(isGenericPlayerName("玩家2"), true);
    assert.equal(isGenericPlayerName("niuniu18"), false);

    let roster = createEmptyRoster();
    const first = makeNatureMage({
        id: "777",
        name: "oldName",
        abilities: [{ abilityHrid: "/abilities/life_drain", level: 99 }],
        abilityLevels: { "/abilities/life_drain": 99 },
        triggerMap: {},
        weaponHrid: "/items/ginkgo_nature_staff",
        weaponEnh: 10,
    });
    roster = upsertLiveRosterEntry(roster, first, "oldName", 1000);

    // Renamed character with same ID, now equipping quick_heal instead of life_drain
    const second = makeNatureMage({
        id: "777",
        name: "newName",
        abilities: [{ abilityHrid: "/abilities/quick_heal", level: 85 }],
        abilityLevels: { "/abilities/quick_heal": 85 },
        triggerMap: {},
        weaponHrid: "/items/ginkgo_nature_staff_refined",
        weaponEnh: 11,
    });
    roster = upsertLiveRosterEntry(roster, second, "newName", 2000);

    const matchedById = findLiveMatch(extractCharacterIdentity({ characterId: "777" }, "Player 3"), roster);
    assert.ok(matchedById);
    assert.equal(matchedById.playerData.abilityLevels["/abilities/life_drain"], 99, "previous unequipped ability level must be preserved");
    assert.equal(matchedById.playerData.abilityLevels["/abilities/quick_heal"], 85);

    const noGenericMatch = findLiveMatch(extractCharacterIdentity({}, "Player 1"), roster);
    assert.equal(noGenericMatch, null);

    // Batch preset sync
    const p1 = {
        id: "p1",
        name: "水水自-生命吸取",
        playerNames: { "3": "oldName" },
        playerDataMap: {
            "3": JSON.stringify(first),
        },
    };
    const { presets, updatedCount, reports } = syncAllPresetsAgainstRoster([p1], roster);
    assert.equal(updatedCount, 1);
    const updatedSlot3 = JSON.parse(presets[0].playerDataMap["3"]);
    assert.equal(updatedSlot3.player.equipment[0].itemHrid, "/items/ginkgo_nature_staff_refined");
    assert.ok(formatSyncSummary(reports[0].playerReports, true).includes("精炼1"));

    // Verify syncPresetAgainstRoster name fallback when characterId is absent (legacy MWITools export)
    const legacyPreset = {
        id: "p2",
        name: "legacy",
        playerNames: { "3": "newName" },
        playerDataMap: {
            "3": JSON.stringify({ ...first, characterId: undefined, characterName: undefined }),
        },
    };
    const legacyRes = syncPresetAgainstRoster(legacyPreset, roster);
    assert.equal(legacyRes.changed, true);
});
