//! One WebSocket per phone at `/remote`: `hello`, then the snapshot and what
//! changes, and the user's answers back. Answers go through the very commands
//! the window calls (`respond_permission`, `respond_elicitation`), so both
//! resolve the same request and hear the same `…://resolved`.

use super::hub::Event;
use super::pairing::Refusal;
use super::{emit_changed, Connected};
use crate::acp::elicitation::respond_elicitation;
use crate::app_context::AppContext;
use crate::state::blocking;
use crate::tools::permissions::respond_permission;
use ai_leash_protocol::remote::{ClientMessage, HostMessage, RefusedReason, RemoteHost, PROTOCOL};
use futures_util::{SinkExt, StreamExt};
use std::time::Duration;
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::broadcast::error::RecvError;
use tokio::task::JoinSet;
use tokio::time::{interval_at, timeout, Instant};
use tokio_tungstenite::tungstenite::handshake::server::{ErrorResponse, Request, Response};
use tokio_tungstenite::tungstenite::http::{header, StatusCode};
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
/// Far more than an answer's text; a stranger can't make us hold more.
const MAX_MESSAGE_BYTES: usize = 1024 * 1024;

type Socket = WebSocketStream<TcpStream>;

/// Serves phones until its task is aborted, which closes every connection.
pub async fn run(ctx: AppContext, listener: std::net::TcpListener) {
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
                Ok((stream, _)) => {
                    connections.spawn(connection(ctx.clone(), stream));
                }
                // Out of file descriptors, say: don't spin on it.
                Err(_) => tokio::time::sleep(Duration::from_secs(1)).await,
            },
            Some(_) = connections.join_next() => {}
        }
    }
}

#[allow(clippy::result_large_err)] // the callback's type is tungstenite's
fn check_request(request: &Request, response: Response) -> Result<Response, ErrorResponse> {
    let refuse = |status| {
        let mut response = ErrorResponse::new(None);
        *response.status_mut() = status;
        Err(response)
    };
    if request.uri().path() != PATH {
        return refuse(StatusCode::NOT_FOUND);
    }
    // Only browsers send one. A web page has no business here, and could
    // otherwise use up the pairing code's tries.
    if request.headers().contains_key(header::ORIGIN) {
        return refuse(StatusCode::FORBIDDEN);
    }
    Ok(response)
}

async fn connection(ctx: AppContext, stream: TcpStream) {
    let config = WebSocketConfig::default()
        .max_message_size(Some(MAX_MESSAGE_BYTES))
        .max_frame_size(Some(MAX_MESSAGE_BYTES));
    let accepting = accept_hdr_async_with_config(stream, check_request, Some(config));
    let Ok(Ok(mut socket)) = timeout(HELLO_WITHIN, accepting).await else {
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
        name: super::device_name(&ctx.state),
        version: ctx.state.remote.version(),
    };
    let name = host.name.clone();
    let state = ctx.state.clone();
    let admitted = blocking(move || Ok(state.remote.pairing.admit(&state.db, &hello, &name))).await;
    // The code may be used up, a phone may be new.
    emit_changed(&ctx);
    let admitted = match admitted {
        Ok(Ok(admitted)) => admitted,
        Ok(Err(refusal)) => return refuse(&mut socket, refusal).await,
        Err(_) => return,
    };

    // Before the snapshot, so nothing falls in between.
    let mut events = ctx.state.remote.hub.subscribe();
    let _connected = Connected::new(&ctx, &admitted.phone_id);
    let welcome = HostMessage::Welcome {
        protocol: PROTOCOL,
        host,
        token: admitted.token,
    };
    if send(&mut socket, &welcome).await.is_err() || send_snapshot(&ctx, &mut socket).await.is_err()
    {
        return;
    }

    let mut ping = interval_at(Instant::now() + PING_EVERY, PING_EVERY);
    let mut heard = Instant::now();
    loop {
        let sent = tokio::select! {
            frame = socket.next() => match frame {
                Some(Ok(Message::Close(_))) => {
                    // tungstenite has its reply ready, but doesn't send it.
                    let _ = timeout(PONG_WITHIN, socket.flush()).await;
                    return;
                }
                Some(Err(_)) | None => return,
                Some(Ok(Message::Text(text))) => {
                    heard = Instant::now();
                    match answer(&ctx, &text) {
                        Some(late) => send(&mut socket, &late).await,
                        None => Ok(()),
                    }
                }
                Some(Ok(_)) => {
                    heard = Instant::now();
                    Ok(())
                }
            },
            event = events.recv() => match event {
                Ok(Event::Message(message)) => send(&mut socket, &message).await,
                Ok(Event::Revoked(id)) if id == admitted.phone_id => {
                    let name = super::device_name(&ctx.state);
                    let refusal = Refusal {
                        reason: RefusedReason::NotPaired,
                        message: format!("{name} removed this phone. Pair again to connect."),
                    };
                    return refuse(&mut socket, refusal).await;
                }
                Ok(Event::Revoked(_)) => Ok(()),
                // It fell behind: everything as it is now, instead.
                Err(RecvError::Lagged(_)) => send_snapshot(&ctx, &mut socket).await,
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

/// Answers a waiting request as the window would. One that's no longer
/// waiting was answered elsewhere: the phone is told it's resolved, in case
/// it missed that.
fn answer(ctx: &AppContext, text: &str) -> Option<HostMessage> {
    let (request_id, answered) = match serde_json::from_str(text).ok()? {
        ClientMessage::AnswerPermission {
            request_id,
            approved,
        } => {
            let answered = respond_permission(ctx, request_id.clone(), approved, None);
            (request_id, answered)
        }
        ClientMessage::AnswerElicitation { request_id, answer } => {
            let answer = serde_json::from_value(answer).ok()?;
            let answered = respond_elicitation(ctx, request_id.clone(), answer);
            (request_id, answered)
        }
        ClientMessage::Hello(_) | ClientMessage::Unknown => return None,
    };
    answered
        .is_err()
        .then_some(HostMessage::PromptResolved { request_id })
}

async fn send_snapshot(ctx: &AppContext, socket: &mut Socket) -> Result<(), ()> {
    let state = ctx.state.clone();
    let snapshot = blocking(move || Ok(state.remote.hub.snapshot(&state)))
        .await
        .map_err(drop)?;
    send(socket, &snapshot).await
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
        assert!(answer(&t.ctx, &text).is_none());
        assert!(matches!(form.try_recv(), Ok(ElicitationAction::Accept(_))));
        let resolved = ("elicitation://resolved".into(), json!({ "id": "r1" }));
        assert_eq!(t.events.take(), [resolved]);

        // It's no longer waiting: only the phone needs to know.
        assert!(matches!(
            answer(&t.ctx, &text),
            Some(HostMessage::PromptResolved { request_id }) if request_id == "r1"
        ));
        assert!(t.events.take().is_empty());
        assert!(answer(&t.ctx, "not JSON").is_none());
    }
}
