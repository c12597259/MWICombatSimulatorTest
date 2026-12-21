import actionDetailMap from "./data/actionDetailMap.json";
import combatMonsterDetailMap from "./data/combatMonsterDetailMap.json";
import abilityDetailMap from "./data/abilityDetailMap.json";
import itemDetailMap from "./data/itemDetailMap.json";
import openableLootDropMap from "./data/openableLootDropMap.json";
import combatStyleDetailMap from "./data/combatStyleDetailMap.json";
import damageTypeDetailMap from "./data/damageTypeDetailMap.json";
import combatTriggerConditionDetailMap from "./data/combatTriggerConditionDetailMap.json";
import testServerCombatData from "./testdata/testServerCombatData.json";
import { setTestServerMode } from "./combatRules.js";

const maps = { actionDetailMap, combatMonsterDetailMap, abilityDetailMap, itemDetailMap, openableLootDropMap,
    combatStyleDetailMap, damageTypeDetailMap, combatTriggerConditionDetailMap };
const originals = Object.fromEntries(Object.entries(maps).map(([name, map]) => [name, { ...map }]));
let active = false;

// Keep imported map identities stable: every consumer in this realm sees the same profile.
// Workers select the profile before constructing any equipment, abilities or monsters.
export function setCombatDataProfile(enabled) {
    enabled = enabled === true;
    if (enabled !== active) {
        for (const [name, map] of Object.entries(maps)) {
            for (const key of Object.keys(map)) delete map[key];
            Object.assign(map, originals[name], enabled ? testServerCombatData.definitions[name] : {});
        }
        active = enabled;
    }
    setTestServerMode(enabled);
}

export const testServerDataMetadata = testServerCombatData.metadata;

// Results may be viewed after switching profiles in the editor.
export function getCombatDefinition(map, key, testServer) {
    return (testServer && testServerCombatData.definitions[map]?.[key]) || originals[map][key];
}

// Keep test-only drink selections visible in the editor when changing rules.
// The simulation still uses only items available in the active profile.
export function getCombatDrinksForEditor() {
    return Object.values({ ...originals.itemDetailMap, ...testServerCombatData.definitions.itemDetailMap })
        .filter(item => item.categoryHrid === '/item_categories/drink'
            && item.consumableDetail?.usableInActionTypeMap?.['/action_types/combat'])
        .sort((a, b) => a.sortIndex - b.sortIndex);
}
