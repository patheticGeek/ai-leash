//! The Browser tab's side of the shell: the browser itself is
//! `ai_leash_core::browser`, and this tells the window what it says, and does
//! for it what needs a desktop (the clipboard, a file dialog).

use crate::MAIN;
use ai_leash_core::{
    app_context::AppContext,
    browser::{Browser, BrowserEvent, Display, Options, Screen},
};
use tauri::{utils::config::FrontendDist, AppHandle, Emitter, Manager, Url};
use tauri_plugin_dialog::DialogExt;
use tokio::sync::mpsc;

/// Makes the browser there to ask for. It doesn't start before a tab goes
/// somewhere.
pub fn manage(app: &AppHandle) {
    let (events, mut heard) = mpsc::unbounded_channel();
    // Under the app's identifier, which a dev build has its own of (`lib.rs`).
    let data_dir = app
        .path()
        .app_local_data_dir()
        .expect("no folder for the app's data")
        .join("browser");
    let options = Options {
        data_dir,
        own: Vec::from_iter(app_url(app)),
        events,
        display: {
            let app = app.clone();
            Box::new(move || display(&app))
        },
        #[cfg(target_os = "linux")]
        look: crate::desktop_look::watch(),
        // There the browser sees it by itself, in headless mode too.
        #[cfg(not(target_os = "linux"))]
        look: tokio::sync::watch::channel(Default::default()).1,
    };
    let ctx = app.state::<AppContext>().inner().clone();
    let browser = Browser::new(ctx.clone(), options);
    // For the agents' tools.
    let _ = ctx.state.browser.set(browser.clone());
    app.manage(browser);
    let app = app.clone();
    ctx.spawn(async move {
        while let Some(event) = heard.recv().await {
            hear(&app, event);
        }
    });
}

/// The screen the window is on.
fn display(app: &AppHandle) -> Option<Display> {
    let monitor = app.get_webview_window(MAIN)?.current_monitor().ok()??;
    let scale = monitor.scale_factor();
    let size = monitor.size().to_logical::<f64>(scale);
    let screen = Screen {
        width: size.width.round() as u32,
        height: size.height.round() as u32,
    };
    Some(Display { screen, scale })
}

/// Ends the browser and waits until it has, so it's not left behind.
pub fn shutdown(app: &AppHandle) {
    tauri::async_runtime::block_on(app.state::<Browser>().shutdown());
}

/// The address the frontend is loaded from when that's a server: the dev one,
/// or a `frontendDist` that's a URL.
fn app_url(app: &AppHandle) -> Option<Url> {
    let build = &app.config().build;
    if tauri::is_dev() {
        return build.dev_url.clone();
    }
    match &build.frontend_dist {
        Some(FrontendDist::Url(url)) => Some(url.clone()),
        _ => None,
    }
}

fn hear(app: &AppHandle, event: BrowserEvent) {
    match event {
        BrowserEvent::Copied { text } => {
            // Where GTK and AppKit want it done.
            let _ = app.run_on_main_thread(move || put_on_clipboard(text));
        }
        BrowserEvent::ChooseFiles {
            tab_id,
            is_multiple,
        } => choose_files(app, tab_id, is_multiple),
        event => {
            let _ = app.emit_to(MAIN, "browser://event", event);
        }
    }
}

// The window can't: a webview only lets a page write the clipboard while it
// handles a click or key, and this comes a moment later.
#[cfg(target_os = "linux")]
fn put_on_clipboard(text: String) {
    gtk::Clipboard::get(&gtk::gdk::SELECTION_CLIPBOARD).set_text(&text);
}

#[cfg(not(target_os = "linux"))]
fn put_on_clipboard(text: String) {
    if let Err(e) = arboard::Clipboard::new().and_then(|mut board| board.set_text(text)) {
        eprintln!("[browser] couldn't copy: {e}");
    }
}

/// The dialog the page's file field opens. Closed without a pick, the field
/// keeps what it had.
fn choose_files(app: &AppHandle, tab_id: String, is_multiple: bool) {
    let mut dialog = app.dialog().file();
    if let Some(window) = app.get_webview_window(MAIN) {
        dialog = dialog.set_parent(&window);
    }
    let browser = app.state::<Browser>().inner().clone();
    if is_multiple {
        dialog.pick_files(move |picked| {
            let files = picked.unwrap_or_default().into_iter();
            let paths = Vec::from_iter(files.filter_map(|file| file.into_path().ok()));
            if !paths.is_empty() {
                browser.choose_files(&tab_id, paths);
            }
        });
    } else {
        dialog.pick_file(move |picked| {
            if let Some(path) = picked.and_then(|file| file.into_path().ok()) {
                browser.choose_files(&tab_id, vec![path]);
            }
        });
    }
}
