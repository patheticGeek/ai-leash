mod client;
mod ollama;
mod openai_compat;
mod wire;

pub use client::{BackendError, ModelClient, TurnRequest};

use crate::app_context::AppContext;
use crate::db;
use serde::{Deserialize, Serialize};

pub(crate) const EFFORT_LEVELS: &[&str] = &["low", "medium", "high"];

/// How to reach a native provider — built from a registry entry
/// (`backend::registry::BackendConfig`), never sent by the frontend.
#[derive(Clone, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum ProviderConfig {
    #[serde(rename_all = "camelCase")]
    Ollama {
        /// e.g. "localhost:11434", no scheme. Empty string falls back to the
        /// default (the frontend normally already fills this in, but Rust
        /// stays defensive since this crosses the IPC boundary).
        host: String,
    },
    #[serde(rename_all = "camelCase")]
    OpenAiCompatible {
        /// Full base URL, no trailing slash, no `/chat/completions` suffix.
        /// e.g. "https://api.openai.com/v1".
        base_url: String,
        /// Sent as `Authorization: Bearer {api_key}` when non-empty.
        api_key: String,
    },
}

impl ProviderConfig {
    /// The one place a provider kind is branched on — everything else talks
    /// to the returned `ModelClient`.
    pub fn client(&self) -> Box<dyn ModelClient> {
        match self {
            ProviderConfig::Ollama { host } => {
                Box::new(ollama::OllamaClient { host: host.clone() })
            }
            ProviderConfig::OpenAiCompatible { base_url, api_key } => {
                Box::new(openai_compat::OpenAiCompatClient {
                    base_url: base_url.clone(),
                    api_key: api_key.clone(),
                })
            }
        }
    }

    fn ollama_base_url(host: &str) -> String {
        let host = if host.trim().is_empty() {
            "localhost:11434"
        } else {
            host.trim()
        };
        format!("http://{host}")
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelSummary {
    pub name: String,
    pub context_length: Option<u64>,
}

/// Keeps the turn's streaming row on disk current as chunks arrive — see
/// `thread::start_streaming_assistant_message` — throttled to about two writes
/// a second (`db::StreamingWrite`). A turn that ends
/// normally or is cancelled gets its final write from
/// `db::finish_streaming_message`; one that fails mid-stream calls `flush`
/// first, so the row keeps everything that arrived. A no-op when
/// `message_id` is `None` (no resolvable project root to persist under).
/// Shared by both streaming implementations below.
struct ChunkPersister<'a> {
    ctx: &'a AppContext,
    write: db::StreamingWrite,
}

impl<'a> ChunkPersister<'a> {
    fn new(ctx: &'a AppContext, message_id: Option<i64>) -> Self {
        Self {
            ctx,
            write: db::StreamingWrite::new(message_id),
        }
    }

    fn chunk(&mut self, full_content: &str) {
        self.write.update(self.ctx.db(), full_content);
    }

    fn flush(&mut self, full_content: &str) {
        self.write.flush(self.ctx.db(), full_content);
    }
}

/// What a parsed line wants emitted — kept separate from the actual
/// `ctx.emit(...)` calls so the parsing/accumulation logic is pure and
/// unit-testable without an `AppContext`. Shared by both streaming
/// implementations below (Ollama's NDJSON and the OpenAI-compatible SSE
/// parser each produce this same shape).
#[derive(Default)]
struct LineEffects {
    chunk: Option<String>,
    thinking: Option<String>,
    parse_error: Option<String>,
}

fn emit_line_effects(
    ctx: &AppContext,
    chunk_event: &str,
    thinking_event: &str,
    error_event: &str,
    effects: LineEffects,
) {
    if let Some(c) = effects.chunk {
        let _ = ctx.emit(chunk_event, &c);
    }
    if let Some(t) = effects.thinking {
        let _ = ctx.emit(thinking_event, &t);
    }
    if let Some(e) = effects.parse_error {
        let _ = ctx.emit(error_event, &e);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn provider_config_serde_matches_frontend_wire_shape() {
        let ollama = ProviderConfig::Ollama {
            host: "localhost:11434".into(),
        };
        let v = serde_json::to_value(&ollama).unwrap();
        assert_eq!(
            v,
            serde_json::json!({"kind": "ollama", "host": "localhost:11434"})
        );

        let openai = ProviderConfig::OpenAiCompatible {
            base_url: "https://api.openai.com/v1".into(),
            api_key: "sk-test".into(),
        };
        let v = serde_json::to_value(&openai).unwrap();
        assert_eq!(
            v,
            serde_json::json!({"kind": "openAiCompatible", "baseUrl": "https://api.openai.com/v1", "apiKey": "sk-test"})
        );
    }

    #[test]
    fn line_effects_go_out_on_their_own_events() {
        let t = crate::app_context::tests::test_context();
        let send = |effects| emit_line_effects(&t.ctx, "chunk", "thinking", "error", effects);
        send(LineEffects {
            chunk: Some("Hi".into()),
            thinking: Some("Hmm".into()),
            parse_error: None,
        });
        send(LineEffects::default());
        send(LineEffects {
            parse_error: Some("bad line".into()),
            ..Default::default()
        });
        assert_eq!(
            t.events.take(),
            [
                ("chunk".to_string(), serde_json::json!("Hi")),
                ("thinking".to_string(), serde_json::json!("Hmm")),
                ("error".to_string(), serde_json::json!("bad line")),
            ]
        );
    }
}
