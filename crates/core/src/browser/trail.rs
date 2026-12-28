//! Where an HTML file's tab has been, for its Back and Forward. The window keeps
//! it with the tab, so it outlasts the browser's own history of the page: what
//! that still has is gone back to there, and the rest is opened again.

use super::History;
use serde::{Deserialize, Serialize};

/// As many as the browser keeps itself: Chromium's `kMaxSessionHistoryEntries`.
const MOST: usize = 50;

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct Place {
    /// The address without its origin, which changes from run to run: path,
    /// query and hash.
    pub url: String,
    /// The file it is, from the project's folder (`/docs/index.html`).
    pub path: String,
    /// Its place in the browser's own history, if it's there.
    #[serde(skip)]
    pub entry: Option<i64>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct Trail {
    pub pages: Vec<Place>,
    /// The one shown.
    pub at: usize,
    /// The one that's been gone to and isn't there yet.
    #[serde(skip)]
    pub going: Option<usize>,
    /// The browser's entry of the page there was before all of these, which it's
    /// on until the first has come.
    #[serde(skip)]
    pub left: Option<i64>,
}

impl Trail {
    /// The page it's on, or will be.
    pub fn current(&self) -> Option<&Place> {
        self.pages.get(self.at)
    }

    pub fn step(&self, by: isize) -> Option<(usize, &Place)> {
        let at = self.at.checked_add_signed(by)?;
        Some((at, self.pages.get(at)?))
    }

    /// It's to stay where it is.
    pub fn stop(&mut self) {
        if self.current().is_some_and(|page| page.entry.is_some()) {
            self.going = None;
        }
    }

    /// The browser that knew these is gone.
    pub fn forget_entries(&mut self) {
        for page in &mut self.pages {
            page.entry = None;
        }
        self.left = None;
        self.going = Some(self.at);
    }

    /// Another page has come, or the one there has another address. `place` says
    /// what an address is, or that it's none of the project's.
    pub(super) fn follow(&mut self, history: &History, place: impl Fn(&str) -> Option<Place>) {
        let index = usize::try_from(history.current_index).unwrap_or_default();
        let place = |at: usize| {
            let entry = history.entries.get(at)?;
            let mut place = place(&entry.url)?;
            place.entry = Some(entry.id);
            Some(place)
        };
        let known = |at: usize| {
            let id = history.entries.get(at)?.id;
            self.pages.iter().position(|page| page.entry == Some(id))
        };
        let Some(now) = place(index) else {
            return;
        };
        if now.entry == self.left {
            return;
        }
        let found = known(index);
        // Until another page has come, it's still on its way.
        let going = self
            .going
            .filter(|at| found.is_none() && *at < self.pages.len());
        if found.is_none() || found == self.going {
            self.going = None;
        }
        if let Some(at) = found.or(going) {
            self.pages[at] = now;
            self.at = at;
            return;
        }
        // New: it goes after the last one before it that's known, with any that
        // came and went in between.
        let before = (0..index).rev().find_map(|at| Some((at, known(at)?)));
        let (first, from) = match before {
            Some((entry, at)) => (entry + 1, at + 1),
            // In place of the one that was there.
            None => (0, self.at),
        };
        self.pages.truncate(from);
        self.pages.extend((first..=index).filter_map(place));
        let extra = self.pages.len().saturating_sub(MOST);
        self.pages.drain(..extra);
        self.at = self.pages.len() - 1;
    }
}

#[cfg(test)]
mod tests {
    use super::{super::HistoryEntry, *};

    fn history(entries: &[(i64, &str)], current_index: i64) -> History {
        let entries = entries.iter().map(|(id, url)| HistoryEntry {
            id: *id,
            url: url.to_string(),
        });
        History {
            current_index,
            entries: entries.collect(),
        }
    }

    fn place(url: &str) -> Option<Place> {
        (url != "about:blank").then(|| Place {
            url: url.into(),
            ..Place::default()
        })
    }

    fn urls(trail: &Trail) -> (String, usize) {
        let urls = trail.pages.iter().map(|page| page.url.as_str());
        (Vec::from_iter(urls).join(" "), trail.at)
    }

    #[test]
    fn it_follows_the_browsers_history() {
        let mut trail = Trail::default();
        let mut on = |entries: &[(i64, &str)], at| {
            trail.follow(&history(entries, at), place);
            urls(&trail)
        };
        assert_eq!(on(&[(1, "about:blank")], 0), ("".into(), 0));
        assert_eq!(on(&[(2, "/a")], 0), ("/a".into(), 0));
        // `replaceState`.
        assert_eq!(on(&[(2, "/a#x")], 0), ("/a#x".into(), 0));
        // Two at once.
        let three = [(2, "/a"), (3, "/b"), (4, "/c")];
        assert_eq!(on(&three, 2), ("/a#x /b /c".into(), 2));
        assert_eq!(on(&three, 1), ("/a#x /b /c".into(), 1));
        // A link from there ends what was ahead.
        let other = [(2, "/a"), (3, "/b"), (5, "/d")];
        assert_eq!(on(&other, 2), ("/a#x /b /d".into(), 2));
        // `location.replace`.
        let replaced = [(2, "/a"), (3, "/b"), (6, "/e")];
        assert_eq!(on(&replaced, 2), ("/a#x /b /e".into(), 2));
    }

    #[test]
    fn it_goes_on_from_before_a_restart() {
        let pages = ["/a", "/b", "/c"].map(|url| place(url).unwrap());
        let mut trail = Trail {
            pages: pages.into(),
            at: 1,
            ..Trail::default()
        };
        trail.forget_entries();
        trail.follow(&history(&[(1, "/b")], 0), place);
        assert_eq!(urls(&trail), ("/a /b /c".into(), 1));
        // Back to one the browser hasn't got, which it takes for a new one.
        let (at, page) = trail.step(-1).unwrap();
        assert_eq!((at, page.entry), (0, None));
        trail.going = Some(at);
        // The one it leaves gets another hash meanwhile.
        trail.follow(&history(&[(1, "/b#x")], 0), place);
        assert_eq!(urls(&trail), ("/a /b#x /c".into(), 1));
        trail.follow(&history(&[(1, "/b#x"), (2, "/a")], 1), place);
        assert_eq!(urls(&trail), ("/a /b#x /c".into(), 0));
        assert_eq!(trail.step(1).unwrap().1.entry, Some(1));
        // A link from there.
        trail.follow(&history(&[(1, "/b#x"), (2, "/a"), (3, "/d")], 2), place);
        assert_eq!(urls(&trail), ("/a /d".into(), 1));
        assert_eq!(trail.step(1), None);
    }

    #[test]
    fn it_starts_over_in_a_tab_that_has_a_page() {
        let mut trail = Trail {
            pages: vec![place("/a").unwrap()],
            ..Trail::default()
        };
        trail.forget_entries();
        trail.left = Some(4);
        trail.follow(&history(&[(3, "/a"), (4, "/b")], 1), place);
        assert_eq!(urls(&trail), ("/a".into(), 0));
        trail.follow(&history(&[(3, "/a"), (4, "/b"), (5, "/a")], 2), place);
        assert_eq!(urls(&trail), ("/a".into(), 0));
        assert_eq!(trail.current().unwrap().entry, Some(5));
    }

    #[test]
    fn it_has_an_end() {
        let mut trail = Trail::default();
        for id in 0..60 {
            let url = format!("/{id}");
            let entries = [(id - 1, "/x"), (id, url.as_str())];
            trail.follow(&history(&entries, 1), place);
        }
        assert_eq!((trail.pages.len(), trail.at), (MOST, MOST - 1));
        assert_eq!(trail.current().unwrap().url, "/59");
    }
}
