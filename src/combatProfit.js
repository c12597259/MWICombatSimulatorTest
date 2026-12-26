// Scale quantities once. Chest contents are kept per box for unit pricing.
export function profitItems(result, player, drops, getDefinition, hours) {
    const perDay = 24 / hours;
    const lookup = (map, key) => getDefinition(map, key, result.testServer === true);
    const income = new Map(), keys = new Map(), supplies = new Map();
    const chests = new Map();
    const add = (map, id, count) => {
        if (id && count > 0) map.set(id, (map.get(id) ?? 0) + count);
    };
    function collect(id, count, target = income, boxes = 1) {
        if (id === '/items/cowbell') return;
        const item = lookup('itemDetailMap', id);
        const loot = item?.isOpenable && !item.isTradable && lookup('openableLootDropMap', id);
        if (!loot?.length) return add(target, id, count);
        add(keys, item.openKeyItemHrid, count * boxes);
        // Only directly dropped chests get a row. Nested ones contribute to that unit price.
        if (target === income) {
            add(income, id, count);
            target = new Map();
            chests.set(id, target);
            boxes = count;
            count = 1;
        }
        for (const drop of loot) {
            const amount = count * drop.dropRate * (drop.minCount + drop.maxCount) / 2;
            if (amount > 0) collect(drop.itemHrid, amount, target, boxes);
        }
    }
    for (const [id, count] of drops) collect(id, count * perDay);
    for (const [id, count] of Object.entries(result.consumablesUsed?.[player] ?? {})) add(supplies, id, count * perDay);
    if (result.isDungeon) {
        const dungeon = lookup('actionDetailMap', result.zoneName)?.combatZoneInfo?.dungeonInfo;
        // One entry per player per resolved attempt, including wipes.
        add(keys, dungeon?.keyItemHrid, ((result.dungeonsCompleted ?? 0) + (result.dungeonsFailed ?? 0)) * perDay);
    }
    return { income, supplies, keys, chests };
}

export function estimateProfit(items, market, side) {
    const rows = [];
    function quote(id, sale) {
        if (id === '/items/coin') return 1;
        const price = market[id]?.[0]?.[sale && side === 'bid' ? 'b' : 'a'];
        return Number.isFinite(price) && price > 0 ? price : null;
    }
    function net(id, price) {
        return id === '/items/coin' ? price : price * 0.98;
    }
    function chestValue(contents) {
        let total = 0;
        for (const [id, count] of contents) {
            total += count * net(id, quote(id, true) ?? 0);
        }
        return total;
    }
    function value(group) {
        let total = 0;
        for (const [id, count] of items[group]) {
            const sale = group === 'income';
            const contents = sale && items.chests.get(id);
            const price = contents ? chestValue(contents) : quote(id, sale);
            const amount = price === null ? null : count * (sale && !contents ? net(id, price) : price);
            rows.push({ group, id, count, price, amount });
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
