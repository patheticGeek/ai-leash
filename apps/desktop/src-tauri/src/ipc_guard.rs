//! Commands are for the app's own webview. Tauri checks its capabilities only
//! for plugin commands and for pages on another origin, so an app command from
//! a page Tauri takes for local (the dev server's address, a custom scheme)
//! would run whichever webview it came from.

use tauri::{ipc::Invoke, Runtime};

/// The webview the app's frontend runs in (`tauri.conf.json`'s only window).
pub const MAIN: &str = "main";

/// `handler`, for the main webview only.
pub fn main_only<R: Runtime>(
    handler: impl Fn(Invoke<R>) -> bool + Send + Sync + 'static,
) -> impl Fn(Invoke<R>) -> bool + Send + Sync + 'static {
    move |invoke| {
        if invoke.message.webview_ref().label() != MAIN {
            invoke
                .resolver
                .reject("Commands can't be called from this webview.");
            return true;
        }
        handler(invoke)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tauri::{
        ipc::{CallbackFn, InvokeBody},
        test::{get_ipc_response, mock_builder, mock_context, noop_assets, INVOKE_KEY},
        webview::InvokeRequest,
        WebviewWindowBuilder,
    };

    #[tauri::command]
    fn secret() -> &'static str {
        "the secret"
    }

    #[test]
    fn only_the_main_webview_can_call_a_command() {
        let app = mock_builder()
            .invoke_handler(main_only(tauri::generate_handler![secret]))
            .build(mock_context(noop_assets()))
            .unwrap();
        let call = |label: &str| {
            let webview = WebviewWindowBuilder::new(&app, label, Default::default())
                .build()
                .unwrap();
            let request = InvokeRequest {
                cmd: "secret".into(),
                callback: CallbackFn(0),
                error: CallbackFn(1),
                // The app's own origin: Tauri itself lets this one through.
                url: "tauri://localhost".parse().unwrap(),
                body: InvokeBody::default(),
                headers: Default::default(),
                invoke_key: INVOKE_KEY.to_string(),
            };
            get_ipc_response(&webview, request).map(|body| body.deserialize::<String>().unwrap())
        };
        assert_eq!(call(MAIN), Ok("the secret".to_string()));
        for label in ["browser-1", "Main", "main2"] {
            let refused = call(label).unwrap_err();
            assert_eq!(refused, "Commands can't be called from this webview.");
        }
    }
}
