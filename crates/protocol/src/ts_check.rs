//! Reads the TypeScript types ts-rs writes, and compares JSON with them. serde
//! knows what it reads and writes, but not what a client was promised, and
//! the two are declared apart (`skip_serializing_if`, `ts(optional)`).
//! Whatever ts-rs can write that isn't here yet panics: add it.

use serde_json::Value;
use std::cell::Cell;
use std::collections::{BTreeMap, BTreeSet};

#[derive(Clone, Debug)]
pub enum Ts {
    /// One of the types by its name, or `string`, `number`…
    Name(String),
    List(Box<Ts>),
    /// `{ [key in string]: T }`
    Map(Box<Ts>),
    Tuple(Vec<Ts>),
    Literal(Value),
    /// With a number of its own, to tell it from another with the same keys.
    Object(usize, Vec<Field>),
    /// `A | B`
    Either(Vec<Ts>),
    /// `A & B`
    Both(Vec<Ts>),
}

#[derive(Clone, Debug)]
pub struct Field {
    name: String,
    is_optional: bool,
    ty: Ts,
    /// The number of the object it was written in: in an `A & B` that's one of
    /// the two.
    of: usize,
}

impl Field {
    fn key(&self) -> Key {
        (self.of, self.name.clone())
    }
}

/// The types there are, by name.
#[derive(Default)]
pub struct Types {
    named: BTreeMap<String, Ts>,
    objects: Cell<usize>,
}

/// A key of an object type.
pub type Key = (usize, String);

/// What `Types::check` came by, as JSON pointers.
#[derive(Default)]
pub struct Found {
    /// The keys that may be left out.
    pub optional: Vec<String>,
    pub objects: Vec<String>,
    /// Which keys of the types those were.
    pub seen: BTreeSet<Key>,
}

impl Types {
    /// From lines like `export type Name = …;`, with their comments.
    pub fn new(written: impl IntoIterator<Item = String>) -> Self {
        let mut types = Self::default();
        for written in written {
            let mut parser = types.parser(&written);
            parser.expect("export");
            parser.expect("type");
            let name = parser.next();
            parser.expect("=");
            let ty = parser.either();
            parser.expect(";");
            types.named.insert(name, ty);
        }
        types
    }

    pub fn parse(&self, written: &str) -> Ts {
        self.parser(written).either()
    }

    fn parser(&self, written: &str) -> Parser<'_> {
        Parser {
            tokens: tokens(written),
            at: 0,
            objects: &self.objects,
        }
    }

    fn named(&self, name: &str) -> &Ts {
        let ty = self.named.get(name);
        ty.unwrap_or_else(|| panic!("there's no type {name}"))
    }

    /// Whether `value` is a `ty`, or why not.
    pub fn check(&self, ty: &Ts, value: &Value) -> Result<Found, String> {
        let mut found = Found::default();
        self.walk(ty, value, "", &mut found)?;
        Ok(found)
    }

    fn walk(&self, ty: &Ts, value: &Value, at: &str, found: &mut Found) -> Result<(), String> {
        let wrong = || Err(format!("{at:?} isn't a {ty:?}"));
        let is_it = match ty {
            Ts::Name(name) => match name.as_str() {
                "unknown" => true,
                "string" => value.is_string(),
                "number" => value.is_number(),
                "boolean" => value.is_boolean(),
                "null" => value.is_null(),
                name => return self.walk(self.named(name), value, at, found),
            },
            Ts::Literal(literal) => value == literal,
            Ts::List(item) => {
                let Some(list) = value.as_array() else {
                    return wrong();
                };
                for (i, value) in list.iter().enumerate() {
                    self.walk(item, value, &format!("{at}/{i}"), found)?;
                }
                true
            }
            Ts::Tuple(items) => {
                let Some(list) = value.as_array().filter(|list| list.len() == items.len()) else {
                    return wrong();
                };
                for (i, (item, value)) in items.iter().zip(list).enumerate() {
                    self.walk(item, value, &format!("{at}/{i}"), found)?;
                }
                true
            }
            Ts::Map(item) => {
                let Some(map) = value.as_object() else {
                    return wrong();
                };
                for (key, value) in map {
                    self.walk(item, value, &format!("{at}/{}", escaped(key)), found)?;
                }
                true
            }
            Ts::Object(_, fields) => {
                let Some(object) = value.as_object() else {
                    return wrong();
                };
                let is_known = |key: &&String| fields.iter().any(|f| f.name == **key);
                if let Some(key) = object.keys().find(|key| !is_known(key)) {
                    return Err(format!("{at:?} has {key}, which isn't in its type"));
                }
                found.objects.push(at.to_string());
                for field in fields {
                    let key = format!("{at}/{}", escaped(&field.name));
                    let Some(value) = object.get(&field.name) else {
                        if field.is_optional {
                            continue;
                        }
                        return Err(format!("{key:?} isn't there"));
                    };
                    found.seen.insert(field.key());
                    if field.is_optional {
                        found.optional.push(key.clone());
                    }
                    self.walk(&field.ty, value, &key, found)?;
                }
                true
            }
            Ts::Either(any) => {
                let mut why = Vec::new();
                for ty in any {
                    let mut of_it = Found::default();
                    match self.walk(ty, value, at, &mut of_it) {
                        Ok(()) => {
                            found.optional.extend(of_it.optional);
                            found.objects.extend(of_it.objects);
                            found.seen.extend(of_it.seen);
                            return Ok(());
                        }
                        Err(e) => why.push(e),
                    }
                }
                return Err(why.join(", nor: "));
            }
            Ts::Both(all) => return self.walk(&self.merged(all), value, at, found),
        };
        if is_it {
            Ok(())
        } else {
            wrong()
        }
    }

    /// `A & B` as one object (or a choice of them, when one of the two is).
    fn merged(&self, all: &[Ts]) -> Ts {
        let mut sums = vec![(0, Vec::new())];
        for ty in all {
            let choices = self.choices(ty);
            let sum = |(id, fields): &(usize, Vec<Field>)| {
                let with = |choice: &Ts| match choice {
                    // A number of its own, and the same each time.
                    Ts::Object(other, more) => (
                        id * 10_007 + other,
                        [fields.as_slice(), more.as_slice()].concat(),
                    ),
                    other => panic!("{other:?} in a `&`"),
                };
                Vec::from_iter(choices.iter().map(with))
            };
            sums = sums.iter().flat_map(sum).collect();
        }
        let objects = sums.into_iter().map(|(id, fields)| Ts::Object(id, fields));
        one_or(objects.collect(), Ts::Either)
    }

    /// What `ty` can be, with no choice in it that's a choice itself.
    fn choices(&self, ty: &Ts) -> Vec<Ts> {
        match self.resolved(ty) {
            Ts::Either(any) => any.iter().flat_map(|ty| self.choices(ty)).collect(),
            Ts::Both(all) => self.choices(&self.merged(all)),
            one => vec![one.clone()],
        }
    }

    fn resolved<'a>(&'a self, ty: &'a Ts) -> &'a Ts {
        match ty {
            Ts::Name(name) if self.named.contains_key(name) => self.resolved(self.named(name)),
            ty => ty,
        }
    }

    /// Every type in `ty`, itself first, with where it is.
    fn each(&self, ty: &Ts, visit: &mut impl FnMut(&str, &Ts)) {
        self.each_in("it", ty, &mut BTreeSet::new(), visit);
    }

    fn each_in(
        &self,
        at: &str,
        ty: &Ts,
        named: &mut BTreeSet<String>,
        visit: &mut impl FnMut(&str, &Ts),
    ) {
        visit(at, ty);
        match ty {
            Ts::Name(name) => {
                if self.named.contains_key(name) && named.insert(name.clone()) {
                    self.each_in(name, self.named(name), named, visit);
                }
            }
            Ts::Literal(_) => {}
            Ts::List(item) | Ts::Map(item) => self.each_in(at, item, named, visit),
            Ts::Object(_, fields) => {
                for field in fields {
                    let at = format!("{at}.{}", field.name);
                    self.each_in(&at, &field.ty, named, visit);
                }
            }
            Ts::Both(all) => self.each_in(at, &self.merged(all), named, visit),
            Ts::Tuple(all) | Ts::Either(all) => {
                for ty in all {
                    self.each_in(at, ty, named, visit);
                }
            }
        }
    }

    /// The keys in `ty` that aren't in `seen`. Not those of what only a newer
    /// build sends.
    pub fn unseen(&self, ty: &Ts, seen: &BTreeSet<Key>) -> Vec<String> {
        let mut unseen = Vec::new();
        self.each(ty, &mut |at, ty| {
            let Ts::Object(_, fields) = ty else {
                return;
            };
            if is_unknown(ty) {
                return;
            }
            for field in fields {
                if !seen.contains(&field.key()) {
                    let tag = tag(ty).map(|tag| format!("{tag}'s ")).unwrap_or_default();
                    unseen.push(format!("{tag}{at}.{}", field.name));
                }
            }
        });
        unseen
    }

    /// The choices in `ty` with no place for one that a newer build adds: names
    /// without `"unknown"`, and tagged objects (just one, too) without
    /// `{ "type": "unknown" }`.
    pub fn closed(&self, ty: &Ts) -> Vec<String> {
        let mut open = BTreeSet::new();
        let mut closed = Vec::new();
        // An object comes after the choice it's in.
        self.each(ty, &mut |at, ty| {
            let is_closed = match ty {
                Ts::Either(_) => {
                    let any = self.choices(ty);
                    let is_open = any.iter().any(is_unknown);
                    if is_open {
                        open.extend(any.iter().filter_map(id));
                    }
                    let is_name = |ty: &Ts| matches!(ty, Ts::Literal(name) if name.is_string());
                    !is_open && any.iter().any(is_name)
                }
                Ts::Object(id, _) => tag(ty).is_some() && !open.contains(id),
                _ => false,
            };
            if is_closed {
                closed.push(at.to_string());
            }
        });
        closed
    }

    /// Where `ty` has `null`.
    pub fn nullable(&self, ty: &Ts) -> Vec<String> {
        let mut nullable = Vec::new();
        self.each(ty, &mut |at, ty| {
            if matches!(ty, Ts::Name(name) if name == "null") {
                nullable.push(at.to_string());
            }
        });
        nullable
    }
}

fn id(ty: &Ts) -> Option<usize> {
    match ty {
        Ts::Object(id, _) => Some(*id),
        _ => None,
    }
}

/// `{ "type": "…" }`'s, or that of another key which can only be one thing.
fn tag(ty: &Ts) -> Option<&str> {
    let Ts::Object(_, fields) = ty else {
        return None;
    };
    fields.iter().find_map(|field| match &field.ty {
        Ts::Literal(tag) => tag.as_str(),
        _ => None,
    })
}

fn is_unknown(ty: &Ts) -> bool {
    matches!(ty, Ts::Literal(value) if value == "unknown") || tag(ty) == Some("unknown")
}

fn escaped(key: &str) -> String {
    key.replace('~', "~0").replace('/', "~1")
}

/// Names, strings with their quotes, and single signs.
fn tokens(written: &str) -> Vec<String> {
    let mut tokens = Vec::new();
    let mut rest = written.trim_start();
    while let Some(first) = rest.chars().next() {
        let length = if let Some(comment) = rest.strip_prefix("/*") {
            let end = comment.find("*/").expect("a comment ends");
            rest = rest[end + 4..].trim_start();
            continue;
        } else if first == '"' {
            rest[1..].find('"').expect("a string ends") + 2
        } else if is_word(first) {
            rest.find(|c| !is_word(c)).unwrap_or(rest.len())
        } else {
            first.len_utf8()
        };
        tokens.push(rest[..length].to_string());
        rest = rest[length..].trim_start();
    }
    tokens
}

fn is_word(c: char) -> bool {
    c.is_alphanumeric() || matches!(c, '_' | '$' | '-' | '.')
}

struct Parser<'a> {
    tokens: Vec<String>,
    at: usize,
    objects: &'a Cell<usize>,
}

impl Parser<'_> {
    fn next(&mut self) -> String {
        self.at += 1;
        let token = self.tokens.get(self.at - 1);
        token.expect("the type goes on").clone()
    }

    /// Whether `sign` is next, which is then behind us.
    fn takes(&mut self, sign: &str) -> bool {
        let is_next = self.tokens.get(self.at).is_some_and(|token| token == sign);
        self.at += usize::from(is_next);
        is_next
    }

    fn expect(&mut self, sign: &str) {
        let here = self.tokens[self.at.saturating_sub(3)..].join(" ");
        assert!(self.takes(sign), "no {sign} in {here:.80}");
    }

    fn either(&mut self) -> Ts {
        self.takes("|");
        let mut any = vec![self.both()];
        while self.takes("|") {
            any.push(self.both());
        }
        one_or(any, Ts::Either)
    }

    fn both(&mut self) -> Ts {
        let mut all = vec![self.single()];
        while self.takes("&") {
            all.push(self.single());
        }
        one_or(all, Ts::Both)
    }

    fn single(&mut self) -> Ts {
        let token = self.next();
        match token.as_str() {
            "(" => {
                let ty = self.either();
                self.expect(")");
                ty
            }
            "[" => Ts::Tuple(self.until("]")),
            "{" => self.object(),
            "Array" => {
                self.expect("<");
                Ts::List(Box::new(self.until(">").remove(0)))
            }
            // An object without keys.
            "Record" => {
                self.expect("<");
                self.until(">");
                self.numbered(Vec::new())
            }
            word => match serde_json::from_str::<Value>(word) {
                Ok(Value::Null) | Err(_) => Ts::Name(token),
                Ok(literal) => Ts::Literal(literal),
            },
        }
    }

    fn until(&mut self, end: &str) -> Vec<Ts> {
        let mut all = Vec::new();
        while !self.takes(end) {
            all.push(self.either());
            self.takes(",");
        }
        all
    }

    fn object(&mut self) -> Ts {
        let mut fields = Vec::new();
        while !self.takes("}") {
            if self.takes("[") {
                while !self.takes("]") {
                    self.next();
                }
                self.takes("?");
                self.expect(":");
                let ty = Ts::Map(Box::new(self.either()));
                self.takes(",");
                self.expect("}");
                return ty;
            }
            let name = self.next().trim_matches('"').to_string();
            let is_optional = self.takes("?");
            self.expect(":");
            let ty = self.either();
            self.takes(",");
            fields.push(Field {
                name,
                is_optional,
                ty,
                of: 0,
            });
        }
        self.numbered(fields)
    }

    fn numbered(&self, mut fields: Vec<Field>) -> Ts {
        let number = self.objects.get() + 1;
        self.objects.set(number);
        for field in &mut fields {
            field.of = number;
        }
        Ts::Object(number, fields)
    }
}

fn one_or(mut all: Vec<Ts>, several: fn(Vec<Ts>) -> Ts) -> Ts {
    if all.len() == 1 {
        all.remove(0)
    } else {
        several(all)
    }
}

/// What it says of a type, so that the tests built on it fail when they should.
#[test]
fn it_tells_what_is_wrong() {
    let types = Types::new([
        "/** A `row`. */\nexport type Row = { id: string, \n/** Its size. */\nsize?: number, \
         kind: Kind, rest: { [key in string]?: Array<Row> }, };"
            .to_string(),
        "export type Kind = \"a\" | \"b\";".to_string(),
        "export type Event = { \"type\": \"put\", at?: number } & Row | { \"type\": \"unknown\" };"
            .to_string(),
    ]);
    let row = types.parse("Row");
    let is_row = |json: &str| {
        let value = serde_json::from_str(json).unwrap();
        types.check(&row, &value).map(|found| found.optional)
    };
    let nested = r#"{ "id": "1", "kind": "a", "rest": { "x/y": [
        { "id": "2", "size": 1, "kind": "b", "rest": {} }] } }"#;
    assert_eq!(is_row(nested), Ok(vec!["/rest/x~1y/0/size".to_string()]));
    for wrong in [
        r#"{ "kind": "a", "rest": {} }"#,
        r#"{ "id": "1", "kind": "c", "rest": {} }"#,
        r#"{ "id": "1", "kind": "a", "rest": {}, "size": null }"#,
        r#"{ "id": "1", "kind": "a", "rest": {}, "more": 1 }"#,
    ] {
        assert!(is_row(wrong).is_err(), "{wrong}");
    }

    assert_eq!(types.closed(&row), ["Kind"]);
    let event = types.parse("Event");
    assert_eq!(types.closed(&event), ["Kind"]);
    assert_eq!(types.closed(&types.parse("{ type: \"only\" }")), ["it"]);
    let put = r#"{ "type": "put", "id": "1", "kind": "a", "rest": { "x": [
        { "id": "2", "size": 1, "kind": "b", "rest": {} }] } }"#;
    let found = types.check(&event, &serde_json::from_str(put).unwrap());
    let unseen = types.unseen(&event, &found.unwrap().seen);
    // Its `size` was in the row in the row.
    assert_eq!(unseen, ["put's Event.at"]);
    let either = types.parse("{ a: string | null } | [boolean, 1]");
    assert_eq!(types.nullable(&either), ["it.a"]);
    let pair = serde_json::json!([true, 1]);
    assert!(types.check(&either, &pair).is_ok());
}
