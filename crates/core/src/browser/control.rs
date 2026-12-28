//! Who has a tab: whoever comes, until an agent uses it (`drivers`). Then the
//! user watches, and can take it over. While they have it, everything that agent
//! wants of the browser waits, looking at the page too: they may be typing a
//! password.

use super::{drivers::AgentTabs, Browser, BrowserState, Entry, Tab};
use serde::Serialize;
use tokio::sync::OwnedMutexGuard;

#[derive(Debug, Clone, Copy, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Control {
    /// No agent uses it, so the user can.
    #[default]
    Free,
    Agent,
    /// The user wants it, and the agent finishes what it had begun.
    Taking,
    User,
}

/// The last thing an agent did in a tab, for people.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Action {
    /// `Clicked button "Save"`.
    text: String,
    /// Counts them, so the same one again is another.
    number: u64,
    /// Where on the page's picture, in CSS pixels.
    #[serde(skip_serializing_if = "Option::is_none")]
    at: Option<(f64, f64)>,
}

/// What a tab shows besides the page while an agent uses it.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentState {
    /// The thread of the agent.
    thread_id: String,
    control: Control,
    /// A call of the agent's waits for the user to hand the tab back.
    is_waiting: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    last_action: Option<Action>,
}

/// What the user did with a page since its agent was last told. The later ones
/// say more.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, PartialOrd, Ord)]
pub enum UserDid {
    #[default]
    Nothing,
    Used,
    /// Took it over, and gave it back.
    HandedBack,
}

/// Kept with each tab.
#[derive(Default)]
pub(super) struct Hold {
    pub control: Control,
    /// The thread whose agent uses it, or was the last to.
    pub driver: Option<String>,
    waiting: usize,
    pub user_did: UserDid,
    last_action: Option<Action>,
}

impl Hold {
    /// An agent does what's done to the page, not the user.
    pub fn is_driven(&self) -> bool {
        matches!(self.control, Control::Agent | Control::Taking)
    }

    /// Whether an agent has it that isn't this thread's.
    pub fn is_anothers(&self, thread_id: &str) -> bool {
        self.control != Control::Free && self.driver.as_deref() != Some(thread_id)
    }

    /// The user has the tab of this thread's agent, or is about to.
    fn is_kept_from(&self, thread_id: &str) -> bool {
        matches!(self.control, Control::Taking | Control::User) && !self.is_anothers(thread_id)
    }

    pub fn act(&mut self, text: String, at: Option<(f64, f64)>) {
        let number = self.last_action.as_ref().map_or(1, |last| last.number + 1);
        self.last_action = Some(Action { text, number, at });
    }

    pub fn user_does(&mut self, what: UserDid) {
        self.user_did = self.user_did.max(what);
    }

    /// The agent is done with the tab, for now or for good.
    pub fn let_go(&mut self) {
        if self.control == Control::User {
            self.user_does(UserDid::Used);
        }
        self.control = Control::Free;
        self.last_action = None;
    }
}

impl Entry {
    pub(super) fn agent_state(&self) -> Option<AgentState> {
        let hold = &self.agent.hold;
        if hold.control == Control::Free {
            return None;
        }
        // The place was the page's own, as in `InputEvent::on_page`.
        let shrunk = self.page.as_ref().map_or(1.0, |page| page.shrunk);
        let last_action = hold.last_action.clone().map(|action| Action {
            at: action.at.map(|(x, y)| (x * shrunk, y * shrunk)),
            ..action
        });
        Some(AgentState {
            thread_id: hold.driver.clone().unwrap_or_default(),
            control: hold.control,
            is_waiting: hold.waiting > 0,
            last_action,
        })
    }
}

impl Browser {
    /// The browser, for something the user does to a tab's page: not while an
    /// agent has it.
    pub fn for_user(&self, tab_id: &str) -> Result<&Self, String> {
        match self.lock().tabs.get_mut(tab_id) {
            Some(entry) if entry.agent.hold.is_driven() => {
                Err("An agent is using this tab. Take it over to use it.".into())
            }
            Some(entry) => {
                entry.agent.hold.user_does(UserDid::Used);
                Ok(self)
            }
            None => Ok(self),
        }
    }

    /// Gives the user a tab, once the agent that uses it has finished what it
    /// had begun.
    pub async fn take_over(&self, tab_id: &str) {
        let turn = {
            let mut inner = self.lock();
            let Some(entry) = inner.tabs.get_mut(tab_id) else {
                return;
            };
            let hold = &mut entry.agent.hold;
            if hold.control == Control::Agent {
                hold.control = Control::Taking;
            }
            let driver = hold.driver.clone().unwrap_or_default();
            inner.driver(&driver).turn.clone()
        };
        self.report(tab_id);
        let _turn = turn.lock_owned().await;
        self.hold(tab_id, |hold| {
            // Unless they thought better of it, or the agent is done.
            if hold.control == Control::Taking {
                hold.control = Control::User;
            }
        });
    }

    /// Gives the agent its tab back, as the user left it.
    pub fn hand_back(&self, tab_id: &str) {
        self.hold(tab_id, |hold| match hold.control {
            Control::User => {
                hold.control = Control::Agent;
                hold.user_does(UserDid::HandedBack);
                hold.act("Got the page back from you".into(), None);
            }
            Control::Taking => hold.control = Control::Agent,
            Control::Free | Control::Agent => {}
        });
    }

    /// Gives a tab to someone else.
    pub(super) fn hold(&self, tab_id: &str, change: impl FnOnce(&mut Hold)) -> BrowserState {
        if let Some(entry) = self.lock().tabs.get_mut(tab_id) {
            change(&mut entry.agent.hold);
        }
        if self.lock().touched(tab_id).0.is_some() {
            self.apply_touch(tab_id);
        }
        self.change(tab_id, |tab: &mut Tab| {
            // Where one was refused to go is nothing the other asked for.
            if tab.state.blocked.as_ref().is_some_and(|b| !b.is_in_page) {
                tab.dismiss_blocked();
            }
        })
    }
}

/// A call that waits for the user, for as long as it's kept.
struct Waits<'a> {
    browser: &'a Browser,
    tab_id: String,
}

impl<'a> Waits<'a> {
    fn new(browser: &'a Browser, tab_id: String) -> Self {
        if let Some(entry) = browser.lock().tabs.get_mut(&tab_id) {
            entry.agent.hold.waiting += 1;
        }
        browser.report(&tab_id);
        Self { browser, tab_id }
    }
}

impl Drop for Waits<'_> {
    fn drop(&mut self) {
        if let Some(entry) = self.browser.lock().tabs.get_mut(&self.tab_id) {
            let hold = &mut entry.agent.hold;
            hold.waiting = hold.waiting.saturating_sub(1);
        }
        self.browser.report(&self.tab_id);
    }
}

impl AgentTabs {
    /// Waits for the user to hand the agent's tab back, and for the agent's
    /// other calls. The browser is this one's until what's returned is dropped.
    pub async fn turn(&self) -> OwnedMutexGuard<()> {
        loop {
            self.handed_back().await;
            let turn = self.browser.lock().driver(&self.thread_id).turn.clone();
            let turn = turn.lock_owned().await;
            // The user goes before the calls that were behind another.
            if self.kept().is_none() {
                return turn;
            }
        }
    }

    /// The agent's tab, if the user has it.
    fn kept(&self) -> Option<String> {
        let mut inner = self.browser.lock();
        let tab_id = inner.driver(&self.thread_id).selected.tab()?.to_string();
        let hold = &inner.tabs.get(&tab_id)?.agent.hold;
        hold.is_kept_from(&self.thread_id).then_some(tab_id)
    }

    async fn handed_back(&self) {
        let Some(tab_id) = self.kept() else {
            return;
        };
        let _waits = Waits::new(&self.browser, tab_id.clone());
        let changed = {
            let inner = self.browser.lock();
            let entry = inner.tabs.get(&tab_id);
            entry.map(|entry| entry.agent.changed.subscribe())
        };
        let Some(mut changed) = changed else {
            return;
        };
        while self.kept().is_some() {
            // An error: the tab was closed.
            if changed.changed().await.is_err() {
                return;
            }
        }
    }
}
