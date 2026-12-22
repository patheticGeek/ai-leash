//! Shared helpers for the unit tests.

use std::path::{Path, PathBuf};
use std::sync::OnceLock;
use std::time::{Duration, SystemTime};

const PREFIX: &str = "ai-leash-tests-";

/// How old another run's folder must be before a new run deletes it when
/// whether its process is still running can't be told (`process_ended`):
/// long past any real test run, so a run going on alongside keeps its files.
const STALE_AFTER: Duration = Duration::from_secs(60 * 60);

/// This test run's folder under the system temp dir, where tests put their
/// databases, fake projects and repos instead of straight in the temp dir.
///
/// The test harness has no teardown and a test's `Db` outlives its own
/// scope, so nothing deletes a test's files when it ends; left in the temp
/// dir they built up to tens of thousands (gigabytes, in a tmpfs `/tmp`).
/// Grouped per run instead (named for the run's process id), the first
/// test of each run deletes the folders earlier runs left (`sweep_stale`).
pub(crate) fn scratch_dir() -> PathBuf {
    static DIR: OnceLock<PathBuf> = OnceLock::new();
    DIR.get_or_init(|| {
        let tmp = std::env::temp_dir();
        sweep_stale(&tmp, SystemTime::now());
        let dir = tmp.join(format!(
            "{PREFIX}{}-{}",
            std::process::id(),
            uuid::Uuid::new_v4()
        ));
        std::fs::create_dir_all(&dir).expect("create the test scratch folder");
        dir
    })
    .clone()
}

/// Deletes earlier runs' folders under `tmp`: those whose process has
/// ended, and any last changed over `STALE_AFTER` before `now`.
fn sweep_stale(tmp: &Path, now: SystemTime) {
    let Ok(entries) = std::fs::read_dir(tmp) else {
        return;
    };
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().into_owned();
        let Some(rest) = name.strip_prefix(PREFIX) else {
            continue;
        };
        let pid = rest.split('-').next().and_then(|p| p.parse::<u32>().ok());
        if pid == Some(std::process::id()) {
            continue;
        }
        let stale = pid.is_some_and(process_ended)
            || entry
                .metadata()
                .and_then(|m| m.modified())
                .ok()
                .and_then(|modified| now.duration_since(modified).ok())
                .is_some_and(|age| age > STALE_AFTER);
        if stale {
            let _ = std::fs::remove_dir_all(entry.path());
        }
    }
}

/// Whether process `pid` is known to have ended: on Linux, by its `/proc`
/// entry. Elsewhere it can't be told here, and only the age rule applies.
fn process_ended(pid: u32) -> bool {
    let proc = Path::new("/proc");
    proc.join("self").exists() && !proc.join(pid.to_string()).exists()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tests_share_one_folder_per_run() {
        let dir = scratch_dir();
        assert!(dir.is_dir());
        assert!(dir.starts_with(std::env::temp_dir()));
        assert_eq!(scratch_dir(), dir);
    }

    #[test]
    fn only_old_run_folders_are_swept() {
        let tmp = scratch_dir().join(format!("sweep-{}", uuid::Uuid::new_v4()));
        // No process id in its name, so only the age rule applies.
        let run = tmp.join(format!("{PREFIX}earlier"));
        let other = tmp.join("someone-elses");
        std::fs::create_dir_all(run.join("db")).unwrap();
        std::fs::create_dir_all(&other).unwrap();

        sweep_stale(&tmp, SystemTime::now());
        assert!(run.exists(), "a recent run's folder stays");

        sweep_stale(&tmp, SystemTime::now() + STALE_AFTER * 2);
        assert!(!run.exists(), "an old run's folder goes");
        assert!(other.exists(), "anything else stays");
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn an_ended_run_folder_goes_at_once() {
        let tmp = scratch_dir().join(format!("sweep-{}", uuid::Uuid::new_v4()));
        // Above Linux's largest pid (2^22), so never a running process.
        let ended = tmp.join(format!("{PREFIX}{}-done", 5_000_000));
        let ours = tmp.join(format!("{PREFIX}{}-mine", std::process::id()));
        std::fs::create_dir_all(&ended).unwrap();
        std::fs::create_dir_all(&ours).unwrap();

        sweep_stale(&tmp, SystemTime::now());
        assert!(!ended.exists());
        assert!(ours.exists(), "this run's own folder stays");
    }
}
