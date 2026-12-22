//! Per-file git status for the Files tab: one `git status --porcelain=v2 -z
//! --ignored=matching` per refresh, run off the main thread, parsed into
//! absolute paths the tree can look its rows up in. Never per file — on a
//! big repo that would be thousands of processes.
//!
//! `--no-optional-locks` keeps `git status` from rewriting `.git/index` to
//! refresh its stat cache: that write would show up in the checkout's file
//! watcher (`commands::start_fs_watcher`), which refreshes the status again,
//! in a loop.
//!
//! Paths in porcelain output are relative to the repository's top level, not
//! to the folder git ran in. A thread's checkout may be a subfolder of a repo,
//! so git is first asked for that subfolder's prefix (`--show-prefix`); each
//! path under it is joined onto the checkout path exactly as the frontend
//! passed it (never git's resolved top level, which follows symlinks and
//! wouldn't match the tree's own paths), and paths outside it are dropped.

use crate::platform::NoWindow;
use serde::Serialize;
use std::path::Path;
use std::process::Command;

/// What changed about one file, most significant kind only (a file can be
/// staged as added and then modified again; it shows as added).
#[derive(Serialize, Debug, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum FileChange {
    Modified,
    Added,
    Untracked,
    Deleted,
    Renamed,
    Conflicted,
}

#[derive(Serialize, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct GitFileStatus {
    /// Absolute. A directory (an untracked folder git didn't descend into)
    /// has no trailing slash; `is_dir` says so instead.
    pub path: String,
    pub change: FileChange,
    /// Whether any of the change is in the index (staged).
    pub is_staged: bool,
    pub is_dir: bool,
    /// The path a rename came from, absolute.
    pub orig_path: Option<String>,
}

#[derive(Serialize, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct IgnoredPath {
    pub path: String,
    pub is_dir: bool,
}

#[derive(Serialize, Debug, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub struct GitStatus {
    pub files: Vec<GitFileStatus>,
    pub ignored: Vec<IgnoredPath>,
}

/// The checkout's git status, or `None` when it isn't inside a git repo (or
/// git isn't installed): the Files tab then just shows no markers.
#[tauri::command]
pub async fn git_status(checkout_path: String) -> Result<Option<GitStatus>, String> {
    tauri::async_runtime::spawn_blocking(move || read_status(Path::new(&checkout_path)))
        .await
        .map_err(|e| e.to_string())
}

fn read_status(root: &Path) -> Option<GitStatus> {
    let prefix = git(root, &["rev-parse", "--show-prefix"])?;
    let prefix = String::from_utf8_lossy(&prefix)
        .trim_end_matches(['\n', '\r'])
        .to_string();
    let out = git(
        root,
        &[
            "--no-optional-locks",
            "status",
            "--porcelain=v2",
            "-z",
            "--untracked-files=normal",
            "--ignored=matching",
        ],
    )?;
    Some(parse_porcelain_v2(&out, &prefix, root))
}

fn git(root: &Path, args: &[&str]) -> Option<Vec<u8>> {
    let output = Command::new("git")
        .no_window()
        .arg("-C")
        .arg(root)
        .args(args)
        .output()
        .ok()?;
    output.status.success().then_some(output.stdout)
}

/// Parses `git status --porcelain=v2 -z` output. Each record ends in NUL; a
/// rename/copy record (`2 …`) is followed by one more NUL-terminated field,
/// the original path. With `-z` paths are never quoted, so spaces, newlines
/// and non-ASCII come through verbatim. `prefix` is the checkout's path
/// within the repo (`""` at the top level, else ending in `/`); records
/// outside it are skipped and the rest joined onto `root`.
pub fn parse_porcelain_v2(out: &[u8], prefix: &str, root: &Path) -> GitStatus {
    let mut status = GitStatus::default();
    let mut fields = out.split(|&b| b == 0).filter(|f| !f.is_empty());
    let abs = |repo_rel: &str| -> Option<(String, bool)> {
        let rel = repo_rel.strip_prefix(prefix)?;
        let is_dir = rel.ends_with('/');
        let rel = rel.trim_end_matches('/');
        if rel.is_empty() {
            return None;
        }
        Some((root.join(rel).display().to_string(), is_dir))
    };
    while let Some(record) = fields.next() {
        let record = String::from_utf8_lossy(record);
        let mut parts = record.splitn(2, ' ');
        let kind = parts.next().unwrap_or("");
        let rest = parts.next().unwrap_or("");
        match kind {
            // 1 XY sub mH mI mW hH hI path
            "1" => {
                let Some((xy, path)) = split_record(rest, 6) else {
                    continue;
                };
                let Some((path, is_dir)) = abs(path) else {
                    continue;
                };
                status.files.push(GitFileStatus {
                    path,
                    change: ordinary_change(xy),
                    is_staged: is_staged(xy),
                    is_dir,
                    orig_path: None,
                });
            }
            // 2 XY sub mH mI mW hH hI Xscore path NUL origPath
            "2" => {
                let orig = fields
                    .next()
                    .and_then(|o| abs(&String::from_utf8_lossy(o)))
                    .map(|(p, _)| p);
                let Some((xy, path)) = split_record(rest, 7) else {
                    continue;
                };
                let Some((path, is_dir)) = abs(path) else {
                    continue;
                };
                status.files.push(GitFileStatus {
                    path,
                    change: FileChange::Renamed,
                    is_staged: is_staged(xy),
                    is_dir,
                    orig_path: orig,
                });
            }
            // u XY sub m1 m2 m3 mW h1 h2 h3 path
            "u" => {
                let Some((_, path)) = split_record(rest, 8) else {
                    continue;
                };
                let Some((path, is_dir)) = abs(path) else {
                    continue;
                };
                status.files.push(GitFileStatus {
                    path,
                    change: FileChange::Conflicted,
                    is_staged: false,
                    is_dir,
                    orig_path: None,
                });
            }
            "?" => {
                let Some((path, is_dir)) = abs(rest) else {
                    continue;
                };
                status.files.push(GitFileStatus {
                    path,
                    change: FileChange::Untracked,
                    is_staged: false,
                    is_dir,
                    orig_path: None,
                });
            }
            "!" => {
                let Some((path, is_dir)) = abs(rest) else {
                    continue;
                };
                status.ignored.push(IgnoredPath { path, is_dir });
            }
            // `#` headers (only with --branch) and anything newer git adds.
            _ => {}
        }
    }
    status
}

/// Splits `XY <n more space-separated fields> path` into `XY` and the path —
/// the path is the remainder after the fixed fields, spaces and all.
fn split_record(rest: &str, fixed_after_xy: usize) -> Option<(&str, &str)> {
    let mut parts = rest.splitn(fixed_after_xy + 2, ' ');
    let xy = parts.next()?;
    for _ in 0..fixed_after_xy {
        parts.next()?;
    }
    let path = parts.next()?;
    (xy.len() == 2 && !path.is_empty()).then_some((xy, path))
}

fn is_staged(xy: &str) -> bool {
    !xy.starts_with('.')
}

/// An ordinary (`1`) record's change from its `XY` (index, worktree) pair.
fn ordinary_change(xy: &str) -> FileChange {
    let mut chars = xy.chars();
    let x = chars.next().unwrap_or('.');
    let y = chars.next().unwrap_or('.');
    if x == 'A' {
        FileChange::Added
    } else if x == 'D' || y == 'D' {
        FileChange::Deleted
    } else if x == 'R' || x == 'C' {
        FileChange::Renamed
    } else {
        FileChange::Modified
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn parse(out: &[u8]) -> GitStatus {
        parse_porcelain_v2(out, "", Path::new("/repo"))
    }

    fn file(path: &str, change: FileChange, is_staged: bool) -> GitFileStatus {
        GitFileStatus {
            path: path.to_string(),
            change,
            is_staged,
            is_dir: false,
            orig_path: None,
        }
    }

    #[test]
    fn parses_ordinary_records() {
        let out = b"1 .M N... 100644 100644 100644 aaa aaa src/main.rs\0\
1 M. N... 100644 100644 100644 aaa bbb staged.rs\0\
1 A. N... 000000 100644 100644 000 bbb new.rs\0\
1 .D N... 100644 100644 000000 aaa aaa gone.rs\0\
1 D. N... 100644 000000 000000 aaa 000 removed.rs\0";
        let status = parse(out);
        assert_eq!(
            status.files,
            [
                file("/repo/src/main.rs", FileChange::Modified, false),
                file("/repo/staged.rs", FileChange::Modified, true),
                file("/repo/new.rs", FileChange::Added, true),
                file("/repo/gone.rs", FileChange::Deleted, false),
                file("/repo/removed.rs", FileChange::Deleted, true),
            ]
        );
    }

    #[test]
    fn parses_renames_with_their_original_path() {
        let out = b"2 R. N... 100644 100644 100644 aaa aaa R100 new name.rs\0old name.rs\0\
? after.txt\0";
        let status = parse(out);
        assert_eq!(
            status.files,
            [
                GitFileStatus {
                    path: "/repo/new name.rs".into(),
                    change: FileChange::Renamed,
                    is_staged: true,
                    is_dir: false,
                    orig_path: Some("/repo/old name.rs".into()),
                },
                file("/repo/after.txt", FileChange::Untracked, false),
            ]
        );
    }

    #[test]
    fn keeps_spaces_and_unicode_in_paths() {
        let out = "1 .M N... 100644 100644 100644 aaa aaa dir with  spaces/ünï cødé 文件.md\0\
? emoji 🎉/\0"
            .as_bytes();
        let status = parse(out);
        assert_eq!(
            status.files[0].path,
            "/repo/dir with  spaces/ünï cødé 文件.md"
        );
        assert_eq!(status.files[1].path, "/repo/emoji 🎉");
        assert!(status.files[1].is_dir);
    }

    #[test]
    fn parses_conflicts_and_ignored_dirs() {
        let out = b"u UU N... 100644 100644 100644 100644 a b c both.rs\0\
! target/\0\
! .env\0";
        let status = parse(out);
        assert_eq!(status.files[0].change, FileChange::Conflicted);
        assert_eq!(status.files[0].path, "/repo/both.rs");
        assert_eq!(
            status.ignored,
            [
                IgnoredPath {
                    path: "/repo/target".into(),
                    is_dir: true
                },
                IgnoredPath {
                    path: "/repo/.env".into(),
                    is_dir: false
                },
            ]
        );
    }

    #[test]
    fn keeps_only_paths_under_the_checkout_prefix() {
        let out = b"1 .M N... 100644 100644 100644 aaa aaa app/src/a.rs\0\
1 .M N... 100644 100644 100644 aaa aaa other/b.rs\0\
2 R. N... 100644 100644 100644 aaa aaa R100 app/new.rs\0elsewhere/old.rs\0\
? app/\0";
        let status = parse_porcelain_v2(out, "app/", Path::new("/work/app"));
        let paths: Vec<_> = status.files.iter().map(|f| f.path.as_str()).collect();
        assert_eq!(paths, ["/work/app/src/a.rs", "/work/app/new.rs"]);
        assert_eq!(status.files[1].orig_path, None);
    }

    #[test]
    fn skips_headers_and_malformed_records() {
        let out = b"# branch.oid abc\0\
1 .M short\0\
? ok.txt\0";
        let status = parse(out);
        assert_eq!(
            status.files,
            [file("/repo/ok.txt", FileChange::Untracked, false)]
        );
    }

    /// End to end against a real repo, from its top level and a subfolder.
    #[test]
    fn reads_a_real_repo_from_a_subfolder() {
        let root = crate::test_support::scratch_dir()
            .join(format!("ai-leash-status-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(root.join("sub")).unwrap();
        let run = |args: &[&str]| {
            assert!(git(&root, args).is_some(), "git {args:?} failed");
        };
        run(&["init", "-q"]);
        run(&["config", "user.email", "t@t"]);
        run(&["config", "user.name", "t"]);
        run(&["config", "commit.gpgsign", "false"]);
        std::fs::write(root.join(".gitignore"), "build/\n").unwrap();
        std::fs::write(root.join("sub/tracked.txt"), "a").unwrap();
        std::fs::write(root.join("old.txt"), "same").unwrap();
        run(&["add", "."]);
        run(&["commit", "-q", "-m", "init"]);

        std::fs::write(root.join("sub/tracked.txt"), "b").unwrap();
        std::fs::write(root.join("sub/new file.txt"), "n").unwrap();
        std::fs::create_dir_all(root.join("build")).unwrap();
        std::fs::write(root.join("build/out.o"), "x").unwrap();
        run(&["mv", "old.txt", "renamed.txt"]);

        // From the top level: every path, joined onto the path we passed.
        let status = read_status(&root).unwrap();
        let find = |p: &Path| status.files.iter().find(|f| Path::new(&f.path) == p);
        let canon_or = |p: &str| root.join(p);
        assert_eq!(
            find(&canon_or("sub/tracked.txt")).unwrap().change,
            FileChange::Modified
        );
        assert_eq!(
            find(&canon_or("sub/new file.txt")).unwrap().change,
            FileChange::Untracked
        );
        let renamed = find(&canon_or("renamed.txt")).unwrap();
        assert_eq!(renamed.change, FileChange::Renamed);
        assert_eq!(
            renamed.orig_path.as_deref().map(Path::new),
            Some(canon_or("old.txt").as_path())
        );
        assert!(status
            .ignored
            .iter()
            .any(|i| Path::new(&i.path) == canon_or("build") && i.is_dir));

        // From a subfolder: only what's under it, still absolute.
        let sub = read_status(&root.join("sub")).unwrap();
        let mut paths: Vec<&str> = sub.files.iter().map(|f| f.path.as_str()).collect();
        paths.sort();
        let expected = [root.join("sub/new file.txt"), root.join("sub/tracked.txt")];
        assert_eq!(
            paths,
            expected
                .iter()
                .map(|p| p.to_str().unwrap())
                .collect::<Vec<_>>()
        );
        assert!(sub.ignored.is_empty());

        // Not a repo: no status at all.
        let plain = crate::test_support::scratch_dir()
            .join(format!("ai-leash-plain-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&plain).unwrap();
        assert!(read_status(&plain).is_none());
        let _ = std::fs::remove_dir_all(&root);
        let _ = std::fs::remove_dir_all(&plain);
    }
}
