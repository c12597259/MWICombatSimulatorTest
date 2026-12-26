import itemDetailMap from "./combatsimulator/data/itemDetailMap.json";
import openableLootDropMap from "./combatsimulator/data/openableLootDropMap.json";

export const COIN_HRID = "/items/coin";
export const MARKET_TAX_RATE = 0.05;
export const MARKET_CACHE_KEY = "mwi_sim_market_prices_v1";

const MARKET_ENDPOINTS = [
    "https://www.milkywayidle.com/game_data/marketplace.json",
    "https://www.milkywayidlecn.com/game_data/marketplace.json",
];

let rawMarketData = null;
let lastUpdatedAt = 0;
let lastSourceUrl = "";
let priceListeners = new Set();
const manualPriceOverrides = new Map();

function normalizePositive(value) {
    const num = Number(value);
    return Number.isFinite(num) && num > 0 ? num : -1;
}

function getBaseItemSellPrice(itemHrid) {
    const sellPrice = Number(itemDetailMap[itemHrid]?.sellPrice ?? 0);
    return Number.isFinite(sellPrice) && sellPrice > 0 ? sellPrice : 0;
}

function rebuildWindowPrices() {
    const prices = {};
    const market = rawMarketData && typeof rawMarketData === "object" ? rawMarketData : {};

    for (const key of Object.keys(itemDetailMap)) {
        const detail = itemDetailMap[key];
        const hrid = detail?.hrid || key;
        if (!hrid) continue;
        const entry = market[hrid]?.["0"];
        prices[hrid] = {
            ask: normalizePositive(entry?.a),
            bid: normalizePositive(entry?.b),
            vendor: getBaseItemSellPrice(hrid),
        };
    }

    prices[COIN_HRID] = { ask: 1, bid: 1, vendor: 1 };

    // Derive expected loot prices for untradable chests (including dungeon & refinement chests)
    // and standard treasure chests matching ab's behavior. Run 2 passes for nested chests.
    const chestAlwaysDerive = new Set([
        "/items/small_treasure_chest",
        "/items/medium_treasure_chest",
        "/items/large_treasure_chest",
    ]);

    for (let pass = 0; pass < 2; pass++) {
        for (const [chestHrid, drops] of Object.entries(openableLootDropMap)) {
            if (!Array.isArray(drops) || drops.length === 0) continue;
            const existing = prices[chestHrid];
            const hasDirectMarket = existing && (existing.ask > 0 || existing.bid > 0);
            if (hasDirectMarket && !chestAlwaysDerive.has(chestHrid)) continue;

            let askSum = 0;
            let bidSum = 0;
            let vendorSum = 0;
            let valuedCount = 0;

            for (const drop of drops) {
                const entry = prices[drop.itemHrid];
                if (!entry) continue;
                const avgCount = ((Number(drop.minCount) || 0) + (Number(drop.maxCount) || 0)) / 2;
                const rate = Number(drop.dropRate) || 0;
                const expected = rate * avgCount;
                if (expected <= 0) continue;

                const dAsk = entry.ask > 0 ? entry.ask : (entry.bid > 0 ? entry.bid : entry.vendor);
                const dBid = entry.bid > 0 ? entry.bid : (entry.ask > 0 ? entry.ask : entry.vendor);
                const dVendor = entry.vendor > 0 ? entry.vendor : 0;

                if (dAsk > 0) askSum += dAsk * expected;
                if (dBid > 0) bidSum += dBid * expected;
                if (dVendor > 0) vendorSum += dVendor * expected;
                if (dAsk > 0 || dBid > 0 || dVendor > 0) valuedCount++;
            }

            if (valuedCount > 0) {
                prices[chestHrid] = {
                    ask: askSum > 0 ? askSum : -1,
                    bid: bidSum > 0 ? bidSum : -1,
                    vendor: vendorSum > 0 ? vendorSum : getBaseItemSellPrice(chestHrid),
                };
            }
        }
    }

    if (typeof window !== "undefined") {
        window.prices = prices;
    }
    return prices;
}

export function getPricesMap() {
    if (typeof window !== "undefined" && window.prices && typeof window.prices === "object") {
        return window.prices;
    }
    return rebuildWindowPrices();
}

export function getRawMarketData() {
    return rawMarketData;
}

export function getMarketStatus() {
    return {
        loaded: Boolean(rawMarketData && Object.keys(rawMarketData).length > 0),
        updatedAt: lastUpdatedAt,
        sourceUrl: lastSourceUrl,
        itemCount: rawMarketData ? Object.keys(rawMarketData).length : 0,
    };
}

export function setManualPriceOverride(itemHrid, price) {
    if (!itemHrid) return;
    const numeric = Number(price);
    if (Number.isFinite(numeric) && numeric >= 0) {
        manualPriceOverrides.set(itemHrid, numeric);
    } else {
        manualPriceOverrides.delete(itemHrid);
    }
    notifyPriceListeners();
}

export function getManualPriceOverride(itemHrid) {
    if (!itemHrid || !manualPriceOverrides.has(itemHrid)) return null;
    const val = manualPriceOverrides.get(itemHrid);
    return Number.isFinite(val) ? val : null;
}

export function getMarketEntry(itemHrid, enhancementLevel = 0) {
    if (!itemHrid) return { ask: -1, bid: -1 };
    if (itemHrid === COIN_HRID) return { ask: 1, bid: 1 };
    const levelKey = String(Math.max(0, Math.floor(Number(enhancementLevel) || 0)));
    const rawEntry = rawMarketData?.[itemHrid]?.[levelKey];
    if (rawEntry) {
        return {
            ask: normalizePositive(rawEntry.a),
            bid: normalizePositive(rawEntry.b),
        };
    }
    if (levelKey === "0") {
        const derived = getPricesMap()[itemHrid];
        if (derived) {
            return {
                ask: normalizePositive(derived.ask),
                bid: normalizePositive(derived.bid),
            };
        }
    }
    return { ask: -1, bid: -1 };
}

export function clearManualPriceOverrides() {
    manualPriceOverrides.clear();
    notifyPriceListeners();
}

export function resolveItemPrice(itemHrid, setting = "bid") {
    if (itemHrid === COIN_HRID) {
        return { price: 1, isVendor: false };
    }
    if (manualPriceOverrides.has(itemHrid)) {
        return { price: manualPriceOverrides.get(itemHrid), isVendor: false };
    }

    const prices = getPricesMap();
    const item = prices[itemHrid];
    let price = -1;
    let isVendor = false;

    if (item) {
        if (setting === "bid") {
            if (item.bid > 0) price = item.bid;
            else if (item.ask > 0) price = item.ask;
        } else if (setting === "ask") {
            if (item.ask > 0) price = item.ask;
            else if (item.bid > 0) price = item.bid;
        }
        if (price <= 0) {
            price = item.vendor > 0 ? item.vendor : -1;
            isVendor = true;
        }
    }

    if (price < 0 || !Number.isFinite(price)) {
        price = getBaseItemSellPrice(itemHrid);
        isVendor = true;
    }

    return { price, isVendor };
}

export function getEnhancedFairValue(itemHrid, enhancementLevel = 0) {
    if (!itemHrid) return 0;
    if (itemHrid === COIN_HRID) return 1;
    const levelKey = String(Math.max(0, Math.floor(Number(enhancementLevel) || 0)));

    const rawEntry = rawMarketData?.[itemHrid]?.[levelKey];
    if (rawEntry) {
        const ask = normalizePositive(rawEntry.a);
        const bid = normalizePositive(rawEntry.b);
        if (ask > 0 && bid > 0) return (ask + bid) / 2;
        if (ask > 0) return ask;
        if (bid > 0) return bid;
    }

    if (levelKey === "0") {
        const prices = getPricesMap();
        const derived = prices[itemHrid];
        if (derived) {
            if (derived.ask > 0 && derived.bid > 0) return (derived.ask + derived.bid) / 2;
            if (derived.ask > 0) return derived.ask;
            if (derived.bid > 0) return derived.bid;
        }
    }

    return 0;
}

export function getTaxFactor(itemHrid, simResult, isVendor = false) {
    if (MARKET_TAX_RATE <= 0) return 1;
    if (itemHrid === COIN_HRID) return 1;
    if (isVendor) return 1;
    if (simResult?.isDungeon || simResult?.isLabyrinth) return 1;
    return 1 - MARKET_TAX_RATE;
}

export function onPricesUpdated(listener) {
    if (typeof listener !== "function") return () => {};
    priceListeners.add(listener);
    return () => priceListeners.delete(listener);
}

function notifyPriceListeners() {
    const status = getMarketStatus();
    for (const listener of priceListeners) {
        try {
            listener(status);
        } catch (err) {
            console.warn("Price listener failed:", err);
        }
    }
}

export function loadMarketDataObject(marketData, { updatedAt = Date.now(), sourceUrl = "manual" } = {}) {
    if (!marketData || typeof marketData !== "object") return false;
    rawMarketData = marketData;
    lastUpdatedAt = Number(updatedAt) || Date.now();
    lastSourceUrl = sourceUrl;
    rebuildWindowPrices();
    notifyPriceListeners();
    return true;
}

let inFlightFetch = null;

function markPriceButtonLoaded(timestamp) {
    const btn = typeof document !== "undefined" ? document.querySelector("#buttonGetPrices") : null;
    if (btn) {
        btn.style.backgroundColor = "#198754";
        btn.style.borderColor = "#198754";
        if (timestamp) btn.title = new Date(timestamp).toLocaleString();
    }
}

export function hydrateCachedPrices() {
    if (typeof localStorage === "undefined") return false;
    try {
        const raw = localStorage.getItem(MARKET_CACHE_KEY);
        if (!raw) return false;
        const parsed = JSON.parse(raw);
        if (!parsed?.marketData || typeof parsed.marketData !== "object") return false;
        const loaded = loadMarketDataObject(parsed.marketData, {
            updatedAt: parsed.updatedAt || 0,
            sourceUrl: parsed.sourceUrl || "cache",
        });
        if (loaded) markPriceButtonLoaded(parsed.updatedAt || 0);
        return loaded;
    } catch (err) {
        console.warn("Failed to hydrate cached market prices:", err);
        return false;
    }
}

export async function fetchPrices({ endpoints = MARKET_ENDPOINTS, fetchImpl = globalThis.fetch } = {}) {
    if (typeof fetchImpl !== "function") {
        return getMarketStatus();
    }
    if (inFlightFetch) {
        return inFlightFetch;
    }

    inFlightFetch = (async () => {
        let response = null;
        let chosenUrl = "";
        for (const url of endpoints) {
            try {
                const candidate = await fetchImpl(url, { mode: "cors" });
                if (candidate && candidate.ok) {
                    response = candidate;
                    chosenUrl = url;
                    break;
                }
            } catch (err) {
                console.warn("Error fetching market prices from", url, err);
            }
        }

        if (!response) {
            return getMarketStatus();
        }

        try {
            const payload = await response.json();
            const marketData = payload?.marketData || payload;
            if (!marketData || typeof marketData !== "object") {
                return getMarketStatus();
            }
            const now = Date.now();
            loadMarketDataObject(marketData, { updatedAt: now, sourceUrl: chosenUrl });

            if (typeof localStorage !== "undefined") {
                try {
                    localStorage.setItem(MARKET_CACHE_KEY, JSON.stringify({
                        updatedAt: now,
                        sourceUrl: chosenUrl,
                        marketData,
                    }));
                } catch (storageErr) {
                    console.warn("Unable to cache market prices:", storageErr);
                }
            }

            markPriceButtonLoaded(now);
        } catch (err) {
            console.error("Failed parsing market prices:", err);
        }

        return getMarketStatus();
    })();

    try {
        return await inFlightFetch;
    } finally {
        inFlightFetch = null;
    }
}
