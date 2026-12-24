//! The whole server as a phone meets it: over a real socket on this machine,
//! with the app's events going through its `AppContext`.

use super::*;
use crate::acp::elicitation::{ask, respond_elicitation, ElicitationAnswer};
use crate::app_context::tests::{test_context, TestContext};
use crate::commands::SubAgentLink;
use crate::notifications::{on_turn_end, Target, TurnOutcome};
use crate::tools::permissions::request_permission_with_reason;
use agent_client_protocol::v1::schema::ElicitationAction;
use ai_leash_protocol::prompts::PermissionKind;
use futures_util::{SinkExt, StreamExt};
use serde_json::{json, Value};
use std::time::Duration;
use tokio::net::TcpStream;
use tokio::time::timeout;
use tokio_tungstenite::tungstenite::Message;
use tokio_tungstenite::{connect_async, MaybeTlsStream, WebSocketStream};

struct TestPhone(WebSocketStream<MaybeTlsStream<TcpStream>>);

impl TestPhone {
    /// As the builds from before `Offer` did.
    async fn connect(t: &TestContext, token: Option<&str>) -> Self {
        let hello = json!({
            "type": "hello", "protocol": 1, "token": token, "pair": token.is_none(),
            "device": { "id": "p1", "name": "Pixel" },
        });
        Self::open(t, hello).await
    }

    async fn open(t: &TestContext, hello: Value) -> Self {
        let port = t.ctx.state.remote.settings.lock().unwrap().port.unwrap();
        let (socket, _) = connect_async(format!("ws://127.0.0.1:{port}/remote"))
            .await
            .unwrap();
        let mut phone = Self(socket);
        phone.say(hello).await;
        phone
    }

    async fn say(&mut self, message: Value) {
        self.0
            .send(Message::text(message.to_string()))
            .await
            .unwrap();
    }

    /// The next `kind` of message, past any others.
    async fn hear(&mut self, kind: &str) -> Value {
        self.hear_up_to(kind).await.pop().unwrap()
    }

    /// Every message up to and with the next `kind`.
    async fn hear_up_to(&mut self, kind: &str) -> Vec<Value> {
        let next = async {
            let mut heard = Vec::new();
            loop {
                let frame = self.0.next().await.expect("closed").unwrap();
                let Message::Text(text) = frame else { continue };
                let message: Value = serde_json::from_str(&text).unwrap();
                let done = message["type"] == kind;
                heard.push(message);
                if done {
                    break heard;
                }
            }
        };
        timeout(Duration::from_secs(10), next)
            .await
            .unwrap_or_else(|_| panic!("no {kind}"))
    }
}

async fn set(t: &TestContext, patch: Value) -> RemoteStatus {
    let patch = serde_json::from_value(patch).unwrap();
    set_remote_settings(&t.ctx, patch).await.unwrap()
}

#[tokio::test(flavor = "multi_thread")]
async fn a_phone_pairs_answers_and_is_removed() {
    let t = test_context();
    let message = crate::thread::ChatMessage {
        role: "user".into(),
        content: "Fix the build".into(),
        tool_calls: None,
        attachments: vec![],
    };
    db::save_message(&t.ctx.state.db, "t1", "/code/studio", &message);
    crate::notifications::set_focused(&t.ctx.state, false);
    init(&t.ctx, "1.2.3".into());
    // Not discoverable: a test announces nothing on the network.
    let on = set(&t, json!({ "enabled": true })).await;
    assert_eq!((on.error, on.discoverable), (None, false));

    // A new phone waits for the user, who hears of it.
    let mut phone = TestPhone::connect(&t, None).await;
    phone.hear("pair_pending").await;
    assert_eq!(t.notifications.take()[0].opens, Target::Connectivity);
    let request = &get_remote_status(&t.ctx).await.unwrap().requests[0];
    answer_pair_request(&t.ctx, request.id.clone(), true).unwrap();
    let welcome = phone.hear("welcome").await;
    assert_eq!(welcome["host"]["version"], "1.2.3");
    let token = welcome["token"].as_str().unwrap().to_string();
    let snapshot = phone.hear("snapshot").await;
    assert_eq!(snapshot["threads"][0]["id"], "t1");

    // An agent asks, and the phone's answer is what it gets.
    let ctx = t.ctx.clone();
    let asking = tokio::spawn(async move {
        let title = "Run shell command".to_string();
        let detail = "make".to_string();
        request_permission_with_reason(&ctx, "t1", PermissionKind::Shell, title, detail, None).await
    });
    let prompt = phone.hear("prompt").await["prompt"].take();
    assert_eq!(prompt["request"]["detail"], "make");
    let id = &prompt["request"]["id"];
    phone
        .say(json!({ "type": "answer_permission", "requestId": id, "approved": true }))
        .await;
    assert_eq!(&phone.hear("prompt_resolved").await["requestId"], id);
    assert!(asking.await.unwrap().approved);

    // How a turn ended, unless the user switched that off.
    on_turn_end(
        &t.ctx,
        "t1",
        TurnOutcome::Failed("No disk space".into()),
        false,
    );
    assert_eq!(phone.hear("turn_finished").await["error"], "No disk space");
    set(&t, json!({ "sendFailed": false })).await;
    on_turn_end(&t.ctx, "t1", TurnOutcome::Failed("Not told".into()), false);
    on_turn_end(&t.ctx, "t1", TurnOutcome::Completed, false);
    assert_eq!(phone.hear("turn_finished").await["outcome"], "completed");

    // It goes away, for days even: nothing's wrong, and it was here until now.
    db::set_last_seen(&t.ctx.state.db, 1);
    drop(phone);
    let gone = async {
        loop {
            let status = get_remote_status(&t.ctx).await.unwrap();
            if !status.phones[0].is_connected && status.phones[0].last_seen_at > 1 {
                break status;
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    };
    let gone = timeout(Duration::from_secs(10), gone).await.unwrap();
    assert_eq!(gone.error, None);

    // It comes back with its token, without asking again.
    let mut phone = TestPhone::connect(&t, Some(&token)).await;
    assert!(phone.hear("welcome").await["token"].is_null());
    phone.hear("snapshot").await;

    let id = gone.phones[0].id.clone();
    revoke_phone(&t.ctx, id).await.unwrap();
    assert_eq!(phone.hear("refused").await["reason"], "not_paired");
    let mut phone = TestPhone::connect(&t, Some(&token)).await;
    assert_eq!(phone.hear("refused").await["reason"], "not_paired");
    stop(&t.ctx.state);
}

/// As the switch does, but without announcing anything on the network.
fn let_find(t: &TestContext) {
    t.ctx.state.remote.settings.lock().unwrap().discoverable = true;
}

async fn is_found(t: &TestContext) -> bool {
    get_remote_status(&t.ctx).await.unwrap().discoverable
}

#[tokio::test(flavor = "multi_thread")]
async fn being_found_ends_once_a_phone_is_allowed_or_connects() {
    let t = test_context();
    init(&t.ctx, "1.2.3".into());
    set(&t, json!({ "enabled": true })).await;

    let_find(&t);
    let mut phone = TestPhone::connect(&t, None).await;
    phone.hear("pair_pending").await;
    assert!(is_found(&t).await);
    let request = &get_remote_status(&t.ctx).await.unwrap().requests[0];
    t.events.take();
    answer_pair_request(&t.ctx, request.id.clone(), true).unwrap();
    // By the time Settings reads the status again.
    assert!(!is_found(&t).await);
    let changed = ("remote://changed".to_string(), Value::Null);
    assert!(t.events.take().contains(&changed));
    let first = phone.hear("welcome").await["token"].take();

    // One that's still paired gets in without asking, though it lost its token.
    let_find(&t);
    let mut again = TestPhone::connect(&t, None).await;
    let second = again.hear("welcome").await["token"].take();
    assert_ne!(first, second);
    assert!(!is_found(&t).await);
    let status = get_remote_status(&t.ctx).await.unwrap();
    assert!(status.requests.is_empty());
    assert_eq!(status.phones.len(), 1);

    let_find(&t);
    let mut again = TestPhone::connect(&t, second.as_str()).await;
    again.hear("welcome").await;
    assert!(!is_found(&t).await);
    stop(&t.ctx.state);
}

/// The first of a fixture's messages, a `hello`.
fn hello_of(fixture: &str) -> Value {
    serde_json::from_str::<Value>(fixture).unwrap()[0].take()
}

/// Whichever build the phone has: it's let in, and hears as much as it can
/// make use of.
#[tokio::test(flavor = "multi_thread")]
async fn older_and_newer_phones_work() {
    let t = test_context();
    let message = crate::thread::ChatMessage {
        role: "user".into(),
        content: "Fix the build".into(),
        tool_calls: None,
        attachments: vec![],
    };
    db::save_message(&t.ctx.state.db, "t1", "/code/studio", &message);
    db::record_sub_agent_started(&t.ctx.state.db, "sub", "t1", "Look around", "m", None);
    init(&t.ctx, "1.2.3".into());
    set(&t, json!({ "enabled": true })).await;

    let today = include_str!("../../../protocol/fixtures/client.json");
    let older = include_str!("../../../protocol/fixtures/older/client.json");
    let newer = include_str!("../../../protocol/fixtures/newer/client.json");
    let mut heard = Vec::new();
    for fixture in [today, older, newer] {
        let mut phone = TestPhone::open(&t, hello_of(fixture)).await;
        // The first has to be allowed; it's the same phone after that.
        if heard.is_empty() {
            phone.hear("pair_pending").await;
            let request = &get_remote_status(&t.ctx).await.unwrap().requests[0];
            answer_pair_request(&t.ctx, request.id.clone(), true).unwrap();
        }
        let welcome = phone.hear("welcome").await;
        assert_eq!(
            (&welcome["protocol"], &welcome["minProtocol"]),
            (&json!(1), &json!(1))
        );
        assert!(welcome["features"]
            .as_array()
            .unwrap()
            .contains(&json!("projects")));
        heard.push(phone.hear("snapshot").await);

        // What this build doesn't know is no reason to hang up.
        phone.say(json!({ "type": "dance", "steps": 3 })).await;
        phone
            .say(json!({ "type": "answer_permission", "requestId": "gone", "approved": true, "note": "" }))
            .await;
        assert_eq!(phone.hear("prompt_resolved").await["requestId"], "gone");
    }
    assert_eq!(heard[0]["projects"][0]["name"], "studio");
    assert_eq!(heard[0]["threads"][0]["runningSubAgents"], 1);
    assert_eq!(heard[0], heard[1]);
    // The newer one no longer lists `projects`.
    assert!(heard[2]["projects"].is_null());
    assert_eq!(heard[2]["threads"][0]["runningSubAgents"], 1);
    stop(&t.ctx.state);
}

/// A phone that lists `character_theme` takes the computer's Sanrio theme,
/// after the snapshot and when the user picks another; an older one never
/// hears of it.
#[tokio::test(flavor = "multi_thread")]
async fn phones_follow_the_computers_character_theme() {
    let t = test_context();
    init(&t.ctx, "1.2.3".into());
    set(&t, json!({ "enabled": true })).await;
    crate::character::set_character_theme(&t.ctx, "kuromi".into()).unwrap();

    let today = include_str!("../../../protocol/fixtures/client.json");
    let mut phone = TestPhone::open(&t, hello_of(today)).await;
    phone.hear("pair_pending").await;
    let request = &get_remote_status(&t.ctx).await.unwrap().requests[0];
    answer_pair_request(&t.ctx, request.id.clone(), true).unwrap();
    phone.hear("snapshot").await;
    assert_eq!(phone.hear("character_theme").await["character"], "kuromi");
    crate::character::set_character_theme(&t.ctx, "none".into()).unwrap();
    assert_eq!(phone.hear("character_theme").await["character"], "none");

    let older = include_str!("../../../protocol/fixtures/older/client.json");
    let mut old = TestPhone::open(&t, hello_of(older)).await;
    crate::character::set_character_theme(&t.ctx, "keroppi".into()).unwrap();
    old.say(json!({ "type": "answer_permission", "requestId": "gone", "approved": true }))
        .await;
    let heard = old.hear_up_to("prompt_resolved").await;
    assert!(heard.iter().any(|m| m["type"] == "snapshot"));
    assert!(
        !heard.iter().any(|m| m["type"] == "character_theme"),
        "{heard:?}"
    );
    assert_eq!(phone.hear("character_theme").await["character"], "keroppi");
    stop(&t.ctx.state);
}

#[tokio::test(flavor = "multi_thread")]
async fn a_phone_with_no_version_in_common_is_told_which_app_to_update() {
    let t = test_context();
    init(&t.ctx, "1.2.3".into());
    set(&t, json!({ "enabled": true })).await;
    for (min, max, reason) in [(8, 9, "desktop_too_old"), (0, 0, "phone_too_old")] {
        let mut hello = hello_of(include_str!("../../../protocol/fixtures/client.json"));
        hello["minProtocol"] = json!(min);
        hello["protocol"] = json!(max);
        let mut phone = TestPhone::open(&t, hello).await;
        let refused = phone.hear("refused").await;
        assert_eq!(refused["reason"], reason);
        assert!(refused["message"]
            .as_str()
            .unwrap()
            .starts_with("Update AI Leash on "));
        // The user isn't bothered with it.
        assert!(get_remote_status(&t.ctx).await.unwrap().requests.is_empty());
    }
    stop(&t.ctx.state);
}

/// Neither the window nor the phone lists a sub-agent's thread: its question
/// is asked in the thread it works for, on both, until either answers.
#[tokio::test(flavor = "multi_thread")]
async fn a_sub_agents_question_is_asked_in_its_owners_thread_on_both_sides() {
    let t = test_context();
    let message = crate::thread::ChatMessage {
        role: "user".into(),
        content: "Watch the memory".into(),
        tool_calls: None,
        attachments: vec![],
    };
    db::save_message(&t.ctx.state.db, "t1", "/code/studio", &message);
    db::record_sub_agent_started(&t.ctx.state.db, "sub", "t1", "Look around", "m", None);
    let _link = SubAgentLink::new(&t.ctx.state, "t1", "sub");
    init(&t.ctx, "1.2.3".into());
    set(&t, json!({ "enabled": true })).await;
    let mut phone = TestPhone::connect(&t, None).await;
    phone.hear("pair_pending").await;
    let request = &get_remote_status(&t.ctx).await.unwrap().requests[0];
    answer_pair_request(&t.ctx, request.id.clone(), true).unwrap();
    let threads = phone.hear("snapshot").await["threads"].take();

    let in_window = |name: &str| {
        let mut events = t.events.take().into_iter();
        let (_, payload) = events.find(|(event, _)| event == name).expect(name);
        payload
    };
    for is_answered_on_phone in [true, false] {
        let ctx = t.ctx.clone();
        let schema = json!({ "type": "object", "properties": {} });
        let asking = tokio::spawn(async move { ask(&ctx, "sub", "Go on?".into(), schema).await });
        let request = phone.hear("prompt").await["prompt"]["request"].take();
        assert_eq!(in_window("elicitation://request"), request);
        assert_eq!(request["threadId"], "sub");
        assert_eq!(request["ownerThreadId"], "t1");
        // The thread the phone has a title for.
        assert_eq!(threads[0]["id"], request["ownerThreadId"]);
        assert_eq!(threads[0]["title"], "Watch the memory");

        let id = request["id"].as_str().unwrap();
        if is_answered_on_phone {
            phone
                .say(json!({
                    "type": "answer_elicitation", "requestId": id,
                    "answer": { "action": "decline" },
                }))
                .await;
        } else {
            respond_elicitation(&t.ctx, id.into(), ElicitationAnswer::Decline).unwrap();
        }
        assert_eq!(phone.hear("prompt_resolved").await["requestId"], id);
        assert_eq!(in_window("elicitation://resolved")["id"], id);
        assert_eq!(asking.await.unwrap(), ElicitationAction::Decline);
    }
    stop(&t.ctx.state);
}
