//! How the user has their computer look, for a browser that can't see it: one
//! without a display has no toolkit that would tell it (`launch::Way`).

use super::{cdp::Connection, ASK_AGAIN};
use serde_json::{json, Value};
use std::path::Path;

/// What the browser has to be told. The rest it sees by itself.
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
        let feature = |name: &str, value: &str| json!({ "name": name, "value": value });
        let mut features = Vec::new();
        if has_scheme {
            let scheme = if self.is_dark { "dark" } else { "light" };
            features.push(feature("prefers-color-scheme", scheme));
        }
        if self.has_less_motion {
            features.push(feature("prefers-reduced-motion", "reduce"));
        }
        if self.has_more_contrast {
            features.push(feature("prefers-contrast", "more"));
        }
        json!({ "features": features })
    }
}

/// Changes the scheme of a browser that runs, as the user would in its
/// settings: the flag it was started with can't be changed. `target` is an empty
/// page of ours to do it in.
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

/// Undoes `change_scheme`, which the browser remembers, and would go by at its
/// next start rather than by the flag.
pub fn forget_scheme(profile: &Path) {
    let path = profile.join("Default/Preferences");
    let preferences = std::fs::read(&path).ok();
    let preferences = preferences.and_then(|text| serde_json::from_slice::<Value>(&text).ok());
    let Some(mut preferences) = preferences else {
        return;
    };
    let theme = preferences.pointer_mut("/browser/theme");
    let theme = theme.and_then(Value::as_object_mut);
    if theme.is_some_and(|theme| theme.remove("color_scheme2").is_some()) {
        let _ = std::fs::write(path, preferences.to_string());
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_browser_is_told_only_what_it_would_get_wrong() {
        let plain = Look::default();
        assert_eq!(plain.media(false), json!({ "features": [] }));
        let look = Look {
            is_dark: true,
            has_less_motion: true,
            has_more_contrast: true,
        };
        let told = |has_scheme| {
            let media = look.media(has_scheme);
            let features = media["features"].as_array().unwrap().iter();
            Vec::from_iter(features.map(|f| f["value"].as_str().unwrap().to_string()))
        };
        assert_eq!(told(false), ["reduce", "more"]);
        assert_eq!(told(true), ["dark", "reduce", "more"]);
    }

    #[test]
    fn the_scheme_is_forgotten_and_nothing_else() {
        let profile = tempfile::tempdir().unwrap();
        // None yet.
        forget_scheme(profile.path());
        let path = profile.path().join("Default/Preferences");
        assert!(!path.exists());
        std::fs::create_dir(profile.path().join("Default")).unwrap();
        let kept = r#"{"a":1.5,"browser":{"theme":{"color_scheme2":2,"user_color2":3}}}"#;
        std::fs::write(&path, kept).unwrap();
        forget_scheme(profile.path());
        let left: Value = serde_json::from_slice(&std::fs::read(&path).unwrap()).unwrap();
        let expected = json!({ "a": 1.5, "browser": { "theme": { "user_color2": 3 } } });
        assert_eq!(left, expected);
    }
}
