//! How the user has their Linux desktop look, for the Browser tab's browser
//! (`browser::Look`), which has no display and so doesn't know. It's what a
//! Chromium with a window goes by: the desktop's portal for the scheme and the
//! contrast, and GTK's settings for the rest, which KDE keeps up to date too.

use ai_leash_core::browser::Look;
use gtk::{
    gio::{prelude::*, BusType, DBusCallFlags, DBusProxy, DBusProxyFlags},
    glib::{MainContext, Variant, VariantTy},
    prelude::GtkSettingsExt,
};
use std::{cell::Cell, rc::Rc};
use tokio::sync::watch;

/// What the portal says of the look:
/// https://flatpak.github.io/xdg-desktop-portal/docs/doc-org.freedesktop.portal.Settings.html
const APPEARANCE: &str = "org.freedesktop.appearance";

#[derive(Clone, Copy, Default)]
struct Portal {
    /// `None` when it doesn't say.
    is_dark: Option<bool>,
    has_less_motion: bool,
    has_more_contrast: bool,
}

impl Portal {
    fn set(&mut self, key: &str, value: u32) {
        match key {
            "color-scheme" => self.is_dark = Some(value == 1),
            "reduced-motion" => self.has_less_motion = value == 1,
            "contrast" => self.has_more_contrast = value == 1,
            _ => {}
        }
    }
}

/// To be called on the main thread, before there's a window: AI Leash's own look
/// is dark, which it has GTK say for the whole app.
pub fn watch() -> watch::Receiver<Look> {
    let Some(settings) = gtk::Settings::default() else {
        return watch::channel(Look::default()).1;
    };
    let is_gtk_dark = settings.is_gtk_application_prefer_dark_theme();
    let portal = Rc::new(Cell::new(Portal::default()));
    let look = {
        let (settings, portal) = (settings.clone(), portal.clone());
        move || {
            let portal = portal.get();
            let theme = settings.gtk_theme_name().unwrap_or_default().to_lowercase();
            Look {
                is_dark: portal.is_dark.unwrap_or(is_gtk_dark),
                has_less_motion: portal.has_less_motion || !settings.is_gtk_enable_animations(),
                // As Chromium tells: `os_settings_provider_gtk.cc`.
                has_more_contrast: portal.has_more_contrast
                    || (theme.contains("high") && theme.contains("contrast")),
            }
        }
    };
    let (tx, rx) = watch::channel(look());
    let tell = Rc::new(move || {
        let look = look();
        tx.send_if_modified(|told| std::mem::replace(told, look) != look);
    });
    let changed = tell.clone();
    settings.connect_gtk_enable_animations_notify(move |_| changed());
    let changed = tell.clone();
    settings.connect_gtk_theme_name_notify(move |_| changed());
    MainContext::default().spawn_local(async move {
        if let Err(e) = follow_portal(portal, tell).await {
            eprintln!("[browser] the desktop doesn't say how it looks: {e}");
        }
    });
    rx
}

async fn follow_portal(
    portal: Rc<Cell<Portal>>,
    tell: Rc<impl Fn() + 'static>,
) -> Result<(), gtk::glib::Error> {
    let settings = DBusProxy::for_bus_future(
        BusType::Session,
        DBusProxyFlags::NONE,
        None,
        "org.freedesktop.portal.Desktop",
        "/org/freedesktop/portal/desktop",
        "org.freedesktop.portal.Settings",
    );
    let settings = settings.await?;
    let read = {
        let portal = portal.clone();
        move |key: &str, value: &Variant| {
            if let Some(value) = number(value) {
                let mut now = portal.get();
                now.set(key, value);
                portal.set(now);
            }
        }
    };
    let (heard, changed) = (read.clone(), tell.clone());
    // Before it's asked, so that no change falls in between.
    settings.connect_local("g-signal", false, move |values| {
        let (name, change) = (values[2].get::<&str>(), values[3].get::<Variant>());
        if let (Ok("SettingChanged"), Ok(change)) = (name, change) {
            if change.child_value(0).str() == Some(APPEARANCE) {
                heard(
                    change.child_value(1).str().unwrap_or_default(),
                    &change.child_value(2),
                );
                changed();
            }
        }
        None
    });
    for key in ["color-scheme", "reduced-motion", "contrast"] {
        let asked = Some((APPEARANCE, key).to_variant());
        // An error when it has no such setting.
        let answer = settings.call_future("Read", asked.as_ref(), DBusCallFlags::NONE, -1);
        if let Ok(answer) = answer.await {
            read(key, &answer.child_value(0));
        }
    }
    tell();
    // Its signals last as long as it does.
    std::mem::forget(settings);
    Ok(())
}

/// In as many variants as the portal put it in: `Read` has one more than the
/// signal.
fn number(value: &Variant) -> Option<u32> {
    if value.is_type(VariantTy::VARIANT) {
        return number(&value.child_value(0));
    }
    value.get()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_portals_numbers_are_unpacked() {
        let one = 1u32.to_variant();
        assert_eq!(number(&one), Some(1));
        assert_eq!(number(&one.to_variant().to_variant()), Some(1));
        assert_eq!(number(&"dark".to_variant()), None);
    }

    #[test]
    fn only_dark_is_dark() {
        let mut portal = Portal::default();
        assert_eq!(portal.is_dark, None);
        // No preference, dark, light.
        for (value, is_dark) in [(0, false), (1, true), (2, false)] {
            portal.set("color-scheme", value);
            assert_eq!(portal.is_dark, Some(is_dark));
        }
        portal.set("accent-color", 1);
        assert!(!portal.has_less_motion && !portal.has_more_contrast);
    }
}
