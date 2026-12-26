use crate::app_context::AppContext;
use crate::prompts;
use crate::state::AppState;
use agent_client_protocol::v1::schema::{
    CreateElicitationRequest, ElicitationAcceptAction, ElicitationAction, ElicitationContentValue,
    ElicitationMode,
};
use agent_client_protocol::v2::schema as v2;
use ai_leash_protocol::prompts::{ElicitationRequest, QuestionAnswer};
use serde_json::json;
use std::collections::BTreeMap;
use uuid::Uuid;

/// The user's answer as ACP has it. `None`: a form can't hold that.
pub(crate) fn action(answer: QuestionAnswer) -> Option<ElicitationAction> {
    Some(match answer {
        QuestionAnswer::Accept { content } => {
            let content: BTreeMap<String, ElicitationContentValue> =
                serde_json::from_value(content.into()).ok()?;
            ElicitationAction::Accept(ElicitationAcceptAction::new().content(content))
        }
        QuestionAnswer::Decline => ElicitationAction::Decline,
        QuestionAnswer::Cancel => ElicitationAction::Cancel,
        QuestionAnswer::Unknown => return None,
    })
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

/// Shows the form and waits for its answer. Without one it's a dismissal, the
/// protocol's "no choice made".
pub(crate) async fn ask(
    ctx: &AppContext,
    thread_id: &str,
    message: String,
    schema: serde_json::Value,
) -> ElicitationAction {
    crate::notifications::on_ask(ctx, thread_id);
    let request = ElicitationRequest {
        id: Uuid::new_v4().to_string(),
        thread_id: thread_id.to_string(),
        owner_thread_id: crate::commands::owner_thread_id(&ctx.state, thread_id),
        agent_label: agent_label(&ctx.state, thread_id),
        message,
        schema,
    };
    let answer = prompts::ask_question(ctx, request).await;
    answer.unwrap_or(ElicitationAction::Cancel)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::backend::registry::{BackendConfig, BackendKind};
    use ai_leash_protocol::prompts::Prompt;

    #[test]
    fn accept_answer_carries_typed_content() {
        let answer: QuestionAnswer = serde_json::from_value(json!({
            "action": "accept",
            "content": { "name": "x", "count": 3, "ratio": 0.5, "on": true, "tags": ["a", "b"] },
        }))
        .unwrap();
        let Some(ElicitationAction::Accept(accept)) = action(answer) else {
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
    fn a_form_is_only_answered_with_what_it_can_hold() {
        let read = |answer| action(serde_json::from_value(answer).unwrap());
        let decline = read(json!({ "action": "decline" }));
        assert_eq!(decline, Some(ElicitationAction::Decline));
        let cancel = read(json!({ "action": "cancel" }));
        assert_eq!(cancel, Some(ElicitationAction::Cancel));
        assert_eq!(read(json!({ "action": "postpone" })), None);
        let nested = json!({ "action": "accept", "content": { "q0": { "a": 1 } } });
        assert_eq!(read(nested), None);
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

    /// The request for a form asked by `ask`, which is then dismissed.
    async fn shown<F: std::future::Future>(
        t: &crate::app_context::tests::TestContext,
        ask: F,
    ) -> serde_json::Value {
        let request = async {
            loop {
                if let Some(Prompt::Question { request }) = t.ctx.state.prompts.list().pop() {
                    prompts::cancel_questions(&t.ctx, "t1");
                    return serde_json::to_value(request).unwrap();
                }
                tokio::task::yield_now().await;
            }
        };
        tokio::join!(ask, request).1
    }

    /// What ACP's own types don't know (`_meta`) and what's easy to lose
    /// (an option's description) reach whoever shows it.
    #[tokio::test]
    async fn a_form_is_shown_as_the_agent_sent_it() {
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
}
