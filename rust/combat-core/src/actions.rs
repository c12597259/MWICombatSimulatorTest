use crate::kinds::{CombatStyle, DamageType, EffectKind, EffectTarget};
use crate::{
    attributes::{buff_definition, CombatBuff, SelectionInput},
    data::DefinitionSet,
};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{ops::Deref, rc::Rc};

pub const NEVER_USED: f64 = -9_007_199_254_740_991.0;
pub fn number(value: &Value, key: &str) -> f64 {
    value[key].as_f64().unwrap_or(0.0)
}
pub fn text(value: &Value, key: &str) -> String {
    value[key].as_str().unwrap_or("").into()
}
pub fn definition<'a>(
    data: &'a DefinitionSet,
    table: &str,
    hrid: &str,
) -> Result<&'a Value, String> {
    data.definition(table)?
        .get(hrid)
        .ok_or_else(|| format!("Unknown {table} entry: {hrid}"))
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", from = "TriggerInput")]
pub struct Trigger {
    dependency_hrid: String,
    pub(crate) condition_hrid: String,
    comparator_hrid: String,
    pub value: f64,
    #[serde(skip)]
    pub(crate) dependency: TriggerDependency,
    #[serde(skip)]
    pub(crate) condition: TriggerCondition,
    #[serde(skip)]
    pub(crate) comparator: TriggerComparator,
    #[serde(skip)]
    pub(crate) buff_mask: (u64, u32),
    #[serde(skip)]
    pub(crate) guaranteed_infallible: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct TriggerInput {
    dependency_hrid: String,
    condition_hrid: String,
    comparator_hrid: String,
    #[serde(default)]
    value: f64,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) enum TriggerDependency {
    SelfUnit,
    Target,
    Allies,
    Enemies,
    Unknown,
}
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) enum TriggerComparator {
    GreaterEqual,
    LessEqual,
    Active,
    Inactive,
    Unknown,
}
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) enum TriggerCondition {
    Charging,
    Boss,
    CurrentHp,
    CurrentMp,
    MissingHp,
    MissingMp,
    Stun,
    Blind,
    Silence,
    ActiveUnits,
    DeadUnits,
    LowestHp,
    Buff { key: &'static str, prefix: bool },
    Unknown,
}

impl From<TriggerInput> for Trigger {
    fn from(input: TriggerInput) -> Self {
        let dependency = match input.dependency_hrid.rsplit('/').next().unwrap_or("") {
            "self" => TriggerDependency::SelfUnit,
            "targeted_enemy" => TriggerDependency::Target,
            "all_allies" => TriggerDependency::Allies,
            "all_enemies" => TriggerDependency::Enemies,
            _ => TriggerDependency::Unknown,
        };
        let comparator = match input.comparator_hrid.rsplit('/').next().unwrap_or("") {
            "greater_than_equal" => TriggerComparator::GreaterEqual,
            "less_than_equal" => TriggerComparator::LessEqual,
            "is_active" => TriggerComparator::Active,
            "is_inactive" => TriggerComparator::Inactive,
            _ => TriggerComparator::Unknown,
        };
        // Keep unknown identifiers for the original evaluation-time error path.
        // Cooldown/CC/absent-target checks must still be able to skip them.
        let condition = TriggerCondition::parse(&input.condition_hrid);
        let buff_mask = if let TriggerCondition::Buff { key, prefix } = condition {
            crate::buff_index::query(key, prefix)
        } else {
            (0, 0)
        };
        let guaranteed_infallible = dependency != TriggerDependency::Unknown
            && comparator != TriggerComparator::Unknown
            && condition != TriggerCondition::Unknown
            && (!matches!(
                condition,
                TriggerCondition::ActiveUnits
                    | TriggerCondition::DeadUnits
                    | TriggerCondition::LowestHp
            ) || matches!(
                dependency,
                TriggerDependency::Allies | TriggerDependency::Enemies
            ));
        Self {
            buff_mask,
            guaranteed_infallible,
            dependency_hrid: input.dependency_hrid,
            condition_hrid: input.condition_hrid,
            comparator_hrid: input.comparator_hrid,
            value: input.value,
            dependency,
            condition,
            comparator,
        }
    }
}

impl TriggerCondition {
    fn parse(hrid: &str) -> Self {
        match hrid.rsplit('/').next().unwrap_or("") {
            "charging_status" => Self::Charging,
            "boss_status" => Self::Boss,
            "dragon_scale_coffee" => Self::Buff {
                key: "/buff_uniques/dragon_scale_coffee",
                prefix: false,
            },
            "current_hp" => Self::CurrentHp,
            "current_mp" => Self::CurrentMp,
            "missing_hp" => Self::MissingHp,
            "missing_mp" => Self::MissingMp,
            "stun_status" => Self::Stun,
            "blind_status" => Self::Blind,
            "silence_status" => Self::Silence,
            "number_of_active_units" => Self::ActiveUnits,
            "number_of_dead_units" => Self::DeadUnits,
            "lowest_hp_percentage" => Self::LowestHp,
            "berserk" => Self::Buff {
                key: "/buff_uniques/berserk",
                prefix: false,
            },
            "frenzy" => Self::Buff {
                key: "/buff_uniques/frenzy",
                prefix: false,
            },
            "precision" => Self::Buff {
                key: "/buff_uniques/precision",
                prefix: false,
            },
            "vampirism" => Self::Buff {
                key: "/buff_uniques/vampirism",
                prefix: false,
            },
            "attack_coffee" => Self::Buff {
                key: "/buff_uniques/attack_coffee",
                prefix: false,
            },
            "defense_coffee" => Self::Buff {
                key: "/buff_uniques/defense_coffee",
                prefix: false,
            },
            "lucky_coffee" => Self::Buff {
                key: "/buff_uniques/lucky_coffee",
                prefix: false,
            },
            "magic_coffee" => Self::Buff {
                key: "/buff_uniques/magic_coffee",
                prefix: false,
            },
            "melee_coffee" => Self::Buff {
                key: "/buff_uniques/melee_coffee",
                prefix: false,
            },
            "ranged_coffee" => Self::Buff {
                key: "/buff_uniques/ranged_coffee",
                prefix: false,
            },
            "swiftness_coffee" => Self::Buff {
                key: "/buff_uniques/swiftness_coffee",
                prefix: false,
            },
            "wisdom_coffee" => Self::Buff {
                key: "/buff_uniques/wisdom_coffee",
                prefix: false,
            },
            "ice_spear" => Self::Buff {
                key: "/buff_uniques/ice_spear",
                prefix: false,
            },
            "puncture" => Self::Buff {
                key: "/buff_uniques/puncture",
                prefix: false,
            },
            "frost_surge" => Self::Buff {
                key: "/buff_uniques/frost_surge",
                prefix: false,
            },
            "elusiveness" => Self::Buff {
                key: "/buff_uniques/elusiveness",
                prefix: false,
            },
            "channeling_coffee" => Self::Buff {
                key: "/buff_uniques/channeling_coffee",
                prefix: false,
            },
            "fierce_aura" => Self::Buff {
                key: "/buff_uniques/fierce_aura",
                prefix: false,
            },
            "invincible_armor" => Self::Buff {
                key: "/buff_uniques/invincible_armor",
                prefix: false,
            },
            "invincible_fire_resistance" => Self::Buff {
                key: "/buff_uniques/invincible_fire_resistance",
                prefix: false,
            },
            "invincible_nature_resistance" => Self::Buff {
                key: "/buff_uniques/invincible_nature_resistance",
                prefix: false,
            },
            "invincible_water_resistance" => Self::Buff {
                key: "/buff_uniques/invincible_water_resistance",
                prefix: false,
            },
            "provoke" => Self::Buff {
                key: "/buff_uniques/provoke",
                prefix: false,
            },
            "taunt" => Self::Buff {
                key: "/buff_uniques/taunt",
                prefix: false,
            },
            "crippling_slash" => Self::Buff {
                key: "/buff_uniques/crippling_slash",
                prefix: false,
            },
            "mana_spring" => Self::Buff {
                key: "/buff_uniques/mana_spring",
                prefix: false,
            },
            "retribution" => Self::Buff {
                key: "/buff_uniques/retribution",
                prefix: false,
            },
            "fracturing_impact" => Self::Buff {
                key: "/buff_uniques/fracturing_impact",
                prefix: false,
            },
            "maim" => Self::Buff {
                key: "/buff_uniques/maim",
                prefix: false,
            },
            "curse" => Self::Buff {
                key: "/buff_uniques/curse",
                prefix: false,
            },
            "weaken" => Self::Buff {
                key: "/buff_uniques/weaken",
                prefix: false,
            },
            "critical_aura" => Self::Buff {
                key: "/buff_uniques/critical_aura",
                prefix: true,
            },
            "critical_coffee" => Self::Buff {
                key: "/buff_uniques/critical_coffee",
                prefix: true,
            },
            "intelligence_coffee" => Self::Buff {
                key: "/buff_uniques/intelligence_coffee",
                prefix: true,
            },
            "stamina_coffee" => Self::Buff {
                key: "/buff_uniques/stamina_coffee",
                prefix: true,
            },
            "elemental_affinity" => Self::Buff {
                key: "/buff_uniques/elemental_affinity",
                prefix: true,
            },
            "fury" => Self::Buff {
                key: "/buff_uniques/fury",
                prefix: true,
            },
            "guardian_aura" => Self::Buff {
                key: "/buff_uniques/guardian_aura",
                prefix: true,
            },
            "insanity" => Self::Buff {
                key: "/buff_uniques/insanity",
                prefix: true,
            },
            "spike_shell" => Self::Buff {
                key: "/buff_uniques/spike_shell",
                prefix: true,
            },
            "toxic_pollen" => Self::Buff {
                key: "/buff_uniques/toxic_pollen",
                prefix: true,
            },
            "invincible" => Self::Buff {
                key: "/buff_uniques/invincible",
                prefix: true,
            },
            "mystic_aura" => Self::Buff {
                key: "/buff_uniques/mystic_aura",
                prefix: true,
            },
            "pestilent_shot" => Self::Buff {
                key: "/buff_uniques/pestilent_shot",
                prefix: true,
            },
            "smoke_burst" => Self::Buff {
                key: "/buff_uniques/smoke_burst",
                prefix: true,
            },
            "speed_aura" => Self::Buff {
                key: "/buff_uniques/speed_aura",
                prefix: true,
            },
            "toughness" => Self::Buff {
                key: "/buff_uniques/toughness",
                prefix: true,
            },
            "enrage" => Self::Buff {
                key: "/buff_uniques/enrage",
                prefix: true,
            },
            _ => Self::Unknown,
        }
    }
}
fn triggers(selection: Option<&Value>, defaults: &Value) -> Result<Vec<Trigger>, String> {
    let value = selection
        .filter(|value| !value.is_null())
        .unwrap_or(defaults);
    let result: Vec<Trigger> =
        serde_json::from_value(value.clone()).map_err(|_| "Invalid combat triggers")?;
    Ok(result)
}

#[cfg(test)]
mod trigger_tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn compiled_triggers_preserve_wire_shape_defaults_and_late_errors() {
        let input = json!({"dependencyHrid": "/custom/self", "conditionHrid": "/custom/critical_aura",
            "comparatorHrid": "/custom/is_active"});
        let trigger: Trigger = serde_json::from_value(input.clone()).unwrap();
        assert_eq!(trigger.dependency, TriggerDependency::SelfUnit);
        assert_eq!(
            trigger.condition,
            TriggerCondition::Buff {
                key: "/buff_uniques/critical_aura",
                prefix: true
            }
        );
        assert_eq!(trigger.comparator, TriggerComparator::Active);
        assert_eq!(trigger.value, 0.0);
        let mut expected = input;
        expected["value"] = json!(0.0);
        assert_eq!(serde_json::to_value(&trigger).unwrap(), expected);
        expected["condition"] = json!("injected compiled value");
        assert!(serde_json::from_value::<Trigger>(expected).is_err());
        let unknown: Trigger = serde_json::from_value(json!({"dependencyHrid": "future",
            "conditionHrid": "future", "comparatorHrid": "future"}))
        .unwrap();
        assert_eq!(unknown.dependency, TriggerDependency::Unknown);
        assert_eq!(unknown.condition, TriggerCondition::Unknown);
        assert_eq!(unknown.comparator, TriggerComparator::Unknown);
    }

    #[test]
    fn spawned_abilities_keep_their_own_buff_ids_and_cooldowns() {
        let data = DefinitionSet::parse(
            &json!({
                "schemaVersion": 1, "sourceSha256": "test", "definitions": {
                    "actionDetailMap": {}, "combatMonsterDetailMap": {}, "itemDetailMap": {},
                    "abilityDetailMap": {"a": {"defaultCombatTriggers": [], "abilityEffects": [
                        {"buffs": [{"uniqueHrid": "x", "typeHrid": "/buff_types/damage"}]},
                        {"buffs": [{"uniqueHrid": "y", "typeHrid": "/buff_types/accuracy"}]}
                    ]}}
                }
            })
            .to_string(),
            "test",
        )
        .unwrap();
        let template = Ability::new("a", 1.0, None, &data).unwrap();
        let mut first = template.clone();
        let mut second = template.clone();
        let mut ordinal = 2;
        first.assign_buff_identities(1 << 32, &mut ordinal);
        let cast = first.clone();
        first.last_used = 42.0;
        let mut second_ordinal = 0;
        second.assign_buff_identities(2 << 32, &mut second_ordinal);
        let ids = |a: &Ability| {
            a.effects
                .iter()
                .map(|effect| {
                    Some(a.buff_instance_base + effect.buffs.as_ref().unwrap()[0].ordinal)
                })
                .collect::<Vec<_>>()
        };
        assert_eq!(template.buff_instance_base, 0);
        assert!(Rc::ptr_eq(&template.definition, &first.definition));
        assert_eq!(ids(&cast), [Some((1 << 32) | 3), Some((1 << 32) | 4)]);
        assert_eq!(ids(&second), [Some((2 << 32) | 1), Some((2 << 32) | 2)]);
        assert_eq!(ordinal, 4);
        assert_eq!(cast.last_used, NEVER_USED);
        assert_eq!(first.last_used, 42.0);
    }
}

#[derive(Clone)]
pub struct EffectBuff {
    pub ordinal: u64,
    pub buff: CombatBuff,
    pub skill: String,
    pub multiplier: f64,
    pub per_damage: bool,
}
impl EffectBuff {
    fn new(value: &Value, level: f64) -> Result<Self, String> {
        Ok(Self {
            ordinal: 0,
            buff: buff_definition(value, level)?,
            skill: text(value, "multiplierForSkillHrid"),
            multiplier: number(value, "multiplierPerSkillLevel"),
            per_damage: value["isPerDamageDealt"].as_bool().unwrap_or(false),
        })
    }
}
#[derive(Clone)]
pub struct AbilityEffect {
    // Preserve unknown definition identifiers for delayed diagnostics.
    pub raw_ids: [Option<u32>; 3],
    pub target: EffectTarget,
    pub kind: EffectKind,
    pub style: CombatStyle,
    pub style_hrid: String,
    pub damage_type: DamageType,
    pub damage_flat: f64,
    pub damage_ratio: f64,
    pub bonus_accuracy: f64,
    pub dot_ratio: f64,
    pub dot_duration: f64,
    pub armor_damage_ratio: f64,
    pub overall_resistance_damage_ratio: f64,
    pub hp_drain_ratio: f64,
    pub pierce: f64,
    pub stun: f64,
    pub stun_duration: f64,
    pub blind: f64,
    pub blind_duration: f64,
    pub silence: f64,
    pub silence_duration: f64,
    pub spend_hp_ratio: f64,
    pub buffs: Option<Vec<EffectBuff>>,
}
#[derive(Clone)]
pub struct Ability {
    pub buff_instance_base: u64,
    definition: Rc<AbilityDefinition>,
    pub last_used: f64,
}

#[derive(Clone)]
pub struct AbilityDefinition {
    pub hrid: String,
    pub hid: u32,
    pub level: f64,
    pub mana_cost: f64,
    pub cooldown: f64,
    pub cast: f64,
    pub special: bool,
    pub charged: bool,
    pub effects: Vec<AbilityEffect>,
    buff_count: u64,
    pub triggers: Vec<Trigger>,
    pub triggers_infallible: bool,
}

impl Deref for Ability {
    type Target = AbilityDefinition;

    fn deref(&self) -> &Self::Target {
        &self.definition
    }
}

impl Ability {
    pub(crate) fn cooldown_on_start(&self) -> bool {
        matches!(
            self.hrid.as_str(),
            "/abilities/dragonbreath" | "/abilities/meteor_shower"
        )
    }

    fn from_definition(mut definition: AbilityDefinition) -> Self {
        let mut ordinal = 0;
        for effect in &mut definition.effects {
            for buff in effect.buffs.iter_mut().flatten() {
                ordinal += 1;
                buff.ordinal = ordinal;
            }
        }
        definition.buff_count = ordinal;
        Self {
            buff_instance_base: 0,
            definition: Rc::new(definition),
            last_used: NEVER_USED,
        }
    }

    pub(crate) fn assign_buff_identities(&mut self, prefix: u64, ordinal: &mut u64) {
        self.buff_instance_base = prefix | *ordinal;
        *ordinal += self.buff_count;
    }
    pub fn bound_buff(&self, value: &EffectBuff) -> CombatBuff {
        let mut buff = value.buff.clone();
        buff.instance = Some(self.buff_instance_base + value.ordinal);
        buff
    }

    pub fn new(
        hrid: &str,
        level: f64,
        selected: Option<&Value>,
        data: &DefinitionSet,
    ) -> Result<Self, String> {
        let raw = definition(data, "abilityDetailMap", hrid)?;
        let mut effects = Vec::new();
        for effect in raw["abilityEffects"]
            .as_array()
            .ok_or("Invalid ability effects")?
        {
            let scaled = |key: &str| {
                number(effect, key) + (level - 1.0) * number(effect, &format!("{key}LevelBonus"))
            };
            let buffs = effect["buffs"]
                .as_array()
                .map(|values| {
                    values
                        .iter()
                        .map(|value| EffectBuff::new(value, level))
                        .collect::<Result<_, _>>()
                })
                .transpose()?;
            effects.push(AbilityEffect {
                raw_ids: ["targetType", "effectType", "damageType"]
                    .map(|k| Some(data.strings.id(effect[k].as_str().unwrap_or("")))),
                target: EffectTarget::parse(&text(effect, "targetType")),
                kind: EffectKind::parse(&text(effect, "effectType")),
                style: CombatStyle::parse(&text(effect, "combatStyleHrid")),
                style_hrid: text(effect, "combatStyleHrid"),
                damage_type: DamageType::parse(&text(effect, "damageType")),
                damage_flat: scaled("baseDamageFlat"),
                damage_ratio: scaled("baseDamageRatio"),
                bonus_accuracy: scaled("bonusAccuracyRatio"),
                dot_ratio: number(effect, "damageOverTimeRatio"),
                dot_duration: number(effect, "damageOverTimeDuration"),
                armor_damage_ratio: scaled("armorDamageRatio"),
                overall_resistance_damage_ratio: scaled("overallResistanceDamageRatio"),
                hp_drain_ratio: number(effect, "hpDrainRatio"),
                pierce: number(effect, "pierceChance"),
                stun: number(effect, "stunChance"),
                stun_duration: number(effect, "stunDuration"),
                blind: number(effect, "blindChance"),
                blind_duration: number(effect, "blindDuration"),
                silence: number(effect, "silenceChance"),
                silence_duration: number(effect, "silenceDuration"),
                spend_hp_ratio: number(effect, "spendHpRatio"),
                buffs,
            });
        }
        let triggers = triggers(selected, &raw["defaultCombatTriggers"])?;
        Ok(Self::from_definition(AbilityDefinition {
            hrid: hrid.into(),
            hid: data.strings.id(hrid),
            level,
            mana_cost: number(raw, "manaCost"),
            cooldown: number(raw, "cooldownDuration"),
            cast: number(raw, "castDuration"),
            special: raw["isSpecialAbility"].as_bool().unwrap_or(false),
            charged: raw["isCharged"].as_bool().unwrap_or(false),
            effects,
            buff_count: 0,
            triggers_infallible: triggers.iter().all(|t| t.guaranteed_infallible),
            triggers,
        }))
    }
    pub fn selected(value: &SelectionInput, data: &DefinitionSet) -> Result<Self, String> {
        Self::new(&value.hrid, value.level, value.triggers.as_ref(), data)
    }
    // These two effects are defined in the original Ability JS class, not the public map.
    pub fn proc(kind: &str) -> Self {
        let effect = AbilityEffect {
            raw_ids: [None; 3],
            target: if kind == "blaze" {
                EffectTarget::AllEnemies
            } else {
                EffectTarget::LowestHpAlly
            },
            kind: if kind == "blaze" {
                EffectKind::Damage
            } else {
                EffectKind::Heal
            },
            style: CombatStyle::Magic,
            style_hrid: "/combat_styles/magic".into(),
            damage_type: if kind == "blaze" {
                DamageType::Fire
            } else {
                DamageType::Unknown
            },
            damage_flat: if kind == "blaze" { 0.0 } else { 10.0 },
            damage_ratio: if kind == "blaze" { 0.3 } else { 0.15 },
            bonus_accuracy: 0.0,
            dot_ratio: 0.0,
            dot_duration: 0.0,
            armor_damage_ratio: 0.0,
            overall_resistance_damage_ratio: 0.0,
            hp_drain_ratio: 0.0,
            pierce: 0.0,
            stun: 0.0,
            stun_duration: 0.0,
            blind: 0.0,
            blind_duration: 0.0,
            silence: 0.0,
            silence_duration: 0.0,
            spend_hp_ratio: 0.0,
            buffs: None,
        };
        Self::from_definition(AbilityDefinition {
            hrid: kind.into(),
            hid: if kind == "blaze" { 11 } else { 12 },
            level: 1.0,
            mana_cost: 0.0,
            cooldown: 0.0,
            cast: 0.0,
            special: false,
            charged: false,
            effects: vec![effect],
            buff_count: 0,
            triggers: vec![],
            triggers_infallible: true,
        })
    }
}
#[derive(Clone)]
pub struct ConsumableDef {
    pub hrid: String,
    pub hid: u32,
    // Preserve the two independent substring checks, including categories
    // containing both names or neither; classification is fixed at creation.
    pub is_food: bool,
    pub is_drink: bool,
    pub cooldown: f64,
    pub hp: f64,
    pub mp: f64,
    pub recovery: f64,
    pub buffs: Vec<CombatBuff>,
    pub triggers: Vec<Trigger>,
    pub triggers_infallible: bool,
}
#[derive(Clone)]
pub struct Consumable {
    ready_cache: std::cell::Cell<Option<(u64, u64, u64, f64)>>,
    definition: Rc<ConsumableDef>,
    pub last_used: f64,
}
impl Deref for Consumable {
    type Target = ConsumableDef;
    fn deref(&self) -> &Self::Target {
        &self.definition
    }
}
impl Consumable {
    pub(crate) fn ready_at(&self, revision: u64, haste: f64) -> f64 {
        let last = self.last_used.to_bits();
        if let Some((r, l, h, ready)) = self.ready_cache.get() {
            if r == revision && l == last && h == haste.to_bits() {
                return ready;
            }
        }
        let cd = if haste > 0.0 {
            self.cooldown / (1.0 + haste)
        } else {
            self.cooldown
        };
        let ready = self.last_used + cd;
        self.ready_cache
            .set(Some((revision, last, haste.to_bits(), ready)));
        ready
    }
    pub(crate) fn definition(&self) -> Rc<ConsumableDef> {
        self.definition.clone()
    }
    #[cfg(test)]
    pub(crate) fn definition_mut(&mut self) -> &mut ConsumableDef {
        self.ready_cache.set(None);
        Rc::make_mut(&mut self.definition)
    }
    pub(crate) fn from_definition(def: ConsumableDef, last_used: f64) -> Self {
        Self {
            ready_cache: std::cell::Cell::new(None),
            definition: Rc::new(def),
            last_used,
        }
    }
}
impl Consumable {
    pub fn selected(value: &SelectionInput, data: &DefinitionSet) -> Result<Self, String> {
        let item = definition(data, "itemDetailMap", &value.hrid)?;
        let category = item["categoryHrid"].as_str().unwrap_or("");
        let raw = &item["consumableDetail"];
        let buffs = raw["buffs"]
            .as_array()
            .map(|values| {
                values
                    .iter()
                    .map(|value| buff_definition(value, 1.0))
                    .collect::<Result<_, _>>()
            })
            .transpose()?
            .unwrap_or_default();
        let triggers = triggers(value.triggers.as_ref(), &raw["defaultCombatTriggers"])?;
        Ok(Self::from_definition(
            ConsumableDef {
                hrid: value.hrid.clone(),
                hid: data.strings.id(&value.hrid),
                is_food: category.contains("food"),
                is_drink: category.contains("drink"),
                cooldown: number(raw, "cooldownDuration"),
                hp: number(raw, "hitpointRestore"),
                mp: number(raw, "manapointRestore"),
                recovery: number(raw, "recoveryDuration"),
                buffs,
                triggers_infallible: triggers.iter().all(|t| t.guaranteed_infallible),
                triggers,
            },
            NEVER_USED,
        ))
    }
}
