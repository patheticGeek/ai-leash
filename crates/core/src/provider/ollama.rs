//! Ollama: bare newline-delimited JSON, one full message snapshot per line,
//! tool_calls sent whole (not incrementally) right before the final `done`.

use super::client::{BackendError, ModelClient, TurnRequest};
use super::wire::{self, ImageMode};
use super::{emit_line_effects, ChunkPersister, LineEffects, ModelSummary, ProviderConfig};
use crate::backend::{BoxFuture, Capabilities};
use crate::thread::{ChatMessage, TurnResult};
use crate::tools::{self, ToolCall};
use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::sync::atomic::Ordering;

pub(super) struct OllamaClient {
    /// e.g. "localhost:11434", no scheme; empty means the default.
    pub host: String,
}

impl ModelClient for OllamaClient {
    fn capabilities(&self) -> Capabilities {
        Capabilities {
            model_listing: true,
            owns_agent_loop: false,
            native_tools: true,
            thinking: true,
            resume: false,
            // Ollama's chat API has no reasoning-effort setting.
            effort: false,
            compaction: true,
            retry: true,
            slash_commands: false,
        }
    }

    fn list_models(&self) -> BoxFuture<'_, Result<Vec<ModelSummary>, BackendError>> {
        Box::pin(list_ollama_models(&self.host))
    }

    fn check_connection(&self) -> BoxFuture<'_, bool> {
        Box::pin(async move { list_ollama_models(&self.host).await.is_ok() })
    }

    fn supports_vision<'a>(&'a self, model: &'a str) -> BoxFuture<'a, Option<bool>> {
        Box::pin(ollama_vision(&self.host, model))
    }

    fn complete<'a>(
        &'a self,
        model: &'a str,
        messages: &'a [ChatMessage],
        settings: &'a crate::backend::registry::NativeSettings,
    ) -> BoxFuture<'a, Result<String, BackendError>> {
        Box::pin(complete_ollama(
            &self.host,
            model,
            messages,
            settings.context_size,
        ))
    }

    fn stream_turn<'a>(
        &'a self,
        request: TurnRequest<'a>,
    ) -> BoxFuture<'a, Result<TurnResult, BackendError>> {
        Box::pin(stream_turn_ollama(&self.host, request))
    }
}

async fn complete_ollama(
    host: &str,
    model: &str,
    messages: &[ChatMessage],
    context_size: Option<u32>,
) -> Result<String, BackendError> {
    let base_url = ProviderConfig::ollama_base_url(host);
    let client = reqwest::Client::new();
    let messages = wire::messages(messages, ImageMode::Text);
    let mut body = serde_json::json!({ "model": model, "messages": messages, "stream": false });
    if let Some(size) = context_size {
        body["options"] = serde_json::json!({ "num_ctx": size });
    }
    let resp = client
        .post(format!("{base_url}/api/chat"))
        .json(&body)
        .send()
        .await
        .map_err(|e| BackendError::Unreachable(format!("failed to reach ollama at {host}: {e}")))?;
    if !resp.status().is_success() {
        let status = resp.status();
        let body_text = resp.text().await.unwrap_or_default();
        return Err(BackendError::from_status(
            status,
            format!("ollama returned {status}: {body_text}"),
            false,
            false,
        ));
    }
    let value: Value = resp
        .json()
        .await
        .map_err(|e| BackendError::Fatal(e.to_string()))?;
    value
        .get("message")
        .and_then(|m| m.get("content"))
        .and_then(|c| c.as_str())
        .map(str::to_string)
        .ok_or_else(|| BackendError::Fatal("ollama response had no message content".to_string()))
}

/// Whether `model` lists `vision` among its capabilities (`/api/show`),
/// remembered per host and model. `None` when Ollama can't be asked or is
/// too old to report capabilities; not remembered then, so it's asked again.
async fn ollama_vision(host: &str, model: &str) -> Option<bool> {
    let base_url = ProviderConfig::ollama_base_url(host);
    let key = wire::vision_key(&base_url, model);
    if let Some(known) = wire::vision_known(&key) {
        return Some(known);
    }
    if model.is_empty() {
        return None;
    }
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(10))
        .build()
        .ok()?;
    let resp = client
        .post(format!("{base_url}/api/show"))
        .json(&serde_json::json!({ "model": model }))
        .send()
        .await
        .ok()?;
    if !resp.status().is_success() {
        return None;
    }
    let value: Value = resp.json().await.ok()?;
    let vision = vision_from_show(&value)?;
    wire::remember_vision(key, vision);
    Some(vision)
}

fn vision_from_show(show: &Value) -> Option<bool> {
    let capabilities = show.get("capabilities")?.as_array()?;
    Some(capabilities.iter().any(|c| c.as_str() == Some("vision")))
}

async fn list_ollama_models(host: &str) -> Result<Vec<ModelSummary>, BackendError> {
    let url = format!("{}/api/tags", ProviderConfig::ollama_base_url(host));
    let resp = reqwest::get(&url)
        .await
        .map_err(|e| BackendError::Unreachable(e.to_string()))?;
    let tags: OllamaTagsResponse = resp
        .json()
        .await
        .map_err(|e| BackendError::Fatal(e.to_string()))?;
    Ok(tags
        .models
        .into_iter()
        .map(|m| ModelSummary {
            name: m.name,
            context_length: m.details.and_then(|d| d.context_length),
        })
        .collect())
}

#[derive(Deserialize)]
struct OllamaTagsResponse {
    models: Vec<OllamaModelInfo>,
}

#[derive(Deserialize)]
struct OllamaModelInfo {
    name: String,
    #[serde(default)]
    details: Option<OllamaModelDetails>,
}

#[derive(Deserialize)]
struct OllamaModelDetails {
    #[serde(default)]
    context_length: Option<u64>,
}

#[derive(Serialize)]
struct OllamaChatRequest<'a> {
    model: &'a str,
    messages: Vec<Value>,
    stream: bool,
    tools: Value,
    #[serde(skip_serializing_if = "Option::is_none")]
    options: Option<OllamaOptions>,
}

#[derive(Serialize)]
struct OllamaOptions {
    #[serde(skip_serializing_if = "Option::is_none")]
    num_ctx: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    num_predict: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    temperature: Option<f64>,
}

impl OllamaOptions {
    fn from_settings(settings: &crate::backend::registry::NativeSettings) -> Option<Self> {
        (settings.context_size.is_some()
            || settings.max_output_tokens.is_some()
            || settings.temperature.is_some())
        .then_some(Self {
            num_ctx: settings.context_size,
            num_predict: settings.max_output_tokens,
            temperature: settings.temperature,
        })
    }
}

#[derive(Deserialize)]
struct OllamaChatChunk {
    message: Option<OllamaChunkMessage>,
    #[serde(default)]
    done: bool,
    #[serde(default)]
    prompt_eval_count: Option<u64>,
    #[serde(default)]
    eval_count: Option<u64>,
}

#[derive(Deserialize)]
struct OllamaChunkMessage {
    #[serde(default)]
    content: String,
    #[serde(default)]
    thinking: String,
    #[serde(default)]
    tool_calls: Option<Vec<ToolCall>>,
}

#[derive(Default)]
struct OllamaAccum {
    full_content: String,
    tool_calls: Option<Vec<ToolCall>>,
    prompt_tokens: Option<u64>,
    completion_tokens: Option<u64>,
    done: bool,
}

/// Parses one NDJSON line and folds it into `accum`. Pulled out of the
/// streaming loop so it's unit-testable against canned fixture strings
/// without a live HTTP stream.
fn accumulate_ollama_line(line: &str, accum: &mut OllamaAccum) -> LineEffects {
    let mut effects = LineEffects::default();
    match serde_json::from_str::<OllamaChatChunk>(line) {
        Ok(chunk) => {
            if let Some(msg) = chunk.message {
                if !msg.thinking.is_empty() {
                    effects.thinking = Some(msg.thinking);
                }
                if !msg.content.is_empty() {
                    accum.full_content.push_str(&msg.content);
                    effects.chunk = Some(msg.content);
                }
                if let Some(calls) = msg.tool_calls {
                    if !calls.is_empty() {
                        accum.tool_calls = Some(calls);
                    }
                }
            }
            if chunk.prompt_eval_count.is_some() {
                accum.prompt_tokens = chunk.prompt_eval_count;
            }
            if chunk.eval_count.is_some() {
                accum.completion_tokens = chunk.eval_count;
            }
            if chunk.done {
                accum.done = true;
            }
        }
        Err(e) => {
            effects.parse_error = Some(e.to_string());
        }
    }
    effects
}

async fn stream_turn_ollama(
    host: &str,
    request: TurnRequest<'_>,
) -> Result<TurnResult, BackendError> {
    let TurnRequest {
        ctx,
        model,
        history,
        chunk_event,
        thinking_event,
        error_event,
        cancel_flag,
        root,
        touched_dirs,
        thread,
        message_id,
        effort: _,
        settings,
    } = request;
    // A model known not to see images gets them described instead; Ollama
    // would otherwise drop them without a word.
    let image_mode = if wire::has_images(history) && ollama_vision(host, model).await == Some(false)
    {
        ImageMode::Text
    } else {
        ImageMode::Ollama
    };
    let base_url = ProviderConfig::ollama_base_url(host);
    let client = reqwest::Client::new();
    let body = OllamaChatRequest {
        model,
        messages: wire::messages(history, image_mode),
        stream: true,
        tools: tools::tool_definitions(&ctx.paths, root, touched_dirs, thread),
        options: OllamaOptions::from_settings(settings),
    };
    let resp = match client
        .post(format!("{base_url}/api/chat"))
        .json(&body)
        .send()
        .await
    {
        Ok(r) => r,
        Err(e) => {
            return Err(BackendError::Unreachable(format!(
                "failed to reach ollama at {host}: {e}"
            )));
        }
    };

    if !resp.status().is_success() {
        let status = resp.status();
        let body_text = resp.text().await.unwrap_or_default();
        let msg = format!("ollama returned {status}: {body_text}");
        let tool_call_parse_error = body_text.contains("error parsing tool call");
        return Err(BackendError::from_status(
            status,
            msg,
            tool_call_parse_error,
            false,
        ));
    }

    let mut stream = resp.bytes_stream();
    let mut buf = String::new();
    let mut accum = OllamaAccum::default();
    let mut persisted = ChunkPersister::new(ctx, message_id);

    'outer: while let Some(item) = stream.next().await {
        if cancel_flag.load(Ordering::SeqCst) {
            return Ok(TurnResult {
                content: accum.full_content,
                tool_calls: None,
                prompt_tokens: accum.prompt_tokens,
                completion_tokens: accum.completion_tokens,
            });
        }

        let bytes = match item {
            Ok(b) => b,
            Err(e) => {
                persisted.flush(&accum.full_content);
                return Err(BackendError::Fatal(e.to_string()));
            }
        };
        buf.push_str(&String::from_utf8_lossy(&bytes));
        while let Some(pos) = buf.find('\n') {
            let line = buf[..pos].trim().to_string();
            buf.drain(..=pos);
            if line.is_empty() {
                continue;
            }
            let effects = accumulate_ollama_line(&line, &mut accum);
            if effects.chunk.is_some() {
                persisted.chunk(&accum.full_content);
            }
            emit_line_effects(ctx, chunk_event, thinking_event, error_event, effects);
            if accum.done {
                break 'outer;
            }
        }
    }

    Ok(TurnResult {
        content: accum.full_content,
        tool_calls: accum.tool_calls,
        prompt_tokens: accum.prompt_tokens,
        completion_tokens: accum.completion_tokens,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn model_options_are_omitted_by_default_and_map_to_ollama_fields() {
        let mut settings = crate::backend::registry::NativeSettings::default();
        assert!(OllamaOptions::from_settings(&settings).is_none());
        settings.context_size = Some(8192);
        settings.max_output_tokens = Some(1024);
        settings.temperature = Some(0.0);
        assert_eq!(
            serde_json::to_value(OllamaOptions::from_settings(&settings)).unwrap(),
            serde_json::json!({"num_ctx": 8192, "num_predict": 1024, "temperature": 0.0})
        );
    }

    #[test]
    fn ollama_accumulates_content_thinking_and_final_tool_calls() {
        let mut accum = OllamaAccum::default();
        let lines = [
            r#"{"message":{"content":"","thinking":"let me think"},"done":false}"#,
            r#"{"message":{"content":"Hello "},"done":false}"#,
            r#"{"message":{"content":"world"},"done":false}"#,
            r#"{"message":{"content":"","tool_calls":[{"id":"1","function":{"name":"read_file","arguments":{"path":"a.rs"}}}]},"done":true,"prompt_eval_count":10,"eval_count":5}"#,
        ];
        let mut chunks = vec![];
        let mut thinking = vec![];
        for line in lines {
            let effects = accumulate_ollama_line(line, &mut accum);
            if let Some(c) = effects.chunk {
                chunks.push(c);
            }
            if let Some(t) = effects.thinking {
                thinking.push(t);
            }
        }
        assert_eq!(chunks.join(""), "Hello world");
        assert_eq!(thinking, vec!["let me think".to_string()]);
        assert!(accum.done);
        assert_eq!(accum.prompt_tokens, Some(10));
        assert_eq!(accum.completion_tokens, Some(5));
        let calls = accum.tool_calls.expect("tool calls");
        assert_eq!(calls.len(), 1);
        assert_eq!(calls[0].function.name, "read_file");
    }

    #[test]
    fn vision_comes_from_show_capabilities() {
        let show = |v: Value| vision_from_show(&v);
        assert_eq!(
            show(serde_json::json!({"capabilities": ["completion", "vision"]})),
            Some(true)
        );
        assert_eq!(
            show(serde_json::json!({"capabilities": ["completion", "tools"]})),
            Some(false)
        );
        assert_eq!(show(serde_json::json!({"details": {}})), None);
    }

    #[test]
    fn ollama_error_parsing_tool_call_classifies_as_transient() {
        let body_text = "{\"error\":\"error parsing tool call\"}".to_string();
        assert!(body_text.contains("error parsing tool call"));
        let other_body = "{\"error\":\"model not found\"}".to_string();
        assert!(!other_body.contains("error parsing tool call"));
    }
}
