import houseRoomDetailMap from "./combatsimulator/data/houseRoomDetailMap.json";
import itemDetailMap from "./combatsimulator/data/itemDetailMap.json";
import enhancementBonusTable from "./combatsimulator/data/enhancementLevelTotalBonusMultiplierTable.json";
import { getTotalExperienceForLevel } from "./experienceLevelCalculator.js";
import { getEnhancedFairValue } from "./marketPrices.js";

const SCORE_UNIT = 1000000;
const EPSILON = 1e-9;

const BASIC_BOOK_KEYS = [
    "poke",
    "scratch",
    "smack",
    "quick_shot",
    "water_strike",
    "fireball",
    "entangle",
    "minor_heal",
];

// Matches MWITools v26+ default enhancement profile for build-score valuation.
const ENHANCEMENT_PROFILE = Object.freeze({
    playerLevel: 148,
    houseLevel: 8,
    tool: { hrid: "/items/celestial_enhancer", enhancementLevel: 18 },
    top: { hrid: "/items/enhancers_top", enhancementLevel: 10 },
    bottoms: { hrid: "/items/enhancers_bottoms", enhancementLevel: 10 },
    gloves: { hrid: "/items/enchanted_gloves", enhancementLevel: 10 },
    cape: { hrid: "/items/chance_cape_refined", enhancementLevel: 5 },
    ultraTeaLevel: 8,
    ultraTeaSpeed: 0.06,
    blessedChance: 0.01,
    houseSpeedPerLevel: 0.01,
    houseSuccessPerLevel: 0.0005,
    baseActionSeconds: 12,
    teaDurationSeconds: 300,
});

const DEFAULT_SUCCESS_RATES = [
    0.5, 0.45, 0.45, 0.4, 0.4, 0.4, 0.35, 0.35, 0.35, 0.35,
    0.3, 0.3, 0.3, 0.3, 0.3, 0.3, 0.3, 0.3, 0.3, 0.3,
];

const DEFAULT_BONUS_MULTIPLIERS = [
    0, 1, 2.1, 3.3, 4.6, 6, 7.5, 9.1, 10.8, 12.6, 14.5,
    16.7, 19.2, 22, 25.1, 28.5, 32.2, 36.2, 40.5, 45.1, 50,
];

const flowTableCache = new Map();

function hasStats(stats) {
    return Boolean(stats && Object.keys(stats).length > 0);
}

function normalizedTable(source, fallback) {
    if (!source) return fallback;
    const values = Array.isArray(source)
        ? source
        : Object.keys(source)
            .sort((a, b) => Number(a) - Number(b))
            .map((key) => source[key]);
    return values.length ? values.map(Number) : fallback;
}

function successRateAt(table, level) {
    const idx = Math.max(0, Math.min(table.length - 1, level));
    return Number(table[idx]) || 0.3;
}

function solveLinearSystem(matrix, vector) {
    const size = matrix.length;
    const augmented = matrix.map((row, r) => [...row, vector[r]]);

    for (let col = 0; col < size; col++) {
        let pivot = col;
        for (let row = col + 1; row < size; row++) {
            if (Math.abs(augmented[row][col]) > Math.abs(augmented[pivot][col])) {
                pivot = row;
            }
        }
        if (Math.abs(augmented[pivot][col]) < 1e-12) return null;
        if (pivot !== col) {
            [augmented[col], augmented[pivot]] = [augmented[pivot], augmented[col]];
        }
        const divisor = augmented[col][col];
        for (let i = col; i <= size; i++) {
            augmented[col][i] /= divisor;
        }
        for (let row = 0; row < size; row++) {
            if (row === col) continue;
            const factor = augmented[row][col];
            if (Math.abs(factor) < 1e-15) continue;
            for (let i = col; i <= size; i++) {
                augmented[row][i] -= factor * augmented[col][i];
            }
        }
    }

    const result = augmented.map((row) => row[size]);
    return result.every(Number.isFinite) ? result : null;
}

function addTransition(matrix, from, to, rate, targetLevel) {
    if (rate <= 0 || to >= targetLevel) return;
    matrix[to][from] -= rate;
}

function calculateNormalEnhancementFlow(targetLevel, protectLevel, successRates, successBonus, blessedChance) {
    if (targetLevel < 1) return null;
    const matrix = Array.from({ length: targetLevel }, (_, r) =>
        Array.from({ length: targetLevel }, (_, c) => (r === c ? 1 : 0))
    );
    const source = Array(targetLevel).fill(0);
    source[0] = 1;
    const failRates = [];

    for (let level = 0; level < targetLevel; level++) {
        const success = Math.min(1, successRateAt(successRates, level) * (1 + successBonus));
        const fail = Math.max(0, 1 - success);
        failRates[level] = fail;
        addTransition(matrix, level, level + 1, success * (1 - blessedChance), targetLevel);
        addTransition(matrix, level, level + 2, success * blessedChance, targetLevel);
        const failLevel = level >= protectLevel ? Math.max(0, level - 1) : 0;
        addTransition(matrix, level, failLevel, fail, targetLevel);
    }

    const actions = solveLinearSystem(matrix, source);
    if (!actions || actions.some((v) => v < -EPSILON || !Number.isFinite(v))) return null;
    const normalized = actions.map((v) => (Math.abs(v) < EPSILON ? 0 : v));
    const protectionCount = normalized.reduce(
        (sum, a, lvl) => sum + (lvl >= protectLevel ? a * failRates[lvl] : 0),
        0
    );
    return {
        actionsByLevel: normalized,
        totalActions: normalized.reduce((sum, v) => sum + v, 0),
        protectionCount,
    };
}

function calculateMirrorRequirements(targetLevel, philosopherStartLevel) {
    const req = Array(targetLevel + 1).fill(0);
    req[targetLevel] = 1;
    for (let level = targetLevel - 1; level >= philosopherStartLevel; level--) {
        const actions = req[level + 1];
        req[level] += actions;
        req[level - 1] += actions;
    }
    const aCount = req[philosopherStartLevel];
    const bCount = req[philosopherStartLevel - 1];
    return { aCount, bCount, mirrorCount: aCount + bCount - 1 };
}

function getEnhancementFlowTable(targetLevel, successBonus, blessedChance) {
    const key = `${targetLevel}|${successBonus.toFixed(6)}|${blessedChance.toFixed(6)}`;
    if (flowTableCache.has(key)) return flowTableCache.get(key);

    const localNormal = Array.from({ length: targetLevel + 1 }, () => []);
    const resolveNormal = (t, p) => {
        if (!localNormal[t][p]) {
            localNormal[t][p] = calculateNormalEnhancementFlow(
                t, p, DEFAULT_SUCCESS_RATES, successBonus, blessedChance
            );
        }
        return localNormal[t][p];
    };

    const normal = Array(targetLevel + 1).fill(null);
    for (let p = 1; p <= targetLevel; p++) {
        normal[p] = resolveNormal(targetLevel, p);
    }

    const philosopher = Array.from({ length: targetLevel }, () => []);
    for (let s = 1; s < targetLevel; s++) {
        for (let p = 1; p <= s; p++) {
            const mirror = calculateMirrorRequirements(targetLevel, s);
            const aFlow = resolveNormal(s, p);
            const bFlow = s > 1 ? resolveNormal(s - 1, p) : { totalActions: 0, protectionCount: 0 };
            if (!aFlow || !bFlow) {
                philosopher[s][p] = null;
                continue;
            }
            const normalActions = mirror.aCount * aFlow.totalActions + mirror.bCount * bFlow.totalActions;
            philosopher[s][p] = {
                baseItemCount: mirror.aCount + mirror.bCount,
                mirrorCount: mirror.mirrorCount,
                protectionCount: mirror.aCount * aFlow.protectionCount + mirror.bCount * bFlow.protectionCount,
                totalActions: normalActions + mirror.mirrorCount,
            };
        }
    }

    const table = { normal, philosopher };
    if (flowTableCache.size > 128) flowTableCache.clear();
    flowTableCache.set(key, table);
    return table;
}

function getProfileEquipmentStat(equipment, stat, bonusTable) {
    const detail = itemDetailMap[equipment.hrid]?.equipmentDetail;
    const base = Number(detail?.noncombatStats?.[stat]);
    const bonus = Number(detail?.noncombatEnhancementBonuses?.[stat] ?? 0);
    const mult = Number(bonusTable[equipment.enhancementLevel]);
    if (!Number.isFinite(base) || !Number.isFinite(mult)) return null;
    return base + bonus * mult;
}

function getProfileStatsForItemLevel(itemLevel) {
    const targetLevel = Number(itemLevel);
    if (!Number.isFinite(targetLevel) || targetLevel <= 0) return null;
    const bonusTable = normalizedTable(enhancementBonusTable, DEFAULT_BONUS_MULTIPLIERS);
    const toolSuccess = getProfileEquipmentStat(ENHANCEMENT_PROFILE.tool, "enhancingSuccess", bonusTable);
    const topSpeed = getProfileEquipmentStat(ENHANCEMENT_PROFILE.top, "enhancingSpeed", bonusTable);
    const bottomsSpeed = getProfileEquipmentStat(ENHANCEMENT_PROFILE.bottoms, "enhancingSpeed", bonusTable);
    const gloveSpeed = getProfileEquipmentStat(ENHANCEMENT_PROFILE.gloves, "enhancingSpeed", bonusTable);
    const capeSpeed = getProfileEquipmentStat(ENHANCEMENT_PROFILE.cape, "enhancingSpeed", bonusTable);
    if (
        toolSuccess === null || topSpeed === null || bottomsSpeed === null
        || gloveSpeed === null || capeSpeed === null
    ) {
        return null;
    }

    const effectiveLevel = ENHANCEMENT_PROFILE.playerLevel + ENHANCEMENT_PROFILE.ultraTeaLevel;
    const levelSuccess = effectiveLevel >= targetLevel
        ? (effectiveLevel - targetLevel) * 0.0005
        : -0.5 * (1 - effectiveLevel / targetLevel);
    const successBonus = levelSuccess + toolSuccess + ENHANCEMENT_PROFILE.houseLevel * ENHANCEMENT_PROFILE.houseSuccessPerLevel;
    const speedBonus = gloveSpeed + topSpeed + bottomsSpeed + capeSpeed
        + ENHANCEMENT_PROFILE.houseLevel * ENHANCEMENT_PROFILE.houseSpeedPerLevel
        + ENHANCEMENT_PROFILE.ultraTeaSpeed
        + Math.max(0, effectiveLevel - targetLevel) * 0.01;
    return {
        successBonus,
        blessedChance: ENHANCEMENT_PROFILE.blessedChance,
        secondsPerAction: ENHANCEMENT_PROFILE.baseActionSeconds / (1 + speedBonus),
    };
}

function isBackEquipment(itemHrid, itemLocationHrid) {
    return itemLocationHrid === "/item_locations/back"
        || itemDetailMap[itemHrid]?.equipmentDetail?.type === "/equipment_types/back";
}

export function estimateEnhancedEquipmentCost(itemHrid, targetLevel, itemLocationHrid, fairValueFn = getEnhancedFairValue) {
    const target = Math.max(0, Math.floor(Number(targetLevel) || 0));
    if (target < 1) return 0;
    const baseItemHrid = itemHrid.endsWith("_refined") ? itemHrid.replace("_refined", "") : itemHrid;
    const item = itemDetailMap[baseItemHrid];
    if (!item?.enhancementCosts?.length) return 0;

    const stats = getProfileStatsForItemLevel(item.itemLevel);
    if (!stats) return 0;

    const basePrice = fairValueFn(baseItemHrid, 0);
    if (!(basePrice > 0)) return 0;

    let materialCost = 0;
    for (const cost of item.enhancementCosts) {
        const unitPrice = cost.itemHrid === "/items/coin" ? 1 : fairValueFn(cost.itemHrid, 0);
        if (!(unitPrice > 0)) return 0;
        materialCost += unitPrice * (Number(cost.count) || 0);
    }

    const ultraTeaPrice = fairValueFn("/items/ultra_enhancing_tea", 0);
    const blessedTeaPrice = fairValueFn("/items/blessed_tea", 0);
    if (!(ultraTeaPrice > 0) || !(blessedTeaPrice > 0)) return 0;

    let protectionPrice = 0;
    const considerProtection = (hrid) => {
        const val = fairValueFn(hrid, 0);
        if (val > 0 && (protectionPrice === 0 || val < protectionPrice)) {
            protectionPrice = val;
        }
    };
    if (isBackEquipment(itemHrid, itemLocationHrid)) {
        considerProtection("/items/mirror_of_protection");
    } else {
        considerProtection(baseItemHrid);
        for (const candidate of item.protectionItemHrids ?? []) {
            considerProtection(candidate);
        }
        considerProtection("/items/mirror_of_protection");
    }

    const phiPrice = fairValueFn("/items/philosophers_mirror", 0);
    const ultraTeaPerAction = (stats.secondsPerAction / ENHANCEMENT_PROFILE.teaDurationSeconds) * ultraTeaPrice;
    const blessedTeaPerAction = (stats.secondsPerAction / ENHANCEMENT_PROFILE.teaDurationSeconds) * blessedTeaPrice;
    const normalActionCost = materialCost + ultraTeaPerAction + blessedTeaPerAction;
    const table = getEnhancementFlowTable(target, stats.successBonus, stats.blessedChance);

    let bestCost = Infinity;
    for (let p = 1; p <= target; p++) {
        const flow = table.normal[p];
        if (!flow) continue;
        if (flow.protectionCount > EPSILON && !(protectionPrice > 0)) continue;
        const total = basePrice + flow.totalActions * normalActionCost + flow.protectionCount * protectionPrice;
        if (total < bestCost) bestCost = total;
    }

    if (phiPrice > 0) {
        for (let s = 1; s < target; s++) {
            for (let p = 1; p <= s; p++) {
                const flow = table.philosopher[s][p];
                if (!flow) continue;
                if (flow.protectionCount > EPSILON && !(protectionPrice > 0)) continue;
                const total = flow.baseItemCount * basePrice
                    + flow.totalActions * (materialCost + ultraTeaPerAction)
                    + (flow.totalActions - flow.mirrorCount) * blessedTeaPerAction
                    + flow.protectionCount * protectionPrice
                    + flow.mirrorCount * phiPrice;
                if (total < bestCost) bestCost = total;
            }
        }
    }

    return Number.isFinite(bestCost) && bestCost > 0 ? bestCost : 0;
}

function calculateHouseScore(houseRooms, fairValueFn) {
    let total = 0;
    if (!houseRooms || typeof houseRooms !== "object") return 0;
    for (const [roomHrid, rawLevel] of Object.entries(houseRooms)) {
        const level = Math.max(0, Math.floor(Number(rawLevel) || 0));
        if (level <= 0) continue;
        const detail = houseRoomDetailMap[roomHrid];
        if (!detail?.usableInActionTypeMap?.["/action_types/combat"]) continue;
        const upgradeCostsMap = detail.upgradeCostsMap;
        if (!upgradeCostsMap) continue;
        for (let lv = 1; lv <= level; lv++) {
            for (const cost of upgradeCostsMap[String(lv)] ?? []) {
                const fv = fairValueFn(cost.itemHrid, 0);
                if (fv > 0) {
                    total += (Number(cost.count) || 0) * fv;
                }
            }
        }
    }
    return total / SCORE_UNIT;
}

export function getAbilityExpPerBook(abilityHrid) {
    return BASIC_BOOK_KEYS.some((key) => String(abilityHrid || "").includes(key)) ? 50 : 500;
}

export function estimateEquipmentValue(itemHrid, enhancementLevel = 0, itemLocationHrid = "", fairValueFn = getEnhancedFairValue) {
    if (!itemHrid) return 0;
    const enhLevel = Math.max(0, Math.floor(Number(enhancementLevel) || 0));
    const marketValue = fairValueFn(itemHrid, enhLevel);
    let chosenValue = marketValue;
    if (enhLevel > 0) {
        const enhCost = estimateEnhancedEquipmentCost(itemHrid, enhLevel, itemLocationHrid, fairValueFn);
        if (enhCost > 0) {
            if (marketValue > 0 && Math.abs(marketValue - enhCost) / enhCost <= 0.2) {
                chosenValue = marketValue;
            } else {
                chosenValue = enhCost;
            }
        }
    }
    return chosenValue > 0 ? chosenValue : 0;
}

function calculateAbilityScore(abilities, fairValueFn) {
    let total = 0;
    if (!Array.isArray(abilities)) return 0;
    for (const entry of abilities) {
        const abilityHrid = entry?.abilityHrid;
        const level = Math.floor(Number(entry?.level) || 0);
        if (!abilityHrid || level <= 0) continue;
        const expPerBook = getAbilityExpPerBook(abilityHrid);
        let exp = 0;
        try {
            exp = getTotalExperienceForLevel(level);
        } catch {
            exp = 0;
        }
        const books = Number((exp / expPerBook + 1).toFixed(1));
        const itemHrid = abilityHrid.replace("/abilities/", "/items/");
        const fv = fairValueFn(itemHrid, 0);
        if (fv > 0) {
            total += books * fv;
        }
    }
    return total / SCORE_UNIT;
}

function calculateEquipmentScore(equipmentList, fairValueFn) {
    let total = 0;
    if (!Array.isArray(equipmentList)) return 0;
    for (const item of equipmentList) {
        const itemHrid = item?.itemHrid;
        if (!itemHrid) continue;
        const loc = item.itemLocationHrid || "";
        if (loc === "/item_locations/inventory") continue;
        const equipDetail = itemDetailMap[itemHrid]?.equipmentDetail;
        if (!equipDetail) continue;
        const isCombat = hasStats(equipDetail.combatStats) || hasStats(equipDetail.combatEnhancementBonuses);
        if (!isCombat) continue;

        const enhLevel = Math.max(0, Math.floor(Number(item.enhancementLevel) || 0));
        const chosenValue = estimateEquipmentValue(itemHrid, enhLevel, loc, fairValueFn);
        if (chosenValue > 0) {
            total += chosenValue * (Number(item.count ?? 1) || 1);
        }
    }
    return total / SCORE_UNIT;
}

function hasMeaningfulPlayerData(data) {
    if (!data || typeof data !== "object") return false;
    const player = data.player;
    if (!player || typeof player !== "object") return false;
    if (Array.isArray(player.equipment) && player.equipment.some((item) => Boolean(item?.itemHrid))) {
        return true;
    }
    if (Array.isArray(data.abilities) && data.abilities.some((ab) => Boolean(ab?.abilityHrid))) {
        return true;
    }
    if (data.houseRooms && Object.values(data.houseRooms).some((lv) => Number(lv) > 0)) {
        return true;
    }
    for (const skill of ["attack", "melee", "ranged", "magic", "defense", "stamina", "intelligence"]) {
        if (Number(player[`${skill}Level`]) > 1) return true;
    }
    return false;
}

/**
 * Calculates combat build score (战力打造分) matching MWITools v26+ / Ratatatata formulas.
 * Output values are in M (1,000,000 coins). `shrine` is null when guild credit conversion data
 * is unavailable, rendering as `—` in the UI while contributing 0 to `total`.
 */
export function calculatePlayerBuildScore(playerData, {
    fairValueFn = getEnhancedFairValue,
    guildShrineScoreFn = null,
} = {}) {
    if (!hasMeaningfulPlayerData(playerData)) {
        return {
            hasData: false,
            total: 0,
            house: 0,
            ability: 0,
            equipment: 0,
            shrine: null,
        };
    }

    const equipmentHidden = Boolean(playerData.hideWearableItems || playerData.equipmentHidden);
    const house = calculateHouseScore(playerData.houseRooms, fairValueFn);
    const ability = equipmentHidden ? 0 : calculateAbilityScore(playerData.abilities, fairValueFn);
    const equipment = equipmentHidden ? 0 : calculateEquipmentScore(playerData.player?.equipment, fairValueFn);

    let shrine = null;
    if (typeof guildShrineScoreFn === "function") {
        const raw = guildShrineScoreFn(playerData.guildCombatBuffLevels);
        shrine = Number.isFinite(raw) ? raw / SCORE_UNIT : null;
    }

    const total = house + ability + equipment + (Number.isFinite(shrine) ? shrine : 0);
    return {
        hasData: true,
        total,
        house,
        ability,
        equipment,
        shrine,
    };
}

export function formatScoreValue(value) {
    if (value === null || value === undefined || !Number.isFinite(value)) {
        return "—";
    }
    return String(Math.round(value));
}
