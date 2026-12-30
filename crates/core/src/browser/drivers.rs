//! Which of the Browser tabs an agent uses. They're the user's tabs, that the
//! window keeps and tells of (`WindowTab`): an agent picks one, or opens one
//! more. It has the tab while its turn runs (`control`), and one at a time.

use super::{
    agent::first_view, AgentPage, Browser, BrowserEvent, Control, Entry, Inner, Page, UserDid,
    WindowTab,
};
use crate::{
    browser_sites::{typed_address, Verdict},
    commands, db, project_pages,
    state::AppState,
    tab_mentions, thread,
};
use serde_json::json;
use std::{
    path::{Path, PathBuf},
    sync::Arc,
};
use url::Url;

/// Kept for each thread whose agent has used the browser.
#[derive(Default)]
pub(super) struct Driver {
    /// Held during a call, as an agent may make several at once.
    pub turn: Arc<tokio::sync::Mutex<()>>,
    pub selected: Selected,
    /// The tabs as the agent was last told of them, which it goes by.
    listed: Vec<String>,
}

#[derive(Clone, Default)]
pub(super) enum Selected {
    #[default]
    None,
    Tab(String),
    /// Someone closed the one it had, which it hasn't been told.
    Closed,
}

impl Selected {
    pub fn tab(&self) -> Option<&str> {
        match self {
            Self::Tab(tab_id) => Some(tab_id),
            Self::None | Self::Closed => None,
        }
    }
}

/// The tabs, for a thread's agent.
pub struct AgentTabs {
    pub(super) browser: Browser,
    pub(super) thread_id: String,
}

/// How an agent came by its tab.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Came {
    /// It had it already.
    Before,
    /// It's the one in front beside the thread.
    Front,
    New,
    /// The one it had is for something else: websites and the project's files
    /// have tabs of their own.
    Apart,
}

/// An HTML file of the project that an agent gave the address of.
#[derive(Debug, Clone, PartialEq)]
pub struct FileAddress {
    pub path: PathBuf,
    /// Its query and hash.
    rest: String,
}

/// A tab as an agent is told of it.
pub struct Listed {
    pub url: String,
    pub title: String,
    pub is_selected: bool,
    pub is_in_front: bool,
    /// It's beside another thread that works in the same checkout.
    pub is_elsewhere: bool,
    /// The handle the user mentioned it to the agent's thread by
    /// (`tab_mentions`).
    pub mentioned: Option<String>,
    /// Another agent has it.
    pub is_taken: bool,
}

pub const CLOSED: &str = "The Browser tab you were using was closed, so this wasn't done. browser_tabs lists the ones that are open, and browser_navigate opens a page.";
/// It went while a call was at it.
pub const CLOSED_MEANWHILE: &str = "The Browser tab was closed while you were using it. browser_tabs lists the ones that are open, and browser_navigate opens a page.";
const TAKEN: &str =
    "Another agent is using that tab. Use another one, or open one with browser_tabs.";

/// The handle a tab's `@browser:` mention goes by, as the composer writes it
/// (`packages/core/src/text/mentions.ts`).
fn tab_handle(tab_id: &str) -> String {
    let bare = tab_id.rsplit(':').next().unwrap_or(tab_id);
    bare.chars().take(8).collect()
}

/// The thread whose tabs are beside this one: a side thread or a sub-agent has
/// none of its own.
fn window_thread(state: &AppState, thread_id: &str) -> String {
    let main = commands::top_level_thread_id(state, thread_id);
    db::side_thread_main(&state.db, &main).unwrap_or(main)
}

impl Browser {
    /// Every Browser tab in the window, with its address and title.
    pub(crate) fn window_pages(&self) -> Vec<(String, String, String)> {
        let inner = self.lock();
        let tabs = inner.window_tabs.iter();
        tabs.map(|tab| {
            let (url, title) = inner.named(&tab.tab_id);
            (tab.tab_id.clone(), url, title)
        })
        .collect()
    }

    pub fn agent(&self, thread_id: &str) -> AgentTabs {
        AgentTabs {
            browser: self.clone(),
            thread_id: thread_id.to_string(),
        }
    }

    /// The Browser tabs in the window now.
    pub fn set_tabs(&self, mut tabs: Vec<WindowTab>) {
        let mut inner = self.lock();
        let is_known = |tab: &WindowTab| tabs.iter().any(|known| known.tab_id == tab.tab_id);
        let before = std::mem::take(&mut inner.window_tabs);
        // The window hasn't heard yet of one that's only just been opened.
        let new = before
            .into_iter()
            .filter(|tab| tab.is_new && !is_known(tab));
        let new = Vec::from_iter(new);
        tabs.extend(new);
        inner.window_tabs = tabs;
    }
}

impl AgentTabs {
    fn state(&self) -> &AppState {
        &self.browser.0.ctx.state
    }

    /// The tabs it may use: those beside its thread, then those beside the
    /// others that work in the same checkout, and any the user mentioned to it.
    fn known(&self) -> Vec<(WindowTab, bool)> {
        let state = self.state();
        let own = window_thread(state, &self.thread_id);
        let folder = commands::get_thread_cwd(state, &own).ok();
        // Threads without a project all run in the same folder, and share nothing.
        let folder = folder.filter(|folder| *folder != commands::threads_root());
        let mentioned = tab_mentions::browser_tabs_of(state, &self.thread_id);
        let tabs = self.browser.lock().window_tabs.clone();
        let shares = |thread_id: &str| {
            folder.is_some() && commands::get_thread_cwd(state, thread_id).ok() == folder
        };
        let mut known = Vec::from_iter(tabs.into_iter().filter_map(|tab| {
            let is_elsewhere = tab.thread_id != own;
            let may = !is_elsewhere || shares(&tab.thread_id) || mentioned.contains(&tab.tab_id);
            may.then_some((tab, is_elsewhere))
        }));
        known.sort_by_key(|(_, is_elsewhere)| *is_elsewhere);
        known
    }

    /// The tabs there are, by the index the agent has them at from now on.
    pub fn list(&self) -> Vec<Listed> {
        let known = self.known();
        let mentioned = tab_mentions::browser_tabs_of(self.state(), &self.thread_id);
        let mut inner = self.browser.lock();
        let driver = inner.driver(&self.thread_id);
        driver.listed = known.iter().map(|(tab, _)| tab.tab_id.clone()).collect();
        let selected = driver.selected.clone();
        let listed = known.into_iter().map(|(tab, is_elsewhere)| {
            let entry = inner.tabs.get(&tab.tab_id);
            let (url, title) = inner.named(&tab.tab_id);
            Listed {
                is_selected: selected.tab() == Some(&tab.tab_id),
                is_in_front: tab.is_in_front,
                is_elsewhere,
                mentioned: mentioned
                    .contains(&tab.tab_id)
                    .then(|| tab_handle(&tab.tab_id)),
                is_taken: entry.is_some_and(|e| e.agent.hold.is_anothers(&self.thread_id)),
                url,
                title,
            }
        });
        Vec::from_iter(listed)
    }

    fn at(&self, index: usize) -> Result<WindowTab, String> {
        let known = self.known();
        let listed = self.browser.lock().driver(&self.thread_id).listed.clone();
        let found = match listed.is_empty() {
            true => known.get(index).map(|(tab, _)| tab),
            false => listed.get(index).and_then(|tab_id| {
                let mut known = known.iter().map(|(tab, _)| tab);
                known.find(|tab| tab.tab_id == *tab_id)
            }),
        };
        let none = || format!("There's no tab {index}. browser_tabs lists the ones that are open.");
        found.cloned().ok_or_else(none)
    }

    pub async fn select(&self, index: usize) -> Result<AgentPage, String> {
        let WindowTab { tab_id, .. } = self.at(index)?;
        self.drive(&tab_id).await
    }

    /// The index of the tab the user mentioned as `@browser:<handle>`.
    pub fn index_of(&self, handle: &str) -> Result<usize, String> {
        let handle = handle
            .trim_start_matches('@')
            .trim_start_matches("browser:");
        let known = self.known();
        let mut found = known
            .iter()
            .enumerate()
            .filter(|(_, (tab, _))| tab_mentions::names(handle, &tab.tab_id));
        let index = found.next().map(|(index, _)| index);
        let index = index.filter(|_| found.next().is_none());
        // What `at` goes by.
        let listed = known.iter().map(|(tab, _)| tab.tab_id.clone()).collect();
        self.browser.lock().driver(&self.thread_id).listed = listed;
        index.ok_or_else(|| {
            format!("There's no tab `{handle}`. browser_tabs lists the ones that are open.")
        })
    }

    /// Opens one more, beside the agent's thread.
    pub async fn open(&self) -> Result<AgentPage, String> {
        self.open_for(None).await
    }

    /// `path`: the HTML file it's for.
    async fn open_for(&self, path: Option<String>) -> Result<AgentPage, String> {
        let tab_id = format!("browser:{}", uuid::Uuid::new_v4());
        let thread_id = window_thread(self.state(), &self.thread_id);
        {
            let mut inner = self.browser.lock();
            let beside = inner.window_tabs.iter_mut();
            for tab in beside.filter(|tab| tab.thread_id == thread_id) {
                tab.is_in_front = false;
            }
            inner.window_tabs.push(WindowTab {
                tab_id: tab_id.clone(),
                thread_id: thread_id.clone(),
                url: String::new(),
                title: String::new(),
                path: path.clone(),
                trail: None,
                is_in_front: true,
                is_new: true,
            });
            inner.entry(&tab_id).agent.is_opened_by_one = true;
        }
        let page = self.drive(&tab_id).await?;
        // The window has heard by now that it's an agent's, and doesn't put the
        // keyboard in it.
        let opened = BrowserEvent::Opened {
            tab_id,
            thread_id,
            path,
        };
        let _ = self.browser.0.options.events.send(opened);
        Ok(page)
    }

    /// The tab it uses; if it has none, the one the user has in front beside the
    /// thread, or else a new one. An error: the one it had was closed, or
    /// another agent has it now.
    pub async fn page(&self) -> Result<(AgentPage, Came), String> {
        let selected = self.browser.lock().driver(&self.thread_id).selected.clone();
        match selected {
            Selected::Tab(tab_id) => Ok((self.drive(&tab_id).await?, Came::Before)),
            Selected::Closed => {
                self.take_closed();
                Err(CLOSED.into())
            }
            Selected::None => match self.front() {
                Some(tab_id) => Ok((self.drive(&tab_id).await?, Came::Front)),
                None => Ok((self.open().await?, Came::New)),
            },
        }
    }

    /// `page`, to open a website in.
    pub async fn page_for_site(&self) -> Result<(AgentPage, Came), String> {
        let selected = self.browser.lock().driver(&self.thread_id).selected.clone();
        let has_one = selected.tab().is_some();
        match selected.tab().map(str::to_string).or_else(|| self.front()) {
            Some(tab_id) if self.is_file(&tab_id) => {
                let came = if has_one { Came::Apart } else { Came::New };
                Ok((self.open().await?, came))
            }
            _ => self.page().await,
        }
    }

    /// The tab for one of the project's HTML files, and its address in there:
    /// the agent's, if that has the project's pages; the one the file is open
    /// in; or a new one.
    pub async fn page_for_file(
        &self,
        file: &FileAddress,
    ) -> Result<(AgentPage, Came, String), String> {
        let root = self.root();
        let path = file.path.to_string_lossy().into_owned();
        let selected = self.browser.lock().driver(&self.thread_id).selected.clone();
        let own = selected.tab().filter(|tab_id| {
            let inner = self.browser.lock();
            let pages = inner.pages(tab_id);
            let folder = root.canonicalize();
            pages.is_some_and(|pages| folder.is_ok_and(|root| root == pages.site.root()))
        });
        let (page, came, address) = if let Some(tab_id) = own {
            let page = self.drive(tab_id).await?;
            let address = self.browser.lock().address_of(tab_id, &file.path);
            (page, Came::Before, address.ok_or("invalid path")?)
        } else {
            let opened = self.known().into_iter().find(|(tab, _)| {
                let opened = tab.path.as_ref().map(|path| root.join(path));
                let is_taken = || {
                    let inner = self.browser.lock();
                    let entry = inner.tabs.get(&tab.tab_id);
                    entry.is_some_and(|e| e.agent.hold.is_anothers(&self.thread_id))
                };
                opened.is_some_and(|opened| opened == file.path) && !is_taken()
            });
            let (page, came) = match opened {
                Some((tab, _)) => (self.drive(&tab.tab_id).await?, Came::Before),
                None => {
                    let has_one = selected.tab().is_some();
                    let came = if has_one { Came::Apart } else { Came::New };
                    (self.open_for(Some(path.clone())).await?, came)
                }
            };
            let turned = self.browser.turn_to(&page.tab_id, &root, &path, None);
            (page.clone(), came, turned.await?)
        };
        Ok((page, came, format!("{address}{}", file.rest)))
    }

    fn is_file(&self, tab_id: &str) -> bool {
        let inner = self.browser.lock();
        let mut tabs = inner.window_tabs.iter();
        inner.pages(tab_id).is_some() || tabs.any(|tab| tab.tab_id == tab_id && tab.path.is_some())
    }

    /// The folder the agent works in.
    fn root(&self) -> PathBuf {
        let root = commands::get_thread_cwd(self.state(), &self.thread_id);
        root.unwrap_or_default()
    }

    /// The HTML file an address is, when it's one: a `file:` URL, or a path as
    /// the agent's other tools take it. An error: another file.
    pub fn file_at(&self, address: &str) -> Result<Option<FileAddress>, String> {
        const OTHER: &str = "The browser opens the project's HTML files and web pages. Read other files with your own tools.";
        let address = address.trim();
        let (path, rest) = match Url::parse(address) {
            Ok(url) if url.scheme() == "file" => {
                let path = url.to_file_path().map_err(|()| OTHER)?;
                let rest = &url[url::Position::AfterPath..];
                (path, rest.to_string())
            }
            // Its drive reads as a scheme.
            Ok(_) if !Path::new(address).is_absolute() => return Ok(None),
            _ => {
                let path = self.root().join(address);
                if !path.is_file() || !project_pages::is_page(&path) {
                    return Ok(None);
                }
                (path, String::new())
            }
        };
        if !project_pages::is_page(&path) {
            return Err(OTHER.into());
        }
        Ok(Some(FileAddress { path, rest }))
    }

    /// The address its tab's pages have in front, which says nothing to anyone.
    pub fn origin(&self) -> Option<String> {
        let mut inner = self.browser.lock();
        let selected = inner.driver(&self.thread_id).selected.clone();
        let pages = inner.pages(selected.tab()?)?;
        Some(pages.origin.clone())
    }

    /// The tab in front beside the thread, unless another agent has it.
    fn front(&self) -> Option<String> {
        let mut known = self.known().into_iter();
        let (tab, _) = known.find(|(tab, is_elsewhere)| tab.is_in_front && !is_elsewhere)?;
        let inner = self.browser.lock();
        let entry = inner.tabs.get(&tab.tab_id);
        let is_taken = entry.is_some_and(|e| e.agent.hold.is_anothers(&self.thread_id));
        (!is_taken).then_some(tab.tab_id)
    }

    /// Whether an address opens without asking the user about its site: in the
    /// tab `page` would give, or in a new one.
    pub fn may_go(&self, address: &str, is_new: bool) -> bool {
        let selected = self.browser.lock().driver(&self.thread_id).selected.clone();
        let tab_id = match &selected {
            _ if is_new => None,
            Selected::Tab(tab_id) => Some(tab_id.clone()),
            Selected::None | Selected::Closed => self.front(),
        };
        // It opens in another then.
        let tab_id = tab_id.filter(|tab_id| !self.is_file(tab_id));
        let tab_id = tab_id.unwrap_or_default();
        let judge = |url: url::Url| self.browser.judge(&tab_id, url.as_str());
        typed_address(address).map(judge) == Some(Verdict::Allowed)
    }

    /// Whether the tab it had was closed since it was last told.
    pub fn take_closed(&self) -> bool {
        let mut inner = self.browser.lock();
        let selected = &mut inner.driver(&self.thread_id).selected;
        let is_closed = matches!(selected, Selected::Closed);
        if is_closed {
            *selected = Selected::None;
        }
        is_closed
    }

    /// Whether the user handed its tab back, and it hasn't seen the page since.
    pub fn is_handed_back(&self) -> bool {
        let mut inner = self.browser.lock();
        let selected = inner.driver(&self.thread_id).selected.clone();
        let entry = selected.tab().and_then(|tab_id| inner.tabs.get(tab_id));
        entry.is_some_and(|entry| entry.agent.hold.user_did == UserDid::HandedBack)
    }

    /// The tab at `index`, or the one it uses. Whether an agent opened it.
    pub fn to_close(&self, index: Option<usize>) -> Result<(AgentPage, bool), String> {
        let tab_id = match index {
            Some(index) => self.at(index)?.tab_id,
            None => {
                let selected = self.browser.lock().driver(&self.thread_id).selected.clone();
                let tab_id = selected.tab().map(str::to_string);
                tab_id.ok_or("You aren't using a tab.")?
            }
        };
        let mut inner = self.browser.lock();
        let entry = inner.entry(&tab_id);
        if entry.agent.hold.is_anothers(&self.thread_id) {
            return Err(TAKEN.into());
        }
        let is_agents = entry.agent.is_opened_by_one;
        drop(inner);
        let browser = self.browser.clone();
        Ok((AgentPage { browser, tab_id }, is_agents))
    }

    pub fn close(&self, page: &AgentPage) {
        self.browser.close(&page.tab_id);
        // It knows.
        self.take_closed();
        let tab_id = page.tab_id.clone();
        let closed = BrowserEvent::Closed { tab_id };
        let _ = self.browser.0.options.events.send(closed);
    }

    /// Makes a tab the agent's, and lets go of the one it had.
    async fn drive(&self, tab_id: &str) -> Result<AgentPage, String> {
        let first_view = first_view(&self.browser);
        let (before, must_listen) = {
            let mut inner = self.browser.lock();
            let Entry { view, agent, .. } = inner.entry(tab_id);
            if agent.hold.is_anothers(&self.thread_id) {
                return Err(TAKEN.into());
            }
            view.get_or_insert(first_view);
            if agent.hold.driver.as_ref() != Some(&self.thread_id) {
                agent.hold.driver = Some(self.thread_id.clone());
                agent.hold.user_did = UserDid::Nothing;
                agent.given = None;
            }
            let must_listen = !std::mem::replace(&mut agent.is_heard, true);
            let selected = &mut inner.driver(&self.thread_id).selected;
            let before = std::mem::replace(selected, Selected::Tab(tab_id.to_string()));
            (before, must_listen)
        };
        if let Some(before) = before.tab().filter(|before| *before != tab_id) {
            self.let_go(before);
        }
        if self.browser.lock().entry(tab_id).agent.hold.control == Control::Free {
            self.browser
                .hold(tab_id, |hold| hold.control = Control::Agent);
        }
        if must_listen {
            for part in self.browser.links(tab_id) {
                let _ = part.call("Network.enable", json!({})).await;
            }
        }
        Ok(AgentPage {
            browser: self.browser.clone(),
            tab_id: tab_id.to_string(),
        })
    }

    fn let_go(&self, tab_id: &str) {
        let is_its = {
            let inner = self.browser.lock();
            let hold = inner.tabs.get(tab_id).map(|entry| &entry.agent.hold);
            hold.is_some_and(|h| h.control != Control::Free && !h.is_anothers(&self.thread_id))
        };
        if is_its {
            self.browser.hold(tab_id, |hold| hold.let_go());
        }
    }

    /// The agent has no use for its tab now. It's still the one it goes on with.
    pub fn rest(&self) {
        let selected = {
            let inner = self.browser.lock();
            let driver = inner.drivers.get(&self.thread_id);
            driver.map(|driver| driver.selected.clone())
        };
        if let Some(tab_id) = selected.as_ref().and_then(Selected::tab) {
            self.let_go(tab_id);
        }
    }

    /// `rest`, unless its turn runs, which ends with it.
    pub fn rest_after_turn(&self) {
        if !thread::is_running(self.state(), &self.thread_id) {
            self.rest();
        }
    }
}

/// A thread's turn is over: the user has the tab it used to themselves again.
pub(crate) fn rest(state: &AppState, thread_id: &str) {
    if let Some(browser) = state.browser.get() {
        browser.agent(thread_id).rest();
    }
}

/// A thread was cleared, or is gone. The tabs are the user's, and stay.
pub(crate) fn forget(state: &AppState, thread_id: &str) {
    if let Some(browser) = state.browser.get() {
        browser.agent(thread_id).rest();
        browser.lock().drivers.remove(thread_id);
    }
}

impl AgentPage {
    /// Its address and title.
    pub fn named(&self) -> (String, String) {
        self.browser.lock().named(&self.tab_id)
    }

    /// What the user did there since this was last asked.
    pub fn user_did(&self) -> UserDid {
        self.read(|agent, _| {
            let user_did = std::mem::take(&mut agent.hold.user_did);
            if user_did != UserDid::Nothing {
                agent.given = None;
            }
            user_did
        })
    }

    /// Shows whoever watches what the agent does, and where.
    pub fn show(&self, text: String, at: Option<(f64, f64)>) {
        self.read(|agent, _| agent.hold.act(text, at));
        self.browser.report(&self.tab_id);
    }

    /// Opens what the tab had before a restart, or didn't get to load yet.
    pub async fn restore(&self) -> Result<(), String> {
        let state = self.state();
        if self.browser.link(&self.tab_id).is_some() || state.error.is_some() {
            return Ok(());
        }
        if state.is_loading {
            self.first_load().await;
            return Ok(());
        }
        let kept = {
            let inner = self.browser.lock();
            let mut tabs = inner.window_tabs.iter();
            tabs.find(|tab| tab.tab_id == self.tab_id).cloned()
        };
        if let Some((path, tab)) = kept.and_then(|tab| Some((tab.path.clone()?, tab))) {
            let root = commands::get_thread_cwd(&self.browser.0.ctx.state, &tab.thread_id)?;
            let turned = self
                .browser
                .turn_to(&self.tab_id, Path::new(&root), &path, tab.trail);
            return self.go(&turned.await?).await;
        }
        match self.named().0.as_str() {
            "" => Ok(()),
            url => self.go(url).await,
        }
    }
}

impl Inner {
    pub(super) fn driver(&mut self, thread_id: &str) -> &mut Driver {
        self.drivers.entry(thread_id.to_string()).or_default()
    }

    /// A tab's address and title: what the window has is from before a restart.
    fn named(&self, tab_id: &str) -> (String, String) {
        let state = self.tabs.get(tab_id).map(|entry| &entry.tab.state);
        if let Some(state) = state.filter(|state| !state.url.is_empty()) {
            return (state.url.clone(), state.title.clone());
        }
        let mut tabs = self.window_tabs.iter();
        let tab = tabs.find(|tab| tab.tab_id == tab_id);
        let tab = tab.map(|tab| {
            let path = || tab.path.clone().unwrap_or_default();
            let url = Some(tab.url.clone()).filter(|url| !url.is_empty());
            (url.unwrap_or_else(path), tab.title.clone())
        });
        tab.unwrap_or_default()
    }

    /// Whoever used it finds it closed. Its page, if it has one.
    pub(super) fn forget_tab(&mut self, tab_id: &str) -> Option<Page> {
        self.window_tabs.retain(|tab| tab.tab_id != tab_id);
        for driver in self.drivers.values_mut() {
            if driver.selected.tab() == Some(tab_id) {
                driver.selected = Selected::Closed;
            }
        }
        self.tabs.remove(tab_id)?.page
    }
}
