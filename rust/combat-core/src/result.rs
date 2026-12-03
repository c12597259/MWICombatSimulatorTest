use crate::{
    attributes::UnitInput,
    data::DefinitionSet,
    identity::{UnitArena, UnitId},
    interner::Interner,
    runtime_unit::RuntimeUnit,
    zone::{LabyrinthInput, ZoneInput},
};
use indexmap::IndexMap;
use rustc_hash::{FxBuildHasher, FxHashMap};
use serde::{
    ser::{SerializeMap, SerializeSeq},
    Serialize, Serializer,
};
use serde_json::{json, Value};
use smallvec::SmallVec;
use std::rc::Rc;
#[derive(Clone, Copy)]
pub(crate) enum Hit {
    Damage(f64),
    Miss,
}

#[derive(Clone, Copy)]
pub(crate) enum ResultOp {
    Attack {
        source: UnitId,
        target: UnitId,
        ability: u32,
        hit: Hit,
    },
    Death(UnitId),
    Consume(UnitId, u32),
    Hp(UnitId, u32, f64),
    Mp(UnitId, u32, f64),
    HpSpent(UnitId, u32, f64),
    Oom(UnitId, bool),
    Experience(UnitId, f64),
    Encounter,
}

impl ResultOp {
    // Keep the wire representation at the trace boundary only. The ordinary
    // simulation path borrows labels and passes existing generational handles.
    pub(crate) fn trace_json(self, time: f64, strings: &Interner) -> Value {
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
                json!(["attack", source, target, &*strings.text(ability), hit])
            }
            Self::Death(id) => json!(["death", id]),
            Self::Consume(id, item) => json!(["consume", id, &*strings.text(item)]),
            Self::Hp(id, label, amount) => json!(["hp", id, &*strings.text(label), amount]),
            Self::Mp(id, label, amount) => json!(["mp", id, &*strings.text(label), amount]),
            Self::HpSpent(id, label, amount) => {
                json!(["hpSpent", id, &*strings.text(label), amount])
            }
            Self::Oom(id, out) => json!(["oom", id, out, time]),
            Self::Experience(id, amount) => json!(["experience", id, amount]),
            Self::Encounter => json!(["encounter"]),
        }
    }
}

fn finite_amount(amount: f64) -> f64 {
    assert!(amount.is_finite(), "Non-finite result amount");
    amount
}
#[derive(Clone, Copy, Debug)]
pub enum JsonNum {
    Int(i64),
    Float(f64),
    Null,
}
impl Default for JsonNum {
    fn default() -> Self {
        Self::Int(0)
    }
}
impl JsonNum {
    pub fn value(self) -> f64 {
        match self {
            Self::Int(n) => n as f64,
            Self::Float(n) => n,
            Self::Null => 0.0,
        }
    }
    pub fn float(n: f64) -> Self {
        if n.is_finite() {
            Self::Float(n)
        } else {
            Self::Null
        }
    }
    pub fn add(&mut self, n: f64) {
        *self = Self::float(self.value() + n);
    }
}
impl Serialize for JsonNum {
    fn serialize<S: Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        match self {
            Self::Int(n) => s.serialize_i64(*n),
            Self::Float(n) => s.serialize_f64(*n),
            Self::Null => s.serialize_none(),
        }
    }
}
pub type IdMap<T> = IndexMap<u32, T, FxBuildHasher>;
struct Names<'a, T>(&'a IdMap<T>, &'a Interner);
impl<T: Serialize> Serialize for Names<'_, T> {
    fn serialize<S: Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        let mut m = s.serialize_map(Some(self.0.len()))?;
        for (id, v) in self.0 {
            m.serialize_entry(&*self.1.text(*id), v)?;
        }
        m.end()
    }
}
#[derive(Default)]
struct ResourceTotals(IdMap<IdMap<JsonNum>>);
struct Resources<'a>(&'a ResourceTotals, &'a Interner);
impl Serialize for Resources<'_> {
    fn serialize<S: Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        let mut m = s.serialize_map(Some(self.0 .0.len()))?;
        for (id, v) in &self.0 .0 {
            m.serialize_entry(&*self.1.text(*id), &Names(v, self.1))?;
        }
        m.end()
    }
}
impl ResourceTotals {
    fn add(&mut self, u: u32, k: u32, n: f64) {
        self.0.entry(u).or_default().entry(k).or_default().add(n);
    }
}
#[derive(Clone, Copy, Eq, PartialEq, Hash)]
struct DamageKey(u64);
struct HitHistogram {
    counts: IndexMap<DamageKey, f64, FxBuildHasher>,
    small: [(u16, u16); 4],
    cursor: usize,
}
impl Default for HitHistogram {
    fn default() -> Self {
        Self {
            counts: Default::default(),
            small: [(u16::MAX, 0); 4],
            cursor: 0,
        }
    }
}
impl HitHistogram {
    fn record(&mut self, hit: Hit) {
        let (key, small) = match hit {
            Hit::Miss => (DamageKey(u64::MAX), None),
            Hit::Damage(n) => {
                finite_amount(n);
                (
                    DamageKey(n.to_bits()),
                    (n.is_finite()
                        && !n.is_sign_negative()
                        && n.fract() == 0.0
                        && (0.0..=16383.0).contains(&n))
                    .then_some(n as u16),
                )
            }
        };
        if let Some(n) = small {
            if let Some((_, i)) = self.small.iter().find(|(k, _)| *k == n) {
                *self.counts.get_index_mut(usize::from(*i)).unwrap().1 += 1.0;
                return;
            }
        }
        let i = if let Some((i, _, count)) = self.counts.get_full_mut(&key) {
            *count += 1.0;
            i
        } else {
            self.counts.insert_full(key, 1.0).0
        };
        if let Some(n) = small {
            if let Ok(i) = u16::try_from(i) {
                self.small[self.cursor] = (n, i);
                self.cursor = (self.cursor + 1) % 4;
            }
        }
    }
}
#[derive(Default)]
struct AttackCounts {
    counts: IdMap<IdMap<IdMap<HitHistogram>>>,
    recent: Option<((u32, u32, u32), [usize; 3])>,
}
impl AttackCounts {
    fn record(&mut self, s: u32, t: u32, a: u32, hit: Hit) {
        let key = (s, t, a);
        let indices = if let Some((previous, indices)) = self.recent.filter(|(k, _)| *k == key) {
            let _ = previous;
            indices
        } else {
            let si = self
                .counts
                .get_index_of(&s)
                .unwrap_or_else(|| self.counts.insert_full(s, Default::default()).0);
            let targets = self.counts.get_index_mut(si).unwrap().1;
            let ti = targets
                .get_index_of(&t)
                .unwrap_or_else(|| targets.insert_full(t, Default::default()).0);
            let abilities = targets.get_index_mut(ti).unwrap().1;
            let ai = abilities
                .get_index_of(&a)
                .unwrap_or_else(|| abilities.insert_full(a, Default::default()).0);
            let indices = [si, ti, ai];
            self.recent = Some((key, indices));
            indices
        };
        self.counts
            .get_index_mut(indices[0])
            .unwrap()
            .1
            .get_index_mut(indices[1])
            .unwrap()
            .1
            .get_index_mut(indices[2])
            .unwrap()
            .1
            .record(hit);
    }
}
struct Attacks<'a>(&'a AttackCounts, &'a Interner);
struct Targets<'a>(&'a IdMap<IdMap<HitHistogram>>, &'a Interner);
struct Abilities<'a>(&'a IdMap<HitHistogram>, &'a Interner);
struct Histogram<'a>(&'a HitHistogram);
impl Serialize for Attacks<'_> {
    fn serialize<S: Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        let mut m = s.serialize_map(Some(self.0.counts.len()))?;
        for (k, v) in &self.0.counts {
            m.serialize_entry(&*self.1.text(*k), &Targets(v, self.1))?;
        }
        m.end()
    }
}
impl Serialize for Targets<'_> {
    fn serialize<S: Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        let mut m = s.serialize_map(Some(self.0.len()))?;
        for (k, v) in self.0 {
            m.serialize_entry(&*self.1.text(*k), &Abilities(v, self.1))?;
        }
        m.end()
    }
}
impl Serialize for Abilities<'_> {
    fn serialize<S: Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        let mut m = s.serialize_map(Some(self.0.len()))?;
        for (k, v) in self.0 {
            m.serialize_entry(&*self.1.text(*k), &Histogram(v))?;
        }
        m.end()
    }
}
impl Serialize for Histogram<'_> {
    fn serialize<S: Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        let mut m = s.serialize_map(Some(self.0.counts.len()))?;
        for (k, v) in &self.0.counts {
            let key = if k.0 == u64::MAX {
                "miss".to_owned()
            } else {
                f64::from_bits(k.0).to_string()
            };
            m.serialize_entry(&key, v)?;
        }
        m.end()
    }
}
#[derive(Default, Serialize)]
#[serde(rename_all = "camelCase")]
struct OomRecord {
    is_out_of_mana: bool,
    start_time_for_out_of_mana: JsonNum,
    total_time_for_out_of_mana: JsonNum,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AliveRecord {
    #[serde(skip)]
    pub name: u32,
    pub time_spent_alive: JsonNum,
    pub spawned_at: f64,
    pub alive: bool,
    pub count: JsonNum,
}
#[derive(Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlayerSeries {
    pub hp: Vec<f64>,
    pub mp: Vec<f64>,
    pub max_hp: Vec<f64>,
    pub max_mp: Vec<f64>,
}
#[derive(Default)]
pub struct TimeSeries {
    pub timestamps: Vec<f64>,
    pub players: IdMap<PlayerSeries>,
}
pub struct SeriesView<'a>(pub &'a TimeSeries, pub &'a Interner);
impl Serialize for SeriesView<'_> {
    fn serialize<S: Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        let mut m = s.serialize_map(Some(2))?;
        m.serialize_entry("timestamps", &self.0.timestamps)?;
        m.serialize_entry("players", &Names(&self.0.players, self.1))?;
        m.end()
    }
}
pub struct CompactCombatLog {
    pub time: f64,
    pub wave: u32,
    pub source: Option<u32>,
    pub ability: u32,
    pub target: u32,
    pub damage: f64,
    pub before_hp: f64,
    pub after_hp: f64,
    pub players_hp: SmallVec<[(u32, f64, f64); 5]>,
    pub is_crit: bool,
}
pub struct WipeRecord {
    pub simulation_time: f64,
    pub logs: Vec<CompactCombatLog>,
    pub wave: u32,
}
struct LogView<'a>(&'a CompactCombatLog, &'a Interner);
struct HpView<'a>(&'a [(u32, f64, f64)], &'a Interner);
impl Serialize for HpView<'_> {
    fn serialize<S: Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        #[derive(Serialize)]
        struct Hp<'a> {
            hrid: &'a str,
            current: f64,
            max: f64,
        }
        let mut a = s.serialize_seq(Some(self.0.len()))?;
        for (id, current, max) in self.0 {
            a.serialize_element(&Hp {
                hrid: &self.1.text(*id),
                current: *current,
                max: *max,
            })?;
        }
        a.end()
    }
}
impl Serialize for LogView<'_> {
    fn serialize<S: Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        let l = self.0;
        let mut m = s.serialize_map(Some(11))?;
        m.serialize_entry("time", &l.time)?;
        m.serialize_entry("wave", &l.wave)?;
        m.serialize_entry("source", &*self.1.text(l.source.unwrap_or(10)))?;
        m.serialize_entry("ability", &*self.1.text(l.ability))?;
        m.serialize_entry("target", &*self.1.text(l.target))?;
        m.serialize_entry("damage", &l.damage)?;
        m.serialize_entry("beforeHp", &l.before_hp)?;
        m.serialize_entry("afterHp", &l.after_hp)?;
        m.serialize_entry("playersHp", &HpView(&l.players_hp, self.1))?;
        m.serialize_entry("isCrit", &l.is_crit)?;
        m.end()
    }
}
struct Logs<'a>(&'a [CompactCombatLog], &'a Interner);
impl Serialize for Logs<'_> {
    fn serialize<S: Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        let mut a = s.serialize_seq(Some(self.0.len()))?;
        for l in self.0 {
            a.serialize_element(&LogView(l, self.1))?;
        }
        a.end()
    }
}
struct Wipes<'a>(&'a [WipeRecord], &'a Interner, bool);
impl Serialize for Wipes<'_> {
    fn serialize<S: Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        struct W<'a>(&'a WipeRecord, &'a Interner, bool);
        impl Serialize for W<'_> {
            fn serialize<S: Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
                let mut m = s.serialize_map(None)?;
                m.serialize_entry("simulationTime", &self.0.simulation_time)?;
                m.serialize_entry("logs", &Logs(&self.0.logs, self.1))?;
                m.serialize_entry("wave", &self.0.wave)?;
                if self.2 {
                    m.serialize_entry("timestamp", "runtime-clock")?;
                }
                m.end()
            }
        }
        let mut a = s.serialize_seq(Some(self.0.len()))?;
        for w in self.0 {
            a.serialize_element(&W(w, self.1, self.2))?;
        }
        a.end()
    }
}
pub struct SimResult {
    pub strings: Rc<Interner>,
    hp: ResourceTotals,
    mp: ResourceTotals,
    hp_spent: ResourceTotals,
    consumables: ResourceTotals,
    attacks: AttackCounts,
    deaths: IdMap<JsonNum>,
    experience_gained: IdMap<[JsonNum; 7]>,
    pub encounters: JsonNum,
    pub last_encounter_finish_time: JsonNum,
    pub time_spent_alive: Vec<AliveRecord>,
    alive_index: FxHashMap<u32, usize>,
    last_oom: IdMap<bool>,
    player_ran_out_of_mana: IdMap<bool>,
    oom: IdMap<OomRecord>,
    pub min_dungeon_time: JsonNum,
    pub max_dungeon_time: JsonNum,
    pub last_dungeon_finish_time: JsonNum,
    pub wipe_events: Vec<WipeRecord>,
    pub time_series: TimeSeries,
    zone: Option<(u32, f64)>,
    lab: Option<(u32, f64)>,
    players: usize,
}
impl SimResult {
    pub fn new(zone: Option<&ZoneInput>, lab: Option<&LabyrinthInput>, players: usize) -> Self {
        Self::with_interner(zone, lab, players, Rc::new(Interner::default()))
    }
    pub fn with_interner(
        zone: Option<&ZoneInput>,
        lab: Option<&LabyrinthInput>,
        players: usize,
        strings: Rc<Interner>,
    ) -> Self {
        let mut oom = IdMap::default();
        for i in 1..=5 {
            oom.insert(strings.intern(&format!("player{i}")), false);
        }
        Self {
            zone: zone.map(|z| (strings.intern(&z.hrid), z.difficulty_tier)),
            lab: lab.map(|l| (strings.intern(&l.hrid), l.room_level)),
            players,
            strings,
            hp: Default::default(),
            mp: Default::default(),
            hp_spent: Default::default(),
            consumables: Default::default(),
            attacks: Default::default(),
            deaths: Default::default(),
            experience_gained: Default::default(),
            encounters: Default::default(),
            last_encounter_finish_time: Default::default(),
            time_spent_alive: vec![],
            alive_index: Default::default(),
            last_oom: Default::default(),
            player_ran_out_of_mana: oom,
            oom: Default::default(),
            min_dungeon_time: Default::default(),
            max_dungeon_time: Default::default(),
            last_dungeon_finish_time: Default::default(),
            wipe_events: vec![],
            time_series: Default::default(),
        }
    }
    pub fn alive(&mut self, name: &str, alive: bool, time: f64) {
        let id = self.strings.intern(name);
        if let Some(&i) = self.alive_index.get(&id) {
            let e = &mut self.time_spent_alive[i];
            e.alive = alive;
            if alive {
                e.spawned_at = time;
            } else {
                e.time_spent_alive.add(time - e.spawned_at);
                e.count.add(1.0);
            }
        } else if alive {
            self.alive_index.insert(id, self.time_spent_alive.len());
            self.time_spent_alive.push(AliveRecord {
                name: id,
                time_spent_alive: Default::default(),
                spawned_at: time,
                alive: true,
                count: Default::default(),
            });
        }
    }
    pub fn dungeon_finished(&mut self, time: f64) {
        let id = self.strings.intern("#1");
        if let Some(&i) = self.alive_index.get(&id) {
            let elapsed = time - self.time_spent_alive[i].spawned_at;
            for (n, min) in [
                (&mut self.min_dungeon_time, true),
                (&mut self.max_dungeon_time, false),
            ] {
                let prev = n.value();
                if prev == 0.0 || (min && prev > elapsed) || (!min && prev < elapsed) {
                    *n = JsonNum::float(elapsed);
                }
            }
        }
        self.last_dungeon_finish_time = JsonNum::float(time);
    }
    pub(crate) fn apply(
        &mut self,
        op: ResultOp,
        units: &UnitArena<RuntimeUnit>,
        time: f64,
        data: &DefinitionSet,
    ) {
        if matches!(op, ResultOp::Encounter) {
            self.encounters.add(1.0);
            self.last_encounter_finish_time = JsonNum::float(time);
            return;
        }
        let source = match op {
            ResultOp::Attack { source, .. } => source,
            ResultOp::Death(i)
            | ResultOp::Consume(i, _)
            | ResultOp::Hp(i, _, _)
            | ResultOp::Mp(i, _, _)
            | ResultOp::HpSpent(i, _, _)
            | ResultOp::Oom(i, _)
            | ResultOp::Experience(i, _) => i,
            ResultOp::Encounter => unreachable!(),
        };
        let Some(unit) = units.get(source) else {
            return;
        };
        let name = unit.hid;
        match op {
            ResultOp::Attack {
                target,
                ability,
                hit,
                ..
            } => self
                .attacks
                .record(name, units.get(target).unwrap().hid, ability, hit),
            ResultOp::Death(_) => {
                self.deaths.entry(name).or_default().add(1.0);
                if !unit.player {
                    self.alive(&unit.hrid, false, time);
                }
            }
            ResultOp::Consume(_, item) => self.consumables.add(name, item, 1.0),
            ResultOp::Hp(_, label, n) => self.hp.add(name, label, finite_amount(n)),
            ResultOp::Mp(_, label, n) => self.mp.add(name, label, finite_amount(n)),
            ResultOp::HpSpent(_, label, n) => self.hp_spent.add(name, label, finite_amount(n)),
            ResultOp::Oom(_, out) => {
                if self.last_oom.get(&name) == Some(&out) {
                    return;
                }
                self.last_oom.insert(name, out);
                if out {
                    self.player_ran_out_of_mana.insert(name, true);
                }
                let e = self.oom.entry(name).or_default();
                if out && !e.is_out_of_mana {
                    e.is_out_of_mana = true;
                    e.start_time_for_out_of_mana = JsonNum::float(time);
                }
                if !out && e.is_out_of_mana {
                    e.is_out_of_mana = false;
                    e.total_time_for_out_of_mana
                        .add(time - e.start_time_for_out_of_mana.value());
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
                let experience = self.experience_gained.entry(name).or_default();
                let rates = stats.metadata.rates.get_or_init(|| {
                    let mut rates = [0.0; 7];
                    for (index, skill) in skills.iter().enumerate() {
                        if stats
                            .metadata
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
                        [&stats.metadata.combat_style_hrid]["skillExpMap"];
                    let map = style.as_object().unwrap();
                    let focus = stats.metadata.focus_training.as_deref().unwrap_or("");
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

                    rates
                });
                let bonuses = [
                    stats.stamina_experience,
                    stats.intelligence_experience,
                    stats.attack_experience,
                    stats.melee_experience,
                    stats.defense_experience,
                    stats.ranged_experience,
                    stats.magic_experience,
                ];
                for index in 0..7 {
                    if rates[index] > 0.0 {
                        let gain = finite_amount(amount)
                            * (1.0 + stats.combat_experience)
                            * (rates[index] * (1.0 + bonuses[index]))
                            * (1.0 + input.debuff_on_level_gap);
                        experience[index].add(gain);
                    }
                }
            }
            ResultOp::Encounter => unreachable!(),
        }
    }
    pub(crate) fn snapshot(&self) -> Value {
        serde_json::to_value(ResultView {
            result: self,
            run: None,
            finalized: false,
            max_enrage: 0.0,
        })
        .unwrap()
    }
}
struct AliveView<'a>(&'a SimResult);
impl Serialize for AliveView<'_> {
    fn serialize<S: Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        struct E<'a>(&'a AliveRecord, &'a Interner);
        impl Serialize for E<'_> {
            fn serialize<S: Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
                let e = self.0;
                let mut m = s.serialize_map(Some(5))?;
                m.serialize_entry("name", &*self.1.text(e.name))?;
                m.serialize_entry("timeSpentAlive", &e.time_spent_alive)?;
                m.serialize_entry("spawnedAt", &e.spawned_at)?;
                m.serialize_entry("alive", &e.alive)?;
                m.serialize_entry("count", &e.count)?;
                m.end()
            }
        }
        let mut a = s.serialize_seq(Some(self.0.time_spent_alive.len()))?;
        for e in &self.0.time_spent_alive {
            a.serialize_element(&E(e, &self.0.strings))?;
        }
        a.end()
    }
}
struct Experience<'a>(&'a SimResult);
impl Serialize for Experience<'_> {
    fn serialize<S: Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        struct Skills<'a>(&'a [JsonNum; 7]);
        impl Serialize for Skills<'_> {
            fn serialize<S: Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
                let mut m = s.serialize_map(Some(7))?;
                for (k, n) in [
                    "stamina",
                    "intelligence",
                    "attack",
                    "melee",
                    "defense",
                    "ranged",
                    "magic",
                ]
                .iter()
                .zip(self.0)
                {
                    m.serialize_entry(k, n)?;
                }
                m.end()
            }
        }
        let mut m = s.serialize_map(Some(self.0.experience_gained.len()))?;
        for (k, v) in &self.0.experience_gained {
            m.serialize_entry(&*self.0.strings.text(*k), &Skills(v))?;
        }
        m.end()
    }
}
pub struct ResultView<'a> {
    pub result: &'a SimResult,
    pub run: Option<&'a crate::encounter::EncounterRun>,
    pub finalized: bool,
    pub max_enrage: f64,
}
impl Serialize for ResultView<'_> {
    fn serialize<S: Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        let r = self.result;
        let strings = &r.strings;
        let mut debuff = IdMap::default();
        let mut drop = IdMap::default();
        let mut rare = IdMap::default();
        let mut quantity = IdMap::default();
        let mut mana = ResourceTotals::default();
        let mut bosses = Vec::new();
        let mut dungeon = false;
        let (mut completed, mut failed, mut wave, mut attempts) = (0, 0, 0, 0);
        if self.finalized {
            if let Some(run) = self.run {
                let full = run.full.as_ref().unwrap();
                attempts = full.attempts;
                if let Some(z) = &full.zone {
                    dungeon = z.dungeon;
                    if dungeon {
                        completed = z.completed;
                        failed = z.failed;
                        if completed > 0 {
                            wave = z.max_waves;
                        } else {
                            for i in 1..=z.max_waves {
                                let id = strings.intern(&format!("#{i}"));
                                if r.alive_index
                                    .get(&id)
                                    .is_some_and(|i| r.time_spent_alive[*i].count.value() > 0.0)
                                {
                                    wave = i;
                                } else {
                                    break;
                                }
                            }
                        }
                        if let Some(map) = z.waves["fixedSpawnsMap"].as_object() {
                            let mut keys: Vec<u32> =
                                map.keys().filter_map(|k| k.parse().ok()).collect();
                            keys.sort_unstable();
                            for k in keys {
                                let mut name = format!("#{k}");
                                for monster in map[&k.to_string()].as_array().unwrap() {
                                    name.push(',');
                                    name.push_str(monster["combatMonsterHrid"].as_str().unwrap());
                                }
                                bosses.push(name);
                            }
                        }
                    } else if let Some(b) = z.fight["bossSpawns"].as_array() {
                        for b in b {
                            bosses.push(b["combatMonsterHrid"].as_str().unwrap().to_owned());
                        }
                    }
                }
                for id in &run.players {
                    let u = run.unit(*id);
                    let name = strings.intern(&u.hrid);
                    let st = &u.attributes.details.combat_stats;
                    drop.insert(name, 1.0 + st.combat_drop_rate);
                    rare.insert(name, 1.0 + st.combat_rare_find);
                    quantity.insert(name, st.combat_drop_quantity);
                    if let UnitInput::Player(p) = &u.case.input {
                        debuff.insert(name, p.debuff_on_level_gap);
                    }
                    let costs = mana.0.entry(name).or_default();
                    for (k, v) in &u.mana_costs {
                        costs.insert(strings.intern(k), JsonNum::float(*v));
                    }
                }
            }
        }
        let mut m = s.serialize_map(None)?;
        macro_rules! field {
            ($k:literal,$v:expr) => {
                m.serialize_entry($k, &$v)?;
            };
        }
        field!("deaths", Names(&r.deaths, strings));
        field!("experienceGained", Experience(r));
        field!("encounters", r.encounters);
        field!("attacks", Attacks(&r.attacks, strings));
        field!("consumablesUsed", Resources(&r.consumables, strings));
        field!("hitpointsGained", Resources(&r.hp, strings));
        field!("manapointsGained", Resources(&r.mp, strings));
        field!("debuffOnLevelGap", Names(&debuff, strings));
        field!("dropRateMultiplier", Names(&drop, strings));
        field!("rareFindMultiplier", Names(&rare, strings));
        field!("combatDropQuantity", Names(&quantity, strings));
        field!(
            "playerRanOutOfMana",
            Names(&r.player_ran_out_of_mana, strings)
        );
        field!("playerRanOutOfManaTime", Names(&r.oom, strings));
        field!("manaUsed", Resources(&mana, strings));
        field!("timeSpentAlive", AliveView(r));
        field!("bossSpawns", bosses);
        field!("hitpointsSpent", Resources(&r.hp_spent, strings));
        field!("isDungeon", dungeon);
        field!("isLabyrinth", r.lab.is_some());
        field!("dungeonsCompleted", completed);
        field!("dungeonsFailed", failed);
        field!("maxWaveReached", wave);
        field!("numberOfPlayers", r.players);
        field!("maxEnrageStack", self.max_enrage);
        field!("minDungenonTime", r.min_dungeon_time);
        field!("maxDungenonTime", r.max_dungeon_time);
        field!("lastDungeonFinishTime", r.last_dungeon_finish_time);
        field!("lastEncounterFinishTime", r.last_encounter_finish_time);
        field!("labyAttemptCount", attempts);
        field!("wipeEvents", Wipes(&r.wipe_events, strings, self.finalized));
        field!("timeSeriesData", SeriesView(&r.time_series, strings));
        if let Some((id, tier)) = r.zone {
            field!("zoneName", &*strings.text(id));
            field!("difficultyTier", tier);
        }
        if let Some((id, room)) = r.lab {
            field!("labyrinthName", &*strings.text(id));
            field!("roomLevel", room);
        }
        if self.finalized {
            if let Some(run) = self.run {
                field!("simulatedTime", run.time);
                if let Some(stats) = &run.full.as_ref().unwrap().labyrinth_stats {
                    field!("labyrinthStats", stats);
                }
            }
        }
        m.end()
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn attack_histograms_match_each_update_with_cache_evictions_and_fallbacks() {
        let strings = Interner::default();
        let mut a = AttackCounts::default();
        let mut expected = json!({});
        let sequence = [
            Hit::Damage(0.0),
            Hit::Damage(-0.0),
            Hit::Damage(1.5),
            Hit::Miss,
            Hit::Damage(16383.0),
            Hit::Damage(16384.0),
            Hit::Damage(1e100),
            Hit::Damage(1.0),
            Hit::Damage(2.0),
            Hit::Damage(3.0),
            Hit::Damage(4.0),
            Hit::Damage(5.0),
        ];
        for turn in 0..400 {
            let s = strings.intern(if turn % 3 == 0 { "2" } else { "1" });
            let t = strings.intern(if turn % 5 == 0 { "t1" } else { "t2" });
            let ab = strings.intern(if turn % 7 == 0 { "a1" } else { "a2" });
            let hit = sequence[turn % sequence.len()];
            a.record(s, t, ab, hit);
            let key = match hit {
                Hit::Miss => "miss".into(),
                Hit::Damage(n) => n.to_string(),
            };
            let (s, t, ab) = (strings.text(s), strings.text(t), strings.text(ab));
            let n = expected[&*s][&*t][&*ab][&key].as_f64().unwrap_or(0.0);
            expected[&*s][&*t][&*ab][&key] = json!(n + 1.0);
            assert_eq!(
                serde_json::to_string(&Attacks(&a, &strings)).unwrap(),
                expected.to_string()
            );
        }
    }
    #[test]
    fn resource_totals_preserve_every_overflow_and_signed_zero_intermediate() {
        let strings = Interner::default();
        let mut totals = ResourceTotals::default();
        let mut expected = json!({});
        for (u, k, n) in [
            ("2", "x", -0.0),
            ("1", "x", f64::MAX),
            ("1", "x", f64::MAX),
            ("1", "x", 1.5),
            ("2", "y", 1e16),
            ("2", "y", 1.0),
            ("2", "y", -1e16),
        ] {
            totals.add(strings.intern(u), strings.intern(k), n);
            let previous = expected[u][k].as_f64().unwrap_or(0.0);
            expected[u][k] = json!(previous + n);
            assert_eq!(
                serde_json::to_string(&Resources(&totals, &strings)).unwrap(),
                expected.to_string()
            );
        }
    }
    #[test]
    fn tagged_numbers_preserve_intermediate_types_and_overflow() {
        let mut n = JsonNum::default();
        assert_eq!(serde_json::to_string(&n).unwrap(), "0");
        n.add(1.0);
        assert_eq!(serde_json::to_string(&n).unwrap(), "1.0");
        n.add(f64::MAX);
        n.add(f64::MAX);
        assert_eq!(serde_json::to_string(&n).unwrap(), "null");
        n.add(1.5);
        assert_eq!(serde_json::to_string(&n).unwrap(), "1.5");
    }
    #[test]
    fn result_key_order_ignores_interner_order() {
        let strings = Rc::new(Interner::default());
        strings.intern("1");
        strings.intern("2");
        let mut r = SimResult::with_interner(None, None, 1, strings.clone());
        r.deaths.insert(strings.intern("2"), JsonNum::Float(1.0));
        r.deaths.insert(strings.intern("1"), JsonNum::Float(1.0));
        assert!(r
            .snapshot()
            .to_string()
            .starts_with("{\"deaths\":{\"2\":1.0,\"1\":1.0}"));
    }
    #[test]
    fn finite_amount_rejects_nonfinite() {
        for n in [f64::NAN, f64::INFINITY, f64::NEG_INFINITY] {
            assert!(std::panic::catch_unwind(|| finite_amount(n)).is_err());
        }
        assert_eq!(finite_amount(-0.0).to_bits(), (-0.0_f64).to_bits());
    }
}
