use crate::kinds::{EffectKind, EffectTarget};
use crate::{
    actions::{
        Ability, AbilityEffect, Trigger, TriggerComparator, TriggerCondition, TriggerDependency,
    },
    attributes::{AttributeCase, AttributeStep, CombatBuff, MonsterInput, UnitInput},
    combat_math::{self, AttackMode, AttackResult},
    data::DefinitionSet,
    identity::{UnitArena, UnitId},
    queue::{CompatEventQueue, TimedEvent},
    result::{Hit, ResultOp},
    rng::CombatRng,
    runtime_unit::{Dependency, RuntimeUnit},
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use smallvec::{smallvec, SmallVec};
use std::rc::Rc;

const SECOND: f64 = 1e9;
const HOT: f64 = 5.0 * SECOND;
const DOT: f64 = 3.0 * SECOND;
const REGEN: f64 = 10.0 * SECOND;
const ENRAGE: f64 = 60.0 * SECOND;
const STACK_DURATION: f64 = 15.0 * SECOND;

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq)]
pub enum EventKind {
    #[serde(rename = "combatStart")]
    Start,
    #[serde(rename = "playerRespawn")]
    Respawn,
    #[serde(rename = "enemyRespawn")]
    NextEncounter,
    #[serde(rename = "autoAttack")]
    Attack,
    #[serde(rename = "consumableTick")]
    Hot,
    #[serde(rename = "damageOverTime")]
    Dot,
    #[serde(rename = "checkBuffExpiration")]
    BuffExpire,
    #[serde(rename = "regenTick")]
    Regen,
    #[serde(rename = "stunExpiration")]
    StunExpire,
    #[serde(rename = "blindExpiration")]
    BlindExpire,
    #[serde(rename = "silenceExpiration")]
    SilenceExpire,
    #[serde(rename = "curseExpiration")]
    CurseExpire,
    #[serde(rename = "weakenExpiration")]
    WeakenExpire,
    #[serde(rename = "furyExpiration")]
    FuryExpire,
    #[serde(rename = "enrageTick")]
    Enrage,
    #[serde(rename = "abilityCastEndEvent")]
    Cast,
    #[serde(rename = "awaitCooldownEvent")]
    Await,
    #[serde(rename = "cooldownReady")]
    Cooldown,
}
#[derive(Default)]
pub(crate) struct EventCounts {
    counts: [u64; EventKind::Cooldown as usize + 1],
    order: Vec<EventKind>,
}

impl EventCounts {
    fn record(&mut self, kind: EventKind) {
        let count = &mut self.counts[kind as usize];
        if *count == 0 {
            self.order.push(kind);
        }
        *count += 1;
    }
}

impl Serialize for EventCounts {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        use serde::ser::SerializeMap;
        let mut entries = serializer.serialize_map(Some(self.order.len()))?;
        for &kind in &self.order {
            entries.serialize_entry(&kind, &self.counts[kind as usize])?;
        }
        entries.end()
    }
}

#[cfg(target_pointer_width = "32")]
const _: () = assert!(std::mem::size_of::<CombatEvent>() <= 56);
#[derive(Clone)]
pub struct CombatEvent {
    pub id: u32,
    pub time: f64,
    pub payload: EventPayload,
}
#[derive(Clone)]
pub enum EventPayload {
    Unit {
        kind: EventKind,
        source: Option<UnitId>,
    },
    Respawn {
        source: Option<UnitId>,
        hrid: Option<u32>,
    },
    Cast {
        source: Option<UnitId>,
        ability: Option<usize>,
    },
    Hot(HotPayload),
    Dot(Box<DotPayload>),
    Stack {
        kind: EventKind,
        source: Option<UnitId>,
        amount: Option<f64>,
    },
    Enrage {
        source: Option<UnitId>,
        time: Option<f64>,
    },
}
#[derive(Clone)]
pub struct HotPayload {
    source: Option<UnitId>,
    ticks: f64,
    tick: f64,
    item: usize,
    present: u8,
}
#[derive(Clone)]
pub struct DotPayload {
    source: Option<UnitId>,
    source_ref: Option<UnitId>,
    target: Option<UnitId>,
    amount: Option<f64>,
    ticks: Option<f64>,
    tick: Option<f64>,
    style: Option<u32>,
}
impl TimedEvent for CombatEvent {
    fn id(&self) -> u32 {
        self.id
    }
    fn time(&self) -> f64 {
        self.time
    }
    fn pending_attack_slot(&self) -> Option<usize> {
        if matches!(self.kind(), EventKind::Cast | EventKind::Attack) {
            self.source().map(UnitId::slot)
        } else {
            None
        }
    }
}
impl CombatEvent {
    pub fn new(kind: EventKind, time: f64, source: Option<UnitId>) -> Self {
        let payload = match kind {
            EventKind::Respawn => EventPayload::Respawn { source, hrid: None },
            EventKind::Cast => EventPayload::Cast {
                source,
                ability: None,
            },
            EventKind::Hot => EventPayload::Hot(HotPayload {
                source,
                ticks: 0.0,
                tick: 0.0,
                item: 0,
                present: 0,
            }),
            EventKind::Dot => EventPayload::Dot(Box::new(DotPayload {
                source,
                source_ref: None,
                target: None,
                amount: None,
                ticks: None,
                tick: None,
                style: None,
            })),
            EventKind::CurseExpire | EventKind::WeakenExpire | EventKind::FuryExpire => {
                EventPayload::Stack {
                    kind,
                    source,
                    amount: None,
                }
            }
            EventKind::Enrage => EventPayload::Enrage { source, time: None },
            _ => EventPayload::Unit { kind, source },
        };
        Self {
            id: 0,
            time,
            payload,
        }
    }
    pub fn kind(&self) -> EventKind {
        match self.payload {
            EventPayload::Unit { kind, .. } | EventPayload::Stack { kind, .. } => kind,
            EventPayload::Respawn { .. } => EventKind::Respawn,
            EventPayload::Cast { .. } => EventKind::Cast,
            EventPayload::Hot(_) => EventKind::Hot,
            EventPayload::Dot(_) => EventKind::Dot,
            EventPayload::Enrage { .. } => EventKind::Enrage,
        }
    }
    pub fn source(&self) -> Option<UnitId> {
        match &self.payload {
            EventPayload::Unit { source, .. }
            | EventPayload::Respawn { source, .. }
            | EventPayload::Cast { source, .. }
            | EventPayload::Stack { source, .. }
            | EventPayload::Enrage { source, .. } => *source,
            EventPayload::Hot(p) => p.source,
            EventPayload::Dot(p) => p.source,
        }
    }
    pub fn set_source(&mut self, v: Option<UnitId>) {
        match &mut self.payload {
            EventPayload::Unit { source, .. }
            | EventPayload::Respawn { source, .. }
            | EventPayload::Cast { source, .. }
            | EventPayload::Stack { source, .. }
            | EventPayload::Enrage { source, .. } => *source = v,
            EventPayload::Hot(p) => p.source = v,
            EventPayload::Dot(p) => p.source = v,
        }
    }
    pub fn target(&self) -> Option<UnitId> {
        if let EventPayload::Dot(p) = &self.payload {
            p.target
        } else {
            None
        }
    }
    pub fn source_ref(&self) -> Option<UnitId> {
        if let EventPayload::Dot(p) = &self.payload {
            p.source_ref
        } else {
            None
        }
    }
    pub fn set_target(&mut self, v: Option<UnitId>) {
        if let EventPayload::Dot(p) = &mut self.payload {
            p.target = v
        } else {
            panic!("Invalid event target")
        }
    }
    pub fn set_source_ref(&mut self, v: Option<UnitId>) {
        if let EventPayload::Dot(p) = &mut self.payload {
            p.source_ref = v
        } else {
            panic!("Invalid event source ref")
        }
    }
    pub fn ability(&self) -> Option<usize> {
        if let EventPayload::Cast { ability, .. } = self.payload {
            ability
        } else {
            None
        }
    }
    pub fn set_ability(&mut self, v: Option<usize>) {
        if let EventPayload::Cast { ability, .. } = &mut self.payload {
            *ability = v
        } else {
            panic!("Invalid event ability")
        }
    }
    pub fn hrid(&self) -> Option<u32> {
        if let EventPayload::Respawn { hrid, .. } = self.payload {
            hrid
        } else {
            None
        }
    }
    pub fn set_hrid(&mut self, v: Option<u32>) {
        if let EventPayload::Respawn { hrid, .. } = &mut self.payload {
            *hrid = v
        } else {
            panic!("Invalid event hrid")
        }
    }
    pub fn consumable(&self) -> Option<(bool, usize)> {
        if let EventPayload::Hot(p) = &self.payload {
            (p.present & 4 != 0).then_some((p.present & 8 != 0, p.item))
        } else {
            None
        }
    }
    pub fn set_consumable(&mut self, v: Option<(bool, usize)>) {
        if let EventPayload::Hot(p) = &mut self.payload {
            let (d, i) = v.unwrap_or((false, 0));
            p.item = i;
            p.present = (p.present & !12) | (u8::from(v.is_some()) << 2) | (u8::from(d) << 3);
        } else {
            panic!("Invalid event item")
        }
    }
    pub fn amount(&self) -> Option<f64> {
        match &self.payload {
            EventPayload::Stack { amount, .. } => *amount,
            EventPayload::Dot(p) => p.amount,
            _ => None,
        }
    }
    pub fn set_amount(&mut self, v: Option<f64>) {
        match &mut self.payload {
            EventPayload::Stack { amount, .. } => *amount = v,
            EventPayload::Dot(p) => p.amount = v,
            _ => panic!("Invalid event amount"),
        }
    }
    pub fn ticks(&self) -> Option<f64> {
        match &self.payload {
            EventPayload::Hot(p) => (p.present & 1 != 0).then_some(p.ticks),
            EventPayload::Dot(p) => p.ticks,
            _ => None,
        }
    }
    pub fn tick(&self) -> Option<f64> {
        match &self.payload {
            EventPayload::Hot(p) => (p.present & 2 != 0).then_some(p.tick),
            EventPayload::Dot(p) => p.tick,
            _ => None,
        }
    }
    pub fn set_ticks(&mut self, v: Option<f64>) {
        match &mut self.payload {
            EventPayload::Hot(p) => {
                p.ticks = v.unwrap_or(0.0);
                p.present = (p.present & !1) | u8::from(v.is_some());
            }
            EventPayload::Dot(p) => p.ticks = v,
            _ => panic!("Invalid event ticks"),
        }
    }
    pub fn set_tick(&mut self, v: Option<f64>) {
        match &mut self.payload {
            EventPayload::Hot(p) => {
                p.tick = v.unwrap_or(0.0);
                p.present = (p.present & !2) | (u8::from(v.is_some()) << 1);
            }
            EventPayload::Dot(p) => p.tick = v,
            _ => panic!("Invalid event tick"),
        }
    }
    pub fn encounter_time(&self) -> Option<f64> {
        if let EventPayload::Enrage { time, .. } = self.payload {
            time
        } else {
            None
        }
    }
    pub fn set_encounter_time(&mut self, v: Option<f64>) {
        if let EventPayload::Enrage { time, .. } = &mut self.payload {
            *time = v
        } else {
            panic!("Invalid enrage time")
        }
    }
    pub fn style(&self) -> Option<u32> {
        if let EventPayload::Dot(p) = &self.payload {
            p.style
        } else {
            None
        }
    }
    pub fn set_style(&mut self, v: Option<u32>) {
        if let EventPayload::Dot(p) = &mut self.payload {
            p.style = v
        } else {
            panic!("Invalid event style")
        }
    }
}
#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct UnitSetup {
    pub unit: usize,
    #[serde(default)]
    pub combat_details: Value,
    #[serde(default)]
    pub flags: Value,
    #[serde(default)]
    pub buffs: Vec<CombatBuff>,
    #[serde(default)]
    pub last_used: Vec<(usize, f64)>,
}
#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ScheduledEvent {
    pub time: f64,
    pub kind: EventKind,
    pub unit: Option<usize>,
}
#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct EncounterCase {
    pub players: Vec<AttributeCase>,
    pub enemies: Vec<AttributeCase>,
    pub seed: u32,
    pub max_events: u32,
    pub time_limit: f64,
    #[serde(default)]
    pub setup: Vec<UnitSetup>,
    #[serde(default)]
    pub scheduled: Vec<ScheduledEvent>,
}
pub struct EncounterRun {
    pub(crate) strings: Rc<crate::interner::Interner>,
    pub(crate) full: Option<crate::simulation::SimulationState>,
    pub(crate) tracing: bool,
    pub(crate) retain_unit_history: bool,
    pub(crate) event_counts: EventCounts,
    pub(crate) data: Rc<DefinitionSet>,
    pub(crate) case: EncounterCase,
    pub units: UnitArena<RuntimeUnit>,
    pub(crate) players: Vec<UnitId>,
    pub(crate) enemies: Option<Vec<UnitId>>,
    pub queue: CompatEventQueue<CombatEvent>,
    pub(crate) rng: CombatRng,
    pub(crate) next_event_id: u32,
    pub time: f64,
    pub(crate) processed: u32,
    pub(crate) ended: bool,
    pub(crate) failed: bool,
    pub(crate) all_players_dead: bool,
    pub(crate) operations: Vec<Value>,
    pub(crate) max_enrage: f64,
    rating_powers: combat_math::RatingPowers,
    trigger_snapshot: Vec<UnitId>,
    blaze: Ability,
    bloom: Ability,
    mana_spring_id: u32,
}
impl EncounterRun {
    pub fn new(case: EncounterCase, data: Rc<DefinitionSet>) -> Result<Self, String> {
        if case.players.is_empty()
            || case.players.len() > 5
            || case.enemies.is_empty()
            || case.enemies.len() > 20
            || case.max_events == 0
            || case.max_events > 100_000
            || !case.time_limit.is_finite()
            || case.time_limit <= 0.0
        {
            return Err("Invalid encounter limits".into());
        }
        let mut units = UnitArena::default();
        let mut players = vec![];
        let mut enemies = vec![];
        for entry in &case.players {
            if !matches!(entry.input, UnitInput::Player(_)) {
                return Err("Player list contains a monster".into());
            }
            players.push(units.spawn(RuntimeUnit::new(entry.clone(), &data)?));
            let id = *players.last().unwrap();
            units
                .get_mut(id)
                .unwrap()
                .assign_buff_identities(id.index());
        }
        for entry in &case.enemies {
            if !matches!(entry.input, UnitInput::Monster(_)) {
                return Err("Enemy list contains a player".into());
            }
            enemies.push(units.spawn(RuntimeUnit::new(entry.clone(), &data)?));
            let id = *enemies.last().unwrap();
            units
                .get_mut(id)
                .unwrap()
                .assign_buff_identities(id.index());
        }
        for setup in &case.setup {
            if units.id_at(setup.unit).is_none() {
                return Err("Unknown setup unit".into());
            }
        }
        let rng = CombatRng::new(case.seed);
        let strings = Rc::new(crate::interner::Interner::new(data.strings.clone()));
        let mana_spring_id = strings.intern("/abilities/mana_spring");
        for unit in units.iter_mut() {
            unit.hid = strings.intern(&unit.hrid);
        }
        let mut run = Self {
            strings,
            full: None,
            tracing: false,
            retain_unit_history: true,
            event_counts: EventCounts::default(),
            data,
            case,
            units,
            players,
            enemies: Some(enemies),
            queue: CompatEventQueue::default(),
            rng,
            next_event_id: 0,
            time: 0.0,
            processed: 0,
            ended: false,
            failed: false,
            all_players_dead: false,
            operations: vec![],
            max_enrage: 0.0,
            rating_powers: combat_math::RatingPowers::default(),
            trigger_snapshot: Vec::new(),
            blaze: Ability::proc("blaze"),
            bloom: Ability::proc("bloom"),
            mana_spring_id,
        };
        run.push(CombatEvent::new(EventKind::Start, 0.0, None))?;
        Ok(run)
    }
    pub(crate) fn unit(&self, id: UnitId) -> &RuntimeUnit {
        self.units.get(id).expect("valid runtime identity")
    }
    pub(crate) fn unit_mut(&mut self, id: UnitId) -> &mut RuntimeUnit {
        self.units.get_mut(id).expect("valid runtime identity")
    }
    pub(crate) fn push(&mut self, mut event: CombatEvent) -> Result<(), String> {
        self.next_event_id += 1;
        event.id = self.next_event_id;
        self.queue.push(event)
    }
    pub(crate) fn at(
        &mut self,
        kind: EventKind,
        time: f64,
        source: Option<UnitId>,
    ) -> Result<(), String> {
        self.push(CombatEvent::new(kind, time, source))
    }
    pub(crate) fn clear_unit(&mut self, id: UnitId) {
        if let Some(unit) = self.units.get_mut(id) {
            unit.charging_until = None;
        }
        self.queue
            .clear_matching(|event| event.source() == Some(id) || event.target() == Some(id));
    }
    pub(crate) fn step(&mut self, id: UnitId, step: &AttributeStep) -> Result<(), String> {
        self.units
            .get_mut(id)
            .expect("valid identity")
            .step(step, &self.data)
    }
    pub(crate) fn buff(
        &mut self,
        id: UnitId,
        buffs: &[CombatBuff],
        time: Option<f64>,
    ) -> Result<(), String> {
        for buff in buffs {
            if let Some(instance) = buff.instance {
                for unit in self.units.iter_mut() {
                    unit.attributes.refresh_shared_buff(instance, time);
                }
            }
        }
        self.units
            .get_mut(id)
            .expect("valid identity")
            .attributes
            .add_buffs(buffs, time, &self.data)
    }
    pub(crate) fn sides(
        &self,
        source: UnitId,
    ) -> (SmallVec<[UnitId; 8]>, Option<SmallVec<[UnitId; 8]>>) {
        let (allies, enemies) = self.side_refs(source);
        (
            SmallVec::from_slice(allies),
            enemies.map(SmallVec::from_slice),
        )
    }
    fn side_refs(&self, source: UnitId) -> (&[UnitId], Option<&[UnitId]>) {
        if self.unit(source).player {
            (&self.players, self.enemies.as_deref())
        } else {
            (
                self.enemies.as_deref().unwrap_or_default(),
                Some(&self.players),
            )
        }
    }
    pub(crate) fn live(&self, values: &[UnitId]) -> SmallVec<[UnitId; 8]> {
        values
            .iter()
            .copied()
            .filter(|id| self.unit(*id).alive())
            .collect()
    }
    pub(crate) fn first_target(&self, enemies: Option<&[UnitId]>) -> Option<UnitId> {
        enemies.and_then(|values| values.iter().copied().find(|id| self.unit(*id).alive()))
    }
    pub(crate) fn event_snapshot(&self, event: &CombatEvent) -> Value {
        let ability = event.source().and_then(|source| {
            event.ability().and_then(|index| {
                self.unit(source).abilities[index]
                    .as_ref()
                    .map(|value| value.hrid.clone())
            })
        });
        let consumable = event.source().and_then(|source| {
            event.consumable().and_then(|(drink, index)| {
                let unit = self.unit(source);
                (if drink { &unit.drinks } else { &unit.food })[index]
                    .as_ref()
                    .map(|value| value.hrid.clone())
            })
        });
        json!({ "id":event.id,"type":event.kind(),"time":event.time,"source":event.source(),"target":event.target(),"sourceRef":event.source_ref(),
            "ability":ability,"consumable":consumable,"hrid":event.hrid().map(|id|self.strings.text(id)),"amount":event.amount(),"totalTicks":event.ticks(),"currentTick":event.tick(),"encounterTime":event.encounter_time(),"combatStyleHrid":event.style().map(|id|self.strings.text(id)) })
    }
    pub(crate) fn frame(&mut self, event: &CombatEvent) -> Value {
        let mut frame = json!({ "event":self.event_snapshot(event), "time":self.time, "randomCalls":self.rng.calls(),
            "units":self.units.iter().map(|(id, unit)| json!({"id":id,"state":unit.snapshot()})).collect::<Vec<_>>(),
            "players":self.players,"enemies":self.enemies,"heap":self.queue.events().iter().map(|event| self.event_snapshot(event)).collect::<Vec<_>>(),
            "operations":self.operations,"allPlayersDead":self.all_players_dead,"maxEnrageStack":self.max_enrage });
        if let Some(full) = &self.full {
            frame["result"] = full.result.snapshot();
            frame["result"]["maxEnrageStack"] = json!(self.max_enrage);
            for wipe in frame["result"]["wipeEvents"].as_array_mut().unwrap() {
                wipe.as_object_mut().unwrap().remove("timestamp");
            }
            frame["zone"] = full
                .zone
                .as_ref()
                .map(|zone| zone.snapshot())
                .unwrap_or(Value::Null);
            frame["attempts"] = json!(full.attempts);
        }
        self.operations.clear();
        frame
    }
    pub fn done(&self) -> bool {
        self.failed
            || self.ended
            || (self.full.is_none() && self.processed >= self.case.max_events)
            || self.time >= self.case.time_limit
    }
    pub fn advance(&mut self, events: u32) -> Result<Vec<Value>, String> {
        if self.failed {
            return Err("Encounter failed; create a new run".into());
        }
        if events == 0 || events > 10_000 {
            return Err("Invalid encounter chunk size".into());
        }
        let result = self.advance_inner(events);
        if result.is_err() {
            self.failed = true;
        }
        result
    }
    pub(crate) fn advance_inner(&mut self, events: u32) -> Result<Vec<Value>, String> {
        let mut frames = Vec::new();
        for _ in 0..events {
            if self.done() {
                break;
            }
            let Some(event) = self.queue.pop() else {
                self.ended = true;
                break;
            };
            self.time = event.time;
            let kind = event.kind();
            let trace_event = (self.full.is_none() || self.tracing).then(|| event.clone());
            self.process(event)?;
            self.check_triggers()?;
            self.processed += 1;
            if self.full.is_some() {
                self.event_counts.record(kind);
                self.sample();
            }
            if self.full.is_none() || self.tracing {
                frames.push(self.frame(trace_event.as_ref().unwrap()));
            }
            if self.full.is_none() && (self.enemies.is_none() || self.all_players_dead) {
                self.ended = true;
            }
            // Collect only between complete events: emit() has already consumed
            // operation references, and all future reads are rooted in the sides
            // or queue (including delayed damage that still references its source).
            if !self.retain_unit_history && self.processed.is_multiple_of(64) {
                self.collect_units();
            }
        }
        Ok(frames)
    }
    pub(crate) fn collect_units(&mut self) {
        self.units.retain_reachable(
            self.players
                .iter()
                .copied()
                .chain(self.enemies.iter().flatten().copied())
                .chain(self.queue.events().iter().flat_map(|event| {
                    [event.source(), event.target(), event.source_ref()]
                        .into_iter()
                        .flatten()
                })),
        );
    }
    pub(crate) fn apply_setup(&mut self) -> Result<(), String> {
        for setup in self.case.setup.clone() {
            let id = self.units.id_at(setup.unit).ok_or("Unknown setup unit")?;
            if !setup.buffs.is_empty() {
                self.buff(id, &setup.buffs, Some(self.time))?;
            }
            let setup_data = self.data.clone();
            let unit = self.unit_mut(id);
            if let Some(patch) = setup.combat_details.as_object() {
                unit.attributes.invalidate_stats();
                let mut value = serde_json::to_value(&unit.attributes.details)
                    .map_err(|_| "Cannot encode setup")?;
                for (key, item) in patch {
                    if key == "combatStats" {
                        for (stat, item) in item.as_object().ok_or("Invalid setup stats")? {
                            value[key][stat] = item.clone();
                        }
                    } else {
                        value[key] = item.clone();
                    }
                }
                unit.attributes.details =
                    serde_json::from_value(value).map_err(|_| "Invalid setup attributes")?;
                unit.attributes
                    .details
                    .combat_stats
                    .prepare_training(&setup_data);
            }
            if let Some(flags) = setup.flags.as_object() {
                for (key, value) in flags {
                    match key.as_str() {
                        "isStunned" => unit.stunned = value.as_bool().ok_or("Invalid stun flag")?,
                        "isBlinded" => {
                            unit.blinded = value.as_bool().ok_or("Invalid blind flag")?
                        }
                        "isSilenced" => {
                            unit.silenced = value.as_bool().ok_or("Invalid silence flag")?
                        }
                        "isOutOfMana" => {
                            unit.out_of_mana = value.as_bool().ok_or("Invalid mana flag")?
                        }
                        "isWeakened" => {
                            unit.weakened = value.as_bool().ok_or("Invalid weaken flag")?
                        }
                        "weakenPercentage" => {
                            unit.weaken_percentage =
                                value.as_f64().ok_or("Invalid weaken percentage")?
                        }
                        "stunExpireTime" => unit.stun_expire = value.as_f64(),
                        "blindExpireTime" => unit.blind_expire = value.as_f64(),
                        "silenceExpireTime" => unit.silence_expire = value.as_f64(),
                        "weakenExpireTime" => unit.weaken_expire = value.as_f64(),
                        _ => return Err("Unknown setup flag".into()),
                    }
                }
            }
            for (index, time) in setup.last_used {
                unit.abilities
                    .get_mut(index)
                    .and_then(Option::as_mut)
                    .ok_or("Unknown setup ability")?
                    .last_used = time;
            }
        }
        for spec in self.case.scheduled.clone() {
            let unit = spec
                .unit
                .map(|index| self.units.id_at(index).ok_or("Unknown scheduled unit"))
                .transpose()?;
            let mut event = CombatEvent::new(spec.kind, spec.time, unit);
            if spec.kind == EventKind::Respawn {
                event.set_hrid(Some(self.unit(unit.ok_or("Respawn needs a unit")?).hid));
                event.set_source(None);
            }
            if !matches!(
                spec.kind,
                EventKind::Respawn
                    | EventKind::BuffExpire
                    | EventKind::Regen
                    | EventKind::StunExpire
                    | EventKind::BlindExpire
                    | EventKind::SilenceExpire
                    | EventKind::CurseExpire
                    | EventKind::WeakenExpire
                    | EventKind::FuryExpire
                    | EventKind::Await
                    | EventKind::Cooldown
            ) {
                return Err("Unsupported scheduled event".into());
            }
            if matches!(
                spec.kind,
                EventKind::BuffExpire
                    | EventKind::StunExpire
                    | EventKind::BlindExpire
                    | EventKind::SilenceExpire
                    | EventKind::CurseExpire
                    | EventKind::WeakenExpire
                    | EventKind::FuryExpire
                    | EventKind::Await
            ) && unit.is_none()
            {
                return Err("Scheduled event needs a unit".into());
            }
            self.push(event)?;
        }
        Ok(())
    }
    pub(crate) fn process(&mut self, event: CombatEvent) -> Result<(), String> {
        match event.kind() {
            EventKind::Start => {
                if self.full.is_some() {
                    let lab = self.full.as_ref().unwrap().lab.is_some();
                    for id in SmallVec::<[UnitId; 8]>::from_slice(&self.players) {
                        self.units.get_mut(id).unwrap().reset(
                            if lab { 0.0 } else { self.time },
                            self.time == 0.0,
                            &self.data,
                            &mut self.rng,
                            false,
                        )?;
                    }
                    self.at(EventKind::Regen, self.time + REGEN, None)?;
                    self.full_start_encounter()?;
                    return Ok(());
                }
                for id in SmallVec::<[UnitId; 8]>::from_slice(&self.players) {
                    self.units.get_mut(id).unwrap().reset(
                        self.time,
                        true,
                        &self.data,
                        &mut self.rng,
                        false,
                    )?;
                }
                self.at(EventKind::Regen, self.time + REGEN, None)?;
                for id in self.enemies.clone().unwrap_or_default() {
                    self.units.get_mut(id).unwrap().reset(
                        self.time,
                        false,
                        &self.data,
                        &mut self.rng,
                        false,
                    )?;
                }
                let mut enrage = CombatEvent::new(EventKind::Enrage, self.time + ENRAGE, None);
                enrage.set_encounter_time(Some(ENRAGE));
                self.push(enrage)?;
                self.apply_setup()?;
                self.check_triggers()?;
                self.start_attacks()?;
            }
            EventKind::Attack => {
                self.auto_attack(event.source().ok_or("Missing attack source")?)?
            }
            EventKind::Cast => {
                self.use_ability(
                    event.source().ok_or("Missing caster")?,
                    event.ability().ok_or("Missing ability")?,
                )?;
            }
            EventKind::Await => {
                self.next_attack(event.source().ok_or("Missing cooldown source")?)?
            }
            EventKind::Cooldown => {}
            EventKind::BuffExpire
            | EventKind::CurseExpire
            | EventKind::WeakenExpire
            | EventKind::FuryExpire => self.step(
                event.source().ok_or("Missing buff source")?,
                &AttributeStep::Expire { time: self.time },
            )?,
            EventKind::StunExpire => {
                let id = event.source().ok_or("Missing stun source")?;
                self.unit_mut(id).stunned = false;
                self.next_attack(id)?;
            }
            EventKind::BlindExpire => {
                let id = event.source().ok_or("Missing blind source")?;
                self.unit_mut(id).blinded = false;
                self.next_attack(id)?;
            }
            EventKind::SilenceExpire => {
                self.unit_mut(event.source().ok_or("Missing silence source")?)
                    .silenced = false
            }
            EventKind::Regen => self.regen()?,
            EventKind::Enrage => self.enrage(event.encounter_time().unwrap_or(ENRAGE))?,
            EventKind::Hot => self.hot(event)?,
            EventKind::Dot => self.dot(event)?,
            EventKind::Respawn => {
                let id = self
                    .players
                    .iter()
                    .copied()
                    .find(|id| Some(self.unit(*id).hid) == event.hrid())
                    .ok_or("Unknown respawning player")?;
                self.unit_mut(id).clear_cc();
                self.step(id, &AttributeStep::Expire { time: self.time })?;
                let unit = self.unit_mut(id);
                unit.attributes.details.current_hitpoints = unit.attributes.details.max_hitpoints;
                unit.attributes.details.current_manapoints = unit.attributes.details.max_manapoints;

                if self.all_players_dead {
                    self.all_players_dead = false;
                    self.start_attacks()?;
                } else {
                    self.next_attack(id)?;
                }
            }
            EventKind::NextEncounter => {
                self.full_start_encounter()?;
            }
        }
        Ok(())
    }
    pub(crate) fn start_attacks(&mut self) -> Result<(), String> {
        for id in self
            .players
            .iter()
            .chain(self.enemies.as_deref().unwrap_or_default())
            .copied()
            .collect::<SmallVec<[UnitId; 8]>>()
        {
            if self.unit(id).alive() {
                self.next_attack(id)?;
            }
        }
        Ok(())
    }
    pub(crate) fn trigger(
        &self,
        trigger: &Trigger,
        source: UnitId,
        target: Option<UnitId>,
        allies: &[UnitId],
        enemies: Option<&[UnitId]>,
    ) -> Result<bool, String> {
        let dep = trigger.dependency;
        let value = match dep {
            TriggerDependency::SelfUnit => self.unit(source).trigger_value(trigger, self.time)?,
            TriggerDependency::Target => {
                let Some(target) = target else {
                    return Ok(false);
                };
                self.unit(target).trigger_value(trigger, self.time)?
            }
            TriggerDependency::Allies | TriggerDependency::Enemies => {
                let values = if dep == TriggerDependency::Allies {
                    allies
                } else {
                    let Some(values) = enemies else {
                        return Ok(false);
                    };
                    values
                };
                let condition = trigger.condition;
                let value = match condition {
                    TriggerCondition::ActiveUnits => {
                        values.iter().filter(|id| self.unit(**id).alive()).count() as f64
                    }
                    TriggerCondition::DeadUnits => values
                        .iter()
                        .filter(|id| self.unit(**id).attributes.details.current_hitpoints <= 0.0)
                        .count() as f64,
                    TriggerCondition::LowestHp => {
                        values.iter().filter(|id| self.unit(**id).alive()).fold(
                            2.0_f64,
                            |min, id| {
                                let details = &self.unit(*id).attributes.details;
                                let current = details.current_hitpoints / details.max_hitpoints;
                                if current < min {
                                    current
                                } else {
                                    min
                                }
                            },
                        ) * 100.0
                    }
                    _ => {
                        let mut total = 0.0;
                        let mut object = false;
                        for id in values.iter().copied().filter(|id| self.unit(*id).alive()) {
                            let value = self.unit(id).trigger_value(trigger, self.time)?;
                            total += value.number;
                            object |= value.object;
                        }
                        return Self::compare(
                            trigger,
                            &Dependency {
                                number: total,
                                active: object || (total != 0.0 && !total.is_nan()),
                                object,
                            },
                        );
                    }
                };
                Dependency {
                    number: value,
                    active: value != 0.0 && !value.is_nan(),
                    object: false,
                }
            }
            _ => return Err("Unknown trigger dependency".into()),
        };
        Self::compare(trigger, &value)
    }
    pub(crate) fn compare(trigger: &Trigger, value: &Dependency) -> Result<bool, String> {
        Ok(match trigger.comparator {
            TriggerComparator::GreaterEqual => value.number >= trigger.value,
            TriggerComparator::LessEqual => value.number <= trigger.value,
            TriggerComparator::Active => value.active,
            TriggerComparator::Inactive => !value.active,
            _ => return Err("Unknown trigger comparator".into()),
        })
    }
    #[cfg(test)]
    pub(crate) fn should_trigger(
        &self,
        id: UnitId,
        last: f64,
        cooldown: f64,
        triggers: &[Trigger],
        ability: bool,
    ) -> Result<bool, String> {
        self.should_trigger_ready(
            id,
            last + cooldown,
            triggers,
            ability,
            triggers.iter().all(|t| t.guaranteed_infallible),
            None,
        )
    }
    fn should_trigger_ready(
        &self,
        id: UnitId,
        ready_at: f64,
        triggers: &[Trigger],
        ability: bool,
        infallible: bool,
        cast: Option<&Ability>,
    ) -> Result<bool, String> {
        let unit = self.unit(id);
        if unit.stunned || (ability && unit.silenced) || ready_at > self.time {
            return Ok(false);
        }
        if triggers.is_empty() {
            return Ok(true);
        }
        let (allies, enemies) = self.side_refs(id);
        let target = self.first_target(enemies);
        let mut active = true;
        // The original loop evaluates all trigger conditions even after one fails.
        for trigger in triggers {
            if !self.trigger(trigger, id, target, allies, enemies)? {
                if cast.is_some_and(|a| self.can_upgrade_buff(id, target, a, trigger)) {
                    continue;
                }
                active = false;
                if infallible {
                    return Ok(false);
                }
            }
        }
        Ok(active)
    }
    pub(crate) fn can_use(&mut self, id: UnitId, mana_cost: f64) -> bool {
        if !self.unit(id).alive() {
            return false;
        }
        let oom = self.unit(id).attributes.details.current_manapoints < mana_cost;
        if self.unit(id).player {
            self.emit(ResultOp::Oom(id, oom));
        }
        !oom
    }
    pub(crate) fn next_attack(&mut self, id: UnitId) -> Result<(), String> {
        // A unit slot cannot be recycled while any queued event references it.
        if self.queue.has_pending_attack(id.slot()) {
            return Ok(());
        }
        let unit = self.unit(id);
        let mut slots: SmallVec<[usize; 8]> = (0..unit.abilities.len())
            .filter(|&i| unit.abilities[i].is_some())
            .collect();
        if unit.player {
            slots.sort_by_key(|&i| unit.abilities[i].as_ref().unwrap().cooldown <= 0.0);
        }
        for index in slots {
            // Trigger evaluation only reads state. Copy the scalars needed by
            // scheduling rather than cloning every ability, effect and trigger.
            let (triggered, mana_cost, cast, charged, cooldown_on_start) = {
                let unit = self.unit(id);
                let Some(ability) = unit.abilities[index].as_ref() else {
                    continue;
                };
                let haste = unit.attributes.details.combat_stats.ability_haste;
                let cd = if haste > 0.0 {
                    ability.cooldown * 100.0 / (100.0 + haste)
                } else {
                    ability.cooldown
                };
                (
                    self.should_trigger_ready(
                        id,
                        ability.last_used + cd,
                        &ability.triggers,
                        true,
                        ability.triggers_infallible,
                        Some(ability),
                    )?,
                    ability.mana_cost,
                    ability.cast,
                    ability.charged,
                    ability.cooldown_on_start(),
                )
            };
            if triggered {
                if !self.can_use(id, mana_cost) {
                    break;
                }
                let cast = cast / (1.0 + self.unit(id).attributes.details.combat_stats.cast_speed);
                if cooldown_on_start {
                    self.unit_mut(id).abilities[index]
                        .as_mut()
                        .unwrap()
                        .last_used = self.time;
                }
                if charged {
                    self.unit_mut(id).charging_until = Some(self.time + cast);
                }
                let mut event = CombatEvent::new(EventKind::Cast, self.time + cast, Some(id));
                event.set_ability(Some(index));
                self.push(event)?;
                self.unit_mut(id).out_of_mana = false;
                return Ok(());
            }
        }
        if self.side_refs(id).1.is_none() {
            return Ok(());
        }
        if !self.unit(id).blinded {
            self.at(
                EventKind::Attack,
                self.time
                    + self
                        .unit(id)
                        .attributes
                        .details
                        .combat_stats
                        .attack_interval,
                Some(id),
            )?;
        } else {
            self.unit_mut(id).out_of_mana = true;
        }
        Ok(())
    }
    pub(crate) fn check_triggers(&mut self) -> Result<(), String> {
        let mut snapshot = std::mem::take(&mut self.trigger_snapshot);
        let result = self.check_triggers_with_snapshot(&mut snapshot);
        // Restore reusable storage on both success and evaluation errors.
        snapshot.clear();
        self.trigger_snapshot = snapshot;
        result
    }

    fn check_triggers_with_snapshot(&mut self, snapshot: &mut Vec<UnitId>) -> Result<(), String> {
        for _ in 0..10_000 {
            let mut used = false;
            // Consumption changes unit state and queues later events; it does
            // not change either roster. Keep the original per-side alive
            // snapshot and order, reusing its storage instead of cloning sides.
            for enemy_side in [false, true] {
                snapshot.clear();
                let side = if enemy_side {
                    self.enemies.as_deref().unwrap_or_default()
                } else {
                    &self.players
                };
                snapshot.extend(
                    side.iter()
                        .copied()
                        .filter(|id| self.unit(*id).has_consumables && self.unit(*id).alive()),
                );
                for &id in snapshot.iter() {
                    if !self.unit(id).alive() {
                        return Err("Checking triggers for a dead unit".into());
                    }
                    for drink in [false, true] {
                        let mut next = 0;
                        while let Some(index) = self.next_triggered_item(id, drink, next)? {
                            next = index + 1;
                            if self.consume(id, drink, index)? {
                                used = true;
                            }
                        }
                    }
                }
            }
            if !used {
                return Ok(());
            }
        }
        Err("Consumable triggers did not settle".into())
    }
    fn next_triggered_item(
        &self,
        id: UnitId,
        drink: bool,
        from: usize,
    ) -> Result<Option<usize>, String> {
        let unit = self.unit(id);
        if unit.stunned {
            return Ok(None);
        }
        let items = if drink { &unit.drinks } else { &unit.food };
        let stats = &unit.attributes.details.combat_stats;
        for (index, slot) in items.iter().enumerate().skip(from) {
            let Some(item) = slot else { continue };
            let haste = if item.is_food {
                stats.food_haste
            } else {
                stats.drink_concentration
            };
            let ready_at = item.ready_at(unit.attributes.revision, haste);
            if self.should_trigger_ready(
                id,
                ready_at,
                &item.triggers,
                false,
                item.triggers_infallible,
                None,
            )? {
                return Ok(Some(index));
            }
        }
        Ok(None)
    }

    pub(crate) fn consume(
        &mut self,
        id: UnitId,
        drink: bool,
        index: usize,
    ) -> Result<bool, String> {
        if !self.unit(id).alive() {
            return Ok(false);
        }
        let item = (if drink {
            &self.unit(id).drinks
        } else {
            &self.unit(id).food
        })[index]
            .as_ref()
            .unwrap()
            .definition();
        let time = self.time;
        let unit = self.unit_mut(id);
        (if drink {
            &mut unit.drinks
        } else {
            &mut unit.food
        })[index]
            .as_mut()
            .unwrap()
            .last_used = time;
        let stats = &self.unit(id).attributes.details.combat_stats;
        let concentration = stats.drink_concentration;
        let food_haste = stats.food_haste;
        let mut cd = item.cooldown;
        if concentration > 0.0 && item.is_drink {
            cd /= 1.0 + concentration;
        } else if food_haste > 0.0 && item.is_food {
            cd /= 1.0 + food_haste;
        }
        self.at(EventKind::Cooldown, self.time + cd, None)?;
        self.emit(ResultOp::Consume(id, item.hid));
        if item.recovery == 0.0 {
            if item.hp > 0.0 {
                let value = self.unit_mut(id).add_hp(item.hp);
                self.emit(ResultOp::Hp(id, item.hid, value));
            }
            if item.mp > 0.0 {
                let value = self.unit_mut(id).add_mp(item.mp);
                self.emit(ResultOp::Mp(id, item.hid, value));
                if self.unit(id).out_of_mana {
                    self.at(EventKind::Await, self.time, Some(id))?;
                }
            }
        } else {
            let mut event = CombatEvent::new(EventKind::Hot, self.time + HOT, Some(id));
            event.set_consumable(Some((drink, index)));
            event.set_ticks(Some(item.recovery / HOT));
            event.set_tick(Some(1.0));
            self.push(event)?;
        }
        for buff in &item.buffs {
            let mut buff = buff.clone();
            if concentration > 0.0 && item.is_drink {
                buff.ratio_boost *= 1.0 + concentration;
                buff.flat_boost *= 1.0 + concentration;
                buff.duration /= 1.0 + concentration;
            }
            self.buff(id, &[buff.clone()], Some(self.time))?;
            self.at(EventKind::BuffExpire, self.time + buff.duration, Some(id))?;
        }
        Ok(true)
    }
    pub(crate) fn hot(&mut self, mut event: CombatEvent) -> Result<(), String> {
        let id = event.source().ok_or("Missing HOT source")?;
        let (drink, index) = event.consumable().ok_or("Missing consumable")?;
        let item = (if drink {
            &self.unit(id).drinks
        } else {
            &self.unit(id).food
        })[index]
            .as_ref()
            .ok_or("Unknown consumable")?
            .definition();
        let tick = event.tick().ok_or("Missing HOT tick")?;
        let ticks = event.ticks().ok_or("Missing HOT ticks")?;
        if item.hp > 0.0 {
            let value = self
                .unit_mut(id)
                .add_hp(combat_math::tick_value(item.hp, ticks, tick));
            self.emit(ResultOp::Hp(id, item.hid, value));
        }
        if item.mp > 0.0 {
            let value = self
                .unit_mut(id)
                .add_mp(combat_math::tick_value(item.mp, ticks, tick));
            self.emit(ResultOp::Mp(id, item.hid, value));
            if self.unit(id).out_of_mana {
                self.at(EventKind::Await, self.time, Some(id))?;
            }
        }
        if tick < ticks {
            event.time = self.time + HOT;
            event.set_tick(Some(tick + 1.0));
            self.push(event)?;
        }
        Ok(())
    }
    pub(crate) fn dot(&mut self, mut event: CombatEvent) -> Result<(), String> {
        let target = event.target().ok_or("Missing DOT target")?;
        let source = event.source_ref().ok_or("Missing DOT source ref")?;
        let tick = event.tick().ok_or("Missing DOT tick")?;
        let ticks = event.ticks().ok_or("Missing DOT ticks")?;
        let damage =
            combat_math::tick_value(event.amount().ok_or("Missing DOT damage")?, ticks, tick)
                .min(self.unit(target).attributes.details.current_hitpoints);
        self.unit_mut(target).attributes.details.current_hitpoints -= damage;
        self.emit(ResultOp::Attack {
            source,
            target,
            ability: 2,
            hit: Hit::Damage(damage),
        });
        if tick < ticks {
            event.time = self.time + DOT;
            event.set_tick(Some(tick + 1.0));
            self.push(event)?;
        }
        if self.unit(target).player {
            self.full_log(None, target, "damageOverTime", damage, false);
        }
        self.death_if_zero(target);
        self.check_end()?;
        Ok(())
    }
    pub(crate) fn regen(&mut self) -> Result<(), String> {
        for id in SmallVec::<[UnitId; 8]>::from_slice(&self.players) {
            if !self.unit(id).alive() {
                continue;
            }
            let unit = self.unit(id);
            let details = &unit.attributes.details;
            let hp = (details.max_hitpoints * details.combat_stats.hp_regen_per10).floor();
            let mp = (details.max_manapoints * details.combat_stats.mp_regen_per10).floor();
            let has_mana_spring = unit
                .attributes
                .combat_buff("/buff_uniques/mana_spring")
                .is_some();
            let base_mp = if has_mana_spring {
                (details.max_manapoints * unit.attributes.mp_regen_per10_without_mana_spring)
                    .floor()
            } else {
                0.0
            };
            let hp = self.unit_mut(id).add_hp(hp);
            self.emit(ResultOp::Hp(id, 3, hp));
            let mp = self.unit_mut(id).add_mp(mp);
            if has_mana_spring {
                let base_added = base_mp.min(mp).max(0.0);
                let spring_added = mp - base_added;
                self.emit(ResultOp::Mp(id, 3, base_added));
                if spring_added > 0.0 {
                    self.emit(ResultOp::Mp(id, self.mana_spring_id, spring_added));
                }
            } else {
                self.emit(ResultOp::Mp(id, 3, mp));
            }
            if self.unit(id).out_of_mana {
                self.at(EventKind::Await, self.time, Some(id))?;
            }
        }
        self.at(EventKind::Regen, self.time + REGEN, None)
    }
    pub(crate) fn enrage(&mut self, elapsed: f64) -> Result<(), String> {
        let Some(enemies) = self.enemies.clone() else {
            return Ok(());
        };
        for id in self.live(&enemies) {
            let stack = (elapsed / self.unit(id).enrage_time).floor().min(10.0);
            if stack <= 0.0 {
                continue;
            }
            let damage = self.make_buff("enrage_damage", "damage", stack * 0.1, 0.0, ENRAGE);
            let accuracy = self.make_buff("enrage_accuracy", "accuracy", stack * 0.1, 0.0, ENRAGE);
            self.buff(id, &[damage, accuracy], None)?;
            self.max_enrage = self.max_enrage.max(stack);
        }
        let mut event = CombatEvent::new(EventKind::Enrage, self.time + ENRAGE, None);
        event.set_encounter_time(Some(elapsed + ENRAGE));
        self.push(event)
    }
    pub(crate) fn make_buff(
        &self,
        unique: &str,
        kind: &str,
        ratio: f64,
        flat: f64,
        duration: f64,
    ) -> CombatBuff {
        CombatBuff {
            instance: None,
            unique_hrid: self.strings.text(self.strings.intern(match unique {
                "fury_accuracy" => "/buff_uniques/fury_accuracy",
                "fury_damage" => "/buff_uniques/fury_damage",
                "curse" => "/buff_uniques/curse",
                "weaken" => "/buff_uniques/weaken",
                "enrage_damage" => "/buff_uniques/enrage_damage",
                "enrage_accuracy" => "/buff_uniques/enrage_accuracy",
                "shared" => "/buff_uniques/shared",
                "test" => "/buff_uniques/test",
                _ => unreachable!("Unknown runtime buff"),
            })),
            type_hrid: self.strings.text(self.strings.intern(match kind {
                "damage_taken" => "/buff_types/damage_taken",
                "damage" => "/buff_types/damage",
                "accuracy" => "/buff_types/accuracy",
                _ => unreachable!("Unknown runtime buff type"),
            })),
            ratio_boost: ratio,
            flat_boost: flat,
            duration,
            start_time: None,
        }
    }
    pub(crate) fn death_if_zero(&mut self, id: UnitId) {
        if self.unit(id).attributes.details.current_hitpoints == 0.0 {
            self.clear_unit(id);
            self.emit(ResultOp::Death(id));
        }
    }
    pub(crate) fn check_end(&mut self) -> Result<bool, String> {
        if let Some(enemies) = &self.enemies {
            let begin = self.full.as_ref().map_or(0.0, |full| full.encounter_start);
            let mut any_alive = false;
            for &id in enemies {
                let unit = self.units.get_mut(id).expect("valid runtime identity");
                if unit.alive() {
                    any_alive = true;
                } else if unit.experience_rate == 0.0 {
                    let elapsed = (self.time - begin).min(unit.enrage_time);
                    unit.experience_rate = 1.0 + elapsed / unit.enrage_time;
                }
            }
            if !any_alive {
                let experience: f64 = enemies
                    .iter()
                    .map(|id| {
                        let unit = self.unit(*id);
                        unit.attributes.experience * unit.experience_rate
                    })
                    .sum();
                self.queue
                    .clear_matching(|event| event.kind() == EventKind::Attack);
                self.at(EventKind::NextEncounter, self.time + 3.0 * SECOND, None)?;
                for index in 0..self.players.len() {
                    let id = self.players[index];
                    self.emit(ResultOp::Experience(
                        id,
                        experience / self.players.len() as f64,
                    ));
                }
                self.enemies = None;
                if let Some(full) = &mut self.full {
                    if let Some(zone) = &full.zone {
                        if zone.dungeon {
                            full.result
                                .alive(&format!("#{}", zone.killed - 1), false, self.time);
                            if zone.killed > zone.max_waves {
                                full.result.dungeon_finished(self.time);
                            }
                        }
                    }
                }
                self.emit(ResultOp::Encounter);
            }
        }
        for index in 0..self.players.len() {
            let id = self.players[index];
            if !self.unit(id).alive()
                && !self.queue.events().iter().any(|event| {
                    event.kind() == EventKind::Respawn && event.hrid() == Some(self.unit(id).hid)
                })
            {
                if self
                    .full
                    .as_ref()
                    .is_none_or(|full| full.zone.as_ref().is_some_and(|zone| !zone.dungeon))
                {
                    let mut event =
                        CombatEvent::new(EventKind::Respawn, self.time + 150.0 * SECOND, None);
                    event.set_hrid(Some(self.unit(id).hid));
                    self.push(event)?;
                }
                self.emit(ResultOp::Oom(id, false));
            }
        }
        if !self.players.iter().any(|&id| self.unit(id).alive()) {
            if self
                .full
                .as_ref()
                .is_some_and(|full| full.zone.as_ref().is_some_and(|zone| zone.dungeon))
            {
                let full = self.full.as_mut().unwrap();
                full.result.wipe_events.push(crate::result::WipeRecord {
                    simulation_time: self.time,
                    logs: full.logs.drain(..).collect(),
                    wave: full.zone.as_ref().unwrap().killed - 1,
                });
                for kind in [
                    EventKind::Attack,
                    EventKind::Cast,
                    EventKind::Dot,
                    EventKind::Hot,
                    EventKind::Regen,
                    EventKind::Enrage,
                    EventKind::StunExpire,
                    EventKind::BlindExpire,
                    EventKind::SilenceExpire,
                    EventKind::Await,
                ] {
                    self.queue.clear_matching(|event| event.kind() == kind);
                }
                self.enemies = None;
                self.at(EventKind::Start, self.time + 3e9, None)?;
            }
            self.queue
                .clear_matching(|event| event.kind() == EventKind::Attack);
            // JS removes attacks first, then casts from the resulting heap.
            // Combining the predicates changes equal-time event ordering.
            self.queue
                .clear_matching(|event| event.kind() == EventKind::Cast);
            self.all_players_dead = true;
        }
        let ended = self.enemies.is_none() || self.all_players_dead;
        if self.full.as_ref().is_some_and(|full| {
            full.lab.is_some() && (self.time - full.encounter_start > 120e9 || ended)
        }) {
            let success = self.enemies.is_none();
            let full = self.full.as_mut().unwrap();
            if let Some(stats) = &mut full.labyrinth_stats {
                let duration = (self.time - full.encounter_start).max(0.0);
                if stats.completed == 0 || duration < stats.min_duration {
                    stats.min_duration = duration;
                }
                stats.max_duration = stats.max_duration.max(duration);
                stats.completed += 1;
                stats.last_end = self.time;
                if success {
                    stats.successes += 1;
                } else if self.all_players_dead {
                    stats.deaths += 1;
                } else {
                    stats.timeouts += 1;
                }
            }
            self.enemies = None;
            self.queue.clear();
            self.at(EventKind::Start, self.time, None)?;
            return Ok(true);
        }
        Ok(ended)
    }
    fn lowest_hp_ally(&self, allies: &[UnitId]) -> Option<UnitId> {
        let mut target = None;
        for &id in allies {
            if self.unit(id).alive()
                && target.is_none_or(|previous| {
                    let current = &self.unit(id).attributes.details;
                    let previous = &self.unit(previous).attributes.details;
                    current.current_hitpoints / current.max_hitpoints
                        < previous.current_hitpoints / previous.max_hitpoints
                })
            {
                target = Some(id);
            }
        }
        target
    }
    pub(crate) fn parry(&mut self, targets: &[UnitId]) -> Option<UnitId> {
        let mut attempts = 0;
        for &id in targets {
            let unit = self.unit(id);
            let chance = unit.attributes.details.combat_stats.parry;
            if unit.alive() && chance > 0.0 {
                if self.rng.next_f64() < chance {
                    if let Some(ally) = self.lowest_hp_ally(targets) {
                        let restored = self.unit_mut(ally).add_hp(100.0);
                        if restored > 0.0 {
                            self.emit(ResultOp::Hp(ally, 1, restored)); // parry
                        }
                    }
                    return Some(id);
                }
                attempts += 1;
                if attempts == 5 {
                    break;
                }
            }
        }
        None
    }
    pub(crate) fn threat_target(&mut self, targets: &[UnitId]) -> Result<UnitId, String> {
        let total: f64 = targets
            .iter()
            .map(|id| self.unit(*id).attributes.details.combat_stats.threat)
            .sum();
        let value = self.rng.next_f64() * total;
        let mut cumulative = 0.0;
        for id in targets {
            let threat = self.unit(*id).attributes.details.combat_stats.threat;
            cumulative += threat;
            if value >= cumulative - threat && value < cumulative {
                return Ok(*id);
            }
        }
        Err("Threat selection found no target".into())
    }
    pub(crate) fn attack(
        &mut self,
        source: UnitId,
        target: UnitId,
        effect: Option<&AbilityEffect>,
        mode: AttackMode,
    ) -> Result<AttackResult, String> {
        let result = {
            let (source, target) = self
                .units
                .pair_mut(source, target)
                .ok_or("Invalid attack identities")?;
            combat_math::attack_with_power(source, target, effect, mode, &mut self.rng, |v| {
                self.rating_powers.power(v)
            })?
        };
        if !matches!(mode, AttackMode::Counter | AttackMode::Echo) {
            self.test_hit_buffs(source, target, &result)?;
        }
        Ok(result)
    }
    fn test_buff(
        &self,
        unique: &str,
        kind: &str,
        ratio: f64,
        flat: f64,
        duration: f64,
    ) -> CombatBuff {
        CombatBuff {
            instance: None,
            unique_hrid: format!("/buff_uniques/{unique}").into(),
            type_hrid: format!("/buff_types/{kind}").into(),
            ratio_boost: ratio,
            flat_boost: flat,
            duration,
            start_time: None,
        }
    }
    fn test_hit_buffs(
        &mut self,
        source: UnitId,
        target: UnitId,
        _result: &AttackResult,
    ) -> Result<(), String> {
        let fortify = self.unit(target).attributes.details.combat_stats.fortify;
        if self.unit(source).player != self.unit(target).player
            && fortify > 0.0
            && self.unit(target).alive()
        {
            let time = self.time;
            let unit = self.unit_mut(target);
            unit.fortify_stacks = (if unit.fortify_until > time {
                unit.fortify_stacks
            } else {
                0
            } + 1)
                .min(3);
            unit.fortify_until = time + 5.0 * SECOND;
            let ratio = fortify * f64::from(unit.fortify_stacks);
            let buffs: Vec<_> = [
                "armor",
                "water_resistance",
                "nature_resistance",
                "fire_resistance",
            ]
            .iter()
            .map(|stat| {
                self.test_buff(
                    &format!("talisman_fortify_{stat}"),
                    stat,
                    ratio,
                    0.0,
                    5.0 * SECOND,
                )
            })
            .collect();
            self.buff(target, &buffs, Some(time))?;
            self.at(EventKind::BuffExpire, time + 5.0 * SECOND, Some(target))?;
        }
        if let Some(expose) = self
            .unit(target)
            .attributes
            .combat_buff("/buff_uniques/provoke_expose")
        {
            let ratio = (expose.ratio_boost
                * self
                    .unit(target)
                    .attributes
                    .details
                    .overall_resistance()
                    .max(0.0)
                / 100.0)
                .min(0.5);
            let buffs: Vec<_> = [
                "armor",
                "water_resistance",
                "nature_resistance",
                "fire_resistance",
            ]
            .iter()
            .map(|stat| {
                self.test_buff(
                    &format!("provoke_exposed_{stat}"),
                    stat,
                    -ratio,
                    0.0,
                    6.0 * SECOND,
                )
            })
            .collect();
            for buff in buffs {
                self.apply_ability_buff(target, source, buff)?;
            }
            self.at(
                EventKind::BuffExpire,
                self.time + 6.0 * SECOND,
                Some(source),
            )?;
        }
        Ok(())
    }
    pub(crate) fn record_attack(
        &mut self,
        source: UnitId,
        target: UnitId,
        ability: u32,
        result: &AttackResult,
    ) {
        self.emit(ResultOp::Attack {
            source,
            target,
            ability,
            hit: if result.did_hit {
                Hit::Damage(result.damage_done)
            } else {
                Hit::Miss
            },
        });
    }
    pub(crate) fn record_returns(
        &mut self,
        source: UnitId,
        target: UnitId,
        result: &AttackResult,
        resources: bool,
        logs: bool,
    ) {
        if resources && result.life_steal_heal > 0.0 {
            self.emit(ResultOp::Hp(source, 4, result.life_steal_heal));
        }
        if resources && result.mana_leech_mana > 0.0 {
            self.emit(ResultOp::Mp(source, 5, result.mana_leech_mana));
        }
        if result.thorn_damage_done > 0.0 {
            if logs && self.unit(source).player {
                self.full_log(
                    Some(target),
                    source,
                    result.thorn_type.label(),
                    result.thorn_damage_done,
                    false,
                );
            }
            self.emit(ResultOp::Attack {
                source: target,
                target: source,
                ability: result.thorn_type.id(),
                hit: Hit::Damage(result.thorn_damage_done),
            });
        }
        if logs && result.retaliation_damage_done > 0.0 && self.unit(source).player {
            self.full_log(
                Some(target),
                source,
                "retaliation",
                result.retaliation_damage_done,
                false,
            );
        }
        if self
            .unit(target)
            .attributes
            .details
            .combat_stats
            .retaliation
            > 0.0
        {
            self.emit(ResultOp::Attack {
                source: target,
                target: source,
                ability: 7,
                hit: if result.retaliation_damage_done > 0.0 {
                    Hit::Damage(result.retaliation_damage_done)
                } else {
                    Hit::Miss
                },
            });
        }
    }
    fn stack_debuff(&mut self, unit: UnitId, kind: EventKind, per_hit: f64) -> Result<(), String> {
        let key = match kind {
            EventKind::CurseExpire => "/buff_uniques/curse",
            EventKind::WeakenExpire => "/buff_uniques/weaken",
            _ => unreachable!("unsupported stacking debuff"),
        };
        let current = self
            .unit(unit)
            .attributes
            .combat_buff(key)
            .filter(|b| {
                b.start_time
                    .is_some_and(|start| start + b.duration > self.time)
            })
            .map_or(0.0, CombatBuff::strength);
        // Cap this source's contribution without reducing a stronger existing debuff.
        let amount = current.max((current + per_hit).min(5.0 * per_hit));
        let buff = if kind == EventKind::CurseExpire {
            self.make_buff("curse", "damage_taken", 0.0, amount, STACK_DURATION)
        } else {
            self.make_buff("weaken", "damage", -amount, 0.0, STACK_DURATION)
        };
        self.queue
            .clear_matching(|event| event.kind() == kind && event.source() == Some(unit));
        self.buff(unit, &[buff], Some(self.time))?;
        let mut event = CombatEvent::new(kind, self.time + STACK_DURATION, Some(unit));
        event.set_amount(Some(amount));
        self.push(event)
    }

    pub(crate) fn stacks(
        &mut self,
        source: UnitId,
        target: UnitId,
        result: &AttackResult,
        skill: bool,
    ) -> Result<(), String> {
        let curse = self.unit(source).attributes.details.combat_stats.curse;
        if result.did_hit && curse > 0.0 {
            self.stack_debuff(target, EventKind::CurseExpire, curse)?;
        }
        let fury = self.unit(source).attributes.details.combat_stats.fury;
        if fury > 0.0 {
            let amount = self
                .queue
                .events()
                .iter()
                .find(|event| {
                    event.kind() == EventKind::FuryExpire && event.source() == Some(source)
                })
                .and_then(|event| event.amount())
                .unwrap_or(0.0);
            self.queue.clear_matching(|event| {
                event.kind() == EventKind::FuryExpire && event.source() == Some(source)
            });
            let amount = if result.did_hit {
                (amount + 1.0).min(5.0)
            } else {
                amount / 2.0
            };
            if amount > 0.0 {
                let mut event = CombatEvent::new(
                    EventKind::FuryExpire,
                    self.time + STACK_DURATION,
                    Some(source),
                );
                event.set_amount(Some(amount));
                self.push(event)?;
                self.buff(
                    source,
                    &[
                        self.make_buff(
                            "fury_accuracy",
                            "accuracy",
                            amount * fury,
                            0.0,
                            STACK_DURATION,
                        ),
                        self.make_buff("fury_damage", "damage", amount * fury, 0.0, STACK_DURATION),
                    ],
                    Some(self.time),
                )?;
            } else {
                self.step(
                    source,
                    &AttributeStep::Remove {
                        keys: vec![
                            "/buff_uniques/fury_accuracy".into(),
                            "/buff_uniques/fury_damage".into(),
                        ],
                    },
                )?;
            }
        }
        let weaken = self.unit(target).attributes.details.combat_stats.weaken;
        if weaken > 0.0 {
            if skill {
                self.unit_mut(source).weaken_expire = Some(self.time + STACK_DURATION);
            }
            self.stack_debuff(source, EventKind::WeakenExpire, weaken)?;
        }
        Ok(())
    }
    pub(crate) fn auto_attack(&mut self, original: UnitId) -> Result<(), String> {
        let (_, targets) = self.sides(original);
        let Some(targets) = targets else {
            return Ok(());
        };
        let alive = self.live(&targets);
        for (index, id) in alive.iter().enumerate() {
            let mut target = *id;
            if !self.unit(original).player && alive.len() > 1 {
                target = self.threat_target(&alive)?;
            }
            let mut source = original;
            let parry = self.parry(&targets);
            if let Some(value) = parry {
                target = source;
                source = value;
            }
            let mode = if parry.is_some() {
                AttackMode::Counter
            } else if Some(&target) == alive.last() {
                AttackMode::LastAuto
            } else {
                AttackMode::Normal
            };
            let result = self.attack(source, target, None, mode)?;
            if self.unit(target).player && result.did_hit && result.damage_done > 0.0 {
                self.full_log(
                    Some(source),
                    target,
                    "autoAttack",
                    result.damage_done,
                    result.is_crit,
                );
            }
            let mayhem =
                self.unit(source).attributes.details.combat_stats.mayhem > self.rng.next_f64();
            if parry.is_none() {
                self.stacks(source, target, &result, false)?;
            }
            if !mayhem || result.did_hit || index == alive.len() - 1 {
                self.record_attack(source, target, if parry.is_some() { 1 } else { 0 }, &result);
            }
            self.record_returns(source, target, &result, true, true);
            self.death_if_zero(target);
            if self.unit(source).attributes.details.current_hitpoints == 0.0
                && (result.thorn_damage_done != 0.0 || result.retaliation_damage_done != 0.0)
            {
                self.death_if_zero(source);
                break;
            }
            if mayhem && !result.did_hit {
                continue;
            }
            if !result.did_hit
                || parry.is_some()
                || self.unit(source).attributes.details.combat_stats.pierce <= self.rng.next_f64()
            {
                break;
            }
        }
        if !self.check_end()? {
            self.next_attack(original)?;
        }
        Ok(())
    }
    pub(crate) fn use_ability(&mut self, mut source: UnitId, index: usize) -> Result<bool, String> {
        self.unit_mut(source).charging_until = None;
        let ability = self
            .unit(source)
            .abilities
            .get(index)
            .and_then(Option::as_ref)
            .ok_or("Unknown cast ability")?
            .clone();
        if !self.can_use(source, ability.mana_cost) {
            return Ok(false);
        }
        let time = self.time;
        let unit = self.unit_mut(source);
        if unit.player {
            if let Some((_, value)) = unit
                .mana_costs
                .iter_mut()
                .find(|(key, _)| key == &ability.hrid)
            {
                *value += ability.mana_cost;
            } else {
                unit.mana_costs
                    .push((ability.hrid.clone(), ability.mana_cost));
            }
        }
        unit.attributes.details.current_manapoints -= ability.mana_cost;
        if !ability.cooldown_on_start() {
            unit.abilities[index].as_mut().unwrap().last_used = time;
        }
        let stats = &unit.attributes.details.combat_stats;
        let (blaze, bloom) = (stats.blaze, stats.bloom);
        // Both rolls precede the first effect, which may itself consume RNG.
        let blaze = (blaze > 0.0 && self.rng.next_f64() < blaze).then(|| self.blaze.clone());
        let bloom = (bloom > 0.0 && self.rng.next_f64() < bloom).then(|| self.bloom.clone());
        let echo = self.unit(source).attributes.details.combat_stats.echo;
        let echoed = echo > 0.0 && self.rng.next_f64() < echo;
        let cast_ability = ability.clone();

        for ability in [Some(ability), blaze, bloom].into_iter().flatten() {
            let mut damage_dealt = 0.0;
            for effect in &ability.effects {
                match effect.kind {
                    EffectKind::Buff => {
                        self.ability_buff(source, &ability, effect, damage_dealt)?
                    }
                    EffectKind::Damage => {
                        let mode = if ability.hrid == "blaze" {
                            AttackMode::Blaze
                        } else {
                            AttackMode::Normal
                        };
                        damage_dealt = self.ability_damage(source, &ability, effect, mode)?;
                    }
                    EffectKind::Heal => self.ability_heal(source, &ability, effect, false)?,
                    EffectKind::Revive => self.ability_heal(source, &ability, effect, true)?,
                    EffectKind::SpendHp => {
                        if effect.target != EffectTarget::SelfUnit {
                            return Err("Unsupported spend HP target".into());
                        }
                        let spent = (self.unit(source).attributes.details.current_hitpoints
                            * effect.spend_hp_ratio)
                            .floor();
                        self.unit_mut(source).attributes.details.current_hitpoints -= spent;
                        self.emit(ResultOp::HpSpent(source, ability.hid, spent));
                    }
                    EffectKind::Promote => {
                        let Some(slot) = self
                            .enemies
                            .as_ref()
                            .and_then(|enemies| enemies.iter().position(|&id| id == source))
                        else {
                            continue;
                        };
                        let pawn = self.unit(source);
                        let UnitInput::Monster(input) = &pawn.case.input else {
                            continue;
                        };
                        let difficulty_tier = pawn.tier;
                        let room_level = input.room_level;
                        let hp = &pawn.attributes.details;
                        let hp_fraction = hp.current_hitpoints / hp.max_hitpoints;
                        let mp_fraction = if hp.max_manapoints > 0.0 {
                            hp.current_manapoints / hp.max_manapoints
                        } else {
                            0.0
                        };
                        let types = [
                            "/monsters/enchanted_rook",
                            "/monsters/enchanted_knight",
                            "/monsters/enchanted_bishop",
                        ];
                        let hrid =
                            types[(self.rng.next_f64() * types.len() as f64).floor() as usize];
                        let case = AttributeCase {
                            input: UnitInput::Monster(MonsterInput {
                                hrid: hrid.into(),
                                difficulty_tier,
                                room_level,
                            }),
                            zone_hrid: None,
                            extra: Value::Null,
                            steps: vec![],
                        };
                        let mut piece = RuntimeUnit::new(case, &self.data)?;
                        piece.hid = self.strings.intern(&piece.hrid);
                        let in_labyrinth =
                            self.full.as_ref().is_some_and(|full| full.lab.is_some());
                        piece.reset(time, false, &self.data, &mut self.rng, in_labyrinth)?;
                        piece.attributes.details.current_hitpoints =
                            hp_fraction * piece.attributes.details.max_hitpoints;
                        piece.attributes.details.current_manapoints =
                            mp_fraction * piece.attributes.details.max_manapoints;
                        self.clear_unit(source);
                        if let Some(full) = &mut self.full {
                            full.result
                                .alive(&self.units.get(source).unwrap().hrid, false, time);
                            full.result.alive(hrid, true, time);
                        }
                        source = self.units.spawn(piece);
                        self.unit_mut(source).assign_buff_identities(source.index());
                        self.enemies.as_mut().unwrap()[slot] = source;
                    }
                    _ => return Err("Unsupported ability effect".into()),
                }
            }
        }
        if echoed {
            for original in &cast_ability.effects {
                let mut effect = original.clone();
                effect.damage_flat *= 0.5;
                effect.damage_ratio *= 0.5;
                effect.armor_damage_ratio *= 0.5;
                effect.overall_resistance_damage_ratio *= 0.5;
                effect.buffs = None;
                effect.dot_ratio = 0.0;
                effect.stun = 0.0;
                effect.blind = 0.0;
                effect.silence = 0.0;
                effect.pierce = 0.0;
                match effect.kind {
                    EffectKind::Damage => {
                        self.ability_damage(source, &cast_ability, &effect, AttackMode::Echo)?;
                    }
                    EffectKind::Heal => self.ability_heal(source, &cast_ability, &effect, false)?,
                    _ => {}
                }
            }
        }
        let ripple = self.unit(source).attributes.details.combat_stats.ripple;
        if ripple > 0.0 && self.rng.next_f64() < ripple {
            let value = self.unit_mut(source).add_mp(10.0);
            self.emit(ResultOp::Mp(source, 6, value));
            let time = self.time;
            for ability in self.unit_mut(source).abilities.iter_mut().flatten() {
                if ability.last_used != 0.0 && ability.last_used + ability.cooldown - time > 0.0 {
                    ability.last_used =
                        (ability.last_used - SECOND * 2.0).max(time - ability.cooldown);
                }
            }
        }
        self.next_attack(source)?;
        // Record the caster's death once, including lethal parries and reflected damage.
        self.death_if_zero(source);
        self.check_end()?;
        Ok(true)
    }
    fn ally_buff(
        &self,
        source: UnitId,
        ability: &Ability,
        value: &crate::actions::EffectBuff,
    ) -> CombatBuff {
        let mut buff = ability.bound_buff(value);
        if ability.special && !value.skill.is_empty() && value.multiplier > 0.0 {
            let level = self
                .unit(source)
                .attributes
                .details
                .skill_level(&value.skill);
            let multiplier = 1.0 + level * value.multiplier;
            buff.flat_boost *= multiplier;
            buff.ratio_boost *= multiplier;
            buff.instance = None;
        }
        buff
    }

    fn can_upgrade_buff(
        &self,
        source: UnitId,
        target: Option<UnitId>,
        ability: &Ability,
        trigger: &Trigger,
    ) -> bool {
        let TriggerCondition::Buff { key, prefix } = trigger.condition else {
            return false;
        };
        if trigger.comparator != TriggerComparator::Inactive {
            return false;
        }
        let recipient = match (trigger.dependency, target) {
            (TriggerDependency::SelfUnit, _) => source,
            (TriggerDependency::Target, Some(id)) => id,
            _ => return false,
        };
        let attributes = &self.unit(recipient).attributes;
        ability.effects.iter().any(|effect| {
            let friendly = matches!(
                effect.target,
                EffectTarget::AllAllies | EffectTarget::SelfUnit
            );
            if friendly != (recipient == source) {
                return false;
            }
            effect.buffs.iter().flatten().any(|value| {
                let unique = value.buff.unique_hrid.as_ref();
                if value.per_damage || !(unique == key || (prefix && unique.starts_with(key))) {
                    return false;
                }
                let Some(current) = attributes.combat_buff(unique) else {
                    return false;
                };
                let strength = if effect.target == EffectTarget::AllAllies {
                    self.ally_buff(source, ability, value).strength()
                } else {
                    value.buff.strength()
                };
                strength > current.strength()
            })
        })
    }

    fn apply_ability_buff(
        &mut self,
        source: UnitId,
        target: UnitId,
        buff: CombatBuff,
    ) -> Result<(), String> {
        self.units
            .get_mut(target)
            .unwrap()
            .attributes
            .add_ability_buff(source.index(), buff, self.time, &self.data)
    }

    pub(crate) fn ability_buff(
        &mut self,
        source: UnitId,
        ability: &Ability,
        effect: &AbilityEffect,
        damage_dealt: f64,
    ) -> Result<(), String> {
        let targets = match effect.target {
            EffectTarget::SelfUnit => smallvec![source],
            EffectTarget::AllAllies => self.live(&self.sides(source).0),
            _ => return Err("Unsupported buff target".into()),
        };
        for target in targets {
            for value in effect.buffs.as_deref().unwrap_or_default() {
                let mut buff = if effect.target == EffectTarget::AllAllies {
                    self.ally_buff(source, ability, value)
                } else {
                    ability.bound_buff(value)
                };
                if value.per_damage {
                    if damage_dealt == 0.0 {
                        continue;
                    }
                    buff.flat_boost *= damage_dealt;
                    buff.instance = None;
                }
                self.apply_ability_buff(source, target, buff)?;
                self.at(
                    EventKind::BuffExpire,
                    self.time + value.buff.duration,
                    Some(target),
                )?;
            }
        }
        Ok(())
    }
    pub(crate) fn ability_damage(
        &mut self,
        source: UnitId,
        ability: &Ability,
        effect: &AbilityEffect,
        mode: AttackMode,
    ) -> Result<f64, String> {
        let mut damage_dealt = 0.0;
        if effect.target != EffectTarget::Enemy && effect.target != EffectTarget::AllEnemies {
            return Err("Unsupported damage target".into());
        }
        let Some(mut targets) = self.sides(source).1 else {
            return Ok(0.0);
        };
        let initial = self.live(&targets);
        let mut avoid: SmallVec<[u32; 8]> = SmallVec::new();
        for (index, initial_target) in initial.iter().enumerate() {
            let parry = if index == 0 && mode == AttackMode::Normal {
                self.parry(&targets)
            } else {
                None
            };
            if let Some(parry) = parry {
                let result = self.attack(parry, source, None, AttackMode::Counter)?;
                self.record_attack(parry, source, 1, &result);
                self.record_returns(parry, source, &result, true, false);
                // Preserve event order by cancelling immediately. The cast records the death.
                if self.unit(source).attributes.details.current_hitpoints == 0.0 {
                    self.clear_unit(source);
                }
                if self.unit(parry).attributes.details.current_hitpoints == 0.0
                    && (result.thorn_damage_done != 0.0 || result.retaliation_damage_done != 0.0)
                {
                    self.death_if_zero(parry);
                }
                break;
            }
            targets.retain(|id| self.unit(*id).alive() && !avoid.contains(&self.unit(*id).hid));
            let mut target = *initial_target;
            if !self.unit(source).player
                && !targets.is_empty()
                && effect.target == EffectTarget::Enemy
            {
                target = self.threat_target(&targets)?;
                avoid.push(self.unit(target).hid);
            }
            if targets.is_empty() {
                break;
            }
            let hit_mode = if index > 0 && mode == AttackMode::Normal {
                AttackMode::Secondary
            } else {
                mode
            };
            let result = self.attack(source, target, Some(effect), hit_mode)?;
            damage_dealt = result.damage_done - result.overkill_damage_done;
            if self.unit(target).player && result.did_hit && result.damage_done > 0.0 {
                self.full_log(
                    Some(source),
                    target,
                    &ability.hrid,
                    result.damage_done,
                    result.is_crit,
                );
            }
            if result.hp_drain > 0.0 {
                self.emit(ResultOp::Hp(source, ability.hid, result.hp_drain));
            }
            if result.did_hit {
                for buff in effect.buffs.as_deref().unwrap_or_default() {
                    self.apply_ability_buff(source, target, buff.buff.clone())?;
                    self.at(
                        EventKind::BuffExpire,
                        self.time + buff.buff.duration,
                        Some(target),
                    )?;
                }
            }
            if effect.dot_ratio > 0.0 && result.damage_done > 0.0 {
                let mut event = CombatEvent::new(EventKind::Dot, self.time + DOT, None);
                event.set_source_ref(Some(source));
                event.set_target(Some(target));
                event.set_amount(Some(result.damage_done * effect.dot_ratio));
                event.set_ticks(Some(effect.dot_duration / DOT));
                event.set_tick(Some(1.0));
                event.set_style(Some(self.strings.intern(&effect.style_hrid)));
                self.push(event)?;
            }
            if result.did_hit {
                for (chance, duration, kind) in [
                    (effect.stun, effect.stun_duration, EventKind::StunExpire),
                    (effect.blind, effect.blind_duration, EventKind::BlindExpire),
                    (
                        effect.silence,
                        effect.silence_duration,
                        EventKind::SilenceExpire,
                    ),
                ] {
                    if chance > 0.0
                        && self.rng.next_f64()
                            < chance * 100.0
                                / (100.0
                                    + self.unit(target).attributes.details.combat_stats.tenacity)
                    {
                        self.apply_cc(target, duration, kind)?;
                    }
                }
            }
            if mode != AttackMode::Echo {
                self.stacks(source, target, &result, true)?;
            }
            self.record_attack(source, target, ability.hid, &result);
            self.record_returns(source, target, &result, false, true);
            self.death_if_zero(target);
            if result.did_hit && effect.pierce > self.rng.next_f64() {
                continue;
            }
            if effect.target == EffectTarget::Enemy {
                break;
            }
        }
        Ok(damage_dealt)
    }
    pub(crate) fn apply_cc(
        &mut self,
        target: UnitId,
        duration: f64,
        kind: EventKind,
    ) -> Result<(), String> {
        let time = self.time + duration;
        let unit = self.unit_mut(target);
        match kind {
            EventKind::StunExpire => {
                unit.stunned = true;
                unit.charging_until = None;
                unit.stun_expire = Some(time);
                self.queue.clear_matching(|event| {
                    event.source() == Some(target)
                        && matches!(
                            event.kind(),
                            EventKind::Attack | EventKind::Cast | EventKind::StunExpire
                        )
                });
            }
            EventKind::BlindExpire => {
                unit.blinded = true;
                unit.blind_expire = Some(time);
                self.queue
                    .clear_matching(|event| event.source() == Some(target) && event.kind() == kind);
                if self.queue.clear_matching(|event| {
                    event.source() == Some(target) && event.kind() == EventKind::Attack
                }) {
                    self.next_attack(target)?;
                }
            }
            EventKind::SilenceExpire => {
                unit.silenced = true;
                unit.charging_until = None;
                unit.silence_expire = Some(time);
                self.queue
                    .clear_matching(|event| event.source() == Some(target) && event.kind() == kind);
                if self.queue.clear_matching(|event| {
                    event.source() == Some(target) && event.kind() == EventKind::Cast
                }) {
                    self.next_attack(target)?;
                }
            }
            _ => return Err("Invalid control expiration".into()),
        }
        self.at(kind, time, Some(target))
    }
    pub(crate) fn ability_heal(
        &mut self,
        source: UnitId,
        ability: &Ability,
        effect: &AbilityEffect,
        revive: bool,
    ) -> Result<(), String> {
        let allies = self.sides(source).0;
        let targets = if revive {
            if effect.target != EffectTarget::DeadAlly {
                return Err("Unsupported revive target".into());
            }
            allies
                .into_iter()
                .find(|id| self.unit(*id).attributes.details.current_hitpoints <= 0.0)
                .into_iter()
                .collect::<SmallVec<[UnitId; 8]>>()
        } else {
            match effect.target {
                EffectTarget::SelfUnit => smallvec![source],
                EffectTarget::AllAllies => self.live(&allies),
                EffectTarget::LowestHpAlly => self.lowest_hp_ally(&allies).into_iter().collect(),
                _ => return Err("Unsupported heal target".into()),
            }
        };
        for target in targets {
            if revive {
                let hrid = self.unit(target).hid;
                self.queue.clear_matching(|event| {
                    event.kind() == EventKind::Respawn && event.hrid() == Some(hrid)
                });
                self.step(target, &AttributeStep::Expire { time: self.time })?;
            }
            let value = combat_math::heal_roll(
                self.units.get(source).expect("valid heal source"),
                effect,
                revive,
                &mut self.rng,
            )?;
            let healed = self.unit_mut(target).add_hp(value);
            if revive {
                let unit = self.unit_mut(target);
                unit.attributes.details.current_manapoints = unit.attributes.details.max_manapoints;
                unit.clear_cc();
            }
            self.emit(ResultOp::Hp(target, ability.hid, healed));
            if revive {
                self.next_attack(target)?;
                if !self.unit(target).player {
                    let hrid = self.unit(target).hrid.clone();
                    if let Some(full) = &mut self.full {
                        full.result.alive(&hrid, true, self.time);
                    }
                }
            }
        }
        Ok(())
    }
}
pub fn encounter_trace(cases: &[EncounterCase], data: Rc<DefinitionSet>) -> Result<Value, String> {
    if cases.len() > 1000
        || cases
            .iter()
            .map(|case| u64::from(case.max_events))
            .sum::<u64>()
            > 100_000
    {
        return Err("Too many encounter cases or event frames".into());
    }
    let mut output = Vec::new();
    for case in cases {
        let mut run = EncounterRun::new(case.clone(), data.clone())?;
        let mut frames = Vec::new();
        while !run.done() {
            frames.extend(run.advance(1000)?);
        }
        output.push(frames);
    }
    Ok(json!(output))
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use crate::actions::Consumable;

    #[test]
    fn repeated_start_preserves_permanent_buff_accumulation() {
        let run = test_run();
        let mut case = run.case.players[0].clone();
        let UnitInput::Player(p) = &mut case.input else {
            unreachable!()
        };
        p.guild_buffs
            .push(run.make_buff("test", "damage", 0.0, 0.25, 0.0));
        let mut u = crate::attributes::AttributeUnit::new(case.input.clone(), &run.data).unwrap();
        for expected in [0.25, 0.5] {
            u.apply(&AttributeStep::Start, &case, &run.data).unwrap();
            let b = u.buffs_snapshot();
            assert_eq!(b.len(), 1);
            assert_eq!(b[0]["flatBoost"], expected);
            assert_eq!(b[0]["key"], "/buff_types/damage");
        }
    }
    #[test]
    fn scheduled_duplicate_stack_events_remain_distinct() {
        let mut run = test_run();
        let spec = ScheduledEvent {
            time: 1.0,
            kind: EventKind::CurseExpire,
            unit: Some(0),
        };
        run.case.scheduled = vec![spec.clone(), spec];
        run.apply_setup().unwrap();
        let id = run.players[0];
        let events: Vec<_> = run
            .queue
            .events()
            .iter()
            .filter(|e| e.kind() == EventKind::CurseExpire && e.source() == Some(id))
            .collect();
        assert_eq!(events.len(), 2);
        assert_ne!(events[0].id, events[1].id);
        assert_eq!(events[0].amount(), None);
        assert_eq!(events[1].amount(), None);
        run.clear_unit(id);
        assert!(run.queue.events().iter().all(|e| e.source() != Some(id)));
    }
    #[test]
    fn shared_buff_refresh_reaches_dead_arena_holders_without_recalculation() {
        let mut run = test_run();
        let first = run.players[0];
        let second = run.enemies.as_ref().unwrap()[0];
        let mut b = run.make_buff("shared", "damage", 0.1, 0.0, 100.0);
        b.instance = Some(123);
        run.buff(first, std::slice::from_ref(&b), Some(0.0))
            .unwrap();
        run.unit_mut(first).attributes.details.current_hitpoints = 0.0;
        let before = serde_json::to_value(&run.unit(first).attributes.details).unwrap();
        let rev = run.unit(first).attributes.revision;
        run.buff(second, &[b], Some(3.0)).unwrap();
        assert_eq!(
            run.unit(first).attributes.buffs_snapshot()[0]["startTime"],
            3.0
        );
        assert_eq!(run.unit(first).attributes.revision, rev);
        assert_eq!(
            serde_json::to_value(&run.unit(first).attributes.details).unwrap(),
            before
        );
    }
    #[test]
    fn known_but_illegal_trigger_combination_is_not_short_circuited() {
        let run = test_run();
        let id = run.players[0];
        let no = test_trigger("self", "current_hp", "greater_than_equal");
        let invalid = test_trigger("self", "number_of_active_units", "is_active");
        assert!(!invalid.guaranteed_infallible);
        assert!(run
            .should_trigger(id, -100.0, 0.0, &[no, invalid], true)
            .unwrap_err()
            .contains("Unknown trigger condition"));
    }
    #[test]
    fn clear_cc_reset_and_expire_restore_unsynced_damage_taken() {
        let mut run = test_run();
        let id = run.players[0];
        let b = run.make_buff("curse", "damage_taken", 0.0, 0.5, 100.0);
        run.buff(id, &[b], Some(0.0)).unwrap();
        run.unit_mut(id).clear_cc();
        assert!(!run.unit(id).attributes.stats_synced);
        let data = run.data.clone();
        run.unit_mut(id)
            .step(&AttributeStep::Reset { time: 1.0 }, &data)
            .unwrap();
        run.unit_mut(id)
            .step(&AttributeStep::Expire { time: 2.0 }, &data)
            .unwrap();
        assert_eq!(
            run.unit(id).attributes.details.combat_stats.damage_taken,
            0.5
        );
    }
    #[test]
    fn ready_cache_retains_nan_and_tracks_input_and_stat_changes() {
        let data=DefinitionSet::parse(&json!({"schemaVersion":1,"sourceSha256":"t","definitions":{"actionDetailMap":{},"abilityDetailMap":{},"combatMonsterDetailMap":{},"itemDetailMap":{"item":{"categoryHrid":"food","consumableDetail":{"cooldownDuration":20,"defaultCombatTriggers":[]}}}}}).to_string(),"t").unwrap();
        let mut c = Consumable::selected(
            &crate::attributes::SelectionInput {
                hrid: "item".into(),
                level: 0.0,
                triggers: None,
            },
            &data,
        )
        .unwrap();
        c.last_used = f64::NAN;
        assert!(c.ready_at(1, 1.0).is_nan());
        c.last_used = 3.0;
        assert_eq!(c.ready_at(1, 1.0), 13.0);
        assert_eq!(c.ready_at(2, 3.0), 8.0);
    }
    #[test]
    fn compact_events_keep_optional_number_states_and_wire_nulls() {
        let run = test_run();
        let mut e = CombatEvent::new(EventKind::Hot, 1.0, None);
        assert_eq!(e.ticks(), None);
        assert_eq!(e.tick(), None);
        e.set_ticks(Some(f64::NAN));
        e.set_tick(Some(-0.0));
        e.set_consumable(Some((true, usize::MAX)));
        assert!(e.ticks().unwrap().is_nan());
        assert_eq!(e.tick().unwrap().to_bits(), (-0.0_f64).to_bits());
        assert_eq!(e.consumable(), Some((true, usize::MAX)));
        e.set_ticks(None);
        e.set_tick(None);
        e.set_consumable(None);
        let v = run.event_snapshot(&e);
        for k in [
            "source",
            "target",
            "sourceRef",
            "ability",
            "consumable",
            "hrid",
            "amount",
            "totalTicks",
            "currentTick",
            "encounterTime",
            "combatStyleHrid",
        ] {
            assert!(v[k].is_null(), "{k}");
        }
        assert_eq!(std::mem::size_of::<Option<UnitId>>(), 8);
        #[cfg(target_pointer_width = "32")]
        assert!(std::mem::size_of::<CombatEvent>() <= 56);
        #[cfg(target_pointer_width = "64")]
        assert!(std::mem::size_of::<CombatEvent>() <= 64);
    }

    #[test]
    fn mana_history_records_initial_false_and_transitions_for_shared_names() {
        let mut run = test_run();
        let player = run.players[0];
        let other = run.enemies.as_ref().unwrap()[0];
        let name = run.unit(player).hrid.clone();
        run.unit_mut(other).hrid.clone_from(&name);
        run.unit_mut(other).hid = run.unit(player).hid;
        let mut result =
            crate::result::SimResult::with_interner(None, None, 1, run.strings.clone());
        for (id, out, time, expected) in [
            (player, false, 1.0, json!([false, 0, 0])),
            (other, false, 2.0, json!([false, 0, 0])),
            (player, true, 3.0, json!([true, 3.0, 0])),
            (other, true, 8.0, json!([true, 3.0, 0])),
            (other, false, 12.0, json!([false, 3.0, 9.0])),
            (player, false, 14.0, json!([false, 3.0, 9.0])),
        ] {
            result.apply(ResultOp::Oom(id, out), &run.units, time);
            let snapshot = result.snapshot();
            let entry = &snapshot["playerRanOutOfManaTime"][name.as_ref()];
            let actual = json!([
                entry["isOutOfMana"],
                entry["startTimeForOutOfMana"],
                entry["totalTimeForOutOfMana"]
            ]);
            assert_eq!(actual.to_string(), expected.to_string());
        }
        assert_eq!(result.snapshot()["playerRanOutOfMana"][name.as_ref()], true);
    }

    #[test]
    fn attack_index_follows_the_heap_after_cancels_and_pops() {
        let mut run = test_run();
        let id = run.players[0];
        run.queue.clear();
        run.at(EventKind::Attack, 3.0, Some(id)).unwrap();
        run.at(EventKind::Cast, 5.0, Some(id)).unwrap();
        run.at(EventKind::Await, 1.0, Some(id)).unwrap();
        assert!(run.queue.has_pending_attack(id.slot()));
        run.queue.clear_matching(|e| e.kind() == EventKind::Cast);
        run.queue.pop();
        assert!(run.queue.has_pending_attack(id.slot()));
        run.queue.pop();
        assert!(!run.queue.has_pending_attack(id.slot()));
        run.at(EventKind::Attack, 4.0, Some(id)).unwrap();
        run.queue.clear();
        assert!(!run.queue.has_pending_attack(id.slot()));
    }

    pub(crate) fn test_run() -> EncounterRun {
        let data = Rc::new(DefinitionSet::parse(&json!({
            "schemaVersion": 1, "sourceSha256": "test", "definitions": {
                "actionDetailMap": {}, "abilityDetailMap": {}, "itemDetailMap": {},
                "achievementTierDetailMap":{},
                "combatStyleDetailMap": {"/combat_styles/smash":{"skillExpMap":{"/skills/attack":true}}},
                "combatMonsterDetailMap": {"/monsters/crab": {
                    "abilities": [], "enrageTime": 60e9,
                    "combatDetails": {"combatStats": {"combatStyleHrids": ["/combat_styles/stab"]}}
                }}
            }
        }).to_string(), "test").unwrap());
        let player: AttributeCase = serde_json::from_value(json!({"input": {
            "kind": "player", "inputVersion": 1, "hrid": "player1",
            "levels": [1,1,1,1,1,1,1], "equipment": [], "houseRooms": [],
            "achievements": {}, "shrines": [0,0,0,0,0], "guildBuffs": [],
            "food": [], "drinks": [], "abilities": [], "debuffOnLevelGap": 0
        }}))
        .unwrap();
        let enemy: AttributeCase = serde_json::from_value(json!({"input": {
            "kind": "monster", "hrid": "/monsters/crab"
        }}))
        .unwrap();
        EncounterRun::new(
            EncounterCase {
                players: vec![player],
                enemies: vec![enemy.clone()],
                seed: 1,
                max_events: 100,
                time_limit: 100e9,
                setup: vec![],
                scheduled: vec![],
            },
            data.clone(),
        )
        .unwrap()
    }

    #[test]
    fn mixed_debuff_strengths_do_not_rescale_previous_hits() {
        for (kind, key) in [
            (EventKind::CurseExpire, "/buff_uniques/curse"),
            (EventKind::WeakenExpire, "/buff_uniques/weaken"),
        ] {
            let mut run = test_run();
            let id = run.players[0];
            for (seconds, per_hit, expected) in [
                (0.0, 0.06, 0.06),
                (1.0, 0.04, 0.10),
                (2.0, 0.10, 0.20),
                (3.0, 0.10, 0.30),
                (14.0, 0.04, 0.30),
                (29.0, 0.04, 0.04),
            ] {
                run.time = seconds * SECOND;
                run.stack_debuff(id, kind, per_hit).unwrap();
                let buff = run.unit(id).attributes.combat_buff(key).unwrap();
                assert!((buff.strength() - expected).abs() < 1e-12);
                assert_eq!(buff.start_time, Some(run.time));
                assert_eq!(
                    run.queue
                        .events()
                        .iter()
                        .filter(|e| e.kind() == kind)
                        .count(),
                    1
                );
            }
        }
    }

    #[test]
    fn fortify_counts_enemy_misses_and_caps_at_three() {
        let mut run = test_run();
        let target = run.players[0];
        let source = run.enemies.as_ref().unwrap()[0];
        run.unit_mut(target).attributes.details.current_hitpoints = 1e6;
        run.unit_mut(source).attributes.details.current_hitpoints = 1e6;
        for _ in 0..5 {
            let details = &mut run.unit_mut(target).attributes.details;
            details.stab_evasion_rating = 1e20;
            details.slash_evasion_rating = 1e20;
            details.smash_evasion_rating = 1e20;
            details.ranged_evasion_rating = 1e20;
            details.magic_evasion_rating = 1e20;
            details.combat_stats.fortify = 0.04;
            let result = run
                .attack(source, target, None, AttackMode::Normal)
                .unwrap();
            assert!(!result.did_hit);
            run.test_hit_buffs(source, target, &result).unwrap();
        }
        assert_eq!(run.unit(target).fortify_stacks, 3);
        let buff = run
            .unit(target)
            .attributes
            .combat_buff("/buff_uniques/talisman_fortify_armor")
            .unwrap();
        assert_eq!(buff.ratio_boost, 0.12);
        assert_eq!(run.unit(target).attributes.details.current_hitpoints, 1e6);
    }

    #[test]
    fn experience_zero_rates_keep_integer_zero() {
        let run = test_run();
        let mut r = crate::result::SimResult::with_interner(None, None, 1, run.strings.clone());
        r.apply(ResultOp::Experience(run.players[0], 2.0), &run.units, 0.0);
        let v = r.snapshot();
        let xp = &v["experienceGained"]["player1"];
        for key in ["stamina", "intelligence", "defense", "ranged", "magic"] {
            assert_eq!(xp[key].to_string(), "0");
        }
        assert_eq!(xp["attack"].to_string(), "1.4");
        assert_eq!(xp["melee"].to_string(), "0.6");
    }

    #[test]
    fn collection_keeps_all_event_roots_and_surviving_shared_buffs() {
        let mut run = test_run();
        let data = run.data.clone();
        let enemy = run.case.enemies[0].clone();
        let player = run.players[0];
        let dot_source = run.enemies.as_ref().unwrap()[0];
        let target = run
            .units
            .spawn(RuntimeUnit::new(enemy.clone(), &data).unwrap());
        let promoted = run
            .units
            .spawn(RuntimeUnit::new(enemy.clone(), &data).unwrap());
        let active = run
            .units
            .spawn(RuntimeUnit::new(enemy.clone(), &data).unwrap());
        let garbage = run
            .units
            .spawn(RuntimeUnit::new(enemy.clone(), &data).unwrap());
        run.enemies = Some(vec![active]);
        run.queue.clear();
        let mut dot = CombatEvent::new(EventKind::Dot, 3e9, None);
        dot.set_source_ref(Some(dot_source));
        dot.set_target(Some(target));
        run.push(dot).unwrap();
        run.at(EventKind::Await, 4e9, Some(promoted)).unwrap();
        let mut buff = run.make_buff("shared", "damage", 0.1, 0.0, 20e9);
        buff.instance = Some(((promoted.index() as u64 + 1) << 32) | 1);
        run.buff(player, &[buff.clone()], Some(1.0)).unwrap();

        run.collect_units();
        for id in [player, active, dot_source, target, promoted] {
            assert!(run.units.get(id).is_some());
        }
        assert!(run.units.get(garbage).is_none());
        run.queue.clear();
        run.collect_units();
        for id in [dot_source, target, promoted] {
            assert!(run.units.get(id).is_none());
        }
        assert_eq!(run.units.iter().count(), 2);
        let replacement = run.units.spawn(RuntimeUnit::new(enemy, &data).unwrap());
        buff.instance = Some(((replacement.index() as u64 + 1) << 32) | 1);
        run.buff(active, &[buff], Some(2.0)).unwrap();
        // Reusing a caster's slot cannot refresh a buff left on a survivor.
        assert_eq!(
            run.unit(player).attributes.buffs_snapshot()[0]["startTime"],
            1.0
        );
    }

    fn test_trigger(dependency: &str, condition: &str, comparator: &str) -> Trigger {
        serde_json::from_value(
            json!({"dependencyHrid": dependency, "conditionHrid": condition,
            "comparatorHrid": comparator, "value": 1e9}),
        )
        .unwrap()
    }

    #[test]
    fn compiled_trigger_errors_keep_original_skip_and_evaluation_order() {
        let mut run = test_run();
        let id = run.players[0];
        let invalid = test_trigger("self", "unknown", "is_active");
        assert!(!run
            .should_trigger(id, 0.0, 10.0, std::slice::from_ref(&invalid), true)
            .unwrap());
        run.unit_mut(id).stunned = true;
        assert!(!run
            .should_trigger(id, -100.0, 0.0, std::slice::from_ref(&invalid), true)
            .unwrap());
        run.unit_mut(id).stunned = false;
        run.unit_mut(id).silenced = true;
        assert!(!run
            .should_trigger(id, -100.0, 0.0, std::slice::from_ref(&invalid), true)
            .unwrap());
        run.unit_mut(id).silenced = false;
        run.enemies = None;
        assert!(!run
            .should_trigger(
                id,
                -100.0,
                0.0,
                &[test_trigger("targeted_enemy", "unknown", "unknown")],
                true
            )
            .unwrap());
        let false_first = test_trigger("self", "current_hp", "greater_than_equal");
        assert!(run
            .should_trigger(id, -100.0, 0.0, &[false_first, invalid], true)
            .unwrap_err()
            .contains("Unknown trigger condition"));
        assert!(run
            .should_trigger(
                id,
                -100.0,
                0.0,
                &[test_trigger("self", "current_hp", "unknown")],
                true
            )
            .unwrap_err()
            .contains("Unknown trigger comparator"));
    }

    #[test]
    fn trigger_snapshot_storage_survives_errors_and_roster_changes() {
        let mut run = test_run();
        let id = run.players[0];
        run.unit_mut(id).attributes.details.current_hitpoints = 10.0;
        run.unit_mut(id).has_consumables = true;
        run.unit_mut(id).food = vec![Some(Consumable::from_definition(
            crate::actions::ConsumableDef {
                hrid: "test".into(),
                hid: 0,
                is_food: true,
                is_drink: false,
                cooldown: 1.0,
                hp: 0.0,
                mp: 0.0,
                recovery: 0.0,
                buffs: vec![],
                triggers: vec![test_trigger("self", "unknown", "is_active")],
                triggers_infallible: false,
            },
            -100.0,
        ))];
        assert!(run.check_triggers().is_err());
        assert!(run.trigger_snapshot.is_empty());
        let capacity = run.trigger_snapshot.capacity();
        assert!(capacity > 0);
        run.unit_mut(id).food.clear();
        run.unit_mut(id).attributes.details.current_hitpoints = 0.0;
        run.enemies = None;
        run.check_triggers().unwrap();
        assert_eq!(run.trigger_snapshot.capacity(), capacity);
        assert!(run.trigger_snapshot.is_empty());
    }

    #[test]
    fn consumable_categories_preserve_cooldown_and_buff_precedence() {
        for (category, food, drink, cooldown) in [
            (json!("/item_categories/food"), true, false, 20.0),
            (json!("/item_categories/drink"), false, true, 10.0),
            (json!("custom/food_and_drink"), true, true, 10.0),
            (json!("seafood"), true, false, 20.0),
            (json!("unknown"), false, false, 40.0),
            (json!("FOOD_DRINK"), false, false, 40.0),
            (Value::Null, false, false, 40.0),
            (json!(42), false, false, 40.0),
        ] {
            let data = DefinitionSet::parse(
                &json!({"schemaVersion": 1, "sourceSha256": "test", "definitions": {
                    "actionDetailMap": {}, "abilityDetailMap": {}, "combatMonsterDetailMap": {},
                    "itemDetailMap": {"test": {"categoryHrid": category,
                        "consumableDetail": {"cooldownDuration": 40, "defaultCombatTriggers": []}}}
                }})
                .to_string(),
                "test",
            )
            .unwrap();
            let selection = serde_json::from_value(json!({"hrid": "test"})).unwrap();
            let mut item = Consumable::selected(&selection, &data).unwrap();
            assert_eq!((item.is_food, item.is_drink), (food, drink));

            // Trigger eligibility prefers food haste, even when the category
            // also matches drink. Actual consumption gives drink precedence.
            let mut run = test_run();
            let id = run.players[0];
            let stats = &mut run.unit_mut(id).attributes.details.combat_stats;
            stats.food_haste = 1.0;
            stats.drink_concentration = 3.0;
            item.last_used = 0.0;
            run.unit_mut(id).has_consumables = true;
            run.unit_mut(id).food = vec![Some(item.clone())];
            run.time = 15.0;
            run.check_triggers().unwrap();
            assert_eq!(
                run.unit(id).food[0].as_ref().unwrap().last_used,
                if food { 0.0 } else { 15.0 }
            );

            let mut run = test_run();
            let id = run.players[0];
            let stats = &mut run.unit_mut(id).attributes.details.combat_stats;
            stats.food_haste = 1.0;
            stats.drink_concentration = 3.0;
            item.definition_mut().buffs = vec![run.make_buff("test", "damage", 0.25, 4.0, 80.0)];
            run.unit_mut(id).has_consumables = true;
            run.unit_mut(id).food = vec![Some(item.clone())];
            run.consume(id, false, 0).unwrap();
            assert_eq!(
                run.queue
                    .events()
                    .iter()
                    .find(|event| event.kind() == EventKind::Cooldown)
                    .unwrap()
                    .time,
                cooldown
            );
            let buffs = run.unit(id).attributes.buffs_snapshot();
            let multiplier = if drink { 4.0 } else { 1.0 };
            assert_eq!(buffs[0]["ratioBoost"], json!(0.25 * multiplier));
            assert_eq!(buffs[0]["flatBoost"], json!(4.0 * multiplier));
            assert_eq!(buffs[0]["duration"], json!(80.0 / multiplier));
        }
    }

    #[test]
    fn event_counts_preserve_first_seen_order_and_wide_counters() {
        let mut counts = EventCounts::default();
        counts.record(EventKind::Cooldown);
        counts.record(EventKind::Start);
        counts.record(EventKind::Cooldown);
        assert_eq!(
            serde_json::to_string(&counts).unwrap(),
            r#"{"cooldownReady":2,"combatStart":1}"#
        );
        counts.counts[EventKind::Start as usize] = u64::from(u32::MAX);
        counts.record(EventKind::Start);
        assert_eq!(
            serde_json::to_string(&counts).unwrap(),
            r#"{"cooldownReady":2,"combatStart":4294967296}"#
        );
    }

    #[test]
    fn mana_spring_regen_splits_effective_mp_and_caps_overflow() {
        let mut run = test_run();
        let id = run.players[0];
        let mut sim = crate::result::SimResult::with_interner(None, None, 1, run.strings.clone());
        run.unit_mut(id).attributes.details.max_manapoints = 1000.0;
        run.unit_mut(id)
            .attributes
            .details
            .combat_stats
            .numeric
            .mp_regen_per10 = 0.02;
        run.unit_mut(id)
            .attributes
            .mp_regen_per10_without_mana_spring = 0.02;

        // Without Mana Spring: all 20 MP goes to "regen".
        run.unit_mut(id).attributes.details.current_manapoints = 0.0;
        run.tracing = true;
        run.regen().unwrap();
        assert_eq!(
            run.operations.last().unwrap(),
            &json!(["mp", 0, "regen", 20.0])
        );

        // Apply Mana Spring (+50% mp_regen): base regen is 10 (0.01 * 1000), boosted is 15.
        let buff = CombatBuff {
            instance: None,
            unique_hrid: "/buff_uniques/mana_spring".into(),
            type_hrid: "/buff_types/mp_regen".into(),
            ratio_boost: 0.5,
            flat_boost: 0.0,
            duration: 10e9,
            start_time: None,
        };
        run.buff(id, &[buff], Some(0.0)).unwrap();
        run.unit_mut(id).attributes.details.max_manapoints = 1000.0;
        let max_mp = run.unit(id).attributes.details.max_manapoints;
        let base_mp = (max_mp * run.unit(id).attributes.mp_regen_per10_without_mana_spring).floor();
        let total_mp =
            (max_mp * run.unit(id).attributes.details.combat_stats.mp_regen_per10).floor();
        let extra_mp = total_mp - base_mp;
        assert_eq!((base_mp, total_mp, extra_mp), (10.0, 15.0, 5.0));

        // Full missing MP: splits into base_mp and extra_mp.
        run.operations.clear();
        run.unit_mut(id).attributes.details.current_manapoints = 0.0;
        run.regen().unwrap();
        assert_eq!(
            run.operations,
            vec![
                json!(["hp", 0, "regen", 0.0]),
                json!(["mp", 0, "regen", base_mp]),
                json!(["mp", 0, "/abilities/mana_spring", extra_mp]),
            ]
        );

        // Partial overflow: missing = base_mp + 2 => Mana Spring gets only 2.
        run.operations.clear();
        run.unit_mut(id).attributes.details.current_manapoints = max_mp - (base_mp + 2.0);
        run.regen().unwrap();
        assert_eq!(
            run.operations,
            vec![
                json!(["hp", 0, "regen", 0.0]),
                json!(["mp", 0, "regen", base_mp]),
                json!(["mp", 0, "/abilities/mana_spring", 2.0]),
            ]
        );

        // Overflow covered by natural regen: Mana Spring emits nothing.
        run.operations.clear();
        let small_missing = (base_mp - 1.0).max(1.0);
        run.unit_mut(id).attributes.details.current_manapoints = max_mp - small_missing;
        run.regen().unwrap();
        assert_eq!(
            run.operations,
            vec![
                json!(["hp", 0, "regen", 0.0]),
                json!(["mp", 0, "regen", small_missing]),
            ]
        );

        // Verify SimResult snapshot maps interned mana_spring_id properly.
        sim.apply(ResultOp::Mp(id, 3, base_mp), &run.units, 0.0);
        sim.apply(
            ResultOp::Mp(id, run.mana_spring_id, extra_mp),
            &run.units,
            0.0,
        );
        let snap = sim.snapshot();
        assert_eq!(snap["manapointsGained"]["player1"]["regen"], json!(base_mp));
        assert_eq!(
            snap["manapointsGained"]["player1"]["/abilities/mana_spring"],
            json!(extra_mp)
        );
    }
}
