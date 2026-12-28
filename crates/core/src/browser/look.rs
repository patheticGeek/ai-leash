//! How the user has their computer look, as the shell reads it, and how the
//! browser is told. It isn't left to find out by itself on any system: without a
//! display it can't (`launch::Way`).

use super::{cdp::Connection, ASK_AGAIN};
use serde_json::{json, Value};
use std::path::Path;

/// The languages, the time zone and the fonts it does see by itself.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct Look {
    pub is_dark: bool,
    pub has_less_motion: bool,
    pub has_more_contrast: bool,
}

impl Look {
    /// For `Emulation.setEmulatedMedia`. The scheme isn't in it unless there's
    /// no other way: pages would then have it in every frame, and so a dark
    /// one in a light page, which should be light.
    pub fn media(self, has_scheme: bool) -> Value {
        let choose = |is_so: bool, yes, no| if is_so { yes } else { no };
        let motion = choose(self.has_less_motion, "reduce", "no-preference");
        let contrast = choose(self.has_more_contrast, "more", "no-preference");
        let scheme = choose(self.is_dark, "dark", "light");
        let mut features = vec![
            json!({ "name": "prefers-reduced-motion", "value": motion }),
            json!({ "name": "prefers-contrast", "value": contrast }),
        ];
        if has_scheme {
            features.push(json!({ "name": "prefers-color-scheme", "value": scheme }));
        }
        json!({ "features": features })
    }
}

/// Changes the scheme of a browser that runs, as the user would in its
/// settings, which it then keeps. `target` is an empty page of ours to do it in.
pub async fn change_scheme(
    connection: &Connection,
    target: &str,
    is_dark: bool,
) -> Result<(), String> {
    const PAGE: &str = "chrome://settings/appearance";
    let page = json!({ "targetId": target, "flatten": true });
    let page = connection.call(None, "Target.attachToTarget", page).await?;
    let session = page["sessionId"].as_str();
    let to = json!({ "url": PAGE });
    connection.call(session, "Page.navigate", to).await?;
    let change = format!("({})({is_dark})", include_str!("scheme.js").trim_end());
    let change = json!({ "expression": change, "awaitPromise": true, "returnByValue": true });
    loop {
        let answer = connection.call(session, "Runtime.evaluate", change.clone());
        match answer.await {
            Ok(answer) if answer["result"]["value"] == true => return Ok(()),
            // It's still the empty page.
            Ok(answer) if answer["result"]["value"] == false => {}
            Ok(answer) => return Err(answer["exceptionDetails"]["exception"].to_string()),
            // The page made way for the next one.
            Err(e) if connection.is_gone() => return Err(e),
            Err(_) => {}
        }
        tokio::time::sleep(ASK_AGAIN).await;
    }
}

/// The scheme `change_scheme` last left in a profile: `is_dark`. The browser
/// starts with it.
pub fn kept_scheme(profile: &Path) -> Option<bool> {
    let preferences = std::fs::read(profile.join("Default/Preferences")).ok()?;
    let preferences: Value = serde_json::from_slice(&preferences).ok()?;
    // Chromium's `ThemeService::BrowserColorScheme`.
    match preferences["browser"]["theme"]["color_scheme2"].as_u64()? {
        1 => Some(false),
        2 => Some(true),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pages_are_told_the_scheme_only_when_the_browser_isnt() {
        let told = |look: Look, has_scheme| {
            let media = look.media(has_scheme);
            let features = media["features"].as_array().unwrap().iter();
            Vec::from_iter(features.map(|f| f["value"].as_str().unwrap().to_string()))
        };
        let plain = Look::default();
        assert_eq!(told(plain, false), ["no-preference", "no-preference"]);
        assert_eq!(told(plain, true)[2], "light");
        let look = Look {
            is_dark: true,
            has_less_motion: true,
            has_more_contrast: true,
        };
        assert_eq!(told(look, true), ["reduce", "more", "dark"]);
    }

    #[test]
    fn the_kept_scheme_is_read_from_the_profile() {
        let profile = tempfile::tempdir().unwrap();
        assert_eq!(kept_scheme(profile.path()), None);
        std::fs::create_dir(profile.path().join("Default")).unwrap();
        // The system's, light, dark, and never set.
        for (theme, is_dark) in [
            (r#"{"color_scheme2":0}"#, None),
            (r#"{"color_scheme2":1}"#, Some(false)),
            (r#"{"color_scheme2":2}"#, Some(true)),
            ("{}", None),
        ] {
            let preferences = format!(r#"{{"browser":{{"theme":{theme}}}}}"#);
            std::fs::write(profile.path().join("Default/Preferences"), preferences).unwrap();
            assert_eq!(kept_scheme(profile.path()), is_dark, "{theme}");
        }
    }
}
