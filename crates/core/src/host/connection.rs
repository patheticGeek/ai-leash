//! One caller's subscriptions, for as long as it's there.

use super::{panicked, read, Caller, Follow};
use crate::app_context::AppContext;
use ai_leash_protocol::envelope::{ErrorCode, FromHost, HostError, Subscribe};
use ai_leash_protocol::host::Topic;
use ai_leash_protocol::registry::*;
use futures::FutureExt;
use serde::Serialize;
use serde_json::Value;
use std::collections::HashMap;
use std::future::Future;
use std::panic::AssertUnwindSafe;
use std::pin::Pin;
use std::sync::{Arc, Mutex};
use tokio::task::AbortHandle;

/// Carries a message (JSON) to the caller.
type Send = dyn Fn(String) + std::marker::Send + Sync;

/// What a caller follows. Dropping it ends all of that.
pub struct Connection {
    ctx: AppContext,
    caller: Caller,
    send: Arc<Send>,
    /// By the caller's id for each.
    following: Arc<Mutex<HashMap<String, Following>>>,
}

/// Tells the caller about one topic until it's dropped.
struct Following(AbortHandle);

impl Drop for Following {
    fn drop(&mut self) {
        self.0.abort();
    }
}

type Work = Pin<Box<dyn Future<Output = ()> + std::marker::Send>>;

macro_rules! route_topics {
    ($($topic:ident)*) => {
        fn route(connection: &Connection, id: &str, topic: &str, params: Value) -> Result<Work, HostError> {
            let unknown = || HostError::new(
                ErrorCode::UnknownTopic,
                format!("AI Leash on the computer doesn't have that ({topic}). Update it there."),
            );
            match topic {
                $(<$topic as Topic>::NAME => {
                    connection.caller.check($topic::ACCESS, unknown())?;
                    Ok(Box::pin(follow::<$topic>(
                        connection.ctx.clone(),
                        connection.caller.clone(),
                        connection.send.clone(),
                        id.to_string(),
                        read(params)?,
                    )))
                })*
                _ => Err(unknown()),
            }
        }
    };
}
ai_leash_protocol::for_each_topic!(route_topics);

impl Connection {
    pub fn new(
        ctx: &AppContext,
        caller: Caller,
        send: impl Fn(String) + std::marker::Send + Sync + 'static,
    ) -> Self {
        Self {
            ctx: ctx.clone(),
            caller,
            send: Arc::new(send),
            following: Arc::default(),
        }
    }

    /// Follows a topic: its state comes as an event, or why there's none.
    pub fn subscribe(&self, subscribe: Subscribe) {
        let Subscribe { id, topic, params } = subscribe;
        let work = match route(self, &id, &topic, params) {
            Ok(work) => work,
            Err(error) => return tell_end(&*self.send, id, error),
        };
        let (send, following) = (self.send.clone(), self.following.clone());
        let ended = id.clone();
        let mut all = self.following.lock().unwrap();
        let task = self.ctx.spawn(async move {
            if AssertUnwindSafe(work).catch_unwind().await.is_err() {
                tell_end(&*send, ended.clone(), panicked());
            }
            following.lock().unwrap().remove(&ended);
        });
        all.insert(id, Following(task.abort_handle()));
    }

    pub fn unsubscribe(&self, id: &str) {
        self.following.lock().unwrap().remove(id);
    }
}

fn tell<S: Serialize, E: Serialize>(send: &Send, message: FromHost<S, E>) {
    match serde_json::to_string(&message) {
        Ok(message) => send(message),
        Err(e) => eprintln!("a topic's message can't be written: {e}"),
    }
}

fn tell_end(send: &Send, id: String, error: HostError) {
    let ended: FromHost = FromHost::Event {
        id,
        state: None,
        events: None,
        error: Some(error),
    };
    tell(send, ended);
}

/// Returns when there's nothing more to say; `tell_end` has said why.
async fn follow<T: Follow>(
    ctx: AppContext,
    caller: Caller,
    send: Arc<Send>,
    id: String,
    params: T::Params,
) {
    // Before the state is read (`Follow`).
    let subscription = ctx.state.topics.follow::<T>(T::stream(&params));
    let state = match T::state(&ctx, &caller, &params).await {
        Ok(state) => state,
        Err(error) => return tell_end(&*send, id, error),
    };
    let first: FromHost<T::State, T::Event> = FromHost::Event {
        id: id.clone(),
        state: Some(state),
        events: None,
        error: None,
    };
    tell(&*send, first);
    loop {
        let next: FromHost<T::State, T::Event> = FromHost::Event {
            id: id.clone(),
            state: None,
            events: Some(subscription.next().await),
            error: None,
        };
        tell(&*send, next);
    }
}
