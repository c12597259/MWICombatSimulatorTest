import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { registerHooks } from "node:module";
import { fileURLToPath } from "node:url";

registerHooks({
    load(url, context, nextLoad) {
        if (url.endsWith(".json") && !context.importAttributes?.type) {
            return {
                format: "json",
                shortCircuit: true,
                source: fs.readFileSync(fileURLToPath(url), "utf8"),
            };
        }
        return nextLoad(url, context);
    },
});

const { computeProfitSummary, formatSmart } = await import("../src/profitDisplay.js");
const { fetchPrices, hydrateCachedPrices, getMarketStatus, MARKET_CACHE_KEY } = await import("../src/marketPrices.js");

test("fetchPrices coalesces concurrent calls and hydrateCachedPrices uses 0 network calls", async () => {
    const store = new Map();
    const prevLS = globalThis.localStorage;
    globalThis.localStorage = {
        getItem: (k) => (store.has(k) ? store.get(k) : null),
        setItem: (k, v) => store.set(k, String(v)),
    };
    try {
        let calls = 0;
        const mockFetch = async () => {
            calls++;
            await new Promise((r) => setTimeout(r, 15));
            return {
                ok: true,
                json: async () => ({
                    marketData: {
                        "/items/coin": { 0: { a: 1, b: 1 } },
                        "/items/milk": { 0: { a: 50, b: 40 } },
                    },
                }),
            };
        };

        const [s1, s2] = await Promise.all([
            fetchPrices({ endpoints: ["https://example.test/m.json"], fetchImpl: mockFetch }),
            fetchPrices({ endpoints: ["https://example.test/m.json"], fetchImpl: mockFetch }),
        ]);
        assert.equal(calls, 1, "concurrent fetchPrices calls must coalesce into 1 HTTP request");
        assert.equal(s1.loaded, true);
        assert.equal(s2.loaded, true);
        assert.ok(store.has(MARKET_CACHE_KEY));

        const cachedOk = hydrateCachedPrices();
        assert.equal(cachedOk, true);
        assert.equal(getMarketStatus().loaded, true);
        assert.equal(calls, 1, "hydrateCachedPrices must never make network calls");
    } finally {
        globalThis.localStorage = prevLS;
    }
});

test("computeProfitSummary ranks batch zones accurately by dailyNoRngAfterTaxProfit (incl. negative and K/M/B)", () => {
    const resolver = (hrid) => ({
        price: hrid === "/items/spaceberry_cake" ? 1000 : 10,
        isVendor: hrid === "/items/coin",
    });

    const makeSim = (zoneName, kills, cakeAmt) => ({
        zoneName,
        difficultyTier: 0,
        numberOfPlayers: 1,
        simulatedTime: 12 * 3600e9, // 12h -> dayScale = 2
        deaths: { "/monsters/fly": kills },
        dropRateMultiplier: { player1: 1 },
        dropQuantity: { player1: 0 },
        rareFindMultiplier: { player1: 1 },
        debuffOnLevelGap: { player1: 0 },
        consumablesUsed: { player1: { "/items/spaceberry_cake": cakeAmt } },
    });

    const rows = [
        makeSim("/actions/combat/low", 10, 5000),      // negative profit
        makeSim("/actions/combat/high", 100000, 100),  // highest profit
        makeSim("/actions/combat/mid", 10000, 100),    // middle profit
    ].map((sim) => {
        const summary = computeProfitSummary(sim, "player1", { priceResolver: resolver });
        return {
            zoneName: sim.zoneName,
            text: formatSmart(summary.dailyNoRngAfterTaxProfit).text,
            value: summary.dailyNoRngAfterTaxProfit,
        };
    });

    rows.sort((a, b) => b.value - a.value);
    assert.deepEqual(rows.map((r) => r.zoneName), [
        "/actions/combat/high",
        "/actions/combat/mid",
        "/actions/combat/low",
    ]);
    assert.ok(rows[0].value > rows[1].value && rows[1].value > 0 && rows[2].value < 0);
    assert.ok(rows[2].text.startsWith("-"));
});

test("src/main.js only fetches market prices on explicit Get Prices click or import, never on startup or simulation", () => {
    const mainSrc = fs.readFileSync("src/main.js", "utf8");
    const hydrateIdx = mainSrc.indexOf("hydrateCachedPrices();");
    assert.ok(hydrateIdx >= 0, "hydrateCachedPrices() must be called on startup");
    const afterHydrate = mainSrc.slice(hydrateIdx, hydrateIdx + 120);
    assert.ok(!afterHydrate.includes("fetchPrices("), "startup must not unconditionally call fetchPrices()");

    const startSimIdx = mainSrc.indexOf("function startSimulation(");
    const startSimEnd = mainSrc.indexOf("function ", startSimIdx + 20);
    const startSimBody = mainSrc.slice(startSimIdx, startSimEnd);
    assert.ok(!startSimBody.includes("fetchPrices("), "startSimulation must never call fetchPrices()");

    const fetchMatches = [...mainSrc.matchAll(/\bfetchPrices\s*\(/g)];
    assert.equal(fetchMatches.length, 2, `Expected exactly 2 fetchPrices() calls (Get Prices button + Import), found ${fetchMatches.length}`);
});
