//! One WebSocket per phone at `/remote`. Its handshake says which computer this
//! is (`HOST_ID_HEADER`), for the phone's `hello`; then the snapshot and what
//! changes, and the user's answers back. Answers go through the very commands
//! the window calls (`respond_permission`, `respond_elicitation`), so both
//! resolve the same request and hear the same `…://resolved`.
//!
//! It's encrypted (`tls`), but for phones from before that: those connect to the
//! same port and are told apart by the first byte.
//!
//! The phone's app is updated apart from this one: `hello` says what it can do,
//! and it's only sent that much (`HostMessage::limited_to`). What it asks for
//! and follows by itself is `rpc.rs`'s.

use super::hub::Event;
use super::pairing::{self, Admission, Refusal};
use super::rpc::{Caller, Rpc};
use super::{emit_changed, tls, Connected};
use crate::acp::elicitation::respond_elicitation;
use crate::app_context::AppContext;
use crate::state::blocking;
use crate::tools::permissions::respond_permission;
use ai_leash_protocol::remote::{
    Agreed, ClientMessage, Device, HostMessage, Offer, RemoteHost, HOST_ID_HEADER, TLS_HEADER,
};
use ai_leash_protocol::rpc::MAX_MESSAGE_BYTES;
use futures_util::{SinkExt, StreamExt};
use std::collections::HashSet;
use std::net::IpAddr;
use std::sync::Mutex;
use std::time::Duration;
use tokio::io::{AsyncRead, AsyncWrite};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::broadcast::error::RecvError;
use tokio::task::JoinSet;
use tokio::time::{interval_at, timeout, Instant};
use tokio_rustls::TlsAcceptor;
use tokio_tungstenite::tungstenite::handshake::server::{ErrorResponse, Request, Response};
use tokio_tungstenite::tungstenite::http::{header, HeaderValue, StatusCode};
use tokio_tungstenite::tungstenite::protocol::WebSocketConfig;
use tokio_tungstenite::tungstenite::Message;
use tokio_tungstenite::{accept_hdr_async_with_config, WebSocketStream};

const PATH: &str = "/remote";
/// Both as Python's `websockets` library defaults (`ping_interval`,
/// `ping_timeout`); the phone's own pings are as often.
const PING_EVERY: Duration = Duration::from_secs(20);
const PONG_WITHIN: Duration = Duration::from_secs(20);
/// To open the WebSocket, and then to say `hello`: anyone on the network can
/// connect, so nobody may just sit there.
const HELLO_WITHIN: Duration = Duration::from_secs(10);
/// How long a phone waits for the user to allow or deny it.
const ANSWER_WITHIN: Duration = Duration::from_secs(2 * 60);

/// The connection, encrypted or not.
pub(super) trait Stream: AsyncRead + AsyncWrite + Send + Unpin {}
impl<T: AsyncRead + AsyncWrite + Send + Unpin> Stream for T {}

type Socket = WebSocketStream<Box<dyn Stream>>;

/// Serves phones until its task is aborted, which closes every connection.
pub async fn run(ctx: AppContext, listener: std::net::TcpListener, tls: TlsAcceptor) {
    let listener = match TcpListener::from_std(listener) {
        Ok(listener) => listener,
        Err(e) => {
            eprintln!("[remote] couldn't listen: {e}");
            return;
        }
    };
    let mut connections = JoinSet::new();
    loop {
        tokio::select! {
            accepted = listener.accept() => match accepted {
                Ok((stream, from)) => {
                    connections.spawn(connection(ctx.clone(), stream, from.ip(), tls.clone()));
                }
                // Out of file descriptors, say: don't spin on it.
                Err(_) => tokio::time::sleep(Duration::from_secs(1)).await,
            },
            Some(_) = connections.join_next() => {}
        }
    }
}

#[allow(clippy::result_large_err)] // the callback's type is tungstenite's
fn check_request(
    request: &Request,
    mut response: Response,
    host_id: &str,
    is_encrypted: bool,
) -> Result<Response, ErrorResponse> {
    let refuse = |status| {
        let mut response = ErrorResponse::new(None);
        *response.status_mut() = status;
        Err(response)
    };
    if request.uri().path() != PATH {
        return refuse(StatusCode::NOT_FOUND);
    }
    // Only browsers send one. A web page has no business here, and could
    // otherwise ask to pair.
    if request.headers().contains_key(header::ORIGIN) {
        return refuse(StatusCode::FORBIDDEN);
    }
    if let Ok(id) = HeaderValue::from_str(host_id) {
        response.headers_mut().insert(HOST_ID_HEADER, id);
    }
    if !is_encrypted {
        let yes = HeaderValue::from_static("1");
        response.headers_mut().insert(TLS_HEADER, yes);
    }
    Ok(response)
}

/// Opens the WebSocket, and says whether it's encrypted.
async fn accept(stream: TcpStream, tls: TlsAcceptor, host_id: &str) -> Option<(Socket, bool)> {
    let mut first = [0];
    stream.peek(&mut first).await.ok()?;
    let is_encrypted = first[0] == tls::FIRST_BYTE;
    let stream: Box<dyn Stream> = if is_encrypted {
        Box::new(tls.accept(stream).await.ok()?)
    } else {
        Box::new(stream)
    };
    let config = WebSocketConfig::default()
        .max_message_size(Some(MAX_MESSAGE_BYTES))
        .max_frame_size(Some(MAX_MESSAGE_BYTES));
    #[allow(clippy::result_large_err)] // as `check_request`
    let check =
        |request: &Request, response| check_request(request, response, host_id, is_encrypted);
    let socket = accept_hdr_async_with_config(stream, check, Some(config)).await;
    Some((socket.ok()?, is_encrypted))
}

async fn connection(ctx: AppContext, stream: TcpStream, from: IpAddr, tls: TlsAcceptor) {
    let host_id = ctx.state.remote.id();
    let accepting = accept(stream, tls, &host_id);
    let Ok(Some((mut socket, is_encrypted))) = timeout(HELLO_WITHIN, accepting).await else {
        return;
    };
    let hello = match timeout(HELLO_WITHIN, socket.next()).await {
        Ok(Some(Ok(Message::Text(text)))) => match serde_json::from_str(&text) {
            Ok(ClientMessage::Hello(hello)) => hello,
            _ => return,
        },
        _ => return,
    };

    let host = RemoteHost {
        id: host_id.clone(),
        name: super::device_name(&ctx.state),
        version: ctx.state.remote.version(),
    };
    let name = host.name.clone();
    let device = hello.device.clone();
    let agreed = match Offer::ours().agree(&hello.offer) {
        Ok(agreed) => agreed,
        Err(side) => return refuse(&mut socket, Refusal::too_old(side, &name)).await,
    };
    let state = ctx.state.clone();
    let admitted =
        blocking(move || Ok(pairing::admit(&state.db, &hello, &name, is_encrypted))).await;
    let token = match admitted {
        Ok(Ok(Admission::Known)) => None,
        Ok(Ok(Admission::Renewed(token))) => Some(token),
        Ok(Ok(Admission::Asks)) => match ask(&ctx, &mut socket, &device, from, &host).await {
            Some(token) => Some(token),
            None => return,
        },
        Ok(Err(refusal)) => return refuse(&mut socket, refusal).await,
        Err(_) => return,
    };

    // Before the snapshot, so nothing falls in between.
    let mut events = ctx.state.remote.hub.subscribe();
    let phone_id = pairing::phone_id(&device);
    let (state, id) = (ctx.state.clone(), phone_id.clone());
    match blocking(move || Ok(state.remote.access.load(&state.db, &id))).await {
        Ok(Some(_)) => {}
        // Removed since it was let in.
        Ok(None) => return refuse(&mut socket, Refusal::removed(&host.name)).await,
        Err(_) => return,
    }
    let _connected = Connected::new(&ctx, &phone_id);
    let caller = Caller {
        phone_id: phone_id.clone(),
        agreed: agreed.clone(),
        is_encrypted,
    };
    let mut rpc = Rpc::new(&ctx, caller);
    let welcome = HostMessage::Welcome {
        offer: Offer::ours(),
        host,
        token,
        access: Some(rpc.access()),
    };
    if send_all(&mut socket, welcome.limited_to(&agreed))
        .await
        .is_err()
        || send_snapshot(&ctx, &mut socket, &agreed).await.is_err()
    {
        return;
    }

    let mut ping = interval_at(Instant::now() + PING_EVERY, PING_EVERY);
    let mut heard = Instant::now();
    loop {
        let sent = tokio::select! {
            frame = socket.next() => match frame {
                Some(Ok(Message::Close(_))) => return say_goodbye(&mut socket).await,
                Some(Err(_)) | None => return,
                Some(Ok(Message::Text(text))) => {
                    heard = Instant::now();
                    let reply = match serde_json::from_str(&text) {
                        Ok(ClientMessage::Request(request)) => rpc.request(request),
                        Ok(ClientMessage::Subscribe { topic }) => rpc.subscribe(topic),
                        Ok(ClientMessage::Unsubscribe { topic }) => {
                            rpc.unsubscribe(&topic);
                            None
                        }
                        _ => answer(&ctx, &text, is_encrypted),
                    };
                    send_all(&mut socket, reply).await
                }
                Some(Ok(_)) => {
                    heard = Instant::now();
                    Ok(())
                }
            },
            messages = rpc.next() => send_all(&mut socket, messages).await,
            event = events.recv() => match event {
                Ok(Event::Message(message)) => {
                    let event = rpc.event_for(&message);
                    let messages = message.limited_to(&agreed).into_iter().chain(event);
                    send_all(&mut socket, messages).await
                }
                Ok(Event::Revoked(id)) if id == phone_id => {
                    let name = super::device_name(&ctx.state);
                    return refuse(&mut socket, Refusal::removed(&name)).await;
                }
                Ok(Event::Access(id)) if id == phone_id => {
                    send_all(&mut socket, rpc.on_access_changed()).await
                }
                Ok(Event::Revoked(_) | Event::Access(_)) => Ok(()),
                // It fell behind: everything as it is now, instead. Among what
                // it missed can be that it was removed.
                Err(RecvError::Lagged(_)) => {
                    if ctx.state.remote.access.of(&phone_id).is_none() {
                        let name = super::device_name(&ctx.state);
                        return refuse(&mut socket, Refusal::removed(&name)).await;
                    }
                    match send_snapshot(&ctx, &mut socket, &agreed).await {
                        Ok(()) => send_all(&mut socket, rpc.fell_behind()).await,
                        gone => gone,
                    }
                }
                Err(RecvError::Closed) => return,
            },
            _ = ping.tick() => {
                if heard.elapsed() > PING_EVERY + PONG_WITHIN {
                    return;
                }
                write(&mut socket, Message::Ping(Default::default())).await
            }
        };
        if sent.is_err() {
            return;
        }
    }
}

/// Has the user allow or deny a new phone, and pairs an allowed one: its
/// token. None: it left, or was told no.
async fn ask(
    ctx: &AppContext,
    socket: &mut Socket,
    device: &Device,
    from: IpAddr,
    host: &RemoteHost,
) -> Option<String> {
    let asked = ctx
        .state
        .remote
        .pairing
        .ask(device, from, std::time::Instant::now());
    let Some((request, answer)) = asked else {
        refuse(socket, Refusal::too_many(&host.name)).await;
        return None;
    };
    // However this ends, the request goes with it.
    let _asking = Asking {
        ctx: ctx.clone(),
        request_id: request.id,
    };
    emit_changed(ctx);
    crate::notifications::on_pair_request(ctx, &request.name);
    let pending = HostMessage::PairPending { host: host.clone() };
    send(socket, &pending).await.ok()?;

    // No pings meanwhile: the phone sends its own, and this ends soon.
    let answered = tokio::select! {
        answered = timeout(ANSWER_WITHIN, answer) => answered,
        () = left(socket) => return None,
    };
    let refusal = match answered {
        Ok(Ok(true)) => {
            let device = device.clone();
            let state = ctx.state.clone();
            match blocking(move || pairing::pair(&state.db, &device)).await {
                Ok(token) => return Some(token),
                Err(e) => Refusal::not_saved(&host.name, &e),
            }
        }
        Ok(Ok(false)) => Refusal::declined(&host.name),
        // The phone asked again on another connection.
        Ok(Err(_)) => return None,
        Err(_) => Refusal::expired(&host.name),
    };
    refuse(socket, refusal).await;
    None
}

/// A request before the user, taken back when this is dropped.
struct Asking {
    ctx: AppContext,
    request_id: String,
}

impl Drop for Asking {
    fn drop(&mut self) {
        let pairing = &self.ctx.state.remote.pairing;
        pairing.withdraw(&self.request_id);
        emit_changed(&self.ctx);
    }
}

/// Until the phone closes the connection or it's lost.
async fn left(socket: &mut Socket) {
    loop {
        match socket.next().await {
            Some(Ok(Message::Close(_))) => return say_goodbye(socket).await,
            Some(Err(_)) | None => return,
            Some(Ok(_)) => {}
        }
    }
}

/// tungstenite has its reply to a close ready, but doesn't send it.
async fn say_goodbye(socket: &mut Socket) {
    let _ = timeout(PONG_WITHIN, socket.flush()).await;
}

/// Answers a waiting request as the window would. One that's no longer
/// waiting was answered elsewhere: the phone is told it's resolved, in case
/// it missed that.
fn answer(ctx: &AppContext, text: &str, is_encrypted: bool) -> Option<HostMessage> {
    let (request_id, answered) = match serde_json::from_str(text).ok()? {
        ClientMessage::AnswerPermission {
            request_id,
            approved,
            feedback,
        } => {
            // The phones that don't encrypt are from before there was any.
            let feedback = feedback.filter(|_| is_encrypted);
            let answered = respond_permission(ctx, request_id.clone(), approved, feedback);
            (request_id, answered)
        }
        ClientMessage::AnswerElicitation { request_id, answer } => {
            let answer = serde_json::from_value(answer).ok()?;
            let answered = respond_elicitation(ctx, request_id.clone(), answer);
            (request_id, answered)
        }
        ClientMessage::Unknown => {
            note_unknown(text);
            return None;
        }
        // Said once, and the loop's.
        ClientMessage::Hello(_)
        | ClientMessage::Request(_)
        | ClientMessage::Subscribe { .. }
        | ClientMessage::Unsubscribe { .. } => return None,
    };
    answered
        .is_err()
        .then_some(HostMessage::PromptResolved { request_id })
}

/// Says once per run of a debug build which `type` of a newer phone's message
/// was ignored.
fn note_unknown(text: &str) {
    static NOTED: Mutex<Option<HashSet<String>>> = Mutex::new(None);
    /// A phone could make up any number of them.
    const MOST: usize = 50;
    if !cfg!(debug_assertions) {
        return;
    }
    let message: serde_json::Value = serde_json::from_str(text).unwrap_or_default();
    let kind: String = message["type"]
        .as_str()
        .unwrap_or_default()
        .chars()
        .take(60)
        .collect();
    let mut noted = NOTED.lock().unwrap();
    let noted = noted.get_or_insert_default();
    if noted.len() < MOST && noted.insert(kind.clone()) {
        eprintln!("[remote] ignored a phone's message of type {kind:?}");
    }
}

async fn send_snapshot(ctx: &AppContext, socket: &mut Socket, agreed: &Agreed) -> Result<(), ()> {
    let state = ctx.state.clone();
    let snapshot = blocking(move || Ok(state.remote.hub.snapshot(&state)))
        .await
        .map_err(drop)?;
    match snapshot.limited_to(agreed) {
        Some(snapshot) => send(socket, &snapshot).await,
        None => Ok(()),
    }
}

async fn refuse(socket: &mut Socket, refusal: Refusal) {
    let refused = HostMessage::Refused {
        reason: refusal.reason,
        message: refusal.message,
    };
    if send(socket, &refused).await.is_ok() {
        let _ = timeout(PONG_WITHIN, socket.close(None)).await;
    }
}

async fn send_all(
    socket: &mut Socket,
    messages: impl IntoIterator<Item = HostMessage>,
) -> Result<(), ()> {
    for message in messages {
        send(socket, &message).await?;
    }
    Ok(())
}

async fn send(socket: &mut Socket, message: &HostMessage) -> Result<(), ()> {
    let text = serde_json::to_string(message).map_err(drop)?;
    write(socket, Message::text(text)).await
}

/// A phone out of range stops reading; that mustn't hold its task for the
/// minutes TCP takes to give up.
async fn write(socket: &mut Socket, message: Message) -> Result<(), ()> {
    match timeout(PONG_WITHIN, socket.send(message)).await {
        Ok(Ok(())) => Ok(()),
        _ => Err(()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::app_context::tests::test_context;
    use crate::state::PendingElicitation;
    use agent_client_protocol::v1::schema::ElicitationAction;
    use serde_json::json;

    #[test]
    fn an_answer_resolves_the_request_once() {
        let t = test_context();
        let (tx, mut form) = tokio::sync::oneshot::channel();
        let pending = PendingElicitation {
            thread_id: "t1".into(),
            tx,
        };
        let forms = &t.ctx.state.pending_elicitations;
        forms.lock().unwrap().insert("r1".into(), pending);

        let text = json!({
            "type": "answer_elicitation", "requestId": "r1",
            "answer": { "action": "accept", "content": { "place": "page" } },
        })
        .to_string();
        assert!(answer(&t.ctx, &text, true).is_none());
        assert!(matches!(form.try_recv(), Ok(ElicitationAction::Accept(_))));
        let resolved = ("elicitation://resolved".into(), json!({ "id": "r1" }));
        assert_eq!(t.events.take(), [resolved]);

        // It's no longer waiting: only the phone needs to know.
        assert!(matches!(
            answer(&t.ctx, &text, true),
            Some(HostMessage::PromptResolved { request_id }) if request_id == "r1"
        ));
        assert!(t.events.take().is_empty());
        assert!(answer(&t.ctx, "not JSON", true).is_none());
    }

    #[test]
    fn a_plan_is_turned_down_with_what_to_change() {
        let t = test_context();
        let text = json!({
            "type": "answer_permission", "requestId": "r1",
            "approved": false, "feedback": "Smaller steps",
        })
        .to_string();
        for (is_encrypted, feedback) in [(true, Some("Smaller steps")), (false, None)] {
            let (tx, mut plan) = tokio::sync::oneshot::channel();
            let asked = &t.ctx.state.pending_permissions;
            asked.lock().unwrap().insert("r1".into(), ("t1".into(), tx));
            assert!(answer(&t.ctx, &text, is_encrypted).is_none());
            let answered = plan.try_recv().unwrap();
            assert!(!answered.approved);
            assert_eq!(answered.feedback.as_deref(), feedback);
        }
    }
}
