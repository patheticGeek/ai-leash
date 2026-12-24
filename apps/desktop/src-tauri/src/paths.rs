//! Shared `~/.config/ai-leash` path helpers. `db.rs`, `crashlog.rs`, and
//! `context.rs` each used to hand-roll `dirs::config_dir().join("ai-leash")`
//! plus their own dev/release filename split — one of the three (`context.rs`)
//! quietly missed the split, so a `cargo tauri dev` build and an installed
//! release build shared the same global memory/skills files. Route any new
//! global (not per-project) persistence through here instead.

use std::path::{Path, PathBuf};

/// Where the app keeps its own files. Logic code gets it from its
/// `AppContext`, so a test runs on a folder of its own. The free functions
/// below are the same paths under `AppPaths::platform()`, for code that
/// has no context.
#[derive(Clone, Debug)]
pub struct AppPaths {
    config_dir: PathBuf,
}

impl AppPaths {
    /// The real ones: `~/.config/ai-leash` on Linux, the platform equivalent
    /// elsewhere. Falls back to the system temp dir if the platform config
    /// dir can't be resolved at all.
    pub fn platform() -> Self {
        AppPaths {
            config_dir: dirs::config_dir()
                .map(|d| d.join("ai-leash"))
                .unwrap_or_else(std::env::temp_dir),
        }
    }

    /// Everything under `config_dir` instead.
    #[cfg(test)]
    pub fn at(config_dir: &Path) -> Self {
        AppPaths {
            config_dir: config_dir.to_path_buf(),
        }
    }

    /// The app's global config directory, created if it doesn't exist yet.
    pub fn config_dir(&self) -> PathBuf {
        let _ = std::fs::create_dir_all(&self.config_dir);
        self.config_dir.clone()
    }

    /// A file directly under `config_dir()`, named `{stem}.dev.{ext}` in
    /// debug builds and `{stem}.{ext}` in release.
    pub fn versioned_file(&self, stem: &str, ext: &str) -> PathBuf {
        self.config_dir()
            .join(format!("{}.{ext}", dev_suffixed(stem)))
    }
}

/// `AppPaths::config_dir` of the platform's paths.
pub fn config_dir() -> PathBuf {
    AppPaths::platform().config_dir()
}

/// Appends `.dev` to `name` in debug builds, leaves it untouched in release —
/// keeps a `cargo tauri dev` build's state separate from an installed
/// release build's, since the two can run side by side and shouldn't share
/// mutable state (same reasoning as `lib.rs`'s identifier suffix).
fn dev_suffixed(name: &str) -> String {
    if cfg!(debug_assertions) {
        format!("{name}.dev")
    } else {
        name.to_string()
    }
}

/// `AppPaths::versioned_file` of the platform's paths.
pub fn versioned_file(stem: &str, ext: &str) -> PathBuf {
    AppPaths::platform().versioned_file(stem, ext)
}

/// A subdirectory of `config_dir()`, named `{name}.dev` in debug builds and
/// `{name}` in release.
pub fn versioned_dir(name: &str) -> PathBuf {
    config_dir().join(dev_suffixed(name))
}

/// App-owned state for one project, kept outside the project so it's never
/// committed: `projects/<key>` under `config_dir()`, dev/release split like
/// the global dirs. `project` is the path that identifies the project (see
/// `context::project_home`: a repo's main checkout, shared by its worktrees).
pub fn project_dir(project: &Path) -> PathBuf {
    versioned_dir("projects").join(project_key(project))
}

/// Folder name for a project: its path with every character that isn't
/// ASCII alphanumeric turned into `-`, so it stays readable
/// (`/home/me/code/app` → `-home-me-code-app`), then a short hash of the full
/// path so paths that only differ in those characters (`/a-b`, `/a/b`) don't
/// share a folder. Very long paths keep only their last 80 readable
/// characters; the hash still covers the whole path.
fn project_key(path: &Path) -> String {
    let full = path.to_string_lossy();
    let readable: String = full
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() { c } else { '-' })
        .collect();
    let tail = &readable[readable.len().saturating_sub(80)..];
    format!("{tail}-{:08x}", fnv1a(full.as_bytes()) as u32)
}

/// 64-bit FNV-1a. Spelled out rather than `DefaultHasher`, whose output
/// isn't guaranteed to stay the same across Rust releases: this one names
/// folders on disk, so it must never change.
fn fnv1a(bytes: &[u8]) -> u64 {
    bytes.iter().fold(0xcbf29ce484222325, |hash, b| {
        (hash ^ u64::from(*b)).wrapping_mul(0x100000001b3)
    })
}

/// The OS keychain service secrets are stored under — `ai-leash.dev` in
/// debug builds, same split as the files above.
pub fn keychain_service() -> String {
    dev_suffixed("ai-leash")
}

#[cfg(test)]
mod tests {
    use super::project_key;
    use std::path::Path;

    #[test]
    fn project_key_is_readable_and_stable() {
        let key = project_key(Path::new("/home/me/code/app"));
        assert!(key.starts_with("-home-me-code-app-"), "{key}");
        assert_eq!(key, project_key(Path::new("/home/me/code/app")));
    }

    #[test]
    fn project_key_tells_apart_paths_that_read_the_same() {
        assert_ne!(
            project_key(Path::new("/a-b")),
            project_key(Path::new("/a/b"))
        );
    }

    #[test]
    fn project_key_keeps_long_paths_short() {
        let long = format!("/{}", "deep/".repeat(60));
        let key = project_key(Path::new(&long));
        assert_eq!(key.len(), 80 + 1 + 8, "{key}");
    }
}
