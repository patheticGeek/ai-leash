//! `@terminal:<handle>` and `@browser:<handle>` mentions in a message the user
//! sends, beside `@path` (`crate::mentions`) and `@thread:`
//! (`crate::board::thread_mentions`). The composer writes one when a terminal's
//! or a Browser tab's tab is dropped on it. A handle is the start of the
//! terminal's or tab's id.
//!
//! A terminal is one of the user's shells, an Action's output or an agent's
//! background terminal. On send, the agent gets what it shows (what
//! `read_terminal` would answer), and from then on `read_terminal` reads it for
//! that thread, but nothing types into it or stops it. A Browser tab is named to
//! the agent by its title and address, and the browser tools may drive it.
//!
//! As with the other mentions, the stored message gets a trailer for each of the
//! two (`TERMINAL_MENTIONS_OPEN`, `BROWSER_MENTIONS_OPEN`) with what was
//! mentioned, for the transcript's chips (`packages/core/src/text/mentions.ts`).
//! They go after the thread mentions' and before the file mentions'.
//!
//! The trailers are also what says a thread may read a terminal
//! (`granted`): only those of messages it was sent by the user, never one
//! another thread wrote, and none for a sub-agent, whose prompts an agent writes.

use crate::bg_terminals::{self, clean_title};
use crate::db;
use crate::run::RunHandle;
use crate::state::AppState;
use crate::tools::MAX_TOOL_OUTPUT;
use crate::{actions, commands, terminals};
use ai_leash_protocol::transcript::TabMention;
use serde::{de::DeserializeOwned, Deserialize, Serialize};
use std::path::Path;

/// Starts the stored message's trailer; the frontend splits on it.
pub const TERMINAL_MENTIONS_OPEN: &str = "\n\n<ai-leash-terminal-mentions items='";
const TERMINAL_MENTIONS_CLOSE: &str = "</ai-leash-terminal-mentions>";
/// The same for Browser tabs.
pub const BROWSER_MENTIONS_OPEN: &str = "\n\n<ai-leash-browser-mentions items='";
const BROWSER_MENTIONS_CLOSE: &str = "</ai-leash-browser-mentions>";

/// What was mentioned, by the id it has.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", content = "id", rename_all = "snake_case")]
pub enum Target {
    /// A shell, by its terminal's id.
    Shell(String),
    /// An Action's output, by the Action's id: its run in the thread's checkout.
    Action(String),
    /// An agent's background terminal.
    Background(String),
    /// A Browser tab.
    Browser(String),
}

/// One of a trailer's items.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Named {
    /// As the message has it, after the `@terminal:` or `@browser:`.
    pub handle: String,
    pub title: String,
    #[serde(flatten)]
    pub target: Target,
}

impl Named {
    pub(crate) fn is_shell(&self) -> bool {
        matches!(self.target, Target::Shell(_))
    }
}

/// One mentioned terminal or tab, resolved.
#[derive(Debug, Clone, PartialEq)]
pub struct Mention {
    pub named: Named,
    /// What the agent gets for it.
    pub context: String,
}

/// An id without what says its kind (`terminal:…`, `browser:…`).
fn bare(id: &str) -> &str {
    id.rsplit(':').next().unwrap_or(id)
}

/// Whether `handle` names the thing with this id: its whole id, or its start
/// (six characters at least, as for a thread's handle).
pub(crate) fn names(handle: &str, id: &str) -> bool {
    let (handle, id) = (handle.to_ascii_lowercase(), bare(id).to_ascii_lowercase());
    handle == id || (handle.len() >= 6 && id.starts_with(&handle))
}

/// The tokens in `message` of one of `kinds`, in order, each with its kind: `@`
/// at the start or after whitespace (as for `@path`), then the kind, a colon and
/// a handle. Punctuation after it is dropped.
pub(crate) fn tokens_of<'a>(
    message: &'a str,
    kinds: &[&'static str],
) -> Vec<(&'static str, &'a str)> {
    let mut out = vec![];
    let mut prev: Option<char> = None;
    for (i, c) in message.char_indices() {
        let starts = c == '@' && prev.is_none_or(char::is_whitespace);
        prev = Some(c);
        if !starts {
            continue;
        }
        let after = &message[i + 1..];
        let Some((kind, rest)) = kinds.iter().find_map(|kind| {
            let rest = after.strip_prefix(kind)?.strip_prefix(':')?;
            Some((*kind, rest))
        }) else {
            continue;
        };
        let word = &rest[..rest.find(char::is_whitespace).unwrap_or(rest.len())];
        let handle = word.trim_end_matches([',', '.', ';', ':', '!', '?', ')', '\'', '"']);
        let is_id = |c: char| c.is_ascii_alphanumeric() || c == '-' || c == '_';
        if !handle.is_empty() && handle.chars().all(is_id) {
            out.push((kind, handle));
        }
    }
    out
}

/// The `@terminal:` and `@browser:` tokens in `message`, in order, each with
/// whether it's a Browser tab's.
fn tokens(message: &str) -> Vec<(bool, &str)> {
    tokens_of(message, &["terminal", "browser"])
        .into_iter()
        .map(|(kind, handle)| (kind == "browser", handle))
        .collect()
}

/// The folder a thread's Actions are of.
fn root_of(state: &AppState, thread_id: &str) -> std::path::PathBuf {
    commands::get_thread_cwd(state, thread_id).unwrap_or_default()
}

/// The one terminal `handle` names, with its title: none when nothing does, or
/// more than one.
fn find_terminal(state: &AppState, root: &Path, handle: &str) -> Option<(Target, String)> {
    let mut found = Vec::new();
    for row in db::list_terminals(&state.db) {
        if names(handle, &row.id) {
            let number = row.number.map(|n| format!("Terminal {n}"));
            let title = row.name.or(row.title).filter(|t| !t.is_empty()).or(number);
            found.push((Target::Shell(row.id), title.unwrap_or("Terminal".into())));
        }
    }
    for term in state.bg_terminals.all() {
        if names(handle, &term.id) {
            let title = term.title.clone().unwrap_or_else(|| term.command.clone());
            found.push((Target::Background(term.id.clone()), title));
        }
    }
    for def in actions::load_actions(root) {
        if names(handle, &def.id) {
            found.push((Target::Action(def.id), def.name));
        }
    }
    (found.len() == 1).then(|| found.remove(0))
}

/// The one Browser tab `handle` names, with its title and address.
fn find_tab(state: &AppState, handle: &str) -> Option<(String, String, String)> {
    let tabs = state.browser.get()?.window_pages();
    let mut found = tabs.into_iter().filter(|(id, _, _)| names(handle, id));
    let tab = found.next()?;
    found.next().is_none().then_some(tab)
}

/// Every `@terminal:` and `@browser:` token in `message`, sent to `thread_id`,
/// that names a terminal or tab, each once.
pub fn resolve(state: &AppState, thread_id: &str, message: &str) -> Vec<Mention> {
    let tokens = tokens(message);
    if tokens.is_empty() {
        return Vec::new();
    }
    let root = root_of(state, thread_id);
    let mut out: Vec<Mention> = Vec::new();
    for (is_browser, handle) in tokens {
        let found = if is_browser {
            find_tab(state, handle).map(|(id, url, title)| {
                let title = clean_title(Some(&title)).or_else(|| clean_title(Some(&url)));
                let title = title.unwrap_or_else(|| "New tab".into());
                let context = tab_context(handle, &title, &url);
                (Target::Browser(id), title, context)
            })
        } else {
            find_terminal(state, &root, handle).map(|(target, title)| {
                let title = clean_title(Some(&title)).unwrap_or_else(|| "Terminal".into());
                let context = terminal_context(state, thread_id, handle, &title, &target);
                (target, title, context)
            })
        };
        let Some((target, title, context)) = found else {
            continue;
        };
        if out.iter().any(|m| m.named.target == target) {
            continue;
        }
        out.push(Mention {
            named: Named {
                handle: handle.to_string(),
                title,
                target,
            },
            context,
        });
    }
    out
}

fn tab_context(handle: &str, title: &str, url: &str) -> String {
    let address = if url.is_empty() { "no page yet" } else { url };
    format!(
        "<browser-mention handle=\"{handle}\">\n\
         The user mentioned this Browser tab as @browser:{handle}.\n\
         Title: {title}\nAddress: {address}\n\
         To use exactly this tab, call browser_tabs with action \"select\" and tab \"{handle}\"; \
         the other browser tools then act on it.\n</browser-mention>"
    )
}

fn terminal_context(
    state: &AppState,
    thread_id: &str,
    handle: &str,
    title: &str,
    target: &Target,
) -> String {
    let named = Named {
        handle: handle.to_string(),
        title: title.to_string(),
        target: target.clone(),
    };
    // What `read_terminal` answers, with its limit.
    let shown = read(state, thread_id, &named, None).unwrap_or_else(|e| e);
    let is_own = matches!(target, Target::Background(id)
        if state.bg_terminals.get(id).is_some_and(|t| t.thread_id == thread_id || t.owner_id == thread_id));
    let access = if is_own {
        ""
    } else {
        " It's read only: you can't type into it or stop it."
    };
    format!(
        "<terminal-mention handle=\"{handle}\">\n\
         The user mentioned this terminal as @terminal:{handle}. This is what it showed when \
         the message was sent; read it again with read_terminal (id \"{handle}\").{access}\n\
         {shown}\n</terminal-mention>"
    )
}

/// What `read_terminal` answers about a mentioned terminal: a status header,
/// then what it shows as plain text. Over the tool-output cap it keeps the end,
/// as for any terminal (`MAX_TOOL_OUTPUT`). `since` is a byte offset into an
/// Action's or a background terminal's output; a shell is read as its screen.
pub(crate) fn read(
    state: &AppState,
    thread_id: &str,
    named: &Named,
    since: Option<u64>,
) -> Result<String, String> {
    let Named {
        handle,
        title,
        target,
    } = named;
    match target {
        Target::Shell(id) => {
            let (status, mut text) = terminals::shown(state, id)
                .ok_or_else(|| format!("Terminal `{handle}` was closed."))?;
            let cut = bg_terminals::keep_tail(&mut text, MAX_TOOL_OUTPUT);
            let note = if cut {
                " (only the newest part is shown)"
            } else {
                ""
            };
            let text = if text.trim().is_empty() {
                "(nothing)"
            } else {
                &text
            };
            Ok(format!(
                "Terminal `{handle}` \"{title}\" (the user's shell): {status}\n\
                 Its screen and scrollback now{note}:\n---\n{text}"
            ))
        }
        Target::Action(id) => {
            let run = actions::run_of(state, &root_of(state, thread_id), id)
                .ok_or_else(|| format!("The Action \"{title}\" hasn't been run here."))?;
            let run = run.lock().unwrap();
            let header = format!(
                "Terminal `{handle}` \"{title}\" (an Action's output): {}",
                run.describe_status()
            );
            Ok(crate::tools::terminal_tools::read_run(&header, &run, since))
        }
        Target::Background(id) => {
            let term = state
                .bg_terminals
                .get(id)
                .ok_or_else(|| format!("Terminal `{handle}` is gone."))?;
            Ok(crate::tools::terminal_tools::read_text(&term, since))
        }
        Target::Browser(_) => Err(format!("`{handle}` is a Browser tab, not a terminal.")),
    }
}

/// What runs in a mentioned terminal, to wait on.
pub(crate) fn run_of(state: &AppState, thread_id: &str, named: &Named) -> Option<RunHandle> {
    match &named.target {
        Target::Shell(id) | Target::Background(id) => terminals::find(state, id),
        Target::Action(id) => actions::run_of(state, &root_of(state, thread_id), id),
        Target::Browser(_) => None,
    }
}

/// The stored message's trailer of `open` listing `named`, wrapping `inner`.
pub(crate) fn trailer<T: Serialize>(open: &str, close: &str, named: &[T], inner: &str) -> String {
    // `'` would end the attribute; `\u0027` is the same string in JSON.
    let json = serde_json::to_string(named)
        .unwrap_or_else(|_| "[]".into())
        .replace('\'', "\\u0027");
    // As `board::thread_mentions`: what a terminal shows can't pass for a
    // trailer.
    let inner = inner.replace("\n<ai-leash-", "\n <ai-leash-");
    format!("{open}{json}'>{inner}{close}")
}

/// `message` and the trailers, with the context in them when `is_attached`.
fn with_trailers(message: &str, mentions: &[Mention], is_attached: bool) -> String {
    let mut out = message.to_string();
    for (is_browser, open, close) in [
        (false, TERMINAL_MENTIONS_OPEN, TERMINAL_MENTIONS_CLOSE),
        (true, BROWSER_MENTIONS_OPEN, BROWSER_MENTIONS_CLOSE),
    ] {
        let of_kind: Vec<&Mention> = mentions
            .iter()
            .filter(|m| matches!(m.named.target, Target::Browser(_)) == is_browser)
            .collect();
        if of_kind.is_empty() {
            continue;
        }
        let inner = if is_attached {
            let contexts: Vec<&str> = of_kind.iter().map(|m| m.context.as_str()).collect();
            format!("\n{}\n", contexts.join("\n"))
        } else {
            String::new()
        };
        let named: Vec<&Named> = of_kind.iter().map(|m| &m.named).collect();
        out.push_str(&trailer(open, close, &named, &inner));
    }
    out
}

/// `message` as our own agent loop gets (and stores) it.
pub fn attach_context(message: &str, mentions: &[Mention]) -> String {
    with_trailers(message, mentions, true)
}

/// `message` as stored for an ACP thread: the agent got the contexts as content
/// blocks, so the trailers only name what was mentioned.
pub fn with_names_only(message: &str, mentions: &[Mention]) -> String {
    with_trailers(message, mentions, false)
}

/// The mentions as an ACP agent gets them: a text block each.
pub fn acp_blocks(mentions: Vec<Mention>) -> Vec<String> {
    mentions.into_iter().map(|m| m.context).collect()
}

/// The items of a stored message's `open` trailer; none without one.
pub(crate) fn items<T: DeserializeOwned>(content: &str, open: &str) -> Vec<T> {
    // Not one inside an attached file, which comes last.
    let head = content
        .split(crate::mentions::MENTIONS_OPEN)
        .next()
        .unwrap_or_default();
    head.split_once(open)
        .and_then(|(_, rest)| rest.split_once("'>"))
        .and_then(|(json, _)| serde_json::from_str(json).ok())
        .unwrap_or_default()
}

/// The terminals and the Browser tabs a stored message's trailers name, as a
/// client is told of them.
pub fn told(content: &str) -> (Vec<TabMention>, Vec<TabMention>) {
    let of = |open| {
        let named = items::<Named>(content, open).into_iter();
        let told = named.map(|n| TabMention {
            handle: n.handle,
            title: n.title,
        });
        told.collect()
    };
    (of(TERMINAL_MENTIONS_OPEN), of(BROWSER_MENTIONS_OPEN))
}

/// What the user mentioned to `thread_id` in the trailers of `open`, latest
/// last.
fn mentioned_to(state: &AppState, thread_id: &str, open: &str) -> Vec<Named> {
    if db::is_sub_agent(&state.db, thread_id) {
        return Vec::new();
    }
    let messages = db::own_messages_containing(&state.db, thread_id, open);
    let mut out: Vec<Named> = Vec::new();
    for content in messages {
        for named in items::<Named>(&content, open) {
            out.retain(|n| n.target != named.target);
            out.push(named);
        }
    }
    out
}

/// The terminals `thread_id` may read because the user mentioned them to it.
pub(crate) fn terminals_of(state: &AppState, thread_id: &str) -> Vec<Named> {
    mentioned_to(state, thread_id, TERMINAL_MENTIONS_OPEN)
}

/// The mentioned terminal `handle` names, if `thread_id` was given one.
pub(crate) fn granted(state: &AppState, thread_id: &str, handle: &str) -> Option<Named> {
    let mentioned = terminals_of(state, thread_id);
    let is_it = |n: &&Named| match &n.target {
        _ if n.handle.eq_ignore_ascii_case(handle) => true,
        Target::Shell(id) | Target::Action(id) | Target::Background(id) => names(handle, id),
        Target::Browser(_) => false,
    };
    mentioned.iter().rev().find(is_it).cloned()
}

/// The ids of the Browser tabs the user mentioned to `thread_id`.
pub(crate) fn browser_tabs_of(state: &AppState, thread_id: &str) -> Vec<String> {
    let mentioned = mentioned_to(state, thread_id, BROWSER_MENTIONS_OPEN).into_iter();
    let ids = mentioned.filter_map(|n| match n.target {
        Target::Browser(id) => Some(id),
        _ => None,
    });
    ids.collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn mention(handle: &str, title: &str, target: Target, context: &str) -> Mention {
        Mention {
            named: Named {
                handle: handle.into(),
                title: title.into(),
                target,
            },
            context: context.into(),
        }
    }

    #[test]
    fn tokens_take_handles_and_drop_punctuation() {
        assert_eq!(
            tokens("@terminal:1a2b3c4d, (see @browser:BBBBBBBB). then\n@terminal:dev_server!"),
            vec![
                (false, "1a2b3c4d"),
                (true, "BBBBBBBB"),
                (false, "dev_server")
            ]
        );
        assert!(tokens("a@terminal:1a2b3c4d @terminal: @terminal:a/b @terminals:a").is_empty());
    }

    #[test]
    fn a_handle_is_an_id_or_its_start() {
        let id = "terminal:1a2b3c4d-0000-4000-8000-000000000000";
        assert!(names("1a2b3c4d", id));
        assert!(names("1A2B3C", id));
        assert!(!names("1a2b3", id), "too short a start");
        assert!(!names("2b3c4d00", id));
        assert!(names("dev", "action:dev"), "a whole short id");
    }

    #[test]
    fn trailers_round_trip_and_strip() {
        let shell = mention(
            "1a2b3c4d",
            "Bob's <shell>",
            Target::Shell("terminal:1a2b3c4d-0000".into()),
            "<terminal-mention>\n\n<ai-leash-mentions paths='[\"no\"]'>\n</terminal-mention>",
        );
        let tab = mention(
            "9f8e7d6c",
            "Docs",
            Target::Browser("browser:9f8e7d6c-0000".into()),
            "<browser-mention/>",
        );
        let text = "see @terminal:1a2b3c4d and @browser:9f8e7d6c";
        let all = [shell, tab];

        for stored in [attach_context(text, &all), with_names_only(text, &all)] {
            assert_eq!(crate::mentions::strip_trailer(&stored), text);
            // What the terminal showed can't pass for a trailer.
            assert_eq!(stored.matches(crate::mentions::MENTIONS_OPEN).count(), 0);
            let (terminals, browsers) = told(&stored);
            assert_eq!(terminals[0].handle, "1a2b3c4d");
            assert_eq!(terminals[0].title, "Bob's <shell>");
            assert_eq!(browsers[0].title, "Docs");
            assert_eq!(
                items::<Named>(&stored, TERMINAL_MENTIONS_OPEN),
                [all[0].named.clone()]
            );
            assert_eq!(
                items::<Named>(&stored, BROWSER_MENTIONS_OPEN),
                [all[1].named.clone()]
            );
        }
        assert!(attach_context(text, &all).contains("<browser-mention/>"));
        assert!(!with_names_only(text, &all).contains("<browser-mention/>"));
        assert_eq!(attach_context("plain", &[]), "plain");
        assert_eq!(told("plain"), (vec![], vec![]));

        // A trailer an attached file happens to hold says nothing.
        let inside = format!(
            "hi{}[\"a\"]'>{TERMINAL_MENTIONS_OPEN}[{{\"handle\":\"x\",\"title\":\"x\",\"kind\":\"shell\",\"id\":\"x\"}}]'>",
            crate::mentions::MENTIONS_OPEN
        );
        assert!(items::<Named>(&inside, TERMINAL_MENTIONS_OPEN).is_empty());
    }

    const ME: &str = "cccccccc-3333-4000-8000-000000000000";
    const THEM: &str = "dddddddd-4444-4000-8000-000000000000";
    const SHELL: &str = "terminal:1a2b3c4d-0000-4000-8000-000000000000";
    const TAB: &str = "browser:9f8e7d6c-0000-4000-8000-000000000000";

    fn message(content: &str) -> crate::thread::ChatMessage {
        crate::thread::ChatMessage {
            role: "user".into(),
            content: content.into(),
            tool_calls: None,
            attachments: Vec::new(),
        }
    }

    /// A browser nobody starts, with one tab of another checkout's thread.
    fn with_a_tab(ctx: &crate::app_context::AppContext) {
        let (events, _) = tokio::sync::mpsc::unbounded_channel();
        let (_, look) = tokio::sync::watch::channel(Default::default());
        let options = crate::browser::Options {
            data_dir: crate::test_support::scratch_dir().join("no-browser"),
            own: Vec::new(),
            events,
            display: Box::new(|| None),
            look,
        };
        let browser = crate::browser::Browser::new(ctx.clone(), options);
        browser.set_tabs(vec![crate::browser::WindowTab {
            tab_id: TAB.into(),
            thread_id: THEM.into(),
            url: "http://localhost:3000/".into(),
            title: "The app".into(),
            ..Default::default()
        }]);
        let _ = ctx.state.browser.set(browser);
    }

    /// A draft's mentions are sent after AI Leash was opened again: no shell has
    /// been started since, and no page opened.
    #[test]
    fn mentions_resolve_after_a_restart() {
        let t = crate::app_context::tests::test_context();
        let ctx = &t.ctx;
        let folder = crate::test_support::scratch_dir()
            .join(format!("al-tab-mentions-restart-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&folder).unwrap();
        db::create_thread(ctx.db(), ME, folder.to_str().unwrap(), None);
        let root = root_of(&ctx.state, ME);
        db::start_terminal(ctx.db(), SHELL, Some(ME));
        db::place_terminal(ctx.db(), SHELL, root.to_str().unwrap(), 2, None);
        db::save_terminal_output(ctx.db(), SHELL, b"$ make\r\n");
        actions::create_action_tool(ctx, &root, "Dev", "true").unwrap();
        let action = actions::load_actions(&root)[0].id.clone();
        // The window tells of every saved tab, shown or not.
        with_a_tab(ctx);

        let text = format!(
            "@terminal:1a2b3c4d @terminal:{} @browser:9f8e7d6c @terminal:cafe0123",
            &action[..8]
        );
        let found = resolve(&ctx.state, ME, &text);
        let titles: Vec<&str> = found.iter().map(|m| m.named.title.as_str()).collect();
        // Not the agent's terminal, which ended with the app.
        assert_eq!(titles, ["Terminal 2", "Dev", "The app"]);
        assert!(
            found[0].context.contains("---\n$ make"),
            "{}",
            found[0].context
        );
        assert!(found[2].context.contains("Address: http://localhost:3000/"));
        let (terminals, browsers) = told(&attach_context(&text, &found));
        assert_eq!((terminals.len(), browsers.len()), (2, 1));

        // And the agent has the tab it was told of.
        let stored = message(&attach_context(&text, &found));
        db::save_message(ctx.db(), ME, root.to_str().unwrap(), &stored);
        let tabs = ctx.state.browser.get().unwrap().agent(ME);
        assert_eq!(tabs.index_of("9f8e7d6c"), Ok(0));
    }

    #[tokio::test]
    async fn a_mention_lets_its_thread_read_the_terminal_and_use_the_tab() {
        let t = crate::app_context::tests::test_context();
        let ctx = &t.ctx;
        let db = ctx.db();
        for (thread, name) in [(ME, "mine"), (THEM, "theirs")] {
            let folder = crate::test_support::scratch_dir()
                .join(format!("al-tab-mentions-{name}-{}", uuid::Uuid::new_v4()));
            std::fs::create_dir_all(&folder).unwrap();
            db::create_thread(db, thread, folder.to_str().unwrap(), None);
        }
        let root = root_of(&ctx.state, ME);
        with_a_tab(ctx);
        db::start_terminal(db, SHELL, None);
        db::place_terminal(db, SHELL, root.to_str().unwrap(), 1, None);
        db::save_terminal_output(db, SHELL, b"$ make\r\n\x1b[31mit broke\x1b[0m");
        let background = crate::bg_terminals::tests::term("cafe0123", THEM, 0, None);
        background.run.lock().unwrap().output.append(b"serving\r\n");
        ctx.state.bg_terminals.add(background);
        actions::create_action_tool(ctx, &root, "Dev", "true").unwrap();
        let action = actions::load_actions(&root)[0].id.clone();

        let backend: std::sync::Arc<dyn crate::backend::Backend> =
            std::sync::Arc::new(ctx.state.backends.lock().unwrap().default_native());
        let call = |thread: &'static str, name: &'static str, args: serde_json::Value| {
            let backend = backend.clone();
            async move {
                let caller = crate::thread_context::BackendKind::Native;
                crate::tools::execute_tool(ctx, caller, thread, thread, None, &backend, name, &args)
                    .await
                    .map(|out| out.text)
            }
        };
        let read =
            |thread, id: &str| call(thread, "read_terminal", serde_json::json!({ "id": id }));

        let text = format!(
            "see @terminal:1a2b3c4d, @terminal:cafe0123, @terminal:{} and @browser:9f8e7d6c. \
             not @terminal:99999999",
            &action[..8]
        );
        let found = resolve(&ctx.state, ME, &text);
        let titles: Vec<&str> = found.iter().map(|m| m.named.title.as_str()).collect();
        assert_eq!(titles, ["Terminal 1", "true", "Dev", "The app"]);
        assert!(
            found[0].context.contains("---\n$ make\nit broke\n"),
            "{}",
            found[0].context
        );
        assert!(found[0].context.contains("It's read only"));
        assert!(found[1].context.contains("serving"), "{}", found[1].context);
        assert!(
            found[2].context.contains("hasn't been run"),
            "{}",
            found[2].context
        );
        assert!(found[3].context.contains("Address: http://localhost:3000/"));
        assert!(found[3].context.contains("tab \"9f8e7d6c\""));

        // Naming them isn't enough: the message has to be in the thread, sent
        // by the user.
        assert!(read(ME, "1a2b3c4d").await.is_err());
        let stored = attach_context(&text, &found);
        let from_them = db::Beside {
            from_thread_id: Some(THEM),
            ..Default::default()
        };
        db::save_message_with(db, ME, root.to_str().unwrap(), &message(&stored), from_them);
        assert!(read(ME, "1a2b3c4d").await.is_err());
        let tabs = ctx.state.browser.get().unwrap().agent(ME);
        assert!(tabs.list().is_empty());

        db::save_message(db, ME, root.to_str().unwrap(), &message(&stored));
        let shell = read(ME, "@terminal:1a2b3c4d").await.unwrap();
        assert!(
            shell.starts_with("Terminal `1a2b3c4d` \"Terminal 1\" (the user's shell): not running")
        );
        assert!(shell.contains("it broke"), "{shell}");
        assert!(read(ME, "cafe0123").await.unwrap().contains("serving"));
        for (tool, args) in [
            (
                "write_terminal",
                serde_json::json!({ "id": "cafe0123", "input": "q" }),
            ),
            ("stop_terminal", serde_json::json!({ "id": "cafe0123" })),
            (
                "write_terminal",
                serde_json::json!({ "id": "1a2b3c4d", "input": "rm\n" }),
            ),
        ] {
            let refused = call(ME, tool, args).await.unwrap_err();
            assert!(refused.contains("not type into it or stop it"), "{refused}");
        }
        let listed = call(ME, "list_terminals", serde_json::json!({}))
            .await
            .unwrap();
        assert!(
            listed.contains("- Terminal `1a2b3c4d` \"Terminal 1\""),
            "{listed}"
        );

        let listed = tabs.list();
        assert_eq!(listed[0].mentioned.as_deref(), Some("9f8e7d6c"));
        assert_eq!(tabs.index_of("@browser:9f8e7d6c"), Ok(0));
        assert!(tabs.index_of("12345678").is_err());

        // Not another thread, and not a sub-agent, whose prompts an agent writes.
        assert!(read(THEM, "1a2b3c4d").await.is_err());
        let sub = "5ab5ab5a-6666-4000-8000-000000000000";
        db::record_sub_agent_started(db, sub, ME, "Look", "model", None);
        db::save_message(db, sub, root.to_str().unwrap(), &message(&stored));
        assert!(read(sub, "1a2b3c4d").await.is_err());
    }
}
