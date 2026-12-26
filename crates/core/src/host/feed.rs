//! What one follower has yet to hear of a topic.

use super::connection::Waiting;
use super::paging::lots;
use super::{Caller, Follow};
use ai_leash_protocol::envelope::FromHost;
use std::sync::{Arc, Mutex};
use tokio::sync::Notify;

/// How many events a follower may be behind before it starts over, like a
/// phone (`remote/hub.rs`).
const BACKLOG: usize = 256;

/// What becomes of an event when another is already waiting to go out.
/// `Follow::join` says.
#[derive(Debug, PartialEq)]
pub enum Join<E> {
    /// The waiting one says both now: text got longer, or was replaced.
    Joined,
    /// The two are about different things.
    Unrelated(E),
    /// They're about the same thing, and it has to come after the other.
    After(E),
}

/// One follower's own queue, so that one that's slow, or a topic with much to
/// tell, holds up no other.
pub(super) struct Feed<T: Follow> {
    /// The follower's id for it.
    id: String,
    /// The connection's.
    caller: Arc<Mutex<Caller>>,
    queue: Mutex<Queue<T>>,
    /// Told whenever there's something to take.
    line: Arc<Waiting>,
    /// The state has to be read again.
    is_wanted: Notify,
}

struct Queue<T: Follow> {
    phase: Phase,
    state: Option<T::State>,
    /// What happened since that state.
    events: Vec<T::Event>,
}

#[derive(Clone, Copy, PartialEq)]
enum Phase {
    /// The state is being read. What happens meanwhile is kept, however much:
    /// it's over soon, and starting over again would take as long.
    Loading,
    /// The state that's being read is over already: it's read once more.
    LoadingOld,
    Live,
    /// Too much happened for the follower to take: what it had yet to hear is
    /// gone. The state is read again once it can take that.
    Behind,
}

impl<T: Follow> Feed<T> {
    pub(super) fn new(id: String, caller: Arc<Mutex<Caller>>, line: Arc<Waiting>) -> Self {
        Self {
            id,
            caller,
            queue: Mutex::new(Queue {
                phase: Phase::Loading,
                state: None,
                events: Vec::new(),
            }),
            line,
            is_wanted: Notify::new(),
        }
    }

    pub(super) fn push(&self, event: T::Event) {
        let mut queue = self.queue.lock().unwrap();
        if matches!(queue.phase, Phase::Behind | Phase::LoadingOld) {
            return;
        }
        let Some(event) = T::told_to(&self.caller.lock().unwrap(), event) else {
            return;
        };
        add::<T>(&mut queue.events, event);
        if queue.phase == Phase::Loading {
            return;
        }
        if queue.events.len() > BACKLOG {
            queue.fall_behind();
        }
        drop(queue);
        self.line.add(&self.id);
    }

    /// The state as it was just read. `push` added what may not be in it.
    pub(super) fn start(&self, state: T::State) {
        let mut queue = self.queue.lock().unwrap();
        if queue.phase == Phase::LoadingOld {
            queue.phase = Phase::Loading;
            self.is_wanted.notify_one();
            return;
        }
        queue.phase = Phase::Live;
        queue.state = Some(state);
        drop(queue);
        self.line.add(&self.id);
    }

    /// Until the state has to be read again.
    pub(super) async fn wanted(&self) {
        self.is_wanted.notified().await;
    }
}

impl<T: Follow> Queue<T> {
    fn fall_behind(&mut self) {
        self.phase = Phase::Behind;
        self.state = None;
        self.events = Vec::new();
    }
}

fn add<T: Follow>(waiting: &mut Vec<T::Event>, mut event: T::Event) {
    for earlier in waiting.iter_mut().rev() {
        event = match T::join(earlier, event) {
            Join::Joined => return,
            Join::Unrelated(event) => event,
            Join::After(last) => {
                event = last;
                break;
            }
        };
    }
    waiting.push(event);
}

/// A `Feed` of whatever topic.
pub(super) trait Take: Send + Sync {
    /// Everything there is to say now, as messages.
    fn take(&self) -> Vec<String>;

    /// Nothing told so far counts any more.
    fn start_over(&self);
}

impl<T: Follow> Take for Feed<T> {
    fn take(&self) -> Vec<String> {
        let mut queue = self.queue.lock().unwrap();
        match queue.phase {
            Phase::Loading | Phase::LoadingOld => return Vec::new(),
            Phase::Behind => {
                queue.phase = Phase::Loading;
                self.is_wanted.notify_one();
                return Vec::new();
            }
            Phase::Live => {}
        }
        let state = queue.state.take();
        let events = std::mem::take(&mut queue.events);
        drop(queue);
        // A phone's messages can only be so long.
        let most = self.caller.lock().unwrap().max_bytes();
        let of = |state, events| FromHost::<T::State, T::Event>::Event {
            id: self.id.clone(),
            state,
            events,
            error: None,
        };
        let first = state.map(|state| of(Some(state), None));
        let then = lots(most, events).into_iter();
        let then = then.map(|events| of(None, Some(events)));
        let messages = first.into_iter().chain(then);
        messages.filter_map(|m| super::json(&m)).collect()
    }

    fn start_over(&self) {
        let mut queue = self.queue.lock().unwrap();
        if matches!(queue.phase, Phase::Loading | Phase::LoadingOld) {
            queue.phase = Phase::LoadingOld;
            queue.events = Vec::new();
            return;
        }
        queue.fall_behind();
        drop(queue);
        self.line.add(&self.id);
    }
}
