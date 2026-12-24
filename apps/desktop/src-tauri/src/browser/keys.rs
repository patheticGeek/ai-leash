//! Which keys pressed in the page belong to the app. The page has the
//! keyboard then, so the app's own shortcuts are taken before it sees them
//! and sent to the main webview, as the DOM would name them.

use serde::Serialize;

/// One key press, from GDK.
#[derive(Debug, Clone, Copy, Default)]
pub struct Press<'a> {
    /// The keysym's name (`Page_Up`, `F5`, `k`).
    pub name: &'a str,
    /// What it types, if anything.
    pub character: Option<char>,
    /// The hardware key code: evdev's plus 8.
    pub keycode: u16,
    pub ctrl: bool,
    pub shift: bool,
    pub alt: bool,
    pub meta: bool,
    /// AltGr, which only picks another character.
    pub alt_gr: bool,
}

/// `browser://shortcut`, without the tab.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Shortcut {
    pub key: String,
    pub code: String,
    pub ctrl: bool,
    pub shift: bool,
    pub alt: bool,
    pub meta: bool,
}

/// The shortcut to send to the app instead of the page, or `None` to leave
/// the key to the page: typing, moving around, and editing text.
pub fn shortcut(press: Press) -> Option<Shortcut> {
    let key = dom_key(press)?;
    let is_function_key = is_function_key(&key);
    let has_modifier = press.ctrl || press.alt || press.meta;
    let is_typing = press.alt_gr && !press.ctrl && !press.meta;
    if !is_function_key && (!has_modifier || is_typing) {
        return None;
    }
    let code = dom_code(press.keycode).unwrap_or_default().to_string();
    if edits_text(press, &key, &code) {
        return None;
    }
    Some(Shortcut {
        key,
        code,
        ctrl: press.ctrl,
        shift: press.shift,
        alt: press.alt,
        meta: press.meta,
    })
}

fn is_function_key(key: &str) -> bool {
    key.strip_prefix('F')
        .is_some_and(|n| n.parse::<u8>().is_ok())
}

/// Copy, paste, undo and the like, and the keys that move or delete by word
/// or submit a form. With Shift only paste-as-plain-text and redo: the app
/// has ⌃⇧C and ⌃⇧A.
fn edits_text(press: Press, key: &str, code: &str) -> bool {
    if (!press.ctrl && !press.meta) || press.alt {
        return false;
    }
    if matches!(
        key,
        "ArrowLeft"
            | "ArrowRight"
            | "ArrowUp"
            | "ArrowDown"
            | "Home"
            | "End"
            | "Backspace"
            | "Delete"
            | "Insert"
            | "Enter"
    ) {
        return true;
    }
    // The physical key where the layout has no Latin letters.
    let letter = match key.chars().next() {
        Some(c) if c.is_ascii() => key.to_ascii_lowercase(),
        _ => code.strip_prefix("Key").unwrap_or("").to_ascii_lowercase(),
    };
    if press.shift {
        matches!(letter.as_str(), "v" | "z")
    } else {
        matches!(letter.as_str(), "c" | "v" | "x" | "a" | "z" | "y")
    }
}

/// `KeyboardEvent.key`; `None` for a modifier by itself and keys the app has
/// no use for.
fn dom_key(press: Press) -> Option<String> {
    let named = match press.name {
        "Left" | "KP_Left" => "ArrowLeft",
        "Right" | "KP_Right" => "ArrowRight",
        "Up" | "KP_Up" => "ArrowUp",
        "Down" | "KP_Down" => "ArrowDown",
        "Home" | "KP_Home" => "Home",
        "End" | "KP_End" => "End",
        "Page_Up" | "KP_Page_Up" => "PageUp",
        "Page_Down" | "KP_Page_Down" => "PageDown",
        "Insert" | "KP_Insert" => "Insert",
        "Delete" | "KP_Delete" => "Delete",
        "BackSpace" => "Backspace",
        "Return" | "KP_Enter" | "ISO_Enter" => "Enter",
        "Tab" | "ISO_Left_Tab" => "Tab",
        "Escape" => "Escape",
        "space" => " ",
        name if is_function_key(name) => name,
        _ => return Some(press.character.filter(|c| !c.is_control())?.to_string()),
    };
    Some(named.to_string())
}

/// `KeyboardEvent.code`: the physical key, wherever the layout puts letters.
fn dom_code(keycode: u16) -> Option<&'static str> {
    const DIGITS: [&str; 10] = [
        "Digit1", "Digit2", "Digit3", "Digit4", "Digit5", "Digit6", "Digit7", "Digit8", "Digit9",
        "Digit0",
    ];
    const TOP: [&str; 12] = [
        "KeyQ",
        "KeyW",
        "KeyE",
        "KeyR",
        "KeyT",
        "KeyY",
        "KeyU",
        "KeyI",
        "KeyO",
        "KeyP",
        "BracketLeft",
        "BracketRight",
    ];
    const HOME: [&str; 12] = [
        "KeyA",
        "KeyS",
        "KeyD",
        "KeyF",
        "KeyG",
        "KeyH",
        "KeyJ",
        "KeyK",
        "KeyL",
        "Semicolon",
        "Quote",
        "Backquote",
    ];
    const BOTTOM: [&str; 11] = [
        "Backslash",
        "KeyZ",
        "KeyX",
        "KeyC",
        "KeyV",
        "KeyB",
        "KeyN",
        "KeyM",
        "Comma",
        "Period",
        "Slash",
    ];
    const FUNCTION: [&str; 10] = ["F1", "F2", "F3", "F4", "F5", "F6", "F7", "F8", "F9", "F10"];
    let evdev = usize::from(keycode.checked_sub(8)?);
    let from = |row: &'static [&'static str], first: usize| row.get(evdev - first).copied();
    match evdev {
        1 => Some("Escape"),
        2..=11 => from(&DIGITS, 2),
        12 => Some("Minus"),
        13 => Some("Equal"),
        14 => Some("Backspace"),
        15 => Some("Tab"),
        16..=27 => from(&TOP, 16),
        28 => Some("Enter"),
        30..=41 => from(&HOME, 30),
        43..=53 => from(&BOTTOM, 43),
        57 => Some("Space"),
        59..=68 => from(&FUNCTION, 59),
        87 => Some("F11"),
        88 => Some("F12"),
        102 => Some("Home"),
        103 => Some("ArrowUp"),
        104 => Some("PageUp"),
        105 => Some("ArrowLeft"),
        106 => Some("ArrowRight"),
        107 => Some("End"),
        108 => Some("ArrowDown"),
        109 => Some("PageDown"),
        110 => Some("Insert"),
        111 => Some("Delete"),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const K: Press = Press {
        name: "k",
        character: Some('k'),
        keycode: 45,
        ctrl: false,
        shift: false,
        alt: false,
        meta: false,
        alt_gr: false,
    };

    fn letter(c: char, name: &str, keycode: u16) -> Press<'_> {
        Press {
            name,
            character: Some(c),
            keycode,
            ..K
        }
    }

    #[test]
    fn a_modified_key_goes_to_the_app() {
        let sent = shortcut(Press { ctrl: true, ..K }).unwrap();
        assert_eq!((sent.key.as_str(), sent.code.as_str()), ("k", "KeyK"));
        assert!(sent.ctrl && !sent.shift && !sent.alt && !sent.meta);
        assert!(shortcut(Press { alt: true, ..K }).is_some());
        assert!(shortcut(Press { meta: true, ..K }).is_some());
        let comma = Press {
            ctrl: true,
            ..letter(',', "comma", 59)
        };
        assert_eq!(shortcut(comma).unwrap().code, "Comma");
        let left = Press {
            name: "Left",
            character: None,
            keycode: 113,
            alt: true,
            ..K
        };
        assert_eq!(shortcut(left).unwrap().key, "ArrowLeft");
        let tab = Press {
            name: "ISO_Left_Tab",
            character: None,
            keycode: 23,
            ctrl: true,
            shift: true,
            ..K
        };
        assert_eq!(shortcut(tab).unwrap().key, "Tab");
    }

    #[test]
    fn typing_stays_in_the_page() {
        assert_eq!(shortcut(K), None);
        assert_eq!(shortcut(Press { shift: true, ..K }), None);
        for name in ["Return", "Escape", "Tab", "Left", "BackSpace"] {
            let press = Press {
                name,
                character: None,
                ..K
            };
            assert_eq!(shortcut(press), None, "{name}");
        }
        // AltGr+Q is "@" on a German layout.
        let at = Press {
            alt: true,
            alt_gr: true,
            ..letter('@', "at", 24)
        };
        assert_eq!(shortcut(at), None);
        for name in ["Control_L", "Shift_R", "Alt_L", "Super_L"] {
            let press = Press {
                name,
                character: None,
                ctrl: true,
                ..K
            };
            assert_eq!(shortcut(press), None, "{name}");
        }
    }

    #[test]
    fn editing_text_stays_in_the_page() {
        for c in ['c', 'v', 'x', 'a', 'z', 'y'] {
            let name = c.to_string();
            let press = letter(c, &name, 0);
            assert_eq!(
                shortcut(Press {
                    ctrl: true,
                    ..press
                }),
                None,
                "{c}"
            );
            assert_eq!(
                shortcut(Press {
                    meta: true,
                    ..press
                }),
                None,
                "{c}"
            );
        }
        for name in ["Left", "Home", "BackSpace", "Delete", "Return"] {
            let press = Press {
                name,
                character: None,
                ctrl: true,
                ..K
            };
            assert_eq!(shortcut(press), None, "{name}");
        }
        // The same key as "c" on a Russian layout.
        let cyrillic = Press {
            ctrl: true,
            ..letter('с', "Cyrillic_es", 54)
        };
        assert_eq!(shortcut(cyrillic), None);
    }

    #[test]
    fn with_shift_only_plain_paste_and_redo_stay() {
        let press = |c, name, keycode| Press {
            ctrl: true,
            shift: true,
            ..letter(c, name, keycode)
        };
        assert_eq!(shortcut(press('V', "V", 55)), None);
        assert_eq!(shortcut(press('Z', "Z", 52)), None);
        assert_eq!(shortcut(press('C', "C", 54)).unwrap().code, "KeyC");
        assert_eq!(shortcut(press('A', "A", 38)).unwrap().key, "A");
    }

    #[test]
    fn function_keys_go_to_the_app() {
        let f5 = Press {
            name: "F5",
            character: None,
            keycode: 71,
            ..K
        };
        let sent = shortcut(f5).unwrap();
        assert_eq!((sent.key.as_str(), sent.code.as_str()), ("F5", "F5"));
        // Not a function key: a capital F.
        assert_eq!(shortcut(letter('F', "F", 41)), None);
    }

    #[test]
    fn physical_keys_have_their_dom_names() {
        for (keycode, code) in [
            (9, "Escape"),
            (10, "Digit1"),
            (19, "Digit0"),
            (24, "KeyQ"),
            (35, "BracketRight"),
            (38, "KeyA"),
            (49, "Backquote"),
            (52, "KeyZ"),
            (61, "Slash"),
            (76, "F10"),
            (96, "F12"),
        ] {
            assert_eq!(dom_code(keycode), Some(code));
        }
        assert_eq!(dom_code(0), None);
        assert_eq!(dom_code(37), None);
        assert_eq!(dom_code(50), None);
    }
}
