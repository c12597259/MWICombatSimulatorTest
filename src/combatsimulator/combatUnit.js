import { firstMonsterAbilityDelay, overallResistance } from "./combatRules.js";
import { appendBuffBoost, EMPTY_BOOSTS, ZERO_BOOST } from "./combatBuffIndex.js";

const LEVEL_FIELDS = ["stamina", "intelligence", "attack", "melee", "defense", "ranged", "magic"]
    .map(skill => ({ level: skill + "Level", buff: "/buff_types/" + skill + "_level" }));
const MELEE_FIELDS = ["stab", "slash", "smash"].map(style => ({
    accuracy: style + "Accuracy", accuracyRating: style + "AccuracyRating",
    damage: style + "Damage", maxDamage: style + "MaxDamage",
    evasion: style + "Evasion", evasionRating: style + "EvasionRating",
}));

class CombatUnit {
    isPlayer;
    isStunned = false;
    stunExpireTime = null;
    isBlinded = false;
    blindExpireTime = null;
    isSilenced = false;
    silenceExpireTime = null;

    isOutOfMana = false;

    // Base levels which don't change after initialization
    staminaLevel = 1;
    intelligenceLevel = 1;
    attackLevel = 1;
    meleeLevel = 1;
    defenseLevel = 1;
    rangedLevel = 1;
    magicLevel = 1;

    experience = 0;
    experienceRate = 0;
    enrageTime = 0;

    abilities = [null, null, null, null];
    food = [null, null, null];
    drinks = [null, null, null];
    houseRooms = [];
    achievements = null;
    guildCombatBuffs = [];
    dropTable = [];
    rareDropTable = [];
    abilityManaCosts = new Map();
    mpRegenPer10WithoutManaSpring = 0.01;

    // Calculated combat stats including temporary buffs
    combatDetails = {
        staminaLevel: 1,
        intelligenceLevel: 1,
        attackLevel: 1,
        meleeLevel: 1,
        defenseLevel: 1,
        rangedLevel: 1,
        magicLevel: 1,
        maxHitpoints: 110,
        currentHitpoints: 110,
        maxManapoints: 110,
        currentManapoints: 110,
        stabAccuracyRating: 11,
        slashAccuracyRating: 11,
        smashAccuracyRating: 11,
        rangedAccuracyRating: 11,
        magicAccuracyRating: 11,
        stabMaxDamage: 11,
        slashMaxDamage: 11,
        smashMaxDamage: 11,
        rangedMaxDamage: 11,
        magicMaxDamage: 11,
        stabEvasionRating: 11,
        slashEvasionRating: 11,
        smashEvasionRating: 11,
        rangedEvasionRating: 11,
        magicEvasionRating: 11,
        defensiveMaxDamage: 0,
        totalArmor: 0.2,
        totalWaterResistance: 0.4,
        totalNatureResistance: 0.4,
        totalFireResistance: 0.4,
        abilityHaste: 0,
        tenacity: 0,
        totalThreat: 100,
        combatStats: {
            combatStyleHrid: "/combat_styles/smash",
            damageType: "/damage_types/physical",
            attackInterval: 3000000000,
            autoAttackDamage: 0,
            abilityDamage: 0,
            criticalRate: 0,
            criticalDamage: 0,
            stabAccuracy: 0,
            slashAccuracy: 0,
            smashAccuracy: 0,
            rangedAccuracy: 0,
            magicAccuracy: 0,
            stabDamage: 0,
            slashDamage: 0,
            smashDamage: 0,
            rangedDamage: 0,
            magicDamage: 0,
            defensiveDamage: 0,
            taskDamage: 0,
            physicalAmplify: 0,
            waterAmplify: 0,
            natureAmplify: 0,
            fireAmplify: 0,
            healingAmplify: 0,
            physicalThorns: 0,
            elementalThorns: 0,
            maxHitpoints: 0,
            maxManapoints: 0,
            stabEvasion: 0,
            slashEvasion: 0,
            smashEvasion: 0,
            rangedEvasion: 0,
            magicEvasion: 0,
            armor: 0,
            waterResistance: 0,
            natureResistance: 0,
            fireResistance: 0,
            lifeSteal: 0,
            hpRegenPer10: 0.01,
            mpRegenPer10: 0.01,
            combatDropRate: 0,
            combatDropQuantity: 0,
            combatRareFind: 0,
            combatExperience: 0,
            foodSlots: 1,
            drinkSlots: 1,
            armorPenetration: 0,
            waterPenetration: 0,
            naturePenetration: 0,
            firePenetration: 0,
            manaLeech: 0,
            castSpeed: 0,
            threat: 100,
            parry: 0,
            mayhem: 0,
            pierce: 0,
            curse: 0,
            ripple: 0,
            bloom: 0,
            blaze: 0,
            weaken: 0,
            fury: 0,
            foodHaste: 0,
            drinkConcentration: 0,
            damageTaken: 0,
            attackSpeed: 0,
            armorDamageRatio: 0,
            hpDrainRatio: 0,
            primaryTraining: "",
            focusTraining: "",
            staminaExperience: 0,
            intelligenceExperience: 0,
            attackExperience: 0,
            defenseExperience: 0,
            meleeExperience: 0,
            rangedExperience: 0,
            magicExperience: 0,
            retaliation: 0,
            dragonbreathResistance: 0,
            maxHitpointsRatio: 0,
            maxManapointsRatio: 0,
        },
    };
    combatBuffs = {};
    permanentBuffs = {};
    zoneBuffs = [];
    extraBuffs = [];

    constructor() { }

    updateCombatDetails() {
        this._boostsForUpdate = this.buildBuffBoostIndex();
        try {
            this.updateCombatDetailsFromBuffs();
        } finally {
            // A mutation or a read outside recalculation must see live values.
            this._boostsForUpdate = null;
        }
    }

    buildBuffBoostIndex() {
        const index = new Map();
        for (const buff of Object.values(this.combatBuffs)) {
            appendBuffBoost(index, buff.typeHrid, buff.ratioBoost, buff.flatBoost);
        }
        return index;
    }

    updateCombatDetailsFromBuffs() {
        if (this.isPlayer) {
            if (this.combatDetails.combatStats.hpRegenPer10 === 0) {
                this.combatDetails.combatStats.hpRegenPer10 = 0.01;
            } else {
                this.combatDetails.combatStats.hpRegenPer10 = 0.01 + this.combatDetails.combatStats.hpRegenPer10;
            }
            if (this.combatDetails.combatStats.mpRegenPer10 === 0) {
                this.combatDetails.combatStats.mpRegenPer10 = 0.01;
            } else {
                this.combatDetails.combatStats.mpRegenPer10 = 0.01 + this.combatDetails.combatStats.mpRegenPer10;
            }
        }

        for (const field of LEVEL_FIELDS) {
            this.combatDetails[field.level] = this[field.level];
            for (const buff of this.getBuffBoosts(field.buff)) {
                this.combatDetails[field.level] += this[field.level] * buff.ratioBoost;
                this.combatDetails[field.level] += buff.flatBoost;
            }
        }

        const maxHitpointsBoost = this.getBuffBoost("/buff_types/max_hitpoints");
        this.combatDetails.maxHitpoints = Math.floor(
            (
                10 * (10 + this.combatDetails.staminaLevel)
                + this.combatDetails.combatStats.maxHitpoints
                + maxHitpointsBoost.flatBoost
            ) * (
                1
                + this.combatDetails.combatStats.maxHitpointsRatio
                + maxHitpointsBoost.ratioBoost
            )
        );
        const maxManapointsBoost = this.getBuffBoost("/buff_types/max_manapoints");
        this.combatDetails.maxManapoints = Math.floor(
            (
                10 * (10 + this.combatDetails.intelligenceLevel)
                + this.combatDetails.combatStats.maxManapoints
                + maxManapointsBoost.flatBoost
            ) * (
                1
                + this.combatDetails.combatStats.maxManapointsRatio
                + maxManapointsBoost.ratioBoost
            )
        );

        let accuracyRatioBoost = this.getBuffBoost("/buff_types/accuracy").ratioBoost;
        let damageRatioBoost = this.getBuffBoost("/buff_types/damage").ratioBoost;

        const evasionBoosts = this.getBuffBoosts("/buff_types/evasion");
        // Dragonbreath uses raw levels, without the generic accuracy, damage or evasion buffs.
        this.combatDetails.dragonbreathAccuracyRating = 10 + this.combatDetails.attackLevel;
        this.combatDetails.dragonbreathMaxDamage = 10 + this.combatDetails.attackLevel;
        this.combatDetails.dragonbreathEvasionRating = 10 + this.combatDetails.defenseLevel;

        for (const field of MELEE_FIELDS) {
            this.combatDetails[field.accuracyRating] =
                (10 + this.combatDetails.attackLevel) *
                (1 + this.combatDetails.combatStats[field.accuracy]) *
                (1 + accuracyRatioBoost);
            this.combatDetails[field.maxDamage] =
                (10 + this.combatDetails.meleeLevel) *
                (1 + this.combatDetails.combatStats[field.damage]) *
                (1 + damageRatioBoost);
            let baseEvasion = (10 + this.combatDetails.defenseLevel) * (1 + this.combatDetails.combatStats[field.evasion]);
            this.combatDetails[field.evasionRating] = baseEvasion;
            for (const boost of evasionBoosts) {
                this.combatDetails[field.evasionRating] += boost.flatBoost;
                this.combatDetails[field.evasionRating] += baseEvasion * boost.ratioBoost;
            }
        }

        this.combatDetails.defensiveMaxDamage = 
            (10 + this.combatDetails.defenseLevel) * 
            (1 + this.combatDetails.combatStats.defensiveDamage) *
            (1 + damageRatioBoost);

        // when equiped bulwark
        if (this.equipment?.['/equipment_types/two_hand']?.hrid.includes("bulwark")) {
            this.combatDetails.smashMaxDamage += this.combatDetails.defensiveMaxDamage;
        }

        this.combatDetails.rangedAccuracyRating =
            (10 + this.combatDetails.attackLevel) *
            (1 + this.combatDetails.combatStats.rangedAccuracy) *
            (1 + accuracyRatioBoost);
        this.combatDetails.rangedMaxDamage =
            (10 + this.combatDetails.rangedLevel) *
            (1 + this.combatDetails.combatStats.rangedDamage) *
            (1 + damageRatioBoost);

        let baseRangedEvasion = (10 + this.combatDetails.defenseLevel) * (1 + this.combatDetails.combatStats.rangedEvasion);
        this.combatDetails.rangedEvasionRating = baseRangedEvasion;
        for (const boost of evasionBoosts) {
            this.combatDetails.rangedEvasionRating += boost.flatBoost;
            this.combatDetails.rangedEvasionRating += baseRangedEvasion * boost.ratioBoost;
        }

        this.combatDetails.combatStats.damageTaken = (this.talismanStats?.damageTaken ?? 0) + this.getBuffBoost("/buff_types/damage_taken").flatBoost;
        // if (this.combatDetails.combatStats.damageTaken > 0) {
        //     console.log("Damage taken: " + this.combatDetails.combatStats.damageTaken);
        // }

        this.combatDetails.magicAccuracyRating =
            (10 + this.combatDetails.attackLevel) *
            (1 + this.combatDetails.combatStats.magicAccuracy) *
            (1 + accuracyRatioBoost);
        this.combatDetails.magicMaxDamage =
            (10 + this.combatDetails.magicLevel) *
            (1 + this.combatDetails.combatStats.magicDamage) *
            (1 + damageRatioBoost);

        let baseMagicEvasion = (10 + this.combatDetails.defenseLevel) * (1 + this.combatDetails.combatStats.magicEvasion);
        this.combatDetails.magicEvasionRating = baseMagicEvasion;
        for (const boost of evasionBoosts) {
            this.combatDetails.magicEvasionRating += boost.flatBoost;
            this.combatDetails.magicEvasionRating += baseMagicEvasion * boost.ratioBoost;
        }

        this.combatDetails.combatStats.physicalAmplify += this.getBuffBoost("/buff_types/physical_amplify").flatBoost;
        this.combatDetails.combatStats.waterAmplify += this.getBuffBoost("/buff_types/water_amplify").flatBoost;
        this.combatDetails.combatStats.natureAmplify += this.getBuffBoost("/buff_types/nature_amplify").flatBoost;
        this.combatDetails.combatStats.fireAmplify += this.getBuffBoost("/buff_types/fire_amplify").flatBoost;
        this.combatDetails.combatStats.healingAmplify += this.getBuffBoost("/buff_types/healing_amplify").flatBoost;

        this.combatDetails.combatStats.attackInterval /= (1 + (this.combatDetails.attackLevel / 2000));

        let baseAttackSpeed = this.combatDetails.combatStats.attackSpeed;
        this.combatDetails.combatStats.attackInterval /= (1 + baseAttackSpeed);
        let attackIntervalBoosts = this.getBuffBoosts("/buff_types/attack_speed");
        let attackIntervalRatioBoost = 0;
        for (const boost of attackIntervalBoosts) attackIntervalRatioBoost += boost.ratioBoost;
        this.combatDetails.combatStats.attackInterval = Math.max(5e8, this.combatDetails.combatStats.attackInterval / (1 + attackIntervalRatioBoost));

        let baseArmor = 0.2 * this.combatDetails.defenseLevel + this.combatDetails.combatStats.armor;
        this.combatDetails.totalArmor = baseArmor;
        let armorBoosts = this.getBuffBoosts("/buff_types/armor");
        for (const boost of armorBoosts) {
            this.combatDetails.totalArmor += boost.flatBoost;
            this.combatDetails.totalArmor += baseArmor * boost.ratioBoost;
        }

        let baseWaterResistance =
            0.2 * this.combatDetails.defenseLevel +
            this.combatDetails.combatStats.waterResistance;
        this.combatDetails.totalWaterResistance = baseWaterResistance;
        let waterResistanceBoosts = this.getBuffBoosts("/buff_types/water_resistance");
        for (const boost of waterResistanceBoosts) {
            this.combatDetails.totalWaterResistance += boost.flatBoost;
            this.combatDetails.totalWaterResistance += baseWaterResistance * boost.ratioBoost;
        }

        let baseNatureResistance =
            0.2 * this.combatDetails.defenseLevel +
            this.combatDetails.combatStats.natureResistance;
        this.combatDetails.totalNatureResistance = baseNatureResistance;
        let natureResistanceBoosts = this.getBuffBoosts("/buff_types/nature_resistance");
        for (const boost of natureResistanceBoosts) {
            this.combatDetails.totalNatureResistance += boost.flatBoost;
            this.combatDetails.totalNatureResistance += baseNatureResistance * boost.ratioBoost;
        }

        let baseFireResistance =
            0.2 * this.combatDetails.defenseLevel +
            this.combatDetails.combatStats.fireResistance;
        this.combatDetails.totalFireResistance = baseFireResistance;
        let fireResistanceBoosts = this.getBuffBoosts("/buff_types/fire_resistance");
        for (const boost of fireResistanceBoosts) {
            this.combatDetails.totalFireResistance += boost.flatBoost;
            this.combatDetails.totalFireResistance += baseFireResistance * boost.ratioBoost;
        }

        this.combatDetails.overallResistance = overallResistance(this.combatDetails);
        this.combatDetails.combatStats.dragonbreathResistance += this.getBuffBoost("/buff_types/dragonbreath_resistance").flatBoost;

        let hpRegenBoosts = this.getBuffBoost("/buff_types/hp_regen");
        this.combatDetails.combatStats.hpRegenPer10 += this.combatDetails.combatStats.hpRegenPer10 * hpRegenBoosts.ratioBoost;
        this.combatDetails.combatStats.hpRegenPer10 += hpRegenBoosts.flatBoost;

        let mpRegenBoosts = this.getBuffBoost("/buff_types/mp_regen");
        const baseMpRegen = this.combatDetails.combatStats.mpRegenPer10;
        this.combatDetails.combatStats.mpRegenPer10 += baseMpRegen * mpRegenBoosts.ratioBoost;
        this.combatDetails.combatStats.mpRegenPer10 += mpRegenBoosts.flatBoost;
        const manaSpringBuff = this.combatBuffs["/buff_uniques/mana_spring"];
        if (manaSpringBuff && manaSpringBuff.typeHrid === "/buff_types/mp_regen") {
            const nonSpringRatio = mpRegenBoosts.ratioBoost - manaSpringBuff.ratioBoost;
            const nonSpringFlat = mpRegenBoosts.flatBoost - manaSpringBuff.flatBoost;
            this.mpRegenPer10WithoutManaSpring = baseMpRegen + baseMpRegen * nonSpringRatio + nonSpringFlat;
        } else {
            this.mpRegenPer10WithoutManaSpring = this.combatDetails.combatStats.mpRegenPer10;
        }

        this.combatDetails.combatStats.lifeSteal += this.getBuffBoost("/buff_types/life_steal").flatBoost;
        this.combatDetails.combatStats.physicalThorns += this.getBuffBoost(
            "/buff_types/physical_thorns"
        ).flatBoost;
        this.combatDetails.combatStats.elementalThorns += this.getBuffBoost(
            "/buff_types/elemental_thorns"
        ).flatBoost;
        this.combatDetails.combatStats.combatExperience += this.getBuffBoost("/buff_types/wisdom").flatBoost;
        this.combatDetails.combatStats.criticalRate += this.getBuffBoost("/buff_types/critical_rate").flatBoost;
        this.combatDetails.combatStats.criticalDamage += this.getBuffBoost("/buff_types/critical_damage").flatBoost;

        this.combatDetails.combatStats.castSpeed += this.getBuffBoost("/buff_types/cast_speed").flatBoost;
        this.combatDetails.combatStats.castSpeed += this.combatDetails["attackLevel"] / 2000;

        let combatDropRateBoosts = this.getBuffBoost("/buff_types/combat_drop_rate");
        this.combatDetails.combatStats.combatDropRate += (1 + this.combatDetails.combatStats.combatDropRate) * combatDropRateBoosts.ratioBoost;
        this.combatDetails.combatStats.combatDropRate += combatDropRateBoosts.flatBoost;
        let combatRareFindBoosts = this.getBuffBoost("/buff_types/rare_find");
        this.combatDetails.combatStats.combatRareFind += (1 + this.combatDetails.combatStats.combatRareFind) * combatRareFindBoosts.ratioBoost;
        this.combatDetails.combatStats.combatRareFind += combatRareFindBoosts.flatBoost;
        let combatDropQuantityBoosts = this.getBuffBoost("/buff_types/combat_drop_quantity");
        this.combatDetails.combatStats.combatDropQuantity += (1 + this.combatDetails.combatStats.combatDropQuantity) * combatDropQuantityBoosts.ratioBoost;
        this.combatDetails.combatStats.combatDropQuantity += combatDropQuantityBoosts.flatBoost;

        let baseThreat = 100 + this.combatDetails.combatStats.threat;
        const threatBoosts = this.getBuffBoost("/buff_types/threat");
        this.combatDetails.totalThreat = baseThreat * (1 + threatBoosts.ratioBoost) + threatBoosts.flatBoost;
        this.combatDetails.combatStats.threat = this.combatDetails.totalThreat;

        this.combatDetails.combatStats.retaliation += this.getBuffBoost("/buff_types/retaliation").flatBoost;
        this.combatDetails.combatStats.tenacity += this.getBuffBoost("/buff_types/tenacity").flatBoost;
    }

    addBuffs(buffs, currentTime) {
        buffs.forEach(buff => buff.startTime = currentTime);

        let needUpdate = false;
        for (const buff of buffs) {
            if (!this.combatBuffs[buff.uniqueHrid] || this.combatBuffs[buff.uniqueHrid].ratioBoost != buff.ratioBoost || this.combatBuffs[buff.uniqueHrid].flatBoost != buff.flatBoost) {
                needUpdate = true;
            }
            this.combatBuffs[buff.uniqueHrid] = buff;
        }

        if (needUpdate) {
            this.updateCombatDetails();
        }
    }

    // Keep each caster's timer separate. Only the winning effect enters the stat index.
    addAbilityBuff(source, buff, currentTime) {
        this.abilityBuffSources ??= new Map();
        const sources = this.abilityBuffSources.get(buff.uniqueHrid) ?? new Map();
        this.abilityBuffSources.set(buff.uniqueHrid, sources);
        // A token distinguishes duplicate monsters without retaining their whole combat state.
        source.buffSourceId ??= {};
        sources.set(source.buffSourceId, { ...buff, startTime: currentTime });
        const strongest = this.strongestAbilityBuff(sources, currentTime);
        if (strongest) this.addBuff(strongest, strongest.startTime);
    }

    strongestAbilityBuff(sources, currentTime) {
        let strongest;
        for (const [caster, buff] of sources) {
            if (buff.startTime + buff.duration <= currentTime) {
                sources.delete(caster);
            } else if (!strongest || Math.abs(buff.flatBoost) + Math.abs(buff.ratioBoost)
                > Math.abs(strongest.flatBoost) + Math.abs(strongest.ratioBoost)) {
                strongest = buff;
            }
        }
        return strongest;
    }

    addBuff(buff, currentTime) {
        buff.startTime = currentTime;

        let needUpdate = true;
        if (this.combatBuffs[buff.uniqueHrid] && this.combatBuffs[buff.uniqueHrid].ratioBoost === buff.ratioBoost && this.combatBuffs[buff.uniqueHrid].flatBoost === buff.flatBoost) {
            needUpdate = false;
        }

        this.combatBuffs[buff.uniqueHrid] = buff;

        if (needUpdate) {
            this.updateCombatDetails();
        }
    }

    removeBuffs(buffs) {
        let needUpdate = false;
        buffs.forEach(buff => {
            if (!this.combatBuffs[buff.uniqueHrid]) {
                return;
            }
            this.abilityBuffSources?.delete(buff.uniqueHrid);
            delete this.combatBuffs[buff.uniqueHrid];
            needUpdate = true;
        })

        if (needUpdate) {
            this.updateCombatDetails();
        }

    }

    removeBuff(buff) {
        if (!this.combatBuffs[buff.uniqueHrid]) {
            return;
        }
        this.abilityBuffSources?.delete(buff.uniqueHrid);
        delete this.combatBuffs[buff.uniqueHrid];

        this.updateCombatDetails();
    }

    addPermanentBuff(buff) {
        if (this.permanentBuffs[buff.typeHrid]) {
            this.permanentBuffs[buff.typeHrid].flatBoost += buff.flatBoost;
            this.permanentBuffs[buff.typeHrid].ratioBoost += buff.ratioBoost;
        } else {
            this.permanentBuffs[buff.typeHrid] = {
                uniqueHrid: buff.uniqueHrid,
                typeHrid: buff.typeHrid,
                flatBoost: buff.flatBoost,
                ratioBoost: buff.ratioBoost,
                duration: buff.duration
            };
        }
    }

    generatePermanentBuffs() {
        for (let i = 0; i < this.houseRooms.length; i++) {
            const houseRoom = this.houseRooms[i];
            houseRoom.buffs.forEach(buff => {
                this.addPermanentBuff(buff);
            });
        }

        if (this.achievements) {
            this.achievements.buffs.forEach(buff => {
                this.addPermanentBuff(buff);
            });
        }
        if (this.guildCombatBuffs) {
            this.guildCombatBuffs.forEach(buff => {
                this.addPermanentBuff(buff);
            });
        }
        if (this.zoneBuffs) {
            this.zoneBuffs.forEach(buff => {
                this.addPermanentBuff(buff);
            });
        }
        if (this.extraBuffs) {
            this.extraBuffs.forEach(buff => {
                this.addPermanentBuff(buff);
            });
        }
    }

    removeExpiredBuffs(currentTime) {
        let expiredBuffs = Object.values(this.combatBuffs).filter(
            (buff) => buff.startTime + buff.duration <= currentTime
        );
        expiredBuffs.forEach((buff) => {
            if (!this.abilityBuffSources?.has(buff.uniqueHrid)) delete this.combatBuffs[buff.uniqueHrid];
        });
        if (this.abilityBuffSources) {
            for (const [key, sources] of this.abilityBuffSources) {
                const strongest = this.strongestAbilityBuff(sources, currentTime);
                if (strongest) this.combatBuffs[key] = strongest;
                else {
                    this.abilityBuffSources.delete(key);
                    delete this.combatBuffs[key];
                }
            }
        }

        this.updateCombatDetails();
    }

    clearBuffs() {
        this.abilityBuffSources?.clear();
        this.combatBuffs = structuredClone(this.permanentBuffs);
        this.updateCombatDetails();
    }

    clearCCs() {
        this.isCharging = false;
        this.chargingUntil = 0;
        this.isStunned = false;
        this.stunExpireTime = null;
        this.isSilenced = false;
        this.silenceExpireTime = null;
        this.isBlinded = false;
        this.blindExpireTime = null;
        this.combatDetails.combatStats.damageTaken = 0;
    }

    getBuffBoosts(type) {
        if (this._boostsForUpdate) return this._boostsForUpdate.get(type)?.boosts || EMPTY_BOOSTS;
        let boosts = [];
        Object.values(this.combatBuffs)
            .filter((buff) => buff.typeHrid == type)
            .forEach((buff) => {
                boosts.push({ ratioBoost: buff.ratioBoost, flatBoost: buff.flatBoost });
            });

        return boosts;
    }

    getBuffBoost(type) {
        if (this._boostsForUpdate) return this._boostsForUpdate.get(type)?.total || ZERO_BOOST;
        let boosts = this.getBuffBoosts(type);

        let boost = {
            ratioBoost: 0,
            flatBoost: 0,
        };

        for (let i = 0; i < boosts.length; i++) {
            boost.ratioBoost += boosts[i]?.ratioBoost ?? 0;
            boost.flatBoost += boosts[i]?.flatBoost ?? 0;
        }

        return boost;
    }

    reset(currentTime = 0, fixedOpeningCooldown = false) {
        this.overkillDamage = 0;
        this.clearCCs();
        
        // 只有玩家在地下城团灭重开时保留buff和CD，敌人始终完全重置
        if (currentTime == 0 || !this.isPlayer) {
            // 首次战斗开始 或 敌人重置：完全重置
            this.clearBuffs();
            // this.updateCombatDetails();
            this.resetCooldowns(currentTime, fixedOpeningCooldown);
        } else {
            // 地下城团灭重开（仅玩家）：只移除过期buff，保留CD
            this.removeExpiredBuffs(currentTime);
            // this.updateCombatDetails();
        }

        this.combatDetails.currentHitpoints = this.combatDetails.maxHitpoints;
        this.combatDetails.currentManapoints = this.combatDetails.maxManapoints;
    }

    resetCooldowns(currentTime = 0, fixedOpeningCooldown = false) {
        this.food.filter((food) => food != null).forEach((food) => (food.lastUsed = Number.MIN_SAFE_INTEGER));
        this.drinks.filter((drink) => drink != null).forEach((drink) => (drink.lastUsed = Number.MIN_SAFE_INTEGER));

        let haste = this.combatDetails.combatStats.abilityHaste;

        this.abilities
            .filter((ability) => ability != null)
            .forEach((ability) => {
                if (this.isPlayer) {
                    ability.lastUsed = Number.MIN_SAFE_INTEGER;
                } else {
                    let cooldownDuration = ability.cooldownDuration;
                    if (haste > 0) {
                        cooldownDuration = cooldownDuration * 100 / (100 + haste);
                    }
                    const delay = firstMonsterAbilityDelay(ability.hrid, Math.random());
                    ability.lastUsed = currentTime - cooldownDuration + Math.floor(cooldownDuration * delay);
                }
            });
    }

    addHitpoints(hitpoints) {
        let hitpointsAdded = 0;

        if (this.combatDetails.currentHitpoints >= this.combatDetails.maxHitpoints) {
            return hitpointsAdded;
        }

        let newHitpoints = Math.min(this.combatDetails.currentHitpoints + hitpoints, this.combatDetails.maxHitpoints);
        hitpointsAdded = newHitpoints - this.combatDetails.currentHitpoints;
        this.combatDetails.currentHitpoints = newHitpoints;

        return hitpointsAdded;
    }

    addManapoints(manapoints) {
        let manapointsAdded = 0;

        if (this.combatDetails.currentManapoints >= this.combatDetails.maxManapoints) {
            return manapointsAdded;
        }

        let newManapoints = Math.min(
            this.combatDetails.currentManapoints + manapoints,
            this.combatDetails.maxManapoints
        );
        manapointsAdded = newManapoints - this.combatDetails.currentManapoints;
        this.combatDetails.currentManapoints = newManapoints;

        return manapointsAdded;
    }
}

export default CombatUnit;
