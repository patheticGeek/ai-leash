//! What git says of a checkout's files (`files.changes`): one `git status
//! --porcelain=v2 -z --ignored=matching`. Never one per file: on a big repo
//! that would be thousands of processes.
//!
//! `--no-optional-locks` keeps `git status` from rewriting `.git/index` to
//! refresh its stat cache: that write would show up in the checkout's watcher
//! (`watch.rs`), whose hearers ask for the status again, in a loop.
//!
//! Paths in porcelain output are relative to the repository's top level, not
//! to the folder git ran in. A thread's checkout may be a subfolder of a repo,
//! so git is first asked for that subfolder's prefix (`--show-prefix`); each
//! path under it is told from there on, and paths outside it are dropped.

use crate::platform::NoWindow;
use ai_leash_protocol::files::{ChangedFile, FileChange};
use std::path::Path;
use std::process::Command;

/// The files of the checkout at `root` that aren't as they were committed, by
/// path, those that git ignores among them. `None` when it isn't in a git repo
/// (or git isn't installed).
pub(crate) fn read(root: &Path) -> Option<Vec<ChangedFile>> {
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
    let mut files = parse_porcelain_v2(&out, &prefix);
    files.sort_by(|a, b| a.path.cmp(&b.path));
    Some(files)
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
/// outside it are skipped.
fn parse_porcelain_v2(out: &[u8], prefix: &str) -> Vec<ChangedFile> {
    let mut files = Vec::new();
    let mut fields = out.split(|&b| b == 0).filter(|f| !f.is_empty());
    // A folder (an untracked one git didn't descend into) ends in a slash.
    let changed = |path: &str, change: Option<FileChange>| -> Option<ChangedFile> {
        let path = path.strip_prefix(prefix)?;
        let file = path.trim_end_matches('/');
        (!file.is_empty()).then(|| ChangedFile {
            path: file.to_string(),
            is_dir: path.ends_with('/'),
            change,
            is_ignored: change.is_none(),
            is_staged: false,
            orig_path: None,
        })
    };
    while let Some(record) = fields.next() {
        let record = String::from_utf8_lossy(record);
        let (kind, rest) = record.split_once(' ').unwrap_or((&record, ""));
        let file = match kind {
            // 1 XY sub mH mI mW hH hI path
            "1" => split_record(rest, 6).and_then(|(xy, path)| {
                Some(ChangedFile {
                    is_staged: is_staged(xy),
                    ..changed(path, Some(ordinary_change(xy)))?
                })
            }),
            // 2 XY sub mH mI mW hH hI Xscore path NUL origPath
            "2" => {
                let orig = fields.next().map(String::from_utf8_lossy);
                let orig = orig.and_then(|path| Some(path.strip_prefix(prefix)?.to_string()));
                split_record(rest, 7).and_then(|(xy, path)| {
                    Some(ChangedFile {
                        is_staged: is_staged(xy),
                        orig_path: orig,
                        ..changed(path, Some(FileChange::Renamed))?
                    })
                })
            }
            // u XY sub m1 m2 m3 mW h1 h2 h3 path
            "u" => split_record(rest, 8)
                .and_then(|(_, path)| changed(path, Some(FileChange::Conflicted))),
            "?" => changed(rest, Some(FileChange::Untracked)),
            "!" => changed(rest, None),
            // `#` headers (only with --branch) and anything newer git adds.
            _ => None,
        };
        files.extend(file);
    }
    files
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
    use crate::test_support::{git, scratch_dir, temp_repo};

    fn parse(out: &[u8]) -> Vec<ChangedFile> {
        parse_porcelain_v2(out, "")
    }

    fn file(path: &str, change: FileChange, is_staged: bool) -> ChangedFile {
        ChangedFile {
            path: path.to_string(),
            is_dir: false,
            change: Some(change),
            is_ignored: false,
            is_staged,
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
        assert_eq!(
            parse(out),
            [
                file("src/main.rs", FileChange::Modified, false),
                file("staged.rs", FileChange::Modified, true),
                file("new.rs", FileChange::Added, true),
                file("gone.rs", FileChange::Deleted, false),
                file("removed.rs", FileChange::Deleted, true),
            ]
        );
    }

    #[test]
    fn parses_renames_with_their_original_path() {
        let out = b"2 R. N... 100644 100644 100644 aaa aaa R100 new name.rs\0old name.rs\0\
? after.txt\0";
        assert_eq!(
            parse(out),
            [
                ChangedFile {
                    orig_path: Some("old name.rs".into()),
                    ..file("new name.rs", FileChange::Renamed, true)
                },
                file("after.txt", FileChange::Untracked, false),
            ]
        );
    }

    #[test]
    fn keeps_spaces_and_unicode_in_paths() {
        let out = "1 .M N... 100644 100644 100644 aaa aaa dir with  spaces/ünï cødé 文件.md\0\
? emoji 🎉/\0"
            .as_bytes();
        let files = parse(out);
        assert_eq!(files[0].path, "dir with  spaces/ünï cødé 文件.md");
        assert_eq!((&*files[1].path, files[1].is_dir), ("emoji 🎉", true));
    }

    #[test]
    fn parses_conflicts_and_what_is_ignored() {
        let out = b"u UU N... 100644 100644 100644 100644 a b c both.rs\0\
! target/\0\
! .env\0";
        let ignored = |path: &str, is_dir| ChangedFile {
            is_dir,
            change: None,
            is_ignored: true,
            ..file(path, FileChange::Unknown, false)
        };
        assert_eq!(
            parse(out),
            [
                file("both.rs", FileChange::Conflicted, false),
                ignored("target", true),
                ignored(".env", false),
            ]
        );
    }

    #[test]
    fn keeps_only_paths_under_the_checkout_prefix() {
        let out = b"1 .M N... 100644 100644 100644 aaa aaa app/src/a.rs\0\
1 .M N... 100644 100644 100644 aaa aaa other/b.rs\0\
2 R. N... 100644 100644 100644 aaa aaa R100 app/new.rs\0elsewhere/old.rs\0\
? app/\0";
        assert_eq!(
            parse_porcelain_v2(out, "app/"),
            [
                file("src/a.rs", FileChange::Modified, false),
                file("new.rs", FileChange::Renamed, true),
            ]
        );
    }

    #[test]
    fn skips_headers_and_malformed_records() {
        let out = b"# branch.oid abc\0\
1 .M short\0\
? ok.txt\0";
        assert_eq!(parse(out), [file("ok.txt", FileChange::Untracked, false)]);
    }

    /// End to end against a real repo, from its top level and a subfolder.
    #[test]
    fn reads_a_real_repo_from_a_subfolder() {
        let root = temp_repo();
        std::fs::create_dir_all(root.join("sub")).unwrap();
        std::fs::write(root.join(".gitignore"), "build/\n").unwrap();
        std::fs::write(root.join("sub/tracked.txt"), "a").unwrap();
        std::fs::write(root.join("old.txt"), "same").unwrap();
        git(&root, &["add", "."]);
        git(&root, &["commit", "-q", "-m", "init"]);

        std::fs::write(root.join("sub/tracked.txt"), "b").unwrap();
        std::fs::write(root.join("sub/new file.txt"), "n").unwrap();
        std::fs::create_dir_all(root.join("build")).unwrap();
        std::fs::write(root.join("build/out.o"), "x").unwrap();
        git(&root, &["mv", "old.txt", "renamed.txt"]);

        let sub = [
            file("new file.txt", FileChange::Untracked, false),
            file("tracked.txt", FileChange::Modified, false),
        ];
        assert_eq!(
            read(&root).unwrap(),
            [
                ChangedFile {
                    is_dir: true,
                    change: None,
                    is_ignored: true,
                    ..file("build", FileChange::Unknown, false)
                },
                ChangedFile {
                    orig_path: Some("old.txt".into()),
                    ..file("renamed.txt", FileChange::Renamed, true)
                },
                file("sub/new file.txt", FileChange::Untracked, false),
                file("sub/tracked.txt", FileChange::Modified, false),
            ]
        );
        // From a subfolder: only what's under it, from there on.
        assert_eq!(read(&root.join("sub")).unwrap(), sub);

        // Not a repo: nothing at all.
        let plain = scratch_dir().join(uuid::Uuid::new_v4().to_string());
        std::fs::create_dir_all(&plain).unwrap();
        assert!(read(&plain).is_none());
    }
}
