//! The Browser tab: websites in a Chromium-family browser that's already on
//! this computer (`find`), run out of sight (`launch`) and driven over the
//! Chrome DevTools Protocol (`cdp`, `pipe`). A tab shows a live picture of its page
//! (`frames`) and passes on what the user does to it (`input`). What may load
//! is `browser_sites`, and pages are told how the user's computer looks
//! (`look`). docs/features/browser.md has the rules it keeps.
//!
//! One browser serves the whole app, with a page ("target") per tab. It starts
//! when the first of them goes to a site. Agents use the same tabs (`drivers`,
//! `agent`). The page is untrusted, and it's in another
//! process, with a profile of its own: all it ever gets from the app is input,
//! and all the app takes from it is a picture and a few words (`page.js`).

mod agent;
mod cdp;
mod control;
mod devices;
mod drivers;
mod files;
mod find;
mod frames;
mod input;
mod keys;
mod launch;
mod look;
mod pipe;
mod snapshot;
mod tab;
#[cfg(test)]
mod tests;
mod trail;

pub use agent::{AgentPage, Click, Level, Message, Request, SIZES};
pub use control::{AgentState, Control, UserDid};
pub use devices::{device, devices, Device, Emulated, PageSize};
pub(crate) use drivers::{forget, rest};
pub use drivers::{AgentTabs, Came, FileAddress, Listed, CLOSED_MEANWHILE};
pub use find::Program;
pub use frames::Frame;
pub use input::InputEvent;
pub use keys::{held, MODIFIERS};
pub use look::Look;
pub use trail::Trail;

use crate::{
    app_context::AppContext,
    browser_sites::{normalize_host, typed_address, Rules, Verdict},
    project_pages::{self, Sites},
};
use agent::Agent;
use base64::{prelude::BASE64_STANDARD, Engine as _};
use cdp::{Connection, Event};
use drivers::Driver;
use files::Pages;
use frames::Frames;
use input::SharedDrag;
use launch::{Launched, Process};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    borrow::Cow,
    collections::{BTreeMap, HashMap, HashSet},
    path::PathBuf,
    sync::{Arc, Mutex, MutexGuard},
    time::{Duration, Instant},
};
use tab::{describe_error, Tab};
use tokio::sync::{mpsc, watch};
use url::Url;

/// What the frontend shows around the page.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowserState {
    pub tab_id: String,
    /// The page shown now, one of the project's as a `file:` URL; empty before
    /// anything has loaded.
    pub url: String,
    pub title: String,
    pub is_loading: bool,
    pub can_go_back: bool,
    pub can_go_forward: bool,
    /// Why the page itself couldn't load.
    pub error: Option<String>,
    pub blocked: Option<Blocked>,
    /// What the page asks, and waits for the answer to.
    pub dialog: Option<Dialog>,
    /// Where an HTML file's tab has been. A website's has none.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub trail: Option<Trail>,
    /// While an agent uses it.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub agent: Option<AgentState>,
}

/// An address that was refused.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Blocked {
    pub url: String,
    /// The host to allow; empty when allowing one wouldn't help.
    pub host: String,
    /// Something the open page tried, rather than where the user went.
    pub is_in_page: bool,
    /// A frame in the page, rather than the page to come.
    #[serde(skip)]
    pub is_frame: bool,
}

/// A page's `alert`, `confirm` or `prompt`, or its wish not to be left.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Dialog {
    pub kind: DialogKind,
    pub message: String,
    /// What a `prompt` suggests.
    pub default_text: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum DialogKind {
    Alert,
    Confirm,
    Prompt,
    BeforeUnload,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum HistoryAction {
    Back,
    Forward,
    Reload,
    Stop,
}

/// A page's size in CSS pixels, which is its tab's unless it's `emulated`, and
/// how many of the screen's pixels each of those is.
#[derive(Debug, Clone, Copy, PartialEq, Deserialize)]
pub struct View {
    pub width: u32,
    pub height: u32,
    pub scale: f64,
    pub screen: Screen,
    #[serde(default)]
    pub emulated: Option<Emulated>,
}

/// The user's screen, in CSS pixels.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
pub struct Screen {
    pub width: u32,
    pub height: u32,
}

/// The user's screen, and how many of its pixels a CSS pixel is.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Display {
    pub screen: Screen,
    pub scale: f64,
}

impl View {
    fn display(self) -> Display {
        Display {
            screen: self.screen,
            scale: self.scale,
        }
    }
}

/// What the app hears without asking.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum BrowserEvent {
    State {
        state: Box<BrowserState>,
    },
    /// An agent opened a tab, beside this thread.
    Opened {
        tab_id: String,
        thread_id: String,
        /// The HTML file it's for.
        #[serde(skip_serializing_if = "Option::is_none")]
        path: Option<String>,
    },
    /// The user followed a link in an HTML file's page to something that isn't
    /// one: a website, or another file.
    Link {
        tab_id: String,
        url: String,
    },
    /// An agent closed one.
    Closed {
        tab_id: String,
    },
    /// An agent gave a tab's page a size.
    Sized {
        tab_id: String,
        size: PageSize,
    },
    /// The pointer's shape over the page, a CSS keyword.
    Cursor {
        tab_id: String,
        cursor: String,
    },
    /// The user copied something in the page. The browser has a clipboard of
    /// its own, so this is for the system's.
    Copied {
        text: String,
    },
    /// The page wants files: `choose_files` hands it some.
    ChooseFiles {
        tab_id: String,
        is_multiple: bool,
    },
}

/// A Browser tab as the window has it.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WindowTab {
    pub tab_id: String,
    /// The thread it's beside.
    pub thread_id: String,
    pub url: String,
    pub title: String,
    /// The HTML file it was opened for.
    #[serde(default)]
    pub path: Option<String>,
    #[serde(default)]
    pub trail: Option<Trail>,
    /// It's the one that shows, or would if its thread did.
    pub is_in_front: bool,
    /// An agent opened it, and the window has yet to say it's there.
    #[serde(skip)]
    pub is_new: bool,
}

pub struct Options {
    /// Where the browsers' profiles go, a folder each.
    pub data_dir: PathBuf,
    /// Addresses of AI Leash's own, which never load.
    pub own: Vec<Url>,
    pub events: mpsc::UnboundedSender<BrowserEvent>,
    /// The user's screen, for a browser that starts for an agent: a tab of the
    /// user's says itself.
    pub display: Box<dyn Fn() -> Option<Display> + Send + Sync>,
    /// How the user has their computer look, which sites are told.
    pub look: watch::Receiver<Look>,
}

/// Cheap to clone; every clone is the same browser.
#[derive(Clone)]
pub struct Browser(Arc<Shared>);

struct Shared {
    ctx: AppContext,
    options: Options,
    /// Held while the browser is started or stopped, and while a page is made.
    changing: tokio::sync::Mutex<()>,
    /// Never held across an `await`.
    inner: Mutex<Inner>,
}

#[derive(Default)]
struct Inner {
    running: Option<Running>,
    /// Counts the browsers started, so what an earlier one still says isn't
    /// taken for this one's.
    runs: u64,
    tabs: HashMap<String, Entry>,
    /// Windows that pages opened, and by whom (when the browser says). Each
    /// goes as soon as it knows where to: its address opens in a tab.
    popups: HashMap<String, Option<String>>,
    /// The tabs in the window, whether or not they've had a page here.
    window_tabs: Vec<WindowTab>,
    sites: Sites,
    /// By thread.
    drivers: HashMap<String, Driver>,
}

struct Running {
    connection: Connection,
    process: Process,
    program: Program,
    /// The pixels its pictures have per CSS pixel (`launch`).
    scale: f64,
    /// What each page, frame and worker has to be told (`launch::identity_of`).
    identity: Value,
    /// Chrome's, as it's in the user agent: "158.0.0.0".
    version: String,
    /// Its scheme couldn't be changed as it runs, so its pages are told.
    is_scheme_told: bool,
    /// Where the pages of HTML files are (`files`), once there's one.
    files: Option<String>,
}

struct Entry {
    tab: Tab,
    /// An HTML file's tab has these. That's for good.
    pages: Option<Pages>,
    view: Option<View>,
    is_shown: bool,
    frames: Frames,
    page: Option<Page>,
    /// What an agent needs of it, whichever uses it.
    agent: Agent,
}

/// A tab's page in the browser. A session is how it's spoken to.
struct Page {
    /// Its id, and its main frame's.
    target: String,
    session: String,
    window: Window,
    /// Frames that run in a process of their own: session to frame.
    parts: HashMap<String, String>,
    /// The service workers it uses, the same way.
    service_workers: HashMap<String, String>,
    /// Every frame in it.
    frames: HashSet<String>,
    /// With whether it's touches there.
    input: mpsc::UnboundedSender<(InputEvent, bool)>,
    drag: SharedDrag,
    /// How small a phone shows it: 1, or less when it was made for wide screens.
    shrunk: f64,
    /// When the user last pressed something, until that has been used up.
    pressed_at: Option<Instant>,
    /// When the user last pressed something.
    active_at: Option<Instant>,
    is_filmed: bool,
    /// Counts the times filming was started or stopped.
    films: u64,
    /// Nothing has loaded in it but the empty page it was made with.
    is_new: bool,
    /// Who asks, while a dialog is up.
    dialog_session: Option<String>,
    /// The file field that waits: its session and node.
    chooser: Option<(String, i64)>,
}

/// How long after a press what a page does counts as the user's doing:
/// Chromium's `kActivationLifespan` (`user_activation_state.h`).
const ACTIVATION: Duration = Duration::from_secs(5);
/// How long a service worker may be left without a page: Chromium's
/// `kServiceWorkerDefaultIdleDelayInSeconds` (`service_worker.mojom`).
const SERVICE_WORKER_IDLE: Duration = Duration::from_secs(if cfg!(test) { 1 } else { 30 });
/// Playwright 1.63's screencast (`screencast.ts`).
const JPEG_QUALITY: u32 = 90;
/// How long the first whole picture may take before filming starts over, twice
/// as long each time after. They take some 50 ms.
const FIRST_PICTURE: Duration = Duration::from_millis(100);
const FILMING_TRIES: u32 = 6;
/// What `page.js` calls, and the world it's in.
const BINDING: &str = "aiLeash";
const BLANK: &str = "about:blank";
/// What the browser answers in the moment between two pages, and how soon to
/// ask again: a frame of a 60 Hz screen, as nobody sees a shorter wait.
const BETWEEN_PAGES: &str = "Not attached to an active page";
const ASK_AGAIN: Duration = Duration::from_millis(16);

/// The browser window a page is in. Nobody sees it, but the page can ask for its
/// size, and a frame from another site sees no other.
#[derive(Clone, Copy)]
struct Window {
    id: i64,
    /// What it has around the page: its toolbar.
    edges: (i64, i64),
}

impl Window {
    /// To be asked before the page is given a size of its own.
    async fn of(link: &Link, target: &str) -> Result<Self, String> {
        let window = json!({ "targetId": target });
        let window = link
            .connection
            .call(None, "Browser.getWindowForTarget", window)
            .await?;
        let layout = link.call("Page.getLayoutMetrics", json!({})).await?;
        let page = &layout["cssLayoutViewport"];
        let edge = |whole: &Value, page: &Value| {
            whole.as_i64().unwrap_or_default() - page.as_i64().unwrap_or_default()
        };
        let whole = &window["bounds"];
        Ok(Self {
            id: window["windowId"].as_i64().unwrap_or_default(),
            edges: (
                edge(&whole["width"], &page["clientWidth"]),
                edge(&whole["height"], &page["clientHeight"]),
            ),
        })
    }

    /// Gives the page the tab's size, and its window one to match.
    fn fit(self, link: &Link, view: View) {
        let width = i64::from(view.width) + self.edges.0;
        let height = i64::from(view.height) + self.edges.1;
        let bounds = json!({
            "windowId": self.id, "bounds": { "width": width, "height": height },
        });
        link.connection
            .post(None, "Browser.setWindowBounds", bounds);
        let metrics = devices::metrics(view);
        link.post("Emulation.setDeviceMetricsOverride", metrics);
    }
}

impl Page {
    fn has_session(&self, session: &str) -> bool {
        self.session == session || self.parts.contains_key(session)
    }

    fn has_frame(&self, frame: &str) -> bool {
        self.target == frame || self.frames.contains(frame)
    }
}

impl Inner {
    /// The tab, made if we haven't heard of it.
    fn entry(&mut self, tab_id: &str) -> &mut Entry {
        self.tabs
            .entry(tab_id.to_string())
            .or_insert_with(|| Entry {
                tab: Tab::new(tab_id),
                pages: None,
                view: None,
                is_shown: false,
                frames: Frames::default(),
                page: None,
                agent: Agent::default(),
            })
    }

    fn tab_with(&self, is_it: impl Fn(&Page) -> bool) -> Option<String> {
        let mut tabs = self.tabs.iter();
        let found = tabs.find(|(_, entry)| entry.page.as_ref().is_some_and(&is_it));
        found.map(|(tab_id, _)| tab_id.clone())
    }

    fn page(&mut self, tab_id: &str) -> Option<&mut Page> {
        self.tabs.get_mut(tab_id)?.page.as_mut()
    }

    /// The page this is about to be done to, if it's there for that.
    fn used(&mut self, tab_id: &str, event: &InputEvent) -> Option<&mut Page> {
        let entry = self.tabs.get_mut(tab_id)?;
        let page = entry.page.as_mut().filter(|_| entry.tab.takes_input())?;
        if event.is_gesture() {
            page.pressed_at = Some(Instant::now());
            page.active_at = page.pressed_at;
        }
        Some(page)
    }

    /// What it's made to be on, and whether it's an agent that uses it.
    fn touched(&self, tab_id: &str) -> (Option<Emulated>, bool) {
        let entry = self.tabs.get(tab_id);
        let view = entry.and_then(|entry| entry.view);
        let is_driven = entry.is_some_and(|entry| entry.agent.hold.is_driven());
        (view.and_then(|view| view.emulated), is_driven)
    }
}

/// The page for a tab, and how to reach it.
#[derive(Clone)]
struct Link {
    connection: Connection,
    session: String,
}

impl Link {
    fn call(
        &self,
        method: &str,
        params: Value,
    ) -> impl std::future::Future<Output = Result<Value, String>> + Send + 'static {
        self.connection.call(Some(&self.session), method, params)
    }

    /// `call`, for what only a settled page answers: while one page makes way
    /// for the next, it's asked again.
    async fn call_settled(&self, method: &str, params: Value) -> Result<Value, String> {
        loop {
            match self.call(method, params.clone()).await {
                Err(e) if e == BETWEEN_PAGES => tokio::time::sleep(ASK_AGAIN).await,
                answer => return answer,
            }
        }
    }

    fn post(&self, method: &str, params: Value) {
        self.connection.post(Some(&self.session), method, params);
    }
}

// What the app asks for.
impl Browser {
    pub fn new(ctx: AppContext, options: Options) -> Self {
        Self(Arc::new(Shared {
            ctx,
            options,
            changing: Default::default(),
            inner: Default::default(),
        }))
    }

    fn lock(&self) -> MutexGuard<'_, Inner> {
        self.0.inner.lock().unwrap()
    }

    /// The browser pages open in, or `None` when there's none to be found.
    pub async fn program(&self) -> Option<Program> {
        let ctx = self.0.ctx.clone();
        let found = crate::state::blocking(move || {
            let chosen = ctx.state.device_preferences.lock().unwrap();
            let chosen = chosen.browser_program.clone();
            Ok(find::find(&chosen))
        });
        found.await.ok()?
    }

    /// Loads `url` in a tab that has no page yet. One that does keeps it, and an
    /// agent that uses it sees to that itself.
    pub async fn open(&self, tab_id: &str, url: &str) -> Result<BrowserState, String> {
        let is_seen_to = {
            let mut inner = self.lock();
            inner.page(tab_id).is_some() || inner.touched(tab_id).1
        };
        if is_seen_to || url.trim().is_empty() {
            return Ok(self.report(tab_id));
        }
        self.navigate(tab_id, url).await
    }

    /// Goes to the address the user typed, or says in the state why not.
    pub async fn navigate(&self, tab_id: &str, typed: &str) -> Result<BrowserState, String> {
        let url = typed_address(typed).ok_or("That isn't a web address.")?;
        self.lock().entry(tab_id);
        if let Verdict::Refused { host } = self.judge(tab_id, url.as_str()) {
            return Ok(self.change(tab_id, |tab| tab.refuse_typed(url.as_str(), &host)));
        }
        self.change(tab_id, Tab::leave);
        match self.page(tab_id).await {
            Ok(link) => {
                self.load(tab_id, link, url);
            }
            Err(e) => {
                self.change(tab_id, |tab| tab.fail(e));
            }
        }
        Ok(self.report(tab_id))
    }

    pub async fn history(&self, tab_id: &str, action: HistoryAction) -> Result<(), String> {
        let Some(link) = self.link(tab_id) else {
            // The page is gone (it crashed, or the browser did).
            let url = self.lock().address(tab_id).unwrap_or_default();
            if action == HistoryAction::Reload && !url.is_empty() {
                self.navigate(tab_id, &url).await?;
            }
            return Ok(());
        };
        let step = match action {
            HistoryAction::Stop => {
                link.post("Page.stopLoading", json!({}));
                self.change(tab_id, |tab| {
                    tab.stopped();
                    if let Some(trail) = &mut tab.state.trail {
                        trail.stop();
                    }
                });
                return Ok(());
            }
            HistoryAction::Reload => {
                self.change(tab_id, Tab::revisit);
                link.post("Page.reload", json!({}));
                return Ok(());
            }
            HistoryAction::Back => -1,
            HistoryAction::Forward => 1,
        };
        let history = History::of(&link).await?;
        if self.lock().pages(tab_id).is_some() {
            self.go_along(tab_id, &link, &history, step);
            return Ok(());
        }
        let Some(entry) = history.step(step) else {
            return Ok(());
        };
        if let Verdict::Refused { host } = self.judge(tab_id, &entry.url) {
            self.change(tab_id, |tab| tab.refuse_typed(&entry.url, &host));
            return Ok(());
        }
        self.revisit(tab_id, &link, entry.id);
        Ok(())
    }

    fn revisit(&self, tab_id: &str, link: &Link, entry: i64) {
        self.change(tab_id, Tab::revisit);
        link.post("Page.navigateToHistoryEntry", json!({ "entryId": entry }));
    }

    /// Lets the tab, until it closes, open `host`.
    pub fn allow_once(&self, tab_id: &str, host: &str) -> Result<BrowserState, String> {
        let host = normalize_host(host).ok_or("That isn't a site's address.")?;
        self.lock().entry(tab_id);
        Ok(self.change(tab_id, |tab| tab.allow_once(host)))
    }

    pub fn dismiss_blocked(&self, tab_id: &str) {
        self.change(tab_id, Tab::dismiss_blocked);
    }

    /// Back or Forward in an HTML file's tab, along its trail.
    fn go_along(&self, tab_id: &str, link: &Link, history: &History, by: i64) {
        let step = {
            let mut inner = self.lock();
            let pages = inner.pages(tab_id).cloned();
            let trail = inner.entry(tab_id).tab.state.trail.as_mut();
            trail.zip(pages).and_then(|(trail, pages)| {
                // It may have just moved.
                trail.follow(history, |address| pages.place(address));
                let (at, page) = trail.step(by as isize)?;
                let step = (page.entry, format!("{}{}", pages.origin, page.url));
                trail.going = Some(at);
                Some(step)
            })
        };
        let Some((entry, address)) = step else {
            return;
        };
        let has = |id: &i64| history.entries.iter().any(|entry| entry.id == *id);
        match (entry.filter(has), Url::parse(&address)) {
            (Some(entry), _) => self.revisit(tab_id, link, entry),
            (None, Ok(url)) => {
                self.change(tab_id, Tab::leave);
                self.load(tab_id, link.clone(), url);
            }
            (None, Err(_)) => {}
        }
    }

    /// The tab is on screen, in a box this big.
    pub fn show(&self, tab_id: &str, view: View) {
        self.lock().entry(tab_id).is_shown = true;
        self.resize(tab_id, view);
        if let Some(link) = self.link(tab_id) {
            self.film(tab_id, link);
        }
    }

    /// Gives a tab's page another size, and another device to be on.
    fn resize(&self, tab_id: &str, view: View) {
        let (before, page) = {
            let mut inner = self.lock();
            let entry = inner.entry(tab_id);
            let before = entry.view.replace(view);
            (before, entry.page.as_ref().map(|page| page.window))
        };
        let (Some(window), Some(link)) = (page, self.link(tab_id)) else {
            return;
        };
        if before == Some(view) {
            return;
        }
        // Filmed anew: a page that doesn't change by itself may get no picture
        // in its new size otherwise.
        self.stop_filming(tab_id, &link);
        window.fit(&link, view);
        if before.and_then(|before| before.emulated) == view.emulated {
            return;
        }
        if let Some(identity) = self.identity(tab_id) {
            for part in self.links(tab_id) {
                part.post("Emulation.setUserAgentOverride", identity.clone());
            }
        }
        self.apply_touch(tab_id);
    }

    /// The page's own link, and those of the frames that have one.
    fn links(&self, tab_id: &str) -> Vec<Link> {
        let Some(link) = self.link(tab_id) else {
            return Vec::new();
        };
        let mut inner = self.lock();
        let parts = inner.page(tab_id).into_iter();
        let parts = parts.flat_map(|page| page.parts.keys().cloned());
        let parts = parts.map(|session| Link {
            session,
            ..link.clone()
        });
        Vec::from_iter(parts.chain([link.clone()]))
    }

    /// Has the page touched, or no longer, for whoever has it now.
    fn apply_touch(&self, tab_id: &str) {
        let (emulated, is_driven) = self.lock().touched(tab_id);
        for part in self.links(tab_id) {
            for (method, params) in devices::touch(emulated, is_driven) {
                part.post(method, params);
            }
        }
    }

    /// The tab went off screen. The page runs on, with nobody looking, and
    /// whoever waits for its next picture is told there's none coming.
    pub fn hide(&self, tab_id: &str) {
        if let Some(entry) = self.lock().tabs.get_mut(tab_id) {
            entry.is_shown = false;
            entry.frames = entry.frames.renewed();
        }
        if let Some(link) = self.link(tab_id) {
            self.stop_filming(tab_id, &link);
        }
    }

    /// The tab's newest picture once there's one after `seen` (0: any), or
    /// `None` when the tab is off screen or has closed, by then or already.
    pub async fn next_frame(&self, tab_id: &str, seen: u32) -> Option<Arc<Frame>> {
        let follower = {
            let inner = self.lock();
            let entry = inner.tabs.get(tab_id).filter(|entry| entry.is_shown)?;
            entry.frames.follow()
        };
        follower.after(seen).await
    }

    /// What the user did over the picture, in order.
    pub fn input(&self, tab_id: &str, event: InputEvent) {
        let mut inner = self.lock();
        let (emulated, is_driven) = inner.touched(tab_id);
        if is_driven {
            return;
        }
        if let Some(entry) = inner.tabs.get_mut(tab_id) {
            if event.is_gesture() {
                entry.agent.hold.user_does(UserDid::Used);
            }
        }
        let is_touch = emulated.is_some_and(|emulated| emulated.has_touch);
        if let Some(page) = inner.used(tab_id, &event) {
            let _ = page.input.send((event.on_page(page.shrunk), is_touch));
        }
    }

    /// An agent does this to its page: what's being dragged there, as it's
    /// played by the caller.
    fn acts(&self, tab_id: &str, event: &InputEvent) -> Option<SharedDrag> {
        Some(self.lock().used(tab_id, event)?.drag.clone())
    }

    /// The user's answer to the page's dialog; `text` is a `prompt`'s.
    pub fn answer_dialog(&self, tab_id: &str, is_accepted: bool, text: Option<String>) {
        let connection = self.connection();
        let asker = self
            .lock()
            .page(tab_id)
            .and_then(|page| page.dialog_session.take());
        if let (Some(connection), Some(session)) = (connection, asker) {
            let params = json!({ "accept": is_accepted, "promptText": text.unwrap_or_default() });
            connection.post(Some(&session), "Page.handleJavaScriptDialog", params);
        }
        self.change(tab_id, |tab| tab.state.dialog = None);
    }

    /// Hands the page the files the user picked for it.
    pub fn choose_files(&self, tab_id: &str, paths: Vec<PathBuf>) {
        let connection = self.connection();
        let chooser = self
            .lock()
            .page(tab_id)
            .and_then(|page| page.chooser.take());
        if let (Some(connection), Some((session, node))) = (connection, chooser) {
            let params = json!({ "files": paths, "backendNodeId": node });
            connection.post(Some(&session), "DOM.setFileInputFiles", params);
        }
    }

    /// Ends the tab's page, and forgets what was allowed once in it.
    pub fn close(&self, tab_id: &str) {
        let connection = self.connection();
        let page = self.lock().forget_tab(tab_id);
        if let (Some(connection), Some(page)) = (connection, page) {
            self.close_popups(&connection, &page.target);
            close_target(&connection, &page.target);
        }
    }

    /// Deletes every site's cookies, storage and cache. Open pages load again.
    pub async fn clear_data(&self) -> Result<(), String> {
        let dir = self.0.options.data_dir.clone();
        let open = {
            let _changing = self.0.changing.lock().await;
            let open = self.stop().await;
            crate::state::blocking(move || match std::fs::remove_dir_all(dir) {
                Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e.to_string()),
                _ => Ok(()),
            })
            .await?;
            open
        };
        self.reopen(open);
        Ok(())
    }

    /// Ends the browser, as AI Leash quits.
    pub async fn shutdown(&self) {
        let _changing = self.0.changing.lock().await;
        self.stop().await;
    }
}

fn close_target(connection: &Connection, target: &str) {
    connection.post(None, "Target.closeTarget", json!({ "targetId": target }));
}

/// What the pages of a context may do.
async fn restrict(
    connection: &Connection,
    context: Option<&str>,
    also: &[&str],
) -> Result<(), String> {
    // Refuses all the others: camera, microphone, location, notifications. The
    // first one is a page's Copy button.
    let granted = [&["clipboardSanitizedWrite"], also].concat();
    for (method, mut params) in [
        (
            "Browser.setDownloadBehavior",
            json!({ "behavior": "deny", "eventsEnabled": true }),
        ),
        (
            "Browser.grantPermissions",
            json!({ "permissions": granted }),
        ),
    ] {
        if let Some(context) = context {
            params["browserContextId"] = context.into();
        }
        connection.call(None, method, params).await?;
    }
    Ok(())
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

/// `Page.getNavigationHistory`.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct History {
    current_index: i64,
    entries: Vec<HistoryEntry>,
}

#[derive(Deserialize)]
struct HistoryEntry {
    id: i64,
    url: String,
}

impl History {
    async fn of(link: &Link) -> Result<Self, String> {
        let history = link
            .call_settled("Page.getNavigationHistory", json!({}))
            .await?;
        serde_json::from_value(history).map_err(|e| e.to_string())
    }

    fn step(&self, by: i64) -> Option<&HistoryEntry> {
        self.entries
            .get(usize::try_from(self.current_index + by).ok()?)
    }
}

// Starting and stopping.
impl Browser {
    fn connection(&self) -> Option<Connection> {
        Some(self.lock().running.as_ref()?.connection.clone())
    }

    fn link(&self, tab_id: &str) -> Option<Link> {
        let mut inner = self.lock();
        let session = inner.page(tab_id)?.session.clone();
        let connection = inner.running.as_ref()?.connection.clone();
        Some(Link {
            connection,
            session,
        })
    }

    /// The tab's page, made if it has none, in a browser started if there's
    /// none running.
    async fn page(&self, tab_id: &str) -> Result<Link, String> {
        let program = self
            .program()
            .await
            .ok_or("No Chromium-family browser was found on this computer.")?;
        let _changing = self.0.changing.lock().await;
        let is_other = {
            let inner = self.lock();
            let running = inner.running.as_ref();
            running.is_some_and(|running| running.program != program)
        };
        if is_other {
            // The user chose another in the settings.
            let mut open = self.stop().await;
            open.retain(|(id, _)| id != tab_id);
            self.reopen(open);
        }
        if let Some(link) = self.link(tab_id) {
            return Ok(link);
        }
        let connection = match self.connection() {
            Some(connection) => connection,
            None => self.start(program, tab_id).await?,
        };
        self.make_page(tab_id, connection).await
    }

    async fn start(&self, program: Program, tab_id: &str) -> Result<Connection, String> {
        let view = self.lock().tabs.get(tab_id).and_then(|entry| entry.view);
        let display = view.map(View::display);
        let display = display.or_else(|| (self.0.options.display)());
        let profile = self.0.options.data_dir.join(program.profile_name());
        let mut look = self.0.options.look.clone();
        let is_dark = look.borrow_and_update().is_dark;
        let is_as_kept = look::kept_scheme(&profile) == Some(is_dark);
        let Launched {
            process,
            connection,
            events,
            identity,
            version,
        } = launch::launch(&program, &profile, display).await?;

        // Every page and frame of every tab asks here before it loads, and
        // again on each redirect. Nothing is open yet that could be first.
        // Service workers' scripts are among the others (`name_script`).
        // The files of the project's pages come from here altogether (`files`).
        let asked = json!([
            { "urlPattern": "*", "resourceType": "Document" },
            { "urlPattern": "*", "resourceType": "Other" },
            { "urlPattern": project_pages::PATTERN },
        ]);
        connection
            .call(None, "Fetch.enable", json!({ "patterns": asked }))
            .await?;
        // Workers of no page in particular, to be told the browser's name. And
        // windows a page opens, which would wait for ever if left out.
        let kinds = ["service_worker", "shared_worker", "page"];
        let waiting = json!({
            "autoAttach": true, "waitForDebuggerOnStart": true, "flatten": true,
            "filter": kinds.map(|kind| json!({ "type": kind })),
        });
        connection
            .call(None, "Target.setAutoAttach", waiting)
            .await?;
        restrict(&connection, None, &[]).await?;
        connection
            .call(
                None,
                "Target.setDiscoverTargets",
                json!({ "discover": true }),
            )
            .await?;

        let run = {
            let mut inner = self.lock();
            inner.runs += 1;
            inner.running = Some(Running {
                connection: connection.clone(),
                process,
                program,
                scale: display.map_or(1.0, |display| display.scale),
                identity,
                version,
                is_scheme_told: false,
                files: None,
            });
            inner.runs
        };
        self.0
            .ctx
            .spawn(self.clone().listen(run, connection.clone(), events));
        if !is_as_kept {
            self.set_scheme(run, is_dark).await;
        }
        self.0
            .ctx
            .spawn(self.clone().follow_look(run, look, is_dark));
        self.0
            .ctx
            .spawn(self.clone().rest_service_workers(run, connection.clone()));
        Ok(connection)
    }

    /// Ends the service workers no page has used for a while, as the browser
    /// does with those nobody is attached to.
    async fn rest_service_workers(self, run: u64, connection: Connection) {
        let mut idle = HashSet::new();
        loop {
            tokio::time::sleep(SERVICE_WORKER_IDLE).await;
            let only = json!({ "filter": [{ "type": "service_worker" }] });
            let Ok(all) = connection.call(None, "Target.getTargets", only).await else {
                return;
            };
            let all = all["targetInfos"].as_array().into_iter().flatten();
            let mut all = HashSet::from_iter(
                all.filter_map(|worker| Some(worker["targetId"].as_str()?.to_string())),
            );
            {
                let inner = self.lock();
                if inner.runs != run {
                    return;
                }
                let pages = inner.tabs.values().filter_map(|entry| entry.page.as_ref());
                for worker in pages.flat_map(|page| page.service_workers.values()) {
                    all.remove(worker);
                }
            }
            for worker in all.intersection(&idle) {
                close_target(&connection, worker);
            }
            idle = all;
        }
    }

    /// Has the browser look as the user's computer does, as they change that.
    async fn follow_look(self, run: u64, mut look: watch::Receiver<Look>, mut is_dark: bool) {
        while look.changed().await.is_ok() {
            let now = *look.borrow_and_update();
            if self.lock().runs != run {
                return;
            }
            if now.is_dark != is_dark {
                is_dark = now.is_dark;
                self.set_scheme(run, is_dark).await;
            }
            let tabs = Vec::from_iter(self.lock().tabs.keys().cloned());
            for tab_id in tabs {
                let media = self.media(&tab_id);
                for link in self.links(&tab_id) {
                    link.post("Emulation.setEmulatedMedia", media.clone());
                }
            }
        }
    }

    /// Changes the browser's own setting, or else has its pages told.
    async fn set_scheme(&self, run: u64, is_dark: bool) {
        let Err(e) = self.change_scheme(is_dark).await else {
            return;
        };
        let mut inner = self.lock();
        if inner.runs != run {
            return;
        }
        if let Some(running) = &mut inner.running {
            eprintln!("[browser] its pages are told the scheme, as it wouldn't take it: {e}");
            running.is_scheme_told = true;
        }
    }

    async fn change_scheme(&self, is_dark: bool) -> Result<(), String> {
        let connection = self.connection().ok_or("It stopped.")?;
        // In a window of its own, so it's in front of no tab.
        let params = json!({ "url": BLANK, "newWindow": true });
        let made = connection.call(None, "Target.createTarget", params).await?;
        let target = made["targetId"].as_str().unwrap_or_default();
        self.lock().popups.remove(target);
        let changed = look::change_scheme(&connection, target, is_dark);
        let changed = tokio::time::timeout(launch::START_TIMEOUT, changed).await;
        close_target(&connection, target);
        changed.unwrap_or_else(|_| Err(launch::TOO_LONG.into()))
    }

    /// What each page and frame is told of the user's look. The setting that
    /// tells websites isn't the files' context's.
    fn media(&self, tab_id: &str) -> Value {
        let inner = self.lock();
        let is_scheme_told = inner.running.as_ref().is_some_and(|r| r.is_scheme_told);
        let is_scheme_told = is_scheme_told || inner.pages(tab_id).is_some();
        self.0.options.look.borrow().media(is_scheme_told)
    }

    /// Ends the browser, and gives the tabs that had a page, with its address.
    async fn stop(&self) -> Vec<(String, String)> {
        let (running, open) = {
            let mut inner = self.lock();
            let running = inner.running.take();
            // Whatever it still says is old news.
            inner.runs += 1;
            inner.popups.clear();
            let mut open = Vec::new();
            let tabs = Vec::from_iter(inner.tabs.keys().cloned());
            for tab_id in tabs {
                let address = inner.address(&tab_id).unwrap_or_default();
                let page = inner.tabs.get_mut(&tab_id).and_then(|e| e.page.take());
                if page.is_some() && !address.is_empty() {
                    open.push((tab_id, address));
                }
            }
            (running, open)
        };
        if let Some(running) = running {
            running.process.close(&running.connection).await;
        }
        open
    }

    /// Loads tabs again, in a new browser.
    fn reopen(&self, tabs: Vec<(String, String)>) {
        for (tab_id, url) in tabs {
            let browser = self.clone();
            self.0.ctx.spawn(async move {
                let _ = browser.navigate(&tab_id, &url).await;
            });
        }
    }

    async fn make_page(&self, tab_id: &str, connection: Connection) -> Result<Link, String> {
        // In a window of its own: only a window's front tab is drawn.
        let (view, is_file) = {
            let inner = self.lock();
            let view = inner.tabs.get(tab_id).and_then(|entry| entry.view);
            (view, inner.pages(tab_id).is_some())
        };
        let mut params = json!({ "url": BLANK, "newWindow": true });
        if is_file {
            params["browserContextId"] = self.files_context(&connection).await?.into();
        }
        if let Some(View { screen, .. }) = view {
            // Room enough to see what's around the page.
            params["width"] = screen.width.into();
            params["height"] = screen.height.into();
        }
        let made = connection.call(None, "Target.createTarget", params).await?;
        let target = made["targetId"].as_str().unwrap_or_default().to_string();
        let params = json!({ "targetId": target, "flatten": true });
        let attached = connection
            .call(None, "Target.attachToTarget", params)
            .await?;
        let session = attached["sessionId"]
            .as_str()
            .unwrap_or_default()
            .to_string();
        let link = Link {
            connection,
            session,
        };
        self.prepare(tab_id, &link).await?;
        let window = Window::of(&link, &target).await?;
        for (method, params) in [
            // Drags would otherwise wait for a pointer there isn't.
            ("Input.setInterceptDrags", json!({ "enabled": true })),
            (
                "Page.setInterceptFileChooserDialog",
                json!({ "enabled": true }),
            ),
            // The caret blinks, though the window it's in never has the focus.
            (
                "Emulation.setFocusEmulationEnabled",
                json!({ "enabled": true }),
            ),
        ] {
            link.call(method, params).await?;
        }
        // Newer than the rest, and only saves work.
        link.post("Page.setPrerenderingAllowed", json!({ "isAllowed": false }));

        let (input, events) = mpsc::unbounded_channel();
        let drag = SharedDrag::default();
        let (view, is_heard) = {
            let mut inner = self.lock();
            inner.popups.remove(&target);
            let Some(entry) = inner.tabs.get_mut(tab_id) else {
                close_target(&link.connection, &target);
                return Err("The tab was closed.".into());
            };
            entry.agent.lose_page();
            if let Some(trail) = &mut entry.tab.state.trail {
                trail.forget_entries();
            }
            entry.page = Some(Page {
                target,
                session: link.session.clone(),
                window,
                parts: HashMap::new(),
                service_workers: HashMap::new(),
                frames: HashSet::new(),
                input,
                drag: drag.clone(),
                shrunk: 1.0,
                pressed_at: None,
                active_at: None,
                is_filmed: false,
                films: 0,
                is_new: true,
                dialog_session: None,
                chooser: None,
            });
            (entry.view, entry.agent.is_heard)
        };
        self.0.ctx.spawn(input::play(
            events,
            link.connection.clone(),
            link.session.clone(),
            drag,
        ));
        if let Some(view) = view {
            window.fit(&link, view);
        }
        if is_heard {
            link.call("Network.enable", json!({})).await?;
        }
        link.call("Emulation.setEmulatedMedia", self.media(tab_id))
            .await?;
        self.film(tab_id, link.clone());
        Ok(link)
    }

    /// Where the pages of HTML files are, made for the first. What's set for the
    /// whole browser is each context's own.
    async fn files_context(&self, connection: &Connection) -> Result<String, String> {
        let made = self.lock().running.as_ref().and_then(|r| r.files.clone());
        if let Some(made) = made {
            return Ok(made);
        }
        let context = files::make_context(connection).await?;
        if let Some(running) = &mut self.lock().running {
            running.files = Some(context.clone());
        }
        Ok(context)
    }

    /// Starts the tab's pictures, if it's on screen and they aren't coming. Now
    /// and then the browser leaves out the one of a page's new size, and a page
    /// that doesn't change gets no other: then it's asked again.
    fn film(&self, tab_id: &str, link: Link) {
        let film = {
            let mut inner = self.lock();
            let inner = &mut *inner;
            let (Some(running), Some(entry)) = (&inner.running, inner.tabs.get_mut(tab_id)) else {
                return;
            };
            match (&mut entry.page, entry.view) {
                (Some(page), Some(view)) if entry.is_shown && !page.is_filmed => {
                    page.is_filmed = true;
                    page.films += 1;
                    let size = [view.width, view.height];
                    let size = size.map(|length| f64::from(length) * running.scale);
                    entry.frames.expect(size);
                    page.films
                }
                _ => return,
            }
        };
        let (browser, tab_id) = (self.clone(), tab_id.to_string());
        self.0.ctx.spawn(async move {
            let mut tries = 0;
            loop {
                let (answer, whole) = {
                    let inner = browser.lock();
                    let Some(entry) = inner.tabs.get(&tab_id) else {
                        return;
                    };
                    if entry.page.as_ref().is_none_or(|page| page.films != film) {
                        return;
                    }
                    if tries > 0 {
                        link.post("Page.stopScreencast", json!({}));
                    }
                    let params =
                        json!({ "format": "jpeg", "quality": JPEG_QUALITY, "everyNthFrame": 1 });
                    let answer = link.call("Page.startScreencast", params);
                    (answer, entry.frames.whole())
                };
                match answer.await {
                    Ok(_) => {}
                    Err(e) if e == BETWEEN_PAGES => {
                        tokio::time::sleep(ASK_AGAIN).await;
                        continue;
                    }
                    Err(_) => return,
                }
                let patience = FIRST_PICTURE * 2_u32.pow(tries);
                tries += 1;
                let is_there = tokio::time::timeout(patience, whole).await.is_ok();
                if is_there || tries == FILMING_TRIES {
                    return;
                }
            }
        });
    }

    fn stop_filming(&self, tab_id: &str, link: &Link) {
        if let Some(page) = self.lock().page(tab_id) {
            if std::mem::take(&mut page.is_filmed) {
                page.films += 1;
                link.post("Page.stopScreencast", json!({}));
            }
        }
    }

    /// Whom a tab's pages say they're shown by.
    fn identity(&self, tab_id: &str) -> Option<Value> {
        let inner = self.lock();
        let running = inner.running.as_ref()?;
        let view = inner.tabs.get(tab_id).and_then(|entry| entry.view);
        let emulated = view.and_then(|view| view.emulated);
        let own = &running.identity;
        Some(devices::identity(emulated, &running.version, own))
    }

    /// Has a page or frame say that.
    async fn identify(&self, tab_id: &str, link: &Link) -> Result<(), String> {
        if let Some(identity) = self.identity(tab_id) {
            link.call("Emulation.setUserAgentOverride", identity)
                .await?;
        }
        Ok(())
    }

    /// Puts our scripts in a page, or in a frame with a process of its own, and
    /// has it do the same for the frames under it.
    async fn prepare(&self, tab_id: &str, link: &Link) -> Result<(), String> {
        self.identify(tab_id, link).await?;
        let mine = json!({
            "source": include_str!("page.js"), "worldName": BINDING, "runImmediately": true,
        });
        let pages = json!({ "source": include_str!("clipboard.js"), "runImmediately": true });
        // Workers and worklets wait too, so none is filtered out here: one that
        // is would wait for ever.
        let parts = json!({ "autoAttach": true, "waitForDebuggerOnStart": true, "flatten": true });
        for (method, params) in [
            ("Page.enable", json!({})),
            ("Runtime.enable", json!({})),
            // Files that didn't load, for an agent that comes to look.
            ("Log.enable", json!({})),
            (
                "Runtime.addBinding",
                json!({ "name": BINDING, "executionContextName": BINDING }),
            ),
            ("Page.addScriptToEvaluateOnNewDocument", mine),
            ("Page.addScriptToEvaluateOnNewDocument", pages),
            ("Target.setAutoAttach", parts),
        ] {
            link.call(method, params).await?;
        }
        let (emulated, is_driven) = self.lock().touched(tab_id);
        if emulated.is_some() {
            for (method, params) in devices::touch(emulated, is_driven) {
                link.call(method, params).await?;
            }
        }
        Ok(())
    }

    async fn prepare_part(&self, tab_id: &str, link: &Link) -> Result<(), String> {
        self.prepare(tab_id, link).await?;
        link.call("Emulation.setEmulatedMedia", self.media(tab_id))
            .await?;
        let is_heard = {
            let inner = self.lock();
            let entry = inner.tabs.get(tab_id);
            entry.is_some_and(|entry| entry.agent.is_heard)
        };
        if is_heard {
            link.call("Network.enable", json!({})).await?;
        }
        Ok(())
    }
}

// Rules and news.
impl Browser {
    /// Whether the tab may load `address` right now.
    fn judge(&self, tab_id: &str, address: &str) -> Verdict {
        let pages = self.lock().pages(tab_id).cloned();
        match pages {
            Some(pages) if pages.has(address) => Verdict::Allowed,
            Some(_) => Verdict::Refused {
                host: String::new(),
            },
            None => self.judge_site(tab_id, address),
        }
    }

    /// `judge` for a frame in the tab's page.
    fn judge_frame(&self, tab_id: &str, address: &str) -> Verdict {
        let pages = self.lock().pages(tab_id).cloned();
        match pages {
            Some(pages) if pages.has(address) => Verdict::Allowed,
            _ => self.judge_site(tab_id, address),
        }
    }

    fn judge_site(&self, tab_id: &str, address: &str) -> Verdict {
        let once = {
            let inner = self.lock();
            let entry = inner.tabs.get(tab_id);
            entry.map(|entry| entry.tab.once.clone())
        };
        if Url::parse(address).is_ok_and(|url| project_pages::is_address(&url)) {
            let host = String::new();
            return Verdict::Refused { host };
        }
        let preferences = self.0.ctx.state.device_preferences.lock().unwrap();
        Rules {
            sites: &preferences.browser_allowed_sites,
            once: &once.unwrap_or_default(),
            own: &self.0.options.own,
        }
        .judge(address)
    }

    /// `judge` for something a page is about to do: a refusal is reported.
    /// `frame`: the frame it's for.
    fn may_load(&self, tab_id: &str, frame: &str, address: &str) -> bool {
        let (pages, is_main) = {
            let mut inner = self.lock();
            let pages = inner.pages(tab_id).cloned();
            let page = inner.page(tab_id);
            (pages, page.is_none_or(|page| page.target == frame))
        };
        if let Some(pages) = pages.filter(|_| is_main) {
            return self.may_turn(tab_id, &pages, address);
        }
        let Verdict::Refused { host } = self.judge_frame(tab_id, address) else {
            return true;
        };
        let (pressed_at, is_frame) = {
            let mut inner = self.lock();
            let page = inner.page(tab_id);
            page.map_or((None, false), |page| {
                (page.pressed_at.take(), page.frames.contains(frame))
            })
        };
        let is_by_user = pressed_at.is_some_and(|at| at.elapsed() < ACTIVATION);
        self.change(tab_id, |tab| {
            tab.refuse_load(address, &host, is_frame, is_by_user);
        });
        false
    }

    /// Changes the tab and tells the app, if that made a difference. A tab
    /// that has closed stays closed.
    fn change(&self, tab_id: &str, f: impl FnOnce(&mut Tab)) -> BrowserState {
        let mut inner = self.lock();
        let Some(entry) = inner.tabs.get_mut(tab_id) else {
            return BrowserState::default();
        };
        f(&mut entry.tab);
        entry.tab.state.agent = entry.agent_state();
        entry.agent.tell();
        if let Some(state) = entry.tab.take_change() {
            // Under the lock, so the last one sent is the last one made.
            let state = Box::new(state);
            let _ = self.0.options.events.send(BrowserEvent::State { state });
        }
        entry.tab.state.clone()
    }

    fn report(&self, tab_id: &str) -> BrowserState {
        self.change(tab_id, |_| {})
    }

    /// Loads `url`. The task ends with `Page.navigate`'s answer.
    fn load(
        &self,
        tab_id: &str,
        link: Link,
        url: Url,
    ) -> tokio::task::JoinHandle<Result<Value, String>> {
        let (browser, tab_id) = (self.clone(), tab_id.to_string());
        self.0.ctx.spawn(async move {
            // Answered once the server has, so nobody waits for it.
            let answer = link
                .call("Page.navigate", json!({ "url": url.as_str() }))
                .await;
            match &answer {
                Err(e) if browser.link(&tab_id).is_some() => {
                    browser.change(&tab_id, |tab| tab.fail(e.clone()));
                }
                // A part of the same page: nothing loads, so nothing stops.
                Ok(answer) if answer["loaderId"].is_null() => {
                    browser.change(&tab_id, Tab::stopped);
                }
                _ => {}
            }
            answer
        })
    }

    /// Ends the windows a page opened that have nowhere to go yet.
    fn close_popups(&self, connection: &Connection, opener: &str) {
        self.lock().popups.retain(|target, by| {
            let goes = by.as_deref() == Some(opener);
            if goes {
                close_target(connection, target);
            }
            !goes
        });
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ScreencastFrame<'a> {
    #[serde(borrow)]
    data: Cow<'a, str>,
    session_id: i64,
    metadata: ScreencastMetadata,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ScreencastMetadata {
    page_scale_factor: f64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RequestPaused {
    request_id: String,
    frame_id: String,
    request: PausedRequest,
    resource_type: String,
}

#[derive(Deserialize)]
struct PausedRequest {
    url: String,
    #[serde(default)]
    headers: BTreeMap<String, String>,
}

/// The events that are about a frame.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct AboutFrame {
    frame_id: String,
    #[serde(default)]
    url: String,
    #[serde(default)]
    reason: String,
}

#[derive(Deserialize)]
struct Navigated {
    frame: CommittedFrame,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CommittedFrame {
    id: String,
    url: String,
    parent_id: Option<String>,
    /// Set when this is the browser's page about why that didn't load.
    unreachable_url: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct AboutTarget {
    session_id: Option<String>,
    target_info: TargetInfo,
    #[serde(default)]
    waiting_for_debugger: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct TargetInfo {
    target_id: String,
    r#type: String,
    opener_id: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct TargetId {
    target_id: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct DialogOpening {
    message: String,
    r#type: DialogKind,
    #[serde(default)]
    default_prompt: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ChooserOpened {
    mode: String,
    backend_node_id: Option<i64>,
}

// What the browser tells us.
impl Browser {
    async fn listen(
        self,
        run: u64,
        connection: Connection,
        mut events: mpsc::UnboundedReceiver<Event>,
    ) {
        while let Some(event) = events.recv().await {
            if self.lock().runs != run {
                return;
            }
            self.hear(&connection, event);
        }
        // It crashed, or someone else ended it.
        let left = {
            let mut inner = self.lock();
            if inner.runs != run {
                return;
            }
            inner.running = None;
            inner.popups.clear();
            let tabs = inner.tabs.iter_mut();
            let left = tabs.filter_map(|(id, entry)| entry.page.take().map(|_| id.clone()));
            Vec::from_iter(left)
        };
        for tab_id in left {
            self.change(&tab_id, |tab| tab.fail("The browser stopped.".into()));
        }
    }

    fn hear(&self, connection: &Connection, event: Event) {
        let Some(session) = event.session.as_deref() else {
            self.hear_browser(connection, &event);
            return;
        };
        let tab_id = self.lock().tab_with(|page| page.has_session(session));
        let Some(tab_id) = tab_id else {
            return;
        };
        self.hear_page(connection, &tab_id, session, &event);
    }

    fn hear_browser(&self, connection: &Connection, event: &Event) {
        match event.method.as_str() {
            "Fetch.requestPaused" => {
                let Some(paused) = event.params::<RequestPaused>() else {
                    return;
                };
                let url = Url::parse(&paused.request.url).ok();
                if paused.resource_type == "Document" {
                    self.decide(connection, paused);
                } else if url.is_some_and(|url| project_pages::is_address(&url)) {
                    self.serve(connection, paused);
                } else {
                    self.name_script(connection, paused);
                }
            }
            "Target.attachedToTarget" => {
                let Some(AboutTarget {
                    session_id: Some(session),
                    target_info,
                    // Not a page we attached to ourselves.
                    waiting_for_debugger: true,
                }) = event.params()
                else {
                    return;
                };
                let link = Link {
                    connection: connection.clone(),
                    session,
                };
                if target_info.r#type == "page" {
                    release(&link, []);
                    let done = json!({ "sessionId": link.session });
                    connection.post(None, "Target.detachFromTarget", done);
                    return;
                }
                let inner = self.lock();
                let identity = inner.running.as_ref().map(|r| r.identity.clone());
                let identity = identity.map(|it| ("Emulation.setUserAgentOverride", it));
                let name = json!({ "expression": include_str!("worker.js") });
                release(
                    &link,
                    identity.into_iter().chain([("Runtime.evaluate", name)]),
                );
            }
            "Target.targetCreated" => {
                let Some(AboutTarget { target_info, .. }) = event.params() else {
                    return;
                };
                let mut inner = self.lock();
                let is_ours = inner
                    .tab_with(|page| page.target == target_info.target_id)
                    .is_some();
                if target_info.r#type == "page" && !is_ours {
                    let TargetInfo {
                        target_id,
                        opener_id,
                        ..
                    } = target_info;
                    inner.popups.insert(target_id, opener_id);
                }
            }
            "Target.targetDestroyed" => {
                if let Some(TargetId { target_id }) = event.params() {
                    self.lock().popups.remove(&target_id);
                    self.lose(&target_id, "The page closed itself.");
                }
            }
            "Target.targetCrashed" => {
                if let Some(TargetId { target_id }) = event.params() {
                    if self.lose(&target_id, "The page crashed.") {
                        close_target(connection, &target_id);
                    }
                }
            }
            _ => {}
        }
    }

    /// The page is no more. Whether it was one of ours.
    fn lose(&self, target: &str, why: &str) -> bool {
        let lost = {
            let mut inner = self.lock();
            let tab_id = inner.tab_with(|page| page.target == target);
            if let Some(entry) = tab_id.as_ref().and_then(|id| inner.tabs.get_mut(id)) {
                entry.page = None;
            }
            tab_id
        };
        if let Some(tab_id) = &lost {
            self.change(tab_id, |tab| tab.fail(why.into()));
        }
        lost.is_some()
    }

    /// The browser asks for a service worker's script itself, before there's a
    /// worker that could be told what it's called. Anything else goes on as is.
    fn name_script(&self, connection: &Connection, paused: RequestPaused) {
        let mut headers = paused.request.headers;
        let mut go_on = json!({ "requestId": paused.request_id });
        if headers.contains_key("Service-Worker") {
            let inner = self.lock();
            let running = inner.running.as_ref();
            if let Some(name) = running.and_then(|r| r.identity["userAgent"].as_str()) {
                headers.insert("User-Agent".into(), name.into());
                let headers = headers.iter();
                let headers = headers.map(|(name, value)| json!({ "name": name, "value": value }));
                go_on["headers"] = headers.collect();
            }
        }
        connection.post(None, "Fetch.continueRequest", go_on);
    }

    /// A page, or a frame in one, asks to load a document.
    fn decide(&self, connection: &Connection, paused: RequestPaused) {
        let frame = &paused.frame_id;
        let (tab_id, popup) = {
            let mut inner = self.lock();
            let tab_id = inner.tab_with(|page| page.has_frame(frame));
            // Whichever tab was last used, when the browser doesn't say who
            // opened it (a middle click).
            let popup = inner.popups.remove(frame).map(|opener| {
                let opener = opener.and_then(|by| inner.tab_with(|page| page.target == by));
                opener.or_else(|| {
                    let used = |entry: &Entry| entry.page.as_ref()?.active_at;
                    let tabs = inner.tabs.iter().filter(|(_, entry)| used(entry).is_some());
                    let last = tabs.max_by_key(|(_, entry)| used(entry));
                    last.map(|(tab_id, _)| tab_id.clone())
                })
            });
            (tab_id, popup)
        };
        if let Some(tab_id) = tab_id {
            let is_allowed = self.may_load(&tab_id, frame, &paused.request.url);
            self.answer(connection, paused, is_allowed);
        } else if let Some(opener) = popup {
            let url = paused.request.url.clone();
            let frame = frame.clone();
            self.answer(connection, paused, false);
            close_target(connection, &frame);
            if let Some(opener) = opener {
                self.open_in_place(&opener, &url);
            }
        } else {
            let (browser, connection) = (self.clone(), connection.clone());
            self.0.ctx.spawn(async move {
                let tab_id = browser.find_frame(&paused.frame_id).await;
                let RequestPaused {
                    frame_id, request, ..
                } = &paused;
                let is_allowed =
                    tab_id.is_some_and(|tab_id| browser.may_load(&tab_id, frame_id, &request.url));
                browser.answer(&connection, paused, is_allowed);
            });
        }
    }

    fn answer(&self, connection: &Connection, paused: RequestPaused, is_allowed: bool) {
        let id = &paused.request_id;
        let url = Url::parse(&paused.request.url).ok();
        if !is_allowed {
            // Aborted, so the page that asked stays as it is.
            let refusal = json!({ "requestId": id, "errorReason": "Aborted" });
            connection.post(None, "Fetch.failRequest", refusal);
        } else if url.is_some_and(|url| project_pages::is_address(&url)) {
            self.serve(connection, paused);
        } else {
            connection.post(None, "Fetch.continueRequest", json!({ "requestId": id }));
        }
    }

    /// The tab a frame is in, when it asks before we've heard of it.
    async fn find_frame(&self, frame: &str) -> Option<String> {
        fn has(tree: &Value, frame: &str) -> bool {
            let children = tree["childFrames"].as_array();
            tree["frame"]["id"] == frame
                || children.is_some_and(|children| children.iter().any(|tree| has(tree, frame)))
        }
        let sessions: Vec<(String, String)> = {
            let inner = self.lock();
            let pages = inner
                .tabs
                .iter()
                .filter_map(|(tab_id, entry)| Some((tab_id, entry.page.as_ref()?)));
            pages
                .flat_map(|(tab_id, page)| {
                    let sessions = page.parts.keys().chain([&page.session]);
                    sessions.map(|session| (tab_id.clone(), session.clone()))
                })
                .collect()
        };
        let connection = self.connection()?;
        for (tab_id, session) in sessions {
            let tree = connection
                .call(Some(&session), "Page.getFrameTree", json!({}))
                .await;
            if tree.is_ok_and(|tree| has(&tree["frameTree"], frame)) {
                return Some(tab_id);
            }
        }
        None
    }

    /// A window a page opened, or a link to one: shown in the page's place.
    fn open_in_place(&self, tab_id: &str, url: &str) {
        let page = self.lock().page(tab_id).map(|page| page.target.clone());
        if !self.may_load(tab_id, &page.unwrap_or_default(), url) {
            return;
        }
        if let Some(link) = self.link(tab_id) {
            link.post("Page.navigate", json!({ "url": url }));
        }
    }

    fn hear_page(&self, connection: &Connection, tab_id: &str, session: &str, event: &Event) {
        let is_main = |frame: &str| {
            let mut inner = self.lock();
            inner.page(tab_id).is_some_and(|page| page.target == frame)
        };
        self.hear_agent(tab_id, session, event);
        match event.method.as_str() {
            "Page.screencastFrame" => {
                let Some(frame) = event.params::<ScreencastFrame>() else {
                    return;
                };
                let ack = json!({ "sessionId": frame.session_id });
                connection.post(Some(session), "Page.screencastFrameAck", ack);
                let Ok(jpeg) = BASE64_STANDARD.decode(frame.data.as_bytes()) else {
                    return;
                };
                let mut inner = self.lock();
                let shrunk = frame.metadata.page_scale_factor;
                let before = inner
                    .page(tab_id)
                    .map(|page| std::mem::replace(&mut page.shrunk, shrunk));
                let shown = &mut *inner;
                if let (Some(running), Some(entry)) = (&shown.running, shown.tabs.get_mut(tab_id)) {
                    entry.frames.put(running.scale as f32, jpeg);
                }
                let is_moved = before != Some(shrunk);
                drop(inner);
                if is_moved {
                    self.report(tab_id);
                }
            }
            "Page.frameAttached" => {
                if let Some(frame) = event.params::<AboutFrame>() {
                    if let Some(page) = self.lock().page(tab_id) {
                        page.frames.insert(frame.frame_id);
                    }
                }
            }
            "Page.frameDetached" => {
                // "swap": it only moves to a process of its own.
                let gone = event.params::<AboutFrame>();
                if let Some(frame) = gone.filter(|frame| frame.reason != "swap") {
                    if let Some(page) = self.lock().page(tab_id) {
                        page.frames.remove(&frame.frame_id);
                    }
                }
            }
            "Page.frameStartedLoading" => {
                let frame = event.params::<AboutFrame>();
                if frame.is_some_and(|frame| is_main(&frame.frame_id)) {
                    self.change(tab_id, Tab::started);
                }
            }
            "Page.frameStoppedLoading" => {
                let frame = event.params::<AboutFrame>();
                if frame.is_some_and(|frame| is_main(&frame.frame_id)) {
                    self.change(tab_id, Tab::stopped);
                }
            }
            "Page.navigatedWithinDocument" => {
                let frame = event.params::<AboutFrame>();
                if let Some(frame) = frame.filter(|frame| is_main(&frame.frame_id)) {
                    let url = self.shown(tab_id, &frame.url);
                    self.change(tab_id, |tab| tab.moved(&url));
                    self.look_up_history(tab_id, false);
                }
            }
            "Page.frameNavigated" => {
                if let Some(Navigated { frame }) = event.params() {
                    self.committed(connection, tab_id, session, frame);
                }
            }
            "Page.downloadWillBegin" => {
                self.change(tab_id, Tab::refuse_download);
            }
            "Page.javascriptDialogOpening" => {
                let Some(opening) = event.params::<DialogOpening>() else {
                    return;
                };
                if let Some(page) = self.lock().page(tab_id) {
                    page.dialog_session = Some(session.to_string());
                }
                let dialog = Dialog {
                    kind: opening.r#type,
                    message: opening.message,
                    default_text: opening.default_prompt,
                };
                self.change(tab_id, |tab| tab.state.dialog = Some(dialog));
            }
            "Page.javascriptDialogClosed" => {
                self.change(tab_id, |tab| tab.state.dialog = None);
            }
            "Page.fileChooserOpened" => {
                let Some(opened) = event.params::<ChooserOpened>() else {
                    return;
                };
                let Some(node) = opened.backend_node_id else {
                    return;
                };
                if let Some(page) = self.lock().page(tab_id) {
                    page.chooser = Some((session.to_string(), node));
                }
                // The user isn't asked for files a page wants from an agent.
                if let Some(entry) = self.lock().tabs.get_mut(tab_id) {
                    if entry.agent.hold.is_driven() {
                        entry.agent.want_file();
                        return;
                    }
                }
                let _ = self.0.options.events.send(BrowserEvent::ChooseFiles {
                    tab_id: tab_id.to_string(),
                    is_multiple: opened.mode == "selectMultiple",
                });
            }
            "Input.dragIntercepted" => {
                let data = event.params::<Value>().map(|mut p| p["data"].take());
                if let (Some(data), Some(page)) = (data, self.lock().page(tab_id)) {
                    page.drag.lock().unwrap().start(data);
                }
            }
            "Runtime.bindingCalled" => {
                let Some(call) = event.params::<Value>() else {
                    return;
                };
                let said = call["payload"].as_str().map(serde_json::from_str);
                if let Some(Ok((kind, value))) = said {
                    self.said(tab_id, session, kind, value);
                }
            }
            "Target.attachedToTarget" => {
                let Some(AboutTarget {
                    session_id: Some(part),
                    target_info,
                    ..
                }) = event.params()
                else {
                    return;
                };
                let is_frame = target_info.r#type == "iframe";
                if let Some(page) = self.lock().page(tab_id) {
                    if is_frame {
                        page.frames.insert(target_info.target_id.clone());
                        page.parts.insert(part.clone(), target_info.target_id);
                    } else if target_info.r#type == "service_worker" {
                        let worker = target_info.target_id;
                        page.service_workers.insert(part.clone(), worker);
                    }
                }
                let link = Link {
                    connection: connection.clone(),
                    session: part,
                };
                if !is_frame {
                    let identity = self.identity(tab_id);
                    let identity = identity.map(|it| ("Emulation.setUserAgentOverride", it));
                    release(&link, identity);
                    return;
                }
                let (browser, tab_id) = (self.clone(), tab_id.to_string());
                self.0.ctx.spawn(async move {
                    // Whatever comes of it, it has waited for this.
                    let _ = browser.prepare_part(&tab_id, &link).await;
                    link.post("Runtime.runIfWaitingForDebugger", json!({}));
                });
            }
            "Target.detachedFromTarget" => {
                let part = event.params::<Value>();
                let part = part.as_ref().and_then(|p| p["sessionId"].as_str());
                if let (Some(part), Some(page)) = (part, self.lock().page(tab_id)) {
                    page.parts.remove(part);
                    page.service_workers.remove(part);
                }
            }
            _ => {}
        }
    }

    /// What `page.js` said.
    fn said(&self, tab_id: &str, session: &str, kind: &str, value: String) {
        let is_driven = self.lock().touched(tab_id).1;
        let tab_id = tab_id.to_string();
        let news = match kind {
            // One the browser wouldn't follow, in any tab.
            "link" => {
                let is_file = self.lock().pages(&tab_id).is_some();
                if is_file {
                    self.lead_to(&tab_id, value);
                }
                return;
            }
            "title" => {
                let is_whole = self
                    .lock()
                    .page(&tab_id)
                    .is_some_and(|page| page.session == session);
                if is_whole {
                    self.change(&tab_id, |tab| tab.titled(&value));
                }
                return;
            }
            "cursor" => BrowserEvent::Cursor {
                tab_id,
                cursor: value,
            },
            "copied" => {
                let active_at = self.lock().page(&tab_id).and_then(|page| page.active_at);
                if !active_at.is_some_and(|at| at.elapsed() < ACTIVATION) {
                    return;
                }
                BrowserEvent::Copied { text: value }
            }
            _ => return,
        };
        // What an agent copies doesn't end up on the user's clipboard.
        if !is_driven {
            let _ = self.0.options.events.send(news);
        }
    }

    /// A page or frame is there.
    fn committed(
        &self,
        connection: &Connection,
        tab_id: &str,
        session: &str,
        frame: CommittedFrame,
    ) {
        let is_main = {
            let mut inner = self.lock();
            let page = inner.page(tab_id);
            frame.parent_id.is_none() && page.is_some_and(|page| page.target == frame.id)
        };
        let is_web = frame.url.starts_with("http:") || frame.url.starts_with("https:");
        // It made no request that could be refused: a site can answer for
        // itself, from what it stored here while it was still allowed.
        let verdict = match is_main {
            true => self.judge(tab_id, &frame.url),
            false => self.judge_frame(tab_id, &frame.url),
        };
        let refused = match verdict {
            Verdict::Refused { host } if is_web => Some(host),
            _ => None,
        };
        if let Some(host) = &refused {
            let empty = json!({ "url": BLANK, "frameId": frame.id });
            connection.post(Some(session), "Page.navigate", empty);
            if !is_main {
                self.change(tab_id, |tab| {
                    tab.refuse_load(&frame.url, host, true, false);
                });
            }
        }
        if !is_main {
            return;
        }
        let url = frame.unreachable_url.as_deref().unwrap_or(&frame.url);
        let is_error = frame.unreachable_url.is_some();
        let shown = self.shown(tab_id, url);
        self.change(tab_id, |tab| {
            tab.committed(&shown, is_error);
            if let Some(host) = &refused {
                tab.refuse_shown(url, host);
            }
        });
        let Some(link) = self.link(tab_id) else {
            return;
        };
        self.close_popups(connection, &frame.id);
        if is_error {
            self.explain(tab_id, link, url);
        }
        let is_first = {
            let mut inner = self.lock();
            let page = inner.page(tab_id);
            page.is_some_and(|page| std::mem::take(&mut page.is_new))
        };
        self.look_up_history(tab_id, is_first);
    }

    /// Reads why the page didn't load off the browser's own page about it: the
    /// one place it says so for a link as well as for a typed address.
    fn explain(&self, tab_id: &str, link: Link, url: &str) {
        const READ: &str = "new Promise((done) => {
            if (document.readyState === 'complete') done();
            else addEventListener('load', done);
        }).then(() => document.querySelector('.error-code')?.textContent ?? '')";
        let (browser, tab_id, server) = (self.clone(), tab_id.to_string(), server_of(url));
        let commits = self.lock().tabs.get(&tab_id).map(|e| e.tab.commits);
        self.0.ctx.spawn(async move {
            let params = json!({ "expression": READ, "awaitPromise": true, "returnByValue": true });
            let read = link.call("Runtime.evaluate", params).await;
            let code = read
                .ok()
                .and_then(|read| Some(read["result"]["value"].as_str()?.to_string()));
            browser.change(&tab_id, |tab| {
                if Some(tab.commits) == commits {
                    tab.fail(describe_error(&code.unwrap_or_default(), &server));
                }
            });
        });
    }

    /// Whether there's a page to go back or forward to. The empty page a tab is
    /// made with is no such thing: `is_first` is the one that comes after it.
    fn look_up_history(&self, tab_id: &str, is_first: bool) {
        let (browser, tab_id) = (self.clone(), tab_id.to_string());
        self.0.ctx.spawn(async move {
            let Some(link) = browser.link(&tab_id) else {
                return;
            };
            if is_first {
                let _ = link
                    .call_settled("Page.resetNavigationHistory", json!({}))
                    .await;
            }
            if let Ok(history) = History::of(&link).await {
                let pages = browser.lock().pages(&tab_id).cloned();
                browser.change(&tab_id, |tab| {
                    if let (Some(trail), Some(pages)) = (&mut tab.state.trail, &pages) {
                        trail.follow(&history, |address| pages.place(address));
                        tab.state.can_go_back = trail.step(-1).is_some();
                        tab.state.can_go_forward = trail.step(1).is_some();
                        return;
                    }
                    tab.state.can_go_back = history.step(-1).is_some();
                    tab.state.can_go_forward = history.step(1).is_some();
                });
            }
        });
    }
}

/// Tells a worker that waits what it has to know, and lets it start. All at
/// once: one that others are attached to as well may start in between, and then
/// never answers.
fn release(worker: &Link, told: impl IntoIterator<Item = (&'static str, Value)>) {
    for (method, params) in told {
        worker.post(method, params);
    }
    worker.post("Runtime.runIfWaitingForDebugger", json!({}));
}
