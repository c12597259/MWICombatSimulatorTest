use crate::{
    actions::definition,
    attributes::{AttributeCase, MonsterInput, UnitInput},
    data::DefinitionSet,
    encounter::{EncounterCase, EncounterRun, EventKind},
    result::{ResultOp, SimResult},
    zone::{LabyrinthInput, ZoneInput, ZoneState},
};
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::VecDeque;
use std::rc::Rc;

#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SimulationInput {
    pub players: Vec<AttributeCase>,
    pub zone: Option<ZoneInput>,
    pub labyrinth: Option<LabyrinthInput>,
    pub seed: u32,
    pub time_limit: f64,
    #[serde(default)]
    pub visualization: bool,
    #[serde(default)]
    pub record_labyrinth_stats: bool,
}
#[derive(Default, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LabyrinthStats {
    pub completed: u32,
    pub successes: u32,
    pub deaths: u32,
    pub timeouts: u32,
    pub last_end: f64,
    pub min_duration: f64,
    pub max_duration: f64,
}
pub struct SimulationState {
    pub zone: Option<ZoneState>,
    pub lab: Option<LabyrinthInput>,
    pub attempts: u32,
    pub labyrinth_stats: Option<LabyrinthStats>,
    pub encounter_start: f64,
    pub dungeon_count: u32,
    pub result: SimResult,
    monster_templates:
        std::collections::HashMap<(u32, u64, u64), Rc<crate::runtime_unit::MonsterTemplate>>,
    pub(crate) logs: VecDeque<crate::result::CompactCombatLog>,
    pub visualization: bool,
}
impl EncounterRun {
    pub fn simulation(mut input: SimulationInput, data: Rc<DefinitionSet>) -> Result<Self, String> {
        if input.zone.is_some() == input.labyrinth.is_some()
            || !input.time_limit.is_finite()
            || input.time_limit <= 0.0
            || input.time_limit > 365.0 * 24.0 * 3600.0 * 1e9
        {
            return Err("Invalid simulation input".into());
        }
        let zone = input
            .zone
            .clone()
            .map(|zone| ZoneState::new(zone, &data))
            .transpose()?;
        if let Some(lab) = &input.labyrinth {
            definition(&data, "combatMonsterDetailMap", &lab.hrid)?;
            if !lab.room_level.is_finite() || lab.room_level <= 0.0 {
                return Err("Invalid labyrinth room".into());
            }
            let mut buffs = Vec::new();
            for crate_hrid in &lab.crates {
                for buff in definition(&data, "labyrinthCrateDetailMap", crate_hrid)?
                    .as_array()
                    .ok_or("Invalid crate buffs")?
                {
                    buffs.push(crate::attributes::buff_definition(buff, 1.0)?);
                }
            }
            for player in &mut input.players {
                player.zone_hrid = None;
                if let Some(extra) = player.extra.as_object_mut() {
                    extra.remove("personalBuffs");
                }
                if let UnitInput::Player(value) = &mut player.input {
                    value.guild_buffs.extend(buffs.clone());
                }
            }
        } else {
            for player in &mut input.players {
                player.zone_hrid = input.zone.as_ref().map(|zone| zone.hrid.clone());
            }
        }
        let dummy = AttributeCase {
            input: UnitInput::Monster(MonsterInput {
                hrid: "/monsters/crab".into(),
                difficulty_tier: 0.0,
                room_level: 0.0,
            }),
            zone_hrid: None,
            extra: Value::Null,
            steps: vec![],
        };
        let mut run = EncounterRun::new(
            EncounterCase {
                players: input.players,
                enemies: vec![dummy],
                seed: input.seed,
                max_events: 100_000,
                time_limit: input.time_limit,
                setup: vec![],
                scheduled: vec![],
            },
            data,
        )?;
        let result = SimResult::with_interner(
            input.zone.as_ref(),
            input.labyrinth.as_ref(),
            run.players.len(),
            run.strings.clone(),
        );
        run.units.truncate(run.players.len());
        run.retain_unit_history = false;
        run.units.set_serial_index(false);
        run.enemies = None;
        run.full = Some(SimulationState {
            zone,
            lab: input.labyrinth,
            attempts: 0,
            labyrinth_stats: input.record_labyrinth_stats.then(LabyrinthStats::default),
            encounter_start: 0.0,
            dungeon_count: 0,
            result,
            monster_templates: Default::default(),
            logs: VecDeque::with_capacity(200),
            visualization: input.visualization,
        });
        Ok(run)
    }
    pub(crate) fn full_start_encounter(&mut self) -> Result<(), String> {
        let mut full = self.full.take().unwrap();
        if self.all_players_dead {
            self.all_players_dead = false;
            if let Some(zone) = &mut full.zone {
                zone.fail();
            }
        }
        let entries = if let Some(zone) = &mut full.zone {
            let entries = zone.next(&mut self.rng)?;
            if zone.dungeon {
                full.result
                    .alive(&format!("#{}", zone.killed - 1), true, self.time);
                if zone.completed > full.dungeon_count {
                    full.dungeon_count = zone.completed;
                    for id in self.players.clone() {
                        let d = &mut self.unit_mut(id).attributes.details;
                        d.current_hitpoints = d.max_hitpoints;
                        d.current_manapoints = d.max_manapoints;
                    }
                }
            }
            entries
        } else {
            let lab = full.lab.as_ref().unwrap();
            full.attempts += 1;
            vec![crate::zone::MonsterSpawn {
                hrid: lab.hrid.clone().into(),
                difficulty_tier: 0.0,
                room_level: lab.room_level,
            }]
        };
        full.encounter_start = self.time;
        let mut enemies = Vec::new();
        for entry in entries {
            // Wave and labyrinth entries describe fresh monsters using these three fields.
            // Cache only the pristine constructor state; reset and identity assignment run per spawn.
            let key = (
                self.strings.intern(&entry.hrid),
                entry.difficulty_tier.to_bits(),
                entry.room_level.to_bits(),
            );
            let prototype = match full.monster_templates.entry(key) {
                std::collections::hash_map::Entry::Occupied(hit) => hit.into_mut(),
                std::collections::hash_map::Entry::Vacant(miss) => {
                    let case = AttributeCase {
                        input: UnitInput::Monster(MonsterInput {
                            hrid: entry.hrid.to_string(),
                            difficulty_tier: entry.difficulty_tier,
                            room_level: entry.room_level,
                        }),
                        zone_hrid: None,
                        extra: Value::Null,
                        steps: vec![],
                    };
                    miss.insert(Rc::new(crate::runtime_unit::MonsterTemplate::new(
                        case, &self.data,
                    )?))
                }
            };
            let mut unit = prototype.spawn();
            unit.hid = self.strings.intern(&unit.hrid);
            unit.reset(
                self.time,
                false,
                &self.data,
                &mut self.rng,
                full.lab.is_some(),
            )?;
            full.result.alive(&unit.hrid, true, self.time);
            let id = self.units.spawn(unit);
            self.unit_mut(id).assign_buff_identities(id.index());
            enemies.push(id);
        }
        self.enemies = Some(enemies);
        self.full = Some(full);
        self.queue
            .clear_matching(|event| event.kind() == EventKind::Enrage);
        let mut event =
            crate::encounter::CombatEvent::new(EventKind::Enrage, self.time + 60e9, None);
        event.set_encounter_time(Some(60e9));
        self.push(event)?;
        self.queue
            .clear_matching(|event| event.kind() == EventKind::Cast);
        self.check_triggers()?;
        self.start_attacks()
    }
    pub(crate) fn emit(&mut self, op: ResultOp) {
        if let Some(full) = &mut self.full {
            full.result.apply(op, &self.units, self.time);
            if let ResultOp::Death(id) = op {
                let unit = self.units.get(id).unwrap();
                if !unit.player && full.zone.as_ref().is_some_and(|zone| !zone.dungeon) {
                    for player in &self.players {
                        full.result
                            .record_drop_roll(self.units.get(*player).unwrap(), unit.hid);
                    }
                }
            }
        }
        if self.full.is_none() || self.tracing {
            self.operations
                .push(op.trace_json(self.time, &self.strings));
        }
    }
    pub(crate) fn full_log(
        &mut self,
        source: Option<crate::identity::UnitId>,
        target: crate::identity::UnitId,
        ability: &str,
        damage: f64,
        crit: bool,
    ) {
        let Some(full) = &self.full else {
            return;
        };
        if !full.zone.as_ref().is_some_and(|zone| zone.dungeon) {
            return;
        }
        let target_unit = self.unit(target);
        let hp = target_unit.attributes.details.current_hitpoints;
        let strings = &self.strings;
        let log = crate::result::CompactCombatLog {
            time: self.time,
            wave: full.zone.as_ref().unwrap().killed - 1,
            source: source.map(|id| self.unit(id).hid),
            ability: strings.intern(ability),
            target: target_unit.hid,
            damage,
            before_hp: (hp + damage).max(0.0),
            after_hp: hp,
            players_hp: self
                .players
                .iter()
                .map(|id| {
                    let u = self.unit(*id);
                    (
                        u.hid,
                        u.attributes.details.current_hitpoints,
                        u.attributes.details.max_hitpoints,
                    )
                })
                .collect(),
            is_crit: crit,
        };
        let full = self.full.as_mut().unwrap();
        if full.logs.len() == 200 {
            full.logs.pop_front();
        }
        full.logs.push_back(log);
    }
    pub(crate) fn sample(&mut self) {
        if self.full.as_ref().is_some_and(|full| full.visualization)
            && self.processed.is_multiple_of(1000)
        {
            let mut full = self.full.take().unwrap();
            let series = &mut full.result.time_series;
            series.timestamps.push(self.time);
            for id in &self.players {
                let u = self.unit(*id);
                let name = u.hid;
                let e = series.players.entry(name).or_default();
                let d = &u.attributes.details;
                e.hp.push(d.current_hitpoints);
                e.mp.push(d.current_manapoints);
                e.max_hp.push(d.max_hitpoints);
                e.max_mp.push(d.max_manapoints);
            }
            self.full = Some(full);
        }
    }
    fn check_simulation_result_ready(&self) -> Result<(), String> {
        if self.full.is_none() || !self.done() {
            return Err("Simulation has not completed".into());
        }
        if self.failed {
            return Err("Simulation failed".into());
        }
        Ok(())
    }
    pub fn simulation_result(&self) -> Result<crate::result::ResultView<'_>, String> {
        self.check_simulation_result_ready()?;
        Ok(crate::result::ResultView {
            result: &self.full.as_ref().unwrap().result,
            run: Some(self),
            finalized: true,
            max_enrage: self.max_enrage,
        })
    }
    pub fn simulation_summary(&self) -> Result<SimulationSummary<'_>, String> {
        Ok(SimulationSummary {
            result: self.simulation_result()?,
            run: self,
        })
    }
    pub fn simulation_time_series(&self) -> Result<crate::result::SeriesView<'_>, String> {
        let full = self.full.as_ref().ok_or("Missing simulation")?;
        Ok(crate::result::SeriesView(
            &full.result.time_series,
            &self.strings,
        ))
    }
    pub fn into_simulation_summary(self) -> Result<String, String> {
        serde_json::to_string(&self.simulation_summary()?)
            .map_err(|_| "Cannot encode simulation".into())
    }
    pub fn progress(&self) -> Value {
        json!({"done":self.done(),"time":self.time,"processed":self.processed,"randomCalls":self.rng.calls(),"progress":(self.time/self.case.time_limit).min(1.0)})
    }
    /// Enable before advancing to include the complete unit history in snapshots.
    pub fn enable_trace(&mut self) {
        self.retain_unit_history = true;
        self.units.set_serial_index(true);
        self.tracing = true;
    }
}
pub fn simulate(input: SimulationInput, data: Rc<DefinitionSet>) -> Result<String, String> {
    let mut run = EncounterRun::simulation(input, data)?;
    while !run.done() {
        run.advance(1000)?;
    }
    run.into_simulation_summary()
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TraceInput {
    pub input: SimulationInput,
    pub max_events: u32,
    #[serde(default)]
    pub start_event: u32,
}
pub fn trace(input: TraceInput, data: Rc<DefinitionSet>) -> Result<Value, String> {
    if input.max_events == 0 || input.max_events > 10_000 {
        return Err("Invalid trace event limit".into());
    }
    if input.start_event > 1_000_000 {
        return Err("Invalid trace offset".into());
    }
    let mut run = EncounterRun::simulation(input.input, data)?;
    // Frozen traces include every historical unit, even before start_event.
    // Opt in before advancing the offset; normal simulations reclaim units.
    run.retain_unit_history = true;
    while !run.done() && run.processed < input.start_event {
        run.advance((input.start_event - run.processed).min(1000))?;
    }
    run.enable_trace();
    Ok(json!(run.advance(input.max_events)?))
}

pub struct SimulationSummary<'a> {
    result: crate::result::ResultView<'a>,
    run: &'a EncounterRun,
}
impl serde::Serialize for SimulationSummary<'_> {
    fn serialize<S: serde::Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        use serde::ser::SerializeMap;
        let mut m = s.serialize_map(Some(4))?;
        m.serialize_entry("result", &self.result)?;
        m.serialize_entry("randomCalls", &self.run.rng.calls())?;
        m.serialize_entry("events", &self.run.event_counts)?;
        m.serialize_entry("processed", &self.run.processed)?;
        m.end()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn probe_views_and_repeated_results_share_writer_without_mutating_bosses() {
        let mut run = crate::encounter::tests::test_run();
        let zone_data=DefinitionSet::parse(&json!({"schemaVersion":1,"sourceSha256":"z","definitions":{"actionDetailMap":{"zone":{"combatZoneInfo":{"isDungeon":false,"fightInfo":{"bossSpawns":[{"combatMonsterHrid":"boss"}]}}}},"abilityDetailMap":{},"itemDetailMap":{},"combatMonsterDetailMap":{}}}).to_string(),"z").unwrap();
        let zone = ZoneState::new(
            ZoneInput {
                hrid: "zone".into(),
                difficulty_tier: 0.0,
            },
            &zone_data,
        )
        .unwrap();
        let mut result = SimResult::with_interner(Some(&zone.input), None, 1, run.strings.clone());
        result.wipe_events.push(crate::result::WipeRecord {
            simulation_time: 1.0,
            logs: vec![],
            wave: 1,
        });
        run.full = Some(SimulationState {
            zone: Some(zone),
            lab: None,
            attempts: 0,
            labyrinth_stats: None,
            encounter_start: 0.0,
            dungeon_count: 0,
            result,
            monster_templates: Default::default(),
            logs: Default::default(),
            visualization: true,
        });
        assert!(run.simulation_result().is_err());
        assert!(
            serde_json::to_string(&run.simulation_time_series().unwrap())
                .unwrap()
                .contains("timestamps")
        );
        let frame = run.frame(&crate::encounter::CombatEvent::new(
            EventKind::Start,
            0.0,
            None,
        ));
        assert!(frame["result"].get("simulatedTime").is_none());
        assert!(frame["result"]["wipeEvents"][0].get("timestamp").is_none());
        assert!(frame["result"]["bossSpawns"].as_array().unwrap().is_empty());
        run.time = run.case.time_limit;
        let first = serde_json::to_string(&run.simulation_summary().unwrap()).unwrap();
        let second = serde_json::to_string(&run.simulation_summary().unwrap()).unwrap();
        assert_eq!(first, second);
        let v: Value = serde_json::from_str(&first).unwrap();
        assert_eq!(v["result"]["bossSpawns"], json!(["boss"]));
        assert_eq!(v["result"]["wipeEvents"][0]["timestamp"], "runtime-clock");
        assert_eq!(run.into_simulation_summary().unwrap(), first);
    }
}
