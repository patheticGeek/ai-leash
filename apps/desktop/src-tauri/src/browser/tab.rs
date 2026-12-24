//! What's known about one Browser tab, and how what WebKit reports changes
//! it. No GTK here; `linux.rs` feeds it.

use super::{Blocked, Bounds, BrowserState};
use std::collections::HashSet;

/// What the webview says about itself right now.
#[derive(Debug, Clone, Default)]
pub struct View {
    pub url: String,
    pub title: String,
    pub is_loading: bool,
    pub can_go_back: bool,
    pub can_go_forward: bool,
}

/// Why the view is being read.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Moment {
    /// A load began. Nothing of it shows yet.
    Started,
    /// The new page replaced the old one.
    Committed,
    Finished,
    /// A property changed: title, address, progress, history.
    Changed,
}

/// In whole logical pixels; what GTK takes.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Rect {
    pub x: i32,
    pub y: i32,
    pub width: i32,
    pub height: i32,
}

#[derive(Debug, Default)]
pub struct Tab {
    pub state: BrowserState,
    /// Hosts the user allowed once, until the tab closes.
    pub once: Vec<String>,
    pub bounds: Bounds,
    pub is_hidden: bool,
    /// The state the frontend was last sent.
    sent: Option<BrowserState>,
    /// A page (not WebKit's own error page) is on screen.
    has_page: bool,
    /// A load the user asked for hasn't replaced the page yet, so the
    /// webview's address isn't the shown page's.
    is_leaving: bool,
    /// The address WebKit is about to show its own error page under.
    error_page: Option<String>,
    /// Whether the webview was loading when last looked at.
    was_loading: bool,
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
        self.revisit();
        self.is_leaving = true;
    }

    /// The user goes back, forward or reloads. That may stay on the same page
    /// (`#part`), so it doesn't count as leaving it until a load starts.
    pub fn revisit(&mut self) {
        self.state.blocked = None;
        self.state.error = None;
        self.error_page = None;
    }

    /// Where the user went is refused; the page they were on stays loaded.
    pub fn refuse_typed(&mut self, url: &str, host: &str) {
        self.state.blocked = Some(Blocked {
            url: url.to_string(),
            host: host.to_string(),
            is_in_page: false,
        });
    }

    /// Something WebKit was about to load is refused. With no page on screen
    /// that can only be where the user went, by a redirect. The first refusal
    /// stays up until dismissed (a page full of refused frames would keep
    /// changing it), unless the user clicked something new.
    pub fn refuse_load(&mut self, url: &str, host: &str, is_user_gesture: bool) {
        self.is_leaving = false;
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
        });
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

    /// The page failed to load. `error_page`: the address WebKit shows its own
    /// page about it under next.
    pub fn fail(&mut self, error: String, error_page: Option<&str>) {
        self.state.error = Some(error);
        self.state.is_loading = false;
        self.is_leaving = false;
        self.has_page = false;
        self.error_page = error_page.map(str::to_string);
    }

    /// The address is a file to save, which isn't done here. With a page open
    /// it just stays; otherwise the tab says why it's empty.
    pub fn refuse_download(&mut self) {
        if !self.has_page {
            self.fail(
                "This address is a download, which can't be opened here.".into(),
                None,
            );
        }
    }

    pub fn update(&mut self, moment: Moment, view: View) {
        match moment {
            Moment::Started if self.error_page.take().is_some_and(|url| url == view.url) => {}
            Moment::Started => {
                self.state.error = None;
                self.is_leaving = true;
                if self.state.blocked.as_ref().is_some_and(|b| b.is_in_page) {
                    self.state.blocked = None;
                }
            }
            Moment::Committed => {
                self.is_leaving = false;
                self.has_page = self.state.error.is_none();
                self.dismissed.clear();
            }
            Moment::Finished => self.is_leaving = false,
            // Stopped, or it was a part of the same page.
            Moment::Changed if self.was_loading && !view.is_loading => self.is_leaving = false,
            Moment::Changed => {}
        }
        self.was_loading = view.is_loading;
        // While a load is under way the webview's address is already the next
        // page's.
        let is_settled = matches!(moment, Moment::Committed | Moment::Finished)
            || (!view.is_loading && !self.is_leaving);
        // Empty once the page's process has died; it's still that page's tab.
        if is_settled && !view.url.is_empty() {
            self.state.url = view.url;
        }
        self.state.title = view.title;
        self.state.is_loading = view.is_loading && self.state.error.is_none();
        self.state.can_go_back = view.can_go_back;
        self.state.can_go_forward = view.can_go_forward;
    }

    /// The state, when it isn't what the frontend already has.
    pub fn take_change(&mut self) -> Option<BrowserState> {
        if self.sent.as_ref() == Some(&self.state) {
            return None;
        }
        self.sent = Some(self.state.clone());
        self.sent.clone()
    }

    /// Where the webview goes, or `None` when there's nothing to see: hidden,
    /// or bounds with no area (a collapsed panel).
    pub fn placed(&self) -> Option<Rect> {
        if self.is_hidden {
            return None;
        }
        place(self.bounds)
    }
}

/// Edges are rounded rather than sizes, so no gap opens beside the page.
fn place(bounds: Bounds) -> Option<Rect> {
    const FAR: f64 = 32_000.0;
    let Bounds {
        x,
        y,
        width,
        height,
    } = bounds;
    if ![x, y, width, height].iter().all(|n| n.is_finite()) {
        return None;
    }
    let edge = |n: f64| n.clamp(-FAR, FAR).round() as i32;
    let (left, top) = (edge(x), edge(y));
    let rect = Rect {
        x: left,
        y: top,
        width: edge(x + width) - left,
        height: edge(y + height) - top,
    };
    (rect.width > 0 && rect.height > 0).then_some(rect)
}

/// A load error in words the user can act on.
pub fn describe_error(kind: LoadError, host: &str, message: &str) -> String {
    let host = if host.is_empty() { "The server" } else { host };
    match kind {
        LoadError::Refused => format!("{host} refused to connect. Is the server running?"),
        LoadError::NotFound => format!("{host} couldn't be found. Check the address."),
        LoadError::TimedOut => format!("{host} took too long to respond."),
        LoadError::Certificate => {
            format!("The connection to {host} isn't secure: its certificate isn't trusted.")
        }
        LoadError::Other if message.is_empty() => "The page couldn't load.".to_string(),
        LoadError::Other => format!("The page couldn't load: {message}"),
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum LoadError {
    Refused,
    NotFound,
    TimedOut,
    Certificate,
    Other,
}

#[cfg(test)]
mod tests {
    use super::*;

    fn at(url: &str) -> View {
        View {
            url: url.into(),
            ..Default::default()
        }
    }

    fn loading(url: &str) -> View {
        View {
            is_loading: true,
            ..at(url)
        }
    }

    /// A tab showing `url`.
    fn showing(url: &str) -> Tab {
        let mut tab = Tab::new("t");
        tab.leave();
        tab.update(Moment::Started, loading(url));
        tab.update(Moment::Committed, loading(url));
        tab.update(Moment::Finished, at(url));
        tab
    }

    #[test]
    fn a_page_shows_once_its_load_commits() {
        let mut tab = Tab::new("t");
        tab.leave();
        tab.update(Moment::Changed, loading("http://a/"));
        tab.update(Moment::Started, loading("http://a/"));
        assert_eq!(tab.state.url, "");
        assert!(tab.state.is_loading);
        tab.update(Moment::Committed, loading("http://a/"));
        assert_eq!(tab.state.url, "http://a/");
        tab.update(Moment::Finished, at("http://a/"));
        assert!(!tab.state.is_loading);
    }

    #[test]
    fn the_next_address_isnt_shown_before_its_page_is() {
        let mut tab = showing("http://a/");
        tab.leave();
        // The property changes before the load even counts as loading.
        tab.update(Moment::Changed, at("http://b/"));
        assert_eq!(tab.state.url, "http://a/");
        tab.update(Moment::Started, loading("http://b/"));
        tab.update(Moment::Changed, loading("http://b/"));
        assert_eq!(tab.state.url, "http://a/");
        tab.update(Moment::Committed, loading("http://b/"));
        assert_eq!(tab.state.url, "http://b/");
    }

    #[test]
    fn an_address_changed_by_the_page_itself_is_shown() {
        let mut tab = showing("http://a/");
        tab.update(Moment::Changed, at("http://a/#there"));
        assert_eq!(tab.state.url, "http://a/#there");
    }

    #[test]
    fn a_refused_address_asks_for_the_whole_tab() {
        let mut tab = showing("http://a/");
        tab.refuse_typed("http://b/x", "b");
        let blocked = tab.state.blocked.clone().unwrap();
        assert_eq!((blocked.host.as_str(), blocked.is_in_page), ("b", false));
        assert_eq!(tab.state.url, "http://a/");
        tab.allow_once("b".into());
        tab.allow_once("b".into());
        assert_eq!(tab.state.blocked, None);
        assert_eq!(tab.once, ["b"]);
    }

    #[test]
    fn a_redirect_is_the_users_address_only_when_nothing_is_open() {
        let mut tab = Tab::new("t");
        tab.leave();
        tab.update(Moment::Started, loading("http://a/"));
        tab.refuse_load("http://b/", "b", false);
        assert!(!tab.state.blocked.clone().unwrap().is_in_page);

        let mut tab = showing("http://a/");
        tab.leave();
        tab.update(Moment::Started, loading("http://b/"));
        tab.refuse_load("http://b/", "b", false);
        assert!(tab.state.blocked.clone().unwrap().is_in_page);
        tab.update(Moment::Finished, at("http://a/"));
        assert_eq!(tab.state.url, "http://a/");
        assert!(tab.state.blocked.is_some());
    }

    #[test]
    fn refused_frames_dont_replace_each_other_but_a_click_does() {
        let mut tab = showing("http://a/");
        tab.refuse_load("http://ad1/", "ad1", false);
        tab.refuse_load("http://ad2/", "ad2", false);
        assert_eq!(tab.state.blocked.as_ref().unwrap().host, "ad1");
        tab.refuse_load("http://link/", "link", true);
        assert_eq!(tab.state.blocked.as_ref().unwrap().host, "link");
    }

    #[test]
    fn a_dismissed_host_stays_quiet_until_the_next_page() {
        let mut tab = showing("http://a/");
        tab.refuse_load("http://ad/", "ad", false);
        tab.dismiss_blocked();
        tab.refuse_load("http://ad/", "ad", false);
        assert_eq!(tab.state.blocked, None);
        tab.refuse_load("http://ad/", "ad", true);
        assert!(tab.state.blocked.is_some());
        tab.update(Moment::Started, loading("http://b/"));
        assert_eq!(tab.state.blocked, None);
        tab.update(Moment::Committed, loading("http://b/"));
        tab.refuse_load("http://ad/", "ad", false);
        assert!(tab.state.blocked.is_some());
    }

    #[test]
    fn the_page_loading_on_doesnt_answer_the_users_question() {
        let mut tab = showing("http://a/");
        tab.refuse_typed("http://b/", "b");
        tab.update(Moment::Started, loading("http://a/2"));
        tab.update(Moment::Committed, loading("http://a/2"));
        assert!(tab.state.blocked.is_some());
        tab.leave();
        assert_eq!(tab.state.blocked, None);
    }

    #[test]
    fn an_error_outlives_webkits_own_error_page() {
        let mut tab = showing("http://a/");
        tab.leave();
        tab.update(Moment::Started, loading("http://down/"));
        tab.fail("down".into(), Some("http://down/"));
        tab.update(Moment::Finished, at("http://a/"));
        tab.update(Moment::Changed, loading("http://down/"));
        assert!(!tab.state.is_loading);
        tab.update(Moment::Started, loading("http://down/"));
        tab.update(Moment::Committed, loading("http://down/"));
        tab.update(Moment::Finished, at("http://down/"));
        assert_eq!(tab.state.error.as_deref(), Some("down"));
        assert_eq!(tab.state.url, "http://down/");
        // Refused from there: no page is open to keep.
        tab.refuse_load("http://b/", "b", false);
        assert!(!tab.state.blocked.clone().unwrap().is_in_page);
        // The next real load clears it.
        tab.update(Moment::Started, loading("http://down/"));
        assert_eq!(tab.state.error, None);
    }

    #[test]
    fn a_load_elsewhere_after_an_error_clears_it() {
        let mut tab = Tab::new("t");
        tab.leave();
        tab.fail("down".into(), Some("http://down/"));
        tab.update(Moment::Started, loading("http://a/"));
        assert_eq!(tab.state.error, None);
        tab.update(Moment::Committed, loading("http://a/"));
        tab.refuse_load("http://b/", "b", false);
        assert!(tab.state.blocked.unwrap().is_in_page);
    }

    #[test]
    fn going_to_a_part_of_the_same_page_shows_its_address() {
        let mut tab = showing("http://a/");
        tab.leave();
        tab.update(Moment::Changed, loading("http://a/#b"));
        tab.update(Moment::Changed, at("http://a/#b"));
        assert_eq!(tab.state.url, "http://a/#b");
        tab.revisit();
        tab.update(Moment::Changed, at("http://a/"));
        assert_eq!(tab.state.url, "http://a/");
    }

    #[test]
    fn a_refused_download_only_replaces_an_empty_tab() {
        let mut tab = showing("http://a/");
        tab.refuse_download();
        assert_eq!(tab.state.error, None);
        let mut tab = Tab::new("t");
        tab.leave();
        tab.update(Moment::Started, loading("http://a/x.zip"));
        tab.refuse_download();
        tab.update(Moment::Finished, at(""));
        assert!(tab.state.error.is_some());
    }

    #[test]
    fn a_crashed_page_keeps_its_address() {
        let mut tab = showing("http://a/");
        tab.fail("The page crashed.".into(), None);
        tab.update(Moment::Changed, at(""));
        assert_eq!(tab.state.url, "http://a/");
        tab.revisit();
        tab.update(Moment::Started, loading("http://a/"));
        assert_eq!(tab.state.error, None);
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
    fn bounds_become_whole_pixels_without_gaps() {
        let bounds = |x, y, width, height| Bounds {
            x,
            y,
            width,
            height,
        };
        let rect = |x, y, width, height| Rect {
            x,
            y,
            width,
            height,
        };
        assert_eq!(
            place(bounds(10.4, 20.6, 100.4, 50.0)),
            Some(rect(10, 21, 101, 50))
        );
        assert_eq!(
            place(bounds(-50.0, -5.0, 100.0, 50.0)),
            Some(rect(-50, -5, 100, 50))
        );
        for empty in [
            bounds(0.0, 0.0, 0.0, 100.0),
            bounds(0.0, 0.0, 100.0, -1.0),
            bounds(0.0, 0.0, -100.0, -100.0),
            bounds(0.0, 0.0, 0.4, 100.0),
            bounds(f64::NAN, 0.0, 10.0, 10.0),
            bounds(0.0, 0.0, f64::INFINITY, 10.0),
            Bounds::default(),
        ] {
            assert_eq!(place(empty), None, "{empty:?}");
        }
        let mut tab = Tab::new("t");
        tab.bounds = bounds(0.0, 0.0, 1e12, 10.0);
        assert_eq!(tab.placed(), Some(rect(0, 0, 32_000, 10)));
        tab.is_hidden = true;
        assert_eq!(tab.placed(), None);
    }

    #[test]
    fn errors_read_as_sentences() {
        assert_eq!(
            describe_error(LoadError::Refused, "localhost:3000", "x"),
            "localhost:3000 refused to connect. Is the server running?"
        );
        assert_eq!(
            describe_error(LoadError::Other, "a", "Odd"),
            "The page couldn't load: Odd"
        );
        assert_eq!(
            describe_error(LoadError::NotFound, "", ""),
            "The server couldn't be found. Check the address."
        );
    }
}
