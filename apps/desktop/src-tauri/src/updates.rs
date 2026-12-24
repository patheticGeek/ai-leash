use serde::{Deserialize, Serialize};
use std::time::Duration;

/// Every app's releases, newest first. The repo's one "latest" release can't be
/// relied on: the phone app has its own releases here too.
const RELEASES_URL: &str = "https://api.github.com/repos/patheticGeek/ai-leash/releases";

/// How many pages of them to look through for a desktop release.
const MAX_PAGES: u32 = 10;

/// Where the update button sends the user: the desktop releases, rather than
/// the one that was newest when the check ran (a newer one may have shipped
/// since).
const RELEASES_PAGE: &str =
    "https://github.com/patheticGeek/ai-leash/releases?q=desktop&expanded=true";

#[derive(Debug, Deserialize)]
struct GithubRelease {
    tag_name: String,
    #[serde(default)]
    prerelease: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateInfo {
    pub version: String,
    pub url: String,
}

/// This build's number (`AI_LEASH_BUILD_NUMBER`, set in
/// `.github/workflows/build-desktop.yml` only for the push-to-master build that
/// its `release` job publishes). `None` for local, dev and PR builds, which
/// therefore never check for updates.
fn installed_build() -> Option<u64> {
    parse_build_number(option_env!("AI_LEASH_BUILD_NUMBER")?)
}

fn parse_build_number(raw: &str) -> Option<u64> {
    raw.trim().parse().ok()
}

/// The build number in a desktop release's tag: the last part of
/// `desktop-v<version>` (`desktop-v0.2.2001`), or of the `v<version>` and
/// `build-<number>-<sha>` that releases had before the phone app got its own.
/// `None` for any other tag, such as the phone app's `android-v<version>`.
fn tag_build_number(tag: &str) -> Option<u64> {
    if let Some(version) = tag.strip_prefix("desktop-v").or(tag.strip_prefix('v')) {
        let parts: Vec<&str> = version.split('.').collect();
        if parts.len() < 2 || parts.iter().any(|p| p.parse::<u64>().is_err()) {
            return None;
        }
        return parts.last()?.parse().ok();
    }
    let (number, _sha) = tag.strip_prefix("build-")?.split_once('-')?;
    number.parse().ok()
}

/// The desktop release with the highest build number, and that number. Builds
/// can finish out of order, so it isn't always the first.
fn newest_desktop_release(releases: Vec<GithubRelease>) -> Option<(u64, String)> {
    releases
        .into_iter()
        .filter(|r| !r.prerelease)
        .filter_map(|r| Some((tag_build_number(&r.tag_name)?, r.tag_name)))
        .max_by_key(|(number, _)| *number)
}

#[tauri::command]
pub async fn check_for_update() -> Option<UpdateInfo> {
    let installed = installed_build()?;
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(5))
        .user_agent(concat!("ai-leash/", env!("CARGO_PKG_VERSION")))
        .build()
        .ok()?;
    // Nearly always the first page: another is only needed when the phone app
    // had a whole page of releases since the last desktop one.
    for page in 1..=MAX_PAGES {
        let releases = client
            .get(RELEASES_URL)
            .query(&[("per_page", 30), ("page", page)])
            .send()
            .await
            .ok()?
            .error_for_status()
            .ok()?
            .json::<Vec<GithubRelease>>()
            .await
            .ok()?;
        if releases.is_empty() {
            return None;
        }
        if let Some((number, version)) = newest_desktop_release(releases) {
            return (number > installed).then(|| UpdateInfo {
                version,
                url: RELEASES_PAGE.to_string(),
            });
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::{newest_desktop_release, parse_build_number, tag_build_number, GithubRelease};

    fn newest(tags: &[&str]) -> Option<(u64, String)> {
        let release = |tag: &&str| GithubRelease {
            tag_name: tag.to_string(),
            prerelease: false,
        };
        newest_desktop_release(tags.iter().map(release).collect())
    }

    #[test]
    fn reads_build_number_from_release_tag() {
        assert_eq!(tag_build_number("desktop-v0.2.2001"), Some(2001));
        assert_eq!(tag_build_number("v0.2.635"), Some(635));
        assert_eq!(tag_build_number("build-634-9b337ad"), Some(634));
    }

    #[test]
    fn rejects_tags_not_in_a_release_format() {
        for tag in [
            "android-v0.2.9999",
            "desktop-0.2.635",
            "desktop-v635",
            "desktop-v0.2.x",
            "desktop-build-634-9b337ad",
            "v1.2.x",
            "v635",
            "0.2.635",
            "build-634",
            "build-abc-9b337ad",
            "",
        ] {
            assert_eq!(tag_build_number(tag), None, "{tag}");
        }
    }

    #[test]
    fn newest_is_the_highest_desktop_build() {
        assert_eq!(
            newest(&[
                "android-v0.2.9999",
                "desktop-v0.2.2001",
                "desktop-v0.2.2003",
                "desktop-v0.2.2002",
                "v0.2.953",
                "build-938-1061750",
            ]),
            Some((2003, "desktop-v0.2.2003".to_string()))
        );
        // Not in the order of the text.
        assert_eq!(
            newest(&["v0.2.953", "desktop-v0.2.10000", "desktop-v0.2.9999"]),
            Some((10000, "desktop-v0.2.10000".to_string()))
        );
        assert_eq!(
            newest(&["build-938-1061750", "v0.2.953", "v0.2.952"]),
            Some((953, "v0.2.953".to_string()))
        );
        assert_eq!(newest(&["android-v0.2.1", "nightly"]), None);
        assert_eq!(newest(&[]), None);
    }

    #[test]
    fn prereleases_are_not_offered() {
        let releases = serde_json::from_str(
            r#"[{"tag_name": "desktop-v0.2.2002", "prerelease": true},
                {"tag_name": "desktop-v0.2.2001", "prerelease": false}]"#,
        )
        .unwrap();
        assert_eq!(
            newest_desktop_release(releases).map(|(number, _)| number),
            Some(2001)
        );
    }

    #[test]
    fn empty_build_number_means_unpublished_build() {
        assert_eq!(parse_build_number(""), None);
        assert_eq!(parse_build_number("634"), Some(634));
    }
}
