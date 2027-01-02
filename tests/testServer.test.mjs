import test, { afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
const require = createRequire(import.meta.url);
const webpack = require('webpack');
const root = fileURLToPath(new URL('../', import.meta.url));
await new Promise((resolve, reject) => {
    const compiler = webpack({ mode: 'development', target: 'node', devtool: false,
        context: root, entry: './bench/testExports.js',
        output: { path: root + '.bench', filename: 'test-server-tests.cjs', library: { type: 'commonjs2' } } });
    compiler.run((error, stats) => compiler.close(() => error || stats.hasErrors()
        ? reject(error || new Error(stats.toString({ all: false, errors: true }))) : resolve()));
});
const { Player, Monster, Ability, Consumable, Equipment, Trigger, CombatSimulator, CombatUtilities, Zone,
    actionDetailMap, combatMonsterDetailMap, getSelectableCombatZones, setCombatDataProfile,
    calcExpectedDropMap, getChestRuneYields, getLabyrinthPurity,
    monsterExperienceMultiplier, monsterDropMultiplier, firstMonsterAbilityDelay } = require(root + '.bench/test-server-tests.cjs');
globalThis.CustomEvent ??= class CustomEvent extends Event {
    constructor(type, options) { super(type); this.detail = options.detail; }
};
const originalRandom = Math.random;
afterEach(() => { setCombatDataProfile(false); Math.random = originalRandom; });

test('all rune-bearing monsters respect tier gates, normal luck, party share in both profiles', () => {
    const cases = [
        ['change', 'dusk_revenant', 'the_watcher', 'marine_huntress'],
        ['creation', 'crystal_colossus', 'red_panda', 'luna_empress'],
        ['destruction', 'demonic_overlord', 'chronofrost_sorcerer', 'gobo_chieftain'],
    ].flatMap(([rune, boss, solo, early]) => [
        [boss, rune, 4, .036], [solo, rune, 4, .009], [early, rune, 5, .01],
    ]);
    for (const dragon of ['evergreen_dragon', 'frostfire_dragon', 'sky_dragon']) cases.push([dragon, 'power', 1, .003]);
    cases.push(['elder_dragon', 'chaos', 2, .084]);
    for (const [monster, rune, tier, chance] of cases) {
        const item = '/items/' + rune + '_rune';
        const result = { testServer: true, difficultyTier: tier, numberOfPlayers: 3,
            deaths: { ['/monsters/' + monster]: 300, player1: 4 }, dropRateMultiplier: { player1: 1.2 },
            rareFindMultiplier: { player1: 5 }, combatDropQuantity: { player1: .25 }, debuffOnLevelGap: { player1: -.1 } };
        const drops = calcExpectedDropMap(result, 'player1');
        assert.ok(Math.abs(drops.get(item) - 100 * chance * 1.2 * 1.25 * .9) < 1e-9, monster);
        assert.ok(!calcExpectedDropMap({ ...result, difficultyTier: tier - 1 }, 'player1').has(item));
        setCombatDataProfile(true);
        assert.deepEqual(calcExpectedDropMap({ ...result, testServer: false }, 'player1'), drops);
        setCombatDataProfile(false);
    }
});

test('Dragon Planet T0 rare chests ignore combat quantity but keep Rare Find and party share', () => {
    const monster = '/monsters/elder_dragon';
    const chest = '/items/large_treasure_chest';
    const fragment = '/items/dragon_key_fragment';
    const baseRate = combatMonsterDetailMap[monster].rareDropTable.find(drop => drop.itemHrid === chest).dropRate;
    for (const testServer of [false, true]) {
        const result = { testServer, difficultyTier: 0, numberOfPlayers: 3, deaths: { [monster]: 300 },
            rareFindMultiplier: { player1: 2.036 }, dropRateMultiplier: { player1: 1.17 } };
        for (const quantity of [0, .295, .445]) {
            const drops = calcExpectedDropMap({ ...result, combatDropQuantity: { player1: quantity } }, 'player1');
            assert.ok(Math.abs(drops.get(chest) - 100 * baseRate * 2.036) < 1e-9);
            assert.ok(Math.abs(drops.get(fragment) - 100 * .05 * 1.17 * (1 + quantity)) < 1e-9);
        }
        const unbuffed = calcExpectedDropMap({ ...result, rareFindMultiplier: {}, dropRateMultiplier: {},
            debuffOnLevelGap: { player1: -.1 } }, 'player1');
        assert.ok(Math.abs(unbuffed.get(chest) - 90 * baseRate) < 1e-9);
    }
});

test('monster rolls use each player’s buffs at death, including capped and rare drops', () => {
    const party = ['player1', 'player2'].map(hrid => Object.assign(new Player(), { hrid }));
    const sim = new CombatSimulator(party, new Zone('/actions/combat/dragon_planet', 0), null);
    const boss = new Monster('/monsters/elder_dragon', 0);
    const stats = party[0].combatDetails.combatStats;
    for (const rate of [.3, 0, .3]) {
        sim.simResult.updateTimeSpentAlive(boss.hrid, true, 0);
        Object.assign(stats, { combatDropRate: rate, combatDropQuantity: rate ? .25 : 0, combatRareFind: rate ? .5 : 0 });
        sim.recordDeath(boss);
    }
    const result = sim.simResult;
    assert.equal(result.dropRolls.player1[boss.hrid].length, 2);
    assert.equal(result.dropRolls.player2[boss.hrid].length, 1);
    const drops = calcExpectedDropMap(result, 'player1');
    // Two capped 80% coin rolls, one unbuffed, shared by two players.
    assert.equal(drops.get('/items/coin'), (2 * 1.25 + .8) * 105000 / 2);
    const fragment = '/items/dragon_key_fragment';
    assert.ok(Math.abs(drops.get(fragment) - (2 * 1.25 * 1.3 + 1) * .05 / 2) < 1e-9);
    assert.ok(Math.abs(calcExpectedDropMap(result, 'player2').get(fragment) - 3 * .05 / 2) < 1e-9);
    const chest = '/items/large_treasure_chest';
    const base = combatMonsterDetailMap[boss.hrid].rareDropTable.find(drop => drop.itemHrid === chest).dropRate;
    assert.equal(drops.get(chest), (2 * 1.5 + 1) * base / 2);
    for (const rate of [0, .3]) {
        stats.combatDropRate = rate;
        result.setDropRateMultipliers(party[0]);
        assert.deepEqual(calcExpectedDropMap(result, 'player1'), drops);
    }
});

test('purity rolls only for completed dungeons and only regular Temple chests contain runes', () => {
    const zones = ['chimerical_den', 'sinister_circus', 'enchanted_fortress', 'pirate_cove', 'constellation_temple'];
    for (const [i, name] of zones.entries()) {
        for (const tier of [0, 1, 2]) {
            const result = { testServer: true, isDungeon: true, zoneName: '/actions/combat/' + name,
                difficultyTier: tier, numberOfPlayers: 4, dungeonsCompleted: 80, dungeonsFailed: 20,
                combatDropQuantity: { player1: .2 }, dropRateMultiplier: { player1: 2 } };
            const drops = calcExpectedDropMap(result, 'player1');
            const rate = [0, [.018, .0216, .0252, .0288, .036][i], [.049, .0588, .0686, .0784, .098][i]][tier];
            const purity = '/items/purity_rune';
            assert.equal(drops.has(purity), tier > 0);
            assert.ok(Math.abs((drops.get(purity) ?? 0) - 120 * rate) < 1e-9);
            assert.equal(calcExpectedDropMap({ ...result, dungeonsCompleted: 0 }, 'player1').size, 0);
            assert.deepEqual(calcExpectedDropMap({ ...result, testServer: false }, 'player1'), drops);
            const opened = getChestRuneYields(drops, true);
            assert.equal(opened.size, i === 4 ? 3 : 0);
            if (i === 4) for (const rune of ['chaos', 'balance', 'infinity']) {
                const item = '/items/' + rune + '_rune';
                assert.ok(!drops.has(item));
                assert.ok(Math.abs(opened.get(item) - 3.6) < 1e-9);
            }
        }
    }
});

test('labyrinth purity is per exit starting on floor eight', () => {
    assert.deepEqual(getLabyrinthPurity(7), { chance: 0, total: 0 });
    assert.deepEqual(getLabyrinthPurity(8), { chance: .02, total: .02 });
    assert.deepEqual(getLabyrinthPurity(12), { chance: .1, total: .30 });
    assert.deepEqual(getLabyrinthPurity(13), { chance: .12, total: .42 });
});

test('parry heals the lowest living HP fraction once, capped at missing HP, in both profiles', () => {
    Math.random = () => .5;
    const party = [0, 1, 2].map(i => {
        const p = new Player(); p.hrid = 'player' + (i + 1); p.reset();
        Object.assign(p.combatDetails, {currentHitpoints: [0, 120, 200][i], maxHitpoints: [200, 150, 400][i]});
        p.combatDetails.combatStats.parry = i === 1 ? 1 : 0;
        return p;
    });
    const sim = new CombatSimulator(party, null, null);
    assert.equal(sim.checkParry(party), party[1]);
    assert.equal(party[2].combatDetails.currentHitpoints, 300);
    setCombatDataProfile(true);
    assert.equal(party[2].combatDetails.currentHitpoints, 300);
    sim.checkParry(party);
    sim.checkParry(party);
    sim.checkParry(party);
    assert.equal(party[0].combatDetails.currentHitpoints, 0);
    assert.equal(sim.simResult.hitpointsGained.player3.parry, 200);
    assert.equal(sim.simResult.hitpointsGained.player2.parry, 30);
});

test('a lethal spell parry credits one boss kill, one lifetime and one fragment roll', () => {
    Math.random = () => .5;
    const player = new Player();
    player.hrid = 'player1';
    const sim = new CombatSimulator([player], new Zone('/actions/combat/infernal_abyss', 4), null);
    sim.reset();
    Object.assign(player.combatDetails, { smashAccuracyRating: 1e6, smashMaxDamage: 200 });
    Object.assign(player.combatDetails.combatStats, { parry: 1, consistency: 1 });
    const boss = new Monster('/monsters/demonic_overlord', 4);
    boss.reset();
    boss.combatDetails.currentHitpoints = 1;
    sim.enemies = [boss];
    sim.simResult.updateTimeSpentAlive(boss.hrid, true, 0);
    sim.simulationTime = 5e9;
    assert.ok(sim.tryUseAbility(boss, new Ability('/abilities/fireball', 40)));
    assert.equal(boss.combatDetails.currentHitpoints, 0);
    assert.equal(sim.simResult.deaths[boss.hrid], 1);
    assert.equal(sim.simResult.timeSpentAlive.find(row => row.name === boss.hrid).timeSpentAlive, 5e9);
    const drops = calcExpectedDropMap({ ...sim.simResult, difficultyTier: 4, numberOfPlayers: 1 }, 'player1');
    assert.ok(Math.abs(drops.get('/items/burning_key_fragment') - .252) < 1e-9);
});

test('last living enemy bonus applies to solo and chained autos, not earlier hits', () => {
    const attack = (testServer, stats, count) => {
        setCombatDataProfile(testServer);
        Math.random = () => .5;
        const p = new Player(); p.hrid = 'player1'; p.reset();
        const sim = new CombatSimulator([p], null, null); sim.reset();
        Object.assign(p.combatDetails, { smashAccuracyRating: 1e6, smashMaxDamage: 200 });
        Object.assign(p.combatDetails.combatStats, { consistency: 1, ...stats });
        sim.enemies = Array.from({length: count + 1}, (_, i) => {
            const enemy = new Monster('/monsters/fly'); enemy.reset();
            Object.assign(enemy.combatDetails, {totalArmor: 100, maxHitpoints: 1000,
                currentHitpoints: i === count ? 0 : 1000});
            return enemy;
        });
        sim.processAutoAttackEvent({source:p});
        return sim.enemies.slice(0,count).map(e => 1000 - e.combatDetails.currentHitpoints);
    };
    assert.deepEqual(attack(true, {}, 1), [100]);
    assert.deepEqual(attack(true, {mayhem:.8}, 1), [105]);
    assert.deepEqual(attack(true, {mayhem:.8}, 2), [100, 0]);
    assert.deepEqual(attack(true, {pierce:1}, 1), [105]);
    assert.deepEqual(attack(true, {pierce:1}, 2), [100, 105]);
    assert.deepEqual(attack(true, {pierce:1, armorPenetration:.2}, 2), [110, 114]);
    assert.deepEqual(attack(false, {mayhem:.8}, 1), [105]);
    assert.deepEqual(attack(false, {pierce:1}, 1), [105]);
});

test('party parry tries each eligible living unit in order and stops at the first success', () => {
    const players = Array.from({length: 5}, () => new Player());
    players.forEach((p, i) => {
        p.reset();
        p.combatDetails.combatStats.parry = [1, 0, 0.2, 0.2, 1][i];
    });
    players[0].combatDetails.currentHitpoints = 0;
    const sim = new CombatSimulator(players, null, null);
    const rolls = [0.5, 0.15];
    Math.random = () => rolls.shift();
    assert.equal(sim.checkParry(players), players[3]);
    assert.equal(rolls.length, 0);
});

test('parry rolls at most five eligible defenders', () => {
    const sim = new CombatSimulator([], null, null);
    const targets = Array.from({ length: 6 }, (_, i) =>
        ({ combatDetails: { currentHitpoints: 10, combatStats: { parry: i === 5 ? 1 : 0.01 } } }));
    let rolls = 0;
    Math.random = () => { rolls++; return 0.75; };
    assert.equal(sim.checkParry(targets), undefined);
    assert.equal(rolls, 5);
});

test('non-aura debuffs compare strength on the enemy and resume the unexpired weaker cast', () => {
    Math.random = () => 0.001;
    for (const profile of [false, true]) {
        setCombatDataProfile(profile);
        for (const name of ['maim', 'pestilent_shot']) {
            const casters = [new Player(), new Player()];
            casters.forEach((p, index) => { p.hrid = 'player' + index; p.attackLevel = 300; p.reset(); });
            const enemy = new Monster('/monsters/enchanted_rook', 2); enemy.reset();
            const sim = new CombatSimulator(casters, null, null); sim.reset(); sim.enemies = [enemy];
            const trigger = new Trigger('/combat_trigger_dependencies/targeted_enemy',
                '/combat_trigger_conditions/' + name, '/combat_trigger_comparators/is_inactive');
            const spells = [1, 40].map(level => new Ability('/abilities/' + name, level, [trigger]));
            const cast = (i, time) => {
                sim.simulationTime = time;
                sim.processAbilityDamageEffect(casters[i], spells[i], spells[i].abilityEffects[0]);
            };
            const check = i => {
                for (const b of spells[i].abilityEffects[0].buffs) {
                    const active = enemy.combatBuffs[b.uniqueHrid];
                    assert.equal(active.flatBoost, b.flatBoost);
                    assert.equal(active.ratioBoost, b.ratioBoost);
                }
            };
            cast(0, 0);
            assert.ok(spells[1].shouldTrigger(1, casters[1], enemy, casters, [enemy]));
            cast(1, 1e9);
            assert.ok(!spells[0].shouldTrigger(2e9, casters[0], enemy, casters, [enemy]));
            cast(0, 2e9);
            check(1);
            enemy.removeExpiredBuffs(13e9);
            check(0);
            enemy.removeExpiredBuffs(14e9);
            for (const b of spells[0].abilityEffects[0].buffs) assert.ok(!enemy.combatBuffs[b.uniqueHrid]);
        }
    }
});

test('curse and weaken accumulate actual strength and a weak hit refreshes without reducing it', () => {
    Math.random = () => 0.001;
    for (const curse of [true, false]) {
        const players = [new Player(), new Player()];
        players.forEach((p, i) => { p.hrid = 'player' + i; p.attackLevel = 200; p.reset(); });
        const enemies = [new Monster('/monsters/enchanted_rook', 2), new Monster('/monsters/enchanted_rook', 2)];
        enemies.forEach(enemy => enemy.reset());
        const sim = new CombatSimulator(players, null, null); sim.reset();
        const ability = new Ability('/abilities/fireball');
        const recipient = curse ? enemies[0] : players[0];
        const hit = (index, time, auto = false) => {
            sim.simulationTime = time;
            const rate = index === 0 ? 0.06 : 0.04;
            const source = curse ? players[index] : players[0];
            const enemy = curse ? enemies[0] : enemies[index];
            sim.enemies = [enemy];
            if (curse) source.combatDetails.combatStats.curse = rate;
            else enemy.combatDetails.combatStats.weaken = rate;
            if (auto) sim.processAutoAttackEvent({source});
            else sim.processAbilityDamageEffect(source, ability, ability.abilityEffects[0]);
        };
        const check = value => {
            const actual = curse ? recipient.combatBuffs['/buff_uniques/curse'].flatBoost
                : -recipient.combatBuffs['/buff_uniques/weaken'].ratioBoost;
            assert.ok(Math.abs(actual - value) < 1e-10, actual + ' vs ' + value);
        };
        hit(0, 0, true);
        hit(1, 1e9); check(0.10);
        for (let i = 0; i < 4; i++) hit(0, 2e9 + i * 1e9);
        check(0.30);
        hit(1, 15e9, true); check(0.30);
        recipient.removeExpiredBuffs(21e9);
        check(0.30);
        hit(1, 30e9); check(0.04);
    }
});

test('same-name auras upgrade, never stack and fall back without extending the weaker timer', () => {
    for (const profile of [false, true]) {
        setCombatDataProfile(profile);
        for (const name of ['fierce', 'guardian', 'critical', 'mystic', 'speed']) {
            const players = [100, 250].map(level => {
                const p = new Player();
                for (const skill of ['attack', 'melee', 'defense', 'magic', 'ranged']) p[skill + 'Level'] = level;
                p.reset();
                return p;
            });
            const [weak, strong] = players;
            const sim = new CombatSimulator(players, null, null);
            const aura = new Ability('/abilities/' + name + '_aura');
            const effect = aura.abilityEffects[0];
            const cast = (p, time) => {
                sim.simulationTime = time;
                sim.processAbilityBuffEffect(p, aura, effect);
            };
            cast(weak, 0);
            assert.ok(aura.shouldTrigger(1, strong, null, players, []));
            cast(strong, 1e9);
            assert.ok(!aura.shouldTrigger(2e9, weak, null, players, []));
            cast(weak, 2e9);
            const check = caster => {
                for (const p of players) for (const b of effect.buffs) {
                    const expected = aura.allyBuff(b, caster);
                    assert.deepEqual(p.getBuffBoost(b.typeHrid), { flatBoost: expected.flatBoost, ratioBoost: expected.ratioBoost });
                }
            };
            check(strong);
            for (const p of players) p.removeExpiredBuffs(effect.buffs[0].duration + 1e9);
            check(weak);
            for (const p of players) {
                p.removeExpiredBuffs(effect.buffs[0].duration + 2e9);
                assert.ok(effect.buffs.every(b => !p.combatBuffs[b.uniqueHrid]));
            }
        }
    }
});

test('profiles switch all maps and restore production without mutating base data', () => {
    const baseline = JSON.stringify(actionDetailMap);
    assert.equal(getSelectableCombatZones(actionDetailMap).length, 12);
    setCombatDataProfile(true);
    assert.equal(getSelectableCombatZones(actionDetailMap).length, 12);
    assert.equal(getSelectableCombatZones(actionDetailMap, true).length, 59);
    const zone = new Zone('/actions/combat/dragon_planet', 0);
    for (let i = 1; i <= 20; i++) {
        const encounter = zone.getRandomEncounter();
        if (i % 10 === 0) assert.deepEqual(encounter.map(m => m.hrid), ['/monsters/elder_dragon']);
        else assert.ok(encounter.every(m => !m.isBoss && m.hrid !== '/monsters/elder_dragon'));
    }
    setCombatDataProfile(false);
    assert.equal(JSON.stringify(actionDetailMap), baseline);
    assert.equal(new Monster('/monsters/elder_dragon').hrid, '/monsters/elder_dragon');
});

test('tier HP and experience use exact formulas; non-stamina levels keep existing growth', () => {
    const old = new Monster('/monsters/fly', 5); old.updateCombatDetails();
    setCombatDataProfile(true);
    assert.deepEqual([1, 2, 3, 4, 5].map(tier => Number(monsterExperienceMultiplier(tier).toFixed(10))), [1.6, 2.5, 3.7, 5.2, 7]);
    assert.equal(monsterDropMultiplier(5), 2);
    const current = new Monster('/monsters/fly', 5); current.updateCombatDetails();
    const raw = combatMonsterDetailMap['/monsters/fly'];
    assert.equal(current.staminaLevel, 3.5 * (raw.combatDetails.staminaLevel + 100));
    assert.equal(current.experience, 7 * (raw.experience + 25));
    assert.equal(current.attackLevel, old.attackLevel);
    assert.equal(current.defenseLevel, old.defenseLevel);
    const dragon = new Monster('/monsters/frostfire_dragon'); dragon.updateCombatDetails();
    assert.equal(dragon.combatDetails.maxHitpoints, 20100);
    const elder = new Monster('/monsters/elder_dragon'); elder.updateCombatDetails();
    assert.equal(elder.combatDetails.maxHitpoints, 90000);
});

test('Temple fixed waves, Meteor Shower and renamed belts come from the test profile', () => {
    setCombatDataProfile(true);
    const temple = new Zone('/actions/combat/constellation_temple', 2);
    assert.equal(temple.dungeonSpawnInfo.maxWaves, 50);
    assert.equal(temple.dungeonSpawnInfo.randomSpawnInfoMap[15].maxSpawnCount, 5);
    const waves = Array.from({length: 50}, () => temple.getNextWave());
    assert.ok(waves.every(wave => wave.length > 0));
    const draco = waves[44][0], orion = waves[49][0];
    assert.equal(draco.hrid, '/monsters/draco');
    assert.ok(draco.abilities.some(a => a.hrid === '/abilities/dragonbreath'));
    assert.equal(orion.hrid, '/monsters/orion');
    assert.equal(orion.difficultyTier, 2);
    const meteor = orion.abilities.find(a => a.hrid === '/abilities/meteor_shower');
    assert.ok(meteor.isCharged);
    assert.equal(meteor.castDuration, 5e9);
    assert.equal(meteor.abilityEffects[0].targetType, 'allEnemies');
    const {normalizeTalismans, talismanBeltDetails} = require(root + '.bench/test-server-tests.cjs');
    for (const [old, name] of [['small','talisman_belt'], ['medium','dragon_belt'], ['large','orions_belt']]) {
        const saved = normalizeTalismans({belt: {hrid: '/items/' + old + '_talisman_belt', enhancementLevel: 13}});
        assert.deepEqual(saved.belt, {hrid: '/items/' + name, enhancementLevel: 13});
    }
    assert.equal(talismanBeltDetails({belt:{hrid:'/items/orions_belt_refined'}}).power, 0.216);
    setCombatDataProfile(false);
    assert.ok(actionDetailMap[temple.hrid]);
    assert.equal(new Equipment('/items/taurus_slasher', 0).getCombatStat('slashDamage'), 2);
});

test('Finisher applies only below half health, and test equipment and dragon drops are current', () => {
    const bow = () => new Equipment('/items/wooden_bow', 0).getCombatStat('attackInterval');
    assert.equal(bow(), 3e9);
    setCombatDataProfile(true);
    assert.equal(bow(), 3e9);
    for (const [suffix, bonus] of [['', .30], ['_refined', .32]]) {
        assert.equal(new Equipment('/items/taurus_slasher' + suffix, 0).getCombatStat('slashDamage'), suffix ? 2.16 : 2);
        const p = new Player();
        p.equipment['/equipment_types/two_hand'] = new Equipment('/items/taurus_slasher' + suffix, 10);
        p.reset();
        const stats = p.combatDetails.combatStats;
        assert.equal(stats.finisher, bonus);
        assert.equal(CombatUtilities.targetMultiplier(stats, {currentHitpoints: 50, maxHitpoints: 100}), 1);
        assert.equal(CombatUtilities.targetMultiplier(stats, {currentHitpoints: 49, maxHitpoints: 100}), 1 + bonus);
    }
    const drops = combatMonsterDetailMap['/monsters/elder_dragon'].dropTable;
    assert.equal(drops.find(d => d.itemHrid === '/items/dragon_key_fragment').dropRate, 0.05);
    assert.equal(drops.find(d => d.itemHrid === '/items/fierce_aura').dropRate, 0);
    assert.equal(combatMonsterDetailMap['/monsters/mimic'].combatDetails.combatStats.attackInterval, 1.5e9);
    assert.equal(combatMonsterDetailMap['/monsters/evergreen_dragon'].combatDetails.combatStats.physicalThorns ?? 0, 0);
    setCombatDataProfile(false);
    assert.equal(bow(), 3e9);
});

test('first ability timing covers normal, aura and exceptional skills', () => {
    setCombatDataProfile(true);
    assert.equal(firstMonsterAbilityDelay('/abilities/fireball', 0), 0.3);
    assert.equal(firstMonsterAbilityDelay('/abilities/fireball', 1), 0.7);
    for (const name of ['fierce_aura', 'insanity', 'invincible', 'promote', 'revive']) {
        assert.equal(firstMonsterAbilityDelay(`/abilities/${name}`, 0), 0.1);
        assert.equal(firstMonsterAbilityDelay(`/abilities/${name}`, 1), 0.4);
    }
    setCombatDataProfile(false);
    assert.equal(firstMonsterAbilityDelay('/abilities/fireball', 1), 0.7);
});

test('Dragonbreath uses attack and defense with overall and coffee resistance', () => {
    setCombatDataProfile(true);
    const source = new Monster('/monsters/frostfire_dragon'); source.reset();
    const target = new Player(); target.reset();
    const effect = new Ability('/abilities/dragonbreath').abilityEffects[0];
    Math.random = () => 0.5;
    target.combatDetails.currentHitpoints = 1e6;
    const normal = CombatUtilities.processAttack(source, target, effect).damageDone;
    target.combatDetails.currentHitpoints = 1e6;
    target.combatDetails.combatStats.dragonbreathResistance = 400;
    const reduced = CombatUtilities.processAttack(source, target, effect).damageDone;
    assert.ok(normal > 0 && reduced > 0 && reduced < normal / 3);
    const drink = new Consumable('/items/dragon_scale_coffee');
    const sim = new CombatSimulator([target], null, null);
    sim.tryUseConsumable(target, drink);
    assert.equal(target.combatDetails.combatStats.dragonbreathResistance, 400);
    target.updateCombatDetails();
    assert.equal(target.combatDetails.combatStats.dragonbreathResistance, 400);
});

test('Dragonbreath rolls from 50% to 100% of its maximum before mitigation', () => {
    setCombatDataProfile(true);
    const source = new Monster('/monsters/frostfire_dragon'); source.reset();
    const target = new Player(); target.reset();
    source.combatDetails.dragonbreathMaxDamage = 1000;
    source.combatDetails.combatStats.criticalRate = 0;
    target.combatDetails.dragonbreathEvasionRating = 0;
    target.combatDetails.totalArmor = 0;
    target.combatDetails.totalWaterResistance = 0;
    target.combatDetails.totalNatureResistance = 0;
    target.combatDetails.totalFireResistance = 0;
    const effect = { ...new Ability('/abilities/dragonbreath').abilityEffects[0],
        damageRatio: 2, damageFlat: 100, armorDamageRatio: 0, overallResistanceDamageRatio: 0, powerMultiplier: 1 };
    for (const [roll, expected] of [[0, 1050], [0.999999, 2100]]) {
        const draws = [0.5, 0.5, roll, 0];
        Math.random = () => { assert.ok(draws.length > 0); return draws.shift(); };
        target.combatDetails.currentHitpoints = 1e6;
        assert.equal(CombatUtilities.processAttack(source, target, effect).damageDone, expected);
        assert.equal(draws.length, 0);
    }
});

test('Dragonbreath and Meteor Shower scale with cast speed and start cooldown when casting begins', () => {
    setCombatDataProfile(true);
    const source = new Monster('/monsters/elder_dragon', 5); source.reset();
    const player = new Player(); player.reset();
    const breath = new Ability('/abilities/dragonbreath'); source.abilities = [breath];
    const sim = new CombatSimulator([player], null, null); sim.enemies = [source]; sim.reset();
    sim.addNextAttackEvent(source);
    const queued = sim.eventQueue.getMatching(e => e.ability === breath);
    assert.equal(source.combatDetails.combatStats.castSpeed, 0.5175);
    assert.equal(queued.time, 5e9 / 1.5175);
    assert.equal(breath.lastUsed, sim.simulationTime);
    assert.equal(breath.lastUsed + breath.cooldownDuration, 20e9);
    const trigger = new Trigger('/combat_trigger_dependencies/targeted_enemy', '/combat_trigger_conditions/charging_status', '/combat_trigger_comparators/is_active');
    assert.equal(trigger.isActive(player, source, [player], [source], 1e9), true);
    assert.equal(trigger.isActive(player, source, [player], [source], queued.time), false);
    sim.simulationTime = queued.time;
    sim.processAbilityDamageEffect = () => 0;
    sim.tryUseAbility(source, breath);
    assert.equal(breath.lastUsed, 0);
    source.clearCCs();
    assert.equal(trigger.isActive(player, source, [player], [source], 1e9), false);
    const meteor = new Ability("/abilities/meteor_shower", 1, []);
    source.abilities = [meteor];
    const meteorStart = sim.simulationTime;
    sim.eventQueue.clear();
    sim.addNextAttackEvent(source);
    assert.equal(sim.eventQueue.getMatching(e => e.ability === meteor).time, sim.simulationTime + 5e9 / 1.5175);
    assert.equal(meteor.lastUsed, meteorStart);
    assert.equal(source.isCharging, true);
    sim.simulationTime = source.chargingUntil;
    sim.tryUseAbility(source, meteor);
    assert.equal(meteor.lastUsed, meteorStart);
    assert.equal(meteor.lastUsed + meteor.cooldownDuration, meteorStart + 30e9);
});

test('threat includes base, zero-CD spells are last and regular cooldown starts at completion', () => {
    for (const profile of [false, true]) {
        setCombatDataProfile(profile);
        const p = new Player(); p.intelligenceLevel = 200; p.reset();
        const target = new Monster('/monsters/crab'); target.reset();
        const sim = new CombatSimulator([p], null, null); sim.reset(); sim.enemies = [target];
        const taunt = new Ability('/abilities/taunt', 1, []);
        p.abilities = [new Ability('/abilities/fireball', 1, []), taunt];
        sim.addNextAttackEvent(p);
        const event = sim.eventQueue.getMatching(e => e.ability === taunt);
        assert.equal(event.time, taunt.castDuration / (1 + p.combatDetails.combatStats.castSpeed));
        assert.ok(taunt.lastUsed < 0);
        sim.simulationTime = event.time;
        sim.tryUseAbility(p, taunt);
        assert.equal(taunt.lastUsed, event.time);
        assert.equal(p.combatDetails.combatStats.threat, 350);
        assert.equal(p.combatDetails.totalThreat, 350);
        if (profile) {
            p.clearBuffs();
            p.addBuff(new Ability('/abilities/provoke').abilityEffects[0].buffs[0], 0);
            assert.equal(p.combatDetails.totalThreat, 600);
        }
    }
});

test('Revive floors its maximum after healing amplification without a roll, and respawn expires only elapsed buffs', () => {
    const p = new Player(); p.hrid = 'player1'; p.reset();
    const ally = new Player(); ally.hrid = 'player2'; ally.staminaLevel = 100; ally.reset();
    p.combatDetails.magicMaxDamage = 200.75;
    p.combatDetails.combatStats.healingAmplify = 0.25;
    ally.combatDetails.currentHitpoints = 0;
    Math.random = () => { throw Error('revive must not roll'); };
    assert.equal(CombatUtilities.processRevive(p, new Ability('/abilities/revive').abilityEffects[0], ally), 375);
    assert.equal(ally.combatDetails.currentHitpoints, 375);
    const sim = new CombatSimulator([p, ally], null, null);
    sim.simulationTime = 5e9;
    for (const duration of [4e9, 6e9]) ally.addBuff({ typeHrid: '/buff_types/damage',
        uniqueHrid: 'boost' + duration, ratioBoost: 0.1, flatBoost: 0, duration }, 0);
    sim.processPlayerRespawnEvent({ hrid: ally.hrid });
    assert.equal(ally.getBuffBoost('/buff_types/damage').ratioBoost, 0.1);
});

test('Fury adds to ordinary damage and accuracy while attack speed stops at 0.5s', () => {
    setCombatDataProfile(true);
    Math.random = () => 0.01;
    const player = new Player(); player.hrid = 'player1'; player.reset();
    const enemy = new Monster('/monsters/fly'); enemy.reset();
    const sim = new CombatSimulator([player], null, null); sim.reset(); sim.enemies = [enemy];
    const buff = (key, ratioBoost) => ({ typeHrid: '/buff_types/' + key, uniqueHrid: key, flatBoost: 0, ratioBoost, duration: 30e9 });
    const base = player.combatDetails.smashMaxDamage;
    const accuracy = player.combatDetails.smashAccuracyRating;
    player.addBuffs([buff('attack_speed', 10), buff('damage', 0.2), buff('accuracy', 0.2)], 0);
    assert.equal(player.combatDetails.combatStats.attackInterval, 5e8);
    player.combatDetails.combatStats.fury = 0.1;
    sim.processAutoAttackEvent({ source: player });
    assert.equal(player.combatDetails.smashMaxDamage, base * 1.3);
    assert.equal(player.combatDetails.smashAccuracyRating, accuracy * 1.3);
    const dragon = new Monster('/monsters/elder_dragon', 5); dragon.reset();
    dragon.addBuffs([buff('damage', 0.2), buff('accuracy', 0.2), buff('evasion', 0.2)], 0);
    assert.equal(dragon.combatDetails.dragonbreathMaxDamage, 1045);
    assert.equal(dragon.combatDetails.dragonbreathAccuracyRating, 1045);
    assert.equal(dragon.combatDetails.dragonbreathEvasionRating, 640);
});

test('Shield Bash grants damage-scaled armor and resistances for ten seconds', () => {
    setCombatDataProfile(true); Math.random = () => 0.5;
    const player = new Player(); player.attackLevel = 300; player.meleeLevel = 300; player.intelligenceLevel = 100; player.reset();
    const enemy = new Monster('/monsters/frostfire_dragon'); enemy.reset();
    const sim = new CombatSimulator([player], null, null); sim.enemies = [enemy]; sim.reset();
    const ability = new Ability('/abilities/shield_bash', 20);
    const before = enemy.combatDetails.currentHitpoints;
    sim.tryUseAbility(player, ability);
    const damage = before - enemy.combatDetails.currentHitpoints;
    assert.ok(damage > 0);
    for (const stat of ['armor', 'water_resistance', 'nature_resistance', 'fire_resistance']) {
        const buff = player.combatBuffs['/buff_uniques/shield_bash_' + stat];
        assert.equal(buff.flatBoost, damage * 0.2);
        assert.equal(buff.duration, 10e9);
    }
    player.removeExpiredBuffs(10e9);
    assert.equal(player.combatBuffs['/buff_uniques/shield_bash_armor'], undefined);
});

test('Shield Bash damage responds to elemental resistance in both profiles', () => {
    const hit = (testServer, resistance) => {
        setCombatDataProfile(testServer); Math.random = () => 0.5;
        const player = new Player(); player.attackLevel = 300; player.reset();
        const enemy = new Monster('/monsters/fly'); enemy.reset();
        player.combatDetails.totalArmor = 200;
        for (const element of ['Water', 'Nature', 'Fire']) player.combatDetails['total' + element + 'Resistance'] = resistance;
        enemy.combatDetails.currentHitpoints = enemy.combatDetails.maxHitpoints = 100000;
        enemy.combatDetails.totalArmor = 0;
        enemy.combatDetails.smashEvasionRating = 0;
        return CombatUtilities.processAttack(player, enemy, new Ability('/abilities/shield_bash', 1).abilityEffects[0]).damageDone;
    };
    assert.equal(hit(true, 200) - hit(true, 0), 100);
    assert.equal(hit(false, 200) - hit(false, 0), 100);
    setCombatDataProfile(true);
    const ability = new Ability('/abilities/shield_bash', 20);
    assert.equal(ability.abilityEffects[0].armorDamageRatio, 0);
    assert.equal(ability.abilityEffects[0].overallResistanceDamageRatio, 1.19);
    const expose = new Ability('/abilities/provoke', 20).abilityEffects[0].buffs.find(buff => buff.typeHrid === '/buff_types/expose');
    assert.ok(Math.abs(expose.ratioBoost - 0.0476) < 1e-12);
    assert.equal(expose.ratioBoostCap, 0.5);
});

test('stun and silence interrupt Dragonbreath and Meteor Shower without refunding cooldown', () => {
    setCombatDataProfile(true); Math.random = () => 0;
    for (const status of ['stun', 'silence']) for (const name of ['dragonbreath', 'meteor_shower']) {
        const dragon = new Monster('/monsters/frostfire_dragon'); dragon.reset();
        const player = new Player(); player.attackLevel = 300; player.intelligenceLevel = 100; player.reset();
        const breath = new Ability('/abilities/' + name); dragon.abilities = [breath];
        const sim = new CombatSimulator([player], null, null); sim.reset(); sim.enemies = [dragon];
        sim.addNextAttackEvent(dragon);
        assert.ok(sim.eventQueue.getMatching(e => e.ability === breath));
        const ability = new Ability('/abilities/ice_spear');
        const effect = { ...ability.abilityEffects[0], damageFlat: 0, damageRatio: 0,
            stunChance: status === 'stun' ? 1 : 0, stunDuration: 1e9,
            silenceChance: status === 'silence' ? 1 : 0, silenceDuration: 1e9 };
        sim.processAbilityDamageEffect(player, ability, effect);
        assert.equal(dragon.isCharging, false);
        assert.equal(breath.lastUsed, 0);
        assert.equal(sim.eventQueue.getMatching(e => e.ability === breath), null);
    }
});

test('Provoke applies capped expose for six seconds to the attacking enemy', () => {
    setCombatDataProfile(true); Math.random = () => 0.5;
    const player = new Player(); player.attackLevel = 300; player.meleeLevel = 300; player.intelligenceLevel = 100; player.reset();
    const enemy = new Monster('/monsters/frostfire_dragon'); enemy.reset();
    const sim = new CombatSimulator([player], null, null); sim.enemies = [enemy]; sim.reset();
    sim.tryUseAbility(player, new Ability('/abilities/provoke', 100));
    player.combatDetails.totalArmor = 10000;
    sim.processAttack(enemy, player);
    const buff = enemy.combatBuffs['/buff_uniques/provoke_exposed_armor'];
    assert.equal(buff.ratioBoost, -0.5);
    enemy.removeExpiredBuffs(6e9);
    assert.equal(enemy.combatBuffs['/buff_uniques/provoke_exposed_armor'], undefined);
});

test('reflection gets owner amplification and critical damage in both profiles', () => {
    const player = new Player(); player.reset();
    player.combatDetails.combatStats.physicalAmplify = 1;
    player.combatDetails.combatStats.criticalRate = 1;
    player.combatDetails.combatStats.criticalDamage = 0.5;
    setCombatDataProfile(true);
    assert.equal(CombatUtilities.rollReflectedDamage(player, '/damage_types/physical', 10, 100), 300);
    setCombatDataProfile(false);
    Math.random = () => 0.5;
    assert.equal(CombatUtilities.rollReflectedDamage(player, '/damage_types/physical', 10, 100), 300);
});

test('Dragon Planet runs end to end and labels the result with its profile', async () => {
    setCombatDataProfile(true);
    const player = new Player(); player.hrid = 'player1';
    for (const key of ['stamina', 'intelligence', 'attack', 'melee', 'defense', 'ranged', 'magic']) player[`${key}Level`] = 200;
    player.drinks = [new Consumable('/items/dragon_scale_coffee')];
    const sim = new CombatSimulator([player], new Zone('/actions/combat/dragon_planet', 1), null);
    const result = await sim.simulate(300e9);
    assert.equal(result.testServer, true);
    assert.ok(result.simulatedTime >= 300e9);
    assert.ok(result.attacks['/monsters/frostfire_dragon'] || result.attacks['/monsters/sky_dragon'] || result.attacks['/monsters/evergreen_dragon']);
});


test('minor patch updates dragons and removes dungeon Wisdom in both profiles', () => {
    const dungeonIds = ['chimerical_den', 'sinister_circus', 'enchanted_fortress', 'pirate_cove'];
    for (const id of dungeonIds) assert.ok(!actionDetailMap['/actions/combat/' + id].buffs.some(b => b.typeHrid === '/buff_types/wisdom'));
    setCombatDataProfile(true);
    for (const [name, xp] of [['frostfire_dragon', 2500], ['evergreen_dragon', 2800], ['sky_dragon', 3150], ['elder_dragon', 20000]]) {
        const raw = combatMonsterDetailMap['/monsters/' + name];
        assert.equal(raw.experience, xp);
        assert.equal(raw.isBoss, name === 'elder_dragon');
        assert.equal(raw.enrageTime, name === 'elder_dragon' ? 600e9 : 180e9);
    }
    for (const id of dungeonIds) assert.ok(!actionDetailMap['/actions/combat/' + id].buffs.some(b => b.typeHrid === '/buff_types/wisdom'));
    assert.equal(new Zone('/actions/combat/thorn_dragon', 0).hrid, '/actions/combat/evergreen_dragon');
    const dragon = new Monster('/monsters/frostfire_dragon', 1); dragon.reset();
    assert.equal(dragon.combatDetails.maxHitpoints, 31650);
    assert.equal(dragon.combatDetails.maxManapoints, 26475);
    assert.equal(dragon.experience, 4008);
    setCombatDataProfile(false);
    for (const id of dungeonIds) assert.ok(!actionDetailMap['/actions/combat/' + id].buffs.some(b => b.typeHrid === '/buff_types/wisdom'));
});

test('Mana Spring attributes only extra effective MP regen separately from natural regen', () => {
    setCombatDataProfile(false);
    const caster = new Player(); caster.hrid = 'player1'; caster.intelligenceLevel = 100; caster.reset();
    const ally = new Player(); ally.hrid = 'player2'; ally.intelligenceLevel = 100; ally.reset();
    const sim = new CombatSimulator([caster, ally], null, null);
    sim.reset();

    const maxMp = caster.combatDetails.maxManapoints;
    const baseRegen = Math.floor(maxMp * caster.combatDetails.combatStats.mpRegenPer10);
    assert.ok(baseRegen > 0);

    // Without Mana Spring, all regen goes to "regen".
    caster.combatDetails.currentManapoints = 0;
    ally.combatDetails.currentManapoints = 0;
    sim.processRegenTickEvent({ time: 10e9 });
    assert.equal(sim.simResult.manapointsGained.player1.regen, baseRegen);
    assert.equal(sim.simResult.manapointsGained.player1['/abilities/mana_spring'], undefined);
    assert.equal(sim.simResult.manapointsGained.player2.regen, baseRegen);
    assert.equal(sim.simResult.manapointsGained.player2['/abilities/mana_spring'], undefined);

    // Apply party-wide Mana Spring (level 50 => ratioBoost = 0.5 + 49 * 0.005 = 0.745).
    const manaSpring = new Ability('/abilities/mana_spring', 50, []);
    sim.processAbilityBuffEffect(caster, manaSpring, manaSpring.abilityEffects[1]);
    const boostedRegen = Math.floor(maxMp * caster.combatDetails.combatStats.mpRegenPer10);
    const extraRegen = boostedRegen - baseRegen;
    assert.ok(extraRegen > 0);
    assert.equal(Math.floor(maxMp * caster.mpRegenPer10WithoutManaSpring), baseRegen);
    assert.equal(Math.floor(maxMp * ally.mpRegenPer10WithoutManaSpring), baseRegen);

    // Full missing MP: natural regen gets baseRegen, Mana Spring gets exact extra.
    caster.combatDetails.currentManapoints = 0;
    // Partial overflow: missing = baseRegen + 3 => Mana Spring only gets 3 effective MP.
    ally.combatDetails.currentManapoints = maxMp - (baseRegen + 3);
    sim.processRegenTickEvent({ time: 20e9 });
    assert.equal(sim.simResult.manapointsGained.player1.regen, baseRegen * 2);
    assert.equal(sim.simResult.manapointsGained.player1['/abilities/mana_spring'], extraRegen);
    assert.equal(sim.simResult.manapointsGained.player2.regen, baseRegen * 2);
    assert.equal(sim.simResult.manapointsGained.player2['/abilities/mana_spring'], 3);

    // Overflow completely covered by natural regen: Mana Spring gets 0 additional credit.
    ally.combatDetails.currentManapoints = maxMp - Math.max(1, baseRegen - 2);
    sim.processRegenTickEvent({ time: 30e9 });
    assert.equal(sim.simResult.manapointsGained.player2.regen, baseRegen * 2 + Math.max(1, baseRegen - 2));
    assert.equal(sim.simResult.manapointsGained.player2['/abilities/mana_spring'], 3);
});
