//! AI Leash's own ACP extension, client side: the reverse-DNS namespace
//! (`sh.pgd.ai-leash`, from ai-leash.pgd.sh) our adapters advertise under
//! `capabilities._meta` and read from request `_meta`. Agent-neutral: a
//! field is used only when the agent advertises it, whoever the agent is,
//! and plain ACP agents never see it.

use crate::profiles::AgentProfile;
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

/// Our `session/new` / `session/resume` `_meta`, if it says anything:
/// - `systemPromptIncludes: ["projectInstructions"]`: the system prompt
///   already carries the project's instruction files, so the agent
///   shouldn't load its own copy;
/// - `clientProvides`: tools the chat has from us that replace the agent's
///   own (`"subAgents"`, `"messaging"`), so the agent turns its own off;
///   offered both, the model sometimes picks the built-in one, whatever the
///   prompt says;
/// - `profiles`: the agent profiles (`crate::profiles`), which the agent
///   offers as its `agent` config option, Default and its own Planner aside.
pub(super) fn setup_meta(
    includes_instructions: bool,
    provides: &[&str],
    profiles: &[AgentProfile],
) -> Option<v2::Meta> {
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
    if !profiles.is_empty() {
        ours.insert("profiles".into(), json!(profiles));
    }
    if ours.is_empty() {
        return None;
    }
    let mut meta = v2::Meta::new();
    meta.insert(NAMESPACE.into(), serde_json::Value::Object(ours));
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
    fn the_setup_meta_says_only_what_applies() {
        assert!(setup_meta(false, &[], &[]).is_none());
        let value = |m: Option<v2::Meta>| serde_json::Value::Object(m.unwrap());
        assert_eq!(
            value(setup_meta(true, &[], &[])),
            json!({ NAMESPACE: { "systemPromptIncludes": ["projectInstructions"] } })
        );
        assert_eq!(
            value(setup_meta(false, &["subAgents", "messaging"], &[])),
            json!({ NAMESPACE: { "clientProvides": ["subAgents", "messaging"] } })
        );
        assert_eq!(
            value(setup_meta(true, &["subAgents"], &[])),
            json!({ NAMESPACE: {
                "systemPromptIncludes": ["projectInstructions"],
                "clientProvides": ["subAgents"],
            } })
        );
        let tester = AgentProfile {
            name: "tester".into(),
            description: None,
            instructions: "Test.".into(),
            tools: None,
            disallowed_tools: None,
            model: Some("m".into()),
            effort: None,
            source: "project",
        };
        assert_eq!(
            value(setup_meta(false, &[], &[tester])),
            json!({ NAMESPACE: { "profiles": [{
                "name": "tester",
                "instructions": "Test.",
                "model": "m",
                "source": "project",
            }] } })
        );
    }
}
