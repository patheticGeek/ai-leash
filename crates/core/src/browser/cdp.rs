//! The Chrome DevTools Protocol: JSON over one WebSocket to the browser. Every
//! page and out-of-process frame has a session of its own on it ("flat"
//! sessions). The protocol: https://chromedevtools.github.io/devtools-protocol/

use futures_util::{SinkExt, StreamExt};
use serde::Deserialize;
use serde_json::{json, value::RawValue, Value};
use std::{
    collections::HashMap,
    sync::{
        atomic::{AtomicU64, Ordering},
        Arc, Mutex,
    },
};
use tokio::sync::{mpsc, oneshot};
use tokio_tungstenite::{
    connect_async_with_config,
    tungstenite::{protocol::WebSocketConfig, Message},
};

/// Something the browser tells us. Its details stay unparsed until someone
/// wants them: a picture is most of a megabyte of text.
#[derive(Debug)]
pub struct Event {
    /// The page or frame it's about; none for the browser itself.
    pub session: Option<String>,
    pub method: String,
    params: Option<Box<RawValue>>,
}

impl Event {
    pub fn params<'a, T: Deserialize<'a>>(&'a self) -> Option<T> {
        serde_json::from_str(self.params.as_ref()?.get()).ok()
    }
}

#[derive(Deserialize)]
struct Incoming {
    id: Option<u64>,
    #[serde(rename = "sessionId")]
    session: Option<String>,
    method: Option<String>,
    params: Option<Box<RawValue>>,
    result: Option<Value>,
    error: Option<Refusal>,
}

#[derive(Deserialize)]
struct Refusal {
    message: String,
}

type Waiting = Arc<Mutex<HashMap<u64, oneshot::Sender<Result<Value, String>>>>>;

/// Cheap to clone; every clone is the same connection.
#[derive(Clone)]
pub struct Connection {
    out: mpsc::UnboundedSender<Message>,
    waiting: Waiting,
    next_id: Arc<AtomicU64>,
}

const GONE: &str = "The browser stopped.";

impl Connection {
    /// The connection, and what the browser tells us, in its order. That ends
    /// when the browser does.
    pub async fn open(url: &str) -> Result<(Self, mpsc::UnboundedReceiver<Event>), String> {
        // It's our own browser, and a big page's picture may be of any size.
        let config = WebSocketConfig::default()
            .max_message_size(None)
            .max_frame_size(None);
        let (socket, _) = connect_async_with_config(url, Some(config), true)
            .await
            .map_err(|e| format!("Couldn't connect to the browser: {e}"))?;
        let (mut sink, mut stream) = socket.split();
        let (out, mut outgoing) = mpsc::unbounded_channel::<Message>();
        let (events, incoming) = mpsc::unbounded_channel();
        let waiting = Waiting::default();

        tokio::spawn(async move {
            while let Some(message) = outgoing.recv().await {
                if sink.send(message).await.is_err() {
                    break;
                }
            }
        });
        let answered = waiting.clone();
        tokio::spawn(async move {
            while let Some(Ok(message)) = stream.next().await {
                let Message::Text(text) = message else {
                    continue;
                };
                let Ok(incoming) = serde_json::from_str::<Incoming>(&text) else {
                    continue;
                };
                if let Some(id) = incoming.id {
                    let asker = answered.lock().unwrap().remove(&id);
                    if let Some(asker) = asker {
                        let _ = asker.send(match incoming.error {
                            Some(refusal) => Err(refusal.message),
                            None => Ok(incoming.result.unwrap_or_default()),
                        });
                    }
                } else if let Some(method) = incoming.method {
                    let _ = events.send(Event {
                        session: incoming.session,
                        method,
                        params: incoming.params,
                    });
                }
            }
            // Whoever still waits hears `GONE`.
            answered.lock().unwrap().clear();
        });
        let connection = Self {
            out,
            waiting,
            next_id: Arc::default(),
        };
        Ok((connection, incoming))
    }

    fn write(&self, session: Option<&str>, method: &str, params: Value) -> u64 {
        let id = self.next_id.fetch_add(1, Ordering::Relaxed) + 1;
        let mut message = json!({ "id": id, "method": method, "params": params });
        if let Some(session) = session {
            message["sessionId"] = session.into();
        }
        let _ = self.out.send(Message::text(message.to_string()));
        id
    }

    /// Asks right away, in order with everything else that's said; awaited, it
    /// gives the answer.
    pub fn call(
        &self,
        session: Option<&str>,
        method: &str,
        params: Value,
    ) -> impl std::future::Future<Output = Result<Value, String>> + Send + 'static {
        let (tx, rx) = oneshot::channel();
        {
            // On the list before the answer can come.
            let mut waiting = self.waiting.lock().unwrap();
            let id = self.write(session, method, params);
            waiting.insert(id, tx);
        }
        let is_gone = self.out.is_closed();
        async move {
            if is_gone {
                return Err(GONE.into());
            }
            rx.await.map_err(|_| GONE.to_string())?
        }
    }

    /// Says it without waiting; in order with everything else that's said.
    pub fn post(&self, session: Option<&str>, method: &str, params: Value) {
        self.write(session, method, params);
    }
}
