//! The whole server as a phone meets it: over a real socket on this machine,
//! with the app's events going through its `AppContext`.

use super::*;
use crate::acp::elicitation::{ask, respond_elicitation, ElicitationAnswer};
use crate::acp::AcpCommand;
use crate::app_context::tests::{test_context, TestContext};
use crate::commands::SubAgentLink;
use crate::git;
use crate::notifications::{on_turn_end, Target, TurnOutcome};
use crate::tools::permissions::request_permission_with_reason;
use agent_client_protocol::v1::schema::ElicitationAction;
use ai_leash_protocol::prompts::PermissionKind;
use ai_leash_protocol::remote::{HOST_ID_HEADER, TLS_HEADER};
use futures_util::{SinkExt, StreamExt};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::HashSet;
use std::sync::Arc;
use std::time::Duration;
use tokio::net::TcpStream;
use tokio::time::timeout;
use tokio_rustls::client::TlsStream;
use tokio_rustls::rustls::client::danger::{
    HandshakeSignatureValid, ServerCertVerified, ServerCertVerifier,
};
use tokio_rustls::rustls::crypto::{ring, verify_tls12_signature, verify_tls13_signature};
use tokio_rustls::rustls::pki_types::{CertificateDer, ServerName, UnixTime};
use tokio_rustls::rustls::{
    CertificateError, ClientConfig, DigitallySignedStruct, Error, SignatureScheme,
};
use tokio_rustls::TlsConnector;
use tokio_tungstenite::tungstenite::handshake::client::Response;
use tokio_tungstenite::tungstenite::Message;
use tokio_tungstenite::{client_async, WebSocketStream};

fn port(t: &TestContext) -> u16 {
    t.ctx.state.remote.settings.lock().unwrap().port.unwrap()
}

async fn tcp(t: &TestContext) -> TcpStream {
    TcpStream::connect(("127.0.0.1", port(t))).await.unwrap()
}

/// As the phone's `CertificatePin` does: only the certificate it knows, if it
/// knows one.
#[derive(Debug)]
struct Pin(Option<String>);

impl ServerCertVerifier for Pin {
    fn verify_server_cert(
        &self,
        certificate: &CertificateDer<'_>,
        _: &[CertificateDer<'_>],
        _: &ServerName<'_>,
        _: &[u8],
        _: UnixTime,
    ) -> Result<ServerCertVerified, Error> {
        match &self.0 {
            Some(pin) if *pin != fingerprint(certificate) => {
                Err(CertificateError::ApplicationVerificationFailure.into())
            }
            _ => Ok(ServerCertVerified::assertion()),
        }
    }

    fn verify_tls12_signature(
        &self,
        message: &[u8],
        certificate: &CertificateDer<'_>,
        signed: &DigitallySignedStruct,
    ) -> Result<HandshakeSignatureValid, Error> {
        let algorithms = ring::default_provider().signature_verification_algorithms;
        verify_tls12_signature(message, certificate, signed, &algorithms)
    }

    fn verify_tls13_signature(
        &self,
        message: &[u8],
        certificate: &CertificateDer<'_>,
        signed: &DigitallySignedStruct,
    ) -> Result<HandshakeSignatureValid, Error> {
        let algorithms = ring::default_provider().signature_verification_algorithms;
        verify_tls13_signature(message, certificate, signed, &algorithms)
    }

    fn supported_verify_schemes(&self) -> Vec<SignatureScheme> {
        let algorithms = ring::default_provider().signature_verification_algorithms;
        algorithms.supported_schemes()
    }
}

fn fingerprint(certificate: &CertificateDer) -> String {
    let digest = Sha256::digest(certificate);
    digest.iter().map(|b| format!("{b:02x}")).collect()
}

async fn encrypt(t: &TestContext, pin: Option<&str>) -> std::io::Result<TlsStream<TcpStream>> {
    let config = ClientConfig::builder_with_provider(Arc::new(ring::default_provider()))
        .with_safe_default_protocol_versions()
        .unwrap()
        .dangerous()
        .with_custom_certificate_verifier(Arc::new(Pin(pin.map(Into::into))))
        .with_no_client_auth();
    let address = "127.0.0.1".try_into().unwrap();
    TlsConnector::from(Arc::new(config))
        .connect(address, tcp(t).await)
        .await
}

struct TestPhone(WebSocketStream<Box<dyn server::Stream>>);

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
        let (mut phone, _) = Self::over(tcp(t).await).await;
        phone.say(hello).await;
        phone
    }

    /// As today's: encrypted, by its fixture's `hello`. Also the certificate it
    /// was shown.
    async fn open_encrypted(
        t: &TestContext,
        pin: Option<&str>,
        id: &str,
        token: Option<&str>,
    ) -> (Self, String) {
        let stream = encrypt(t, pin).await.unwrap();
        let shown = fingerprint(&stream.get_ref().1.peer_certificates().unwrap()[0]);
        let (mut phone, response) = Self::over(stream).await;
        assert!(response.headers().contains_key(HOST_ID_HEADER));
        assert!(!response.headers().contains_key(TLS_HEADER));
        let mut hello = hello_of(include_str!("../../../protocol/fixtures/client.json"));
        hello["device"]["id"] = json!(id);
        hello["token"] = json!(token);
        hello["pair"] = json!(token.is_none());
        phone.say(hello).await;
        (phone, shown)
    }

    async fn over(stream: impl server::Stream + 'static) -> (Self, Response) {
        let stream: Box<dyn server::Stream> = Box::new(stream);
        let (socket, response) = client_async("ws://computer/remote", stream).await.unwrap();
        (Self(socket), response)
    }

    async fn say(&mut self, message: Value) {
        self.0
            .send(Message::text(message.to_string()))
            .await
            .unwrap();
    }

    /// The next `kind` of message, past any others.
    async fn hear(&mut self, kind: &str) -> Value {
        self.next(kind).await.1
    }

    /// The types of all that comes up to the next `kind`, and with it.
    async fn hears_until(&mut self, kind: &str) -> Vec<String> {
        self.next(kind).await.0
    }

    async fn next(&mut self, kind: &str) -> (Vec<String>, Value) {
        let mut types = Vec::new();
        let next = async {
            loop {
                let frame = self.0.next().await.expect("closed").unwrap();
                let Message::Text(text) = frame else { continue };
                let message: Value = serde_json::from_str(&text).unwrap();
                types.push(message["type"].as_str().unwrap().to_string());
                if message["type"] == kind {
                    break message;
                }
            }
        };
        let message = timeout(Duration::from_secs(10), next)
            .await
            .unwrap_or_else(|_| panic!("no {kind}"));
        (types, message)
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
    db::save_message(&t.ctx.state.db, "t2", "/code/studio", &message);
    db::set_thread_done(&t.ctx.state.db, "t2", true).unwrap();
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
    // The done one is only counted, and the older one has no use for that.
    assert_eq!(heard[0]["threads"].as_array().unwrap().len(), 1);
    let done = heard[0].as_object_mut().unwrap().remove("done").unwrap();
    assert_eq!((&done["count"], &done["taskCount"]), (&json!(1), &json!(0)));
    assert_eq!(heard[0], heard[1]);
    // The newer one no longer lists `projects`.
    assert!(heard[2]["projects"].is_null());
    assert_eq!(heard[2]["threads"][0]["runningSubAgents"], 1);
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

/// The certificate a phone pins stays the same, whatever else happens to the
/// server, and is all it needs to tell this computer from another.
#[tokio::test(flavor = "multi_thread")]
async fn a_phone_pins_the_certificate_it_was_paired_with() {
    let t = test_context();
    init(&t.ctx, "1.2.3".into());
    set(&t, json!({ "enabled": true })).await;
    let (mut phone, pin) = TestPhone::open_encrypted(&t, None, "p1", None).await;
    phone.hear("pair_pending").await;
    let request = &get_remote_status(&t.ctx).await.unwrap().requests[0];
    answer_pair_request(&t.ctx, request.id.clone(), true).unwrap();
    let token = phone.hear("welcome").await["token"].take();
    phone.hear("snapshot").await;

    // Also once it was off and on again.
    set(&t, json!({ "enabled": false })).await;
    set(&t, json!({ "enabled": true })).await;
    let (mut phone, _) = TestPhone::open_encrypted(&t, Some(&pin), "p1", token.as_str()).await;
    assert!(phone.hear("welcome").await["token"].is_null());

    // Another computer, whatever it says it is, isn't talked to at all.
    let other = test_context();
    init(&other.ctx, "1.2.3".into());
    set(&other, json!({ "enabled": true })).await;
    let refused = encrypt(&other, Some(&pin)).await.unwrap_err().to_string();
    assert!(refused.contains("certificate"), "{refused}");
    stop(&other.ctx.state);
    stop(&t.ctx.state);
}

/// Paired before either app could encrypt: it goes on as it was, and once
/// it's updated it moves over by itself.
#[tokio::test(flavor = "multi_thread")]
async fn a_phone_paired_unencrypted_moves_over_without_asking() {
    let t = test_context();
    init(&t.ctx, "1.2.3".into());
    set(&t, json!({ "enabled": true })).await;
    let mut phone = TestPhone::connect(&t, None).await;
    phone.hear("pair_pending").await;
    let request = &get_remote_status(&t.ctx).await.unwrap().requests[0];
    answer_pair_request(&t.ctx, request.id.clone(), true).unwrap();
    let old = phone.hear("welcome").await["token"].take();
    let mut phone = TestPhone::connect(&t, old.as_str()).await;
    phone.hear("snapshot").await;

    // One that can encrypt but got here unencrypted hears so before its hello.
    let (_, response) = TestPhone::over(tcp(&t).await).await;
    assert!(response.headers().contains_key(TLS_HEADER));

    let (mut phone, pin) = TestPhone::open_encrypted(&t, None, "p1-tls", old.as_str()).await;
    let new = phone.hear("welcome").await["token"].take();
    assert!(new.is_string() && new != old);
    let status = get_remote_status(&t.ctx).await.unwrap();
    assert!(status.requests.is_empty());
    assert_eq!(status.phones.len(), 1);
    let (mut phone, _) = TestPhone::open_encrypted(&t, Some(&pin), "p1-tls", new.as_str()).await;
    phone.hear("welcome").await;

    // What went over the network unencrypted no longer lets anyone in.
    let mut overheard = TestPhone::connect(&t, old.as_str()).await;
    assert_eq!(overheard.hear("refused").await["reason"], "not_paired");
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

/// Asks, follows a thread, and starts from nothing on the next connection.
#[tokio::test(flavor = "multi_thread")]
async fn a_phone_asks_for_a_thread_and_follows_it() {
    let t = test_context();
    let message = crate::thread::ChatMessage {
        role: "user".into(),
        content: "Fix the build".into(),
        tool_calls: None,
        attachments: vec![],
    };
    for id in ["t1", "t2"] {
        db::save_message(&t.ctx.state.db, id, "/code/studio", &message);
    }
    init(&t.ctx, "1.2.3".into());
    set(&t, json!({ "enabled": true })).await;
    let (mut phone, pin) = TestPhone::open_encrypted(&t, None, "p1", None).await;
    phone.hear("pair_pending").await;
    let request = &get_remote_status(&t.ctx).await.unwrap().requests[0];
    answer_pair_request(&t.ctx, request.id.clone(), true).unwrap();
    let listed = phone.hear("snapshot").await["threads"].take();
    let listed = listed.as_array().unwrap();
    let listed = listed.iter().find(|thread| thread["id"] == "t1").unwrap();

    let ask = |id: &str, method: &str, params: Value| json!({ "type": "request", "id": id, "method": method, "params": params });
    let get = |id: &str, thread: &str| ask(id, "threads.get", json!({ "threadId": thread }));
    phone.say(get("a", "t1")).await;
    let response = phone.hear("response").await;
    assert_eq!(
        response,
        json!({ "type": "response", "id": "a", "result": { "thread": listed } })
    );
    phone.say(ask("d", "threads.done", json!({}))).await;
    let response = phone.hear("response").await;
    assert_eq!(response["result"], json!({ "threads": [] }));
    for (request, code) in [
        (get("b", "gone"), "not_found"),
        (ask("b", "threads.get", json!({})), "invalid_params"),
        (
            json!({ "type": "request", "id": "b", "method": "threads.get" }),
            "invalid_params",
        ),
        (ask("b", "threads.dance", json!({})), "unknown_method"),
        (ask("b", "board.dance", json!({})), "unknown_method"),
        (ask("b", "moon.get", json!({})), "unknown_method"),
    ] {
        phone.say(request).await;
        let response = phone.hear("response").await;
        assert_eq!(
            (&response["id"], &response["error"]["code"]),
            (&json!("b"), &json!(code))
        );
        assert!(response["result"].is_null());
    }

    // Only the one it follows, until it no longer does.
    let topic = |kind: &str, topic: &str| json!({ "type": kind, "topic": topic });
    phone.say(topic("subscribe", "moon:full")).await;
    let refused = phone.hear("unsubscribed").await;
    assert_eq!(
        (&refused["topic"], &refused["error"]["code"]),
        (&json!("moon:full"), &json!("unknown_topic"))
    );
    phone.say(topic("subscribe", "thread:t1")).await;
    // Answered after it: it counts by now.
    phone.say(get("c", "t1")).await;
    phone.hear("response").await;
    let set_running = |id: &str, active: bool| {
        let mut generating = t.ctx.state.generating.lock().unwrap();
        if active {
            generating.insert(id.into());
        } else {
            generating.remove(id);
        }
        drop(generating);
        let payload = json!({ "threadId": id, "active": active });
        t.ctx.emit("thread://generating", payload).unwrap();
    };
    set_running("t2", true);
    set_running("t1", true);
    let event = phone.hear("event").await;
    assert_eq!(event["topic"], "thread:t1");
    assert_eq!(event["payload"]["type"], "thread");
    assert_eq!(event["payload"]["thread"]["state"], "running");
    phone.say(topic("unsubscribe", "thread:t1")).await;
    phone.say(get("d", "t1")).await;
    assert_eq!(
        phone.hear("response").await["result"]["thread"]["state"],
        "running"
    );
    set_running("t1", false);
    assert_eq!(phone.hears_until("thread").await, ["thread"]);

    // A subscription ends with its connection.
    phone.say(topic("subscribe", "thread:t1")).await;
    drop(phone);
    let (mut phone, _) = TestPhone::open_encrypted(&t, Some(&pin), "p1", None).await;
    phone.hear("snapshot").await;
    set_running("t1", true);
    phone.hear("thread").await;
    phone.say(get("e", "t1")).await;
    assert_eq!(phone.hears_until("response").await, ["response"]);

    // One from before there were requests can't make any.
    let mut older = hello_of(include_str!("../../../protocol/fixtures/older/client.json"));
    older["device"]["id"] = json!("p1");
    let stream = encrypt(&t, Some(&pin)).await.unwrap();
    let (mut phone, _) = TestPhone::over(stream).await;
    phone.say(older).await;
    phone.hear("snapshot").await;
    phone.say(get("f", "t1")).await;
    assert_eq!(
        phone.hear("response").await["error"]["code"],
        "unknown_method"
    );
    phone.say(topic("subscribe", "thread:t1")).await;
    assert_eq!(
        phone.hear("unsubscribed").await["error"]["code"],
        "unknown_topic"
    );
    stop(&t.ctx.state);
}

/// What's saved, a page at a time, and what happens from there on, as the
/// window hears it.
#[tokio::test(flavor = "multi_thread")]
async fn a_phone_reads_a_thread_live() {
    let t = test_context();
    let state = &t.ctx.state;
    let message = |role: &str, content: &str| crate::thread::ChatMessage {
        role: role.into(),
        content: content.into(),
        tool_calls: None,
        attachments: vec![],
    };
    let save = |id: &str, role: &str, content: &str| {
        db::save_message(&state.db, id, "/code/studio", &message(role, content));
    };
    for turn in 1..=3 {
        save("t1", "user", &format!("Question {turn}"));
        save("t1", "assistant", &format!("Answer {turn}"));
    }
    db::record_sub_agent_started(&state.db, "sub", "t1", "Look around", "m", None);
    save("sub", "user", "Look around in src");
    db::ensure_side_thread(&state.db, "side", "t1").unwrap();
    save("side", "user", "What does this do?");
    db::ensure_side_thread(&state.db, "unused", "t1").unwrap();
    let term = |id: &str, ended| crate::bg_terminals::tests::term(id, "t1", 7, ended);
    state.bg_terminals.add(term("ab12", None));
    state.bg_terminals.add(term("ended", Some(8)));
    init(&t.ctx, "1.2.3".into());
    set(&t, json!({ "enabled": true })).await;
    let (mut phone, _) = TestPhone::open_encrypted(&t, None, "p1", None).await;
    phone.hear("pair_pending").await;
    let request = &get_remote_status(&t.ctx).await.unwrap().requests[0];
    answer_pair_request(&t.ctx, request.id.clone(), true).unwrap();
    phone.hear("snapshot").await;

    async fn ask(phone: &mut TestPhone, method: &str, params: Value) -> Value {
        let method = format!("threads.{method}");
        phone
            .say(json!({ "type": "request", "id": "a", "method": method, "params": params }))
            .await;
        phone.hear("response").await
    }
    let texts = |page: &Value| {
        let items = page["result"]["items"].as_array().unwrap().iter();
        let texts = items.map(|item| item["text"].as_str().unwrap().to_string());
        texts.collect::<Vec<_>>()
    };

    // Back from the end, a turn at a time, until there's no more.
    let mut before = Value::Null;
    for turn in [3, 2, 1] {
        let params = json!({ "threadId": "t1", "before": before, "limit": 1 });
        let page = ask(&mut phone, "history", params).await;
        // One more than asked for: a page begins where a turn does.
        let expected = [format!("Question {turn}"), format!("Answer {turn}")];
        assert_eq!(texts(&page), expected);
        before = page["result"]["before"].clone();
        assert_eq!(before.is_null(), turn == 1);
    }
    let whole = ask(&mut phone, "history", json!({ "threadId": "t1" })).await;
    assert_eq!(texts(&whole).len(), 6);
    assert!(whole["result"]["before"].is_null());
    let gone = ask(&mut phone, "history", json!({ "threadId": "gone" })).await;
    assert_eq!(gone["error"]["code"], "not_found");

    // The threads that go with it are read the same way.
    let related = ask(&mut phone, "related", json!({ "threadId": "t1" })).await;
    let related = &related["result"];
    assert_eq!(related["subAgents"][0]["id"], "sub");
    assert_eq!(related["subAgents"][0]["state"], "running");
    assert_eq!(related["sideThreads"].as_array().unwrap().len(), 1);
    assert_eq!(related["sideThreads"][0]["title"], "What does this do");
    // Without a title, its command names it. One that has ended isn't there.
    let terminal = json!({ "id": "ab12", "threadId": "t1", "name": "true", "startedAt": 7 });
    assert_eq!(related["terminals"], json!([terminal]));
    let sub = ask(&mut phone, "history", json!({ "threadId": "sub" })).await;
    assert_eq!(texts(&sub), ["Look around in src"]);
    let status = ask(&mut phone, "status", json!({ "threadId": "t1" })).await;
    assert_eq!(status["result"], json!({}));

    // From here on it hears the thread, and no other.
    let emit = |id: &str, kind: &str, payload: Value| {
        t.ctx
            .emit(&format!("thread://{id}/{kind}"), payload)
            .unwrap();
    };
    phone
        .say(json!({ "type": "subscribe", "topic": "thread:t1" }))
        .await;
    ask(&mut phone, "get", json!({ "threadId": "t1" })).await;
    emit("t2", "chunk", json!("Someone else's"));
    // Typed on the computer: the window has no event for it.
    crate::thread::push_message(state, "t1", message("user", "Question 4"));
    emit(
        "t1",
        "tool_call",
        json!({ "id": "c1", "name": "Read a", "arguments": {}, "kind": "read", "locations": [] }),
    );
    emit("t1", "tool_result", json!({ "id": "c1", "result": "ok" }));
    emit("t1", "done", Value::Null);
    let mut heard = Vec::new();
    while heard.last() != Some(&json!({ "type": "done" })) {
        let event = phone.hear("event").await;
        assert_eq!(event["topic"], "thread:t1");
        heard.push(event["payload"].clone());
    }
    assert_eq!(
        heard,
        [
            json!({ "type": "user", "text": "Question 4" }),
            json!({ "type": "tool_call", "call": { "callId": "c1", "name": "Read a", "arguments": {}, "kind": "read" } }),
            json!({ "type": "tool_result", "callId": "c1", "result": "ok" }),
            json!({ "type": "done" }),
        ]
    );

    // However the reply is cut up on its way, all of it comes, in order, and
    // before the answer to what was asked after it.
    let words: Vec<String> = (0..50).map(|n| format!("{n} ")).collect();
    for word in &words {
        emit("t1", "chunk", json!(word));
    }
    phone
        .say(json!({ "type": "request", "id": "b", "method": "threads.history", "params": { "threadId": "t1" } }))
        .await;
    let mut reply = String::new();
    while reply.len() < words.concat().len() {
        let event = phone.hear("event").await;
        reply.push_str(event["payload"]["text"].as_str().unwrap());
    }
    assert_eq!(reply, words.concat());
    assert_eq!(phone.hears_until("response").await, ["response"]);

    // Cleared on the computer.
    crate::thread::clear_thread(&t.ctx, "t1".into())
        .await
        .unwrap();
    loop {
        let event = phone.hear("event").await["payload"].take();
        if event["type"] == "history_changed" {
            break;
        }
    }
    let empty = ask(&mut phone, "history", json!({ "threadId": "t1" })).await;
    assert_eq!(empty["result"], json!({ "items": [] }));
    stop(&t.ctx.state);
}

/// Without encryption a phone does what the first ones could, and no more,
/// whatever it says it knows.
#[tokio::test(flavor = "multi_thread")]
async fn an_unencrypted_phone_can_only_answer() {
    let t = test_context();
    let message = crate::thread::ChatMessage {
        role: "user".into(),
        content: "Fix the build".into(),
        tool_calls: None,
        attachments: vec![],
    };
    db::save_message(&t.ctx.state.db, "t1", "/code/studio", &message);
    init(&t.ctx, "1.2.3".into());
    set(&t, json!({ "enabled": true })).await;
    let hello = hello_of(include_str!("../../../protocol/fixtures/client.json"));
    let mut phone = TestPhone::open(&t, hello).await;
    phone.hear("pair_pending").await;
    let request = &get_remote_status(&t.ctx).await.unwrap().requests[0];
    answer_pair_request(&t.ctx, request.id.clone(), true).unwrap();
    assert_eq!(phone.hear("snapshot").await["threads"][0]["id"], "t1");

    for method in [
        "threads.get",
        "threads.history",
        "threads.status",
        "threads.related",
        "threads.done",
        "usage.quota",
        "usage.resume_now",
        "threads.dance",
    ] {
        phone
            .say(json!({ "type": "request", "id": "a", "method": method, "params": { "threadId": "t1" } }))
            .await;
        let response = phone.hear("response").await;
        assert_eq!(response["error"]["code"], "not_allowed");
        assert!(response["result"].is_null());
    }
    phone
        .say(json!({ "type": "subscribe", "topic": "thread:t1" }))
        .await;
    let refused = phone.hear("unsubscribed").await;
    assert_eq!(refused["topic"], "thread:t1");
    assert_eq!(refused["error"]["code"], "not_allowed");

    let ctx = t.ctx.clone();
    let asking = tokio::spawn(async move {
        let title = "Run shell command".to_string();
        request_permission_with_reason(
            &ctx,
            "t1",
            PermissionKind::Shell,
            title,
            "make".into(),
            None,
        )
        .await
    });
    let id = phone.hear("prompt").await["prompt"]["request"]["id"].take();
    phone
        .say(json!({ "type": "answer_permission", "requestId": id, "approved": true }))
        .await;
    assert!(asking.await.unwrap().approved);

    // The list still comes, but nothing on the topic.
    t.ctx.state.generating.lock().unwrap().insert("t1".into());
    let payload = json!({ "threadId": "t1", "active": true });
    t.ctx.emit("thread://generating", payload).unwrap();
    phone.hear("thread").await;
    phone
        .say(json!({ "type": "answer_permission", "requestId": "gone", "approved": true }))
        .await;
    let until = phone.hears_until("prompt_resolved").await;
    assert!(!until.contains(&"event".to_string()), "{until:?}");
    stop(&t.ctx.state);
}

/// How much a phone may do is the user's to say, and counts at once.
#[tokio::test(flavor = "multi_thread")]
async fn the_user_says_how_much_a_phone_may_do() {
    let t = test_context();
    let message = crate::thread::ChatMessage {
        role: "user".into(),
        content: "Fix the build".into(),
        tool_calls: None,
        attachments: vec![],
    };
    db::save_message(&t.ctx.state.db, "t1", "/code/studio", &message);
    init(&t.ctx, "1.2.3".into());
    set(&t, json!({ "enabled": true })).await;
    let (mut phone, pin) = TestPhone::open_encrypted(&t, None, "p1", None).await;
    phone.hear("pair_pending").await;
    let request = &get_remote_status(&t.ctx).await.unwrap().requests[0];
    answer_pair_request(&t.ctx, request.id.clone(), true).unwrap();
    let welcome = phone.hear("welcome").await;
    let least = json!({ "level": "read" });
    assert_eq!(welcome["access"], least);
    phone.hear("snapshot").await;
    phone
        .say(json!({ "type": "subscribe", "topic": "thread:t1" }))
        .await;

    /// Whether it may do what takes more than reading.
    async fn may_write(phone: &mut TestPhone) -> bool {
        phone
            .say(json!({ "type": "request", "id": "a", "method": "compose.queue", "params": { "threadId": "t1" } }))
            .await;
        let response = phone.hear("response").await;
        let may = response["error"].is_null();
        assert!(may || response["error"]["code"] == "not_allowed");
        may
    }
    assert!(!may_write(&mut phone).await);

    let (read, write) = (AccessLevel::Read, AccessLevel::ReadWrite);
    let phones = get_remote_status(&t.ctx).await.unwrap().phones;
    assert_eq!(phones[0].access, read);
    let id = phones[0].id.clone();
    let all = json!({ "level": "read_write" });
    for (level, told) in [(write, &all), (read, &least), (write, &all)] {
        let status = set_phone_access(&t.ctx, id.clone(), level).await.unwrap();
        assert_eq!(status.phones[0].access, level);
        assert_eq!(&phone.hear("access").await["access"], told);
        assert_eq!(may_write(&mut phone).await, level == write);
    }

    // What every phone may follow went on meanwhile.
    t.ctx.state.generating.lock().unwrap().insert("t1".into());
    let payload = json!({ "threadId": "t1", "active": true });
    t.ctx.emit("thread://generating", payload).unwrap();
    assert!(!phone
        .hears_until("event")
        .await
        .contains(&"unsubscribed".to_string()));

    // It's saved, and another phone's stays its own.
    let (mut again, _) = TestPhone::open_encrypted(&t, Some(&pin), "p1", None).await;
    assert_eq!(again.hear("welcome").await["access"], all);
    let (mut other, _) = TestPhone::open_encrypted(&t, Some(&pin), "p2", None).await;
    other.hear("pair_pending").await;
    let request = &get_remote_status(&t.ctx).await.unwrap().requests[0];
    answer_pair_request(&t.ctx, request.id.clone(), true).unwrap();
    assert_eq!(other.hear("welcome").await["access"], least);
    assert!(!may_write(&mut other).await);

    // Without encryption it's as good as none, and an older app isn't told.
    let hello = hello_of(include_str!("../../../protocol/fixtures/client.json"));
    let mut plain = hello.clone();
    plain["device"]["id"] = json!("p1");
    let mut plain = TestPhone::open(&t, plain).await;
    assert_eq!(plain.hear("welcome").await["access"], least);
    assert!(!may_write(&mut plain).await);
    let mut older = hello_of(include_str!("../../../protocol/fixtures/older/client.json"));
    older["device"]["id"] = json!("p1");
    let (mut older_phone, _) = TestPhone::over(encrypt(&t, Some(&pin)).await.unwrap()).await;
    older_phone.say(older).await;
    assert!(older_phone.hear("welcome").await["access"].is_null());
    set_phone_access(&t.ctx, id.clone(), read).await.unwrap();
    older_phone
        .say(json!({ "type": "answer_permission", "requestId": "gone", "approved": true }))
        .await;
    let heard = older_phone.hears_until("prompt_resolved").await;
    assert!(!heard.contains(&"access".to_string()), "{heard:?}");

    // Removed, it starts over.
    set_phone_access(&t.ctx, id.clone(), write).await.unwrap();
    revoke_phone(&t.ctx, id.clone()).await.unwrap();
    assert!(set_phone_access(&t.ctx, id, write).await.is_err());
    let (mut back, _) = TestPhone::open_encrypted(&t, Some(&pin), "p1", None).await;
    back.hear("pair_pending").await;
    let request = &get_remote_status(&t.ctx).await.unwrap().requests[0];
    answer_pair_request(&t.ctx, request.id.clone(), true).unwrap();
    assert_eq!(back.hear("welcome").await["access"], least);
    stop(&t.ctx.state);
}

/// A model that answers over HTTP as OpenAI's do. It's done at once, unless the
/// last message says to wait: then only when the turn is stopped.
struct FakeModel {
    url: String,
    /// What it was asked, whole.
    asked: Arc<Mutex<Vec<Value>>>,
}

impl FakeModel {
    async fn start() -> Self {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        let asked = Arc::new(Mutex::new(Vec::new()));
        let requests = asked.clone();
        tokio::spawn(async move {
            while let Ok((stream, _)) = listener.accept().await {
                tokio::spawn(Self::answer(stream, requests.clone()));
            }
        });
        Self { url, asked }
    }

    async fn answer(stream: TcpStream, asked: Arc<Mutex<Vec<Value>>>) {
        use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
        let mut stream = BufReader::new(stream);
        let mut length = 0;
        loop {
            let mut line = String::new();
            stream.read_line(&mut line).await.unwrap();
            let line = line.trim().to_lowercase();
            if let Some(value) = line.strip_prefix("content-length:") {
                length = value.trim().parse().unwrap();
            }
            if line.is_empty() {
                break;
            }
        }
        let mut body = vec![0; length];
        stream.read_exact(&mut body).await.unwrap();
        let body: Value = serde_json::from_slice(&body).unwrap();
        let last = body["messages"].as_array().unwrap().last().unwrap();
        let waits = last["content"].to_string().contains("wait");
        asked.lock().unwrap().push(body);
        let begin =
            "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nConnection: close\r\n\r\n\
             data: {\"choices\":[{\"delta\":{\"content\":\"Fine\"}}]}\n\n";
        stream.write_all(begin.as_bytes()).await.unwrap();
        // Until the turn is stopped, which hangs up.
        while waits && stream.write_all(b": wait\n").await.is_ok() {
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
        let _ = stream.write_all(b"data: [DONE]\n\n").await;
    }

    /// The last thing the user said, each time.
    fn heard(&self) -> Vec<String> {
        let asked = self.asked.lock().unwrap();
        let last = asked.iter().map(|body| {
            let messages = body["messages"].as_array().unwrap();
            let said = messages.iter().rfind(|m| m["role"] == "user").unwrap();
            said["content"].as_str().unwrap().to_string()
        });
        last.collect()
    }
}

/// A thread `t1` in a folder of its own, whose agent is `model`, and a phone
/// that may write in it.
async fn writing_phone(t: &TestContext, model: &FakeModel) -> (Writer, tempfile::TempDir) {
    let folder = tempfile::tempdir().unwrap();
    std::fs::write(folder.path().join("login.tsx"), "export {}").unwrap();
    let root = folder.path().to_string_lossy();
    let message = crate::thread::ChatMessage {
        role: "user".into(),
        content: "Fix the build".into(),
        tool_calls: None,
        attachments: vec![],
    };
    let state = &t.ctx.state;
    db::save_message(&state.db, "t1", &root, &message);
    let agent = json!({
        "id": "local", "label": "My server", "kind": "openAiCompatible",
        "baseUrl": model.url, "model": "small",
    });
    let other = json!({
        "id": "off", "label": "Gone", "enabled": false, "kind": "openAiCompatible",
        "baseUrl": model.url, "model": "",
    });
    {
        let mut backends = state.backends.lock().unwrap();
        backends.backends = [agent, other]
            .map(|a| serde_json::from_value(a).unwrap())
            .into();
        backends.default_backend_id = "local".into();
    }
    db::set_thread_backend(&state.db, "t1", &root, "local", Some("small"), None, None);
    init(&t.ctx, "1.2.3".into());
    set(t, json!({ "enabled": true })).await;
    let (mut phone, _) = TestPhone::open_encrypted(t, None, "p1", None).await;
    phone.hear("pair_pending").await;
    let request = &get_remote_status(&t.ctx).await.unwrap().requests[0];
    answer_pair_request(&t.ctx, request.id.clone(), true).unwrap();
    phone.hear("snapshot").await;
    let id = get_remote_status(&t.ctx).await.unwrap().phones[0]
        .id
        .clone();
    let write = AccessLevel::ReadWrite;
    set_phone_access(&t.ctx, id, write).await.unwrap();
    phone.hear("access").await;
    let events = Default::default();
    (Writer { phone, events }, folder)
}

struct Writer {
    phone: TestPhone,
    /// What came before an answer that was waited for.
    events: std::collections::VecDeque<Value>,
}

impl Writer {
    /// The next message that's `wanted`.
    async fn next(&mut self, wanted: &str) -> Value {
        let next = async {
            loop {
                let frame = self.phone.0.next().await.expect("closed").unwrap();
                let Message::Text(text) = frame else { continue };
                let message: Value = serde_json::from_str(&text).unwrap();
                if message["type"] == wanted {
                    break message;
                }
                if message["type"] == "event" {
                    self.events.push_back(message);
                }
            }
        };
        let next = timeout(Duration::from_secs(10), next).await;
        next.unwrap_or_else(|_| panic!("no {wanted}"))
    }

    async fn request(&mut self, method: &str, params: Value) -> Result<Value, Value> {
        let request = json!({ "type": "request", "id": "a", "method": method, "params": params });
        self.phone.say(request).await;
        let mut response = self.next("response").await;
        match response["error"].take() {
            Value::Null => Ok(response["result"].take()),
            error => Err(error),
        }
    }

    async fn compose(&mut self, method: &str, params: Value) -> Result<Value, Value> {
        self.request(&format!("compose.{method}"), params).await
    }

    /// The next event of a kind on a topic, past any others.
    async fn follows(&mut self, topic: &str, kind: &str) -> Value {
        loop {
            let event = match self.events.pop_front() {
                Some(event) => event,
                None => self.next("event").await,
            };
            if event["topic"] == topic && event["payload"]["type"] == kind {
                return event["payload"].clone();
            }
        }
    }
}

const T1: &str = "t1";

fn on_t1(params: Value) -> Value {
    let mut params = params;
    params["threadId"] = json!(T1);
    params
}

/// The texts in the queue.
fn texts(queue: &Value) -> Vec<&str> {
    let messages = queue["messages"].as_array().unwrap().iter();
    messages.map(|m| m["text"].as_str().unwrap()).collect()
}

/// A message, one behind it, Stop and Send now, as the thread and its queue
/// tell of them.
#[tokio::test(flavor = "multi_thread")]
async fn a_phone_sends_queues_and_stops() {
    let t = test_context();
    let model = FakeModel::start().await;
    let (mut phone, _folder) = writing_phone(&t, &model).await;
    for topic in ["thread:t1", "compose:t1"] {
        let subscribe = json!({ "type": "subscribe", "topic": topic });
        phone.phone.say(subscribe).await;
    }
    let send = |text: &str| on_t1(json!({ "text": text }));

    // The window hasn't opened the thread in this run: what was said before
    // goes along all the same.
    phone
        .compose("send", send("Is it @login.tsx?"))
        .await
        .unwrap();
    let said = phone.follows("thread:t1", "user").await;
    assert_eq!(said["text"], "Is it @login.tsx?");
    phone.follows("thread:t1", "done").await;
    let asked = model.asked.lock().unwrap()[0].to_string();
    assert!(asked.contains("Fix the build") && asked.contains("export {}"));
    // A window that has the thread open shows it too.
    let events = t.events.take();
    let shown = events.iter().find(|(e, _)| e == "thread://t1/user_message");
    assert_eq!(shown.unwrap().1["content"], "Is it @login.tsx?");

    // Behind a turn that runs, it waits.
    phone.compose("send", send("wait for it")).await.unwrap();
    phone.follows("thread:t1", "text").await;
    for text in ["one", "two", "three"] {
        phone.compose("send", send(text)).await.unwrap();
    }
    let queue = phone.compose("queue", on_t1(json!({}))).await.unwrap();
    assert_eq!(texts(&queue), ["one", "two", "three"]);
    let id = |n: usize| queue["messages"][n]["id"].clone();
    for (method, params) in [
        ("queue_edit", json!({ "messageId": id(0), "text": "first" })),
        ("queue_move", json!({ "messageId": id(2), "index": 0 })),
        ("queue_remove", json!({ "messageId": id(1) })),
    ] {
        phone.compose(method, on_t1(params)).await.unwrap();
    }
    while texts(&phone.follows("compose:t1", "queue").await) != ["three", "first"] {}
    let gone = phone.compose("queue_remove", on_t1(json!({ "messageId": id(1) })));
    assert_eq!(gone.await.unwrap_err()["code"], "not_found");

    // Not while a turn runs.
    for method in ["clear", "retry", "compact"] {
        let busy = phone.compose(method, on_t1(json!({}))).await.unwrap_err();
        assert_eq!(busy["code"], "failed", "{method}");
    }

    // Stop leaves the queue alone; Send now takes one out of it.
    phone.compose("stop", on_t1(json!({}))).await.unwrap();
    while crate::thread::is_generating(&t.ctx.state, T1) {
        tokio::time::sleep(Duration::from_millis(5)).await;
    }
    let queue = phone.compose("queue", on_t1(json!({}))).await.unwrap();
    assert_eq!(texts(&queue), ["three", "first"]);
    let now = on_t1(json!({ "messageId": queue["messages"][1]["id"] }));
    phone.compose("queue_send_now", now).await.unwrap();
    // Its turn's end sends the next.
    while !texts(&phone.follows("compose:t1", "queue").await).is_empty() {}
    while model.heard().len() < 4 || crate::thread::is_generating(&t.ctx.state, T1) {
        tokio::time::sleep(Duration::from_millis(5)).await;
    }
    let heard = model.heard();
    assert!(heard[0].starts_with("Is it @login.tsx?"));
    assert_eq!(heard[1..], ["wait for it", "first", "three"]);

    // Answered anew.
    phone.compose("retry", on_t1(json!({}))).await.unwrap();
    phone.follows("thread:t1", "done").await;
    while model.heard().len() < 5 {
        tokio::time::sleep(Duration::from_millis(5)).await;
    }
    assert_eq!(model.heard()[4], "three");

    let run = json!({ "command": "echo $((40 + 2))" });
    phone.compose("run_command", on_t1(run)).await.unwrap();
    let history = phone.request("threads.history", on_t1(json!({}))).await;
    let history = history.unwrap();
    let last = history["items"].as_array().unwrap().last().unwrap();
    assert!(last["result"].as_str().unwrap().contains("42"), "{last}");

    phone.compose("clear", on_t1(json!({}))).await.unwrap();
    phone.follows("thread:t1", "history_changed").await;
    let events = t.events.take();
    assert!(events.iter().any(|(e, _)| e == "thread://t1/replaced"));
    stop(&t.ctx.state);
}

/// Who answers, and how, is the phone's to pick, and saved for the thread.
#[tokio::test(flavor = "multi_thread")]
async fn a_phone_picks_who_answers() {
    let t = test_context();
    let model = FakeModel::start().await;
    let (mut phone, _folder) = writing_phone(&t, &model).await;
    let options = phone.compose("options", on_t1(json!({}))).await.unwrap();
    let expected = json!({
        "agent": { "id": "local", "name": "My server" }, "model": "small",
        "permission": options["permission"],
        "canRetry": true, "canCompact": true, "refusesImages": false,
    });
    assert_eq!(options, expected);
    let models = phone.compose("models", on_t1(json!({}))).await.unwrap();
    let agents =
        json!([{ "id": "local", "name": "My server", "models": [], "takesAnyModel": true }]);
    assert_eq!(models["agents"], agents);

    let picks = json!({ "model": "large", "permission": "full_access" });
    let picked = phone.compose("pick", on_t1(picks)).await.unwrap();
    assert_eq!(picked["model"], "large");
    assert_eq!(picked["permission"], "full_access");
    let row = db::get_thread(&t.ctx.state.db, T1).unwrap();
    assert_eq!(row.model.as_deref(), Some("large"));
    assert_eq!(row.permission_mode.as_deref(), Some("full-access"));
    let level = crate::tools::level_of(&t.ctx.state, T1);
    assert_eq!(level, crate::tools::PermissionLevel::FullAccess);
    // For a window that has the thread open.
    let events = t.events.take();
    let (_, told) = events.iter().find(|(e, _)| e == "thread://picked").unwrap();
    assert_eq!(
        (&told["threadId"], &told["model"]),
        (&json!(T1), &json!("large"))
    );

    phone
        .compose("send", on_t1(json!({ "text": "Hi" })))
        .await
        .unwrap();
    while model.asked.lock().unwrap().is_empty() {
        tokio::time::sleep(Duration::from_millis(5)).await;
    }
    assert_eq!(model.asked.lock().unwrap()[0]["model"], "large");

    // One that's off can't be picked, nor sent to.
    let off = phone
        .compose("pick", on_t1(json!({ "agent": "off" })))
        .await;
    assert_eq!(off.unwrap_err()["code"], "failed");
    let state = &t.ctx.state;
    db::set_thread_backend(&state.db, T1, &row.project_root, "off", None, None, None);
    let options = phone.compose("options", on_t1(json!({}))).await.unwrap();
    assert!(options["blocked"].as_str().unwrap().contains("turned off"));
    let sent = phone.compose("send", on_t1(json!({ "text": "Hi" }))).await;
    assert_eq!(sent.unwrap_err()["message"], options["blocked"]);

    let files = phone
        .compose("files", on_t1(json!({ "query": "login" })))
        .await;
    assert_eq!(files.unwrap()["files"], json!([{ "path": "login.tsx" }]));
    let message = crate::thread::ChatMessage {
        role: "user".into(),
        content: "Another".into(),
        tool_calls: None,
        attachments: vec![],
    };
    db::save_message(&state.db, "t2", &row.project_root, &message);
    let threads = phone.compose("threads", on_t1(json!({}))).await.unwrap();
    let ids = threads["threads"]
        .as_array()
        .unwrap()
        .iter()
        .map(|t| &t["id"]);
    assert_eq!(Vec::from_iter(ids), ["t2"]);
    let nowhere = json!({ "threadId": "gone", "text": "Hi" });
    let gone = phone.compose("send", nowhere).await.unwrap_err();
    assert_eq!(gone["code"], "not_found");
    stop(&t.ctx.state);
}

/// A file comes in pieces, and is one of the computer's attachments then.
#[tokio::test(flavor = "multi_thread")]
async fn a_phone_sends_a_file_in_pieces() {
    use base64::Engine;
    let t = test_context();
    let model = FakeModel::start().await;
    let (mut phone, _folder) = writing_phone(&t, &model).await;
    let staged = || std::fs::read_dir(crate::attachments::root(&t.ctx.paths)).unwrap();
    // More than one message holds.
    let text = "0123456789".repeat(90_000);
    let base64 = |bytes: &[u8]| base64::engine::general_purpose::STANDARD.encode(bytes);
    let start = json!({ "name": "log.txt", "size": text.len() });
    let upload = phone.compose("upload_start", start.clone()).await.unwrap();
    let id = &upload["uploadId"];
    let mut offset = 0;
    for piece in text.as_bytes().chunks(500_000) {
        let params = json!({ "uploadId": id, "offset": offset, "data": base64(piece) });
        phone.compose("upload_piece", params.clone()).await.unwrap();
        // Twice, or out of order.
        let again = phone.compose("upload_piece", params).await.unwrap_err();
        assert_eq!(again["code"], "invalid_params");
        offset += piece.len();
    }
    let finish = json!({ "uploadId": id });
    let finished = phone.compose("upload_finish", finish.clone()).await;
    let attachment = finished.unwrap()["attachment"].take();
    assert_eq!(attachment["name"], "log.txt");
    assert_eq!(attachment["kind"], "text");
    assert_eq!(attachment["size"], text.len());
    assert!(attachment["storedPath"].is_null(), "where it lies is ours");
    let id = attachment["id"].as_str().unwrap();
    let saved = crate::attachments::load(&crate::attachments::root(&t.ctx.paths), id).unwrap();
    let copy = std::fs::read_to_string(saved.best_path().unwrap()).unwrap();
    assert!(copy == text);
    assert_eq!(staged().count(), 1);
    let twice = phone.compose("upload_finish", finish).await.unwrap_err();
    assert_eq!(twice["code"], "not_found");

    let send = on_t1(json!({ "text": "", "attachments": [id] }));
    phone.compose("send", send).await.unwrap();
    while model.asked.lock().unwrap().is_empty() {
        tokio::time::sleep(Duration::from_millis(5)).await;
    }
    let asked = model.asked.lock().unwrap()[0].to_string();
    assert!(asked.contains("log.txt"));

    // One that would be thrown away at the end isn't sent for nothing.
    let huge = json!({ "name": "disk.img", "size": 60 * 1024 * 1024 });
    let upload = phone.compose("upload_start", huge).await.unwrap();
    let piece = json!({ "uploadId": upload["uploadId"], "offset": 0, "data": base64(&[0; 100]) });
    let refused = phone.compose("upload_piece", piece).await.unwrap_err();
    assert!(refused["message"].as_str().unwrap().contains("too large"));
    let discard = json!({ "id": upload["uploadId"] });
    phone.compose("upload_discard", discard).await.unwrap();
    assert_eq!(staged().count(), 1);

    // Half a file goes with the connection.
    phone.compose("upload_start", start).await.unwrap();
    assert_eq!(staged().count(), 2);
    drop(phone);
    while staged().count() > 1 {
        tokio::time::sleep(Duration::from_millis(5)).await;
    }
    stop(&t.ctx.state);
}

fn run_git(folder: &std::path::Path, args: &[&str]) {
    let mut git = std::process::Command::new("git");
    let me = ["-c", "user.name=Me", "-c", "user.email=me@example.com"];
    let done = git.current_dir(folder).args(me).args(args).output();
    let done = done.unwrap();
    assert!(done.status.success(), "{args:?}: {done:?}");
}

/// A new thread, from what the computer has for it to its agent's answer.
#[tokio::test(flavor = "multi_thread")]
async fn a_phone_starts_a_thread() {
    let t = test_context();
    let state = &t.ctx.state;
    let model = FakeModel::start().await;
    let (mut phone, outer) = writing_phone(&t, &model).await;
    // In a folder of its own, since its worktrees go next to it.
    let folder = outer.path().canonicalize().unwrap().join("studio");
    std::fs::create_dir(&folder).unwrap();
    std::fs::write(folder.join("gallery.tsx"), "export {}").unwrap();
    std::fs::write(folder.join("AGENTS.md"), "Be brief").unwrap();
    run_git(&folder, &["init", "-b", "main"]);
    run_git(&folder, &["add", "."]);
    run_git(&folder, &["commit", "--no-gpg-sign", "-m", "First"]);
    run_git(&folder, &["branch", "later"]);
    std::fs::write(folder.join("notes.md"), "Not yet").unwrap();
    let root = folder.to_string_lossy().into_owned();
    let listed = |path: &str, name: &str| NavProject {
        path: path.into(),
        name: name.into(),
    };
    let project = db::ensure_project(&state.db, &root);
    let projects = vec![listed(&root, "studio"), listed("/not/there", "gone")];
    set_nav_projects(state, projects);

    let projects = phone.request("new_thread.projects", json!({})).await;
    let projects = projects.unwrap()["projects"].take();
    assert_eq!(projects[0]["id"], json!(project));
    assert_eq!(projects[0]["name"], "studio");
    assert!(projects[0]["path"].as_str().unwrap().ends_with("studio"));
    let gone = json!({ "projectId": projects[1]["id"] });
    let gone = phone.request("new_thread.checkouts", gone).await;
    assert_eq!(gone.unwrap_err()["code"], "not_found");

    let here = |params: Value| {
        let mut params = params;
        params["projectId"] = json!(project);
        params
    };
    let checkouts = phone.request("new_thread.checkouts", here(json!({})));
    let expected = json!({
        "main": { "branch": "main", "changedFiles": 1 },
        "worktrees": [], "branches": ["main", "later"],
    });
    assert_eq!(checkouts.await.unwrap(), expected);
    let nowhere = phone.request("new_thread.checkouts", json!({})).await;
    assert_eq!(nowhere.unwrap(), json!({ "worktrees": [], "branches": [] }));
    let starts_with = phone.request("new_thread.starts_with", here(json!({})));
    assert_eq!(starts_with.await.unwrap()["agentsMd"], json!(["AGENTS.md"]));
    let files = phone.request("new_thread.files", here(json!({ "query": "gall" })));
    let expected = json!([{ "path": "gallery.tsx" }]);
    assert_eq!(files.await.unwrap()["files"], expected);
    let models = phone.request("new_thread.models", json!({})).await.unwrap();
    assert_eq!(models["agents"][0]["id"], "local");

    // As the computer would start it, but for what's picked.
    let options = phone.request("new_thread.options", here(json!({}))).await;
    let options = options.unwrap();
    assert_eq!(options["agent"]["id"], "local");
    assert_eq!(options["model"], "small");
    let picks = here(json!({ "model": "large", "permission": "auto_review" }));
    let options = phone.request("new_thread.options", picks).await.unwrap();
    assert_eq!(options["model"], "large");
    assert_eq!(options["permission"], "auto_review");
    let off = json!({ "agent": "off", "model": "x" });
    let options = phone.request("new_thread.options", off).await.unwrap();
    assert!(options["blocked"].as_str().unwrap().contains("turned off"));

    const FIRST: &str = "7c1c2a1e-5f0b-4d8e-9a53-0d2f6a1b9c40";
    const SECOND: &str = "0b9e1c55-8a55-4f7c-8f0e-3d9f1a6f2e11";
    const THIRD: &str = "41d3b0f2-6f0e-4a58-8f3b-2f6d0c7a9e12";
    // Nothing is left of one that couldn't be started.
    for wrong in [
        json!({ "threadId": "../t9", "text": "Hi" }),
        json!({ "threadId": FIRST, "text": " " }),
        json!({ "threadId": FIRST, "text": "Hi", "agent": "off" }),
        json!({ "threadId": FIRST, "text": "Hi", "attachments": ["nope"] }),
        json!({ "threadId": FIRST, "text": "Hi", "worktree": "/etc" }),
        json!({ "threadId": FIRST, "text": "Hi", "newWorktree": { "branch": "later", "base": "main" } }),
    ] {
        let wrong = phone.request("new_thread.start", here(wrong.clone())).await;
        wrong.unwrap_err();
    }
    assert_eq!(db::list_all_threads(&state.db).len(), 1);
    assert_eq!(
        git::list_git_worktrees(root.clone()).await.unwrap().len(),
        1
    );

    let topic = json!({ "type": "subscribe", "topic": format!("thread:{FIRST}") });
    let start = here(json!({
        "threadId": FIRST, "text": "Fix @gallery.tsx", "model": "large",
        "permission": "auto_review", "newWorktree": { "branch": "fix/gallery", "base": "main" },
    }));
    let started = phone.request("new_thread.start", start.clone()).await;
    assert_eq!(started.unwrap(), json!({ "threadId": FIRST }));
    // The answer got lost: it's asked for again, and done once.
    phone.request("new_thread.start", start).await.unwrap();
    phone.phone.say(topic).await;
    while model.heard().is_empty() || crate::thread::is_generating(state, FIRST) {
        tokio::time::sleep(Duration::from_millis(5)).await;
    }
    assert_eq!(model.heard().len(), 1);
    assert!(model.heard()[0].starts_with("Fix @gallery.tsx"));
    let asked = model.asked.lock().unwrap()[0].clone();
    assert_eq!(asked["model"], "large");
    assert!(asked.to_string().contains("export {}"));
    let row = db::get_thread(&state.db, FIRST).unwrap();
    assert_eq!(row.project_root, root);
    assert_eq!(row.permission_mode.as_deref(), Some("auto-review"));
    let worktree = row.worktree_path.unwrap();
    assert!(worktree.ends_with("studio.worktrees/fix-gallery"));
    assert!(std::path::Path::new(&worktree).join("gallery.tsx").exists());
    // The window goes on showing what it showed.
    assert!(state.view_root.lock().unwrap().is_none());
    let events = t.events.take();
    let created = json!({ "threadId": FIRST, "reason": "created" });
    let created =
        |(event, about): &(String, Value)| event == "thread://changed" && *about == created;
    assert!(events.iter().any(created));

    // The next one goes on as that one was, in a worktree there is, and can
    // begin with a command.
    let options = phone.request("new_thread.options", here(json!({}))).await;
    assert_eq!(options.unwrap()["model"], "large");
    let checkouts = phone.request("new_thread.checkouts", here(json!({})));
    let expected = json!([{ "path": worktree, "branch": "fix/gallery" }]);
    assert_eq!(checkouts.await.unwrap()["worktrees"], expected);
    let threads = phone.request("new_thread.threads", here(json!({}))).await;
    assert_eq!(threads.unwrap()["threads"][0]["id"], FIRST);
    let command =
        json!({ "threadId": SECOND, "command": "git branch --show-current", "worktree": worktree });
    phone
        .request("new_thread.start", here(command))
        .await
        .unwrap();
    let ran = loop {
        let messages = db::load_messages(&state.db, SECOND);
        if let Some(last) = messages.last().filter(|m| m.role == "tool") {
            break last.content.clone();
        }
        tokio::time::sleep(Duration::from_millis(5)).await;
    };
    assert!(ran.contains("fix/gallery"), "{ran}");

    // Without a project.
    let loose = json!({ "threadId": THIRD, "text": "Hello" });
    phone.request("new_thread.start", loose).await.unwrap();
    while model.heard().len() < 2 {
        tokio::time::sleep(Duration::from_millis(5)).await;
    }
    assert_eq!(db::get_thread(&state.db, THIRD).unwrap().project_root, "");
    stop(state);
}

const SIDE: &str = "5d0c7b1e-3a52-4f4e-8c57-1b9e60d2f7a3";

impl Writer {
    async fn act(&mut self, method: &str, params: Value) -> Result<Value, Value> {
        self.request(&format!("thread_actions.{method}"), params)
            .await
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn a_phone_renames_finishes_and_deletes_threads() {
    let t = test_context();
    let state = &t.ctx.state;
    let model = FakeModel::start().await;
    let (mut phone, folder) = writing_phone(&t, &model).await;
    let title = || db::get_thread(&state.db, T1).unwrap().title;

    let unnamed = phone.act("rename", on_t1(json!({ "title": " " }))).await;
    assert_eq!(unnamed.unwrap_err()["code"], "invalid_params");
    let name = on_t1(json!({ "title": " Mine " }));
    assert_eq!(phone.act("rename", name).await.unwrap(), json!({}));
    assert_eq!(phone.next("thread").await["thread"]["title"], "Mine");
    assert_eq!(title().as_deref(), Some("Mine"));

    // Done, it leaves the list, and is asked for instead.
    let done = |is_done: bool| on_t1(json!({ "isDone": is_done }));
    assert_eq!(phone.act("set_done", done(true)).await.unwrap(), json!({}));
    assert_eq!(phone.next("thread_removed").await["threadId"], T1);
    assert_eq!(phone.next("done_threads").await["done"]["count"], 1);
    let page = phone.request("threads.done", json!({})).await.unwrap();
    assert_eq!(page["threads"][0]["title"], "Mine");
    assert!(page["before"].is_null());
    let one = phone
        .request("threads.get", on_t1(json!({})))
        .await
        .unwrap();
    assert_eq!(one["thread"], page["threads"][0]);
    phone.act("set_done", done(false)).await.unwrap();
    assert_eq!(phone.next("thread").await["thread"]["id"], T1);
    // While a turn runs in it, it stays, and says so.
    let wait = on_t1(json!({ "text": "wait for it" }));
    phone.compose("send", wait).await.unwrap();
    phone.act("set_done", done(true)).await.unwrap();
    while phone.next("thread").await["thread"]["isDone"] != true {}
    phone.act("set_done", done(false)).await.unwrap();

    // What runs is stopped, and all that belongs to it goes with it.
    db::record_sub_agent_started(&state.db, "s1", T1, "Look around", "m", None);
    let side = on_t1(json!({ "sideThreadId": SIDE }));
    phone.act("open_side_thread", side).await.unwrap();
    phone.act("delete", on_t1(json!({}))).await.unwrap();
    while phone.next("thread_removed").await["threadId"] != T1 {}
    assert!(!crate::thread::is_generating(state, T1));
    for id in [T1, SIDE, "s1"] {
        assert!(db::get_thread(&state.db, id).is_none(), "{id}");
    }
    for (method, more) in [
        ("rename", json!({ "title": "Mine" })),
        ("set_done", json!({ "isDone": true })),
        ("delete", json!({})),
        ("open_side_thread", json!({ "sideThreadId": SIDE })),
    ] {
        let gone = phone.act(method, on_t1(more)).await.unwrap_err();
        assert_eq!(gone["code"], "not_found", "{method}");
    }

    // The board's own thread is the project's.
    let root = folder.path().to_string_lossy();
    let board = db::ensure_project_thread(&state.db, &root);
    for (method, more) in [
        ("rename", json!({ "title": "Mine" })),
        ("set_done", json!({ "isDone": true })),
        ("delete", json!({})),
    ] {
        let mut params = more;
        params["threadId"] = json!(board);
        let refused = phone.act(method, params).await.unwrap_err();
        assert_eq!(refused["code"], "failed", "{method}");
    }
    assert!(db::get_thread(&state.db, &board).is_some());
    stop(state);
}

/// Finishing one with a task takes its worktree away, once the user says so.
#[tokio::test(flavor = "multi_thread")]
async fn a_phone_confirms_what_finishing_would_lose() {
    let t = test_context();
    let state = &t.ctx.state;
    let model = FakeModel::start().await;
    let (mut phone, outer) = writing_phone(&t, &model).await;
    let outer = outer.path().canonicalize().unwrap();
    let folder = outer.join("studio");
    let worktree = outer.join("task-1");
    std::fs::create_dir(&folder).unwrap();
    run_git(&folder, &["init", "-b", "main"]);
    let commit = ["commit", "--no-gpg-sign", "--allow-empty", "-m"];
    run_git(&folder, &[&commit[..], &["First"]].concat());
    let path = worktree.to_string_lossy().into_owned();
    run_git(&folder, &["worktree", "add", "-b", "task/1", &path]);
    std::fs::write(worktree.join("notes.md"), "Not yet").unwrap();
    run_git(&worktree, &[&commit[..], &["Try a cache"]].concat());
    let root = folder.to_string_lossy().into_owned();
    let new = json!({ "title": "Faster login" });
    let new = serde_json::from_value(new).unwrap();
    let task = db::create_task(&state.db, &root, new).unwrap();
    db::set_task_thread(&state.db, &task.id, Some(T1), false);
    db::set_thread_worktree(&state.db, T1, &root, Some(&path));

    let done = |more: Value| {
        let mut params = on_t1(more);
        params["isDone"] = json!(true);
        params
    };
    let asked = phone.act("set_done", done(json!({}))).await.unwrap();
    let asked = &asked["needsConfirmation"];
    assert_eq!(asked["taskId"], json!(task.id));
    assert_eq!(asked["taskNumber"], json!(task.number));
    assert_eq!(asked["uncommitted"], json!(["?? notes.md"]));
    let commit = asked["unmergedCommits"][0].as_str().unwrap();
    assert!(commit.ends_with("Try a cache"), "{commit}");
    assert!(worktree.exists() && !db::get_thread(&state.db, T1).unwrap().done);

    // Said of another task, it's no go-ahead for this one.
    let other = done(json!({ "confirmedTaskId": "other" }));
    let refused = phone.act("set_done", other).await.unwrap_err();
    assert_eq!(refused["code"], "failed");
    assert!(worktree.exists());
    let confirmed = done(json!({ "confirmedTaskId": task.id }));
    let finished = phone.act("set_done", confirmed).await.unwrap();
    assert_eq!(finished, json!({}));
    while phone.next("thread_removed").await["threadId"] != T1 {}
    assert!(!worktree.exists());
    let finished = db::get_task(&state.db, &task.id).unwrap();
    assert_eq!(finished.status, "done");
    stop(state);
}

#[tokio::test(flavor = "multi_thread")]
async fn a_phone_opens_side_threads_and_deletes_sub_agents() {
    let t = test_context();
    let state = &t.ctx.state;
    let model = FakeModel::start().await;
    let (mut phone, _folder) = writing_phone(&t, &model).await;
    let picks = json!({ "model": "large", "permission": "full_access" });
    phone.compose("pick", on_t1(picks)).await.unwrap();
    state.backends.lock().unwrap().default_backend_id = "off".into();

    let wrong = on_t1(json!({ "sideThreadId": "../s" }));
    let wrong = phone.act("open_side_thread", wrong).await.unwrap_err();
    assert_eq!(wrong["code"], "invalid_params");
    let open = on_t1(json!({ "sideThreadId": SIDE }));
    let opened = phone.act("open_side_thread", open.clone()).await.unwrap();
    assert_eq!(opened["sideThread"]["id"], SIDE);
    // Asked again, it's the same one.
    let again = phone.act("open_side_thread", open).await.unwrap();
    assert_eq!(again, opened);
    assert_eq!(db::side_threads_of(&state.db, T1), [SIDE]);
    // Its main thread's agent answers, asking first.
    let on_side = |params: Value| {
        let mut params = params;
        params["threadId"] = json!(SIDE);
        params
    };
    let options = phone.compose("options", on_side(json!({}))).await.unwrap();
    assert_eq!(options["agent"]["id"], "local");
    assert_eq!(options["permission"], "ask_first");
    let hello = on_side(json!({ "text": "Why?" }));
    phone.compose("send", hello).await.unwrap();
    let related = loop {
        let related = phone.request("threads.related", on_t1(json!({}))).await;
        let related = related.unwrap();
        if related["sideThreads"][0]["title"] == "Why" {
            break related;
        }
    };
    assert_eq!(related["sideThreads"][0]["id"], SIDE);
    // It isn't one to finish, or to open another from.
    let nested = on_side(json!({ "sideThreadId": "0b9e1c55-8a55-4f7c-8f0e-3d9f1a6f2e11" }));
    let done = on_side(json!({ "isDone": true }));
    for (method, params) in [("open_side_thread", nested), ("set_done", done)] {
        let refused = phone.act(method, params).await.unwrap_err();
        assert_eq!(refused["code"], "failed", "{method}");
    }
    let name = on_side(json!({ "title": "The reason" }));
    phone.act("rename", name).await.unwrap();
    phone.act("delete", on_side(json!({}))).await.unwrap();
    assert!(db::get_thread(&state.db, SIDE).is_none());

    db::record_sub_agent_started(&state.db, "s1", T1, "Look around", "m", None);
    let agent = json!({ "threadId": "s1" });
    let running = phone.act("delete_sub_agent", agent.clone()).await;
    assert_eq!(running.unwrap_err()["code"], "failed");
    db::record_sub_agent_finished(&state.db, "s1", "done");
    // Each only by the method that's for it.
    let refused = phone.act("delete", agent.clone()).await.unwrap_err();
    assert_eq!(refused["code"], "failed");
    let refused = phone.act("delete_sub_agent", on_t1(json!({}))).await;
    assert_eq!(refused.unwrap_err()["code"], "not_found");
    t.events.take();
    phone.act("delete_sub_agent", agent.clone()).await.unwrap();
    assert!(db::get_thread(&state.db, "s1").is_none());
    // For a window that lists it.
    let events = t.events.take();
    let told = events.iter().find(|(e, _)| e == "sub_agent://lifecycle");
    assert_eq!(told.unwrap().1["ownerId"], T1);
    let gone = phone.act("delete_sub_agent", agent).await.unwrap_err();
    assert_eq!(gone["code"], "not_found");
    stop(state);
}

/// As in the window: its agent hears that it was the user.
#[tokio::test(flavor = "multi_thread")]
async fn a_phone_stops_background_terminals() {
    let t = test_context();
    let state = &t.ctx.state;
    let model = FakeModel::start().await;
    let (mut phone, _folder) = writing_phone(&t, &model).await;
    let term = crate::bg_terminals::tests::term("ab12", T1, 0, None);
    state.bg_terminals.add(term.clone());
    let changed = json!({ "ownerId": T1, "threadId": T1, "terminalId": "ab12" });
    t.ctx.emit("bg-terminal://changed", changed).unwrap();
    assert_eq!(phone.next("thread").await["thread"]["runningTerminals"], 1);

    let terminal = json!({ "terminalId": "ab12" });
    let stopped = phone.act("stop_terminal", terminal.clone()).await;
    assert_eq!(stopped.unwrap(), json!({}));
    assert!(phone.next("thread").await["thread"]["runningTerminals"].is_null());
    let related = phone.request("threads.related", on_t1(json!({}))).await;
    assert_eq!(related.unwrap()["terminals"], json!([]));
    assert!(term.is_stopped_by_user());
    // It has ended already.
    phone.act("stop_terminal", terminal).await.unwrap();
    let gone = phone.act("stop_terminal", json!({ "terminalId": "gone" }));
    assert_eq!(gone.await.unwrap_err()["code"], "not_found");
    stop(state);
}

impl Writer {
    async fn usage(&mut self, method: &str, thread_id: &str) -> Result<Value, Value> {
        let params = json!({ "threadId": thread_id });
        self.request(&format!("usage.{method}"), params).await
    }

    /// What t1 waits on, as reading it says.
    async fn limit(&mut self) -> Value {
        let status = self.request("threads.status", on_t1(json!({}))).await;
        status.unwrap()["rateLimit"].take()
    }
}

/// An ACP agent running for t1, and what it's sent.
fn running_agent(state: &AppState) -> tokio::sync::mpsc::UnboundedReceiver<AcpCommand> {
    let (sender, sent) = tokio::sync::mpsc::unbounded_channel();
    let native = state.backends.lock().unwrap().default_native();
    let session = crate::state::AcpSession {
        launch_command: AGENT_COMMAND.into(),
        sender,
        current_prompt_cancel: Default::default(),
        native,
        connection: 1,
        ready: true,
        model_options: None,
        effort_options: None,
        mode_options: None,
        available_commands: None,
        images: false,
        seeded: false,
    };
    let mut sessions = state.acp_sessions.lock().unwrap();
    sessions.insert(T1.into(), session);
    sent
}

/// How many messages the agent was sent, besides what's picked for it.
fn prompts(sent: &mut tokio::sync::mpsc::UnboundedReceiver<AcpCommand>) -> usize {
    std::iter::from_fn(|| sent.try_recv().ok())
        .filter(|command| matches!(command, AcpCommand::Prompt(..)))
        .count()
}

/// Never run: the agent that has it is there already.
const AGENT_COMMAND: &str = "no-such-agent";

/// A thread stopped at its agent's usage limit, as the banner's buttons on a
/// phone have it go on or not.
#[tokio::test(flavor = "multi_thread")]
async fn a_phone_resumes_from_a_usage_limit() {
    let t = test_context();
    let state = &t.ctx.state;
    let model = FakeModel::start().await;
    let (mut phone, folder) = writing_phone(&t, &model).await;
    let agent =
        json!({ "id": "vendor", "label": "Vendor", "kind": "acp", "launchCommand": AGENT_COMMAND });
    let agent = serde_json::from_value(agent).unwrap();
    state.backends.lock().unwrap().backends.push(agent);
    let root = folder.path().to_string_lossy();
    db::set_thread_backend(&state.db, T1, &root, "vendor", None, None, None);
    let mut sent = running_agent(state);
    let topic = json!({ "type": "subscribe", "topic": "thread:t1" });
    phone.phone.say(topic).await;

    for method in ["resume_at_reset", "resume_now"] {
        let none = phone.usage(method, T1).await.unwrap_err();
        assert_eq!(none["code"], "failed", "{method}");
    }
    let gone = phone.usage("resume_now", "nope").await.unwrap_err();
    assert_eq!(gone["code"], "not_found");
    assert_eq!(phone.limit().await, json!(null));

    let hour = 3600;
    let reset = chrono::Utc::now().timestamp() + hour;
    let hit = || db::set_pending_rate_limit(&state.db, T1, reset * 1000, "Out of messages");
    hit();
    let limit = phone.limit().await;
    assert_eq!(limit["resetsAt"], reset);
    assert_eq!(limit["resumes"], false);
    assert_eq!(phone.usage("resume_at_reset", T1).await, Ok(json!({})));
    let event = phone.follows("thread:t1", "rate_limit").await;
    assert_eq!(event["rateLimit"]["resumes"], true, "{event}");
    assert_eq!(phone.limit().await["resumes"], true);
    assert_eq!(prompts(&mut sent), 0);

    assert_eq!(phone.usage("dismiss_limit", T1).await, Ok(json!({})));
    let event = phone.follows("thread:t1", "rate_limit").await;
    assert!(event["rateLimit"].is_null(), "{event}");
    assert_eq!(phone.limit().await, json!(null));

    // The next one asks again, and is said to be over before its time.
    hit();
    assert_eq!(phone.usage("resume_now", T1).await, Ok(json!({})));
    assert_eq!(prompts(&mut sent), 1);
    let said = phone.follows("thread:t1", "user").await;
    assert!(!said["text"].as_str().unwrap().is_empty());
    assert_eq!(phone.limit().await, json!(null));

    // One that was to go on by itself is sent once, by connecting alone.
    db::set_pending_rate_limit(&state.db, T1, 1000, "Out of messages");
    db::set_rate_limit_choice(&state.db, T1, true);
    state.acp_sessions.lock().unwrap().remove(T1);
    let mut sent = running_agent(state);
    phone.usage("resume_now", T1).await.unwrap();
    assert_eq!(prompts(&mut sent), 1);

    // A sub-agent goes on when its thread has it to. It can only be let go.
    db::record_sub_agent_started(&state.db, "s1", T1, "Look around", "m", None);
    db::set_pending_rate_limit(&state.db, "s1", reset * 1000, "Out of messages");
    db::record_sub_agent_finished(&state.db, "s1", "error");
    let related = phone.request("threads.related", on_t1(json!({}))).await;
    assert_eq!(related.unwrap()["subAgents"][0]["limitResetsAt"], reset);
    for method in ["resume_at_reset", "resume_now", "dismiss_limit"] {
        let refused = phone.usage(method, "s1").await.unwrap_err();
        assert_eq!(refused["code"], "failed", "{method}");
    }
    let refused = phone.usage("forget_limit", T1).await.unwrap_err();
    assert_eq!(refused["code"], "failed");
    phone.usage("forget_limit", "s1").await.unwrap();
    let related = phone.request("threads.related", on_t1(json!({}))).await;
    assert!(related.unwrap()["subAgents"][0]["limitResetsAt"].is_null());
    stop(state);
}

impl Writer {
    async fn board(&mut self, method: &str, params: Value) -> Result<Value, Value> {
        self.request(&format!("board.{method}"), params).await
    }
}

/// Tasks and epics, as the window's board makes and changes them.
#[tokio::test(flavor = "multi_thread")]
async fn a_phone_works_on_a_board() {
    let t = test_context();
    let state = &t.ctx.state;
    let model = FakeModel::start().await;
    let (mut phone, folder) = writing_phone(&t, &model).await;
    let root = folder.path().to_string_lossy().into_owned();
    let project = db::ensure_project(&state.db, &root);
    let topic = format!("board:{project}");
    let subscribe = json!({ "type": "subscribe", "topic": topic });
    phone.phone.say(subscribe).await;
    let here = |more: Value| {
        let mut params = more;
        params["projectId"] = json!(project);
        params
    };

    let empty = phone.board("get", here(json!({}))).await.unwrap();
    let nothing = json!({
        "tasks": [], "epics": [], "doneCount": 0, "isSharedCheckout": true,
    });
    assert_eq!(empty, nothing);
    let none = json!({ "boards": [] });
    assert_eq!(phone.board("summaries", json!({})).await.unwrap(), none);

    let epic = here(json!({ "title": "Sign-in", "color": "#a855f7" }));
    let epic = phone.board("create_epic", epic).await.unwrap()["epic"].take();
    assert_eq!(epic["color"], "#a855f7");
    phone.follows(&topic, "changed").await;
    let whole = here(json!({
        "title": "Fix the login", "description": "Keep `next`.", "status": "todo",
        "priority": "high", "size": "m", "epicId": epic["id"],
        "agent": { "agent": "local", "model": "large", "permission": "full_access" },
    }));
    let first = phone.board("create_task", whole).await.unwrap()["task"].take();
    assert_eq!(
        (&first["number"], &first["status"]),
        (&json!(1), &json!("todo"))
    );
    let short = here(json!({ "title": "Passkeys", "status": "todo" }));
    let second = phone.board("create_task", short).await.unwrap()["task"].take();
    let unnamed = phone.board("create_task", here(json!({ "title": " " })));
    assert_eq!(unnamed.await.unwrap_err()["code"], "failed");
    let on = |task: &Value, more: Value| {
        let mut params = more;
        params["taskId"] = task["id"].clone();
        params
    };

    let read = phone.board("task", on(&first, json!({}))).await.unwrap();
    assert_eq!(read["description"], "Keep `next`.");
    let agent = json!({ "agent": "local", "model": "large", "permission": "full_access" });
    assert_eq!(read["agent"], agent);
    assert!(read["thread"].is_null());
    // Whom that is, and who it is without it.
    let options = phone.board("options", json!({ "agent": agent })).await;
    let options = options.unwrap();
    assert_eq!(options["agent"]["name"], "My server");
    assert_eq!(
        (&options["model"], &options["permission"]),
        (&json!("large"), &json!("full_access"))
    );
    let options = phone.board("options", json!({})).await.unwrap();
    assert_eq!(options["model"], "small");

    // What isn't said stays; `null` is said.
    let patch = json!({ "priority": "low", "size": null });
    let patched = phone.board("update_task", on(&first, patch)).await;
    assert_eq!(patched.unwrap(), json!({}));
    let read = phone.board("task", on(&first, json!({}))).await.unwrap();
    assert_eq!(read["task"]["priority"], "low");
    assert!(read["task"]["size"].is_null());
    assert_eq!(read["task"]["epicId"], epic["id"]);
    assert_eq!(read["description"], "Keep `next`.");
    let newer = on(&first, json!({ "priority": "someday" }));
    let newer = phone.board("update_task", newer).await.unwrap_err();
    assert_eq!(newer["code"], "invalid_params");

    let up = json!({ "status": "todo", "beforeTaskId": first["id"] });
    phone.board("move_task", on(&second, up)).await.unwrap();
    let board = phone.board("get", here(json!({}))).await.unwrap();
    let titles = board["tasks"].as_array().unwrap().iter();
    let titles: Vec<_> = titles.map(|t| t["title"].as_str().unwrap()).collect();
    assert_eq!(titles, ["Passkeys", "Fix the login"]);
    let done = on(&first, json!({ "status": "done" }));
    let refused = phone.board("move_task", done).await.unwrap_err();
    assert_eq!(refused["code"], "invalid_params");
    let summaries = phone.board("summaries", json!({})).await.unwrap();
    let counts = json!([{
        "projectId": project, "backlog": 0, "todo": 2, "inProgress": 0, "review": 0, "done": 0,
    }]);
    assert_eq!(summaries["boards"], counts);

    // An epic's tasks stay without it.
    let archive = json!({ "epicId": epic["id"], "isArchived": true });
    phone.board("update_epic", archive).await.unwrap();
    let board = phone.board("get", here(json!({}))).await.unwrap();
    assert_eq!(board["epics"][0]["isArchived"], true);
    assert_eq!(board["epics"][0]["title"], "Sign-in");
    let red = json!({ "epicId": epic["id"], "color": "red" });
    let red = phone.board("update_epic", red).await.unwrap_err();
    assert_eq!(red["code"], "invalid_params");
    let that = json!({ "epicId": epic["id"] });
    phone.board("delete_epic", that.clone()).await.unwrap();
    let gone = phone.board("update_epic", that).await.unwrap_err();
    assert_eq!(gone["code"], "not_found");
    // Asked twice, it's gone all the same.
    for _ in 0..2 {
        let deleted = phone.board("delete_task", on(&second, json!({}))).await;
        assert_eq!(deleted.unwrap(), json!({}));
    }
    let board = phone.board("get", here(json!({}))).await.unwrap();
    assert_eq!(board["tasks"].as_array().unwrap().len(), 1);
    assert!(board["tasks"][0]["epicId"].is_null());
    for method in ["task", "update_task", "start_task", "finish_task"] {
        let gone = phone.board(method, on(&second, json!({}))).await;
        assert_eq!(gone.unwrap_err()["code"], "not_found", "{method}");
    }
    let nowhere = phone.board("get", json!({ "projectId": "nope" })).await;
    assert_eq!(nowhere.unwrap_err()["code"], "not_found");

    // The project's own thread isn't in the list before it's used, but can be
    // opened.
    let opened = phone.board("open_thread", here(json!({}))).await.unwrap();
    let id = opened["threadId"].clone();
    let own = phone
        .request("threads.get", json!({ "threadId": id }))
        .await;
    assert_eq!(own.unwrap()["thread"]["isBoard"], true);
    let again = phone.board("open_thread", here(json!({}))).await.unwrap();
    assert_eq!(again["threadId"], id);
    stop(state);
}

/// From a card to its thread, and to Done.
#[tokio::test(flavor = "multi_thread")]
async fn a_phone_starts_and_finishes_a_task() {
    let t = test_context();
    let state = &t.ctx.state;
    let model = FakeModel::start().await;
    let (mut phone, outer) = writing_phone(&t, &model).await;
    // In a folder of its own, since its worktrees go next to it.
    let folder = outer.path().canonicalize().unwrap().join("studio");
    std::fs::create_dir(&folder).unwrap();
    run_git(&folder, &["init", "-b", "main"]);
    let commit = ["commit", "--no-gpg-sign", "--allow-empty", "-m", "First"];
    run_git(&folder, &commit);
    let root = folder.to_string_lossy().into_owned();
    let project = db::ensure_project(&state.db, &root);
    let nav = NavProject {
        path: root.clone(),
        name: "studio".into(),
    };
    set_nav_projects(state, vec![nav]);

    let mut ids = Vec::new();
    for title in ["Faster login", "Passkeys"] {
        // Set for the task, so that what's said at its start has to win.
        let agent = json!({ "agent": "local", "model": "large" });
        let new = json!({ "projectId": project, "title": title, "agent": agent });
        let made = phone.board("create_task", new).await.unwrap();
        ids.push(made["task"]["id"].clone());
    }
    let start = json!({ "taskId": ids[0] });
    let started = phone.board("start_task", start.clone()).await.unwrap();
    let thread = started["threadId"].as_str().unwrap().to_string();
    while phone.next("thread").await["thread"]["id"] != thread {}
    let twice = phone.board("start_task", start).await.unwrap_err();
    assert_eq!(twice["code"], "failed");
    // As Settings have it, whatever is set for the task.
    let start = json!({ "taskId": ids[1], "agent": { "permission": "full_access" } });
    let other = phone.board("start_task", start).await.unwrap();
    let other = db::get_thread(&state.db, other["threadId"].as_str().unwrap()).unwrap();
    assert_eq!(other.model.as_deref(), Some("small"));
    assert_eq!(other.permission_mode.as_deref(), Some("full-access"));
    while model.heard().len() < 2 || crate::thread::is_generating(state, &thread) {
        tokio::time::sleep(Duration::from_millis(5)).await;
    }

    let task = phone.board("task", json!({ "taskId": ids[0] })).await;
    let task = task.unwrap();
    let worktree = db::get_thread(&state.db, &thread).unwrap().worktree_path;
    assert_eq!(task["task"]["status"], "in_progress");
    assert_eq!(task["task"]["threadId"], thread);
    let expected = json!({
        "agent": { "id": "local", "name": "My server" }, "model": "large",
        "permission": task["thread"]["permission"],
        "worktree": "task-1-faster-login", "branch": "task/1-faster-login",
        "checkoutPath": worktree,
    });
    assert_eq!(task["thread"], expected);

    let worktree = std::path::PathBuf::from(worktree.unwrap());
    std::fs::write(worktree.join("notes.md"), "Not yet").unwrap();
    let finish = json!({ "taskId": ids[0] });
    let asked = phone.board("finish_task", finish.clone()).await.unwrap();
    let asked = &asked["needsConfirmation"];
    assert_eq!(
        (&asked["taskId"], &asked["taskNumber"]),
        (&ids[0], &json!(1))
    );
    assert_eq!(asked["uncommitted"], json!(["?? notes.md"]));
    assert!(worktree.exists());
    let confirmed = json!({ "taskId": ids[0], "isConfirmed": true });
    let finished = phone.board("finish_task", confirmed).await.unwrap();
    assert_eq!(finished, json!({}));
    assert!(!worktree.exists());
    assert!(db::get_thread(&state.db, &thread).unwrap().done);
    // The answer got lost: it's done.
    let again = phone.board("finish_task", finish).await.unwrap();
    assert_eq!(again, json!({}));
    let board = json!({ "projectId": project });
    let board = phone.board("get", board).await.unwrap();
    assert_eq!(board["doneCount"], 1);
    assert!(board["isSharedCheckout"].is_null());
    stop(state);
}

impl Writer {
    async fn review(&mut self, method: &str, params: Value) -> Result<Value, Value> {
        self.request(&format!("review.{method}"), params).await
    }

    /// Every page of `method`, with its `items`, and how many there were.
    async fn review_pages(
        &mut self,
        method: &str,
        params: Value,
        items: &str,
    ) -> (Vec<Value>, usize) {
        let (mut all, mut pages, mut params) = (Vec::new(), 0, params);
        loop {
            let mut page = self.review(method, params.clone()).await.unwrap();
            pages += 1;
            all.append(page[items].as_array_mut().unwrap());
            match page["after"].take() {
                Value::Null => return (all, pages),
                after => params["after"] = after,
            }
        }
    }
}

const COMMENT: &str = "7c9e6679-7425-40de-944b-e07fc1f90ae7";

/// What changed in a thread's folder, and comments on it that go to its agent.
#[tokio::test(flavor = "multi_thread")]
async fn a_phone_reviews_a_checkouts_changes() {
    let t = test_context();
    let model = FakeModel::start().await;
    let (mut phone, folder) = writing_phone(&t, &model).await;
    let folder = folder.path();
    let source = |params: Value| {
        let mut params = on_t1(params);
        params["source"] = json!("uncommitted");
        params
    };
    let none = phone.review("files", source(json!({}))).await.unwrap();
    let nothing = json!({ "files": [], "isNotARepository": true, "threadId": T1 });
    assert_eq!(none, nothing);

    let write = |name: &str, text: &str| std::fs::write(folder.join(name), text).unwrap();
    write("login.tsx", "one\ntwo\nthree\n");
    run_git(folder, &["init", "-b", "main"]);
    run_git(folder, &["add", "."]);
    run_git(folder, &["commit", "--no-gpg-sign", "-m", "First"]);
    write("login.tsx", "one\n2\nthree\n");
    write("logo.png", "\0");
    let files = phone.review("files", source(json!({}))).await.unwrap();
    let [login, logo] = &files["files"].as_array().unwrap()[..] else {
        panic!("{files}");
    };
    assert_eq!(
        (&login["path"], &login["change"], &login["staging"]),
        (&json!("login.tsx"), &json!("modified"), &json!("unstaged"))
    );
    assert_eq!(
        (&login["additions"], &login["deletions"]),
        (&json!(1), &json!(1))
    );
    assert_eq!(
        (&logo["change"], &logo["isBinary"]),
        (&json!("untracked"), &json!(true))
    );
    let one = source(json!({ "path": "login.tsx" }));
    let read = phone.review("file", one).await.unwrap();
    assert_eq!(read["file"], *login);
    let lines = json!([{ "header": "@@ -1,3 +1,3 @@", "text": " one\n-two\n+2\n three" }]);
    assert_eq!(read["hunks"], lines);
    let mut branch = on_t1(json!({ "source": "branch" }));
    let files = phone.review("files", branch.clone()).await.unwrap();
    assert_eq!(files["base"], "main");
    for (path, code) in [("gone.ts", "not_found"), ("../etc", "invalid_params")] {
        branch["path"] = json!(path);
        let refused = phone.review("file", branch.clone()).await.unwrap_err();
        assert_eq!(refused["code"], code, "{path}");
    }
    let newer = on_t1(json!({ "source": "last_turn" }));
    let newer = phone.review("files", newer).await.unwrap_err();
    assert_eq!(newer["code"], "invalid_params");

    // More than a message holds.
    let long: Vec<String> = (0..2500)
        .map(|n| format!("{n} {}", "x".repeat(600)))
        .collect();
    write("long.txt", &(long.join("\n") + "\n"));
    // One git doesn't know yet isn't read when it's this long.
    run_git(folder, &["add", "long.txt"]);
    let one = source(json!({ "path": "long.txt" }));
    let (hunks, pages) = phone.review_pages("file", one, "hunks").await;
    assert!(pages > 2, "{pages}");
    let text: Vec<&str> = hunks.iter().map(|h| h["text"].as_str().unwrap()).collect();
    let whole: Vec<String> = long.iter().map(|line| format!("+{line}")).collect();
    assert!(text.join("\n") == whole.join("\n"));
    assert!(hunks[0]["isContinued"].is_null() && hunks[1]["isContinued"] == true);
    run_git(folder, &["rm", "-f", "long.txt"]);
    let many = folder.join("many");
    std::fs::create_dir(&many).unwrap();
    let name = "n".repeat(200);
    for n in 0..2200 {
        std::fs::write(many.join(format!("{n}{name}")), "").unwrap();
    }
    let (files, pages) = phone
        .review_pages("files", source(json!({})), "files")
        .await;
    assert_eq!((files.len(), pages), (2202, 2));
    std::fs::remove_dir_all(&many).unwrap();

    // A comment is the window's too, whoever leaves it.
    let topic = "review:t1";
    let subscribe = json!({ "type": "subscribe", "topic": topic });
    phone.phone.say(subscribe).await;
    let new = on_t1(json!({
        "commentId": COMMENT, "path": "login.tsx", "startLine": 2, "endLine": 2,
        "snippet": "2", "body": "Why a digit?",
    }));
    for _ in 0..2 {
        let added = phone.review("add_comment", new.clone()).await;
        assert_eq!(added.unwrap(), json!({}));
        phone.follows(topic, "comments_changed").await;
    }
    for (field, bad) in [
        ("path", json!("/etc/hosts")),
        ("commentId", json!("one")),
        ("body", json!(" ")),
        ("startLine", json!(0)),
        ("endLine", json!(1)),
    ] {
        let mut wrong = new.clone();
        wrong[field] = bad;
        let refused = phone.review("add_comment", wrong).await.unwrap_err();
        assert_eq!(refused["code"], "invalid_params", "{field}");
    }
    let here = crate::review::list_review_comments(&t.ctx, T1.into());
    let mut theirs = here.await.unwrap()[0].clone();
    let file = folder.join("login.tsx").display().to_string();
    assert_eq!((&theirs.path, &*theirs.body), (&file, "Why a digit?"));
    theirs.id = "theirs".into();
    theirs.is_removed = true;
    let left = crate::review::add_review_comment(&t.ctx, T1.into(), theirs);
    left.await.unwrap();
    phone.follows(topic, "comments_changed").await;
    let edit = on_t1(json!({ "commentId": COMMENT, "body": "Why?" }));
    phone.review("edit_comment", edit).await.unwrap();
    write("login.tsx", "zero\none\n2\nthree\n");
    let comments = phone.review("comments", on_t1(json!({}))).await.unwrap();
    let mine = &comments["comments"][0];
    assert_eq!(
        (&mine["path"], &mine["body"]),
        (&json!("login.tsx"), &json!("Why?"))
    );
    assert_eq!(mine["anchor"], json!({ "startLine": 3, "endLine": 3 }));
    assert_eq!(comments["comments"][1]["isRemoved"], true);

    // Sent, they're gone, and can't be sent again.
    let ids = json!([COMMENT, "theirs"]);
    let review = on_t1(json!({ "text": "Code review: 2 comments", "commentIds": ids }));
    phone.review("send", review.clone()).await.unwrap();
    let again = phone.review("send", review).await.unwrap_err();
    assert_eq!(again["code"], "not_found");
    let comments = phone.review("comments", on_t1(json!({}))).await.unwrap();
    assert_eq!(comments, json!({ "comments": [] }));
    let edit = on_t1(json!({ "commentId": COMMENT, "body": "Why?" }));
    let gone = phone.review("edit_comment", edit).await.unwrap_err();
    assert_eq!(gone["code"], "not_found");
    while model.heard().is_empty() || crate::thread::is_generating(&t.ctx.state, T1) {
        tokio::time::sleep(Duration::from_millis(5)).await;
    }
    assert_eq!(model.heard(), ["Code review: 2 comments"]);

    // A project's own folder, whose comments are its own thread's.
    let state = &t.ctx.state;
    let root = folder.to_string_lossy().into_owned();
    let project = db::ensure_project(&state.db, &root);
    let own = json!({ "projectId": project, "source": "uncommitted" });
    let files = phone.review("files", own.clone()).await.unwrap();
    assert_eq!(files["files"][0]["path"], "login.tsx");
    assert!(files["threadId"].is_null());
    let opened = json!({ "projectId": project });
    let opened = phone.board("open_thread", opened).await.unwrap();
    let files = phone.review("files", own).await.unwrap();
    assert_eq!(files["threadId"], opened["threadId"]);
    stop(state);
}

/// The lines of a file that git ignores by now are in a diff and in comments
/// too: not for a phone on Read.
#[tokio::test(flavor = "multi_thread")]
async fn a_phone_on_read_sees_no_lines_of_an_ignored_file() {
    let t = test_context();
    let model = FakeModel::start().await;
    let (mut phone, folder) = writing_phone(&t, &model).await;
    let folder = folder.path();
    let write = |name: &str, text: &str| std::fs::write(folder.join(name), text).unwrap();
    write(".env", "KEY=made-up\n");
    write("a.ts", "one\n");
    run_git(folder, &["init", "-b", "main"]);
    run_git(folder, &["add", "."]);
    run_git(folder, &["commit", "--no-gpg-sign", "-m", "First"]);
    // It was tracked by mistake.
    write(".gitignore", ".env\n");
    write("a.ts", "1\n");
    run_git(folder, &["rm", "--cached", ".env"]);
    #[cfg(unix)]
    std::os::unix::fs::symlink(".env", folder.join("link")).unwrap();
    for (id, path, snippet) in [
        (COMMENT, ".env", "KEY=made-up"),
        ("7c9e6679-7425-40de-944b-e07fc1f90ae8", "a.ts", "1"),
    ] {
        let comment = on_t1(json!({
            "commentId": id, "path": path, "startLine": 1, "endLine": 1,
            "snippet": snippet, "body": "Why?",
        }));
        phone.review("add_comment", comment).await.unwrap();
    }
    let id = get_remote_status(&t.ctx).await.unwrap().phones[0]
        .id
        .clone();
    for (access, is_open) in [(AccessLevel::Read, false), (AccessLevel::ReadWrite, true)] {
        set_phone_access(&t.ctx, id.clone(), access).await.unwrap();
        let source = on_t1(json!({ "source": "uncommitted" }));
        let files = phone.review("files", source.clone()).await.unwrap();
        let files = files["files"].as_array().unwrap();
        assert!(files.iter().any(|f| f["path"] == ".env"), "{files:?}");
        let ignored: &[&str] = if cfg!(unix) {
            &[".env", "link"]
        } else {
            &[".env"]
        };
        for path in ignored.iter().chain(&["a.ts"]) {
            let mut one = source.clone();
            one["path"] = json!(path);
            match phone.review("file", one).await {
                Ok(_) => assert!(is_open || *path == "a.ts", "{path}"),
                Err(error) => {
                    assert!(!is_open && *path != "a.ts", "{path}: {error}");
                    assert_eq!(error["code"], "not_allowed", "{path}");
                }
            }
        }
        let comments = phone.review("comments", on_t1(json!({}))).await.unwrap();
        let [env, code] = &comments["comments"].as_array().unwrap()[..] else {
            panic!("{comments}");
        };
        let shown = if is_open { "KEY=made-up" } else { "" };
        assert_eq!(
            (&env["snippet"], &env["body"]),
            (&json!(shown), &json!("Why?"))
        );
        assert_eq!(code["snippet"], "1");
    }
    stop(&t.ctx.state);
}

impl Writer {
    async fn files(&mut self, method: &str, params: Value) -> Result<Value, Value> {
        self.request(&format!("files.{method}"), params).await
    }

    async fn git(&mut self, method: &str, params: Value) -> Result<Value, Value> {
        self.request(&format!("git.{method}"), params).await
    }
}

/// Looking at a checkout's files takes only Read.
#[tokio::test(flavor = "multi_thread")]
async fn a_phone_looks_at_a_checkouts_files() {
    let t = test_context();
    let model = FakeModel::start().await;
    let (mut phone, folder) = writing_phone(&t, &model).await;
    let folder = folder.path();
    let id = get_remote_status(&t.ctx).await.unwrap().phones[0]
        .id
        .clone();
    set_phone_access(&t.ctx, id.clone(), AccessLevel::Read)
        .await
        .unwrap();
    let none = phone.files("changes", on_t1(json!({}))).await.unwrap();
    assert_eq!(none, json!({ "files": [], "isNotARepository": true }));

    let write = |name: &str, bytes: &[u8]| std::fs::write(folder.join(name), bytes).unwrap();
    for name in ["src", "node_modules", "logs"] {
        std::fs::create_dir(folder.join(name)).unwrap();
    }
    write(".gitignore", b"logs\n");
    write("src/login.tsx", b"one\ntwo\n");
    write("website.db", b"\0");
    run_git(folder, &["init", "-b", "main"]);
    run_git(folder, &["add", "."]);
    run_git(folder, &["commit", "--no-gpg-sign", "-m", "First"]);
    write("src/login.tsx", b"one\n2\n");
    write("logs/login.log", b"");
    let top = phone.files("list", on_t1(json!({}))).await.unwrap();
    let there = json!([
        { "name": "logs", "isDir": true },
        { "name": "src", "isDir": true },
        { "name": ".gitignore" },
        { "name": "login.tsx" },
        { "name": "website.db", "isBinary": true },
    ]);
    assert_eq!(top, json!({ "entries": there }));
    let src = on_t1(json!({ "path": "src" }));
    let src = phone.files("list", src).await.unwrap();
    assert_eq!(src["entries"], json!([{ "name": "login.tsx" }]));
    let changes = phone.files("changes", on_t1(json!({}))).await.unwrap();
    let changed = json!([
        { "path": "logs", "isDir": true },
        { "path": "src/login.tsx", "change": "modified" },
    ]);
    assert_eq!(changes, json!({ "files": changed }));
    let query = on_t1(json!({ "query": "Src login" }));
    let found = phone.files("search", query).await.unwrap();
    assert_eq!(found, json!({ "files": [{ "path": "src/login.tsx" }] }));

    // More than a message holds.
    let many = folder.join("logs");
    let name = "n".repeat(200);
    for n in 0..3000 {
        std::fs::write(many.join(format!("{n}{name}")), "").unwrap();
    }
    let (mut names, mut pages, mut after) = (HashSet::new(), 0, json!(null));
    while pages == 0 || !after.is_null() {
        let logs = on_t1(json!({ "path": "logs", "after": after }));
        let page = phone.files("list", logs).await.unwrap();
        let entries = page["entries"].as_array().unwrap();
        names.extend(entries.iter().map(|e| e["name"].to_string()));
        after = page["after"].clone();
        pages += 1;
    }
    assert_eq!((names.len(), pages), (3001, 2));

    // As an agent names it, too.
    let whole = folder.join("src/login.tsx").display().to_string();
    for path in ["src/login.tsx", &whole] {
        let read = phone.files("text", on_t1(json!({ "path": path })));
        let page = json!({
            "path": "src/login.tsx", "text": "one\n2",
            "page": 0, "pageCount": 1, "firstLine": 1, "lineCount": 2,
        });
        assert_eq!(read.await.unwrap(), page);
    }
    let database = on_t1(json!({ "path": "website.db" }));
    let database = phone.files("text", database).await.unwrap();
    assert_eq!(database["isBinary"], true);
    let photo: Vec<u8> = (0..1_000_000).map(|n| (n % 251) as u8).collect();
    write("photo.jpg", &photo);
    let (mut read, mut pieces) = (Vec::new(), 0);
    while read.len() < photo.len() {
        let next = on_t1(json!({ "path": "photo.jpg", "offset": read.len() }));
        let piece = phone.files("bytes", next).await.unwrap();
        assert_eq!(piece["size"], photo.len());
        let engine = base64::engine::general_purpose::STANDARD;
        let data = piece["data"].as_str().unwrap();
        read.extend(base64::Engine::decode(&engine, data).unwrap());
        pieces += 1;
    }
    assert!(read == photo && pieces == 3, "{pieces}");
    for (path, code) in [
        ("gone.ts", "not_found"),
        ("../etc", "invalid_params"),
        ("/etc/hosts", "invalid_params"),
        ("src", "invalid_params"),
    ] {
        for method in ["text", "bytes"] {
            let refused = phone.files(method, on_t1(json!({ "path": path }))).await;
            assert_eq!(refused.unwrap_err()["code"], code, "{method} {path}");
        }
    }

    // What git ignores is listed, and opens with Read & write only.
    std::fs::write(folder.join(".gitignore"), "logs\n.env\n").unwrap();
    write(".env", b"KEY=made-up\n");
    run_git(folder, &["add", ".gitignore"]);
    #[cfg(unix)]
    std::os::unix::fs::symlink(folder.join(".env"), folder.join("link")).unwrap();
    let top = phone.files("list", on_t1(json!({}))).await.unwrap();
    let names = top["entries"].as_array().unwrap();
    assert!(names.contains(&json!({ "name": ".env" })), "{top}");
    let whole = folder.join(".env").display().to_string();
    let mut closed = vec![".env", &whole, "src/../.env", "logs/login.log"];
    let gits_own = [".git/config", ".git/HEAD"];
    closed.extend(gits_own);
    if cfg!(unix) {
        closed.push("link");
    }
    for path in &closed {
        for method in ["text", "bytes"] {
            let asked = on_t1(json!({ "path": path, "offset": 0 }));
            let refused = phone.files(method, asked).await.unwrap_err();
            assert_eq!(refused["code"], "not_allowed", "{method} {path}");
            let why = refused["message"].as_str().unwrap();
            assert!(why.contains("Read & write"), "{why}");
        }
    }
    set_phone_access(&t.ctx, id.clone(), AccessLevel::ReadWrite)
        .await
        .unwrap();
    for path in &closed {
        for method in ["text", "bytes"] {
            let asked = on_t1(json!({ "path": path, "offset": 0 }));
            let read = phone.files(method, asked).await;
            assert!(read.is_ok(), "{method} {path}: {read:?}");
        }
    }
    let env = phone.files("text", on_t1(json!({ "path": ".env" }))).await;
    assert_eq!(env.unwrap()["text"], "KEY=made-up");
    set_phone_access(&t.ctx, id, AccessLevel::Read)
        .await
        .unwrap();

    // One without a project works in the user's home.
    let state = &t.ctx.state;
    let message = crate::thread::ChatMessage {
        role: "user".into(),
        content: "Hi".into(),
        tool_calls: None,
        attachments: vec![],
    };
    db::save_message(&state.db, "home", "", &message);
    let home = json!({ "threadId": "home" });
    let refused = phone.files("list", home).await.unwrap_err();
    assert_eq!(refused["code"], "invalid_params");

    // A project's own folder.
    let project = db::ensure_project(&state.db, &folder.to_string_lossy());
    let own = json!({ "projectId": project, "path": "src" });
    let src = phone.files("list", own).await.unwrap();
    assert_eq!(src["entries"], json!([{ "name": "login.tsx" }]));
    stop(state);
}

/// With every thread in it, and its board. Its folder stays.
#[tokio::test(flavor = "multi_thread")]
async fn a_phone_removes_a_project() {
    let t = test_context();
    let state = &t.ctx.state;
    let model = FakeModel::start().await;
    let (mut phone, folder) = writing_phone(&t, &model).await;
    let root = folder.path().to_string_lossy().into_owned();
    db::add_projects(&state.db, std::slice::from_ref(&root));
    let project = db::ensure_project(&state.db, &root);
    let own = json!({ "projectId": project });
    let id = get_remote_status(&t.ctx).await.unwrap().phones[0]
        .id
        .clone();
    set_phone_access(&t.ctx, id.clone(), AccessLevel::Read)
        .await
        .unwrap();
    let refused = phone.board("remove_project", own.clone()).await;
    assert_eq!(refused.unwrap_err()["code"], "not_allowed");
    assert!(db::get_thread(&state.db, T1).is_some());

    set_phone_access(&t.ctx, id, AccessLevel::ReadWrite)
        .await
        .unwrap();
    // Asked again, when its answer was lost: it's gone already.
    for _ in 0..2 {
        let removed = phone.board("remove_project", own.clone()).await;
        assert_eq!(removed.unwrap(), json!({}));
    }
    assert!(db::get_thread(&state.db, T1).is_none());
    assert!(state.remote.hub.projects(state).is_empty());
    let told = t.events.take().into_iter();
    let told: Vec<_> = told.filter(|(e, _)| e == "project://removed").collect();
    let payload = json!({ "projectRoot": root });
    assert_eq!(told, [("project://removed".to_string(), payload)]);
    assert!(folder.path().join("login.tsx").exists());
    stop(state);
}

/// What a checkout is on, and the project's other checkouts.
#[tokio::test(flavor = "multi_thread")]
async fn a_phone_switches_branches_and_manages_worktrees() {
    let t = test_context();
    let model = FakeModel::start().await;
    let (mut phone, outer) = writing_phone(&t, &model).await;
    let folder = outer.path();
    let none = phone.git("branches", on_t1(json!({}))).await.unwrap();
    assert_eq!(none, json!({ "branches": [], "isNotARepository": true }));
    let none = phone.git("worktrees", on_t1(json!({}))).await.unwrap();
    assert_eq!(none, json!({ "worktrees": [], "isNotARepository": true }));

    let commit = |folder: &std::path::Path, message: &str| {
        run_git(folder, &["add", "."]);
        run_git(folder, &["commit", "--no-gpg-sign", "-m", message]);
    };
    run_git(folder, &["init", "-b", "main"]);
    commit(folder, "First");
    let on = |branch: &str, more: Value| {
        let mut params = on_t1(more);
        params["branch"] = json!(branch);
        params
    };

    // A new branch, and back.
    let new = on(" faster ", json!({ "base": "main" }));
    assert_eq!(phone.git("switch", new).await.unwrap(), json!({}));
    let there = phone.git("branches", on_t1(json!({}))).await.unwrap();
    let both = json!([{ "name": "faster", "isCurrent": true }, { "name": "main" }]);
    assert_eq!(there, json!({ "branches": both }));
    std::fs::write(folder.join("login.tsx"), "faster").unwrap();
    commit(folder, "Faster");
    phone.git("switch", on("main", json!({}))).await.unwrap();
    // What isn't committed would be lost.
    std::fs::write(folder.join("login.tsx"), "mine").unwrap();
    let refused = phone.git("switch", on("faster", json!({}))).await;
    let refused = refused.unwrap_err();
    assert_eq!(refused["code"], "failed");
    assert!(refused["message"].as_str().unwrap().contains("login.tsx"));
    // Git would take a file for what's to be undone.
    for (branch, more, code) in [
        ("login.tsx", json!({}), "not_found"),
        ("--detach", json!({}), "not_found"),
        ("new", json!({ "base": "gone" }), "not_found"),
        (" ", json!({ "base": "main" }), "invalid_params"),
        ("-f", json!({ "base": "main" }), "failed"),
    ] {
        for method in ["switch", "create_worktree"] {
            let refused = phone.git(method, on(branch, more.clone())).await;
            assert_eq!(refused.unwrap_err()["code"], code, "{method} {branch}");
        }
    }
    let mine = std::fs::read_to_string(folder.join("login.tsx")).unwrap();
    assert_eq!(mine, "mine");

    // Read from its files alone, in a folder of it too.
    let checked_out = super::git::checked_out;
    std::fs::create_dir(folder.join("src")).unwrap();
    for inside in [folder.to_path_buf(), folder.join("src")] {
        assert_eq!(checked_out(&inside).as_deref(), Some("main"));
    }

    // Worktrees, on a branch that's there and on a new one.
    let made = phone.git("create_worktree", on("faster", json!({})));
    let faster = made.await.unwrap()["path"].clone();
    let made = phone.git("create_worktree", on("dark", json!({ "base": "main" })));
    let dark = made.await.unwrap()["path"].clone();
    let at = std::path::Path::new(dark.as_str().unwrap());
    assert_eq!(checked_out(at).as_deref(), Some("dark"));
    run_git(at, &["checkout", "--detach"]);
    assert_eq!(checked_out(at), None);
    run_git(at, &["checkout", "dark"]);
    let there = phone.git("worktrees", on_t1(json!({}))).await.unwrap();
    let main = folder.canonicalize().unwrap();
    let all = json!([
        { "path": main, "branch": "main", "isPrimary": true, "isCurrent": true },
        { "path": dark, "branch": "dark" },
        { "path": faster, "branch": "faster" },
    ]);
    assert_eq!(there, json!({ "worktrees": all }));

    // A thread in one of them has that one's branch, and can't delete it.
    let state = &t.ctx.state;
    let root = folder.to_string_lossy();
    db::set_thread_worktree(&state.db, "t2", &root, dark.as_str());
    let on_t2 = |more: Value| {
        let mut params = more;
        params["threadId"] = json!("t2");
        params
    };
    let there = phone.git("branches", on_t2(json!({}))).await.unwrap();
    assert_eq!(there["branches"][0]["name"], "dark");
    let there = phone.git("worktrees", on_t2(json!({}))).await.unwrap();
    assert_eq!(there["worktrees"][1]["isCurrent"], true);
    for (path, code) in [
        (&dark, "invalid_params"),
        (&json!(main), "invalid_params"),
        (&json!("/tmp"), "not_found"),
    ] {
        let delete = on_t2(json!({ "path": path, "isForced": true }));
        let refused = phone.git("delete_worktree", delete).await.unwrap_err();
        assert_eq!(refused["code"], code, "{path}");
    }

    // Git refuses to lose work, until the user says so.
    let refused = phone.git("delete_branch", on("faster", json!({}))).await;
    assert_eq!(refused.unwrap_err()["code"], "failed");
    let changed = std::path::Path::new(faster.as_str().unwrap()).join("new.txt");
    std::fs::write(&changed, "new").unwrap();
    let delete = on_t1(json!({ "path": faster }));
    let refused = phone.git("delete_worktree", delete).await.unwrap_err();
    assert_eq!(refused["code"], "failed");
    assert!(changed.exists());
    let delete = on_t1(json!({ "path": faster, "isForced": true }));
    phone.git("delete_worktree", delete).await.unwrap();
    assert!(!changed.exists());
    let refused = phone.git("delete_branch", on("faster", json!({}))).await;
    assert_eq!(refused.unwrap_err()["code"], "failed");
    let delete = on("faster", json!({ "isForced": true }));
    phone.git("delete_branch", delete).await.unwrap();

    // A project's main checkout.
    let project = db::ensure_project(&state.db, &root);
    let own = json!({ "projectId": project });
    let there = phone.git("branches", own.clone()).await.unwrap();
    let names = json!([{ "name": "main", "isCurrent": true }, { "name": "dark" }]);
    assert_eq!(there["branches"], names);
    let there = phone.git("worktrees", own.clone()).await.unwrap();
    assert_eq!(there["worktrees"].as_array().unwrap().len(), 2);

    // And another worktree of its, which leaves that one as it is.
    let there = |path: &Value| {
        let mut params = own.clone();
        params["worktreePath"] = path.clone();
        params["branch"] = json!("darker");
        params["base"] = json!("dark");
        params
    };
    let gone = phone.git("switch", there(&faster)).await.unwrap_err();
    assert_eq!(gone["code"], "not_found");
    phone.git("switch", there(&dark)).await.unwrap();
    assert_eq!(checked_out(at).as_deref(), Some("darker"));
    assert_eq!(checked_out(folder).as_deref(), Some("main"));
    let worktrees = std::path::Path::new(dark.as_str().unwrap()).parent();
    std::fs::remove_dir_all(worktrees.unwrap()).unwrap();
    stop(state);
}

/// The window hears of what a phone changes, and it's there after a restart.
#[tokio::test(flavor = "multi_thread")]
async fn a_phone_changes_the_computers_preferences() {
    let t = test_context();
    let model = FakeModel::start().await;
    let (mut phone, _folder) = writing_phone(&t, &model).await;
    let get = phone.request("preferences.get", json!({}));
    let mut expected = get.await.unwrap();
    assert_eq!(expected["taskThreads"]["permission"], "ask_first");
    assert_eq!(expected["autoResumeOnLimit"], true);
    let mut sends =
        json!({ "finished": true, "failed": true, "usageLimit": true, "prompts": true });
    assert_eq!(expected["sends"], sends);

    let patch = json!({
        "taskThreads": { "agent": "local", "model": "large", "permission": "auto_review" },
        "autoResumeOnLimit": false,
    });
    let set = phone.request("preferences.set", patch).await.unwrap();
    expected["taskThreads"] = json!({
        "agent": "local", "model": "large", "effort": "", "mode": "",
        "permission": "auto_review",
    });
    expected["autoResumeOnLimit"] = json!(false);
    assert_eq!(set, expected);
    let told = t.events.take().into_iter();
    let mut told = told.filter(|(name, _)| name == "preferences://changed");
    assert_eq!(told.next().unwrap().1["taskThreadDefaultModel"], "large");
    let (saved, _) = crate::preferences::load_from_disk(&t.ctx.paths);
    assert_eq!(saved.default_model("task"), "large");
    assert_eq!(saved.default_permission("task"), "auto-review");
    // The next thread starts with them.
    let options = phone.request("new_thread.options", json!({})).await;
    assert_eq!(options.unwrap()["permission"], "auto_review");

    let clear = json!({ "taskThreads": { "model": "" } });
    let cleared = phone.request("preferences.set", clear).await.unwrap();
    assert_eq!(cleared["taskThreads"]["model"], "");
    assert_eq!(cleared["taskThreads"]["agent"], "local");

    let bad = json!({ "ideCommand": "zed", "watcherExclude": ["a["] });
    let bad = phone.request("preferences.set", bad).await.unwrap_err();
    assert_eq!(bad["code"], "failed");
    let odd = json!({ "taskThreads": { "permission": "by_mood" } });
    let odd = phone.request("preferences.set", odd).await.unwrap_err();
    assert_eq!(odd["code"], "invalid_params");
    let now = phone.request("preferences.get", json!({})).await.unwrap();
    assert_eq!(now, cleared);

    // Chosen on the computer, and only told here.
    t.ctx.state.remote.settings.lock().unwrap().send.finished = false;
    let now = phone.request("preferences.get", json!({})).await.unwrap();
    sends["finished"] = json!(false);
    assert_eq!(now["sends"], sends);
    stop(&t.ctx.state);
}

/// What the window writes is there on the phone, and the other way around.
#[tokio::test(flavor = "multi_thread")]
async fn a_phone_and_the_window_write_the_same_drafts() {
    use crate::drafts::{get_draft, set_draft, DraftOf};
    let t = test_context();
    let state = &t.ctx.state;
    let model = FakeModel::start().await;
    let (mut phone, folder) = writing_phone(&t, &model).await;
    let root = folder.path().to_string_lossy().into_owned();
    let project = db::ensure_project(&state.db, &root);
    set_nav_projects(
        state,
        vec![NavProject {
            path: root,
            name: "studio".into(),
        }],
    );
    let none = phone.request("drafts.get", on_t1(json!({}))).await.unwrap();
    assert_eq!(none, json!({}));

    let topic = "drafts:thread:t1";
    let follow = json!({ "type": "subscribe", "topic": topic });
    phone.phone.say(follow).await;
    // Once this is answered, it follows.
    phone.request("preferences.get", json!({})).await.unwrap();
    let of = DraftOf::Thread(T1.into());
    let set = set_draft(&t.ctx, of.clone(), "Also check".into(), vec![], 1000);
    set.await.unwrap();
    assert_eq!(phone.follows(topic, "changed").await["updatedAt"], 1000);
    let there = phone.request("drafts.get", on_t1(json!({}))).await.unwrap();
    let draft = json!({ "text": "Also check", "updatedAt": 1000 });
    assert_eq!(there["draft"], draft);

    // One it wrote before it saw that comes too late.
    let write = |text: &str, at: i64| on_t1(json!({ "text": text, "updatedAt": at }));
    let late = phone.request("drafts.set", write("Als", 999)).await;
    assert_eq!(late.unwrap()["draft"], draft);
    let next = write("Also check the logs", 1001);
    phone.request("drafts.set", next).await.unwrap();
    assert_eq!(phone.follows(topic, "changed").await["updatedAt"], 1001);
    let now = get_draft(&t.ctx, of).await.unwrap().unwrap();
    assert_eq!(now.text, "Also check the logs");

    // Each project has one for its next thread, and so has no project.
    let here = json!({ "projectId": project, "text": "A new page", "updatedAt": 5 });
    phone.request("drafts.set", here).await.unwrap();
    let nowhere = json!({ "text": "What's on port 5173?", "updatedAt": 6 });
    phone.request("drafts.set", nowhere).await.unwrap();
    for (of, text) in [
        (Some(project), "A new page"),
        (None, "What's on port 5173?"),
    ] {
        let draft = get_draft(&t.ctx, DraftOf::NewThread(of)).await.unwrap();
        assert_eq!(draft.unwrap().text, text);
    }
    let gone = json!({ "threadId": "t9", "text": "Hi", "updatedAt": 5 });
    let gone = phone.request("drafts.set", gone).await.unwrap_err();
    assert_eq!(gone["message"], "That thread is gone.");
    let elsewhere = json!({ "projectId": "p9" });
    let elsewhere = phone.request("drafts.get", elsewhere).await.unwrap_err();
    assert_eq!(elsewhere["code"], "not_found");
    stop(state);
}

/// All of it takes Read & write, whatever it is.
#[tokio::test(flavor = "multi_thread")]
async fn a_phone_that_may_only_read_cannot_write() {
    let t = test_context();
    let model = FakeModel::start().await;
    let (mut phone, folder) = writing_phone(&t, &model).await;
    let topic = json!({ "type": "subscribe", "topic": "compose:t1" });
    phone.phone.say(topic.clone()).await;
    phone.compose("queue", on_t1(json!({}))).await.unwrap();
    let id = get_remote_status(&t.ctx).await.unwrap().phones[0]
        .id
        .clone();
    let read = AccessLevel::Read;
    set_phone_access(&t.ctx, id, read).await.unwrap();
    let ended = phone.next("unsubscribed").await;
    assert_eq!(ended["topic"], "compose:t1");
    assert_eq!(ended["error"]["code"], "not_allowed");
    let fixture = include_str!("../../../protocol/fixtures/client.json");
    let messages: Vec<Value> = serde_json::from_str(fixture).unwrap();
    let requests = messages.into_iter().filter(|m| m["type"] == "request");
    let groups = [
        "compose.",
        "new_thread.",
        "thread_actions.",
        "usage.",
        "board.",
        "review.",
        "git.",
        "preferences.",
        "drafts.",
    ];
    let mut refused = groups.map(|group| (group, 0));
    for request in requests {
        let method = request["method"].as_str().unwrap();
        // What an agent has used is there to read.
        if method == "usage.quota" {
            let quota = phone.request(method, json!({})).await.unwrap();
            assert_eq!(quota, json!({ "agents": [] }));
            continue;
        }
        // A board, its tasks, what changed, the branches and the preferences too. The fixtures' projects and
        // files aren't on this computer.
        let reads = [
            "board.get",
            "board.summaries",
            "board.task",
            "board.options",
            "review.files",
            "review.file",
            "review.comments",
            "git.branches",
            "git.worktrees",
            "preferences.get",
        ];
        if reads.contains(&method) || method.starts_with("files.") {
            if let Err(error) = phone.request(method, request["params"].clone()).await {
                assert_eq!(error["code"], "not_found", "{method}");
            }
            continue;
        }
        let group = refused.iter_mut().find(|(g, _)| method.starts_with(g));
        let Some((_, count)) = group else { continue };
        let error = phone.request(method, request["params"].clone()).await;
        assert_eq!(error.unwrap_err()["code"], "not_allowed", "{method}");
        *count += 1;
    }
    assert!(refused[0].1 >= 20 && refused[1].1 >= 8 && refused[2].1 >= 5);
    assert_eq!(refused[3].1, 4);
    assert!(refused[4].1 >= 10);
    assert_eq!(refused[5].1, 6);
    assert_eq!(refused[6].1, 9);
    assert_eq!((refused[7].1, refused[8].1), (2, 6));
    let unchanged = crate::preferences::get_host_preferences(&t.ctx);
    assert_eq!(unchanged, Default::default());
    assert_eq!(db::list_all_threads(&t.ctx.state.db).len(), 1);

    // What someone else does to the board is told all the same.
    let root = folder.path().to_string_lossy().into_owned();
    let project = db::ensure_project(&t.ctx.state.db, &root);
    let board = format!("board:{project}");
    phone
        .phone
        .say(json!({ "type": "subscribe", "topic": board }))
        .await;
    let here = json!({ "projectId": project });
    let empty = phone.request("board.get", here.clone()).await.unwrap();
    assert_eq!(empty["tasks"], json!([]));
    let new = serde_json::from_value(json!({ "title": "Faster login" })).unwrap();
    crate::board::create_task(&t.ctx, root, new).await.unwrap();
    phone.follows(&board, "changed").await;
    let tasks = phone.request("board.get", here).await.unwrap()["tasks"].take();
    assert_eq!(tasks[0]["title"], "Faster login");
    let task = json!({ "taskId": tasks[0]["id"] });
    let read = phone.request("board.task", task).await.unwrap();
    assert_eq!(read["task"], tasks[0]);

    phone.phone.say(topic).await;
    let error = phone.next("unsubscribed").await["error"].take();
    assert_eq!(error["code"], "not_allowed");
    assert!(model.asked.lock().unwrap().is_empty());
    stop(&t.ctx.state);
}
