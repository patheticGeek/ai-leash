//! One WebSocket per phone at `/remote`. Its handshake says which computer this
//! is (`HOST_ID_HEADER`), for the phone's `hello`. Then two things share it:
//!
//! - **protocol 1**: the snapshot and what changes, which the phone's
//!   notifications are made of, and the user's answers back. Answers go to the
//!   very prompts the window answers (`prompts.rs`), so both resolve the same
//!   one and hear that.
//! - **the host API** (`host/`), for all the rest: the phone asks and follows
//!   like the window, by a `Connection` of its own.
//!
//! It's encrypted (`tls`). A phone from before that connects to the same port,
//! told apart by the first byte: it hears that it's to be updated, in the words
//! of protocol 1, and nothing else.
//!
//! The phone's app is updated apart from this one: `hello` says what it can do,
//! and it's only sent that much (`HostMessage::limited_to`).

use super::hub::Event;
use super::pairing::{self, Admission, Refusal};
use super::{changed, sync_access, tls, Connected};
use crate::app_context::AppContext;
use crate::host::{Caller, Connection};
use crate::prompts::{answer_permission, answer_question};
use crate::state::blocking;
use ai_leash_protocol::envelope::{ErrorCode, FromHost, HostError, ToHost};
use ai_leash_protocol::remote::{
    Agreed, ClientMessage, Device, HostApi, HostMessage, Offer, RemoteAccess, RemoteHost, TooOld,
    HOST_ID_HEADER, TLS_HEADER,
};
use futures_util::{SinkExt, StreamExt};
use serde::Serialize;
use std::collections::HashSet;
use std::net::IpAddr;
use std::sync::Mutex;
use std::time::Duration;
use tokio::io::{AsyncRead, AsyncWrite};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::broadcast::error::RecvError;
use tokio::sync::mpsc::unbounded_channel;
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
/// Far more than a message's text (`uploads.piece` has a file's bytes in
/// pieces); a stranger can't make us hold more.
pub(crate) const MAX_MESSAGE_BYTES: usize = 1024 * 1024;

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
    // What a phone follows comes as many small messages. None waits for the
    // phone to confirm the one before it.
    stream.set_nodelay(true).ok()?;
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
    // Anything it'd go on to say or hear is for anyone on the network to read.
    if !is_encrypted {
        return refuse(&mut socket, Refusal::too_old(TooOld::Them, &name)).await;
    }
    let device = hello.device.clone();
    let agreed = match Offer::ours().agree(&hello.offer) {
        Ok(agreed) => agreed,
        Err(side) => return refuse(&mut socket, Refusal::too_old(side, &name)).await,
    };
    let state = ctx.state.clone();
    let admitted = blocking(move || Ok(pairing::admit(&state.db, &hello, &name))).await;
    let token = match admitted {
        Ok(Ok(Admission::Known)) => None,
        Ok(Ok(Admission::Renewed(token))) => Some(token),
        Ok(Ok(Admission::Asks)) => {
            let allow = {
                let (state, device) = (ctx.state.clone(), device.clone());
                move || pairing::pair(&state.db, &device)
            };
            match ask(&ctx, &mut socket, &device, from, &host, allow).await {
                Some(token) => Some(token),
                None => return,
            }
        }
        Ok(Err(refusal)) => return refuse(&mut socket, refusal).await,
        Err(_) => return,
    };

    // Before the snapshot, so nothing falls in between.
    let mut events = ctx.state.remote.hub.subscribe();
    let phone_id = pairing::phone_id(&device);
    let _connected = Connected::new(&ctx, &phone_id);
    let state = ctx.state.clone();
    let synced = blocking(move || sync_access(&state));
    if synced.await.is_err() {
        return;
    }
    let Some(level) = ctx.state.remote.access.of(&phone_id) else {
        return refuse(&mut socket, Refusal::removed(&host.name)).await;
    };
    let welcome = HostMessage::Welcome {
        offer: Offer::ours(),
        host,
        token,
        api: Some(HostApi::ours(level)),
    };
    if send(&mut socket, &welcome).await.is_err()
        || send_snapshot(&ctx, &mut socket, &agreed).await.is_err()
    {
        return;
    }

    // What the host API has to say waits here only until it's written: no more
    // comes before that's `ack`ed.
    let (tell, mut told) = unbounded_channel();
    let mut taken = 0;
    let caller = Caller::Phone {
        id: phone_id.clone(),
        access: level.into(),
    };
    let mut api = Connection::new(&ctx, caller, move |message| {
        let _ = tell.send(message);
    });

    let mut ping = interval_at(Instant::now() + PING_EVERY, PING_EVERY);
    let mut heard = Instant::now();
    loop {
        let sent = tokio::select! {
            frame = socket.next() => match frame {
                Some(Ok(Message::Close(_))) => return say_goodbye(&mut socket).await,
                Some(Err(_)) | None => return,
                Some(Ok(Message::Text(text))) => {
                    heard = Instant::now();
                    if keep_to_access(&ctx, &mut socket, &phone_id, &mut api).await.is_err() {
                        return;
                    }
                    match hear(&ctx, &api, &text) {
                        Some(reply) => write(&mut socket, Message::text(reply)).await,
                        None => Ok(()),
                    }
                }
                Some(Ok(_)) => {
                    heard = Instant::now();
                    Ok(())
                }
            },
            event = events.recv() => match event {
                Ok(Event::Message(message)) => match message.limited_to(&agreed) {
                    Some(message) => send(&mut socket, &message).await,
                    None => Ok(()),
                },
                Ok(Event::Access(id)) if id == phone_id => {
                    keep_to_access(&ctx, &mut socket, &phone_id, &mut api).await
                }
                Ok(Event::Access(_)) => Ok(()),
                // It fell behind: everything as it is now, instead.
                Err(RecvError::Lagged(_)) => {
                    if keep_to_access(&ctx, &mut socket, &phone_id, &mut api).await.is_err() {
                        return;
                    }
                    send_snapshot(&ctx, &mut socket, &agreed).await
                }
                Err(RecvError::Closed) => return,
            },
            Some(message) = told.recv() => {
                let written = write(&mut socket, Message::text(message)).await;
                taken += 1;
                api.ack(taken);
                written
            }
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
    allow: impl FnOnce() -> Result<String, String> + Send + 'static,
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
    changed(ctx);
    crate::notifications::on_pair_request(ctx, &request.name);
    let pending = HostMessage::PairPending { host: host.clone() };
    send(socket, &pending).await.ok()?;

    // No pings meanwhile: the phone sends its own, and this ends soon.
    let answered = tokio::select! {
        answered = timeout(ANSWER_WITHIN, answer) => answered,
        () = left(socket) => return None,
    };
    let refusal = match answered {
        Ok(Ok(true)) => match blocking(allow).await {
            Ok(token) => return Some(token),
            Err(e) => Refusal::not_saved(&host.name, &e),
        },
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
        changed(&self.ctx);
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

/// Keeps the connection to what the user lets the phone do right now, and tells
/// it if that changed. Asked before each of its messages, so nothing gets by
/// after the user took it back. `Err`: the phone may not stay, and heard so.
async fn keep_to_access(
    ctx: &AppContext,
    socket: &mut Socket,
    phone_id: &str,
    api: &mut Connection,
) -> Result<(), ()> {
    let Some(level) = ctx.state.remote.access.of(phone_id) else {
        let name = super::device_name(&ctx.state);
        refuse(socket, Refusal::removed(&name)).await;
        return Err(());
    };
    if api.access() != level.into() {
        let access = RemoteAccess { level };
        send(socket, &HostMessage::Access { access }).await?;
        api.set_access(level.into());
    }
    Ok(())
}

/// Does what a phone's message says. What it hears right away, if anything:
/// the host API's answers come later.
fn hear(ctx: &AppContext, api: &Connection, text: &str) -> Option<String> {
    let refusal = match ToHost::read(text) {
        Ok(ToHost::Unknown) | Err(None) => return written(&answer(ctx, text)?),
        Err(refusal) => refusal.map(|refusal| *refusal),
        Ok(ToHost::Request(request)) => {
            api.request(request);
            None
        }
        Ok(ToHost::Subscribe(subscribe)) => {
            api.subscribe(subscribe);
            None
        }
        Ok(ToHost::Unsubscribe { id }) => {
            api.unsubscribe(&id);
            None
        }
    };
    written::<FromHost>(&refusal?)
}

/// Answers a waiting request as the window would. One that's no longer
/// waiting was answered elsewhere: the phone is told it's resolved, in case
/// it missed that.
fn answer(ctx: &AppContext, text: &str) -> Option<HostMessage> {
    let (request_id, answered) = match serde_json::from_str(text).ok()? {
        ClientMessage::AnswerPermission {
            request_id,
            approved,
        } => {
            let answered = answer_permission(ctx, &request_id, approved, false, None);
            (request_id, answered)
        }
        ClientMessage::AnswerElicitation { request_id, answer } => {
            let answer = serde_json::from_value(answer).ok()?;
            let answered = answer_question(ctx, &request_id, answer);
            (request_id, answered)
        }
        ClientMessage::Unknown => {
            note_unknown(text);
            return None;
        }
        ClientMessage::Hello(_) => return None,
    };
    let is_gone = |error: HostError| error.code == ErrorCode::NotFound;
    let is_gone = answered.is_err_and(is_gone);
    is_gone.then_some(HostMessage::PromptResolved { request_id })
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

async fn send(socket: &mut Socket, message: &HostMessage) -> Result<(), ()> {
    let text = written(message).ok_or(())?;
    write(socket, Message::text(text)).await
}

fn written<T: Serialize>(message: &T) -> Option<String> {
    serde_json::to_string(message).ok()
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
    use agent_client_protocol::v1::schema::ElicitationAction;
    use serde_json::json;

    #[tokio::test]
    async fn an_answer_resolves_the_request_once() {
        let t = test_context();
        let ctx = t.ctx.clone();
        let asking = tokio::spawn(async move {
            let schema = json!({ "type": "object", "properties": {} });
            crate::acp::elicitation::ask(&ctx, "t1", "Where?".into(), schema).await
        });
        let id = loop {
            if let Some(prompt) = t.ctx.state.prompts.list().pop() {
                break prompt.id().to_string();
            }
            tokio::task::yield_now().await;
        };

        let text = json!({
            "type": "answer_elicitation", "requestId": id,
            "answer": { "action": "accept", "content": { "place": "page" } },
        })
        .to_string();
        assert!(answer(&t.ctx, &text).is_none());
        assert!(matches!(asking.await, Ok(ElicitationAction::Accept(_))));

        // It's no longer waiting: only the phone needs to know.
        assert!(matches!(
            answer(&t.ctx, &text),
            Some(HostMessage::PromptResolved { request_id }) if request_id == id
        ));
        assert!(answer(&t.ctx, "not JSON").is_none());
    }
}
