mod client;
mod ollama;
mod openai_compat;
mod wire;

pub use client::{BackendError, ModelClient, TurnRequest};

use crate::thread::Reply;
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

/// What a parsed line says — kept apart from what's done with it, so the
/// parsing/accumulation logic is pure and unit-testable without an
/// `AppContext`. Shared by both streaming implementations below (Ollama's
/// NDJSON and the OpenAI-compatible SSE parser each produce this same shape).
#[derive(Default)]
struct LineEffects {
    chunk: Option<String>,
    thinking: Option<String>,
    parse_error: Option<String>,
}

impl LineEffects {
    fn apply(self, reply: &mut Reply) {
        if let Some(text) = self.chunk {
            reply.text(&text);
        }
        if let Some(text) = self.thinking {
            reply.thinking(&text);
        }
        if let Some(error) = self.parse_error {
            reply.failed(error);
        }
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
}
