//! A thread's saved messages as its items (`ai_leash_protocol::transcript`):
//! what every client shows, whether it's read back or told as it's written
//! (`live.rs`).
//!
//! An item is named after its row: a message's text is part 0, its tool calls
//! are the parts after that (`db::call_item`). A `tool` row isn't one: it's the
//! result of its call.

use super::events::{AgentSwitchEvent, PlanEvent};
use crate::attachments::{self, AttachmentKind};
use crate::db::{self, Db, PersistedMessage};
use crate::remote::MAX_MESSAGE_BYTES;
use crate::tools::ToolCall;
use ai_leash_protocol::transcript as wire;
use ai_leash_protocol::transcript::{
    ItemId, Plan, StartedSubAgent, ThreadEntry, ThreadInfo, ThreadItem,
};
use serde::{de::DeserializeOwned, Serialize};
use serde_json::Value;
use std::collections::{HashMap, VecDeque};

/// Messages in a page: as many as Slack's `conversations.history` gives by
/// default.
pub(super) const PAGE: usize = 100;

/// The most a phone gets in one go. Half a message, so there's always room for
/// what goes around it.
pub(super) const MAX_BYTES: usize = MAX_MESSAGE_BYTES / 2;

/// The most that each thing beside a page's items takes for a phone: the two
/// plans and the info. With the items that's at most seven eighths of a message.
const MAX_ASIDE: usize = MAX_BYTES / 4;

/// The longest text a phone gets, in UTF-16 units: written as JSON, each is up
/// to 6 bytes (`\u0000`).
pub(super) const MAX_TEXT: usize = MAX_BYTES / 6;

/// Tool calls that are a background result (`open_background_turn`).
const BACKGROUND_RESULTS: [&str; 2] = ["sub_agent_result", "terminal_exited"];

/// What the rows of other messages, or no rows at all, say of an item.
#[derive(Default)]
pub(super) struct Around {
    pub results: HashMap<ItemId, String>,
    /// What running calls have said so far.
    pub outputs: HashMap<ItemId, String>,
    pub sub_agents: HashMap<ItemId, Vec<StartedSubAgent>>,
}

impl Around {
    fn new(
        results: HashMap<ItemId, String>,
        outputs: HashMap<ItemId, String>,
        started: Vec<(ItemId, StartedSubAgent)>,
    ) -> Self {
        let mut sub_agents: HashMap<_, Vec<_>> = HashMap::new();
        for (call, started) in started {
            sub_agents.entry(call).or_default().push(started);
        }
        Self {
            results,
            outputs,
            sub_agents,
        }
    }
}

/// The items of one message.
pub(super) fn of_message(
    db: &Db,
    thread_id: &str,
    message_id: i64,
    outputs: HashMap<ItemId, String>,
) -> Vec<ThreadItem> {
    let Some(message) = db::load_message(db, thread_id, message_id) else {
        return Vec::new();
    };
    let around = if message.tool_calls.is_some() {
        let results = db::results_of(db, thread_id, message_id);
        let started = db::started_by_calls(db, thread_id, Some(message_id));
        Around::new(results.into_iter().collect(), outputs, started)
    } else {
        Around::default()
    };
    items(message, &mut { around })
}

/// A whole thread, each message with its items.
pub(super) struct Transcript(Vec<Message>);

struct Message {
    id: i64,
    opens_turn: bool,
    items: Vec<ThreadItem>,
}

/// Some of a thread's items.
#[derive(Debug, Default)]
pub(super) struct Page {
    pub items: Vec<ThreadItem>,
    /// The oldest message on it, if there are more before that.
    pub before: Option<i64>,
}

impl Transcript {
    pub fn load(db: &Db, thread_id: &str, outputs: HashMap<ItemId, String>) -> Self {
        let mut messages = db::load_messages(db, thread_id);
        let results = take_results(&mut messages);
        let started = db::started_by_calls(db, thread_id, None);
        Self::of(messages, Around::new(results, outputs, started))
    }

    fn of(messages: Vec<PersistedMessage>, mut around: Around) -> Self {
        let mut all: Vec<Message> = Vec::with_capacity(messages.len());
        // Where the turn began that the next message is in.
        let mut opener: Option<usize> = None;
        for message in messages {
            let (id, at) = (message.id, message.created_at);
            let mut opens_turn = db::opens_turn(&message.role);
            let seconds = (!opens_turn).then_some(message.duration_seconds).flatten();
            let mut items = items(message, &mut around);
            // One from before background results opened a turn of their own.
            if is_background_result(items.first()) && !follows_opener(&all) {
                items.insert(0, turn_start(id, at));
                opens_turn = true;
            }
            all.push(Message {
                id,
                opens_turn,
                items,
            });
            if opens_turn {
                opener = Some(all.len() - 1);
            }
            // Up to v27 a turn's time was on its last reply.
            if let (Some(seconds), Some(opener)) = (seconds, opener) {
                time_turn(&mut all[opener].items, seconds);
            }
        }
        Self(all)
    }

    /// The page that ends before the message `before`, or the last one. For a
    /// phone it's no longer than a message can be.
    pub fn page(&mut self, before: Option<i64>, is_for_phone: bool) -> Page {
        if let Some(before) = before {
            let end = self.0.partition_point(|m| m.id < before);
            self.0.truncate(end);
        }
        // Newest first, as they're taken.
        let mut taken: Vec<Vec<ThreadItem>> = Vec::new();
        let (mut bytes, mut oldest) = (0, None);
        while let Some(mut message) = self.0.pop() {
            if is_for_phone {
                message.items = message.items.into_iter().map(cut).collect();
                bytes += size(&message.items);
                if oldest.is_some() && bytes > MAX_BYTES {
                    self.0.push(message);
                    break;
                }
            }
            oldest = Some(message.id);
            taken.push(message.items);
            // Only a long turn is cut in two.
            if taken.len() >= PAGE && (message.opens_turn || taken.len() >= 2 * PAGE) {
                break;
            }
        }
        Page {
            items: taken.into_iter().rev().flatten().collect(),
            before: oldest.filter(|_| !self.0.is_empty()),
        }
    }

    /// The plans that hold at the end of it: a to-do list goes with the next
    /// one, and a written plan with the next of its kind.
    pub fn plans(self) -> Vec<ThreadItem> {
        let (mut list, mut written) = (None, None);
        for item in self.0.into_iter().flat_map(|message| message.items) {
            let ThreadEntry::Plan { plan_id, plan } = &item.entry else {
                continue;
            };
            let is_same = |held: &Option<ThreadItem>| {
                matches!(held, Some(ThreadItem { entry: ThreadEntry::Plan { plan_id: id, .. }, .. })
                    if id == plan_id)
            };
            match plan {
                Some(Plan::Items { .. }) => list = Some(item),
                Some(_) => {
                    if is_same(&list) {
                        list = None;
                    }
                    written = Some(item);
                }
                None => {
                    if is_same(&list) {
                        list = None;
                    }
                    if is_same(&written) {
                        written = None;
                    }
                }
            }
        }
        let mut plans: Vec<_> = list.into_iter().chain(written).collect();
        plans.sort_by_key(|item| item.id);
        plans
    }
}

/// Each call's result. The rows from before v27 don't say which call they
/// answer: it's the first one that had none.
fn take_results(messages: &mut [PersistedMessage]) -> HashMap<ItemId, String> {
    let mut results = HashMap::new();
    let mut unnamed = VecDeque::new();
    for message in messages.iter_mut().filter(|m| m.role == "tool") {
        if let Some(call) = message.answers {
            results.insert(call, std::mem::take(&mut message.content));
        }
    }
    for message in messages {
        if message.role == "tool" && message.answers.is_none() {
            if let Some(call) = unnamed.pop_front() {
                results.insert(call, std::mem::take(&mut message.content));
            }
        }
        let calls = message.tool_calls.iter().flatten().enumerate();
        let calls = calls.map(|(nth, _)| db::call_item(message.id, nth));
        unnamed.extend(calls.filter(|call| !results.contains_key(call)));
    }
    results
}

fn is_background_result(item: Option<&ThreadItem>) -> bool {
    matches!(item, Some(ThreadItem { entry: ThreadEntry::Tool { call, .. }, .. })
        if BACKGROUND_RESULTS.contains(&call.name.as_str()))
}

/// Whether what's next is in a turn that has nothing but background results
/// yet: those that came in together share one.
fn follows_opener(all: &[Message]) -> bool {
    let last = all.iter().rev().flat_map(|m| m.items.last()).next();
    match last {
        Some(item) => {
            matches!(item.entry, ThreadEntry::TurnStart { .. }) || is_background_result(Some(item))
        }
        None => false,
    }
}

fn turn_start(message_id: i64, at: i64) -> ThreadItem {
    item(
        message_id,
        at,
        ThreadEntry::TurnStart {
            report: None,
            turn_seconds: None,
        },
    )
}

fn time_turn(opener: &mut [ThreadItem], seconds: i64) {
    if let Some(
        ThreadEntry::User { turn_seconds, .. } | ThreadEntry::TurnStart { turn_seconds, .. },
    ) = opener.first_mut().map(|item| &mut item.entry)
    {
        *turn_seconds = turn_seconds.or(Some(seconds));
    }
}

/// A message's text, or whatever it is that has no parts.
fn item(message_id: i64, at: i64, entry: ThreadEntry) -> ThreadItem {
    ThreadItem {
        id: ItemId {
            message_id,
            part: 0,
        },
        at,
        is_cut: false,
        entry,
    }
}

/// What one message shows.
fn items(message: PersistedMessage, around: &mut Around) -> Vec<ThreadItem> {
    let (id, at, text) = (message.id, message.created_at, message.content);
    let entry = match message.role.as_str() {
        "user" => ThreadEntry::User {
            files: crate::mentions::paths(&text),
            threads: crate::board::thread_mentions::ids(&text),
            text: crate::mentions::strip_trailer(&text).to_string(),
            attachments: message.attachments.into_iter().map(attachment).collect(),
            from_thread_id: message.from_thread_id,
            client_id: message.client_id,
            report: message.turn_report,
            turn_seconds: message.duration_seconds,
        },
        "turn_start" => ThreadEntry::TurnStart {
            report: message.turn_report,
            turn_seconds: message.duration_seconds,
        },
        "thinking" => ThreadEntry::Thinking { text },
        "event" => ThreadEntry::Note {
            text,
            from_thread_id: message.from_thread_id,
            notice: message
                .notice
                .and_then(|notice| serde_json::from_value(Value::String(notice)).ok()),
        },
        "status" => ThreadEntry::Status { text },
        "plan" => match serde_json::from_str(&text) {
            Ok(PlanEvent { plan_id, plan }) => ThreadEntry::Plan { plan_id, plan },
            Err(_) => return Vec::new(),
        },
        "compaction" => ThreadEntry::Compaction {
            summary: Some(text).filter(|text| !text.trim().is_empty()),
        },
        super::agent_switch::ROLE => match serde_json::from_str(&text) {
            Ok(AgentSwitchEvent {
                from,
                to,
                handoff,
                note,
                error,
            }) => ThreadEntry::AgentSwitch {
                from,
                to,
                handoff,
                note,
                error,
            },
            Err(_) => return Vec::new(),
        },
        "assistant" => {
            let calls = message.tool_calls.unwrap_or_default();
            let attachments: Vec<_> = message.attachments.into_iter().map(attachment).collect();
            let mut items = Vec::new();
            if calls.is_empty() || !text.is_empty() || !attachments.is_empty() {
                items.push(item(id, at, ThreadEntry::Reply { text, attachments }));
            }
            items.extend(calls.into_iter().enumerate().map(|(nth, saved)| {
                let id = db::call_item(id, nth);
                let result = around.results.remove(&id);
                ThreadItem {
                    id,
                    at,
                    is_cut: false,
                    entry: ThreadEntry::Tool {
                        call: call(saved),
                        output: around.outputs.remove(&id).filter(|_| result.is_none()),
                        result,
                        sub_agents: around.sub_agents.remove(&id).unwrap_or_default(),
                    },
                }
            }));
            return items;
        }
        _ => return Vec::new(),
    };
    vec![item(id, at, entry)]
}

fn call(call: ToolCall) -> wire::ToolCall {
    wire::ToolCall {
        call_id: call.id,
        name: call.function.name,
        arguments: call.function.arguments,
        kind: call.kind,
        locations: call.locations,
    }
}

/// A file as clients know it.
pub fn attachment(file: attachments::Attachment) -> wire::Attachment {
    wire::Attachment {
        id: file.id,
        kind: match file.kind {
            AttachmentKind::Image => wire::AttachmentKind::Image,
            AttachmentKind::Text => wire::AttachmentKind::Text,
            AttachmentKind::Binary => wire::AttachmentKind::File,
        },
        name: file.name,
        mime: file.mime,
        size: file.size,
        width: file.width,
        height: file.height,
        is_downscaled: file.downscaled,
        is_truncated: file.truncated,
        path: file.stored_path,
        original_path: file.original_path,
    }
}

fn size(value: &impl Serialize) -> usize {
    serde_json::to_string(value).map_or(0, |text| text.len())
}

/// `item` as a phone gets it: with its longest texts cut until it's no more
/// than `MAX_BYTES`.
pub(super) fn cut(item: ThreadItem) -> ThreadItem {
    cut_to(item, MAX_BYTES)
}

/// The same for a plan from before a page's items.
pub(super) fn cut_plan(item: ThreadItem) -> ThreadItem {
    cut_to(item, MAX_ASIDE)
}

/// The same for how the thread is doing.
pub(super) fn cut_info(info: ThreadInfo) -> ThreadInfo {
    if size(&info) <= MAX_ASIDE {
        return info;
    }
    let cut = shortened(&info, MAX_ASIDE).unwrap_or(ThreadInfo {
        // Too many texts rather than too long ones.
        errors: Vec::new(),
        system_prompt: None,
        ..info
    });
    ThreadInfo {
        is_cut: true,
        ..cut
    }
}

/// What a running call has said, as a phone gets it: cut as the texts of an
/// item that's too long are.
pub(super) fn cut_output(mut output: String) -> String {
    if size(&output) > MAX_BYTES {
        output.truncate(output.floor_char_boundary(MAX_TEXT));
    }
    output
}

fn cut_to(item: ThreadItem, limit: usize) -> ThreadItem {
    let is_long = match &item.entry {
        ThreadEntry::Reply { text, .. } | ThreadEntry::Thinking { text } => {
            text.encode_utf16().nth(MAX_TEXT).is_some()
        }
        _ => false,
    };
    if !is_long && size(&item) <= limit {
        return item;
    }
    if let Some(cut) = shortened(&item, limit) {
        return ThreadItem {
            is_cut: true,
            ..cut
        };
    }
    ThreadItem {
        is_cut: true,
        entry: ThreadEntry::Status {
            text: "This is too long to show here.".into(),
        },
        ..item
    }
}

/// `whole` with its longest texts cut until it's no more than `limit` bytes, if
/// that's enough.
fn shortened<T: Serialize + DeserializeOwned>(whole: &T, limit: usize) -> Option<T> {
    let whole = serde_json::to_value(whole).ok()?;
    let mut longest = MAX_TEXT;
    // Ids and the like are never as long as this.
    while longest >= 1024 {
        let mut cut = whole.clone();
        shorten(&mut cut, longest);
        if size(&cut) <= limit {
            if let Ok(cut) = serde_json::from_value(cut) {
                return Some(cut);
            }
        }
        longest /= 2;
    }
    None
}

/// Cuts every text in it that's over `longest` bytes.
fn shorten(value: &mut Value, longest: usize) {
    match value {
        Value::String(text) if text.len() > longest => {
            text.truncate(text.floor_char_boundary(longest));
        }
        Value::Array(values) => values.iter_mut().for_each(|v| shorten(v, longest)),
        Value::Object(fields) => fields.values_mut().for_each(|v| shorten(v, longest)),
        _ => {}
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tools::ToolCallFunction;
    use serde_json::json;

    fn message(id: i64, role: &str, content: &str) -> PersistedMessage {
        PersistedMessage {
            id,
            role: role.into(),
            content: content.into(),
            created_at: 1000 + id,
            ..Default::default()
        }
    }

    fn calling(id: i64, names: &[&str]) -> PersistedMessage {
        let call = |name: &&str| ToolCall {
            id: Some(format!("c-{name}")),
            function: ToolCallFunction {
                name: name.to_string(),
                arguments: json!({ "n": 1 }),
            },
            ..Default::default()
        };
        PersistedMessage {
            tool_calls: Some(names.iter().map(call).collect()),
            ..message(id, "assistant", "")
        }
    }

    fn whole(mut messages: Vec<PersistedMessage>) -> Transcript {
        let results = take_results(&mut messages);
        Transcript::of(messages, Around::new(results, HashMap::new(), vec![]))
    }

    fn json_of(items: &[ThreadItem]) -> Value {
        serde_json::to_value(items).unwrap()
    }

    fn ids(page: &Page) -> Vec<i64> {
        page.items.iter().map(|item| item.id.message_id).collect()
    }

    #[test]
    fn every_row_is_what_it_shows() {
        let file = attachments::Attachment {
            id: "a1".into(),
            kind: AttachmentKind::Binary,
            name: "dump".into(),
            mime: "application/octet-stream".into(),
            size: 9,
            original_path: Some("/home/me/dump".into()),
            stored_path: None,
            stored_size: 0,
            width: None,
            height: None,
            downscaled: false,
            truncated: false,
        };
        let open = crate::mentions::MENTIONS_OPEN;
        let with_file = format!("Look{open}[\"a.rs\"]'>contents");
        let mut both = calling(3, &["read", "write"]);
        both.content = "First".into();
        let plan = json!({ "planId": "p", "plan": { "kind": "items", "entries": [{ "content": "Do", "status": "in_progress" }] } });
        let switch = json!({ "from": { "agent": "A" }, "to": { "agent": "B", "model": "M" }, "handoff": "handedOff" });
        let page = whole(vec![
            PersistedMessage {
                attachments: vec![file],
                client_id: Some("mine".into()),
                duration_seconds: Some(7),
                ..message(1, "user", &with_file)
            },
            message(2, "thinking", "Hm"),
            both,
            PersistedMessage {
                // The second one was faster.
                answers: Some(db::call_item(3, 1)),
                ..message(4, "tool", "wrote it")
            },
            message(5, "plan", &plan.to_string()),
            message(6, "plan", r#"{ "planId": "p", "plan": null }"#),
            message(7, super::super::agent_switch::ROLE, &switch.to_string()),
            message(8, "compaction", " "),
            PersistedMessage {
                notice: Some("handed_back".into()),
                ..message(9, "event", "Done")
            },
            message(10, "from_the_future", "?"),
        ])
        .page(None, false);
        assert_eq!(page.before, None);
        let id = |message_id: i64, part: u32| json!({ "messageId": message_id, "part": part });
        assert_eq!(
            json_of(&page.items),
            json!([
                { "type": "user", "id": id(1, 0), "at": 1001, "text": "Look", "files": ["a.rs"],
                  "attachments": [{ "id": "a1", "kind": "file", "name": "dump",
                    "mime": "application/octet-stream", "size": 9, "originalPath": "/home/me/dump" }],
                  "clientId": "mine", "turnSeconds": 7 },
                { "type": "thinking", "id": id(2, 0), "at": 1002, "text": "Hm" },
                { "type": "reply", "id": id(3, 0), "at": 1003, "text": "First" },
                { "type": "tool", "id": id(3, 1), "at": 1003,
                  "call": { "callId": "c-read", "name": "read", "arguments": { "n": 1 } } },
                { "type": "tool", "id": id(3, 2), "at": 1003, "result": "wrote it",
                  "call": { "callId": "c-write", "name": "write", "arguments": { "n": 1 } } },
                { "type": "plan", "id": id(5, 0), "at": 1005, "planId": "p",
                  "plan": { "kind": "items", "items": [{ "text": "Do", "status": "in_progress" }] } },
                { "type": "plan", "id": id(6, 0), "at": 1006, "planId": "p" },
                { "type": "agent_switch", "id": id(7, 0), "at": 1007, "from": { "agent": "A" },
                  "to": { "agent": "B", "model": "M" }, "handoff": "handed_off" },
                { "type": "compaction", "id": id(8, 0), "at": 1008 },
                { "type": "note", "id": id(9, 0), "at": 1009, "text": "Done", "notice": "handed_back" },
            ])
        );
    }

    /// Up to v27: results in the order of their calls, the time on the reply,
    /// and background results that opened no turn.
    #[test]
    fn older_threads_read_the_same() {
        let timed = |id, content: &str, seconds| PersistedMessage {
            duration_seconds: Some(seconds),
            ..message(id, "assistant", content)
        };
        let page = whole(vec![
            message(1, "user", "Go"),
            calling(2, &["read"]),
            message(3, "tool", "read it"),
            timed(4, "Done", 12),
            calling(5, &["sub_agent_result"]),
            message(6, "tool", "It's fine"),
            calling(7, &["terminal_exited"]),
            message(8, "tool", "exit 0"),
            timed(9, "Good", 3),
        ])
        .page(None, false);
        let shown: Vec<_> = json_of(&page.items)
            .as_array()
            .unwrap()
            .iter()
            .map(|item| {
                let text = item.get("text").or(item.get("result")).cloned();
                let id = item["id"]["messageId"].clone();
                json!([id, item["type"], text, item.get("turnSeconds")])
            })
            .collect();
        assert_eq!(
            json!(shown),
            json!([
                [1, "user", "Go", 12],
                [2, "tool", "read it", null],
                [4, "reply", "Done", null],
                [5, "turn_start", null, 3],
                [5, "tool", "It's fine", null],
                [7, "tool", "exit 0", null],
                [9, "reply", "Good", null],
            ])
        );
    }

    /// Every page together is the whole thread, each message once.
    #[test]
    fn pages_go_back_from_the_end_a_turn_at_a_time() {
        let turns = |count: i64, length: i64| {
            let mut messages = Vec::new();
            for turn in 0..count {
                let first = turn * length + 1;
                messages.push(message(first, "user", "Go on"));
                for id in first + 1..first + length {
                    messages.push(message(id, "assistant", "Yes"));
                }
            }
            whole(messages)
        };
        let page = PAGE as i64;
        // Turns of 40: the page is as long as it takes to begin with one.
        let last = turns(4, 40).page(None, false);
        assert_eq!(ids(&last), Vec::from_iter(41..=160));
        let first = turns(4, 40).page(last.before, false);
        assert_eq!(ids(&first), Vec::from_iter(1..=40));
        assert_eq!(first.before, None);
        // One longer than twice that is cut.
        let cut = turns(1, 3 * page).page(None, false);
        assert_eq!(cut.items.len(), 2 * PAGE);
        assert_eq!(cut.before, Some(page + 1));
        assert!(whole(vec![]).page(None, false).items.is_empty());
        assert!(turns(1, 3).page(Some(1), false).items.is_empty());
    }

    #[test]
    fn the_plans_that_hold_are_the_last_of_their_kind() {
        let plan = |id, plan_id: &str, plan: Value| {
            let content = json!({ "planId": plan_id, "plan": plan }).to_string();
            message(id, "plan", &content)
        };
        let list = json!({ "kind": "items", "items": [{ "text": "Do", "status": "pending" }] });
        let text = json!({ "kind": "text", "text": "The plan" });
        let held = |messages| {
            let plans = whole(messages).plans();
            Vec::from_iter(plans.iter().map(|item| item.id.message_id))
        };
        assert_eq!(
            held(vec![
                plan(1, "a", list.clone()),
                plan(2, "b", list.clone()),
                plan(3, "c", text.clone()),
                plan(4, "a", Value::Null),
            ]),
            [2, 3]
        );
        assert_eq!(
            held(vec![
                plan(1, "a", list),
                plan(2, "a", text),
                plan(3, "a", Value::Null)
            ]),
            [0; 0]
        );
    }

    #[test]
    fn a_phone_gets_no_more_than_fits() {
        let long = "x\n".repeat(MAX_TEXT / 4);
        let messages = (1..=12).map(|id| message(id, "assistant", &long)).collect();
        let page = whole(messages).page(None, true);
        assert!(page.items.len() < 12 && page.items.len() > 1);
        assert_eq!(page.before, Some(page.items[0].id.message_id));
        assert!(size(&page.items) <= MAX_BYTES);
        assert!(page.items.iter().all(|item| !item.is_cut));

        // One that wouldn't by itself is cut, wherever its text is.
        let mut call = calling(1, &["write"]);
        call.tool_calls.as_mut().unwrap()[0].function.arguments =
            json!({ "path": "a.rs", "content": "é\0".repeat(MAX_MESSAGE_BYTES) });
        let page = whole(vec![call]).page(None, true);
        assert!(page.items[0].is_cut && size(&page.items) <= MAX_BYTES);
        let ThreadEntry::Tool { call, .. } = &page.items[0].entry else {
            panic!("{page:?}");
        };
        assert_eq!(call.arguments["path"], "a.rs");

        // One with no text to cut says so.
        let mut call = calling(1, &["draw"]);
        call.tool_calls.as_mut().unwrap()[0].function.arguments = json!(vec![1; MAX_BYTES]);
        let page = whole(vec![call]).page(None, true);
        assert!(matches!(
            &page.items[..],
            [ThreadItem {
                entry: ThreadEntry::Status { .. },
                is_cut: true,
                ..
            }]
        ));
    }
}
