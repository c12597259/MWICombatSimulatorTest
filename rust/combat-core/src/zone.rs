use crate::{
    actions::{definition, number, text},
    data::DefinitionSet,
    rng::CombatRng,
};
use serde::Deserialize;
use serde_json::{json, Value};

#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ZoneInput {
    pub hrid: String,
    pub difficulty_tier: f64,
}
#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct LabyrinthInput {
    pub hrid: String,
    pub room_level: f64,
    #[serde(default)]
    pub crates: Vec<String>,
}

#[derive(Clone, Debug)]
pub struct MonsterSpawn {
    pub hrid: std::rc::Rc<str>,
    pub difficulty_tier: f64,
    pub room_level: f64,
}
impl MonsterSpawn {
    fn new(v: &Value, tier: f64) -> Self {
        Self {
            hrid: text(v, "combatMonsterHrid").into(),
            difficulty_tier: number(v, "difficultyTier") + tier,
            room_level: 0.0,
        }
    }
}
struct Choice {
    spawn: MonsterSpawn,
    rate: f64,
    strength: f64,
}
struct RandomSpawns {
    choices: Result<Vec<Choice>, String>,
    weight: f64,
    max_count: u32,
    max_strength: f64,
}
impl RandomSpawns {
    fn new(v: &Value, tier: f64) -> Self {
        let choices = v["spawns"]
            .as_array()
            .ok_or_else(|| "No monster spawns".into())
            .map(|a| {
                a.iter()
                    .map(|v| Choice {
                        spawn: MonsterSpawn::new(v, tier),
                        rate: number(v, "rate"),
                        strength: number(v, "strength"),
                    })
                    .collect::<Vec<_>>()
            });
        let weight = choices
            .as_ref()
            .map(|a| a.iter().map(|c| c.rate).sum())
            .unwrap_or(0.0);
        Self {
            choices,
            weight,
            max_count: number(v, "maxSpawnCount") as u32,
            max_strength: number(v, "maxTotalStrength"),
        }
    }
    fn sample(&self, rng: &mut CombatRng) -> Result<Vec<MonsterSpawn>, String> {
        let choices = self.choices.as_ref().map_err(Clone::clone)?;
        let mut selected = Vec::new();
        let mut strength = 0.0;
        for _ in 0..self.max_count {
            let roll = rng.next_f64() * self.weight;
            let mut cumulative = 0.0;
            let mut over = false;
            for choice in choices {
                cumulative += choice.rate;
                if roll <= cumulative {
                    strength += choice.strength;
                    if strength <= self.max_strength {
                        selected.push(choice.spawn.clone());
                    } else {
                        over = true;
                    }
                    break;
                }
            }
            if over {
                break;
            }
        }
        Ok(selected)
    }
}
pub struct ZoneState {
    pub input: ZoneInput,
    pub dungeon: bool,
    pub killed: u32,
    pub completed: u32,
    pub failed: u32,
    pub max_waves: u32,
    pub fight: Value,
    pub waves: Value,
    fixed: rustc_hash::FxHashMap<u32, Vec<MonsterSpawn>>,
    bosses: Option<Vec<MonsterSpawn>>,
    random: Vec<(u32, RandomSpawns)>,
    normal: RandomSpawns,
}
impl ZoneState {
    pub fn new(input: ZoneInput, data: &DefinitionSet) -> Result<Self, String> {
        let value = definition(data, "actionDetailMap", &input.hrid)?;
        let info = &value["combatZoneInfo"];
        if !info.is_object() || !input.difficulty_tier.is_finite() || input.difficulty_tier < 0.0 {
            return Err("Invalid combat zone".into());
        }
        let waves = &info["dungeonInfo"];
        let fight = &info["fightInfo"];
        let tier = input.difficulty_tier;
        let mut fixed = rustc_hash::FxHashMap::default();
        if let Some(m) = waves["fixedSpawnsMap"].as_object() {
            for k in m.keys().filter_map(|k| k.parse::<u32>().ok()) {
                if let Some(a) = m.get(&k.to_string()).and_then(Value::as_array) {
                    fixed.insert(k, a.iter().map(|v| MonsterSpawn::new(v, tier)).collect());
                }
            }
        }
        let mut keys: Vec<u32> = waves["randomSpawnInfoMap"]
            .as_object()
            .map(|m| m.keys().filter_map(|k| k.parse().ok()).collect())
            .unwrap_or_default();
        keys.sort_unstable();
        let random = keys
            .into_iter()
            .map(|k| {
                (
                    k,
                    RandomSpawns::new(&waves["randomSpawnInfoMap"][k.to_string()], tier),
                )
            })
            .collect();
        Ok(Self {
            dungeon: info["isDungeon"].as_bool().unwrap_or(false),
            killed: 1,
            completed: 0,
            failed: 0,
            max_waves: number(waves, "maxWaves") as u32,
            fixed,
            bosses: fight["bossSpawns"]
                .as_array()
                .map(|a| a.iter().map(|v| MonsterSpawn::new(v, tier)).collect()),
            normal: RandomSpawns::new(&fight["randomSpawnInfo"], tier),
            random,
            input,
            fight: fight.clone(),
            waves: waves.clone(),
        })
    }
    pub fn fail(&mut self) {
        self.failed += 1;
        self.killed = 1;
    }
    pub fn snapshot(&self) -> Value {
        json!({"encountersKilled":self.killed,"dungeonsCompleted":self.completed,"dungeonsFailed":self.failed})
    }
    fn random_wave(&self) -> Result<&RandomSpawns, String> {
        let last = self.random.last().ok_or("No random dungeon wave")?;
        if self.killed > last.0 {
            return Ok(&last.1);
        }
        self.random
            .windows(2)
            .find(|pair| self.killed >= pair[0].0 && self.killed <= pair[1].0)
            .map(|pair| &pair[0].1)
            .ok_or_else(|| "No random dungeon interval".into())
    }
    pub fn next(&mut self, rng: &mut CombatRng) -> Result<Vec<MonsterSpawn>, String> {
        let fixed = if self.dungeon {
            if self.killed > self.max_waves {
                self.completed += 1;
                self.killed = 1;
            }
            self.fixed.get(&self.killed)
        } else if self.killed == 10 && self.bosses.is_some() {
            self.killed = 0;
            self.bosses.as_ref()
        } else {
            None
        };
        let spawns = if let Some(a) = fixed {
            a.clone()
        } else if self.dungeon {
            self.random_wave()?.sample(rng)?
        } else {
            self.normal.sample(rng)?
        };
        self.killed += 1;
        Ok(spawns)
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    fn data(info: Value) -> DefinitionSet {
        DefinitionSet::parse(&json!({"schemaVersion":1,"sourceSha256":"test","definitions":{"actionDetailMap":{"zone":{"combatZoneInfo":info}},"abilityDetailMap":{},"itemDetailMap":{},"combatMonsterDetailMap":{}}}).to_string(),"test").unwrap()
    }
    #[test]
    fn dungeon_windows_keep_closed_upper_bound_and_lazy_errors() {
        let spawn = |n| json!({"spawns":[{"combatMonsterHrid":format!("m{n}"),"rate":1,"strength":1}],"maxSpawnCount":1,"maxTotalStrength":1});
        let d = data(
            json!({"isDungeon":true,"dungeonInfo":{"maxWaves":100,"randomSpawnInfoMap":{"1":spawn(1),"10":spawn(10),"20":spawn(20),"30":{}}}}),
        );
        let mut z = ZoneState::new(
            ZoneInput {
                hrid: "zone".into(),
                difficulty_tier: 0.0,
            },
            &d,
        )
        .unwrap();
        let mut rng = CombatRng::new(7);
        for (w, n) in [(1, 1), (10, 1), (20, 10), (21, 20), (30, 20)] {
            z.killed = w;
            assert_eq!(&*z.next(&mut rng).unwrap()[0].hrid, format!("m{n}"));
        }
        z.killed = 31;
        assert_eq!(z.next(&mut rng).unwrap_err(), "No monster spawns");
    }
    #[test]
    fn failed_strength_sampling_still_consumes_draw() {
        let d = data(
            json!({"fightInfo":{"randomSpawnInfo":{"spawns":[{"rate":1,"strength":2}],"maxSpawnCount":10,"maxTotalStrength":1}}}),
        );
        let mut z = ZoneState::new(
            ZoneInput {
                hrid: "zone".into(),
                difficulty_tier: 0.0,
            },
            &d,
        )
        .unwrap();
        let mut rng = CombatRng::new(0);
        assert!(z.next(&mut rng).unwrap().is_empty());
        assert_eq!(rng.calls(), 1);
    }
}
