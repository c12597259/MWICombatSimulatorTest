import { calculateTalismanStats, normalizeTalismans, TALISMAN_SPECIAL_STATS } from "../talismans.js";
import { isTestServerMode } from "./combatRules.js";
import { normalizeLabyrinthUpgrades } from '../labyrinthUpgrades.js';
import Ability from "./ability";
import CombatUnit from "./combatUnit";
import Consumable from "./consumable";
import Equipment from "./equipment";
import HouseRoom from "./houseRoom";
import Achievement from "./achievement";
import { appendBuffBoost } from "./combatBuffIndex.js";
import {
    GUILD_COMBAT_SHRINE_DETAILS,
    GUILD_COMBAT_SHRINE_DEFAULTS,
    getGuildCombatShrineBoosts,
    getNormalizedGuildCombatShrineBoosts,
    normalizeGuildCombatShrineLevels,
    isKnownGuildCombatShrineBuffType,
    resolveImportedGuildCombatShrineLevels,
} from "../guildCombatShrines.js";

class Player extends CombatUnit {
    equipment = {
        "/equipment_types/head": null,
        "/equipment_types/body": null,
        "/equipment_types/legs": null,
        "/equipment_types/feet": null,
        "/equipment_types/hands": null,
        "/equipment_types/main_hand": null,
        "/equipment_types/two_hand": null,
        "/equipment_types/off_hand": null,
        "/equipment_types/pouch": null,
        "/equipment_types/back": null,
    };
    talismans = normalizeTalismans();
    guildCombatBuffLevels = { ...GUILD_COMBAT_SHRINE_DEFAULTS };

    constructor() {
        super();

        this.isPlayer = true;
        this.hrid = "player";
    }

    static createFromDTO(dto) {
        let player = new Player();

        player.staminaLevel = dto.staminaLevel;
        player.intelligenceLevel = dto.intelligenceLevel;
        player.attackLevel = dto.attackLevel;
        player.meleeLevel = dto.meleeLevel;
        player.defenseLevel = dto.defenseLevel;
        player.rangedLevel = dto.rangedLevel;
        player.magicLevel = dto.magicLevel;

        player.hrid = dto.hrid;
        player.talismans = normalizeTalismans(dto);
        player.labyrinthUpgrades = normalizeLabyrinthUpgrades(dto.labyrinthUpgrades ?? dto.labyrinth);

        for (const [key, value] of Object.entries(dto.equipment)) {
            player.equipment[key] = value ? Equipment.createFromDTO(value) : null;
        }

        player.food = dto.food.map((food) => (food ? Consumable.createFromDTO(food) : null));
        player.drinks = dto.drinks.map((drink) => (drink ? Consumable.createFromDTO(drink) : null));
        player.abilities = dto.abilities.map((ability) => (ability ? Ability.createFromDTO(ability) : null));
        Object.entries(dto.houseRooms).forEach(houseRoom => {
            if (houseRoom[1] > 0) {
                player.houseRooms.push(new HouseRoom(houseRoom[0], houseRoom[1]))
            }
        });

        player.achievements = new Achievement(dto.achievements);
        player.guildCombatBuffLevels = resolveImportedGuildCombatShrineLevels(dto);
        player.guildCombatBuffs = (Array.isArray(dto.guildCombatBuffs) ? dto.guildCombatBuffs : [])
            .filter((buff) => typeof buff?.typeHrid === "string" && buff.typeHrid.startsWith("/buff_types/"))
            .filter((buff) => !isKnownGuildCombatShrineBuffType(buff.typeHrid))
            .map((buff, index) => ({
                uniqueHrid: String(buff.uniqueHrid || `guild:${index}`),
                typeHrid: buff.typeHrid,
                ratioBoost: Number.isFinite(Number(buff.ratioBoost)) ? Number(buff.ratioBoost) : 0,
                flatBoost: Number.isFinite(Number(buff.flatBoost)) ? Number(buff.flatBoost) : 0,
                duration: 0,
            }));

        player.debuffOnLevelGap = dto.debuffOnLevelGap ?? 0;

        return player;
    }

    getBuffBoosts(type) {
        if (this._boostsForUpdate) return super.getBuffBoosts(type);
        return [
            ...super.getBuffBoosts(type),
            ...getGuildCombatShrineBoosts(type, this.guildCombatBuffLevels),
        ];
    }

    buildBuffBoostIndex() {
        const index = super.buildBuffBoostIndex();
        const levels = normalizeGuildCombatShrineLevels(this.guildCombatBuffLevels);
        // Shrine boosts follow the ordinary buffs, just as in getBuffBoosts.
        for (const { buffTypes } of GUILD_COMBAT_SHRINE_DETAILS) {
            for (const type of buffTypes) {
                for (const boost of getNormalizedGuildCombatShrineBoosts(type, levels)) {
                    appendBuffBoost(index, type, boost.ratioBoost, boost.flatBoost);
                }
            }
        }
        return index;
    }

    updateCombatDetails() {
        this.updateEquipmentStats();
        this.talismanStats = isTestServerMode() ? calculateTalismanStats(this.talismans) : {};
        for (const key of TALISMAN_SPECIAL_STATS) this.combatDetails.combatStats[key] = 0;
        for (const [key, value] of Object.entries(this.talismanStats)) {
            if (key !== "damageTaken") this.combatDetails.combatStats[key] = (this.combatDetails.combatStats[key] ?? 0) + value;
        }
        super.updateCombatDetails();
    }

    updateEquipmentStats() {
        // Check slot, identity and enhancement: editor changes invalidate the cache,
        // while combat buff changes can reuse the exact same base sums.
        const entries = Object.entries(this.equipment);
        const previous = this._equipmentSnapshot;
        if (previous && previous.length === entries.length && entries.every(([slot, item], index) => {
            const old = previous[index];
            return old.slot === slot && old.item === item && old.hrid === item?.hrid
                && old.level === item?.enhancementLevel && old.gameItem === item?.gameItem;
        })) {
            const stats = this.combatDetails.combatStats;
            for (const key of this._equipmentStatKeys) stats[key] = this._equipmentStats[key];
            return;
        }
        if (this.equipment["/equipment_types/main_hand"]) {
            this.combatDetails.combatStats.combatStyleHrid =
                this.equipment["/equipment_types/main_hand"].getCombatStyle();
            this.combatDetails.combatStats.damageType = this.equipment["/equipment_types/main_hand"].getDamageType();
            this.combatDetails.combatStats.attackInterval =
                this.equipment["/equipment_types/main_hand"].getCombatStat("attackInterval");
            this.combatDetails.combatStats.primaryTraining = 
                this.equipment["/equipment_types/main_hand"].getPrimaryTraining();
        } else if (this.equipment["/equipment_types/two_hand"]) {
            this.combatDetails.combatStats.combatStyleHrid =
                this.equipment["/equipment_types/two_hand"].getCombatStyle();
            this.combatDetails.combatStats.damageType = this.equipment["/equipment_types/two_hand"].getDamageType();
            this.combatDetails.combatStats.attackInterval =
                this.equipment["/equipment_types/two_hand"].getCombatStat("attackInterval");
            this.combatDetails.combatStats.primaryTraining = 
                this.equipment["/equipment_types/two_hand"].getPrimaryTraining();
        } else {
            this.combatDetails.combatStats.combatStyleHrid = "/combat_styles/smash";
            this.combatDetails.combatStats.damageType = "/damage_types/physical";
            this.combatDetails.combatStats.attackInterval = 3000000000;
            this.combatDetails.combatStats.primaryTraining = "/skills/melee";
        }

        if (this.equipment["/equipment_types/charm"]) {
            this.combatDetails.combatStats.focusTraining = this.equipment["/equipment_types/charm"].getFocusTraining();
        } else {
            this.combatDetails.combatStats.focusTraining = "";
        }

        const equipmentStats = [
            "stabAccuracy",
            "slashAccuracy",
            "smashAccuracy",
            "rangedAccuracy",
            "magicAccuracy",
            "stabDamage",
            "slashDamage",
            "smashDamage",
            "rangedDamage",
            "magicDamage",
            "defensiveDamage",
            "taskDamage",
            "physicalAmplify",
            "waterAmplify",
            "natureAmplify",
            "fireAmplify",
            "healingAmplify",
            "stabEvasion",
            "slashEvasion",
            "smashEvasion",
            "rangedEvasion",
            "magicEvasion",
            "armor",
            "waterResistance",
            "natureResistance",
            "fireResistance",
            "maxHitpoints",
            "maxManapoints",
            "lifeSteal",
            "hpRegenPer10",
            "mpRegenPer10",
            "physicalThorns",
            "elementalThorns",
            "combatDropRate",
            "combatRareFind",
            "combatDropQuantity",
            "combatExperience",
            "criticalRate",
            "criticalDamage",
            "armorPenetration",
            "waterPenetration",
            "naturePenetration",
            "firePenetration",
            "abilityHaste",
            "tenacity",
            "manaLeech",
            "castSpeed",
            "threat",
            "parry",
            "mayhem",
            "pierce",
            "curse",
            "fury",
            "weaken",
            "ripple",
            "bloom",
            "blaze",
            "finisher",
            "attackSpeed",
            "foodHaste",
            "drinkConcentration",
            "autoAttackDamage",
            "abilityDamage",
            "staminaExperience",
            "intelligenceExperience",
            "attackExperience",
            "defenseExperience",
            "meleeExperience",
            "rangedExperience",
            "magicExperience",
            "dragonbreathResistance",
            "retaliation"
        ];
        equipmentStats.forEach((stat) => {
            this.combatDetails.combatStats[stat] = Object.values(this.equipment)
                .filter((equipment) => equipment != null)
                .map((equipment) => equipment.getCombatStat(stat))
                .reduce((prev, cur) => prev + cur, 0);
        });

        if (this.equipment["/equipment_types/pouch"]) {
            this.combatDetails.combatStats.foodSlots =
                1 + this.equipment["/equipment_types/pouch"].getCombatStat("foodSlots");
            this.combatDetails.combatStats.drinkSlots =
                1 + this.equipment["/equipment_types/pouch"].getCombatStat("drinkSlots");
        } else {
            this.combatDetails.combatStats.foodSlots = 1;
            this.combatDetails.combatStats.drinkSlots = 1;
        }

        this._equipmentSnapshot = entries.map(([slot, item]) => ({
            slot, item, hrid: item?.hrid, level: item?.enhancementLevel, gameItem: item?.gameItem,
        }));
        this._equipmentStats = {};
        for (const stat of [...equipmentStats, "combatStyleHrid", "damageType", "attackInterval",
            "primaryTraining", "focusTraining", "foodSlots", "drinkSlots"]) {
            this._equipmentStats[stat] = this.combatDetails.combatStats[stat];
        }
        this._equipmentStatKeys = Object.keys(this._equipmentStats);
    }
}

export default Player;
