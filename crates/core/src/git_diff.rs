//! What changed in a checkout, per file, against a chosen base
//! (`ReviewSource`): what `review.rs` answers with. One read is a handful of
//! `git diff` processes for the whole checkout, never one per file.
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
//! shown as all-added.

use crate::host::Answer;
use crate::platform::NoWindow;
use ai_leash_protocol::envelope::HostError;
use ai_leash_protocol::files::FileChange;
use ai_leash_protocol::review::{FileStaging, ReviewFile, ReviewSource};
use std::collections::HashSet;
use std::hash::{DefaultHasher, Hash, Hasher};
use std::io::Read;
use std::path::Path;
use std::process::Command;

#[derive(Clone, Debug, PartialEq, Eq, Hash)]
pub(crate) struct DiffHunk {
    /// The `@@ -a,b +c,d @@ context` line.
    pub header: String,
    /// The hunk's lines, each with its ` `/`+`/`-` prefix.
    pub text: String,
}

/// A file with its lines: none when it's binary or too large.
#[derive(Clone, Debug, PartialEq)]
pub(crate) struct FileDiff {
    /// The counts of one that's too large are still right (except for an
    /// untracked file past the read limit).
    pub file: ReviewFile,
    pub hunks: Vec<DiffHunk>,
}

#[derive(Debug, PartialEq)]
pub(crate) struct GitDiff {
    /// By path.
    pub files: Vec<FileDiff>,
    /// Of a branch: the ref the merge base was taken with (`origin/master`).
    pub base: Option<String>,
}

/// A file with more patch lines than this shows as too large.
pub(crate) const MAX_FILE_LINES: usize = 3000;
/// Untracked files bigger than this aren't read.
const MAX_UNTRACKED_BYTES: u64 = 512 * 1024;
/// Untracked files past this many are listed without content.
const MAX_UNTRACKED_READ: usize = 300;

/// `None` when the checkout isn't in a git repo.
pub(crate) fn read(root: &Path, source: ReviewSource) -> Answer<Option<GitDiff>> {
    read_only(root, source, &[])
}

/// One file of `read`'s, without reading the rest. A renamed one needs
/// `orig_path`, or it shows as a new one. `None` when nothing in it changed (any
/// more).
pub(crate) fn read_file(
    root: &Path,
    source: ReviewSource,
    path: &str,
    orig_path: Option<&str>,
) -> Answer<Option<FileDiff>> {
    let mut only = vec![path];
    only.extend(orig_path);
    let diff = read_only(root, source, &only)?;
    let mut files = diff.into_iter().flat_map(|diff| diff.files);
    Ok(files.find(|diff| diff.file.path == path))
}

/// `only`: just these files; all of them when empty.
fn read_only(root: &Path, source: ReviewSource, only: &[&str]) -> Answer<Option<GitDiff>> {
    if git(root, &["rev-parse", "--git-dir"]).is_err() {
        return Ok(None);
    }
    let mut base = None;
    let mut files = match source {
        ReviewSource::Uncommitted => {
            let head = head_or_empty_tree(root)?;
            let mut files = diff_files(root, &[&head], only)?;
            let staged = name_set(root, &["--cached"], only)?;
            let unstaged = name_set(root, &[], only)?;
            for FileDiff { file, .. } in &mut files {
                let is_in = |set: &HashSet<String>| set.contains(&file.path);
                file.staging = Some(match (is_in(&staged), is_in(&unstaged)) {
                    (true, true) => FileStaging::Partly,
                    (true, false) => FileStaging::Staged,
                    _ => FileStaging::Unstaged,
                });
            }
            files
        }
        ReviewSource::Branch => {
            let (base_ref, merge_base) = branch_base(root)?;
            base = Some(base_ref);
            diff_files(root, &[&merge_base], only)?
        }
        ReviewSource::Unknown => {
            let unknown = "AI Leash on the computer can't compare with that. Update it there.";
            return Err(HostError::invalid_params(unknown));
        }
    };
    let mut untracked = untracked_files(root, only)?;
    if source != ReviewSource::Uncommitted {
        for FileDiff { file, .. } in &mut untracked {
            file.staging = None;
        }
    }
    files.extend(untracked);
    for diff in &mut files {
        diff.file.version = version(diff);
    }
    files.sort_by(|a, b| a.file.path.cmp(&b.file.path));
    Ok(Some(GitDiff { files, base }))
}

/// Of one without lines, all there is to tell by are the counts.
fn version(FileDiff { file, hunks }: &FileDiff) -> String {
    let mut version = DefaultHasher::new();
    (hunks, file.additions, file.deletions, file.is_binary).hash(&mut version);
    format!("{:016x}", version.finish())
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

fn diff_files(root: &Path, args: &[&str], only: &[&str]) -> Result<Vec<FileDiff>, String> {
    let numstat = with_paths(&[&DIFF_FLAGS, &["--numstat", "-z"], args], only);
    let numstat = git(root, &numstat)?;
    let patch = git(root, &with_paths(&[&DIFF_FLAGS, args], only))?;
    Ok(combine(
        parse_numstat(&numstat),
        split_patch(&String::from_utf8_lossy(&patch)),
    ))
}

/// Checkout-relative paths `git diff --name-only` lists for `args`.
fn name_set(root: &Path, args: &[&str], only: &[&str]) -> Result<HashSet<String>, String> {
    let names = with_paths(&[&DIFF_FLAGS, &["--name-only", "-z"], args], only);
    let out = git(root, &names)?;
    Ok(out
        .split(|&b| b == 0)
        .filter(|p| !p.is_empty())
        .map(|p| String::from_utf8_lossy(p).into_owned())
        .collect())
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

fn combine(entries: Vec<NumstatEntry>, blocks: Vec<PatchBlock>) -> Vec<FileDiff> {
    let mut blocks = blocks.into_iter();
    let files = entries.into_iter().map(|entry| {
        let block = blocks.next().unwrap_or_default();
        let is_too_large = block.lines > MAX_FILE_LINES;
        let change = block.change.unwrap_or(match entry.orig_path {
            Some(_) => FileChange::Renamed,
            None => FileChange::Modified,
        });
        let has_lines = !is_too_large && !entry.is_binary;
        FileDiff {
            file: ReviewFile {
                path: entry.path,
                orig_path: entry.orig_path,
                change,
                additions: entry.additions,
                deletions: entry.deletions,
                is_binary: entry.is_binary,
                is_too_large,
                staging: None,
                version: String::new(),
            },
            hunks: if has_lines { block.hunks } else { vec![] },
        }
    });
    files.collect()
}

/// Untracked (not ignored) files under the checkout, each as all-added.
fn untracked_files(root: &Path, only: &[&str]) -> Result<Vec<FileDiff>, String> {
    let args = ["ls-files", "--others", "--exclude-standard", "-z"];
    let out = git(root, &with_paths(&[&args], only))?;
    let paths = out.split(|&b| b == 0).filter(|p| !p.is_empty());
    let files = paths.enumerate().map(|(i, path)| {
        let path = String::from_utf8_lossy(path).into_owned();
        let content = match i < MAX_UNTRACKED_READ {
            true => read_capped(&root.join(&path)),
            false => None,
        };
        let mut file = ReviewFile {
            path,
            orig_path: None,
            change: FileChange::Untracked,
            additions: 0,
            deletions: 0,
            is_binary: false,
            is_too_large: false,
            staging: Some(FileStaging::Unstaged),
            version: String::new(),
        };
        let mut hunks = vec![];
        match content {
            Some(Content::Text(text)) => {
                let (hunk, lines) = added_hunk(&text);
                file.additions = lines as u32;
                file.is_too_large = lines > MAX_FILE_LINES;
                hunks.extend(hunk.filter(|_| !file.is_too_large));
            }
            Some(Content::Binary) => file.is_binary = true,
            None => file.is_too_large = true,
        }
        FileDiff { file, hunks }
    });
    Ok(files.collect())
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
    use crate::test_support::{git as run, scratch_dir, temp_repo};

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
        let files = combine(entries, split_patch(&patch));
        assert!(files[0].file.is_too_large);
        assert!(files[0].hunks.is_empty());
        assert_eq!(files[0].file.path, "big");
    }

    fn commit_all(root: &Path, message: &str) {
        run(root, &["add", "-A"]);
        run(root, &["commit", "-q", "-m", message]);
    }

    fn uncommitted(root: &Path) -> Vec<FileDiff> {
        read(root, ReviewSource::Uncommitted)
            .unwrap()
            .unwrap()
            .files
    }

    fn names(files: &[FileDiff]) -> Vec<(&str, FileChange, Option<FileStaging>)> {
        let files = files.iter().map(|diff| &diff.file);
        files.map(|f| (&*f.path, f.change, f.staging)).collect()
    }

    #[test]
    fn uncommitted_and_branch_diffs_of_a_real_repo() {
        let root = temp_repo();
        std::fs::write(root.join("a.txt"), "one\ntwo\n").unwrap();
        std::fs::write(root.join("b.txt"), "b\n").unwrap();
        commit_all(&root, "init");
        run(&root, &["checkout", "-q", "-b", "task"]);
        std::fs::write(root.join("c.txt"), "c\n").unwrap();
        commit_all(&root, "add c");

        // a: staged and then changed again; b: staged only; d: untracked.
        std::fs::write(root.join("a.txt"), "one\nTWO\n").unwrap();
        run(&root, &["add", "a.txt"]);
        std::fs::write(root.join("a.txt"), "ONE\nTWO\n").unwrap();
        std::fs::write(root.join("b.txt"), "B\n").unwrap();
        run(&root, &["add", "b.txt"]);
        std::fs::write(root.join("d file.txt"), "new\nlines\n").unwrap();

        let files = uncommitted(&root);
        use FileStaging::{Partly, Staged, Unstaged};
        assert_eq!(
            names(&files),
            [
                ("a.txt", FileChange::Modified, Some(Partly)),
                ("b.txt", FileChange::Modified, Some(Staged)),
                ("d file.txt", FileChange::Untracked, Some(Unstaged)),
            ]
        );
        let a = &files[0].file;
        assert_eq!((a.additions, a.deletions), (2, 2));
        assert_eq!(files[2].file.additions, 2);
        assert_eq!(files[2].hunks[0].text, "+new\n+lines");
        // It's another once its lines are, and only then.
        std::fs::write(root.join("a.txt"), "One\nTWO\n").unwrap();
        let after = uncommitted(&root);
        assert_ne!(after[0].file.version, a.version);
        assert_eq!(after[1], files[1]);

        let branch = read(&root, ReviewSource::Branch).unwrap().unwrap();
        assert_eq!(branch.base.as_deref(), Some("main"));
        assert_eq!(
            names(&branch.files),
            [
                ("a.txt", FileChange::Modified, None),
                ("b.txt", FileChange::Modified, None),
                ("c.txt", FileChange::Added, None),
                ("d file.txt", FileChange::Untracked, None),
            ]
        );
        assert!(read(&root, ReviewSource::Unknown).is_err());

        let plain = scratch_dir().join(uuid::Uuid::new_v4().to_string());
        std::fs::create_dir_all(&plain).unwrap();
        assert_eq!(read(&plain, ReviewSource::Uncommitted), Ok(None));
    }

    #[test]
    fn one_file_reads_as_it_does_among_the_rest() {
        let root = temp_repo();
        for (name, text) in [("old.txt", "same\ncontent\nhere\n"), ("a[1].txt", "one\n")] {
            std::fs::write(root.join(name), text).unwrap();
        }
        commit_all(&root, "init");
        run(&root, &["mv", "old.txt", "new.txt"]);
        std::fs::write(root.join("a[1].txt"), "two\n").unwrap();
        std::fs::write(root.join("a1.txt"), "another\n").unwrap();

        let source = ReviewSource::Uncommitted;
        for diff in uncommitted(&root) {
            let file = &diff.file;
            let one = read_file(&root, source, &file.path, file.orig_path.as_deref());
            assert_eq!(one, Ok(Some(diff)));
        }
        assert_eq!(read_file(&root, source, "gone.txt", None), Ok(None));
    }

    #[test]
    fn a_repo_with_no_commits_shows_everything_as_added() {
        let root = scratch_dir().join(uuid::Uuid::new_v4().to_string());
        std::fs::create_dir_all(&root).unwrap();
        run(&root, &["init", "-q", "-b", "main"]);
        std::fs::write(root.join("x.txt"), "x\n").unwrap();
        run(&root, &["add", "x.txt"]);
        assert_eq!(
            names(&uncommitted(&root)),
            [("x.txt", FileChange::Added, Some(FileStaging::Staged))]
        );
    }

    #[test]
    fn renames_keep_their_original_path() {
        let root = temp_repo();
        std::fs::write(root.join("old.txt"), "same\ncontent\nhere\n").unwrap();
        commit_all(&root, "init");
        run(&root, &["mv", "old.txt", "new.txt"]);
        let files = uncommitted(&root);
        assert_eq!(files.len(), 1);
        assert_eq!(files[0].file.change, FileChange::Renamed);
        assert_eq!(files[0].file.orig_path.as_deref(), Some("old.txt"));
    }
}
