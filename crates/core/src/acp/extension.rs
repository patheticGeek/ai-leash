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

/// Whether the agent turns its own tools off for ours of the kind `what`. It
/// says so (`replaces`) for the kinds that came after `"subAgents"` and
/// `"messaging"`, which any agent that reads `clientProvides` takes.
pub(super) fn replaces(meta: Option<&v2::Meta>, what: &str) -> bool {
    meta.and_then(|m| m.get(NAMESPACE))
        .and_then(|ours| ours.get("replaces")?.as_array())
        .is_some_and(|kinds| kinds.iter().any(|kind| kind == what))
}

/// Our `session/new` / `session/resume` `_meta`, if it says anything:
/// - `systemPromptIncludes: ["projectInstructions"]`: the system prompt
///   already carries the project's instruction files, so the agent
///   shouldn't load its own copy;
/// - `clientProvides`: tools the thread has from us that replace the agent's
///   own (`"subAgents"`, `"messaging"`, `"fileEdits"`), so the agent turns its own off;
///   offered both, the model sometimes picks the built-in one, whatever the
///   prompt says.
pub(super) fn setup_meta(includes_instructions: bool, provides: &[&str]) -> Option<v2::Meta> {
    let mut ours = serde_json::Map::new();
    if includes_instructions {
        ours.insert(
            "systemPromptIncludes".into(),
            json!(["projectInstructions"]),
        );
    }
    if !provides.is_empty() {
        ours.insert("clientProvides".into(), json!(provides));
    }
    if ours.is_empty() {
        return None;
    }
    let mut meta = v2::Meta::new();
    meta.insert(NAMESPACE.into(), serde_json::Value::Object(ours));
    Some(meta)
}

/// `meta` with our `seedHistory` added: the thread's earlier history for a
/// new session (`thread::history::seed_entries`), when there is some.
pub(super) fn with_seed(
    meta: Option<v2::Meta>,
    seed: Option<&[serde_json::Value]>,
) -> Option<v2::Meta> {
    let Some(seed) = seed else { return meta };
    let mut meta = meta.unwrap_or_default();
    let ours = meta
        .entry(NAMESPACE)
        .or_insert_with(|| serde_json::Value::Object(Default::default()));
    if let Some(ours) = ours.as_object_mut() {
        ours.insert(
            "seedHistory".into(),
            serde_json::Value::Array(seed.to_vec()),
        );
    }
    Some(meta)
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
    fn an_agent_says_what_else_it_gives_up() {
        let ad = meta(json!({ NAMESPACE: { "replaces": ["fileEdits"] } }));
        assert!(replaces(Some(&ad), "fileEdits"));
        assert!(!replaces(Some(&ad), "browser"));
        let without = meta(json!({ NAMESPACE: { "sessionSetup": ["clientProvides"] } }));
        assert!(!replaces(Some(&without), "fileEdits"));
        assert!(!replaces(None, "fileEdits"));
    }

    #[test]
    fn the_setup_meta_says_only_what_applies() {
        assert!(setup_meta(false, &[]).is_none());
        let value = |m: Option<v2::Meta>| serde_json::Value::Object(m.unwrap());
        assert_eq!(
            value(setup_meta(true, &[])),
            json!({ NAMESPACE: { "systemPromptIncludes": ["projectInstructions"] } })
        );
        assert_eq!(
            value(setup_meta(false, &["subAgents", "messaging"])),
            json!({ NAMESPACE: { "clientProvides": ["subAgents", "messaging"] } })
        );
        assert_eq!(
            value(setup_meta(true, &["subAgents"])),
            json!({ NAMESPACE: {
                "systemPromptIncludes": ["projectInstructions"],
                "clientProvides": ["subAgents"],
            } })
        );
    }
}
