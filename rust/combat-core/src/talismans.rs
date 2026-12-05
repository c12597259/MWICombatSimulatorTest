use crate::{
    actions::{definition, number},
    data::DefinitionSet,
    stats::CombatStats,
};
use serde_json::Value;

// Input carries selections only. Definitions, belt enhancement and every modifier
// are calculated here, using the same data snapshot as monsters and abilities.
pub fn apply(config: &Value, data: &DefinitionSet, stats: &mut CombatStats) -> Result<(), String> {
    let belt_hrid = config["belt"]["hrid"].as_str().unwrap_or("");
    if belt_hrid.is_empty() {
        return Ok(());
    }
    let belt = &definition(data, "itemDetailMap", belt_hrid)?["equipmentDetail"];
    let slots = number(&belt["combatStats"], "talismanSlots").clamp(0.0, 3.0) as u64;
    let level = config["belt"]["enhancementLevel"].as_u64().unwrap_or(0);
    if level > 20 {
        return Err("Invalid talisman belt enhancement".into());
    }
    let multiplier = data.definition("enhancementLevelTotalBonusMultiplierTable")?[level as usize]
        .as_f64()
        .unwrap_or(0.0);
    let power = number(&belt["combatStats"], "talismanPower")
        + multiplier * number(&belt["combatEnhancementBonuses"], "talismanPower");
    let mut seen_slots = std::collections::HashSet::new();
    for stone in config["slots"].as_array().into_iter().flatten() {
        let slot = stone["slotIndex"].as_u64().unwrap_or(0);
        if slot == 0 || slot > slots || !seen_slots.insert(slot) {
            continue;
        }
        if stone["talismanTypeHrid"]
            .as_str()
            .is_some_and(|s| s != "/talisman_types/combat")
        {
            continue;
        }
        let mut seen = std::collections::HashSet::new();
        for modifier in stone["modifiers"].as_array().into_iter().flatten().take(4) {
            let hrid = modifier["hrid"]
                .as_str()
                .ok_or("Missing talisman modifier")?;
            if !seen.insert(hrid) {
                continue;
            }
            let grade = modifier["grade"].as_u64().ok_or("Invalid talisman grade")?;
            if !(1..=6).contains(&grade) {
                return Err("Invalid talisman grade".into());
            }
            let detail = definition(data, "talismanModifierDetailMap", hrid)?;
            let value = detail["gradeValues"][grade as usize - 1]
                .as_f64()
                .ok_or("Invalid talisman values")?
                * (1.0 + power);
            for key in detail["keys"].as_array().ok_or("Invalid talisman keys")? {
                let key = key.as_str().ok_or("Invalid talisman key")?;
                let mut name = key.to_string();
                name[..1].make_ascii_lowercase();
                stats.set(&name, stats.get(&name) + value);
            }
        }
    }
    Ok(())
}
