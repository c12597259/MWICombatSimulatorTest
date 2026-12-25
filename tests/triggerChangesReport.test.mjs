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

const { buildTriggerChangeRows, formatTriggerChangesReport } = await import("../src/triggerOptimizerCore.js");

function makeCoords() {
    return [
        { id: "player1|/abilities/elemental_affinity|0", playerHrid: "player1", playerName: "水水1", abilityHrid: "/abilities/elemental_affinity", slots: [1], triggerIndex: 0, dependencyHrid: "/combat_trigger_dependencies/all_enemies", conditionHrid: "/combat_trigger_conditions/current_hp", comparatorHrid: "/combat_trigger_comparators/greater_than_equal", originalValue: 2001 },
        { id: "player1|/abilities/frost_surge|0", playerHrid: "player1", playerName: "水水1", abilityHrid: "/abilities/frost_surge", slots: [2], triggerIndex: 0, dependencyHrid: "/combat_trigger_dependencies/all_enemies", conditionHrid: "/combat_trigger_conditions/current_hp", comparatorHrid: "/combat_trigger_comparators/greater_than_equal", originalValue: 1001 },
        { id: "player1|/abilities/water_strike|0", playerHrid: "player1", playerName: "水水1", abilityHrid: "/abilities/water_strike", slots: [4], triggerIndex: 0, dependencyHrid: "/combat_trigger_dependencies/targeted_enemy", conditionHrid: "/combat_trigger_conditions/current_hp", comparatorHrid: "/combat_trigger_comparators/less_than_equal", originalValue: 5000 },
        { id: "player2|/abilities/elemental_affinity|0", playerHrid: "player2", playerName: "水水2", abilityHrid: "/abilities/elemental_affinity", slots: [1], triggerIndex: 0, dependencyHrid: "/combat_trigger_dependencies/all_enemies", conditionHrid: "/combat_trigger_conditions/current_hp", comparatorHrid: "/combat_trigger_comparators/greater_than_equal", originalValue: 2001 },
        { id: "player2|/abilities/frost_surge|0", playerHrid: "player2", playerName: "水水2", abilityHrid: "/abilities/frost_surge", slots: [2], triggerIndex: 0, dependencyHrid: "/combat_trigger_dependencies/all_enemies", conditionHrid: "/combat_trigger_conditions/current_hp", comparatorHrid: "/combat_trigger_comparators/greater_than_equal", originalValue: 4000 },
        { id: "player3|/abilities/elemental_affinity|0", playerHrid: "player3", playerName: "水水3", abilityHrid: "/abilities/elemental_affinity", slots: [1], triggerIndex: 0, dependencyHrid: "/combat_trigger_dependencies/all_enemies", conditionHrid: "/combat_trigger_conditions/current_hp", comparatorHrid: "/combat_trigger_comparators/greater_than_equal", originalValue: 1501 },
        { id: "player3|/abilities/fireball|0", playerHrid: "player3", playerName: "水水3", abilityHrid: "/abilities/fireball", slots: [2], triggerIndex: 0, dependencyHrid: "/combat_trigger_dependencies/targeted_enemy", conditionHrid: "/combat_trigger_conditions/current_hp", comparatorHrid: "/combat_trigger_comparators/greater_than_equal", originalValue: 3001 },
        { id: "player4|/abilities/taunt|0", playerHrid: "player4", playerName: "盾", abilityHrid: "/abilities/taunt", slots: [1, 3], triggerIndex: 0, dependencyHrid: "/combat_trigger_dependencies/targeted_enemy", conditionHrid: "/combat_trigger_conditions/current_hp", comparatorHrid: "/combat_trigger_comparators/greater_than_equal", originalValue: 6001 },
        { id: "player4|/abilities/toughness|0", playerHrid: "player4", playerName: "盾", abilityHrid: "/abilities/toughness", slots: [2], triggerIndex: 0, dependencyHrid: "/combat_trigger_dependencies/self", conditionHrid: "/combat_trigger_conditions/current_hp", comparatorHrid: "/combat_trigger_comparators/less_than_equal", originalValue: 8001 },
        { id: "player4|/abilities/heal|0", playerHrid: "player4", playerName: "盾", abilityHrid: "/abilities/heal", slots: [4], triggerIndex: 0, dependencyHrid: "/combat_trigger_dependencies/all_allies", conditionHrid: "/combat_trigger_conditions/current_hp", comparatorHrid: "/combat_trigger_comparators/less_than_equal", originalValue: 9001 },
    ];
}

test("buildTriggerChangeRows preserves all 10 checked skills with accurate deltas", () => {
    const coords = makeCoords();
    const valuesById = {
        "player1|/abilities/elemental_affinity|0": 6501,
        "player2|/abilities/frost_surge|0": 4000, // unchanged
        "player4|/abilities/taunt|0": 4501,
        "player4|/abilities/heal|0": 11001,
    };
    const result = buildTriggerChangeRows(coords, valuesById);
    assert.equal(result.totalCount, 10);
    assert.equal(result.changedCount, 3);
    assert.equal(result.unchangedCount, 7);
    assert.equal(result.rows.length, 10);

    assert.equal(result.rows[0].index, 1);
    assert.equal(result.rows[0].originalValue, 2001);
    assert.equal(result.rows[0].newValue, 6501);
    assert.equal(result.rows[0].delta, 4500);
    assert.equal(result.rows[0].changed, true);

    assert.equal(result.rows[1].newValue, 1001);
    assert.equal(result.rows[1].delta, 0);
    assert.equal(result.rows[1].changed, false);

    assert.equal(result.rows[4].newValue, 4000);
    assert.equal(result.rows[4].changed, false);

    assert.equal(result.rows[7].newValue, 4501);
    assert.equal(result.rows[7].delta, -1500);
    assert.equal(result.rows[7].changed, true);

    assert.equal(result.rows[9].newValue, 11001);
    assert.equal(result.rows[9].delta, 2000);
    assert.equal(result.rows[9].changed, true);
});

test("formatTriggerChangesReport lists all 10 checked skills in order", () => {
    const coords = makeCoords();
    const { rows } = buildTriggerChangeRows(coords, {
        "player1|/abilities/elemental_affinity|0": 6501,
        "player4|/abilities/taunt|0": 4501,
    });
    const text = formatTriggerChangesReport({
        exportedAt: "2026-12-26T06:00:00.000Z",
        zoneLabel: "星座神殿 T0",
        candidateLabel: "Stage 42 (dungeon)",
        recommended: true,
        engineText: "原生服务（Stage 42） v0.1.0",
        baselineMetrics: { avgCompletionMinutes: 45.1, completed: 320, wipeCount: 0, dps: 2140.5, deathsPerHour: 1.2 },
        candidateMetrics: { avgCompletionMinutes: 44.3, completed: 326, wipeCount: 0, dps: 2180.2, deathsPerHour: 0.8 },
        isDungeon: true,
        rows,
        resolveAbilityName: (hrid) => hrid.split("/").pop(),
        resolveConditionName: () => "当前生命值",
        resolveComparatorName: (hrid) => (hrid.includes("less") ? "<=" : ">="),
    });

    assert.match(text, /MWI 队伍 Trigger 优化变化明细/);
    assert.match(text, /所选方案：Stage 42 \(dungeon\)（推荐采纳）/);
    assert.match(text, /勾选技能总数：10 项（变化 2 项，未变化 8 项）/);
    assert.match(text, /1\. \[变化\] 水水1 \(player1\) \| 槽2 elemental_affinity \| 敌人 当前生命值 >= \| 2001 -> 6501 \(\+4500\)/);
    assert.match(text, /2\. \[未变化\] 水水1 \(player1\) \| 槽3 frost_surge \| 敌人 当前生命值 >= \| 1001 -> 1001 \(未变化\)/);
    assert.match(text, /8\. \[变化\] 盾 \(player4\) \| 槽2\/4 taunt \| 敌人 当前生命值 >= \| 6001 -> 4501 \(-1500\)/);
    assert.match(text, /10\. \[未变化\] 盾 \(player4\) \| 槽5 heal \| 队友 当前生命值 <= \| 9001 -> 9001 \(未变化\)/);
});

test("formatTriggerChangesReport handles unverified candidate without metrics", () => {
    const coords = makeCoords().slice(0, 2);
    const { rows } = buildTriggerChangeRows(coords, {
        "player1|/abilities/elemental_affinity|0": 3501,
    });
    const text = formatTriggerChangesReport({
        candidateLabel: "搜索最佳（未复核）",
        unverified: true,
        baselineMetrics: { avgCompletionMinutes: 45.0, completed: 10, wipeCount: 0, dps: 2100, deathsPerHour: 1 },
        candidateMetrics: null,
        isDungeon: true,
        rows,
    });
    assert.match(text, /未过保底复核/);
    assert.match(text, /未完成独立复核\/保底对照/);
    assert.match(text, /勾选技能总数：2 项（变化 1 项，未变化 1 项）/);
});
