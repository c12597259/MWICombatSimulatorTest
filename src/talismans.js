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

// Accept the editor format and the game's slotted characterTalismans format.
// Unslotted inventory and profession stones never contribute to combat.
export function normalizeTalismans(raw = {}) {
    raw = raw && typeof raw === 'object' ? raw : {};
    const config = raw.talismans ?? raw.player?.talismans ?? raw;
    const items = raw.player?.equipment ?? raw.equipment ?? [];
    const equippedBelt = Array.isArray(items)
        ? items.find(item => item?.itemLocationHrid === '/item_locations/belt')
        : items['/equipment_types/belt'];
    const belt = config.belt ?? raw.talismanBelt ?? equippedBelt ?? {};
    const itemHrid = belt.hrid ?? belt.itemHrid ?? '';
    const hrid = legacyBelts[itemHrid] ?? itemHrid;
    const candidates = Array.isArray(config) ? config : config.slots ?? raw.characterTalismans;
    const source = Array.isArray(candidates) ? candidates : [];
    const slots = Array.from({ length: data.maxSlotCount }, (_, index) => {
        const stone = source.find(value => Number(value?.slotIndex) === index + 1) ?? {};
        const modifiers = [], seen = new Set();
        // Editor rows preserve empty grades and gaps; combat still reads only
        // validated, selected modifiers and unlocked belt slots.
        const combatStone = !stone.talismanTypeHrid || stone.talismanTypeHrid === '/talisman_types/combat';
        const editorRows = combatStone && Array.isArray(stone.editorRows) ? Array.from({ length: data.maxModifierCount }, (_, index) => ({
            hrid: data.modifiers[stone.editorRows[index]?.hrid] ? stone.editorRows[index].hrid : '',
            grade: integer(stone.editorRows[index]?.grade ?? 1, 1, data.maxGrade),
        })) : null;
        if (combatStone) {
            for (const entry of editorRows ?? (Array.isArray(stone.modifiers) ? stone.modifiers : [])) {
                const hrid = entry?.hrid ?? entry?.modifierHrid;
                if (!data.modifiers[hrid] || seen.has(hrid)) {
                    if (editorRows) entry.hrid = '';
                    continue;
                }
                seen.add(hrid);
                modifiers.push({ hrid, grade: integer(entry.grade, 1, data.maxGrade) });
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
