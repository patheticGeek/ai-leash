//! The host API for the window: `ai_leash_core::host` over Tauri's IPC.
//! Everything both the window and a phone can do goes through these, not
//! through a command of its own.
//!
//! `page` is the name the loaded page gave itself, and `channel` the one
//! channel everything for it goes through, the answers too. That keeps them in
//! order: Tauri fetches a message of 8 KB or more, so something sent after it
//! by another way can overtake it.
//!
//! None of them is `async`, so that they run in the order they were called.
//! They only pass things on.

use ai_leash_core::app_context::AppContext;
use ai_leash_core::host::{Caller, Connection, Page};
use ai_leash_protocol::envelope::{Request, Subscribe};
use tauri::ipc::{Channel, InvokeResponseBody, JavaScriptChannelId};
use tauri::{Runtime, State, Webview};

/// `channel` stays an id until there's a new page: a `Channel` closes the
/// page's end when it's dropped, so one per call would.
fn connect<R: Runtime>(
    ctx: &AppContext,
    channel: &JavaScriptChannelId,
    webview: Webview<R>,
) -> Connection {
    let channel: Channel = channel.channel_on(webview);
    Connection::new(ctx, Caller::Window, move |message| {
        let _ = channel.send(InvokeResponseBody::Json(message));
    })
}

#[tauri::command]
pub fn host_request<R: Runtime>(
    ctx: State<'_, AppContext>,
    loaded: State<'_, Page>,
    webview: Webview<R>,
    page: String,
    channel: JavaScriptChannelId,
    request: Request,
) {
    let connect = || connect(&ctx, &channel, webview);
    loaded.with(page, connect, |connection| connection.request(request));
}

#[tauri::command]
pub fn host_subscribe<R: Runtime>(
    ctx: State<'_, AppContext>,
    loaded: State<'_, Page>,
    webview: Webview<R>,
    page: String,
    channel: JavaScriptChannelId,
    subscribe: Subscribe,
) {
    let connect = || connect(&ctx, &channel, webview);
    loaded.with(page, connect, |connection| connection.subscribe(subscribe));
}

#[tauri::command]
pub fn host_unsubscribe(loaded: State<'_, Page>, page: String, id: String) {
    loaded.with_loaded(&page, |connection| connection.unsubscribe(&id));
}

/// The page has taken this many messages so far.
#[tauri::command]
pub fn host_ack(loaded: State<'_, Page>, page: String, taken: u64) {
    loaded.with_loaded(&page, |connection| connection.ack(taken));
}

#[cfg(test)]
mod tests {
    use super::*;
    use ai_leash_core::db::Db;
    use ai_leash_core::event_sink::EventSink;
    use ai_leash_core::notifications::{Notification, Notifier};
    use ai_leash_core::paths::AppPaths;
    use ai_leash_core::state::AppState;
    use serde_json::{json, Value};
    use std::sync::{mpsc, Arc, Mutex};
    use std::time::Duration;
    use tauri::ipc::{CallbackFn, InvokeBody};
    use tauri::test::{get_ipc_response, mock_builder, mock_context, noop_assets, INVOKE_KEY};
    use tauri::{webview::InvokeRequest, Manager, WebviewWindowBuilder};

    struct Silent;

    impl Notifier for Silent {
        fn show(&self, _: Notification) {}
    }

    impl EventSink for Silent {
        fn emit_json(&self, _: &str, _: String) -> Result<(), String> {
            Ok(())
        }
    }

    /// Everything goes over the page's one channel, and an answer after what
    /// was told before it.
    #[test]
    fn the_window_asks_and_follows_over_ipc() {
        let folder = tempfile::tempdir().unwrap();
        let (heard, messages) = mpsc::channel();
        let heard = Mutex::new(heard);
        let app = mock_builder()
            .channel_interceptor(move |_, CallbackFn(id), index, body| {
                if let InvokeResponseBody::Json(message) = body {
                    let message: Value = serde_json::from_str(message).unwrap();
                    let _ = heard.lock().unwrap().send((id, index, message));
                }
                true
            })
            .invoke_handler(tauri::generate_handler![
                host_request,
                host_subscribe,
                host_unsubscribe,
                host_ack,
            ])
            .build(mock_context(noop_assets()))
            .unwrap();
        app.manage(Page::default());
        app.manage(AppContext::new(
            AppState::new(Db::open(folder.path().join("test.db"))),
            AppPaths::at(folder.path()),
            Arc::new(Silent),
            Arc::new(Silent),
            tauri::async_runtime::handle().inner().clone(),
        ));
        let webview = WebviewWindowBuilder::new(&app, "main", Default::default())
            .build()
            .unwrap();
        let call = |cmd: &str, body: Value| {
            let request = InvokeRequest {
                cmd: cmd.into(),
                callback: CallbackFn(0),
                error: CallbackFn(1),
                url: "tauri://localhost".parse().unwrap(),
                body: InvokeBody::Json(body),
                headers: Default::default(),
                invoke_key: INVOKE_KEY.to_string(),
            };
            get_ipc_response(&webview, request).unwrap();
        };
        let next = |index: usize| {
            let wait = Duration::from_secs(10);
            let (id, at, message) = messages.recv_timeout(wait).unwrap();
            assert_eq!((id, at), (7, index));
            message
        };

        let to = json!({ "page": "p1", "channel": "__CHANNEL__:7" });
        let with = |key: &str, value: Value| {
            let mut args = to.clone();
            args[key] = value;
            args
        };
        let subscribe = json!({ "id": "1", "topic": "projects", "params": {} });
        call("host_subscribe", with("subscribe", subscribe));
        let state = json!({ "type": "event", "id": "1", "state": { "projects": [] } });
        assert_eq!(next(0), state);
        call("host_ack", json!({ "page": "p1", "taken": 1 }));

        let params = json!({ "rootPath": folder.path() });
        let request = json!({ "id": "2", "method": "projects.add", "params": params });
        call("host_request", with("request", request));
        let (told, answer) = (next(1), next(2));
        assert_eq!((&told["type"], &told["id"]), (&json!("event"), &json!("1")));
        assert_eq!(
            told["events"][0]["projects"][0],
            answer["result"]["project"]
        );
        assert_eq!(
            (&answer["type"], &answer["id"]),
            (&json!("response"), &json!("2"))
        );

        call("host_unsubscribe", json!({ "page": "p1", "id": "1" }));
        let params = json!({ "projectId": answer["result"]["project"]["id"], "name": "Named" });
        let request = json!({ "id": "3", "method": "projects.rename", "params": params });
        call("host_request", with("request", request));
        assert_eq!(
            next(3),
            json!({ "type": "response", "id": "3", "result": {} })
        );
    }
}
