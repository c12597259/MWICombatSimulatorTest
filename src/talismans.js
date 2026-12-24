import config from './combatsimulator/talismans.json';
import modifiers from './combatsimulator/data/talismanModifierDetailMap.json';
import enhancementMultipliers from './combatsimulator/data/enhancementLevelTotalBonusMultiplierTable.json';

const data = { ...config, modifiers };
export const TALISMAN_DATA = data;
export const TALISMAN_SPECIAL_STATS = ['smite', 'shatter', 'overkill', 'echo', 'fortify', 'consistency'];
const integer = (value, min, max) => Math.max(min, Math.min(max, Math.trunc(Number(value) || 0)));
const lowerFirst = value => value[0].toLowerCase() + value.slice(1);
const legacyBelts = {
    '/items/small_talisman_belt': '/items/talisman_belt',
    '/items/medium_talisman_belt': '/items/dragon_belt',
    '/items/large_talisman_belt': '/items/orions_belt',
};

const isCombatStone = stone => !stone?.talismanTypeHrid || stone.talismanTypeHrid === '/talisman_types/combat';
const extractStoneList = value => {
    if (Array.isArray(value)) return value;
    if (!value || typeof value !== 'object') return null;
    if (Array.isArray(value.slots)) return value.slots;
    if (Array.isArray(value.slottedTalismans)) return value.slottedTalismans;
    if (Array.isArray(value.characterTalismans)) return value.characterTalismans;
    if (Array.isArray(value.combat)) return value.combat;
    return null;
};

// Accept the editor format, the game's slotted characterTalismans format,
// and external simulator exports (Metz, Szerra/MWITools, MWIPrivateSync).
// Unslotted inventory and profession stones never contribute to combat.
export function normalizeTalismans(raw = {}) {
    raw = raw && typeof raw === 'object' ? raw : {};
    const config = raw.talismans ?? raw.player?.talismans ?? raw;
    const hasConfigObject = config && typeof config === 'object' && !Array.isArray(config);
    const items = raw.player?.equipment ?? raw.equipment ?? [];
    const equippedBelt = Array.isArray(items)
        ? items.find(item => item?.itemLocationHrid === '/item_locations/belt'
            || item?.slot === '/equipment_types/belt'
            || item?.slot === 'belt')
        : (items && typeof items === 'object'
            ? items['/equipment_types/belt'] ?? items['/item_locations/belt'] ?? items.belt
            : undefined);
    const rawBelt = (hasConfigObject && config.belt !== undefined ? config.belt : undefined)
        ?? raw.belt
        ?? raw.player?.belt
        ?? raw.talismanBelt
        ?? raw.player?.talismanBelt
        ?? equippedBelt
        ?? {};
    const belt = typeof rawBelt === 'string'
        ? { hrid: rawBelt, enhancementLevel: 0 }
        : (rawBelt && typeof rawBelt === 'object' ? rawBelt : {});
    const itemHrid = belt.hrid ?? belt.itemHrid ?? '';
    const hrid = legacyBelts[itemHrid] ?? itemHrid;
    const candidates = Array.isArray(config)
        ? config
        : extractStoneList(config)
            ?? extractStoneList(raw.slottedTalismans)
            ?? extractStoneList(raw.player?.slottedTalismans)
            ?? extractStoneList(raw.characterTalismans)
            ?? extractStoneList(raw.player?.characterTalismans)
            ?? extractStoneList(raw.profileTalismans)
            ?? extractStoneList(raw.loginTalismans)
            ?? (raw.characterTalismanMap && typeof raw.characterTalismanMap === 'object'
                ? Object.values(raw.characterTalismanMap)
                : null);
    const source = Array.isArray(candidates) ? candidates : [];
    const combatSource = source.filter(value => value && typeof value === 'object' && isCombatStone(value));
    const slots = Array.from({ length: data.maxSlotCount }, (_, index) => {
        const stone = combatSource.find(value => Number(value?.slotIndex) === index + 1)
            ?? (combatSource[index]?.slotIndex == null ? combatSource[index] : undefined)
            ?? {};
        const modifiers = [], seen = new Set();
        // Editor rows preserve empty grades and gaps; combat still reads only
        // validated, selected modifiers and unlocked belt slots.
        const combatStone = isCombatStone(stone);
        const editorRows = combatStone && Array.isArray(stone.editorRows) ? Array.from({ length: data.maxModifierCount }, (_, rowIndex) => ({
            hrid: data.modifiers[stone.editorRows[rowIndex]?.hrid] ? stone.editorRows[rowIndex].hrid : '',
            grade: integer(stone.editorRows[rowIndex]?.grade ?? 1, 1, data.maxGrade),
        })) : null;
        if (combatStone) {
            for (const entry of editorRows ?? (Array.isArray(stone.modifiers) ? stone.modifiers : [])) {
                const modifierHrid = entry?.hrid ?? entry?.modifierHrid ?? entry?.talismanModifierHrid;
                if (!data.modifiers[modifierHrid] || seen.has(modifierHrid)) {
                    if (editorRows) entry.hrid = '';
                    continue;
                }
                seen.add(modifierHrid);
                modifiers.push({ hrid: modifierHrid, grade: integer(entry.grade, 1, data.maxGrade) });
                if (modifiers.length === data.maxModifierCount) break;
            }
        }
        return { slotIndex: index + 1, talismanTypeHrid: '/talisman_types/combat', modifiers, ...(editorRows ? { editorRows } : {}) };
    });
    return { belt: { hrid: data.belts[hrid] ? hrid : '', enhancementLevel: integer(belt.enhancementLevel, 0, 20) }, slots };
}

export function talismanBeltDetails(raw) {
    const { belt } = normalizeTalismans(raw);
    const detail = data.belts[belt.hrid]?.equipmentDetail;
    if (!detail) return { slots: 0, power: 0 };
    return { slots: detail.combatStats.talismanSlots,
        power: detail.combatStats.talismanPower
            + (enhancementMultipliers[belt.enhancementLevel] ?? 0) * detail.combatEnhancementBonuses.talismanPower };
}

export function calculateTalismanStats(raw) {
    const config = normalizeTalismans(raw);
    const belt = talismanBeltDetails(config), stats = {}, specialBest = new Map();
    for (const stone of config.slots.slice(0, belt.slots)) {
        for (const modifier of stone.modifiers) {
            const detail = data.modifiers[modifier.hrid];
            const value = detail.gradeValues[modifier.grade - 1] * (1 + belt.power);
            if (detail.groupHrid === '/talisman_modifier_groups/special') {
                const prev = specialBest.get(modifier.hrid);
                if (!prev || modifier.grade > prev.grade) specialBest.set(modifier.hrid, { detail, grade: modifier.grade, value });
                continue;
            }
            for (const key of detail.keys) {
                const stat = lowerFirst(key);
                stats[stat] = (stats[stat] ?? 0) + value;
            }
        }
    }
    for (const { detail, value } of specialBest.values()) {
        for (const key of detail.keys) {
            const stat = lowerFirst(key);
            stats[stat] = (stats[stat] ?? 0) + value;
        }
    }
    return stats;
}

export function formatTalismanValue(hrid, grade, power = 0) {
    const detail = data.modifiers[hrid];
    if (!detail) return '';
    const value = detail.gradeValues[integer(grade, 1, 6) - 1] * (1 + power);
    return `${value > 0 ? '+' : ''}${Number((value * (detail.isPercent ? 100 : 1)).toFixed(3))}${detail.isPercent ? '%' : ''}`;
}
