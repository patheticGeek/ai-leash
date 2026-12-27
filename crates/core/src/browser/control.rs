//! Who has an agent's page: the agent, or the user, who can watch it in a tab
//! of its own and take it over. While the user has it, everything the agent
//! wants of it waits, looking at it too: they may be typing a password.

use super::{
    agent::{is_agents, AgentPage},
    BrowserEvent, BrowserState, Browsers, Emulated, Entry, Inner, View,
};
use serde::Serialize;
use std::sync::Arc;
use tokio::sync::OwnedMutexGuard;

#[derive(Debug, Clone, Copy, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Control {
    #[default]
    Agent,
    /// The user wants it, and the agent finishes what it had begun.
    Taking,
    User,
}

/// The last thing an agent did to its page, for people.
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

/// What a page is made to be on and how big it is.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PageSize {
    device: Option<&'static str>,
    width: u32,
    height: u32,
    scale: f64,
    has_touch: bool,
}

/// What a tab shows of an agent's page besides the page.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentState {
    control: Control,
    /// A call of the agent's waits for the user to hand the page back.
    is_waiting: bool,
    size: PageSize,
    #[serde(skip_serializing_if = "Option::is_none")]
    last_action: Option<Action>,
}

/// Kept with the agent's page.
#[derive(Default)]
pub(super) struct Hold {
    pub control: Control,
    waiting: usize,
    /// The user had the page since the agent last did something with it.
    was_used: bool,
    last_action: Option<Action>,
}

impl Entry {
    /// An agent does what's done to the page, not the user.
    pub(super) fn is_driven(&self) -> bool {
        let agent = self.agent.as_ref();
        agent.is_some_and(|agent| agent.hold.control != Control::User)
    }

    pub(super) fn agent_state(&self) -> Option<AgentState> {
        let hold = &self.agent.as_ref()?.hold;
        let view = self.view?;
        let emulated = view.emulated;
        // The place was the page's own, as in `InputEvent::on_page`.
        let shrunk = self.page.as_ref().map_or(1.0, |page| page.shrunk);
        let last_action = hold.last_action.clone().map(|action| Action {
            at: action.at.map(|(x, y)| (x * shrunk, y * shrunk)),
            ..action
        });
        Some(AgentState {
            control: hold.control,
            is_waiting: hold.waiting > 0,
            size: PageSize {
                device: emulated.and_then(|e| e.device).map(|d| d.name.as_str()),
                width: view.width,
                height: view.height,
                scale: emulated.map_or(1.0, |emulated| emulated.scale),
                has_touch: emulated.is_some_and(|emulated| emulated.has_touch),
            },
            last_action,
        })
    }
}

impl Inner {
    /// The size a window has for a tab's page. An agent's keeps its own, unless
    /// the user has it. `None`: there's no such page.
    pub(super) fn wanted_view(&self, tab_id: &str, view: View) -> Option<View> {
        if !is_agents(tab_id) {
            return Some(view);
        }
        let entry = self.tabs.get(tab_id)?;
        let own = entry.view?;
        if entry.is_driven() {
            return Some(own);
        }
        let plain = Emulated {
            device: None,
            scale: 1.0,
            has_touch: false,
        };
        Some(View {
            width: view.width,
            height: view.height,
            emulated: view.emulated.filter(|emulated| *emulated != plain),
            ..own
        })
    }
}

impl Browsers {
    /// `of`, for something the user does there: not while an agent has the page.
    pub fn for_user(&self, tab_id: &str) -> Result<&super::Browser, String> {
        let browser = self.of(tab_id);
        let is_driven = browser
            .lock()
            .tabs
            .get(tab_id)
            .is_some_and(Entry::is_driven);
        match is_driven {
            true => Err("The agent has this page. Take it over to use it.".into()),
            false => Ok(browser),
        }
    }

    /// What there is to know of a tab, if it has a page.
    pub fn state(&self, tab_id: &str) -> Option<BrowserState> {
        let browser = self.of(tab_id);
        let is_there = browser.lock().tabs.contains_key(tab_id);
        is_there.then(|| browser.report(tab_id))
    }
}

/// A call that waits for the user, for as long as it's kept.
struct Waits<'a>(&'a AgentPage);

impl<'a> Waits<'a> {
    fn for_user(page: &'a AgentPage) -> Self {
        page.read(|agent, _| agent.hold.waiting += 1);
        page.browser.report(&page.tab_id);
        Self(page)
    }
}

impl Drop for Waits<'_> {
    fn drop(&mut self) {
        let Self(page) = self;
        if let Some(agent) = page.browser.lock().agent(&page.tab_id) {
            agent.hold.waiting = agent.hold.waiting.saturating_sub(1);
        }
        page.browser.report(&page.tab_id);
    }
}

impl AgentPage {
    /// Waits for the user to hand the page back, and for the agent's other
    /// calls. The page is this one's until what's returned is dropped.
    pub async fn turn(&self) -> OwnedMutexGuard<()> {
        loop {
            self.handed_back().await;
            let turn = self.read(|agent, _| agent.turn.clone()).lock_owned().await;
            // The user goes before the calls that were behind another.
            if self.is_free() {
                return turn;
            }
        }
    }

    fn is_free(&self) -> bool {
        self.read(|agent, _| agent.hold.control == Control::Agent)
    }

    async fn handed_back(&self) {
        if self.is_free() {
            return;
        }
        let _waits = Waits::for_user(self);
        loop {
            let mut changed = self.read(|agent, _| agent.changed.subscribe());
            // An error: the page was closed, and there's a new `Agent`.
            while !self.is_free() {
                if changed.changed().await.is_err() {
                    break;
                }
            }
            if self.is_free() {
                return;
            }
        }
    }

    /// Gives the user the page, once the agent has finished what it had begun.
    pub async fn take_over(&self) -> Result<(), String> {
        let turn = {
            let mut inner = self.browser.lock();
            let agent = inner.agent(&self.tab_id).ok_or("The page is closed.")?;
            if agent.hold.control == Control::Agent {
                agent.hold.control = Control::Taking;
            }
            Arc::clone(&agent.turn)
        };
        self.browser.report(&self.tab_id);
        let _turn = turn.lock_owned().await;
        self.hold(|hold| {
            // Unless they thought better of it.
            if hold.control == Control::Taking {
                hold.control = Control::User;
            }
        });
        Ok(())
    }

    /// Gives the agent the page back, as the user left it.
    pub fn hand_back(&self) {
        self.hold(|hold| {
            let was_users = hold.control == Control::User;
            hold.control = Control::Agent;
            if was_users {
                hold.was_used = true;
                hold.act("Got the page back from you".into(), None);
            }
        });
    }

    fn hold(&self, change: impl FnOnce(&mut Hold)) {
        let is_there = {
            let mut inner = self.browser.lock();
            let agent = inner.agent(&self.tab_id);
            agent.map(|agent| change(&mut agent.hold)).is_some()
        };
        if is_there {
            self.browser.apply_touch(&self.tab_id);
            self.browser.change(&self.tab_id, |tab| {
                // What the user left refused is nothing the agent asked for.
                let typed = tab.state.blocked.as_ref().is_some_and(|b| !b.is_in_page);
                if typed {
                    tab.dismiss_blocked();
                }
            });
        }
    }

    /// Whether the user had the page since this was last asked.
    pub fn was_used(&self) -> bool {
        self.read(|agent, _| {
            let was_used = std::mem::take(&mut agent.hold.was_used);
            if was_used {
                agent.given = None;
            }
            was_used
        })
    }

    /// Shows whoever watches what the agent does, and where.
    pub fn show(&self, text: String, at: Option<(f64, f64)>) {
        self.read(|agent, _| agent.hold.act(text, at));
        self.browser.report(&self.tab_id);
    }
}

impl Hold {
    fn act(&mut self, text: String, at: Option<(f64, f64)>) {
        let number = self.last_action.as_ref().map_or(1, |last| last.number + 1);
        self.last_action = Some(Action { text, number, at });
    }
}

/// The window is told that an agent's page is gone; the user closes their own.
pub(super) fn closed(tab_id: &str) -> Option<BrowserEvent> {
    let tab_id = tab_id.to_string();
    is_agents(&tab_id).then_some(BrowserEvent::Closed { tab_id })
}
