//! Browser tabs that show the project's HTML files (`project_pages`). Such a tab
//! never shows anything else, and a website never opens in one.
//!
//! - Its pages have an origin that no server answers for. The browser asks here
//!   before each request to it, and gets the file (`serve`).
//! - Otherwise they load what they like from the web, as any page does, and a
//!   website in a frame of theirs has to be allowed.
//! - A link to anything else is for the window to open, or for the agent to
//!   know.
//!
//! They're in a browser context of their own, which keeps what they store in
//! memory: their origins change from run to run, so it would only pile up.

use super::{
    restrict,
    trail::{Place, Trail},
    Browser, BrowserEvent, BrowserState, Inner, RequestPaused, ACTIVATION,
};
use crate::{
    project_pages::{self, Site},
    state::blocking,
};
use base64::{prelude::BASE64_STANDARD, Engine as _};
use serde_json::json;
use std::path::Path;
use url::Url;

use super::cdp::Connection;

/// What a tab with an HTML file serves.
#[derive(Clone)]
pub(super) struct Pages {
    pub origin: String,
    pub site: Site,
}

impl Pages {
    /// Whether it's one of these pages, or an empty one.
    pub fn has(&self, address: &str) -> bool {
        Url::parse(address).is_ok_and(|url| {
            let is_empty = url.scheme() == "about" && matches!(url.path(), "blank" | "srcdoc");
            is_empty || self.serves(&url)
        })
    }

    fn serves(&self, url: &Url) -> bool {
        url.origin().ascii_serialization() == self.origin
    }

    pub fn place(&self, address: &str) -> Option<Place> {
        let url = Url::parse(address).ok().filter(|url| self.serves(url))?;
        Some(Place {
            url: address[self.origin.len()..].to_string(),
            path: self.site.shown(&url).0,
            entry: None,
        })
    }
}

/// Lets a page reach this computer's own servers, as one on `localhost` may: a
/// mock-up of what's running there. By the names that newer versions of the
/// browser have for it, then older ones, then none.
const LOCAL: [&[&str]; 3] = [
    &["localNetworkAccess", "localNetwork", "loopbackNetwork"],
    &["localNetworkAccess"],
    &[],
];

/// The pages of files, all in one context.
pub(super) async fn make_context(connection: &Connection) -> Result<String, String> {
    let made = connection
        .call(None, "Target.createBrowserContext", json!({}))
        .await?;
    let context = made["browserContextId"].as_str().unwrap_or_default();
    let mut restricted = Ok(());
    for local in LOCAL {
        restricted = restrict(connection, Some(context), local).await;
        if restricted.is_ok() {
            break;
        }
    }
    restricted.map(|()| context.to_string())
}

impl Inner {
    /// A file's address in a tab that has the project's pages already.
    pub(super) fn address_of(&self, tab_id: &str, file: &Path) -> Option<String> {
        let pages = self.pages(tab_id)?;
        let path = pages.site.path_of(file)?;
        Some(format!("{}{}", pages.origin, project_pages::encoded(&path)))
    }

    pub(super) fn pages(&self, tab_id: &str) -> Option<&Pages> {
        self.tabs.get(tab_id)?.pages.as_ref()
    }

    /// Where the tab is, for the browser to go to.
    pub(super) fn address(&self, tab_id: &str) -> Option<String> {
        let state = &self.tabs.get(tab_id)?.tab.state;
        let Some(pages) = self.pages(tab_id) else {
            return Some(state.url.clone());
        };
        let place = state.trail.as_ref()?.current()?;
        Some(format!("{}{}", pages.origin, place.url))
    }
}

impl Browser {
    /// Opens an HTML file of the checkout at `root` in a tab of its own, at the
    /// page its trail is on. One that has its page keeps it, unless the file is
    /// opened `again`: then it's read again, from the start.
    pub async fn open_file(
        &self,
        tab_id: &str,
        root: &Path,
        path: &str,
        trail: Option<Trail>,
        again: bool,
    ) -> Result<BrowserState, String> {
        let is_seen_to = {
            let mut inner = self.lock();
            inner.page(tab_id).is_some() || inner.touched(tab_id).1
        };
        if is_seen_to && !again {
            return Ok(self.report(tab_id));
        }
        match self.turn_to(tab_id, root, path, trail).await {
            Ok(address) => self.navigate(tab_id, &address).await,
            Err(e) => {
                self.lock().entry(tab_id);
                Ok(self.change(tab_id, |tab| tab.fail(e)))
            }
        }
    }

    /// Makes it that file's tab. The address to go to.
    pub(super) async fn turn_to(
        &self,
        tab_id: &str,
        root: &Path,
        path: &str,
        trail: Option<Trail>,
    ) -> Result<String, String> {
        let (root, path) = (root.to_path_buf(), path.to_string());
        let (site, path) = blocking(move || Site::of(&root, &path)).await?;
        let mut inner = self.lock();
        let origin = inner.sites.origin(&site);
        let entry = inner.entry(tab_id);
        if entry.pages.is_none() && entry.page.is_some() {
            return Err("This tab has a website.".into());
        }
        let trail = trail.filter(|trail| trail.current().is_some());
        let mut trail = trail.unwrap_or_else(|| Trail {
            pages: vec![Place {
                url: project_pages::encoded(&path),
                path,
                entry: None,
            }],
            ..Trail::default()
        });
        trail.forget_entries();
        let shown = entry.tab.state.trail.as_ref().and_then(Trail::current);
        trail.left = shown.and_then(|page| page.entry);
        entry.tab.state.trail = Some(trail);
        entry.pages = Some(Pages { origin, site });
        Ok(inner.address(tab_id).unwrap_or_default())
    }

    /// An address as the rest of the app and its people have it: a page of the
    /// project is a file.
    pub(super) fn shown(&self, tab_id: &str, address: &str) -> String {
        let site = self.lock().pages(tab_id).map(|pages| pages.site.clone());
        match (site, Url::parse(address)) {
            (Some(site), Ok(url)) if project_pages::is_address(&url) => site.shown(&url).1,
            _ => address.to_string(),
        }
    }

    /// Gives the browser a page's file.
    pub(super) fn serve(&self, connection: &Connection, paused: RequestPaused) {
        let RequestPaused {
            request_id,
            request,
            ..
        } = paused;
        let connection = connection.clone();
        let url = Url::parse(&request.url).ok();
        let site = url.and_then(|url| Some((self.lock().sites.at(&url)?.clone(), url)));
        let Some((site, url)) = site else {
            let refusal = json!({ "requestId": request_id, "errorReason": "BlockedByClient" });
            connection.post(None, "Fetch.failRequest", refusal);
            return;
        };
        self.0.ctx.spawn(async move {
            let mut headers = request.headers.into_iter();
            let range = headers.find(|(name, _)| name.eq_ignore_ascii_case("range"));
            let answer = blocking(move || {
                let answer = site.answer(&url, range.as_ref().map(|(_, range)| range.as_str()));
                let headers = answer.headers.into_iter();
                let headers = headers.map(|(name, value)| json!({ "name": name, "value": value }));
                Ok::<_, String>(json!({
                    "requestId": request_id, "responseCode": answer.status,
                    "responseHeaders": Vec::from_iter(headers),
                    "body": BASE64_STANDARD.encode(answer.body),
                }))
            });
            if let Ok(answer) = answer.await {
                connection.post(None, "Fetch.fulfillRequest", answer);
            }
        });
    }

    /// `may_load` for the page of a file's tab: another of these. What else a
    /// link there leads to is for the window or the agent.
    pub(super) fn may_turn(&self, tab_id: &str, pages: &Pages, address: &str) -> bool {
        let Ok(url) = Url::parse(address) else {
            return false;
        };
        let link = if !pages.serves(&url) {
            address.to_string()
        } else {
            let Some(file) = pages.site.other_file(&url) else {
                return true;
            };
            Url::from_file_path(file).map_or_else(|()| String::new(), String::from)
        };
        self.lead_to(tab_id, link);
        false
    }

    /// A page wants something opened that can't be in its tab. Only the user's
    /// own click or key press does that: a script may do nothing by itself.
    pub(super) fn lead_to(&self, tab_id: &str, link: String) {
        let mut inner = self.lock();
        let is_driven = inner.touched(tab_id).1;
        let pressed_at = inner
            .page(tab_id)
            .and_then(|page| page.pressed_at.take())
            .filter(|at| at.elapsed() < ACTIVATION);
        if pressed_at.is_none() || link.is_empty() {
            return;
        }
        if is_driven {
            inner.entry(tab_id).agent.follow(link);
            return;
        }
        let _ = self.0.options.events.send(BrowserEvent::Link {
            tab_id: tab_id.to_string(),
            url: link,
        });
    }
}
