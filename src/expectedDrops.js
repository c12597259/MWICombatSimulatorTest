import { getCombatDefinition } from "./combatsimulator/combatDataProfile.js";
import { monsterDropMultiplier } from "./combatsimulator/combatRules.js";
import { getDungeonChestExpectations, getDungeonTarget } from "./simulationPlan.js";

function tierRate(drop, tier) {
    const base = drop.dropRate + (drop.dropRatePerDifficultyTier ?? 0) * tier;
    // A negative base can cancel the tier bonus exactly, up to floating point error.
    if (base <= Number.EPSILON || tier < drop.minDifficultyTier) return 0;
    return Math.min(1, base * monsterDropMultiplier(tier));
}

function addDrop(drops, drop, rate, rolls) {
    if (!(rate > 0 && rolls > 0)) return;
    const amount = rolls * rate * (drop.minCount + drop.maxCount) / 2;
    drops.set(drop.itemHrid, (drops.get(drop.itemHrid) ?? 0) + amount);
}

export function calcExpectedDropMap(result, player) {
    const drops = new Map();
    const testServer = result.testServer === true;
    const tier = result.difficultyTier ?? 0;
    const quantity = result.combatDropQuantity?.[player] ?? 0;
    if (result.isDungeon) {
        const dungeon = getDungeonTarget("dungeon:" + result.zoneName);
        if (!dungeon || !result.dungeonsCompleted) return drops;
        const rewards = getDungeonChestExpectations(tier, result.numberOfPlayers, quantity);
        const rolls = result.dungeonsCompleted * rewards.regularChestPerCompletion;
        drops.set(dungeon.itemHrid, rolls);
        if (rewards.refinementPerRegularChest) {
            drops.set(dungeon.refinementItemHrid, result.dungeonsCompleted * rewards.refinementChestPerCompletion);
        }
        // The completion reward pool shares the chest quantity and party split.
        // Rune rewards roll independently of refinement chests and monster luck.
        const zone = getCombatDefinition("actionDetailMap", result.zoneName, testServer);
        for (const drop of zone?.combatZoneInfo?.dungeonInfo?.rewardDropTable ?? []) {
            if (drop.itemHrid.endsWith("_rune")) addDrop(drops, drop, tierRate(drop, tier), rolls);
        }
        return drops;
    }

    const share = (1 + (result.debuffOnLevelGap?.[player] ?? 0)) / result.numberOfPlayers;
    for (const monster of Object.keys(result.deaths).sort()) {
        const detail = getCombatDefinition("combatMonsterDetailMap", monster, testServer);
        if (!detail) continue;
        // Older results only have the final multipliers. Cap each kill-time
        // group separately, since a capped drop cannot offset a missed buff.
        const groups = result.dropRolls?.[player]?.[monster] ?? [{
            kills: result.deaths[monster], quantity,
            rate: result.dropRateMultiplier?.[player] ?? 1,
            rare: result.rareFindMultiplier?.[player] ?? 1,
        }];
        for (const group of groups) {
            const rolls = group.kills * share;
            // Combat Drop Quantity applies only to the regular monster drop table.
            const regularRolls = rolls * (1 + group.quantity);
            for (const drop of detail.dropTable ?? []) {
                const rate = tierRate(drop, tier) * group.rate;
                addDrop(drops, drop, Math.min(1, rate), regularRolls);
            }
            for (const drop of detail.rareDropTable ?? []) {
                if (tier < drop.minDifficultyTier) continue;
                addDrop(drops, drop, drop.dropRate * group.rare, rolls);
            }
        }
    }
    return drops;
}

// Opening a chest requires a separate key. Keep these estimates out of direct drops.
export function getChestRuneYields(drops, testServer) {
    const runes = new Map();
    for (const [item, count] of drops) {
        const table = getCombatDefinition("openableLootDropMap", item, testServer);
        for (const drop of table ?? []) {
            if (drop.itemHrid.endsWith("_rune")) addDrop(runes, drop, drop.dropRate, count);
        }
    }
    return runes;
}

// The combat simulator models a room, not an entire labyrinth run.
export function getLabyrinthPurity(floor) {
    const exits = Math.max(0, Math.trunc(floor) - 7);
    const scaled = Math.min(50, exits);
    return { chance: scaled / 50, total: scaled * (scaled + 1) / 100 + (exits - scaled) };
}
