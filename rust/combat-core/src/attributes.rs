use crate::{
    data::DefinitionSet,
    stats::{CombatDetails, CombatStats, EQUIPMENT_STATS, MONSTER_ZERO_STATS},
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::rc::Rc;

const LEVELS: [&str; 7] = [
    "stamina",
    "intelligence",
    "attack",
    "melee",
    "defense",
    "ranged",
    "magic",
];
const DEFAULT_SLOTS: [&str; 10] = [
    "head",
    "body",
    "legs",
    "feet",
    "hands",
    "main_hand",
    "two_hand",
    "off_hand",
    "pouch",
    "back",
];

#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct EquipmentInput {
    pub slot: String,
    pub hrid: Option<String>,
    pub enhancement_level: f64,
}

#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SelectionInput {
    pub hrid: String,
    #[serde(default)]
    pub level: f64,
    pub triggers: Option<Value>,
}

#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PlayerInput {
    pub input_version: u32,
    #[serde(default)]
    pub talismans: Value,
    pub hrid: String,
    pub levels: [f64; 7],
    pub equipment: Vec<EquipmentInput>,
    pub house_rooms: Vec<(String, f64)>,
    pub achievements: Value,
    pub shrines: [f64; 5],
    pub guild_buffs: Vec<CombatBuff>,
    pub food: Vec<Option<SelectionInput>>,
    pub drinks: Vec<Option<SelectionInput>>,
    pub abilities: Vec<Option<SelectionInput>>,
    pub debuff_on_level_gap: f64,
}

#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct MonsterInput {
    pub hrid: String,
    #[serde(default)]
    pub difficulty_tier: f64,
    #[serde(default)]
    pub room_level: f64,
}

#[derive(Clone, Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum UnitInput {
    Player(Box<PlayerInput>),
    Monster(MonsterInput),
}

#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CombatBuff {
    #[serde(skip)]
    pub instance: Option<u64>,
    pub unique_hrid: Rc<str>,
    pub type_hrid: Rc<str>,
    pub ratio_boost: f64,
    pub flat_boost: f64,
    #[serde(default)]
    pub duration: f64,
    #[serde(default)]
    pub start_time: Option<f64>,
}

#[derive(Clone, Deserialize)]
#[serde(tag = "op", rename_all = "snake_case", deny_unknown_fields)]
pub enum AttributeStep {
    Update,
    Start,
    Clear,
    Add { buffs: Vec<CombatBuff>, time: f64 },
    Remove { keys: Vec<String> },
    Expire { time: f64 },
    Reset { time: f64 },
    Equip { equipment: EquipmentInput },
    Levels { levels: [f64; 7] },
    Shrines { levels: [f64; 5] },
}

#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AttributeCase {
    pub input: UnitInput,
    #[serde(default)]
    pub zone_hrid: Option<String>,
    #[serde(default)]
    pub extra: Value,
    #[serde(default)]
    pub steps: Vec<AttributeStep>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AttributeSnapshot {
    base_levels: [f64; 7],
    experience: f64,
    combat_details: Value,
    buff_keys: Vec<String>,
}

#[derive(Clone)]
struct BuffEntry {
    key: Rc<str>,
    key_id: u32,
    exact_mask: u64,
    prefix_mask: u32,
    unique_id: u32,
    type_id: u32,
    kind: Option<BuffKind>,
    buff: CombatBuff,
}

impl BuffEntry {
    fn new(key: Rc<str>, buff: CombatBuff, strings: &crate::interner::Interner) -> Self {
        Self {
            exact_mask: crate::buff_index::key_masks(strings.intern(&key), strings).0,
            prefix_mask: crate::buff_index::key_masks(strings.intern(&key), strings).1,
            key_id: strings.intern(&key),
            unique_id: strings.intern(&buff.unique_hrid),
            type_id: strings.intern(&buff.type_hrid),
            key,
            kind: BuffKind::from_hrid(&buff.type_hrid),
            buff,
        }
    }
}

#[derive(Clone)]
struct EquipmentStatsCache {
    definition_hash: String,
    stats: CombatStats,
}

#[derive(Clone)]
struct MonsterStatsCache {
    definition_hash: String,
    stats: CombatStats,
    levels: [f64; 7],
    experience: f64,
}

macro_rules! buff_kinds {
    ($($kind:ident => $name:literal),* $(,)?) => {
        #[derive(Clone, Copy)]
        enum BuffKind { $($kind),* }

        const BUFF_KIND_COUNT: usize = [$($name),*].len();

        impl BuffKind {
            fn from_hrid(hrid: &str) -> Option<Self> {
                match hrid {
                    $(concat!("/buff_types/", $name) => Some(Self::$kind),)*
                    _ => None,
                }
            }
        }
    };
}

buff_kinds! {
    StaminaLevel => "stamina_level", IntelligenceLevel => "intelligence_level",
    AttackLevel => "attack_level", MeleeLevel => "melee_level",
    DefenseLevel => "defense_level", RangedLevel => "ranged_level", MagicLevel => "magic_level",
    MaxHitpoints => "max_hitpoints", MaxManapoints => "max_manapoints",
    Accuracy => "accuracy", Damage => "damage",
    Evasion => "evasion", DamageTaken => "damage_taken",
    PhysicalAmplify => "physical_amplify", WaterAmplify => "water_amplify", NatureAmplify => "nature_amplify",
    FireAmplify => "fire_amplify", HealingAmplify => "healing_amplify", AttackSpeed => "attack_speed",
    Armor => "armor", WaterResistance => "water_resistance", NatureResistance => "nature_resistance",
    FireResistance => "fire_resistance", HpRegen => "hp_regen", MpRegen => "mp_regen",
    LifeSteal => "life_steal", PhysicalThorns => "physical_thorns", ElementalThorns => "elemental_thorns",
    Wisdom => "wisdom", CriticalRate => "critical_rate", CriticalDamage => "critical_damage",
    CastSpeed => "cast_speed", Retaliation => "retaliation", Tenacity => "tenacity",
    CombatDropRate => "combat_drop_rate", RareFind => "rare_find", CombatDropQuantity => "combat_drop_quantity",
    Threat => "threat", DragonbreathResistance => "dragonbreath_resistance",
}

#[derive(Default, Clone, Copy)]
struct BuffBoostGroup {
    first: usize,
    last: usize,
    total: (f64, f64),
}

struct OrderedBoost {
    ratio: f64,
    flat: f64,
    next: usize,
}

struct BuffBoosts {
    groups: [BuffBoostGroup; BUFF_KIND_COUNT],
    // One shared inline buffer; zero is the end of a group's one-based chain.
    entries: smallvec::SmallVec<[OrderedBoost; 32]>,
}

impl BuffBoosts {
    fn new(buffs: &[BuffEntry], shrines: Option<[f64; 5]>) -> Self {
        let mut index = Self {
            groups: [BuffBoostGroup::default(); BUFF_KIND_COUNT],
            entries: smallvec::SmallVec::new(),
        };
        // Preserve JS property order within each type. Keep individual values:
        // levels, evasion and resistances must not use a pre-summed boost.
        for entry in buffs {
            if let Some(kind) = entry.kind {
                index.push(kind, entry.buff.ratio_boost, entry.buff.flat_boost);
            }
        }
        if let Some(levels) = shrines {
            use BuffKind::*;
            // Append shrines after ordinary buffs, in the original sum order.
            for (kind, ratio, flat) in [
                (Damage, levels[0] * 0.003, 0.0),
                (AttackSpeed, levels[1] * 0.004, 0.0),
                (CastSpeed, 0.0, levels[1] * 0.004),
                (MaxHitpoints, levels[2] * 0.01, 0.0),
                (MaxManapoints, levels[2] * 0.01, 0.0),
                (RareFind, 0.0, levels[3] * 0.015),
                (Wisdom, 0.0, levels[4] * 0.005),
            ] {
                if ratio != 0.0 || flat != 0.0 {
                    index.push(kind, ratio, flat);
                }
            }
        }
        index
    }

    fn push(&mut self, kind: BuffKind, ratio: f64, flat: f64) {
        let group = &mut self.groups[kind as usize];
        let index = self.entries.len() + 1;
        if group.last == 0 {
            group.first = index;
        } else {
            self.entries[group.last - 1].next = index;
        }
        self.entries.push(OrderedBoost {
            ratio,
            flat,
            next: 0,
        });
        group.last = index;
        group.total.0 += ratio;
        group.total.1 += flat;
    }

    fn get(&self, kind: BuffKind) -> impl Iterator<Item = (f64, f64)> + '_ {
        let mut next = self.groups[kind as usize].first;
        std::iter::from_fn(move || {
            let entry = self.entries.get(next.checked_sub(1)?)?;
            next = entry.next;
            Some((entry.ratio, entry.flat))
        })
    }

    fn total(&self, kind: BuffKind) -> (f64, f64) {
        self.groups[kind as usize].total
    }
}

#[derive(Clone)]
pub struct AttributeUnit {
    input: Rc<UnitInput>,
    strings: Rc<crate::interner::Interner>,
    equipment: Vec<EquipmentInput>,
    equipment_base: Option<Rc<EquipmentStatsCache>>,
    monster_base: Option<Rc<MonsterStatsCache>>,
    base_levels: [f64; 7],
    pub details: CombatDetails,
    pub(crate) mp_regen_per10_without_mana_spring: f64,
    pub experience: f64,
    buffs: Vec<BuffEntry>,
    // Hidden, weaker skill effects keep their original timers.
    ability_buff_sources: Vec<(usize, CombatBuff)>,
    permanent: Vec<BuffEntry>,
    initialized: bool,
    exact_mask: u64,
    prefix_mask: u32,
    pub(crate) stats_synced: bool,
    synced_definition: String,
    pub(crate) revision: u64,
}

fn number(value: &Value, key: &str) -> f64 {
    value.get(key).and_then(Value::as_f64).unwrap_or(0.0)
}
fn string(value: &Value, key: &str) -> Option<String> {
    value.get(key).and_then(Value::as_str).map(String::from)
}
fn lookup<'a>(data: &'a DefinitionSet, table: &str, key: &str) -> Result<&'a Value, String> {
    data.definition(table)?
        .get(key)
        .ok_or_else(|| format!("Unknown {table} entry: {key}"))
}
impl CombatBuff {
    pub(crate) fn strength(&self) -> f64 {
        self.ratio_boost.abs() + self.flat_boost.abs()
    }
}

fn strongest_ability_buff<'a>(
    sources: &'a [(usize, CombatBuff)],
    key: &str,
    time: f64,
) -> Option<&'a CombatBuff> {
    let mut best: Option<&CombatBuff> = None;
    for (_, buff) in sources {
        if buff.unique_hrid.as_ref() == key
            && buff.start_time.unwrap_or_default() + buff.duration > time
            && best.is_none_or(|old| buff.strength() > old.strength())
        {
            best = Some(buff);
        }
    }
    best
}

pub fn buff_definition(value: &Value, level: f64) -> Result<CombatBuff, String> {
    Ok(CombatBuff {
        instance: None,
        unique_hrid: string(value, "uniqueHrid")
            .ok_or("Missing buff identity")?
            .into(),
        type_hrid: string(value, "typeHrid").ok_or("Missing buff type")?.into(),
        ratio_boost: number(value, "ratioBoost")
            + (level - 1.0) * number(value, "ratioBoostLevelBonus"),
        flat_boost: number(value, "flatBoost")
            + (level - 1.0) * number(value, "flatBoostLevelBonus"),
        duration: number(value, "duration"),
        start_time: None,
    })
}
fn integer_key(key: &str) -> Option<u32> {
    let value: u32 = key.parse().ok()?;
    (value != u32::MAX && value.to_string() == key).then_some(value)
}
// JS enumerates array-index keys first, then string keys in insertion order.
// Refreshes replace entries in place and removal preserves this ordering.
fn insert_buff(buffs: &mut Vec<BuffEntry>, entry: BuffEntry) {
    if let Some(index) = integer_key(&entry.key) {
        let at =
            buffs.partition_point(|existing| integer_key(&existing.key).is_some_and(|n| n < index));
        buffs.insert(at, entry);
    } else {
        buffs.push(entry);
    }
}

impl AttributeUnit {
    fn sync_buff_masks(&mut self) {
        self.exact_mask = 0;
        self.prefix_mask = 0;
        for b in &self.buffs {
            self.exact_mask |= b.exact_mask;
            self.prefix_mask |= b.prefix_mask;
        }
    }
    pub(crate) fn has_buff_mask(&self, (exact, prefix): (u64, u32)) -> bool {
        self.exact_mask & exact != 0 || self.prefix_mask & prefix != 0
    }
    pub(crate) fn invalidate_stats(&mut self) {
        self.stats_synced = false;
        self.revision = self.revision.wrapping_add(1);
    }
    // JS ability buffs are shared objects. Refresh only their timestamp here;
    // cached combat details are recalculated by the same later events as JS.
    pub(crate) fn refresh_shared_buff(&mut self, instance: u64, time: Option<f64>) {
        for entry in &mut self.buffs {
            if entry.buff.instance == Some(instance) {
                entry.buff.start_time = time;
            }
        }
    }
    pub fn constructor_monster_state(&mut self) {
        self.base_levels = [1.0; 7];
        self.experience = 0.0;
        self.details = CombatDetails::default();
        self.initialized = false;
        self.invalidate_stats();
    }
    pub fn buffs_snapshot(&self) -> Vec<Value> {
        self.buffs.iter().map(|entry| json!({ "key": entry.key, "uniqueHrid": entry.buff.unique_hrid,
            "typeHrid": entry.buff.type_hrid, "ratioBoost": entry.buff.ratio_boost, "flatBoost": entry.buff.flat_boost,
            "duration": entry.buff.duration, "startTime": entry.buff.start_time })).collect()
    }
    pub(crate) fn combat_buff(&self, unique: &str) -> Option<&CombatBuff> {
        self.buffs
            .iter()
            .find(|entry| entry.buff.unique_hrid.as_ref() == unique)
            .map(|entry| &entry.buff)
    }

    pub fn has_buff(&self, key: &str, prefix: bool) -> bool {
        let mask = crate::buff_index::query(key, prefix);
        if mask != (0, 0) {
            return self.has_buff_mask(mask);
        }
        self.buffs.iter().any(|entry| {
            if prefix {
                entry.key.starts_with(key)
            } else {
                entry.key_id == self.strings.intern(key)
            }
        })
    }
    pub(crate) fn add_ability_buff(
        &mut self,
        caster: usize,
        mut buff: CombatBuff,
        time: f64,
        data: &DefinitionSet,
    ) -> Result<(), String> {
        buff.start_time = Some(time);
        buff.instance = None;
        let key = buff.unique_hrid.clone();
        if let Some((_, current)) = self
            .ability_buff_sources
            .iter_mut()
            .find(|(id, b)| *id == caster && b.unique_hrid == key)
        {
            *current = buff;
        } else {
            self.ability_buff_sources.push((caster, buff));
        }
        if let Some(best) = strongest_ability_buff(&self.ability_buff_sources, &key, time).cloned()
        {
            let start = best.start_time;
            self.add_buffs(&[best], start, data)?;
        }
        Ok(())
    }
    pub fn add_buffs(
        &mut self,
        buffs: &[CombatBuff],
        time: Option<f64>,
        data: &DefinitionSet,
    ) -> Result<(), String> {
        let mut changed = false;
        for buff in buffs {
            let mut buff = buff.clone();
            buff.start_time = time;
            if let Some(entry) = self
                .buffs
                .iter_mut()
                .find(|entry| entry.key == buff.unique_hrid)
            {
                if entry.type_id != self.strings.intern(&buff.type_hrid) {
                    self.stats_synced = false;
                }
                changed |= entry.buff.ratio_boost != buff.ratio_boost
                    || entry.buff.flat_boost != buff.flat_boost;
                entry.kind = BuffKind::from_hrid(&buff.type_hrid);
                entry.unique_id = self.strings.intern(&buff.unique_hrid);
                entry.type_id = self.strings.intern(&buff.type_hrid);
                entry.buff = buff;
            } else {
                changed = true;
                insert_buff(
                    &mut self.buffs,
                    BuffEntry::new(buff.unique_hrid.clone(), buff, &self.strings),
                );
            }
        }
        self.sync_buff_masks();
        if changed {
            self.update(data)?;
        }
        Ok(())
    }
    pub fn new(input: UnitInput, data: &DefinitionSet) -> Result<Self, String> {
        let mut equipment: Vec<_> = if matches!(input, UnitInput::Player(_)) {
            DEFAULT_SLOTS
                .iter()
                .map(|slot| EquipmentInput {
                    slot: format!("/equipment_types/{slot}"),
                    hrid: None,
                    enhancement_level: 0.0,
                })
                .collect()
        } else {
            Vec::new()
        };
        let base_levels = match &input {
            UnitInput::Player(player) => {
                if player.input_version != 1 {
                    return Err("Unsupported combat input version".into());
                }
                if player
                    .levels
                    .iter()
                    .any(|level| !level.is_finite() || *level < 0.0)
                {
                    return Err("Invalid player levels".into());
                }
                if player.shrines.iter().any(|level| {
                    !level.is_finite() || *level < 0.0 || *level > 20.0 || level.fract() != 0.0
                }) {
                    return Err("Invalid normalized shrine levels".into());
                }
                for entry in &player.equipment {
                    Self::validate_equipment(entry, data)?;
                    Self::set_equipment(&mut equipment, entry.clone());
                }
                for (hrid, level) in &player.house_rooms {
                    lookup(data, "houseRoomDetailMap", hrid)?;
                    if !level.is_finite() || *level <= 0.0 {
                        return Err("Invalid house room level".into());
                    }
                }
                for selection in player.food.iter().chain(&player.drinks).flatten() {
                    if lookup(data, "itemDetailMap", &selection.hrid)?
                        .get("consumableDetail")
                        .is_none()
                    {
                        return Err("Selected item is not a consumable".into());
                    }
                }
                for selection in player.abilities.iter().flatten() {
                    lookup(data, "abilityDetailMap", &selection.hrid)?;
                    if !selection.level.is_finite() || selection.level <= 0.0 {
                        return Err("Invalid ability level".into());
                    }
                }
                player.levels
            }
            UnitInput::Monster(monster) => {
                lookup(data, "combatMonsterDetailMap", &monster.hrid)?;
                [1.0; 7]
            }
        };
        let mut unit = Self {
            input: Rc::new(input),
            strings: Rc::new(crate::interner::Interner::new(data.strings.clone())),
            equipment,
            equipment_base: None,
            monster_base: None,
            base_levels,
            details: CombatDetails::default(),
            mp_regen_per10_without_mana_spring: 0.01,
            experience: 0.0,
            buffs: Vec::new(),
            ability_buff_sources: Vec::new(),
            permanent: Vec::new(),
            initialized: true,
            exact_mask: 0,
            prefix_mask: 0,
            stats_synced: false,
            synced_definition: String::new(),
            revision: 0,
        };
        unit.update(data)?;
        Ok(unit)
    }

    fn validate_equipment(equipment: &EquipmentInput, data: &DefinitionSet) -> Result<(), String> {
        if let Some(hrid) = &equipment.hrid {
            if lookup(data, "itemDetailMap", hrid)?
                .get("equipmentDetail")
                .is_none()
            {
                return Err("Selected item is not equipment".into());
            }
            let table = data
                .definition("enhancementLevelTotalBonusMultiplierTable")?
                .as_array()
                .ok_or("Invalid enhancement table")?;
            if !equipment.enhancement_level.is_finite()
                || equipment.enhancement_level < 0.0
                || equipment.enhancement_level.fract() != 0.0
                || equipment.enhancement_level >= table.len() as f64
            {
                return Err("Invalid enhancement level".into());
            }
        }
        Ok(())
    }
    fn set_equipment(equipment: &mut Vec<EquipmentInput>, input: EquipmentInput) {
        if let Some(index) = equipment.iter().position(|entry| entry.slot == input.slot) {
            equipment[index] = input;
        } else {
            equipment.push(input);
        }
    }
    fn equipment_stat(
        data: &DefinitionSet,
        equipment: &EquipmentInput,
        key: &str,
    ) -> Result<f64, String> {
        let Some(hrid) = &equipment.hrid else {
            return Ok(0.0);
        };
        let definition = &lookup(data, "itemDetailMap", hrid)?["equipmentDetail"];
        let base = number(&definition["combatStats"], key);
        if base == 0.0 {
            return Ok(0.0);
        }
        let multiplier = data.definition("enhancementLevelTotalBonusMultiplierTable")?
            [equipment.enhancement_level as usize]
            .as_f64()
            .ok_or("Invalid enhancement multiplier")?;
        Ok(base + multiplier * number(&definition["combatEnhancementBonuses"], key))
    }

    fn initial_stats(&mut self, data: &DefinitionSet) -> Result<CombatStats, String> {
        if let Some(cache) = &self.equipment_base {
            if cache.definition_hash == data.source_hash() {
                return Ok(cache.stats.shared_copy());
            }
        }
        if let Some(cache) = &self.monster_base {
            if cache.definition_hash == data.source_hash() {
                // Monster identity/tier/room are private and fixed for this unit.
                // Constructor reset and Levels can overwrite these fields; the
                // uncached monster path restores them on every update too.
                self.base_levels = cache.levels;
                self.experience = cache.experience;
                return Ok(cache.stats.shared_copy());
            }
        }
        let mut stats = CombatStats::default();
        match self.input.as_ref() {
            UnitInput::Player(_) => {
                let find = |slot: &str| {
                    self.equipment.iter().find(|entry| {
                        entry.slot == format!("/equipment_types/{slot}") && entry.hrid.is_some()
                    })
                };
                if let Some(weapon) = find("main_hand").or_else(|| find("two_hand")) {
                    let raw = &lookup(data, "itemDetailMap", weapon.hrid.as_ref().unwrap())?
                        ["equipmentDetail"]["combatStats"];
                    std::rc::Rc::make_mut(&mut stats.metadata).combat_style_hrid = raw
                        ["combatStyleHrids"][0]
                        .as_str()
                        .ok_or("Weapon has no combat style")?
                        .into();
                    std::rc::Rc::make_mut(&mut stats.metadata).damage_type =
                        string(raw, "damageType").ok_or("Weapon has no damage type")?;
                    std::rc::Rc::make_mut(&mut stats.metadata).primary_training =
                        string(raw, "primaryTraining");
                    stats.attack_interval = Self::equipment_stat(data, weapon, "attackInterval")?;
                } else {
                    std::rc::Rc::make_mut(&mut stats.metadata).primary_training =
                        Some("/skills/melee".into());
                }
                if let Some(charm) = find("charm") {
                    std::rc::Rc::make_mut(&mut stats.metadata).focus_training = string(
                        &lookup(data, "itemDetailMap", charm.hrid.as_ref().unwrap())?
                            ["equipmentDetail"]["combatStats"],
                        "focusTraining",
                    );
                }
                for key in EQUIPMENT_STATS {
                    let mut value = 0.0;
                    for equipment in &self.equipment {
                        value += Self::equipment_stat(data, equipment, key)?;
                    }
                    stats.set(key, value);
                }
                for (key, slot) in [("foodSlots", "pouch"), ("drinkSlots", "pouch")] {
                    stats.set(
                        key,
                        1.0 + find(slot)
                            .map(|item| Self::equipment_stat(data, item, key))
                            .transpose()?
                            .unwrap_or(0.0),
                    );
                }
                stats.hp_regen_per10 += 0.01;
                stats.mp_regen_per10 += 0.01;
            }
            UnitInput::Monster(monster) => {
                let raw = lookup(data, "combatMonsterDetailMap", &monster.hrid)?;
                let room = if monster.room_level <= 0.0 {
                    100.0
                } else {
                    monster.room_level
                };
                let scale = room / 100.0;
                let tier = monster.difficulty_tier;
                for (index, key) in LEVELS.iter().enumerate() {
                    let multiplier = 1.0
                        + (if *key == "defense" {
                            0.15
                        } else if *key == "stamina" {
                            0.5
                        } else {
                            0.25
                        }) * tier;
                    self.base_levels[index] = multiplier
                        * (number(&raw["combatDetails"], &format!("{key}Level")) + 20.0 * tier)
                        * scale;
                }
                self.experience = (1.0 + 0.6 * tier + 0.15 * tier * (tier - 1.0))
                    * (number(raw, "experience") + 5.0 * tier);
                let combat = &raw["combatDetails"]["combatStats"];
                for key in MONSTER_ZERO_STATS {
                    stats.set(key, number(combat, key));
                }
                for (key, value) in combat.as_object().ok_or("Invalid monster stats")? {
                    if let Some(number) = value.as_f64() {
                        stats.set(key, number);
                    }
                }
                std::rc::Rc::make_mut(&mut stats.metadata).combat_style_hrid = combat
                    ["combatStyleHrids"][0]
                    .as_str()
                    .ok_or("Monster has no combat style")?
                    .into();
                std::rc::Rc::make_mut(&mut stats.metadata).combat_style_hrids =
                    serde_json::from_value(combat["combatStyleHrids"].clone()).ok();
                std::rc::Rc::make_mut(&mut stats.metadata).damage_type =
                    string(combat, "damageType")
                        .unwrap_or_else(|| stats.metadata.damage_type.clone());
                stats.armor *= scale;
                stats.water_resistance *= scale;
                stats.nature_resistance *= scale;
                stats.fire_resistance *= scale;
                if stats.attack_interval == 0.0 {
                    stats.attack_interval = number(&raw["combatDetails"], "attackInterval");
                }
            }
        }
        stats.sync_kinds();
        stats.is_bulwark = self.equipment.iter().any(|e| {
            e.slot == "/equipment_types/two_hand"
                && e.hrid.as_ref().is_some_and(|h| h.contains("bulwark"))
        });
        if matches!(self.input.as_ref(), UnitInput::Player(_)) {
            stats.prepare_training(data);
        }
        // Cache the original equipment sums before levels or buffs are applied.
        // Equipment is private and Equip invalidates it; definition sets are immutable.
        // Preserve the original accumulation order on every cache miss.
        if matches!(self.input.as_ref(), UnitInput::Player(_)) {
            self.equipment_base = Some(Rc::new(EquipmentStatsCache {
                definition_hash: data.source_hash().into(),
                stats: stats.shared_copy(),
            }));
        } else {
            self.monster_base = Some(Rc::new(MonsterStatsCache {
                definition_hash: data.source_hash().into(),
                stats: stats.shared_copy(),
                levels: self.base_levels,
                experience: self.experience,
            }));
        }
        Ok(stats)
    }

    pub fn update(&mut self, data: &DefinitionSet) -> Result<(), String> {
        use BuffKind::*;
        self.stats_synced = false;
        self.sync_buff_masks();
        self.initialized = true;
        let mut stats = self.initial_stats(data)?;
        if let UnitInput::Player(player) = self.input.as_ref() {
            crate::talismans::apply(&player.talismans, data, &mut stats)?;
        }
        // This index lives only for this recalculation, so refresh/removal and
        // shared buff timestamps keep their original update timing.
        let shrines = match self.input.as_ref() {
            UnitInput::Player(player) => Some(player.shrines),
            UnitInput::Monster(_) => None,
        };
        let buffs = BuffBoosts::new(&self.buffs, shrines);
        let mut levels = self.base_levels;
        for (index, kind) in [
            StaminaLevel,
            IntelligenceLevel,
            AttackLevel,
            MeleeLevel,
            DefenseLevel,
            RangedLevel,
            MagicLevel,
        ]
        .iter()
        .enumerate()
        {
            for (ratio, flat) in buffs.get(*kind) {
                levels[index] += self.base_levels[index] * ratio;
                levels[index] += flat;
            }
        }
        let hp = buffs.total(MaxHitpoints);
        let mp = buffs.total(MaxManapoints);
        // All fallible work has finished. Preserve current HP/MP in place,
        // without cloning the old combat stats that are replaced below.
        let details = &mut self.details;
        details.stamina_level = levels[0];
        details.intelligence_level = levels[1];
        details.attack_level = levels[2];
        details.melee_level = levels[3];
        details.defense_level = levels[4];
        details.ranged_level = levels[5];
        details.magic_level = levels[6];
        details.max_hitpoints = ((10.0 * (10.0 + levels[0]) + stats.max_hitpoints + hp.1)
            * (1.0 + stats.max_hitpoints_ratio + hp.0))
            .floor();
        details.max_manapoints = ((10.0 * (10.0 + levels[1]) + stats.max_manapoints + mp.1)
            * (1.0 + stats.max_manapoints_ratio + mp.0))
            .floor();
        let accuracy = buffs.total(Accuracy).0;
        let damage = buffs.total(Damage).0;
        details.dragonbreath_accuracy_rating = 10.0 + levels[2];
        details.dragonbreath_max_damage = 10.0 + levels[2];
        details.dragonbreath_evasion_rating = 10.0 + levels[4];
        let mut ratings = [(0.0, 0.0, 0.0); 5];
        for (index, (base_accuracy, base_damage, base_evasion)) in [
            (stats.stab_accuracy, stats.stab_damage, stats.stab_evasion),
            (
                stats.slash_accuracy,
                stats.slash_damage,
                stats.slash_evasion,
            ),
            (
                stats.smash_accuracy,
                stats.smash_damage,
                stats.smash_evasion,
            ),
            (
                stats.ranged_accuracy,
                stats.ranged_damage,
                stats.ranged_evasion,
            ),
            (
                stats.magic_accuracy,
                stats.magic_damage,
                stats.magic_evasion,
            ),
        ]
        .iter()
        .enumerate()
        {
            let damage_level = if index < 3 {
                levels[3]
            } else {
                levels[index + 2]
            };
            let accuracy = (10.0 + levels[2]) * (1.0 + base_accuracy) * (1.0 + accuracy);
            let damage = (10.0 + damage_level) * (1.0 + base_damage) * (1.0 + damage);
            let base = (10.0 + levels[4]) * (1.0 + base_evasion);
            let mut evasion = base;
            for (ratio, flat) in buffs.get(Evasion) {
                evasion += flat;
                evasion += base * ratio;
            }
            ratings[index] = (accuracy, damage, evasion);
        }
        details.defensive_max_damage =
            (10.0 + levels[4]) * (1.0 + stats.defensive_damage) * (1.0 + damage);
        if stats.is_bulwark {
            ratings[2].1 += details.defensive_max_damage;
        }
        details.stab_accuracy_rating = ratings[0].0;
        details.stab_max_damage = ratings[0].1;
        details.stab_evasion_rating = ratings[0].2;
        details.slash_accuracy_rating = ratings[1].0;
        details.slash_max_damage = ratings[1].1;
        details.slash_evasion_rating = ratings[1].2;
        details.smash_accuracy_rating = ratings[2].0;
        details.smash_max_damage = ratings[2].1;
        details.smash_evasion_rating = ratings[2].2;
        details.ranged_accuracy_rating = ratings[3].0;
        details.ranged_max_damage = ratings[3].1;
        details.ranged_evasion_rating = ratings[3].2;
        details.magic_accuracy_rating = ratings[4].0;
        details.magic_max_damage = ratings[4].1;
        details.magic_evasion_rating = ratings[4].2;
        stats.damage_taken += buffs.total(DamageTaken).1;
        stats.dragonbreath_resistance += buffs.total(DragonbreathResistance).1;
        for (value, kind) in [
            (&mut stats.numeric.physical_amplify, PhysicalAmplify),
            (&mut stats.numeric.water_amplify, WaterAmplify),
            (&mut stats.numeric.nature_amplify, NatureAmplify),
            (&mut stats.numeric.fire_amplify, FireAmplify),
            (&mut stats.numeric.healing_amplify, HealingAmplify),
        ] {
            *value += buffs.total(kind).1;
        }
        stats.attack_interval /= 1.0 + levels[2] / 2000.0;
        stats.attack_interval /= 1.0 + stats.attack_speed;
        let mut attack_speed = 0.0;
        for (ratio, _) in buffs.get(AttackSpeed) {
            attack_speed += ratio;
        }
        stats.attack_interval = (stats.attack_interval / (1.0 + attack_speed)).max(5e8);
        let mut resistances = [0.0; 4];
        for (index, (value, kind)) in [
            (stats.armor, Armor),
            (stats.water_resistance, WaterResistance),
            (stats.nature_resistance, NatureResistance),
            (stats.fire_resistance, FireResistance),
        ]
        .iter()
        .enumerate()
        {
            let base = 0.2 * levels[4] + value;
            resistances[index] = base;
            for (ratio, flat) in buffs.get(*kind) {
                resistances[index] += flat;
                resistances[index] += base * ratio;
            }
        }
        details.total_armor = resistances[0];
        details.total_water_resistance = resistances[1];
        details.total_nature_resistance = resistances[2];
        details.total_fire_resistance = resistances[3];
        let base_mp_regen = stats.numeric.mp_regen_per10;
        for (value, kind) in [
            (&mut stats.numeric.hp_regen_per10, HpRegen),
            (&mut stats.numeric.mp_regen_per10, MpRegen),
        ] {
            let (ratio, flat) = buffs.total(kind);
            *value += *value * ratio;
            *value += flat;
        }
        let mp_regen_without_mana_spring = if let Some(entry) = self.buffs.iter().find(|entry| {
            entry.key.as_ref() == "/buff_uniques/mana_spring"
                && entry.buff.type_hrid.as_ref() == "/buff_types/mp_regen"
        }) {
            let (ratio, flat) = buffs.total(MpRegen);
            base_mp_regen
                + base_mp_regen * (ratio - entry.buff.ratio_boost)
                + (flat - entry.buff.flat_boost)
        } else {
            stats.numeric.mp_regen_per10
        };
        for (value, kind) in [
            (&mut stats.numeric.life_steal, LifeSteal),
            (&mut stats.numeric.physical_thorns, PhysicalThorns),
            (&mut stats.numeric.elemental_thorns, ElementalThorns),
            (&mut stats.numeric.combat_experience, Wisdom),
            (&mut stats.numeric.critical_rate, CriticalRate),
            (&mut stats.numeric.critical_damage, CriticalDamage),
            (&mut stats.numeric.cast_speed, CastSpeed),
            (&mut stats.numeric.retaliation, Retaliation),
            (&mut stats.numeric.tenacity, Tenacity),
        ] {
            *value += buffs.total(kind).1;
        }
        stats.cast_speed += levels[2] / 2000.0;
        for (value, kind) in [
            (&mut stats.numeric.combat_drop_rate, CombatDropRate),
            (&mut stats.numeric.combat_rare_find, RareFind),
            (&mut stats.numeric.combat_drop_quantity, CombatDropQuantity),
        ] {
            let (ratio, flat) = buffs.total(kind);
            *value += (1.0 + *value) * ratio;
            *value += flat;
        }
        let base_threat = 100.0 + stats.threat;
        let (ratio, flat) = buffs.total(Threat);
        stats.threat = base_threat * (1.0 + ratio) + flat;
        details.total_threat = stats.threat;
        details.combat_stats.numeric = stats.numeric;
        if !Rc::ptr_eq(&details.combat_stats.metadata, &stats.metadata) {
            details.combat_stats.metadata = stats.metadata;
        }
        self.mp_regen_per10_without_mana_spring = mp_regen_without_mana_spring;
        if self.synced_definition != data.source_hash() {
            self.synced_definition.clear();
            self.synced_definition.push_str(data.source_hash());
        }
        self.stats_synced = true;
        self.revision = self.revision.wrapping_add(1);
        Ok(())
    }

    fn add_permanent(&mut self, mut buff: CombatBuff) {
        if let Some(entry) = self
            .permanent
            .iter_mut()
            .find(|entry| entry.key == buff.type_hrid)
        {
            entry.buff.flat_boost += buff.flat_boost;
            entry.buff.ratio_boost += buff.ratio_boost;
        } else {
            buff.start_time = None;
            insert_buff(
                &mut self.permanent,
                BuffEntry::new(buff.type_hrid.clone(), buff, &self.strings),
            );
        }
    }
    fn generate_permanent(
        &mut self,
        case: &AttributeCase,
        data: &DefinitionSet,
    ) -> Result<(), String> {
        let UnitInput::Player(player) = self.input.as_ref() else {
            return Ok(());
        };
        let player = player.clone();
        for (hrid, level) in &player.house_rooms {
            let room = lookup(data, "houseRoomDetailMap", hrid)?;
            for key in ["actionBuffs", "globalBuffs"] {
                if let Some(buffs) = room[key].as_array() {
                    for buff in buffs {
                        self.add_permanent(buff_definition(buff, *level)?);
                    }
                }
            }
        }
        for tier in data
            .definition("achievementTierDetailMap")?
            .as_object()
            .ok_or("Invalid achievement tiers")?
            .values()
        {
            let all = data
                .definition("achievementDetailMap")?
                .as_object()
                .ok_or("Invalid achievements")?
                .values()
                .filter(|entry| entry["tierHrid"] == tier["hrid"])
                .all(|entry| {
                    player.achievements[entry["hrid"].as_str().unwrap_or("")]
                        .as_bool()
                        .unwrap_or_else(|| {
                            player.achievements[entry["hrid"].as_str().unwrap_or("")]
                                .as_f64()
                                .is_some_and(|value| value != 0.0)
                        })
                });
            if all {
                self.add_permanent(buff_definition(&tier["buff"], 1.0)?);
            }
        }
        for buff in player.guild_buffs {
            self.add_permanent(buff);
        }
        if let Some(hrid) = &case.zone_hrid {
            if let Some(buffs) = lookup(data, "actionDetailMap", hrid)?["buffs"].as_array() {
                for buff in buffs {
                    self.add_permanent(buff_definition(buff, 1.0)?);
                }
            }
        }
        let extra = &case.extra;
        let mut extra_buff = |unique: &str, kind: &str, ratio: f64, flat: f64| {
            self.add_permanent(CombatBuff {
                instance: None,
                unique_hrid: unique.into(),
                type_hrid: format!("/buff_types/{kind}").into(),
                ratio_boost: ratio,
                flat_boost: flat,
                duration: 0.0,
                start_time: None,
            })
        };
        if extra["mooPass"].as_bool().unwrap_or(false) {
            extra_buff(
                "/buff_uniques/experience_moo_pass_buff",
                "wisdom",
                0.0,
                0.05,
            );
        }
        for (key, unique, kind) in [
            (
                "comExp",
                "/buff_uniques/experience_community_buff",
                "wisdom",
            ),
            (
                "comDrop",
                "/buff_uniques/combat_community_buff",
                "combat_drop_quantity",
            ),
        ] {
            if number(extra, key) > 0.0 {
                extra_buff(unique, kind, 0.0, 0.005 * (number(extra, key) - 1.0) + 0.2);
            }
        }
        if let Some(seals) = extra["personalBuffs"].as_array() {
            for seal in seals {
                match seal.as_str().unwrap_or("") {
                    "/items/seal_of_attack_speed" => extra_buff(
                        "/buff_uniques/personal_attack_speed",
                        "attack_speed",
                        0.15,
                        0.0,
                    ),
                    "/items/seal_of_cast_speed" => {
                        extra_buff("/buff_uniques/personal_cast_speed", "cast_speed", 0.0, 0.15)
                    }
                    "/items/seal_of_combat_drop" => extra_buff(
                        "/buff_uniques/personal_combat_drop",
                        "combat_drop_quantity",
                        0.0,
                        0.15,
                    ),
                    "/items/seal_of_critical_rate" => extra_buff(
                        "/buff_uniques/personal_critical_rate",
                        "critical_rate",
                        0.0,
                        0.1,
                    ),
                    "/items/seal_of_damage" => {
                        extra_buff("/buff_uniques/personal_damage", "damage", 0.08, 0.0)
                    }
                    "/items/seal_of_rare_find" => {
                        extra_buff("/buff_uniques/personal_rare_find", "rare_find", 0.0, 0.6)
                    }
                    "/items/seal_of_wisdom" => {
                        extra_buff("/buff_uniques/personal_wisdom", "wisdom", 0.0, 0.2)
                    }
                    _ => {}
                }
            }
        }
        Ok(())
    }
    pub(crate) fn expire_runtime(&mut self, time: f64, data: &DefinitionSet) -> Result<(), String> {
        self.expire_impl(time, data, true)
    }
    fn expire(&mut self, time: f64, data: &DefinitionSet) -> Result<(), String> {
        self.expire_impl(time, data, false)
    }
    fn expire_impl(
        &mut self,
        time: f64,
        data: &DefinitionSet,
        guarded: bool,
    ) -> Result<(), String> {
        let before = self.buffs.len();
        self.ability_buff_sources
            .retain(|(_, b)| b.start_time.unwrap_or_default() + b.duration > time);
        let mut replaced = false;
        self.buffs.retain_mut(|entry| {
            if !entry
                .buff
                .start_time
                .is_some_and(|start| start + entry.buff.duration <= time)
            {
                return true;
            }
            if let Some(next) = strongest_ability_buff(&self.ability_buff_sources, &entry.key, time)
            {
                entry.buff = next.clone();
                replaced = true;
                return true;
            }
            false
        });
        self.sync_buff_masks();
        if guarded
            && !replaced
            && before == self.buffs.len()
            && self.stats_synced
            && self.synced_definition == data.source_hash()
        {
            return Ok(());
        }
        self.update(data)
    }
    pub fn apply(
        &mut self,
        step: &AttributeStep,
        case: &AttributeCase,
        data: &DefinitionSet,
    ) -> Result<(), String> {
        match step {
            AttributeStep::Update => self.update(data)?,
            AttributeStep::Start => {
                self.generate_permanent(case, data)?;
                self.ability_buff_sources.clear();
                self.buffs = self.permanent.clone();
                self.update(data)?;
                self.details.current_hitpoints = self.details.max_hitpoints;
                self.details.current_manapoints = self.details.max_manapoints;
            }
            AttributeStep::Clear => {
                self.ability_buff_sources.clear();
                self.buffs = self.permanent.clone();
                self.update(data)?;
            }
            AttributeStep::Add { buffs, time } => {
                self.add_buffs(buffs, Some(*time), data)?;
            }
            AttributeStep::Remove { keys } => {
                self.ability_buff_sources
                    .retain(|(_, b)| !keys.iter().any(|key| key == b.unique_hrid.as_ref()));
                let before = self.buffs.len();
                self.buffs
                    .retain(|entry| !keys.iter().any(|k| k == entry.key.as_ref()));
                if before != self.buffs.len() {
                    self.update(data)?;
                }
            }
            AttributeStep::Expire { time } => self.expire(*time, data)?,
            AttributeStep::Reset { time } => {
                if *time == 0.0 || matches!(self.input.as_ref(), UnitInput::Monster(_)) {
                    self.ability_buff_sources.clear();
                    self.buffs = self.permanent.clone();
                    self.update(data)?;
                } else {
                    self.expire(*time, data)?;
                }
                self.details.current_hitpoints = self.details.max_hitpoints;
                self.details.current_manapoints = self.details.max_manapoints;
            }
            AttributeStep::Equip { equipment } => {
                if !matches!(self.input.as_ref(), UnitInput::Player(_)) {
                    return Err("Cannot equip a monster".into());
                }
                Self::validate_equipment(equipment, data)?;
                Self::set_equipment(&mut self.equipment, equipment.clone());
                self.equipment_base = None;
                self.update(data)?;
            }
            AttributeStep::Levels { levels } => {
                if levels
                    .iter()
                    .any(|level| !level.is_finite() || *level < 0.0)
                {
                    return Err("Invalid levels".into());
                }
                self.base_levels = *levels;
                self.update(data)?;
            }
            AttributeStep::Shrines { levels } => {
                if let UnitInput::Player(player) = Rc::make_mut(&mut self.input) {
                    if levels
                        .iter()
                        .any(|level| *level < 0.0 || *level > 20.0 || level.fract() != 0.0)
                    {
                        return Err("Invalid shrine levels".into());
                    }
                    player.shrines = *levels;
                    self.update(data)?;
                } else {
                    return Err("Monster has no shrines".into());
                }
            }
        }
        Ok(())
    }
    pub fn snapshot(&self) -> AttributeSnapshot {
        let mut combat_details = json!(self.details);
        if !self.initialized {
            let stats = combat_details["combatStats"]
                .as_object_mut()
                .expect("serialized stats");
            stats.remove("abilityHaste");
            stats.remove("tenacity");
        }
        AttributeSnapshot {
            base_levels: self.base_levels,
            experience: self.experience,
            combat_details,
            buff_keys: self
                .buffs
                .iter()
                .map(|entry| entry.key.to_string())
                .collect(),
        }
    }
}

pub fn attribute_trace(cases: &[AttributeCase], data: &DefinitionSet) -> Result<Value, String> {
    if cases.len() > 20_000 {
        return Err("Too many attribute cases".into());
    }
    let mut output = Vec::with_capacity(cases.len());
    for case in cases {
        if case.steps.len() > 1000 {
            return Err("Too many attribute steps".into());
        }
        let mut unit = AttributeUnit::new(case.input.clone(), data)?;
        let mut frames = vec![unit.snapshot()];
        for step in &case.steps {
            unit.apply(step, case, data)?;
            frames.push(unit.snapshot());
        }
        output.push(frames);
    }
    Ok(json!(output))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn definitions(hash: &str, armor: f64) -> DefinitionSet {
        DefinitionSet::parse(
            &json!({"schemaVersion": 1, "sourceSha256": hash, "definitions": {
                "actionDetailMap": {}, "abilityDetailMap": {}, "combatMonsterDetailMap": {
                    "/monsters/test": {"experience": 5, "combatDetails": {
                        "staminaLevel": 10, "intelligenceLevel": 10, "attackLevel": 10,
                        "meleeLevel": 10, "defenseLevel": 20, "rangedLevel": 10, "magicLevel": 10,
                        "combatStats": {"armor": armor, "attackInterval": 3000000000.0,
                            "combatStyleHrids": ["/combat_styles/stab"], "damageType": "/damage_types/physical"}
                    }}
                },
                "itemDetailMap": {"/items/test_helmet": {"equipmentDetail": {
                    "combatStats": {"armor": armor}, "combatEnhancementBonuses": {}
                }}}, "enhancementLevelTotalBonusMultiplierTable": [0.0]
            }})
            .to_string(),
            hash,
        )
        .unwrap()
    }

    fn monster(d: &DefinitionSet) -> AttributeUnit {
        AttributeUnit::new(
            UnitInput::Monster(MonsterInput {
                hrid: "/monsters/test".into(),
                difficulty_tier: 0.0,
                room_level: 0.0,
            }),
            d,
        )
        .unwrap()
    }
    fn buff(key: &str, kind: &str, flat: f64, duration: f64) -> CombatBuff {
        CombatBuff {
            instance: None,
            unique_hrid: key.into(),
            type_hrid: kind.into(),
            ratio_boost: 0.0,
            flat_boost: flat,
            duration,
            start_time: None,
        }
    }
    #[test]
    fn aura_falls_back_to_unexpired_caster_and_does_not_extend_their_timer() {
        let d = definitions("first", 10.0);
        let mut unit = monster(&d);
        let key = "/buff_uniques/guardian_aura_armor";
        let base = unit.details.total_armor;
        let aura = |amount| buff(key, "/buff_types/armor", amount, 10.0);
        unit.add_ability_buff(1, aura(10.0), 0.0, &d).unwrap();
        unit.add_ability_buff(2, aura(20.0), 1.0, &d).unwrap();
        unit.add_ability_buff(1, aura(10.0), 2.0, &d).unwrap();
        assert_eq!(unit.details.total_armor, base + 20.0);
        unit.expire_runtime(11.0, &d).unwrap();
        assert_eq!(unit.details.total_armor, base + 10.0);
        unit.expire_runtime(12.0, &d).unwrap();
        assert_eq!(unit.details.total_armor, base);
        assert!(!unit.has_buff(key, false));
    }

    #[test]
    fn expire_guard_matches_full_update_after_type_replace_constructor_and_version_change() {
        let d = definitions("first", 10.0);
        let next = definitions("second", 20.0);
        let mut a = monster(&d);
        let key = "/buff_uniques/fierce_aura_test";
        a.add_buffs(
            &[buff(key, "/buff_types/damage_taken", 0.5, 100.0)],
            Some(0.0),
            &d,
        )
        .unwrap();
        a.add_buffs(&[buff(key, "/buff_types/armor", 0.5, 100.0)], Some(0.0), &d)
            .unwrap();
        assert!(!a.stats_synced);
        for (time, data, constructor) in [
            (1.0, &d, false),
            (2.0, &d, true),
            (3.0, &next, false),
            (101.0, &next, false),
        ] {
            if constructor {
                a.constructor_monster_state();
            }
            let mut reference = a.clone();
            reference.expire(time, data).unwrap();
            a.expire_runtime(time, data).unwrap();
            assert_eq!(
                serde_json::to_string(&a.snapshot()).unwrap(),
                serde_json::to_string(&reference.snapshot()).unwrap()
            );
            assert!(a.stats_synced);
        }
    }
    #[test]
    fn buff_bitmaps_follow_keys_replacements_prefix_counts_and_expiry_visibility() {
        let d = definitions("d", 10.0);
        let mut a = monster(&d);
        assert_eq!(
            (
                crate::buff_index::EXACT.len(),
                crate::buff_index::PREFIX.len()
            ),
            (32, 17)
        );
        let prefix = "/buff_uniques/fierce_aura";
        a.add_permanent(buff(
            "/buff_uniques/fierce_aura_permanent",
            "/buff_types/damage",
            0.1,
            0.0,
        ));
        a.buffs = a.permanent.clone();
        a.update(&d).unwrap();
        assert!(!a.has_buff(prefix, true));
        let first = format!("{prefix}_a");
        let second = format!("{prefix}_b");
        a.add_buffs(
            &[
                buff(&first, "/buff_types/damage", 0.1, 10.0),
                buff(&second, "/buff_types/damage", 0.1, 20.0),
            ],
            Some(0.0),
            &d,
        )
        .unwrap();
        assert!(a.has_buff(prefix, true));
        a.buffs.retain(|b| b.key.as_ref() != first);
        a.update(&d).unwrap();
        assert!(a.has_buff(prefix, true));
        a.add_buffs(
            &[buff(&second, "/buff_types/armor", 0.1, 20.0)],
            Some(0.0),
            &d,
        )
        .unwrap();
        assert!(a.has_buff(prefix, true));
        a.expire_runtime(20.0, &d).unwrap();
        assert!(!a.has_buff(prefix, true));
    }
    #[test]
    fn buff_index_preserves_property_order_shrines_and_live_values() {
        let entry = |key: &str, ratio: f64, flat: f64| {
            BuffEntry::new(
                key.into(),
                serde_json::from_value(json!({"uniqueHrid": key, "typeHrid": "/buff_types/damage",
                "ratioBoost": ratio, "flatBoost": flat}))
                .unwrap(),
                &crate::interner::Interner::default(),
            )
        };
        // Numeric JS property keys sort ahead of string keys and numerically.
        let mut buffs = vec![];
        insert_buff(&mut buffs, entry("10", -1e16, -1e16));
        insert_buff(&mut buffs, entry("2", 1e16, 1e16));
        let index = BuffBoosts::new(&buffs, Some([5.0, 0.0, 0.0, 0.0, 0.0]));
        assert_eq!(
            index.get(BuffKind::Damage).collect::<Vec<_>>(),
            vec![(1e16, 1e16), (-1e16, -1e16), (0.015, 0.0)]
        );
        assert_eq!(index.total(BuffKind::Damage), (0.015, 0.0));
        // Sequential formulas must still receive individual values. Summing
        // flat boosts first would change this result from zero to one.
        let mut level = 1.0;
        for (_, flat) in index.get(BuffKind::Damage) {
            level += flat;
        }
        assert_eq!(level, 0.0);
        assert_eq!(index.total(BuffKind::Evasion), (0.0, 0.0));
        assert_eq!(index.get(BuffKind::Evasion).count(), 0);
        buffs[0].buff.ratio_boost = 0.5;
        buffs[1].buff.ratio_boost = 0.25;
        let next = BuffBoosts::new(&buffs, None);
        assert_eq!(next.total(BuffKind::Damage).0, 0.75);
        assert!(BuffKind::from_hrid("/buff_types/unknown_future_type").is_none());
        for key in ["tail", "01", "4294967295", "0", "4294967294"] {
            insert_buff(&mut buffs, entry(key, 0.0, 0.0));
        }
        assert_eq!(
            buffs.iter().map(|b| b.key.as_ref()).collect::<Vec<_>>(),
            ["0", "2", "10", "4294967294", "tail", "01", "4294967295"]
        );
    }

    #[test]
    fn ordered_boosts_survive_interleaved_groups_and_inline_buffer_spill() {
        let mut boosts = BuffBoosts::new(&[], None);
        for n in 0..72 {
            let kind = if n % 3 == 0 {
                BuffKind::Evasion
            } else {
                BuffKind::Armor
            };
            boosts.push(kind, f64::from(n), -f64::from(n));
        }
        for (kind, evasion) in [(BuffKind::Evasion, true), (BuffKind::Armor, false)] {
            let expected: Vec<_> = (0..72)
                .filter(|n| (n % 3 == 0) == evasion)
                .map(|n| (f64::from(n), -f64::from(n)))
                .collect();
            assert_eq!(boosts.get(kind).collect::<Vec<_>>(), expected);
        }
        assert_eq!(boosts.get(BuffKind::Damage).count(), 0);
    }

    #[test]
    fn monster_cache_restores_levels_and_tracks_definitions_without_retaining_buffs() {
        let case: AttributeCase = serde_json::from_value(json!({"input": {
            "kind": "monster", "hrid": "/monsters/test", "difficultyTier": 2, "roomLevel": 150
        }}))
        .unwrap();
        let old = definitions("old", 7.0);
        let new = definitions("new", 19.0);
        let mut unit = AttributeUnit::new(case.input.clone(), &old).unwrap();
        let original = serde_json::to_value(unit.snapshot()).unwrap();
        unit.constructor_monster_state();
        assert_eq!(unit.base_levels, [1.0; 7]);
        assert_eq!(unit.experience, 0.0);
        unit.update(&old).unwrap();
        assert_eq!(serde_json::to_value(unit.snapshot()).unwrap(), original);
        unit.apply(&AttributeStep::Levels { levels: [999.0; 7] }, &case, &old)
            .unwrap();
        assert_eq!(serde_json::to_value(unit.snapshot()).unwrap(), original);
        let buff: CombatBuff = serde_json::from_value(
            json!({"uniqueHrid": "armor", "typeHrid": "/buff_types/armor",
            "ratioBoost": 0.2, "flatBoost": 3, "duration": 10}),
        )
        .unwrap();
        unit.details.current_hitpoints = 123.0;
        unit.add_buffs(&[buff], Some(0.0), &old).unwrap();
        let base = original["combatDetails"]["totalArmor"].as_f64().unwrap();
        assert_eq!(unit.details.total_armor, (base + 3.0) + base * 0.2);
        assert_eq!(unit.details.current_hitpoints, 123.0);
        unit.expire(10.0, &old).unwrap();
        assert_eq!(unit.details.total_armor, base);
        unit.update(&new).unwrap();
        let fresh = AttributeUnit::new(case.input.clone(), &new).unwrap();
        assert_eq!(unit.details.total_armor, fresh.details.total_armor);
        assert_ne!(unit.details.total_armor, base);
        unit.update(&old).unwrap();
        assert_eq!(unit.details.total_armor, base);
    }

    #[test]
    fn equipment_follows_definition_version_and_rejected_edits_preserve_state() {
        let case: AttributeCase = serde_json::from_value(json!({"input": {
            "kind": "player", "inputVersion": 1, "hrid": "player1",
            "levels": [1, 1, 1, 1, 1, 1, 1], "equipment": [{
                "slot": "/equipment_types/head", "hrid": "/items/test_helmet", "enhancementLevel": 0
            }], "houseRooms": [], "achievements": {}, "shrines": [0, 0, 0, 0, 0],
            "guildBuffs": [], "food": [], "drinks": [], "abilities": [], "debuffOnLevelGap": 0
        }}))
        .unwrap();
        let old = definitions("old", 7.0);
        let new = definitions("new", 19.0);
        let mut unit = AttributeUnit::new(case.input.clone(), &old).unwrap();
        assert_eq!(unit.details.total_armor, 7.2);
        unit.update(&new).unwrap();
        assert_eq!(unit.details.total_armor, 19.2);
        let before = serde_json::to_value(unit.snapshot()).unwrap();
        for (hrid, enhancement_level) in [("/items/missing", 0.0), ("/items/test_helmet", 1.0)] {
            let edit = AttributeStep::Equip {
                equipment: EquipmentInput {
                    slot: "/equipment_types/head".into(),
                    hrid: Some(hrid.into()),
                    enhancement_level,
                },
            };
            assert!(unit.apply(&edit, &case, &new).is_err());
            unit.update(&new).unwrap();
            assert_eq!(serde_json::to_value(unit.snapshot()).unwrap(), before);
        }
        unit.update(&old).unwrap();
        assert_eq!(unit.details.total_armor, 7.2);
    }
}
