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
use ai_leash_protocol::remote::{HOST_ID_HEADER, TLS_HEADER};
use futures_util::{SinkExt, StreamExt};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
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
    for (request, code) in [
        (get("b", "gone"), "not_found"),
        (ask("b", "threads.get", json!({})), "invalid_params"),
        (
            json!({ "type": "request", "id": "b", "method": "threads.get" }),
            "invalid_params",
        ),
        (ask("b", "threads.dance", json!({})), "unknown_method"),
        (ask("b", "board.get", json!({})), "unknown_method"),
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
            .say(json!({ "type": "request", "id": "a", "method": "threads.needs_write" }))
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
