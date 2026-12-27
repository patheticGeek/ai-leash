//! What's known about one Browser tab, and how what the browser reports
//! changes it. No protocol here; `mod.rs` feeds it.

use super::{Blocked, BrowserState};
use std::collections::HashSet;

const BLANK: &str = "about:blank";

#[derive(Debug, Default)]
pub struct Tab {
    pub state: BrowserState,
    /// Hosts the user allowed once, until the tab closes.
    pub once: Vec<String>,
    /// How many pages the tab has shown: what's found out about one is nothing
    /// to the next.
    pub commits: u64,
    /// The state the frontend was last sent.
    sent: Option<BrowserState>,
    /// A page (not the browser's own error page) is on screen.
    has_page: bool,
    /// The page was refused after the fact and is being emptied.
    is_emptied: bool,
    /// Hosts whose in-page refusal the user dismissed on this page.
    dismissed: HashSet<String>,
}

impl Tab {
    pub fn new(tab_id: &str) -> Self {
        Self {
            state: BrowserState {
                tab_id: tab_id.to_string(),
                ..Default::default()
            },
            ..Default::default()
        }
    }

    /// The user goes to an address.
    pub fn leave(&mut self) {
        self.state.blocked = None;
        self.state.error = None;
        self.state.is_loading = true;
        self.is_emptied = false;
    }

    /// The user goes back, forward or reloads. That may stay on the same page
    /// (`#part`), so nothing counts as loading until it does.
    pub fn revisit(&mut self) {
        self.state.blocked = None;
        self.is_emptied = false;
    }

    /// Where the user went is refused; the page they were on stays loaded.
    pub fn refuse_typed(&mut self, url: &str, host: &str) {
        self.state.blocked = Some(Blocked {
            url: url.to_string(),
            host: host.to_string(),
            is_in_page: false,
            is_frame: false,
        });
    }

    /// Something the browser was about to load is refused. With no page on
    /// screen that can only be where the user went, by a redirect. The first
    /// refusal stays up until dismissed (a page full of refused frames would
    /// keep changing it), unless the user clicked something new.
    pub fn refuse_load(&mut self, url: &str, host: &str, is_frame: bool, is_user_gesture: bool) {
        if !self.has_page {
            self.refuse_typed(url, host);
            return;
        }
        let is_quiet = self.state.blocked.is_some() || self.dismissed.contains(host);
        if is_quiet && !is_user_gesture {
            return;
        }
        self.state.blocked = Some(Blocked {
            url: url.to_string(),
            host: host.to_string(),
            is_in_page: true,
            is_frame,
        });
    }

    /// The page on screen isn't allowed after all (a site's own offline copy
    /// loads without a request). It's taken away.
    pub fn refuse_shown(&mut self, url: &str, host: &str) {
        self.has_page = false;
        self.is_emptied = true;
        self.refuse_typed(url, host);
    }

    pub fn dismiss_blocked(&mut self) {
        if let Some(blocked) = self.state.blocked.take() {
            if blocked.is_in_page {
                self.dismissed.insert(blocked.host);
            }
        }
    }

    pub fn allow_once(&mut self, host: String) {
        self.state.blocked = None;
        if !self.once.contains(&host) {
            self.once.push(host);
        }
    }

    /// The page failed to load, or is gone.
    pub fn fail(&mut self, error: String) {
        self.state.error = Some(error);
        self.state.is_loading = false;
        self.state.dialog = None;
        self.has_page = false;
    }

    /// The address is a file to save, which isn't done here. With a page open
    /// it just stays; otherwise the tab says why it's empty.
    pub fn refuse_download(&mut self) {
        if !self.has_page {
            self.fail("This address is a download, which can't be opened here.".into());
        }
    }

    /// A load began. Nothing of it shows yet.
    pub fn started(&mut self) {
        if self.is_emptied {
            return;
        }
        self.state.error = None;
        self.state.is_loading = true;
        if self.state.blocked.as_ref().is_some_and(|b| b.is_in_page) {
            self.state.blocked = None;
        }
    }

    /// A new page replaced the old one: `url`'s, or the browser's own about
    /// why that couldn't load, whose reason `fail` brings.
    pub fn committed(&mut self, url: &str, is_error: bool) {
        if self.is_emptied && url == BLANK {
            return;
        }
        self.commits += 1;
        self.has_page = !is_error;
        self.dismissed.clear();
        self.state.url = url.to_string();
        self.state.title = String::new();
        self.state.dialog = None;
        if !is_error {
            self.state.error = None;
        }
    }

    /// Loaded, stopped or refused.
    pub fn stopped(&mut self) {
        self.state.is_loading = false;
    }

    /// The page changed its own address.
    pub fn moved(&mut self, url: &str) {
        self.state.url = url.to_string();
    }

    pub fn titled(&mut self, title: &str) {
        if self.has_page {
            self.state.title = title.to_string();
        }
    }

    /// Whether the page is there to be used, rather than covered by why not.
    pub fn takes_input(&self) -> bool {
        self.has_page && !matches!(&self.state.blocked, Some(b) if !b.is_in_page)
    }

    /// The state, when it isn't what the frontend already has.
    pub fn take_change(&mut self) -> Option<BrowserState> {
        if self.sent.as_ref() == Some(&self.state) {
            return None;
        }
        self.sent = Some(self.state.clone());
        self.sent.clone()
    }
}

/// A load error in words the user can act on. `code` is Chromium's
/// (`net_error_list.h`), `server` the host and port.
pub fn describe_error(code: &str, server: &str) -> String {
    let server = if server.is_empty() {
        "The server"
    } else {
        server
    };
    let code = code.trim();
    let code = code.strip_prefix("net::").unwrap_or(code);
    match code {
        "ERR_CONNECTION_REFUSED" => format!("{server} refused to connect. Is the server running?"),
        "ERR_NAME_NOT_RESOLVED" => format!("{server} couldn't be found. Check the address."),
        "ERR_CONNECTION_TIMED_OUT" | "ERR_TIMED_OUT" => {
            format!("{server} took too long to respond.")
        }
        "ERR_INTERNET_DISCONNECTED" => "This computer is offline.".to_string(),
        "ERR_INVALID_AUTH_CREDENTIALS" => {
            format!("{server} asks for a name and password, which can't be entered here.")
        }
        _ if code.starts_with("DNS_PROBE") => {
            format!("{server} couldn't be found. Check the address.")
        }
        _ if code.starts_with("ERR_CERT") => {
            format!("The connection to {server} isn't secure: its certificate isn't trusted.")
        }
        "" => "The page couldn't load.".to_string(),
        _ => format!("The page couldn't load ({code})."),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A tab showing `url`.
    fn showing(url: &str) -> Tab {
        let mut tab = Tab::new("t");
        tab.leave();
        load(&mut tab, url);
        tab
    }

    fn load(tab: &mut Tab, url: &str) {
        tab.started();
        tab.committed(url, false);
        tab.stopped();
    }

    #[test]
    fn a_page_shows_once_its_load_commits() {
        let mut tab = showing("http://a/");
        tab.titled("A");
        tab.leave();
        tab.started();
        assert_eq!(tab.state.url, "http://a/");
        assert!(tab.state.is_loading);
        tab.committed("http://b/", false);
        assert_eq!(
            (tab.state.url.as_str(), tab.state.title.as_str()),
            ("http://b/", "")
        );
        tab.stopped();
        assert!(!tab.state.is_loading);
        tab.moved("http://b/#there");
        assert_eq!(tab.state.url, "http://b/#there");
    }

    #[test]
    fn a_refused_address_asks_for_the_whole_tab() {
        let mut tab = showing("http://a/");
        tab.refuse_typed("http://b/x", "b");
        let blocked = tab.state.blocked.clone().unwrap();
        assert_eq!((blocked.host.as_str(), blocked.is_in_page), ("b", false));
        assert_eq!(tab.state.url, "http://a/");
        assert!(!tab.takes_input());
        tab.allow_once("b".into());
        tab.allow_once("b".into());
        assert_eq!(tab.state.blocked, None);
        assert_eq!(tab.once, ["b"]);
        assert!(tab.takes_input());
    }

    #[test]
    fn a_redirect_is_the_users_address_only_when_nothing_is_open() {
        let mut tab = Tab::new("t");
        tab.leave();
        tab.started();
        tab.refuse_load("http://b/", "b", false, false);
        tab.stopped();
        assert!(!tab.state.blocked.clone().unwrap().is_in_page);

        let mut tab = showing("http://a/");
        tab.leave();
        tab.started();
        tab.refuse_load("http://b/", "b", false, false);
        tab.stopped();
        assert!(tab.state.blocked.clone().unwrap().is_in_page);
        assert_eq!(tab.state.url, "http://a/");
        assert!(tab.takes_input());
    }

    #[test]
    fn refused_frames_dont_replace_each_other_but_a_click_does() {
        let mut tab = showing("http://a/");
        tab.refuse_load("http://ad1/", "ad1", false, false);
        tab.refuse_load("http://ad2/", "ad2", false, false);
        assert_eq!(tab.state.blocked.as_ref().unwrap().host, "ad1");
        tab.refuse_load("http://link/", "link", false, true);
        assert_eq!(tab.state.blocked.as_ref().unwrap().host, "link");
    }

    #[test]
    fn a_dismissed_host_stays_quiet_until_the_next_page() {
        let mut tab = showing("http://a/");
        tab.refuse_load("http://ad/", "ad", false, false);
        tab.dismiss_blocked();
        tab.refuse_load("http://ad/", "ad", false, false);
        assert_eq!(tab.state.blocked, None);
        tab.refuse_load("http://ad/", "ad", false, true);
        assert!(tab.state.blocked.is_some());
        tab.started();
        assert_eq!(tab.state.blocked, None);
        tab.committed("http://b/", false);
        tab.refuse_load("http://ad/", "ad", false, false);
        assert!(tab.state.blocked.is_some());
    }

    #[test]
    fn the_page_loading_on_doesnt_answer_the_users_question() {
        let mut tab = showing("http://a/");
        tab.refuse_typed("http://b/", "b");
        load(&mut tab, "http://a/2");
        assert!(tab.state.blocked.is_some());
        tab.leave();
        assert_eq!(tab.state.blocked, None);
    }

    #[test]
    fn an_error_stays_until_the_next_load() {
        let mut tab = showing("http://a/");
        tab.leave();
        tab.started();
        tab.committed("http://down/", true);
        tab.fail("down".into());
        tab.stopped();
        tab.titled("the browser's own words");
        assert_eq!(tab.state.error.as_deref(), Some("down"));
        assert_eq!(tab.state.url, "http://down/");
        assert_eq!(tab.state.title, "");
        // Refused from there: no page is open to keep.
        tab.refuse_load("http://b/", "b", false, false);
        assert!(!tab.state.blocked.clone().unwrap().is_in_page);
        tab.leave();
        assert_eq!(tab.state.error, None);
    }

    #[test]
    fn a_page_refused_after_the_fact_is_emptied() {
        let mut tab = showing("http://a/");
        tab.committed("http://b/", false);
        tab.refuse_shown("http://b/", "b");
        load(&mut tab, "about:blank");
        assert_eq!(tab.state.url, "http://b/");
        assert_eq!(tab.state.blocked.as_ref().unwrap().host, "b");
        assert!(!tab.takes_input());
        // Asked for, it's a page like any other.
        tab.leave();
        load(&mut tab, "about:blank");
        assert_eq!(tab.state.url, "about:blank");
    }

    #[test]
    fn a_refused_download_only_replaces_an_empty_tab() {
        let mut tab = showing("http://a/");
        tab.refuse_download();
        assert_eq!(tab.state.error, None);
        let mut tab = Tab::new("t");
        tab.leave();
        tab.started();
        tab.stopped();
        tab.refuse_download();
        assert!(tab.state.error.is_some());
    }

    #[test]
    fn the_frontend_is_only_told_what_changed() {
        let mut tab = Tab::new("t");
        assert!(tab.take_change().is_some());
        assert!(tab.take_change().is_none());
        tab.refuse_typed("http://b/", "b");
        assert!(tab.take_change().is_some());
    }

    #[test]
    fn errors_read_as_sentences() {
        for (code, server, text) in [
            (
                "net::ERR_CONNECTION_REFUSED",
                "localhost:3000",
                "localhost:3000 refused to connect. Is the server running?",
            ),
            (
                "DNS_PROBE_FINISHED_NXDOMAIN",
                "",
                "The server couldn't be found. Check the address.",
            ),
            (
                "ERR_CERT_DATE_INVALID",
                "a",
                "The connection to a isn't secure: its certificate isn't trusted.",
            ),
            (
                "ERR_EMPTY_RESPONSE",
                "a",
                "The page couldn't load (ERR_EMPTY_RESPONSE).",
            ),
            ("", "a", "The page couldn't load."),
        ] {
            assert_eq!(describe_error(code, server), text);
        }
    }
}
