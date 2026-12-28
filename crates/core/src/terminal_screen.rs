//! What a shell shows, as the host keeps it: an emulator
//! (`alacritty_terminal`) takes in all the shell says, so that any client can be
//! given the screen at any time, and it can be saved for after a restart.
//! Replaying the raw output instead misplaces its cursor moves at another size
//! (prompt themes redraw with them), and the erases that follow wipe the lines
//! above.
//!
//! The screen goes to a client as escape sequences (`snapshot`). What a program
//! asks its terminal is answered by the client that shows it, not here.

use crate::bg_terminals::plain_text;
use alacritty_terminal::event::{Event, EventListener};
use alacritty_terminal::grid::{Dimensions, Grid, GridCell};
use alacritty_terminal::index::{Column, Line};
use alacritty_terminal::term::cell::{Cell, Flags, Hyperlink};
use alacritty_terminal::term::{Config, Term, TermMode, MIN_COLUMNS};
use alacritty_terminal::vte::ansi::{Color, NamedColor, Processor};
use std::fmt::Write;
use std::sync::{Arc, Mutex};

/// The title a program set (OSC 0 or 2).
#[derive(Clone, Default)]
struct Title(Arc<Mutex<Option<String>>>);

impl EventListener for Title {
    fn send_event(&self, event: Event) {
        let title = match event {
            Event::Title(title) => Some(title.trim().to_string()).filter(|t| !t.is_empty()),
            Event::ResetTitle => None,
            _ => return,
        };
        *self.0.lock().unwrap() = title;
    }
}

struct Size {
    cols: usize,
    rows: usize,
}

impl Size {
    fn new((cols, rows): (u16, u16)) -> Self {
        Self {
            cols: usize::from(cols).max(MIN_COLUMNS),
            rows: usize::from(rows).max(1),
        }
    }
}

impl Dimensions for Size {
    fn total_lines(&self) -> usize {
        self.rows
    }

    fn screen_lines(&self) -> usize {
        self.rows
    }

    fn columns(&self) -> usize {
        self.cols
    }
}

pub struct Screen {
    term: Term<Title>,
    parser: Processor,
    title: Title,
    scrollback: usize,
}

fn config(scrollback: usize) -> Config {
    Config {
        scrolling_history: scrollback,
        ..Config::default()
    }
}

impl Screen {
    /// `scrollback`: how many lines above the screen are kept.
    pub fn new(size: (u16, u16), scrollback: usize) -> Self {
        let title = Title::default();
        let term = Term::new(config(scrollback), &Size::new(size), title.clone());
        Self {
            term,
            parser: Processor::new(),
            title,
            scrollback,
        }
    }

    /// A line feed returns the cursor too, as the clients' terminals have it
    /// (xterm's `convertEol`).
    pub fn feed(&mut self, bytes: &[u8]) {
        for (i, piece) in bytes.split(|&byte| byte == b'\n').enumerate() {
            if i > 0 {
                self.parser.advance(&mut self.term, b"\r\n");
            }
            self.parser.advance(&mut self.term, piece);
        }
    }

    pub fn resize(&mut self, size: (u16, u16)) {
        self.term.resize(Size::new(size));
    }

    pub fn set_scrollback(&mut self, scrollback: usize) {
        if scrollback != self.scrollback {
            self.scrollback = scrollback;
            self.term.set_options(config(scrollback));
        }
    }

    pub fn title(&self) -> Option<String> {
        self.title.0.lock().unwrap().clone()
    }

    /// Reads the primary screen, which a full-screen program has put aside.
    fn with_primary<R>(&mut self, read: impl FnOnce(&Grid<Cell>) -> R) -> R {
        if !self.term.mode().contains(TermMode::ALT_SCREEN) {
            return read(self.term.grid());
        }
        // Back to it and away again, which empties the other screen.
        let alternate = self.term.grid().clone();
        self.term.swap_alt();
        let result = read(self.term.grid());
        self.term.swap_alt();
        *self.term.grid_mut() = alternate;
        result
    }

    /// Everything it shows, to be written into an empty terminal of the same
    /// size: the scrollback, the screen, the cursor and the modes a program set.
    pub fn snapshot(&mut self) -> String {
        // What waits for the end of a synchronized update is part of it.
        self.parser.stop_sync(&mut self.term);
        let mode = *self.term.mode();
        let mut out = String::new();
        let rows = self.term.screen_lines() as i32;
        self.with_primary(|grid| {
            write_lines(&mut out, grid, rows - 1);
            write_saved_cursor(&mut out, grid);
            if mode.contains(TermMode::ALT_SCREEN) {
                // Where leaving the other screen goes back to.
                write_cursor(&mut out, grid);
            }
        });
        if mode.contains(TermMode::ALT_SCREEN) {
            out.push_str("\x1b[?1049h\x1b[H");
            write_lines(&mut out, self.term.grid(), rows - 1);
            write_saved_cursor(&mut out, self.term.grid());
        }
        let set = [
            (TermMode::APP_CURSOR, "\x1b[?1h"),
            (TermMode::APP_KEYPAD, "\x1b="),
            (TermMode::BRACKETED_PASTE, "\x1b[?2004h"),
            (TermMode::MOUSE_REPORT_CLICK, "\x1b[?1000h"),
            (TermMode::MOUSE_DRAG, "\x1b[?1002h"),
            (TermMode::MOUSE_MOTION, "\x1b[?1003h"),
            (TermMode::UTF8_MOUSE, "\x1b[?1005h"),
            (TermMode::SGR_MOUSE, "\x1b[?1006h"),
            (TermMode::FOCUS_IN_OUT, "\x1b[?1004h"),
            (TermMode::INSERT, "\x1b[4h"),
        ];
        for (flag, sequence) in set {
            if mode.contains(flag) {
                out.push_str(sequence);
            }
        }
        if !mode.contains(TermMode::LINE_WRAP) {
            out.push_str("\x1b[?7l");
        }
        write_cursor(&mut out, self.term.grid());
        // What's typed next is drawn as what was set last.
        write_style(&mut out, &Style::of(&self.term.grid().cursor.template));
        if !mode.contains(TermMode::SHOW_CURSOR) {
            out.push_str("\x1b[?25l");
        }
        out
    }

    /// What it shows as plain text, for an agent to read: the scrollback and
    /// the screen, then what a full-screen program draws while one is up.
    pub fn text(&mut self) -> String {
        let mut text = plain_text(self.lines().as_bytes());
        if self.term.mode().contains(TermMode::ALT_SCREEN) {
            let mut out = String::new();
            let rows = self.term.screen_lines() as i32;
            write_lines(&mut out, self.term.grid(), rows - 1);
            text.push_str("\n--- a full-screen program is on it, showing ---\n");
            text.push_str(&plain_text(out.as_bytes()));
        }
        text.trim_end().to_string()
    }

    /// Its lines with their colours and no cursor moves, for after a restart:
    /// the primary screen down to the cursor or the last line with something in
    /// it.
    pub fn lines(&mut self) -> String {
        self.parser.stop_sync(&mut self.term);
        let mut out = String::new();
        self.with_primary(|grid| {
            let cursor = grid.cursor.point.line.0;
            let mut last = grid.screen_lines() as i32 - 1;
            while last > cursor && is_blank(grid, Line(last)) {
                last -= 1;
            }
            let is_empty = grid.history_size() == 0 && last == 0 && is_blank(grid, Line(0));
            if !is_empty {
                write_lines(&mut out, grid, last);
            }
        });
        out
    }
}

fn is_blank(grid: &Grid<Cell>, line: Line) -> bool {
    (0..grid.columns()).all(|column| grid[line][Column(column)].is_empty())
}

fn write_cursor(out: &mut String, grid: &Grid<Cell>) {
    let point = grid.cursor.point;
    let _ = write!(out, "\x1b[{};{}H", point.line.0 + 1, point.column.0 + 1);
}

/// What `ESC 7` saved, which a prompt theme goes back to later.
fn write_saved_cursor(out: &mut String, grid: &Grid<Cell>) {
    let point = grid.saved_cursor.point;
    if point.line.0 > 0 || point.column.0 > 0 {
        let _ = write!(
            out,
            "\x1b[{};{}H\x1b7",
            point.line.0 + 1,
            point.column.0 + 1
        );
    }
}

/// How a cell is drawn.
#[derive(Clone, PartialEq)]
struct Style {
    fg: Color,
    bg: Color,
    flags: Flags,
    underline: Option<Color>,
}

const DRAWN: Flags = Flags::BOLD
    .union(Flags::DIM)
    .union(Flags::ITALIC)
    .union(Flags::ALL_UNDERLINES)
    .union(Flags::INVERSE)
    .union(Flags::HIDDEN)
    .union(Flags::STRIKEOUT);

impl Style {
    fn of(cell: &Cell) -> Self {
        Self {
            fg: cell.fg,
            bg: cell.bg,
            flags: cell.flags & DRAWN,
            underline: cell.underline_color(),
        }
    }

    fn plain() -> Self {
        Self::of(&Cell::default())
    }
}

/// `base`: 38 for what's drawn, 48 for what's behind, 58 for the underline.
fn write_color(out: &mut String, base: u8, color: Color) {
    let _ = match color {
        Color::Spec(rgb) => write!(out, ";{base};2;{};{};{}", rgb.r, rgb.g, rgb.b),
        Color::Indexed(index) => write!(out, ";{base};5;{index}"),
        Color::Named(name) => {
            let name = name as usize;
            match name {
                0..=7 if base != 58 => write!(out, ";{}", usize::from(base) - 8 + name),
                8..=15 if base != 58 => write!(out, ";{}", usize::from(base) + 44 + name),
                0..=15 => write!(out, ";{base};5;{name}"),
                // The terminal's own.
                _ => Ok(()),
            }
        }
    };
}

fn write_style(out: &mut String, style: &Style) {
    out.push_str("\x1b[0");
    let flags = [
        (Flags::BOLD, ";1"),
        (Flags::DIM, ";2"),
        (Flags::ITALIC, ";3"),
        (Flags::UNDERLINE, ";4"),
        (Flags::DOUBLE_UNDERLINE, ";4:2"),
        (Flags::UNDERCURL, ";4:3"),
        (Flags::DOTTED_UNDERLINE, ";4:4"),
        (Flags::DASHED_UNDERLINE, ";4:5"),
        (Flags::INVERSE, ";7"),
        (Flags::HIDDEN, ";8"),
        (Flags::STRIKEOUT, ";9"),
    ];
    for (flag, code) in flags {
        if style.flags.contains(flag) {
            out.push_str(code);
        }
    }
    if style.fg != Color::Named(NamedColor::Foreground) {
        write_color(out, 38, style.fg);
    }
    if style.bg != Color::Named(NamedColor::Background) {
        write_color(out, 48, style.bg);
    }
    if let Some(color) = style.underline {
        write_color(out, 58, color);
    }
    out.push('m');
}

fn write_link(out: &mut String, link: Option<&Hyperlink>) {
    let _ = match link {
        Some(link) => write!(out, "\x1b]8;id={};{}\x1b\\", link.id(), link.uri()),
        None => write!(out, "\x1b]8;;\x1b\\"),
    };
}

/// The grid's lines from the top of its scrollback to the screen's line `last`.
/// A line that wrapped goes on without a break, so that the terminal it's
/// written into wraps it too, and can reflow it. Each line that doesn't starts
/// plain.
fn write_lines(out: &mut String, grid: &Grid<Cell>, last: i32) {
    let columns = grid.columns();
    let mut style = Style::plain();
    let mut link: Option<Hyperlink> = None;
    for line in -(grid.history_size() as i32)..=last {
        let row = &grid[Line(line)];
        // Its next line has to follow with something for it to wrap again.
        let wraps = row[Column(columns - 1)].flags.contains(Flags::WRAPLINE)
            && line < last
            && !is_blank(grid, Line(line + 1));
        let mut length = columns;
        if !wraps {
            while length > 0 && row[Column(length - 1)].is_empty() {
                length -= 1;
            }
        }
        for column in 0..length {
            let cell = &row[Column(column)];
            let spacer = Flags::WIDE_CHAR_SPACER | Flags::LEADING_WIDE_CHAR_SPACER;
            if cell.flags.intersects(spacer) {
                continue;
            }
            let next = Style::of(cell);
            if next != style {
                write_style(out, &next);
                style = next;
            }
            let next = cell.hyperlink();
            if next != link {
                write_link(out, next.as_ref());
                link = next;
            }
            // A tab's first cell holds it; the rest are its blanks.
            out.push(if cell.c == '\t' { ' ' } else { cell.c });
            out.extend(cell.zerowidth().into_iter().flatten());
        }
        if wraps {
            continue;
        }
        if link.take().is_some() {
            write_link(out, None);
        }
        if style != Style::plain() {
            out.push_str("\x1b[0m");
            style = Style::plain();
        }
        if line < last {
            out.push_str("\r\n");
        }
    }
    if link.is_some() {
        write_link(out, None);
    }
    if style != Style::plain() {
        out.push_str("\x1b[0m");
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn screen(size: (u16, u16), said: &str) -> Screen {
        let mut screen = Screen::new(size, 100);
        screen.feed(said.as_bytes());
        screen
    }

    /// A client's terminal of the same size, given the snapshot.
    fn shown(size: (u16, u16), from: &mut Screen) -> Screen {
        screen(size, &from.snapshot())
    }

    fn cells(screen: &Screen) -> Vec<String> {
        let grid = screen.term.grid();
        let lines = -(grid.history_size() as i32)..grid.screen_lines() as i32;
        let text = |line| {
            let cells = (0..grid.columns()).map(|column| grid[Line(line)][Column(column)].c);
            cells.collect::<String>().trim_end().to_string()
        };
        lines.map(text).collect()
    }

    fn cursor(screen: &Screen) -> (i32, usize) {
        let point = screen.term.grid().cursor.point;
        (point.line.0, point.column.0)
    }

    #[test]
    fn a_snapshot_draws_the_same_screen_and_scrollback() {
        let said = "1\n2\n3\n\x1b[1;31mred\x1b[0m \x1b[4;48;2;1;2;3mon\x1b[0m 漢字\n\
                    abcdefghijklmnopqrstuvwxyz\n$ ";
        let mut from = screen((12, 4), said);
        let to = shown((12, 4), &mut from);
        assert_eq!(cells(&to), cells(&from));
        assert_eq!(cursor(&to), cursor(&from));
        let grid = to.term.grid();
        let styled: Vec<&Cell> = (-(grid.history_size() as i32)..4)
            .flat_map(|line| (0..12).map(move |column| &grid[Line(line)][Column(column)]))
            .filter(|cell| cell.c == 'r' || cell.c == 'o')
            .collect();
        assert_eq!(styled[0].fg, Color::Named(NamedColor::Red));
        assert!(styled[0].flags.contains(Flags::BOLD));
        assert!(styled[1].flags.contains(Flags::UNDERLINE));
    }

    #[test]
    fn a_long_line_reflows_where_the_snapshot_is_shown() {
        let mut from = screen((10, 4), "abcdefghijklmnopqrstuvwxy\n$ ");
        let mut to = shown((10, 4), &mut from);
        to.resize((30, 4));
        assert_eq!(cells(&to)[0], "abcdefghijklmnopqrstuvwxy");
    }

    #[test]
    fn a_full_screen_program_is_shown_with_what_it_put_aside() {
        let said = "$ vim\n\x1b[?1049h\x1b[?1000h\x1b[2J\x1b[H~ editing\n~\x1b[?25l";
        let mut from = screen((20, 4), said);
        let before = cells(&from);
        let mut to = shown((20, 4), &mut from);
        // Reading what's put aside leaves the program's screen as it was.
        assert_eq!(cells(&from), before);
        assert_eq!(cells(&to), before);
        assert_eq!(cursor(&to), cursor(&from));
        let mode = *to.term.mode();
        assert!(mode.contains(TermMode::ALT_SCREEN | TermMode::MOUSE_REPORT_CLICK));
        assert!(!mode.contains(TermMode::SHOW_CURSOR));
        // It exits: both have the shell's lines back.
        let exit = b"\x1b[?1049l$ ";
        to.feed(exit);
        from.feed(exit);
        assert_eq!(cells(&to), cells(&from));
        assert_eq!(cells(&to)[0], "$ vim");
        assert_eq!(cursor(&to), cursor(&from));
    }

    #[test]
    fn its_text_has_the_scrollback_and_a_full_screen_program() {
        let mut shell = screen((20, 3), "one\ntwo\n\x1b[31mthree\x1b[0m\nfour\n$ ");
        assert_eq!(shell.text(), "one\ntwo\nthree\nfour\n$");
        shell.feed(b"vim\n\x1b[?1049h\x1b[2J\x1b[H~ editing");
        let text = shell.text();
        assert!(text.contains("$ vim"), "{text}");
        assert!(text.ends_with("showing ---\n~ editing"), "{text}");
    }

    #[test]
    fn what_a_prompt_saved_of_the_cursor_is_shown_too() {
        let mut from = screen((20, 4), "one\n\x1b7two\nthree");
        let mut to = shown((20, 4), &mut from);
        to.feed(b"\x1b8\x1b[J$ ");
        assert_eq!(cells(&to)[..3], ["one", "$", ""]);
    }

    #[test]
    fn lines_saved_for_a_restart_leave_out_a_full_screen_program() {
        let mut from = screen((20, 4), "\x1b[32mone\x1b[0m\ntwo\n\x1b[?1049hvim");
        assert_eq!(from.lines(), "\x1b[0;32mone\x1b[0m\r\ntwo\r\n");
        assert_eq!(screen((20, 4), "").lines(), "");
    }

    #[test]
    fn keeps_the_title_a_program_set() {
        let mut titled = screen((20, 4), "\x1b]0;  build  \x07");
        assert_eq!(titled.title().as_deref(), Some("build"));
        titled.feed(b"\x1b]2;\x07");
        assert_eq!(titled.title(), None);
    }

    #[test]
    fn the_scrollback_is_as_long_as_it_is_set() {
        let mut long = screen((10, 2), &"x\n".repeat(150));
        assert_eq!(long.term.grid().history_size(), 100);
        long.set_scrollback(5);
        assert_eq!(long.term.grid().history_size(), 5);
    }
}
