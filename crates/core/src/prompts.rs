//! What waits for the user: permission prompts (`tools::permissions`) and the
//! forms of agents (`acp::elicitation`), from when they're asked until they're
//! answered or nobody waits any more. The topic `prompts`, the thread list and
//! the phones all read it here.

use crate::acp::elicitation;
use crate::app_context::AppContext;
use crate::host::{Answer, Caller, Follow, Handle};
use crate::state::AppState;
use crate::tools::PermissionAnswer;
use agent_client_protocol::v1::schema::ElicitationAction;
use ai_leash_protocol::envelope::{ErrorCode, HostError};
use ai_leash_protocol::host::Empty;
use ai_leash_protocol::prompts::*;
use ai_leash_protocol::registry::*;
use ai_leash_protocol::threads::WaitingFor;
use std::sync::Mutex;
use tokio::sync::oneshot;

/// Those that are open, the oldest first.
#[derive(Default)]
pub struct Prompts(Mutex<Vec<Open>>);

struct Open {
    prompt: Prompt,
    responder: Responder,
}

/// Where the answer goes.
enum Responder {
    Permission(oneshot::Sender<PermissionAnswer>),
    Question(oneshot::Sender<ElicitationAction>),
}

impl Prompts {
    pub fn list(&self) -> Vec<Prompt> {
        let open = self.0.lock().unwrap();
        open.iter().map(|open| open.prompt.clone()).collect()
    }

    /// What each thread that waits last asked for, a sub-agent's under its
    /// owner.
    pub fn waiting(&self) -> Vec<(String, WaitingFor)> {
        let open = self.0.lock().unwrap();
        let waiting = open.iter().map(|open| {
            let waiting = match open.responder {
                Responder::Permission(_) => WaitingFor::Permission,
                Responder::Question(_) => WaitingFor::Question,
            };
            (open.prompt.thread_id().to_string(), waiting)
        });
        waiting.collect()
    }
}

/// Closes the prompt when who asked no longer waits, as with an agent that's
/// gone.
struct Asking<'a> {
    ctx: &'a AppContext,
    id: String,
}

impl Drop for Asking<'_> {
    fn drop(&mut self) {
        close(self.ctx, |open| open.prompt.id() == self.id);
    }
}

/// Asks the user for a permission. `None`: there won't be an answer.
pub(crate) async fn ask_permission(
    ctx: &AppContext,
    request: PermissionRequest,
) -> Option<PermissionAnswer> {
    let (tx, rx) = oneshot::channel();
    let prompt = Prompt::Permission { request };
    ask(ctx, prompt, Responder::Permission(tx), rx).await
}

/// Shows the user a form. `None`: there won't be an answer.
pub(crate) async fn ask_question(
    ctx: &AppContext,
    request: ElicitationRequest,
) -> Option<ElicitationAction> {
    let (tx, rx) = oneshot::channel();
    let prompt = Prompt::Question { request };
    ask(ctx, prompt, Responder::Question(tx), rx).await
}

async fn ask<T>(
    ctx: &AppContext,
    prompt: Prompt,
    responder: Responder,
    answer: oneshot::Receiver<T>,
) -> Option<T> {
    let _asking = Asking {
        ctx,
        id: prompt.id().to_string(),
    };
    let state = &ctx.state;
    {
        // Held while telling, so that it isn't resolved before it's asked.
        let mut open = state.prompts.0.lock().unwrap();
        open.push(Open {
            prompt: prompt.clone(),
            responder,
        });
        crate::remote::on_prompt_asked(state, &prompt);
        let event = PromptsEvent::Asked {
            prompt: prompt.clone(),
        };
        state.topics.tell::<PromptsTopic>("", event);
    }
    crate::thread::list::tell(state, prompt.thread_id());
    answer.await.ok()
}

/// Closes those that `which` picks, and gives them back.
fn close(ctx: &AppContext, which: impl Fn(&Open) -> bool) -> Vec<Open> {
    let state = &ctx.state;
    let closed = {
        let mut open = state.prompts.0.lock().unwrap();
        let (closed, rest) = std::mem::take(&mut *open).into_iter().partition(which);
        *open = rest;
        let closed: Vec<Open> = closed;
        for Open { prompt, .. } in &closed {
            let prompt_id = prompt.id().to_string();
            crate::remote::on_prompt_resolved(state, &prompt_id);
            let event = PromptsEvent::Resolved { prompt_id };
            state.topics.tell::<PromptsTopic>("", event);
        }
        closed
    };
    for Open { prompt, .. } in &closed {
        crate::thread::list::tell(state, prompt.thread_id());
    }
    closed
}

/// Refuses every permission that `thread_ids` wait for, as they're being
/// deleted: an open prompt holds a turn that was stopped.
pub(crate) fn refuse(ctx: &AppContext, thread_ids: &[String]) {
    close(ctx, |Open { prompt, responder }| {
        matches!(responder, Responder::Permission(_))
            && thread_ids.iter().any(|id| id == prompt.asked_by())
    });
}

/// Closes every form of a thread, when its turn was stopped or is over: its
/// agent no longer waits for an answer, which counts as cancelled.
pub(crate) fn cancel_questions(ctx: &AppContext, thread_id: &str) {
    close(ctx, |Open { prompt, responder }| {
        matches!(responder, Responder::Question(_)) && prompt.asked_by() == thread_id
    });
}

fn not_open() -> HostError {
    HostError::not_found("That was answered already, or isn't asked any more.")
}

/// `feedback`: what to change, with a plan that isn't approved.
pub fn answer_permission(
    ctx: &AppContext,
    id: &str,
    approved: bool,
    is_always: bool,
    feedback: Option<String>,
) -> Answer<()> {
    let is_it =
        |open: &Open| matches!(open.responder, Responder::Permission(_)) && open.prompt.id() == id;
    let closed = close(ctx, is_it).pop().ok_or_else(not_open)?;
    if let Responder::Permission(tx) = closed.responder {
        let feedback = feedback.map(|text| text.trim().to_string());
        let _ = tx.send(PermissionAnswer {
            approved,
            is_always,
            feedback: feedback.filter(|text| !text.is_empty()),
        });
    }
    Ok(())
}

pub fn answer_question(ctx: &AppContext, id: &str, answer: QuestionAnswer) -> Answer<()> {
    let action = elicitation::action(answer)
        .ok_or_else(|| HostError::invalid_params("The form can't have that as its answer."))?;
    let is_it =
        |open: &Open| matches!(open.responder, Responder::Question(_)) && open.prompt.id() == id;
    let closed = close(ctx, is_it).pop().ok_or_else(not_open)?;
    if let Responder::Question(tx) = closed.responder {
        let _ = tx.send(action);
    }
    Ok(())
}

impl Handle for PromptsAnswerPermission {
    async fn handle(ctx: &AppContext, _: &Caller, p: AnswerPermissionParams) -> Answer<Empty> {
        answer_permission(ctx, &p.prompt_id, p.is_approved, p.is_always, p.feedback)?;
        Ok(Empty {})
    }
}

impl Handle for PromptsAnswerQuestion {
    async fn handle(ctx: &AppContext, _: &Caller, p: AnswerQuestionParams) -> Answer<Empty> {
        answer_question(ctx, &p.prompt_id, p.answer)?;
        Ok(Empty {})
    }
}

impl Follow for PromptsTopic {
    async fn state(ctx: &AppContext, caller: &Caller, _: &Empty) -> Answer<PromptList> {
        let state: &AppState = &ctx.state;
        // The user's switch in Settings > Phones. `on_sends_prompts_changed`
        // has the followers come back here.
        if *caller != Caller::Window && !state.remote.sends_prompts() {
            return Err(HostError::new(
                ErrorCode::NotAllowed,
                "The computer is set not to send prompts to phones.",
            ));
        }
        Ok(PromptList {
            prompts: state.prompts.list(),
        })
    }
}
