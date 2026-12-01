use semver::Version;
use serde::{Deserialize, Serialize};
use std::time::Duration;

const LATEST_RELEASE_URL: &str =
    "https://api.github.com/repos/patheticGeek/ai-leash/releases/latest";

#[derive(Debug, Deserialize)]
struct GithubRelease {
    tag_name: String,
    html_url: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateInfo {
    pub version: String,
    pub url: String,
}

fn release_version(tag: &str) -> Option<Version> {
    Version::parse(tag.trim().trim_start_matches('v')).ok()
}

#[tauri::command]
pub async fn check_for_update() -> Option<UpdateInfo> {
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
    let current = Version::parse(env!("CARGO_PKG_VERSION")).ok()?;
    let latest = release_version(&release.tag_name)?;

    (latest > current).then_some(UpdateInfo {
        version: release.tag_name,
        url: release.html_url,
    })
}

#[cfg(test)]
mod tests {
    use super::release_version;
    use semver::Version;

    #[test]
    fn parses_release_tags_with_or_without_v_prefix() {
        assert_eq!(release_version("v1.2.3"), Some(Version::new(1, 2, 3)));
        assert_eq!(release_version("1.2.3"), Some(Version::new(1, 2, 3)));
        assert_eq!(release_version("not-semver"), None);
    }
}
