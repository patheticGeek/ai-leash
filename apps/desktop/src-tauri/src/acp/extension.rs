//! AI Leash's own ACP extension, client side: the reverse-DNS namespace
//! (`sh.pgd.ai-leash`, from ai-leash.pgd.sh) our adapters advertise under
//! `capabilities._meta` and read from request `_meta`. Agent-neutral: a
//! field is used only when the agent advertises it, whoever the agent is,
//! and plain ACP agents never see it.

use agent_client_protocol::v2::schema as v2;
use serde_json::json;

pub(super) const NAMESPACE: &str = "sh.pgd.ai-leash";

/// Whether the agent's `capabilities._meta` lists `field` among the
/// `session/new` setup fields it reads (`sessionSetup`).
pub(super) fn reads_setup_field(meta: Option<&v2::Meta>, field: &str) -> bool {
    meta.and_then(|m| m.get(NAMESPACE))
        .and_then(|ours| ours.get("sessionSetup"))
        .and_then(|fields| fields.as_array())
        .is_some_and(|fields| fields.iter().any(|f| f.as_str() == Some(field)))
}

/// `_meta` saying the system prompt already carries the project's
/// instruction files, so the agent shouldn't load its own copy.
pub(super) fn prompt_includes_instructions() -> v2::Meta {
    let mut meta = v2::Meta::new();
    meta.insert(
        NAMESPACE.into(),
        json!({ "systemPromptIncludes": ["projectInstructions"] }),
    );
    meta
}

#[cfg(test)]
mod tests {
    use super::*;

    fn meta(value: serde_json::Value) -> v2::Meta {
        value.as_object().unwrap().clone()
    }

    #[test]
    fn reads_only_advertised_setup_fields() {
        let ad = meta(json!({ NAMESPACE: { "sessionSetup": ["systemPromptIncludes"] } }));
        assert!(reads_setup_field(Some(&ad), "systemPromptIncludes"));
        assert!(!reads_setup_field(Some(&ad), "seedHistory"));
        assert!(!reads_setup_field(
            Some(&meta(json!({ "other": {} }))),
            "systemPromptIncludes"
        ));
        assert!(!reads_setup_field(None, "systemPromptIncludes"));
    }

    #[test]
    fn says_the_prompt_carries_the_instructions() {
        assert_eq!(
            serde_json::Value::Object(prompt_includes_instructions()),
            json!({ NAMESPACE: { "systemPromptIncludes": ["projectInstructions"] } })
        );
    }
}
