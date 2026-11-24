use crate::{
    actions::number,
    attributes::UnitInput,
    data::DefinitionSet,
    identity::{UnitArena, UnitId},
    runtime_unit::RuntimeUnit,
    zone::{LabyrinthInput, ZoneInput},
};
use indexmap::{IndexMap, IndexSet};
use serde_json::{json, Value};

#[derive(Clone, Copy)]
pub(crate) enum Hit {
    Damage(f64),
    Miss,
}

#[derive(Clone, Copy)]
pub(crate) enum ResultOp<'a> {
    Attack {
        source: UnitId,
        target: UnitId,
        ability: &'a str,
        hit: Hit,
    },
    Death(UnitId),
    Consume(UnitId, &'a str),
    Hp(UnitId, &'a str, f64),
    Mp(UnitId, &'a str, f64),
    HpSpent(UnitId, &'a str, f64),
    Oom(UnitId, bool),
    Experience(UnitId, f64),
    Encounter,
}

impl ResultOp<'_> {
    // Keep the wire representation at the trace boundary only. The ordinary
    // simulation path borrows labels and passes existing generational handles.
    pub(crate) fn trace_json(self, time: f64) -> Value {
        match self {
            Self::Attack {
                source,
                target,
                ability,
                hit,
            } => {
                let hit = match hit {
                    Hit::Damage(amount) => json!(amount),
                    Hit::Miss => json!("miss"),
                };
                json!(["attack", source, target, ability, hit])
            }
            Self::Death(id) => json!(["death", id]),
            Self::Consume(id, item) => json!(["consume", id, item]),
            Self::Hp(id, label, amount) => json!(["hp", id, label, amount]),
            Self::Mp(id, label, amount) => json!(["mp", id, label, amount]),
            Self::HpSpent(id, label, amount) => json!(["hpSpent", id, label, amount]),
            Self::Oom(id, out) => json!(["oom", id, out, time]),
            Self::Experience(id, amount) => json!(["experience", id, amount]),
            Self::Encounter => json!(["encounter"]),
        }
    }
}

fn finite_amount(amount: f64) -> f64 {
    // JSON used to convert NaN/infinity to null, then as_f64().unwrap() failed
    // when that amount was read. Preserve rejection at the same use sites.
    assert!(amount.is_finite(), "Non-finite result amount");
    amount
}

#[derive(Clone, Copy, Eq, PartialEq, Hash)]
enum DamageKey {
    Miss,
    Damage(u64),
}

type HitHistogram = IndexMap<DamageKey, f64, rustc_hash::FxBuildHasher>;

#[derive(Default)]
struct AttackCounts {
    labels: IndexSet<String, rustc_hash::FxBuildHasher>,
    counts: IndexMap<(usize, usize, usize), HitHistogram, rustc_hash::FxBuildHasher>,
}

impl AttackCounts {
    fn label(&mut self, name: &str) -> usize {
        self.labels
            .get_index_of(name)
            .unwrap_or_else(|| self.labels.insert_full(name.to_owned()).0)
    }

    fn record(&mut self, source: &str, target: &str, ability: &str, hit: Hit) {
        let key = (self.label(source), self.label(target), self.label(ability));
        let damage = match hit {
            Hit::Miss => DamageKey::Miss,
            Hit::Damage(value) => DamageKey::Damage(finite_amount(value).to_bits()),
        };
        *self
            .counts
            .entry(key)
            .or_default()
            .entry(damage)
            .or_default() += 1.0;
    }

    fn to_json(&self) -> Value {
        let mut value = json!({});
        for (&(source, target, ability), hits) in &self.counts {
            let mut histogram = serde_json::Map::with_capacity(hits.len());
            for (&hit, &count) in hits {
                let key = match hit {
                    DamageKey::Miss => "miss".to_owned(),
                    DamageKey::Damage(bits) => f64::from_bits(bits).to_string(),
                };
                histogram.insert(key, json!(count));
            }
            value[&self.labels[source]][&self.labels[target]][&self.labels[ability]] =
                Value::Object(histogram);
        }
        value
    }
}

type NamedTotals<T> = IndexMap<String, T, rustc_hash::FxBuildHasher>;

fn named_total<'a, T: Default>(map: &'a mut NamedTotals<T>, name: &str) -> &'a mut T {
    let index = map
        .get_index_of(name)
        .unwrap_or_else(|| map.insert_full(name.to_owned(), T::default()).0);
    map.get_index_mut(index).unwrap().1
}

#[derive(Default)]
struct ResourceTotals(NamedTotals<NamedTotals<f64>>);

impl ResourceTotals {
    fn add(&mut self, unit: &str, label: &str, amount: f64) {
        let total = named_total(named_total(&mut self.0, unit), label);
        // An overflow was a JSON null; its next increment starts from zero.
        *total = if total.is_finite() { *total } else { 0.0 } + amount;
    }

    fn to_json(&self) -> Value {
        Value::Object(
            self.0
                .iter()
                .map(|(unit, labels)| {
                    let totals = labels
                        .iter()
                        .map(|(label, n)| (label.clone(), json!(n)))
                        .collect();
                    (unit.clone(), Value::Object(totals))
                })
                .collect(),
        )
    }
}

pub struct SimResult {
    hp: ResourceTotals,
    mp: ResourceTotals,
    hp_spent: ResourceTotals,
    consumables: ResourceTotals,
    attacks: AttackCounts,
    last_oom: IndexMap<String, bool, rustc_hash::FxBuildHasher>,
    pub value: Value,
}
fn increment(root: &mut Value, keys: &[&str], amount: f64) {
    // Value's mutable string indexing allocates an owned key even on a hit.
    // Borrow existing entries; allocate keys only when first inserting them.
    if let Some(entry) = root.get_mut(keys[0]) {
        increment_entry(entry, &keys[1..], amount);
    } else {
        let mut entry = Value::Null;
        increment_entry(&mut entry, &keys[1..], amount);
        root[keys[0]] = entry;
    }
}
fn increment_entry(entry: &mut Value, keys: &[&str], amount: f64) {
    if keys.is_empty() {
        let previous = entry.as_f64().unwrap_or(0.0);
        *entry = json!(previous + amount);
    } else {
        if !entry.is_object() {
            *entry = json!({});
        }
        increment(entry, keys, amount);
    }
}
impl SimResult {
    pub fn new(zone: Option<&ZoneInput>, lab: Option<&LabyrinthInput>, players: usize) -> Self {
        let mut value = json!({"deaths":{},"experienceGained":{},"encounters":0,"attacks":{},"consumablesUsed":{},"hitpointsGained":{},"manapointsGained":{},"debuffOnLevelGap":{},"dropRateMultiplier":{},"rareFindMultiplier":{},"combatDropQuantity":{},"playerRanOutOfMana":{"player1":false,"player2":false,"player3":false,"player4":false,"player5":false},"playerRanOutOfManaTime":{},"manaUsed":{},"timeSpentAlive":[],"bossSpawns":[],"hitpointsSpent":{},"isDungeon":false,"isLabyrinth":lab.is_some(),"dungeonsCompleted":0,"dungeonsFailed":0,"maxWaveReached":0,"numberOfPlayers":players,"maxEnrageStack":0,"minDungenonTime":0,"maxDungenonTime":0,"lastDungeonFinishTime":0,"lastEncounterFinishTime":0,"labyAttemptCount":0,"wipeEvents":[],"timeSeriesData":{"timestamps":[],"players":{}}});
        if let Some(zone) = zone {
            value["zoneName"] = json!(zone.hrid);
            value["difficultyTier"] = json!(zone.difficulty_tier);
        }
        if let Some(lab) = lab {
            value["labyrinthName"] = json!(lab.hrid);
            value["roomLevel"] = json!(lab.room_level);
        }
        Self {
            value,
            attacks: AttackCounts::default(),
            last_oom: IndexMap::default(),
            hp: ResourceTotals::default(),
            mp: ResourceTotals::default(),
            hp_spent: ResourceTotals::default(),
            consumables: ResourceTotals::default(),
        }
    }
    fn write_resources(&self, value: &mut Value) {
        value["hitpointsGained"] = self.hp.to_json();
        value["manapointsGained"] = self.mp.to_json();
        value["hitpointsSpent"] = self.hp_spent.to_json();
        value["consumablesUsed"] = self.consumables.to_json();
    }

    pub(crate) fn snapshot(&self) -> Value {
        let mut value = self.value.clone();
        self.write_resources(&mut value);
        value["attacks"] = self.attacks.to_json();
        value
    }

    pub(crate) fn take_value(&mut self) -> Value {
        let mut value = std::mem::take(&mut self.value);
        self.write_resources(&mut value);
        value["attacks"] = std::mem::take(&mut self.attacks).to_json();
        value
    }

    pub fn alive(&mut self, name: &str, alive: bool, time: f64) {
        let entries = self.value["timeSpentAlive"].as_array_mut().unwrap();
        if let Some(entry) = entries.iter_mut().find(|entry| entry["name"] == name) {
            entry["alive"] = json!(alive);
            if alive {
                entry["spawnedAt"] = json!(time);
            } else {
                entry["timeSpentAlive"] =
                    json!(number(entry, "timeSpentAlive") + (time - number(entry, "spawnedAt")));
                entry["count"] = json!(number(entry, "count") + 1.0);
            }
        } else if alive {
            entries.push(
                json!({"name":name,"timeSpentAlive":0,"spawnedAt":time,"alive":true,"count":0}),
            );
        }
    }
    pub(crate) fn apply(
        &mut self,
        op: ResultOp<'_>,
        units: &UnitArena<RuntimeUnit>,
        time: f64,
        data: &DefinitionSet,
    ) {
        if matches!(op, ResultOp::Encounter) {
            self.value["encounters"] = json!(number(&self.value, "encounters") + 1.0);
            self.value["lastEncounterFinishTime"] = json!(time);
            return;
        }
        let source = match op {
            ResultOp::Attack { source, .. } => source,
            ResultOp::Death(id)
            | ResultOp::Consume(id, _)
            | ResultOp::Hp(id, _, _)
            | ResultOp::Mp(id, _, _)
            | ResultOp::HpSpent(id, _, _)
            | ResultOp::Oom(id, _)
            | ResultOp::Experience(id, _) => id,
            ResultOp::Encounter => unreachable!(),
        };
        let Some(unit) = units.get(source) else {
            return;
        };
        let name = unit.hrid.as_str();
        match op {
            ResultOp::Attack {
                target,
                ability,
                hit,
                ..
            } => {
                let target = units.get(target).unwrap();
                self.attacks.record(name, &target.hrid, ability, hit);
            }
            ResultOp::Death(_) => {
                increment(&mut self.value, &["deaths", name], 1.0);
                if !unit.player {
                    self.alive(name, false, time);
                }
            }
            ResultOp::Consume(_, item) => self.consumables.add(name, item, 1.0),
            ResultOp::Hp(_, label, amount) => self.hp.add(name, label, finite_amount(amount)),
            ResultOp::Mp(_, label, amount) => self.mp.add(name, label, finite_amount(amount)),
            ResultOp::HpSpent(_, label, amount) => {
                self.hp_spent.add(name, label, finite_amount(amount))
            }
            ResultOp::Oom(_, out) => {
                // A repeated observation leaves both timestamps and totals unchanged.
                // Key by HRID as the public statistics do, including duplicate names.
                if let Some(previous) = self.last_oom.get_mut(name) {
                    if *previous == out {
                        return;
                    }
                    *previous = out;
                } else {
                    self.last_oom.insert(name.to_owned(), out);
                }
                if out {
                    self.value["playerRanOutOfMana"][name] = json!(true);
                }
                let times = self.value.get_mut("playerRanOutOfManaTime").unwrap();
                if !times[name].is_object() {
                    times[name] = json!({"isOutOfMana":false,"startTimeForOutOfMana":0,"totalTimeForOutOfMana":0});
                }
                let entry = times.get_mut(name).unwrap();
                let previous = entry["isOutOfMana"].as_bool().unwrap();
                if out && !previous {
                    entry["isOutOfMana"] = json!(true);
                    entry["startTimeForOutOfMana"] = json!(time);
                }
                if !out && previous {
                    entry["isOutOfMana"] = json!(false);
                    entry["totalTimeForOutOfMana"] = json!(
                        number(entry, "totalTimeForOutOfMana")
                            + (time - number(entry, "startTimeForOutOfMana"))
                    );
                }
            }
            ResultOp::Experience(_, amount) => {
                let UnitInput::Player(input) = &unit.case.input else {
                    return;
                };
                let stats = &unit.attributes.details.combat_stats;
                let skills = [
                    "stamina",
                    "intelligence",
                    "attack",
                    "melee",
                    "defense",
                    "ranged",
                    "magic",
                ];
                let experience = self.value.get_mut("experienceGained").unwrap();
                if !experience[name].is_object() {
                    experience[name] = json!({"stamina":0,"intelligence":0,"attack":0,"melee":0,"defense":0,"ranged":0,"magic":0});
                }
                let experience = experience.get_mut(name).unwrap();
                let mut rates = [0.0; 7];
                for (index, skill) in skills.iter().enumerate() {
                    if stats
                        .primary_training
                        .as_deref()
                        .unwrap_or("")
                        .rsplit('/')
                        .next()
                        == Some(*skill)
                    {
                        rates[index] = 0.3;
                    }
                }
                let style = &data.definition("combatStyleDetailMap").unwrap()
                    [&stats.combat_style_hrid]["skillExpMap"];
                let map = style.as_object().unwrap();
                let focus = stats.focus_training.as_deref().unwrap_or("");
                if !focus.is_empty()
                    && map
                        .get(focus)
                        // skillExpMap uses booleans; JS tests the entry's truthiness.
                        .is_some_and(|v| {
                            v.as_bool().unwrap_or(false) || v.as_f64().unwrap_or(0.0) != 0.0
                        })
                {
                    for (index, skill) in skills.iter().enumerate() {
                        if focus.rsplit('/').next() == Some(*skill) {
                            rates[index] += 0.7;
                        }
                    }
                } else {
                    for key in map.keys() {
                        for (index, skill) in skills.iter().enumerate() {
                            if key.rsplit('/').next() == Some(*skill) {
                                rates[index] += 0.7 / map.len() as f64;
                            }
                        }
                    }
                }
                let bonuses = [
                    stats.stamina_experience,
                    stats.intelligence_experience,
                    stats.attack_experience,
                    stats.melee_experience,
                    stats.defense_experience,
                    stats.ranged_experience,
                    stats.magic_experience,
                ];
                for (index, skill) in skills.iter().enumerate() {
                    if rates[index] > 0.0 {
                        let gain = finite_amount(amount)
                            * (1.0 + stats.combat_experience)
                            * (rates[index] * (1.0 + bonuses[index]))
                            * (1.0 + input.debuff_on_level_gap);
                        increment(experience, &[skill], gain);
                    }
                }
            }
            ResultOp::Encounter => unreachable!(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn attack_histograms_preserve_json_keys_counts_and_order() {
        let mut counts = AttackCounts::default();
        let mut legacy = json!({});
        for (source, target, ability, hit) in [
            ("player1", "pawn", "slash", Hit::Damage(0.0)),
            ("player2", "pawn", "stab", Hit::Miss),
            ("player1", "rook", "slash", Hit::Damage(1.5)),
            ("player1", "pawn", "stab", Hit::Damage(-0.0)),
            ("player1", "pawn", "slash", Hit::Damage(-0.0)),
            ("player1", "pawn", "slash", Hit::Miss),
            ("player1", "pawn", "slash", Hit::Damage(0.0)),
        ] {
            let damage = match hit {
                Hit::Miss => "miss".to_owned(),
                Hit::Damage(n) => n.to_string(),
            };
            increment(&mut legacy, &[source, target, ability, &damage], 1.0);
            counts.record(source, target, ability, hit);
            assert_eq!(counts.to_json().to_string(), legacy.to_string());
        }
    }

    #[test]
    fn resource_totals_match_json_at_each_update_including_overflow() {
        let mut typed = ResourceTotals::default();
        let mut reference = json!({});
        for (unit, label, amount) in [
            ("p2", "regen", -0.0),
            ("p1", "cast", 0.25),
            ("p2", "cast", 5.0),
            ("p1", "regen", f64::MAX),
            ("p1", "regen", f64::MAX),
            ("p1", "regen", 1.5),
            ("p2", "regen", 1e16),
            ("p2", "regen", 1.0),
            ("p2", "regen", -1e16),
        ] {
            typed.add(unit, label, amount);
            increment(&mut reference, &[unit, label], amount);
            assert_eq!(typed.to_json().to_string(), reference.to_string());
        }
    }

    #[test]
    fn typed_traces_preserve_serial_ids_after_slot_reuse_and_wire_shapes() {
        let mut units = UnitArena::default();
        let retired = units.spawn(());
        let target = units.spawn(());
        units.retain_reachable(std::iter::once(target));
        let source = units.spawn(());
        assert!(units.get(retired).is_none());
        assert_eq!(source.index(), 2);
        let cases = [
            (
                ResultOp::Attack {
                    source,
                    target,
                    ability: "hit",
                    hit: Hit::Damage(-0.0),
                },
                json!(["attack", 2, 1, "hit", -0.0]),
            ),
            (
                ResultOp::Attack {
                    source,
                    target,
                    ability: "hit",
                    hit: Hit::Miss,
                },
                json!(["attack", 2, 1, "hit", "miss"]),
            ),
            (ResultOp::Death(source), json!(["death", 2])),
            (
                ResultOp::Consume(source, "tea"),
                json!(["consume", 2, "tea"]),
            ),
            (
                ResultOp::Hp(source, "regen", 0.25),
                json!(["hp", 2, "regen", 0.25]),
            ),
            (
                ResultOp::Mp(source, "regen", 0.5),
                json!(["mp", 2, "regen", 0.5]),
            ),
            (
                ResultOp::HpSpent(source, "cast", 2.0),
                json!(["hpSpent", 2, "cast", 2.0]),
            ),
            (ResultOp::Oom(source, true), json!(["oom", 2, true, 12.0])),
            (
                ResultOp::Experience(source, 3.0),
                json!(["experience", 2, 3.0]),
            ),
            (ResultOp::Encounter, json!(["encounter"])),
        ];
        for (op, expected) in cases {
            assert_eq!(op.trace_json(12.0).to_string(), expected.to_string());
        }
        for amount in [f64::NAN, f64::INFINITY, f64::NEG_INFINITY] {
            assert_eq!(
                ResultOp::Hp(source, "regen", amount).trace_json(0.0),
                json!(["hp", 2, "regen", null])
            );
            assert!(std::panic::catch_unwind(|| finite_amount(amount)).is_err());
        }
        assert_eq!(finite_amount(-0.0).to_bits(), (-0.0_f64).to_bits());
    }

    // The original implementation is the oracle for coercion, insertion order,
    // signed zero, non-finite values and non-associative floating point sums.
    fn reference_increment(root: &mut Value, keys: &[&str], amount: f64) {
        if keys.len() == 1 {
            let previous = root[keys[0]].as_f64().unwrap_or(0.0);
            root[keys[0]] = json!(previous + amount);
            return;
        }
        if !root[keys[0]].is_object() {
            root[keys[0]] = json!({});
        }
        reference_increment(&mut root[keys[0]], &keys[1..], amount);
    }

    #[test]
    fn borrowed_counters_preserve_every_intermediate_serialized_result() {
        let paths: &[&[&str]] = &[
            &["attacks", "player1", "crab", "attack", "10"],
            &["attacks", "player1", "crab", "attack", "2"],
            &["attacks", "player2", "crab", "attack", "miss"],
            &["experienceGained", "player1", "magic"],
            &["experienceGained", "player1", "stamina"],
            &["existing", "nested"],
            &["existing"],
            &["zero"],
        ];
        let amounts = [
            0.0,
            -0.0,
            1e16,
            1.0,
            -1e16,
            0.1,
            f64::INFINITY,
            2.0,
            f64::NAN,
        ];
        for initial in [Value::Null, json!({"existing": "reset", "zero": -0.0})] {
            let mut actual = initial.clone();
            let mut expected = initial;
            for path in paths {
                for amount in amounts {
                    increment(&mut actual, path, amount);
                    reference_increment(&mut expected, path, amount);
                    assert_eq!(
                        serde_json::to_string(&actual).unwrap(),
                        serde_json::to_string(&expected).unwrap()
                    );
                }
            }
            // Revisit both occupied and previously replaced nested paths.
            for index in 0..200 {
                let path = paths[index % paths.len()];
                let amount = amounts[index % amounts.len()];
                increment(&mut actual, path, amount);
                reference_increment(&mut expected, path, amount);
                assert_eq!(
                    serde_json::to_string(&actual).unwrap(),
                    serde_json::to_string(&expected).unwrap()
                );
            }
        }
    }
}
