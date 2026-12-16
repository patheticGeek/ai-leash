//! Usage-limit auto-resume, ACP-generic. When a `session/prompt` request
//! fails with JSON-RPC error data `{"errorKind": "rate_limit", "rateLimit":
//! {"resetsAt": <unix secs>, "rateLimitType": ...}}` (Claude Code's adapter
//! sends this) — or, failing that, with an error whose text reads like a
//! usage limit and says when it resets (`limit_from_text`; GitHub Copilot
//! CLI sends a bare "You have exceeded your monthly quota") — the limit is
//! recorded per conversation in `db::rate_limit`, persisted, so the banner
//! and an armed resume survive an app restart. It stays pending until a
//! message goes out (typed, woken by the board, or the auto-resume itself)
//! or a turn completes; board notes and the saved error row don't hide it.
//! The user's answer to the banner is stored with the limit, so a newer
//! limit is asked about afresh — unless Settings > Chat's "Resume
//! automatically" is on, which arms every new limit straight away.
//!
//! A limit belongs to the agent's login. A task chat the project chat
//! follows on the *same* agent has no banner or timer of its own: its limit
//! is mirrored onto the project chat (`via`), whose resume tells it to
//! message the task chats that stopped. A followed task chat on a
//! *different* agent keeps its own banner and timer; the project chat shows
//! that limit too (naming the task) and gets a note when it's hit and when
//! the task resumes.

use super::process::{agent_label, same_agent};
use super::AcpCommand;
use crate::chat::{self, ChatMessage};
use crate::db;
use crate::state::AppState;
use chrono::{Datelike, Local, NaiveDate, NaiveTime, TimeZone, Utc};
use chrono_tz::Tz;
use regex::Regex;
use serde::Serialize;
use serde_json::json;
use std::sync::OnceLock;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, State};

/// What kind of conversation a resume prompt goes to, which picks its
/// wording.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum ResumeKind {
    /// A board task's chat.
    TaskChat,
    SubAgent,
    /// The project chat or a normal chat.
    Chat,
}

impl ResumeKind {
    fn of(db: &db::Db, session_id: &str) -> Self {
        if db::task_for_conversation(db, session_id).is_some() {
            Self::TaskChat
        } else if db::is_sub_agent(db, session_id) {
            Self::SubAgent
        } else {
            Self::Chat
        }
    }
}

/// The message sent when a limit resets. A limit belongs to the agent's
/// login, so it lifts for every chat that uses the same agent — and only
/// those: chats on other agents have limits of their own, so the prompt
/// says so rather than telling the agent they're free. The agent's own
/// history still says its task chats and sub-agents were blocked, so a bare
/// "continue" let it conclude they still were and do their work itself.
/// Followed task chats on the same agent and sub-agents have no timer of
/// their own (the project chat / parent deals with them), so the chat that
/// resumes is told to restart them.
fn resume_prompt(kind: ResumeKind, agent: Option<&str>) -> String {
    let on = agent.map(|a| format!(" on {a}")).unwrap_or_default();
    let others = "Chats on other agents have limits of their own, and this says nothing about \
                  them.";
    match kind {
        ResumeKind::Chat => format!(
            "The rate limit{on} has reset, for this chat and for every other chat that uses the \
             same agent, including task chats and sub-agents on it. {others} Anything that \
             failed or stopped because of it can run again. Task chats you follow on this agent \
             and sub-agents that stopped on the limit don't resume on their own: message those \
             task chats to carry on, and spawn sub-agents again for work that didn't finish. \
             Continue as you were, delegating as usual."
        ),
        ResumeKind::TaskChat => format!(
            "The rate limit{on} has reset, for this task chat and for every other chat that uses \
             the same agent, including any task chats, sub-agents or project chat that run it. \
             {others} Anything that failed or stopped because of it can run again; spawn \
             sub-agents again for work that didn't finish. Continue as you were, delegating as \
             usual."
        ),
        ResumeKind::SubAgent => format!(
            "The rate limit{on} has reset, for this sub-agent and for every other chat that uses \
             the same agent, including task chats and other sub-agents on it. {others} Anything \
             that failed or stopped because of it can run again. Continue as you were."
        ),
    }
}
/// The agent can still report the limit for a moment after the printed
/// reset minute, which would just produce another limit error.
const GRACE_MS: i64 = 10_000;
/// Timers wake at least this often to re-read the wall clock — tokio's
/// sleep runs on the monotonic clock, which doesn't advance while the
/// machine is suspended, so one long sleep would fire late after a wake-up.
const MAX_SLEEP: Duration = Duration::from_secs(30);

/// A streamed "You've hit your 5-hour limit · resets 12:40pm" notice. Not a
/// trigger (the prompt error is) — only used to keep the notice in a
/// transcript message of its own.
pub(super) fn is_limit_notice(text: &str) -> bool {
    let normalized = text.to_ascii_lowercase();
    (normalized.contains("you've hit") || normalized.contains("you have hit"))
        && normalized.contains("limit")
        && normalized.contains("reset")
}

fn reset_time_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(
            r"(?i)\bresets?\s+(?:at\s+|on\s+)?(?:(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2}),?\s+(?:at\s+)?)?(\d{1,2})(?::(\d{2}))?(?:\s*([ap])\.?m\b)?(?:\s*\(([^)]+)\))?",
        )
        .unwrap()
    })
}

/// Fallback for a limit error without `resetsAt`: the time printed after
/// "resets" — `12:40pm`, `1am`, 24-hour `13:05`, optionally after a
/// `Sep 17,` date — as epoch millis. Without a date it's the next
/// occurrence of that clock time strictly after `now_secs`; with one, the
/// next occurrence of that date and time. Read in the printed
/// "(Asia/Kolkata)" zone when it names a valid IANA zone, else the
/// machine's local one.
fn parse_reset_at_ms(text: &str, now_secs: i64) -> Option<i64> {
    let caps = reset_time_regex().captures(text)?;
    let hour: u32 = caps[3].parse().ok()?;
    let minute: Option<u32> = match caps.get(4) {
        Some(m) => Some(m.as_str().parse().ok()?),
        None => None,
    };
    let hour24 = match caps.get(5) {
        Some(ampm) => {
            if !(1..=12).contains(&hour) {
                return None;
            }
            hour % 12
                + if ampm.as_str().eq_ignore_ascii_case("p") {
                    12
                } else {
                    0
                }
        }
        // A bare "resets 5" is too ambiguous; 24-hour needs its minutes.
        None if minute.is_some() => hour,
        None => return None,
    };
    let time = NaiveTime::from_hms_opt(hour24, minute.unwrap_or(0), 0)?;
    let date = match (caps.get(1), caps.get(2)) {
        (Some(month), Some(day)) => {
            Some((month_number(month.as_str())?, day.as_str().parse().ok()?))
        }
        _ => None,
    };

    match caps
        .get(6)
        .and_then(|m| m.as_str().trim().parse::<Tz>().ok())
    {
        Some(tz) => next_occurrence(&tz, now_secs, time, date),
        None => next_occurrence(&Local, now_secs, time, date),
    }
}

fn month_number(name: &str) -> Option<u32> {
    const MONTHS: [&str; 12] = [
        "jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec",
    ];
    let prefix = name.get(..3)?.to_ascii_lowercase();
    MONTHS
        .iter()
        .position(|m| *m == prefix)
        .map(|i| i as u32 + 1)
}

/// The first instant after `now_secs` at `time` — on the given
/// `(month, day)` (this year or next) when there is one, else today or
/// tomorrow.
fn next_occurrence<Z: TimeZone>(
    zone: &Z,
    now_secs: i64,
    time: NaiveTime,
    date: Option<(u32, u32)>,
) -> Option<i64> {
    let now = zone.timestamp_opt(now_secs, 0).single()?;
    let today = now.date_naive();
    let candidates: Vec<NaiveDate> = match date {
        Some((month, day)) => (0..2)
            .filter_map(|y| NaiveDate::from_ymd_opt(today.year() + y, month, day))
            .collect(),
        None => vec![today, today.succ_opt()?],
    };
    candidates.into_iter().find_map(|d| {
        zone.from_local_datetime(&d.and_time(time))
            .earliest()
            .filter(|c| *c > now)
            .map(|c| c.timestamp_millis())
    })
}

/// Whether an error's text reads like a usage limit — the fallback for an
/// agent that sends no `errorKind` (GitHub Copilot CLI: "You have exceeded
/// your monthly quota (Request ID: …)").
fn looks_like_limit(text: &str) -> bool {
    let t = text.to_ascii_lowercase();
    [
        "rate limit",
        "rate-limit",
        "rate limited",
        "ratelimit",
        "usage limit",
        "quota",
        "too many requests",
    ]
    .iter()
    .any(|p| t.contains(p))
        || is_limit_notice(text)
}

fn retry_in_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(
            r"(?i)\b(?:try\s+again|retry|resets?|available\s+again)\s+(?:in|after)\s+(\d+)\s*(s|sec|secs|seconds?|m|min|mins|minutes?|h|hr|hrs|hours?|d|days?)\b",
        )
        .unwrap()
    })
}

/// "try again in 42 minutes", "retry after 30 seconds", "resets in 3 hours"
/// → epoch millis.
fn parse_retry_in_ms(text: &str, now_secs: i64) -> Option<i64> {
    let caps = retry_in_regex().captures(text)?;
    let n: i64 = caps[1].parse().ok()?;
    let unit = caps[2].to_ascii_lowercase();
    let secs = match unit.chars().next()? {
        's' => n,
        'm' => n * 60,
        'h' => n * 3600,
        'd' => n * 86_400,
        _ => return None,
    };
    Some((now_secs + secs) * 1000)
}

/// A quota named only by its period, with no time: a monthly one resets at
/// the start of next month, a daily one at the next midnight, both UTC.
/// The window's name goes with it, as `kind`.
fn period_reset_ms(text: &str, now_secs: i64) -> Option<(i64, &'static str)> {
    let t = text.to_ascii_lowercase();
    let now = Utc.timestamp_opt(now_secs, 0).single()?;
    if t.contains("monthly") || t.contains("this month") {
        let (y, m) = if now.month() == 12 {
            (now.year() + 1, 1)
        } else {
            (now.year(), now.month() + 1)
        };
        let at = Utc.with_ymd_and_hms(y, m, 1, 0, 0, 0).single()?;
        return Some((at.timestamp_millis(), "monthly"));
    }
    if t.contains("daily") || t.contains("today") {
        let at = now.date_naive().succ_opt()?.and_hms_opt(0, 0, 0)?.and_utc();
        return Some((at.timestamp_millis(), "daily"));
    }
    None
}

struct HitLimit {
    reset_at_ms: i64,
    kind: Option<String>,
    message: String,
}

/// "Internal error: You've hit your 5-hour limit · …" — the JSON-RPC
/// code's stock text adds nothing to the banner.
fn banner_text(error: &agent_client_protocol::Error) -> String {
    let message = error.message.trim();
    message
        .strip_prefix("Internal error:")
        .map(str::trim)
        .unwrap_or(message)
        .to_string()
}

/// Reads a failed prompt's JSON-RPC error: a usage limit when `data` is an
/// object with `errorKind == "rate_limit"`. The reset time is
/// `rateLimit.resetsAt` (Unix seconds), falling back to the time printed in
/// the message. Without that data, `limit_from_text` decides.
fn limit_from_error(error: &agent_client_protocol::Error, now_secs: i64) -> Option<HitLimit> {
    let Some(data) = error.data.as_ref().and_then(|d| d.as_object()) else {
        return limit_from_text(error, now_secs);
    };
    match data.get("errorKind").and_then(|k| k.as_str()) {
        Some("rate_limit") => {}
        // Some other kind the agent named: not a limit.
        Some(_) => return None,
        None => return limit_from_text(error, now_secs),
    }
    let info = data.get("rateLimit").and_then(|v| v.as_object());
    let kind = info
        .and_then(|i| i.get("rateLimitType"))
        .and_then(|v| v.as_str())
        .map(str::to_string);
    let message = banner_text(error);
    let reset_at_ms = info
        .and_then(|i| i.get("resetsAt"))
        .and_then(|v| v.as_i64().or_else(|| v.as_f64().map(|f| f as i64)))
        .map(|secs| secs * 1000)
        .or_else(|| parse_reset_at_ms(&message, now_secs))?;
    Some(HitLimit {
        reset_at_ms,
        kind,
        message,
    })
}

/// The generic fallback for an error with no `errorKind`: its message (and a
/// string `data`, if any) reads like a usage limit, and says when it resets
/// — a printed clock time, "try again in N minutes", or a monthly/daily
/// quota. A limit with no reset time at all can't be timed, so isn't one
/// here; the error still shows in the chat.
fn limit_from_text(error: &agent_client_protocol::Error, now_secs: i64) -> Option<HitLimit> {
    let message = banner_text(error);
    let text = match error.data.as_ref().and_then(|d| d.as_str()) {
        Some(extra) => format!("{message} {extra}"),
        None => message.clone(),
    };
    if !looks_like_limit(&text) {
        return None;
    }
    let (reset_at_ms, kind) = if let Some(at) = parse_reset_at_ms(&text, now_secs) {
        (at, None)
    } else if let Some(at) = parse_retry_in_ms(&text, now_secs) {
        (at, None)
    } else {
        let (at, kind) = period_reset_ms(&text, now_secs)?;
        (at, Some(kind.to_string()))
    };
    Some(HitLimit {
        reset_at_ms,
        kind,
        message,
    })
}

fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

/// `session_id` is a task chat the project chat follows.
struct Follow {
    task: db::Task,
    project_chat: String,
    /// It runs the project chat's agent, so shares its limit.
    same_agent: bool,
}

/// The project chat of `task`'s board, if it has one.
fn project_chat_of(db: &db::Db, task: &db::Task) -> Option<String> {
    let root = db::project_root_for_id(db, &task.project_id)?;
    Some(db::ensure_project_chat(db, &root))
}

fn follow(state: &AppState, session_id: &str) -> Option<Follow> {
    let task = db::task_for_conversation(&state.db, session_id)?;
    if !task.engaged_with_project {
        return None;
    }
    let project_chat = project_chat_of(&state.db, &task)?;
    let same_agent = same_agent(state, session_id, &project_chat);
    Some(Follow {
        task,
        project_chat,
        same_agent,
    })
}

/// Whether `session_id`, a task chat, is stopped on a usage limit of its
/// own, and if so whether the project chat holds it (`Some(true)`: it
/// follows the task on its own agent, whose login is limited too).
pub(crate) fn stopped_on_limit(state: &AppState, session_id: &str) -> Option<bool> {
    is_stopped(&state.db, session_id).then(|| held_by_project_chat(state, session_id))
}

/// Whether the project chat holds `session_id`'s limit (a followed task
/// chat on its agent), so it has no banner or timer of its own.
fn held_by_project_chat(state: &AppState, session_id: &str) -> bool {
    follow(state, session_id).is_some_and(|f| f.same_agent)
}

struct Detected {
    message: String,
    kind: Option<String>,
    reset_at: i64,
    armed: bool,
    /// The task chat this limit stands in for (see `db::rate_limit`).
    via: Option<String>,
}

/// `None` when there's no pending limit, the user already answered "No" /
/// cancelled for it, or the project chat holds it (`held_elsewhere`).
fn detect(db: &db::Db, session_id: &str, held_elsewhere: bool) -> Option<Detected> {
    if held_elsewhere {
        return None;
    }
    let pending = db::get_pending_rate_limit(db, session_id)?;
    if pending.armed == Some(false) {
        return None;
    }
    Some(Detected {
        message: pending.message,
        kind: pending.kind,
        reset_at: pending.reset_at_ms,
        armed: pending.armed == Some(true),
        via: pending.via,
    })
}

fn detect_in(state: &AppState, session_id: &str) -> Option<Detected> {
    detect(
        &state.db,
        session_id,
        held_by_project_chat(state, session_id),
    )
}

/// One limit a chat's banner shows: its own, or (in the project chat) a
/// followed task chat's.
#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct RateLimitResume {
    /// The conversation whose limit this is — what Resume / Don't resume
    /// act on.
    session_id: String,
    message: String,
    /// The agent's own name for the limit's window, e.g. `five_hour`.
    kind: Option<String>,
    reset_at: i64,
    armed: bool,
    /// The agent that hit it ("Claude Code").
    agent: Option<String>,
    /// The task numbers, when the limit was hit in task chats other than
    /// this one: a followed one on another agent, or every followed task
    /// chat on this agent still stopped (a mirrored limit), in order.
    tasks: Vec<i64>,
}

fn view(state: &AppState, session_id: &str, d: Detected, tasks: Vec<i64>) -> RateLimitResume {
    let agent_of = d.via.as_deref().unwrap_or(session_id);
    let tasks = if d.via.is_some() {
        let mut held: Vec<i64> = held_task_chats(state, session_id)
            .iter()
            .filter(|chat| is_stopped(&state.db, chat))
            .filter_map(|chat| db::task_for_conversation(&state.db, chat))
            .map(|t| t.number)
            .collect();
        held.sort_unstable();
        held
    } else {
        tasks
    };
    RateLimitResume {
        session_id: session_id.to_string(),
        agent: agent_label(state, agent_of),
        message: d.message,
        kind: d.kind,
        reset_at: d.reset_at,
        armed: d.armed,
        tasks,
    }
}

/// What `session_id`'s banner shows: its own limit, then — for a project
/// chat — the limits of the task chats it follows on other agents.
fn views(state: &AppState, session_id: &str) -> Vec<RateLimitResume> {
    let mut out: Vec<_> = detect_in(state, session_id)
        .map(|d| view(state, session_id, d, Vec::new()))
        .into_iter()
        .collect();
    let Some(row) = db::get_conversation(&state.db, session_id) else {
        return out;
    };
    if row.role.as_deref() != Some("project") {
        return out;
    }
    for task in db::list_tasks(&state.db, &row.project_root, None) {
        let Some(chat) = task.conversation_id.as_deref() else {
            continue;
        };
        if !task.engaged_with_project || same_agent(state, chat, session_id) {
            continue;
        }
        if let Some(d) = detect(&state.db, chat, false) {
            out.push(view(state, chat, d, vec![task.number]));
        }
    }
    out
}

fn publish_one(app: &AppHandle, session_id: &str) {
    let state = app.state::<AppState>();
    let _ = app.emit(
        &format!("chat://{session_id}/rate_limit"),
        views(&state, session_id),
    );
}

/// Tells the frontend the current limit state of `session_id` — its
/// banner, and its project chat's when it's a task chat — and that the
/// board's and sidebar's "blocked on a limit" marks may have changed.
pub(crate) fn publish(app: &AppHandle, session_id: &str) {
    publish_one(app, session_id);
    let state = app.state::<AppState>();
    if let Some(task) = db::task_for_conversation(&state.db, session_id) {
        if let Some(project_chat) = project_chat_of(&state.db, &task) {
            publish_one(app, &project_chat);
        }
    }
    let _ = app.emit("rate_limit://blocked", json!({ "sessionId": session_id }));
}

pub(crate) fn cancel_timer(state: &AppState, session_id: &str) {
    if let Some(handle) = state.rate_limit_timers.lock().unwrap().remove(session_id) {
        handle.abort();
    }
}

fn spawn_timer(app: &AppHandle, session_id: &str, reset_at: i64) {
    let task_app = app.clone();
    let id = session_id.to_string();
    let handle = tauri::async_runtime::spawn({
        let id = id.clone();
        async move {
            loop {
                let remaining = reset_at + GRACE_MS - now_ms();
                if remaining <= 0 {
                    break;
                }
                tokio::time::sleep(Duration::from_millis(remaining as u64).min(MAX_SLEEP)).await;
            }
            try_fire(&task_app, &id);
        }
    });
    let state = app.state::<AppState>();
    let old = state.rate_limit_timers.lock().unwrap().insert(id, handle);
    if let Some(old) = old {
        old.abort();
    }
}

/// "5:40pm", local time.
fn clock(ms: i64) -> String {
    Local
        .timestamp_millis_opt(ms)
        .single()
        .map(|t| t.format("%-I:%M%P").to_string())
        .unwrap_or_default()
}

fn agent_or_default(state: &AppState, session_id: &str) -> String {
    agent_label(state, session_id).unwrap_or_else(|| "its agent".into())
}

/// Sends the resume prompt if this conversation has an armed, due limit and
/// a live ACP connection. Called when the timer fires and again whenever the
/// conversation's session is (re)connected, since after an app restart a due
/// resume has no connection to use until then.
pub(crate) fn try_fire(app: &AppHandle, session_id: &str) {
    let state = app.state::<AppState>();
    let Some(d) = detect_in(&state, session_id) else {
        return;
    };
    if !d.armed || d.reset_at + GRACE_MS > now_ms() {
        return;
    }
    let agent = agent_label(&state, session_id);
    let prompt = resume_prompt(ResumeKind::of(&state.db, session_id), agent.as_deref());
    let sender = state
        .acp_sessions
        .lock()
        .unwrap()
        .get(session_id)
        .map(|s| s.sender.clone());
    let Some(sender) = sender else {
        return;
    };
    // Cleared before the prompt goes out, so a limit it hits again is
    // recorded afresh rather than wiped.
    db::clear_pending_rate_limit(&state.db, session_id);
    cancel_timer(&state, session_id);
    // A project chat's resume tells it to restart the task chats it follows
    // on this agent, so their limits, reset too, end with it; left in place,
    // the next `sync_mirror` would rebuild the mirror and resume it again.
    let released: Vec<String> = held_task_chats(&state, session_id)
        .into_iter()
        .filter(|chat| {
            db::get_pending_rate_limit(&state.db, chat)
                .is_some_and(|p| p.via.is_none() && p.reset_at_ms <= now_ms())
        })
        .collect();
    for chat in &released {
        db::clear_pending_rate_limit(&state.db, chat);
        cancel_timer(&state, chat);
    }
    // Board notes left while it was stopped (a hand-back's summary request,
    // say) ride along, as with any other prompt.
    let outgoing = crate::board::messaging::with_pending_notes(&state, session_id, prompt.clone());
    if sender
        .send(AcpCommand::Prompt(outgoing, vec![], vec![], None))
        .is_err()
    {
        return;
    }
    chat::push_message(
        &state,
        session_id,
        ChatMessage {
            role: "user".into(),
            content: prompt.clone(),
            tool_calls: None,
            attachments: Vec::new(),
        },
    );
    let _ = app.emit(&format!("chat://{session_id}/user_message"), &prompt);
    // A followed task chat on another agent resumed by itself: tell the
    // project chat, so it doesn't go on thinking the task is blocked.
    if let Some(f) = follow(&state, session_id).filter(|f| !f.same_agent) {
        let _ = crate::board::messaging::note(
            app,
            &f.project_chat,
            session_id,
            &format!(
                "Task {} ({})'s usage limit on {} has reset, and it has resumed on its own. \
                 Its update comes when its turn ends.",
                f.task.number,
                f.task.title,
                agent.as_deref().unwrap_or("its agent"),
            ),
        );
    }
    for chat in &released {
        publish(app, chat);
    }
    publish(app, session_id);
}

/// Re-arms every resume the user had armed before the app last closed.
pub fn rearm_all(app: &AppHandle) {
    let state = app.state::<AppState>();
    for session_id in db::armed_rate_limit_conversations(&state.db) {
        if let Some(d) = detect_in(&state, &session_id) {
            if d.armed {
                spawn_timer(app, &session_id, d.reset_at);
            }
        }
    }
}

/// A message is going out (typed, or a board wake), or a turn completed,
/// ending `session_id`'s own pending limit — not one it holds for a
/// followed task chat — and any the project chat holds for it. Call before
/// the prompt is sent, so its own limit error isn't wiped.
pub(super) fn clear(app: &AppHandle, session_id: &str) {
    let state = app.state::<AppState>();
    let ended = db::clear_own_rate_limit(&state.db, session_id);
    if !ended {
        return;
    }
    cancel_timer(&state, session_id);
    // A task chat's limit ended: the project chat's mirror now stands for
    // the other task chats still stopped, if any. The project chat's own
    // ended: it holds theirs again (a task chat stopped while it was).
    if let Some(task) = db::task_for_conversation(&state.db, session_id) {
        if let Some(project_chat) = project_chat_of(&state.db, &task) {
            sync_mirror(app, &project_chat);
        }
    } else if db::get_conversation(&state.db, session_id)
        .is_some_and(|row| row.role.as_deref() == Some("project"))
    {
        sync_mirror(app, session_id);
    }
    publish(app, session_id);
}

/// Whether `session_id` is stopped on a usage limit of its own.
pub(crate) fn is_stopped(db: &db::Db, session_id: &str) -> bool {
    db::get_pending_rate_limit(db, session_id).is_some_and(|p| p.via.is_none())
}

/// A turn completed successfully, so no limit is pending any more.
pub(super) fn on_turn_completed(app: &AppHandle, session_id: &str) {
    clear(app, session_id);
}

/// Arms `session_id`'s limit straight away when Settings > Chat's "Resume
/// automatically" is on.
fn auto_arm(app: &AppHandle, session_id: &str, reset_at: i64) {
    let state = app.state::<AppState>();
    if !state.preferences.lock().unwrap().auto_resume_on_limit {
        return;
    }
    db::set_rate_limit_choice(&state.db, session_id, true);
    spawn_timer(app, session_id, reset_at);
}

/// Rebuilds the limit the project chat holds for the task chats it follows
/// on its own agent (the limit belongs to that agent's login, so one timer
/// runs, on the project chat). It stands for every such task chat still
/// stopped, at the latest reset among them, `via` the task with that reset.
/// The user's answer (armed / declined) is kept while it's the same limit,
/// taken from the task chats' rows when the project chat had none (a task
/// handed back), and copied onto every held task chat's row, so a task
/// taken over leaves with it. Nothing changes while the project chat is
/// stopped on a limit of its own: its resume already says to restart them.
fn sync_mirror(app: &AppHandle, project_chat: &str) {
    let state = app.state::<AppState>();
    let prev = db::get_pending_rate_limit(&state.db, project_chat);
    if prev.as_ref().is_some_and(|p| p.via.is_none()) {
        return;
    }
    let held: Vec<(String, db::PendingRateLimit)> = held_task_chats(&state, project_chat)
        .into_iter()
        .filter_map(|chat| Some((chat.clone(), db::get_pending_rate_limit(&state.db, &chat)?)))
        .filter(|(_, p)| p.via.is_none())
        .collect();
    let Some(MirrorPlan {
        via: best_chat,
        limit: best,
        armed,
    }) = plan_mirror(prev.as_ref(), &held)
    else {
        if prev.is_some() {
            db::clear_pending_rate_limit(&state.db, project_chat);
            cancel_timer(&state, project_chat);
            publish_one(app, project_chat);
        }
        return;
    };
    db::set_pending_rate_limit(
        &state.db,
        project_chat,
        best.reset_at_ms,
        best.kind.as_deref(),
        &best.message,
        Some(best_chat.as_str()),
    );
    cancel_timer(&state, project_chat);
    match armed {
        Some(choice) => {
            db::set_rate_limit_choice(&state.db, project_chat, choice);
            if choice {
                spawn_timer(app, project_chat, best.reset_at_ms);
            }
        }
        None => auto_arm(app, project_chat, best.reset_at_ms),
    }
    let answer = db::get_pending_rate_limit(&state.db, project_chat).and_then(|p| p.armed);
    for (chat, _) in &held {
        cancel_timer(&state, chat);
        if let Some(choice) = answer {
            db::set_rate_limit_choice(&state.db, chat, choice);
        }
    }
    publish_one(app, project_chat);
}

/// What the project chat's mirror should be (`sync_mirror`).
struct MirrorPlan<'a> {
    via: &'a String,
    limit: &'a db::PendingRateLimit,
    /// The answer to keep; `None` asks afresh (or auto-arms).
    armed: Option<bool>,
}

/// The held task chat with the latest reset stands for them all. The
/// answer the mirror had is kept while that's the same limit (same reset);
/// otherwise a held row's answer for it is used (a task handed back keeps
/// what the user chose), and a newer limit is asked about afresh. `None`
/// when no held task chat is stopped any more.
fn plan_mirror<'a>(
    prev: Option<&db::PendingRateLimit>,
    held: &'a [(String, db::PendingRateLimit)],
) -> Option<MirrorPlan<'a>> {
    let (via, limit) = held.iter().max_by_key(|(_, p)| p.reset_at_ms)?;
    let armed = match prev {
        Some(p) if p.reset_at_ms == limit.reset_at_ms && p.armed.is_some() => p.armed,
        _ => held
            .iter()
            .filter(|(_, p)| p.reset_at_ms == limit.reset_at_ms)
            .find_map(|(_, p)| p.armed),
    };
    Some(MirrorPlan { via, limit, armed })
}

/// The task chats the project chat follows on its own agent.
fn held_task_chats(state: &AppState, project_chat: &str) -> Vec<String> {
    let Some(row) = db::get_conversation(&state.db, project_chat) else {
        return Vec::new();
    };
    db::list_tasks(&state.db, &row.project_root, None)
        .into_iter()
        .filter(|t| t.engaged_with_project)
        .filter_map(|t| t.conversation_id)
        .filter(|chat| same_agent(state, chat, project_chat))
        .collect()
}

/// A `session/prompt` request failed: records the limit if its JSON-RPC
/// error says it was one, and passes it on to the project chat when it's a
/// followed task chat's.
pub(super) fn on_prompt_error(
    app: &AppHandle,
    session_id: &str,
    error: &agent_client_protocol::Error,
) {
    let state = app.state::<AppState>();
    let Some(hit) = record_error(&state.db, session_id, error, now_ms() / 1000) else {
        return;
    };
    cancel_timer(&state, session_id);
    match follow(&state, session_id) {
        Some(f) if f.same_agent => sync_mirror(app, &f.project_chat),
        Some(f) => {
            auto_arm(app, session_id, hit.reset_at_ms);
            let armed = state.preferences.lock().unwrap().auto_resume_on_limit;
            let _ = crate::board::messaging::note(
                app,
                &f.project_chat,
                session_id,
                &limit_note(&f.task, &agent_or_default(&state, session_id), &hit, armed),
            );
        }
        None => auto_arm(app, session_id, hit.reset_at_ms),
    }
    publish(app, session_id);
}

/// What the project chat is told when a task chat it follows on another
/// agent hits a limit.
fn limit_note(task: &db::Task, agent: &str, hit: &HitLimit, armed: bool) -> String {
    let resume = if armed {
        "It resumes on its own then"
    } else {
        "The user decides from its banner whether it resumes on its own then"
    };
    format!(
        "Task {} ({}) stopped on a usage limit on {agent}: {}. It resets at {}. {resume}; \
         you'll get a note when it does. Your own agent isn't affected, but leave the task's \
         work to it rather than doing it yourself.",
        task.number,
        task.title,
        hit.message.trim_end_matches('.'),
        clock(hit.reset_at_ms),
    )
}

/// The project chat started or stopped following `session_id`'s task: the
/// limit moves between the task chat's own banner and timer and the project
/// chat's.
pub(crate) fn on_follow_changed(app: &AppHandle, session_id: &str) {
    let state = app.state::<AppState>();
    let Some(task) = db::task_for_conversation(&state.db, session_id) else {
        return;
    };
    // Rebuilt without this task chat (taken over) or with it (followed
    // again); either way its row carries the user's answer.
    if let Some(project_chat) = project_chat_of(&state.db, &task) {
        sync_mirror(app, &project_chat);
    }
    if !held_by_project_chat(&state, session_id) {
        if let Some(pending) = db::get_pending_rate_limit(&state.db, session_id) {
            match pending.armed {
                Some(true) => spawn_timer(app, session_id, pending.reset_at_ms),
                None => auto_arm(app, session_id, pending.reset_at_ms),
                Some(false) => cancel_timer(&state, session_id),
            }
        }
    }
    publish(app, session_id);
}

/// Stores the limit `error` reports, if it is one, as `session_id`'s own.
fn record_error(
    db: &db::Db,
    session_id: &str,
    error: &agent_client_protocol::Error,
    now_secs: i64,
) -> Option<HitLimit> {
    let hit = limit_from_error(error, now_secs)?;
    db::set_pending_rate_limit(
        db,
        session_id,
        hit.reset_at_ms,
        hit.kind.as_deref(),
        &hit.message,
        None,
    );
    Some(hit)
}

#[tauri::command]
pub fn get_rate_limit_resume(
    state: State<'_, AppState>,
    session_id: String,
) -> Vec<RateLimitResume> {
    views(&state, &session_id)
}

/// Every conversation stopped on a usage limit of its own, with when it
/// resets — the board's and sidebar's marks. Refetched on
/// `rate_limit://blocked`.
#[tauri::command]
pub fn list_rate_limit_blocks(
    state: State<'_, AppState>,
) -> std::collections::HashMap<String, i64> {
    db::own_rate_limits(&state.db).into_iter().collect()
}

#[tauri::command]
pub fn arm_rate_limit_resume(
    app: AppHandle,
    state: State<'_, AppState>,
    session_id: String,
) -> Result<(), String> {
    let d = detect_in(&state, &session_id).ok_or("No usage limit is pending.")?;
    db::set_rate_limit_choice(&state.db, &session_id, true);
    if d.via.is_some() {
        // A mirror: the held task chats take the same answer.
        sync_mirror(&app, &session_id);
    } else {
        spawn_timer(&app, &session_id, d.reset_at);
    }
    publish(&app, &session_id);
    Ok(())
}

#[tauri::command]
pub fn dismiss_rate_limit_resume(app: AppHandle, state: State<'_, AppState>, session_id: String) {
    db::set_rate_limit_choice(&state.db, &session_id, false);
    cancel_timer(&state, &session_id);
    if db::get_pending_rate_limit(&state.db, &session_id).is_some_and(|p| p.via.is_some()) {
        sync_mirror(&app, &session_id);
    }
    publish(&app, &session_id);
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn local_secs(y: i32, mo: u32, d: u32, h: u32, mi: u32) -> i64 {
        Local
            .with_ymd_and_hms(y, mo, d, h, mi, 0)
            .earliest()
            .unwrap()
            .timestamp()
    }

    fn local_ms(y: i32, mo: u32, d: u32, h: u32, mi: u32) -> i64 {
        local_secs(y, mo, d, h, mi) * 1000
    }

    /// Message 33641 from a real database: Claude Code's 5-hour limit.
    fn real_limit_error() -> agent_client_protocol::Error {
        agent_client_protocol::Error::new(
            -32603,
            "Internal error: You've hit your 5-hour limit · resets 12:40pm (Asia/Kolkata)",
        )
        .data(json!({
            "errorKind": "rate_limit",
            "rateLimit": {
                "status": "rejected",
                "resetsAt": 1795590600,
                "rateLimitType": "five_hour",
                "overageStatus": "rejected",
                "unifiedWindows": {}
            }
        }))
    }

    #[test]
    fn recognizes_limit_notices() {
        assert!(is_limit_notice(
            "You've hit your 5-hour limit · resets 12:40pm (Asia/Kolkata)"
        ));
        assert!(is_limit_notice(
            "You've hit your weekly limit · resets Sep 17, 3:30am (Asia/Kolkata)"
        ));
        assert!(is_limit_notice(
            "You've hit your session limit · resets 11:20pm (Asia/Kolkata)"
        ));
        assert!(!is_limit_notice(
            "The session limit is documented in the project notes."
        ));
    }

    #[test]
    fn reads_the_limit_from_the_error_data() {
        let hit = limit_from_error(&real_limit_error(), 0).expect("a rate_limit error");
        assert_eq!(hit.reset_at_ms, 1_795_590_600_000);
        assert_eq!(hit.kind.as_deref(), Some("five_hour"));
        assert_eq!(
            hit.message,
            "You've hit your 5-hour limit · resets 12:40pm (Asia/Kolkata)"
        );
    }

    #[test]
    fn other_errors_are_not_limits() {
        // Without `errorKind`, only the text fallback can call it a limit.
        let plain = agent_client_protocol::Error::new(-32603, "Internal error")
            .data(json!("Something went wrong at 1am"));
        assert!(limit_from_error(&plain, 0).is_none());
        let notice = agent_client_protocol::Error::new(-32603, "Internal error")
            .data(json!("You've hit your 5-hour limit · resets 1am"));
        assert!(limit_from_error(&notice, 0).is_some());
        let other = agent_client_protocol::Error::new(-32603, "Internal error")
            .data(json!({ "errorKind": "overloaded" }));
        assert!(limit_from_error(&other, 0).is_none());
        let none = agent_client_protocol::Error::new(-32603, "Internal error");
        assert!(limit_from_error(&none, 0).is_none());
    }

    #[test]
    fn falls_back_to_the_printed_time_without_resets_at() {
        let now = local_secs(2026, 9, 19, 9, 0);
        let error = agent_client_protocol::Error::new(
            -32603,
            "Internal error: You've hit your 5-hour limit · resets 12:40pm",
        )
        .data(json!({ "errorKind": "rate_limit", "rateLimit": { "rateLimitType": "five_hour" } }));
        let hit = limit_from_error(&error, now).unwrap();
        assert_eq!(hit.reset_at_ms, local_ms(2026, 9, 19, 12, 40));
    }

    #[test]
    fn parses_twelve_hour_times_with_and_without_minutes() {
        let now = local_secs(2026, 9, 19, 9, 0);
        assert_eq!(
            parse_reset_at_ms("You've hit your 5-hour limit · resets 12:40pm", now),
            Some(local_ms(2026, 9, 19, 12, 40))
        );
        assert_eq!(
            parse_reset_at_ms("You've hit your 5-hour limit · resets 1am", now),
            Some(local_ms(2026, 9, 20, 1, 0))
        );
        assert_eq!(
            parse_reset_at_ms("limit · resets 12pm", now),
            Some(local_ms(2026, 9, 19, 12, 0))
        );
        assert_eq!(
            parse_reset_at_ms("limit · resets 12:30am", now),
            Some(local_ms(2026, 9, 20, 0, 30))
        );
        assert_eq!(parse_reset_at_ms("limit · resets soon", now), None);
        assert_eq!(parse_reset_at_ms("limit · resets 5", now), None);
    }

    #[test]
    fn parses_twenty_four_hour_times() {
        let now = local_secs(2026, 9, 19, 9, 0);
        assert_eq!(
            parse_reset_at_ms("limit · resets 13:05", now),
            Some(local_ms(2026, 9, 19, 13, 5))
        );
        assert_eq!(
            parse_reset_at_ms("limit · resets 08:15", now),
            Some(local_ms(2026, 9, 20, 8, 15))
        );
    }

    #[test]
    fn parses_a_leading_date() {
        let now = local_secs(2026, 9, 10, 9, 0);
        assert_eq!(
            parse_reset_at_ms("You've hit your weekly limit · resets Sep 17, 3:30am", now),
            Some(local_ms(2026, 9, 17, 3, 30))
        );
        // Already past this year: next year's.
        let later = local_secs(2026, 9, 18, 9, 0);
        assert_eq!(
            parse_reset_at_ms("weekly limit · resets Sep 17, 3:30am", later),
            Some(local_ms(2027, 9, 17, 3, 30))
        );
    }

    #[test]
    fn a_time_already_past_rolls_to_the_next_day() {
        let now = local_secs(2026, 9, 19, 23, 30);
        assert_eq!(
            parse_reset_at_ms("limit · resets 11:20pm", now),
            Some(local_ms(2026, 9, 20, 23, 20))
        );
        let before_midnight = local_secs(2026, 9, 19, 23, 59);
        assert_eq!(
            parse_reset_at_ms("limit · resets 12:00am", before_midnight),
            Some(local_ms(2026, 9, 20, 0, 0))
        );
    }

    #[test]
    fn reads_the_clock_time_in_the_printed_zone() {
        // 2026-09-19 12:00 UTC is 17:30 in Kolkata, so 11:20pm is 17:50 UTC.
        let now = chrono::Utc
            .with_ymd_and_hms(2026, 9, 19, 12, 0, 0)
            .unwrap()
            .timestamp();
        let expected = chrono::Utc
            .with_ymd_and_hms(2026, 9, 19, 17, 50, 0)
            .unwrap()
            .timestamp_millis();
        assert_eq!(
            parse_reset_at_ms("limit · resets 11:20pm (Asia/Kolkata)", now),
            Some(expected)
        );
        let local_now = local_secs(2026, 9, 19, 20, 0);
        assert_eq!(
            parse_reset_at_ms("limit · resets 11:20pm (Not/AZone)", local_now),
            Some(local_ms(2026, 9, 19, 23, 20))
        );
    }

    fn temp_db() -> db::Db {
        let path = std::env::temp_dir().join(format!("ai-leash-test-{}.db", uuid::Uuid::new_v4()));
        db::Db::open(path)
    }

    fn say(db: &db::Db, conversation_id: &str, role: &str, content: &str) {
        db::save_message(
            db,
            conversation_id,
            "/proj",
            &ChatMessage {
                role: role.into(),
                content: content.into(),
                tool_calls: None,
                attachments: Vec::new(),
            },
        );
    }

    #[test]
    fn later_rows_do_not_hide_a_pending_limit() {
        let db = temp_db();
        say(&db, "conv", "user", "do the thing");
        assert!(detect(&db, "conv", false).is_none());

        assert!(record_error(&db, "conv", &real_limit_error(), 0).is_some());
        // The saved error row and a board note land after the notice.
        say(
            &db,
            "conv",
            "assistant",
            "Error: You've hit your 5-hour limit",
        );
        say(&db, "conv", "event", "Task 3 finished its turn.");
        let d = detect(&db, "conv", false).expect("still pending");
        assert_eq!(d.reset_at, 1_795_590_600_000);
        assert_eq!(d.kind.as_deref(), Some("five_hour"));
        assert!(!d.armed);

        db::set_rate_limit_choice(&db, "conv", true);
        assert!(detect(&db, "conv", false).unwrap().armed);
        assert_eq!(db::armed_rate_limit_conversations(&db), vec!["conv"]);
    }

    #[test]
    fn a_user_message_clears_it() {
        let db = temp_db();
        record_error(&db, "conv", &real_limit_error(), 0);
        // What `clear` does when `AcpBackend::send` pushes the message.
        db::clear_pending_rate_limit(&db, "conv");
        say(&db, "conv", "user", &resume_prompt(ResumeKind::Chat, None));
        assert!(detect(&db, "conv", false).is_none());
        assert!(db::armed_rate_limit_conversations(&db).is_empty());
    }

    #[test]
    fn dismissal_applies_to_one_limit_only() {
        let db = temp_db();
        record_error(&db, "conv", &real_limit_error(), 0);
        db::set_rate_limit_choice(&db, "conv", false);
        assert!(detect(&db, "conv", false).is_none());

        record_error(&db, "conv", &real_limit_error(), 0);
        let second = detect(&db, "conv", false).expect("a newer limit is asked about afresh");
        assert!(!second.armed);
    }

    #[test]
    fn a_limit_held_by_the_project_chat_shows_nowhere_else() {
        let db = temp_db();
        record_error(&db, "task-chat", &real_limit_error(), 0);
        assert!(detect(&db, "task-chat", true).is_none());
        assert!(
            detect(&db, "task-chat", false).is_some(),
            "a task chat that isn't held shows it"
        );
    }

    #[test]
    fn a_mirrored_limit_outlives_the_project_chats_own_messages() {
        let db = temp_db();
        db::set_pending_rate_limit(&db, "project", 5_000, None, "limit", Some("task-chat"));
        assert_eq!(
            detect(&db, "project", false).unwrap().via.as_deref(),
            Some("task-chat")
        );
        // The project chat sends or finishes a turn: not its own limit.
        assert!(!db::clear_own_rate_limit(&db, "project"));
        assert!(detect(&db, "project", false).is_some());
        assert!(db::own_rate_limits(&db).is_empty());
    }

    #[test]
    fn only_its_own_limit_stops_a_chat() {
        let db = temp_db();
        assert!(!is_stopped(&db, "task-chat"));
        db::set_pending_rate_limit(&db, "task-chat", 5_000, None, "limit", None);
        assert!(is_stopped(&db, "task-chat"));
        // The project chat holding it isn't stopped itself.
        db::set_pending_rate_limit(&db, "project", 5_000, None, "limit", Some("task-chat"));
        assert!(!is_stopped(&db, "project"));
        // Declining the resume leaves it stopped until it runs again.
        db::set_rate_limit_choice(&db, "task-chat", false);
        assert!(is_stopped(&db, "task-chat"));
        db::clear_pending_rate_limit(&db, "task-chat");
        assert!(!is_stopped(&db, "task-chat"));
    }

    #[test]
    fn its_own_limit_replaces_a_mirrored_one() {
        let db = temp_db();
        db::set_pending_rate_limit(&db, "project", 5_000, None, "limit", Some("task-chat"));
        record_error(&db, "project", &real_limit_error(), 0);
        assert_eq!(detect(&db, "project", false).unwrap().via, None);
        assert_eq!(
            db::own_rate_limits(&db),
            vec![("project".to_string(), 1_795_590_600_000)]
        );
    }

    fn pending(reset: i64, armed: Option<bool>) -> db::PendingRateLimit {
        db::PendingRateLimit {
            reset_at_ms: reset,
            kind: None,
            message: "limit".into(),
            armed,
            via: None,
        }
    }

    #[test]
    fn the_mirror_stands_for_the_latest_of_several_held_tasks() {
        let held = vec![
            ("x".to_string(), pending(5_000, None)),
            ("y".to_string(), pending(9_000, None)),
        ];
        let plan = plan_mirror(None, &held).unwrap();
        assert_eq!(plan.via, "y");
        assert_eq!(plan.limit.reset_at_ms, 9_000);
        assert_eq!(plan.armed, None);
        // Y's limit ends; X is still stopped, so the mirror stays, for X.
        let plan = plan_mirror(Some(&pending(9_000, Some(true))), &held[..1]).unwrap();
        assert_eq!(plan.via, "x");
        assert_eq!(plan.limit.reset_at_ms, 5_000);
        assert!(plan_mirror(Some(&pending(5_000, None)), &[]).is_none());
    }

    #[test]
    fn the_mirror_keeps_the_users_answer_for_the_same_limit_only() {
        let held = vec![
            ("x".to_string(), pending(5_000, Some(true))),
            ("y".to_string(), pending(5_000, None)),
        ];
        // Armed on the mirror, then another task hit the same limit.
        assert_eq!(
            plan_mirror(Some(&pending(5_000, Some(false))), &held)
                .unwrap()
                .armed,
            Some(false)
        );
        // Handed back with no mirror yet: the task chat's own answer.
        assert_eq!(plan_mirror(None, &held).unwrap().armed, Some(true));
        // A later limit is asked about afresh.
        let later = vec![("z".to_string(), pending(9_000, None))];
        assert_eq!(
            plan_mirror(Some(&pending(5_000, Some(true))), &later)
                .unwrap()
                .armed,
            None
        );
    }

    /// Message 765 from a real database: GitHub Copilot CLI 1.0.114 out of
    /// premium requests. The error has no `data` at all.
    #[test]
    fn reads_copilots_monthly_quota_from_the_text() {
        let error = agent_client_protocol::Error::new(
            -32603,
            "You have exceeded your monthly quota (Request ID: 1558:35AE6F:6147FC0:749D152:6AB929A9)",
        );
        let now = Utc
            .with_ymd_and_hms(2026, 11, 28, 9, 0, 0)
            .unwrap()
            .timestamp();
        let hit = limit_from_error(&error, now).expect("a quota");
        assert_eq!(
            hit.reset_at_ms,
            Utc.with_ymd_and_hms(2026, 12, 1, 0, 0, 0)
                .unwrap()
                .timestamp_millis()
        );
        assert_eq!(hit.kind.as_deref(), Some("monthly"));
        let december = Utc
            .with_ymd_and_hms(2026, 12, 15, 0, 0, 0)
            .unwrap()
            .timestamp();
        assert_eq!(
            limit_from_error(&error, december).unwrap().reset_at_ms,
            Utc.with_ymd_and_hms(2027, 1, 1, 0, 0, 0)
                .unwrap()
                .timestamp_millis()
        );
    }

    #[test]
    fn reads_a_retry_delay_from_the_text() {
        let error = agent_client_protocol::Error::new(
            -32603,
            "Internal error: Rate limit exceeded. Please try again in 42 minutes.",
        );
        let hit = limit_from_error(&error, 1_000).unwrap();
        assert_eq!(hit.reset_at_ms, (1_000 + 42 * 60) * 1000);
        assert_eq!(
            hit.message,
            "Rate limit exceeded. Please try again in 42 minutes."
        );
    }

    #[test]
    fn the_text_fallback_needs_limit_wording_and_a_reset() {
        let plain = agent_client_protocol::Error::new(-32603, "Connection reset at 5pm");
        assert!(limit_from_error(&plain, 0).is_none());
        let no_time = agent_client_protocol::Error::new(-32603, "Rate limit exceeded.");
        assert!(limit_from_error(&no_time, 0).is_none());
        // Another errorKind the agent named isn't second-guessed by the text.
        let other = agent_client_protocol::Error::new(-32603, "quota resets in 5 minutes")
            .data(json!({ "errorKind": "overloaded" }));
        assert!(limit_from_error(&other, 0).is_none());
    }

    #[test]
    fn the_resume_prompt_names_the_kind_of_chat() {
        let db = temp_db();
        assert_eq!(ResumeKind::of(&db, "conv"), ResumeKind::Chat);

        let task = db::create_task(
            &db,
            "/proj",
            db::NewTask {
                title: "t".into(),
                ..Default::default()
            },
        )
        .unwrap();
        db::set_task_conversation(&db, &task.id, Some("task-chat"), false);
        assert_eq!(ResumeKind::of(&db, "task-chat"), ResumeKind::TaskChat);

        db::record_sub_agent_started(&db, "sub", "conv", "do it", "", None);
        assert_eq!(ResumeKind::of(&db, "sub"), ResumeKind::SubAgent);
    }

    #[test]
    fn every_resume_prompt_is_scoped_to_its_agent() {
        for (kind, noun) in [
            (ResumeKind::Chat, "for this chat "),
            (ResumeKind::TaskChat, "for this task chat "),
            (ResumeKind::SubAgent, "for this sub-agent "),
        ] {
            let p = resume_prompt(kind, Some("GitHub Copilot"));
            assert!(
                p.starts_with("The rate limit on GitHub Copilot has reset, "),
                "{kind:?}"
            );
            assert!(p.contains(noun), "{kind:?}");
            assert!(
                p.contains("every other chat that uses the same agent"),
                "{kind:?}"
            );
            assert!(p.contains("Chats on other agents have limits of their own"));
            assert!(p.contains("task chats"), "{kind:?}");
            assert!(p.contains("sub-agents"), "{kind:?}");
            assert!(p.contains("Continue as you were"), "{kind:?}");
            assert!(resume_prompt(kind, None).starts_with("The rate limit has reset, "));
        }
        assert!(resume_prompt(ResumeKind::Chat, None).contains("don't resume on their own"));
        assert!(
            resume_prompt(ResumeKind::Chat, None).contains("Task chats you follow on this agent")
        );
    }
}
