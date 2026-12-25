import test, { afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
const require = createRequire(import.meta.url), webpack = require('webpack');
const root = fileURLToPath(new URL('../', import.meta.url));
await new Promise((resolve, reject) => {
    const compiler = webpack({ mode: 'development', target: 'node', devtool: false,
        context: root, entry: './bench/testExports.js',
        output: { path: root + '.bench', filename: 'talisman-tests.cjs', library: { type: 'commonjs2' } } });
    compiler.run((error, stats) => compiler.close(() => error || stats.hasErrors()
        ? reject(error || new Error(stats.toString({ all: false, errors: true }))) : resolve()));
});
const { Player, Monster, Ability, CombatUtilities, CombatSimulator, setCombatDataProfile,
    normalizeTalismans, calculateTalismanStats, talismanBeltDetails, parsePlayerJson } = require(root + '.bench/talisman-tests.cjs');
const random = Math.random;
afterEach(() => { Math.random = random; setCombatDataProfile(false); });
const stone = (...names) => names.map(hrid => ({ hrid: `/talisman_modifiers/${hrid}`, grade: 6 }));
const config = (modifiers, belt = 'large', level = 0) => ({ belt: { hrid: `/items/${belt}_talisman_belt`, enhancementLevel: level },
    slots: [1, 2, 3].map(slotIndex => ({ slotIndex, modifiers })) });
const close = (value, expected) => assert.ok(Math.abs(value - expected) < 1e-9, `${value} != ${expected}`);
function fighters() {
    setCombatDataProfile(true); Math.random = () => 0.5;
    const source = new Player(); source.reset();
    const target = new Monster('/monsters/fly'); target.reset();
    source.combatDetails.smashMaxDamage = 100;
    source.combatDetails.smashAccuracyRating = 10000;
    target.combatDetails.smashEvasionRating = 1;
    target.combatDetails.maxHitpoints = target.combatDetails.currentHitpoints = 10000;
    target.combatDetails.totalArmor = 0;
    source.combatDetails.combatStats.consistency = 1;
    return { source, target };
}

test('belt slots, enhancement power and multi-key modifiers use the captured definitions', () => {
    const large = config(stone('attack_speed', 'elemental_resistance'));
    close(calculateTalismanStats(large).attackSpeed, 3 * 0.04 * 1.2);
    close(calculateTalismanStats(large).waterResistance, 3 * 12 * 1.2);
    close(calculateTalismanStats(large).natureResistance, 3 * 12 * 1.2);
    const small = calculateTalismanStats(config(stone('attack_speed'), 'small'));
    close(small.attackSpeed, 0.04 * 1.1);
    assert.ok(talismanBeltDetails(config([], 'large', 20)).power > 0.2);
    assert.deepEqual(calculateTalismanStats({ ...large, belt: {} }), {});
});

test('unique talisman modifiers do not stack across stones and keep only the highest grade', () => {
    const stacked = {
        belt: { hrid: '/items/orions_belt', enhancementLevel: 0 },
        slots: [
            { slotIndex: 1, modifiers: [{ hrid: '/talisman_modifiers/smite', grade: 3 }, { hrid: '/talisman_modifiers/attack_speed', grade: 6 }] },
            { slotIndex: 2, modifiers: [{ hrid: '/talisman_modifiers/smite', grade: 6 }, { hrid: '/talisman_modifiers/echo', grade: 4 }] },
            { slotIndex: 3, modifiers: [{ hrid: '/talisman_modifiers/smite', grade: 5 }, { hrid: '/talisman_modifiers/attack_speed', grade: 6 }] },
        ],
    };
    const stats = calculateTalismanStats(stacked);
    close(stats.smite, 0.08 * 1.2);
    close(stats.echo, 0.075 * 1.2);
    close(stats.attackSpeed, 2 * 0.04 * 1.2);
});

test('normalization imports slotted game stones and belt; ignores inventory and profession stones', () => {
    const raw = { player: { equipment: [{ itemLocationHrid: '/item_locations/belt', itemHrid: '/items/medium_talisman_belt', enhancementLevel: 10 }] },
        characterTalismans: [
            { slotIndex: 0, modifiers: stone('smite') },
            { slotIndex: 1, modifiers: [...stone('magic_damage'), ...stone('magic_damage')] },
            { slotIndex: 2, talismanTypeHrid: '/talisman_types/skilling', modifiers: stone('attack_speed') },
        ] };
    const value = normalizeTalismans(raw);
    assert.equal(value.belt.enhancementLevel, 10);
    assert.equal(value.slots[0].modifiers.length, 1);
    assert.equal(value.slots[1].modifiers.length, 0);
    assert.equal(calculateTalismanStats(raw).smite, undefined);
    assert.deepEqual(normalizeTalismans(JSON.parse(JSON.stringify(value))), value);
});

test('recalculation and profile switching do not accumulate modifiers and preserve effects', () => {
    setCombatDataProfile(true);
    const player = new Player(); player.talismans = config(stone('attack_speed', 'damage_taken', 'magic_damage', 'smite'));
    player.reset();
    const expected = structuredClone(player.combatDetails);
    for (let i = 0; i < 10; i++) { player.updateCombatDetails(); assert.deepEqual(player.combatDetails, expected); }
    close(player.combatDetails.combatStats.damageTaken, -0.02 * 1.2 * 3);
    assert.ok(player.combatDetails.combatStats.smite > 0);
    setCombatDataProfile(false); player.updateCombatDetails();
    assert.deepEqual(player.combatDetails, expected);
    setCombatDataProfile(true); player.updateCombatDetails();
    close(player.combatDetails.combatStats.attackSpeed, 3 * 0.04 * 1.2);
});

test('full loadout import and DTO reconstruction retain equipped talismans', () => {
    setCombatDataProfile(true);
    const raw = { player: { staminaLevel: 100, intelligenceLevel: 100, attackLevel: 100, meleeLevel: 100,
        defenseLevel: 100, rangedLevel: 100, magicLevel: 100, equipment: [] },
        food: { '/action_types/combat': [] }, drinks: { '/action_types/combat': [] }, abilities: [],
        triggerMap: {}, achievements: {}, houseRooms: {}, talismans: config(stone('attack_speed')) };
    const player = parsePlayerJson(raw, 'player1');
    close(player.combatDetails.combatStats.attackSpeed, 3 * 0.04 * 1.2);
    const dto = structuredClone(player); dto.houseRooms = {};
    const copy = Player.createFromDTO(dto); copy.reset();
    close(copy.combatDetails.combatStats.attackSpeed, player.combatDetails.combatStats.attackSpeed);
    assert.deepEqual(copy.talismans, player.talismans);
});

test('dragon coffee stays in the saved loadout and applies in either profile', () => {
    const raw = { player: { staminaLevel: 100, intelligenceLevel: 100, attackLevel: 100, meleeLevel: 100,
        defenseLevel: 100, rangedLevel: 100, magicLevel: 100, equipment: [] },
        food: { '/action_types/combat': [] }, drinks: { '/action_types/combat': [{ itemHrid: '/items/dragon_scale_coffee' }] },
        abilities: [], triggerMap: {}, achievements: {}, houseRooms: {} };
    const before = JSON.stringify(raw);
    setCombatDataProfile(false);
    assert.equal(parsePlayerJson(raw, 'player1').drinks[0].hrid, '/items/dragon_scale_coffee');
    setCombatDataProfile(true);
    assert.equal(parsePlayerJson(raw, 'player1').drinks[0].hrid, '/items/dragon_scale_coffee');
    assert.equal(JSON.stringify(raw), before);
});

test('consistency raises auto-attack minimum and Smite scales with target max HP', () => {
    const { source, target } = fighters();
    assert.equal(CombatUtilities.processAttack(source, target).damageDone, 100);
    source.combatDetails.combatStats.smite = 0.2;
    assert.equal(CombatUtilities.processAttack(source, target).damageDone, 120);
    target.combatDetails.maxHitpoints = 5000;
    close(CombatUtilities.processAttack(source, target).damageDone, 111); // JS ceil(110.00000000000001)
});

test('Shatter increases penetration only on critical hits', () => {
    const { source, target } = fighters();
    source.combatDetails.combatStats.shatter = 1;
    target.combatDetails.totalArmor = 100;
    assert.equal(CombatUtilities.processAttack(source, target).damageDone, 50);
    source.combatDetails.combatStats.criticalRate = 1;
    assert.equal(CombatUtilities.processAttack(source, target).damageDone, 67);
});

test('Overkill survives misses and subsequent AoE targets', () => {
    const { source, target } = fighters();
    source.combatDetails.combatStats.overkill = 0.5;
    target.combatDetails.currentHitpoints = 50;
    CombatUtilities.processAttack(source, target);
    assert.equal(source.overkillDamage, 25);
    target.combatDetails.currentHitpoints = 1000;
    assert.equal(CombatUtilities.processAttack(source, target, null, 'secondary').damageDone, 100);
    assert.equal(source.overkillDamage, 25);
    target.combatDetails.smashEvasionRating = 1e9;
    assert.equal(CombatUtilities.processAttack(source, target).didHit, false);
    assert.equal(source.overkillDamage, 25);
    target.combatDetails.smashEvasionRating = 1;
    assert.equal(CombatUtilities.processAttack(source, target).damageDone, 125);
    assert.equal(source.overkillDamage, 0);
});

test('overkill rounds up once, counts toward life steal, and stays banked on extra hits', () => {
    const { source, target } = fighters();
    source.combatDetails.combatStats.lifeSteal = 0.5;
    source.combatDetails.currentHitpoints = 1;
    source.overkillDamage = 25.1;
    for (const mode of ['secondary', 'echo', 'blaze']) {
        assert.equal(CombatUtilities.processAttack(source, target, null, mode).overkillDamageDone, 0);
        assert.equal(source.overkillDamage, 25.1);
    }
    source.combatDetails.currentHitpoints = 1;
    const hit = CombatUtilities.processAttack(source, target);
    assert.equal(hit.damageDone, 126);
    assert.equal(hit.overkillDamageDone, 26);
    assert.equal(hit.lifeStealHeal, 63);
    assert.equal(source.overkillDamage, 0);
});

test('task damage requires a task target and Blaze ignores the ability damage stat', () => {
    const { source, target } = fighters();
    source.combatDetails.combatStats.taskDamage = 0.25;
    assert.equal(CombatUtilities.processAttack(source, target).damageDone, 100);
    target.isTaskMonster = true;
    assert.equal(CombatUtilities.processAttack(source, target).damageDone, 125);
    target.isTaskMonster = false;
    source.combatDetails.magicAccuracyRating = 1e6;
    source.combatDetails.magicMaxDamage = 100;
    const effect = new Ability('blaze').abilityEffects[0];
    const baseline = CombatUtilities.processAttack(source, target, effect, 'blaze').damageDone;
    assert.ok(baseline > 0);
    source.combatDetails.combatStats.abilityDamage = 1;
    assert.equal(CombatUtilities.processAttack(source, target, effect, 'blaze').damageDone, baseline);
    assert.ok(CombatUtilities.processAttack(source, target, effect).damageDone > baseline);
});

test('piercing auto attacks spend the previous hit’s overkill on the next enemy', () => {
    const { source, target } = fighters();
    source.hrid = 'player1';
    target.combatDetails.currentHitpoints = 50;
    const next = new Monster('/monsters/crab'); next.reset();
    next.combatDetails.currentHitpoints = 1000;
    next.combatDetails.totalArmor = 0;
    next.combatDetails.smashEvasionRating = 1;
    Object.assign(source.combatDetails.combatStats, { pierce: 1, overkill: 0.5 });
    const sim = new CombatSimulator([source], null, null); sim.reset(); sim.enemies = [target, next];
    sim.simResult.updateTimeSpentAlive(target.hrid, true, 0);
    sim.processAutoAttackEvent({ source });
    assert.equal(next.combatDetails.currentHitpoints, 875);
    assert.equal(source.overkillDamage, 0);
});

test('first target miss preserves stored overkill even when an AoE hits another target', () => {
    const { source, target } = fighters();
    const other = new Monster('/monsters/crab'); other.reset();
    source.combatDetails.magicAccuracyRating = 1e4;
    target.combatDetails.magicEvasionRating = 1e8;
    other.combatDetails.magicEvasionRating = 1;
    const sim = new CombatSimulator([source], null, null); sim.reset(); sim.enemies = [target, other];
    source.overkillDamage = 50;
    const spell = new Ability('/abilities/fireball');
    const before = other.combatDetails.currentHitpoints;
    sim.processAbilityDamageEffect(source, spell, { ...spell.abilityEffects[0], targetType: 'allEnemies' });
    assert.equal(target.combatDetails.currentHitpoints, 10000);
    assert.ok(other.combatDetails.currentHitpoints < before);
    assert.equal(source.overkillDamage, 50);
});

test('only the primary spell can be parried, Echo and counterattacks skip stack effects', () => {
    const { source, target } = fighters();
    const sim = new CombatSimulator([source], null, null); sim.reset(); sim.enemies = [target];
    source.combatDetails.currentManapoints = 1000;
    Object.assign(source.combatDetails.combatStats, { echo: 1, blaze: 1, fury: 0.05 });
    const modes = [];
    const attack = sim.processAttack.bind(sim);
    sim.processAttack = (...args) => { modes.push(args[3]); return attack(...args); };
    let checks = 0;
    sim.checkParry = () => { checks++; };
    sim.tryUseAbility(source, new Ability('/abilities/fireball'));
    assert.equal(checks, 1);
    assert.deepEqual(modes, ['normal', 'blaze', 'echo']);
    const counter = fighters();
    const combat = new CombatSimulator([counter.source], null, null);
    combat.reset(); combat.enemies = [counter.target];
    Object.assign(counter.target.combatDetails.combatStats, { parry: 1, fury: 0.1, curse: 0.1 });
    Object.assign(counter.source.combatDetails.combatStats, { weaken: 0.1, fortify: 0.1 });
    combat.processAutoAttackEvent({ source: counter.source });
    assert.equal(counter.target.combatBuffs['/buff_uniques/fury_damage'], undefined);
    assert.equal(counter.target.combatBuffs['/buff_uniques/weaken'], undefined);
    assert.equal(counter.source.combatBuffs['/buff_uniques/talisman_fortify_armor'], undefined);
    assert.equal(counter.source.combatBuffs['/buff_uniques/curse'], undefined);
});

test('Fortify stacks on enemy misses, caps at three, refreshes and expires after five seconds', () => {
    const { source, target } = fighters();
    target.combatDetails.combatStats.fortify = 0.1;
    // The base monster has no talismans; give it a persistent test buff through a Player instead.
    const defender = new Player(); defender.talismans = config(stone('fortify')); defender.reset();
    defender.combatDetails.currentHitpoints = 1e6;
    const enemy = new Monster('/monsters/fly'); enemy.reset();
    const sim = new CombatSimulator([defender], null, null); sim.reset(); sim.enemies = [enemy];
    for (let i = 0; i < 6; i++) {
        defender.combatDetails.smashEvasionRating = 1e12;
        assert.equal(sim.processAttack(enemy, defender).didHit, false);
    }
    const buff = defender.combatBuffs['/buff_uniques/talisman_fortify_armor'];
    assert.equal(buff.stacks, 3);
    close(buff.ratioBoost, 0.04 * 1.2 * 3);
    defender.removeExpiredBuffs(5e9);
    assert.equal(defender.combatBuffs['/buff_uniques/talisman_fortify_armor'], undefined);
});

test('Echo repeats damage at half strength without a second mana charge or cooldown use', () => {
    const run = echo => {
        const { source, target } = fighters();
        source.combatDetails.currentManapoints = 1000;
        source.combatDetails.combatStats.echo = echo;
        const ability = new Ability('/abilities/fireball');
        const sim = new CombatSimulator([source], null, null); sim.reset(); sim.enemies = [target];
        const before = target.combatDetails.currentHitpoints;
        sim.tryUseAbility(source, ability);
        return { damage: before - target.combatDetails.currentHitpoints, mana: source.combatDetails.currentManapoints, used: ability.lastUsed };
    };
    const normal = run(0), echoed = run(1);
    assert.ok(echoed.damage >= normal.damage * 1.5 - 2 && echoed.damage <= normal.damage * 1.5 + 2);
    assert.equal(echoed.mana, normal.mana);
    assert.equal(echoed.used, normal.used);
});

const switchSource = await readFile(new URL('../src/combatProfileSwitch.js', import.meta.url), 'utf8');
const { createCombatProfileSwitch } = await import(`data:text/javascript;base64,${Buffer.from(switchSource).toString('base64')}`);
test('in-page profile switching keeps the current team and edits in both modes and rolls back failures', () => {
    let enabled = false, team = { players: { 1: 'original' } }, refreshes = 0, clears = 0, fail = false;
    const memory = new Map();
    const storage = { getItem: key => memory.get(key) ?? null, setItem: (key, value) => memory.set(key, value) };
    const change = createCombatProfileSwitch({ isEnabled: () => enabled, setProfile: value => enabled = value,
        captureTeam: () => structuredClone(team), restoreTeam: draft => team = draft,
        refreshOptions: () => { refreshes++; if (fail) { fail = false; throw Error('refresh'); } },
        clearResults: () => clears++, stopSimulation() {}, preferences: storage });
    change(true); team.players[1] = 'test-edited';
    change(false); assert.equal(team.players[1], 'test-edited');
    team.players[1] = 'production-edited';
    change(true); assert.equal(team.players[1], 'production-edited');
    fail = true; assert.throws(() => change(false), /refresh/);
    assert.equal(enabled, true); assert.equal(team.players[1], 'production-edited');
    assert.equal(clears, 3); assert.equal(refreshes, 5);
});

test('empty editor grades and row positions survive normalization without unlocking effects', () => {
    const draft = { belt: {}, slots: [{ slotIndex: 1, editorRows: [
        { hrid: '', grade: 6 }, { hrid: '/talisman_modifiers/smite', grade: 4 },
        { hrid: '/talisman_modifiers/smite', grade: 3 }, { hrid: '', grade: 2 },
    ] }] };
    const saved = normalizeTalismans(draft);
    assert.deepEqual(saved.slots[0].modifiers, [{ hrid: '/talisman_modifiers/smite', grade: 4 }]);
    assert.equal(saved.slots[0].editorRows[0].grade, 6);
    assert.equal(saved.slots[0].editorRows[1].hrid, '/talisman_modifiers/smite');
    assert.equal(saved.slots[0].editorRows[2].hrid, '');
    assert.deepEqual(normalizeTalismans(JSON.parse(JSON.stringify(saved))), saved);
    assert.deepEqual(calculateTalismanStats(saved), {});
    saved.belt.hrid = '/items/small_talisman_belt';
    close(calculateTalismanStats(saved).smite, 0.05 * 1.1);
    assert.equal(saved.slots[0].editorRows[0].grade, 6);
    const profession = normalizeTalismans({ ...draft, slots: [{ ...draft.slots[0], talismanTypeHrid: '/talisman_types/skilling' }] });
    assert.deepEqual(normalizeTalismans(profession), profession);
    assert.deepEqual(profession.slots[0].modifiers, []);
});

test('imports talisman and belt schemas from Metz, Szerra/MWITools, and mixed combat+skilling game snapshots', () => {
    // Metz format: top-level belt + talismans array (plus profileTalismans/loginTalismans fallbacks)
    const metz = normalizeTalismans({
        belt: { itemHrid: '/items/orions_belt', enhancementLevel: 12 },
        talismans: [
            { slotIndex: 1, modifiers: [{ modifierHrid: '/talisman_modifiers/smite', grade: 5 }] },
            { slotIndex: 2, modifiers: [{ hrid: '/talisman_modifiers/attack_speed', grade: 6 }] },
        ],
    });
    assert.deepEqual(metz.belt, { hrid: '/items/orions_belt', enhancementLevel: 12 });
    assert.deepEqual(metz.slots[0].modifiers, [{ hrid: '/talisman_modifiers/smite', grade: 5 }]);
    assert.deepEqual(metz.slots[1].modifiers, [{ hrid: '/talisman_modifiers/attack_speed', grade: 6 }]);

    const metzProfile = normalizeTalismans({
        belt: '/items/dragon_belt',
        profileTalismans: {
            slottedTalismans: [
                { slotIndex: 1, talismanTypeHrid: '/talisman_types/skilling', modifiers: stone('smite') },
                { slotIndex: 1, talismanTypeHrid: '/talisman_types/combat', modifiers: stone('echo') },
            ],
        },
    });
    assert.deepEqual(metzProfile.belt, { hrid: '/items/dragon_belt', enhancementLevel: 0 });
    assert.deepEqual(metzProfile.slots[0].modifiers, [{ hrid: '/talisman_modifiers/echo', grade: 6 }]);

    // Szerra / MWITools bridge format: belt in player.equipment + player.slottedTalismans
    const szerra = normalizeTalismans({
        player: {
            equipment: [{ itemLocationHrid: '/item_locations/belt', itemHrid: '/items/talisman_belt', enhancementLevel: 8 }],
            slottedTalismans: [
                { slotIndex: 1, talismanTypeHrid: '/talisman_types/skilling', modifiers: stone('attack_speed') },
                { slotIndex: 1, talismanTypeHrid: '/talisman_types/combat', modifiers: stone('shatter') },
            ],
        },
    });
    assert.deepEqual(szerra.belt, { hrid: '/items/talisman_belt', enhancementLevel: 8 });
    assert.deepEqual(szerra.slots[0].modifiers, [{ hrid: '/talisman_modifiers/shatter', grade: 6 }]);
    assert.equal(szerra.slots[1].modifiers.length, 0);

    // Positional combat stones without slotIndex still map to slots 1..3, while slotIndex: 0 stays unslotted
    const positional = normalizeTalismans({
        belt: { hrid: '/items/orions_belt', enhancementLevel: 5 },
        talismans: [
            { modifiers: stone('attack_speed') },
            { modifiers: stone('fortify') },
        ],
    });
    assert.deepEqual(positional.slots[0].modifiers, [{ hrid: '/talisman_modifiers/attack_speed', grade: 6 }]);
    assert.deepEqual(positional.slots[1].modifiers, [{ hrid: '/talisman_modifiers/fortify', grade: 6 }]);
    assert.deepEqual(positional.slots[2].modifiers, []);
});

test('all Dec 24 achievements, items, monsters, and combat zones have i18n entries', async () => {
    const i18nSource = await readFile(new URL('../js/i18n.js', import.meta.url), 'utf8');
    const achMap = JSON.parse(await readFile(new URL('../src/combatsimulator/data/achievementDetailMap.json', import.meta.url), 'utf8'));
    for (const hrid of Object.keys(achMap)) {
        const matches = i18nSource.split(`"${hrid}"`).length - 1;
        assert.ok(matches >= 4, `Expected EN/ZH name & description entries for ${hrid}, found ${matches}`);
    }
    for (const hrid of [
        '/items/dragon_scale_coffee', '/items/explorers_watch', '/items/explorers_hat_refined',
        '/monsters/elder_dragon', '/actions/combat/dragon_planet',
    ]) {
        const matches = i18nSource.split(`"${hrid}"`).length - 1;
        assert.ok(matches >= 2, `Expected EN/ZH i18n entries for ${hrid}, found ${matches}`);
    }
});

test('all combat monsters have matching entries in combat-monster-icons.json and combat-monsters.svg', async () => {
    const monsterMap = JSON.parse(await readFile(new URL('../src/combatsimulator/data/combatMonsterDetailMap.json', import.meta.url), 'utf8'));
    const iconIds = new Set(JSON.parse(await readFile(new URL('../src/assets/combat-monster-icons.json', import.meta.url), 'utf8')));
    const sprite = await readFile(new URL('../src/assets/combat-monsters.svg', import.meta.url), 'utf8');
    const spriteIds = new Set([...sprite.matchAll(/<symbol[^>]*\bid="([^"]+)"/g)].map(match => match[1]));
    for (const hrid of Object.keys(monsterMap)) {
        const iconName = hrid.split('/').pop();
        assert.ok(iconIds.has(iconName), `Missing monster icon ID in JSON: ${iconName}`);
        assert.ok(spriteIds.has(iconName), `Missing monster symbol in SVG sprite: ${iconName}`);
    }
});

test('all combat weapons and combat skills have matching SVG sprite symbols', async () => {
    const itemMap = JSON.parse(await readFile(new URL('../src/combatsimulator/data/itemDetailMap.json', import.meta.url), 'utf8'));
    const dropIconIds = new Set(JSON.parse(await readFile(new URL('../src/assets/drop-item-icons.json', import.meta.url), 'utf8')));
    const dropSprite = await readFile(new URL('../src/assets/drop-items.svg', import.meta.url), 'utf8');
    const dropSpriteIds = new Set([...dropSprite.matchAll(/<symbol[^>]*\bid="([^"]+)"/g)].map(match => match[1]));
    for (const [hrid, item] of Object.entries(itemMap)) {
        const type = item.equipmentDetail?.type;
        if (type !== '/equipment_types/main_hand' && type !== '/equipment_types/two_hand') continue;
        const iconName = hrid.split('/').pop();
        assert.ok(dropIconIds.has(iconName), `Missing weapon icon ID in JSON: ${iconName}`);
        assert.ok(dropSpriteIds.has(iconName), `Missing weapon symbol in drop-items.svg: ${iconName}`);
    }
    const skillSprite = await readFile(new URL('../src/assets/skills.svg', import.meta.url), 'utf8');
    const skillIds = new Set([...skillSprite.matchAll(/<symbol[^>]*\bid="([^"]+)"/g)].map(match => match[1]));
    for (const skill of ['stamina', 'intelligence', 'attack', 'melee', 'defense', 'ranged', 'magic']) {
        assert.ok(skillIds.has(skill), `Missing combat skill symbol in skills.svg: ${skill}`);
    }
});
