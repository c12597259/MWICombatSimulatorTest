// Formulas verified against test.milkywayidle.com main.0f8b5657.chunk.js.
export const TEST_SERVER_STORAGE_KEY = "mwiCombatSimulatorTestServer";
let testServer = false;

export function setTestServerMode(enabled) {
    testServer = enabled === true;
}

export function isTestServerMode() {
    return testServer;
}

export function monsterLevelMultiplier(tier, skill) {
    return 1 + (skill === "defense" ? 0.15 : testServer && skill === "stamina" ? 0.5 : 0.25) * tier;
}

export function monsterExperienceMultiplier(tier) {
    return 1 + (testServer ? 0.6 : 0.5) * tier + (testServer ? 0.15 * tier * (tier - 1) : 0);
}

export function monsterDropMultiplier(tier, enabled = testServer) {
    return 1 + (enabled ? 0.2 : 0.1) * tier;
}

export function firstMonsterAbilityDelay(abilityHrid, random, fixedRoom = false) {
    if (!testServer) return fixedRoom ? 0.5 : 0.5 + random * 0.5;
    const quick = /_aura$/.test(abilityHrid)
        || ["/abilities/insanity", "/abilities/invincible", "/abilities/promote", "/abilities/revive"].includes(abilityHrid);
    return quick ? 0.1 + random * 0.3 : 0.3 + random * 0.4;
}

export function overallResistance(details) {
    return (details.totalArmor + (details.totalWaterResistance + details.totalNatureResistance + details.totalFireResistance) / 3) / 2;
}

// Preserve imported solo plans from before the dragon rename.
export function resolveCombatZoneHrid(hrid, enabled = testServer) {
    return enabled && hrid === '/actions/combat/thorn_dragon' ? '/actions/combat/evergreen_dragon' : hrid;
}
