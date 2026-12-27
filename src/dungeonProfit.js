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
const ONE_HOUR_NS = 3600e9;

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
} = {}) {
    const tokenValues = { ask: new Map(), bid: new Map() };
    if (!shopItems || typeof shopItems !== "object") return tokenValues;
    const priceOpts = { applyMarketTax, marketData, regularTaxRate, cowbellTaxRate };
    const entries = Object.values(shopItems || {});
    for (let iter = 0; iter < 20; iter++) {
        for (const shopItem of entries) {
            const costs = Array.isArray(shopItem?.costs) ? shopItem.costs : [];
            if (!costs.length) continue;
            for (const side of ["ask", "bid"]) {
                const outputValue =
                    tokenValues[side].get(shopItem.itemHrid) ||
                    getDungeonDirectPrice(shopItem.itemHrid, side, priceOpts);
                for (const cost of costs) {
                    if (!cost?.itemHrid || cost.itemHrid === COIN_HRID || Number(cost.count) <= 0) continue;
                    const unitVal = outputValue / (costs.length * Number(cost.count));
                    if (unitVal > (tokenValues[side].get(cost.itemHrid) || 0)) {
                        tokenValues[side].set(cost.itemHrid, unitVal);
                    }
                }
            }
        }
    }
    return tokenValues;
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
    const tokenValues = computeDungeonTokenValues({ applyMarketTax, marketData: data, shopItems, regularTaxRate, cowbellTaxRate });
    const missingPrices = new Set();

    const isExcluded = (itemHrid) =>
        (Boolean(excludeBackEquipmentValue) && isBackEquipment(itemHrid, items)) ||
        (Boolean(excludeCowbellValue) && isCowbellItem(itemHrid));

    const valueDrops = (dropMap, taxOn = applyMarketTax) => {
        let askTotal = 0;
        let bidTotal = 0;
        const rows = [];
        for (const [itemHrid, quantity] of dropMap.entries()) {
            const excluded = isExcluded(itemHrid);
            const priceOpts = { applyMarketTax: taxOn, marketData: data, regularTaxRate, cowbellTaxRate };
            const ask = excluded ? 0 : (tokenValues.ask.get(itemHrid) || getDungeonDirectPrice(itemHrid, "ask", priceOpts));
            const bid = excluded ? 0 : (tokenValues.bid.get(itemHrid) || getDungeonDirectPrice(itemHrid, "bid", priceOpts));
            if (!excluded && itemHrid !== COIN_HRID && ask <= 0 && bid <= 0) missingPrices.add(itemHrid);
            const askValue = quantity * ask;
            const bidValue = quantity * bid;
            askTotal += askValue;
            bidTotal += bidValue;
            rows.push({ itemHrid, quantity, ask, bid, askValue, bidValue, excluded });
        }
        return { items: rows, askTotal, bidTotal };
    };

    const normalOutput = valueDrops(expanded.normalDrops);
    const refinementOutput = valueDrops(expanded.refinementDrops);
    const directOutput = valueDrops(directDrops);
    const allDrops = new Map(expanded.normalDrops);
    for (const [k, v] of expanded.refinementDrops) allDrops.set(k, (allDrops.get(k) || 0) + v);
    for (const [k, v] of directDrops) allDrops.set(k, (allDrops.get(k) || 0) + v);
    const totalOutput = valueDrops(allDrops);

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
            normalOutput.bidTotal + refinementOutput.bidTotal + directOutput.bidTotal - ticketCostAsk - openingAsk - dailyConsumablesCoins;
        const profitOptimistic =
            normalOutput.askTotal + refinementOutput.askTotal + directOutput.askTotal - ticketCostBid - openingBid - dailyConsumablesCoins;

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
            totalCostConservative: ticketCostAsk + openingAsk + dailyConsumablesCoins,
            totalCostOptimistic: ticketCostBid + openingBid + dailyConsumablesCoins,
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

    const normKeySource = keySource === "market" ? "market" : "materials";
    const normBuySide = buySide === "bid" ? "bid" : "ask";
    const normSellSide = sellSide === "ask" ? "ask" : "bid";
    const sel = costScenarios[normKeySource];
    const ticketCost = normBuySide === "ask" ? sel.ticketCostConservative : sel.ticketCostOptimistic;
    const normalOpeningCost = normBuySide === "ask" ? sel.normalOpeningCostConservative : sel.normalOpeningCostOptimistic;
    const refinementOpeningCost = normBuySide === "ask" ? sel.refinementOpeningCostConservative : sel.refinementOpeningCostOptimistic;
    const openingCost = normalOpeningCost + refinementOpeningCost;
    const normalRevenue = normSellSide === "ask" ? normalOutput.askTotal : normalOutput.bidTotal;
    const refinementRevenue = normSellSide === "ask" ? refinementOutput.askTotal : refinementOutput.bidTotal;
    const directRevenue = normSellSide === "ask" ? directOutput.askTotal : directOutput.bidTotal;
    const normalChestDailyProfit = normalRevenue - ticketCost - normalOpeningCost;
    const refinementChestDailyProfit = refinementRevenue - refinementOpeningCost;
    const totalRevenue = normalRevenue + refinementRevenue + directRevenue;
    const totalCost = ticketCost + openingCost + dailyConsumablesCoins;
    const dailyProfit = normalChestDailyProfit + refinementChestDailyProfit + directRevenue - dailyConsumablesCoins;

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
        dailyConsumablesCost: dailyConsumablesCoins,
        applyMarketTax: Boolean(applyMarketTax),
        regularTaxRate,
        cowbellTaxRate,
        excludeBackEquipmentValue: Boolean(excludeBackEquipmentValue),
        excludeCowbellValue: Boolean(excludeCowbellValue),
        ...materialSettings,
        normalRevenueBid: normalOutput.bidTotal,
        normalRevenueAsk: normalOutput.askTotal,
        refinementRevenueBid: refinementOutput.bidTotal,
        refinementRevenueAsk: refinementOutput.askTotal,
        directRevenueBid: directOutput.bidTotal,
        directRevenueAsk: directOutput.askTotal,
        totalRevenueBid: totalOutput.bidTotal,
        totalRevenueAsk: totalOutput.askTotal,
        expectedDrops: totalOutput.items,
        costScenarios,
        customScenario: {
            keySource: normKeySource,
            buySide: normBuySide,
            sellSide: normSellSide,
            ticketCost,
            openingCost,
            normalOpeningCost,
            refinementOpeningCost,
            totalCost,
            normalRevenue,
            refinementRevenue,
            directRevenue,
            totalRevenue,
            normalChestUnitProfit: normalQuantity > 0 ? normalChestDailyProfit / normalQuantity : 0,
            refinementChestUnitProfit: refinementQuantity > 0 ? refinementChestDailyProfit / refinementQuantity : 0,
            dailyProfit,
            profitPerRun: clears > 0 ? dailyProfit / clears : 0,
        },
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
    if (dailyConsumablesCost === undefined) {
        const marketData = options.marketData ?? getRawMarketData() ?? {};
        const buySide = options.buySide === "bid" ? "bid" : "ask";
        const used = simResult.consumablesUsed?.[playerHrid] ?? {};
        let total = 0;
        for (const [itemHrid, amount] of Object.entries(used)) {
            const qty = Number(amount) || 0;
            if (qty <= 0) continue;
            total += qty * getDungeonDirectPrice(itemHrid, buySide, { applyMarketTax: false, marketData });
        }
        dailyConsumablesCost = total * (24 / hours);
    }

    const result = calculateDungeonProfit({
        ...options,
        actionHrid: simResult.zoneName,
        difficultyTier: simResult.difficultyTier ?? 0,
        partySize,
        clearMinutes,
        combatDropQuantity: dropQty,
        dailyConsumablesCost,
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
