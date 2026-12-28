//! Lets external ACP agent subprocesses call a handful of AI Leash's own
//! tools (sub-agent delegation, Actions, memory, skills) that they'd otherwise have no
//! way to reach — see `client` (the `--mcp-bridge` subprocess entry point,
//! spoken to by the ACP agent as a stdio MCP server) and `server` (the
//! listener inside the main process that `client` relays sub-agent tool
//! calls back into).

pub mod client;
pub mod server;

use serde::{Deserialize, Serialize};
use serde_json::Value;

pub const PORT_ENV: &str = "AI_LEASH_MCP_PORT";
pub const TOKEN_ENV: &str = "AI_LEASH_MCP_TOKEN";
pub const THREAD_ID_ENV: &str = "AI_LEASH_THREAD_ID";
pub const PROJECT_ROOT_ENV: &str = "AI_LEASH_PROJECT_ROOT";
/// The thread's `ThreadContext` as JSON, for the guidance's "This thread"
/// section — the bridge process has no database of its own.
pub const THREAD_CONTEXT_ENV: &str = "AI_LEASH_THREAD_CONTEXT";

#[derive(Clone)]
pub struct McpBridgeInfo {
    pub port: u16,
    pub token: String,
}

#[derive(Serialize, Deserialize)]
pub struct BridgeRequest {
    pub token: String,
    pub thread_id: String,
    pub name: String,
    pub arguments: Value,
}

/// An image as MCP has it (`ImageContent`).
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BridgeImage {
    /// Base64.
    pub data: String,
    pub mime_type: String,
}

#[derive(Serialize, Deserialize)]
#[serde(tag = "status", rename_all = "snake_case")]
pub enum BridgeResponse {
    Ok {
        result: String,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        images: Vec<BridgeImage>,
    },
    Err {
        message: String,
    },
}
