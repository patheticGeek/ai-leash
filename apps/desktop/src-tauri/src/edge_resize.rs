//! Resizing the undecorated window by its edges, on Linux. Tauri does this
//! itself (tauri-runtime-wry's `undecorated_resizing`), except when the window
//! can hold several webviews, as ours can for the Browser tab. This does the
//! same, and goes on every webview: the one at the edge gets the pointer.

use gtk::{
    gdk::{Cursor, CursorType, EventMask, EventType, Window, WindowEdge},
    glib::Propagation,
    prelude::*,
};
use webkit2gtk::WebView;

/// How close to the edge counts, in Tauri's own units.
const INSET: i32 = 5;

/// The edge or corner at (`x`, `y`) of a window this big.
fn edge_at(x: f64, y: f64, width: f64, height: f64, inset: f64) -> Option<WindowEdge> {
    let (left, right) = (x < inset, x >= width - inset);
    let (top, bottom) = (y < inset, y >= height - inset);
    Some(match (left, right, top, bottom) {
        (true, _, true, _) => WindowEdge::NorthWest,
        (_, true, true, _) => WindowEdge::NorthEast,
        (true, _, _, true) => WindowEdge::SouthWest,
        (_, true, _, true) => WindowEdge::SouthEast,
        (true, ..) => WindowEdge::West,
        (_, true, ..) => WindowEdge::East,
        (_, _, true, _) => WindowEdge::North,
        (_, _, _, true) => WindowEdge::South,
        _ => return None,
    })
}

fn cursor(edge: WindowEdge) -> CursorType {
    match edge {
        WindowEdge::NorthWest => CursorType::TopLeftCorner,
        WindowEdge::NorthEast => CursorType::TopRightCorner,
        WindowEdge::SouthWest => CursorType::BottomLeftCorner,
        WindowEdge::SouthEast => CursorType::BottomRightCorner,
        WindowEdge::West => CursorType::LeftSide,
        WindowEdge::East => CursorType::RightSide,
        WindowEdge::North => CursorType::TopSide,
        _ => CursorType::BottomSide,
    }
}

/// The window `webview` is in and its edge under the pointer, when dragging
/// there would resize it.
fn edge_under(webview: &WebView, (root_x, root_y): (f64, f64)) -> Option<(Window, WindowEdge)> {
    let toplevel = webview.toplevel()?.downcast::<gtk::Window>().ok()?;
    if toplevel.is_decorated() || !toplevel.is_resizable() || toplevel.is_maximized() {
        return None;
    }
    let window = toplevel.window()?;
    let (left, top) = window.position();
    let edge = edge_at(
        root_x - f64::from(left),
        root_y - f64::from(top),
        f64::from(window.width()),
        f64::from(window.height()),
        f64::from(window.scale_factor() * INSET),
    )?;
    Some((window, edge))
}

pub fn attach(webview: &WebView) {
    webview.add_events(
        EventMask::POINTER_MOTION_MASK
            | EventMask::BUTTON1_MOTION_MASK
            | EventMask::BUTTON_PRESS_MASK
            | EventMask::TOUCH_MASK,
    );
    webview.connect_motion_notify_event(|webview, event| {
        let Some((_, edge)) = edge_under(webview, event.root()) else {
            return Propagation::Proceed;
        };
        if let Some(window) = webview.window() {
            let cursor = Cursor::for_display(&window.display(), cursor(edge));
            window.set_cursor(cursor.as_ref());
        }
        Propagation::Stop
    });
    webview.connect_button_press_event(|webview, event| {
        if event.button() != 1 {
            return Propagation::Proceed;
        }
        let (x, y) = event.root();
        let Some((window, edge)) = edge_under(webview, (x, y)) else {
            return Propagation::Proceed;
        };
        window.begin_resize_drag(edge, 1, x as i32, y as i32, event.time());
        // The page doesn't get a click meant for the edge.
        Propagation::Stop
    });
    webview.connect_touch_event(|webview, event| {
        // Once per touch: asking again with a serial the compositor has
        // already used can crash the session.
        if event.event_type() != EventType::TouchBegin {
            return Propagation::Proceed;
        }
        let (Some((x, y)), Some(device)) = (event.root_coords(), event.device()) else {
            return Propagation::Proceed;
        };
        if let Some((window, edge)) = edge_under(webview, (x, y)) {
            window.begin_resize_drag_for_device(edge, &device, 0, x as i32, y as i32, event.time());
        }
        Propagation::Proceed
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn edges_and_corners_are_the_outer_pixels() {
        let at = |x, y| edge_at(x, y, 1000.0, 600.0, 5.0);
        assert_eq!(at(500.0, 300.0), None);
        assert_eq!(at(5.0, 5.0), None);
        assert_eq!(at(994.9, 300.0), None);
        assert_eq!(at(4.9, 300.0), Some(WindowEdge::West));
        assert_eq!(at(995.0, 300.0), Some(WindowEdge::East));
        assert_eq!(at(500.0, 0.0), Some(WindowEdge::North));
        assert_eq!(at(500.0, 599.0), Some(WindowEdge::South));
        assert_eq!(at(0.0, 0.0), Some(WindowEdge::NorthWest));
        assert_eq!(at(999.0, 0.0), Some(WindowEdge::NorthEast));
        assert_eq!(at(0.0, 599.0), Some(WindowEdge::SouthWest));
        assert_eq!(at(999.0, 599.0), Some(WindowEdge::SouthEast));
    }
}
