use crate::{
    actions::{
        definition, number, text, Ability, Consumable, Trigger, TriggerCondition, NEVER_USED,
    },
    attributes::{AttributeCase, AttributeStep, AttributeUnit, UnitInput},
    data::DefinitionSet,
    rng::CombatRng,
};
use serde_json::{json, Value};
pub struct Dependency {
    pub number: f64,
    pub active: bool,
    pub object: bool,
}

#[derive(Clone)]
pub struct RuntimeUnit {
    pub case: std::rc::Rc<AttributeCase>,
    pub attributes: AttributeUnit,
    pub hrid: std::rc::Rc<str>,
    pub hid: u32,
    pub player: bool,
    pub test_server: bool,
    pub boss: bool,
    pub task_monster: bool,
    pub charging_until: Option<f64>,
    pub overkill_damage: f64,
    pub fortify_stacks: u32,
    pub fortify_until: f64,
    pub has_consumables: bool,
    pub tier: f64,
    pub enrage_time: f64,
    pub experience_rate: f64,
    pub abilities: Vec<Option<Ability>>,
    pub food: Vec<Option<Consumable>>,
    pub drinks: Vec<Option<Consumable>>,
    pub mana_costs: Vec<(String, f64)>,
    pub stunned: bool,
    pub stun_expire: Option<f64>,
    pub blinded: bool,
    pub blind_expire: Option<f64>,
    pub silenced: bool,
    pub silence_expire: Option<f64>,
    pub out_of_mana: bool,
    pub weakened: bool,
    pub weaken_percentage: f64,
    pub weaken_expire: Option<f64>,
}
impl RuntimeUnit {
    pub fn new(case: AttributeCase, data: &DefinitionSet) -> Result<Self, String> {
        let mut attributes = AttributeUnit::new(case.input.clone(), data)?;
        let (hrid, player, tier, enrage_time, abilities, food, drinks) = match &case.input {
            UnitInput::Player(input) => {
                let abilities = input
                    .abilities
                    .iter()
                    .map(|value| {
                        value
                            .as_ref()
                            .map(|value| Ability::selected(value, data))
                            .transpose()
                    })
                    .collect::<Result<_, _>>()?;
                let selection = |values: &[Option<crate::attributes::SelectionInput>]| {
                    values
                        .iter()
                        .map(|value| {
                            value
                                .as_ref()
                                .map(|value| Consumable::selected(value, data))
                                .transpose()
                        })
                        .collect::<Result<Vec<_>, String>>()
                };
                (
                    input.hrid.clone().into(),
                    true,
                    0.0,
                    0.0,
                    abilities,
                    selection(&input.food)?,
                    selection(&input.drinks)?,
                )
            }
            UnitInput::Monster(input) => {
                let raw = definition(data, "combatMonsterDetailMap", &input.hrid)?;
                let mut abilities = vec![None; 4];
                let scale = if input.room_level <= 0.0 {
                    1.0
                } else {
                    input.room_level / 100.0
                };
                for (index, entry) in raw["abilities"]
                    .as_array()
                    .ok_or("Missing monster abilities")?
                    .iter()
                    .enumerate()
                {
                    if number(entry, "minDifficultyTier") > input.difficulty_tier {
                        continue;
                    }
                    if abilities.len() <= index {
                        abilities.resize(index + 1, None);
                    }
                    abilities[index] = Some(Ability::new(
                        &text(entry, "abilityHrid"),
                        (number(entry, "level") * scale).floor(),
                        None,
                        data,
                    )?);
                }
                attributes.constructor_monster_state();
                (
                    input.hrid.clone().into(),
                    false,
                    input.difficulty_tier,
                    number(raw, "enrageTime"),
                    abilities,
                    vec![None; 3],
                    vec![None; 3],
                )
            }
        };
        Ok(Self {
            case: std::rc::Rc::new(case.clone()),
            attributes,
            hid: 0,
            hrid,
            player,
            test_server: data.test_server(),
            task_monster: match &case.input {
                UnitInput::Monster(input) => {
                    definition(data, "combatMonsterDetailMap", &input.hrid)?["isTaskMonster"]
                        .as_bool()
                        .unwrap_or(false)
                }
                _ => false,
            },
            boss: match &case.input {
                UnitInput::Monster(input) => {
                    definition(data, "combatMonsterDetailMap", &input.hrid)?["isBoss"]
                        .as_bool()
                        .unwrap_or(false)
                }
                _ => false,
            },
            charging_until: None,
            overkill_damage: 0.0,
            fortify_stacks: 0,
            fortify_until: 0.0,
            tier,
            enrage_time,
            experience_rate: 0.0,
            abilities,
            has_consumables: food.iter().chain(&drinks).any(Option::is_some),
            food,
            drinks,
            mana_costs: vec![],
            stunned: false,
            stun_expire: None,
            blinded: false,
            blind_expire: None,
            silenced: false,
            silence_expire: None,
            out_of_mana: false,
            weakened: false,
            weaken_percentage: 0.0,
            weaken_expire: None,
        })
    }
    pub fn step(&mut self, step: &AttributeStep, data: &DefinitionSet) -> Result<(), String> {
        if let AttributeStep::Expire { time } = step {
            self.attributes.expire_runtime(*time, data)
        } else {
            self.attributes.apply(step, &self.case, data)
        }
    }
    pub fn clear_cc(&mut self) {
        self.charging_until = None;
        self.attributes.invalidate_stats();
        self.stunned = false;
        self.stun_expire = None;
        self.blinded = false;
        self.blind_expire = None;
        self.silenced = false;
        self.silence_expire = None;
        self.attributes.details.combat_stats.damage_taken = 0.0;
    }
    pub fn reset(
        &mut self,
        time: f64,
        first: bool,
        data: &DefinitionSet,
        rng: &mut CombatRng,
        fixed_opening_cooldown: bool,
    ) -> Result<(), String> {
        self.clear_cc();
        self.overkill_damage = 0.0;
        self.fortify_stacks = 0;
        self.fortify_until = 0.0;
        if first && self.player {
            self.step(&AttributeStep::Start, data)?;
        }
        self.step(&AttributeStep::Reset { time }, data)?;
        if time == 0.0 || !self.player {
            for item in self.food.iter_mut().chain(&mut self.drinks).flatten() {
                item.last_used = NEVER_USED;
            }
            let haste = self.attributes.details.combat_stats.ability_haste;
            for ability in self.abilities.iter_mut().flatten() {
                if self.player {
                    ability.last_used = NEVER_USED;
                } else {
                    let cd = if haste > 0.0 {
                        ability.cooldown * 100.0 / (100.0 + haste)
                    } else {
                        ability.cooldown
                    };
                    if data.test_server() {
                        let quick = ability.hrid.ends_with("_aura")
                            || [
                                "/abilities/insanity",
                                "/abilities/invincible",
                                "/abilities/promote",
                                "/abilities/revive",
                            ]
                            .contains(&ability.hrid.as_str());
                        let delay = if quick {
                            0.1 + rng.next_f64() * 0.3
                        } else {
                            0.3 + rng.next_f64() * 0.4
                        };
                        ability.last_used = time - cd + (cd * delay).floor();
                        continue;
                    }
                    // Fixed labyrinth openings must not consume a random draw.
                    let random_delay = if fixed_opening_cooldown {
                        0.0
                    } else {
                        (rng.next_f64() * cd * 0.5).floor()
                    };
                    ability.last_used = time - (cd * 0.5).floor() + random_delay;
                }
            }
        }
        Ok(())
    }
    pub fn add_hp(&mut self, amount: f64) -> f64 {
        let details = &mut self.attributes.details;
        if details.current_hitpoints >= details.max_hitpoints {
            return 0.0;
        }
        let next = (details.current_hitpoints + amount).min(details.max_hitpoints);
        let added = next - details.current_hitpoints;
        details.current_hitpoints = next;
        added
    }
    pub fn add_mp(&mut self, amount: f64) -> f64 {
        let details = &mut self.attributes.details;
        if details.current_manapoints >= details.max_manapoints {
            return 0.0;
        }
        let next = (details.current_manapoints + amount).min(details.max_manapoints);
        let added = next - details.current_manapoints;
        details.current_manapoints = next;
        added
    }
    pub fn alive(&self) -> bool {
        self.attributes.details.current_hitpoints > 0.0
    }
    pub fn snapshot(&self) -> Value {
        let ability = |value: &Option<Ability>| {
            value.as_ref().map(
                |value| json!({"hrid":value.hrid,"level":value.level,"lastUsed":value.last_used}),
            )
        };
        let consumable = |value: &Option<Consumable>| {
            value
                .as_ref()
                .map(|value| json!({"hrid":value.hrid,"lastUsed":value.last_used}))
        };
        json!({ "hrid": self.hrid, "isPlayer": self.player, "attributes": self.attributes.snapshot(), "buffs": self.attributes.buffs_snapshot(),
            "isStunned": self.stunned, "stunExpireTime": self.stun_expire, "isBlinded": self.blinded, "blindExpireTime": self.blind_expire,
            "isSilenced": self.silenced, "silenceExpireTime": self.silence_expire, "isOutOfMana": self.out_of_mana,
            "isWeakened": self.weakened, "weakenPercentage": self.weaken_percentage, "weakenExpireTime": self.weaken_expire,
            "experienceRate": self.experience_rate, "abilities": self.abilities.iter().map(ability).collect::<Vec<_>>(),
            "food": self.food.iter().map(consumable).collect::<Vec<_>>(), "drinks": self.drinks.iter().map(consumable).collect::<Vec<_>>(), "abilityManaCosts": self.mana_costs })
    }
    pub(crate) fn assign_buff_identities(&mut self, prefix: usize) {
        let prefix = (prefix as u64 + 1) << 32;
        let mut ordinal = 0u64;
        for ability in self.abilities.iter_mut().flatten() {
            ability.assign_buff_identities(prefix, &mut ordinal);
        }
    }
    pub fn trigger_value(&self, trigger: &Trigger, time: f64) -> Result<Dependency, String> {
        let details = &self.attributes.details;
        let value = match trigger.condition {
            TriggerCondition::Charging => {
                if self.charging_until.is_some_and(|until| until > time) {
                    1.0
                } else {
                    0.0
                }
            }
            TriggerCondition::Boss => {
                if self.boss {
                    1.0
                } else {
                    0.0
                }
            }
            TriggerCondition::CurrentHp => details.current_hitpoints,
            TriggerCondition::CurrentMp => details.current_manapoints,
            TriggerCondition::MissingHp => details.max_hitpoints - details.current_hitpoints,
            TriggerCondition::MissingMp => details.max_manapoints - details.current_manapoints,
            TriggerCondition::Stun => {
                if self.stunned || self.stun_expire == Some(time) {
                    1.0
                } else {
                    0.0
                }
            }
            TriggerCondition::Blind => {
                if self.blinded || self.blind_expire == Some(time) {
                    1.0
                } else {
                    0.0
                }
            }
            TriggerCondition::Silence => {
                if self.silenced || self.silence_expire == Some(time) {
                    1.0
                } else {
                    0.0
                }
            }
            TriggerCondition::Buff { .. } => {
                let active = self.attributes.has_buff_mask(trigger.buff_mask);
                return Ok(Dependency {
                    number: f64::NAN,
                    active,
                    object: active,
                });
            }
            _ => {
                return Err(format!(
                    "Unknown trigger condition: {}",
                    trigger.condition_hrid.rsplit('/').next().unwrap_or("")
                ))
            }
        };
        Ok(Dependency {
            number: value,
            active: value != 0.0 && !value.is_nan(),
            object: false,
        })
    }
}

/// Immutable constructor state. Instances share definitions and input metadata,
/// while reset, HP/MP, cooldowns and buff timestamps remain local to each unit.
pub struct MonsterTemplate {
    case: std::rc::Rc<AttributeCase>,
    attributes: AttributeUnit,
    hrid: std::rc::Rc<str>,
    tier: f64,
    test_server: bool,
    boss: bool,
    task_monster: bool,
    enrage_time: f64,
    abilities: Vec<Option<Ability>>,
}
impl MonsterTemplate {
    pub fn new(case: AttributeCase, data: &DefinitionSet) -> Result<Self, String> {
        let u = RuntimeUnit::new(case, data)?;
        Ok(Self {
            case: u.case,
            attributes: u.attributes,
            hrid: u.hrid,
            tier: u.tier,
            test_server: u.test_server,
            boss: u.boss,
            task_monster: u.task_monster,
            enrage_time: u.enrage_time,
            abilities: u.abilities,
        })
    }
    pub fn spawn(&self) -> RuntimeUnit {
        RuntimeUnit {
            case: self.case.clone(),
            attributes: self.attributes.clone(),
            hrid: self.hrid.clone(),
            hid: 0,
            player: false,
            test_server: self.test_server,
            boss: self.boss,
            task_monster: self.task_monster,
            charging_until: None,
            overkill_damage: 0.0,
            fortify_stacks: 0,
            fortify_until: 0.0,
            has_consumables: false,
            tier: self.tier,
            enrage_time: self.enrage_time,
            experience_rate: 0.0,
            abilities: self.abilities.clone(),
            food: vec![None; 3],
            drinks: vec![None; 3],
            mana_costs: vec![],
            stunned: false,
            stun_expire: None,
            blinded: false,
            blind_expire: None,
            silenced: false,
            silence_expire: None,
            out_of_mana: false,
            weakened: false,
            weaken_percentage: 0.0,
            weaken_expire: None,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn monster_opening_cooldowns_respect_context_haste_and_restarts() {
        for haste in [0.0, 100.0] {
            let data = DefinitionSet::parse(&json!({
                "schemaVersion": 1, "sourceSha256": "test", "definitions": {
                    "actionDetailMap": {}, "itemDetailMap": {},
                    "abilityDetailMap": {"/abilities/test": {
                        "cooldownDuration": 10e9, "abilityEffects": [], "defaultCombatTriggers": []
                    }},
                    "combatMonsterDetailMap": {"/monsters/test": {
                        "abilities": [{"abilityHrid": "/abilities/test", "level": 1, "minDifficultyTier": 0}],
                        "combatDetails": {"combatStats": {
                            "combatStyleHrids": ["/combat_styles/stab"], "abilityHaste": haste
                        }}
                    }}
                }
            }).to_string(), "test").unwrap();
            let case = serde_json::from_value(json!({"input": {
                "kind": "monster", "hrid": "/monsters/test", "roomLevel": 100
            }}))
            .unwrap();
            let mut unit = RuntimeUnit::new(case, &data).unwrap();
            let mut rng = CombatRng::new(123);
            let cd: f64 = 10e9 * 100.0 / (100.0 + haste);
            for time in [0.0, 120e9, 240e9] {
                let calls = rng.calls();
                unit.reset(time, false, &data, &mut rng, true).unwrap();
                assert_eq!(unit.attributes.details.combat_stats.ability_haste, haste);
                let remaining = unit.abilities[0].as_ref().unwrap().last_used + cd - time;
                assert_eq!(remaining, cd / 2.0);
                assert_eq!(rng.calls(), calls);
            }
            let mut remaining_values = vec![];
            for _ in 0..16 {
                let calls = rng.calls();
                unit.reset(120e9, false, &data, &mut rng, false).unwrap();
                let remaining = unit.abilities[0].as_ref().unwrap().last_used + cd - 120e9;
                assert!(remaining >= cd / 2.0 && remaining < cd);
                assert_eq!(rng.calls(), calls + 1);
                remaining_values.push(remaining);
            }
            assert!(remaining_values.windows(2).any(|pair| pair[0] != pair[1]));
        }
    }
}
