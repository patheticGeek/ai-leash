//! What an agent does in a tab (`tools::browser_tools`). It's any Browser tab, under
//! the same rules as for the user (`drivers` has which). They can watch it and
//! take it over (`control`); what the agent does there never reaches their
//! clipboard or files.
//!
//! How long things may take and when a page has settled is Playwright MCP's
//! (0.0.88, with Playwright 1.66): `config.ts`, `tab.ts`, `utils.ts`.

use super::{
    control::Hold,
    devices::PageSize,
    input::{self, InputEvent, Modifiers, Mouse, MouseAction, Wheel},
    keys, server_of,
    snapshot::{self, AxNode, Place, Refs, Tree},
    tab::{describe_error, Tab},
    Blocked, Browser, BrowserEvent, BrowserState, Device, Display, Emulated, Event, HistoryAction,
    Link, Screen, View, BINDING,
};
use crate::browser_sites::{typed_address, Verdict};
use base64::{prelude::BASE64_STANDARD, Engine as _};
use serde::Deserialize;
use serde_json::{json, Value};
use std::{
    collections::{HashSet, VecDeque},
    future::Future,
    pin::Pin,
    time::Duration,
};
use tokio::{
    sync::watch,
    time::{sleep, timeout, Instant},
};

/// `timeouts.navigation`: for a page's document.
const NAVIGATION: Duration = Duration::from_secs(60);
/// How much longer for the rest of it (`Tab.navigate`).
const LOAD: Duration = Duration::from_secs(5);
/// `timeouts.action`: for an element to be there to act on.
const ACTION: Duration = Duration::from_secs(5);
/// Playwright's own `DEFAULT_TIMEOUT`, for what has none of these.
const ANSWER: Duration = Duration::from_secs(30);
/// `timeouts.settle`: how long to see what an action sets off.
const SETTLE: Duration = Duration::from_millis(500);
/// For another page, when it set that off, and for requests (`waitForCompletion`).
const NEXT_PAGE: Duration = Duration::from_secs(10);
const REQUESTS: Duration = Duration::from_secs(5);
/// When to look again for an element that isn't ready (`_retryAction`).
const RETRIES: [u64; 5] = [0, 20, 100, 100, 500];
/// How many console messages and requests are kept (`page.ts`'s
/// `ensureArrayLimit`, `tab.ts`'s `kMaxEarlierNavigationRequests`).
const KEPT: usize = 200;
/// Playwright's default viewport.
const SIZE: (u32, u32) = (1280, 720);
/// The device toolbar's limits in Chromium's DevTools (`DeviceModeModel.ts`).
pub const SIZES: std::ops::RangeInclusive<u32> = 50..=9999;
/// Playwright MCP's, for a JPEG.
const JPEG_QUALITY: u32 = 90;

/// What's kept of a tab for the agent that uses it.
#[derive(Default)]
pub(super) struct Agent {
    /// Told of every change here and in the tab's state.
    pub(super) changed: watch::Sender<()>,
    pub(super) hold: Hold,
    /// One has used it, so its requests are heard. Until then the browser needn't
    /// tell of each.
    pub(super) is_heard: bool,
    /// An agent opened it, not the user.
    pub(super) is_opened_by_one: bool,
    refs: Refs,
    /// The snapshot it was last given.
    pub(super) given: Option<String>,
    pointer: (f64, f64),
    log: Log,
    wants_file: bool,
    /// Where a link led that doesn't open in an HTML file's tab.
    link: Option<String>,
}

/// What the page that's open has said and asked for.
#[derive(Default)]
struct Log {
    /// The `loaderId`s of the pages there have been, this one's last.
    loaders: Vec<String>,
    /// Its document is all there.
    is_ready: bool,
    /// What the server said of it, and how that's called.
    status: Option<(u16, String)>,
    messages: VecDeque<Message>,
    requests: VecDeque<Request>,
    /// Counts all requests there have been.
    asked: u64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub enum Level {
    Error,
    Warning,
    Info,
    Debug,
}

impl Level {
    /// Playwright MCP's `consoleLevelForMessageType`.
    fn of(kind: &str) -> Self {
        match kind {
            "assert" | "error" => Self::Error,
            "warning" => Self::Warning,
            "clear"
            | "debug"
            | "endGroup"
            | "profile"
            | "profileEnd"
            | "startGroup"
            | "startGroupCollapsed"
            | "trace"
            | "verbose" => Self::Debug,
            _ => Self::Info,
        }
    }

    pub fn parse(name: &str) -> Option<Self> {
        Some(match name {
            "error" => Self::Error,
            "warning" => Self::Warning,
            "info" => Self::Info,
            "debug" => Self::Debug,
            _ => return None,
        })
    }
}

#[derive(Debug, Clone)]
pub struct Message {
    pub level: Level,
    pub text: String,
    /// `http://localhost:3000/app.js:12`, when it says.
    pub from: String,
}

#[derive(Debug, Clone)]
pub struct Request {
    number: u64,
    id: String,
    loader: String,
    pub url: String,
    pub method: String,
    /// The protocol's `ResourceType`.
    pub kind: String,
    pub status: Option<(u16, String)>,
    pub failure: Option<String>,
    is_over: bool,
}

impl Request {
    fn is_document(&self) -> bool {
        self.kind == "Document" && self.id == self.loader
    }

    fn is_answered(&self) -> bool {
        self.is_over || self.status.is_some()
    }

    /// A file of the page's, as against data it asked for.
    pub fn is_static(&self) -> bool {
        !matches!(self.kind.as_str(), "Fetch" | "XHR")
    }

    pub fn is_fine(&self) -> bool {
        self.failure.is_none() && self.status.as_ref().is_some_and(|(code, _)| *code < 400)
    }
}

impl Log {
    /// A page is there; what it took to load it stays.
    fn begin(&mut self, loader: String) {
        self.requests.retain(|request| request.loader == loader);
        let document = self.requests.iter().find(|request| request.id == loader);
        self.status = document.and_then(|request| request.status.clone());
        self.messages.clear();
        self.is_ready = false;
        self.loaders.push(loader);
    }

    fn say(&mut self, message: Message) {
        self.messages.push_back(message);
        if self.messages.len() > KEPT {
            self.messages.pop_front();
        }
    }

    fn ask(&mut self, request: Request) {
        self.requests.push_back(request);
        if self.requests.len() > KEPT {
            self.requests.pop_front();
        }
    }

    /// The last one with this id: a redirect keeps it.
    fn request(&mut self, id: &str) -> Option<&mut Request> {
        self.requests.iter_mut().rev().find(|r| r.id == id)
    }

    fn since(&self, number: u64) -> impl Iterator<Item = &Request> {
        self.requests.iter().filter(move |r| r.number > number)
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Asked {
    request_id: String,
    #[serde(default)]
    loader_id: String,
    request: AskedRequest,
    #[serde(default)]
    r#type: String,
    redirect_response: Option<Answered>,
}

#[derive(Deserialize)]
struct AskedRequest {
    url: String,
    method: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Answered {
    status: u16,
    #[serde(default)]
    status_text: String,
}

/// The events an agent is told of, or waits for.
const HEARD: &[&str] = &[
    "Page.frameNavigated",
    "Page.domContentEventFired",
    "Runtime.consoleAPICalled",
    "Runtime.exceptionThrown",
    "Log.entryAdded",
    "Network.requestWillBeSent",
    "Network.responseReceived",
    "Network.loadingFinished",
    "Network.loadingFailed",
];

impl Agent {
    /// The page is gone, with all that was known of it.
    pub(super) fn lose_page(&mut self) {
        self.refs.clear();
        self.given = None;
        self.log = Log {
            asked: self.log.asked,
            ..Log::default()
        };
        self.wants_file = false;
        self.link = None;
        self.pointer = (0.0, 0.0);
        self.tell();
    }

    #[cfg(test)]
    pub(super) fn said(&self) -> &VecDeque<Message> {
        &self.log.messages
    }

    pub(super) fn tell(&self) {
        self.changed.send_replace(());
    }

    pub(super) fn follow(&mut self, link: String) {
        self.link = Some(link);
        self.tell();
    }

    pub(super) fn want_file(&mut self) {
        self.wants_file = true;
        self.tell();
    }

    /// An event of its page, or of a frame in it with a process of its own.
    fn hear(&mut self, is_whole: bool, event: &Event) {
        // The user's tabs are heard too, and pictures are most of what they say.
        if !HEARD.contains(&event.method.as_str()) {
            return;
        }
        let Some(said) = event.params::<Value>() else {
            return;
        };
        let text = |value: &Value| value.as_str().unwrap_or_default().to_string();
        let log = &mut self.log;
        match event.method.as_str() {
            "Page.frameNavigated" if is_whole && said["frame"]["parentId"].is_null() => {
                log.begin(text(&said["frame"]["loaderId"]));
                self.refs.clear();
                self.given = None;
            }
            "Page.domContentEventFired" if is_whole => log.is_ready = true,
            "Runtime.consoleAPICalled" => {
                let frame = &said["stackTrace"]["callFrames"][0];
                let words = said["args"].as_array().into_iter().flatten().map(shown);
                log.say(Message {
                    level: Level::of(said["type"].as_str().unwrap_or_default()),
                    text: words.collect::<Vec<_>>().join(" "),
                    from: line_of(frame),
                });
            }
            "Runtime.exceptionThrown" => {
                let thrown = &said["exceptionDetails"];
                let what = thrown["exception"]["description"].as_str();
                log.say(Message {
                    level: Level::Error,
                    text: what.map_or_else(|| text(&thrown["text"]), str::to_string),
                    from: line_of(thrown),
                });
            }
            // What the browser itself has to say: files that didn't load.
            "Log.entryAdded" => {
                let entry = &said["entry"];
                log.say(Message {
                    level: Level::of(entry["level"].as_str().unwrap_or_default()),
                    text: text(&entry["text"]),
                    from: line_of(entry),
                });
            }
            "Network.requestWillBeSent" => {
                let Some(asked) = event.params::<Asked>() else {
                    return;
                };
                if let (Some(answer), Some(before)) =
                    (asked.redirect_response, log.request(&asked.request_id))
                {
                    before.status = Some((answer.status, answer.status_text));
                    before.is_over = true;
                }
                log.asked += 1;
                log.ask(Request {
                    number: log.asked,
                    id: asked.request_id,
                    loader: asked.loader_id,
                    url: asked.request.url,
                    method: asked.request.method,
                    kind: asked.r#type,
                    status: None,
                    failure: None,
                    is_over: false,
                });
            }
            "Network.responseReceived" => {
                let Some(answer) =
                    serde_json::from_value::<Answered>(said["response"].clone()).ok()
                else {
                    return;
                };
                let status = (answer.status, answer.status_text);
                if log.loaders.last() == Some(&text(&said["requestId"])) {
                    log.status = Some(status.clone());
                }
                if let Some(request) = log.request(&text(&said["requestId"])) {
                    request.status = Some(status);
                }
            }
            "Network.loadingFinished" | "Network.loadingFailed" => {
                if let Some(request) = log.request(&text(&said["requestId"])) {
                    request.is_over = true;
                    request.failure = said["errorText"].as_str().map(str::to_string);
                }
            }
            _ => return,
        }
        self.tell();
    }
}

/// `url:line`, counted from one, of something that gives them.
fn line_of(place: &Value) -> String {
    let url = place["url"].as_str().unwrap_or_default();
    match place["lineNumber"].as_u64() {
        _ if url.is_empty() => String::new(),
        Some(line) => format!("{url}:{}", line + 1),
        None => url.to_string(),
    }
}

/// A `Runtime.RemoteObject` as the console would show it.
fn shown(object: &Value) -> String {
    if let Some(preview) = object["preview"]["properties"].as_array() {
        let is_list = object["subtype"] == "array";
        let property = |property: &Value| {
            let value = property["value"].as_str().unwrap_or_default();
            match is_list {
                true => value.to_string(),
                false => format!("{}: {value}", property["name"].as_str().unwrap_or_default()),
            }
        };
        let inside = Vec::from_iter(preview.iter().map(property)).join(", ");
        return match is_list {
            true => format!("[{inside}]"),
            false => format!("{{{inside}}}"),
        };
    }
    match &object["value"] {
        Value::String(text) => text.clone(),
        Value::Null => {
            let said = object["description"].as_str().or(object["type"].as_str());
            said.filter(|_| object["subtype"] != "null")
                .unwrap_or("null")
                .to_string()
        }
        other => other.to_string(),
    }
}

/// What a click is done with.
pub struct Click {
    /// `MouseEvent.button`.
    pub button: u8,
    pub count: u32,
    pub modifiers: Modifiers,
}

/// The last part of a file's address.
fn file_name(url: &str) -> String {
    let url = url.split(['?', '#']).next().unwrap_or(url);
    let name = url.rsplit('/').next().unwrap_or(url);
    let name = percent_encoding::percent_decode_str(name);
    name.decode_utf8_lossy().into_owned()
}

impl Browser {
    pub(super) fn hear_agent(&self, tab_id: &str, session: &str, event: &Event) {
        let mut inner = self.lock();
        let Some(entry) = inner.tabs.get_mut(tab_id) else {
            return;
        };
        let is_whole = entry.page.as_ref().is_some_and(|p| p.session == session);
        entry.agent.hear(is_whole, event);
    }
}

/// A tab, for the agent that uses it. The user may close it at any time.
#[derive(Clone)]
pub struct AgentPage {
    pub(super) browser: Browser,
    pub(super) tab_id: String,
}

const NO_PAGE: &str = "No page is open. Open one with browser_navigate first.";

/// What `element.js` gives back.
#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct Found {
    /// It can't be done yet.
    why: Option<String>,
    /// Nor will it ever.
    wrong: Option<String>,
    is_done: bool,
    x: f64,
    y: f64,
    r#box: Option<Area>,
}

#[derive(Debug, Clone, Copy, Deserialize)]
struct Area {
    left: f64,
    top: f64,
    width: f64,
    height: f64,
}

impl Found {
    /// The middle of what shows of it.
    fn place(&self) -> Option<(f64, f64)> {
        self.r#box.is_some().then_some((self.x, self.y))
    }
}

impl AgentPage {
    /// Something of what's known now.
    pub(super) fn read<T>(&self, read: impl FnOnce(&mut Agent, &BrowserState) -> T) -> T {
        let mut inner = self.browser.lock();
        match inner.tabs.get_mut(&self.tab_id) {
            Some(entry) => read(&mut entry.agent, &entry.tab.state),
            // It was closed.
            None => read(&mut Agent::default(), &BrowserState::default()),
        }
    }

    /// Where it's done, in a few words: the site, or the project's page.
    pub fn whereabouts(&self) -> Option<String> {
        let url = url::Url::parse(&self.state().url).ok()?;
        match url.scheme() {
            "file" => Some(file_name(url.as_str())),
            _ => url.host_str().map(str::to_string),
        }
    }

    pub fn state(&self) -> BrowserState {
        self.read(|_, state| state.clone())
    }

    /// What the server said of the page.
    pub fn status(&self) -> Option<(u16, String)> {
        self.read(|agent, _| agent.log.status.clone())
    }

    pub fn messages(&self) -> Vec<Message> {
        self.read(|agent, _| agent.log.messages.iter().cloned().collect())
    }

    /// With the number each goes by.
    pub fn requests(&self) -> Vec<Request> {
        self.read(|agent, _| agent.log.requests.iter().cloned().collect())
    }

    /// Whether the page has asked for a file since this was last asked.
    pub fn take_file_wish(&self) -> bool {
        self.read(|agent, _| std::mem::take(&mut agent.wants_file))
    }

    /// Where a link led that didn't open, since this was last asked.
    pub fn take_link(&self) -> Option<String> {
        self.read(|agent, _| agent.link.take())
    }

    /// What was refused since this was last asked.
    pub fn take_blocked(&self) -> Option<Blocked> {
        let mut blocked = None;
        let take = |tab: &mut Tab| blocked = tab.state.blocked.take();
        self.browser.change(&self.tab_id, take);
        blocked
    }

    /// Lets this tab, until it's closed, open `host`.
    pub fn allow_once(&self, host: &str) -> Result<(), String> {
        if !self.browser.lock().tabs.contains_key(&self.tab_id) {
            return Ok(());
        }
        self.browser.allow_once(&self.tab_id, host).map(|_| ())
    }

    /// What the snapshot called an element.
    pub fn label(&self, target: &str) -> Result<String, String> {
        self.place(target).map(|place| place.label)
    }

    fn place(&self, target: &str) -> Result<Place, String> {
        self.link()?;
        let place = self.read(|agent, _| agent.refs.find(target).cloned());
        place.ok_or_else(|| {
            format!("There's no {target:?} on this page. Use a ref from its newest snapshot, such as \"e5\"; browser_snapshot takes one.")
        })
    }

    fn link(&self) -> Result<Link, String> {
        self.browser.link(&self.tab_id).ok_or_else(|| {
            let error = self.state().error;
            error.map_or_else(|| NO_PAGE.into(), |error| format!("{error} {NO_PAGE}"))
        })
    }

    /// Waits until `is_so`, at most `limit`. Whether it is.
    pub(super) async fn until(
        &self,
        limit: Duration,
        is_so: impl Fn(&Agent, &BrowserState) -> bool,
    ) -> bool {
        let mut changed = self.read(|agent, _| agent.changed.subscribe());
        let waits = async {
            while !self.read(|agent, state| is_so(agent, state)) {
                if changed.changed().await.is_err() {
                    // The tab was closed.
                    return false;
                }
            }
            true
        };
        timeout(limit, waits).await == Ok(true)
    }

    /// `work`, unless the page asks something, which it does nothing before.
    async fn unless_asked<T>(&self, work: impl Future<Output = T>) -> Option<T> {
        tokio::select! {
            biased;
            done = work => Some(done),
            true = self.until(Duration::MAX, |_, state| state.dialog.is_some()) => None,
        }
    }

    fn must_not_ask(&self) -> Result<(), String> {
        match self.state().dialog {
            Some(dialog) => Err(format!(
                "The page asks {:?} and does nothing until that's answered. Answer it with browser_handle_dialog.",
                dialog.message
            )),
            None => Ok(()),
        }
    }

    /// Goes to an address. Refused, that's in `take_blocked`.
    pub async fn go(&self, address: &str) -> Result<(), String> {
        let url = typed_address(address).ok_or("That isn't a web address.")?;
        let (browser, tab_id) = (&self.browser, &self.tab_id);
        let name = match browser.shown(tab_id, url.as_str()) {
            file if file.starts_with("file:") => file_name(&file),
            address => server_of(&address),
        };
        if let Verdict::Refused { host } = browser.judge(tab_id, url.as_str()) {
            browser.change(tab_id, |tab| tab.refuse_typed(url.as_str(), &host));
            return Ok(());
        }
        browser.change(tab_id, |tab| tab.leave());
        let link = match browser.page(tab_id).await {
            Ok(link) => link,
            Err(e) => {
                browser.change(tab_id, |tab| tab.fail(e.clone()));
                return Err(e);
            }
        };
        let arrives = browser.load(tab_id, link, url.clone());
        let arrives = self.unless_asked(timeout(NAVIGATION, arrives));
        let answer = match arrives.await {
            None => return Ok(()),
            Some(Err(_)) => {
                return Err(format!(
                    "{name} didn't answer within {} seconds.",
                    NAVIGATION.as_secs()
                ))
            }
            Some(Ok(answer)) => answer.map_err(|e| e.to_string())??,
        };
        if self.state().blocked.is_some() {
            return Ok(());
        }
        self.show(format!("Opened {name}"), None);
        match answer["errorText"].as_str().unwrap_or_default() {
            "" => {}
            // It's no page: a download, or no content.
            "net::ERR_ABORTED" => {
                return Err("That address doesn't open a page; it may be a download, which can't be opened here.".into())
            }
            error => return Err(describe_error(error, &name)),
        }
        if let Some(loader) = answer["loaderId"].as_str() {
            let is_there = |agent: &Agent, state: &BrowserState| {
                // It may have gone on to another by itself since.
                let has_come = agent.log.loaders.iter().any(|came| came == loader);
                has_come && agent.log.is_ready || state.blocked.is_some() || state.dialog.is_some()
            };
            self.until(NAVIGATION, is_there).await;
            self.loaded(LOAD).await;
        }
        Ok(())
    }

    /// Waits for a page the user has only just gone to.
    pub(super) async fn first_load(&self) {
        self.loaded(NAVIGATION).await;
    }

    async fn loaded(&self, limit: Duration) {
        self.until(limit, |_, state| {
            !state.is_loading || state.dialog.is_some()
        })
        .await;
    }

    pub async fn back(&self) -> Result<(), String> {
        self.must_not_ask()?;
        self.link()?;
        if !self.state().can_go_back {
            return Err("There's no page to go back to.".into());
        }
        self.settled(self.browser.history(&self.tab_id, HistoryAction::Back))
            .await
    }

    /// Does something to the page, and waits for what it sets off: Playwright
    /// MCP's `waitForCompletion`.
    async fn settled(
        &self,
        action: impl Future<Output = Result<(), String>>,
    ) -> Result<(), String> {
        let before = self.read(|agent, _| agent.log.asked);
        let settles = async {
            action.await?;
            sleep(SETTLE).await;
            let goes = self.read(|agent, _| agent.log.since(before).any(Request::is_document));
            if goes {
                self.until(NEXT_PAGE, |agent, state| {
                    let mut asked = agent.log.since(before).filter(|r| r.is_document());
                    asked.all(Request::is_answered) && !state.is_loading
                })
                .await;
                return Ok(());
            }
            let is_quiet = |agent: &Agent, _: &BrowserState| {
                agent
                    .log
                    .since(before)
                    .all(|request| match request.kind.as_str() {
                        "Document" | "Stylesheet" | "Script" | "XHR" | "Fetch" => request.is_over,
                        _ => request.is_answered(),
                    })
            };
            if self.read(|agent, _| agent.log.asked) != before {
                self.until(REQUESTS, is_quiet).await;
                sleep(SETTLE).await;
            }
            Ok(())
        };
        self.unless_asked(settles).await.unwrap_or(Ok(()))
    }

    /// Plays input to the page, in turn.
    async fn play(&self, events: Vec<InputEvent>) -> Result<(), String> {
        for event in events {
            let link = self.link()?;
            let drag = self.browser.acts(&self.tab_id, &event).ok_or(NO_PAGE)?;
            input::play_out(&event, &link.connection, &link.session, &drag).await?;
        }
        Ok(())
    }

    /// Runs one of `element.js` on an element, once it's ready for that.
    async fn on(&self, place: &Place, what: &str, args: Value) -> Result<Found, String> {
        self.must_not_ask()?;
        let until = Instant::now() + ACTION;
        let mut last = "it isn't ready".to_string();
        for wait in RETRIES.iter().chain(std::iter::repeat(&RETRIES[4])) {
            sleep(Duration::from_millis(*wait)).await;
            let left = until.saturating_duration_since(Instant::now());
            let found = match timeout(left, self.ask(place, what, &args)).await {
                Ok(found) => found?,
                Err(_) => break,
            };
            match found {
                Found { wrong: Some(e), .. } => return Err(e),
                Found { why: Some(e), .. } => last = e,
                found => return Ok(found),
            }
        }
        let seconds = ACTION.as_secs();
        Err(format!(
            "Waited {seconds} seconds for {}, but {last}.",
            place.label
        ))
    }

    async fn ask(&self, place: &Place, what: &str, args: &Value) -> Result<Found, String> {
        let link = Link {
            connection: self.link()?.connection,
            session: place.session.clone(),
        };
        let gone = || {
            format!(
                "{} isn't on the page any more. Take a new snapshot.",
                place.label
            )
        };
        let world = world_of(&link, &place.frame).await.map_err(|_| gone())?;
        let node = json!({ "backendNodeId": place.node, "executionContextId": world });
        let node = link
            .call("DOM.resolveNode", node)
            .await
            .map_err(|_| gone())?;
        let args = args.as_array().into_iter().flatten();
        let args = args.map(|value| json!({ "value": value }));
        let call = json!({
            "functionDeclaration": include_str!("element.js"),
            "objectId": node["object"]["objectId"],
            "arguments": Vec::from_iter([json!({ "value": what })].into_iter().chain(args)),
            "awaitPromise": true, "returnByValue": true,
        });
        let answer = link.call("Runtime.callFunctionOn", call).await?;
        link.post(
            "Runtime.releaseObject",
            json!({ "objectId": node["object"]["objectId"] }),
        );
        if let Some(e) = answer["exceptionDetails"]["exception"]["description"].as_str() {
            return Err(e.to_string());
        }
        let mut found: Found =
            serde_json::from_value(answer["result"]["value"].clone()).map_err(|e| e.to_string())?;
        if found.r#box.is_some() {
            let (left, top) = self.offset(place).await?;
            found.x += left;
            found.y += top;
            if let Some(area) = &mut found.r#box {
                area.left += left;
                area.top += top;
            }
        }
        Ok(found)
    }

    /// Where the element's frame is in the page.
    async fn offset(&self, place: &Place) -> Result<(f64, f64), String> {
        let connection = self.link()?.connection;
        let (whole, sessions) = {
            let mut inner = self.browser.lock();
            let page = inner.page(&self.tab_id).ok_or(NO_PAGE)?;
            let parts = page.parts.iter();
            let parts = parts.map(|(session, frame)| (session.clone(), frame.clone()));
            let whole = (page.session.clone(), page.target.clone());
            let sessions = [whole.clone()].into_iter().chain(parts);
            (page.target.clone(), Vec::from_iter(sessions))
        };
        let mut offset = (0.0, 0.0);
        let mut frame = place.frame.clone();
        while frame != whole {
            // The process that has the frame's element says where that is, from
            // the corner of the first frame it has itself.
            let mut found = None;
            for (session, first) in &sessions {
                let link = Link {
                    connection: connection.clone(),
                    session: session.clone(),
                };
                let owner = json!({ "frameId": frame });
                let Ok(owner) = link.call("DOM.getFrameOwner", owner).await else {
                    continue;
                };
                let node = json!({ "backendNodeId": owner["backendNodeId"] });
                if let Ok(place) = link.call("DOM.getBoxModel", node).await {
                    found = Some((place["model"]["content"].clone(), first.clone()));
                    break;
                }
            }
            let (corner, first) = found.ok_or("The frame it's in is gone.")?;
            offset.0 += corner[0].as_f64().unwrap_or_default();
            offset.1 += corner[1].as_f64().unwrap_or_default();
            if frame == first {
                break;
            }
            frame = first;
        }
        Ok(offset)
    }

    fn move_to(&self, x: f64, y: f64, modifiers: Modifiers) -> InputEvent {
        self.read(|agent, _| agent.pointer = (x, y));
        InputEvent::Mouse(Mouse {
            action: MouseAction::Move,
            x,
            y,
            button: 0,
            buttons: 0,
            clicks: 0,
            modifiers,
        })
    }

    pub async fn click(&self, target: &str, click: Click) -> Result<(), String> {
        let place = self.place(target)?;
        let at = self.on(&place, "point", json!([])).await?;
        self.show(format!("Clicked {}", place.label), at.place());
        let mut events = vec![self.move_to(at.x, at.y, click.modifiers)];
        for clicks in 1..=click.count {
            for (action, buttons) in [
                (MouseAction::Down, [1, 4, 2][usize::from(click.button)]),
                (MouseAction::Up, 0),
            ] {
                events.push(InputEvent::Mouse(Mouse {
                    action,
                    x: at.x,
                    y: at.y,
                    button: click.button,
                    buttons,
                    clicks,
                    modifiers: click.modifiers,
                }));
            }
        }
        self.settled(self.play(events)).await
    }

    pub async fn hover(&self, target: &str) -> Result<(), String> {
        let place = self.place(target)?;
        let at = self.on(&place, "point", json!([])).await?;
        self.show(format!("Pointed at {}", place.label), at.place());
        let event = self.move_to(at.x, at.y, Modifiers::default());
        self.settled(self.play(vec![event])).await
    }

    /// Puts `text` in a field, in place of what's there. `slowly`: after it, key
    /// by key.
    pub async fn fill(
        &self,
        target: &str,
        text: &str,
        slowly: bool,
        submits: bool,
    ) -> Result<(), String> {
        let place = self.place(target)?;
        let whole = if slowly { Value::Null } else { text.into() };
        let field = self.on(&place, "field", json!([whole])).await?;
        self.show(format!("Typed into {}", place.label), field.place());
        let mut events = Vec::new();
        if slowly {
            for letter in text.chars() {
                events.extend(match letter {
                    '\n' => keys::press("Enter")?,
                    '\t' => keys::press("Tab")?,
                    letter => keys::press(&letter.to_string())?,
                });
            }
        } else if !field.is_done {
            events = match text {
                "" => keys::press("Delete")?,
                text => vec![InputEvent::Text { text: text.into() }],
            };
        }
        if submits {
            events.extend(keys::press("Enter")?);
        }
        self.settled(self.play(events)).await
    }

    pub async fn press(&self, chord: &str) -> Result<(), String> {
        self.must_not_ask()?;
        self.link()?;
        let presses = keys::press(chord)?;
        self.show(format!("Pressed {chord}"), None);
        self.settled(self.play(presses)).await
    }

    pub async fn choose(&self, target: &str, values: &[String]) -> Result<(), String> {
        let place = self.place(target)?;
        let chooses = async {
            let found = self.on(&place, "choose", json!([values])).await?;
            self.show(format!("Chose in {}", place.label), found.place());
            Ok(())
        };
        self.settled(chooses).await
    }

    /// Turns the wheel where the pointer is.
    pub async fn scroll(&self, delta_x: f64, delta_y: f64) -> Result<(), String> {
        self.must_not_ask()?;
        self.link()?;
        let (x, y) = self.read(|agent, _| agent.pointer);
        self.show("Scrolled the page".into(), None);
        let event = InputEvent::Wheel(Wheel {
            x,
            y,
            delta_x,
            delta_y,
            modifiers: Modifiers::default(),
        });
        self.settled(self.play(vec![event])).await
    }

    pub async fn answer(&self, is_accepted: bool, text: Option<String>) -> Result<(), String> {
        self.link()?;
        if self.state().dialog.is_none() {
            return Err("The page isn't asking anything.".into());
        }
        let answers = async {
            self.browser.answer_dialog(&self.tab_id, is_accepted, text);
            Ok(())
        };
        self.settled(answers).await?;
        // It may have held up the page's load.
        self.loaded(LOAD).await;
        Ok(())
    }

    /// Waits until the page shows one text or no longer shows the other, at most
    /// `limit`. Whether it came to that.
    pub async fn wait(
        &self,
        text: Option<&str>,
        gone: Option<&str>,
        limit: Option<Duration>,
    ) -> Result<bool, String> {
        self.must_not_ask()?;
        self.link()?;
        let words = |text: &str| {
            let words = text.split_whitespace().collect::<Vec<_>>();
            words.join(" ").to_lowercase()
        };
        let (text, gone) = (text.map(words), gone.map(words));
        let looks = async {
            for wait in RETRIES.iter().chain(std::iter::repeat(&RETRIES[4])) {
                sleep(Duration::from_millis(*wait)).await;
                let shown = words(&self.text().await?);
                if text.as_ref().is_some_and(|text| shown.contains(text))
                    || gone.as_ref().is_some_and(|gone| !shown.contains(gone))
                {
                    break;
                }
            }
            Ok(())
        };
        let looks = timeout(limit.unwrap_or(ACTION), looks);
        match self.unless_asked(looks).await {
            Some(Ok(came)) => came.map(|()| true),
            Some(Err(_)) => Ok(false),
            None => Ok(true),
        }
    }

    /// All the text that shows, in every frame.
    async fn text(&self) -> Result<String, String> {
        const READ: &str = "(function read(root) {
            const hosts = [...root.querySelectorAll('*')].filter((element) => element.shadowRoot);
            const own = root.body ? [root.body] : [...root.children];
            return [...own.map((e) => e.innerText ?? ''), ...hosts.map((h) => read(h.shadowRoot))].join('\\n');
        })(document)";
        let mut all = String::new();
        for (link, frame) in self.all_frames().await? {
            // One that's on its way out has nothing to say.
            let Ok(world) = world_of(&link, &frame).await else {
                continue;
            };
            let read = json!({ "expression": READ, "contextId": world, "returnByValue": true });
            if let Ok(read) = link.call("Runtime.evaluate", read).await {
                all.push_str(read["result"]["value"].as_str().unwrap_or_default());
                all.push('\n');
            }
        }
        Ok(all)
    }

    async fn all_frames(&self) -> Result<Vec<(Link, String)>, String> {
        fn list(tree: &Value, frames: &mut Vec<String>) {
            frames.extend(tree["frame"]["id"].as_str().map(str::to_string));
            for tree in tree["childFrames"].as_array().into_iter().flatten() {
                list(tree, frames);
            }
        }
        let connection = self.link()?.connection;
        let sessions = {
            let mut inner = self.browser.lock();
            let page = inner.page(&self.tab_id).ok_or(NO_PAGE)?;
            Vec::from_iter(
                [&page.session]
                    .into_iter()
                    .chain(page.parts.keys())
                    .cloned(),
            )
        };
        let mut all = Vec::new();
        for session in sessions {
            let link = Link {
                connection: connection.clone(),
                session,
            };
            let mut frames = Vec::new();
            if let Ok(tree) = link.call("Page.getFrameTree", json!({})).await {
                list(&tree["frameTree"], &mut frames);
            }
            all.extend(frames.into_iter().map(|frame| (link.clone(), frame)));
        }
        Ok(all)
    }

    /// Gives the page another size, which it keeps, and a device to be on. The
    /// one it was on.
    pub fn resize(
        &self,
        width: u32,
        height: u32,
        device: Option<&'static Device>,
    ) -> Option<&'static Device> {
        let view = self.view()?;
        let before = view.emulated.and_then(|emulated| emulated.device);
        let emulated = Emulated {
            device,
            scale: device.map_or(view.scale, |device| device.scale),
            has_touch: device.is_some_and(|device| device.has_touch),
        };
        let view = View {
            width,
            height,
            emulated: Some(emulated),
            ..view
        };
        self.browser.resize(&self.tab_id, view);
        // The window has the tab's size, and gives it again when it shows it.
        let sized = BrowserEvent::Sized {
            tab_id: self.tab_id.clone(),
            size: PageSize {
                device: device.map(|device| device.name.as_str()),
                width,
                height,
                scale: emulated.scale,
                has_touch: emulated.has_touch,
            },
        };
        let _ = self.browser.0.options.events.send(sized);
        before
    }

    /// How big its page is, and on what.
    pub fn view(&self) -> Option<View> {
        self.browser.lock().tabs.get(&self.tab_id)?.view
    }

    /// The page as text, or the part of it in `target`.
    pub async fn snapshot(
        &self,
        target: Option<&str>,
        depth: Option<usize>,
    ) -> Result<String, String> {
        self.must_not_ask()?;
        let link = self.link()?;
        let within = target.map(|target| self.place(target)).transpose()?;
        let (page, parts) = {
            let mut inner = self.browser.lock();
            let page = inner.page(&self.tab_id).ok_or(NO_PAGE)?;
            (page.target.clone(), page.parts.clone())
        };
        let parts = parts.into_iter().map(|(session, frame)| (frame, session));
        let parts = Vec::from_iter(parts);
        let read = self.unless_asked(timeout(ANSWER, read_tree(&link, &page, &parts)));
        let tree = match read.await {
            Some(tree) => tree.map_err(|_| "The page is too busy to answer.")??,
            None => return self.must_not_ask().map(|()| String::new()),
        };
        self.read(|agent, _| snapshot::render(&tree, &mut agent.refs, within.as_ref(), depth))
            .ok_or_else(|| "That element isn't on the page any more.".into())
    }

    /// `snapshot` of the whole page, or `None` when it's what the agent was
    /// last given.
    pub async fn news(&self) -> Result<Option<String>, String> {
        let now = self.snapshot(None, None).await?;
        let is_new = self.read(|agent, _| {
            let is_new = agent.given.as_ref() != Some(&now);
            agent.given = Some(now.clone());
            is_new
        });
        Ok(is_new.then_some(now))
    }

    /// A picture of what shows, of all of the page, or of one element.
    pub async fn picture(
        &self,
        target: Option<&str>,
        is_full: bool,
        is_jpeg: bool,
    ) -> Result<Vec<u8>, String> {
        self.must_not_ask()?;
        let link = self.link()?;
        let mut params = json!({ "format": "png" });
        if is_jpeg {
            params = json!({ "format": "jpeg", "quality": JPEG_QUALITY });
        }
        let area = match target {
            Some(target) => {
                let place = self.place(target)?;
                self.on(&place, "reach", json!([])).await?.r#box
            }
            None => None,
        };
        let layout = link
            .call_settled("Page.getLayoutMetrics", json!({}))
            .await?;
        let (seen, all) = (&layout["cssVisualViewport"], &layout["cssContentSize"]);
        let from = |edge: &str| seen[edge].as_f64().unwrap_or_default();
        // One pixel per CSS pixel on every device (Playwright's `scale: "css"`).
        let view = self.view().ok_or(NO_PAGE)?;
        let pixels = view.emulated.map_or_else(
            || {
                let inner = self.browser.lock();
                inner.running.as_ref().map_or(1.0, |running| running.scale)
            },
            |emulated| emulated.scale,
        );
        let scale = 1.0 / pixels;
        if let Some(area) = area {
            params["clip"] = json!({
                "x": area.left + from("pageX"), "y": area.top + from("pageY"),
                "width": area.width, "height": area.height, "scale": scale,
            });
        } else if is_full {
            params["clip"] = json!({
                "x": 0, "y": 0, "width": all["width"], "height": all["height"], "scale": scale,
            });
            params["captureBeyondViewport"] = true.into();
        } else if pixels != 1.0 {
            // With its scroll bars, which a phone has none of.
            let shrunk = from("scale");
            params["clip"] = json!({
                "x": from("pageX"), "y": from("pageY"),
                "width": f64::from(view.width) / shrunk,
                "height": f64::from(view.height) / shrunk,
                "scale": scale * shrunk,
            });
        }
        let taken = timeout(ANSWER, link.call("Page.captureScreenshot", params));
        let taken = self.unless_asked(taken).await;
        let taken = taken.ok_or("The page asked something meanwhile.")?;
        let taken = taken.map_err(|_| "The page didn't draw itself in time.")??;
        let picture = BASE64_STANDARD.decode(taken["data"].as_str().unwrap_or_default());
        picture.map_err(|e| e.to_string())
    }
}

/// The world `page.js` is in too, by its number in this frame.
async fn world_of(link: &Link, frame: &str) -> Result<Value, String> {
    let world = json!({ "frameId": frame, "worldName": BINDING });
    let mut world = link.call("Page.createIsolatedWorld", world).await?;
    Ok(world["executionContextId"].take())
}

/// A frame's tree and those in it. `parts`: the frames with a process of their
/// own, each with its session.
fn read_tree<'a>(
    link: &'a Link,
    frame: &'a str,
    parts: &'a [(String, String)],
) -> Pin<Box<dyn Future<Output = Result<Tree, String>> + Send + 'a>> {
    #[derive(Deserialize)]
    struct Nodes {
        nodes: Vec<AxNode>,
    }
    Box::pin(async move {
        let of = json!({ "frameId": frame });
        let nodes = link.call_settled("Accessibility.getFullAXTree", of).await?;
        let Nodes { nodes } = serde_json::from_value(nodes).map_err(|e| e.to_string())?;
        let mut tree = Tree {
            session: link.session.clone(),
            frame: frame.to_string(),
            ..Tree::default()
        };
        let mut seen = HashSet::new();
        for node in nodes.iter().filter(|node| node.is_frame()) {
            let Some(owner) = node.dom_node.filter(|node| seen.insert(*node)) else {
                continue;
            };
            let described = json!({ "backendNodeId": owner });
            let described = link.call("DOM.describeNode", described).await;
            let inner = described.ok().map(|mut d| d["node"]["frameId"].take());
            let Some(Value::String(inner)) = inner else {
                continue;
            };
            let part = parts.iter().find(|(frame, _)| *frame == inner);
            let link = Link {
                connection: link.connection.clone(),
                session: part.map_or(&link.session, |(_, session)| session).clone(),
            };
            // One that's just loading is read as empty.
            if let Ok(inner) = read_tree(&link, &inner, parts).await {
                tree.frames.insert(owner, inner);
            }
        }
        tree.nodes = nodes;
        Ok(tree)
    })
}

/// What a tab has until the window shows it, which gives it its box.
pub(super) fn first_view(browser: &Browser) -> View {
    let (width, height) = SIZE;
    let display = (browser.0.options.display)().unwrap_or(Display {
        // Room enough for the page's window.
        screen: Screen { width, height },
        scale: 1.0,
    });
    View {
        width,
        height,
        scale: display.scale,
        screen: display.screen,
        emulated: None,
    }
}
