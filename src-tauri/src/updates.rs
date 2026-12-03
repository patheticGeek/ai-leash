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

/// Strip a leading 'v' and split a dotted-numeric tag into integers. Each
/// component is its leading digits (so `0-beta` reads as `0`); a component
/// with none reads as zero, keeping later components in their place.
fn parse_parts(tag: &str) -> Option<Vec<u64>> {
    let raw = tag.trim().trim_start_matches('v');
    if raw.is_empty() {
        return None;
    }
    Some(
        raw.split('.')
            .map(|p| {
                let digits: String = p.chars().take_while(char::is_ascii_digit).collect();
                digits.parse().unwrap_or(0)
            })
            .collect(),
    )
}

/// Compare two dotted-numeric tags (e.g. "1.2.3" or "v1.2.3").
/// Returns true if `a` represents a strictly newer version than `b`.
fn is_newer(a: &str, b: &str) -> bool {
    let (Some(a_parts), Some(b_parts)) = (parse_parts(a), parse_parts(b)) else {
        return false;
    };
    let len = a_parts.len().max(b_parts.len());

    for i in 0..len {
        let va = a_parts.get(i).copied().unwrap_or(0);
        let vb = b_parts.get(i).copied().unwrap_or(0);
        if va != vb {
            return va > vb;
        }
    }
    false // equal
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

    is_newer(&release.tag_name, env!("CARGO_PKG_VERSION")).then_some(UpdateInfo {
        version: release.tag_name,
        url: release.html_url,
    })
}

#[cfg(test)]
mod tests {
    use super::is_newer;

    #[test]
    fn treats_tags_with_or_without_v_prefix_as_equal() {
        assert!(!is_newer("v1.2.3", "1.2.3"));
        assert!(!is_newer("1.2.3", "v1.2.3"));
    }

    #[test]
    fn detects_newer_and_older_versions() {
        assert!(is_newer("1.3.0", "1.2.3"));
        assert!(!is_newer("1.2.3", "1.3.0"));
        assert!(is_newer("2.0.0", "1.9.9"));
    }

    #[test]
    fn treats_equal_tags_as_up_to_date() {
        assert!(!is_newer("1.2.3", "1.2.3"));
    }

    #[test]
    fn returns_false_for_unparseable_parts() {
        assert!(!is_newer("v1.2.x", "1.2.3"));
    }

    #[test]
    fn reads_prerelease_suffix_as_its_leading_number() {
        assert!(!is_newer("1.2.3-beta", "1.2.3"));
        assert!(is_newer("1.2.4-rc1", "1.2.3"));
    }

    #[test]
    fn returns_false_for_empty_tag() {
        assert!(!is_newer("", "1.2.3"));
        assert!(!is_newer("v", "1.2.3"));
    }

    #[test]
    fn handles_missing_components_as_zero() {
        assert!(is_newer("1", "0.9.9"));
    }
}
