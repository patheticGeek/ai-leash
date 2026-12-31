//! `wait_for_text` of `read_terminal` and `read_action`: the call comes back
//! once a text shows up in what a command prints, the command ends, or time is
//! up. So an agent that needs a server to be up doesn't guess with `sleep`.

use super::terminal_tools::{DEFAULT_TIMEOUT_SECS, MAX_TIMEOUT_SECS};
use crate::bg_terminals::plain_text;
use crate::run::RunHandle;
use crate::state::AppState;
use serde_json::{json, Value};
use std::future::pending;
use std::sync::atomic::Ordering;
use std::time::Duration;
use tokio::sync::broadcast::{error::RecvError, Receiver};

/// Output mostly comes in bursts, and each look reads all that's held.
const BETWEEN_LOOKS: Duration = Duration::from_millis(50);

/// What to wait for, and for how long.
#[derive(Debug)]
pub(crate) struct Wait {
    text: String,
    limit: Duration,
}

impl Wait {
    /// `None`: the call doesn't ask to wait.
    pub(crate) fn from_args(args: &Value) -> Result<Option<Self>, String> {
        let text = match args.get("wait_for_text") {
            None | Some(Value::Null) => return Ok(None),
            Some(text) => text.as_str().ok_or("`wait_for_text` must be a text")?,
        };
        if text.trim().is_empty() {
            return Err("`wait_for_text` is empty: give the text to wait for.".into());
        }
        let limit = args.get("timeout_secs").and_then(Value::as_u64);
        let limit = limit
            .unwrap_or(DEFAULT_TIMEOUT_SECS)
            .clamp(1, MAX_TIMEOUT_SECS);
        Ok(Some(Self {
            text: text.into(),
            limit: Duration::from_secs(limit),
        }))
    }

    /// The arguments' definitions, for a tool that takes them.
    pub(crate) fn add_to(mut definition: Value) -> Value {
        let properties = &mut definition["parameters"]["properties"];
        properties["wait_for_text"] = json!({
            "type": "string",
            "description": "Wait until this exact text is in the output (after `since`, if given), e.g. what a server prints once it's ready, then read. Comes back at once if it's there already, and early if the command ends first. Use it instead of `sleep`."
        });
        properties["timeout_secs"] = json!({
            "type": "integer",
            "description": format!("With wait_for_text: how many seconds to wait at most (default {DEFAULT_TIMEOUT_SECS}, max {MAX_TIMEOUT_SECS}). The command keeps running after that.")
        });
        definition
    }

    /// Waits on `run`, for the thread `own_id` whose agent asked, and says why
    /// it's over.
    pub(crate) async fn on(
        &self,
        state: &AppState,
        own_id: &str,
        run: &RunHandle,
        since: Option<u64>,
    ) -> String {
        let text = &self.text;
        let mut stops = state.turn_stops.subscribe();
        // Stopped just before that.
        let is_stopped = {
            let flags = state.cancellations.lock().unwrap();
            flags.get(own_id).is_some_and(|f| f.load(Ordering::SeqCst))
        };
        let over = async {
            if !is_stopped {
                stopped(&mut stops, own_id).await;
            }
        };
        tokio::select! {
            // Text that's there already counts, whatever else is so.
            biased;
            seen = seen(run, since, text) => match seen {
                Seen::Text => format!("`{text}` is in the output."),
                Seen::End(status) => {
                    format!("The command ended without printing `{text}`: {status}.")
                }
            },
            () = over => format!("Stopped waiting for `{text}`: the turn was stopped."),
            () = tokio::time::sleep(self.limit) => format!(
                "`{text}` didn't appear within {} s. The command is still running.",
                self.limit.as_secs()
            ),
        }
    }
}

enum Seen {
    Text,
    /// The run ended first, and how.
    End(String),
}

async fn seen(run: &RunHandle, since: Option<u64>, text: &str) -> Seen {
    let changed = run.lock().unwrap().changed.clone();
    loop {
        // Before the look, so that nothing said after it is missed.
        let mut change = std::pin::pin!(changed.notified());
        change.as_mut().enable();
        let (output, end) = {
            let run = run.lock().unwrap();
            let (from, bytes) = run.output.since(since);
            let own = run.output_end().saturating_sub(from) as usize;
            let end = run.process_ended.then(|| run.describe_status());
            (bytes[..own.min(bytes.len())].to_vec(), end)
        };
        if plain_text(&output).contains(text) {
            return Seen::Text;
        }
        if let Some(status) = end {
            return Seen::End(status);
        }
        change.await;
        tokio::time::sleep(BETWEEN_LOOKS).await;
    }
}

/// Until the turn of `thread_id` is stopped.
async fn stopped(stops: &mut Receiver<String>, thread_id: &str) {
    loop {
        match stops.recv().await {
            Ok(id) if id == thread_id => return,
            Ok(_) | Err(RecvError::Lagged(_)) => {}
            Err(RecvError::Closed) => pending().await,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::run::{self, Run};
    use std::sync::{Arc, Mutex};
    use std::time::Instant;

    fn wait(text: &str, millis: u64) -> Wait {
        Wait {
            text: text.into(),
            limit: Duration::from_millis(millis),
        }
    }

    fn running() -> (AppState, RunHandle) {
        let run = Arc::new(Mutex::new(Run::new("r".into(), 1)));
        (crate::thread::tests::test_state(), run)
    }

    async fn soon() {
        tokio::time::sleep(Duration::from_millis(80)).await;
    }

    #[tokio::test]
    async fn text_that_is_there_already_counts_at_once() {
        let (state, run) = running();
        run::say(&state, &run, b"\x1b[32mready\x1b[0m in 5ms\r\n");
        let said = wait("ready in", 5000).on(&state, "t", &run, None).await;
        assert_eq!(said, "`ready in` is in the output.");

        // Not from before `since`, though.
        let end = run.lock().unwrap().output.end();
        let said = wait("ready", 60).on(&state, "t", &run, Some(end)).await;
        assert!(said.contains("didn't appear within"), "{said}");
        let later = async {
            soon().await;
            run::say(&state, &run, b"ready again\r\n");
        };
        let wait = wait("ready", 5000);
        let (said, ()) = tokio::join!(wait.on(&state, "t", &run, Some(end)), later);
        assert!(said.contains("is in the output"), "{said}");
    }

    #[tokio::test]
    async fn text_may_come_later_and_in_pieces() {
        let (state, run) = running();
        let start = Instant::now();
        let printing = async {
            for piece in [
                "Local: http://lo",
                "\x1b[1mcal",
                "host\x1b[0m:14",
                "20/\r\n",
            ] {
                soon().await;
                run::say(&state, &run, piece.as_bytes());
            }
        };
        let wait = wait("http://localhost:1420", 5000);
        let (said, ()) = tokio::join!(wait.on(&state, "t", &run, None), printing);
        assert_eq!(said, "`http://localhost:1420` is in the output.");
        assert!(start.elapsed() < Duration::from_secs(3));
    }

    #[tokio::test]
    async fn a_command_that_ends_first_ends_the_wait() {
        let (state, run) = running();
        let crash = async {
            soon().await;
            run::say(&state, &run, b"port in use\r\n");
            run::change(&state, &run, |run| run.finish(Some(1), 5));
        };
        let ready = wait("ready", 5000);
        let (said, _) = tokio::join!(ready.on(&state, "t", &run, None), crash);
        assert_eq!(
            said,
            "The command ended without printing `ready`: exited with code 1."
        );
        // The line that says how it ended isn't its own.
        let said = wait("exit code", 5000).on(&state, "t", &run, None).await;
        assert!(said.starts_with("The command ended"), "{said}");
        let said = wait("port in use", 5000).on(&state, "t", &run, None).await;
        assert!(said.contains("is in the output"), "{said}");
    }

    #[tokio::test]
    async fn stopping_the_turn_ends_the_wait() {
        let (state, run) = running();
        let stop = async {
            soon().await;
            crate::backend::cancel(&state, "another");
            soon().await;
            crate::backend::cancel(&state, "t");
        };
        let ready = wait("ready", 5000);
        let start = Instant::now();
        let (said, ()) = tokio::join!(ready.on(&state, "t", &run, None), stop);
        assert!(said.contains("the turn was stopped"), "{said}");
        assert!(start.elapsed() >= Duration::from_millis(160));
        assert!(run.lock().unwrap().is_running());
    }

    #[test]
    fn reads_its_arguments() {
        let read = |args: Value| Wait::from_args(&args);
        assert!(read(json!({ "since": 5 })).unwrap().is_none());
        assert!(read(json!({ "wait_for_text": " " })).is_err());
        assert!(read(json!({ "wait_for_text": 5 })).is_err());
        let limit = |args| read(args).unwrap().unwrap().limit.as_secs();
        assert_eq!(limit(json!({ "wait_for_text": "a" })), 120);
        assert_eq!(limit(json!({ "wait_for_text": "a", "timeout_secs": 5 })), 5);
        let long = json!({ "wait_for_text": "a", "timeout_secs": 9000 });
        assert_eq!(limit(long), 600);
    }
}
