//! Who follows which topic, and telling them what happens.

use super::{Answer, Caller};
use crate::app_context::AppContext;
use ai_leash_protocol::host::Topic;
use std::any::Any;
use std::collections::HashMap;
use std::future::Future;
use std::sync::{Arc, Mutex, Weak};
use tokio::sync::Notify;

/// Serves a topic: how it is. What happens to it is told with `Topics::tell`.
///
/// **Save first, then tell.** Someone who starts following is put on the list
/// before `state` is read, so a change is in the one, the other or both, and
/// both does no harm.
pub trait Follow: Topic {
    /// Which stream of the topic the params ask for (a thread's id, say). What's
    /// told goes to those who follow one. Most topics have only one.
    fn stream(_params: &Self::Params) -> String {
        String::new()
    }

    fn state(
        ctx: &AppContext,
        caller: &Caller,
        params: &Self::Params,
    ) -> impl Future<Output = Answer<Self::State>> + Send;
}

/// A `Subscription` of some topic's.
type Follower = Weak<dyn Any + Send + Sync>;

/// Those who follow something, by topic and stream.
#[derive(Default)]
pub struct Topics(Mutex<HashMap<(&'static str, String), Vec<Follower>>>);

impl Topics {
    /// On the list until the last clone of what it returns is dropped.
    pub(super) fn follow<T: Follow>(&self, stream: String) -> Arc<Subscription<T>> {
        let subscription = Arc::new(Subscription::default());
        let any: Arc<dyn Any + Send + Sync> = subscription.clone();
        let mut all = self.0.lock().unwrap();
        let followers = all.entry((T::NAME, stream)).or_default();
        followers.push(Arc::downgrade(&any));
        subscription
    }

    fn followers<T: Follow>(&self, stream: &str) -> Vec<Arc<Subscription<T>>> {
        let mut all = self.0.lock().unwrap();
        let key = (T::NAME, stream.to_string());
        let Some(followers) = all.get_mut(&key) else {
            return Vec::new();
        };
        followers.retain(|follower| follower.strong_count() > 0);
        let here = followers.iter().filter_map(Weak::upgrade);
        let here = here.filter_map(|any| any.downcast().ok()).collect();
        if followers.is_empty() {
            all.remove(&key);
        }
        here
    }

    pub fn is_followed<T: Follow>(&self, stream: &str) -> bool {
        !self.followers::<T>(stream).is_empty()
    }

    /// Tells everyone who follows that stream. It only waits its turn here, so
    /// this can be called from anywhere.
    pub fn tell<T: Follow>(&self, stream: &str, event: T::Event) {
        for follower in self.followers::<T>(stream) {
            follower.push(event.clone());
        }
    }
}

/// What one follower has yet to hear.
pub(super) struct Subscription<T: Topic> {
    waiting: Mutex<Vec<T::Event>>,
    woken: Notify,
}

impl<T: Topic> Default for Subscription<T> {
    fn default() -> Self {
        Self {
            waiting: Mutex::default(),
            woken: Notify::new(),
        }
    }
}

impl<T: Topic> Subscription<T> {
    fn push(&self, event: T::Event) {
        self.waiting.lock().unwrap().push(event);
        self.woken.notify_one();
    }

    /// What happened since, in order, once something has.
    pub(super) async fn next(&self) -> Vec<T::Event> {
        loop {
            let events = std::mem::take(&mut *self.waiting.lock().unwrap());
            if !events.is_empty() {
                return events;
            }
            self.woken.notified().await;
        }
    }
}
