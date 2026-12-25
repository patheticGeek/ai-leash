//! A thread's transcript as a phone reads it (`ai_leash_protocol::transcript`):
//! the saved one, a page at a time, and what the window hears of the thread
//! (`thread://{id}/…`) as the topic's events.
//!
//! What a phone doesn't need stays here: where files lie, the contents that
//! went along with a mention. What's too long for a message is cut.

use crate::attachments::{self, AttachmentKind};
use crate::db::PersistedMessage;
use crate::thread::events as desktop;
use crate::tools::{ToolCall as SavedCall, MAX_TOOL_OUTPUT};
use ai_leash_protocol::rpc::{ThreadTopicEvent, ThreadsHistoryResult, MAX_MESSAGE_BYTES};
use ai_leash_protocol::transcript as phone;
use ai_leash_protocol::transcript::{Note, TranscriptEntry, TranscriptItem, UserMessage};
use ai_leash_protocol::usage;
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{HashMap, VecDeque};

/// The most a page's items, or an event, take up. Half a message, so there's
/// always room for what goes around them.
pub const MAX_BYTES: usize = MAX_MESSAGE_BYTES / 2;

/// Messages or threads in a page, unless the phone says: as many as Slack's
/// `conversations.history` gives by default.
pub const PAGE: usize = 100;

/// Ends a text that was too long to send.
const CUT: &str = "\n… Cut short: all of it is on the computer.";

/// The event a phone gets for the window's `thread://{id}/{kind}`. None: it's
/// nothing to a phone. A `user_message` is none either: not every message has
/// one, so `hub::on_message_saved` tells of them all.
pub fn event(kind: &str, payload: &str) -> Option<ThreadTopicEvent> {
    use ThreadTopicEvent as Event;
    let event = match kind {
        "chunk" => Event::Text {
            text: read(payload)?,
        },
        "thinking" => Event::Thinking {
            text: read(payload)?,
        },
        "message_break" => Event::MessageBreak,
        "status" => Event::Status {
            text: read(payload)?,
        },
        "attachment" => Event::Attachment {
            attachment: attachment(read(payload)?),
        },
        "tool_call" => {
            let call: desktop::ToolCallEvent = read(payload)?;
            Event::ToolCall {
                call: phone::ToolCall {
                    call_id: call.id,
                    name: call.name,
                    arguments: call.arguments,
                    kind: call.kind,
                    locations: call.locations,
                },
            }
        }
        "tool_call_update" => {
            let update: desktop::ToolCallUpdateEvent = read(payload)?;
            Event::ToolUpdate {
                call_id: update.id,
                name: update.name,
                arguments: update.arguments,
                kind: update.kind,
                locations: update.locations,
            }
        }
        "tool_output" => {
            let output: desktop::ToolOutputEvent = read(payload)?;
            Event::ToolOutput {
                call_id: output.id,
                output: end_of(&output.output, MAX_TOOL_OUTPUT).to_string(),
            }
        }
        "tool_result" => {
            let result: desktop::ToolResultEvent = read(payload)?;
            Event::ToolResult {
                call_id: result.id,
                result: result.result,
            }
        }
        "sub_agent_start" => {
            let started: SubAgentStart = read(payload)?;
            Event::SubAgentStart {
                call_id: started.call_id,
                thread_id: started.sub_thread_id,
                description: started.description,
                prompt: started.prompt,
                model: started.model,
                effort: started.effort,
            }
        }
        "agent_message" => {
            let message: FromThread = read(payload)?;
            Event::User(user(&message.content, Vec::new(), Some(message.from)))
        }
        "board_note" => {
            let note: FromThread = read(payload)?;
            Event::Note(Note {
                text: note.content,
                from_thread_id: Some(note.from),
            })
        }
        "plan" => Event::Plan(plan_change(read(payload)?)),
        "turn_start" => Event::TurnStart,
        "turn_report" => Event::TurnReport {
            report: report(read(payload)?),
        },
        "compaction" => {
            let compaction: desktop::CompactionEvent = read(payload)?;
            Event::Compaction(phone::Compaction {
                compaction_id: compaction.compaction_id,
                summary: compaction.summary,
            })
        }
        "agent_switch" => Event::AgentSwitch(agent_switch(read(payload)?)),
        "usage" => Event::Usage {
            usage: read::<Option<usage::ContextUsage>>(payload)?.map(context_usage),
        },
        "rate_limit" => Event::RateLimit {
            rate_limit: read::<Option<usage::RateLimitResume>>(payload)?.map(rate_limit),
        },
        "done" => Event::Done,
        "error" => Event::Error {
            message: read(payload)?,
        },
        "acp_session_restore_failed" => Event::SessionLost {
            message: read(payload)?,
        },
        "acp_history_truncated" => Event::HistoryHidden {
            hidden: read(payload)?,
        },
        _ => return None,
    };
    fit(event)
}

/// Someone's message, as it was just saved.
pub fn user_event(content: &str, attachments: &[attachments::Attachment]) -> ThreadTopicEvent {
    let message = user(content, attachments.to_vec(), None);
    fit(ThreadTopicEvent::User(message)).unwrap_or(ThreadTopicEvent::HistoryChanged)
}

/// Adds `next` to `last` if one event can say both: more of the same text.
pub fn join(last: &mut ThreadTopicEvent, next: &ThreadTopicEvent) -> bool {
    use ThreadTopicEvent::{Text, Thinking, ToolOutput};
    match (last, next) {
        (Text { text }, Text { text: more }) | (Thinking { text }, Thinking { text: more })
            if text.len() + more.len() <= MAX_TOOL_OUTPUT =>
        {
            text.push_str(more);
            true
        }
        // The later one has all of it.
        (
            ToolOutput { call_id, output },
            ToolOutput {
                call_id: same,
                output: newer,
            },
        ) if call_id == same => {
            output.clone_from(newer);
            true
        }
        _ => false,
    }
}

/// The page of `messages` (a whole thread, oldest first) that ends before
/// `before`.
pub fn page(
    mut messages: Vec<PersistedMessage>,
    before: Option<i64>,
    limit: Option<usize>,
) -> ThreadsHistoryResult {
    let limit = limit.unwrap_or(PAGE).max(1);
    let mut results = take_results(&mut messages);
    if let Some(before) = before {
        messages.truncate(messages.partition_point(|m| m.id < before));
    }
    // Newest first, as they're taken.
    let mut taken: Vec<Vec<TranscriptItem>> = Vec::new();
    let (mut bytes, mut oldest) = (0, None);
    let mut has_older = false;
    while let Some(message) = messages.pop() {
        let (id, at) = (message.id, message.created_at);
        let opens_turn = matches!(message.role.as_str(), "user" | "turn_start");
        let items = fit(items(message, &mut results)).unwrap_or_else(|| {
            let text = "This is too long to send to a phone.".into();
            vec![item(id, at, TranscriptEntry::Status { text })]
        });
        let size = size(&items);
        if oldest.is_some() && bytes + size > MAX_BYTES {
            has_older = true;
            break;
        }
        bytes += size;
        oldest = Some(id);
        taken.push(items);
        // Only a long turn is cut in two.
        if taken.len() >= limit && (opens_turn || taken.len() >= 2 * limit) {
            break;
        }
    }
    ThreadsHistoryResult {
        items: taken.into_iter().rev().flatten().collect(),
        before: oldest.filter(|_| has_older || !messages.is_empty()),
    }
}

/// Which call a result answers isn't saved with it: it's the first one that
/// had none, as when the window reads a thread (`messagesToEntries`). By the
/// call's message, and its place in it.
fn take_results(messages: &mut [PersistedMessage]) -> HashMap<(i64, usize), String> {
    let mut waiting = VecDeque::new();
    let mut results = HashMap::new();
    for message in messages {
        if message.role == "tool" {
            if let Some(call) = waiting.pop_front() {
                results.insert(call, std::mem::take(&mut message.content));
            }
        }
        let calls = message.tool_calls.iter().flatten().enumerate();
        waiting.extend(calls.map(|(n, _)| (message.id, n)));
    }
    results
}

fn item(id: i64, at: i64, entry: TranscriptEntry) -> TranscriptItem {
    TranscriptItem {
        entry,
        id,
        at,
        turn_seconds: None,
    }
}

/// What one saved message is to a phone.
fn items(
    message: PersistedMessage,
    results: &mut HashMap<(i64, usize), String>,
) -> Vec<TranscriptItem> {
    let (id, at, text) = (message.id, message.created_at, message.content);
    let report = message.turn_report.map(report);
    let entry = match message.role.as_str() {
        "user" => TranscriptEntry::User {
            message: user(&text, message.attachments, message.from_thread_id),
            report,
        },
        "thinking" if !text.is_empty() => TranscriptEntry::Thinking { text },
        "event" => TranscriptEntry::Note(Note {
            text,
            from_thread_id: message.from_thread_id,
        }),
        "status" => TranscriptEntry::Status { text },
        "plan" => match serde_json::from_str(&text) {
            Ok(change) => TranscriptEntry::Plan(plan_change(change)),
            Err(_) => return Vec::new(),
        },
        "turn_start" => TranscriptEntry::TurnStart { report },
        "compaction" => TranscriptEntry::Compaction(phone::Compaction {
            compaction_id: None,
            summary: Some(text).filter(|text| !text.trim().is_empty()),
        }),
        "agent_switch" => match serde_json::from_str(&text) {
            Ok(change) => TranscriptEntry::AgentSwitch(agent_switch(change)),
            Err(_) => return Vec::new(),
        },
        "assistant" => {
            let calls = message.tool_calls.unwrap_or_default();
            let attachments: Vec<_> = message.attachments.into_iter().map(attachment).collect();
            let mut items = Vec::new();
            if calls.is_empty() || !text.is_empty() || !attachments.is_empty() {
                items.push(item(id, at, TranscriptEntry::Reply { text, attachments }));
            }
            items.extend(calls.into_iter().enumerate().map(|(n, call)| {
                let result = results.remove(&(id, n));
                let call = saved_call(call);
                item(id, at, TranscriptEntry::Tool { call, result })
            }));
            items[0].turn_seconds = message.duration_seconds;
            return items;
        }
        // A `tool` message is its call's result.
        _ => return Vec::new(),
    };
    vec![item(id, at, entry)]
}

/// `content` as it's saved, with what its mentions stand for after it.
fn user(
    content: &str,
    attachments: Vec<attachments::Attachment>,
    from_thread_id: Option<String>,
) -> UserMessage {
    UserMessage {
        text: crate::mentions::strip_trailer(content).to_string(),
        attachments: attachments.into_iter().map(attachment).collect(),
        threads: crate::board::thread_mentions::ids(content),
        from_thread_id,
    }
}

pub fn attachment(file: attachments::Attachment) -> phone::Attachment {
    phone::Attachment {
        id: file.id,
        kind: match file.kind {
            AttachmentKind::Image => phone::AttachmentKind::Image,
            AttachmentKind::Text => phone::AttachmentKind::Text,
            AttachmentKind::Binary => phone::AttachmentKind::File,
        },
        name: file.name,
        mime: file.mime,
        size: file.size,
        width: file.width,
        height: file.height,
    }
}

fn saved_call(call: SavedCall) -> phone::ToolCall {
    phone::ToolCall {
        call_id: call.id,
        name: call.function.name,
        arguments: call.function.arguments,
        kind: call.kind,
        locations: call.locations,
    }
}

fn plan_change(change: desktop::PlanEvent) -> phone::PlanChange {
    let plan = change.plan.map(|plan| match plan {
        desktop::Plan::Items { entries } => phone::Plan::Items {
            items: entries.into_iter().map(plan_item).collect(),
        },
        desktop::Plan::Text { text, approval } => phone::Plan::Text {
            text,
            approval: approval.map(|approval| match approval {
                desktop::PlanApproval::Pending => phone::PlanApproval::Pending,
                desktop::PlanApproval::Approved => phone::PlanApproval::Approved,
                desktop::PlanApproval::Rejected => phone::PlanApproval::Rejected,
            }),
        },
    });
    phone::PlanChange {
        plan_id: change.plan_id,
        plan,
    }
}

fn plan_item(item: desktop::PlanItem) -> phone::PlanItem {
    phone::PlanItem {
        text: item.content,
        status: match item.status {
            desktop::PlanItemStatus::Pending => phone::PlanItemStatus::Pending,
            desktop::PlanItemStatus::InProgress => phone::PlanItemStatus::InProgress,
            desktop::PlanItemStatus::Completed => phone::PlanItemStatus::Completed,
            desktop::PlanItemStatus::Cancelled => phone::PlanItemStatus::Cancelled,
        },
    }
}

fn agent_switch(change: desktop::AgentSwitchEvent) -> phone::AgentSwitch {
    let side = |side: desktop::AgentSide| phone::AgentSide {
        agent: side.agent,
        model: side.model,
    };
    phone::AgentSwitch {
        from: side(change.from),
        to: side(change.to),
        handoff: change.handoff.map(|handoff| match handoff {
            desktop::Handoff::Seeded => phone::Handoff::Seeded,
            desktop::Handoff::Generating => phone::Handoff::Generating,
            desktop::Handoff::HandedOff => phone::Handoff::HandedOff,
            desktop::Handoff::Failed => phone::Handoff::Failed,
        }),
        note: change.note,
        error: change.error,
    }
}

fn report(report: usage::TurnReport) -> phone::TurnReport {
    let costs = report.costs.into_iter().map(|cost| phone::Amount {
        amount: cost.amount,
        unit: cost.unit,
    });
    phone::TurnReport {
        costs: costs.collect(),
        permission_denials: report.permission_denials,
        compactions: report.compactions,
        model: report.model.map(|model| phone::TurnModel {
            id: model.id,
            name: model.name,
            provider: model.provider,
            agent: model.agent,
            effort: model.effort,
            picked_effort: model.picked_effort,
            auto: model.auto,
        }),
    }
}

pub fn context_usage(usage: usage::ContextUsage) -> phone::ContextUsage {
    phone::ContextUsage {
        prompt_tokens: usage.prompt_tokens,
        completion_tokens: usage.completion_tokens,
        context_length: usage.context_length,
    }
}

pub fn rate_limit(limit: usage::RateLimitResume) -> phone::RateLimit {
    phone::RateLimit {
        message: limit.message,
        resets_at: limit.reset_at / 1000,
        resumes: limit.armed,
    }
}

/// `thread://{id}/sub_agent_start`, which has no type of its own.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SubAgentStart {
    call_id: Option<String>,
    sub_thread_id: String,
    description: String,
    prompt: String,
    model: String,
    effort: Option<String>,
}

/// `agent_message` and `board_note`, likewise.
#[derive(Deserialize)]
struct FromThread {
    from: String,
    content: String,
}

fn read<T: DeserializeOwned>(payload: &str) -> Option<T> {
    serde_json::from_str(payload).ok()
}

fn size(value: &impl Serialize) -> usize {
    serde_json::to_string(value).map_or(0, |text| text.len())
}

/// `value`, with its longest texts cut until it's no more than `MAX_BYTES`.
/// None: even that isn't enough.
fn fit<T: Serialize + DeserializeOwned>(value: T) -> Option<T> {
    if size(&value) <= MAX_BYTES {
        return Some(value);
    }
    let whole = serde_json::to_value(value).ok()?;
    let mut longest = MAX_BYTES / 2;
    // Ids and the like are never as long as this.
    while longest >= 1024 {
        let mut cut = whole.clone();
        shorten(&mut cut, longest);
        if size(&cut) <= MAX_BYTES {
            return serde_json::from_value(cut).ok();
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
            text.push_str(CUT);
        }
        Value::Array(values) => values.iter_mut().for_each(|v| shorten(v, longest)),
        Value::Object(fields) => fields.values_mut().for_each(|v| shorten(v, longest)),
        _ => {}
    }
}

fn end_of(text: &str, bytes: usize) -> &str {
    &text[text.ceil_char_boundary(text.len().saturating_sub(bytes))..]
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn message(id: i64, role: &str, content: &str) -> PersistedMessage {
        PersistedMessage {
            id,
            role: role.into(),
            content: content.into(),
            tool_calls: None,
            created_at: 1000 + id,
            duration_seconds: None,
            from_thread_id: None,
            attachments: vec![],
            notice: None,
            turn_report: None,
        }
    }

    fn calling(id: i64, names: &[&str]) -> PersistedMessage {
        let call = |name: &&str| SavedCall {
            id: Some(format!("c-{name}")),
            function: crate::tools::ToolCallFunction {
                name: name.to_string(),
                arguments: json!({ "n": 1 }),
            },
            ..SavedCall::default()
        };
        PersistedMessage {
            tool_calls: Some(names.iter().map(call).collect()),
            ..message(id, "assistant", "")
        }
    }

    fn ids(page: &ThreadsHistoryResult) -> Vec<i64> {
        page.items.iter().map(|item| item.id).collect()
    }

    #[test]
    fn a_saved_thread_is_what_the_window_shows() {
        let file = attachments::Attachment {
            id: "a1".into(),
            kind: AttachmentKind::Binary,
            name: "dump".into(),
            mime: "application/octet-stream".into(),
            size: 9,
            original_path: Some("/home/me/dump".into()),
            stored_path: Some("/data/a1/dump".into()),
            stored_size: 9,
            width: None,
            height: None,
            downscaled: false,
            truncated: false,
        };
        let open = crate::mentions::MENTIONS_OPEN;
        let with_file = format!("Look{open}[\"a.rs\"]'>secret");
        let mut both = calling(3, &["read", "write"]);
        both.content = "First".into();
        both.duration_seconds = Some(7);
        let plan = json!({ "planId": "p", "plan": { "kind": "items", "entries": [{ "content": "Do", "status": "in_progress" }] } });
        let switch = json!({ "from": { "agent": "A" }, "to": { "agent": "B", "model": "M" }, "handoff": "handedOff" });
        let page = page(
            vec![
                PersistedMessage {
                    attachments: vec![file],
                    ..message(1, "user", &with_file)
                },
                message(2, "thinking", ""),
                both,
                message(4, "tool", "read it"),
                message(5, "plan", &plan.to_string()),
                message(6, "agent_switch", &switch.to_string()),
                message(7, "compaction", " "),
                message(8, "from_the_future", "?"),
            ],
            None,
            None,
        );
        assert_eq!(page.before, None);
        let items = serde_json::to_value(&page.items).unwrap();
        assert!(!items.to_string().contains("/home/me"));
        assert!(!items.to_string().contains("/data"));
        assert_eq!(items[0]["text"], "Look");
        assert_eq!(items[0]["attachments"][0]["kind"], "file");
        let rest = &items.as_array().unwrap()[1..];
        assert_eq!(
            json!(rest),
            json!([
                { "type": "reply", "id": 3, "at": 1003, "text": "First", "turnSeconds": 7 },
                { "type": "tool", "id": 3, "at": 1003, "result": "read it",
                  "call": { "callId": "c-read", "name": "read", "arguments": { "n": 1 } } },
                { "type": "tool", "id": 3, "at": 1003,
                  "call": { "callId": "c-write", "name": "write", "arguments": { "n": 1 } } },
                { "type": "plan", "id": 5, "at": 1005, "planId": "p",
                  "plan": { "kind": "items", "items": [{ "text": "Do", "status": "in_progress" }] } },
                { "type": "agent_switch", "id": 6, "at": 1006, "from": { "agent": "A" },
                  "to": { "agent": "B", "model": "M" }, "handoff": "handed_off" },
                { "type": "compaction", "id": 7, "at": 1007 },
            ])
        );
    }

    /// Every page together is the whole thread, each message once.
    #[test]
    fn pages_go_back_from_the_end_a_turn_at_a_time() {
        let thread = || {
            let mut messages = Vec::new();
            for turn in 0..3 {
                let id = turn * 4;
                messages.push(message(id + 1, "user", "Go on"));
                messages.push(calling(id + 2, &["read"]));
                messages.push(message(id + 3, "tool", &format!("result {turn}")));
                messages.push(message(id + 4, "assistant", "Done"));
            }
            messages
        };
        let last = page(thread(), None, Some(3));
        // One more than asked for, which is where the turn began. The result
        // is in its call.
        assert_eq!(ids(&last), [9, 10, 12]);
        assert_eq!(last.before, Some(9));
        assert!(matches!(
            &last.items[1].entry,
            TranscriptEntry::Tool { result: Some(result), .. } if result == "result 2"
        ));
        let rest = page(thread(), last.before, Some(5));
        assert_eq!(ids(&rest), [1, 2, 4, 5, 6, 8]);
        assert_eq!(rest.before, None);
        // A turn longer than twice that is cut.
        let cut = page(thread(), None, Some(1));
        assert_eq!((ids(&cut), cut.before), (vec![12], Some(11)));
        // The result is on this page, and its call on the one before.
        let call = page(thread(), Some(11), Some(1));
        assert!(matches!(
            &call.items.last().unwrap().entry,
            TranscriptEntry::Tool { result: Some(result), .. } if result == "result 2"
        ));
        assert_eq!(page(vec![], None, None).items, []);
        assert_eq!(page(thread(), Some(1), None).items, []);
    }

    #[test]
    fn a_page_fits_in_a_message() {
        let long = "x\n".repeat(MAX_BYTES / 4);
        let messages = (1..=5).map(|id| message(id, "assistant", &long)).collect();
        let page = page(messages, None, None);
        assert!(page.items.len() < 5 && !page.items.is_empty());
        assert_eq!(page.before, Some(page.items[0].id));
        assert!(size(&page) < MAX_MESSAGE_BYTES);

        // One that wouldn't by itself is cut, wherever its text is.
        let mut call = calling(1, &["write"]);
        let huge = "é\0".repeat(MAX_MESSAGE_BYTES);
        call.tool_calls.as_mut().unwrap()[0].function.arguments =
            json!({ "path": "a.rs", "content": huge });
        let page = super::page(vec![call], None, None);
        assert!(size(&page) < MAX_MESSAGE_BYTES);
        let TranscriptEntry::Tool { call, .. } = &page.items[0].entry else {
            panic!("{page:?}");
        };
        assert_eq!(call.arguments["path"], "a.rs");
        assert!(call.arguments["content"].as_str().unwrap().ends_with(CUT));

        // One with no text to cut says so.
        let mut call = calling(1, &["draw"]);
        call.tool_calls.as_mut().unwrap()[0].function.arguments = json!(vec![1; MAX_BYTES]);
        let page = super::page(vec![call], None, None);
        assert!(matches!(
            &page.items[..],
            [TranscriptItem {
                entry: TranscriptEntry::Status { .. },
                id: 1,
                ..
            }]
        ));
    }

    /// Everything the window hears that a phone does too, as the backend
    /// writes it.
    #[test]
    fn the_windows_events_are_the_phones() {
        let tell = |kind: &str, payload: Value| {
            event(kind, &payload.to_string()).map(|event| serde_json::to_value(event).unwrap())
        };
        let native = desktop::ToolCallEvent::native("c1", "read_file", json!({ "path": "a" }));
        let update = desktop::ToolCallUpdateEvent {
            id: "c1".into(),
            name: Some("Read a".into()),
            ..Default::default()
        };
        let output = desktop::ToolOutputEvent {
            id: "c1".into(),
            output: format!("{}é", "x".repeat(MAX_TOOL_OUTPUT)),
        };
        let limit = usage::RateLimitResume {
            message: "Limit".into(),
            reset_at: 5000,
            armed: true,
        };
        for (kind, payload, expected) in [
            (
                "chunk",
                json!("Hi"),
                json!({ "type": "text", "text": "Hi" }),
            ),
            (
                "thinking",
                json!("Hm"),
                json!({ "type": "thinking", "text": "Hm" }),
            ),
            (
                "message_break",
                json!(null),
                json!({ "type": "message_break" }),
            ),
            (
                "tool_call",
                json!(native),
                json!({ "type": "tool_call", "call": { "callId": "c1", "name": "read_file", "arguments": { "path": "a" } } }),
            ),
            (
                "tool_call_update",
                json!(update),
                json!({ "type": "tool_update", "callId": "c1", "name": "Read a" }),
            ),
            (
                "tool_result",
                json!(desktop::ToolResultEvent::new("c1", "ok")),
                json!({ "type": "tool_result", "callId": "c1", "result": "ok" }),
            ),
            (
                "board_note",
                json!({ "from": "t2", "content": "Done", "notice": null }),
                json!({ "type": "note", "text": "Done", "fromThreadId": "t2" }),
            ),
            (
                "agent_message",
                json!({ "from": "t2", "content": "Go" }),
                json!({ "type": "user", "text": "Go", "fromThreadId": "t2" }),
            ),
            (
                "turn_report",
                json!(usage::TurnReport::default()),
                json!({ "type": "turn_report", "report": { "compactions": 0 } }),
            ),
            ("usage", json!(null), json!({ "type": "usage" })),
            (
                "rate_limit",
                json!(limit),
                json!({ "type": "rate_limit", "rateLimit": { "message": "Limit", "resetsAt": 5, "resumes": true } }),
            ),
            (
                "sub_agent_start",
                json!({ "callId": "c2", "subThreadId": "s1", "description": "Look", "prompt": "Look around", "model": "m", "effort": null }),
                json!({ "type": "sub_agent_start", "callId": "c2", "threadId": "s1", "description": "Look", "prompt": "Look around", "model": "m" }),
            ),
            ("done", json!(null), json!({ "type": "done" })),
            (
                "error",
                json!("No"),
                json!({ "type": "error", "message": "No" }),
            ),
            (
                "acp_session_restore_failed",
                json!("Gone"),
                json!({ "type": "session_lost", "message": "Gone" }),
            ),
            (
                "acp_history_truncated",
                json!(true),
                json!({ "type": "history_hidden", "hidden": true }),
            ),
        ] {
            assert_eq!(tell(kind, payload), Some(expected), "{kind}");
        }
        // The end of it, since that's where it goes on.
        let told = tell("tool_output", json!(output)).unwrap();
        let told = told["output"].as_str().unwrap();
        assert!(told.len() <= MAX_TOOL_OUTPUT && told.ends_with("xé"));
        for kind in ["user_message", "system_prompt", "title", "agent_mode"] {
            assert_eq!(tell(kind, json!("x")), None, "{kind}");
        }
        // Nor does one that isn't what it was.
        assert_eq!(tell("tool_result", json!({ "id": 3 })), None);
    }

    #[test]
    fn what_adds_up_is_told_at_once() {
        let text = |text: &str| ThreadTopicEvent::Text { text: text.into() };
        let output = |output: &str| ThreadTopicEvent::ToolOutput {
            call_id: "c".into(),
            output: output.into(),
        };
        let mut last = text("Hel");
        assert!(join(&mut last, &text("lo")));
        assert_eq!(last, text("Hello"));
        assert!(!join(&mut last, &ThreadTopicEvent::MessageBreak));
        let mut last = output("a");
        assert!(join(&mut last, &output("ab")));
        assert_eq!(last, output("ab"));
        assert!(!join(&mut last, &text("b")));
    }
}
