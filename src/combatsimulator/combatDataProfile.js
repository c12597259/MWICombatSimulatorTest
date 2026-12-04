import actionDetailMap from "./data/actionDetailMap.json";
import combatMonsterDetailMap from "./data/combatMonsterDetailMap.json";
import abilityDetailMap from "./data/abilityDetailMap.json";
import itemDetailMap from "./data/itemDetailMap.json";
import combatStyleDetailMap from "./data/combatStyleDetailMap.json";
import damageTypeDetailMap from "./data/damageTypeDetailMap.json";
import combatTriggerConditionDetailMap from "./data/combatTriggerConditionDetailMap.json";
import testServerCombatData from "./testdata/testServerCombatData.json";
import { setTestServerMode } from "./combatRules.js";

const maps = { actionDetailMap, combatMonsterDetailMap, abilityDetailMap, itemDetailMap,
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
