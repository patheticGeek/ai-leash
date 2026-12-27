//! The Chrome DevTools Protocol: JSON messages over the browser's pipes
//! (`pipe`), each ended by a zero byte. Every page and out-of-process frame has
//! a session of its own on it ("flat" sessions). The protocol:
//! https://chromedevtools.github.io/devtools-protocol/

use serde::Deserialize;
use serde_json::{json, value::RawValue, Value};
use std::{
    collections::HashMap,
    io::{BufRead, BufReader, Read, Write},
    sync::{
        atomic::{AtomicU64, Ordering},
        Arc, Mutex,
    },
};
use tokio::sync::{mpsc, oneshot};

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

/// Who waits for which answer; none once the browser is gone.
type Waiting = Arc<Mutex<Option<HashMap<u64, oneshot::Sender<Result<Value, String>>>>>>;

/// Cheap to clone; every clone is the same connection.
#[derive(Clone)]
pub struct Connection {
    out: mpsc::UnboundedSender<String>,
    waiting: Waiting,
    next_id: Arc<AtomicU64>,
}

const GONE: &str = "The browser stopped.";

fn hear(incoming: Incoming, waiting: &Waiting, events: &mpsc::UnboundedSender<Event>) {
    if let Some(id) = incoming.id {
        let mut waiting = waiting.lock().unwrap();
        let asker = waiting.as_mut().and_then(|waiting| waiting.remove(&id));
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

impl Connection {
    /// The connection, and what the browser tells us, in its order. That ends
    /// when the browser does. The browser quits once every clone is gone.
    pub fn over(
        from_browser: impl Read + Send + 'static,
        mut to_browser: impl Write + Send + 'static,
    ) -> (Self, mpsc::UnboundedReceiver<Event>) {
        let (out, mut outgoing) = mpsc::unbounded_channel::<String>();
        let (events, incoming) = mpsc::unbounded_channel();
        let waiting = Waiting::new(Mutex::new(Some(HashMap::new())));

        // Threads, as Windows can't wait for a pipe like these without one.
        std::thread::spawn(move || {
            while let Some(mut message) = outgoing.blocking_recv() {
                message.push('\0');
                if to_browser.write_all(message.as_bytes()).is_err() {
                    break;
                }
            }
        });
        let answered = waiting.clone();
        std::thread::spawn(move || {
            let mut from_browser = BufReader::new(from_browser);
            let mut message = Vec::new();
            while from_browser.read_until(0, &mut message).is_ok() && message.pop() == Some(0) {
                if let Ok(incoming) = serde_json::from_slice(&message) {
                    hear(incoming, &answered, &events);
                }
                message.clear();
            }
            // Whoever still waits hears `GONE`.
            answered.lock().unwrap().take();
        });
        let connection = Self {
            out,
            waiting,
            next_id: Arc::default(),
        };
        (connection, incoming)
    }

    fn write(&self, session: Option<&str>, method: &str, params: Value) -> u64 {
        let id = self.next_id.fetch_add(1, Ordering::Relaxed) + 1;
        let mut message = json!({ "id": id, "method": method, "params": params });
        if let Some(session) = session {
            message["sessionId"] = session.into();
        }
        let _ = self.out.send(message.to_string());
        id
    }

    pub fn is_gone(&self) -> bool {
        self.waiting.lock().unwrap().is_none()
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
            if let Some(waiting) = waiting.as_mut() {
                let id = self.write(session, method, params);
                waiting.insert(id, tx);
            }
        }
        async move { rx.await.map_err(|_| GONE.to_string())? }
    }

    /// Says it without waiting; in order with everything else that's said.
    pub fn post(&self, session: Option<&str>, method: &str, params: Value) {
        self.write(session, method, params);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn messages_end_with_a_zero_byte_and_calls_with_the_pipe() {
        let (their_in, to_browser) = std::io::pipe().unwrap();
        let (from_browser, mut their_out) = std::io::pipe().unwrap();
        let (connection, mut events) = Connection::over(from_browser, to_browser);
        let mut their_in = BufReader::new(their_in);
        let mut asked = || {
            let mut message = Vec::new();
            their_in.read_until(0, &mut message).unwrap();
            assert_eq!(message.pop(), Some(0));
            serde_json::from_slice::<Value>(&message).unwrap()
        };

        let first = connection.call(Some("s"), "One", json!({ "a": 1 }));
        let second = connection.call(None, "Two", json!({}));
        assert_eq!(
            asked(),
            json!({ "id": 1, "method": "One", "params": { "a": 1 }, "sessionId": "s" })
        );
        assert_eq!(asked()["id"], 2);
        // Out of turn, with news in between, and cut where no message ends.
        let said = concat!(
            r#"{"id":2,"error":{"message":"no"}}"#,
            "\0",
            r#"{"method":"News","params":{"b":2},"sessionId":"s"}"#,
            "\0",
            r#"{"id":1,"result":{"c":3}}"#,
            "\0"
        );
        let (start, end) = said.split_at(50);
        their_out.write_all(start.as_bytes()).unwrap();
        assert_eq!(second.await, Err("no".into()));
        their_out.write_all(end.as_bytes()).unwrap();
        assert_eq!(first.await, Ok(json!({ "c": 3 })));
        let news = events.recv().await.unwrap();
        assert_eq!(
            (news.session.as_deref(), news.method.as_str()),
            (Some("s"), "News")
        );
        assert_eq!(news.params(), Some(json!({ "b": 2 })));

        let waits = connection.call(None, "Three", json!({}));
        drop(their_out);
        assert_eq!(waits.await, Err(GONE.into()));
        assert!(events.recv().await.is_none());
        let late = connection.call(None, "Four", json!({}));
        assert_eq!(late.await, Err(GONE.into()));
    }
}
