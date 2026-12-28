//! Keys by name, as an agent presses them: `Enter`, `a`, `Control+Shift+K`. The
//! names, and the US keyboard they're on, are Playwright 1.66's
//! (`usKeyboardLayout.ts`, `input.ts`, Apache-2.0), without the media keys and
//! the number pad.

use super::input::{InputEvent, Key, Modifiers};

/// The code, `keyCode`, and what it gives without and with Shift.
type Cap = (&'static str, u32, &'static str, &'static str);

const NAMED: [Cap; 45] = [
    ("Escape", 27, "Escape", ""),
    ("F1", 112, "F1", ""),
    ("F2", 113, "F2", ""),
    ("F3", 114, "F3", ""),
    ("F4", 115, "F4", ""),
    ("F5", 116, "F5", ""),
    ("F6", 117, "F6", ""),
    ("F7", 118, "F7", ""),
    ("F8", 119, "F8", ""),
    ("F9", 120, "F9", ""),
    ("F10", 121, "F10", ""),
    ("F11", 122, "F11", ""),
    ("F12", 123, "F12", ""),
    ("Backquote", 192, "`", "~"),
    ("Minus", 189, "-", "_"),
    ("Equal", 187, "=", "+"),
    ("Backslash", 220, "\\", "|"),
    ("Backspace", 8, "Backspace", ""),
    ("Tab", 9, "Tab", ""),
    ("BracketLeft", 219, "[", "{"),
    ("BracketRight", 221, "]", "}"),
    ("CapsLock", 20, "CapsLock", ""),
    ("Semicolon", 186, ";", ":"),
    ("Quote", 222, "'", "\""),
    ("Enter", 13, "Enter", ""),
    ("Comma", 188, ",", "<"),
    ("Period", 190, ".", ">"),
    ("Slash", 191, "/", "?"),
    ("Space", 32, " ", ""),
    ("ContextMenu", 93, "ContextMenu", ""),
    ("PageUp", 33, "PageUp", ""),
    ("PageDown", 34, "PageDown", ""),
    ("Insert", 45, "Insert", ""),
    ("Delete", 46, "Delete", ""),
    ("Home", 36, "Home", ""),
    ("End", 35, "End", ""),
    ("ArrowLeft", 37, "ArrowLeft", ""),
    ("ArrowUp", 38, "ArrowUp", ""),
    ("ArrowRight", 39, "ArrowRight", ""),
    ("ArrowDown", 40, "ArrowDown", ""),
    ("ShiftLeft", 16, "Shift", ""),
    ("ControlLeft", 17, "Control", ""),
    ("AltLeft", 18, "Alt", ""),
    ("MetaLeft", 91, "Meta", ""),
    ("AltGraph", 225, "AltGraph", ""),
];
/// Digit1 to Digit0, with Shift.
const OVER_DIGITS: [&str; 10] = [")", "!", "@", "#", "$", "%", "^", "&", "*", "("];

/// The key called `name`, by its code or by what it gives.
fn key(name: &str) -> Option<Key> {
    let made = |code: &str, key_code: u32, key: &str| Key {
        code: code.into(),
        key_code,
        key: key.into(),
        location: u32::from(matches!(key, "Shift" | "Control" | "Alt" | "Meta")),
        ..Key::default()
    };
    if name.is_empty() {
        return None;
    }
    if let Some(letter) = name.strip_prefix("Key").or(Some(name)) {
        if let [letter] = letter.as_bytes() {
            if letter.is_ascii_alphabetic() {
                let upper = letter.to_ascii_uppercase();
                let shown = match name.len() {
                    1 => *letter,
                    _ => letter.to_ascii_lowercase(),
                };
                let code = format!("Key{}", char::from(upper));
                return Some(made(&code, upper.into(), &char::from(shown).to_string()));
            }
        }
    }
    for (digit, over) in OVER_DIGITS.iter().enumerate() {
        let (code, shown) = (format!("Digit{digit}"), digit.to_string());
        if name == code || name == shown || name == *over {
            let shown = if name == *over { over } else { shown.as_str() };
            return Some(made(&code, 48 + digit as u32, shown));
        }
    }
    let (code, key_code, plain, shifted) = NAMED
        .iter()
        .find(|(code, _, plain, shifted)| [*code, *plain].contains(&name) || name == *shifted)?;
    let shown = if name == *shifted { shifted } else { plain };
    Some(made(code, *key_code, shown))
}

/// What the key gives while Shift is held.
fn shifted(key: &str) -> Option<String> {
    let plain = |cap: &&Cap| cap.2 == key && !cap.3.is_empty();
    match key.as_bytes() {
        [letter] if letter.is_ascii_alphabetic() => Some(key.to_ascii_uppercase()),
        [digit] if digit.is_ascii_digit() => {
            Some(OVER_DIGITS[usize::from(digit - b'0')].to_string())
        }
        _ => NAMED.iter().find(plain).map(|cap| cap.3.to_string()),
    }
}

pub const MODIFIERS: [&str; 5] = ["Alt", "Control", "ControlOrMeta", "Meta", "Shift"];

/// Adds one of `MODIFIERS`, and gives its key's own name.
fn hold(modifiers: &mut Modifiers, name: &str) -> Option<&'static str> {
    let name = match name {
        "ControlOrMeta" if cfg!(target_os = "macos") => "Meta",
        "ControlOrMeta" => "Control",
        name => name,
    };
    let (held, name) = match name {
        "Alt" => (&mut modifiers.alt, "Alt"),
        "Control" => (&mut modifiers.ctrl, "Control"),
        "Meta" => (&mut modifiers.meta, "Meta"),
        "Shift" => (&mut modifiers.shift, "Shift"),
        _ => return None,
    };
    *held = true;
    Some(name)
}

/// All of them held, for a click.
pub fn held(names: &[String]) -> Result<Modifiers, String> {
    let mut modifiers = Modifiers::default();
    for name in names {
        hold(&mut modifiers, name).ok_or_else(|| unknown(name))?;
    }
    Ok(modifiers)
}

fn unknown(name: &str) -> String {
    format!("There's no key called {name:?}. Use a name such as Enter, ArrowDown, a or Control+A.")
}

/// `chord` pressed and let go: `Enter`, `Control+Shift+K`, `+`.
pub fn press(chord: &str) -> Result<Vec<InputEvent>, String> {
    // The last one can be a plus itself.
    let (before, name) = match chord.strip_suffix('+') {
        Some(before) => (before.strip_suffix('+').unwrap_or(before), "+"),
        None => chord.rsplit_once('+').unwrap_or(("", chord)),
    };
    let mut modifiers = Modifiers::default();
    let mut held = Vec::new();
    for name in before.split('+').filter(|name| !name.is_empty()) {
        let name = hold(&mut modifiers, name).ok_or_else(|| unknown(name))?;
        let key = key(name).ok_or_else(|| unknown(name))?;
        held.push(Key { modifiers, ..key });
    }
    let mut pressed = match key(name) {
        Some(key) => key,
        // On no key here, but text all the same.
        None if held.is_empty() && name.chars().count() == 1 => {
            return Ok(vec![InputEvent::Text { text: name.into() }]);
        }
        None => return Err(unknown(name)),
    };
    pressed.modifiers = modifiers;
    if modifiers.shift {
        pressed.key = shifted(&pressed.key).unwrap_or(pressed.key);
    }
    let down = |key: &Key| {
        InputEvent::Key(Key {
            is_down: true,
            ..key.clone()
        })
    };
    let mut events: Vec<_> = held.iter().map(down).collect();
    events.push(down(&pressed));
    events.push(InputEvent::Key(pressed));
    // Let go in turn, each of them no longer held by then.
    for (at, key) in held.iter().enumerate().rev() {
        let modifiers = match at {
            0 => Modifiers::default(),
            at => held[at - 1].modifiers,
        };
        let key = Key {
            modifiers,
            ..key.clone()
        };
        events.push(InputEvent::Key(key));
    }
    Ok(events)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// `+Control +a -a -Control`, with what's held at each.
    fn told(chord: &str) -> String {
        let events = press(chord).unwrap();
        let told = events.iter().map(|event| match event {
            InputEvent::Key(key) => {
                let Modifiers {
                    alt,
                    ctrl,
                    meta,
                    shift,
                } = key.modifiers;
                let mut held = String::new();
                for (is_held, letter) in [(alt, 'a'), (ctrl, 'c'), (meta, 'm'), (shift, 's')] {
                    if is_held {
                        held.push(letter);
                    }
                }
                let sign = if key.is_down { '+' } else { '-' };
                format!("{sign}{}/{}/{}/{held}", key.key, key.code, key.key_code)
            }
            InputEvent::Text { text } => format!("text {text}"),
            _ => unreachable!(),
        });
        told.collect::<Vec<_>>().join(" ")
    }

    #[test]
    fn keys_are_found_by_name_code_and_character() {
        assert_eq!(told("Enter"), "+Enter/Enter/13/ -Enter/Enter/13/");
        assert_eq!(told("a"), told("KeyA"));
        assert_eq!(told("A"), "+A/KeyA/65/ -A/KeyA/65/");
        assert_eq!(told("%"), "+%/Digit5/53/ -%/Digit5/53/");
        assert_eq!(told("7"), told("Digit7"));
        assert_eq!(told(":"), "+:/Semicolon/186/ -:/Semicolon/186/");
        assert_eq!(told("+"), "++/Equal/187/ -+/Equal/187/");
        assert_eq!(told("Space"), "+ /Space/32/ - /Space/32/");
        assert_eq!(told("é"), "text é");
    }

    #[test]
    fn chords_hold_and_let_go_in_turn() {
        assert_eq!(
            told("Control+Shift+k"),
            "+Control/ControlLeft/17/c +Shift/ShiftLeft/16/cs +K/KeyK/75/cs -K/KeyK/75/cs \
             -Shift/ShiftLeft/16/c -Control/ControlLeft/17/"
        );
        assert!(told("Control++").contains("++/Equal/187/c"));
        assert!(told("Shift+Tab").contains("+Tab/Tab/9/s"));
        assert!(told("Shift+5").contains("+%/Digit5/53/s"));
        assert!(press("Hyper+a").is_err());
        assert!(press("Entre").is_err());
        assert!(press("").is_err());
    }
}
