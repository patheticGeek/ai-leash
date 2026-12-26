//! Usage-limit auto-resume, ACP-generic. When a `session/prompt` request
//! fails with ACP's standard quota-exceeded error (`-32003`, unstable
//! `quota`; data `{"resetsAt": <RFC 3339>}`) or with JSON-RPC error data
//! `{"errorKind": "rate_limit", "rateLimit": {"resetsAt": <unix secs>,
//! "rateLimitType": ...}}` (AI Leash's adapters send both, for Claude
//! Code's usage limits and Copilot's rate limits and quotas;
//! `claude-agent-acp` the second), the limit is recorded per thread in `db::rate_limit`
//! — persisted, so the banner and an armed resume survive an app restart.
//! It stays pending until a message goes out (typed, woken by the board, or
//! the auto-resume itself) or a turn completes; board notes and the saved
//! error row don't hide it. The user's answer to the banner is stored with
//! the limit, so a newer limit is asked about afresh. With Settings > Thread's
//! "Resume automatically when a limit resets" on (the default), a new limit
//! is armed as soon as it's recorded, and the banner only offers to cancel.

use super::process::PromptFor;
use super::AcpCommand;
use crate::app_context::AppContext;
use crate::db;
use crate::host::{blocking, Answer, Caller, Handle};
use crate::state::AppState;
use crate::thread::{self, composer, ChatMessage};
use ai_leash_protocol::envelope::HostError;
use ai_leash_protocol::host::Empty;
use ai_leash_protocol::registry::*;
use ai_leash_protocol::transcript::RateLimit;
use ai_leash_protocol::transcript::ThreadParams;
use chrono::{Datelike, Local, NaiveDate, NaiveTime, TimeZone};
use chrono_tz::Tz;
use regex::Regex;
use std::sync::OnceLock;
use std::time::Duration;

/// What kind of thread a resume prompt goes to, which picks its
/// wording.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum ResumeKind {
    /// A board task's thread.
    TaskThread,
    SubAgent,
    /// The project thread or any other thread.
    Thread,
}

impl ResumeKind {
    fn of(db: &db::Db, thread_id: &str) -> Self {
        if db::task_for_thread(db, thread_id).is_some() {
            Self::TaskThread
        } else if db::is_sub_agent(db, thread_id) {
            Self::SubAgent
        } else {
            Self::Thread
        }
    }
}

/// The message sent when a limit resets. A limit belongs to the agent's
/// login, so it lifts for every thread that uses the same agent, but the
/// agent's own history still says its task threads and sub-agents were
/// blocked too, so a bare "continue" let it conclude they still were and do
/// their work itself. Sub-agents have no timer of their own (their parent
/// deals with them), so the thread that resumes is told to restart them; a
/// task thread resumes on its own timer.
fn resume_prompt(kind: ResumeKind) -> &'static str {
    match kind {
        ResumeKind::Thread => {
            "The rate limit has reset, for this thread and for every other thread that uses the same \
             agent, including task threads and sub-agents. Anything that failed or stopped because of it \
             can run again. Task threads resume on their own. Sub-agents that stopped on the limit \
             don't: continue them with message_sub_agent, or spawn new ones, for work that didn't \
             finish. Continue as you were, delegating as usual."
        }
        ResumeKind::TaskThread => {
            "The rate limit has reset, for this task thread and for every other thread that uses \
             the same agent, including the project thread, other task threads and sub-agents. Anything that \
             failed or stopped because of it can run again; spawn sub-agents again for work that \
             didn't finish. Continue as you were, delegating as usual."
        }
        ResumeKind::SubAgent => {
            "The rate limit has reset, for this sub-agent and for every other thread that uses \
             the same agent, including task threads and other sub-agents. Anything that failed or stopped \
             because of it can run again. Continue as you were."
        }
    }
}
/// The agent can still report the limit for a moment after the printed
/// reset minute, which would just produce another limit error.
const GRACE_MS: i64 = 10_000;
/// Timers wake at least this often to re-read the wall clock — tokio's
/// sleep runs on the monotonic clock, which doesn't advance while the
/// machine is suspended, so one long sleep would fire late after a wake-up.
const MAX_SLEEP: Duration = Duration::from_secs(30);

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

struct HitLimit {
    reset_at_ms: i64,
    message: String,
}

/// ACP's quota-exceeded error code (unstable `quota`).
const QUOTA_EXCEEDED: i32 = -32003;

/// Reads a failed prompt's JSON-RPC error: a usage limit when it is ACP's
/// quota-exceeded error or its `data` is an object with `errorKind ==
/// "rate_limit"`. The reset time is the standard `resetsAt` (RFC 3339) or
/// `rateLimit.resetsAt` (Unix seconds), falling back to the time printed in
/// the message.
fn limit_from_error(error: &agent_client_protocol::Error, now_secs: i64) -> Option<HitLimit> {
    let data = error.data.as_ref().and_then(|d| d.as_object());
    let kind = data
        .and_then(|d| d.get("errorKind"))
        .and_then(|v| v.as_str());
    if i32::from(error.code) != QUOTA_EXCEEDED && kind != Some("rate_limit") {
        return None;
    }
    let standard_reset = data
        .and_then(|d| d.get("resetsAt"))
        .and_then(|v| v.as_str())
        .and_then(|t| chrono::DateTime::parse_from_rfc3339(t).ok())
        .map(|t| t.timestamp_millis());
    let info = data
        .and_then(|d| d.get("rateLimit"))
        .and_then(|v| v.as_object());
    // "Internal error: You've hit your 5-hour limit · …" — the JSON-RPC
    // code's stock text adds nothing to the banner.
    let message = error.message.trim();
    let message = message
        .strip_prefix("Internal error:")
        .map(str::trim)
        .unwrap_or(message)
        .to_string();
    let reset_at_ms = standard_reset
        .or_else(|| {
            info.and_then(|i| i.get("resetsAt"))
                .and_then(|v| v.as_i64().or_else(|| v.as_f64().map(|f| f as i64)))
                .map(|secs| secs * 1000)
        })
        .or_else(|| parse_reset_at_ms(&message, now_secs))?;
    Some(HitLimit {
        reset_at_ms,
        message,
    })
}

struct Detected {
    message: String,
    reset_at: i64,
    armed: bool,
}

/// `None` when there's no pending limit, or the user already answered
/// "No" / cancelled for it.
fn detect(db: &db::Db, thread_id: &str) -> Option<Detected> {
    let pending = db::get_pending_rate_limit(db, thread_id)?;
    if pending.armed == Some(false) {
        return None;
    }
    Some(Detected {
        message: pending.message,
        reset_at: pending.reset_at_ms,
        armed: pending.armed == Some(true),
    })
}

/// The limit `thread_id` waits for, as its info has it (`thread::live`).
pub(crate) fn pending_rate_limit(db: &db::Db, thread_id: &str) -> Option<RateLimit> {
    detect(db, thread_id).map(|d| RateLimit {
        message: d.message,
        resets_at: d.reset_at / 1000,
        is_auto_resuming: d.armed,
    })
}

/// The thread's pending limit isn't what it was: its followers hear.
pub(crate) fn publish(ctx: &AppContext, thread_id: &str) {
    thread::live::info_changed(&ctx.state, thread_id);
    thread::list::tell(&ctx.state, thread_id);
    // A sub-agent's shows in its owner's list (`SubAgent::limit_resets_at`).
    if let Some(owner) = db::sub_agent_parent(ctx.db(), thread_id) {
        thread::list::sub_agents_changed(&ctx.state, &owner);
    }
}

pub(crate) fn cancel_timer(state: &AppState, thread_id: &str) {
    if let Some(handle) = state.rate_limit_timers.lock().unwrap().remove(thread_id) {
        handle.abort();
    }
}

fn spawn_timer(ctx: &AppContext, thread_id: &str, reset_at: i64) {
    let task_ctx = ctx.clone();
    let id = thread_id.to_string();
    let handle = ctx.spawn({
        let id = id.clone();
        async move {
            loop {
                let remaining = reset_at + GRACE_MS - db::now_ms();
                if remaining <= 0 {
                    break;
                }
                tokio::time::sleep(Duration::from_millis(remaining as u64).min(MAX_SLEEP)).await;
            }
            try_fire(&task_ctx, &id);
        }
    });
    let state = &ctx.state;
    let old = state
        .rate_limit_timers
        .lock()
        .unwrap()
        .insert(id, handle.abort_handle());
    if let Some(old) = old {
        old.abort();
    }
}

/// Sends the resume prompt if this thread has an armed, due limit and
/// a live ACP connection. Called when the timer fires and again whenever the
/// thread's session is (re)connected, since after an app restart a due
/// resume has no connection to use until then.
pub(crate) fn try_fire(ctx: &AppContext, thread_id: &str) {
    let state = &ctx.state;
    let Some(d) = detect(&state.db, thread_id) else {
        return;
    };
    if !d.armed || d.reset_at + GRACE_MS > db::now_ms() {
        return;
    }
    let prompt = resume_prompt(ResumeKind::of(&state.db, thread_id));
    let sender = state
        .acp_sessions
        .lock()
        .unwrap()
        .get(thread_id)
        .map(|s| s.sender.clone());
    let Some(sender) = sender else {
        return;
    };
    // Cleared before the prompt goes out, so a limit it hits again is
    // recorded afresh rather than wiped.
    db::clear_pending_rate_limit(&state.db, thread_id);
    cancel_timer(state, thread_id);
    if sender
        .send(AcpCommand::Prompt(
            prompt.into(),
            vec![],
            vec![],
            vec![],
            None,
            PromptFor::Other,
        ))
        .is_err()
    {
        return;
    }
    thread::push_message(
        state,
        thread_id,
        ChatMessage {
            role: "user".into(),
            content: prompt.into(),
            tool_calls: None,
            attachments: Vec::new(),
        },
    );
    publish(ctx, thread_id);
}

/// Re-arms every resume the user had armed before the app last closed.
pub fn rearm_all(ctx: &AppContext) {
    let state = &ctx.state;
    for thread_id in db::armed_rate_limit_threads(&state.db) {
        if let Some(d) = detect(&state.db, &thread_id) {
            if d.armed {
                spawn_timer(ctx, &thread_id, d.reset_at);
            }
        }
    }
}

/// A message is going out (typed, or a board wake), ending any pending
/// limit. Call before the prompt is sent, so its own limit error isn't
/// wiped.
pub(super) fn clear(ctx: &AppContext, thread_id: &str) {
    let state = &ctx.state;
    cancel_timer(state, thread_id);
    db::clear_pending_rate_limit(&state.db, thread_id);
    publish(ctx, thread_id);
}

/// A turn completed successfully, so no limit is pending any more.
pub(super) fn on_turn_completed(ctx: &AppContext, thread_id: &str) {
    let state = &ctx.state;
    if db::get_pending_rate_limit(&state.db, thread_id).is_some() {
        clear(ctx, thread_id);
    }
}

/// A `session/prompt` request failed: records the limit if its JSON-RPC
/// error says it was one. `true` when it was, so the caller shows only the
/// usage-limit banner, not a generic error as well.
pub(super) fn on_prompt_error(
    ctx: &AppContext,
    thread_id: &str,
    error: &agent_client_protocol::Error,
) -> bool {
    let state = &ctx.state;
    if !record_error(&state.db, thread_id, error, db::now_ms() / 1000) {
        return false;
    }
    cancel_timer(state, thread_id);
    let auto = state.preferences.lock().unwrap().auto_resume_on_limit;
    if auto {
        arm(ctx, thread_id);
    }
    publish(ctx, thread_id);
    true
}

/// Arms the pending limit's resume, if there is one this thread owns
/// (`detect`), and starts its timer.
fn arm(ctx: &AppContext, thread_id: &str) -> bool {
    let state = &ctx.state;
    let Some(d) = detect(&state.db, thread_id) else {
        return false;
    };
    db::set_rate_limit_choice(&state.db, thread_id, true);
    spawn_timer(ctx, thread_id, d.reset_at);
    true
}

/// Stores the limit `error` reports, if it is one; `true` when it was.
fn record_error(
    db: &db::Db,
    thread_id: &str,
    error: &agent_client_protocol::Error,
    now_secs: i64,
) -> bool {
    let Some(hit) = limit_from_error(error, now_secs) else {
        return false;
    };
    db::set_pending_rate_limit(db, thread_id, hit.reset_at_ms, &hit.message);
    true
}

/// The user says the limit has already reset, before its time (they had it
/// lifted, say): resumes `thread_id`'s turn now. A limit belongs to the
/// agent's login, so every other thread waiting on the same agent's is over
/// too, and does what it would at its reset time: an armed one resumes, one
/// that still asks offers to continue now, and one the user declined stays
/// as it is. With no live connection a resume stays armed and due, and goes
/// out once there is one (`try_fire`). If the limit still holds, the prompts
/// fail on it and it's recorded afresh.
fn resume_now(ctx: &AppContext, thread_id: String) -> bool {
    let state = &ctx.state;
    let now = db::now_ms();
    let reset_at = now - GRACE_MS;
    if !db::reset_rate_limit_early(&state.db, &thread_id, reset_at) {
        return false;
    }
    db::set_rate_limit_choice(&state.db, &thread_id, true);
    let agent = agent_of(state, &thread_id);
    let mut lifted = vec![thread_id];
    if agent.is_some() {
        for other in db::waiting_rate_limit_threads(&state.db, now) {
            if agent_of(state, &other) == agent {
                db::reset_rate_limit_early(&state.db, &other, reset_at);
                lifted.push(other);
            }
        }
    }
    for id in &lifted {
        cancel_timer(state, id);
        publish(ctx, id);
        try_fire(ctx, id);
    }
    true
}

/// The registry id of the agent `thread_id` runs on, so whose limit it hit.
fn agent_of(state: &AppState, thread_id: &str) -> Option<String> {
    if db::is_sub_agent(&state.db, thread_id) {
        return crate::tools::sub_agent_tools::sub_agent_backend_id(&state.db, thread_id);
    }
    let row = db::get_thread(&state.db, thread_id)?;
    Some(crate::board::messaging::backend_id(state, &row))
}

fn dismiss(ctx: &AppContext, thread_id: &str) {
    db::set_rate_limit_choice(ctx.db(), thread_id, false);
    cancel_timer(&ctx.state, thread_id);
    publish(ctx, thread_id);
}

/// The thread has no limit to answer for, or it's over.
fn if_pending(is_pending: bool) -> Answer<Empty> {
    match is_pending {
        true => Ok(Empty {}),
        false => Err(HostError::not_found("No usage limit is pending.")),
    }
}

/// `resume`, with the thread's agent running: it goes out on that connection
/// (`try_fire`). A client that opened the thread has one already
/// (`threads.connect`), but a phone resumes from what it was only reading.
fn go_on(
    ctx: &AppContext,
    thread_id: &str,
    resume: impl FnOnce(&AppContext, &str) -> bool,
) -> Answer<Empty> {
    let is_pending = || db::get_pending_rate_limit(ctx.db(), thread_id).is_some();
    let was_pending = is_pending();
    // A sub-agent runs when its thread has it to.
    if was_pending && !db::is_sub_agent(ctx.db(), thread_id) {
        composer::connect(ctx, thread_id)?;
    }
    // Connecting sends one that's due, and then there's nothing left to do.
    let is_sent = was_pending && !is_pending();
    if_pending(is_sent || resume(ctx, thread_id))
}

impl Handle for UsageResumeAtReset {
    async fn handle(ctx: &AppContext, _: &Caller, p: ThreadParams) -> Answer<Empty> {
        let ctx = ctx.clone();
        blocking(move || {
            go_on(&ctx, &p.thread_id, |ctx, thread_id| {
                let is_armed = arm(ctx, thread_id);
                if is_armed {
                    publish(ctx, thread_id);
                }
                is_armed
            })
        })
        .await
    }
}

impl Handle for UsageResumeNow {
    async fn handle(ctx: &AppContext, _: &Caller, p: ThreadParams) -> Answer<Empty> {
        let ctx = ctx.clone();
        blocking(move || {
            go_on(&ctx, &p.thread_id, |ctx, thread_id| {
                resume_now(ctx, thread_id.into())
            })
        })
        .await
    }
}

impl Handle for UsageDismissLimit {
    async fn handle(ctx: &AppContext, _: &Caller, p: ThreadParams) -> Answer<Empty> {
        let ctx = ctx.clone();
        blocking(move || {
            dismiss(&ctx, &p.thread_id);
            Ok(Empty {})
        })
        .await
    }
}

/// The X on a sub-agent that waits for a limit, in its parent's running
/// banner, for one that isn't needed any more.
impl Handle for UsageForgetLimit {
    async fn handle(ctx: &AppContext, _: &Caller, p: ThreadParams) -> Answer<Empty> {
        let ctx = ctx.clone();
        blocking(move || {
            clear(&ctx, &p.thread_id);
            Ok(Empty {})
        })
        .await
    }
}

#[cfg(test)]
pub(super) mod tests {
    use super::*;
    use crate::app_context::tests::test_context;
    use crate::test_support::ask;
    use ai_leash_protocol::envelope::ErrorCode;
    use serde_json::json;

    #[tokio::test]
    async fn only_a_pending_limit_can_be_resumed() {
        let t = test_context();
        let do_it = |method| {
            let params = json!({ "threadId": "a" });
            ask(&t.ctx, &Caller::Window, method, params)
        };
        for method in ["usage.resume_at_reset", "usage.resume_now"] {
            assert_eq!(do_it(method).await.unwrap_err().code, ErrorCode::NotFound);
        }
        for method in ["usage.dismiss_limit", "usage.forget_limit"] {
            assert_eq!(do_it(method).await.unwrap(), json!({}));
        }
    }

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
    fn reads_the_limit_from_the_error_data() {
        let hit = limit_from_error(&real_limit_error(), 0).expect("a rate_limit error");
        assert_eq!(hit.reset_at_ms, 1_795_590_600_000);
        assert_eq!(
            hit.message,
            "You've hit your 5-hour limit · resets 12:40pm (Asia/Kolkata)"
        );
    }

    #[test]
    fn reads_acps_quota_exceeded_error() {
        let standard = agent_client_protocol::Error::new(-32003, "Out of premium requests")
            .data(json!({ "resetsAt": "2026-12-01T00:00:00Z", "poolId": "premium" }));
        let hit = limit_from_error(&standard, 0).expect("a quota error");
        assert_eq!(hit.reset_at_ms, 1_796_083_200_000);
        assert_eq!(hit.message, "Out of premium requests");
        // without a reset, nor one in its text, there is nothing to resume at
        let bare = agent_client_protocol::Error::new(-32003, "Quota exceeded");
        assert!(limit_from_error(&bare, 0).is_none());
    }

    #[test]
    fn other_errors_are_not_limits() {
        let plain = agent_client_protocol::Error::new(-32603, "Internal error")
            .data(json!("You've hit your 5-hour limit · resets 1am"));
        assert!(limit_from_error(&plain, 0).is_none());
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
        let path = crate::test_support::scratch_dir()
            .join(format!("ai-leash-test-{}.db", uuid::Uuid::new_v4()));
        db::Db::open(path)
    }

    fn say(db: &db::Db, thread_id: &str, role: &str, content: &str) {
        db::save_message(
            db,
            thread_id,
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
        assert!(detect(&db, "conv").is_none());

        assert!(record_error(&db, "conv", &real_limit_error(), 0));
        // The saved error row and a board note land after the notice.
        say(
            &db,
            "conv",
            "assistant",
            "Error: You've hit your 5-hour limit",
        );
        say(&db, "conv", "event", "Task 3 finished its turn.");
        let d = detect(&db, "conv").expect("still pending");
        assert_eq!(d.reset_at, 1_795_590_600_000);
        assert!(!d.armed);

        db::set_rate_limit_choice(&db, "conv", true);
        assert!(detect(&db, "conv").unwrap().armed);
        assert_eq!(db::armed_rate_limit_threads(&db), vec!["conv"]);
    }

    /// A connected ACP session for `thread_id`, and what it's sent.
    pub fn connected(
        state: &AppState,
        thread_id: &str,
    ) -> tokio::sync::mpsc::UnboundedReceiver<AcpCommand> {
        let (sender, sent) = tokio::sync::mpsc::unbounded_channel();
        let native = state.backends.lock().unwrap().default_native();
        state.acp_sessions.lock().unwrap().insert(
            thread_id.into(),
            crate::state::AcpSession {
                launch_command: String::new(),
                sender,
                current_prompt_cancel: Default::default(),
                native,
                ready: true,
                model_options: None,
                effort_options: None,
                mode_options: None,
                available_commands: None,
                images: false,
                seeded: false,
            },
        );
        sent
    }

    #[test]
    fn an_early_reset_resumes_every_thread_waiting_on_that_agent() {
        let t = crate::app_context::tests::test_context();
        let state = &t.ctx.state;
        let db = &state.db;
        let far = db::now_ms() + 3_600_000;
        // (thread, its agent, the user's answer to its banner)
        let threads = [
            ("pressed", "claude", None),
            ("armed", "claude", Some(true)),
            ("asking", "claude", None),
            ("declined", "claude", Some(false)),
            ("other-agent", "copilot", Some(true)),
        ];
        let mut sessions = Vec::new();
        for (id, agent, answer) in threads {
            db::set_thread_backend(db, id, "/proj", agent, None, None, None);
            db::set_pending_rate_limit(db, id, far, "limit");
            if let Some(armed) = answer {
                db::set_rate_limit_choice(db, id, armed);
            }
            sessions.push((id, connected(state, id)));
        }
        // A sub-agent has no connection between runs: its limit just reads
        // as over.
        db::record_sub_agent_started(db, "sub", "pressed", "do it", "", None);
        db::save_sub_agent_runtime(
            db,
            "sub",
            r#"{"backendId":"claude","model":null,"effort":null,"mode":null,"permissionLevel":"ask-first"}"#,
        );
        db::set_pending_rate_limit(db, "sub", far, "limit");

        assert!(resume_now(&t.ctx, "pressed".into()));

        // The very message the reset itself would have sent.
        for (id, sent) in &mut sessions {
            let prompt = match sent.try_recv() {
                Ok(AcpCommand::Prompt(text, ..)) => Some(text),
                _ => None,
            };
            let resumes = matches!(*id, "pressed" | "armed");
            let expected = resumes.then(|| resume_prompt(ResumeKind::Thread).to_string());
            assert_eq!(prompt, expected, "{id}");
        }
        let reset_at = |id: &str| db::get_pending_rate_limit(db, id).map(|p| p.reset_at_ms);
        assert_eq!(reset_at("pressed"), None);
        assert_eq!(reset_at("armed"), None);
        assert!(reset_at("asking").unwrap() < db::now_ms());
        assert!(!detect(db, "asking").unwrap().armed);
        assert!(reset_at("sub").unwrap() < db::now_ms());
        assert_eq!(reset_at("declined"), Some(far));
        assert_eq!(reset_at("other-agent"), Some(far));

        assert!(!resume_now(&t.ctx, "pressed".into()));
    }

    /// As from a phone, which opens nothing here.
    #[tokio::test]
    async fn resuming_has_the_agent_running_first() {
        let t = test_context();
        let state = &t.ctx.state;
        // Never run: the agent that has it is there already.
        let agent = json!({
            "id": "vendor", "label": "Vendor", "kind": "acp",
            "launchCommand": "no-such-agent",
        });
        let agent = serde_json::from_value(agent).unwrap();
        state.backends.lock().unwrap().backends.push(agent);
        db::set_thread_backend(&state.db, "a", "/proj", "vendor", Some("big"), None, None);
        let agent = || {
            let sent = connected(state, "a");
            let mut sessions = state.acp_sessions.lock().unwrap();
            sessions.get_mut("a").unwrap().launch_command = "no-such-agent".into();
            sent
        };
        // What it's sent, in order.
        let said = |sent: &mut tokio::sync::mpsc::UnboundedReceiver<AcpCommand>| {
            std::iter::from_fn(|| sent.try_recv().ok())
                .map(|command| match command {
                    AcpCommand::ApplyPicks(..) => "picks",
                    AcpCommand::Prompt(..) => "resume",
                    _ => "other",
                })
                .collect::<Vec<_>>()
        };
        let resume = |method| {
            let params = json!({ "threadId": "a" });
            ask(&t.ctx, &Caller::Window, method, params)
        };
        let later = db::now_ms() + 3_600_000;

        let mut sent = agent();
        db::set_pending_rate_limit(&state.db, "a", later, "limit");
        resume("usage.resume_at_reset").await.unwrap();
        assert_eq!(said(&mut sent), ["picks"]);
        assert!(detect(&state.db, "a").unwrap().armed);
        resume("usage.resume_now").await.unwrap();
        assert_eq!(said(&mut sent), ["picks", "resume"]);

        // One that's due goes out by connecting alone, and only once.
        db::set_pending_rate_limit(&state.db, "a", 1000, "limit");
        db::set_rate_limit_choice(&state.db, "a", true);
        resume("usage.resume_now").await.unwrap();
        assert_eq!(said(&mut sent), ["picks", "resume"]);
        let error = resume("usage.resume_now").await.unwrap_err();
        assert_eq!(error.code, ErrorCode::NotFound);
    }

    #[test]
    fn an_early_reset_waits_for_a_connection() {
        let t = crate::app_context::tests::test_context();
        let state = &t.ctx.state;
        db::set_thread_backend(&state.db, "conv", "/proj", "claude", None, None, None);
        db::set_pending_rate_limit(&state.db, "conv", db::now_ms() + 3_600_000, "limit");
        assert!(resume_now(&t.ctx, "conv".into()));
        assert!(detect(&state.db, "conv").unwrap().armed);

        let mut sent = connected(state, "conv");
        try_fire(&t.ctx, "conv");
        assert!(matches!(sent.try_recv(), Ok(AcpCommand::Prompt(..))));
        assert!(detect(&state.db, "conv").is_none());
    }

    #[test]
    fn a_user_message_clears_it() {
        let db = temp_db();
        record_error(&db, "conv", &real_limit_error(), 0);
        // What `clear` does when `AcpBackend::send` pushes the message.
        db::clear_pending_rate_limit(&db, "conv");
        say(&db, "conv", "user", resume_prompt(ResumeKind::Thread));
        assert!(detect(&db, "conv").is_none());
        assert!(db::armed_rate_limit_threads(&db).is_empty());
    }

    #[test]
    fn arming_and_dismissing_keep_the_timer_in_step() {
        let t = crate::app_context::tests::test_context();
        let reset_at = db::now_ms() + 3_600_000;
        assert!(!arm(&t.ctx, "conv"));

        say(t.ctx.db(), "conv", "user", "do the thing");
        db::set_pending_rate_limit(t.ctx.db(), "conv", reset_at, "limit");
        let has_timer = || {
            let timers = t.ctx.state.rate_limit_timers.lock().unwrap();
            timers.contains_key("conv")
        };

        assert!(arm(&t.ctx, "conv"));
        assert!(has_timer());
        let limit = pending_rate_limit(t.ctx.db(), "conv").unwrap();
        assert_eq!(
            (limit.resets_at, limit.is_auto_resuming),
            (reset_at / 1000, true)
        );

        dismiss(&t.ctx, "conv");
        assert!(!has_timer());
        assert!(pending_rate_limit(t.ctx.db(), "conv").is_none());
    }

    #[test]
    fn dismissal_applies_to_one_limit_only() {
        let db = temp_db();
        record_error(&db, "conv", &real_limit_error(), 0);
        db::set_rate_limit_choice(&db, "conv", false);
        assert!(detect(&db, "conv").is_none());

        record_error(&db, "conv", &real_limit_error(), 0);
        let second = detect(&db, "conv").expect("a newer limit is asked about afresh");
        assert!(!second.armed);
    }

    #[test]
    fn the_resume_prompt_names_the_kind_of_thread() {
        let db = temp_db();
        assert_eq!(ResumeKind::of(&db, "conv"), ResumeKind::Thread);

        let task = db::create_task(
            &db,
            "/proj",
            db::NewTask {
                title: "t".into(),
                ..Default::default()
            },
        )
        .unwrap();
        db::set_task_thread(&db, &task.id, Some("task-thread"), false);
        assert_eq!(ResumeKind::of(&db, "task-thread"), ResumeKind::TaskThread);

        db::record_sub_agent_started(&db, "sub", "conv", "do it", "", None);
        assert_eq!(ResumeKind::of(&db, "sub"), ResumeKind::SubAgent);
    }

    #[test]
    fn every_resume_prompt_says_other_threads_are_free() {
        for (kind, noun) in [
            (ResumeKind::Thread, "for this thread "),
            (ResumeKind::TaskThread, "for this task thread "),
            (ResumeKind::SubAgent, "for this sub-agent "),
        ] {
            let p = resume_prompt(kind);
            assert!(p.starts_with("The rate limit has reset, "), "{kind:?}");
            assert!(p.contains(noun), "{kind:?}");
            assert!(
                p.contains("every other thread that uses the same agent"),
                "{kind:?}"
            );
            assert!(p.contains("task threads"), "{kind:?}");
            assert!(p.contains("sub-agents"), "{kind:?}");
            assert!(p.contains("Continue as you were"), "{kind:?}");
        }
        assert!(resume_prompt(ResumeKind::Thread).contains("message_sub_agent"));
    }
}
