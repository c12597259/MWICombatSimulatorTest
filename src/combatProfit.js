// Use the selected player's unrounded totals for the whole simulation.
// Expand untradeable chests here only, leaving the displayed loot intact.
export function profitItems(result, player, drops, getDefinition) {
    const lookup = (map, key) => getDefinition(map, key, result.testServer === true);
    const income = new Map(), keys = new Map(), supplies = new Map();
    const add = (map, id, count) => {
        if (id && count > 0) map.set(id, (map.get(id) ?? 0) + count);
    };
    function collect(id, count) {
        const item = lookup('itemDetailMap', id);
        const loot = item?.isOpenable && !item.isTradable && lookup('openableLootDropMap', id);
        if (loot?.length) {
            add(keys, item.openKeyItemHrid, count);
            for (const drop of loot) {
                const amount = count * drop.dropRate * (drop.minCount + drop.maxCount) / 2;
                if (amount > 0) collect(drop.itemHrid, amount);
            }
        } else {
            add(income, id, count);
        }
    }
    for (const [id, count] of drops) collect(id, count);
    for (const [id, count] of Object.entries(result.consumablesUsed?.[player] ?? {})) add(supplies, id, count);
    if (result.isDungeon) {
        const dungeon = lookup('actionDetailMap', result.zoneName)?.combatZoneInfo?.dungeonInfo;
        // One entry per player per resolved attempt, including wipes.
        add(keys, dungeon?.keyItemHrid, (result.dungeonsCompleted ?? 0) + (result.dungeonsFailed ?? 0));
    }
    return { income, supplies, keys };
}

export function estimateProfit(items, market, side) {
    const rows = [];
    function value(group) {
        let total = 0;
        for (const [id, count] of items[group]) {
            const sale = group === 'income';
            const coin = id === '/items/coin';
            const price = coin ? 1 : market[id]?.[0]?.[sale && side === 'bid' ? 'b' : 'a'];
            const priced = Number.isFinite(price) && price > 0;
            const amount = priced ? count * price * (sale && !coin ? 0.98 : 1) : null;
            rows.push({ group, id, count, price: priced ? price : null, amount });
            total += amount ?? 0;
        }
        return total;
    }
    const income = value('income'), supplies = value('supplies'), keys = value('keys');
    return { rows, income, supplies, keys, profit: income - supplies - keys };
}

const marketUrls = [
    'https://www.milkywayidle.com/game_data/marketplace.json',
    'https://www.milkywayidlecn.com/game_data/marketplace.json',
];

async function fetchSnapshot() {
    for (const url of marketUrls) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 8000);
        try {
            const response = await fetch(url, { signal: controller.signal, credentials: 'omit', cache: 'no-cache' });
            if (!response.ok) continue;
            const { marketData, timestamp } = await response.json();
            if (marketData && Object.keys(marketData).length && Number.isFinite(timestamp)) {
                return { marketData, timestamp, fetchedAt: Date.now() };
            }
        } catch {
            // The alternate official domain may be reachable when this one isn't.
        } finally {
            clearTimeout(timer);
        }
    }
    throw new Error('Marketplace snapshot unavailable');
}

let snapshot, loading;
export function loadMarket(refresh = false) {
    if (loading) return loading;
    if (!refresh && snapshot && Date.now() - snapshot.fetchedAt < 15 * 60 * 1000) return Promise.resolve(snapshot);
    loading = fetchSnapshot().then(data => {
        snapshot = data;
        return data;
    }).finally(() => { loading = null; });
    return loading;
}
