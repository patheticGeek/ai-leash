//! The compatibility rule (`AGENTS.md`), held against every method and topic
//! a phone can use: examples of each are in `fixtures/host-api/`, and they're
//! compared with the TypeScript types that every client is built on.

use crate::envelope::*;
use crate::generated::{config, shared_types};
use crate::host::{Access, Method, Topic};
use crate::registry::*;
use crate::ts_check::{Key, Types};
use serde::{de::DeserializeOwned, Serialize};
use serde_json::{from_str, from_value, json, to_value, Value};
use std::collections::BTreeSet;
use ts_rs::TS;

const METHODS: &str = include_str!("../fixtures/host-api/methods.json");
const TOPICS: &str = include_str!("../fixtures/host-api/topics.json");
const ENVELOPE: &str = include_str!("../fixtures/host-api/envelope.json");
/// Protocol 1's.
const RELEASED: [&str; 2] = [
    include_str!("../fixtures/older/host.json"),
    include_str!("../fixtures/host.json"),
];

/// The one key with `null` in it, from before the rule: it's as protocol 1 has
/// it.
const RELEASED_NULL: &str = "PermissionRequest.ownerThreadId";

/// Which way a type goes. Only the host reads params, and only clients the
/// rest.
#[derive(Clone, Copy, PartialEq)]
enum To {
    Host,
    Client,
}

/// What the examples of one method or topic have shown of its types.
struct Checked {
    of: String,
    ty: String,
    seen: BTreeSet<Key>,
}

/// Checks the examples of a type.
fn check<T: DeserializeOwned + Serialize + TS>(of: &str, examples: &Value, to: To) -> Checked {
    let types = Types::new(shared_types());
    let ty = types.parse(&T::name(&config()));
    let read = |value: &Value| from_value::<T>(value.clone()).map_err(|e| e.to_string());
    let list = examples.as_array().filter(|list| !list.is_empty());
    let mut seen = BTreeSet::new();
    for example in list.unwrap_or_else(|| panic!("{of} needs an example")) {
        let value = read(example).unwrap_or_else(|e| panic!("{of}: {e} in {example}"));
        let written = to_value(value).unwrap();
        assert_eq!(&written, example, "{of} is written as it's read");
        let found = types.check(&ty, example);
        let found = found.unwrap_or_else(|e| panic!("{of}: {e} in {example}"));
        seen.extend(found.seen);

        // An older or a newer build may leave out what's optional.
        for key in &found.optional {
            let mut without = example.clone();
            remove(&mut without, key);
            let value = read(&without);
            let value = value.unwrap_or_else(|e| panic!("{of} can't be read without {key}: {e}"));
            // Nor is it written as anything but left out.
            let written = to_value(value).unwrap();
            assert_eq!(written, without, "{of} without {key}");
        }
        // And a newer one may add to any of it.
        for object in &found.objects {
            let mut with = example.clone();
            with.pointer_mut(object).unwrap()["fromANewerBuild"] = json!({ "a": 1 });
            read(&with).unwrap_or_else(|e| panic!("{of} can't get more keys at {object:?}: {e}"));
        }
    }
    let closed = types.closed(&ty);
    assert!(
        closed.is_empty(),
        "{of} needs a `#[serde(other)] Unknown` in {closed:?}"
    );
    if to == To::Client {
        let mut null = types.nullable(&ty);
        null.retain(|key| !key.ends_with(RELEASED_NULL));
        assert!(null.is_empty(), "{of} has null for what's absent: {null:?}");
    }
    Checked {
        of: of.to_string(),
        ty: T::name(&config()),
        seen,
    }
}

/// That there are enough examples: every key was in one. A type that several
/// have needs it once.
fn nothing_is_unseen(checked: &[Checked]) {
    let types = Types::new(shared_types());
    let seen = checked.iter().flat_map(|one| one.seen.clone()).collect();
    for Checked { of, ty, .. } in checked {
        let unseen = types.unseen(&types.parse(ty), &seen);
        assert!(unseen.is_empty(), "no example of {of} has {unseen:?}");
    }
}

fn remove(value: &mut Value, pointer: &str) {
    let (object, key) = pointer.rsplit_once('/').unwrap();
    let object = value.pointer_mut(object).and_then(Value::as_object_mut);
    object.unwrap().remove(key).unwrap();
}

#[test]
fn every_method_and_topic_keeps_the_rule() {
    let mut checked = check_methods();
    checked.extend(check_topics());
    nothing_is_unseen(&checked);
}

fn check_methods() -> Vec<Checked> {
    let mut checked = Vec::new();
    let examples: Value = from_str(METHODS).unwrap();
    macro_rules! check_methods {
        ($($method:ident)*) => {$(
            let name = $method::NAME;
            if $method::ACCESS < Access::Local {
                let of = &examples[name];
                type Params = <$method as Method>::Params;
                type Answer = <$method as Method>::Result;
                checked.push(check::<Params>(&format!("{name}'s params"), &of["params"], To::Host));
                checked.push(check::<Answer>(&format!("{name}'s result"), &of["results"], To::Client));
            }
        )*};
    }
    for_each_method!(check_methods);
    assert_eq!(keys(&examples), BTreeSet::from_iter(shared_methods()));
    checked
}

fn check_topics() -> Vec<Checked> {
    let mut checked = Vec::new();
    let examples: Value = from_str(TOPICS).unwrap();
    macro_rules! check_topics {
        ($($topic:ident)*) => {$(
            let name = $topic::NAME;
            if $topic::ACCESS < Access::Local {
                let of = &examples[name];
                type Params = <$topic as Topic>::Params;
                type State = <$topic as Topic>::State;
                type Event = <$topic as Topic>::Event;
                checked.push(check::<Params>(&format!("{name}'s params"), &of["params"], To::Host));
                checked.push(check::<State>(&format!("{name}'s state"), &of["states"], To::Client));
                checked.push(check::<Event>(&format!("{name}'s events"), &of["events"], To::Client));
            }
        )*};
    }
    for_each_topic!(check_topics);
    assert_eq!(keys(&examples), BTreeSet::from_iter(shared_topics()));
    checked
}

fn keys(value: &Value) -> BTreeSet<&str> {
    let object = value.as_object().unwrap();
    object.keys().map(String::as_str).collect()
}

#[test]
fn the_envelope_keeps_the_rule() {
    let examples: Value = from_str(ENVELOPE).unwrap();
    let from_host = check::<FromHost>("the host's messages", &examples["fromHost"], To::Client);
    nothing_is_unseen(&[from_host]);

    // No client reads these, so there's no TypeScript type to compare with.
    let mut kinds = BTreeSet::new();
    for example in examples["toHost"].as_array().unwrap() {
        let message: ToHost = from_value(example.clone()).unwrap();
        assert_eq!(&to_value(&message).unwrap(), example);
        // One that's new doesn't compile until it's here.
        kinds.insert(match message {
            ToHost::Request(_) => "request",
            ToHost::Subscribe(_) => "subscribe",
            ToHost::Unsubscribe { .. } => "unsubscribe",
            ToHost::Unknown => panic!("{example} isn't known"),
        });
    }
    assert_eq!(kinds.len(), 3);
}

#[test]
fn a_newer_builds_messages_can_be_read() {
    let to_host: ToHost = from_str(r#"{ "type": "cancel", "id": "1" }"#).unwrap();
    assert_eq!(to_host, ToHost::Unknown);
    let without = r#"{ "type": "request", "id": "1", "method": "projects.list" }"#;
    let ToHost::Request(request) = from_str(without).unwrap() else {
        panic!("it's a request");
    };
    assert_eq!(request.params, json!({}));

    let from_host: FromHost = from_str(r#"{ "type": "progress", "id": "1" }"#).unwrap();
    assert_eq!(from_host, FromHost::Unknown);
    let error: HostError = from_str(r#"{ "code": "paused", "message": "Later." }"#).unwrap();
    assert_eq!(error.code, ErrorCode::Unknown);
}

/// Which message can't be read, and what's heard of it.
#[test]
fn what_cant_be_read_is_refused() {
    let examples: Value = from_str(ENVELOPE).unwrap();
    for example in examples["unreadable"].as_array().unwrap() {
        let refusal = ToHost::read(&example["toHost"].to_string()).unwrap_err();
        let mut refusal = refusal.map(|r| to_value(r).unwrap()).unwrap_or_default();
        // What serde says of it. It's for whoever writes a client.
        if let Some(error) = refusal.get_mut("error") {
            assert!(!error["message"].take().as_str().unwrap().is_empty());
            error.as_object_mut().unwrap().remove("message");
        }
        assert_eq!(refusal, example["fromHost"], "{example}");
    }
    assert_eq!(ToHost::read("not JSON"), Err(None));
}

/// Phones get a prompt's `request` as the window does, since protocol 1. So
/// what's released counts on these types, too.
#[test]
fn prompts_are_as_they_were_released() {
    let types = Types::new(shared_types());
    let mut kinds = BTreeSet::new();
    for messages in RELEASED {
        for message in from_str::<Vec<Value>>(messages).unwrap() {
            let snapshot = message["prompts"].as_array().into_iter().flatten();
            for prompt in snapshot.chain(message.get("prompt")) {
                let kind = prompt["kind"].as_str().unwrap();
                let name = match kind {
                    "permission" => "PermissionRequest",
                    "question" => "ElicitationRequest",
                    other => panic!("{other} isn't a prompt that was released"),
                };
                let mut request = prompt["request"].clone();
                // The one key that could be null, and is left out by now.
                if request["reason"].is_null() {
                    request.as_object_mut().unwrap().remove("reason");
                }
                types
                    .check(&types.parse(name), &request)
                    .unwrap_or_else(|e| panic!("{name}: {e} in {request}"));
                kinds.insert(kind.to_string());
            }
        }
    }
    assert_eq!(kinds.len(), 2);
}
