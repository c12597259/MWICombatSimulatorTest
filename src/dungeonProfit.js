// Pure dungeon profit calculator aligned with MWI Sunrishe Toolkit v2.23.0,
// while supporting real simulator outputs (combatDropQuantity, consumablesUsed, wipes).

import actionDetailMap from "./combatsimulator/data/actionDetailMap.json";
import itemDetailMap from "./combatsimulator/data/itemDetailMap.json";
import openableLootDropMap from "./combatsimulator/data/openableLootDropMap.json";
import { getRawMarketData } from "./marketPrices.js";

export const COIN_HRID = "/items/coin";
export const COWBELL_HRID = "/items/cowbell";
export const COWBELL_BAG_HRID = "/items/bag_of_10_cowbells";
export const DEFAULT_DUNGEON_DROP_QUANTITY = 0.295;
export const DEFAULT_REGULAR_TAX_RATE = 0.04;
export const DEFAULT_COWBELL_TAX_RATE = 0.18;
export const COWBELL_BAG_FALLBACK_PRICE = 1404339;
export const DUNGEON_SHOP_CACHE_KEY = "mwi_sim_dungeon_shop_items_v1";
const ONE_HOUR_NS = 3600e9;

export const DUNGEON_TOKEN_HRIDS = Object.freeze([
    "/items/chimerical_token",
    "/items/sinister_token",
    "/items/enchanted_token",
    "/items/pirate_token",
    "/items/constellation_token",
]);

// Verified community fallback for the 4 older dungeon token shops (overridden automatically
// when live `init_client_data.shopItemDetailMap` is captured by the bridge script or passed via `shopItems`).
// Note: constellation_token (and any newly added shop items such as kraken_fang) require live shop data.
export const BUILTIN_DUNGEON_SHOP_ITEMS = Object.freeze({
    "/shop_items/chimerical_essence": { itemHrid: "/items/chimerical_essence", costs: [{ itemHrid: "/items/chimerical_token", count: 1 }] },
    "/shop_items/griffin_leather": { itemHrid: "/items/griffin_leather", costs: [{ itemHrid: "/items/chimerical_token", count: 600 }] },
    "/shop_items/manticore_sting": { itemHrid: "/items/manticore_sting", costs: [{ itemHrid: "/items/chimerical_token", count: 1000 }] },
    "/shop_items/jackalope_antler": { itemHrid: "/items/jackalope_antler", costs: [{ itemHrid: "/items/chimerical_token", count: 1200 }] },
    "/shop_items/dodocamel_plume": { itemHrid: "/items/dodocamel_plume", costs: [{ itemHrid: "/items/chimerical_token", count: 3000 }] },
    "/shop_items/griffin_talon": { itemHrid: "/items/griffin_talon", costs: [{ itemHrid: "/items/chimerical_token", count: 3000 }] },
    "/shop_items/sinister_essence": { itemHrid: "/items/sinister_essence", costs: [{ itemHrid: "/items/sinister_token", count: 1 }] },
    "/shop_items/acrobats_ribbon": { itemHrid: "/items/acrobats_ribbon", costs: [{ itemHrid: "/items/sinister_token", count: 2000 }] },
    "/shop_items/magicians_cloth": { itemHrid: "/items/magicians_cloth", costs: [{ itemHrid: "/items/sinister_token", count: 2000 }] },
    "/shop_items/chaotic_chain": { itemHrid: "/items/chaotic_chain", costs: [{ itemHrid: "/items/sinister_token", count: 3000 }] },
    "/shop_items/cursed_ball": { itemHrid: "/items/cursed_ball", costs: [{ itemHrid: "/items/sinister_token", count: 3000 }] },
    "/shop_items/sinister_cape": { itemHrid: "/items/sinister_cape", costs: [{ itemHrid: "/items/sinister_token", count: 27000 }] },
    "/shop_items/enchanted_essence": { itemHrid: "/items/enchanted_essence", costs: [{ itemHrid: "/items/enchanted_token", count: 1 }] },
    "/shop_items/royal_cloth": { itemHrid: "/items/royal_cloth", costs: [{ itemHrid: "/items/enchanted_token", count: 2000 }] },
    "/shop_items/knights_ingot": { itemHrid: "/items/knights_ingot", costs: [{ itemHrid: "/items/enchanted_token", count: 2000 }] },
    "/shop_items/bishops_scroll": { itemHrid: "/items/bishops_scroll", costs: [{ itemHrid: "/items/enchanted_token", count: 2000 }] },
    "/shop_items/regal_jewel": { itemHrid: "/items/regal_jewel", costs: [{ itemHrid: "/items/enchanted_token", count: 3000 }] },
    "/shop_items/sundering_jewel": { itemHrid: "/items/sundering_jewel", costs: [{ itemHrid: "/items/enchanted_token", count: 3000 }] },
    "/shop_items/pirate_essence": { itemHrid: "/items/pirate_essence", costs: [{ itemHrid: "/items/pirate_token", count: 1 }] },
    "/shop_items/kraken_leather": { itemHrid: "/items/kraken_leather", costs: [{ itemHrid: "/items/pirate_token", count: 2000 }] },
    "/shop_items/marksman_brooch": { itemHrid: "/items/marksman_brooch", costs: [{ itemHrid: "/items/pirate_token", count: 2000 }] },
    "/shop_items/damaged_anchor": { itemHrid: "/items/damaged_anchor", costs: [{ itemHrid: "/items/pirate_token", count: 2000 }] },
    "/shop_items/corsair_crest": { itemHrid: "/items/corsair_crest", costs: [{ itemHrid: "/items/pirate_token", count: 2000 }] },
    "/shop_items/maelstrom_plating": { itemHrid: "/items/maelstrom_plating", costs: [{ itemHrid: "/items/pirate_token", count: 2000 }] },
});

export function saveCachedDungeonShopItems(shopItems) {
    if (typeof localStorage === "undefined" || !shopItems || typeof shopItems !== "object") return false;
    const keys = Object.keys(shopItems);
    if (keys.length === 0) return false;
    try {
        localStorage.setItem(DUNGEON_SHOP_CACHE_KEY, JSON.stringify({ updatedAt: Date.now(), shopItems }));
        return true;
    } catch {
        return false;
    }
}

export function loadCachedDungeonShopItems() {
    if (typeof localStorage === "undefined") return null;
    try {
        const raw = localStorage.getItem(DUNGEON_SHOP_CACHE_KEY);
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        if (parsed?.shopItems && typeof parsed.shopItems === "object" && Object.keys(parsed.shopItems).length > 0) {
            return parsed.shopItems;
        }
        return null;
    } catch {
        return null;
    }
}

export function resolveDungeonShopItems(explicitShopItems) {
    if (explicitShopItems && typeof explicitShopItems === "object") {
        return { shopItems: explicitShopItems, source: "explicit" };
    }
    const cached = loadCachedDungeonShopItems();
    if (cached) {
        return { shopItems: cached, source: "live_cache" };
    }
    return { shopItems: BUILTIN_DUNGEON_SHOP_ITEMS, source: "builtin" };
}

export const DUNGEON_PRICE_MODES = Object.freeze([
    Object.freeze({ id: "ask_bid", label: "左买右卖", buyLabel: "左买", sellLabel: "右卖", buySide: "ask", sellSide: "bid" }),
    Object.freeze({ id: "ask_ask", label: "左买左卖", buyLabel: "左买", sellLabel: "左卖", buySide: "ask", sellSide: "ask" }),
    Object.freeze({ id: "bid_bid", label: "右买右卖", buyLabel: "右买", sellLabel: "右卖", buySide: "bid", sellSide: "bid" }),
    Object.freeze({ id: "bid_ask", label: "右买左卖", buyLabel: "右买", sellLabel: "左卖", buySide: "bid", sellSide: "ask" }),
]);

export const SPECIAL_PRICE_SOURCES = Object.freeze({
    [COWBELL_HRID]: { itemHrid: COWBELL_BAG_HRID, divisor: 10 },
    "/items/chimerical_quiver": { itemHrid: "/items/mirror_of_protection", divisor: 1 },
    "/items/sinister_cape": { itemHrid: "/items/mirror_of_protection", divisor: 1 },
    "/items/enchanted_cloak": { itemHrid: "/items/mirror_of_protection", divisor: 1 },
    "/items/gatherer_cape": { itemHrid: "/items/mirror_of_protection", divisor: 1 },
    "/items/artificer_cape": { itemHrid: "/items/mirror_of_protection", divisor: 1 },
    "/items/culinary_cape": { itemHrid: "/items/mirror_of_protection", divisor: 1 },
    "/items/chance_cape": { itemHrid: "/items/mirror_of_protection", divisor: 1 },
});

function getPositivePrice(value) {
    const num = Number(value);
    return Number.isFinite(num) && num > 0 ? num : 0;
}

export function getDungeonDropRate(drop, difficultyTier = 0) {
    if (!drop) return 0;
    const tier = Math.max(0, Math.trunc(Number(difficultyTier) || 0));
    const scaled = Array.isArray(drop.dropRate)
        ? Number(drop.dropRate[tier] || 0)
        : (Number(drop.dropRate || 0) + Number(drop.dropRatePerDifficultyTier || 0) * tier) * (1 + 0.2 * tier);
    return Math.max(0, Math.min(1, scaled));
}

export function getDungeonExpectedCount(drop, difficultyTier = 0) {
    if (!drop) return 0;
    const avgCount = (Number(drop.minCount || 0) + Number(drop.maxCount || 0)) / 2;
    return getDungeonDropRate(drop, difficultyTier) * avgCount;
}

export function isBackEquipment(itemHrid, items = itemDetailMap) {
    return items?.[itemHrid]?.equipmentDetail?.type === "/equipment_types/back";
}

export function isCowbellItem(itemHrid) {
    return itemHrid === COWBELL_HRID || itemHrid === COWBELL_BAG_HRID;
}

export function getCraftingMaterialSettings({
    useArtisanTea = false,
    useGuzzlingPouch = true,
    guzzlingLevel = 0,
    items = itemDetailMap,
} = {}) {
    if (!useArtisanTea) {
        return { materialMultiplier: 1, artisan: 0, drinkConcentration: 0 };
    }
    const artisanBuff = items?.["/items/artisan_tea"]?.consumableDetail?.buffs?.find(
        (buff) => buff.typeHrid === "/buff_types/artisan"
    );
    const guzzling = items?.["/items/guzzling_pouch"]?.equipmentDetail;
    const level = Math.max(0, Math.min(20, Math.trunc(Number(guzzlingLevel) || 0)));
    const baseConc = Number(guzzling?.noncombatStats?.drinkConcentration || 0);
    const concPerLevel = Number(guzzling?.noncombatEnhancementBonuses?.drinkConcentration || 0);
    const drinkConcentration = useGuzzlingPouch ? baseConc + level * concPerLevel : 0;
    const artisan = Math.max(0, Math.min(1, Number(artisanBuff?.flatBoost || 0) * (1 + drinkConcentration)));
    return { materialMultiplier: 1 - artisan, artisan, drinkConcentration };
}

function buildRecipeIndex(actions = actionDetailMap) {
    const recipes = new Map();
    for (const action of Object.values(actions || {})) {
        if (!Array.isArray(action?.inputItems) || !Array.isArray(action?.outputItems)) continue;
        for (const output of action.outputItems) {
            if (output?.itemHrid && Number(output.count) > 0 && !recipes.has(output.itemHrid)) {
                recipes.set(output.itemHrid, { action, outputCount: Number(output.count) });
            }
        }
    }
    return recipes;
}

const defaultRecipeIndex = buildRecipeIndex(actionDetailMap);

function getMarketRow(marketData, itemHrid) {
    const entry = marketData?.[itemHrid];
    if (!entry || typeof entry !== "object") return null;
    if (entry["0"] && typeof entry["0"] === "object") return entry["0"];
    if ("a" in entry || "b" in entry || "p" in entry) return entry;
    return null;
}

export function getDungeonDirectPrice(itemHrid, side = "bid", {
    applyMarketTax = false,
    marketData = null,
    regularTaxRate = DEFAULT_REGULAR_TAX_RATE,
    cowbellTaxRate = DEFAULT_COWBELL_TAX_RATE,
    specialPriceSources = SPECIAL_PRICE_SOURCES,
} = {}) {
    if (itemHrid === COIN_HRID) return 1;
    const special = specialPriceSources[itemHrid];
    const marketHrid = special?.itemHrid || itemHrid;
    const isCowbellBag = marketHrid === COWBELL_BAG_HRID;
    const regularMult = 1 - Math.max(0, Math.min(0.99, Number(regularTaxRate) || 0));
    const cowbellMult = 1 - Math.max(0, Math.min(0.99, Number(cowbellTaxRate) || 0));
    const marketTaxMultiplier = isCowbellBag ? cowbellMult : regularMult;
    const taxMultiplier = applyMarketTax ? marketTaxMultiplier : 1;

    const data = marketData ?? getRawMarketData() ?? {};
    const row = getMarketRow(data, marketHrid);
    let value = getPositivePrice(side === "ask" ? row?.a : row?.b);
    if (!value && side === "ask") {
        const bid = getPositivePrice(row?.b);
        if (bid) value = Math.ceil(bid / marketTaxMultiplier);
    }
    if (!value) value = getPositivePrice(row?.p);
    if (!value && isCowbellBag) value = COWBELL_BAG_FALLBACK_PRICE;
    if (value > 0 && taxMultiplier < 1) {
        value = Math.floor(value * taxMultiplier);
    }
    return value / (special?.divisor || 1);
}

export function computeDungeonTokenValues({
    applyMarketTax = false,
    marketData = null,
    shopItems = null,
    regularTaxRate = DEFAULT_REGULAR_TAX_RATE,
    cowbellTaxRate = DEFAULT_COWBELL_TAX_RATE,
    excludeBackEquipmentValue = false,
    excludeCowbellValue = false,
    items = itemDetailMap,
} = {}) {
    const tokenValues = { ask: new Map(), bid: new Map() };
    const bestItems = { ask: new Map(), bid: new Map() };
    if (!shopItems || typeof shopItems !== "object") {
        return Object.assign(tokenValues, { bestItems });
    }
    const isExcluded = (itemHrid) =>
        (Boolean(excludeBackEquipmentValue) && isBackEquipment(itemHrid, items)) ||
        (Boolean(excludeCowbellValue) && isCowbellItem(itemHrid));
    const priceOpts = { applyMarketTax, marketData, regularTaxRate, cowbellTaxRate };
    const entries = Object.values(shopItems || {});
    for (let iter = 0; iter < 20; iter++) {
        for (const shopItem of entries) {
            const costs = Array.isArray(shopItem?.costs) ? shopItem.costs : [];
            if (!costs.length || !shopItem?.itemHrid) continue;
            if (isExcluded(shopItem.itemHrid)) continue;
            for (const side of ["ask", "bid"]) {
                const outputValue =
                    tokenValues[side].get(shopItem.itemHrid) ||
                    getDungeonDirectPrice(shopItem.itemHrid, side, priceOpts);
                for (const cost of costs) {
                    if (!cost?.itemHrid || cost.itemHrid === COIN_HRID || Number(cost.count) <= 0) continue;
                    const unitVal = outputValue / (costs.length * Number(cost.count));
                    if (unitVal > (tokenValues[side].get(cost.itemHrid) || 0)) {
                        tokenValues[side].set(cost.itemHrid, unitVal);
                        bestItems[side].set(cost.itemHrid, {
                            itemHrid: shopItem.itemHrid,
                            cost: Number(cost.count),
                            unitValue: unitVal,
                        });
                    }
                }
            }
        }
    }
    return Object.assign(tokenValues, { bestItems });
}

export function expandDungeonChestDrops(rewards, {
    lootMap = openableLootDropMap,
    items = itemDetailMap,
} = {}) {
    const normalDrops = new Map();
    const refinementDrops = new Map();
    const openingKeys = new Map();
    const normalOpeningKeys = new Map();
    const refinementOpeningKeys = new Map();
    const add = (map, key, qty) => map.set(key, (map.get(key) || 0) + qty);

    const expand = (itemHrid, qty, targetDrops, targetKeys, stack = new Set()) => {
        if (!(qty > 0)) return;
        const table = itemHrid === COWBELL_BAG_HRID ? null : lootMap?.[itemHrid];
        if (!Array.isArray(table)) {
            add(targetDrops, itemHrid, qty);
            return;
        }
        const keyHrid = items?.[itemHrid]?.openKeyItemHrid;
        if (keyHrid) {
            add(openingKeys, keyHrid, qty);
            add(targetKeys, keyHrid, qty);
        }
        if (stack.has(itemHrid)) {
            add(targetDrops, itemHrid, qty);
            return;
        }
        stack.add(itemHrid);
        for (const drop of table) {
            const expQty = qty * getDungeonDropRate(drop) * ((Number(drop.minCount || 0) + Number(drop.maxCount || 0)) / 2);
            if (expQty > 0) expand(drop.itemHrid, expQty, targetDrops, targetKeys, stack);
        }
        stack.delete(itemHrid);
    };

    for (const reward of rewards) {
        expand(
            reward.itemHrid,
            reward.quantity,
            reward.isRefinement ? refinementDrops : normalDrops,
            reward.isRefinement ? refinementOpeningKeys : normalOpeningKeys
        );
    }

    return { normalDrops, refinementDrops, openingKeys, normalOpeningKeys, refinementOpeningKeys };
}

export function calculateDungeonProfit({
    actionHrid,
    difficultyTier = 0,
    partySize = 5,
    clearMinutes,
    combatDropQuantity = DEFAULT_DUNGEON_DROP_QUANTITY,
    dailyConsumablesCost = 0,
    dailyConsumablesCostBySide = null,
    useArtisanTea = false,
    useGuzzlingPouch = true,
    guzzlingLevel = 0,
    excludeBackEquipmentValue = false,
    excludeCowbellValue = false,
    applyMarketTax = true,
    regularTaxRate = DEFAULT_REGULAR_TAX_RATE,
    cowbellTaxRate = DEFAULT_COWBELL_TAX_RATE,
    directRewardScaling = "per_run",
    keySource = "materials",
    buySide = "ask",
    sellSide = "bid",
    marketData = null,
    actions = actionDetailMap,
    items = itemDetailMap,
    lootMap = openableLootDropMap,
    shopItems = null,
} = {}) {
    const action = actions?.[actionHrid];
    const dungeonInfo = action?.combatZoneInfo?.dungeonInfo;
    const minutes = Number(clearMinutes);
    if (!dungeonInfo || !(minutes > 0)) return null;

    const tier = Math.max(0, Math.min(2, Math.trunc(Number(difficultyTier) || 0)));
    const size = Math.max(1, Math.min(5, Math.trunc(Number(partySize) || 5)));
    const dropQty = Number.isFinite(Number(combatDropQuantity)) ? Math.max(0, Number(combatDropQuantity)) : DEFAULT_DUNGEON_DROP_QUANTITY;
    const clears = 1440 / minutes;

    const rewardDropTable = dungeonInfo.rewardDropTable || [];
    const refinementReward = rewardDropTable.find((d) => String(d.itemHrid || "").endsWith("_refinement_chest"));
    const refinementRate = refinementReward ? getDungeonDropRate(refinementReward, tier) : 0;

    const normalPerRun = (5 / size) * (1 + dropQty);
    const refinementPerRun = normalPerRun * refinementRate;
    const normalQuantity = clears * normalPerRun;
    const refinementQuantity = clears * refinementPerRun;

    const chestRewards = rewardDropTable
        .filter((d) => String(d.itemHrid || "").endsWith("_chest"))
        .map((d) => {
            const isRefinement = String(d.itemHrid || "").endsWith("_refinement_chest");
            return { ...d, isRefinement, quantity: isRefinement ? refinementQuantity : normalQuantity };
        });
    const expanded = expandDungeonChestDrops(chestRewards, { lootMap, items });

    const directMultiplier = directRewardScaling === "per_chest" ? normalQuantity : clears;
    const directDrops = new Map();
    const directRewards = [];
    for (const drop of rewardDropTable) {
        if (String(drop.itemHrid || "").endsWith("_chest")) continue;
        const qtyPerBase = getDungeonExpectedCount(drop, tier);
        const quantity = directMultiplier * qtyPerBase;
        if (!(quantity > 0)) continue;
        directDrops.set(drop.itemHrid, (directDrops.get(drop.itemHrid) || 0) + quantity);
        directRewards.push({
            itemHrid: drop.itemHrid,
            dropRate: getDungeonDropRate(drop, tier),
            minCount: Number(drop.minCount || 0),
            maxCount: Number(drop.maxCount || 0),
            quantity,
        });
    }

    const data = marketData ?? getRawMarketData() ?? {};
    const recipes = actions === actionDetailMap ? defaultRecipeIndex : buildRecipeIndex(actions);
    const materialSettings = getCraftingMaterialSettings({ useArtisanTea, useGuzzlingPouch, guzzlingLevel, items });
    const resolvedShop = resolveDungeonShopItems(shopItems);
    const pretaxTokenValues = computeDungeonTokenValues({
        applyMarketTax: false,
        marketData: data,
        shopItems: resolvedShop.shopItems,
        regularTaxRate,
        cowbellTaxRate,
        excludeBackEquipmentValue,
        excludeCowbellValue,
        items,
    });
    const tokenValues = applyMarketTax
        ? computeDungeonTokenValues({
              applyMarketTax: true,
              marketData: data,
              shopItems: resolvedShop.shopItems,
              regularTaxRate,
              cowbellTaxRate,
              excludeBackEquipmentValue,
              excludeCowbellValue,
              items,
          })
        : pretaxTokenValues;
    const missingPrices = new Set();

    const isExcluded = (itemHrid) =>
        (Boolean(excludeBackEquipmentValue) && isBackEquipment(itemHrid, items)) ||
        (Boolean(excludeCowbellValue) && isCowbellItem(itemHrid));

    const valueDrops = (dropMap, taxOn = applyMarketTax, activeTokenValues = tokenValues) => {
        let askTotal = 0;
        let bidTotal = 0;
        const rows = [];
        for (const [itemHrid, quantity] of dropMap.entries()) {
            const excluded = isExcluded(itemHrid);
            const priceOpts = { applyMarketTax: taxOn, marketData: data, regularTaxRate, cowbellTaxRate };
            const ask = excluded ? 0 : (activeTokenValues.ask.get(itemHrid) || getDungeonDirectPrice(itemHrid, "ask", priceOpts));
            const bid = excluded ? 0 : (activeTokenValues.bid.get(itemHrid) || getDungeonDirectPrice(itemHrid, "bid", priceOpts));
            if (!excluded && itemHrid !== COIN_HRID && ask <= 0 && bid <= 0) missingPrices.add(itemHrid);
            const askValue = quantity * ask;
            const bidValue = quantity * bid;
            askTotal += askValue;
            bidTotal += bidValue;
            rows.push({ itemHrid, quantity, ask, bid, askValue, bidValue, excluded });
        }
        return { items: rows, askTotal, bidTotal };
    };

    const grossNormalOutput = valueDrops(expanded.normalDrops, false, pretaxTokenValues);
    const grossRefinementOutput = valueDrops(expanded.refinementDrops, false, pretaxTokenValues);
    const grossDirectOutput = valueDrops(directDrops, false, pretaxTokenValues);
    const normalOutput = applyMarketTax ? valueDrops(expanded.normalDrops, true, tokenValues) : grossNormalOutput;
    const refinementOutput = applyMarketTax ? valueDrops(expanded.refinementDrops, true, tokenValues) : grossRefinementOutput;
    const directOutput = applyMarketTax ? valueDrops(directDrops, true, tokenValues) : grossDirectOutput;
    const allDrops = new Map(expanded.normalDrops);
    for (const [k, v] of expanded.refinementDrops) allDrops.set(k, (allDrops.get(k) || 0) + v);
    for (const [k, v] of directDrops) allDrops.set(k, (allDrops.get(k) || 0) + v);
    const grossTotalOutput = valueDrops(allDrops, false, pretaxTokenValues);
    const totalOutput = applyMarketTax ? valueDrops(allDrops, true, tokenValues) : grossTotalOutput;

    const dungeonTokensInDrops = [...allDrops.keys()].filter((h) => DUNGEON_TOKEN_HRIDS.includes(h));
    const tokenValuations = dungeonTokensInDrops.map((tokenHrid) => ({
        tokenHrid,
        quantity: allDrops.get(tokenHrid) || 0,
        pretaxAsk: pretaxTokenValues.bestItems?.ask?.get(tokenHrid) || null,
        pretaxBid: pretaxTokenValues.bestItems?.bid?.get(tokenHrid) || null,
        ask: tokenValues.bestItems?.ask?.get(tokenHrid) || null,
        bid: tokenValues.bestItems?.bid?.get(tokenHrid) || null,
    }));

    const costPriceOf = (itemHrid, side, mode) => {
        const buyOpts = { applyMarketTax: false, marketData: data, regularTaxRate, cowbellTaxRate };
        if (mode !== "materials") {
            const p = getDungeonDirectPrice(itemHrid, side, buyOpts);
            if (p <= 0 && itemHrid !== COIN_HRID) missingPrices.add(itemHrid);
            return p;
        }
        const recipe = recipes.get(itemHrid);
        if (!recipe) {
            missingPrices.add(itemHrid);
            return 0;
        }
        let sum = 0;
        for (const input of recipe.action.inputItems) {
            const p = getDungeonDirectPrice(input.itemHrid, side, buyOpts);
            if (p <= 0 && input.itemHrid !== COIN_HRID) missingPrices.add(input.itemHrid);
            sum += (Number(input.count || 0) / recipe.outputCount) * materialSettings.materialMultiplier * p;
        }
        return sum;
    };

    const ticketHrid = dungeonInfo.keyItemHrid;
    const ticketQuantity = normalQuantity;
    const dailyConsumablesCoins = Math.max(0, Number(dailyConsumablesCost) || 0);
    const consumablesAsk =
        dailyConsumablesCostBySide?.ask !== undefined
            ? Math.max(0, Number(dailyConsumablesCostBySide.ask) || 0)
            : dailyConsumablesCoins;
    const consumablesBid =
        dailyConsumablesCostBySide?.bid !== undefined
            ? Math.max(0, Number(dailyConsumablesCostBySide.bid) || 0)
            : dailyConsumablesCoins;

    const buildCostScenario = (mode) => {
        const ticketPrices = {
            ask: costPriceOf(ticketHrid, "ask", mode),
            bid: costPriceOf(ticketHrid, "bid", mode),
        };
        const openingKeyList = [...expanded.openingKeys.entries()].map(([itemHrid, quantity]) => ({
            itemHrid,
            quantity,
            ask: costPriceOf(itemHrid, "ask", mode),
            bid: costPriceOf(itemHrid, "bid", mode),
        }));
        const keyPriceMap = new Map(openingKeyList.map((k) => [k.itemHrid, k]));
        const sumKeys = (map, side) =>
            [...map.entries()].reduce((acc, [h, q]) => acc + q * (keyPriceMap.get(h)?.[side] || 0), 0);

        const ticketCostAsk = ticketQuantity * ticketPrices.ask;
        const ticketCostBid = ticketQuantity * ticketPrices.bid;
        const normalOpeningAsk = sumKeys(expanded.normalOpeningKeys, "ask");
        const normalOpeningBid = sumKeys(expanded.normalOpeningKeys, "bid");
        const refinementOpeningAsk = sumKeys(expanded.refinementOpeningKeys, "ask");
        const refinementOpeningBid = sumKeys(expanded.refinementOpeningKeys, "bid");
        const openingAsk = normalOpeningAsk + refinementOpeningAsk;
        const openingBid = normalOpeningBid + refinementOpeningBid;

        const profitConservative =
            normalOutput.bidTotal + refinementOutput.bidTotal + directOutput.bidTotal - ticketCostAsk - openingAsk - consumablesAsk;
        const profitOptimistic =
            normalOutput.askTotal + refinementOutput.askTotal + directOutput.askTotal - ticketCostBid - openingBid - consumablesBid;

        return {
            ticketPrices,
            openingKeys: openingKeyList,
            ticketCostConservative: ticketCostAsk,
            ticketCostOptimistic: ticketCostBid,
            normalOpeningCostConservative: normalOpeningAsk,
            normalOpeningCostOptimistic: normalOpeningBid,
            refinementOpeningCostConservative: refinementOpeningAsk,
            refinementOpeningCostOptimistic: refinementOpeningBid,
            openingCostConservative: openingAsk,
            openingCostOptimistic: openingBid,
            consumablesCostAsk: consumablesAsk,
            consumablesCostBid: consumablesBid,
            totalCostConservative: ticketCostAsk + openingAsk + consumablesAsk,
            totalCostOptimistic: ticketCostBid + openingBid + consumablesBid,
            profitConservative,
            profitOptimistic,
            profitPerRunConservative: clears > 0 ? profitConservative / clears : 0,
            profitPerRunOptimistic: clears > 0 ? profitOptimistic / clears : 0,
        };
    };

    const costScenarios = {
        materials: buildCostScenario("materials"),
        market: buildCostScenario("market"),
    };

    const totalOpeningKeyQty = [...expanded.openingKeys.values()].reduce((acc, q) => acc + q, 0);

    const buildModeEntry = (src, modeMeta) => {
        const sc = costScenarios[src];
        const isAskBuy = modeMeta.buySide === "ask";
        const isAskSell = modeMeta.sellSide === "ask";
        const tCost = isAskBuy ? sc.ticketCostConservative : sc.ticketCostOptimistic;
        const nOpen = isAskBuy ? sc.normalOpeningCostConservative : sc.normalOpeningCostOptimistic;
        const rOpen = isAskBuy ? sc.refinementOpeningCostConservative : sc.refinementOpeningCostOptimistic;
        const openCost = nOpen + rOpen;
        const consCost = isAskBuy ? consumablesAsk : consumablesBid;
        const tCostUnit = isAskBuy ? sc.ticketPrices.ask : sc.ticketPrices.bid;
        const openUnit = totalOpeningKeyQty > 0 ? openCost / totalOpeningKeyQty : 0;

        const grossNormal = isAskSell ? grossNormalOutput.askTotal : grossNormalOutput.bidTotal;
        const grossRefinement = isAskSell ? grossRefinementOutput.askTotal : grossRefinementOutput.bidTotal;
        const grossDirect = isAskSell ? grossDirectOutput.askTotal : grossDirectOutput.bidTotal;
        const nRev = isAskSell ? normalOutput.askTotal : normalOutput.bidTotal;
        const rRev = isAskSell ? refinementOutput.askTotal : refinementOutput.bidTotal;
        const dRev = isAskSell ? directOutput.askTotal : directOutput.bidTotal;

        const nDailyProfit = nRev - tCost - nOpen;
        const rDailyProfit = rRev - rOpen;
        const netDailyProfit = nDailyProfit + rDailyProfit + dRev - consCost;

        return {
            keySource: src,
            modeId: modeMeta.id,
            label: modeMeta.label,
            buyLabel: modeMeta.buyLabel,
            sellLabel: modeMeta.sellLabel,
            buySide: modeMeta.buySide,
            sellSide: modeMeta.sellSide,
            ticketUnitCost: tCostUnit,
            openingKeyUnitCost: openUnit,
            openingKeyPrices: sc.openingKeys.map((k) => ({
                itemHrid: k.itemHrid,
                quantity: k.quantity,
                unitCost: isAskBuy ? k.ask : k.bid,
            })),
            ticketCost: tCost,
            normalOpeningCost: nOpen,
            refinementOpeningCost: rOpen,
            openingCost: openCost,
            dailyConsumablesCost: consCost,
            totalCost: tCost + openCost + consCost,
            grossNormalRevenue: grossNormal,
            grossRefinementRevenue: grossRefinement,
            grossDirectRevenue: grossDirect,
            grossTotalRevenue: grossNormal + grossRefinement + grossDirect,
            normalRevenue: nRev,
            refinementRevenue: rRev,
            directRevenue: dRev,
            totalRevenue: nRev + rRev + dRev,
            normalChestUnitProfit: normalQuantity > 0 ? nDailyProfit / normalQuantity : 0,
            refinementChestUnitProfit: refinementQuantity > 0 ? rDailyProfit / refinementQuantity : 0,
            dailyProfit: netDailyProfit,
            profitPerRun: clears > 0 ? netDailyProfit / clears : 0,
        };
    };

    const matrix = {
        materials: {},
        market: {},
    };
    for (const src of ["materials", "market"]) {
        for (const modeMeta of DUNGEON_PRICE_MODES) {
            matrix[src][modeMeta.id] = buildModeEntry(src, modeMeta);
        }
    }

    const normKeySource = keySource === "market" ? "market" : "materials";
    const normBuySide = buySide === "bid" ? "bid" : "ask";
    const normSellSide = sellSide === "ask" ? "ask" : "bid";
    const customModeId = `${normBuySide}_${normSellSide}`;
    const customScenario = matrix[normKeySource][customModeId];

    return {
        actionHrid,
        difficultyTier: tier,
        partySize: size,
        clearMinutes: minutes,
        clears,
        combatDropQuantity: dropQty,
        directRewardScaling,
        ticketHrid,
        ticketQuantity,
        normalPerRun,
        refinementPerRun,
        normalQuantity,
        refinementQuantity,
        directRewards,
        openingKeys: [...expanded.openingKeys.entries()].map(([itemHrid, quantity]) => ({ itemHrid, quantity })),
        dailyConsumablesCost: normBuySide === "ask" ? consumablesAsk : consumablesBid,
        dailyConsumablesCostBySide: { ask: consumablesAsk, bid: consumablesBid },
        applyMarketTax: Boolean(applyMarketTax),
        regularTaxRate,
        cowbellTaxRate,
        excludeBackEquipmentValue: Boolean(excludeBackEquipmentValue),
        excludeCowbellValue: Boolean(excludeCowbellValue),
        ...materialSettings,
        grossNormalRevenueBid: grossNormalOutput.bidTotal,
        grossNormalRevenueAsk: grossNormalOutput.askTotal,
        grossRefinementRevenueBid: grossRefinementOutput.bidTotal,
        grossRefinementRevenueAsk: grossRefinementOutput.askTotal,
        grossDirectRevenueBid: grossDirectOutput.bidTotal,
        grossDirectRevenueAsk: grossDirectOutput.askTotal,
        grossTotalRevenueBid: grossTotalOutput.bidTotal,
        grossTotalRevenueAsk: grossTotalOutput.askTotal,
        normalRevenueBid: normalOutput.bidTotal,
        normalRevenueAsk: normalOutput.askTotal,
        refinementRevenueBid: refinementOutput.bidTotal,
        refinementRevenueAsk: refinementOutput.askTotal,
        directRevenueBid: directOutput.bidTotal,
        directRevenueAsk: directOutput.askTotal,
        totalRevenueBid: totalOutput.bidTotal,
        totalRevenueAsk: totalOutput.askTotal,
        expectedDrops: totalOutput.items,
        grossExpectedDrops: grossTotalOutput.items,
        costScenarios,
        matrix,
        customScenario,
        tokenValuations,
        tokenShopSource: resolvedShop.source,
        missingPrices: [...missingPrices],
    };
}

export function calculateDungeonProfitFromSimResult(simResult, playerHrid, options = {}) {
    if (!simResult || !simResult.isDungeon || !playerHrid) return null;
    const completed = Number(simResult.dungeonsCompleted) || 0;
    const hours = (Number(simResult.simulatedTime) || 0) / ONE_HOUR_NS;
    if (!(completed > 0) || !(hours > 0)) return null;

    const clearMinutes = (hours * 60) / completed;
    const partySize = Math.max(1, Math.min(5, Number(simResult.numberOfPlayers) || 5));
    const dropQty =
        options.combatDropQuantity !== undefined
            ? Number(options.combatDropQuantity)
            : Number(simResult.combatDropQuantity?.[playerHrid] ?? 0);

    let dailyConsumablesCost = options.dailyConsumablesCost;
    let dailyConsumablesCostBySide = options.dailyConsumablesCostBySide || null;
    if (dailyConsumablesCost === undefined && !dailyConsumablesCostBySide) {
        const marketData = options.marketData ?? getRawMarketData() ?? {};
        const used = simResult.consumablesUsed?.[playerHrid] ?? {};
        let totalAsk = 0;
        let totalBid = 0;
        for (const [itemHrid, amount] of Object.entries(used)) {
            const qty = Number(amount) || 0;
            if (qty <= 0) continue;
            totalAsk += qty * getDungeonDirectPrice(itemHrid, "ask", { applyMarketTax: false, marketData });
            totalBid += qty * getDungeonDirectPrice(itemHrid, "bid", { applyMarketTax: false, marketData });
        }
        const scale = 24 / hours;
        dailyConsumablesCostBySide = { ask: totalAsk * scale, bid: totalBid * scale };
        dailyConsumablesCost = options.buySide === "bid" ? dailyConsumablesCostBySide.bid : dailyConsumablesCostBySide.ask;
    }

    const result = calculateDungeonProfit({
        ...options,
        actionHrid: simResult.zoneName,
        difficultyTier: simResult.difficultyTier ?? 0,
        partySize,
        clearMinutes,
        combatDropQuantity: dropQty,
        dailyConsumablesCost,
        dailyConsumablesCostBySide,
    });
    if (!result) return null;
    return {
        ...result,
        simStats: {
            hoursSimulated: hours,
            dungeonsCompleted: completed,
            dungeonsFailed: Number(simResult.dungeonsFailed) || 0,
            wipes: Array.isArray(simResult.wipeEvents) ? simResult.wipeEvents.length : Number(simResult.wipes) || 0,
        },
    };
}
