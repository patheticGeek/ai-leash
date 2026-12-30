//! The requests of phones, by their id. A phone whose connection was lost
//! can't tell whether its request got through, so it asks again with the same
//! id: it hears what came of the first one, and nothing is done twice.

use super::{panicked, Answer, Work};
use crate::app_context::AppContext;
use futures::future::{BoxFuture, FutureExt, Shared};
use serde_json::Value;
use std::collections::HashMap;
use std::future::Future;
use std::sync::Mutex;
use std::time::Duration;

/// How long an answer is kept, counted from when it's there. A phone has to ask
/// again sooner (`apps/mobile/src/link/hostTransport.ts`). As long as Amazon
/// SQS takes a message with the same id for the same one.
const REMEMBERED: Duration = Duration::from_secs(5 * 60);

/// The phone (`Caller::Phone`) and its request's id.
type Key = (String, String);

/// Those under way, and those answered not long ago.
#[derive(Default)]
pub struct Asked(Mutex<HashMap<Key, Shared<BoxFuture<'static, Answer<Value>>>>>);

impl Asked {
    /// Does the work, unless this phone asked for it before: then it's the
    /// same answer, or will be.
    pub(super) async fn once(ctx: &AppContext, phone: &str, id: &str, work: Work) -> Answer<Value> {
        let key = (phone.to_string(), id.to_string());
        let answer = {
            let mut asked = ctx.state.asked.0.lock().unwrap();
            let answer = asked.entry(key.clone()).or_insert_with(|| {
                let work = ctx.spawn(work);
                let answer = async { work.await.unwrap_or_else(|_| Err(panicked())) };
                let answer = answer.boxed().shared();
                ctx.spawn(forget(ctx.clone(), key, answer.clone()));
                answer
            });
            answer.clone()
        };
        answer.await
    }
}

async fn forget(ctx: AppContext, key: Key, answer: impl Future<Output = Answer<Value>>) {
    let _ = answer.await;
    tokio::time::sleep(REMEMBERED).await;
    ctx.state.asked.0.lock().unwrap().remove(&key);
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::app_context::tests::test_context;
    use crate::host::{answer, Caller, Request};
    use crate::test_support::phone;
    use ai_leash_protocol::envelope::ErrorCode;
    use ai_leash_protocol::host::Access;
    use serde_json::json;
    use std::sync::atomic::{AtomicU32, Ordering};
    use std::sync::Arc;

    #[tokio::test(start_paused = true)]
    async fn asking_again_gets_the_same_answer() {
        let t = test_context();
        let done = Arc::new(AtomicU32::new(0));
        let work = || -> Work {
            let done = done.clone();
            Box::pin(async move {
                tokio::time::sleep(Duration::from_secs(10)).await;
                Ok(json!(done.fetch_add(1, Ordering::SeqCst) + 1))
            })
        };
        // The connection is lost while it's done, and another one asks.
        let waits = Asked::once(&t.ctx, "p1", "r1", work());
        let lost = tokio::time::timeout(Duration::from_secs(1), waits).await;
        assert!(lost.is_err());
        for _ in 0..2 {
            let answer = Asked::once(&t.ctx, "p1", "r1", work()).await;
            assert_eq!(answer, Ok(json!(1)));
        }
        // Not of another request, or another phone.
        for (n, phone, id) in [(2, "p1", "r2"), (3, "p2", "r1")] {
            let answer = Asked::once(&t.ctx, phone, id, work()).await;
            assert_eq!(answer, Ok(json!(n)));
        }
        tokio::time::sleep(REMEMBERED + Duration::from_secs(1)).await;
        assert!(t.ctx.state.asked.0.lock().unwrap().is_empty());
    }

    #[tokio::test]
    async fn a_bug_is_no_reason_to_try_again() {
        let t = test_context();
        for _ in 0..2 {
            let work = Box::pin(async { panic!("a bug") });
            let answer = Asked::once(&t.ctx, "p1", "r1", work).await;
            assert_eq!(answer.unwrap_err().code, ErrorCode::Internal);
        }
    }

    #[tokio::test]
    async fn a_phone_makes_a_task_once() {
        let t = test_context();
        let project = crate::db::ensure_project(t.ctx.db(), "/code/shop");
        let make = async |caller: &Caller| {
            let request = Request {
                id: "r1".into(),
                method: "board.create_task".into(),
                params: json!({ "projectId": project, "title": "Sell shoes" }),
            };
            answer(&t.ctx, caller, request).await.unwrap()["task"]["id"].take()
        };
        let phone = phone(Access::ReadWrite);
        let first = make(&phone).await;
        assert_eq!(make(&phone).await, first);
        // The window's connection can't be lost, and its page may start over.
        assert_ne!(make(&Caller::Window).await, make(&Caller::Window).await);
    }
}
