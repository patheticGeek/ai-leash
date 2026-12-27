//! What this build makes of the messages in `fixtures/`: today's as they are,
//! those of older builds, and what a newer one could send.

use ai_leash_protocol::host::Access;
use ai_leash_protocol::remote::*;
use serde::de::DeserializeOwned;
use serde::Serialize;
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};

fn read<T: DeserializeOwned>(fixture: &str) -> Vec<T> {
    let messages: Vec<Value> = serde_json::from_str(fixture).unwrap();
    messages
        .into_iter()
        .map(|m| serde_json::from_value(m.clone()).unwrap_or_else(|e| panic!("{e} in {m}")))
        .collect()
}

/// Reads them all, and writes each again as it was. The `type`s there were.
fn golden<T: DeserializeOwned + Serialize>(fixture: &str) -> HashSet<String> {
    let raw: Vec<Value> = serde_json::from_str(fixture).unwrap();
    for (message, raw) in read::<T>(fixture).iter().zip(&raw) {
        assert_eq!(&serde_json::to_value(message).unwrap(), raw);
    }
    raw.iter()
        .map(|m| m["type"].as_str().unwrap().to_string())
        .collect()
}

const HOST: &str = include_str!("../fixtures/host.json");
const CLIENT: &str = include_str!("../fixtures/client.json");

#[test]
fn every_message_is_in_the_fixtures() {
    // A new message doesn't compile here until it has its name in the list,
    // and then needs its fixture.
    let name = |message: &HostMessage| match message {
        HostMessage::Welcome { .. } => "welcome",
        HostMessage::PairPending { .. } => "pair_pending",
        HostMessage::Refused { .. } => "refused",
        HostMessage::Access { .. } => "access",
        HostMessage::Snapshot { .. } => "snapshot",
        HostMessage::Projects { .. } => "projects",
        HostMessage::Thread { .. } => "thread",
        HostMessage::ThreadRemoved { .. } => "thread_removed",
        HostMessage::Prompt { .. } => "prompt",
        HostMessage::PromptResolved { .. } => "prompt_resolved",
        HostMessage::TurnFinished { .. } => "turn_finished",
        HostMessage::Unknown => panic!("a fixture this build doesn't know"),
    };
    let named: HashSet<String> = read(HOST).iter().map(|m| name(m).to_string()).collect();
    assert_eq!(golden::<HostMessage>(HOST), named);
    assert_eq!(named.len(), 11);

    let name = |message: &ClientMessage| match message {
        ClientMessage::Hello(_) => "hello",
        ClientMessage::AnswerPermission { .. } => "answer_permission",
        ClientMessage::AnswerElicitation { .. } => "answer_elicitation",
        ClientMessage::Unknown => panic!("a fixture this build doesn't know"),
    };
    let named: HashSet<String> = read(CLIENT).iter().map(|m| name(m).to_string()).collect();
    assert_eq!(golden::<ClientMessage>(CLIENT), named);
    assert_eq!(named.len(), 3);
}

/// The script both demos (the phone's, the browser's) play.
#[test]
fn the_demo_speaks_the_protocol() {
    const DEMO: &str = include_str!(
        "../../../apps/mobile/src-tauri/plugins/host-link/android/src/main/assets/demo-host.json"
    );
    let script: HashMap<String, Value> = serde_json::from_str(DEMO).unwrap();
    assert!(!script.is_empty());
    for messages in script.into_values() {
        golden::<HostMessage>(&messages.to_string());
    }
}

#[test]
fn todays_handshake_is_what_this_build_offers() {
    let Some(HostMessage::Welcome { offer, .. }) = read(HOST).into_iter().nth(1) else {
        panic!("not the welcome");
    };
    assert_eq!(offer, Offer::ours());
    let Some(ClientMessage::Hello(hello)) = read(CLIENT).into_iter().next() else {
        panic!("not the hello");
    };
    assert_eq!(hello.offer, Offer::ours());
}

#[test]
fn reads_older_builds() {
    let messages: Vec<ClientMessage> = read(include_str!("../fixtures/older/client.json"));
    for message in messages {
        let ClientMessage::Hello(hello) = message else {
            panic!("{message:?}");
        };
        // It says no features, and has those of its time.
        let agreed = Offer::ours().agree(&hello.offer).unwrap();
        assert_eq!(agreed.protocol, 1);
        for feature in ["projects", "thread_counts", "send_to_phones"] {
            assert!(agreed.has(feature), "{feature}");
        }
    }
    let messages: Vec<HostMessage> = read(include_str!("../fixtures/older/host.json"));
    assert!(!messages.contains(&HostMessage::Unknown));
    assert!(matches!(
        &messages[1],
        HostMessage::Snapshot { projects, threads, .. }
            if projects.is_empty() && threads[0].updated_at == 0
    ));
}

#[test]
fn reads_newer_builds() {
    let messages: Vec<ClientMessage> = read(include_str!("../fixtures/newer/client.json"));
    let [ClientMessage::Hello(hello), ClientMessage::Unknown, ClientMessage::AnswerPermission { approved: true, .. }] =
        &messages[..]
    else {
        panic!("{messages:?}");
    };
    let agreed = Offer::ours().agree(&hello.offer).unwrap();
    assert_eq!(agreed.protocol, PROTOCOL);
    assert!(agreed.has("thread_counts"));
    assert!(!agreed.has("projects") && !agreed.has("mind_reading"));

    let messages: Vec<HostMessage> = read(include_str!("../fixtures/newer/host.json"));
    let [HostMessage::Welcome { .. }, HostMessage::Unknown, HostMessage::Snapshot {
        threads, prompts, ..
    }, HostMessage::TurnFinished { outcome, .. }, HostMessage::Refused { reason, .. }, HostMessage::Access { access }] =
        &messages[..]
    else {
        panic!("{messages:?}");
    };
    assert_eq!(threads[0].state, ThreadState::Unknown);
    assert_eq!(threads[1].waiting_for, Some(PromptKind::Unknown));
    assert_eq!(prompts[0].kind, PromptKind::Unknown);
    assert_eq!((prompts[0].id(), prompts[0].thread_id()), ("r1", "t1"));
    assert_eq!(*outcome, Outcome::Unknown);
    assert_eq!(*reason, RefusedReason::Unknown);
    assert_eq!(Access::from(access.level), Access::Read);
}

#[test]
fn agrees_on_the_newest_version_both_speak() {
    let speaks = |min, max| Offer {
        protocol: max,
        min_protocol: Some(min),
        features: Some(vec![]),
    };
    let agree = |ours: Offer, theirs| ours.agree(&theirs).map(|a| a.protocol);
    assert_eq!(agree(speaks(1, 3), speaks(2, 5)), Ok(3));
    assert_eq!(agree(speaks(2, 5), speaks(1, 3)), Ok(3));
    assert_eq!(agree(speaks(3, 4), speaks(1, 2)), Err(TooOld::Them));
    assert_eq!(agree(speaks(1, 2), speaks(3, 4)), Err(TooOld::Us));
    // One that names a single version speaks only that.
    let single = Offer {
        min_protocol: None,
        ..speaks(1, 2)
    };
    assert_eq!(agree(speaks(1, 1), single), Err(TooOld::Us));
}

#[test]
fn a_phone_gets_only_the_features_it_lists() {
    let with = |features: &[&str]| {
        let theirs = Offer {
            features: Some(features.iter().map(|f| f.to_string()).collect()),
            ..Offer::ours()
        };
        let agreed = Offer::ours().agree(&theirs).unwrap();
        read::<HostMessage>(HOST)
            .into_iter()
            .filter_map(|m| m.limited_to(&agreed))
            .map(|m| serde_json::to_value(m).unwrap())
            .collect::<Vec<_>>()
    };
    let all: Vec<Value> = serde_json::from_str(HOST).unwrap();
    assert_eq!(with(FEATURES), all);

    let none = with(&[]);
    assert_eq!(none.len(), all.len() - 1);
    let text = json!(none).to_string();
    for field in ["\"projects\":", "isBoard", "runningSubAgents", "waitingFor"] {
        assert!(!text.contains(field), "{field}");
    }
    // The threads themselves still come.
    assert_eq!(none[2]["threads"][0]["projectName"], "studio");
}

#[test]
fn a_sub_agents_prompt_shows_under_its_owner() {
    let prompt = |request| RemotePrompt {
        kind: PromptKind::Permission,
        request,
    };
    let sub = json!({ "id": "r", "threadId": "sub", "ownerThreadId": "main" });
    assert_eq!(prompt(sub).thread_id(), "main");
    let own = json!({ "id": "r", "threadId": "main", "ownerThreadId": null });
    assert_eq!(prompt(own).thread_id(), "main");
}
