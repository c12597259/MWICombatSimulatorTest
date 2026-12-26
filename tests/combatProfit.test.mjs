import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const source = await readFile(new URL('../src/combatProfit.js', import.meta.url));
const { profitItems, estimateProfit, loadMarket } = await import('data:text/javascript;base64,' + source.toString('base64'));
const maps = {};
for (const map of ['itemDetailMap', 'actionDetailMap', 'openableLootDropMap']) {
    maps[map] = JSON.parse(await readFile(new URL('../src/combatsimulator/data/' + map + '.json', import.meta.url)));
}
const lookup = (map, id) => maps[map][id];

test('sale mode changes only taxable income and never rounds quantities before totaling', () => {
    const drops = new Map([['/items/coin', 1000], ['/items/peach_gummy', 0.375]]);
    const items = profitItems({ consumablesUsed: { player1: { tea: 7 }, player2: { tea: 2 } } }, 'player2', drops, lookup, 24);
    const prices = { '/items/peach_gummy': { 0: { a: 800, b: 400 }, 1: { a: 10000 } }, tea: { 0: { a: 20, b: 10 } } };
    const ask = estimateProfit(items, prices, 'ask'), bid = estimateProfit(items, prices, 'bid');
    assert.equal(ask.profit, 1254);
    assert.equal(bid.profit, 1107);
    assert.equal(ask.supplies, bid.supplies);
    assert.equal(ask.keys, 0);
});

test('daily amounts scale unrounded income, supply costs and quantities, keeping unit prices unchanged', () => {
    const drops = new Map([['/items/coin', 1000.25], ['book', 0.375]]);
    for (const hours of [0.5, 7, 24, 48]) {
        const items = profitItems({ consumablesUsed: { player1: { tea: 2 } } }, 'player1', drops, lookup, hours);
        const daily = estimateProfit(items, { book: {0: {a: 800}}, tea: {0: {a: 20}} }, 'ask');
        const factor = 24 / hours;
        assert.ok(Math.abs(daily.income - 1294.25 * factor) < 1e-8);
        assert.equal(daily.supplies, 40 * factor);
        assert.ok(Math.abs(daily.profit - 1254.25 * factor) < 1e-8);
        const book = daily.rows.find(row => row.id === 'book');
        assert.equal(book.price, 800);
        assert.equal(book.count, 0.375 * factor);
        assert.ok(Math.abs(book.amount - 294 * factor) < 1e-8);
    }
});

test('chests are priced per box after tax without merging contents with direct drops', () => {
    const drops = new Map([['/items/large_treasure_chest', 0.5], ['/items/coin', 50], ['/items/cowbell', 7]]);
    const items = profitItems({}, 'player1', drops, lookup, 6);
    const market = { '/items/pearl': {0: {a: 100, b: 50}}, '/items/cowbell': {0: {a: 900, b: 700}} };
    for (const [side, price] of [['ask', 100], ['bid', 50]]) {
        const result = estimateProfit(items, market, side);
        const box = 67500 + 1.2 * price * 0.98;
        assert.deepEqual(result.rows, [
            { group: 'income', id: '/items/large_treasure_chest', count: 2, price: box, amount: 2 * box },
            { group: 'income', id: '/items/coin', count: 200, price: 1, amount: 200 },
        ]);
        assert.equal(result.income, 2 * box + 200);
    }
});

test('each dungeon player pays daily entry and chest keys while nested loot stays inside the box', () => {
    const drops = new Map([['/items/chimerical_chest', 2.5], ['/items/chimerical_refinement_chest', 0.5]]);
    const items = profitItems({ isDungeon: true, zoneName: '/actions/combat/chimerical_den',
        dungeonsCompleted: 2, dungeonsFailed: 1, numberOfPlayers: 4 }, 'player1', drops, lookup, 12);
    assert.equal(items.keys.get('/items/chimerical_entry_key'), 6);
    assert.equal(items.keys.get('/items/chimerical_chest_key'), 6);
    assert.deepEqual([...items.income], [['/items/chimerical_chest', 5], ['/items/chimerical_refinement_chest', 1]]);
    assert.equal(drops.size, 2);
    const result = estimateProfit(items, { '/items/chimerical_entry_key': {0: {a: 100}},
        '/items/chimerical_chest_key': {0: {a: 200}}, '/items/chimerical_refinement_shard': {0: {b: 100}} }, 'bid');
    assert.equal(result.keys, 1800);
    assert.ok(Math.abs(result.rows[0].price - 0.9 * 67500) < 1e-8);
    assert.equal(result.rows[1].price, (1.5 + 0.05 * 7.5) * 98);
});

test('missing quotes are listed, without substituting the other side or counting negative prices', () => {
    const items = profitItems({ consumablesUsed: { player1: { tea: 2 } } }, 'player1',
        new Map([['/items/coin', 50], ['book', 1], ['unknown', 0.3]]), lookup, 24);
    const result = estimateProfit(items, { book: {0: {a: 100, b: -1}}, tea: {0: {a: 0}} }, 'bid');
    assert.equal(result.profit, 50);
    assert.deepEqual(result.rows.filter(row => row.amount === null).map(row => row.id), ['book', 'unknown', 'tea']);
});

test('market requests retry the mirror, share in-flight responses and allow retry after failure', async t => {
    const fetch = globalThis.fetch;
    t.after(() => { globalThis.fetch = fetch; });
    let calls = 0;
    globalThis.fetch = async () => {
        calls++;
        if (calls !== 2) throw new Error('offline');
        return { ok: true, json: async () => ({ timestamp: 100, marketData: { tea: {0: {a: 4, b: 2}} } }) };
    };
    const [one, two] = await Promise.all([loadMarket(), loadMarket()]);
    assert.equal(one.marketData.tea[0].a, 4);
    assert.equal(two, one);
    assert.equal(await loadMarket(), one);
    assert.equal(calls, 2);
    await assert.rejects(loadMarket(true), /unavailable/);
    assert.equal(await loadMarket(), one);
});
