//! A page of a size that isn't its tab's: as on a phone, a tablet or another
//! screen. What each device is and calls itself is Chrome DevTools' own list
//! (`EmulatedDevices.ts` in Chromium 158.0.8127.108, BSD), and so is what's
//! told to the page (`DeviceModeModel.ts`).

use super::View;
use chrono::Datelike;
use serde::{Deserialize, Deserializer, Serialize};
use serde_json::{json, Value};
use std::sync::OnceLock;

#[derive(Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Device {
    pub name: String,
    /// Upright, in CSS pixels.
    pub width: u32,
    pub height: u32,
    /// Its pixels per CSS pixel.
    pub scale: f64,
    /// `phone`, `tablet`, `smart-display` or `notebook`.
    pub kind: String,
    /// It lays pages out as a phone does (the viewport tag).
    pub is_mobile: bool,
    pub has_touch: bool,
    /// DevTools shows it by default.
    pub is_common: bool,
    /// With `%s` for Chrome's version. Empty: the browser's own.
    #[serde(skip_serializing)]
    user_agent: String,
    /// `Emulation.UserAgentMetadata`, which the client hints come from.
    #[serde(skip_serializing)]
    hints: Option<Value>,
}

pub fn devices() -> &'static [Device] {
    static DEVICES: OnceLock<Vec<Device>> = OnceLock::new();
    DEVICES.get_or_init(|| serde_json::from_str(include_str!("devices.json")).unwrap())
}

/// The device of this name, in any case.
pub fn device(name: &str) -> Option<&'static Device> {
    let mut all = devices().iter();
    all.find(|device| device.name.eq_ignore_ascii_case(name.trim()))
}

/// What the page is made to be on. Its size is the `View`'s.
#[derive(Debug, Clone, Copy, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Emulated {
    /// `None`: a size of the user's own.
    #[serde(default, deserialize_with = "by_name")]
    pub device: Option<&'static Device>,
    pub scale: f64,
    /// The pointer is a finger, and the page is laid out as on a phone.
    pub has_touch: bool,
}

/// A size a page was given, for the window.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PageSize {
    pub device: Option<&'static str>,
    pub width: u32,
    pub height: u32,
    pub scale: f64,
    pub has_touch: bool,
}

fn by_name<'de, D: Deserializer<'de>>(name: D) -> Result<Option<&'static Device>, D::Error> {
    let name = Option::<String>::deserialize(name)?;
    Ok(name.and_then(|name| device(&name)))
}

impl Emulated {
    fn is_mobile(self) -> bool {
        self.has_touch && self.device.is_none_or(|device| device.is_mobile)
    }

    /// Whom the browser says it is, for `Emulation.setUserAgentOverride`, or
    /// `None` for itself. `version` is Chrome's.
    fn identity(self, version: &str) -> Option<Value> {
        let (user_agent, hints) = match self.device {
            Some(device) => (device.user_agent.clone(), device.hints.clone()),
            None if self.has_touch => any_phone(chrono::Local::now().date_naive()),
            None => return None,
        };
        let user_agent = Some(user_agent).filter(|name| !name.is_empty())?;
        let mut params = json!({ "userAgent": user_agent.replace("%s", version) });
        if let Some(hints) = hints {
            params["userAgentMetadata"] = hints;
        }
        Some(params)
    }
}

/// DevTools' `getDynamicMobileUA`: the Pixel and Android most have by then.
fn any_phone(today: chrono::NaiveDate) -> (String, Option<Value>) {
    let android = today.year() - if today.month() >= 10 { 2010 } else { 2011 };
    let model = format!("Pixel {}", android - 6);
    let user_agent = format!(
        "Mozilla/5.0 (Linux; Android {android}; {model}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/%s Mobile Safari/537.36"
    );
    let hints = json!({
        "platform": "Android", "platformVersion": android.to_string(),
        "architecture": "", "model": model, "mobile": true,
    });
    (user_agent, Some(hints))
}

/// For `Emulation.setDeviceMetricsOverride`.
pub(super) fn metrics(view: View) -> Value {
    let (width, height) = (view.width.max(1), view.height.max(1));
    let Some(emulated) = view.emulated else {
        // 0: as many pixels as the browser was started for (`launch`).
        return json!({
            "width": width, "height": height, "deviceScaleFactor": 0, "mobile": false,
        });
    };
    let is_mobile = emulated.is_mobile();
    let mut metrics = json!({
        "width": width, "height": height,
        "screenWidth": width, "screenHeight": height,
        "deviceScaleFactor": emulated.scale, "mobile": is_mobile,
    });
    if is_mobile {
        let (kind, angle) = match width > height {
            true => ("landscapePrimary", 90),
            false => ("portraitPrimary", 0),
        };
        metrics["screenOrientation"] = json!({ "type": kind, "angle": angle });
    }
    metrics
}

/// DevTools' `emulateTouch`: what the user does with the mouse arrives as
/// touches. An agent's clicks stay clicks, as Playwright's do on a phone: the
/// browser only answers a press that's a touch once the page has drawn, which
/// it needn't while nobody looks. `is_driven`: it's an agent that does things.
pub(super) fn touch(emulated: Option<Emulated>, is_driven: bool) -> [(&'static str, Value); 2] {
    let is_on = emulated.is_some_and(|emulated| emulated.has_touch);
    let kind = match emulated.is_some_and(Emulated::is_mobile) {
        true => "mobile",
        false => "desktop",
    };
    [
        (
            "Emulation.setTouchEmulationEnabled",
            json!({ "enabled": is_on, "maxTouchPoints": 1 }),
        ),
        (
            "Emulation.setEmitTouchEventsForMouse",
            json!({ "enabled": is_on && !is_driven, "configuration": kind }),
        ),
    ]
}

/// Whom a page's browser says it is: the device's, else `own`, which it only
/// has to be told where it wouldn't say so by itself (`launch::identity_of`).
pub(super) fn identity(
    emulated: Option<Emulated>,
    version: &str,
    own: Option<&Value>,
) -> Option<Value> {
    let Some(mut identity) = emulated.and_then(|emulated| emulated.identity(version)) else {
        return own.cloned();
    };
    // Left out, these are the browser's, which headless are the wrong ones.
    let hints = identity.get_mut("userAgentMetadata");
    if let (Some(Value::Object(hints)), Some(own)) = (hints, own) {
        for name in ["brands", "fullVersionList", "fullVersion"] {
            let own = &own["userAgentMetadata"][name];
            if !own.is_null() {
                hints.insert(name.into(), own.clone());
            }
        }
    }
    Some(identity)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn on(name: &str) -> Emulated {
        let device = device(name).unwrap();
        Emulated {
            device: Some(device),
            scale: device.scale,
            has_touch: device.has_touch,
        }
    }

    #[test]
    fn a_device_calls_itself_what_it_is() {
        let iphone = on("iphone 16").identity("158.0.0.0").unwrap();
        let name = iphone["userAgent"].as_str().unwrap();
        assert!(name.contains("iPhone") && name.contains("Safari") && !name.contains("Chrome"));
        assert_eq!(iphone["userAgentMetadata"]["platform"], "iOS");
        let pixel = on("Pixel 9").identity("158.0.0.0").unwrap();
        let name = pixel["userAgent"].as_str().unwrap();
        assert!(name.contains("Pixel 9") && name.contains("Chrome/158.0.0.0 Mobile"));
        assert_eq!(on("Laptop with touch").identity("1"), None);
        assert!(!on("Laptop with touch").is_mobile());
    }

    #[test]
    fn a_size_of_ones_own_is_a_phone_only_with_touch() {
        let own = |has_touch| Emulated {
            device: None,
            scale: 2.0,
            has_touch,
        };
        assert_eq!(own(false).identity("1"), None);
        assert!(own(true).identity("1").is_some());
        let day = |y, m| chrono::NaiveDate::from_ymd_opt(y, m, 1).unwrap();
        assert!(any_phone(day(2026, 9)).0.contains("Android 15; Pixel 9"));
        assert!(any_phone(day(2026, 10)).0.contains("Android 16; Pixel 10"));
    }

    #[test]
    fn a_headless_browser_keeps_its_usual_brands() {
        let own = json!({ "userAgent": "x", "userAgentMetadata": { "brands": ["Brave"] } });
        let told = identity(Some(on("Pixel 9")), "1", Some(&own)).unwrap();
        assert_eq!(told["userAgentMetadata"]["brands"], json!(["Brave"]));
        assert_eq!(told["userAgentMetadata"]["model"], "Pixel 9");
        assert_eq!(identity(None, "1", Some(&own)), Some(own));
        assert_eq!(identity(None, "1", None), None);
    }
}
