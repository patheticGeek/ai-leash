//! The phone's link to a desktop AI Leash. Everything is in Kotlin
//! (`android/`): the connection has to outlive the webview and this library,
//! so an Android foreground service owns it. The frontend calls the plugin's
//! commands directly (`apps/mobile/src/link/nativeLink.ts`), except the ones
//! in `on_screen`.

use tauri::{
    plugin::{Builder, TauriPlugin},
    Runtime,
};

/// The commands that open or close something on the screen that called them.
/// Called directly, Kotlin gets the app's first activity whichever one the
/// call came from; only a call made here for a webview brings its own.
#[cfg(target_os = "android")]
mod on_screen {
    use serde_json::{json, Value};
    use tauri::{command, plugin::PluginHandle, Manager, Result, Runtime, Webview};

    pub struct HostLink<R: Runtime>(pub PluginHandle<R>);

    async fn run<R: Runtime>(webview: Webview<R>, command: &str, args: Value) -> Result<()> {
        let link = webview.state::<HostLink<R>>();
        link.0
            .run_mobile_plugin_with_webview_async::<Option<Value>>(&webview, command, args)
            .await?;
        Ok(())
    }

    #[command]
    pub async fn request_access<R: Runtime>(webview: Webview<R>) -> Result<()> {
        run(webview, "requestAccess", json!({})).await
    }

    #[command]
    pub async fn open_system_setting<R: Runtime>(webview: Webview<R>, key: String) -> Result<()> {
        run(webview, "openSystemSetting", json!({ "key": key })).await
    }

    #[command]
    pub async fn open_url<R: Runtime>(webview: Webview<R>, url: String) -> Result<()> {
        run(webview, "openUrl", json!({ "url": url })).await
    }

    /// What came of it, as `takePhoto` in Kotlin has it.
    #[command]
    pub async fn take_photo<R: Runtime>(webview: Webview<R>) -> Result<Value> {
        let link = webview.state::<HostLink<R>>();
        Ok(link
            .0
            .run_mobile_plugin_with_webview_async(&webview, "takePhoto", json!({}))
            .await?)
    }

    #[command]
    pub async fn open_takeover<R: Runtime>(webview: Webview<R>) -> Result<()> {
        run(webview, "openTakeover", json!({})).await
    }

    #[command]
    pub async fn close_takeover<R: Runtime>(webview: Webview<R>) -> Result<()> {
        run(webview, "closeTakeover", json!({})).await
    }
}

pub fn init<R: Runtime>() -> TauriPlugin<R> {
    let builder = Builder::new("host-link");
    // The rest aren't in here, so Tauri passes them on to Kotlin.
    #[cfg(target_os = "android")]
    let builder = builder.invoke_handler(tauri::generate_handler![
        on_screen::request_access,
        on_screen::open_system_setting,
        on_screen::open_url,
        on_screen::take_photo,
        on_screen::open_takeover,
        on_screen::close_takeover,
    ]);
    builder
        .setup(|_app, _api| {
            #[cfg(target_os = "android")]
            {
                let handle = _api.register_android_plugin(
                    "dev.patheticgeek.aileash.hostlink",
                    "HostLinkPlugin",
                )?;
                tauri::Manager::manage(_app, on_screen::HostLink(handle));
            }
            Ok(())
        })
        .build()
}
