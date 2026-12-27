//! The two browsers there are: the user's, for the tabs, and the agents', for
//! their pages. Each is a process with a profile of its own, so an agent is
//! signed in nowhere the user hasn't signed it in.

use super::{agent::is_agents, Browser, Options};
use crate::app_context::AppContext;
use serde::Deserialize;
use std::path::{Path, PathBuf};

#[derive(Clone, Copy, Debug, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Owner {
    User,
    Agents,
}

#[derive(Clone)]
pub struct Browsers {
    pub user: Browser,
    pub agents: Browser,
}

impl Browsers {
    /// `options`: for a browser that keeps its profiles in the folder it's given,
    /// one of two in `data_dir`.
    pub fn new(ctx: &AppContext, data_dir: &Path, options: impl Fn(PathBuf) -> Options) -> Self {
        let browser = |folder| Browser::new(ctx.clone(), options(data_dir.join(folder)));
        Self {
            user: browser("browser"),
            agents: browser("browser-agents"),
        }
    }

    /// The one this tab's page is in.
    pub fn of(&self, tab_id: &str) -> &Browser {
        self.owned_by(match is_agents(tab_id) {
            true => Owner::Agents,
            false => Owner::User,
        })
    }

    pub fn owned_by(&self, owner: Owner) -> &Browser {
        match owner {
            Owner::User => &self.user,
            Owner::Agents => &self.agents,
        }
    }

    /// Ends both, as AI Leash quits.
    pub async fn shutdown(&self) {
        tokio::join!(self.user.shutdown(), self.agents.shutdown());
    }
}
