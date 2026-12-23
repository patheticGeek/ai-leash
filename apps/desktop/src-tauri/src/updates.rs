use serde::{Deserialize, Serialize};
use std::time::Duration;

const LATEST_RELEASE_URL: &str =
    "https://api.github.com/repos/patheticGeek/ai-leash/releases/latest";

/// Where the update button sends the user: GitHub's always-current redirect
/// to the newest release, rather than the specific release that was latest
/// when the check ran (a newer one may have shipped since).
const LATEST_RELEASE_PAGE: &str = "https://github.com/patheticGeek/ai-leash/releases/latest";

#[derive(Debug, Deserialize)]
struct GithubRelease {
    tag_name: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateInfo {
    pub version: String,
    pub url: String,
}

/// This build's CI run number (`AI_LEASH_BUILD_NUMBER`, set in
/// `.github/workflows/build.yml` only for the push-to-master build that the
/// `release` job publishes). `None` for local, dev and PR builds, which
/// therefore never check for updates.
fn installed_build() -> Option<u64> {
    parse_build_number(option_env!("AI_LEASH_BUILD_NUMBER")?)
}

fn parse_build_number(raw: &str) -> Option<u64> {
    raw.trim().parse().ok()
}

/// The run number in a release tag, as the `release` job in
/// `.github/workflows/build.yml` creates them: `v<version>`, whose last part
/// is the run number (`v0.2.635`), or the older `build-<run_number>-<sha>`.
fn tag_build_number(tag: &str) -> Option<u64> {
    if let Some(version) = tag.strip_prefix('v') {
        let parts: Vec<&str> = version.split('.').collect();
        if parts.len() < 2 || parts.iter().any(|p| p.parse::<u64>().is_err()) {
            return None;
        }
        return parts.last()?.parse().ok();
    }
    let (number, _sha) = tag.strip_prefix("build-")?.split_once('-')?;
    number.parse().ok()
}

/// True when `tag` is a release built from a later CI run than `installed`.
fn is_newer(tag: &str, installed: u64) -> bool {
    tag_build_number(tag).is_some_and(|latest| latest > installed)
}

#[tauri::command]
pub async fn check_for_update() -> Option<UpdateInfo> {
    let installed = installed_build()?;
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(5))
        .user_agent(concat!("ai-leash/", env!("CARGO_PKG_VERSION")))
        .build()
        .ok()?;
    let release = client
        .get(LATEST_RELEASE_URL)
        .send()
        .await
        .ok()?
        .error_for_status()
        .ok()?
        .json::<GithubRelease>()
        .await
        .ok()?;

    is_newer(&release.tag_name, installed).then_some(UpdateInfo {
        version: release.tag_name,
        url: LATEST_RELEASE_PAGE.to_string(),
    })
}

#[cfg(test)]
mod tests {
    use super::{is_newer, parse_build_number, tag_build_number};

    #[test]
    fn reads_run_number_from_release_tag() {
        assert_eq!(tag_build_number("v0.2.635"), Some(635));
        assert_eq!(tag_build_number("build-634-9b337ad"), Some(634));
    }

    #[test]
    fn rejects_tags_not_in_a_release_format() {
        assert_eq!(tag_build_number("v1.2.x"), None);
        assert_eq!(tag_build_number("v635"), None);
        assert_eq!(tag_build_number("0.2.635"), None);
        assert_eq!(tag_build_number("build-634"), None);
        assert_eq!(tag_build_number("build-abc-9b337ad"), None);
        assert_eq!(tag_build_number(""), None);
    }

    #[test]
    fn newer_only_for_a_later_run() {
        assert!(is_newer("build-635-aaaaaaa", 634));
        assert!(!is_newer("build-634-9b337ad", 634));
        assert!(!is_newer("build-631-612ba34", 634));
        assert!(is_newer("v0.2.635", 634));
        assert!(!is_newer("v0.2.634", 634));
        assert!(!is_newer("v9.9.9", 634));
    }

    #[test]
    fn empty_build_number_means_unpublished_build() {
        assert_eq!(parse_build_number(""), None);
        assert_eq!(parse_build_number("634"), Some(634));
    }
}
