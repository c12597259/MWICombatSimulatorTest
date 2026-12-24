// Live rules as of v1.20261223.0 (December 24).
export const TEST_SERVER_STORAGE_KEY = "mwiCombatSimulatorTestServer";
let testServer = false;

export function setTestServerMode(enabled) {
    testServer = enabled === true;
}

export function isTestServerMode() {
    return testServer;
}

export function monsterLevelMultiplier(tier, skill) {
    return 1 + (skill === "defense" ? 0.15 : skill === "stamina" ? 0.5 : 0.25) * tier;
}

export function monsterExperienceMultiplier(tier) {
    return 1 + 0.6 * tier + 0.15 * tier * (tier - 1);
}

export function monsterDropMultiplier(tier) {
    return 1 + 0.2 * tier;
}

export function firstMonsterAbilityDelay(abilityHrid, random) {
    const quick = /_aura$/.test(abilityHrid)
        || ["/abilities/insanity", "/abilities/invincible", "/abilities/promote", "/abilities/revive"].includes(abilityHrid);
    return quick ? 0.1 + random * 0.3 : 0.3 + random * 0.4;
}

export function overallResistance(details) {
    return (details.totalArmor + (details.totalWaterResistance + details.totalNatureResistance + details.totalFireResistance) / 3) / 2;
}

// Preserve imported solo plans from before the dragon rename.
export function resolveCombatZoneHrid(hrid) {
    return hrid === '/actions/combat/thorn_dragon' ? '/actions/combat/evergreen_dragon' : hrid;
}
