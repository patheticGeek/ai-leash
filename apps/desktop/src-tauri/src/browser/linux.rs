//! The Browser tab's webviews, with WebKitGTK. Everything here runs on the
//! main thread, commands included, so what's kept is thread-local. WebKit's
//! callbacks can come from inside any call into it: nothing calls WebKit,
//! GTK or Tauri while `TABS` is borrowed (`with_tab` closures only touch the
//! `Tab`).

use super::{
    keys::{self, Press, Shortcut},
    tab::{describe_error, LoadError, Moment, Tab, View},
    Bounds, BrowserState, HistoryAction,
};
use crate::{asset_protocol, edge_resize, ipc_guard::MAIN};
use ai_leash_core::{
    app_context::AppContext,
    browser_sites::{normalize_host, typed_address, Rules, Verdict},
    project_pages::SCHEME,
};
use gtk::{cairo, gdk, gio, glib, prelude::*};
use serde::Serialize;
use std::{
    cell::{Cell, RefCell},
    collections::HashMap,
    path::PathBuf,
    sync::mpsc,
    time::Duration,
};
use tauri::{
    ipc::Response,
    webview::{NewWindowResponse, PermissionResponse, WebviewBuilder},
    AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, Url, Webview, WebviewUrl,
};
use tokio::sync::oneshot;
use webkit2gtk::{
    DownloadExt, LoadEvent, NavigationPolicyDecision, NavigationPolicyDecisionExt, NetworkError,
    PolicyDecision, PolicyDecisionExt, PolicyDecisionType, PolicyError, ResponsePolicyDecision,
    ResponsePolicyDecisionExt, SecurityManagerExt, SettingsExt, SnapshotOptions, SnapshotRegion,
    TLSErrorsPolicy, URIRequestExt, URIResponseExt, UserContentManagerExt, WebContextExt, WebView,
    WebViewExt, WebsiteDataManager, WebsiteDataManagerExt, WebsiteDataManagerExtManual,
    WebsiteDataTypes,
};

const STATE_EVENT: &str = "browser://state";
const SHORTCUT_EVENT: &str = "browser://shortcut";
const FOCUS_EVENT: &str = "browser://focus";

/// A tab's webview.
#[derive(Clone)]
struct Page {
    /// Never used twice: a tab closed and opened again gets another, so what
    /// the old webview still reports isn't taken for the new one's.
    label: String,
    webview: Webview,
    view: WebView,
}

#[derive(Default)]
struct Entry {
    tab: Tab,
    page: Option<Page>,
}

thread_local! {
    static TABS: RefCell<HashMap<String, Entry>> = RefCell::default();
    static NEXT_LABEL: Cell<u32> = const { Cell::new(1) };
    /// The browser's cookies, storage and cache, once a webview has been
    /// made. WebKit keeps it for as long as the app runs.
    static DATA: RefCell<Option<WebsiteDataManager>> = const { RefCell::new(None) };
}

/// Runs `f` on the main thread (at once, when already there).
fn on_main<T: Send + 'static>(
    app: &AppHandle,
    f: impl FnOnce(&AppHandle) -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    let (tx, rx) = mpsc::channel();
    let handle = app.clone();
    app.run_on_main_thread(move || {
        let _ = tx.send(f(&handle));
    })
    .map_err(|e| e.to_string())?;
    rx.recv().map_err(|_| "The app is closing.".to_string())?
}

/// The tab, made if the shell hasn't heard of it.
fn with_tab<T>(tab_id: &str, f: impl FnOnce(&mut Tab) -> T) -> T {
    TABS.with_borrow_mut(|tabs| {
        let entry = tabs.entry(tab_id.to_string()).or_insert_with(|| Entry {
            tab: Tab::new(tab_id),
            page: None,
        });
        f(&mut entry.tab)
    })
}

/// The tab as its webview `label` knows it, unless that has been closed.
fn with_page<T>(tab_id: &str, label: &str, f: impl FnOnce(&mut Tab) -> T) -> Option<T> {
    TABS.with_borrow_mut(|tabs| {
        let entry = tabs.get_mut(tab_id)?;
        (entry.page.as_ref()?.label == label).then(|| f(&mut entry.tab))
    })
}

fn page(tab_id: &str) -> Option<Page> {
    TABS.with_borrow(|tabs| tabs.get(tab_id)?.page.clone())
}

/// Sends the tab's state to the frontend, if it changed, and returns it.
fn report(app: &AppHandle, tab_id: &str) -> BrowserState {
    let (state, change) = with_tab(tab_id, |tab| (tab.state.clone(), tab.take_change()));
    if let Some(change) = change {
        let _ = app.emit_to(MAIN, STATE_EVENT, change);
    }
    state
}

pub fn supported() -> bool {
    true
}

/// Lets the window be resized by its edges again (`edge_resize`).
pub fn setup(app: &AppHandle) {
    if let Some(main) = app.get_webview(MAIN) {
        let _ = main.with_webview(|platform| edge_resize::attach(&platform.inner()));
    }
}

/// Lets go of the webviews while GTK is still there to free them.
pub fn shutdown() {
    drop(TABS.take());
    drop(DATA.take());
}

pub fn open(
    app: &AppHandle,
    tab_id: String,
    url: String,
    bounds: Bounds,
) -> Result<BrowserState, String> {
    on_main(app, move |app| {
        with_tab(&tab_id, |tab| {
            tab.bounds = bounds;
            tab.is_hidden = false;
        });
        if page(&tab_id).is_some() {
            place(app, &tab_id)?;
            return Ok(report(app, &tab_id));
        }
        if url.trim().is_empty() {
            return Ok(report(app, &tab_id));
        }
        go(app, &tab_id, &url)
    })
}

pub fn navigate(app: &AppHandle, tab_id: String, url: String) -> Result<BrowserState, String> {
    on_main(app, move |app| go(app, &tab_id, &url))
}

fn go(app: &AppHandle, tab_id: &str, typed: &str) -> Result<BrowserState, String> {
    let url = typed_address(typed).ok_or("That isn't a web address.")?;
    if let Verdict::Refused { host } = judge(app, tab_id, url.as_str()) {
        with_tab(tab_id, |tab| tab.refuse_typed(url.as_str(), &host));
        return Ok(report(app, tab_id));
    }
    let page = match page(tab_id) {
        Some(page) => page,
        None => create(app, tab_id)?,
    };
    with_tab(tab_id, Tab::leave);
    page.view.load_uri(url.as_str());
    Ok(report(app, tab_id))
}

pub fn history(app: &AppHandle, tab_id: String, action: HistoryAction) -> Result<(), String> {
    on_main(app, move |app| {
        let Some(Page { view, .. }) = page(&tab_id) else {
            return Ok(());
        };
        let is_possible = match action {
            HistoryAction::Back => view.can_go_back(),
            HistoryAction::Forward => view.can_go_forward(),
            HistoryAction::Reload => view.uri().is_some(),
            HistoryAction::Stop => {
                view.stop_loading();
                return Ok(());
            }
        };
        if !is_possible {
            return Ok(());
        }
        with_tab(&tab_id, Tab::revisit);
        match action {
            HistoryAction::Back => view.go_back(),
            HistoryAction::Forward => view.go_forward(),
            _ => view.reload(),
        }
        report(app, &tab_id);
        Ok(())
    })
}

pub fn allow_once(app: &AppHandle, tab_id: String, host: String) -> Result<BrowserState, String> {
    let host = normalize_host(&host).ok_or("That isn't a site's address.")?;
    on_main(app, move |app| {
        with_tab(&tab_id, |tab| tab.allow_once(host));
        Ok(report(app, &tab_id))
    })
}

pub fn dismiss_blocked(app: &AppHandle, tab_id: String) -> Result<(), String> {
    on_main(app, move |app| {
        with_tab(&tab_id, Tab::dismiss_blocked);
        report(app, &tab_id);
        Ok(())
    })
}

pub fn set_bounds(app: &AppHandle, tab_id: String, bounds: Bounds) -> Result<(), String> {
    on_main(app, move |app| {
        with_tab(&tab_id, |tab| tab.bounds = bounds);
        place(app, &tab_id)
    })
}

pub fn set_visible(app: &AppHandle, tab_id: String, visible: bool) -> Result<(), String> {
    on_main(app, move |app| {
        with_tab(&tab_id, |tab| tab.is_hidden = !visible);
        place(app, &tab_id)
    })
}

pub fn focus(app: &AppHandle, tab_id: String) -> Result<(), String> {
    on_main(app, move |_| match page(&tab_id) {
        Some(page) if page.view.is_visible() => page.webview.set_focus().map_err(|e| e.to_string()),
        _ => Ok(()),
    })
}

pub fn close(app: &AppHandle, tab_id: String) -> Result<(), String> {
    on_main(app, move |app| {
        let entry = TABS.with_borrow_mut(|tabs| tabs.remove(&tab_id));
        let Some(page) = entry.and_then(|entry| entry.page) else {
            return Ok(());
        };
        let had_focus = page.view.is_focus();
        page.webview.close().map_err(|e| e.to_string())?;
        if had_focus {
            focus_main(app);
        }
        Ok(())
    })
}

/// What's on screen in the tab, as a picture.
pub async fn snapshot(app: AppHandle, tab_id: String) -> Result<Response, String> {
    let (tx, rx) = oneshot::channel();
    on_main(&app, move |_| {
        let page = page(&tab_id).ok_or("No page is open in this tab.")?;
        page.view.snapshot(
            SnapshotRegion::Visible,
            SnapshotOptions::NONE,
            None::<&gio::Cancellable>,
            move |surface| {
                let _ = tx.send(surface.map_err(|e| e.to_string()).and_then(pixels));
            },
        );
        Ok(())
    })?;
    // The sender is dropped when the page closes meanwhile.
    let picture = tokio::time::timeout(Duration::from_secs(5), rx)
        .await
        .map_err(|_| "The page took too long to answer.".to_string())?
        .map_err(|_| "The page was closed.".to_string())??;
    let jpeg = ai_leash_core::state::blocking(move || picture.jpeg()).await?;
    Ok(Response::new(jpeg))
}

/// A picture as RGB, three bytes a pixel.
struct Pixels {
    rgb: Vec<u8>,
    width: u32,
    height: u32,
}

/// Copied out so the encoding, the slow part, isn't done on the main thread.
/// Not with GdkPixbuf either: newer ones start a sandboxed program for it.
fn pixels(surface: cairo::Surface) -> Result<Pixels, String> {
    let mut image = cairo::ImageSurface::try_from(surface).map_err(|_| "Not a picture.")?;
    let (width, height) = (image.width() as usize, image.height() as usize);
    let stride = image.stride() as usize;
    if width == 0 || height == 0 {
        return Err("The page has no size.".into());
    }
    if !matches!(image.format(), cairo::Format::ARgb32 | cairo::Format::Rgb24) {
        return Err("The picture is in an unknown format.".into());
    }
    let data = image.data().map_err(|e| e.to_string())?;
    let mut rgb = Vec::with_capacity(width * height * 3);
    for row in data.chunks(stride).take(height) {
        for pixel in row[..width * 4].as_chunks::<4>().0 {
            let argb = u32::from_ne_bytes([pixel[0], pixel[1], pixel[2], pixel[3]]);
            let [_, red, green, blue] = argb.to_be_bytes();
            rgb.extend([red, green, blue]);
        }
    }
    Ok(Pixels {
        rgb,
        width: width as u32,
        height: height as u32,
    })
}

impl Pixels {
    fn jpeg(&self) -> Result<Vec<u8>, String> {
        let mut jpeg = Vec::new();
        image::codecs::jpeg::JpegEncoder::new_with_quality(&mut jpeg, 85)
            .encode(
                &self.rgb,
                self.width,
                self.height,
                image::ExtendedColorType::Rgb8,
            )
            .map_err(|e| e.to_string())?;
        Ok(jpeg)
    }
}

/// Deletes the browser's cookies, storage and cache.
pub async fn clear_data(app: AppHandle) -> Result<(), String> {
    let (tx, rx) = oneshot::channel();
    let unused_dir = on_main(&app, move |app| {
        let Some(data) = DATA.with_borrow(Clone::clone) else {
            return unused_data_dir(app);
        };
        data.clear(
            WebsiteDataTypes::ALL,
            glib::TimeSpan::from_seconds(0),
            None::<&gio::Cancellable>,
            move |result| {
                let _ = tx.send(result.map_err(|e| e.to_string()));
            },
        );
        Ok(None)
    })?;
    if let Some(dir) = unused_dir {
        return ai_leash_core::state::blocking(move || {
            std::fs::remove_dir_all(dir).map_err(|e| e.to_string())
        })
        .await;
    }
    // Dropped without an answer when there was nothing on disk to clear.
    rx.await.unwrap_or(Ok(()))
}

fn data_dir(app: &AppHandle) -> Result<PathBuf, String> {
    // Under the app's identifier, which a dev build has its own of (`lib.rs`).
    let dir = app
        .path()
        .app_local_data_dir()
        .map_err(|e| e.to_string())?
        .join("browser");
    Ok(dir)
}

/// The data an earlier run left, when no webview of this one uses it: moved
/// aside, so a tab opened while it's being deleted starts a new folder.
fn unused_data_dir(app: &AppHandle) -> Result<Option<PathBuf>, String> {
    let dir = data_dir(app)?;
    if !dir.exists() {
        return Ok(None);
    }
    let aside = dir.with_file_name(format!("browser-deleted-{}", std::process::id()));
    std::fs::rename(&dir, &aside).map_err(|e| e.to_string())?;
    Ok(Some(aside))
}

/// Puts the tab's webview where it belongs, or hides it.
fn place(app: &AppHandle, tab_id: &str) -> Result<(), String> {
    let Some(page) = page(tab_id) else {
        return Ok(());
    };
    let failed = |e: tauri::Error| e.to_string();
    match with_tab(tab_id, |tab| tab.placed()) {
        Some(rect) => {
            page.webview
                .set_bounds(tauri::Rect {
                    position: LogicalPosition::new(rect.x, rect.y).into(),
                    size: LogicalSize::new(rect.width, rect.height).into(),
                })
                .map_err(failed)?;
            if !page.view.is_visible() {
                page.webview.show().map_err(failed)?;
            }
        }
        None if page.view.is_visible() => {
            let had_focus = page.view.is_focus();
            page.webview.hide().map_err(failed)?;
            if had_focus {
                focus_main(app);
            }
        }
        None => {}
    }
    Ok(())
}

fn focus_main(app: &AppHandle) {
    if let Some(main) = app.get_webview(MAIN) {
        let _ = main.set_focus();
    }
}

/// Whether the tab may load `address` right now.
fn judge(app: &AppHandle, tab_id: &str, address: &str) -> Verdict {
    let once = TABS.with_borrow(|tabs| {
        tabs.get(tab_id)
            .map(|entry| entry.tab.once.clone())
            .unwrap_or_default()
    });
    let own = asset_protocol::app_url(&app.config().build);
    let ctx = app.state::<AppContext>();
    let preferences = ctx.state.device_preferences.lock().unwrap();
    Rules {
        sites: &preferences.browser_allowed_sites,
        once: &once,
        own: own.as_slice(),
    }
    .judge(address)
}

/// `judge` for something the webview is about to do: a refusal is reported.
fn may_load(app: &AppHandle, tab_id: &str, label: &str, address: &str, by_user: bool) -> bool {
    let Verdict::Refused { host } = judge(app, tab_id, address) else {
        return true;
    };
    if with_page(tab_id, label, |tab| {
        tab.refuse_load(address, &host, by_user)
    })
    .is_some()
    {
        report(app, tab_id);
    }
    false
}

/// Makes the tab's webview, with nothing loaded in it yet.
fn create(app: &AppHandle, tab_id: &str) -> Result<Page, String> {
    let window = app.get_window(MAIN).ok_or("The window is closed.")?;
    let label = NEXT_LABEL.with(|next| format!("browser-{}", next.replace(next.get() + 1)));
    let placed = with_tab(tab_id, |tab| tab.placed());
    let (x, y, width, height) = placed.map_or((0, 0, 1, 1), |r| (r.x, r.y, r.width, r.height));

    let blank = WebviewUrl::External(Url::parse("about:blank").map_err(|e| e.to_string())?);
    let new_window = {
        let (app, tab_id, label) = (app.clone(), tab_id.to_string(), label.clone());
        move |url: Url| open_in_place(&app, &tab_id, &label, url)
    };
    let builder = WebviewBuilder::new(&label, blank)
        .data_directory(data_dir(app)?)
        .focused(false)
        // Files dropped on a page are the page's; Tauri's handler would add
        // them to the `asset://` scope.
        .disable_drag_drop_handler()
        .devtools(cfg!(debug_assertions))
        .on_permission_request(|_, _| PermissionResponse::Deny)
        .on_new_window(move |url, _| {
            new_window(url);
            NewWindowResponse::Deny
        });
    let webview = window
        .add_child(
            builder,
            LogicalPosition::new(x, y),
            LogicalSize::new(width, height),
        )
        .map_err(|e| e.to_string())?;

    let wired = {
        let (app, tab_id, label) = (app.clone(), tab_id.to_string(), label.clone());
        let (tx, rx) = mpsc::channel();
        let page = webview.clone();
        webview
            .with_webview(move |platform| {
                let view = platform.inner();
                let isolated = isolate(&view);
                if isolated.is_ok() {
                    wire(&app, &tab_id, &label, &view);
                    TABS.with_borrow_mut(|tabs| {
                        if let Some(entry) = tabs.get_mut(&tab_id) {
                            entry.page = Some(Page {
                                label,
                                webview: page,
                                view,
                            });
                        }
                    });
                }
                let _ = tx.send(isolated);
            })
            .map_err(|e| e.to_string())
            .and_then(|()| rx.try_recv().map_err(|e| e.to_string())?)
    };
    match (wired, page(tab_id)) {
        (Ok(()), Some(page)) => {
            place(app, tab_id)?;
            if placed.is_none() {
                page.webview.hide().map_err(|e| e.to_string())?;
            }
            Ok(page)
        }
        (wired, _) => {
            // Never one that isn't cut off from the app.
            let _ = webview.close();
            Err(wired.err().unwrap_or("Couldn't open the page.".into()))
        }
    }
}

/// Cuts a new webview off from the app, before it loads anything.
fn isolate(view: &WebView) -> Result<(), String> {
    // Tauri's scripts, which carry the key every IPC message needs, and the
    // opener plugin's, which would take over the page's links.
    let content = view.user_content_manager().ok_or("No content manager")?;
    content.remove_all_scripts();
    content.unregister_script_message_handler("ipc");

    // wry lets through an address that Rust's `url` can't parse, so its
    // navigation handler goes, for the one in `wire`. Its `close` handler
    // destroys the webview when the page calls `window.close()`.
    if !disconnect_all(view, "decide-policy") {
        return Err("Couldn't take over the page's navigation.".into());
    }
    disconnect_all(view, "close");

    let context = view.context().ok_or("No web context")?;
    let security = context.security_manager().ok_or("No security manager")?;
    // Not even as a picture or a video. Tauri's GStreamer plugin reads
    // `asset://` media from disk itself, without asking our handler.
    for scheme in ["asset", "tauri", "ipc", SCHEME] {
        security.register_uri_scheme_as_display_isolated(scheme);
    }

    let settings = WebViewExt::settings(view).ok_or("No settings")?;
    // It would take the whole window full screen, not the tab.
    settings.set_enable_fullscreen(false);
    settings.set_enable_developer_extras(cfg!(debug_assertions));
    turn_off_guessing(&settings);

    let data = context.website_data_manager().ok_or("No data manager")?;
    data.set_tls_errors_policy(TLSErrorsPolicy::Fail);
    // All the browser's webviews share one context.
    if DATA.with_borrow(Option::is_none) {
        if !refuse_downloads() {
            return Err("Couldn't turn off downloads.".into());
        }
        DATA.set(Some(data));
    }
    Ok(())
}

/// Fails every download a page starts, for as long as the app runs; false if
/// that couldn't be set up. `decide` already refuses what a response makes a
/// download, but a link with a `download` attribute doesn't come by there, and
/// WebKit (2.54) picks its file before it announces the download, too early to
/// connect to it. So this hooks the question itself, for all downloads, and
/// answers with a file that can't be made. Cancelling instead can crash.
fn refuse_downloads() -> bool {
    use glib::{gobject_ffi, translate::from_glib_none, translate::IntoGlib};

    unsafe extern "C" fn hook(
        _: *mut gobject_ffi::GSignalInvocationHint,
        count: std::ffi::c_uint,
        values: *const gobject_ffi::GValue,
        _: glib::ffi::gpointer,
    ) -> glib::ffi::gboolean {
        if count > 0 {
            // SAFETY: a signal's first value is the object it's emitted on.
            let object: Option<glib::Object> =
                unsafe { from_glib_none(gobject_ffi::g_value_get_object(values)) };
            let download = object.and_then(|o| o.downcast::<webkit2gtk::Download>().ok());
            if let Some(download) = download.filter(|d| !is_the_apps(d)) {
                // WebKit only picks a file when there isn't one yet.
                download.set_destination("file:///dev/null/refused");
            }
        }
        glib::ffi::GTRUE
    }

    // A type's signals exist once its class does.
    let Some(_class) = glib::Class::<webkit2gtk::Download>::from_type(
        <webkit2gtk::Download as glib::types::StaticType>::static_type(),
    ) else {
        return false;
    };
    let kind = <webkit2gtk::Download as glib::types::StaticType>::static_type();
    let Some(signal) = glib::subclass::SignalId::lookup("decide-destination", kind) else {
        return false;
    };
    // SAFETY: `hook` has the type GObject asks for and takes no data.
    let id = unsafe {
        gobject_ffi::g_signal_add_emission_hook(
            signal.into_glib(),
            0,
            Some(hook),
            std::ptr::null_mut(),
            None,
        )
    };
    id != 0
}

/// Whether the app's own webview started the download, not a page.
fn is_the_apps(download: &webkit2gtk::Download) -> bool {
    let data = download
        .web_view()
        .and_then(|view| view.context()?.website_data_manager());
    data.is_some() && data != DATA.with_borrow(Clone::clone)
}

/// WebKit connects to, or fetches, where it thinks a page will go next, before
/// `decide` is asked. The functions are WebKitGTK 2.42's and AI Leash runs
/// with 2.40, so they're looked up rather than linked; without them a refused
/// link may still open a connection, but sends no request.
fn turn_off_guessing(settings: &webkit2gtk::Settings) {
    use std::ffi::{c_char, c_int, c_void, CStr};
    type Object = *mut c_void;

    fn find(name: &CStr) -> Option<Object> {
        // SAFETY: a lookup by name among the libraries already loaded.
        let found = unsafe { libc::dlsym(libc::RTLD_DEFAULT, name.as_ptr()) };
        (!found.is_null()).then_some(found)
    }

    let (Some(all), Some(length), Some(get), Some(name), Some(set), Some(unref)) = (
        find(c"webkit_settings_get_all_features"),
        find(c"webkit_feature_list_get_length"),
        find(c"webkit_feature_list_get"),
        find(c"webkit_feature_get_identifier"),
        find(c"webkit_settings_set_feature_enabled"),
        find(c"webkit_feature_list_unref"),
    ) else {
        return;
    };
    // SAFETY: the signatures are those in WebKitGTK's `WebKitFeature.h` and
    // `WebKitSettings.h`. The list owns its features and is freed last.
    unsafe {
        let all: extern "C" fn() -> Object = std::mem::transmute(all);
        let length: extern "C" fn(Object) -> usize = std::mem::transmute(length);
        let get: extern "C" fn(Object, usize) -> Object = std::mem::transmute(get);
        let name: extern "C" fn(Object) -> *const c_char = std::mem::transmute(name);
        let set: extern "C" fn(Object, Object, c_int) = std::mem::transmute(set);
        let unref: extern "C" fn(Object) = std::mem::transmute(unref);
        let list = all();
        if list.is_null() {
            return;
        }
        for index in 0..length(list) {
            let feature = get(list, index);
            let id = name(feature);
            if !id.is_null()
                && matches!(
                    CStr::from_ptr(id).to_bytes(),
                    b"LinkPreconnect" | b"LinkPreconnectEarlyHints" | b"SpeculationRulesPrefetch"
                )
            {
                set(settings.as_ptr().cast(), feature, 0);
            }
        }
        unref(list);
    }
}

/// Disconnects every handler of `signal`; false if there was none.
fn disconnect_all(view: &WebView, signal: &str) -> bool {
    use glib::{gobject_ffi, translate::IntoGlib};
    let Some(id) = glib::subclass::SignalId::lookup(signal, view.type_()) else {
        return false;
    };
    // SAFETY: `view` is alive, and with only MATCH_ID set the function reads
    // no argument past the signal's id.
    let count = unsafe {
        gobject_ffi::g_signal_handlers_disconnect_matched(
            view.as_ptr().cast(),
            gobject_ffi::G_SIGNAL_MATCH_ID,
            id.into_glib(),
            0,
            std::ptr::null_mut(),
            std::ptr::null_mut(),
            std::ptr::null_mut(),
        )
    };
    count > 0
}

/// A window the page tried to open, or a link to one: shown in its place.
fn open_in_place(app: &AppHandle, tab_id: &str, label: &str, url: Url) {
    if url.scheme() == "about" || !may_load(app, tab_id, label, url.as_str(), true) {
        return;
    }
    // Not from inside WebKit's own callback.
    let (tab_id, label) = (tab_id.to_string(), label.to_string());
    glib::idle_add_local_once(move || {
        if let Some(page) = page(&tab_id).filter(|page| page.label == label) {
            page.view.load_uri(url.as_str());
        }
    });
}

/// Which webview a handler is for.
#[derive(Clone)]
struct Origin {
    app: AppHandle,
    tab_id: String,
    label: String,
}

impl Origin {
    fn may_load(&self, address: &str, by_user: bool) -> bool {
        may_load(&self.app, &self.tab_id, &self.label, address, by_user)
    }

    fn update(&self, view: &WebView, moment: Moment) {
        let now = View {
            url: view.uri().map(Into::into).unwrap_or_default(),
            title: view.title().map(Into::into).unwrap_or_default(),
            is_loading: view.is_loading(),
            can_go_back: view.can_go_back(),
            can_go_forward: view.can_go_forward(),
        };
        self.change(|tab| tab.update(moment, now));
    }

    fn change(&self, f: impl FnOnce(&mut Tab)) {
        if with_page(&self.tab_id, &self.label, f).is_some() {
            report(&self.app, &self.tab_id);
        }
    }
}

/// Connects what the webview reports to the tab.
fn wire(app: &AppHandle, tab_id: &str, label: &str, view: &WebView) {
    edge_resize::attach(view);
    let origin = Origin {
        app: app.clone(),
        tab_id: tab_id.to_string(),
        label: label.to_string(),
    };

    let from = origin.clone();
    view.connect_decide_policy(move |_, decision, kind| decide(&from, decision, kind));

    let from = origin.clone();
    view.connect_load_changed(move |view, event| {
        let moment = match event {
            LoadEvent::Started => Moment::Started,
            LoadEvent::Committed => Moment::Committed,
            LoadEvent::Finished => Moment::Finished,
            _ => return,
        };
        from.update(view, moment);
    });

    let changed = |from: &Origin| {
        let from = from.clone();
        move |view: &WebView| from.update(view, Moment::Changed)
    };
    view.connect_title_notify(changed(&origin));
    view.connect_uri_notify(changed(&origin));
    view.connect_is_loading_notify(changed(&origin));
    if let Some(list) = view.back_forward_list() {
        let (from, view) = (origin.clone(), view.downgrade());
        // The binding has no method for this one.
        list.connect_local("changed", false, move |_| {
            if let Some(view) = view.upgrade() {
                from.update(&view, Moment::Changed);
            }
            None
        });
    }

    let from = origin.clone();
    view.connect_load_failed(move |_, _, url, error| {
        if !is_interruption(error) {
            let text = describe_error(error_kind(error), &server_of(url), error.message());
            from.change(|tab| tab.fail(text, Some(url)));
        }
        false
    });
    let from = origin.clone();
    view.connect_load_failed_with_tls_errors(move |_, url, _, _| {
        let text = describe_error(LoadError::Certificate, &server_of(url), "");
        from.change(|tab| tab.fail(text, Some(url)));
        false
    });
    let from = origin.clone();
    view.connect_web_process_terminated(move |_, _| {
        from.change(|tab| tab.fail("The page crashed.".into(), None));
    });

    // However it got it: a click in the page isn't the app's to see.
    let from = origin.clone();
    view.connect_focus_in_event(move |_, _| {
        #[derive(Clone, Serialize)]
        #[serde(rename_all = "camelCase")]
        struct Payload {
            tab_id: String,
        }
        let tab_id = from.tab_id.clone();
        let _ = from.app.emit_to(MAIN, FOCUS_EVENT, Payload { tab_id });
        glib::Propagation::Proceed
    });

    view.connect_key_press_event(move |_, event| {
        let Some(shortcut) = shortcut_of(event) else {
            return glib::Propagation::Proceed;
        };
        #[derive(Clone, Serialize)]
        #[serde(rename_all = "camelCase")]
        struct Payload {
            tab_id: String,
            #[serde(flatten)]
            shortcut: Shortcut,
        }
        let payload = Payload {
            tab_id: origin.tab_id.clone(),
            shortcut,
        };
        let _ = origin.app.emit_to(MAIN, SHORTCUT_EVENT, payload);
        // The page never sees it, so only one of the two acts on it.
        glib::Propagation::Stop
    });
}

/// Every navigation, redirect and frame comes by here before its request is
/// made, and every response before it's used. True: decided.
fn decide(from: &Origin, decision: &PolicyDecision, kind: PolicyDecisionType) -> bool {
    match kind {
        PolicyDecisionType::NavigationAction => {
            let action = decision
                .downcast_ref::<NavigationPolicyDecision>()
                .and_then(|decision| decision.navigation_action());
            let by_user = action.as_ref().is_some_and(|a| a.is_user_gesture());
            let address = action.and_then(|a| a.request()?.uri()).unwrap_or_default();
            if from.may_load(&address, by_user) {
                decision.use_();
            } else {
                decision.ignore();
            }
            true
        }
        PolicyDecisionType::Response => {
            let Some(response) = decision.downcast_ref::<ResponsePolicyDecision>() else {
                return false;
            };
            if !is_download(response) {
                return false;
            }
            decision.ignore();
            if response.is_main_frame_main_resource() {
                from.change(Tab::refuse_download);
            }
            true
        }
        // A new window's address is judged when WebKit asks for the window.
        _ => false,
    }
}

/// A response WebKit would save rather than show.
fn is_download(decision: &ResponsePolicyDecision) -> bool {
    let is_attachment = decision
        .response()
        .and_then(|response| response.http_headers()?.one("Content-Disposition"))
        .is_some_and(|value| {
            let value = value.trim_start().to_ascii_lowercase();
            value.starts_with("attachment")
        });
    is_attachment || !decision.is_mime_type_supported()
}

/// Not an error: stopped, replaced by another load, or refused by `decide`.
fn is_interruption(error: &glib::Error) -> bool {
    error.matches(NetworkError::Cancelled)
        || error.matches(PolicyError::FrameLoadInterruptedByPolicyChange)
        || error.matches(gio::IOErrorEnum::Cancelled)
}

fn error_kind(error: &glib::Error) -> LoadError {
    if error.matches(gio::IOErrorEnum::ConnectionRefused) {
        LoadError::Refused
    } else if error.matches(gio::IOErrorEnum::TimedOut) {
        LoadError::TimedOut
    } else if error.is::<gio::ResolverError>() || error.matches(gio::IOErrorEnum::HostNotFound) {
        LoadError::NotFound
    } else if error.is::<gio::TlsError>() {
        LoadError::Certificate
    } else {
        LoadError::Other
    }
}

/// The host, and the port if it isn't the usual one.
fn server_of(url: &str) -> String {
    let Ok(url) = Url::parse(url) else {
        return String::new();
    };
    let host = url.host_str().unwrap_or_default();
    match url.port() {
        Some(port) => format!("{host}:{port}"),
        None => host.to_string(),
    }
}

fn shortcut_of(event: &gdk::EventKey) -> Option<Shortcut> {
    use gdk::ModifierType as M;
    let (key, state) = (event.keyval(), event.state());
    keys::shortcut(Press {
        name: &key.name().unwrap_or_default(),
        character: key.to_unicode(),
        keycode: event.hardware_keycode(),
        ctrl: state.contains(M::CONTROL_MASK),
        shift: state.contains(M::SHIFT_MASK),
        alt: state.contains(M::MOD1_MASK),
        meta: state.intersects(M::SUPER_MASK | M::META_MASK | M::MOD4_MASK),
        alt_gr: state.contains(M::MOD5_MASK),
    })
}
