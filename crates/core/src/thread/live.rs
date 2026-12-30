//! Telling a thread's followers what happens in it: the topic `thread`.
//!
//! **Save first, then tell.** What's told is made from the row that was just
//! saved, so what a client sees come in is what it reads back later. The rest
//! is how the thread is doing (`ThreadInfo`), told whole, most of which lives
//! only here, as long as the app runs.

use super::transcript::{self, Transcript, MAX_TEXT};
use crate::app_context::AppContext;
use crate::db;
use crate::host::{blocking, Answer, Caller, Follow, Handle, Join};
use crate::state::AppState;
use ai_leash_protocol::envelope::HostError;
use ai_leash_protocol::registry::{ThreadTopic, ThreadsPage};
use ai_leash_protocol::transcript::*;
use std::collections::HashMap;
use std::sync::{Arc, Mutex};

/// What's so of the threads, but isn't saved.
#[derive(Default)]
pub struct LiveThreads(Mutex<HashMap<String, Live>>);

#[derive(Default)]
struct Live {
    running: Option<Running>,
    last_turn: Option<LastTurn>,
    errors: Vec<Trouble>,
    /// The highest of the ids that errors and turns got.
    last_id: i64,
    session_lost: Option<String>,
    is_history_hidden: bool,
    system_prompt: Option<String>,
    /// What each running call has said so far.
    outputs: HashMap<ItemId, String>,
    /// `telling`.
    lock: Arc<Mutex<()>>,
}

/// The turn that runs.
#[derive(Clone, Copy)]
struct Running {
    since: i64,
    /// It's the agent's own doing.
    is_autonomous: bool,
    /// The message that opened it. More can be written before it's over.
    opener: Option<i64>,
}

struct Trouble {
    error: ThreadError,
    /// It's from before a turn that is yet to start, and is there for it.
    is_for_next: bool,
}

impl Live {
    /// Higher than those before, also of an earlier run of the app: a client
    /// may still know one of its.
    fn next_id(&mut self) -> i64 {
        self.last_id = (self.last_id + 1).max(db::now_ms());
        self.last_id
    }

    fn add(&mut self, message: String, is_notice: bool) {
        // The same again is one that just happened, not two.
        self.errors.retain(|past| past.error.message != message);
        let id = self.next_id();
        self.errors.push(Trouble {
            error: ThreadError {
                id,
                message,
                is_notice,
            },
            is_for_next: is_notice && self.running.is_none(),
        });
    }
}

impl LiveThreads {
    fn of<T>(&self, thread_id: &str, look: impl FnOnce(&mut Live) -> T) -> T {
        look(self.0.lock().unwrap().entry(thread_id.into()).or_default())
    }

    fn outputs(&self, thread_id: &str) -> HashMap<ItemId, String> {
        let all = self.0.lock().unwrap();
        all.get(thread_id)
            .map(|live| live.outputs.clone())
            .unwrap_or_default()
    }
}

/// Runs `tell`, which reads something of the thread and tells it, while nobody
/// else does: what was read first would go out last otherwise, and stay.
fn telling(state: &AppState, thread_id: &str, tell: impl FnOnce()) {
    let lock = state.live_threads.of(thread_id, |live| live.lock.clone());
    let _telling = lock.lock().unwrap();
    tell();
}

fn is_followed(state: &AppState, thread_id: &str) -> bool {
    state.topics.is_followed::<ThreadTopic>(thread_id)
}

fn tell(state: &AppState, thread_id: &str, event: ThreadEvent) {
    state.topics.tell::<ThreadTopic>(thread_id, event);
}

/// A message was saved, or changed: its items are these now.
pub(crate) fn message_saved(state: &AppState, thread_id: &str, message_id: i64) {
    tell_items(state, thread_id, message_id, |_| true);
}

/// The same for only one of its items.
pub(crate) fn item_saved(state: &AppState, thread_id: &str, id: ItemId) {
    tell_items(state, thread_id, id.message_id, |item| item.id == id);
}

fn tell_items(
    state: &AppState,
    thread_id: &str,
    message_id: i64,
    is_wanted: impl Fn(&ThreadItem) -> bool,
) {
    if !is_followed(state, thread_id) {
        return;
    }
    telling(state, thread_id, || {
        let outputs = state.live_threads.outputs(thread_id);
        for item in transcript::of_message(&state.db, thread_id, message_id, outputs) {
            if is_wanted(&item) {
                let item = Box::new(item);
                tell(state, thread_id, ThreadEvent::Item { item });
            }
        }
    });
}

/// Text that's being written into a message, saved as it comes
/// (`db::StreamingWrite`).
#[derive(Debug)]
pub(crate) struct Writing {
    message_id: Option<i64>,
    write: db::StreamingWrite,
    text: String,
    /// `text`'s length as JavaScript counts it.
    units: usize,
}

impl Writing {
    /// Into the message `message_id`, which is empty so far. `None`: there's
    /// nowhere to save it.
    pub fn new(message_id: Option<i64>) -> Self {
        Self {
            message_id,
            write: db::StreamingWrite::new(message_id),
            text: String::new(),
            units: 0,
        }
    }

    pub fn message_id(&self) -> Option<i64> {
        self.message_id
    }

    pub fn text(&self) -> &str {
        &self.text
    }

    pub fn push(&mut self, state: &AppState, thread_id: &str, more: &str) {
        let at = self.units;
        self.text.push_str(more);
        self.units += more.encode_utf16().count();
        self.write.update(&state.db, &self.text);
        let Some(message_id) = self.message_id else {
            return;
        };
        if at == 0 {
            return message_saved(state, thread_id, message_id);
        }
        let event = ThreadEvent::Text {
            item_id: ItemId {
                message_id,
                part: 0,
            },
            at: at as u32,
            text: more.to_string(),
        };
        telling(state, thread_id, || tell(state, thread_id, event));
    }

    /// It's void: the agent starts anew. Those who have it hear that it's
    /// empty, which shows nothing, and it's gone from the thread.
    pub fn discard(self, state: &AppState, thread_id: &str) {
        if let Some(message_id) = self.message_id {
            db::update_streaming_message(&state.db, message_id, "");
            message_saved(state, thread_id, message_id);
            db::delete_message(&state.db, message_id);
        }
    }

    /// Whether it's too long to be told of in full (`transcript::cut`).
    pub fn is_long(&self) -> bool {
        self.units > MAX_TEXT
    }

    /// Saves what isn't yet.
    pub fn flush(&mut self, state: &AppState) {
        self.write.flush(&state.db, &self.text);
    }

    /// That's all of it. Returns the text.
    pub fn end(mut self, state: &AppState, thread_id: &str) -> String {
        self.flush(state);
        // Those who only get its start weren't told that yet.
        if let Some(message_id) = self.message_id.filter(|_| self.is_long()) {
            message_saved(state, thread_id, message_id);
        }
        std::mem::take(&mut self.text)
    }
}

/// All that a running call has said so far.
pub(crate) fn output(state: &AppState, thread_id: &str, call: ItemId, output: String) {
    telling(state, thread_id, || {
        state.live_threads.of(thread_id, |live| {
            live.outputs.insert(call, output.clone());
        });
        let event = ThreadEvent::Output {
            item_id: call,
            output,
        };
        tell(state, thread_id, event);
    });
}

/// A call's result was saved.
pub(crate) fn result_saved(state: &AppState, thread_id: &str, call: ItemId) {
    state.live_threads.of(thread_id, |live| {
        live.outputs.remove(&call);
    });
    item_saved(state, thread_id, call);
}

/// The thread isn't what it was: its messages were dropped or rewritten.
pub(crate) fn start_over(state: &AppState, thread_id: &str) {
    state.topics.start_over::<ThreadTopic>(thread_id);
}

/// The thread was cleared or deleted: what was so of it isn't any more.
pub(crate) fn forget(state: &AppState, thread_id: &str) {
    telling(state, thread_id, || {
        state.live_threads.of(thread_id, |live| {
            *live = Live {
                last_id: live.last_id,
                lock: live.lock.clone(),
                ..Live::default()
            };
        });
        start_over(state, thread_id);
    });
}

fn change(state: &AppState, thread_id: &str, change: impl FnOnce(&mut Live)) {
    state.live_threads.of(thread_id, change);
    info_changed(state, thread_id);
}

/// Something the thread's info has is different now.
pub(crate) fn info_changed(state: &AppState, thread_id: &str) {
    if is_followed(state, thread_id) {
        telling(state, thread_id, || {
            let info = info(state, thread_id);
            tell(state, thread_id, ThreadEvent::Info { info });
        });
    }
}

pub(crate) fn turn_started(state: &AppState, thread_id: &str, is_autonomous: bool) {
    let running = Running {
        since: db::now(),
        is_autonomous,
        opener: db::latest_opener(&state.db, thread_id),
    };
    change(state, thread_id, |live| {
        live.running = Some(running);
        live.errors
            .retain_mut(|past| std::mem::take(&mut past.is_for_next));
    });
}

/// The turn is over. How long it took is saved on the message that opened it.
pub(crate) fn turn_ended(
    state: &AppState,
    thread_id: &str,
    outcome: TurnOutcome,
    error: Option<String>,
) {
    let ended_at = db::now();
    let was_running = state.live_threads.of(thread_id, |live| {
        live.last_turn = Some(LastTurn {
            id: live.next_id(),
            outcome,
            ended_at,
        });
        if let Some(error) = error {
            live.add(error, false);
        }
        live.outputs.clear();
        live.running.take()
    });
    if let Some((since, opener)) = was_running.and_then(|turn| Some((turn.since, turn.opener?))) {
        db::set_turn_seconds(&state.db, opener, (ended_at - since).max(0));
        message_saved(state, thread_id, opener);
    }
    info_changed(state, thread_id);
}

/// The message that opened the turn that runs.
pub(crate) fn opener(state: &AppState, thread_id: &str) -> Option<i64> {
    let running = state.live_threads.of(thread_id, |live| live.running);
    running?.opener
}

/// Something went wrong outside of a turn.
pub(crate) fn failed(state: &AppState, thread_id: &str, error: String) {
    change(state, thread_id, |live| live.add(error, false));
}

/// Something went wrong that the turn, or the next one, goes on without.
pub(crate) fn notice(state: &AppState, thread_id: &str, error: String) {
    change(state, thread_id, |live| live.add(error, true));
}

/// The agent couldn't pick up its session, and why. `None`: that's over, a
/// connection is made anew.
pub(crate) fn session_lost(state: &AppState, thread_id: &str, why: Option<String>) {
    change(state, thread_id, |live| live.session_lost = why);
}

pub(crate) fn history_hidden(state: &AppState, thread_id: &str, is_hidden: bool) {
    change(state, thread_id, |live| live.is_history_hidden = is_hidden);
}

pub(crate) fn system_prompt(state: &AppState, thread_id: &str, prompt: Option<String>) {
    let is_new = state.live_threads.of(thread_id, |live| {
        let is_new = live.system_prompt != prompt;
        live.system_prompt = prompt;
        is_new
    });
    if is_new {
        info_changed(state, thread_id);
    }
}

/// The threads this run of the app knows anything of.
pub(crate) fn known(state: &AppState) -> Vec<String> {
    let all = state.live_threads.0.lock().unwrap();
    all.keys().cloned().collect()
}

/// Since when a turn runs, and how the last one ended, as far as this run of
/// the app knows.
pub(crate) fn activity(state: &AppState, thread_id: &str) -> (Option<i64>, Option<TurnOutcome>) {
    let all = state.live_threads.0.lock().unwrap();
    let live = all.get(thread_id);
    (
        live.and_then(|live| Some(live.running?.since)),
        live.and_then(|live| Some(live.last_turn?.outcome)),
    )
}

fn info(state: &AppState, thread_id: &str) -> ThreadInfo {
    let usage = state.context_usage.lock().unwrap().get(thread_id).cloned();
    let rate_limit = crate::acp::pending_rate_limit(&state.db, thread_id);
    state.live_threads.of(thread_id, |live| ThreadInfo {
        running_since: live.running.map(|turn| turn.since),
        is_autonomous: live.running.is_some_and(|turn| turn.is_autonomous),
        last_turn: live.last_turn,
        errors: live.errors.iter().map(|past| past.error.clone()).collect(),
        usage,
        rate_limit,
        session_lost: live
            .session_lost
            .clone()
            .map(|message| SessionLost { message }),
        is_history_hidden: live.is_history_hidden,
        system_prompt: live.system_prompt.clone(),
        is_cut: false,
    })
}

fn is_phone(caller: &Caller) -> bool {
    matches!(caller, Caller::Phone { .. })
}

impl Follow for ThreadTopic {
    fn stream(params: &ThreadParams) -> String {
        params.thread_id.clone()
    }

    async fn state(ctx: &AppContext, caller: &Caller, p: &ThreadParams) -> Answer<ThreadSnapshot> {
        let (ctx, id, is_phone) = (ctx.clone(), p.thread_id.clone(), is_phone(caller));
        blocking(move || {
            let state = &ctx.state;
            let outputs = state.live_threads.outputs(&id);
            let mut thread = Transcript::load(&state.db, &id, outputs);
            let page = thread.page(None, is_phone);
            let (mut plans, mut info) = (thread.plans(), info(state, &id));
            if is_phone {
                plans = plans.into_iter().map(transcript::cut_plan).collect();
                info = transcript::cut_info(info);
            }
            Ok(ThreadSnapshot {
                items: page.items,
                next_cursor: page.before.map(|id| id.to_string()),
                plans,
                info,
            })
        })
        .await
    }

    fn join(waiting: &mut ThreadEvent, next: ThreadEvent) -> Join<ThreadEvent> {
        use ThreadEvent::{Info, Item, Output, Text};
        let id = |event: &ThreadEvent| match event {
            Item { item } => Some(item.id),
            Text { item_id, .. } | Output { item_id, .. } => Some(*item_id),
            _ => None,
        };
        if let (Text { at, text, .. }, Text { at: next_at, .. }) = (&*waiting, &next) {
            let goes_on = *at as usize + text.encode_utf16().count() == *next_at as usize;
            if id(waiting) == id(&next) && !goes_on {
                return Join::After(next);
            }
        }
        match (waiting, next) {
            (Info { info }, Info { info: next }) => {
                *info = next;
                Join::Joined
            }
            (waiting, next) if id(waiting) != id(&next) || id(&next).is_none() => {
                Join::Unrelated(next)
            }
            (Text { text, .. }, Text { text: more, .. }) => {
                text.push_str(&more);
                Join::Joined
            }
            (Output { output, .. }, Output { output: next, .. }) => {
                *output = next;
                Join::Joined
            }
            // It has whatever was told of it before.
            (waiting, next @ Item { .. }) => {
                *waiting = next;
                Join::Joined
            }
            (_, next) => Join::After(next),
        }
    }

    /// A phone gets only what fits in a message.
    fn told_to(caller: &Caller, event: ThreadEvent) -> Option<ThreadEvent> {
        if !is_phone(caller) {
            return Some(event);
        }
        Some(match event {
            ThreadEvent::Item { item } => ThreadEvent::Item {
                item: Box::new(transcript::cut(*item)),
            },
            ThreadEvent::Info { info } => ThreadEvent::Info {
                info: transcript::cut_info(info),
            },
            // From here on it's a cut one, which `Writing::end` tells.
            ThreadEvent::Text { at, text, .. }
                if at as usize + text.encode_utf16().count() > MAX_TEXT =>
            {
                return None
            }
            ThreadEvent::Output { item_id, output } => ThreadEvent::Output {
                item_id,
                output: transcript::cut_output(output),
            },
            event => event,
        })
    }
}

impl Handle for ThreadsPage {
    async fn handle(ctx: &AppContext, caller: &Caller, p: ThreadPageParams) -> Answer<ThreadPage> {
        let (ctx, is_phone) = (ctx.clone(), is_phone(caller));
        blocking(move || {
            let before = p
                .cursor
                .parse()
                .map_err(|_| HostError::invalid_params("That's no cursor of this thread."))?;
            let mut thread = Transcript::load(ctx.db(), &p.thread_id, HashMap::new());
            let page = thread.page(Some(before), is_phone);
            Ok(ThreadPage {
                items: page.items,
                next_cursor: page.before.map(|id| id.to_string()),
            })
        })
        .await
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use crate::app_context::tests::{test_context, TestContext};
    use crate::backend::registry::NativeSettings;
    use crate::backend::{Backend, NativeBackend};
    use crate::host::Connection;
    use crate::provider::ProviderConfig;
    use crate::thread::ChatMessage;
    use crate::tools::{ToolCall, ToolCallFunction};
    use ai_leash_protocol::envelope::{FromHost, Request, Subscribe};
    use ai_leash_protocol::host::Access;
    use serde_json::{json, Value};
    use std::collections::BTreeMap;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::sync::mpsc::{unbounded_channel, UnboundedReceiver};

    pub(crate) const THREAD: &str = "t";

    /// A client that follows a thread, and puts what it's told together as
    /// `applyThreadEvents` does (`packages/core/src/transcript/threadState.ts`).
    pub(crate) struct Follower {
        connection: Connection,
        messages: UnboundedReceiver<String>,
        taken: u64,
        asked: u32,
        pub items: BTreeMap<(i64, i64), Value>,
        pub info: Value,
        /// How often the thread was told in full.
        states: u32,
    }

    pub(crate) fn window() -> Caller {
        Caller::Window
    }

    pub(crate) fn phone() -> Caller {
        Caller::Phone {
            id: "p".into(),
            access: Access::Read,
        }
    }

    fn place(id: &Value) -> (i64, i64) {
        let part = |key: &str| id[key].as_i64().unwrap();
        (part("messageId"), part("part"))
    }

    impl Follower {
        pub async fn new(t: &TestContext, caller: Caller) -> Self {
            let (send, messages) = unbounded_channel();
            let connection = Connection::new(&t.ctx, caller, move |message| {
                let _ = send.send(message);
            });
            connection.subscribe(Subscribe {
                id: "thread".into(),
                topic: "thread".into(),
                params: json!({ "threadId": THREAD }),
            });
            let mut follower = Self {
                connection,
                messages,
                taken: 0,
                asked: 0,
                items: BTreeMap::new(),
                info: Value::Null,
                states: 0,
            };
            while follower.states == 0 {
                follower.hear().await;
            }
            follower
        }

        /// Takes a message. Whether it was an answer.
        async fn hear(&mut self) -> bool {
            let message = self.messages.recv().await.unwrap();
            self.taken += 1;
            self.connection.ack(self.taken);
            match serde_json::from_str::<FromHost>(&message).unwrap() {
                FromHost::Response { .. } => true,
                FromHost::Event {
                    state,
                    events,
                    error,
                    ..
                } => {
                    assert!(error.is_none(), "{error:?}");
                    if let Some(state) = state {
                        self.states += 1;
                        self.info = state["info"].clone();
                        let items = state["items"].as_array().unwrap();
                        let items = items.iter().cloned();
                        self.items = items.map(|item| (place(&item["id"]), item)).collect();
                    }
                    for event in events.unwrap_or_default() {
                        self.apply(event);
                    }
                    false
                }
                _ => panic!("{message}"),
            }
        }

        fn apply(&mut self, event: Value) {
            match event["type"].as_str().unwrap() {
                "item" => {
                    let item = &event["item"];
                    self.items.insert(place(&item["id"]), item.clone());
                }
                "text" => {
                    let item = self.items.get_mut(&place(&event["itemId"]));
                    let item = item.expect("text for an item it has");
                    assert!(item["isCut"].is_null(), "text for a cut item");
                    let had = item["text"].as_str().unwrap();
                    let had = Vec::from_iter(had.encode_utf16());
                    let at = event["at"].as_u64().unwrap() as usize;
                    assert!(at <= had.len(), "text is missing before {at}");
                    let start = String::from_utf16(&had[..at]).unwrap();
                    item["text"] = json!(start + event["text"].as_str().unwrap());
                }
                "output" => {
                    let item = self.items.get_mut(&place(&event["itemId"]));
                    item.expect("a call it has")["output"] = event["output"].clone();
                }
                "info" => self.info = event["info"].clone(),
                other => panic!("{other}"),
            }
        }

        /// Hears everything told so far: an answer comes after that.
        pub async fn catch_up(&mut self) {
            self.asked += 1;
            self.connection.request(Request {
                id: self.asked.to_string(),
                method: "projects.list".into(),
                params: json!({}),
            });
            while !self.hear().await {}
        }

        /// The items, but for replies that came to nothing, which show nothing.
        fn shown(&self) -> Vec<&Value> {
            let is_empty = |item: &&Value| item["text"] == "" && item["attachments"].is_null();
            self.items.values().filter(|i| !is_empty(i)).collect()
        }

        /// Hears everything, and has to have what the thread is like when it's
        /// opened now.
        pub async fn agrees(&mut self, t: &TestContext, caller: Caller) {
            self.catch_up().await;
            let fresh = Self::new(t, caller).await;
            assert_eq!(self.shown(), fresh.shown());
            assert_eq!(self.info, fresh.info);
        }

        fn errors(&self) -> Vec<&str> {
            let errors = self.info["errors"].as_array().into_iter().flatten();
            errors.map(|e| e["message"].as_str().unwrap()).collect()
        }

        /// Each item's type and text (a call's: its result).
        pub fn lines(&self) -> Vec<String> {
            let line = |item: &&Value| {
                let text = ["text", "result", "output"]
                    .iter()
                    .find_map(|key| item[key].as_str());
                format!(
                    "{}: {}",
                    item["type"].as_str().unwrap(),
                    text.unwrap_or("-")
                )
            };
            self.shown().iter().map(line).collect()
        }
    }

    /// The thread's checkout, without which nothing is saved.
    pub(crate) fn open_thread(t: &TestContext) {
        let root = t.ctx.paths.config_dir().to_string_lossy().to_string();
        let root = crate::state::ThreadRoot {
            project_root: root.clone().into(),
            cwd: root.into(),
        };
        t.ctx
            .state
            .thread_roots
            .lock()
            .unwrap()
            .insert(THREAD.into(), root);
    }

    /// A model's server that gives these answers, one per request: an HTTP
    /// status, and the deltas it streams.
    pub(crate) async fn model(answers: Vec<(u16, Vec<Value>)>) -> NativeBackend {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base_url = format!("http://{}", listener.local_addr().unwrap());
        tokio::spawn(async move {
            for (status, deltas) in answers {
                let (mut socket, _) = listener.accept().await.unwrap();
                read_request(&mut socket).await;
                let head = format!(
                    "HTTP/1.1 {status} -\r\ncontent-type: text/event-stream\r\nconnection: close\r\n\r\n"
                );
                socket.write_all(head.as_bytes()).await.unwrap();
                for delta in deltas {
                    let chunk = json!({ "choices": [{ "delta": delta }] });
                    let line = format!("data: {chunk}\n\n");
                    socket.write_all(line.as_bytes()).await.unwrap();
                    socket.flush().await.unwrap();
                    // So they don't all come at once.
                    tokio::time::sleep(std::time::Duration::from_millis(3)).await;
                }
                if status == 200 {
                    socket.write_all(b"data: [DONE]\n\n").await.unwrap();
                }
            }
        });
        NativeBackend {
            id: "b".into(),
            provider: ProviderConfig::OpenAiCompatible {
                base_url,
                api_key: String::new(),
            },
            model: "m".into(),
            effort: None,
            settings: NativeSettings::default(),
        }
    }

    async fn read_request(socket: &mut tokio::net::TcpStream) {
        let mut request = Vec::new();
        loop {
            let mut buffer = [0; 4096];
            let read = socket.read(&mut buffer).await.unwrap();
            request.extend_from_slice(&buffer[..read]);
            let text = String::from_utf8_lossy(&request);
            let Some((head, body)) = text.split_once("\r\n\r\n") else {
                continue;
            };
            let length = head.to_lowercase();
            let length = length.split("content-length:").nth(1);
            let length = length.and_then(|rest| rest.lines().next()?.trim().parse().ok());
            if body.len() >= length.unwrap_or(0) {
                return;
            }
        }
    }

    pub(crate) fn text(text: &str) -> Value {
        json!({ "content": text })
    }

    fn thought(text: &str) -> Value {
        json!({ "reasoning_content": text })
    }

    fn call(name: &str) -> Value {
        call_with(name, json!({}))
    }

    pub(crate) fn call_with(name: &str, args: Value) -> Value {
        let function = json!({ "name": name, "arguments": args.to_string() });
        json!({ "tool_calls": [{ "index": 0, "id": "c", "function": function }] })
    }

    #[tokio::test]
    async fn a_native_turn_is_told_as_it_reads_back() {
        let t = test_context();
        open_thread(&t);
        let native = model(vec![
            // Broken off with an error: tried again.
            (200, vec![thought("Hm"), text("Le"), call("no_such_tool")]),
            (500, vec![]),
            (
                200,
                vec![
                    thought("So "),
                    thought("then 🎉"),
                    text("Done"),
                    text(" 🎉"),
                    text("!"),
                ],
            ),
        ])
        .await;
        let mut window = Follower::new(&t, window()).await;
        let mut phone = Follower::new(&t, phone()).await;
        let mine = ["mine".to_string()];
        let sent = native.send(&t.ctx, THREAD, "Hi".into(), vec![], &mine);
        sent.await.unwrap();

        window.agrees(&t, self::window()).await;
        phone.agrees(&t, self::phone()).await;
        assert_eq!(
            window.lines()[..3],
            ["user: Hi", "thinking: Hm", "reply: Le"]
        );
        assert!(window.lines()[3].starts_with("tool: Error:"));
        assert_eq!(
            window.lines()[4..],
            ["thinking: So then 🎉", "reply: Done 🎉!"]
        );
        assert_eq!(window.items.values().next().unwrap()["clientId"], "mine");
        assert_eq!(window.info["lastTurn"]["outcome"], "done");
        assert!(window.info["runningSince"].is_null());
        // All of it came as events.
        assert_eq!(window.states, 1);

        // Answered again from scratch.
        let native = model(vec![(200, vec![text("Again")])]).await;
        native.retry(&t.ctx, THREAD).await.unwrap();
        window.agrees(&t, self::window()).await;
        assert_eq!(window.lines(), ["user: Hi", "reply: Again"]);
        assert_eq!(window.states, 2);
    }

    #[tokio::test]
    async fn a_turn_that_fails_says_why_until_the_next() {
        let t = test_context();
        open_thread(&t);
        let mut window = Follower::new(&t, window()).await;
        let native = model(vec![(401, vec![])]).await;
        let sent = native.send(&t.ctx, THREAD, "Hi".into(), vec![], &[]);
        let error = sent.await.unwrap_err();
        window.agrees(&t, self::window()).await;
        assert_eq!(window.errors(), [error]);
        assert_eq!(window.info["lastTurn"]["outcome"], "failed");

        turn_started(&t.ctx.state, THREAD, false);
        window.agrees(&t, self::window()).await;
        assert!(window.info["errors"].is_null());
    }

    /// The same error again is another one, and nothing is lost of what goes
    /// wrong at once.
    #[tokio::test]
    async fn every_error_is_told() {
        let t = test_context();
        open_thread(&t);
        let state = &t.ctx.state;
        let mut window = Follower::new(&t, window()).await;
        let id = |window: &Follower, nth: usize| window.info["errors"][nth]["id"].as_i64();

        failed(state, THREAD, "Can't start".into());
        window.agrees(&t, self::window()).await;
        let first = id(&window, 0);
        failed(state, THREAD, "Can't start".into());
        window.agrees(&t, self::window()).await;
        assert_eq!(window.errors(), ["Can't start"]);
        assert!(id(&window, 0) > first);

        // Also after the thread is cleared.
        let last = id(&window, 0);
        forget(state, THREAD);
        failed(state, THREAD, "Can't start".into());
        while window.states < 2 {
            window.hear().await;
        }
        window.agrees(&t, self::window()).await;
        assert!(id(&window, 0) > last);

        // A notice is there for the turn that comes next, or runs.
        notice(state, THREAD, "Failed to set model".into());
        window.agrees(&t, self::window()).await;
        assert_eq!(window.errors(), ["Can't start", "Failed to set model"]);
        turn_started(state, THREAD, false);
        window.agrees(&t, self::window()).await;
        assert_eq!(window.errors(), ["Failed to set model"]);
        notice(state, THREAD, "Bad line".into());
        let error = Some("Cut off".into());
        turn_ended(state, THREAD, TurnOutcome::Failed, error);
        window.agrees(&t, self::window()).await;
        let all = ["Failed to set model", "Bad line", "Cut off"];
        assert_eq!(window.errors(), all);
        turn_started(state, THREAD, false);
        window.agrees(&t, self::window()).await;
        assert!(window.errors().is_empty());
    }

    /// One that starts and ends before a client hears of it isn't missed.
    #[tokio::test]
    async fn every_turn_that_ends_is_another() {
        let t = test_context();
        open_thread(&t);
        let state = &t.ctx.state;
        let mut window = Follower::new(&t, window()).await;
        let mut ids = Vec::new();
        for _ in 0..3 {
            turn_started(state, THREAD, false);
            turn_ended(state, THREAD, TurnOutcome::Done, None);
            window.agrees(&t, self::window()).await;
            ids.push(window.info["lastTurn"]["id"].as_i64().unwrap());
        }
        assert!(ids.is_sorted_by(|a, b| a < b), "{ids:?}");
    }

    #[tokio::test]
    async fn one_who_joins_halfway_gets_the_same() {
        let t = test_context();
        open_thread(&t);
        let state = &t.ctx.state;
        let mut first = Follower::new(&t, window()).await;
        let mut writing = super::super::start_writing(state, THREAD, "assistant");
        let mut late = None;
        for word in 0..200 {
            writing.push(state, THREAD, &format!("word{word} "));
            if word == 100 {
                late = Some(Follower::new(&t, window()).await);
            }
        }
        let mut late = late.unwrap();
        first.agrees(&t, window()).await;
        late.agrees(&t, window()).await;
        assert_eq!(first.items, late.items);
        writing.end(state, THREAD);
        first.agrees(&t, window()).await;
    }

    /// A message is told while one of its calls says more: what goes out last
    /// is how it is.
    #[tokio::test]
    async fn what_is_told_last_is_the_newest() {
        let t = test_context();
        open_thread(&t);
        let state = &t.ctx.state;
        let call = |n: usize| ToolCall {
            id: Some(n.to_string()),
            function: ToolCallFunction {
                name: "run_command".into(),
                arguments: json!({}),
            },
            ..Default::default()
        };
        let calls = 100;
        let message = ChatMessage {
            role: "assistant".into(),
            content: String::new(),
            tool_calls: Some((0..calls).map(call).collect()),
            attachments: Vec::new(),
        };
        let row = super::super::push_message(state, THREAD, message).unwrap();
        let last = db::call_item(row, calls - 1);
        let mut window = Follower::new(&t, window()).await;
        for round in 0..30 {
            std::thread::scope(|scope| {
                scope.spawn(|| message_saved(state, THREAD, row));
                scope.spawn(|| {
                    for n in 0..20 {
                        output(state, THREAD, last, format!("{round}.{n}"));
                    }
                });
            });
            window.agrees(&t, self::window()).await;
        }
        assert_eq!(window.states, 1);
    }

    /// However much there is of everything, a thread can be opened on a phone.
    #[tokio::test]
    async fn a_thread_fits_in_a_message() {
        let t = test_context();
        open_thread(&t);
        let state = &t.ctx.state;
        let long = "no\u{0}\n".repeat(crate::remote::MAX_MESSAGE_BYTES / 4);
        let plan = |id: &str, plan: Value| {
            let row = json!({ "planId": id, "plan": plan }).to_string();
            super::super::save_row(state, THREAD, "plan", row);
        };
        let todo = json!([{ "content": long, "status": "pending", "priority": "high" }]);
        plan("todo", json!({ "kind": "items", "items": todo }));
        plan("text", json!({ "kind": "text", "text": long }));
        // Enough of them that the plans aren't among the items.
        for _ in 0..3 {
            super::super::save_row(state, THREAD, "status", long.clone());
        }
        system_prompt(state, THREAD, Some(long.clone()));
        failed(state, THREAD, long.clone());
        notice(state, THREAD, format!("{long}."));

        let params = ThreadParams {
            thread_id: THREAD.into(),
        };
        let open = |caller: Caller| {
            let (ctx, params) = (&t.ctx, &params);
            async move { ThreadTopic::state(ctx, &caller, params).await.unwrap() }
        };
        let told = open(phone()).await;
        let cut = [&told.items[..], &told.plans].concat();
        assert_eq!((told.items.len(), told.plans.len()), (2, 2));
        assert!(told.info.is_cut && cut.iter().all(|item| item.is_cut));
        let event = FromHost::<ThreadSnapshot, ThreadEvent>::Event {
            id: "thread".into(),
            state: Some(told),
            events: None,
            error: None,
        };
        let message = serde_json::to_string(&event).unwrap();
        assert!(message.len() < crate::remote::MAX_MESSAGE_BYTES);

        // A window has no such limit.
        let told = open(window()).await;
        assert_eq!(told.info.system_prompt, Some(long));
        assert!(told
            .items
            .iter()
            .chain(&told.plans)
            .all(|item| !item.is_cut));
    }

    /// However much happens before a phone can take it, and however much a
    /// running call says, no message to it is too long.
    #[tokio::test]
    async fn what_a_phone_hears_as_it_happens_fits_in_its_messages() {
        let t = test_context();
        open_thread(&t);
        let state = &t.ctx.state;
        let calls = vec![ToolCall {
            id: Some("c".into()),
            function: ToolCallFunction {
                name: "run_shell_command".into(),
                ..Default::default()
            },
            ..Default::default()
        }];
        let message = ChatMessage {
            role: "assistant".into(),
            content: String::new(),
            tool_calls: Some(calls),
            attachments: Vec::new(),
        };
        super::super::push_message(state, THREAD, message);

        let follow = |caller: Caller| {
            let (send, messages) = unbounded_channel();
            let connection = Connection::new(&t.ctx, caller, move |message| {
                let _ = send.send(message);
            });
            connection.subscribe(Subscribe {
                id: "thread".into(),
                topic: "thread".into(),
                params: json!({ "threadId": THREAD }),
            });
            (connection, messages)
        };
        let (phone_line, mut phone_heard) = follow(phone());
        let (_window_line, mut window_heard) = follow(window());
        let read = |message: &str| serde_json::from_str::<Value>(message).unwrap();
        let state_of = read(&phone_heard.recv().await.unwrap());
        let call = state_of["state"]["items"][0]["id"].clone();
        window_heard.recv().await.unwrap();

        // All of it before either can be sent any: more rows than go in one
        // message, and output that alone is longer than one, which JSON makes
        // longer still.
        let limit = crate::remote::MAX_MESSAGE_BYTES;
        let rows: Vec<String> = (0..8)
            .map(|n| format!("{n}{}", "x".repeat(limit / 3)))
            .collect();
        for row in &rows {
            super::super::save_row(state, THREAD, "status", row.clone());
        }
        let said = "\u{1}".repeat(limit * 2);
        let call_id: ItemId = serde_json::from_value(call.clone()).unwrap();
        output(state, THREAD, call_id, said.clone());

        let (mut taken, mut events) = (1, Vec::new());
        while events.last().is_none_or(|e: &Value| e["type"] != "output") {
            let message = phone_heard.recv().await.unwrap();
            assert!(message.len() < limit, "{} bytes", message.len());
            events.extend(read(&message)["events"].as_array().unwrap().clone());
            taken += 1;
            phone_line.ack(taken);
        }
        // All of it, in order, over several messages.
        assert!(taken > 3, "{taken} messages");
        let told: Vec<_> = events
            .iter()
            .filter_map(|e| e["item"]["text"].as_str())
            .collect();
        assert_eq!(told, rows);
        let last = events.last().unwrap();
        assert_eq!(last["itemId"], call);
        assert_eq!(last["output"], "\u{1}".repeat(MAX_TEXT));

        // A window has no such limit.
        let all = read(&window_heard.recv().await.unwrap());
        let events = all["events"].as_array().unwrap();
        assert_eq!(events.len(), rows.len() + 1);
        assert_eq!(events.last().unwrap()["output"], said);
    }

    /// What's written while a turn runs waits for the next: how long this one
    /// took, and what it used, aren't on it.
    #[tokio::test]
    async fn a_turns_figures_are_on_the_message_that_opened_it() {
        let t = test_context();
        open_thread(&t);
        let state = &t.ctx.state;
        let write = |text: &str| {
            let message = ChatMessage {
                role: "user".into(),
                content: text.into(),
                tool_calls: None,
                attachments: Vec::new(),
            };
            super::super::push_message(state, THREAD, message).unwrap()
        };
        write("first");
        let own = super::super::save_row(state, THREAD, "turn_start", String::new()).unwrap();
        turn_started(state, THREAD, true);
        write("meanwhile");
        assert_eq!(opener(state, THREAD), Some(own));
        turn_ended(state, THREAD, TurnOutcome::Done, None);
        let seconds = |state: &AppState| -> Vec<_> {
            let messages = db::load_messages(&state.db, THREAD);
            let seconds = messages.iter().map(|m| m.duration_seconds.is_some());
            seconds.collect()
        };
        assert_eq!(seconds(state), [false, true, false]);
        turn_started(state, THREAD, false);
        turn_ended(state, THREAD, TurnOutcome::Done, None);
        assert_eq!(seconds(state), [false, true, true]);
    }

    #[tokio::test]
    async fn an_attempt_that_came_to_nothing_is_gone() {
        let t = test_context();
        open_thread(&t);
        let state = &t.ctx.state;
        let mut window = Follower::new(&t, window()).await;
        let mut first = super::super::start_writing(state, THREAD, "assistant");
        first.push(state, THREAD, "Half a rep");
        window.agrees(&t, self::window()).await;
        first.discard(state, THREAD);
        window.agrees(&t, self::window()).await;
        assert!(window.lines().is_empty());
        let mut second = super::super::start_writing(state, THREAD, "assistant");
        second.push(state, THREAD, "All of it");
        window.agrees(&t, self::window()).await;
        assert_eq!(window.lines(), ["reply: All of it"]);
        assert_eq!(window.states, 1);
    }

    #[tokio::test]
    async fn a_phone_gets_the_start_of_what_is_too_long() {
        let t = test_context();
        open_thread(&t);
        let state = &t.ctx.state;
        let mut window = Follower::new(&t, window()).await;
        let mut phone = Follower::new(&t, phone()).await;
        let mut writing = super::super::start_writing(state, THREAD, "assistant");
        let line = "🎉 and so on, and so forth.\n";
        for _ in 0..2 * MAX_TEXT / line.len() {
            writing.push(state, THREAD, line);
        }
        let all = writing.end(state, THREAD);
        let prompt = "Write no\u{0}thing.\n".repeat(MAX_TEXT / 4);
        system_prompt(state, THREAD, Some(prompt.clone()));
        failed(state, THREAD, prompt.clone());
        window.agrees(&t, self::window()).await;
        phone.agrees(&t, self::phone()).await;
        assert_eq!(window.info["systemPrompt"], prompt);
        assert!(window.info["isCut"].is_null());
        assert_eq!(phone.info["isCut"], true);
        for text in [
            &phone.info["systemPrompt"],
            &phone.info["errors"][0]["message"],
        ] {
            assert!(prompt.starts_with(text.as_str().unwrap()) && text != "");
        }
        let reply = window.items.values().next().unwrap();
        assert_eq!(reply["text"], all);
        let cut = phone.items.values().next().unwrap();
        assert_eq!(cut["isCut"], true);
        assert!(all.starts_with(cut["text"].as_str().unwrap()));
    }
}
