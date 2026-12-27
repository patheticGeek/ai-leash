//! One caller's line to the host: what it follows, how fast that goes out,
//! and the answers to what it asks.
//!
//! What happens waits in a queue per topic followed (`feed.rs`), where it's
//! joined with what already waits, and goes out together: at once after a
//! quiet spell, then every `TICK` at most. While the caller hasn't said that
//! it took what was sent (`ack`), nothing more goes, so the queues are all it
//! can cost the host to follow something it can't keep up with.

use super::feed::{Feed, Take};
use super::{answer, json, not_allowed, panicked, read, Caller, Follow};
use crate::app_context::AppContext;
use ai_leash_protocol::envelope::{ErrorCode, FromHost, HostError, Request, Subscribe};
use ai_leash_protocol::host::{Access, Topic};
use ai_leash_protocol::registry::*;
use futures::FutureExt;
use serde_json::Value;
use std::collections::{HashMap, VecDeque};
use std::panic::AssertUnwindSafe;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::sync::Notify;
use tokio::task::AbortHandle;

/// Half a frame at 60 Hz. Joining what comes within it took a burst of text
/// from 640 ms to 32 (`docs/plans/unified-host-api.md`, the streaming spike),
/// and nobody can see that it waited.
const TICK: Duration = Duration::from_millis(8);

/// How many times the host sends before the caller has to have taken the
/// first of them: a frame's worth, as a caller acks about once per frame.
const UNTAKEN: usize = 2;

/// Dropping it ends everything the caller follows, and nothing more is sent.
pub struct Connection {
    ctx: AppContext,
    /// `set_access` changes it.
    caller: Arc<Mutex<Caller>>,
    line: Arc<Line>,
    _pump: Task,
}

/// Runs until it's dropped.
struct Task(AbortHandle);

impl Drop for Task {
    fn drop(&mut self) {
        self.0.abort();
    }
}

struct Line {
    waiting: Arc<Waiting>,
    out: Mutex<Out>,
    /// The caller took something.
    has_taken: Notify,
}

/// The topics with something to say, the one that waits longest first.
#[derive(Default)]
pub(super) struct Waiting {
    ids: Mutex<Vec<String>>,
    woken: Notify,
}

impl Waiting {
    pub(super) fn add(&self, id: &str) {
        let mut ids = self.ids.lock().unwrap();
        if !ids.iter().any(|waiting| waiting == id) {
            ids.push(id.to_string());
        }
        drop(ids);
        self.woken.notify_one();
    }
}

struct Out {
    /// `None` once the caller is gone.
    send: Option<Box<dyn Fn(String) + Send + Sync>>,
    /// By the caller's id for each.
    following: HashMap<String, Following>,
    /// How many messages went out, ever.
    sent: u64,
    /// `sent` as it was at the end of the last turn.
    turned: u64,
    /// The same, for each turn that isn't taken yet.
    untaken: VecDeque<u64>,
}

struct Following {
    needs: Access,
    feed: Arc<dyn Take>,
    /// Reads the state.
    _load: Task,
}

impl Out {
    fn send(&mut self, message: String) {
        if let Some(send) = &self.send {
            send(message);
            self.sent += 1;
        }
    }

    /// Everything that waits, topic by topic. `end_turn` has to follow.
    fn flush(&mut self, waiting: &Waiting) {
        let ids = std::mem::take(&mut *waiting.ids.lock().unwrap());
        for id in ids {
            let feed = self.following.get(&id).map(|f| f.feed.clone());
            for message in feed.into_iter().flat_map(|feed| feed.take()) {
                self.send(message);
            }
        }
    }

    /// The caller has to take what was sent since the last one, if anything.
    fn end_turn(&mut self) {
        if self.sent > self.turned {
            self.turned = self.sent;
            self.untaken.push_back(self.sent);
        }
    }

    /// It ended, and why.
    fn end(&mut self, id: String, error: HostError) {
        self.following.remove(&id);
        if let Some(ended) = json(&FromHost::ended(id, error)) {
            self.send(ended);
        }
    }
}

macro_rules! route_topics {
    ($($topic:ident)*) => {
        fn route(connection: &Connection, id: &str, topic: &str, params: Value) -> Result<(), HostError> {
            let unknown = || HostError::new(
                ErrorCode::UnknownTopic,
                format!("AI Leash on the computer doesn't have that ({topic}). Update it there."),
            );
            match topic {
                $(<$topic as Topic>::NAME => {
                    connection.caller().check($topic::ACCESS, unknown())?;
                    connection.follow::<$topic>(id.to_string(), read(params)?);
                    Ok(())
                })*
                _ => Err(unknown()),
            }
        }
    };
}
ai_leash_protocol::for_each_topic!(route_topics);

impl Connection {
    /// `send` carries a message (JSON) to the caller: in order, and without
    /// waiting for it. Whoever has that end has to `ack`.
    pub fn new(
        ctx: &AppContext,
        caller: Caller,
        send: impl Fn(String) + Send + Sync + 'static,
    ) -> Self {
        let line = Arc::new(Line {
            waiting: Arc::default(),
            out: Mutex::new(Out {
                send: Some(Box::new(send)),
                following: HashMap::new(),
                sent: 0,
                turned: 0,
                untaken: VecDeque::new(),
            }),
            has_taken: Notify::new(),
        });
        let pump = ctx.spawn(pump(line.clone()));
        Self {
            ctx: ctx.clone(),
            caller: Arc::new(Mutex::new(caller)),
            line,
            _pump: Task(pump.abort_handle()),
        }
    }

    fn caller(&self) -> Caller {
        self.caller.lock().unwrap().clone()
    }

    pub fn access(&self) -> Access {
        self.caller().access()
    }

    /// The user lets this phone do more, or less, from now on. What it follows
    /// and no longer may ends. The rest starts over, as what's in it can depend
    /// on this too.
    pub fn set_access(&self, to: Access) {
        match &mut *self.caller.lock().unwrap() {
            Caller::Phone { access, .. } => *access = to,
            Caller::Window => return,
        }
        let mut out = self.line.out.lock().unwrap();
        let mut ended = Vec::new();
        for (id, following) in &out.following {
            if following.needs > to {
                ended.push(id.clone());
            } else {
                following.feed.start_over();
            }
        }
        for id in ended {
            out.end(id, not_allowed());
        }
    }

    /// Does what it asks, however long that takes. The answer comes after
    /// everything the caller follows that was told before it.
    pub fn request(&self, request: Request) {
        let (ctx, caller, line) = (self.ctx.clone(), self.caller(), self.line.clone());
        self.ctx.spawn(async move {
            let id = request.id.clone();
            let answer = answer(&ctx, &caller, request).await;
            let mut out = line.out.lock().unwrap();
            out.flush(&line.waiting);
            if let Some(response) = json(&FromHost::response(id, answer)) {
                out.send(response);
            }
            out.end_turn();
        });
    }

    /// Follows a topic: its state comes as an event, or why there's none.
    pub fn subscribe(&self, subscribe: Subscribe) {
        let Subscribe { id, topic, params } = subscribe;
        if let Err(error) = route(self, &id, &topic, params) {
            self.line.out.lock().unwrap().end(id, error);
        }
    }

    pub fn unsubscribe(&self, id: &str) {
        self.line.out.lock().unwrap().following.remove(id);
    }

    /// The caller has taken this many messages, of all there ever were.
    pub fn ack(&self, taken: u64) {
        let mut out = self.line.out.lock().unwrap();
        while out.untaken.front().is_some_and(|sent| *sent <= taken) {
            out.untaken.pop_front();
        }
        drop(out);
        self.line.has_taken.notify_one();
    }

    fn follow<T: Follow>(&self, id: String, params: T::Params) {
        let waiting = self.line.waiting.clone();
        let feed = Arc::new(Feed::<T>::new(id.clone(), self.caller.clone(), waiting));
        // Before the state is read (`Follow`).
        let topics = &self.ctx.state.topics;
        topics.follow::<T>(T::stream(&params), &feed);
        let load = load::<T>(self.ctx.clone(), self.caller.clone(), params, feed.clone());
        let (line, ended) = (self.line.clone(), id.clone());
        // The lock is held until it's on the list: it may end right away.
        let mut out = self.line.out.lock().unwrap();
        let task = self.ctx.spawn(async move {
            let load = AssertUnwindSafe(load).catch_unwind();
            let error = load.await.unwrap_or_else(|_| panicked());
            line.out.lock().unwrap().end(ended, error);
        });
        let _load = Task(task.abort_handle());
        let needs = T::ACCESS;
        out.following.insert(id, Following { needs, feed, _load });
    }
}

impl Drop for Connection {
    fn drop(&mut self) {
        let mut out = self.line.out.lock().unwrap();
        out.send = None;
        out.following.clear();
    }
}

/// Reads the state whenever the feed wants it. Only returns why it can't.
async fn load<T: Follow>(
    ctx: AppContext,
    caller: Arc<Mutex<Caller>>,
    params: T::Params,
    feed: Arc<Feed<T>>,
) -> HostError {
    let mut _held = None;
    loop {
        // The new one is there before the old one goes.
        _held = match T::hold(&ctx, &params).await {
            Ok(held) => held,
            Err(error) => return error,
        };
        let caller = caller.lock().unwrap().clone();
        match T::state(&ctx, &caller, &params).await {
            Ok(state) => feed.start(state),
            Err(error) => return error,
        }
        feed.wanted().await;
    }
}

async fn pump(line: Arc<Line>) {
    loop {
        while line.waiting.ids.lock().unwrap().is_empty() {
            line.waiting.woken.notified().await;
        }
        while line.out.lock().unwrap().untaken.len() >= UNTAKEN {
            line.has_taken.notified().await;
        }
        {
            let mut out = line.out.lock().unwrap();
            out.flush(&line.waiting);
            out.end_turn();
        }
        tokio::time::sleep(TICK).await;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::app_context::tests::{test_context, TestContext};
    use crate::host::{Answer, Join, Page};
    use ai_leash_protocol::host::Access;
    use serde::{Deserialize, Serialize};
    use serde_json::json;
    use std::sync::LazyLock;
    use tokio::sync::mpsc::{unbounded_channel, UnboundedReceiver};
    use tokio::time::Instant;

    /// A made-up topic: two notes, which get text at the end or are replaced.
    struct Notes;

    #[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
    enum NotesEvent {
        Text(usize, String),
        Whole(usize, String),
    }

    /// The notes by stream, as saved. Each test has its own.
    static SAVED: LazyLock<Mutex<HashMap<String, [String; 2]>>> = LazyLock::new(Mutex::default);

    impl Topic for Notes {
        const NAME: &'static str = "notes";
        const ACCESS: Access = Access::Read;
        const DOC: &'static str = "";
        type Params = String;
        type State = [String; 2];
        type Event = NotesEvent;
    }

    impl Follow for Notes {
        fn stream(params: &String) -> String {
            params.clone()
        }

        async fn state(_: &AppContext, _: &Caller, params: &String) -> Answer<[String; 2]> {
            match params.as_str() {
                "bug" => panic!("a bug"),
                "gone" => Err(HostError::not_found("Gone.")),
                _ => Ok(SAVED
                    .lock()
                    .unwrap()
                    .entry(params.clone())
                    .or_default()
                    .clone()),
            }
        }

        fn join(waiting: &mut NotesEvent, next: NotesEvent) -> Join<NotesEvent> {
            use NotesEvent::{Text, Whole};
            let (Text(at, _) | Whole(at, _), Text(new, _) | Whole(new, _)) = (&*waiting, &next);
            if at != new {
                return Join::Unrelated(next);
            }
            match (waiting, next) {
                (Text(_, all), Text(_, more)) => all.push_str(&more),
                (waiting, whole @ Whole(..)) => *waiting = whole,
                (_, text) => return Join::After(text),
            }
            Join::Joined
        }
    }

    type Heard = FromHost<[String; 2], NotesEvent>;

    struct Client {
        t: TestContext,
        connection: Connection,
        messages: UnboundedReceiver<String>,
        stream: String,
        taken: u64,
        start: Instant,
    }

    fn client() -> Client {
        let t = test_context();
        let (send, messages) = unbounded_channel();
        let connection = Connection::new(&t.ctx, Caller::Window, move |message| {
            let _ = send.send(message);
        });
        Client {
            t,
            connection,
            messages,
            stream: uuid::Uuid::new_v4().to_string(),
            taken: 0,
            start: Instant::now(),
        }
    }

    impl Client {
        /// Follows the notes and takes the state.
        async fn follow(&mut self) {
            let stream = self.stream.clone();
            self.connection.follow::<Notes>("notes".into(), stream);
            self.state().await;
            // The pump rests after it.
            tokio::time::sleep(TICK).await;
            self.start = Instant::now();
        }

        /// Saves, then tells.
        fn write(&self, event: NotesEvent) {
            let mut saved = SAVED.lock().unwrap();
            let notes = saved.entry(self.stream.clone()).or_default();
            match event.clone() {
                NotesEvent::Text(at, text) => notes[at].push_str(&text),
                NotesEvent::Whole(at, text) => notes[at] = text,
            }
            drop(saved);
            self.t.ctx.state.topics.tell::<Notes>(&self.stream, event);
        }

        fn text(&self, at: usize, text: &str) {
            self.write(NotesEvent::Text(at, text.into()));
        }

        /// The next message, without saying that it was taken.
        async fn hear(&mut self) -> Heard {
            let message = self.messages.recv().await.unwrap();
            self.taken += 1;
            serde_json::from_str(&message).unwrap()
        }

        fn ack(&self) {
            self.connection.ack(self.taken);
        }

        async fn events(&mut self) -> Vec<NotesEvent> {
            let Heard::Event { events, .. } = self.hear().await else {
                panic!("it isn't an event");
            };
            events.expect("events")
        }

        async fn state(&mut self) -> [String; 2] {
            let Heard::Event { state, .. } = self.hear().await else {
                panic!("it isn't an event");
            };
            self.ack();
            state.expect("a state")
        }

        /// Whether nothing comes for a long while.
        async fn is_quiet(&mut self) -> bool {
            let wait = Duration::from_secs(60);
            tokio::time::timeout(wait, self.messages.recv())
                .await
                .is_err()
        }
    }

    fn text(at: usize, text: &str) -> NotesEvent {
        NotesEvent::Text(at, text.into())
    }

    #[tokio::test(start_paused = true)]
    async fn the_first_goes_at_once_and_the_rest_together() {
        let mut c = client();
        c.follow().await;
        c.text(0, "a");
        assert_eq!(c.events().await, [text(0, "a")]);
        assert_eq!(c.start.elapsed(), Duration::ZERO);
        c.ack();
        for more in ["b", "c", "d"] {
            c.text(0, more);
            c.text(1, more);
        }
        assert_eq!(c.events().await, [text(0, "bcd"), text(1, "bcd")]);
        assert_eq!(c.start.elapsed(), TICK);
    }

    #[tokio::test(start_paused = true)]
    async fn what_waits_is_joined_in_order() {
        let mut c = client();
        c.follow().await;
        let whole = |text: &str| NotesEvent::Whole(0, text.into());
        c.text(0, "lost");
        c.write(whole("a"));
        c.text(1, "x");
        c.text(0, "b");
        c.text(0, "c");
        let heard = [whole("a"), text(1, "x"), text(0, "bc")];
        assert_eq!(c.events().await, heard);
    }

    #[tokio::test(start_paused = true)]
    async fn nothing_more_goes_until_its_taken() {
        let mut c = client();
        c.follow().await;
        for sent in ["a", "b"] {
            c.text(0, sent);
            assert_eq!(c.events().await, [text(0, sent)]);
        }
        c.text(0, "c");
        assert!(c.is_quiet().await);
        c.text(0, "d");
        c.ack();
        assert_eq!(c.events().await, [text(0, "cd")]);
    }

    #[tokio::test(start_paused = true)]
    async fn a_turn_with_nothing_to_say_needs_no_ack() {
        let mut c = client();
        c.follow().await;
        c.connection.line.waiting.add("notes");
        tokio::time::sleep(TICK * 2).await;
        for sent in ["a", "b"] {
            c.text(0, sent);
            assert_eq!(c.events().await, [text(0, sent)]);
        }
    }

    #[tokio::test(start_paused = true)]
    async fn one_far_behind_starts_over_and_no_other_does() {
        let mut c = client();
        c.follow().await;
        let other = uuid::Uuid::new_v4().to_string();
        c.connection.follow::<Notes>("other".into(), other.clone());
        c.state().await;
        tokio::time::sleep(TICK).await;
        c.connection.ack(0);
        for sent in ["a", "b"] {
            c.text(0, sent);
            c.events().await;
        }
        // These can't be joined.
        for _ in 0..200 {
            c.write(NotesEvent::Whole(0, String::new()));
            c.text(0, "last");
            c.text(1, ".");
            c.write(NotesEvent::Whole(1, String::new()));
        }
        c.t.ctx.state.topics.tell::<Notes>(&other, text(0, "hi"));
        c.ack();
        let Heard::Event { id, events, .. } = c.hear().await else {
            panic!("it isn't an event");
        };
        assert_eq!((id.as_str(), events), ("other", Some(vec![text(0, "hi")])));
        c.ack();
        assert_eq!(c.state().await, ["last", ""]);
        c.text(0, "!");
        assert_eq!(c.events().await, [text(0, "!")]);
    }

    #[tokio::test(start_paused = true)]
    async fn an_answer_comes_after_what_was_told_before_it() {
        let mut c = client();
        c.follow().await;
        for sent in ["a", "b", "c"] {
            c.text(0, sent);
            tokio::time::sleep(TICK).await;
        }
        c.connection.request(Request {
            id: "r1".into(),
            method: "projects.list".into(),
            params: json!({}),
        });
        // Nothing is taken, but an answer waits for nobody.
        for sent in ["a", "b", "c"] {
            assert_eq!(c.events().await, [text(0, sent)]);
        }
        let result = Some(json!({ "projects": [] }));
        let id = "r1".into();
        let answer = Heard::Response {
            id,
            result,
            error: None,
        };
        assert_eq!(c.hear().await, answer);
    }

    #[tokio::test(start_paused = true)]
    async fn a_topic_that_ends_says_why() {
        let mut c = client();
        for (stream, code) in [("gone", ErrorCode::NotFound), ("bug", ErrorCode::Internal)] {
            c.connection.follow::<Notes>("notes".into(), stream.into());
            let Heard::Event { error, .. } = c.hear().await else {
                panic!("it isn't an event");
            };
            assert_eq!(error.unwrap().code, code);
        }
        assert!(c.connection.line.out.lock().unwrap().following.is_empty());
    }

    #[tokio::test(start_paused = true)]
    async fn a_page_that_was_reloaded_hears_no_more() {
        let ctx = test_context().ctx;
        let page = Page::default();
        let connect = || {
            let connection = Connection::new(&ctx, Caller::Window, |_| {});
            connection.follow::<Notes>("notes".into(), "page".into());
            connection
        };
        // Once what was stopped has let go of it.
        let is_followed = async || {
            tokio::time::sleep(TICK).await;
            ctx.state.topics.is_followed::<Notes>("page")
        };
        page.with("first".into(), connect, |_| {});
        page.with("first".into(), || panic!("it has one"), |_| {});
        assert!(is_followed().await);
        page.with_loaded("second", |_| panic!("it isn't loaded"));
        let empty = || Connection::new(&ctx, Caller::Window, |_| {});
        page.with("second".into(), empty, |_| {});
        assert!(!is_followed().await);
        page.with_loaded("first", |_| panic!("it isn't loaded any more"));
    }
}
