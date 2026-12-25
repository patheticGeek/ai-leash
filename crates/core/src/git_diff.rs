//! The Diff tab's data: what changed in a checkout, per file, against a
//! chosen base (`DiffSource`). One refresh is a handful of `git diff`
//! processes for the whole checkout — never one per file — run off the main
//! thread, refreshed by the same triggers as the Files tab's git status.
//!
//! Each diff runs twice over the same arguments: `--numstat -z` gives the
//! file list with exact paths and +/- counts (renames as separate NUL
//! fields, binaries as `-`), and the plain patch gives the hunks. Both list
//! files in the same order, so they are zipped together; paths come only
//! from the numstat side, as patch headers quote odd paths and are ambiguous
//! with spaces. `--relative` keeps a checkout that is a subfolder of a repo
//! to its own files, with paths relative to it.
//!
//! Untracked files aren't in any `git diff`, so they are read directly and
//! shown as all-added. A later source ("the last turn's edits") slots into
//! `DiffSource` as one more variant.

use crate::platform::NoWindow;
use serde::{Deserialize, Serialize};
use std::io::Read;
use std::path::Path;
use std::process::Command;

use crate::git_status::FileChange;

/// What to diff. Staged and unstaged work are one source, each file
/// marked with its `Staging`. Tagged so later sources can carry their own arguments.
#[derive(Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum DiffSource {
    /// Working tree and index vs `HEAD`, plus untracked files.
    Uncommitted,
    /// Working tree vs the merge base with the default branch, plus
    /// untracked files: everything this branch would bring.
    Branch,
}

/// For `Uncommitted`: whether a file's change is in the index.
#[derive(Serialize, Debug, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Staging {
    Staged,
    Unstaged,
    Partly,
}

#[derive(Serialize, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DiffHunk {
    /// The `@@ -a,b +c,d @@ context` line.
    pub header: String,
    /// The hunk's lines, each with its ` `/`+`/`-` prefix.
    pub text: String,
}

#[derive(Serialize, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DiffFile {
    /// Absolute.
    pub path: String,
    pub orig_path: Option<String>,
    pub change: FileChange,
    pub additions: u32,
    pub deletions: u32,
    pub is_binary: bool,
    /// Too big to show; counts are still right (except for an untracked
    /// file past the read limit).
    pub is_too_large: bool,
    pub staging: Option<Staging>,
    pub hunks: Vec<DiffHunk>,
}

#[derive(Serialize, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct GitDiff {
    pub files: Vec<DiffFile>,
    /// `Branch`: the ref the merge base was taken with (`origin/master`).
    pub base: Option<String>,
}

/// A file with more patch lines than this shows as too large.
pub(crate) const MAX_FILE_LINES: usize = 3000;
/// Untracked files bigger than this aren't read.
const MAX_UNTRACKED_BYTES: u64 = 512 * 1024;
/// Untracked files past this many are listed without content.
const MAX_UNTRACKED_READ: usize = 300;

/// `None` when the checkout isn't in a git repo.
pub async fn git_diff(
    checkout_path: String,
    source: DiffSource,
) -> Result<Option<GitDiff>, String> {
    tokio::task::spawn_blocking(move || read_diff(Path::new(&checkout_path), source, &[]))
        .await
        .map_err(|e| e.to_string())?
}

/// One file of `git_diff`, without reading the rest: `path` is relative to
/// the checkout, as is `orig_path`, which a renamed file needs (or it shows
/// as a new one). `None` when it has no change (any more).
pub async fn git_diff_file(
    checkout_path: String,
    source: DiffSource,
    path: String,
    orig_path: Option<String>,
) -> Result<Option<DiffFile>, String> {
    tokio::task::spawn_blocking(move || {
        let root = Path::new(&checkout_path);
        let mut only = vec![path.as_str()];
        only.extend(orig_path.as_deref());
        let diff = read_diff(root, source, &only)?;
        Ok(diff.and_then(|d| d.files.into_iter().find(|f| rel_of(root, &f.path) == path)))
    })
    .await
    .map_err(|e| e.to_string())?
}

/// `only`: just these files, by path relative to `root`; all of them when
/// empty.
fn read_diff(root: &Path, source: DiffSource, only: &[&str]) -> Result<Option<GitDiff>, String> {
    if git(root, &["rev-parse", "--git-dir"]).is_err() {
        return Ok(None);
    }
    let mut base = None;
    let mut files = match source {
        DiffSource::Uncommitted => {
            let head = head_or_empty_tree(root)?;
            let mut files = diff_files(root, &[&head], only)?;
            let staged = name_set(root, &["--cached"], only)?;
            let unstaged = name_set(root, &[], only)?;
            for f in &mut files {
                let rel = rel_of(root, &f.path);
                f.staging = Some(match (staged.contains(&rel), unstaged.contains(&rel)) {
                    (true, true) => Staging::Partly,
                    (true, false) => Staging::Staged,
                    _ => Staging::Unstaged,
                });
            }
            files.extend(untracked_files(root, only)?);
            files
        }
        DiffSource::Branch => {
            let (base_ref, merge_base) = branch_base(root)?;
            base = Some(base_ref);
            let mut files = diff_files(root, &[&merge_base], only)?;
            files.extend(untracked_files(root, only)?);
            files
        }
    };
    files.sort_by(|a, b| a.path.cmp(&b.path));
    Ok(Some(GitDiff { files, base }))
}

fn git(root: &Path, args: &[&str]) -> Result<Vec<u8>, String> {
    let output = Command::new("git")
        .no_window()
        .arg("-C")
        .arg(root)
        .args(["-c", "core.quotePath=false", "--no-optional-locks"])
        .args(args)
        .output()
        .map_err(|e| format!("failed to run git: {e}"))?;
    if !output.status.success() {
        return Err(String::from_utf8_lossy(&output.stderr).trim().to_string());
    }
    Ok(output.stdout)
}

fn git_line(root: &Path, args: &[&str]) -> Result<String, String> {
    git(root, args).map(|out| String::from_utf8_lossy(&out).trim().to_string())
}

/// `HEAD`, or the empty tree in a repo with no commits yet (so every file
/// shows as added).
fn head_or_empty_tree(root: &Path) -> Result<String, String> {
    if git(root, &["rev-parse", "--verify", "--quiet", "HEAD"]).is_ok() {
        return Ok("HEAD".into());
    }
    git_line(root, &["hash-object", "-t", "tree", "/dev/null"])
}

const DIFF_FLAGS: [&str; 5] = ["diff", "--no-color", "--no-ext-diff", "-M", "--relative"];

/// `args`, then `only` as the paths to stay with.
fn with_paths<'a>(args: &[&[&'a str]], only: &[&'a str]) -> Vec<&'a str> {
    // Paths as they are: one with a `*` or a leading `:` is no pattern.
    let mut all = vec!["--literal-pathspecs"];
    all.extend(args.concat());
    all.push("--");
    all.extend(only);
    all
}

fn diff_files(root: &Path, args: &[&str], only: &[&str]) -> Result<Vec<DiffFile>, String> {
    let numstat = git(
        root,
        &with_paths(&[&DIFF_FLAGS, &["--numstat", "-z"], args], only),
    )?;
    let patch = git(root, &with_paths(&[&DIFF_FLAGS, args], only))?;
    Ok(combine(
        parse_numstat(&numstat),
        split_patch(&String::from_utf8_lossy(&patch)),
        root,
    ))
}

/// Checkout-relative paths `git diff --name-only` lists for `args`.
fn name_set(
    root: &Path,
    args: &[&str],
    only: &[&str],
) -> Result<std::collections::HashSet<String>, String> {
    let out = git(
        root,
        &with_paths(&[&DIFF_FLAGS, &["--name-only", "-z"], args], only),
    )?;
    Ok(out
        .split(|&b| b == 0)
        .filter(|p| !p.is_empty())
        .map(|p| String::from_utf8_lossy(p).into_owned())
        .collect())
}

/// `abs` relative to `root`, as git writes it.
pub fn rel_of(root: &Path, abs: &str) -> String {
    Path::new(abs)
        .strip_prefix(root)
        .map(|p| p.to_string_lossy().replace('\\', "/"))
        .unwrap_or_else(|_| abs.to_string())
}

/// The ref to compare a branch against and its merge base with `HEAD`. The
/// default branch is `origin/HEAD`'s target, else `main` or `master`. Both
/// the remote-tracking and the local copy are tried, and the newer merge
/// base wins: a task branch rebased onto a freshly fetched `origin/master`
/// would otherwise show everything a stale local `master` lacks, and a
/// local-only `master` that is ahead of the remote everything it added.
fn branch_base(root: &Path) -> Result<(String, String), String> {
    let default = git_line(
        root,
        &["symbolic-ref", "--quiet", "refs/remotes/origin/HEAD"],
    )
    .ok()
    .and_then(|r| r.rsplit('/').next().map(String::from));
    let names: Vec<String> = match default {
        Some(name) => vec![name],
        None => vec!["main".into(), "master".into()],
    };
    let mut best: Option<(String, String)> = None;
    for name in names {
        for candidate in [format!("origin/{name}"), name.clone()] {
            let Ok(mb) = git_line(root, &["merge-base", "HEAD", &candidate]) else {
                continue;
            };
            let newer = match &best {
                None => true,
                Some((_, current)) => {
                    current != &mb
                        && git(root, &["merge-base", "--is-ancestor", current, &mb]).is_ok()
                }
            };
            if newer {
                best = Some((candidate, mb));
            }
        }
        if best.is_some() {
            break;
        }
    }
    best.ok_or_else(|| "No main or master branch to compare with".to_string())
}

#[derive(Debug, PartialEq, Eq)]
struct NumstatEntry {
    path: String,
    orig_path: Option<String>,
    additions: u32,
    deletions: u32,
    is_binary: bool,
}

/// `git diff --numstat -z`: `add\tdel\tpath\0`, or for a rename
/// `add\tdel\t\0old\0new\0`; a binary file's counts are `-`.
fn parse_numstat(out: &[u8]) -> Vec<NumstatEntry> {
    let mut entries = vec![];
    let mut fields = out.split(|&b| b == 0);
    while let Some(field) = fields.next() {
        if field.is_empty() {
            continue;
        }
        let field = String::from_utf8_lossy(field);
        let mut parts = field.splitn(3, '\t');
        let (Some(add), Some(del), Some(path)) = (parts.next(), parts.next(), parts.next()) else {
            continue;
        };
        let (path, orig_path) = if path.is_empty() {
            let orig = fields
                .next()
                .map(|f| String::from_utf8_lossy(f).into_owned());
            let new = fields
                .next()
                .map(|f| String::from_utf8_lossy(f).into_owned());
            match (orig, new) {
                (Some(orig), Some(new)) => (new, Some(orig)),
                _ => continue,
            }
        } else {
            (path.to_string(), None)
        };
        entries.push(NumstatEntry {
            path,
            orig_path,
            additions: add.parse().unwrap_or(0),
            deletions: del.parse().unwrap_or(0),
            is_binary: add == "-" && del == "-",
        });
    }
    entries
}

#[derive(Debug, Default, PartialEq, Eq)]
struct PatchBlock {
    change: Option<FileChange>,
    hunks: Vec<DiffHunk>,
    lines: usize,
}

/// Splits a patch into one block per file (`diff --git` lines), each with
/// its kind of change (from the extended header) and its hunks.
fn split_patch(patch: &str) -> Vec<PatchBlock> {
    let mut blocks: Vec<PatchBlock> = vec![];
    let mut in_header = false;
    for line in patch.lines() {
        if line.starts_with("diff --git ") {
            blocks.push(PatchBlock::default());
            in_header = true;
            continue;
        }
        let Some(block) = blocks.last_mut() else {
            continue;
        };
        if line.starts_with("@@") {
            in_header = false;
            block.hunks.push(DiffHunk {
                header: line.to_string(),
                text: String::new(),
            });
            continue;
        }
        if in_header {
            if line.starts_with("new file mode") {
                block.change = Some(FileChange::Added);
            } else if line.starts_with("deleted file mode") {
                block.change = Some(FileChange::Deleted);
            } else if line.starts_with("rename from") || line.starts_with("copy from") {
                block.change = Some(FileChange::Renamed);
            }
            continue;
        }
        if let Some(hunk) = block.hunks.last_mut() {
            if !hunk.text.is_empty() {
                hunk.text.push('\n');
            }
            hunk.text.push_str(line);
            block.lines += 1;
        }
    }
    blocks
}

fn combine(entries: Vec<NumstatEntry>, blocks: Vec<PatchBlock>, root: &Path) -> Vec<DiffFile> {
    let mut blocks = blocks.into_iter();
    entries
        .into_iter()
        .map(|entry| {
            let block = blocks.next().unwrap_or_default();
            let is_too_large = block.lines > MAX_FILE_LINES;
            let change = block.change.unwrap_or(if entry.orig_path.is_some() {
                FileChange::Renamed
            } else {
                FileChange::Modified
            });
            DiffFile {
                path: root.join(&entry.path).display().to_string(),
                orig_path: entry.orig_path.map(|p| root.join(p).display().to_string()),
                change,
                additions: entry.additions,
                deletions: entry.deletions,
                is_binary: entry.is_binary,
                is_too_large,
                staging: None,
                hunks: if is_too_large || entry.is_binary {
                    vec![]
                } else {
                    block.hunks
                },
            }
        })
        .collect()
}

/// Untracked (not ignored) files under the checkout, each as all-added.
fn untracked_files(root: &Path, only: &[&str]) -> Result<Vec<DiffFile>, String> {
    let args = ["ls-files", "--others", "--exclude-standard", "-z"];
    let out = git(root, &with_paths(&[&args], only))?;
    Ok(out
        .split(|&b| b == 0)
        .filter(|p| !p.is_empty())
        .enumerate()
        .map(|(i, rel)| {
            let rel = String::from_utf8_lossy(rel);
            let path = root.join(rel.as_ref());
            let mut file = DiffFile {
                path: path.display().to_string(),
                orig_path: None,
                change: FileChange::Untracked,
                additions: 0,
                deletions: 0,
                is_binary: false,
                is_too_large: false,
                staging: Some(Staging::Unstaged),
                hunks: vec![],
            };
            if i >= MAX_UNTRACKED_READ {
                file.is_too_large = true;
                return file;
            }
            match read_capped(&path) {
                Some(Content::Text(text)) => {
                    let (hunk, lines) = added_hunk(&text);
                    file.additions = lines as u32;
                    if lines > MAX_FILE_LINES {
                        file.is_too_large = true;
                    } else if let Some(hunk) = hunk {
                        file.hunks.push(hunk);
                    }
                }
                Some(Content::Binary) => file.is_binary = true,
                None => file.is_too_large = true,
            }
            file
        })
        .collect())
}

enum Content {
    Text(String),
    Binary,
}

/// The file's text, `Binary` if it has a NUL in its first 8 KB (git's own
/// test), `None` if it's too big or unreadable.
fn read_capped(path: &Path) -> Option<Content> {
    let file = std::fs::File::open(path).ok()?;
    if file.metadata().ok()?.len() > MAX_UNTRACKED_BYTES {
        return None;
    }
    let mut bytes = vec![];
    file.take(MAX_UNTRACKED_BYTES)
        .read_to_end(&mut bytes)
        .ok()?;
    if bytes.iter().take(8000).any(|&b| b == 0) {
        return Some(Content::Binary);
    }
    Some(Content::Text(String::from_utf8_lossy(&bytes).into_owned()))
}

/// A new file's whole content as one all-added hunk, and its line count.
fn added_hunk(text: &str) -> (Option<DiffHunk>, usize) {
    let lines: Vec<&str> = text.lines().collect();
    if lines.is_empty() {
        return (None, 0);
    }
    let body: Vec<String> = lines.iter().map(|l| format!("+{l}")).collect();
    (
        Some(DiffHunk {
            header: format!("@@ -0,0 +1,{} @@", lines.len()),
            text: body.join("\n"),
        }),
        lines.len(),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    #[test]
    fn parses_numstat_with_renames_binaries_and_odd_paths() {
        let out = "3\t1\tsrc/a b.rs\0-\t-\timg/logo.png\0\
2\t0\t\0old name.rs\0new ünï.rs\0"
            .as_bytes();
        assert_eq!(
            parse_numstat(out),
            [
                NumstatEntry {
                    path: "src/a b.rs".into(),
                    orig_path: None,
                    additions: 3,
                    deletions: 1,
                    is_binary: false,
                },
                NumstatEntry {
                    path: "img/logo.png".into(),
                    orig_path: None,
                    additions: 0,
                    deletions: 0,
                    is_binary: true,
                },
                NumstatEntry {
                    path: "new ünï.rs".into(),
                    orig_path: Some("old name.rs".into()),
                    additions: 2,
                    deletions: 0,
                    is_binary: false,
                },
            ]
        );
    }

    #[test]
    fn splits_a_patch_into_files_and_hunks() {
        let patch = "diff --git a/a.rs b/a.rs
index 1..2 100644
--- a/a.rs
+++ b/a.rs
@@ -1,2 +1,2 @@ fn main
 keep
-old
+new
@@ -10 +10 @@
-x
+y
diff --git a/new.rs b/new.rs
new file mode 100644
--- /dev/null
+++ b/new.rs
@@ -0,0 +1 @@
+hello
diff --git a/gone.rs b/gone.rs
deleted file mode 100644
--- a/gone.rs
+++ /dev/null
@@ -1 +0,0 @@
-bye
diff --git a/img.png b/img.png
Binary files a/img.png and b/img.png differ
";
        let blocks = split_patch(patch);
        assert_eq!(blocks.len(), 4);
        assert_eq!(blocks[0].change, None);
        assert_eq!(
            blocks[0].hunks,
            [
                DiffHunk {
                    header: "@@ -1,2 +1,2 @@ fn main".into(),
                    text: " keep\n-old\n+new".into(),
                },
                DiffHunk {
                    header: "@@ -10 +10 @@".into(),
                    text: "-x\n+y".into(),
                },
            ]
        );
        assert_eq!(blocks[1].change, Some(FileChange::Added));
        assert_eq!(blocks[2].change, Some(FileChange::Deleted));
        assert!(blocks[3].hunks.is_empty());
    }

    #[test]
    fn a_long_file_diff_is_too_large() {
        let mut patch =
            String::from("diff --git a/big b/big\n--- a/big\n+++ b/big\n@@ -0,0 +1 @@\n");
        for i in 0..=MAX_FILE_LINES {
            patch.push_str(&format!("+{i}\n"));
        }
        let entries = vec![NumstatEntry {
            path: "big".into(),
            orig_path: None,
            additions: MAX_FILE_LINES as u32 + 1,
            deletions: 0,
            is_binary: false,
        }];
        let files = combine(entries, split_patch(&patch), Path::new("/r"));
        assert!(files[0].is_too_large);
        assert!(files[0].hunks.is_empty());
        assert_eq!(files[0].path, "/r/big");
    }

    fn temp_repo() -> PathBuf {
        let root = crate::test_support::scratch_dir()
            .join(format!("ai-leash-diff-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&root).unwrap();
        for args in [
            &["init", "-q", "-b", "main"][..],
            &["config", "user.email", "t@t"],
            &["config", "user.name", "t"],
            &["config", "commit.gpgsign", "false"],
        ] {
            git(&root, args).unwrap();
        }
        root
    }

    fn commit_all(root: &Path, message: &str) {
        git(root, &["add", "-A"]).unwrap();
        git(root, &["commit", "-q", "-m", message]).unwrap();
    }

    fn names(diff: &GitDiff, root: &Path) -> Vec<(String, FileChange, Option<Staging>)> {
        diff.files
            .iter()
            .map(|f| (rel_of(root, &f.path), f.change, f.staging))
            .collect()
    }

    #[test]
    fn uncommitted_and_branch_diffs_of_a_real_repo() {
        let root = temp_repo();
        std::fs::write(root.join("a.txt"), "one\ntwo\n").unwrap();
        std::fs::write(root.join("b.txt"), "b\n").unwrap();
        commit_all(&root, "init");
        git(&root, &["checkout", "-q", "-b", "task"]).unwrap();
        std::fs::write(root.join("c.txt"), "c\n").unwrap();
        commit_all(&root, "add c");

        // a: staged and then changed again; b: staged only; d: untracked.
        std::fs::write(root.join("a.txt"), "one\nTWO\n").unwrap();
        git(&root, &["add", "a.txt"]).unwrap();
        std::fs::write(root.join("a.txt"), "ONE\nTWO\n").unwrap();
        std::fs::write(root.join("b.txt"), "B\n").unwrap();
        git(&root, &["add", "b.txt"]).unwrap();
        std::fs::write(root.join("d file.txt"), "new\nlines\n").unwrap();

        let uncommitted = read_diff(&root, DiffSource::Uncommitted, &[])
            .unwrap()
            .unwrap();
        assert_eq!(
            names(&uncommitted, &root),
            [
                ("a.txt".into(), FileChange::Modified, Some(Staging::Partly)),
                ("b.txt".into(), FileChange::Modified, Some(Staging::Staged)),
                (
                    "d file.txt".into(),
                    FileChange::Untracked,
                    Some(Staging::Unstaged)
                ),
            ]
        );
        let a = &uncommitted.files[0];
        assert_eq!((a.additions, a.deletions), (2, 2));
        assert_eq!(uncommitted.files[2].additions, 2);
        assert_eq!(uncommitted.files[2].hunks[0].text, "+new\n+lines");

        let branch = read_diff(&root, DiffSource::Branch, &[]).unwrap().unwrap();
        assert_eq!(branch.base.as_deref(), Some("main"));
        let branch_names: Vec<String> = names(&branch, &root).into_iter().map(|n| n.0).collect();
        assert_eq!(branch_names, ["a.txt", "b.txt", "c.txt", "d file.txt"]);
        assert_eq!(branch.files[2].change, FileChange::Added);

        let plain = crate::test_support::scratch_dir()
            .join(format!("ai-leash-plain-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&plain).unwrap();
        assert!(read_diff(&plain, DiffSource::Uncommitted, &[])
            .unwrap()
            .is_none());
        let _ = std::fs::remove_dir_all(&root);
        let _ = std::fs::remove_dir_all(&plain);
    }

    #[tokio::test]
    async fn one_file_reads_as_it_does_among_the_rest() {
        let root = temp_repo();
        for (name, text) in [("old.txt", "same\ncontent\nhere\n"), ("a[1].txt", "one\n")] {
            std::fs::write(root.join(name), text).unwrap();
        }
        commit_all(&root, "init");
        git(&root, &["mv", "old.txt", "new.txt"]).unwrap();
        std::fs::write(root.join("a[1].txt"), "two\n").unwrap();
        std::fs::write(root.join("a1.txt"), "another\n").unwrap();

        let all = read_diff(&root, DiffSource::Uncommitted, &[]);
        for file in all.unwrap().unwrap().files {
            let one = git_diff_file(
                root.display().to_string(),
                DiffSource::Uncommitted,
                rel_of(&root, &file.path),
                file.orig_path.as_deref().map(|p| rel_of(&root, p)),
            );
            assert_eq!(one.await.unwrap(), Some(file));
        }
        let gone = git_diff_file(
            root.display().to_string(),
            DiffSource::Uncommitted,
            "gone.txt".into(),
            None,
        );
        assert_eq!(gone.await.unwrap(), None);
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn a_repo_with_no_commits_shows_everything_as_added() {
        let root = temp_repo();
        std::fs::write(root.join("x.txt"), "x\n").unwrap();
        git(&root, &["add", "x.txt"]).unwrap();
        let diff = read_diff(&root, DiffSource::Uncommitted, &[])
            .unwrap()
            .unwrap();
        assert_eq!(
            names(&diff, &root),
            [("x.txt".into(), FileChange::Added, Some(Staging::Staged))]
        );
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn renames_keep_their_original_path() {
        let root = temp_repo();
        std::fs::write(root.join("old.txt"), "same\ncontent\nhere\n").unwrap();
        commit_all(&root, "init");
        git(&root, &["mv", "old.txt", "new.txt"]).unwrap();
        let diff = read_diff(&root, DiffSource::Uncommitted, &[])
            .unwrap()
            .unwrap();
        assert_eq!(diff.files.len(), 1);
        assert_eq!(diff.files[0].change, FileChange::Renamed);
        assert_eq!(
            diff.files[0].orig_path.as_deref().map(|p| rel_of(&root, p)),
            Some("old.txt".into())
        );
        let _ = std::fs::remove_dir_all(&root);
    }
}
