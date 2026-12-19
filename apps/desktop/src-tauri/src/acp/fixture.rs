//! A scripted ACP agent for tests: the client side connects to it over
//! in-memory newline-delimited JSON-RPC (`agent_client_protocol::Lines`),
//! and the agent answers each request from a script — any notifications it
//! sends first, then its response — as fixture JSON. Nothing is spawned.

use futures::channel::mpsc;
use futures::{SinkExt, StreamExt};
use serde_json::{json, Value};

/// What the scripted agent sends for one request: the lines to write, in
/// order. `Reply::Result`/`Reply::Error` become the request's response.
pub(super) enum Reply {
    Notify(&'static str, Value),
    Result(Value),
    Error(i64, &'static str),
}

/// A `session/update` notification for `session`.
pub(super) fn update(session: &str, update: Value) -> Reply {
    Reply::Notify(
        "session/update",
        json!({ "sessionId": session, "update": update }),
    )
}

/// The transport to hand `connect_with`, and the scripted agent to run
/// alongside it (`tokio::spawn` it); it resolves to the methods the client
/// sent, in order. `script` maps a request's (or notification's) method and
/// params to the agent's replies.
pub(super) fn agent(
    script: impl Fn(&str, &Value) -> Vec<Reply> + Send + 'static,
) -> (
    agent_client_protocol::Lines<
        impl futures::Sink<String, Error = std::io::Error> + Send + 'static,
        impl futures::Stream<Item = std::io::Result<String>> + Send + 'static,
    >,
    impl std::future::Future<Output = Vec<String>> + Send + 'static,
) {
    let (to_agent, mut from_client) = mpsc::unbounded::<String>();
    let (mut to_client, from_agent) = mpsc::unbounded::<String>();
    let transport = agent_client_protocol::Lines::new(
        to_agent.sink_map_err(|_| std::io::Error::other("agent gone")),
        from_agent.map(Ok),
    );
    let run = async move {
        let mut seen = Vec::new();
        while let Some(line) = from_client.next().await {
            let message: Value = serde_json::from_str(&line).expect("JSON-RPC from the client");
            let Some(method) = message["method"].as_str() else {
                continue; // a response to one of our requests
            };
            seen.push(method.to_string());
            // A notification (no id) only gets the notifications its
            // script sends back.
            let id = message.get("id").cloned();
            for reply in script(method, &message["params"]) {
                let out = match (reply, &id) {
                    (Reply::Notify(method, params), _) => {
                        json!({ "jsonrpc": "2.0", "method": method, "params": params })
                    }
                    (Reply::Result(result), Some(id)) => {
                        json!({ "jsonrpc": "2.0", "id": id, "result": result })
                    }
                    (Reply::Error(code, message), Some(id)) => json!({
                        "jsonrpc": "2.0", "id": id, "error": { "code": code, "message": message },
                    }),
                    (_, None) => continue,
                };
                if to_client.send(out.to_string()).await.is_err() {
                    return seen;
                }
            }
        }
        seen
    };
    (transport, run)
}
