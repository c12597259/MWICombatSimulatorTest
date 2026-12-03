use rustc_hash::FxHashMap;
use std::{cell::RefCell, rc::Rc};

pub const LABELS: &[&str] = &[
    "autoAttack",
    "parry",
    "damageOverTime",
    "regen",
    "lifesteal",
    "manaLeech",
    "ripple",
    "retaliation",
    "physicalThorns",
    "elementalThorns",
    "UNKNOWN_SOURCE",
    "blaze",
    "bloom",
];
#[derive(Default)]
pub struct InternTable {
    names: Vec<Rc<str>>,
    ids: FxHashMap<Rc<str>, u32>,
}
impl InternTable {
    pub fn id(&self, name: &str) -> u32 {
        self.ids[name]
    }
    pub fn intern(&mut self, name: &str) -> u32 {
        if let Some(&id) = self.ids.get(name) {
            return id;
        }
        let id = self.names.len() as u32;
        let name: Rc<str> = name.into();
        self.names.push(name.clone());
        self.ids.insert(name, id);
        id
    }
    pub fn definitions(value: &serde_json::Value) -> Rc<Self> {
        fn visit(t: &mut InternTable, v: &serde_json::Value) {
            match v {
                serde_json::Value::String(s) => {
                    t.intern(s);
                }
                serde_json::Value::Object(m) => {
                    for (k, v) in m {
                        t.intern(k);
                        visit(t, v);
                    }
                }
                serde_json::Value::Array(a) => {
                    for v in a {
                        visit(t, v);
                    }
                }
                _ => (),
            }
        }
        let mut t = Self::default();
        for label in LABELS {
            t.intern(label);
        }
        for s in [
            "/buff_uniques/fury_accuracy",
            "/buff_uniques/fury_damage",
            "/buff_uniques/curse",
            "/buff_uniques/weaken",
            "/buff_uniques/enrage_damage",
            "/buff_uniques/enrage_accuracy",
            "/buff_types/fury_accuracy",
            "/buff_types/fury_damage",
            "/buff_types/damage_taken",
            "/buff_types/damage",
            "/buff_types/accuracy",
        ] {
            t.intern(s);
        }
        t.intern("");
        visit(&mut t, value);
        Rc::new(t)
    }
}
pub struct Interner {
    base: Rc<InternTable>,
    extra: RefCell<InternTable>,
}
impl Default for Interner {
    fn default() -> Self {
        Self::new(InternTable::definitions(&serde_json::Value::Null))
    }
}
impl Interner {
    pub fn new(base: Rc<InternTable>) -> Self {
        Self {
            base,
            extra: RefCell::default(),
        }
    }
    pub fn intern(&self, name: &str) -> u32 {
        if let Some(&id) = self.base.ids.get(name) {
            return id;
        }
        self.base.names.len() as u32 + self.extra.borrow_mut().intern(name)
    }
    pub fn text(&self, id: u32) -> Rc<str> {
        let i = id as usize;
        if i < self.base.names.len() {
            self.base.names[i].clone()
        } else {
            self.extra.borrow().names[i - self.base.names.len()].clone()
        }
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn shared_text_and_run_local_supplements() {
        let base = InternTable::definitions(&serde_json::json!({"a":"shared"}));
        let a = Interner::new(base.clone());
        let b = Interner::new(base);
        assert_eq!(a.intern("shared"), b.intern("shared"));
        let id = a.intern("runtime");
        assert_eq!(id, a.intern("runtime"));
        assert_eq!(&*a.text(id), "runtime");
        assert_eq!(&*b.text(b.intern("other")), "other");
    }
}
