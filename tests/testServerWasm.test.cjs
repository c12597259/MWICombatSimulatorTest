const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const webpack = require('webpack');
const { seededRandom } = require('../bench/lib/seededRandom.cjs');
const { compareResults } = require('../bench/lib/resultComparison.cjs');
const root = path.resolve(__dirname, '..');
const read = name => fs.readFileSync(path.join(root, name));
const team = JSON.parse(read('tests/fixtures/combat/synthetic-party.json'));
let api, wasm, production, experimental, manifest;
globalThis.onmessage = () => {};
globalThis.CustomEvent ??= class CustomEvent extends Event { constructor(type, options) { super(type); this.detail = options.detail; } };

const ready = (async () => {
    await new Promise((resolve, reject) => {
        const compiler = webpack({ mode: 'development', target: 'node', devtool: false, context: root,
            entry: './bench/testServerParity.js', output: { path: path.join(root, '.bench'), filename: 'test-server-parity.cjs', library: { type: 'commonjs2' } } });
        compiler.run((error, stats) => compiler.close(() => error || stats.hasErrors() ? reject(error || Error(stats.toString({ all: false, errors: true }))) : resolve()));
    });
    fs.mkdirSync(path.join(root, '.bench/test-server-parity'), { recursive: true });
    api = require('../.bench/test-server-parity.cjs');
    manifest = JSON.parse(read('.wasm-build/manifest.json'));
    wasm = await import(`data:text/javascript;base64,${read('.wasm-build/pkg/combat_wasm.js').toString('base64')}`);
    await wasm.default({ module_or_path: read('.wasm-build/pkg/combat_wasm_bg.wasm') });
    production = new wasm.PrototypeEngine(read('.wasm-build/data/combat-data.json').toString(), manifest.dataFingerprint);
    experimental = new wasm.PrototypeEngine(read('.wasm-build/data/test-combat-data.json').toString(), manifest.testServer.dataFingerprint);
})();
const reports = [];
const modifiers = names => names.map(name => ({ hrid: '/talisman_modifiers/' + name, grade: 6 }));
function stones() { return { belt: { hrid: '/items/large_talisman_belt', enhancementLevel: 10 }, slots: [
    ['smite', 'shatter', 'echo', 'ability_damage'], ['fortify', 'consistency', 'overkill', 'attack_speed'],
    ['physical_amplify', 'elemental_amplify', 'critical_rate', 'critical_damage'],
].map((names, index) => ({ slotIndex: index + 1, modifiers: modifiers(names) })) }; }
function loadout(testServer, talismans, interrupts, level = 0, temple = false, tankSetup = false, manaSpring = false) {
    api.setCombatDataProfile(testServer);
    const raw = structuredClone(team);
    if (testServer || tankSetup) {
        const tank = raw['1'];
        tank.player.equipment.find(item => item.itemLocationHrid.endsWith('hand')).itemHrid = '/items/griffin_bulwark';
        tank.abilities = ['provoke', 'shield_bash', 'spike_shell', 'retribution'].map(name => ({ abilityHrid: '/abilities/' + name, level: 20 }));
        tank.drinks['/action_types/combat'].push({ itemHrid: '/items/dragon_scale_coffee' });
    }
    if (level) for (const player of Object.values(raw)) for (const skill of ["stamina", "intelligence", "attack", "melee", "defense", "ranged", "magic"]) player.player[skill + "Level"] = level;
    if (talismans) for (const player of Object.values(raw)) player.talismans = stones();
    if (temple) {
        const equip = (slot, location, name) => {
            const gear = raw[slot].player.equipment;
            const itemLocationHrid = '/item_locations/' + location;
            const item = gear.find(entry => entry.itemLocationHrid === itemLocationHrid);
            if (item) item.itemHrid = '/items/' + name;
            else gear.push({itemLocationHrid, itemHrid: '/items/' + name, enhancementLevel: 12});
        };
        raw['1'].player.equipment = raw['1'].player.equipment.filter(item => !item.itemLocationHrid.endsWith('hand'));
        equip('1', 'two_hand', 'taurus_slasher_refined');
        raw['2'].player.equipment = raw['2'].player.equipment.filter(item => !item.itemLocationHrid.endsWith('hand'));
        equip('2', 'main_hand', 'sundering_crossbow_refined');
        equip('2', 'off_hand', 'orions_shield_refined');
        equip('3', 'hands', 'gemini_gloves_refined');
        raw['1'].talismans.belt.hrid = '/items/orions_belt_refined';
    }
    if (interrupts) for (const [slot, ability] of [['2', 'silencing_shot'], ['5', 'ice_spear']]) {
        raw[slot].triggerMap ||= {};
        raw[slot].triggerMap['/abilities/' + ability] = [{ dependencyHrid: '/combat_trigger_dependencies/targeted_enemy', conditionHrid: '/combat_trigger_conditions/charging_status', comparatorHrid: '/combat_trigger_comparators/is_active', value: 0 }];
    }
    if (manaSpring) {
        raw['3'].abilities[0] = { abilityHrid: '/abilities/mana_spring', level: 50 };
        raw['3'].triggerMap ||= {};
        raw['3'].triggerMap['/abilities/mana_spring'] = [];
    }
    return Object.entries(raw).map(([id, value]) => api.parsePlayerJson(value, 'player' + id));
}
async function parity(spec) {
    await ready;
    const players = loadout(spec.testServer, spec.talismans, spec.interrupts, spec.level, spec.temple, spec.tankSetup, spec.manaSpring);
    if (spec.bossCoffee) {
        players[0].drinks[0] = new api.Consumable('/items/lucky_coffee', [
            new api.Trigger('/combat_trigger_dependencies/targeted_enemy', '/combat_trigger_conditions/current_hp',
                '/combat_trigger_comparators/greater_than_equal', 4000),
        ]);
    }
    if (spec.weapons) {
        players.length = spec.weapons.length;
        spec.weapons.forEach((weapon, i) => {
            const gear = players[i].equipment;
            delete gear['/equipment_types/two_hand'];
            gear['/equipment_types/main_hand'] = new api.Equipment('/items/' + weapon, 10);
            players[i].abilities = [];
        });
    }
    const extra = { testServer: spec.testServer, mooPass: false, comExp: 0, comDrop: 0, personalBuffs: [] };
    const request = { players, extra, zone: spec.lab ? null : { zoneHrid: spec.zone, difficultyTier: spec.tier ?? 0 },
        labyrinth: spec.lab ? { labyrinthHrid: spec.lab, roomLevel: 200, crates: ['/items/expert_coffee_crate'] } : null,
        simulationTimeLimit: (spec.seconds ?? 600) * 1e9 };
    if (spec.lab) request.players = players.slice(0, 1);
    const input = api.normalizeSimulationRequest(request, spec.seed ?? 1);
    const zone = request.zone ? new api.Zone(request.zone.zoneHrid, request.zone.difficultyTier) : null;
    const lab = request.labyrinth ? new api.Labyrinth(spec.lab, 200, request.labyrinth.crates) : null;
    request.players = request.players.map(player => api.Player.createFromDTO(structuredClone(player)));
    for (const player of request.players) {
        player.zoneBuffs = zone?.buffs || lab?.buffs || [];
        player.extraBuffs = api.getCombatExtraBuffs(player, extra, !!lab);
        if (lab) { player.food = [null, null, null]; player.drinks = [null, null, null]; }
    }
    const random = seededRandom(spec.seed ?? 1), saved = Math.random;
    const jsStart = performance.now();
    let expected; const savedLog = console.log;
    try { Math.random = random; console.log = () => {}; expected = await new api.CombatSimulator(request.players, zone, lab).simulate(request.simulationTimeLimit); }
    finally { Math.random = saved; console.log = savedLog; }
    const jsMs = performance.now() - jsStart;
    const engine = spec.testServer ? experimental : production;
    const wasmStart = performance.now();
    const actual = JSON.parse(engine.simulate(JSON.stringify(input)));
    const wasmMs = performance.now() - wasmStart;
    if (!spec.testServer) delete expected.testServer;
    const difference = compareResults(expected, actual.result);
    if (difference || actual.randomCalls !== random.count()) {
        fs.mkdirSync(path.join(root, '.bench/test-server-parity'), { recursive: true });
        fs.writeFileSync(path.join(root, '.bench/test-server-parity/' + spec.name + '.json'), JSON.stringify({ input, expected, actual, difference, expectedRandomCalls: random.count() }));
    }
    assert.equal(difference, null, JSON.stringify(difference));
    assert.equal(actual.randomCalls, random.count(), 'random draw order must match');
    reports.push({ name: spec.name, seed: spec.seed ?? 1, testServer: spec.testServer,
        encounters: actual.result.encounters, deaths: actual.result.deaths, randomCalls: actual.randomCalls,
        processed: actual.processed, jsMs, wasmMs, matchesJavaScript: true });
    return { input, actual };
}
for (const spec of [
    { name: 'production-baseline', testServer: false, zone: '/actions/combat/smelly_planet', tier: 2 },
    { name: 'mana-spring-regen', testServer: false, zone: '/actions/combat/smelly_planet', tier: 2, manaSpring: true },
    { name: 'last-target-and-parry', testServer: true, zone: '/actions/combat/infernal_abyss',
        weapons: ['regal_sword', 'chaotic_flail_refined', 'sundering_crossbow'], level: 220, seconds: 1800, seed: 7 },
    { name: 'live-mimic', testServer: false, lab: '/monsters/mimic', tankSetup: true, talismans: true },
    { name: 'live-tank', testServer: false, zone: '/actions/combat/dragon_planet', tier: 1, tankSetup: true, talismans: true },
    { name: 'live-temple', testServer: false, tankSetup: true, level: 500, seconds: 9000, zone: '/actions/combat/constellation_temple', temple: true, talismans: true },
    { name: 'test-tier-and-tank', testServer: true, zone: '/actions/combat/smelly_planet', tier: 2 },
    { name: 'dragon-planet', testServer: true, zone: '/actions/combat/dragon_planet', seconds: 1800 },
    { name: 'elder-dragon', testServer: true, zone: '/actions/combat/dragon_planet', seconds: 7200, talismans: true, level: 300 },
    { name: 'dragon-interrupts', testServer: true, zone: '/actions/combat/dragon_planet', tier: 2, interrupts: true },
    { name: 'all-talisman-procs', testServer: true, zone: '/actions/combat/smelly_planet', talismans: true, seconds: 1200 },
    { name: 'dragon-and-talismans', testServer: true, zone: '/actions/combat/dragon_planet', talismans: true, interrupts: true, seconds: 1800 },
    { name: 'dungeon-t1', testServer: true, zone: '/actions/combat/enchanted_fortress', tier: 1, talismans: true, seconds: 3600 },
    { name: 'dungeon-t2', testServer: true, zone: '/actions/combat/pirate_cove', tier: 2, talismans: true, seconds: 3600 },
    ...[0, 1, 2].map(tier => ({ name: 'temple-t' + tier, testServer: true, temple: true,
        // The updated five-spawn wave group can wipe this party on the first T2 attempt.
        zone: '/actions/combat/constellation_temple', tier, talismans: true, level: 500, seconds: tier === 2 ? 21600 : 9000 })),
    { name: 'mimic', testServer: true, lab: '/monsters/mimic', talismans: true },
    { name: 'labyrinth', testServer: true, lab: '/monsters/cyclops', talismans: true },
    ...[42, 123456].flatMap(seed => [
        { name: 'dragon-talismans-seed-' + seed, testServer: true, zone: '/actions/combat/dragon_planet', talismans: true, interrupts: true, seed },
        { name: 'tier5-seed-' + seed, testServer: true, zone: '/actions/combat/swamp_planet', tier: 5, talismans: true, seed },
    ]),
]) test(spec.name + ' matches seeded JavaScript results and RNG consumption', async () => {
    const { actual } = await parity(spec);
    if (spec.name === 'elder-dragon') assert.ok(actual.result.deaths['/monsters/elder_dragon'] > 0);
    if (spec.manaSpring) {
        assert.ok(actual.result.manapointsGained.player1['/abilities/mana_spring'] > 0);
        assert.ok(actual.result.manapointsGained.player3['/abilities/mana_spring'] > 0);
    }
    if (spec.name === 'last-target-and-parry') {
        assert.ok(Object.values(actual.result.hitpointsGained).some(row => row.parry > 0));
        // Seed 7 kills a casting boss by parry. Both engines used to count that kill twice.
        assert.equal(actual.result.deaths['/monsters/demonic_overlord'], Math.floor(actual.result.encounters / 10));
    }
    if (spec.temple) {
        assert.ok(actual.result.dungeonsCompleted > 0);
        for (const name of ['pegasus', 'gemini', 'leo', 'taurus', 'draco', 'orion']) {
            assert.ok(actual.result.deaths['/monsters/' + name] > 0, name);
        }
        const attacks = actual.result.attacks['/monsters/orion'];
        for (let i = 1; i <= 5; i++) assert.ok(attacks['player' + i]['/abilities/meteor_shower']);
    }
});

test('lucky coffee first triggered on a boss does not retroactively buff earlier kills', async () => {
    const { actual } = await parity({ name: 'boss-coffee', testServer: false, zone: '/actions/combat/golem_cave',
        level: 300, bossCoffee: true });
    const { dropRolls, deaths } = actual.result;
    for (const player of Object.values(dropRolls)) {
        for (const [monster, groups] of Object.entries(player)) {
            assert.equal(groups.reduce((sum, group) => sum + group.kills, 0), deaths[monster]);
        }
    }
    const groups = dropRolls.player1['/monsters/granite_golem'];
    assert.equal(groups.length, 2);
    assert.ok(groups[0].rate < groups[1].rate);
    assert.equal(dropRolls.player2['/monsters/granite_golem'].length, 1);
});

test('test engines support chunked runs, release handles, and cannot change the production engine', async () => {
    const { input, actual } = await parity({ name: 'chunked', testServer: true, zone: '/actions/combat/dragon_planet', talismans: true });
    const probe = experimental.create_simulation(JSON.stringify(input));
    try {
        while (!probe.done()) probe.advance(127);
        assert.equal(compareResults(actual.result, JSON.parse(probe.finish()).result), null);
        assert.throws(() => probe.finish(), /already finished/);
    } finally { probe.free(); }
    assert.equal(wasm.live_simulations(), 0);
    const baseline = await parity({ name: 'production-after-test', testServer: false, zone: '/actions/combat/smelly_planet', tier: 2 });
    const configured = structuredClone(baseline.input);
    for (const player of configured.players) player.input.talismans = stones();
    const equipped = JSON.parse(production.simulate(JSON.stringify(configured)));
    assert.ok(equipped.result);
    assert.notEqual(compareResults(baseline.actual.result, equipped.result), null, 'production must apply equipped talismans');
    const repeated = JSON.parse(production.simulate(JSON.stringify(baseline.input)));
    assert.equal(compareResults(baseline.actual.result, repeated.result), null);
    assert.equal(baseline.actual.randomCalls, repeated.randomCalls);
});

test('definition fingerprints and profile flags cannot be interchanged', async () => {
    await ready;
    const prod = read('.wasm-build/data/combat-data.json').toString();
    const experimentalData = read('.wasm-build/data/test-combat-data.json').toString();
    assert.throws(() => new wasm.PrototypeEngine(prod, manifest.testServer.dataFingerprint));
    assert.throws(() => new wasm.PrototypeEngine(experimentalData, manifest.dataFingerprint));
    const forged = JSON.parse(experimentalData); forged.testServer = false;
    assert.throws(() => new wasm.PrototypeEngine(JSON.stringify(forged), manifest.testServer.dataFingerprint));
});

test('all four dragons use the client HP and MP tier growth in both engines', async () => {
    await ready;
    api.setCombatDataProfile(true);
    for (const name of ['frostfire_dragon', 'evergreen_dragon', 'sky_dragon', 'elder_dragon']) {
        for (let tier = 0; tier <= 5; tier++) {
            const hrid = '/monsters/' + name;
            const js = new api.Monster(hrid, tier); js.reset();
            const frames = JSON.parse(experimental.attribute_trace(JSON.stringify([
                { input: { kind: 'monster', hrid, difficultyTier: tier }, steps: [{ op: 'reset', time: 0 }] },
            ])))[0];
            const rust = frames[frames.length - 1].combatDetails;
            if (tier === 0) assert.equal(js.combatDetails.maxManapoints, js.combatDetails.maxHitpoints, hrid);
            else assert.ok(js.combatDetails.maxManapoints < js.combatDetails.maxHitpoints, hrid);
            assert.equal(js.combatDetails.currentManapoints, js.combatDetails.maxManapoints);
            assert.equal(rust.maxHitpoints, js.combatDetails.maxHitpoints);
            assert.equal(rust.currentManapoints, rust.maxManapoints);
            if (name === 'frostfire_dragon' && tier === 1) {
                assert.equal(rust.maxHitpoints, 31650); assert.equal(rust.maxManapoints, 26475);
            }
            assert.equal(rust.maxManapoints, js.combatDetails.maxManapoints);
        }
    }
});

test('WASM event traces preserve party parry, aura upgrades and pawn resources', async () => {
    await ready;
    const player = { kind: 'player', inputVersion: 1, hrid: 'player1', levels: [9999,100,100,100,100,100,100],
        equipment: [], houseRooms: [], achievements: {}, shrines: [0,0,0,0,0], guildBuffs: [], food: [], drinks: [],
        abilities: [], debuffOnLevelGap: 0 };
    const dragon = { kind: 'monster', hrid: '/monsters/elder_dragon', difficultyTier: 5 };
    const trace = (engine, players, enemy, setup, maxEvents) => JSON.parse(engine.encounter_trace(JSON.stringify([{
        players: players.map(input => ({ input })), enemies: [{ input: enemy }], setup, seed: 17, maxEvents, timeLimit: 55e9,
    }])))[0];
    const charged = trace(experimental, [player], dragon, [], 30);
    const charge = charged.find(f => f.heap.some(e => e.ability === '/abilities/dragonbreath'));
    const release = charged.find(f => f.event.ability === '/abilities/dragonbreath');
    assert.ok(Math.abs(release.time - charge.time - 5e9 / 1.5175) < 1e-4);
    for (const frame of [charge, release]) {
        assert.equal(frame.units[1].state.abilities.find(a => a.hrid === '/abilities/dragonbreath').lastUsed, charge.time);
    }
    const meteor = '/abilities/meteor_shower';
    const orion = trace(experimental, [player], { ...dragon, hrid: '/monsters/orion', difficultyTier: 2 },
        [{ unit: 1, lastUsed: [[1, -100e9]] }], 12);
    const casting = orion.find(f => f.heap.some(e => e.ability === meteor));
    const landed = orion.find(f => f.event.ability === meteor);
    const meteorUsed = frame => frame.units[1].state.abilities.find(a => a.hrid === meteor).lastUsed;
    assert.equal(meteorUsed(casting), casting.time);
    assert.equal(meteorUsed(landed), casting.time);
    assert.ok(landed.time > casting.time);
    const spells = ['fireball', 'taunt'].map(name => ({ hrid: '/abilities/' + name, level: 1, triggers: [] }));
    const priority = trace(experimental, [{ ...player, abilities: spells }], dragon, [], 2);
    assert.equal(priority[1].event.ability, '/abilities/taunt');
    assert.equal(priority[1].units[0].state.attributes.combatDetails.combatStats.threat, 350);
    const parry = trace(experimental, [player, { ...player, hrid: 'player2' }], dragon,
        [0.00001, 1].map((chance, unit) => ({ unit, combatDetails: { currentHitpoints: unit ? 3000 : 1000, combatStats: { parry: chance } } })), 2);
    assert.equal(parry[1].units[0].state.attributes.combatDetails.currentHitpoints, 1100);
    assert.equal(parry[1].units[1].state.attributes.combatDetails.currentHitpoints, 3000);
    assert.ok(parry[1].operations.some(([op, source, target, type]) =>
        op === 'attack' && source === 1 && target === 2 && type === 'parry'));

    const weak = { ...player, abilities: [{ hrid: '/abilities/fierce_aura', level: 1 }] };
    const strong = { ...weak, hrid: 'player2', levels: [9999,100,100,250,100,100,100] };
    const frames = trace(experimental, [weak, strong], dragon, [{ unit: 1, lastUsed: [[0, -119e9]] }], 8);
    const casts = frames.filter(f => f.event.ability === '/abilities/fierce_aura');
    assert.deepEqual(casts.map(f => f.units[0].state.attributes.combatDetails.combatStats.physicalAmplify), [0.06, 0.09]);

    for (const engine of [production, experimental]) {
        const promotion = trace(engine, [player], { kind: 'monster', hrid: '/monsters/enchanted_pawn', difficultyTier: 2 },
            [{ unit: 1, combatDetails: { currentHitpoints: 10963, currentManapoints: 14430 }, lastUsed: [[0, -1e12]] }], 10)
            .find(f => f.event.ability === '/abilities/promote');
        const [, pawn, piece] = promotion.units.map(u => u.state.attributes.combatDetails);
        assert.equal(pawn.currentManapoints, 14330);
        assert.equal(piece.currentManapoints, pawn.currentManapoints / pawn.maxManapoints * piece.maxManapoints);
        assert.equal(piece.currentHitpoints, pawn.currentHitpoints / pawn.maxHitpoints * piece.maxHitpoints);
    }
});

test('profile engines release their resources', async () => {
    await ready; production.free(); experimental.free();
    assert.equal(wasm.live_engines(), 0); assert.equal(wasm.live_simulations(), 0);
    fs.writeFileSync(path.join(root, '.bench/test-server-parity/report.json'), JSON.stringify(reports, null, 2));
});
