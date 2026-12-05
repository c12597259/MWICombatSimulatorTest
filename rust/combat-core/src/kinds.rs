macro_rules! kinds {($name:ident {$($v:ident=>$s:literal),* $(,)?})=>{
#[repr(u8)] #[derive(Clone,Copy,Debug,Default,PartialEq,Eq)]pub enum $name{$($v,)*#[default]Unknown}
impl $name {pub fn parse(s:&str)->Self{match s{$($s=>Self::$v,)*_=>Self::Unknown}}}
};}
kinds!(CombatStyle{Stab=>"/combat_styles/stab",Slash=>"/combat_styles/slash",Smash=>"/combat_styles/smash",Ranged=>"/combat_styles/ranged",Magic=>"/combat_styles/magic",Dragonbreath=>"/combat_styles/dragonbreath"});
kinds!(DamageType{Physical=>"/damage_types/physical",Water=>"/damage_types/water",Nature=>"/damage_types/nature",Fire=>"/damage_types/fire",Dragonbreath=>"/damage_types/dragonbreath"});
kinds!(EffectKind{Buff=>"/ability_effect_types/buff",Damage=>"/ability_effect_types/damage",Heal=>"/ability_effect_types/heal",Revive=>"/ability_effect_types/revive",SpendHp=>"/ability_effect_types/spend_hp",Promote=>"/ability_effect_types/promote"});
kinds!(EffectTarget{SelfUnit=>"self",AllAllies=>"allAllies",Enemy=>"enemy",AllEnemies=>"allEnemies",DeadAlly=>"deadAlly",LowestHpAlly=>"lowestHpAlly"});
#[repr(u8)]
#[derive(Clone, Copy, serde::Serialize)]
pub enum ThornKind {
    #[serde(rename = "physicalThorns")]
    Physical,
    #[serde(rename = "elementalThorns")]
    Elemental,
}
impl ThornKind {
    pub fn label(self) -> &'static str {
        match self {
            Self::Physical => "physicalThorns",
            Self::Elemental => "elementalThorns",
        }
    }
    pub fn id(self) -> u32 {
        match self {
            Self::Physical => 8,
            Self::Elemental => 9,
        }
    }
}
