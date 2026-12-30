//! Who follows which topic, and telling them what happens.

use super::feed::{Feed, Take};
use super::{Answer, Caller, Join};
use crate::app_context::AppContext;
use ai_leash_protocol::host::Topic;
use std::any::Any;
use std::collections::HashMap;
use std::future::Future;
use std::sync::{Arc, Mutex, Weak};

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

    /// What's kept for as long as somebody follows, such as a watcher. Asked for
    /// each time before the state is read, and the one before is let go after
    /// that.
    fn hold(
        _ctx: &AppContext,
        _params: &Self::Params,
    ) -> impl Future<Output = Answer<Held>> + Send {
        std::future::ready(Ok(None))
    }

    fn state(
        ctx: &AppContext,
        caller: &Caller,
        params: &Self::Params,
    ) -> impl Future<Output = Answer<Self::State>> + Send;

    /// `next` happened while `waiting` hasn't gone out yet: whether the two
    /// can go as one. Asked for each that waits, the latest first, until one
    /// isn't `Unrelated`. What a topic tells often needs this, or a follower
    /// that's slow is told everything, or has to start over.
    fn join(_waiting: &mut Self::Event, next: Self::Event) -> Join<Self::Event> {
        Join::After(next)
    }

    /// `event` as that caller gets it. `None`: it's nothing to them.
    fn told_to(_caller: &Caller, event: Self::Event) -> Option<Self::Event> {
        Some(event)
    }
}

/// Whatever it is, dropping it ends it.
pub type Held = Option<Box<dyn Any + Send>>;

/// A `Feed` of some topic's.
type Follower = Weak<dyn Any + Send + Sync>;

/// Those who follow something, by topic and stream.
#[derive(Default)]
pub struct Topics(Mutex<HashMap<(&'static str, String), Vec<Follower>>>);

impl Topics {
    /// It's on the list until it's dropped.
    pub(super) fn follow<T: Follow>(&self, stream: String, feed: &Arc<Feed<T>>) {
        let any: Arc<dyn Any + Send + Sync> = feed.clone();
        let mut all = self.0.lock().unwrap();
        let followers = all.entry((T::NAME, stream)).or_default();
        followers.push(Arc::downgrade(&any));
    }

    fn followers<T: Follow>(&self, stream: &str) -> Vec<Arc<Feed<T>>> {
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

    /// The streams of a topic that somebody may follow.
    pub fn streams<T: Follow>(&self) -> Vec<String> {
        let all = self.0.lock().unwrap();
        let streams = all.keys().filter(|(name, _)| *name == T::NAME);
        streams.map(|(_, stream)| stream.clone()).collect()
    }

    /// Tells everyone who follows that stream. It only waits its turn here, so
    /// this can be called from anywhere.
    pub fn tell<T: Follow>(&self, stream: &str, event: T::Event) {
        for follower in self.followers::<T>(stream) {
            follower.push(event.clone());
        }
    }

    /// What the followers of that stream have isn't so any more: they get its
    /// state anew.
    pub fn start_over<T: Follow>(&self, stream: &str) {
        for follower in self.followers::<T>(stream) {
            follower.start_over();
        }
    }
}
