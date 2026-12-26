import houseRoomDetailMap from "./combatsimulator/data/houseRoomDetailMap.json";
import itemDetailMap from "./combatsimulator/data/itemDetailMap.json";
import abilityDetailMap from "./combatsimulator/data/abilityDetailMap.json";
import {
    estimateEquipmentValue,
    getAbilityExpPerBook,
} from "./buildScore.js";
import {
    COIN_HRID,
    MARKET_TAX_RATE,
    getEnhancedFairValue,
    getManualPriceOverride,
    getMarketEntry,
    resolveItemPrice,
} from "./marketPrices.js";
import {
    MAX_SKILL_LEVEL,
    MIN_SKILL_LEVEL,
    getTotalExperienceForLevel,
} from "./experienceLevelCalculator.js";
import {
    GUILD_COMBAT_SHRINE_DETAILS,
    normalizeGuildCombatShrineLevel,
    normalizeGuildCombatShrineLevels,
} from "./guildCombatShrines.js";

export const JIGS_COMBAT_SKILLS = Object.freeze([
    "stamina",
    "intelligence",
    "attack",
    "melee",
    "defense",
    "ranged",
    "magic",
]);

export const JIGS_EQUIPMENT_SLOTS = Object.freeze([
    "head",
    "body",
    "legs",
    "feet",
    "hands",
    "main_hand",
    "two_hand",
    "off_hand",
    "pouch",
    "back",
    "neck",
    "earrings",
    "ring",
    "charm",
]);

export const JIGS_MAX_ENHANCEMENT_LEVEL = 20;
export const JIGS_MAX_SHRINE_LEVEL = 20;

/**
 * Parses gold shorthand inputs like "1.5m", "250k", "2.3b", "1,200,000", "-500k".
 * Returns a finite number or null when empty/invalid.
 */
export function parseGoldInput(raw) {
    if (raw === null || raw === undefined) return null;
    const str = String(raw).trim().toLowerCase().replace(/,/g, "");
    if (!str) return null;
    const match = str.match(/^([+-]?\d*(?:\.\d+)?)([kmb])?$/);
    if (!match || !match[1] || match[1] === "+" || match[1] === "-" || match[1] === ".") return null;
    const num = Number(match[1]);
    if (!Number.isFinite(num)) return null;
    const mult = match[2] === "b" ? 1e9 : match[2] === "m" ? 1e6 : match[2] === "k" ? 1e3 : 1;
    return num * mult;
}

/**
 * Returns all combat weapon items (both main_hand and two_hand) sorted by level/sortIndex.
 */
export function getWeaponItems() {
    return Object.values(itemDetailMap)
        .filter((item) => {
            const type = item?.equipmentDetail?.type;
            return (type === "/equipment_types/main_hand" || type === "/equipment_types/two_hand")
                && isCombatEquipmentItem(item.hrid);
        })
        .sort((a, b) => (Number(a.itemLevel) || 0) - (Number(b.itemLevel) || 0) || (Number(a.sortIndex) || 0) - (Number(b.sortIndex) || 0));
}

export function getSlotForWeaponItem(itemHrid) {
    return itemDetailMap[itemHrid]?.equipmentDetail?.type === "/equipment_types/two_hand"
        ? "two_hand"
        : "main_hand";
}

/**
 * Fast O(20) market availability lookup for +1..+20 enhancement dots (no heavy DP precompute).
 */
export function getEquipmentMarketDots(itemHrid, _itemLocationHrid = "", {
    marketEntryFn = getMarketEntry,
} = {}) {
    const dots = [];
    for (let level = 1; level <= JIGS_MAX_ENHANCEMENT_LEVEL; level++) {
        if (!itemHrid) {
            dots.push({ level, onMarket: false, ask: -1, bid: -1 });
            continue;
        }
        const entry = marketEntryFn(itemHrid, level);
        const ask = Number(entry?.ask) || -1;
        const bid = Number(entry?.bid) || -1;
        dots.push({
            level,
            onMarket: ask > 0,
            ask,
            bid,
        });
    }
    return dots;
}

/**
 * Estimates single-item buy price for auto-populating equipment row override field.
 */
export function getSingleEquipmentEstimatedBuyPrice(itemHrid, enhancementLevel = 0, itemLocationHrid = "", {
    fairValueFn = getEnhancedFairValue,
    marketEntryFn = getMarketEntry,
} = {}) {
    if (!itemHrid) return { price: 0, isEstimate: false };
    const enh = Math.max(0, Math.min(JIGS_MAX_ENHANCEMENT_LEVEL, Math.floor(Number(enhancementLevel) || 0)));
    const entry = marketEntryFn(itemHrid, enh);
    if (entry?.ask > 0) return { price: entry.ask, isEstimate: false };
    const est = estimateEquipmentValue(itemHrid, enh, itemLocationHrid, fairValueFn);
    if (est > 0) return { price: est, isEstimate: true };
    if (entry?.bid > 0) return { price: entry.bid, isEstimate: true };
    return { price: 0, isEstimate: true };
}

export function getCombatHouseRooms() {
    return Object.values(houseRoomDetailMap)
        .filter((room) => room?.usableInActionTypeMap?.["/action_types/combat"])
        .map((room) => {
            const levels = Object.keys(room.upgradeCostsMap || {}).map(Number).filter(Number.isFinite);
            return {
                hrid: room.hrid,
                name: room.name || room.hrid,
                sortIndex: Number(room.sortIndex) || 0,
                maxLevel: levels.length > 0 ? Math.max(...levels) : 8,
            };
        })
        .sort((a, b) => a.sortIndex - b.sortIndex || a.hrid.localeCompare(b.hrid));
}

export function getHouseRoomMaxLevel(roomHrid) {
    const levels = Object.keys(houseRoomDetailMap[roomHrid]?.upgradeCostsMap || {})
        .map(Number)
        .filter(Number.isFinite);
    return levels.length > 0 ? Math.max(...levels) : 8;
}

export function isCombatEquipmentItem(itemHrid) {
    const detail = itemDetailMap[itemHrid]?.equipmentDetail;
    if (!detail) return false;
    const combatStats = detail.combatStats && Object.keys(detail.combatStats).length > 0;
    const enhBonuses = detail.combatEnhancementBonuses && Object.keys(detail.combatEnhancementBonuses).length > 0;
    return Boolean(combatStats || enhBonuses);
}

export function getEquipmentItemsForSlot(slot) {
    const targetType = `/equipment_types/${slot}`;
    return Object.values(itemDetailMap)
        .filter((item) => item?.equipmentDetail?.type === targetType && isCombatEquipmentItem(item.hrid))
        .sort((a, b) => (Number(a.itemLevel) || 0) - (Number(b.itemLevel) || 0) || (Number(a.sortIndex) || 0) - (Number(b.sortIndex) || 0));
}

export function getEquipmentSlotMap(playerData) {
    const map = {};
    const equip = playerData?.player?.equipment;
    if (Array.isArray(equip)) {
        for (const entry of equip) {
            if (!entry?.itemHrid) continue;
            const loc = String(entry.itemLocationHrid || "");
            if (!loc || loc === "/item_locations/inventory") continue;
            const slot = loc.replace("/item_locations/", "");
            map[slot] = {
                slot,
                itemLocationHrid: `/item_locations/${slot}`,
                itemHrid: String(entry.itemHrid),
                enhancementLevel: Math.max(0, Math.min(JIGS_MAX_ENHANCEMENT_LEVEL, Math.floor(Number(entry.enhancementLevel) || 0))),
            };
        }
    } else if (equip && typeof equip === "object") {
        for (const [key, entry] of Object.entries(equip)) {
            const hrid = entry?.itemHrid ?? entry?.hrid;
            if (!hrid) continue;
            const slot = key.replace("/equipment_types/", "").replace("/item_locations/", "");
            map[slot] = {
                slot,
                itemLocationHrid: `/item_locations/${slot}`,
                itemHrid: String(hrid),
                enhancementLevel: Math.max(0, Math.min(JIGS_MAX_ENHANCEMENT_LEVEL, Math.floor(Number(entry.enhancementLevel) || 0))),
            };
        }
    }
    return map;
}

function normalizeSlotName(slot) {
    return String(slot || "")
        .replace("/equipment_types/", "")
        .replace("/item_locations/", "")
        .trim();
}

function ensureAbilityArray(playerData) {
    const existing = Array.isArray(playerData.abilities) ? playerData.abilities : [];
    const next = [];
    for (let i = 0; i < 5; i++) {
        const entry = existing[i];
        next.push({
            abilityHrid: String(entry?.abilityHrid ?? entry?.hrid ?? ""),
            level: Math.max(0, Math.min(MAX_SKILL_LEVEL, Math.floor(Number(entry?.level) || 0))),
        });
    }
    return next;
}

function ensureConsumableArray(playerData, field) {
    const raw = Array.isArray(playerData?.[field]?.["/action_types/combat"])
        ? playerData[field]["/action_types/combat"]
        : (Array.isArray(playerData?.[field]) ? playerData[field] : []);
    const next = [];
    for (let i = 0; i < 3; i++) {
        const itemHrid = String(raw[i]?.itemHrid ?? raw[i]?.hrid ?? "");
        next.push({ itemHrid });
    }
    return next;
}

/**
 * Computes combat level matching `calcCombatLevel` in src/main.js.
 */
export function calcCombatLevelFromPlayer(playerObj) {
    const staminaLevel = Number(playerObj?.staminaLevel) || 1;
    const intelligenceLevel = Number(playerObj?.intelligenceLevel) || 1;
    const defenseLevel = Number(playerObj?.defenseLevel) || 1;
    const attackLevel = Number(playerObj?.attackLevel) || 1;
    const meleeLevel = Number(playerObj?.meleeLevel) || 1;
    const rangedLevel = Number(playerObj?.rangedLevel) || 1;
    const magicLevel = Number(playerObj?.magicLevel) || 1;
    return 0.1 * (staminaLevel + intelligenceLevel + attackLevel + defenseLevel + Math.max(meleeLevel, rangedLevel, magicLevel))
        + 0.5 * Math.max(attackLevel, defenseLevel, meleeLevel, rangedLevel, magicLevel);
}

/**
 * Recomputes `combatLevel` and `debuffOnLevelGap` across cloned party entries (exact match to main.js).
 */
export function recomputePartyLevelGapDebuffs(players) {
    if (!Array.isArray(players)) return players;
    let maxPlayerCombatLevel = 1;
    for (const p of players) {
        if (!p || typeof p !== "object") continue;
        p.combatLevel = p.player ? calcCombatLevelFromPlayer(p.player) : 1;
        maxPlayerCombatLevel = Math.max(maxPlayerCombatLevel, Number(p.combatLevel) || 1);
    }
    for (const p of players) {
        if (!p || typeof p !== "object") continue;
        const level = Math.max(1, Number(p.combatLevel) || 1);
        if (maxPlayerCombatLevel / level > 1.2) {
            const levelPercent = maxPlayerCombatLevel / level - 1.2;
            p.debuffOnLevelGap = -1 * Math.min(0.9, 3 * levelPercent);
        } else {
            p.debuffOnLevelGap = 0;
        }
    }
    return players;
}

/**
 * Deep-clones a playerData export object and applies a list of JIGS changes atomically.
 */
export function applyJigsPatchToPlayer(playerData, changes = []) {
    const cloned = structuredClone(playerData && typeof playerData === "object" ? playerData : {});
    if (!cloned.player || typeof cloned.player !== "object") {
        cloned.player = { equipment: [] };
    }
    if (!Array.isArray(cloned.player.equipment)) {
        const slotMap = getEquipmentSlotMap(cloned);
        cloned.player.equipment = Object.values(slotMap).map((item) => ({
            itemLocationHrid: item.itemLocationHrid,
            itemHrid: item.itemHrid,
            enhancementLevel: item.enhancementLevel,
        }));
    }

    const equipSlotMap = getEquipmentSlotMap(cloned);
    let equipTouched = false;
    let abilities = null;
    let food = null;
    let drinks = null;

    for (const change of changes || []) {
        if (!change || typeof change !== "object") continue;
        switch (change.kind) {
            case "equipment": {
                const slot = normalizeSlotName(change.slot);
                if (!slot) break;
                const itemHrid = String(change.itemHrid || "").trim();
                const enhancementLevel = Math.max(
                    0,
                    Math.min(JIGS_MAX_ENHANCEMENT_LEVEL, Math.floor(Number(change.enhancementLevel) || 0))
                );
                equipTouched = true;
                if (!itemHrid) {
                    delete equipSlotMap[slot];
                } else {
                    if (slot === "two_hand") {
                        delete equipSlotMap.main_hand;
                        delete equipSlotMap.off_hand;
                    } else if (slot === "main_hand" || slot === "off_hand") {
                        delete equipSlotMap.two_hand;
                    }
                    equipSlotMap[slot] = {
                        slot,
                        itemLocationHrid: `/item_locations/${slot}`,
                        itemHrid,
                        enhancementLevel,
                    };
                }
                break;
            }
            case "ability": {
                const slotIndex = Math.max(0, Math.min(4, Math.floor(Number(change.slotIndex) || 0)));
                const abilityHrid = String(change.abilityHrid || "").trim();
                const level = abilityHrid
                    ? Math.max(MIN_SKILL_LEVEL, Math.min(MAX_SKILL_LEVEL, Math.floor(Number(change.level) || 1)))
                    : 0;
                if (!abilities) abilities = ensureAbilityArray(cloned);
                abilities[slotIndex] = { abilityHrid, level };
                if (abilityHrid) {
                    if (cloned.abilityLevels && typeof cloned.abilityLevels === "object") {
                        cloned.abilityLevels[abilityHrid] = level;
                    }
                    if (cloned.learnedAbilityLevels && typeof cloned.learnedAbilityLevels === "object") {
                        const prev = Number(cloned.learnedAbilityLevels[abilityHrid]) || 0;
                        if (level > prev) cloned.learnedAbilityLevels[abilityHrid] = level;
                    }
                }
                break;
            }
            case "house": {
                const roomHrid = String(change.roomHrid || "").trim();
                if (!roomHrid) break;
                const maxLevel = getHouseRoomMaxLevel(roomHrid);
                const level = Math.max(0, Math.min(maxLevel, Math.floor(Number(change.level) || 0)));
                if (!cloned.houseRooms || typeof cloned.houseRooms !== "object") {
                    cloned.houseRooms = {};
                }
                cloned.houseRooms[roomHrid] = level;
                break;
            }
            case "skill": {
                const skill = String(change.skill || "").trim();
                if (!JIGS_COMBAT_SKILLS.includes(skill)) break;
                const level = Math.max(MIN_SKILL_LEVEL, Math.min(MAX_SKILL_LEVEL, Math.floor(Number(change.level) || 1)));
                cloned.player[`${skill}Level`] = level;
                break;
            }
            case "shrine": {
                const shrineKey = String(change.shrineKey || "").trim();
                if (!GUILD_COMBAT_SHRINE_DETAILS.some((s) => s.key === shrineKey)) break;
                const normalized = normalizeGuildCombatShrineLevels(cloned.guildCombatBuffLevels);
                normalized[shrineKey] = normalizeGuildCombatShrineLevel(change.level);
                cloned.guildCombatBuffLevels = normalized;
                break;
            }
            case "food": {
                const slotIndex = Math.max(0, Math.min(2, Math.floor(Number(change.slotIndex) || 0)));
                if (!food) food = ensureConsumableArray(cloned, "food");
                food[slotIndex] = { itemHrid: String(change.itemHrid || "").trim() };
                break;
            }
            case "drink": {
                const slotIndex = Math.max(0, Math.min(2, Math.floor(Number(change.slotIndex) || 0)));
                if (!drinks) drinks = ensureConsumableArray(cloned, "drinks");
                drinks[slotIndex] = { itemHrid: String(change.itemHrid || "").trim() };
                break;
            }
            default:
                break;
        }
    }

    if (equipTouched) {
        const nextEquipment = [];
        for (const slot of JIGS_EQUIPMENT_SLOTS) {
            const entry = equipSlotMap[slot];
            if (entry?.itemHrid) {
                nextEquipment.push({
                    itemLocationHrid: entry.itemLocationHrid,
                    itemHrid: entry.itemHrid,
                    enhancementLevel: entry.enhancementLevel,
                });
            }
        }
        // Preserve any non-standard combat slots if present in original data.
        for (const [slot, entry] of Object.entries(equipSlotMap)) {
            if (!JIGS_EQUIPMENT_SLOTS.includes(slot) && entry?.itemHrid) {
                nextEquipment.push({
                    itemLocationHrid: entry.itemLocationHrid,
                    itemHrid: entry.itemHrid,
                    enhancementLevel: entry.enhancementLevel,
                });
            }
        }
        cloned.player.equipment = nextEquipment;
    }

    if (abilities) cloned.abilities = abilities;
    if (food) cloned.food = { ...(cloned.food && typeof cloned.food === "object" ? cloned.food : {}), "/action_types/combat": food };
    if (drinks) cloned.drinks = { ...(cloned.drinks && typeof cloned.drinks === "object" ? cloned.drinks : {}), "/action_types/combat": drinks };

    cloned.combatLevel = calcCombatLevelFromPlayer(cloned.player);
    return cloned;
}

function getBuyEquipmentPrice(entry, {
    pricingMode,
    fairValueFn,
    marketEntryFn,
    manualOverrideFn,
}) {
    if (!entry?.itemHrid) return { price: 0, missing: false };
    const enh = Math.max(0, Math.floor(Number(entry.enhancementLevel) || 0));
    if (enh === 0) {
        const override = manualOverrideFn(entry.itemHrid);
        if (override !== null) return { price: override, missing: false };
    }
    if (pricingMode === "fair") {
        const val = estimateEquipmentValue(entry.itemHrid, enh, entry.itemLocationHrid, fairValueFn);
        return val > 0 ? { price: val, missing: false } : { price: 0, missing: true };
    }
    const market = marketEntryFn(entry.itemHrid, enh);
    if (market?.ask > 0) return { price: market.ask, missing: false };
    const fallback = estimateEquipmentValue(entry.itemHrid, enh, entry.itemLocationHrid, fairValueFn);
    if (fallback > 0) return { price: fallback, missing: false };
    if (market?.bid > 0) return { price: market.bid, missing: false };
    return { price: 0, missing: true };
}

function getSellEquipmentPrice(entry, {
    pricingMode,
    applySellTax,
    fairValueFn,
    marketEntryFn,
    manualOverrideFn,
}) {
    if (!entry?.itemHrid) return { price: 0, missing: false };
    if (pricingMode === "gross") return { price: 0, missing: false };
    const enh = Math.max(0, Math.floor(Number(entry.enhancementLevel) || 0));
    let raw = 0;
    if (enh === 0) {
        const override = manualOverrideFn(entry.itemHrid);
        if (override !== null) raw = override;
    }
    if (!(raw > 0)) {
        if (pricingMode === "fair") {
            raw = estimateEquipmentValue(entry.itemHrid, enh, entry.itemLocationHrid, fairValueFn);
        } else {
            const market = marketEntryFn(entry.itemHrid, enh);
            if (market?.bid > 0) raw = market.bid;
            else raw = estimateEquipmentValue(entry.itemHrid, enh, entry.itemLocationHrid, fairValueFn);
            if (!(raw > 0) && market?.ask > 0) raw = market.ask;
        }
    }
    if (!(raw > 0)) return { price: 0, missing: true };
    const taxMult = pricingMode === "net" && applySellTax ? (1 - MARKET_TAX_RATE) : 1;
    return { price: raw * taxMult, missing: false };
}

function getMaterialUnitPrice(itemHrid, { pricingMode, fairValueFn, resolvePriceFn, manualOverrideFn }) {
    if (!itemHrid) return { price: 0, missing: false };
    if (itemHrid === COIN_HRID) return { price: 1, missing: false };
    const override = manualOverrideFn(itemHrid);
    if (override !== null) return { price: override, missing: false };
    if (pricingMode === "fair") {
        const fv = fairValueFn(itemHrid, 0);
        return fv > 0 ? { price: fv, missing: false } : { price: 0, missing: true };
    }
    const resolved = resolvePriceFn(itemHrid, "ask");
    const price = Number(resolved?.price) || 0;
    if (price > 0) return { price, missing: false };
    const fv = fairValueFn(itemHrid, 0);
    return fv > 0 ? { price: fv, missing: false } : { price: 0, missing: true };
}

function sameEquipmentItem(a, b) {
    if (!a && !b) return true;
    if (!a || !b) return false;
    return a.itemHrid === b.itemHrid && a.enhancementLevel === b.enhancementLevel;
}

/**
 * Calculates upgrade cost delta between `basePlayerData` and applying `changes`.
 * Reuses `buildScore.js` formulas for fair-value parity and enhancement cost estimation.
 */
export function calculateCandidateCost(basePlayerData, changes = [], {
    pricingMode = "net",
    applySellTax = false,
    fairValueFn = getEnhancedFairValue,
    marketEntryFn = getMarketEntry,
    resolvePriceFn = resolveItemPrice,
    manualOverrideFn = getManualPriceOverride,
} = {}) {
    const mode = pricingMode === "fair" || pricingMode === "gross" ? pricingMode : "net";
    const ctx = { pricingMode: mode, applySellTax: Boolean(applySellTax), fairValueFn, marketEntryFn, resolvePriceFn, manualOverrideFn };
    const afterPlayerData = applyJigsPatchToPlayer(basePlayerData, changes);

    let totalCost = 0;
    let hasMissingPrice = false;
    let totalBooks = 0;
    const breakdown = [];
    const skillHints = [];

    // 1. Equipment diff (automatically handles two_hand <-> main_hand + off_hand and multi-slot combos).
    const beforeEquip = getEquipmentSlotMap(basePlayerData);
    const afterEquip = getEquipmentSlotMap(afterPlayerData);
    const equipSlots = new Set([...Object.keys(beforeEquip), ...Object.keys(afterEquip)]);
    for (const slot of equipSlots) {
        const oldItem = beforeEquip[slot] || null;
        const newItem = afterEquip[slot] || null;
        if (sameEquipmentItem(oldItem, newItem)) continue;

        let buyCost = 0;
        let sellCredit = 0;
        let missing = false;

        if (newItem) {
            const buy = getBuyEquipmentPrice(newItem, ctx);
            buyCost = buy.price;
            if (buy.missing) missing = true;
        }
        if (oldItem) {
            const sell = getSellEquipmentPrice(oldItem, ctx);
            sellCredit = sell.price;
            if (sell.missing) missing = true;
        }
        const delta = buyCost - sellCredit;
        totalCost += delta;
        if (missing) hasMissingPrice = true;
        breakdown.push({
            kind: "equipment",
            slot,
            from: oldItem,
            to: newItem,
            buyCost,
            sellCredit,
            cost: delta,
            missing,
        });
    }

    // 2. Ability diff (slot by slot so swaps & upgrades never double-count).
    const beforeAbilities = ensureAbilityArray(basePlayerData || {});
    const afterAbilities = ensureAbilityArray(afterPlayerData);
    for (let idx = 0; idx < 5; idx++) {
        const oldAb = beforeAbilities[idx];
        const newAb = afterAbilities[idx];
        if (oldAb.abilityHrid === newAb.abilityHrid && oldAb.level === newAb.level) continue;

        let books = 0;
        let unitPrice = 0;
        let cost = 0;
        let missing = false;

        if (newAb.abilityHrid && newAb.level > 0) {
            const expPerBook = getAbilityExpPerBook(newAb.abilityHrid);
            if (oldAb.abilityHrid === newAb.abilityHrid) {
                if (newAb.level > oldAb.level) {
                    const startExp = oldAb.level > 0 ? getTotalExperienceForLevel(oldAb.level) : 0;
                    const endExp = getTotalExperienceForLevel(newAb.level);
                    books = Math.max(0, Math.ceil((endExp - startExp) / expPerBook));
                }
            } else {
                const endExp = getTotalExperienceForLevel(newAb.level);
                books = Math.ceil(endExp / expPerBook) + 1;
            }
            if (books > 0) {
                const bookHrid = newAb.abilityHrid.replace("/abilities/", "/items/");
                const priceInfo = getMaterialUnitPrice(bookHrid, ctx);
                unitPrice = priceInfo.price;
                missing = priceInfo.missing;
                cost = books * unitPrice;
                totalBooks += books;
            }
        }
        totalCost += cost;
        if (missing) hasMissingPrice = true;
        breakdown.push({
            kind: "ability",
            slotIndex: idx,
            from: oldAb,
            to: newAb,
            books,
            unitPrice,
            cost,
            missing,
        });
    }

    // 3. House room diff.
    const beforeRooms = basePlayerData?.houseRooms && typeof basePlayerData.houseRooms === "object" ? basePlayerData.houseRooms : {};
    const afterRooms = afterPlayerData.houseRooms && typeof afterPlayerData.houseRooms === "object" ? afterPlayerData.houseRooms : {};
    const roomHrids = new Set([...Object.keys(beforeRooms), ...Object.keys(afterRooms)]);
    for (const roomHrid of roomHrids) {
        const oldLv = Math.max(0, Math.floor(Number(beforeRooms[roomHrid]) || 0));
        const newLv = Math.max(0, Math.floor(Number(afterRooms[roomHrid]) || 0));
        if (newLv === oldLv) continue;
        let cost = 0;
        let missing = false;
        const upgradeCostsMap = houseRoomDetailMap[roomHrid]?.upgradeCostsMap || {};
        if (newLv > oldLv) {
            for (let lv = oldLv + 1; lv <= newLv; lv++) {
                for (const req of upgradeCostsMap[String(lv)] || []) {
                    const priceInfo = getMaterialUnitPrice(req.itemHrid, ctx);
                    if (priceInfo.missing) missing = true;
                    cost += (Number(req.count) || 0) * priceInfo.price;
                }
            }
        }
        totalCost += cost;
        if (missing) hasMissingPrice = true;
        breakdown.push({
            kind: "house",
            roomHrid,
            fromLevel: oldLv,
            toLevel: newLv,
            cost,
            missing,
        });
    }

    // 4. Combat skills (one-time gold cost = 0; attach XP needed hint).
    for (const skill of JIGS_COMBAT_SKILLS) {
        const oldLv = Math.max(MIN_SKILL_LEVEL, Math.floor(Number(basePlayerData?.player?.[`${skill}Level`]) || 1));
        const newLv = Math.max(MIN_SKILL_LEVEL, Math.floor(Number(afterPlayerData.player?.[`${skill}Level`]) || 1));
        if (newLv === oldLv) continue;
        const expNeeded = newLv > oldLv
            ? Math.max(0, getTotalExperienceForLevel(newLv) - getTotalExperienceForLevel(oldLv))
            : 0;
        skillHints.push({ skill, fromLevel: oldLv, toLevel: newLv, expNeeded });
        breakdown.push({
            kind: "skill",
            skill,
            fromLevel: oldLv,
            toLevel: newLv,
            expNeeded,
            cost: 0,
            missing: false,
        });
    }

    // 5. Guild combat shrines (no official gold-per-credit table in repo; cost = 0, editable inline).
    const beforeShrines = normalizeGuildCombatShrineLevels(basePlayerData?.guildCombatBuffLevels);
    const afterShrines = normalizeGuildCombatShrineLevels(afterPlayerData.guildCombatBuffLevels);
    for (const { key } of GUILD_COMBAT_SHRINE_DETAILS) {
        if (beforeShrines[key] === afterShrines[key]) continue;
        breakdown.push({
            kind: "shrine",
            shrineKey: key,
            fromLevel: beforeShrines[key],
            toLevel: afterShrines[key],
            cost: 0,
            missing: false,
        });
    }

    // 6. Food / Drink swaps (recurring cost is captured in daily profit delta; capex = 0).
    const beforeFood = ensureConsumableArray(basePlayerData || {}, "food");
    const afterFood = ensureConsumableArray(afterPlayerData, "food");
    for (let i = 0; i < 3; i++) {
        if (beforeFood[i].itemHrid !== afterFood[i].itemHrid) {
            breakdown.push({ kind: "food", slotIndex: i, from: beforeFood[i].itemHrid, to: afterFood[i].itemHrid, cost: 0, missing: false });
        }
    }
    const beforeDrinks = ensureConsumableArray(basePlayerData || {}, "drinks");
    const afterDrinks = ensureConsumableArray(afterPlayerData, "drinks");
    for (let i = 0; i < 3; i++) {
        if (beforeDrinks[i].itemHrid !== afterDrinks[i].itemHrid) {
            breakdown.push({ kind: "drink", slotIndex: i, from: beforeDrinks[i].itemHrid, to: afterDrinks[i].itemHrid, cost: 0, missing: false });
        }
    }

    return {
        totalCost,
        hasMissingPrice,
        totalBooks,
        breakdown,
        skillHints,
    };
}

/**
 * Produces a deterministic deduplication key for a candidate's changes array.
 */
export function getCandidateSignature(changes = []) {
    const normalized = (changes || [])
        .map((c) => {
            if (!c || typeof c !== "object") return "";
            switch (c.kind) {
                case "equipment":
                    return `eq:${normalizeSlotName(c.slot)}:${c.itemHrid || ""}:${Math.floor(Number(c.enhancementLevel) || 0)}`;
                case "ability":
                    return `ab:${Math.floor(Number(c.slotIndex) || 0)}:${c.abilityHrid || ""}:${Math.floor(Number(c.level) || 0)}`;
                case "house":
                    return `hr:${c.roomHrid || ""}:${Math.floor(Number(c.level) || 0)}`;
                case "skill":
                    return `sk:${c.skill || ""}:${Math.floor(Number(c.level) || 0)}`;
                case "shrine":
                    return `sh:${c.shrineKey || ""}:${Math.floor(Number(c.level) || 0)}`;
                case "food":
                    return `fd:${Math.floor(Number(c.slotIndex) || 0)}:${c.itemHrid || ""}`;
                case "drink":
                    return `dr:${Math.floor(Number(c.slotIndex) || 0)}:${c.itemHrid || ""}`;
                default:
                    return JSON.stringify(c);
            }
        })
        .filter(Boolean)
        .sort();
    return normalized.join("|");
}

/**
 * Generates preset upgrade candidates for the given player data.
 */
export function generatePresetCandidates(basePlayerData, presetKind, {
    getItemName = (hrid) => itemDetailMap[hrid]?.name || hrid,
    getAbilityName = (hrid) => abilityDetailMap[hrid]?.name || hrid,
    getHouseRoomName = (hrid) => houseRoomDetailMap[hrid]?.name || hrid,
    getSkillName = (skill) => skill,
    getShrineName = (key) => key,
    makeId = (prefix) => `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
} = {}) {
    const candidates = [];
    const push = (label, changes) => {
        if (!changes.length) return;
        candidates.push({
            id: makeId(presetKind),
            label,
            changes,
            manualCostOverride: null,
        });
    };

    switch (presetKind) {
        case "equip_enh_plus1": {
            const equipMap = getEquipmentSlotMap(basePlayerData);
            for (const slot of JIGS_EQUIPMENT_SLOTS) {
                const item = equipMap[slot];
                if (!item?.itemHrid) continue;
                if (!isCombatEquipmentItem(item.itemHrid)) continue;
                if (item.enhancementLevel >= JIGS_MAX_ENHANCEMENT_LEVEL) continue;
                const nextEnh = item.enhancementLevel + 1;
                push(`${getItemName(item.itemHrid)} +${item.enhancementLevel}→+${nextEnh}`, [{
                    kind: "equipment",
                    slot,
                    itemHrid: item.itemHrid,
                    enhancementLevel: nextEnh,
                }]);
            }
            break;
        }
        case "ability_plus1":
        case "ability_plus5": {
            const delta = presetKind === "ability_plus5" ? 5 : 1;
            const abilities = ensureAbilityArray(basePlayerData || {});
            abilities.forEach((ab, idx) => {
                if (!ab.abilityHrid || ab.level <= 0 || ab.level >= MAX_SKILL_LEVEL) return;
                const nextLv = Math.min(MAX_SKILL_LEVEL, ab.level + delta);
                push(`${getAbilityName(ab.abilityHrid)} Lv${ab.level}→${nextLv}`, [{
                    kind: "ability",
                    slotIndex: idx,
                    abilityHrid: ab.abilityHrid,
                    level: nextLv,
                }]);
            });
            break;
        }
        case "house_plus1": {
            const rooms = basePlayerData?.houseRooms && typeof basePlayerData.houseRooms === "object"
                ? basePlayerData.houseRooms
                : {};
            for (const room of getCombatHouseRooms()) {
                const curLv = Math.max(0, Math.floor(Number(rooms[room.hrid]) || 0));
                if (curLv >= room.maxLevel) continue;
                const nextLv = curLv + 1;
                push(`${getHouseRoomName(room.hrid)} Lv${curLv}→${nextLv}`, [{
                    kind: "house",
                    roomHrid: room.hrid,
                    level: nextLv,
                }]);
            }
            break;
        }
        case "skill_plus1":
        case "skill_plus5": {
            const delta = presetKind === "skill_plus5" ? 5 : 1;
            for (const skill of JIGS_COMBAT_SKILLS) {
                const curLv = Math.max(MIN_SKILL_LEVEL, Math.floor(Number(basePlayerData?.player?.[`${skill}Level`]) || 1));
                if (curLv >= MAX_SKILL_LEVEL) continue;
                const nextLv = Math.min(MAX_SKILL_LEVEL, curLv + delta);
                push(`${getSkillName(skill)} Lv${curLv}→${nextLv}`, [{
                    kind: "skill",
                    skill,
                    level: nextLv,
                }]);
            }
            break;
        }
        case "shrine_plus1": {
            const shrines = normalizeGuildCombatShrineLevels(basePlayerData?.guildCombatBuffLevels);
            for (const { key } of GUILD_COMBAT_SHRINE_DETAILS) {
                const curLv = shrines[key];
                if (curLv >= JIGS_MAX_SHRINE_LEVEL) continue;
                const nextLv = curLv + 1;
                push(`${getShrineName(key)} Lv${curLv}→${nextLv}`, [{
                    kind: "shrine",
                    shrineKey: key,
                    level: nextLv,
                }]);
            }
            break;
        }
        default:
            break;
    }

    return candidates;
}
