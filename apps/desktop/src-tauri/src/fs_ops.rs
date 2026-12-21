//! The Files tab's edits: create a file or folder, rename, move and delete
//! (to the OS trash). Like `list_dir`, scoped to a checkout path rather than
//! a session. Every path must resolve inside the checkout; the checkout root
//! itself is never touched, and a symlink is renamed, moved or deleted as
//! itself, never followed — one pointing outside the checkout is refused.
//! The file watcher reports the changes (`fs://changed`), so the tree and the
//! git status refresh without any help from here.

use std::path::{Path, PathBuf};

use tauri::AppHandle;
use tauri_plugin_opener::OpenerExt;

use crate::commands::resolve_within_root;
use crate::state::blocking;

/// Prefix of the error when the target name is taken, so the frontend can
/// offer to replace it (a move) or say so (create, rename).
pub const EXISTS_ERROR: &str = "already exists";

fn validate_name(name: &str) -> Result<&str, String> {
    let name = name.trim();
    if name.is_empty() {
        return Err("name can't be empty".into());
    }
    if name == "." || name == ".." || name.contains(['/', '\\', '\0']) {
        return Err(format!("“{name}” isn't a valid name"));
    }
    Ok(name)
}

/// `dir`, which must be an existing folder inside `root`.
fn resolve_dir(root: &Path, dir: &str) -> Result<PathBuf, String> {
    let resolved = resolve_within_root(root, dir)?;
    if !resolved.is_dir() {
        return Err("destination isn't a folder".into());
    }
    Ok(resolved)
}

/// An existing entry inside `root`, not following a final symlink. Never the
/// root itself.
fn resolve_entry(root: &Path, path: &str) -> Result<PathBuf, String> {
    let root_canonical = root.canonicalize().map_err(|e| e.to_string())?;
    let candidate = PathBuf::from(path);
    let joined = if candidate.is_absolute() {
        candidate
    } else {
        root.join(candidate)
    };
    let name = joined.file_name().ok_or("invalid path")?;
    let parent = resolve_within_root(
        root,
        &joined.parent().ok_or("invalid path")?.to_string_lossy(),
    )?;
    let entry = parent.join(name);
    if entry == root_canonical {
        return Err("can't change the project root".into());
    }
    if std::fs::symlink_metadata(&entry).is_err() {
        return Err("no such file or folder".into());
    }
    // A symlink that leaves the checkout is refused, even as itself.
    if let Ok(target) = entry.canonicalize() {
        if !target.starts_with(&root_canonical) {
            return Err("path escapes project root".into());
        }
    }
    Ok(entry)
}

fn exists(path: &Path) -> bool {
    std::fs::symlink_metadata(path).is_ok()
}

fn taken(name: &str) -> String {
    format!("{EXISTS_ERROR}: “{name}” is already in that folder")
}

fn create_entry(root: &Path, parent: &str, name: &str, dir: bool) -> Result<PathBuf, String> {
    let name = validate_name(name)?;
    let target = resolve_dir(root, parent)?.join(name);
    if exists(&target) {
        return Err(taken(name));
    }
    if dir {
        std::fs::create_dir(&target).map_err(|e| e.to_string())?;
    } else {
        std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&target)
            .map_err(|e| e.to_string())?;
    }
    Ok(target)
}

fn is_case_only_rename(from: &Path, target: &Path) -> Result<bool, String> {
    let from_name = from.file_name().ok_or("invalid path")?;
    let target_name = target.file_name().ok_or("invalid path")?;
    if from_name.to_string_lossy().to_lowercase() != target_name.to_string_lossy().to_lowercase() {
        return Ok(false);
    }

    // On a case-insensitive filesystem the destination can resolve to the
    // source even though no directory entry has the destination's spelling.
    let mut source_exists = false;
    for entry in
        std::fs::read_dir(from.parent().ok_or("invalid path")?).map_err(|e| e.to_string())?
    {
        let name = entry.map_err(|e| e.to_string())?.file_name();
        if name == target_name {
            return Ok(false);
        }
        source_exists |= name == from_name;
    }
    Ok(source_exists)
}

fn rename_entry_with(
    root: &Path,
    path: &str,
    new_name: &str,
    replace: bool,
    trash_target: impl FnOnce(&Path) -> Result<(), String>,
) -> Result<PathBuf, String> {
    let new_name = validate_name(new_name)?;
    let from = resolve_entry(root, path)?;
    let target = from.parent().ok_or("invalid path")?.join(new_name);
    if target == from {
        return Ok(from);
    }
    if exists(&target) && !is_case_only_rename(&from, &target)? {
        if !replace {
            return Err(taken(new_name));
        }
        resolve_entry(root, &target.to_string_lossy())?;
        trash_target(&target)?;
    }
    std::fs::rename(&from, &target).map_err(|e| e.to_string())?;
    Ok(target)
}

fn rename_entry(root: &Path, path: &str, new_name: &str, replace: bool) -> Result<PathBuf, String> {
    rename_entry_with(root, path, new_name, replace, |target| {
        trash::delete(target).map_err(|e| e.to_string())
    })
}

fn move_entry(root: &Path, path: &str, dest_dir: &str, replace: bool) -> Result<PathBuf, String> {
    let from = resolve_entry(root, path)?;
    let dest = resolve_dir(root, dest_dir)?;
    let name = from.file_name().ok_or("invalid path")?;
    let target = dest.join(name);
    if target == from {
        return Ok(from);
    }
    if from.is_dir() && !from.is_symlink() && dest.starts_with(&from) {
        return Err("can't move a folder into itself".into());
    }
    if exists(&target) {
        if !replace {
            return Err(taken(&name.to_string_lossy()));
        }
        resolve_entry(root, &target.to_string_lossy())?;
        trash::delete(&target).map_err(|e| e.to_string())?;
    }
    std::fs::rename(&from, &target).map_err(|e| e.to_string())?;
    Ok(target)
}

fn delete_entries(root: &Path, paths: &[String]) -> Result<(), String> {
    let resolved = paths
        .iter()
        .map(|p| resolve_entry(root, p))
        .collect::<Result<Vec<_>, _>>()?;
    for path in resolved {
        trash::delete(&path).map_err(|e| e.to_string())?;
    }
    Ok(())
}

fn display(path: PathBuf) -> String {
    path.display().to_string()
}

fn resolve_reveal_target(root: &Path, path: &str) -> Result<PathBuf, String> {
    let resolved = resolve_within_root(root, path)?;
    std::fs::metadata(&resolved).map_err(|e| e.to_string())?;
    Ok(resolved)
}

/// Opens the checkout root in the OS file manager.
#[tauri::command]
pub async fn open_checkout_folder(app: AppHandle, checkout_path: String) -> Result<(), String> {
    let resolved = blocking(move || resolve_dir(Path::new(&checkout_path), "")).await?;
    app.opener()
        .open_path(resolved.to_string_lossy(), None::<&str>)
        .map_err(|e| e.to_string())
}

/// Shows a checkout entry in its containing folder in the OS file manager.
#[tauri::command]
pub async fn reveal_checkout_entry(
    app: AppHandle,
    checkout_path: String,
    path: String,
) -> Result<(), String> {
    let resolved =
        blocking(move || resolve_reveal_target(Path::new(&checkout_path), &path)).await?;
    app.opener()
        .reveal_item_in_dir(resolved)
        .map_err(|e| e.to_string())
}

/// Creates an empty file `name` in `parent`; returns its path.
#[tauri::command]
pub async fn create_file(
    checkout_path: String,
    parent: String,
    name: String,
) -> Result<String, String> {
    blocking(move || create_entry(Path::new(&checkout_path), &parent, &name, false).map(display))
        .await
}

/// Creates a folder `name` in `parent`; returns its path.
#[tauri::command]
pub async fn create_dir(
    checkout_path: String,
    parent: String,
    name: String,
) -> Result<String, String> {
    blocking(move || create_entry(Path::new(&checkout_path), &parent, &name, true).map(display))
        .await
}

/// Renames a file or folder within its folder; a confirmed replacement goes
/// to the trash first.
#[tauri::command]
pub async fn rename_path(
    checkout_path: String,
    path: String,
    new_name: String,
    replace: bool,
) -> Result<String, String> {
    blocking(move || {
        rename_entry(Path::new(&checkout_path), &path, &new_name, replace).map(display)
    })
    .await
}

/// Moves a file or folder into `dest_dir`; returns its new path. A name
/// clash is an `EXISTS_ERROR` unless `replace` (the old one goes to the trash).
#[tauri::command]
pub async fn move_path(
    checkout_path: String,
    path: String,
    dest_dir: String,
    replace: bool,
) -> Result<String, String> {
    blocking(move || move_entry(Path::new(&checkout_path), &path, &dest_dir, replace).map(display))
        .await
}

/// Sends files and folders to the OS trash.
#[tauri::command]
pub async fn delete_paths(checkout_path: String, paths: Vec<String>) -> Result<(), String> {
    blocking(move || delete_entries(Path::new(&checkout_path), &paths)).await
}

#[cfg(test)]
mod tests {
    use super::*;

    fn root() -> tempfile::TempDir {
        tempfile::tempdir().unwrap()
    }

    fn s(p: &Path) -> String {
        p.to_string_lossy().to_string()
    }

    #[test]
    fn checkout_folder_must_be_a_directory() {
        let d = root();
        let file = create_entry(d.path(), "", "file.txt", false).unwrap();
        assert_eq!(
            resolve_dir(d.path(), "").unwrap(),
            d.path().canonicalize().unwrap()
        );
        assert!(resolve_dir(&file, "").is_err());
    }

    #[test]
    fn reveal_requires_an_existing_entry_inside_the_root() {
        let d = root();
        let outside = root();
        let file = create_entry(d.path(), "", "file.txt", false).unwrap();
        let external = outside.path().join("external.txt");
        std::fs::write(&external, "").unwrap();

        assert_eq!(resolve_reveal_target(d.path(), &s(&file)).unwrap(), file);
        assert!(resolve_reveal_target(d.path(), &s(&external)).is_err());
        assert!(resolve_reveal_target(d.path(), "../missing").is_err());
        assert!(resolve_reveal_target(d.path(), "missing").is_err());
    }

    #[cfg(unix)]
    #[test]
    fn reveal_refuses_symlinks_outside_the_root() {
        let d = root();
        let outside = root();
        let link = d.path().join("link");
        std::os::unix::fs::symlink(outside.path(), &link).unwrap();
        assert!(resolve_reveal_target(d.path(), &s(&link)).is_err());
    }

    #[test]
    fn creates_file_and_dir() {
        let d = root();
        let f = create_entry(d.path(), "", "a.txt", false).unwrap();
        assert!(f.is_file());
        let sub = create_entry(d.path(), "", "sub", true).unwrap();
        assert!(sub.is_dir());
        let nested = create_entry(d.path(), &s(&sub), "b.txt", false).unwrap();
        assert!(nested.is_file());
    }

    #[test]
    fn create_refuses_clash_and_bad_names() {
        let d = root();
        create_entry(d.path(), "", "a.txt", false).unwrap();
        let err = create_entry(d.path(), "", "a.txt", false).unwrap_err();
        assert!(err.starts_with(EXISTS_ERROR));
        for bad in ["", "  ", "..", ".", "x/y", "x\\y"] {
            assert!(create_entry(d.path(), "", bad, false).is_err(), "{bad}");
        }
    }

    #[test]
    fn create_refuses_escape() {
        let d = root();
        let outside = root();
        assert!(create_entry(d.path(), &s(outside.path()), "a", false).is_err());
        assert!(create_entry(d.path(), "../", "a", false).is_err());
    }

    #[test]
    fn renames_and_refuses_clash() {
        let d = root();
        let a = create_entry(d.path(), "", "a.txt", false).unwrap();
        create_entry(d.path(), "", "b.txt", false).unwrap();
        assert!(rename_entry(d.path(), &s(&a), "b.txt", false)
            .unwrap_err()
            .starts_with(EXISTS_ERROR));
        let c = rename_entry(d.path(), &s(&a), "c.txt", false).unwrap();
        assert!(c.is_file() && !a.exists());
        assert!(rename_entry(d.path(), &s(&c), "x/y", false).is_err());
    }

    #[test]
    fn case_only_rename_never_overwrites_a_distinct_entry() {
        let d = root();
        let source = create_entry(d.path(), "", "name.txt", false).unwrap();
        std::fs::write(&source, "source").unwrap();
        let target = d.path().join("NAME.txt");
        match std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&target)
        {
            Ok(_) => {
                std::fs::write(&target, "destination").unwrap();
                assert!(rename_entry(d.path(), &s(&source), "NAME.txt", false)
                    .unwrap_err()
                    .starts_with(EXISTS_ERROR));
                assert_eq!(std::fs::read_to_string(&source).unwrap(), "source");
                assert_eq!(std::fs::read_to_string(&target).unwrap(), "destination");
            }
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {
                rename_entry(d.path(), &s(&source), "NAME.txt", false).unwrap();
                assert_eq!(std::fs::read_to_string(&target).unwrap(), "source");
            }
            Err(e) => panic!("couldn't create target: {e}"),
        }
    }

    #[test]
    fn confirmed_rename_trashes_the_existing_target_first() {
        let d = root();
        let source = create_entry(d.path(), "", "source", false).unwrap();
        let target = create_entry(d.path(), "", "target", false).unwrap();
        std::fs::write(&source, "source").unwrap();
        std::fs::write(&target, "destination").unwrap();
        let moved = rename_entry_with(d.path(), &s(&source), "target", true, |path| {
            assert_eq!(path, target);
            assert_eq!(std::fs::read_to_string(path).unwrap(), "destination");
            std::fs::remove_file(path).map_err(|e| e.to_string())
        })
        .unwrap();
        assert_eq!(std::fs::read_to_string(moved).unwrap(), "source");
        assert!(!source.exists());
    }

    #[test]
    fn rename_keeps_both_files_if_trash_fails() {
        let d = root();
        let source = create_entry(d.path(), "", "source", false).unwrap();
        let target = create_entry(d.path(), "", "target", false).unwrap();
        std::fs::write(&source, "source").unwrap();
        std::fs::write(&target, "destination").unwrap();
        let error = rename_entry_with(d.path(), &s(&source), "target", true, |_| {
            Err("trash failed".into())
        })
        .unwrap_err();
        assert_eq!(error, "trash failed");
        assert_eq!(std::fs::read_to_string(source).unwrap(), "source");
        assert_eq!(std::fs::read_to_string(target).unwrap(), "destination");
    }

    #[test]
    fn root_and_outside_paths_are_untouchable() {
        let d = root();
        let outside = root();
        let f = outside.path().join("f");
        std::fs::write(&f, "").unwrap();
        assert!(rename_entry(d.path(), &s(d.path()), "x", false).is_err());
        assert!(rename_entry(d.path(), &s(&f), "x", false).is_err());
        assert!(delete_entries(d.path(), &[s(d.path())]).is_err());
        assert!(delete_entries(d.path(), &[s(&f)]).is_err());
        assert!(f.exists());
    }

    #[test]
    fn moves_into_folder_and_refuses_self_and_clash() {
        let d = root();
        let a = create_entry(d.path(), "", "a.txt", false).unwrap();
        let dir = create_entry(d.path(), "", "dir", true).unwrap();
        let inner = create_entry(d.path(), &s(&dir), "inner", true).unwrap();
        let moved = move_entry(d.path(), &s(&a), &s(&dir), false).unwrap();
        assert_eq!(moved, dir.join("a.txt"));
        assert!(!a.exists());
        assert!(move_entry(d.path(), &s(&dir), &s(&dir), false).is_err());
        let err = move_entry(d.path(), &s(&dir), &s(&inner), false).unwrap_err();
        assert!(err.contains("into itself"));
        let a2 = create_entry(d.path(), "", "a.txt", false).unwrap();
        let err = move_entry(d.path(), &s(&a2), &s(&dir), false).unwrap_err();
        assert!(err.starts_with(EXISTS_ERROR));
        assert!(a2.exists());
    }

    #[test]
    fn move_to_root_from_folder() {
        let d = root();
        let dir = create_entry(d.path(), "", "dir", true).unwrap();
        let f = create_entry(d.path(), &s(&dir), "f", false).unwrap();
        let moved = move_entry(d.path(), &s(&f), &s(d.path()), false).unwrap();
        assert_eq!(moved.parent().unwrap(), d.path().canonicalize().unwrap());
    }

    #[cfg(unix)]
    #[test]
    fn refuses_symlink_leaving_the_root() {
        let d = root();
        let outside = root();
        let link = d.path().join("link");
        std::os::unix::fs::symlink(outside.path(), &link).unwrap();
        assert!(rename_entry(d.path(), &s(&link), "x", false).is_err());
        assert!(delete_entries(d.path(), &[s(&link)]).is_err());
        assert!(create_entry(d.path(), &s(&link), "x", false).is_err());
        assert!(outside.path().exists());
    }

    #[cfg(unix)]
    #[test]
    fn confirmed_rename_refuses_to_replace_an_outside_symlink() {
        let d = root();
        let outside = root();
        let source = create_entry(d.path(), "", "source", false).unwrap();
        let link = d.path().join("link");
        std::os::unix::fs::symlink(outside.path(), &link).unwrap();
        assert!(rename_entry(d.path(), &s(&source), "link", true).is_err());
        assert!(source.exists());
        assert!(link.is_symlink());
    }
}
