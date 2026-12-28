//! From where Chromium has it on Windows (`os_settings_provider_win.cc`): the
//! registry for the apps' theme, and the system's parameters for the rest.

use ai_leash_core::browser::Look;

/// `apps_use_light`: the registry's value, if it's there. `contrast`: the
/// background of the contrast theme, `0x00BBGGRR`, if one is on. That has colours
/// of its own, whatever the apps' theme was.
fn look(apps_use_light: Option<u32>, has_animations: bool, contrast: Option<u32>) -> Look {
    Look {
        is_dark: match contrast {
            Some(background) => !is_light(background),
            None => apps_use_light == Some(0),
        },
        has_less_motion: !has_animations,
        has_more_contrast: contrast.is_some(),
    }
}

/// Microsoft's `IsColorLight`:
/// https://learn.microsoft.com/windows/apps/desktop/modernize/ui/apply-windows-themes
fn is_light(color: u32) -> bool {
    let [red, green, blue, _] = color.to_le_bytes().map(u32::from);
    5 * green + 2 * red + blue > 8 * 128
}

#[cfg(windows)]
pub use reader::watch;

#[cfg(windows)]
mod reader {
    use super::{super::told, look};
    use ai_leash_core::browser::Look;
    use std::{cell::OnceCell, mem::size_of, ptr::null};
    use tokio::sync::watch::Receiver;
    use windows_sys::{
        core::w,
        Win32::{
            Foundation::{HWND, LPARAM, LRESULT, WPARAM},
            Graphics::Gdi::{GetSysColor, COLOR_WINDOW},
            System::LibraryLoader::GetModuleHandleW,
            UI::{
                Accessibility::{HCF_HIGHCONTRASTON, HIGHCONTRASTW},
                WindowsAndMessaging::{
                    CreateWindowExW, DefWindowProcW, DispatchMessageW, GetMessageW, RegisterClassW,
                    SystemParametersInfoW, SPI_GETCLIENTAREAANIMATION, SPI_GETHIGHCONTRAST,
                    WM_SETTINGCHANGE, WM_SYSCOLORCHANGE, WNDCLASSW,
                },
            },
        },
    };

    fn read() -> Look {
        const THEME: &str = r"Software\Microsoft\Windows\CurrentVersion\Themes\Personalize";
        let theme = windows_registry::CURRENT_USER.open(THEME);
        let apps_use_light = theme.and_then(|theme| theme.get_u32("AppsUseLightTheme"));
        // As they are when Windows doesn't say.
        let mut has_animations = 1i32;
        let mut contrast = HIGHCONTRASTW {
            cbSize: size_of::<HIGHCONTRASTW>() as u32,
            ..Default::default()
        };
        // SAFETY: each is given what it writes to: a BOOL, and the structure with
        // its size.
        let background = unsafe {
            let animations = (&raw mut has_animations).cast();
            SystemParametersInfoW(SPI_GETCLIENTAREAANIMATION, 0, animations, 0);
            let size = contrast.cbSize;
            SystemParametersInfoW(SPI_GETHIGHCONTRAST, size, (&raw mut contrast).cast(), 0);
            GetSysColor(COLOR_WINDOW)
        };
        let has_contrast = contrast.dwFlags & HCF_HIGHCONTRASTON != 0;
        look(
            apps_use_light.ok(),
            has_animations != 0,
            has_contrast.then_some(background),
        )
    }

    thread_local! {
        static AGAIN: OnceCell<Box<dyn Fn()>> = const { OnceCell::new() };
    }

    pub fn watch() -> Receiver<Look> {
        let (again, look) = told(read);
        std::thread::spawn(move || {
            AGAIN.with(|cell| cell.set(Box::new(again)).ok());
            listen();
        });
        look
    }

    /// Windows tells every window at the top level what changed, so there's one
    /// for it, which is never shown.
    fn listen() {
        let name = w!("AiLeashDesktopLook");
        // SAFETY: the class and its name live as long as the window, and `hear`
        // is only ever called on this thread.
        unsafe {
            let class = WNDCLASSW {
                lpfnWndProc: Some(hear),
                hInstance: GetModuleHandleW(null()),
                lpszClassName: name,
                ..Default::default()
            };
            RegisterClassW(&class);
            let app = class.hInstance;
            let (parent, menu) = Default::default();
            CreateWindowExW(0, name, name, 0, 0, 0, 0, 0, parent, menu, app, null());
        }
        // What changed since it was first read.
        tell();
        let mut message = Default::default();
        // SAFETY: `message` is what they write and read.
        unsafe {
            while GetMessageW(&mut message, Default::default(), 0, 0) > 0 {
                DispatchMessageW(&message);
            }
        }
    }

    fn tell() {
        AGAIN.with(|again| {
            if let Some(again) = again.get() {
                again();
            }
        });
    }

    unsafe extern "system" fn hear(window: HWND, message: u32, w: WPARAM, l: LPARAM) -> LRESULT {
        if matches!(message, WM_SETTINGCHANGE | WM_SYSCOLORCHANGE) {
            tell();
        }
        // SAFETY: passed on as it came.
        unsafe { DefWindowProcW(window, message, w, l) }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn apps_are_light_unless_windows_says_otherwise() {
        let is_dark = |value| look(value, true, None).is_dark;
        assert_eq!([None, Some(1), Some(0)].map(is_dark), [false, false, true]);
        assert_eq!(look(None, true, None), Look::default());
        assert!(look(None, false, None).has_less_motion);
    }

    #[test]
    fn a_contrast_theme_is_as_dark_as_its_background() {
        // Windows 11's Night sky, Dusk, Aquatic and Desert.
        let backgrounds = [0x000000, 0x36322D, 0x202020, 0xEFFAFF];
        let looks = backgrounds.map(|background| look(Some(1), true, Some(background)));
        assert_eq!(looks.map(|look| look.is_dark), [true, true, true, false]);
        assert!(looks.iter().all(|look| look.has_more_contrast));
        // Red comes first: this one is a light yellow, not a light blue.
        assert!(is_light(0x0000FFFF) && !is_light(0x00FF0000));
    }
}
