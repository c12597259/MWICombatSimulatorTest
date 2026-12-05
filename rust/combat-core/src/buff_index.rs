// Output statistics never use this JS-key index. Only AttributeUnit buff keys do.
pub const EXACT: &[&str] = &[
    "/buff_uniques/dragon_scale_coffee",
    "/buff_uniques/berserk",
    "/buff_uniques/frenzy",
    "/buff_uniques/precision",
    "/buff_uniques/vampirism",
    "/buff_uniques/attack_coffee",
    "/buff_uniques/defense_coffee",
    "/buff_uniques/lucky_coffee",
    "/buff_uniques/magic_coffee",
    "/buff_uniques/melee_coffee",
    "/buff_uniques/ranged_coffee",
    "/buff_uniques/swiftness_coffee",
    "/buff_uniques/wisdom_coffee",
    "/buff_uniques/ice_spear",
    "/buff_uniques/puncture",
    "/buff_uniques/frost_surge",
    "/buff_uniques/elusiveness",
    "/buff_uniques/channeling_coffee",
    "/buff_uniques/fierce_aura",
    "/buff_uniques/invincible_armor",
    "/buff_uniques/invincible_fire_resistance",
    "/buff_uniques/invincible_nature_resistance",
    "/buff_uniques/invincible_water_resistance",
    "/buff_uniques/provoke",
    "/buff_uniques/taunt",
    "/buff_uniques/crippling_slash",
    "/buff_uniques/mana_spring",
    "/buff_uniques/retribution",
    "/buff_uniques/fracturing_impact",
    "/buff_uniques/maim",
    "/buff_uniques/curse",
    "/buff_uniques/weaken",
];
pub const PREFIX: &[&str] = &[
    "/buff_uniques/critical_aura",
    "/buff_uniques/critical_coffee",
    "/buff_uniques/intelligence_coffee",
    "/buff_uniques/stamina_coffee",
    "/buff_uniques/elemental_affinity",
    "/buff_uniques/fury",
    "/buff_uniques/guardian_aura",
    "/buff_uniques/insanity",
    "/buff_uniques/spike_shell",
    "/buff_uniques/toxic_pollen",
    "/buff_uniques/invincible",
    "/buff_uniques/mystic_aura",
    "/buff_uniques/pestilent_shot",
    "/buff_uniques/smoke_burst",
    "/buff_uniques/speed_aura",
    "/buff_uniques/toughness",
    "/buff_uniques/enrage",
];
pub fn query(key: &str, prefix: bool) -> (u64, u32) {
    if prefix {
        (
            0,
            PREFIX.iter().position(|k| *k == key).map_or(0, |i| 1 << i),
        )
    } else {
        (
            EXACT.iter().position(|k| *k == key).map_or(0, |i| 1 << i),
            0,
        )
    }
}
pub fn key_masks(key_id: u32, strings: &crate::interner::Interner) -> (u64, u32) {
    let text = strings.text(key_id);
    let exact = EXACT
        .iter()
        .position(|k| *k == &*text)
        .map_or(0, |i| 1 << i);
    let mut prefix = 0;
    for (i, k) in PREFIX.iter().enumerate() {
        if text.starts_with(k) {
            prefix |= 1 << i;
        }
    }
    (exact, prefix)
}
