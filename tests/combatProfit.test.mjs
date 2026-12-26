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
    const items = profitItems({ consumablesUsed: { player1: { tea: 7 }, player2: { tea: 2 } } }, 'player2', drops, lookup);
    const prices = { '/items/peach_gummy': { 0: { a: 800, b: 400 }, 1: { a: 10000 } }, tea: { 0: { a: 20, b: 10 } } };
    const ask = estimateProfit(items, prices, 'ask'), bid = estimateProfit(items, prices, 'bid');
    assert.equal(ask.profit, 1254);
    assert.equal(bid.profit, 1107);
    assert.equal(ask.supplies, bid.supplies);
    assert.equal(ask.keys, 0);
});

test('each dungeon player pays entry for clears and failures, with keys for both types of chests', () => {
    const drops = new Map([['/items/chimerical_chest', 2.5], ['/items/chimerical_refinement_chest', 0.5]]);
    const items = profitItems({ isDungeon: true, zoneName: '/actions/combat/chimerical_den',
        dungeonsCompleted: 2, dungeonsFailed: 1, numberOfPlayers: 4 }, 'player1', drops, lookup);
    assert.equal(items.keys.get('/items/chimerical_entry_key'), 3);
    assert.equal(items.keys.get('/items/chimerical_chest_key'), 3);
    assert(!items.income.has('/items/chimerical_chest'));
    assert(!items.income.has('/items/large_treasure_chest'));
    assert(items.income.get('/items/coin') > 0);
    assert.equal(items.income.get('/items/chimerical_refinement_shard'), 0.5 * (1.5 + 0.05 * 7.5));
    assert.equal(drops.size, 2);
    const result = estimateProfit(items, { '/items/chimerical_entry_key': {0: {a: 100}},
        '/items/chimerical_chest_key': {0: {a: 200}} }, 'bid');
    assert.equal(result.keys, 900);
});

test('missing quotes are listed, without substituting the other side or counting negative prices', () => {
    const items = profitItems({ consumablesUsed: { player1: { tea: 2 } } }, 'player1',
        new Map([['/items/coin', 50], ['book', 1], ['unknown', 0.3]]), lookup);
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
