//! Watches the files of each checkout that somebody shows, for as long as they
//! do: `hear`. One watcher serves all who do.

use crate::file_context::rel_string;
use crate::files::Paged;
use crate::review::Reviewed;
use crate::state::AppState;
use notify::RecursiveMode;
use std::collections::{BTreeSet, HashMap};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex, Weak};

/// It runs without a file-id cache (`NoCache`) on every platform, unlike the
/// crate's `RecommendedCache`, which on macOS and Windows walks and stats
/// every file under the root up front (`node_modules` and `target` included,
/// as it can't see `WatchFilter`'s excludes) only to stitch renames back
/// together. We only need the parent folder of each path, which both halves of
/// a rename give us anyway.
pub(crate) type Watcher =
    notify_debouncer_full::Debouncer<notify::RecommendedWatcher, notify_debouncer_full::NoCache>;

/// Something happened in a checkout.
#[derive(Clone, Debug, PartialEq)]
pub(crate) enum Change {
    /// In these folders, from the checkout on; an empty one is the checkout
    /// itself. `None`: it may be any.
    Files(Option<BTreeSet<String>>),
    /// To what git keeps: something was staged, committed or checked out.
    Git,
    /// To its Actions or their runs. `actions.rs` says so.
    Actions,
}

type OnChange = Arc<dyn Fn(&Change) + Send + Sync>;

/// The checkouts that are watched, by their folder.
#[derive(Default)]
pub struct Watches(Mutex<HashMap<PathBuf, Weak<Watch>>>);

/// A checkout that somebody shows.
pub(crate) struct Watch {
    folder: PathBuf,
    watcher: Mutex<Option<Watcher>>,
    /// How many were begun: only the last is kept.
    begun: AtomicUsize,
    /// By who they are, with how many times over.
    hearing: Mutex<HashMap<String, (usize, OnChange)>>,
    /// What was last read of its changes. See `review.rs`.
    pub reviewed: Mutex<Reviewed>,
    /// Where the pages of its long files begin. See `files.rs`.
    pub paged: Mutex<Paged>,
}

/// Somebody hears what happens in a checkout until this is dropped.
pub(crate) struct Hearing {
    watch: Arc<Watch>,
    who: String,
}

impl Drop for Hearing {
    fn drop(&mut self) {
        let mut hearing = self.watch.hearing.lock().unwrap();
        if let Some((count, _)) = hearing.get_mut(&self.who) {
            *count -= 1;
            if *count == 0 {
                hearing.remove(&self.who);
            }
        }
    }
}

/// `who` hears what happens in `folder`: `on_change`, once however many times
/// over they do. Registering a watch of every folder in a large checkout takes
/// a while, so that's done in the background; once it's in place, they hear
/// that anything may have changed.
///
/// The home folder isn't watched: it would take one watch per folder in it.
pub(crate) fn hear(
    state: &AppState,
    folder: &Path,
    who: String,
    on_change: impl Fn(&Change) + Send + Sync + 'static,
) -> Hearing {
    let mut watches = state.watches.0.lock().unwrap();
    watches.retain(|_, watch| watch.strong_count() > 0);
    let before = watches.get(folder).and_then(Weak::upgrade);
    let watch = before.unwrap_or_else(|| {
        let watch = Arc::new(Watch {
            folder: folder.to_path_buf(),
            watcher: Default::default(),
            begun: Default::default(),
            hearing: Default::default(),
            reviewed: Default::default(),
            paged: Default::default(),
        });
        watches.insert(folder.to_path_buf(), Arc::downgrade(&watch));
        watch.begin(state);
        watch
    });
    let mut hearing = watch.hearing.lock().unwrap();
    let on_change: OnChange = Arc::new(on_change);
    hearing.entry(who.clone()).or_insert((0, on_change)).0 += 1;
    drop(hearing);
    Hearing { watch, who }
}

/// The checkout in `folder`, if somebody shows it.
pub(crate) fn shown(state: &AppState, folder: &Path) -> Option<Arc<Watch>> {
    let watches = state.watches.0.lock().unwrap();
    watches.get(folder).and_then(Weak::upgrade)
}

/// The folders of all that somebody shows.
pub(crate) fn folders(state: &AppState) -> Vec<PathBuf> {
    state.watches.0.lock().unwrap().keys().cloned().collect()
}

/// `folder` is gone. Whoever shows one that's made there again has it watched
/// anew.
pub(crate) fn forget(state: &AppState, folder: &Path) {
    state.watches.0.lock().unwrap().remove(folder);
}

/// Watches everything anew: Settings > Files' exclude patterns changed.
pub(crate) fn begin_anew(state: &AppState) {
    let watches = state.watches.0.lock().unwrap();
    let all: Vec<_> = watches.values().filter_map(Weak::upgrade).collect();
    drop(watches);
    for watch in all {
        watch.begin(state);
    }
}

impl Watch {
    pub(crate) fn tell(&self, change: &Change) {
        // Not while they're locked: what's told may take a while.
        let hearing = self.hearing.lock().unwrap();
        let all: Vec<OnChange> = hearing.values().map(|(_, each)| each.clone()).collect();
        drop(hearing);
        for on_change in all {
            on_change(change);
        }
    }

    fn begin(self: &Arc<Self>, state: &AppState) {
        if self.folder == crate::commands::threads_root() {
            return;
        }
        let turn = self.begun.fetch_add(1, Ordering::SeqCst) + 1;
        let exclude = state.preferences.lock().unwrap().watcher_exclude.clone();
        let (folder, watch) = (self.folder.clone(), Arc::downgrade(self));
        std::thread::spawn(move || {
            let hearing = watch.clone();
            let watcher = watcher(&folder, &exclude, move |change| {
                if let Some(watch) = hearing.upgrade() {
                    watch.tell(&change);
                }
            });
            let Some(watch) = watch.upgrade() else {
                return;
            };
            match watcher {
                Ok(watcher) => {
                    let mut current = watch.watcher.lock().unwrap();
                    if watch.begun.load(Ordering::SeqCst) != turn {
                        return;
                    }
                    *current = Some(watcher);
                    drop(current);
                    watch.tell(&Change::Files(None));
                }
                Err(e) => eprintln!("watching {}: {e}", folder.display()),
            }
        });
    }
}

/// Tells `on_change` what happens under `root`: edits, what an agent's tools
/// or a terminal do, changes made outside the app.
///
/// A task worktree's own git dir is watched too (non-recursively): it lives in
/// the main repo's `.git/worktrees/<name>`, outside the checkout, and its
/// `index` and `HEAD` change on every stage, commit or checkout made there. A
/// main checkout's `.git` is inside the recursive watch already.
///
/// Events come through `notify-debouncer-full` at its defaults: 500 ms of
/// quiet per path before a batch is delivered, and only creates, removes and
/// modifications (`EventKindMask::CORE`). Reads and opens never reach us,
/// which matters because whoever hears of a change runs `git status`, which
/// opens files all over the checkout and would otherwise loop.
fn watcher(
    root: &Path,
    exclude: &[String],
    on_change: impl Fn(Change) + Send + 'static,
) -> Result<Watcher, String> {
    let filter = WatchFilter::new(root, exclude);
    let folder = root.to_path_buf();
    let mut watcher = notify_debouncer_full::new_debouncer_opt::<_, notify::RecommendedWatcher, _>(
        notify_debouncer_full::Config::default(),
        move |result: notify_debouncer_full::DebounceEventResult| {
            let events = match result {
                Ok(events) => events,
                Err(errors) => {
                    for e in errors {
                        eprintln!("watching {}: {e}", folder.display());
                    }
                    return;
                }
            };
            let mut folders = BTreeSet::new();
            let mut has_git_changed = false;
            let paths = events.into_iter().flat_map(|e| e.event.paths);
            for change in paths.filter_map(|path| filter.classify(path)) {
                match change {
                    WatchedChange::Git => has_git_changed = true,
                    WatchedChange::Listing(dir) => {
                        folders.insert(rel_string(&folder, &dir));
                    }
                }
            }
            if !folders.is_empty() {
                on_change(Change::Files(Some(folders)));
            }
            if has_git_changed {
                on_change(Change::Git);
            }
        },
        notify_debouncer_full::NoCache,
    )
    .map_err(|e| e.to_string())?;
    watcher
        .watch(root, RecursiveMode::Recursive)
        .map_err(|e| e.to_string())?;
    if let Some(dir) = crate::git_heads::git_dir(root).filter(|dir| !dir.starts_with(root)) {
        if let Err(e) = watcher.watch(&dir, RecursiveMode::NonRecursive) {
            eprintln!("watching {}: {e}", dir.display());
        }
    }
    Ok(watcher)
}

/// What one changed path means: a folder whose files changed, or what git
/// keeps of the checkout.
#[derive(Debug, PartialEq)]
enum WatchedChange {
    Listing(PathBuf),
    Git,
}

/// The patterns of Settings > Files' "Excluded from watching"
/// (`Preferences::watcher_exclude`) as one matcher, VS Code's
/// `files.watcherExclude` semantics: a glob matched against the path
/// relative to the watched folder, or against the absolute path; `*` stays
/// within one folder, `**` spans any. A pattern that isn't a valid glob is
/// skipped (`set_preferences` refuses to save one).
fn exclude_matcher(patterns: &[String]) -> globset::GlobSet {
    let mut builder = globset::GlobSetBuilder::new();
    for pattern in patterns {
        match exclude_glob(pattern) {
            Ok(glob) => {
                builder.add(glob);
            }
            Err(e) => eprintln!("watcher exclude {pattern:?}: {e}"),
        }
    }
    builder
        .build()
        .unwrap_or_else(|_| globset::GlobSet::empty())
}

pub(crate) fn exclude_glob(pattern: &str) -> Result<globset::Glob, String> {
    globset::GlobBuilder::new(pattern)
        .literal_separator(true)
        .build()
        .map_err(|e| e.to_string())
}

/// Decides which of a debounced batch's changed paths matter, and how: see
/// `classify`.
struct WatchFilter {
    root: PathBuf,
    /// A linked worktree's git dir, outside the checkout (see `watcher`).
    external_git_dir: Option<PathBuf>,
    exclude: globset::GlobSet,
    gitignore: ignore::gitignore::Gitignore,
}

impl WatchFilter {
    fn new(root: &Path, exclude: &[String]) -> Self {
        let mut builder = ignore::gitignore::GitignoreBuilder::new(root);
        // Only the checkout's top-level rules (plus the repo's own excludes),
        // without walking the tree for nested `.gitignore`s. A missing file
        // is not an error here.
        let _ = builder.add(root.join(".gitignore"));
        let _ = builder.add(root.join(".git/info/exclude"));
        WatchFilter {
            root: root.to_path_buf(),
            external_git_dir: crate::git_heads::git_dir(root).filter(|dir| !dir.starts_with(root)),
            exclude: exclude_matcher(exclude),
            gitignore: builder
                .build()
                .unwrap_or_else(|_| ignore::gitignore::Gitignore::empty()),
        }
    }

    /// A path in a linked worktree's git dir is a git change. Inside the
    /// checkout, a path matching an exclude pattern is dropped; one under a
    /// `.git` is a git change (the git status refreshes, throttled, rather
    /// than the tree); any other path is a change to its parent's listing,
    /// unless that parent is gitignored.
    fn classify(&self, path: PathBuf) -> Option<WatchedChange> {
        if self
            .external_git_dir
            .as_deref()
            .is_some_and(|dir| path.starts_with(dir))
        {
            return Some(WatchedChange::Git);
        }
        let rel = path.strip_prefix(&self.root).ok()?;
        if self.exclude.is_match(rel) || self.exclude.is_match(&path) {
            return None;
        }
        if rel.iter().any(|p| p == ".git") {
            return Some(WatchedChange::Git);
        }
        let parent_rel = rel.parent()?;
        if !parent_rel.as_os_str().is_empty()
            && self
                .gitignore
                .matched_path_or_any_parents(parent_rel, true)
                .is_ignore()
        {
            return None;
        }
        path.parent()
            .map(|dir| WatchedChange::Listing(dir.to_path_buf()))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::app_context::tests::test_context;
    use crate::preferences::Preferences;
    use crate::test_support::{git, scratch_dir};
    use std::sync::mpsc::{channel, Receiver};
    use std::time::{Duration, Instant};

    #[test]
    fn the_watch_filter_drops_excluded_and_gitignored_paths() {
        let root = scratch_dir().join(format!("ai-leash-watch-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&root).unwrap();
        std::fs::write(root.join(".gitignore"), "build/\n").unwrap();
        let filter = WatchFilter::new(&root, &Preferences::default().watcher_exclude);
        let at = |p: &str| filter.classify(root.join(p));
        let listing = |p: &str| {
            let dir = if p.is_empty() {
                root.clone()
            } else {
                root.join(p)
            };
            Some(WatchedChange::Listing(dir))
        };

        assert_eq!(at("src/main.rs"), listing("src"));
        assert_eq!(at("README.md"), listing(""));
        // VS Code's default patterns.
        assert_eq!(at(".git/objects/ab/cdef"), None);
        assert_eq!(at("sub/.git/objects/ab/cdef"), None);
        assert_eq!(at(".hg/store/data"), None);
        // The rest of `.git` refreshes the git status.
        assert_eq!(at(".git/HEAD"), Some(WatchedChange::Git));
        assert_eq!(at(".git/index"), Some(WatchedChange::Git));
        // A gitignored folder appearing changes its parent's listing; what's
        // written inside it doesn't.
        assert_eq!(at("build"), listing(""));
        assert_eq!(at("build/out.js"), None);
        // Nothing is excluded by name alone.
        assert_eq!(at("node_modules/x/index.js"), listing("node_modules/x"));
        assert_eq!(filter.classify(PathBuf::from("/elsewhere/file")), None);

        let custom = WatchFilter::new(&root, &["**/node_modules/**".to_string()]);
        assert_eq!(custom.classify(root.join("web/node_modules/x/i.js")), None);
        assert_eq!(
            custom.classify(root.join("web/node_modules")),
            listing("web")
        );
        let _ = std::fs::remove_dir_all(&root);
    }

    /// Waits for `wanted`, past anything else.
    fn wait_for(heard: &Receiver<Change>, wanted: impl Fn(&Change) -> bool) {
        let deadline = Instant::now() + Duration::from_secs(5);
        while let Some(left) = deadline.checked_duration_since(Instant::now()) {
            match heard.recv_timeout(left) {
                Ok(change) if wanted(&change) => return,
                Ok(_) => {}
                Err(_) => break,
            }
        }
        panic!("it wasn't told");
    }

    fn is_in(folder: &str) -> impl Fn(&Change) -> bool + '_ {
        move |change| matches!(change, Change::Files(Some(all)) if all.contains(folder))
    }

    /// End to end, in a main checkout and in a worktree, whose git dir is
    /// outside it: an edit is one in the file's folder; staging, committing and
    /// switching branches are git's.
    #[test]
    fn edits_and_what_git_does_are_told() {
        let base = scratch_dir().join(format!("watch-{}", uuid::Uuid::new_v4()));
        let main = base.join("main");
        std::fs::create_dir_all(main.join("src")).unwrap();
        git(&main, &["init", "-q"]);
        git(&main, &["commit", "-q", "--allow-empty", "-m", "init"]);
        let worktree = base.join("wt");
        git(
            &main,
            &["worktree", "add", "-q", worktree.to_str().unwrap()],
        );
        std::fs::create_dir_all(worktree.join("src")).unwrap();

        for root in [&main, &worktree] {
            let root = root.canonicalize().unwrap();
            let (tell, heard) = channel();
            let _watcher = watcher(&root, &[], move |change| {
                let _ = tell.send(change);
            })
            .unwrap();

            std::fs::write(root.join("src/a.txt"), "a").unwrap();
            wait_for(&heard, is_in("src"));
            git(&root, &["add", "."]);
            wait_for(&heard, |change| *change == Change::Git);
            git(&root, &["commit", "-q", "-m", "a"]);
            wait_for(&heard, |change| *change == Change::Git);
            let branch = format!("b-{}", uuid::Uuid::new_v4());
            git(&root, &["checkout", "-q", "-b", &branch]);
            wait_for(&heard, |change| *change == Change::Git);
        }
        let _ = std::fs::remove_dir_all(&base);
    }

    /// Several can watch different checkouts, and the same one together.
    #[test]
    fn everyone_hears_of_their_own_checkout_once() {
        let t = test_context();
        let folder = |name: &str| {
            let folder = scratch_dir().join(format!("{name}-{}", uuid::Uuid::new_v4()));
            std::fs::create_dir_all(&folder).unwrap();
            folder.canonicalize().unwrap()
        };
        let (one, other) = (folder("one"), folder("other"));
        let hear = |folder: &Path, who: &str| {
            let (tell, heard) = channel();
            let hearing = hear(&t.ctx.state, folder, who.into(), move |change| {
                let _ = tell.send(change.clone());
            });
            (hearing, heard)
        };
        let (first, heard) = hear(&one, "a");
        // The same again hears nothing of its own.
        let (again, heard_again) = hear(&one, "a");
        let (_b, heard_b) = hear(&one, "b");
        let (_c, heard_c) = hear(&other, "a");
        for heard in [&heard, &heard_b, &heard_c] {
            wait_for(heard, |change| *change == Change::Files(None));
        }
        std::fs::write(one.join("x"), "x").unwrap();
        wait_for(&heard, is_in(""));
        wait_for(&heard_b, is_in(""));
        assert!(heard_c.try_recv().is_err() && heard_again.try_recv().is_err());

        // It goes on for as long as one of them is there.
        drop(first);
        std::fs::create_dir(one.join("sub")).unwrap();
        wait_for(&heard, is_in(""));
        drop(again);
        shown(&t.ctx.state, &one).unwrap().tell(&Change::Git);
        wait_for(&heard_b, |change| *change == Change::Git);
        assert!(heard.try_iter().all(|change| change != Change::Git));
        drop(_b);
        assert!(shown(&t.ctx.state, &one).is_none());
        assert!(shown(&t.ctx.state, &other).is_some());

        // With other patterns it's watched anew.
        begin_anew(&t.ctx.state);
        wait_for(&heard_c, |change| *change == Change::Files(None));
    }
}
