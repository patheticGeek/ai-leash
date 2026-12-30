//! What's done to a checkout's files: the `files.…` methods that create, rename,
//! move and delete (to the OS trash). Every path must be in the checkout; the
//! checkout itself is never touched, and a symlink is renamed, moved or deleted
//! as itself, never followed. One pointing outside the checkout is refused.
//!
//! Whoever shows the checkout hears of it from its watcher (`watch.rs`).

use crate::app_context::AppContext;
use crate::checkouts::for_files;
use crate::file_context::rel_string;
use crate::files::{gone, outside, within};
use crate::host::{blocking, Answer, Caller, Handle};
use ai_leash_protocol::envelope::HostError;
use ai_leash_protocol::files::*;
use ai_leash_protocol::host::Empty;
use ai_leash_protocol::registry::*;
use std::path::{Path, PathBuf};

/// Where something went. `Taken`: nowhere, as this is there already.
#[derive(Debug, PartialEq)]
enum Went {
    To(PathBuf),
    Taken(PathBuf),
}

fn validate_name(name: &str) -> Answer<&str> {
    let name = name.trim();
    if name.is_empty() {
        return Err(HostError::invalid_params("A name can't be empty."));
    }
    if name == "." || name == ".." || name.contains(['/', '\\', '\0']) {
        let invalid = format!("“{name}” isn't a valid name.");
        return Err(HostError::invalid_params(invalid));
    }
    Ok(name)
}

fn failed(e: impl std::fmt::Display) -> HostError {
    e.to_string().into()
}

/// `folder` in the checkout at `root`, or the checkout itself.
fn resolve_dir(root: &Path, folder: Option<&str>) -> Answer<PathBuf> {
    let resolved = within(root, folder.unwrap_or_default())?;
    if !resolved.is_dir() {
        return Err(HostError::not_found("There's no such folder."));
    }
    Ok(resolved)
}

/// Something that's in `root`, not following a final symlink. Never the root
/// itself.
fn resolve_entry(root: &Path, path: &str) -> Answer<PathBuf> {
    let root_canonical = root.canonicalize().map_err(failed)?;
    let joined = root.join(path);
    let name = joined.file_name().ok_or_else(outside)?;
    let folder = joined.parent().ok_or_else(outside)?;
    let entry = within(root, &folder.to_string_lossy())?.join(name);
    if entry == root_canonical {
        let own = "The project's own folder can't be changed here.";
        return Err(HostError::invalid_params(own));
    }
    if !exists(&entry) {
        return Err(gone());
    }
    // A symlink that leaves the checkout is refused, even as itself.
    if let Ok(target) = entry.canonicalize() {
        if !target.starts_with(&root_canonical) {
            return Err(outside());
        }
    }
    Ok(entry)
}

fn exists(path: &Path) -> bool {
    std::fs::symlink_metadata(path).is_ok()
}

fn create_entry(root: &Path, folder: Option<&str>, name: &str, is_dir: bool) -> Answer<PathBuf> {
    let name = validate_name(name)?;
    let target = resolve_dir(root, folder)?.join(name);
    if exists(&target) {
        return Err(format!("“{name}” is already in that folder.").into());
    }
    if is_dir {
        std::fs::create_dir(&target).map_err(failed)?;
    } else {
        std::fs::File::create_new(&target).map_err(failed)?;
    }
    Ok(target)
}

fn is_case_only_rename(from: &Path, target: &Path) -> std::io::Result<bool> {
    let (Some(from_name), Some(target_name)) = (from.file_name(), target.file_name()) else {
        return Ok(false);
    };
    let lowercase = |name: &std::ffi::OsStr| name.to_string_lossy().to_lowercase();
    let folder = from
        .parent()
        .filter(|folder| target.parent() == Some(folder));
    let Some(folder) = folder.filter(|_| lowercase(from_name) == lowercase(target_name)) else {
        return Ok(false);
    };

    // On a case-insensitive filesystem the destination can resolve to the
    // source even though no directory entry has the destination's spelling.
    let mut source_exists = false;
    for entry in std::fs::read_dir(folder)? {
        let name = entry?.file_name();
        if name == target_name {
            return Ok(false);
        }
        source_exists |= name == from_name;
    }
    Ok(source_exists)
}

/// Has `from` be `target`. What's there makes way with `trash` if it's
/// `confirmed`.
fn put(
    root: &Path,
    from: PathBuf,
    target: PathBuf,
    confirmed: Option<&str>,
    trash: impl FnOnce(&Path) -> Result<(), trash::Error>,
) -> Answer<Went> {
    if target == from {
        return Ok(Went::To(from));
    }
    if exists(&target) && !is_case_only_rename(&from, &target).map_err(failed)? {
        // One that leads outside stays.
        let there = resolve_entry(root, &target.to_string_lossy())?;
        let holds_it = |there: PathBuf| from.starts_with(there);
        if !there.is_symlink() && there.canonicalize().is_ok_and(holds_it) {
            let own = "It can't take the place of the folder it's in.";
            return Err(HostError::invalid_params(own));
        }
        let is_confirmed = |path| resolve_entry(root, path).is_ok_and(|path| path == there);
        if !confirmed.is_some_and(is_confirmed) {
            return Ok(Went::Taken(target));
        }
        trash(&target).map_err(failed)?;
    }
    std::fs::rename(&from, &target).map_err(failed)?;
    Ok(Went::To(target))
}

fn rename_entry(root: &Path, path: &str, name: &str, confirmed: Option<&str>) -> Answer<Went> {
    let name = validate_name(name)?;
    let from = resolve_entry(root, path)?;
    let target = from.with_file_name(name);
    put(root, from, target, confirmed, |path| trash::delete(path))
}

fn move_entry(
    root: &Path,
    path: &str,
    folder: Option<&str>,
    confirmed: Option<&str>,
) -> Answer<Went> {
    let from = resolve_entry(root, path)?;
    let folder = resolve_dir(root, folder)?;
    let target = folder.join(from.file_name().ok_or_else(outside)?);
    if from.is_dir() && !from.is_symlink() && folder.starts_with(&from) {
        let into_itself = "A folder can't be moved into itself.";
        return Err(HostError::invalid_params(into_itself));
    }
    put(root, from, target, confirmed, |path| trash::delete(path))
}

fn delete_entries(root: &Path, paths: &[String]) -> Answer<()> {
    let resolved = paths.iter().map(|path| resolve_entry(root, path));
    for path in resolved.collect::<Answer<Vec<_>>>()? {
        trash::delete(&path).map_err(failed)?;
    }
    Ok(())
}

/// `path`, which was resolved, from the checkout on.
fn rel(root: &Path, path: &Path) -> Answer<String> {
    let root = root.canonicalize().map_err(failed)?;
    Ok(rel_string(&root, path))
}

fn moved(root: &Path, went: Went) -> Answer<MoveFileResult> {
    Ok(match went {
        Went::To(path) => MoveFileResult::Moved {
            path: rel(root, &path)?,
        },
        Went::Taken(path) => MoveFileResult::Taken {
            path: rel(root, &path)?,
        },
    })
}

async fn create(
    ctx: &AppContext,
    caller: &Caller,
    p: CreateFileParams,
    is_dir: bool,
) -> Answer<CreatedFile> {
    let (ctx, caller) = (ctx.clone(), caller.clone());
    blocking(move || {
        let root = for_files(&ctx.state, &caller, &p.checkout)?;
        let made = create_entry(&root, p.folder.as_deref(), &p.name, is_dir)?;
        let path = rel(&root, &made)?;
        Ok(CreatedFile { path })
    })
    .await
}

impl Handle for FilesCreate {
    async fn handle(ctx: &AppContext, caller: &Caller, p: CreateFileParams) -> Answer<CreatedFile> {
        create(ctx, caller, p, false).await
    }
}

impl Handle for FilesCreateFolder {
    async fn handle(ctx: &AppContext, caller: &Caller, p: CreateFileParams) -> Answer<CreatedFile> {
        create(ctx, caller, p, true).await
    }
}

impl Handle for FilesRename {
    async fn handle(
        ctx: &AppContext,
        caller: &Caller,
        p: RenameFileParams,
    ) -> Answer<MoveFileResult> {
        let (ctx, caller) = (ctx.clone(), caller.clone());
        blocking(move || {
            let root = for_files(&ctx.state, &caller, &p.checkout)?;
            let confirmed = p.confirmed_path.as_deref();
            moved(&root, rename_entry(&root, &p.path, &p.name, confirmed)?)
        })
        .await
    }
}

impl Handle for FilesMove {
    async fn handle(
        ctx: &AppContext,
        caller: &Caller,
        p: MoveFileParams,
    ) -> Answer<MoveFileResult> {
        let (ctx, caller) = (ctx.clone(), caller.clone());
        blocking(move || {
            let root = for_files(&ctx.state, &caller, &p.checkout)?;
            let (folder, confirmed) = (p.folder.as_deref(), p.confirmed_path.as_deref());
            moved(&root, move_entry(&root, &p.path, folder, confirmed)?)
        })
        .await
    }
}

impl Handle for FilesDelete {
    async fn handle(ctx: &AppContext, caller: &Caller, p: DeleteFilesParams) -> Answer<Empty> {
        let (ctx, caller) = (ctx.clone(), caller.clone());
        blocking(move || {
            let root = for_files(&ctx.state, &caller, &p.checkout)?;
            delete_entries(&root, &p.paths)?;
            Ok(Empty {})
        })
        .await
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use ai_leash_protocol::envelope::ErrorCode;

    fn root() -> tempfile::TempDir {
        tempfile::tempdir().unwrap()
    }

    fn s(p: &Path) -> String {
        p.to_string_lossy().to_string()
    }

    fn create(root: &Path, folder: &str, name: &str, is_dir: bool) -> Answer<PathBuf> {
        create_entry(root, Some(folder), name, is_dir)
    }

    /// Where it went, which it has to.
    fn to(went: Answer<Went>) -> PathBuf {
        match went.unwrap() {
            Went::To(path) => path,
            taken => panic!("{taken:?}"),
        }
    }

    #[test]
    fn creates_file_and_dir() {
        let d = root();
        let f = create_entry(d.path(), None, "a.txt", false).unwrap();
        assert!(f.is_file());
        let sub = create(d.path(), "", "sub", true).unwrap();
        assert!(sub.is_dir());
        let nested = create(d.path(), "sub", "b.txt", false).unwrap();
        assert!(nested.is_file());
        assert_eq!(rel(d.path(), &nested).unwrap(), "sub/b.txt");
        assert!(create(d.path(), "a.txt", "c.txt", false).is_err());
    }

    #[test]
    fn create_refuses_clash_and_bad_names() {
        let d = root();
        create(d.path(), "", "a.txt", false).unwrap();
        let taken = create(d.path(), "", "a.txt", false).unwrap_err();
        assert_eq!(taken.message, "“a.txt” is already in that folder.");
        for bad in ["", "  ", "..", ".", "x/y", "x\\y"] {
            assert!(create(d.path(), "", bad, false).is_err(), "{bad}");
        }
    }

    #[test]
    fn create_refuses_escape() {
        let d = root();
        let outside = root();
        assert!(create(d.path(), &s(outside.path()), "a", false).is_err());
        assert!(create(d.path(), "../", "a", false).is_err());
    }

    #[test]
    fn renames_and_says_what_is_in_the_way() {
        let d = root();
        let a = create(d.path(), "", "a.txt", false).unwrap();
        let b = create(d.path(), "", "b.txt", false).unwrap();
        let rename = |name, confirmed| rename_entry(d.path(), "a.txt", name, confirmed);
        assert_eq!(rename("b.txt", None).unwrap(), Went::Taken(b.clone()));
        // The user agreed to another.
        let other = Some("a.txt");
        assert_eq!(rename("b.txt", other).unwrap(), Went::Taken(b));
        assert!(rename("x/y", None).is_err());
        let c = to(rename("c.txt", None));
        assert!(c.is_file() && !a.exists());
        assert_eq!(to(rename_entry(d.path(), &s(&c), "c.txt", None)), c);
    }

    #[test]
    fn case_only_rename_never_overwrites_a_distinct_entry() {
        let d = root();
        let source = create(d.path(), "", "name.txt", false).unwrap();
        std::fs::write(&source, "source").unwrap();
        let target = d.path().canonicalize().unwrap().join("NAME.txt");
        let rename = || rename_entry(d.path(), "name.txt", "NAME.txt", None);
        match std::fs::File::create_new(&target) {
            Ok(_) => {
                std::fs::write(&target, "destination").unwrap();
                assert_eq!(rename().unwrap(), Went::Taken(target.clone()));
                assert_eq!(std::fs::read_to_string(&source).unwrap(), "source");
                assert_eq!(std::fs::read_to_string(&target).unwrap(), "destination");
            }
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {
                to(rename());
                assert_eq!(std::fs::read_to_string(&target).unwrap(), "source");
            }
            Err(e) => panic!("couldn't create target: {e}"),
        }
    }

    #[test]
    fn what_is_in_the_way_goes_to_the_trash_first() {
        let d = root();
        let source = create(d.path(), "", "source", false).unwrap();
        let target = create(d.path(), "", "target", false).unwrap();
        std::fs::write(&source, "source").unwrap();
        std::fs::write(&target, "destination").unwrap();
        let put = |trash: fn(&Path) -> Result<(), trash::Error>| {
            put(
                d.path(),
                source.clone(),
                target.clone(),
                Some("target"),
                trash,
            )
        };
        let failed = put(|_| {
            Err(trash::Error::Unknown {
                description: "no".into(),
            })
        });
        assert!(failed.is_err());
        assert_eq!(std::fs::read_to_string(&source).unwrap(), "source");
        assert_eq!(std::fs::read_to_string(&target).unwrap(), "destination");
        let went = put(|path| {
            assert_eq!(std::fs::read_to_string(path).unwrap(), "destination");
            std::fs::remove_file(path).unwrap();
            Ok(())
        });
        assert_eq!(std::fs::read_to_string(to(went)).unwrap(), "source");
        assert!(!source.exists());
    }

    #[test]
    fn root_and_outside_paths_are_untouchable() {
        let d = root();
        let outside = root();
        let f = outside.path().join("f");
        std::fs::write(&f, "").unwrap();
        assert!(rename_entry(d.path(), &s(d.path()), "x", None).is_err());
        assert!(rename_entry(d.path(), &s(&f), "x", None).is_err());
        for path in [s(d.path()), s(&f), String::new(), "..".into()] {
            assert!(delete_entries(d.path(), &[path]).is_err());
        }
        assert!(f.exists());
    }

    #[test]
    fn moves_into_folder_and_refuses_self_and_clash() {
        let d = root();
        let a = create(d.path(), "", "a.txt", false).unwrap();
        let dir = create(d.path(), "", "dir", true).unwrap();
        create(d.path(), "dir", "inner", true).unwrap();
        let moved = to(move_entry(d.path(), "a.txt", Some("dir"), None));
        assert_eq!(moved, dir.join("a.txt"));
        assert!(!a.exists());
        for into in ["dir", "dir/inner"] {
            let error = move_entry(d.path(), "dir", Some(into), None).unwrap_err();
            assert!(error.message.contains("into itself"));
        }
        let a = create(d.path(), "", "a.txt", false).unwrap();
        let clash = move_entry(d.path(), "a.txt", Some("dir"), None).unwrap();
        assert_eq!(clash, Went::Taken(moved));
        assert!(a.exists());
    }

    /// It would go to the trash with that folder.
    #[test]
    fn nothing_takes_the_place_of_a_folder_it_is_in() {
        let d = root();
        create(d.path(), "", "a", true).unwrap();
        create(d.path(), "a", "b", true).unwrap();
        let inner = create(d.path(), "a/b", "a", false).unwrap();
        for confirmed in [None, Some("a")] {
            let refused = move_entry(d.path(), "a/b/a", None, confirmed).unwrap_err();
            assert_eq!(refused.code, ErrorCode::InvalidParams);
            assert!(inner.exists());
        }
    }

    #[test]
    fn move_to_root_from_folder() {
        let d = root();
        create(d.path(), "", "dir", true).unwrap();
        create(d.path(), "dir", "f", false).unwrap();
        let moved = to(move_entry(d.path(), "dir/f", None, None));
        assert_eq!(moved.parent().unwrap(), d.path().canonicalize().unwrap());
    }

    #[cfg(unix)]
    #[test]
    fn refuses_symlink_leaving_the_root() {
        let d = root();
        let outside = root();
        std::os::unix::fs::symlink(outside.path(), d.path().join("link")).unwrap();
        assert!(rename_entry(d.path(), "link", "x", None).is_err());
        assert!(delete_entries(d.path(), &["link".into()]).is_err());
        assert!(create(d.path(), "link", "x", false).is_err());
        assert!(outside.path().exists());
        // Nor does it make way for another.
        let source = create(d.path(), "", "source", false).unwrap();
        assert!(rename_entry(d.path(), "source", "link", Some("link")).is_err());
        assert!(source.exists() && d.path().join("link").is_symlink());
    }
}
