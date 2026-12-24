use crate::app_context::AppContext;
use crate::state::{AppState, PendingElicitation};
use agent_client_protocol::v1::schema::{
    CreateElicitationRequest, ElicitationAcceptAction, ElicitationAction, ElicitationContentValue,
    ElicitationMode,
};
use agent_client_protocol::v2::schema as v2;
use ai_leash_protocol::prompts::ElicitationRequest;
use serde::Deserialize;
use serde_json::json;
use std::collections::BTreeMap;
use uuid::Uuid;

/// What the user did with the form — the frontend's half of
/// `ElicitationAction`, minus the `Other` escape hatch we never produce.
#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "snake_case")]
pub enum ElicitationAnswer {
    Accept {
        content: BTreeMap<String, ElicitationContentValue>,
    },
    Decline,
    Cancel,
}

impl From<ElicitationAnswer> for ElicitationAction {
    fn from(answer: ElicitationAnswer) -> Self {
        match answer {
            ElicitationAnswer::Accept { content } => {
                ElicitationAction::Accept(ElicitationAcceptAction::new().content(content))
            }
            ElicitationAnswer::Decline => ElicitationAction::Decline,
            ElicitationAnswer::Cancel => ElicitationAction::Cancel,
        }
    }
}

/// Surfaces a form-mode `elicitation/create` to the user and waits for their
/// answer. Unlike `bridge_acp_permission` this ignores the session's
/// Ask/Bypass mode — bypass auto-approves *tool calls*, but there's no
/// meaningful auto-answer to someone else's question. URL mode isn't
/// advertised in our capabilities, so an agent sending it anyway is declined.
pub(super) async fn bridge_acp_elicitation(
    ctx: &AppContext,
    thread_id: &str,
    request: &CreateElicitationRequest,
) -> ElicitationAction {
    let ElicitationMode::Form(form) = &request.mode else {
        return ElicitationAction::Decline;
    };
    let schema = serde_json::to_value(&form.requested_schema).unwrap_or_else(|_| json!({}));
    ask(ctx, thread_id, request.message.clone(), schema).await
}

/// `bridge_acp_elicitation` for ACP v2. The form's schema and the answer
/// have the same wire shape as v1's, so the frontend and the pending-answer
/// plumbing are shared; only the request and response types differ.
pub(super) async fn bridge_acp_elicitation_v2(
    ctx: &AppContext,
    thread_id: &str,
    request: &v2::CreateElicitationRequest,
) -> v2::ElicitationAction {
    let v2::ElicitationMode::Form(form) = &request.mode else {
        return v2::ElicitationAction::Decline;
    };
    let schema = serde_json::to_value(&form.requested_schema).unwrap_or_else(|_| json!({}));
    let action = ask(ctx, thread_id, request.message.clone(), schema).await;
    serde_json::to_value(&action)
        .ok()
        .and_then(|v| serde_json::from_value(v).ok())
        .unwrap_or(v2::ElicitationAction::Cancel)
}

/// The name of the agent `thread_id` runs on; none when it isn't in
/// Settings > Agents.
fn agent_label(state: &AppState, thread_id: &str) -> Option<String> {
    let id = crate::tools::sub_agent_tools::sub_agent_backend_id(&state.db, thread_id)
        .or_else(|| crate::db::get_thread(&state.db, thread_id)?.backend)?;
    let backends = state.backends.lock().unwrap();
    let label = backends.get(&id)?.label.trim();
    (!label.is_empty()).then(|| label.to_string())
}

/// Shows the form and waits for `respond_elicitation`.
pub(crate) async fn ask(
    ctx: &AppContext,
    thread_id: &str,
    message: String,
    schema: serde_json::Value,
) -> ElicitationAction {
    let state = &ctx.state;
    let id = Uuid::new_v4().to_string();
    let (tx, rx) = tokio::sync::oneshot::channel();
    state.pending_elicitations.lock().unwrap().insert(
        id.clone(),
        PendingElicitation {
            thread_id: thread_id.to_string(),
            tx,
        },
    );
    crate::notifications::on_ask(ctx, thread_id);
    let _ = ctx.emit(
        "elicitation://request",
        ElicitationRequest {
            id,
            thread_id: thread_id.to_string(),
            owner_thread_id: crate::commands::owner_thread_id(state, thread_id),
            agent_label: agent_label(state, thread_id),
            message,
            schema,
        },
    );
    // A dropped sender means the entry was discarded without an answer —
    // report that as a dismissal, the protocol's "no choice made".
    rx.await.unwrap_or(ElicitationAction::Cancel)
}

/// Answers a pending request and tells every subscriber it's no longer
/// pending (`elicitation://resolved`), same shape as `respond_permission`.
pub fn respond_elicitation(
    ctx: &AppContext,
    id: String,
    answer: ElicitationAnswer,
) -> Result<(), String> {
    resolve(ctx, &id, answer)
}

fn resolve(ctx: &AppContext, id: &str, answer: ElicitationAnswer) -> Result<(), String> {
    let pending = ctx.state.pending_elicitations.lock().unwrap().remove(id);
    match pending {
        Some(pending) => {
            let _ = pending.tx.send(answer.into());
            let _ = ctx.emit("elicitation://resolved", json!({ "id": id }));
            Ok(())
        }
        None => Err("no such elicitation request".into()),
    }
}

/// Dismisses every form still open for `thread_id` — called when the turn
/// is cancelled or the connection goes away, since the agent is no longer
/// waiting for an answer (ACP: a cancelled turn must resolve its pending
/// client requests as cancelled) and the form would otherwise sit in the
/// composer with nothing behind it.
pub(super) fn cancel_pending_elicitations(ctx: &AppContext, thread_id: &str) {
    let state = &ctx.state;
    let cancelled: Vec<(String, PendingElicitation)> = {
        let mut pending = state.pending_elicitations.lock().unwrap();
        let ids: Vec<String> = pending
            .iter()
            .filter(|(_, p)| p.thread_id == thread_id)
            .map(|(id, _)| id.clone())
            .collect();
        ids.into_iter()
            .filter_map(|id| pending.remove(&id).map(|p| (id, p)))
            .collect()
    };
    for (id, pending) in cancelled {
        let _ = pending.tx.send(ElicitationAction::Cancel);
        let _ = ctx.emit("elicitation://resolved", json!({ "id": id }));
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::backend::registry::{BackendConfig, BackendKind};

    #[test]
    fn accept_answer_carries_typed_content() {
        let answer: ElicitationAnswer = serde_json::from_value(json!({
            "action": "accept",
            "content": { "name": "x", "count": 3, "ratio": 0.5, "on": true, "tags": ["a", "b"] },
        }))
        .unwrap();
        let ElicitationAction::Accept(accept) = ElicitationAction::from(answer) else {
            panic!("expected accept");
        };
        let content = accept.content.unwrap();
        assert_eq!(content["name"], ElicitationContentValue::String("x".into()));
        assert_eq!(content["count"], ElicitationContentValue::Integer(3));
        assert_eq!(content["ratio"], ElicitationContentValue::Number(0.5));
        assert_eq!(content["on"], ElicitationContentValue::Boolean(true));
        assert_eq!(
            content["tags"],
            ElicitationContentValue::StringArray(vec!["a".into(), "b".into()])
        );
    }

    #[test]
    fn an_answer_converts_to_v2_unchanged() {
        let action = ElicitationAction::Accept(
            ElicitationAcceptAction::new()
                .content(BTreeMap::from([("q0".to_string(), "a".into())])),
        );
        let v2: v2::ElicitationAction =
            serde_json::from_value(serde_json::to_value(&action).unwrap()).unwrap();
        assert_eq!(
            serde_json::to_value(&v2).unwrap(),
            json!({ "action": "accept", "content": { "q0": "a" } })
        );
    }

    #[test]
    fn decline_and_cancel_need_no_content() {
        let decline: ElicitationAnswer =
            serde_json::from_value(json!({ "action": "decline" })).unwrap();
        assert_eq!(ElicitationAction::from(decline), ElicitationAction::Decline);
        let cancel: ElicitationAnswer =
            serde_json::from_value(json!({ "action": "cancel" })).unwrap();
        assert_eq!(ElicitationAction::from(cancel), ElicitationAction::Cancel);
    }

    #[test]
    fn accept_response_serializes_to_the_wire_shape() {
        let action = ElicitationAction::Accept(
            ElicitationAcceptAction::new().content(BTreeMap::from([("n".to_string(), 2.into())])),
        );
        assert_eq!(
            serde_json::to_value(&action).unwrap(),
            json!({ "action": "accept", "content": { "n": 2 } })
        );
    }

    /// Everything our adapters put in a form.
    fn form() -> serde_json::Value {
        let preview = json!({ "sh.pgd.ai-leash": { "preview": "+---+\n| a |\n+---+" } });
        json!({
            "sessionId": "s1",
            "mode": "form",
            "message": "Some questions",
            "requestedSchema": {
                "type": "object",
                "properties": {
                    "q0": {
                        "type": "string",
                        "title": "Which layout?",
                        "oneOf": [
                            { "const": "Split", "title": "Split", "description": "Both", "_meta": preview },
                            { "const": "Tabs", "title": "Tabs" },
                        ],
                        "_meta": { "sh.pgd.ai-leash": { "header": "Layout" } },
                    },
                    "q0_other": {
                        "type": "string",
                        "title": "Other",
                        "_meta": { "sh.pgd.ai-leash": { "otherFor": "q0" } },
                    },
                    "q1": {
                        "type": "array",
                        "title": "Which checks?",
                        "items": { "anyOf": [
                            { "const": "Lint", "title": "Lint", "description": "Fast", "_meta": preview },
                        ] },
                    },
                },
                "_meta": { "sh.pgd.ai-leash": { "isMessageFiller": true } },
            },
        })
    }

    /// The window's request for a form asked by `ask`, which is then dismissed.
    async fn shown<F: std::future::Future>(
        t: &crate::app_context::tests::TestContext,
        ask: F,
    ) -> serde_json::Value {
        let events = async {
            loop {
                let asked = t.events.take().into_iter();
                let asked = asked
                    .into_iter()
                    .find(|(e, _)| e == "elicitation://request");
                if let Some((_, request)) = asked {
                    cancel_pending_elicitations(&t.ctx, "t1");
                    return request;
                }
                tokio::task::yield_now().await;
            }
        };
        tokio::join!(ask, events).1
    }

    /// What ACP's own types don't know (`_meta`) and what's easy to lose
    /// (an option's description) reach the window, and so the phone.
    #[tokio::test]
    async fn a_form_reaches_the_window_as_the_agent_sent_it() {
        let t = crate::app_context::tests::test_context();
        let v1: CreateElicitationRequest = serde_json::from_value(form()).unwrap();
        let request = shown(&t, bridge_acp_elicitation(&t.ctx, "t1", &v1)).await;
        assert_eq!(request["schema"], form()["requestedSchema"]);
        assert_eq!(request["message"], "Some questions");

        let v2: v2::CreateElicitationRequest = serde_json::from_value(form()).unwrap();
        let request = shown(&t, bridge_acp_elicitation_v2(&t.ctx, "t1", &v2)).await;
        assert_eq!(request["schema"], form()["requestedSchema"]);
    }

    #[tokio::test]
    async fn a_question_names_the_agent_that_asks_when_its_known() {
        let t = crate::app_context::tests::test_context();
        let db = &t.ctx.state.db;
        let schema = || json!({ "type": "object", "properties": {} });
        let request = shown(&t, ask(&t.ctx, "t1", "Go on?".into(), schema())).await;
        assert!(request.get("agentLabel").is_none(), "{request}");

        let agents = [("a", "Claude Code"), ("b", "Copilot")].map(|(id, label)| BackendConfig {
            id: id.into(),
            label: label.into(),
            enabled: true,
            native_settings: Default::default(),
            kind: BackendKind::Acp {
                launch_command: id.into(),
            },
            builtin: false,
            unavailable: None,
        });
        t.ctx.state.backends.lock().unwrap().backends = agents.into();
        crate::db::set_thread_backend(db, "t1", "/code/studio", "a", None, None, None);
        let request = shown(&t, ask(&t.ctx, "t1", "Go on?".into(), schema())).await;
        assert_eq!(request["agentLabel"], "Claude Code");

        // A sub-agent can run on another agent than its thread.
        crate::db::record_sub_agent_started(db, "sub", "t1", "Look around", "m", None);
        let runtime = json!({ "backendId": "b", "permissionLevel": "ask" }).to_string();
        crate::db::save_sub_agent_runtime(db, "sub", &runtime);
        assert_eq!(agent_label(&t.ctx.state, "sub").as_deref(), Some("Copilot"));
    }

    /// A form waiting for its answer, as `ask` leaves it.
    fn pend(
        ctx: &AppContext,
        id: &str,
        thread_id: &str,
    ) -> tokio::sync::oneshot::Receiver<ElicitationAction> {
        let (tx, rx) = tokio::sync::oneshot::channel();
        ctx.state.pending_elicitations.lock().unwrap().insert(
            id.into(),
            PendingElicitation {
                thread_id: thread_id.into(),
                tx,
            },
        );
        rx
    }

    #[test]
    fn answering_a_form_resolves_it_once() {
        let t = crate::app_context::tests::test_context();
        let mut rx = pend(&t.ctx, "e1", "t1");
        resolve(&t.ctx, "e1", ElicitationAnswer::Decline).unwrap();
        assert_eq!(rx.try_recv().unwrap(), ElicitationAction::Decline);
        assert_eq!(
            t.events.take(),
            [("elicitation://resolved".into(), json!({ "id": "e1" }))]
        );
        assert!(resolve(&t.ctx, "e1", ElicitationAnswer::Decline).is_err());
        assert!(t.events.take().is_empty());
    }

    #[test]
    fn cancelling_a_turn_dismisses_only_its_own_threads_forms() {
        let t = crate::app_context::tests::test_context();
        let mut mine = pend(&t.ctx, "e1", "t1");
        let mut other = pend(&t.ctx, "e2", "t2");
        cancel_pending_elicitations(&t.ctx, "t1");
        assert_eq!(mine.try_recv().unwrap(), ElicitationAction::Cancel);
        assert!(other.try_recv().is_err());
        assert_eq!(
            t.events.take(),
            [("elicitation://resolved".into(), json!({ "id": "e1" }))]
        );
    }
}
