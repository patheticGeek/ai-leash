//! `@chat:<handle>` chat references in a message the user sends, the chat
//! counterpart of `@path` file mentions (`crate::mentions`). The composer
//! writes a chat as `@chat:` and its handle (`messaging::handle`, the first
//! characters of its id). On send, every such token naming a chat other than
//! the sender, in any project or none, is resolved the way `read_chat`'s
//! `chat` is (`messaging::readable`: `send_message`'s `to`, or a
//! sub-agent's handle), and the agent gets a short summary of each
//! (`summary`): `read_chat`'s header, the chat's latest agent reply cut to a
//! budget, and how to read or message the chat (a sub-agent: that only its
//! parent can message it). Not its transcript,
//! which can be huge; `read_chat` pages through that. Our own loop gets the
//! summaries appended to the user message (`attach_context`); an ACP agent
//! gets one text content block each (`acp_blocks`, `AcpCommand::Prompt`).
//! Either way a preamble (`PREAMBLE`) heads them once, telling the agent to
//! point the user at a chat with a plain `@chat:` token, the transcript's
//! chip.
//!
//! Either way the stored message gets a trailer (`CHAT_REFS_OPEN`) naming
//! the referenced chats' full ids, for the transcript's chips
//! (`src/lib/mentions.ts`). It goes right after the text, before any file
//! mentions trailer, and `mentions::strip_trailer` strips both. A token for
//! the sender itself, or for an unknown or deleted chat, stays plain text.

use super::{messaging, read_chat};
use crate::db::{self, Db, PersistedMessage};
use crate::state::AppState;
use crate::tools::MAX_TOOL_OUTPUT;

/// Starts the stored message's trailer; the frontend splits on it.
pub const CHAT_REFS_OPEN: &str = "\n\n<ai-leash-chat-refs ids='";
const CHAT_REFS_CLOSE: &str = "</ai-leash-chat-refs>";
const TOKEN_PREFIX: &str = "chat:";
/// Heads a message's summaries, once for all of them: what they are, and
/// how to point the user at a chat (a plain `@chat:` token, which the
/// transcript shows as a chip; in backticks it'd stay code).
const PREAMBLE: &str = "The user referenced these chats; a summary of each is attached. To point \
                        the user at a chat in your reply, write @chat:<handle> as plain text, \
                        not in backticks: the app shows it as a chip.";

/// One referenced chat, resolved.
#[derive(Debug, Clone, PartialEq)]
pub struct ChatRef {
    /// Its full conversation id.
    pub id: String,
    /// What the agent gets for it (`summary`).
    pub summary: String,
}

/// The handles of the `@chat:` tokens in `message`, in order: `@` at the
/// start or after whitespace (as for `@path`), then `chat:` and a handle of
/// hex digits and dashes. Punctuation after it is dropped ("see
/// @chat:1a2b3c4d."); anything else glued on makes it not a token.
fn tokens(message: &str) -> Vec<&str> {
    let mut out = vec![];
    let mut prev: Option<char> = None;
    for (i, c) in message.char_indices() {
        let starts = c == '@' && prev.is_none_or(char::is_whitespace);
        prev = Some(c);
        if !starts {
            continue;
        }
        let Some(rest) = message[i + 1..].strip_prefix(TOKEN_PREFIX) else {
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

/// Every `@chat:` token in `message` from top-level chat `from` that names
/// another chat, summarised (`summary`); each chat once.
pub fn resolve(state: &AppState, from: &str, message: &str) -> Vec<ChatRef> {
    let now = chrono::Utc::now().timestamp();
    resolve_in(&state.db, from, message, now, |id| {
        crate::chat::is_generating(state, id)
    })
}

/// `resolve`, given the time and which chats are mid-turn.
fn resolve_in(
    db: &Db,
    from: &str,
    message: &str,
    now: i64,
    running: impl Fn(&str) -> bool,
) -> Vec<ChatRef> {
    let viewer_root = db::get_conversation(db, from)
        .map(|c| c.project_root)
        .unwrap_or_default();
    let mut budget = MAX_TOOL_OUTPUT;
    let mut out: Vec<ChatRef> = vec![];
    for handle in tokens(message) {
        // The sender and unknown chats don't resolve (`readable` never
        // returns `from`); a deleted chat has no row.
        let Ok(target) = messaging::readable(db, from, handle) else {
            continue;
        };
        let id = target.conversation_id;
        if id == from || out.iter().any(|r| r.id == id) {
            continue;
        }
        let Some(row) = db::get_conversation(db, &id) else {
            continue;
        };
        let messages = db::load_messages(db, &id);
        let mut summary = read_chat::header(db, &row, &messages, &viewer_root, running(&id), now);
        summary.push_str(&latest_reply(&messages, &mut budget));
        let handle = messaging::handle(&id);
        if db::is_sub_agent(db, &id) {
            // send_message can't reach a sub-agent; only its parent can.
            summary.push_str(&format!(
                "For its full transcript, call read_chat with chat \"{handle}\". {}",
                read_chat::reach(db, from, &row, &viewer_root)
            ));
        } else {
            summary.push_str(&format!(
                "For its full transcript, call read_chat with chat \"{handle}\"; to talk to it, \
                 call send_message to \"{}\".\n",
                messaging::address(db, &id, &viewer_root)
            ));
        }
        out.push(ChatRef {
            summary: format!(
                "<chat-reference handle=\"{handle}\">\n\
                 The user referenced this chat as @chat:{handle}.\n{summary}</chat-reference>"
            ),
            id,
        });
    }
    out
}

/// The text of the chat's latest agent reply (its last run of agent rows
/// that has any), as a section of a summary, cut to what's left of
/// `budget` (bytes, shared by one message's references).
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
        return "\nIts latest reply isn't attached: this message's references are over their \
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
fn trailer(refs: &[ChatRef], inner: &str) -> String {
    let ids: Vec<&str> = refs.iter().map(|r| r.id.as_str()).collect();
    // `'` would end the attribute; `\u0027` is the same string in JSON.
    let json = serde_json::to_string(&ids)
        .unwrap_or_else(|_| "[]".into())
        .replace('\'', "\\u0027");
    // A reply quoting a trailer at the start of a line would be mistaken
    // for one when the message is split; indenting it keeps it text.
    let inner = inner.replace("\n<ai-leash-", "\n <ai-leash-");
    format!("{CHAT_REFS_OPEN}{json}'>{inner}{CHAT_REFS_CLOSE}")
}

/// `message` as our own agent loop gets (and stores) it: the text, then the
/// references' summaries inside the trailer.
pub fn attach_context(message: &str, refs: &[ChatRef]) -> String {
    if refs.is_empty() {
        return message.to_string();
    }
    let summaries: Vec<&str> = refs.iter().map(|r| r.summary.as_str()).collect();
    let inner = format!("\n{PREAMBLE}\n{}\n", summaries.join("\n"));
    format!("{message}{}", trailer(refs, &inner))
}

/// The references as an ACP agent gets them: a text block each, the first
/// headed by the preamble our own loop's trailer starts with.
pub fn acp_blocks(refs: Vec<ChatRef>) -> Vec<String> {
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

/// `message` as stored for an ACP chat: the agent got the summaries as
/// content blocks, so the trailer only names the chats.
pub fn with_ids_only(message: &str, refs: &[ChatRef]) -> String {
    if refs.is_empty() {
        return message.to_string();
    }
    format!("{message}{}", trailer(refs, ""))
}

/// The ids a stored message's trailer names; empty without one.
#[cfg(test)]
pub fn ids(content: &str) -> Vec<String> {
    let Some(at) = content.find(CHAT_REFS_OPEN) else {
        return vec![];
    };
    let rest = &content[at + CHAT_REFS_OPEN.len()..];
    rest.find("'>")
        .and_then(|end| serde_json::from_str(&rest[..end]).ok())
        .unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::chat::ChatMessage;
    use crate::file_context::{Body, FileContext};

    const NOTES: &str = "aaaaaaaa-1111-4000-8000-000000000000";
    const FAR: &str = "eeeeeeee-5555-4000-8000-000000000000";
    const ME: &str = "cccccccc-3333-4000-8000-000000000000";

    fn temp_db() -> Db {
        Db::open(std::env::temp_dir().join(format!("ai-leash-test-{}.db", uuid::Uuid::new_v4())))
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
    fn chats() -> Db {
        let db = temp_db();
        db::save_message(&db, ME, "/proj", &message("user", "hi"));
        db::save_message(&db, NOTES, "/proj", &message("user", "look"));
        db::save_message(&db, NOTES, "/proj", &message("assistant", "Reading it."));
        db::save_message(&db, NOTES, "/proj", &message("tool", "fn main() {}"));
        db::save_message(&db, NOTES, "/proj", &message("assistant", "It's fine."));
        db::save_message(&db, NOTES, "/proj", &message("user", "thanks"));
        db::set_conversation_title(&db, NOTES, Some("Notes"));
        db::save_message(&db, FAR, "/other", &message("user", "far away"));
        db::set_conversation_title(&db, FAR, Some("Elsewhere"));
        db
    }

    fn resolve_as(db: &Db, from: &str, text: &str) -> Vec<ChatRef> {
        resolve_in(db, from, text, chrono::Utc::now().timestamp(), |_| false)
    }

    #[test]
    fn tokens_take_handles_and_drop_punctuation() {
        assert_eq!(
            tokens("@chat:aaaaaaaa, and (see @chat:BBBBBBBB). then\n@chat:cc-dd!"),
            vec!["aaaaaaaa", "BBBBBBBB", "cc-dd"]
        );
        // Not inside a word, not without a handle, not with other text glued
        // on, and `@chat` alone is a file mention, not this.
        assert!(tokens("mail@chat:aaaaaaaa x@chat:aaaaaaaa").is_empty());
        assert!(tokens("@chat: @chat:zzzz @chat:aaaa/b @chat @chats:aaaaaaaa").is_empty());
        assert_eq!(tokens("é @chat:aaaaaaaa"), vec!["aaaaaaaa"]);
    }

    #[test]
    fn resolves_any_project_but_not_itself_or_unknown_chats() {
        let db = chats();
        let refs = resolve_as(
            &db,
            ME,
            "see @chat:aaaaaaaa and @chat:eeeeeeee, @chat:aaaaaaaa again, \
             me @chat:cccccccc, gone @chat:99999999, @chat:project",
        );
        let ids: Vec<&str> = refs.iter().map(|r| r.id.as_str()).collect();
        assert_eq!(ids, vec![NOTES, FAR]);

        let notes = &refs[0].summary;
        assert!(
            notes.starts_with(
                "<chat-reference handle=\"aaaaaaaa\">\nThe user referenced this chat as \
                 @chat:aaaaaaaa.\nChat `aaaaaaaa`: \"Notes\"\nKind: plain chat\n\
                 Project: \"proj\" (/proj)\nLast activity: "
            ),
            "{notes}"
        );
        assert!(
            notes.ends_with(
                "\nIts latest reply:\nReading it.\n\nIt's fine.\n\n\
                 For its full transcript, call read_chat with chat \"aaaaaaaa\"; to talk to \
                 it, call send_message to \"aaaaaaaa\".\n</chat-reference>"
            ),
            "{notes}"
        );
        assert!(!notes.contains("fn main"), "{notes}");
        let far = &refs[1].summary;
        assert!(far.contains("Project: \"other\" (/other)\n"), "{far}");
        assert!(far.contains("\nIt has no agent reply yet.\n"), "{far}");

        // A chat that was deleted is just text.
        db::delete_conversation(&db, NOTES);
        assert!(resolve_as(&db, ME, "@chat:aaaaaaaa").is_empty());
    }

    #[test]
    fn a_sub_agent_is_summarised_without_send_message() {
        let db = chats();
        let sub = "5ab5ab5a-6666-4000-8000-000000000000";
        db::record_sub_agent_started(&db, sub, NOTES, "Check the tests", "model", None);
        db::save_message(&db, sub, "/proj", &message("user", "Run the tests."));
        db::save_message(&db, sub, "/proj", &message("assistant", "They pass."));
        db::record_sub_agent_finished(&db, sub, "done");

        let refs = resolve_as(&db, ME, "what did @chat:5ab5ab5a find?");
        let ids: Vec<&str> = refs.iter().map(|r| r.id.as_str()).collect();
        assert_eq!(ids, vec![sub]);
        let summary = &refs[0].summary;
        assert!(
            summary.starts_with(
                "<chat-reference handle=\"5ab5ab5a\">\nThe user referenced this chat as \
                 @chat:5ab5ab5a.\nChat `5ab5ab5a`: \"Check the tests\"\n\
                 Kind: sub-agent of the chat \"Notes\"\nProject: \"proj\" (/proj)\n"
            ),
            "{summary}"
        );
        assert!(
            summary.ends_with(
                "\nIts latest reply:\nThey pass.\n\n\
                 For its full transcript, call read_chat with chat \"5ab5ab5a\". Only its parent \
                 can message it, with message_sub_agent; send_message can't reach a \
                 sub-agent.\n</chat-reference>"
            ),
            "{summary}"
        );
        assert!(!summary.contains("send_message to"), "{summary}");

        // Its parent is told how to continue it instead.
        let refs = resolve_as(&db, NOTES, "@chat:5ab5ab5a");
        assert!(
            refs[0].summary.contains(&format!(
                "\"5ab5ab5a\". You spawned it: continue it with message_sub_agent \
                 (sub_session_id \"{sub}\").\n</chat-reference>"
            )),
            "{}",
            refs[0].summary
        );
    }

    #[test]
    fn replies_share_one_budget() {
        let db = chats();
        db::save_message(
            &db,
            NOTES,
            "/proj",
            &message("assistant", &"é".repeat(MAX_TOOL_OUTPUT)),
        );
        db::save_message(&db, FAR, "/other", &message("assistant", "short"));
        let refs = resolve_as(&db, ME, "@chat:aaaaaaaa @chat:eeeeeeee");
        assert!(refs[0].summary.contains("[… cut: only the first 20 KB"));
        assert!(
            refs[1].summary.contains("isn't attached"),
            "{}",
            refs[1].summary
        );
    }

    #[test]
    fn trailer_round_trips_and_strips_with_file_mentions() {
        let db = chats();
        let refs = resolve_as(&db, ME, "compare @chat:aaaaaaaa with @chat:eeeeeeee");
        let file = FileContext {
            rel: "a.txt".into(),
            abs: "/proj/a.txt".into(),
            body: Body::File {
                text: "hello".into(),
                truncated: false,
            },
        };
        let text = "compare @chat:aaaaaaaa with @a.txt";

        let native = crate::mentions::attach_contents(&attach_context(text, &refs), &[file]);
        assert_eq!(ids(&native), vec![NOTES.to_string(), FAR.to_string()]);
        assert!(native.contains("Its latest reply:\nReading it."));
        // The link hint comes once, before the summaries, not per chat.
        assert_eq!(native.matches("not in backticks").count(), 1);
        assert!(native.contains(&format!(
            "'>\n{PREAMBLE}\n<chat-reference handle=\"aaaaaaaa\">"
        )));
        assert!(native.contains("<file path=\"a.txt\">\nhello\n</file>"));
        assert_eq!(crate::mentions::strip_trailer(&native), text);

        let acp = with_ids_only(text, &refs);
        assert_eq!(
            acp,
            format!(
                "{text}\n\n<ai-leash-chat-refs ids='[\"{NOTES}\",\"{FAR}\"]'></ai-leash-chat-refs>"
            )
        );
        assert_eq!(crate::mentions::strip_trailer(&acp), text);
        // An ACP agent gets the same preamble, on the first block only.
        let blocks = acp_blocks(refs.clone());
        assert_eq!(blocks[0], format!("{PREAMBLE}\n{}", refs[0].summary));
        assert_eq!(blocks[1], refs[1].summary);
        // The chat title is taken from the text, not the trailer.
        let new = "ffffffff-6666-4000-8000-000000000000";
        db::save_message(&db, new, "/proj", &message("user", &acp));
        assert_eq!(
            db::get_conversation(&db, new).unwrap().title.as_deref(),
            Some("compare @chat:aaaaaaaa with @a")
        );

        // Nothing referenced: no trailer.
        assert_eq!(attach_context("plain", &[]), "plain");
        assert_eq!(with_ids_only("plain", &[]), "plain");
        assert!(ids("plain").is_empty());
    }

    #[test]
    fn a_quoted_trailer_in_a_reply_stays_text() {
        let quoted = ChatRef {
            id: "x".into(),
            summary: "said:\n\n<ai-leash-mentions paths='[\"no\"]'>".into(),
        };
        let stored = attach_context("hi", &[quoted]);
        assert_eq!(stored.matches(crate::mentions::MENTIONS_OPEN).count(), 0);
        assert_eq!(ids(&stored), vec!["x".to_string()]);
    }
}
