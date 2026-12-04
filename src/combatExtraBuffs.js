import { getLabyrinthRequestBuffs } from './labyrinthUpgrades.js';

function buff(unique, type, ratioBoost, flatBoost) {
    return { uniqueHrid: '/buff_uniques/' + unique, typeHrid: '/buff_types/' + type, ratioBoost, flatBoost, duration: 0 };
}

const sealBuffs = {
    '/items/seal_of_attack_speed': buff('personal_attack_speed', 'attack_speed', 0.15, 0),
    '/items/seal_of_cast_speed': buff('personal_cast_speed', 'cast_speed', 0, 0.15),
    '/items/seal_of_combat_drop': buff('personal_combat_drop', 'combat_drop_quantity', 0, 0.15),
    '/items/seal_of_critical_rate': buff('personal_critical_rate', 'critical_rate', 0, 0.1),
    '/items/seal_of_damage': buff('personal_damage', 'damage', 0.08, 0),
    '/items/seal_of_rare_find': buff('personal_rare_find', 'rare_find', 0, 0.6),
    '/items/seal_of_wisdom': buff('personal_wisdom', 'wisdom', 0, 0.2),
};

export function getCombatExtraBuffs(player, extra, isLabyrinth) {
    const buffs = [];
    if (extra.mooPass) buffs.push(buff('experience_moo_pass_buff', 'wisdom', 0, 0.05));
    if (extra.comExp > 0) buffs.push(buff('experience_community_buff', 'wisdom', 0, 0.005 * (extra.comExp - 1) + 0.2));
    if (extra.comDrop > 0) buffs.push(buff('combat_community_buff', 'combat_drop_quantity', 0, 0.005 * (extra.comDrop - 1) + 0.2));
    if (isLabyrinth) return buffs.concat(getLabyrinthRequestBuffs(player, extra));
    for (const seal of extra.personalBuffs ?? []) {
        if (sealBuffs[seal]) buffs.push(sealBuffs[seal]);
    }
    return buffs;
}
