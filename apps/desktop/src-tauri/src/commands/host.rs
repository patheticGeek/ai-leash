//! The host API for the window: `ai_leash_core::host` over Tauri's IPC.
//! Everything both the window and a phone can do goes through these, not
//! through a command of its own.

use ai_leash_core::app_context::AppContext;
use ai_leash_core::host::{self, Caller, Connection};
use ai_leash_protocol::envelope::{HostError, Request, Subscribe};
use serde_json::Value;
use std::sync::Mutex;
use tauri::ipc::{Channel, InvokeResponseBody, JavaScriptChannelId};
use tauri::{Runtime, State, Webview};

/// The page that's loaded, by the name it gave itself, and what it follows.
/// Another one means that the window was reloaded: what the old one followed
/// ends there.
#[derive(Default)]
pub struct Page(Mutex<Option<(String, Connection)>>);

impl Page {
    /// Does `work` with the connection of `page`, made if it's new.
    fn with<R: Runtime>(
        &self,
        ctx: &AppContext,
        page: String,
        channel: &JavaScriptChannelId,
        webview: Webview<R>,
        work: impl FnOnce(&Connection),
    ) {
        let mut loaded = self.0.lock().unwrap();
        if loaded.as_ref().is_none_or(|(name, _)| *name != page) {
            let channel: Channel = channel.channel_on(webview);
            let connection = Connection::new(ctx, Caller::Window, move |message| {
                let _ = channel.send(InvokeResponseBody::Json(message));
            });
            *loaded = Some((page, connection));
        }
        if let Some((_, connection)) = &*loaded {
            work(connection);
        }
    }
}

#[tauri::command]
pub async fn host_request(
    ctx: State<'_, AppContext>,
    request: Request,
) -> Result<Value, HostError> {
    host::answer(&ctx, &Caller::Window, request).await
}

/// `channel`: where everything `page` follows goes.
#[tauri::command]
pub fn host_subscribe<R: Runtime>(
    ctx: State<'_, AppContext>,
    loaded: State<'_, Page>,
    webview: Webview<R>,
    page: String,
    channel: JavaScriptChannelId,
    subscribe: Subscribe,
) {
    loaded.with(&ctx, page, &channel, webview, |connection| {
        connection.subscribe(subscribe);
    });
}

#[tauri::command]
pub fn host_unsubscribe(loaded: State<'_, Page>, page: String, id: String) {
    if let Some((name, connection)) = &*loaded.0.lock().unwrap() {
        if *name == page {
            connection.unsubscribe(&id);
        }
    }
}
