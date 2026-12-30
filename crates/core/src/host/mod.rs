//! The host API's router: whoever calls, a method or topic of
//! `ai_leash_protocol::registry` ends up here, is checked against what the
//! caller may do, and goes to its handler.
//!
//! A method's handler is an `impl Handle`, a topic's an `impl Follow`, next to
//! the code that does the work (`projects.rs`). The match over all of them is
//! written by `for_each_method!` and `for_each_topic!`, so one without a
//! handler doesn't compile.

mod asked;
mod connection;
mod feed;
mod page;
pub mod paging;
mod topics;

pub use asked::Asked;
pub use connection::Connection;
pub use feed::Join;
pub use page::Page;
pub use topics::{Follow, Held, Topics};

use crate::app_context::AppContext;
use ai_leash_protocol::envelope::{ErrorCode, HostError, Request};
use ai_leash_protocol::host::{Access, Method};
use ai_leash_protocol::registry::*;
use serde::de::DeserializeOwned;
use serde::Serialize;
use serde_json::Value;
use std::future::Future;
use std::pin::Pin;

/// Who asks.
#[derive(Clone, Debug, PartialEq)]
pub enum Caller {
    /// The desktop app's own window.
    Window,
    Phone {
        id: String,
        access: Access,
    },
}

impl Caller {
    pub fn access(&self) -> Access {
        match self {
            Self::Window => Access::Local,
            Self::Phone { access, .. } => *access,
        }
    }

    /// Whether it may use something that needs `needs`. What's `Local` isn't
    /// there for anyone else: they hear `unknown`.
    fn check(&self, needs: Access, unknown: HostError) -> Answer<()> {
        if self.access() >= needs {
            return Ok(());
        }
        Err(match needs {
            Access::Local => unknown,
            _ => not_allowed(),
        })
    }
}

fn not_allowed() -> HostError {
    HostError::new(
        ErrorCode::NotAllowed,
        "Give this phone Read & write on the computer, in Settings > Connectivity.",
    )
}

pub type Answer<T> = Result<T, HostError>;

/// Does what a method says.
pub trait Handle: Method {
    fn handle(
        ctx: &AppContext,
        caller: &Caller,
        params: Self::Params,
    ) -> impl Future<Output = Answer<Self::Result>> + Send;
}

type Work = Pin<Box<dyn Future<Output = Answer<Value>> + Send>>;

async fn call<M: Handle>(ctx: AppContext, caller: Caller, params: Value) -> Answer<Value> {
    let result = M::handle(&ctx, &caller, read(params)?).await?;
    write(&result)
}

/// The params, which are an object: serde would read a struct from a list, too.
fn read<T: DeserializeOwned>(params: Value) -> Answer<T> {
    if !params.is_object() {
        return Err(HostError::invalid_params("The params aren't an object."));
    }
    serde_json::from_value(params).map_err(|e| HostError::invalid_params(e.to_string()))
}

fn write(result: &impl Serialize) -> Answer<Value> {
    serde_json::to_value(result).map_err(|e| HostError::new(ErrorCode::Internal, e.to_string()))
}

/// A message, to be sent. Its types are ours, so that it can't be written is
/// a bug.
fn json(message: &impl Serialize) -> Option<String> {
    serde_json::to_string(message)
        .inspect_err(|e| eprintln!("a message for a client can't be written: {e}"))
        .ok()
}

fn unknown_method(name: &str) -> HostError {
    HostError::new(
        ErrorCode::UnknownMethod,
        format!("AI Leash on the computer can't do that ({name}). Update it there."),
    )
}

macro_rules! route_methods {
    ($($method:ident)*) => {
        /// What a method needs, and its work, which doesn't start before it's
        /// awaited.
        fn route(ctx: &AppContext, caller: &Caller, method: &str, params: Value) -> Answer<(Access, Work)> {
            let (ctx, caller) = (ctx.clone(), caller.clone());
            match method {
                $(<$method as Method>::NAME => {
                    caller.check($method::ACCESS, unknown_method(method))?;
                    Ok(($method::ACCESS, Box::pin(call::<$method>(ctx, caller, params))))
                })*
                _ => Err(unknown_method(method)),
            }
        }
    };
}
ai_leash_protocol::for_each_method!(route_methods);

/// Does what `request` asks. The work goes on to its end, whatever becomes of
/// who waits for it here. What a phone changes isn't done twice for the same
/// request (`asked.rs`); reading it again is as good.
pub async fn answer(ctx: &AppContext, caller: &Caller, request: Request) -> Answer<Value> {
    let Request { id, method, params } = request;
    let (needs, work) = route(ctx, caller, &method, params)?;
    match caller {
        Caller::Phone { id: phone, .. } if needs > Access::Read => {
            Asked::once(ctx, phone, &id, work).await
        }
        _ => ctx.spawn(work).await.unwrap_or_else(|_| Err(panicked())),
    }
}

/// What the caller hears when a handler panicked. The crash log has the rest.
fn panicked() -> HostError {
    HostError::new(
        ErrorCode::Internal,
        "AI Leash ran into a bug doing that. The crash log has the details.",
    )
}

/// `state::blocking`, for a handler.
pub async fn blocking<T, F>(work: F) -> Answer<T>
where
    T: Send + 'static,
    F: FnOnce() -> Answer<T> + Send + 'static,
{
    match tokio::task::spawn_blocking(work).await {
        Ok(answer) => answer,
        Err(e) if e.is_panic() => std::panic::resume_unwind(e.into_panic()),
        Err(e) => Err(HostError::new(ErrorCode::Internal, e.to_string())),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::app_context::tests::test_context;
    use crate::test_support::{ask, phone};
    use serde_json::json;

    #[tokio::test]
    async fn a_caller_gets_what_it_may() {
        let t = test_context();
        let code = |answer: Answer<Value>| answer.unwrap_err().code;
        let gone = json!({ "projectId": "gone" });
        let paths = json!({ "rootPaths": [] });
        let read = phone(Access::Read);
        let write = phone(Access::ReadWrite);

        let list = ask(&t.ctx, &read, "projects.list", json!({})).await;
        assert_eq!(list, Ok(json!({ "projects": [] })));
        let refused = ask(&t.ctx, &read, "projects.open", gone.clone()).await;
        assert_eq!(code(refused), ErrorCode::NotAllowed);
        // Every phone may answer what an agent asks. These are over already.
        let permission = json!({ "promptId": "gone", "isApproved": true });
        let question = json!({ "promptId": "gone", "answer": { "action": "decline" } });
        for (method, answer) in [
            ("prompts.answer_permission", permission),
            ("prompts.answer_question", question),
        ] {
            let answered = ask(&t.ctx, &read, method, answer).await;
            assert_eq!(code(answered), ErrorCode::NotFound, "{method}");
        }
        let tried = ask(&t.ctx, &write, "projects.open", gone).await;
        assert_eq!(code(tried), ErrorCode::NotFound);
        // The window's own aren't there for a phone.
        let hidden = ask(&t.ctx, &write, "projects.import", paths.clone()).await;
        assert_eq!(code(hidden), ErrorCode::UnknownMethod);
        let done = ask(&t.ctx, &Caller::Window, "projects.import", paths).await;
        assert_eq!(done, Ok(json!({})));
    }

    #[tokio::test]
    async fn what_cant_be_read_is_said() {
        let t = test_context();
        for (method, params, code) in [
            ("projects.fly", json!({}), ErrorCode::UnknownMethod),
            ("projects.open", json!({}), ErrorCode::InvalidParams),
            // serde alone would take the list for the struct.
            ("projects.open", json!(["p1"]), ErrorCode::InvalidParams),
        ] {
            let answer = ask(&t.ctx, &Caller::Window, method, params).await;
            assert_eq!(answer.unwrap_err().code, code, "{method}");
        }
        // What a newer caller adds is no reason to refuse.
        let newer = json!({ "isGrouped": true });
        let answer = ask(&t.ctx, &Caller::Window, "projects.list", newer).await;
        assert!(answer.is_ok());
    }
}
