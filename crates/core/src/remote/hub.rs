//! What the connected phones hear: the threads, the prompts that wait on the
//! user, and turns that ended.
//!
//! **This is the one place the server hooks into the rest of the app.**
//! `thread/list.rs` says when a thread or its sub-agents changed,
//! `bg_terminals.rs` when what runs in the background did, and `prompts.rs`
//! when a thread waits for the user; and `on_turn_finished` is called by
//! `notifications.rs`, which decides which turn ends are worth telling the
//! user. All only put a `Change` in a queue, since a caller may hold a lock;
//! `run` works them off in order, off that thread. What the user switched off
//! (`SendToPhones`) is left out here, so no phone ever gets it.
//!
//! Prompts are followed even with no phone connected or the server off: a
//! phone that connects later has to be told what is already waiting.

use crate::app_context::AppContext;
use crate::db::{self, ThreadSummary};
use crate::notifications::{one_line, TurnOutcome};
use crate::plain_text;
use crate::projects;
use crate::state::AppState;
use crate::thread::list::{running_under_threads, RunningUnder};
use ai_leash_protocol::projects::Project;
use ai_leash_protocol::prompts::Prompt;
use ai_leash_protocol::remote::{
    HostMessage, Outcome, PromptKind, RemoteProject, RemotePrompt, RemoteThread, ThreadState,
};
use serde_json::to_value;
use std::collections::{HashMap, HashSet};
use std::sync::Mutex;
use std::time::Duration;
use tokio::sync::{broadcast, mpsc};

/// Thread changes come in bursts (a turn's start alone is several); the list
/// is read once for all within this.
const SETTLE: Duration = Duration::from_millis(200);

/// Messages a slow phone may fall behind by before it gets a new snapshot
/// instead.
const BACKLOG: usize = 256;

/// A failed turn's error can be a whole log; a notification shows a few lines
/// of it at most.
pub(crate) const ERROR_CHARS: usize = 160;

/// As much of a reply as Android shows in a notification, in UTF-16 units:
/// `Notification.MAX_CHARSEQUENCE_LENGTH`, which it cuts every text of one at
/// (AOSP `frameworks/base`, `core/java/android/app/Notification.java`).
pub(crate) const REPLY_UNITS: usize = 1024;

/// To every connection.
#[derive(Clone, Debug)]
pub enum Event {
    Message(HostMessage),
    /// What this phone may do changed, or it may not stay (`Remote::access`).
    Access(String),
}

enum Change {
    Threads,
    Generating {
        thread_id: String,
        active: bool,
    },
    Asked(RemotePrompt),
    Resolved(String),
    Finished {
        thread_id: String,
        outcome: TurnOutcome,
        /// Worth a notification, not only a new state in the list.
        is_news: bool,
    },
    /// Prompts are sent from now on, or no longer.
    SendsPrompts,
}

pub struct Hub {
    events: broadcast::Sender<Event>,
    changes: mpsc::UnboundedSender<Change>,
    /// Until `run` takes it.
    queue: Mutex<Option<mpsc::UnboundedReceiver<Change>>>,
    live: Mutex<Live>,
    /// The list as the phones know it, for telling only what changed.
    sent: Mutex<Sent>,
}

#[derive(Default)]
struct Sent {
    projects: Vec<RemoteProject>,
    threads: HashMap<String, RemoteThread>,
}

/// What the database doesn't know.
#[derive(Default)]
struct Live {
    /// Oldest first.
    prompts: Vec<RemotePrompt>,
    /// Epoch seconds, for each turn in flight.
    running_since: HashMap<String, i64>,
    /// How each thread's last turn ended, but for one the user stopped. Gone
    /// with a restart, like the window's own error row.
    ended: HashMap<String, Outcome>,
}

impl Default for Hub {
    fn default() -> Self {
        let (changes, queue) = mpsc::unbounded_channel();
        Self {
            events: broadcast::channel(BACKLOG).0,
            changes,
            queue: Mutex::new(Some(queue)),
            live: Mutex::default(),
            sent: Mutex::default(),
        }
    }
}

impl Hub {
    pub fn subscribe(&self) -> broadcast::Receiver<Event> {
        self.events.subscribe()
    }

    /// No phone connected is fine.
    fn tell(&self, event: Event) {
        let _ = self.events.send(event);
    }

    pub fn on_access_changed(&self, phone_id: &str) {
        self.tell(Event::Access(phone_id.to_string()));
    }

    /// Everything a phone shows. Subscribe first: a change made meanwhile
    /// then comes as a message too, and saying it twice is harmless.
    pub fn snapshot(&self, state: &AppState) -> HostMessage {
        let (projects, threads) = self.sync_threads(state, None);
        let prompts = if state.remote.sends().prompts {
            self.live.lock().unwrap().prompts.clone()
        } else {
            Vec::new()
        };
        HostMessage::Snapshot {
            projects,
            threads,
            prompts,
        }
    }

    /// The projects the nav panel lists, and the threads the phone does: the nav panel's that aren't done, plus
    /// any other that runs, waits on the user or is `also` (a side thread, a
    /// done one).
    fn list(
        &self,
        state: &AppState,
        also: Option<&str>,
    ) -> (Vec<RemoteProject>, Vec<RemoteThread>) {
        let generating = state.generating.lock().unwrap().clone();
        let mut wanted = generating.clone();
        {
            let live = self.live.lock().unwrap();
            wanted.extend(live.prompts.iter().map(|p| p.thread_id().to_string()));
        }
        wanted.extend(also.map(str::to_string));

        let all = db::list_all_threads(&state.db);
        let listed = projects::list(state);
        let mut rows: Vec<ThreadSummary> = all
            .into_iter()
            .filter(|t| wanted.contains(&t.id) || (!t.done && !is_unused_board(t)))
            .collect();
        for row in &rows {
            wanted.remove(&row.id);
        }
        // Hidden threads. A sub-agent runs inside its owner's thread.
        rows.extend(
            wanted
                .iter()
                .filter_map(|id| db::get_thread(&state.db, id))
                .filter(|t| t.role.as_deref() != Some("sub-agent")),
        );

        let sends_prompts = state.remote.sends().prompts;
        let mut under = running_under_threads(state);
        let live = self.live.lock().unwrap();
        let threads = rows
            .into_iter()
            .map(|row| {
                let is_running = generating.contains(&row.id);
                let under = under.remove(&row.id).unwrap_or_default();
                let mut listed = listed.iter();
                let name = listed.find(|p| Some(&p.id) == row.project_id.as_ref());
                let name = name.map(|p| p.name.clone());
                let mut thread = remote_thread(row, name, is_running, under, &live);
                if !sends_prompts {
                    thread.waiting_for = live.waiting_for(&thread.id);
                }
                thread
            })
            .collect();
        (listed.into_iter().map(remote_project).collect(), threads)
    }

    /// Tells the phones which threads changed since they last heard.
    fn send_threads(&self, state: &AppState, also: Option<&str>) {
        if self.events.receiver_count() > 0 {
            self.sync_threads(state, also);
        }
    }

    /// Reads the list and brings `sent`, and with it every phone, up to
    /// date. A snapshot goes through here too: what a new phone starts from
    /// has to be what later changes are compared with.
    fn sync_threads(
        &self,
        state: &AppState,
        also: Option<&str>,
    ) -> (Vec<RemoteProject>, Vec<RemoteThread>) {
        // Held while reading, so an older read can't follow a newer one.
        let mut sent = self.sent.lock().unwrap();
        let (projects, threads) = self.list(state, also);
        if sent.projects != projects {
            sent.projects = projects.clone();
            self.tell(Event::Message(HostMessage::Projects {
                projects: projects.clone(),
            }));
        }
        for message in changes(&mut sent.threads, threads.clone()) {
            self.tell(Event::Message(message));
        }
        (projects, threads)
    }

    /// Works one change off: what the phones must know first (the thread a
    /// prompt is in) goes first.
    fn apply(&self, state: &AppState, change: Change) {
        match change {
            Change::Threads => self.send_threads(state, None),
            Change::Generating { thread_id, active } => {
                {
                    let mut live = self.live.lock().unwrap();
                    if active {
                        live.ended.remove(&thread_id);
                        live.running_since.insert(thread_id, now());
                    } else {
                        live.running_since.remove(&thread_id);
                    }
                }
                self.send_threads(state, None);
            }
            Change::Asked(prompt) => {
                self.live.lock().unwrap().prompts.push(prompt.clone());
                self.send_threads(state, None);
                if state.remote.sends().prompts {
                    self.tell(Event::Message(HostMessage::Prompt { prompt }));
                }
            }
            Change::Resolved(request_id) => {
                let mut live = self.live.lock().unwrap();
                live.prompts.retain(|p| p.id() != request_id);
                drop(live);
                if state.remote.sends().prompts {
                    self.tell(Event::Message(HostMessage::PromptResolved { request_id }));
                } else {
                    self.send_threads(state, None);
                }
            }
            Change::Finished {
                thread_id,
                outcome,
                is_news,
            } => {
                let sends = state.remote.sends();
                let (is_sent, outcome, error, resets_at) = match outcome {
                    TurnOutcome::Cancelled => {
                        self.live.lock().unwrap().ended.remove(&thread_id);
                        return self.send_threads(state, Some(&thread_id));
                    }
                    TurnOutcome::Completed => (sends.finished, Outcome::Completed, None, None),
                    TurnOutcome::Failed(error) => {
                        let error = one_line(&error, ERROR_CHARS);
                        let error = Some(error).filter(|e| !e.is_empty());
                        (sends.failed, Outcome::Failed, error, None)
                    }
                    TurnOutcome::RateLimited { reset_at_ms } => (
                        sends.usage_limit,
                        Outcome::RateLimited,
                        None,
                        Some(reset_at_ms / 1000),
                    ),
                };
                let mut live = self.live.lock().unwrap();
                live.ended.insert(thread_id.clone(), outcome);
                drop(live);
                self.send_threads(state, Some(&thread_id));
                if is_sent && is_news {
                    let reply = (outcome == Outcome::Completed)
                        .then(|| db::reply_of_latest_turn(&state.db, &thread_id))
                        .flatten()
                        .map(|text| plain_text::of_markdown(&text, REPLY_UNITS))
                        .filter(|text| !text.is_empty());
                    self.tell(Event::Message(HostMessage::TurnFinished {
                        thread_id,
                        outcome,
                        error,
                        resets_at,
                        reply,
                    }));
                }
            }
            Change::SendsPrompts => {
                if self.events.receiver_count() > 0 {
                    self.tell(Event::Message(self.snapshot(state)));
                }
            }
        }
    }

    /// The user switched prompts on or off: the phones start over from what
    /// they may know now.
    pub fn on_sends_prompts_changed(&self) {
        let _ = self.changes.send(Change::SendsPrompts);
    }
}

impl Live {
    /// What `thread_id` last asked for, if it still waits.
    fn waiting_for(&self, thread_id: &str) -> Option<PromptKind> {
        let mut prompts = self.prompts.iter().rev();
        Some(prompts.find(|p| p.thread_id() == thread_id)?.kind)
    }
}

/// A turn of `thread_id` ended (`notifications::on_turn_end`). `is_news`: in a
/// way the user should hear about.
pub fn on_turn_finished(ctx: &AppContext, thread_id: &str, outcome: TurnOutcome, is_news: bool) {
    let _ = ctx.state.remote.hub.changes.send(Change::Finished {
        thread_id: thread_id.to_string(),
        outcome,
        is_news,
    });
}

/// The project list is another now, or in another order.
pub fn on_projects_changed(state: &AppState) {
    let _ = state.remote.hub.changes.send(Change::Threads);
}

/// A task or its number may be another now, which its thread's row says.
pub fn on_board_changed(state: &AppState) {
    let _ = state.remote.hub.changes.send(Change::Threads);
}

/// Something that may show in the list of threads changed.
pub fn on_threads_changed(state: &AppState) {
    let _ = state.remote.hub.changes.send(Change::Threads);
}

/// A turn of `thread_id` starts, or is over.
pub fn on_turn_changed(state: &AppState, thread_id: &str, active: bool) {
    let _ = state.remote.hub.changes.send(Change::Generating {
        thread_id: thread_id.to_string(),
        active,
    });
}

/// An agent waits for the user.
pub fn on_prompt_asked(state: &AppState, prompt: &Prompt) {
    let Ok(asked) = remote_prompt(prompt) else {
        return;
    };
    let _ = state.remote.hub.changes.send(Change::Asked(asked));
}

/// It no longer does.
pub fn on_prompt_resolved(state: &AppState, prompt_id: &str) {
    let resolved = Change::Resolved(prompt_id.to_string());
    let _ = state.remote.hub.changes.send(resolved);
}

fn remote_prompt(prompt: &Prompt) -> Result<RemotePrompt, serde_json::Error> {
    let (kind, request) = match prompt {
        Prompt::Permission { request } => (PromptKind::Permission, to_value(request)?),
        Prompt::Question { request } => (PromptKind::Question, to_value(request)?),
        Prompt::Unknown => (PromptKind::Unknown, serde_json::Value::Null),
    };
    Ok(RemotePrompt { kind, request })
}

/// Works the changes off from here on, for as long as the app runs.
pub fn start(ctx: &AppContext) {
    let queue = ctx.state.remote.hub.queue.lock().unwrap().take();
    if let Some(queue) = queue {
        ctx.spawn(run(ctx.state.clone(), queue));
    }
}

async fn run(state: AppState, mut queue: mpsc::UnboundedReceiver<Change>) {
    while let Some(first) = queue.recv().await {
        let mut batch = vec![first];
        // A prompt or a turn's end goes at once; a list change can wait for
        // the rest of its burst.
        if matches!(batch[0], Change::Threads) {
            tokio::time::sleep(SETTLE).await;
        }
        while let Ok(change) = queue.try_recv() {
            if !matches!(
                (&change, batch.last()),
                (Change::Threads, Some(Change::Threads))
            ) {
                batch.push(change);
            }
        }
        let state = state.clone();
        let _ = tokio::task::spawn_blocking(move || {
            for change in batch {
                state.remote.hub.apply(&state, change);
            }
        })
        .await;
    }
}

/// A project's board thread nobody has written in: the nav panel has it as
/// the project's Board row, not as a thread.
fn is_unused_board(thread: &ThreadSummary) -> bool {
    thread.role.as_deref() == Some("project") && thread.last_reply_at.is_none()
}

fn remote_project(project: Project) -> RemoteProject {
    RemoteProject {
        id: project.id,
        name: project.name,
        last_opened_at: project.last_opened_at,
    }
}

fn remote_thread(
    row: ThreadSummary,
    // The nav panel's, if it lists its project.
    project_name: Option<String>,
    is_running: bool,
    under: RunningUnder,
    live: &Live,
) -> RemoteThread {
    let project_name = project_name.or_else(|| {
        std::path::Path::new(&row.project_root)
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
    });
    let is_board = row.role.as_deref() == Some("project");
    // As the desktop's notifications name it.
    let title = if is_board {
        Some(format!(
            "{} board",
            project_name.as_deref().unwrap_or_default()
        ))
    } else {
        row.title
    };
    RemoteThread {
        title,
        project_id: row.project_id,
        project_name,
        is_board,
        task_number: row.task_number,
        state: if is_running {
            ThreadState::Running
        } else {
            match live.ended.get(&row.id) {
                Some(Outcome::Completed) => ThreadState::Finished,
                Some(Outcome::Failed) => ThreadState::Failed,
                Some(Outcome::RateLimited) => ThreadState::RateLimited,
                Some(Outcome::Unknown) | None => ThreadState::Idle,
            }
        },
        running_since: live
            .running_since
            .get(&row.id)
            .copied()
            .filter(|_| is_running),
        last_reply_at: row.last_reply_at,
        updated_at: row.updated_at,
        waiting_for: None,
        running_sub_agents: under.sub_agents,
        running_terminals: under.commands,
        id: row.id,
    }
}

/// The messages that bring a phone from `sent` to `now`, which `sent` becomes.
fn changes(sent: &mut HashMap<String, RemoteThread>, now: Vec<RemoteThread>) -> Vec<HostMessage> {
    let ids: HashSet<&str> = now.iter().map(|t| t.id.as_str()).collect();
    let mut messages: Vec<HostMessage> = sent
        .keys()
        .filter(|id| !ids.contains(id.as_str()))
        .map(|id| HostMessage::ThreadRemoved {
            thread_id: id.clone(),
        })
        .collect();
    messages.extend(
        now.iter()
            .filter(|t| sent.get(&t.id) != Some(t))
            .map(|t| HostMessage::Thread { thread: t.clone() }),
    );
    *sent = now.into_iter().map(|t| (t.id.clone(), t)).collect();
    messages
}

fn now() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::remote::SendToPhones;
    use crate::thread::list::sub_agents_changed;
    use serde_json::json;

    fn thread(id: &str, title: &str) -> RemoteThread {
        RemoteThread {
            id: id.into(),
            title: Some(title.into()),
            project_id: None,
            project_name: None,
            is_board: false,
            task_number: None,
            state: ThreadState::Idle,
            running_since: None,
            last_reply_at: None,
            updated_at: 0,
            waiting_for: None,
            running_sub_agents: 0,
            running_terminals: 0,
        }
    }

    #[test]
    fn only_what_changed_is_told() {
        let mut sent = HashMap::new();
        let first = changes(&mut sent, vec![thread("a", "A"), thread("b", "B")]);
        assert_eq!(first.len(), 2);
        let next = changes(&mut sent, vec![thread("a", "A"), thread("c", "C")]);
        assert_eq!(
            next,
            vec![
                HostMessage::ThreadRemoved {
                    thread_id: "b".into()
                },
                HostMessage::Thread {
                    thread: thread("c", "C")
                },
            ]
        );
        assert!(changes(&mut sent, vec![thread("a", "A"), thread("c", "C")]).is_empty());
    }

    fn drain(phone: &mut broadcast::Receiver<Event>) -> Vec<HostMessage> {
        std::iter::from_fn(|| phone.try_recv().ok())
            .map(|event| match event {
                Event::Message(message) => message,
                Event::Access(id) => panic!("{id}"),
            })
            .collect()
    }

    #[test]
    fn what_happens_reaches_the_hub() {
        let t = crate::app_context::tests::test_context();
        sub_agents_changed(&t.ctx.state, "t1");
        let request = json!({
            "id": "r1", "threadId": "t1", "ownerThreadId": null, "kind": "shell",
            "title": "Run shell command", "detail": "ls",
        });
        let prompt = json!({ "kind": "permission", "request": request });
        on_prompt_asked(&t.ctx.state, &serde_json::from_value(prompt).unwrap());
        on_prompt_resolved(&t.ctx.state, "r1");

        let mut queue = t.ctx.state.remote.hub.queue.lock().unwrap().take().unwrap();
        assert!(matches!(queue.try_recv(), Ok(Change::Threads)));
        let Ok(Change::Asked(asked)) = queue.try_recv() else {
            panic!("the prompt isn't there");
        };
        // As protocol 1 has it.
        assert_eq!(asked.kind, PromptKind::Permission);
        assert_eq!(asked.request, request);
        assert!(matches!(queue.try_recv(), Ok(Change::Resolved(id)) if id == "r1"));
        assert!(queue.try_recv().is_err());
    }

    /// A turn as the phone hears it: running, asking, answered, failed.
    #[test]
    fn a_phone_follows_a_turn() {
        let state = crate::thread::tests::test_state();
        let hub = &state.remote.hub;
        let message = crate::thread::ChatMessage {
            role: "user".into(),
            content: "Fix the build".into(),
            tool_calls: None,
            attachments: vec![],
        };
        db::save_message(&state.db, "t1", "/code/studio", &message);
        let mut phone = hub.subscribe();

        state.generating.lock().unwrap().insert("t1".into());
        hub.apply(
            &state,
            Change::Generating {
                thread_id: "t1".into(),
                active: true,
            },
        );
        let heard = drain(&mut phone);
        let [HostMessage::Projects { projects }, HostMessage::Thread { thread }] = &heard[..]
        else {
            panic!("{heard:?}");
        };
        assert_eq!(projects.len(), 1);
        assert_eq!(projects[0].name, "studio");
        assert_eq!(thread.project_id.as_ref(), Some(&projects[0].id));
        assert_eq!(thread.state, ThreadState::Running);
        assert!(thread.running_since.is_some());
        assert_eq!(thread.project_name.as_deref(), Some("studio"));

        // A sub-agent's request waits in its owner's thread.
        let prompt = RemotePrompt {
            kind: PromptKind::Permission,
            request: json!({ "id": "r1", "threadId": "sub", "ownerThreadId": "t1" }),
        };
        hub.apply(&state, Change::Asked(prompt.clone()));
        assert_eq!(
            drain(&mut phone),
            vec![HostMessage::Prompt {
                prompt: prompt.clone()
            }]
        );
        // One that connects now is told as well.
        let HostMessage::Snapshot {
            threads, prompts, ..
        } = hub.snapshot(&state)
        else {
            panic!("not a snapshot");
        };
        assert_eq!((threads.len(), prompts), (1, vec![prompt]));

        hub.apply(&state, Change::Resolved("r1".into()));
        assert!(hub.live.lock().unwrap().prompts.is_empty());
        assert_eq!(
            drain(&mut phone),
            vec![HostMessage::PromptResolved {
                request_id: "r1".into()
            }]
        );

        state.generating.lock().unwrap().remove("t1");
        hub.apply(
            &state,
            Change::Finished {
                thread_id: "t1".into(),
                outcome: TurnOutcome::Failed("Out of\n  tokens".into()),
                is_news: true,
            },
        );
        let heard = drain(&mut phone);
        assert!(matches!(
            &heard[..],
            [
                HostMessage::Thread { thread },
                HostMessage::TurnFinished { outcome: Outcome::Failed, error: Some(error), .. },
            ] if thread.state == ThreadState::Failed && error == "Out of tokens"
        ));

        // How it ended shows in the list also when it's no news.
        let mut end = |outcome| {
            hub.apply(
                &state,
                Change::Finished {
                    thread_id: "t1".into(),
                    outcome,
                    is_news: false,
                },
            );
            match &drain(&mut phone)[..] {
                [HostMessage::Thread { thread }] => thread.state,
                other => panic!("{other:?}"),
            }
        };
        assert_eq!(end(TurnOutcome::Completed), ThreadState::Finished);
        let limited = TurnOutcome::RateLimited { reset_at_ms: 0 };
        assert_eq!(end(limited), ThreadState::RateLimited);
        assert_eq!(end(TurnOutcome::Cancelled), ThreadState::Idle);

        // Done threads leave the list.
        db::set_thread_done(&state.db, "t1", true).unwrap();
        hub.apply(&state, Change::Threads);
        assert_eq!(
            drain(&mut phone),
            vec![HostMessage::ThreadRemoved {
                thread_id: "t1".into()
            }]
        );
    }

    /// The thread went back to how the phones last knew it while none was
    /// connected.
    #[test]
    fn a_phone_that_comes_back_hears_what_changes_from_its_snapshot_on() {
        let state = crate::thread::tests::test_state();
        let hub = &state.remote.hub;
        let message = crate::thread::ChatMessage {
            role: "user".into(),
            content: "Fix the build".into(),
            tool_calls: None,
            attachments: vec![],
        };
        db::save_message(&state.db, "t1", "/code/studio", &message);
        let first = hub.subscribe();
        hub.snapshot(&state);
        drop(first);
        state.generating.lock().unwrap().insert("t1".into());
        hub.apply(&state, Change::Threads);

        let mut phone = hub.subscribe();
        hub.snapshot(&state);
        drain(&mut phone);
        state.generating.lock().unwrap().remove("t1");
        hub.apply(&state, Change::Threads);
        let heard = drain(&mut phone);
        assert!(matches!(
            &heard[..],
            [HostMessage::Thread { thread }] if thread.state == ThreadState::Idle
        ));
    }

    /// Not one without threads, which the user may have removed.
    #[test]
    fn a_phone_hears_which_projects_there_are() {
        let state = crate::thread::tests::test_state();
        let hub = &state.remote.hub;
        let message = crate::thread::ChatMessage {
            role: "user".into(),
            content: "Fix the build".into(),
            tool_calls: None,
            attachments: vec![],
        };
        db::ensure_project(&state.db, "/code/removed");
        db::save_message(&state.db, "t1", "/code/studio", &message);
        db::save_message(&state.db, "t2", "/code/blog", &message);
        db::save_message(&state.db, "t3", "", &message);
        let mut phone = hub.subscribe();
        let HostMessage::Snapshot {
            projects, threads, ..
        } = hub.snapshot(&state)
        else {
            panic!("not a snapshot");
        };
        let mut names: Vec<&str> = projects.iter().map(|p| p.name.as_str()).collect();
        names.sort_unstable();
        assert_eq!(names, ["blog", "studio"]);
        let loose = threads.iter().find(|t| t.id == "t3").unwrap();
        assert_eq!(loose.project_id, None);
        assert_eq!(loose.project_name, None);
        drain(&mut phone);

        db::save_message(&state.db, "t4", "/code/shop", &message);
        hub.apply(&state, Change::Threads);
        let heard = drain(&mut phone);
        assert!(matches!(
            &heard[..],
            [HostMessage::Projects { projects }, HostMessage::Thread { thread }]
                if projects.len() == 3 && thread.id == "t4"
        ));
    }

    /// The one list there is (`projects::list`): those the user added, by
    /// their names and in their order, then any other with a thread.
    #[test]
    fn a_phone_lists_projects_as_the_nav_panel_does() {
        let state = crate::thread::tests::test_state();
        let hub = &state.remote.hub;
        let message = crate::thread::ChatMessage {
            role: "user".into(),
            content: "Fix the build".into(),
            tool_calls: None,
            attachments: vec![],
        };
        db::save_message(&state.db, "t1", "/code/studio", &message);
        db::save_message(&state.db, "t2", "/code/blog", &message);
        let mut phone = hub.subscribe();
        hub.snapshot(&state);
        drain(&mut phone);

        // Nothing is in the shop yet.
        db::add_projects(&state.db, &["/code/shop".into(), "/code/blog".into()]);
        let blog = db::ensure_project(&state.db, "/code/blog");
        db::rename_project(&state.db, &blog, "My blog").unwrap();
        on_projects_changed(&state);
        let mut queue = hub.queue.lock().unwrap().take().unwrap();
        hub.apply(&state, queue.try_recv().unwrap());
        let heard = drain(&mut phone);
        let [HostMessage::Projects { projects }, HostMessage::Thread { thread }] = &heard[..]
        else {
            panic!("{heard:?}");
        };
        let names: Vec<_> = projects.iter().map(|p| p.name.as_str()).collect();
        assert_eq!(names, ["shop", "My blog", "studio"]);
        assert_eq!(thread.id, "t2");
        assert_eq!(thread.project_name.as_deref(), Some("My blog"));
        assert_eq!(thread.project_id.as_ref(), Some(&blog));

        // Removed, with its thread.
        db::delete_thread(&state.db, "t2");
        db::unlist_project(&state.db, &blog);
        on_projects_changed(&state);
        hub.apply(&state, queue.try_recv().unwrap());
        let heard = drain(&mut phone);
        assert!(matches!(&heard[0], HostMessage::Projects { projects } if projects.len() == 2));
    }

    /// Also under a thread whose own turn is over.
    #[test]
    fn a_phone_hears_what_runs_under_a_thread() {
        let t = crate::app_context::tests::test_context();
        let state = &t.ctx.state;
        let hub = &state.remote.hub;
        let message = crate::thread::ChatMessage {
            role: "user".into(),
            content: "Fix the build".into(),
            tool_calls: None,
            attachments: vec![],
        };
        db::save_message(&state.db, "t1", "/code/studio", &message);
        let mut phone = hub.subscribe();
        hub.snapshot(state);
        drain(&mut phone);
        let mut queue = hub.queue.lock().unwrap().take().unwrap();
        let mut heard = |changed: fn(&AppState, &str)| {
            changed(state, "t1");
            hub.apply(state, queue.try_recv().expect("nothing to phones"));
            match &drain(&mut phone)[..] {
                [HostMessage::Thread { thread }] => {
                    assert_eq!(thread.state, ThreadState::Idle);
                    (thread.running_sub_agents, thread.running_terminals)
                }
                other => panic!("{other:?}"),
            }
        };

        db::record_sub_agent_started(&state.db, "sub", "t1", "Look around", "m", None);
        assert_eq!(heard(sub_agents_changed), (1, 0));
        let term = crate::bg_terminals::tests::term("ab12", "t1", 0, None);
        state.bg_terminals.add(term.clone());
        assert_eq!(heard(crate::bg_terminals::changed), (1, 1));
        db::record_sub_agent_finished(&state.db, "sub", "done");
        assert_eq!(heard(sub_agents_changed), (0, 1));
        term.run.lock().unwrap().finish(Some(0), 1);
        assert_eq!(heard(crate::bg_terminals::changed), (0, 0));
    }

    /// Each kind of turn end has its switch; how the thread is, isn't one.
    #[test]
    fn a_phone_hears_only_of_the_turn_ends_the_user_sends() {
        let state = crate::thread::tests::test_state();
        let hub = &state.remote.hub;
        let mut phone = hub.subscribe();
        let ends = || {
            [
                TurnOutcome::Completed,
                TurnOutcome::Failed("Broke".into()),
                TurnOutcome::RateLimited {
                    reset_at_ms: 90_000,
                },
            ]
        };
        let mut heard = || -> Vec<(Outcome, Option<i64>)> {
            for outcome in ends() {
                let thread_id = "t1".into();
                hub.apply(
                    &state,
                    Change::Finished {
                        thread_id,
                        outcome,
                        is_news: true,
                    },
                );
            }
            drain(&mut phone)
                .into_iter()
                .filter_map(|message| match message {
                    HostMessage::TurnFinished {
                        outcome, resets_at, ..
                    } => Some((outcome, resets_at)),
                    _ => None,
                })
                .collect()
        };
        let finished = (Outcome::Completed, None);
        let failed = (Outcome::Failed, None);
        let limited = (Outcome::RateLimited, Some(90));
        assert_eq!(heard(), [finished, failed, limited]);
        let send = |change: fn(&mut SendToPhones)| {
            let mut settings = state.remote.settings.lock().unwrap();
            settings.send = SendToPhones::default();
            change(&mut settings.send);
        };
        send(|s| s.finished = false);
        assert_eq!(heard(), [failed, limited]);
        send(|s| s.failed = false);
        assert_eq!(heard(), [finished, limited]);
        send(|s| s.usage_limit = false);
        assert_eq!(heard(), [finished, failed]);
    }

    #[test]
    fn a_finished_turn_is_told_with_what_the_agent_last_said_in_it() {
        let state = crate::thread::tests::test_state();
        let hub = &state.remote.hub;
        let save = |role: &str, content: &str| {
            let message = crate::thread::ChatMessage {
                role: role.into(),
                content: content.into(),
                tool_calls: None,
                attachments: vec![],
            };
            db::save_message(&state.db, "t1", "/code/studio", &message);
        };
        let mut phone = hub.subscribe();
        let mut told = |outcome: TurnOutcome| {
            hub.apply(
                &state,
                Change::Finished {
                    thread_id: "t1".into(),
                    outcome,
                    is_news: true,
                },
            );
            drain(&mut phone)
                .into_iter()
                .find_map(|message| match message {
                    HostMessage::TurnFinished { reply, .. } => Some(reply),
                    _ => None,
                })
        };
        save("user", "Fix the build");
        save("assistant", "Looking.");
        save("assistant", "**Fixed.** Push it?");
        // A call of a tool that said nothing with it.
        save("assistant", "\n\n");
        assert_eq!(
            told(TurnOutcome::Completed),
            Some(Some("Fixed. Push it?".into()))
        );
        assert_eq!(told(TurnOutcome::Failed("Broke".into())), Some(None));
        // Not what an earlier turn said.
        save("user", "Push it");
        assert_eq!(told(TurnOutcome::Completed), Some(None));
    }

    /// The phone still lists the thread as waiting, without what it asks.
    #[test]
    fn a_prompt_kept_from_phones_only_shows_that_its_thread_waits() {
        let state = crate::thread::tests::test_state();
        let hub = &state.remote.hub;
        let message = crate::thread::ChatMessage {
            role: "user".into(),
            content: "Fix the build".into(),
            tool_calls: None,
            attachments: vec![],
        };
        db::save_message(&state.db, "t1", "/code/studio", &message);
        let mut phone = hub.subscribe();
        hub.snapshot(&state);
        drain(&mut phone);
        state.remote.settings.lock().unwrap().send.prompts = false;

        let prompt = RemotePrompt {
            kind: PromptKind::Question,
            request: json!({ "id": "r1", "threadId": "t1", "message": "Which?" }),
        };
        let waiting = |messages: Vec<HostMessage>| match &messages[..] {
            [HostMessage::Thread { thread }] => thread.waiting_for,
            other => panic!("{other:?}"),
        };
        hub.apply(&state, Change::Asked(prompt.clone()));
        assert_eq!(waiting(drain(&mut phone)), Some(PromptKind::Question));
        let HostMessage::Snapshot {
            threads, prompts, ..
        } = hub.snapshot(&state)
        else {
            panic!("not a snapshot");
        };
        assert_eq!(threads[0].waiting_for, Some(PromptKind::Question));
        assert!(prompts.is_empty());

        // Switched on while it waits, the phone gets it after all.
        state.remote.settings.lock().unwrap().send.prompts = true;
        hub.apply(&state, Change::SendsPrompts);
        let heard = drain(&mut phone);
        let Some(HostMessage::Snapshot {
            threads, prompts, ..
        }) = heard.last()
        else {
            panic!("{heard:?}");
        };
        assert_eq!(threads[0].waiting_for, None);
        assert_eq!(prompts, &[prompt]);

        state.remote.settings.lock().unwrap().send.prompts = false;
        hub.apply(&state, Change::SendsPrompts);
        drain(&mut phone);
        hub.apply(&state, Change::Resolved("r1".into()));
        assert_eq!(waiting(drain(&mut phone)), None);
    }
}
