//! What the user does over the page's picture, as the protocol's `Input`
//! commands.

use super::cdp::Connection;
use serde::Deserialize;
use serde_json::{json, Value};
use std::sync::{Arc, Mutex};
use tokio::sync::mpsc;

/// Held down, as the DOM names them.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Modifiers {
    pub alt: bool,
    pub ctrl: bool,
    pub meta: bool,
    pub shift: bool,
}

impl Modifiers {
    fn mask(self) -> u8 {
        u8::from(self.alt)
            | u8::from(self.ctrl) << 1
            | u8::from(self.meta) << 2
            | u8::from(self.shift) << 3
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum MouseAction {
    Move,
    Down,
    Up,
}

/// Where and which, from a DOM `MouseEvent`. Positions are the page's.
#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Mouse {
    pub action: MouseAction,
    pub x: f64,
    pub y: f64,
    /// `MouseEvent.button`: the one pressed or let go.
    pub button: u8,
    /// `MouseEvent.buttons`: all that are down.
    pub buttons: u8,
    /// `MouseEvent.detail`: 2 for a double click.
    pub clicks: u32,
    pub modifiers: Modifiers,
}

#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Wheel {
    pub x: f64,
    pub y: f64,
    pub delta_x: f64,
    pub delta_y: f64,
    pub modifiers: Modifiers,
}

/// A DOM `KeyboardEvent`.
#[derive(Debug, Clone, Default, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Key {
    pub is_down: bool,
    pub key: String,
    pub code: String,
    /// `KeyboardEvent.keyCode`, which is Windows's virtual key code everywhere.
    pub key_code: u32,
    pub location: u32,
    pub is_repeat: bool,
    /// AltGr, which only picks another character. Windows says Ctrl+Alt too.
    pub is_alt_graph: bool,
    pub modifiers: Modifiers,
}

#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum InputEvent {
    Mouse(Mouse),
    Wheel(Wheel),
    Key(Key),
    /// Text that comes whole: pasted, or what an input method settled on.
    Text {
        text: String,
    },
    /// What an input method shows so far; empty when it gave up.
    Composing {
        text: String,
    },
}

impl InputEvent {
    /// Whether it's the kind of thing a browser counts as the user acting.
    pub fn is_gesture(&self) -> bool {
        match self {
            Self::Mouse(mouse) => mouse.action != MouseAction::Move,
            Self::Key(key) => key.is_down,
            Self::Wheel(_) | Self::Composing { .. } => false,
            Self::Text { .. } => true,
        }
    }

    /// The same where the page has it: a page made for wide screens is shown
    /// `shrunk` to a phone's, and the protocol wants its own pixels.
    pub fn on_page(mut self, shrunk: f64) -> Self {
        let place = match &mut self {
            Self::Mouse(mouse) => Some((&mut mouse.x, &mut mouse.y)),
            Self::Wheel(wheel) => Some((&mut wheel.x, &mut wheel.y)),
            _ => None,
        };
        if let Some((x, y)) = place.filter(|_| shrunk > 0.0) {
            *x /= shrunk;
            *y /= shrunk;
        }
        self
    }

    /// One of a stream, of which only where it's got to matters.
    fn is_motion(&self) -> bool {
        match self {
            Self::Mouse(mouse) => mouse.action == MouseAction::Move,
            Self::Wheel(_) => true,
            _ => false,
        }
    }
}

/// `next` as part of `last`, when nothing is lost by it: the pointer's newest
/// place, or how far the wheel went in all.
fn join(last: &mut InputEvent, next: &InputEvent) -> bool {
    match (last, next) {
        (InputEvent::Mouse(last), InputEvent::Mouse(next))
            if last.action == MouseAction::Move && next.action == MouseAction::Move =>
        {
            *last = next.clone();
            true
        }
        (InputEvent::Wheel(last), InputEvent::Wheel(next)) if last.modifiers == next.modifiers => {
            let (delta_x, delta_y) = (last.delta_x + next.delta_x, last.delta_y + next.delta_y);
            *last = Wheel {
                delta_x,
                delta_y,
                ..next.clone()
            };
            true
        }
        _ => false,
    }
}

/// What a page let the user pick up (`Input.dragIntercepted`). The browser has
/// no real pointer to drag with, so the drag is played to the page instead.
#[derive(Debug, Default)]
pub struct Drag {
    data: Option<Value>,
    has_entered: bool,
}

pub type SharedDrag = Arc<Mutex<Drag>>;

impl Drag {
    pub fn start(&mut self, data: Value) {
        self.data = Some(data);
        self.has_entered = false;
    }

    /// The commands for `event` while something is being dragged; `None` when
    /// nothing is, or the event has nothing to do with it.
    fn commands(&mut self, event: &InputEvent) -> Option<Vec<(&'static str, Value)>> {
        let data = self.data.clone()?;
        let drag = |kind: &str, mouse: &Mouse| {
            let modifiers = mouse.modifiers.mask();
            let params = json!({
                "type": kind, "x": mouse.x, "y": mouse.y, "data": data, "modifiers": modifiers,
            });
            ("Input.dispatchDragEvent", params)
        };
        match event {
            InputEvent::Mouse(mouse) if mouse.action == MouseAction::Move => {
                let kind = if self.has_entered {
                    "dragOver"
                } else {
                    "dragEnter"
                };
                self.has_entered = true;
                Some(vec![drag(kind, mouse)])
            }
            InputEvent::Mouse(mouse) if mouse.action == MouseAction::Up => {
                self.data = None;
                // Only over something it's been told about.
                let mut commands = vec![drag("dragOver", mouse), drag("drop", mouse)];
                if !self.has_entered {
                    commands.insert(0, drag("dragEnter", mouse));
                }
                commands.push(command(event));
                Some(commands)
            }
            InputEvent::Key(key) if key.is_down && key.key == "Escape" => {
                self.data = None;
                Some(vec![("Input.cancelDragging", json!({}))])
            }
            _ => None,
        }
    }
}

fn button_name(button: u8) -> &'static str {
    match button {
        0 => "left",
        1 => "middle",
        2 => "right",
        3 => "back",
        4 => "forward",
        _ => "none",
    }
}

/// The button a move drags with, from the ones held.
fn held_button(buttons: u8) -> &'static str {
    match buttons {
        b if b & 1 != 0 => "left",
        b if b & 2 != 0 => "right",
        b if b & 4 != 0 => "middle",
        _ => "none",
    }
}

/// The protocol's command for one event.
fn command(event: &InputEvent) -> (&'static str, Value) {
    match event {
        InputEvent::Mouse(mouse) => {
            let (kind, button) = match mouse.action {
                MouseAction::Move => ("mouseMoved", held_button(mouse.buttons)),
                MouseAction::Down => ("mousePressed", button_name(mouse.button)),
                MouseAction::Up => ("mouseReleased", button_name(mouse.button)),
            };
            let params = json!({
                "type": kind, "x": mouse.x, "y": mouse.y, "button": button,
                "buttons": mouse.buttons, "clickCount": mouse.clicks,
                "modifiers": mouse.modifiers.mask(),
            });
            ("Input.dispatchMouseEvent", params)
        }
        InputEvent::Wheel(wheel) => {
            let params = json!({
                "type": "mouseWheel", "x": wheel.x, "y": wheel.y,
                "deltaX": wheel.delta_x, "deltaY": wheel.delta_y,
                "modifiers": wheel.modifiers.mask(),
            });
            ("Input.dispatchMouseEvent", params)
        }
        InputEvent::Key(key) => (
            "Input.dispatchKeyEvent",
            key_params(key, cfg!(target_os = "macos")),
        ),
        InputEvent::Text { text } => ("Input.insertText", json!({ "text": text })),
        InputEvent::Composing { text } => {
            // The caret goes behind what's there so far, in UTF-16 as JS counts.
            let end = text.encode_utf16().count();
            let params = json!({ "text": text, "selectionStart": end, "selectionEnd": end });
            ("Input.imeSetComposition", params)
        }
    }
}

/// What the key types, if anything: the character is the layout's own, which
/// the browser that runs the page knows nothing of.
fn typed(key: &Key, is_mac: bool) -> Option<&str> {
    if key.key == "Enter" {
        return Some("\r");
    }
    let Modifiers {
        alt, ctrl, meta, ..
    } = key.modifiers;
    // Option picks a character on a Mac; Alt elsewhere is a shortcut.
    let is_shortcut = ctrl || meta || (alt && !is_mac);
    let is_character = key.key.chars().count() == 1;
    (is_character && (key.is_alt_graph || !is_shortcut)).then_some(&key.key)
}

fn key_params(key: &Key, is_mac: bool) -> Value {
    let mut modifiers = key.modifiers;
    if key.is_alt_graph {
        (modifiers.alt, modifiers.ctrl) = (false, false);
    }
    let text = typed(key, is_mac).filter(|_| key.is_down);
    let kind = match (key.is_down, text) {
        (true, Some(_)) => "keyDown",
        (true, None) => "rawKeyDown",
        (false, _) => "keyUp",
    };
    let mut params = json!({
        "type": kind, "key": key.key, "code": key.code, "modifiers": modifiers.mask(),
        "windowsVirtualKeyCode": key.key_code, "autoRepeat": key.is_repeat,
        // `KeyboardEvent.location`: 1 left, 2 right, 3 the number pad.
        "location": if key.location == 3 { 0 } else { key.location },
        "isKeypad": key.location == 3,
    });
    if let Some(text) = text {
        params["text"] = text.into();
        params["unmodifiedText"] = text.into();
    }
    if is_mac && key.is_down {
        let commands = mac_commands(&key.code, modifiers);
        if !commands.is_empty() {
            params["commands"] = commands.into();
        }
    }
    params
}

/// On a Mac it's the system that turns keys into editing, which a browser
/// without a window goes without. From Playwright 1.63's
/// `macEditingCommands.ts` (Apache-2.0), without the rarest.
fn mac_commands(code: &str, modifiers: Modifiers) -> &'static [&'static str] {
    let Modifiers {
        alt,
        ctrl,
        meta,
        shift,
    } = modifiers;
    match (code, ctrl, alt, meta, shift) {
        ("Backspace", false, false, false, _) => &["deleteBackward"],
        ("Backspace", false, true, false, _) => &["deleteWordBackward"],
        ("Backspace", false, false, true, _) => &["deleteToBeginningOfLine"],
        ("Delete", false, false, false, _) => &["deleteForward"],
        ("Delete", false, true, false, _) => &["deleteWordForward"],

        ("ArrowUp", false, false, false, false) => &["moveUp"],
        ("ArrowDown", false, false, false, false) => &["moveDown"],
        ("ArrowLeft", false, false, false, false) => &["moveLeft"],
        ("ArrowRight", false, false, false, false) => &["moveRight"],
        ("ArrowUp", false, false, false, true) => &["moveUpAndModifySelection"],
        ("ArrowDown", false, false, false, true) => &["moveDownAndModifySelection"],
        ("ArrowLeft", false, false, false, true) => &["moveLeftAndModifySelection"],
        ("ArrowRight", false, false, false, true) => &["moveRightAndModifySelection"],

        ("ArrowUp", false, true, false, false) => &["moveBackward", "moveToBeginningOfParagraph"],
        ("ArrowDown", false, true, false, false) => &["moveForward", "moveToEndOfParagraph"],
        ("ArrowLeft", false, true, false, false) => &["moveWordLeft"],
        ("ArrowRight", false, true, false, false) => &["moveWordRight"],
        ("ArrowUp", false, true, false, true) => &["moveParagraphBackwardAndModifySelection"],
        ("ArrowDown", false, true, false, true) => &["moveParagraphForwardAndModifySelection"],
        ("ArrowLeft", false, true, false, true) => &["moveWordLeftAndModifySelection"],
        ("ArrowRight", false, true, false, true) => &["moveWordRightAndModifySelection"],

        ("ArrowUp", false, false, true, false) => &["moveToBeginningOfDocument"],
        ("ArrowDown", false, false, true, false) => &["moveToEndOfDocument"],
        ("ArrowLeft", false, false, true, false) => &["moveToLeftEndOfLine"],
        ("ArrowRight", false, false, true, false) => &["moveToRightEndOfLine"],
        ("ArrowUp", false, false, true, true) => &["moveToBeginningOfDocumentAndModifySelection"],
        ("ArrowDown", false, false, true, true) => &["moveToEndOfDocumentAndModifySelection"],
        ("ArrowLeft", false, false, true, true) => &["moveToLeftEndOfLineAndModifySelection"],
        ("ArrowRight", false, false, true, true) => &["moveToRightEndOfLineAndModifySelection"],

        ("Home", false, false, false, false) => &["scrollToBeginningOfDocument"],
        ("End", false, false, false, false) => &["scrollToEndOfDocument"],
        ("PageUp", false, false, false, false) => &["scrollPageUp"],
        ("PageDown", false, false, false, false) => &["scrollPageDown"],
        ("Home", false, false, false, true) => &["moveToBeginningOfDocumentAndModifySelection"],
        ("End", false, false, false, true) => &["moveToEndOfDocumentAndModifySelection"],
        ("PageUp", false, false, false, true) => &["pageUpAndModifySelection"],
        ("PageDown", false, false, false, true) => &["pageDownAndModifySelection"],

        ("KeyA", true, false, false, false) => &["moveToBeginningOfParagraph"],
        ("KeyE", true, false, false, false) => &["moveToEndOfParagraph"],
        ("KeyB", true, false, false, false) => &["moveBackward"],
        ("KeyF", true, false, false, false) => &["moveForward"],
        ("KeyP", true, false, false, false) => &["moveUp"],
        ("KeyN", true, false, false, false) => &["moveDown"],
        ("KeyD", true, false, false, false) => &["deleteForward"],
        ("KeyH", true, false, false, false) => &["deleteBackward"],
        ("KeyK", true, false, false, false) => &["deleteToEndOfParagraph"],

        ("KeyA", false, false, true, false) => &["selectAll"],
        ("KeyC", false, false, true, false) => &["copy"],
        ("KeyX", false, false, true, false) => &["cut"],
        ("KeyZ", false, false, true, false) => &["undo"],
        ("KeyZ", false, false, true, true) => &["redo"],
        _ => &[],
    }
}

/// Plays what comes in to the page, in order, until the tab's end is dropped.
/// The pointer and wheel wait for the page to have dealt with the last step,
/// and what comes meanwhile is joined: a busy page gets where the pointer is,
/// not everywhere it's been. On a page that's touched (the `bool`) nothing
/// waits: once a swipe scrolls, the browser doesn't answer its moves.
pub async fn play(
    mut events: mpsc::UnboundedReceiver<(InputEvent, bool)>,
    connection: Connection,
    session: String,
    drag: SharedDrag,
) {
    let mut waiting = Vec::new();
    while events.recv_many(&mut waiting, usize::MAX).await > 0 {
        let mut joined: Vec<(InputEvent, bool)> = Vec::new();
        for (event, is_touch) in waiting.drain(..) {
            let last = joined.last_mut();
            if !last.is_some_and(|(last, _)| join(last, &event)) {
                joined.push((event, is_touch));
            }
        }
        for (event, is_touch) in joined {
            let dragging = drag.lock().unwrap().commands(&event);
            for (method, params) in dragging.unwrap_or_else(|| vec![command(&event)]) {
                if event.is_motion() && !is_touch {
                    let _ = connection.call(Some(&session), method, params).await;
                } else {
                    connection.post(Some(&session), method, params);
                }
            }
        }
    }
}

/// Plays one event, and waits until the page has dealt with it.
pub async fn play_out(
    event: &InputEvent,
    connection: &Connection,
    session: &str,
    drag: &SharedDrag,
) -> Result<(), String> {
    let dragging = drag.lock().unwrap().commands(event);
    for (method, params) in dragging.unwrap_or_else(|| vec![command(event)]) {
        connection.call(Some(session), method, params).await?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn key(name: &str, code: &str, key_code: u32) -> Key {
        Key {
            is_down: true,
            key: name.into(),
            code: code.into(),
            key_code,
            ..Key::default()
        }
    }

    const CTRL: Modifiers = Modifiers {
        alt: false,
        ctrl: true,
        meta: false,
        shift: false,
    };
    const ALT: Modifiers = Modifiers {
        alt: true,
        ctrl: false,
        meta: false,
        shift: false,
    };
    const META: Modifiers = Modifiers {
        alt: false,
        ctrl: false,
        meta: true,
        shift: false,
    };

    #[test]
    fn a_character_is_typed_with_its_text() {
        let params = key_params(&key("é", "Digit2", 50), false);
        assert_eq!(params["type"], "keyDown");
        assert_eq!(params["text"], "é");
        assert_eq!(params["code"], "Digit2");
        assert_eq!(params["windowsVirtualKeyCode"], 50);
        assert_eq!(params["modifiers"], 0);
        let shifted = Key {
            modifiers: Modifiers {
                shift: true,
                ..Default::default()
            },
            ..key("A", "KeyA", 65)
        };
        assert_eq!(key_params(&shifted, false)["text"], "A");
        assert_eq!(key_params(&shifted, false)["modifiers"], 8);
    }

    #[test]
    fn keys_that_type_nothing_go_without_text() {
        for name in ["ArrowLeft", "Escape", "Tab", "Shift", "F5", "Dead"] {
            let params = key_params(&key(name, name, 0), false);
            assert_eq!(params["type"], "rawKeyDown", "{name}");
            assert_eq!(params["text"], Value::Null, "{name}");
        }
        // It ends a line, and sends a form.
        assert_eq!(
            key_params(&key("Enter", "NumpadEnter", 13), false)["text"],
            "\r"
        );
        let up = Key {
            is_down: false,
            ..key("a", "KeyA", 65)
        };
        let params = key_params(&up, false);
        assert_eq!(
            (&params["type"], &params["text"]),
            (&"keyUp".into(), &Value::Null)
        );
    }

    #[test]
    fn a_shortcut_types_nothing_but_alt_gr_does() {
        let ctrl_b = Key {
            modifiers: CTRL,
            ..key("b", "KeyB", 66)
        };
        let params = key_params(&ctrl_b, false);
        assert_eq!(
            (&params["type"], &params["modifiers"]),
            (&"rawKeyDown".into(), &2.into())
        );
        // "@" on a German layout; Windows adds Ctrl and Alt to it.
        let at = Key {
            is_alt_graph: true,
            modifiers: Modifiers { alt: true, ..CTRL },
            ..key("@", "KeyQ", 81)
        };
        let params = key_params(&at, false);
        assert_eq!(
            (&params["text"], &params["modifiers"]),
            (&"@".into(), &0.into())
        );
        // Option+L is "@" on a German Mac.
        let option = Key {
            modifiers: ALT,
            ..key("@", "KeyL", 76)
        };
        assert_eq!(key_params(&option, true)["text"], "@");
        assert_eq!(key_params(&option, false)["text"], Value::Null);
    }

    #[test]
    fn the_number_pad_and_the_right_hand_keys_are_told_apart() {
        let pad = Key {
            location: 3,
            ..key("1", "Numpad1", 97)
        };
        let params = key_params(&pad, false);
        assert_eq!(
            (&params["isKeypad"], &params["location"]),
            (&true.into(), &0.into())
        );
        let right = Key {
            location: 2,
            ..key("Shift", "ShiftRight", 16)
        };
        let params = key_params(&right, false);
        assert_eq!(
            (&params["isKeypad"], &params["location"]),
            (&false.into(), &2.into())
        );
    }

    #[test]
    fn a_mac_gets_the_editing_its_system_would_do() {
        let copy = Key {
            modifiers: META,
            ..key("c", "KeyC", 67)
        };
        assert_eq!(key_params(&copy, true)["commands"], json!(["copy"]));
        assert_eq!(key_params(&copy, false)["commands"], Value::Null);
        assert_eq!(
            key_params(&key("c", "KeyC", 67), true)["commands"],
            Value::Null
        );
    }

    fn mouse(action: MouseAction, x: f64) -> InputEvent {
        InputEvent::Mouse(Mouse {
            action,
            x,
            y: 1.0,
            button: 0,
            buttons: 1,
            clicks: 1,
            modifiers: Modifiers::default(),
        })
    }

    fn wheel(delta_y: f64, modifiers: Modifiers) -> InputEvent {
        InputEvent::Wheel(Wheel {
            x: 0.0,
            y: 0.0,
            delta_x: 0.0,
            delta_y,
            modifiers,
        })
    }

    #[test]
    fn moves_and_scrolling_are_joined_and_presses_never() {
        let mut last = mouse(MouseAction::Move, 1.0);
        assert!(join(&mut last, &mouse(MouseAction::Move, 2.0)));
        assert_eq!(last, mouse(MouseAction::Move, 2.0));
        assert!(!join(&mut last, &mouse(MouseAction::Down, 2.0)));
        let mut last = mouse(MouseAction::Down, 1.0);
        assert!(!join(&mut last, &mouse(MouseAction::Down, 1.0)));

        let mut last = wheel(10.0, Modifiers::default());
        assert!(join(&mut last, &wheel(5.0, Modifiers::default())));
        assert_eq!(last, wheel(15.0, Modifiers::default()));
        assert!(!join(&mut last, &wheel(5.0, CTRL)));
    }

    #[test]
    fn mouse_buttons_have_their_protocol_names() {
        let (method, params) = command(&mouse(MouseAction::Move, 3.0));
        assert_eq!(method, "Input.dispatchMouseEvent");
        assert_eq!(
            (&params["type"], &params["button"]),
            (&"mouseMoved".into(), &"left".into())
        );
        assert_eq!(held_button(0), "none");
        assert_eq!(held_button(2), "right");
        assert_eq!(button_name(1), "middle");
    }

    #[test]
    fn a_drag_is_played_to_the_page() {
        let kinds = |commands: Option<Vec<(&str, Value)>>| {
            let commands = commands.unwrap_or_default().into_iter();
            Vec::from_iter(commands.map(|(_, params)| params["type"].clone()))
        };
        let mut drag = Drag::default();
        assert!(drag.commands(&mouse(MouseAction::Move, 1.0)).is_none());
        drag.start(json!({ "items": [] }));
        assert_eq!(
            kinds(drag.commands(&mouse(MouseAction::Move, 1.0))),
            ["dragEnter"]
        );
        assert_eq!(
            kinds(drag.commands(&mouse(MouseAction::Move, 2.0))),
            ["dragOver"]
        );
        assert_eq!(
            kinds(drag.commands(&mouse(MouseAction::Up, 2.0))),
            ["dragOver", "drop", "mouseReleased"]
        );
        assert!(drag.commands(&mouse(MouseAction::Move, 3.0)).is_none());
    }

    #[test]
    fn the_window_sends_them_as_the_dom_has_them() {
        let sent = json!([
            { "type": "mouse", "action": "down", "x": 1.5, "y": 2, "button": 0, "buttons": 1,
              "clicks": 2, "modifiers": { "alt": false, "ctrl": true, "meta": false, "shift": false } },
            { "type": "wheel", "x": 1, "y": 2, "deltaX": 0, "deltaY": 120,
              "modifiers": { "alt": false, "ctrl": false, "meta": false, "shift": false } },
            { "type": "key", "isDown": true, "key": "a", "code": "KeyA", "keyCode": 65,
              "location": 0, "isRepeat": false, "isAltGraph": false,
              "modifiers": { "alt": false, "ctrl": false, "meta": false, "shift": false } },
            { "type": "text", "text": "日本" },
            { "type": "composing", "text": "に" }
        ]);
        let events: Vec<InputEvent> = serde_json::from_value(sent).unwrap();
        assert_eq!(events.len(), 5);
        assert_eq!(command(&events[0]).1["clickCount"], 2);
        assert_eq!(command(&events[4]).1["selectionEnd"], 1);
        assert_eq!(
            Vec::from_iter(events.iter().map(InputEvent::is_gesture)),
            [true, false, true, true, false]
        );
    }
}
