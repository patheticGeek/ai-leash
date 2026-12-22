//! `@thread:<handle>` thread mentions in a message the user sends, the thread
//! counterpart of `@path` file mentions (`crate::mentions`). The composer
//! writes a thread as `@thread:` and its handle (`messaging::handle`, the first
//! characters of its id). On send, every such token naming a thread other than
//! the sender, in any project or none, is resolved the way `read_thread`'s
//! `thread` is (`messaging::readable`: `send_message`'s `to`, or a
//! sub-agent's handle), and the agent gets a short summary of each
//! (`summary`): `read_thread`'s header, the thread's latest agent reply cut to a
//! budget, and how to read or message the thread (a sub-agent: that only its
//! parent can message it). Not its transcript,
//! which can be huge; `read_thread` pages through that. Our own loop gets the
//! summaries appended to the user message (`attach_context`); an ACP agent
//! gets one text content block each (`acp_blocks`, `AcpCommand::Prompt`).
//! Either way a preamble (`PREAMBLE`) heads them once, telling the agent to
//! point the user at a thread with a plain `@thread:` token, the transcript's
//! chip.
//!
//! Either way the stored message gets a trailer (`THREAD_MENTIONS_OPEN`) naming
//! the mentioned threads' full ids, for the transcript's chips
//! (`packages/core/src/text/mentions.ts`). It goes right after the text,
//! before any file mentions trailer, and `mentions::strip_trailer` strips
//! both. A token for the sender itself, or for an unknown or deleted thread,
//! stays plain text.

use super::{messaging, read_thread};
use crate::db::{self, Db, PersistedMessage};
use crate::state::AppState;
use crate::tools::MAX_TOOL_OUTPUT;

/// Starts the stored message's trailer; the frontend splits on it.
pub const THREAD_MENTIONS_OPEN: &str = "\n\n<ai-leash-thread-mentions ids='";
const THREAD_MENTIONS_CLOSE: &str = "</ai-leash-thread-mentions>";
/// The same trailer under its earlier names (`<ai-leash-chat-refs`, then
/// `<ai-leash-thread-refs`), in messages stored before the rename to thread
/// mentions; read, never written.
pub const LEGACY_THREAD_MENTIONS_OPENS: [&str; 2] = [
    "\n\n<ai-leash-chat-refs ids='",
    "\n\n<ai-leash-thread-refs ids='",
];
const TOKEN_PREFIX: &str = "thread:";
/// What a token said before the rename to threads (`@chat:<handle>`), still
/// read so an old message's mentions resolve.
const LEGACY_TOKEN_PREFIX: &str = "chat:";
/// Heads a message's summaries, once for all of them: what they are, and
/// how to point the user at a thread (a plain `@thread:` token, which the
/// transcript shows as a chip; in backticks it'd stay code).
const PREAMBLE: &str = "The user mentioned these threads; a summary of each is attached. To point \
                        the user at a thread in your reply, write @thread:<handle> as plain text, \
                        not in backticks: the app shows it as a chip.";

/// One mentioned thread, resolved.
#[derive(Debug, Clone, PartialEq)]
pub struct ThreadMention {
    /// Its full thread id.
    pub id: String,
    /// What the agent gets for it (`summary`).
    pub summary: String,
}

/// The handles of the `@thread:` tokens in `message`, in order: `@` at the
/// start or after whitespace (as for `@path`), then `thread:` and a handle of
/// hex digits and dashes. Punctuation after it is dropped ("see
/// @thread:1a2b3c4d."); anything else glued on makes it not a token.
/// An old message's `@chat:` token counts too (`LEGACY_TOKEN_PREFIX`).
fn tokens(message: &str) -> Vec<&str> {
    let mut out = vec![];
    let mut prev: Option<char> = None;
    for (i, c) in message.char_indices() {
        let starts = c == '@' && prev.is_none_or(char::is_whitespace);
        prev = Some(c);
        if !starts {
            continue;
        }
        let after = &message[i + 1..];
        let Some(rest) = after
            .strip_prefix(TOKEN_PREFIX)
            .or_else(|| after.strip_prefix(LEGACY_TOKEN_PREFIX))
        else {
            continue;
        };
        let word = &rest[..rest.find(char::is_whitespace).unwrap_or(rest.len())];
        let handle = word.trim_end_matches([',', '.', ';', ':', '!', '?', ')', '\'', '"']);
        if !handle.is_empty() && handle.chars().all(|c| c.is_ascii_hexdigit() || c == '-') {
            out.push(handle);
        }
    }
    out
}

/// Every `@thread:` token in `message` from top-level thread `from` that names
/// another thread, summarised (`summary`); each thread once.
pub fn resolve(state: &AppState, from: &str, message: &str) -> Vec<ThreadMention> {
    let now = chrono::Utc::now().timestamp();
    resolve_in(&state.db, from, message, now, |id| {
        crate::thread::is_generating(state, id)
    })
}

/// `resolve`, given the time and which threads are mid-turn.
fn resolve_in(
    db: &Db,
    from: &str,
    message: &str,
    now: i64,
    running: impl Fn(&str) -> bool,
) -> Vec<ThreadMention> {
    let viewer_root = db::get_thread(db, from)
        .map(|c| c.project_root)
        .unwrap_or_default();
    let mut budget = MAX_TOOL_OUTPUT;
    let mut out: Vec<ThreadMention> = vec![];
    for handle in tokens(message) {
        // The sender and unknown threads don't resolve (`readable` never
        // returns `from`); a deleted thread has no row.
        let Ok(target) = messaging::readable(db, from, handle) else {
            continue;
        };
        let id = target.thread_id;
        if id == from || out.iter().any(|r| r.id == id) {
            continue;
        }
        let Some(row) = db::get_thread(db, &id) else {
            continue;
        };
        let messages = db::load_messages(db, &id);
        let mut summary = read_thread::header(db, &row, &messages, &viewer_root, running(&id), now);
        summary.push_str(&latest_reply(&messages, &mut budget));
        let handle = messaging::handle(&id);
        if db::is_sub_agent(db, &id) {
            // send_message can't reach a sub-agent; only its parent can.
            summary.push_str(&format!(
                "For its full transcript, call read_thread with thread \"{handle}\". {}",
                read_thread::reach(db, from, &row, &viewer_root)
            ));
        } else {
            summary.push_str(&format!(
                "For its full transcript, call read_thread with thread \"{handle}\"; to talk to it, \
                 call send_message to \"{}\".\n",
                messaging::address(db, &id, &viewer_root)
            ));
        }
        out.push(ThreadMention {
            summary: format!(
                "<thread-mention handle=\"{handle}\">\n\
                 The user mentioned this thread as @thread:{handle}.\n{summary}</thread-mention>"
            ),
            id,
        });
    }
    out
}

/// The text of the thread's latest agent reply (its last run of agent rows
/// that has any), as a section of a summary, cut to what's left of
/// `budget` (bytes, shared by one message's mentions).
fn latest_reply(messages: &[PersistedMessage], budget: &mut usize) -> String {
    let mut replies: Vec<Vec<&str>> = vec![];
    let mut in_reply = false;
    for message in messages {
        match message.role.as_str() {
            "assistant" => {
                let text = message.content.trim();
                if !in_reply {
                    replies.push(vec![]);
                    in_reply = true;
                }
                if !text.is_empty() {
                    replies.last_mut().unwrap().push(text);
                }
            }
            "user" | "event" | "compaction" => in_reply = false,
            // Tool calls, outputs and thinking are part of the same reply.
            _ => {}
        }
    }
    let Some(reply) = replies.iter().rev().find(|r| !r.is_empty()) else {
        return "\nIt has no agent reply yet.\n\n".into();
    };
    let text = reply.join("\n\n");
    if *budget == 0 {
        return "\nIts latest reply isn't attached: this message's mentions are over their \
                size limit.\n\n"
            .into();
    }
    let mut end = text.len().min(*budget);
    while !text.is_char_boundary(end) {
        end -= 1;
    }
    *budget -= end;
    let cut = if end < text.len() {
        format!(
            "\n[… cut: only the first {} KB of this reply are attached]",
            end.div_ceil(1024)
        )
    } else {
        String::new()
    };
    format!("\nIts latest reply:\n{}{cut}\n\n", &text[..end])
}

/// The stored message's trailer naming `refs`, wrapping `inner`.
fn trailer(refs: &[ThreadMention], inner: &str) -> String {
    let ids: Vec<&str> = refs.iter().map(|r| r.id.as_str()).collect();
    // `'` would end the attribute; `\u0027` is the same string in JSON.
    let json = serde_json::to_string(&ids)
        .unwrap_or_else(|_| "[]".into())
        .replace('\'', "\\u0027");
    // A reply quoting a trailer at the start of a line would be mistaken
    // for one when the message is split; indenting it keeps it text.
    let inner = inner.replace("\n<ai-leash-", "\n <ai-leash-");
    format!("{THREAD_MENTIONS_OPEN}{json}'>{inner}{THREAD_MENTIONS_CLOSE}")
}

/// `message` as our own agent loop gets (and stores) it: the text, then the
/// mentions' summaries inside the trailer.
pub fn attach_context(message: &str, refs: &[ThreadMention]) -> String {
    if refs.is_empty() {
        return message.to_string();
    }
    let summaries: Vec<&str> = refs.iter().map(|r| r.summary.as_str()).collect();
    let inner = format!("\n{PREAMBLE}\n{}\n", summaries.join("\n"));
    format!("{message}{}", trailer(refs, &inner))
}

/// The mentions as an ACP agent gets them: a text block each, the first
/// headed by the preamble our own loop's trailer starts with.
pub fn acp_blocks(refs: Vec<ThreadMention>) -> Vec<String> {
    refs.into_iter()
        .enumerate()
        .map(|(i, r)| {
            if i == 0 {
                format!("{PREAMBLE}\n{}", r.summary)
            } else {
                r.summary
            }
        })
        .collect()
}

/// `message` as stored for an ACP thread: the agent got the summaries as
/// content blocks, so the trailer only names the threads.
pub fn with_ids_only(message: &str, refs: &[ThreadMention]) -> String {
    if refs.is_empty() {
        return message.to_string();
    }
    format!("{message}{}", trailer(refs, ""))
}

/// The ids a stored message's trailer names; empty without one.
#[cfg(test)]
pub fn ids(content: &str) -> Vec<String> {
    let Some((at, open)) = std::iter::once(THREAD_MENTIONS_OPEN)
        .chain(LEGACY_THREAD_MENTIONS_OPENS)
        .find_map(|open| content.find(open).map(|at| (at, open)))
    else {
        return vec![];
    };
    let rest = &content[at + open.len()..];
    rest.find("'>")
        .and_then(|end| serde_json::from_str(&rest[..end]).ok())
        .unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::file_context::{Body, FileContext};
    use crate::thread::ChatMessage;

    const NOTES: &str = "aaaaaaaa-1111-4000-8000-000000000000";
    const FAR: &str = "eeeeeeee-5555-4000-8000-000000000000";
    const ME: &str = "cccccccc-3333-4000-8000-000000000000";

    fn temp_db() -> Db {
        Db::open(
            crate::test_support::scratch_dir()
                .join(format!("ai-leash-test-{}.db", uuid::Uuid::new_v4())),
        )
    }

    fn message(role: &str, content: &str) -> ChatMessage {
        ChatMessage {
            role: role.into(),
            content: content.into(),
            tool_calls: None,
            attachments: Vec::new(),
        }
    }

    /// The sender `ME` and "Notes" in "/proj", "Elsewhere" in "/other".
    fn threads() -> Db {
        let db = temp_db();
        db::save_message(&db, ME, "/proj", &message("user", "hi"));
        db::save_message(&db, NOTES, "/proj", &message("user", "look"));
        db::save_message(&db, NOTES, "/proj", &message("assistant", "Reading it."));
        db::save_message(&db, NOTES, "/proj", &message("tool", "fn main() {}"));
        db::save_message(&db, NOTES, "/proj", &message("assistant", "It's fine."));
        db::save_message(&db, NOTES, "/proj", &message("user", "thanks"));
        db::set_thread_title(&db, NOTES, Some("Notes"));
        db::save_message(&db, FAR, "/other", &message("user", "far away"));
        db::set_thread_title(&db, FAR, Some("Elsewhere"));
        db
    }

    fn resolve_as(db: &Db, from: &str, text: &str) -> Vec<ThreadMention> {
        resolve_in(db, from, text, chrono::Utc::now().timestamp(), |_| false)
    }

    #[test]
    fn tokens_take_handles_and_drop_punctuation() {
        assert_eq!(
            tokens("@thread:aaaaaaaa, and (see @thread:BBBBBBBB). then\n@thread:cc-dd!"),
            vec!["aaaaaaaa", "BBBBBBBB", "cc-dd"]
        );
        // Not inside a word, not without a handle, not with other text glued
        // on, and `@thread` alone is a file mention, not this.
        assert!(tokens("mail@thread:aaaaaaaa x@thread:aaaaaaaa").is_empty());
        assert!(
            tokens("@thread: @thread:zzzz @thread:aaaa/b @thread @threads:aaaaaaaa").is_empty()
        );
        assert_eq!(tokens("é @thread:aaaaaaaa"), vec!["aaaaaaaa"]);
    }

    #[test]
    fn an_old_messages_chat_token_still_counts() {
        assert_eq!(
            tokens("see @chat:aaaaaaaa and @thread:bbbbbbbb"),
            vec!["aaaaaaaa", "bbbbbbbb"]
        );
        assert!(tokens("@chats:aaaaaaaa mail@chat:aaaaaaaa").is_empty());
    }

    #[test]
    fn an_old_messages_trailer_still_names_its_threads() {
        for (open, close) in LEGACY_THREAD_MENTIONS_OPENS
            .iter()
            .zip(["</ai-leash-chat-refs>", "</ai-leash-thread-refs>"])
        {
            let old = format!("hi{open}[\"{NOTES}\"]'>{close}");
            assert_eq!(ids(&old), vec![NOTES.to_string()], "{open}");
            assert_eq!(crate::mentions::strip_trailer(&old), "hi", "{open}");
        }
    }

    #[test]
    fn resolves_any_project_but_not_itself_or_unknown_threads() {
        let db = threads();
        let refs = resolve_as(
            &db,
            ME,
            "see @thread:aaaaaaaa and @thread:eeeeeeee, @thread:aaaaaaaa again, \
             me @thread:cccccccc, gone @thread:99999999, @thread:project",
        );
        let ids: Vec<&str> = refs.iter().map(|r| r.id.as_str()).collect();
        assert_eq!(ids, vec![NOTES, FAR]);

        let notes = &refs[0].summary;
        assert!(
            notes.starts_with(
                "<thread-mention handle=\"aaaaaaaa\">\nThe user mentioned this thread as \
                 @thread:aaaaaaaa.\nThread `aaaaaaaa`: \"Notes\"\nKind: plain thread\n\
                 Project: \"proj\" (/proj)\nLast activity: "
            ),
            "{notes}"
        );
        assert!(
            notes.ends_with(
                "\nIts latest reply:\nReading it.\n\nIt's fine.\n\n\
                 For its full transcript, call read_thread with thread \"aaaaaaaa\"; to talk to \
                 it, call send_message to \"aaaaaaaa\".\n</thread-mention>"
            ),
            "{notes}"
        );
        assert!(!notes.contains("fn main"), "{notes}");
        let far = &refs[1].summary;
        assert!(far.contains("Project: \"other\" (/other)\n"), "{far}");
        assert!(far.contains("\nIt has no agent reply yet.\n"), "{far}");

        // A thread that was deleted is just text.
        db::delete_thread(&db, NOTES);
        assert!(resolve_as(&db, ME, "@thread:aaaaaaaa").is_empty());
    }

    #[test]
    fn a_sub_agent_is_summarised_without_send_message() {
        let db = threads();
        let sub = "5ab5ab5a-6666-4000-8000-000000000000";
        db::record_sub_agent_started(&db, sub, NOTES, "Check the tests", "model", None);
        db::save_message(&db, sub, "/proj", &message("user", "Run the tests."));
        db::save_message(&db, sub, "/proj", &message("assistant", "They pass."));
        db::record_sub_agent_finished(&db, sub, "done");

        let refs = resolve_as(&db, ME, "what did @thread:5ab5ab5a find?");
        let ids: Vec<&str> = refs.iter().map(|r| r.id.as_str()).collect();
        assert_eq!(ids, vec![sub]);
        let summary = &refs[0].summary;
        assert!(
            summary.starts_with(
                "<thread-mention handle=\"5ab5ab5a\">\nThe user mentioned this thread as \
                 @thread:5ab5ab5a.\nThread `5ab5ab5a`: \"Check the tests\"\n\
                 Kind: sub-agent of the thread \"Notes\"\nProject: \"proj\" (/proj)\n"
            ),
            "{summary}"
        );
        assert!(
            summary.ends_with(
                "\nIts latest reply:\nThey pass.\n\n\
                 For its full transcript, call read_thread with thread \"5ab5ab5a\". Only its parent \
                 can message it, with message_sub_agent; send_message can't reach a \
                 sub-agent.\n</thread-mention>"
            ),
            "{summary}"
        );
        assert!(!summary.contains("send_message to"), "{summary}");

        // Its parent is told how to continue it instead.
        let refs = resolve_as(&db, NOTES, "@thread:5ab5ab5a");
        assert!(
            refs[0].summary.contains(&format!(
                "\"5ab5ab5a\". You spawned it: continue it with message_sub_agent \
                 (sub_agent \"{sub}\").\n</thread-mention>"
            )),
            "{}",
            refs[0].summary
        );
    }

    #[test]
    fn replies_share_one_budget() {
        let db = threads();
        db::save_message(
            &db,
            NOTES,
            "/proj",
            &message("assistant", &"é".repeat(MAX_TOOL_OUTPUT)),
        );
        db::save_message(&db, FAR, "/other", &message("assistant", "short"));
        let refs = resolve_as(&db, ME, "@thread:aaaaaaaa @thread:eeeeeeee");
        assert!(refs[0].summary.contains("[… cut: only the first 20 KB"));
        assert!(
            refs[1].summary.contains("isn't attached"),
            "{}",
            refs[1].summary
        );
    }

    #[test]
    fn trailer_round_trips_and_strips_with_file_mentions() {
        let db = threads();
        let refs = resolve_as(&db, ME, "compare @thread:aaaaaaaa with @thread:eeeeeeee");
        let file = FileContext {
            rel: "a.txt".into(),
            abs: "/proj/a.txt".into(),
            body: Body::File {
                text: "hello".into(),
                truncated: false,
            },
        };
        let text = "compare @thread:aaaaaaaa with @a.txt";

        let native = crate::mentions::attach_contents(&attach_context(text, &refs), &[file]);
        assert_eq!(ids(&native), vec![NOTES.to_string(), FAR.to_string()]);
        assert!(native.contains("Its latest reply:\nReading it."));
        // The link hint comes once, before the summaries, not per thread.
        assert_eq!(native.matches("not in backticks").count(), 1);
        assert!(native.contains(&format!(
            "'>\n{PREAMBLE}\n<thread-mention handle=\"aaaaaaaa\">"
        )));
        assert!(native.contains("<file path=\"a.txt\">\nhello\n</file>"));
        assert_eq!(crate::mentions::strip_trailer(&native), text);

        let acp = with_ids_only(text, &refs);
        assert_eq!(
            acp,
            format!(
                "{text}\n\n<ai-leash-thread-mentions ids='[\"{NOTES}\",\"{FAR}\"]'></ai-leash-thread-mentions>"
            )
        );
        assert_eq!(crate::mentions::strip_trailer(&acp), text);
        // An ACP agent gets the same preamble, on the first block only.
        let blocks = acp_blocks(refs.clone());
        assert_eq!(blocks[0], format!("{PREAMBLE}\n{}", refs[0].summary));
        assert_eq!(blocks[1], refs[1].summary);
        // The thread title is taken from the text, not the trailer.
        let new = "ffffffff-6666-4000-8000-000000000000";
        db::save_message(&db, new, "/proj", &message("user", &acp));
        assert_eq!(
            db::get_thread(&db, new).unwrap().title.as_deref(),
            Some("compare @thread:aaaaaaaa with @a")
        );

        // Nothing mentioned: no trailer.
        assert_eq!(attach_context("plain", &[]), "plain");
        assert_eq!(with_ids_only("plain", &[]), "plain");
        assert!(ids("plain").is_empty());
    }

    #[test]
    fn a_quoted_trailer_in_a_reply_stays_text() {
        let quoted = ThreadMention {
            id: "x".into(),
            summary: "said:\n\n<ai-leash-mentions paths='[\"no\"]'>".into(),
        };
        let stored = attach_context("hi", &[quoted]);
        assert_eq!(stored.matches(crate::mentions::MENTIONS_OPEN).count(), 0);
        assert_eq!(ids(&stored), vec!["x".to_string()]);
    }
}
