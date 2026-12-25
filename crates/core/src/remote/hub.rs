//! What the connected phones hear: the threads, the prompts that wait on the
//! user, and turns that ended.
//!
//! **This is the one place the server hooks into the rest of the app.**
//! `PhoneSink` hears the events the backend emits for the window, next to the
//! host's own sink. `on_turn_finished` is called by `notifications.rs`,
//! which decides which turn ends are worth telling the user, and
//! `on_message_saved` and `on_history_replaced` where a thread changes without
//! an event: the window knows of those from having asked for them. All only
//! put something in a queue, since an emitter may hold a lock. `run` works the
//! `Change`s off in order, off that thread. What the user switched off
//! (`SendToPhones`) is left out here, so no phone ever gets it.
//!
//! What happens in a thread (`transcript`) and around its message box
//! (`compose`), and to its review comments, goes past `run`, straight to the
//! connections, and only while a phone follows that topic (`follow`). That a project's board changed does so
//! from `run`: which project it is, is in the database.
//!
//! Prompts are followed even with no phone connected or the server off: a
//! phone that connects later has to be told what is already waiting, and
//! `AppState` keeps only where the answer goes.

use super::{compose, drafts, transcript};
use crate::app_context::AppContext;
use crate::attachments::Attachment;
use crate::db::{self, ProjectSummary, ThreadSummary};
use crate::event_sink::EventSink;
use crate::notifications::{one_line, TurnOutcome};
use crate::state::AppState;
use crate::thread::history::{running_under_threads, RunningUnder};
use ai_leash_protocol::board::BoardTopicEvent;
use ai_leash_protocol::compose::ComposeTopicEvent;
use ai_leash_protocol::drafts::DraftsTopicEvent;
use ai_leash_protocol::remote::{
    DoneThreads, HostMessage, Outcome, PromptKind, RemoteProject, RemotePrompt, RemoteThread,
    ThreadState,
};
use ai_leash_protocol::review::ReviewTopicEvent;
use ai_leash_protocol::rpc::{
    DoneBefore, ThreadTopicEvent, ThreadsDoneParams, ThreadsDoneResult, Topic,
};
use nucleo_matcher::pattern::{AtomKind, CaseMatching, Normalization, Pattern};
use serde::Deserialize;
use std::cmp::Reverse;
use std::collections::hash_map::DefaultHasher;
use std::collections::{HashMap, HashSet};
use std::hash::{Hash, Hasher};
use std::path::Path;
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
const ERROR_CHARS: usize = 160;

/// To every connection.
#[derive(Clone, Debug)]
pub enum Event {
    Message(HostMessage),
    /// This phone may not stay.
    Revoked(String),
    /// What this phone may do changed (`Remote::access`).
    Access(String),
}

enum Change {
    Threads,
    /// Of the project at this root. Threads show their tasks, so those too.
    Board(String),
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

/// Something that happened, on the topic it's told on.
pub type TopicEvent = (Topic, TopicPayload);

#[derive(Clone, Debug, PartialEq, serde::Serialize)]
#[serde(untagged)]
pub enum TopicPayload {
    Thread(ThreadTopicEvent),
    Compose(ComposeTopicEvent),
    Board(BoardTopicEvent),
    Review(ReviewTopicEvent),
    Drafts(DraftsTopicEvent),
}

pub struct Hub {
    events: broadcast::Sender<Event>,
    /// Apart from `events`, so a phone that can't keep up with a reply only
    /// starts over with the thread.
    topic_events: broadcast::Sender<TopicEvent>,
    /// How many follow each topic that's followed.
    followed: Mutex<HashMap<Topic, usize>>,
    changes: mpsc::UnboundedSender<Change>,
    /// Until `run` takes it.
    queue: Mutex<Option<mpsc::UnboundedReceiver<Change>>>,
    live: Mutex<Live>,
    /// What the window last said it lists. None until then.
    nav_projects: Mutex<Option<Vec<NavProject>>>,
    /// The list as the phones know it, for telling only what changed.
    sent: Mutex<Sent>,
}

#[derive(Default)]
struct Sent {
    projects: Vec<RemoteProject>,
    threads: HashMap<String, RemoteThread>,
    done: DoneThreads,
}

struct Listed {
    projects: Vec<RemoteProject>,
    threads: Vec<RemoteThread>,
    /// Every one that's done, the latest first. Those that are in `threads`
    /// too.
    done: Vec<RemoteThread>,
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
            topic_events: broadcast::channel(BACKLOG).0,
            followed: Mutex::default(),
            changes,
            queue: Mutex::new(Some(queue)),
            live: Mutex::default(),
            nav_projects: Mutex::default(),
            sent: Mutex::default(),
        }
    }
}

impl Hub {
    pub fn subscribe(&self) -> broadcast::Receiver<Event> {
        self.events.subscribe()
    }

    /// What happens on the topics some phone follows, not only this one.
    pub fn topic_events(&self) -> broadcast::Receiver<TopicEvent> {
        self.topic_events.subscribe()
    }

    /// `event` is only made if someone follows the topic.
    fn tell_on(&self, topic: Topic, event: impl FnOnce() -> Option<TopicPayload>) {
        if !self.followed.lock().unwrap().contains_key(&topic) {
            return;
        }
        if let Some(event) = event() {
            let _ = self.topic_events.send((topic, event));
        }
    }

    fn tell_of_thread(&self, id: &str, event: impl FnOnce() -> Option<ThreadTopicEvent>) {
        let topic = Topic::Thread(id.to_string());
        self.tell_on(topic, || event().map(TopicPayload::Thread));
    }

    /// Whatever `event` changes around the message boxes that are followed.
    fn tell_of_compose(&self, event: &str, payload: &str) {
        let Some(change) = compose::Change::of(event) else {
            return;
        };
        let followed: Vec<Topic> = {
            let followed = self.followed.lock().unwrap();
            let composing = |topic: &&Topic| matches!(topic, Topic::Compose(_));
            followed.keys().filter(composing).cloned().collect()
        };
        if followed.is_empty() {
            return;
        }
        let Some((id, event)) = change.read(payload) else {
            return;
        };
        for topic in followed {
            let is_about = match (&topic, &id) {
                (Topic::Compose(followed), Some(id)) => followed == id,
                _ => true,
            };
            if is_about {
                self.tell_on(topic, || Some(TopicPayload::Compose(event.clone())));
            }
        }
    }

    /// To those who follow the review comments that `event` says changed.
    fn tell_of_review(&self, event: &str, payload: &str) {
        if event != "review://changed" {
            return;
        }
        let payload: serde_json::Value = serde_json::from_str(payload).unwrap_or_default();
        if let Some(id) = payload["threadId"].as_str() {
            let changed = || Some(TopicPayload::Review(ReviewTopicEvent::CommentsChanged));
            self.tell_on(Topic::Review(id.to_string()), changed);
        }
    }

    /// To those who follow the draft that `event` says changed.
    fn tell_of_draft(&self, event: &str, payload: &str) {
        if event != "drafts://changed" {
            return;
        }
        if let Some((place, updated_at)) = drafts::changed(payload) {
            let changed = || {
                Some(TopicPayload::Drafts(DraftsTopicEvent::Changed {
                    updated_at,
                }))
            };
            self.tell_on(Topic::Drafts(place), changed);
        }
    }

    /// To those who follow the board of the project at `root`.
    fn tell_of_board(&self, state: &AppState, root: String) {
        let is_board = |topic: &Topic| matches!(topic, Topic::Board(_));
        if !self.followed.lock().unwrap().keys().any(is_board) {
            return;
        }
        let known = db::list_projects(&state.db).into_iter();
        let ids: Vec<_> = known
            .filter(|p| p.root_path == root)
            .map(|p| p.id)
            .collect();
        // Its folder was its id until something was saved for it.
        for id in ids.into_iter().chain([root]) {
            let changed = || Some(TopicPayload::Board(BoardTopicEvent::Changed));
            self.tell_on(Topic::Board(id), changed);
        }
    }

    /// No phone connected is fine.
    fn tell(&self, event: Event) {
        let _ = self.events.send(event);
    }

    pub fn revoke(&self, phone_id: &str) {
        self.tell(Event::Revoked(phone_id.to_string()));
    }

    pub fn on_access_changed(&self, phone_id: &str) {
        self.tell(Event::Access(phone_id.to_string()));
    }

    /// Everything a phone shows. Subscribe first: a change made meanwhile
    /// then comes as a message too, and saying it twice is harmless.
    pub fn snapshot(&self, state: &AppState) -> HostMessage {
        let Listed {
            projects,
            threads,
            done,
        } = self.sync_threads(state, None);
        let prompts = if state.remote.sends().prompts {
            self.live.lock().unwrap().prompts.clone()
        } else {
            Vec::new()
        };
        HostMessage::Snapshot {
            projects,
            threads,
            prompts,
            done: Some(done_threads(&done)),
        }
    }

    /// The projects the nav panel lists, and the threads the phone does: the
    /// nav panel's that aren't done, plus any other that runs, waits on the user
    /// or is `also` (a side thread, a done one). Apart from those, what the nav
    /// panel has under Done.
    fn list(&self, state: &AppState, also: Option<&str>) -> Listed {
        let generating = state.generating.lock().unwrap().clone();
        let mut wanted = generating.clone();
        {
            let live = self.live.lock().unwrap();
            wanted.extend(live.prompts.iter().map(|p| p.thread_id().to_string()));
        }
        wanted.extend(also.map(str::to_string));

        let all = db::list_all_threads(&state.db);
        let known = db::list_projects(&state.db);
        let listed = self.listed_projects(&known, || all.clone());
        let mut projects = remote_projects(&listed, &known);
        for (project, NavProject { path, .. }) in projects.iter_mut().zip(&listed) {
            project.thread_count = all.iter().filter(|t| t.project_root == *path).count();
        }
        let mut done: Vec<_> = all.iter().filter(|t| t.done).cloned().collect();
        done.sort_by(|a, b| place(a.updated_at, &a.id).cmp(&place(b.updated_at, &b.id)));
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
        let under = running_under_threads(state);
        let live = self.live.lock().unwrap();
        // Many work in the same folder.
        let mut branches: HashMap<String, Option<String>> = HashMap::new();
        let mut remote = |row: ThreadSummary| {
            let is_wanted = !row.done && !row.project_root.is_empty();
            let branch = is_wanted.then(|| {
                let folder = row.worktree_path.as_ref().unwrap_or(&row.project_root);
                let read = || super::git::checked_out(Path::new(folder));
                branches.entry(folder.clone()).or_insert_with(read).clone()
            });
            let is_running = generating.contains(&row.id);
            let under = under.get(&row.id).cloned().unwrap_or_default();
            let mut listed = listed.iter();
            let name = listed.find(|p| p.path == row.project_root);
            let name = name.map(|p| p.name.clone());
            let mut thread = remote_thread(row, name, is_running, under, &live);
            thread.branch = branch.flatten();
            if !sends_prompts {
                thread.waiting_for = live.waiting_for(&thread.id);
            }
            thread
        };
        Listed {
            projects,
            threads: rows.into_iter().map(&mut remote).collect(),
            done: done.into_iter().map(remote).collect(),
        }
    }

    /// A page of the threads under Done.
    pub fn done_page(&self, state: &AppState, params: ThreadsDoneParams) -> ThreadsDoneResult {
        done_page(self.list(state, None).done, params)
    }

    /// What the nav panel lists, or most likely does. `all`: every thread.
    fn listed_projects(
        &self,
        known: &[ProjectSummary],
        all: impl FnOnce() -> Vec<ThreadSummary>,
    ) -> Vec<NavProject> {
        let listed = self.nav_projects.lock().unwrap().clone();
        listed.unwrap_or_else(|| {
            let all = all();
            let used = all.iter().filter_map(|t| t.project_id.as_deref()).collect();
            likely_nav_projects(known, &used)
        })
    }

    /// The projects the nav panel lists, each with its folder, and without how many
    /// threads it has.
    pub fn projects(&self, state: &AppState) -> Vec<(RemoteProject, String)> {
        let known = db::list_projects(&state.db);
        let listed = self.listed_projects(&known, || db::list_all_threads(&state.db));
        let projects = remote_projects(&listed, &known).into_iter();
        projects.zip(listed.into_iter().map(|p| p.path)).collect()
    }

    /// A thread as the phones' list has it, if it does or it's done. A
    /// project's own is there too before anything is written in it.
    pub fn thread(&self, state: &AppState, id: &str) -> Option<RemoteThread> {
        let is_own = |t: &ThreadSummary| t.role.as_deref() == Some("project");
        let also = db::get_thread(&state.db, id).filter(is_own).map(|t| t.id);
        let Listed { threads, done, .. } = self.list(state, also.as_deref());
        threads.into_iter().chain(done).find(|t| t.id == id)
    }

    /// When the turn that runs in any thread began, in epoch seconds.
    pub fn running_since(&self, id: &str) -> Option<i64> {
        self.live.lock().unwrap().running_since.get(id).copied()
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
    fn sync_threads(&self, state: &AppState, also: Option<&str>) -> Listed {
        // Held while reading, so an older read can't follow a newer one.
        let mut sent = self.sent.lock().unwrap();
        let listed = self.list(state, also);
        if sent.projects != listed.projects {
            sent.projects = listed.projects.clone();
            self.tell(Event::Message(HostMessage::Projects {
                projects: listed.projects.clone(),
            }));
        }
        for message in changes(&mut sent.threads, listed.threads.clone()) {
            self.tell(Event::Message(message));
        }
        let done = done_threads(&listed.done);
        if sent.done != done {
            sent.done = done.clone();
            self.tell(Event::Message(HostMessage::DoneThreads { done }));
        }
        listed
    }

    /// Works one change off: what the phones must know first (the thread a
    /// prompt is in) goes first.
    fn apply(&self, state: &AppState, change: Change) {
        match change {
            Change::Threads => self.send_threads(state, None),
            Change::Board(root) => {
                self.tell_of_board(state, root);
                self.send_threads(state, None);
            }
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
                    self.tell(Event::Message(HostMessage::TurnFinished {
                        thread_id,
                        outcome,
                        error,
                        resets_at,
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

/// A topic's events are told for as long as someone holds one of these.
pub struct Following {
    state: AppState,
    topic: Topic,
}

pub fn follow(state: &AppState, topic: &Topic) -> Following {
    let mut followed = state.remote.hub.followed.lock().unwrap();
    *followed.entry(topic.clone()).or_default() += 1;
    Following {
        state: state.clone(),
        topic: topic.clone(),
    }
}

impl Drop for Following {
    fn drop(&mut self) {
        let mut followed = self.state.remote.hub.followed.lock().unwrap();
        if let Some(count) = followed.get_mut(&self.topic) {
            *count -= 1;
            if *count == 0 {
                followed.remove(&self.topic);
            }
        }
    }
}

/// A user's message was saved in a thread. Not every one has an event: the
/// window shows what's typed in it by itself.
pub fn on_message_saved(
    state: &AppState,
    thread_id: &str,
    content: &str,
    attachments: &[Attachment],
) {
    let event = || Some(transcript::user_event(content, attachments));
    state.remote.hub.tell_of_thread(thread_id, event);
}

/// What was in a thread is gone, or something else now (`/clear`,
/// `/compact`).
pub fn on_history_replaced(state: &AppState, thread_id: &str) {
    let event = || Some(ThreadTopicEvent::HistoryChanged);
    state.remote.hub.tell_of_thread(thread_id, event);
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

/// The user opened a project: the most recent ones are listed first.
pub fn on_project_opened(state: &AppState) {
    let _ = state.remote.hub.changes.send(Change::Threads);
}

/// Hears the backend's events for the phones. The host's `AppContext` sends
/// to this as well as to its own sink (`event_sink::FanOut`).
pub struct PhoneSink(pub AppState);

impl EventSink for PhoneSink {
    fn emit_json(&self, event: &str, payload: String) -> Result<(), String> {
        self.0.remote.hub.tell_of_compose(event, &payload);
        self.0.remote.hub.tell_of_review(event, &payload);
        self.0.remote.hub.tell_of_draft(event, &payload);
        if let Some(change) = change(event, &payload) {
            let _ = self.0.remote.hub.changes.send(change);
        } else if let Some((id, kind)) = thread_event(event) {
            let hub = &self.0.remote.hub;
            hub.tell_of_thread(id, || transcript::event(kind, &payload));
        }
        Ok(())
    }
}

/// The thread and the kind of a `thread://{id}/{kind}`. An id can have slashes:
/// the oldest threads' are a path.
fn thread_event(event: &str) -> Option<(&str, &str)> {
    event.strip_prefix("thread://")?.rsplit_once('/')
}

/// What `event` changes for the phones. Most events are nothing to them, and
/// those aren't parsed.
fn change(event: &str, payload: &str) -> Option<Change> {
    let payload = || serde_json::from_str::<serde_json::Value>(payload).ok();
    let asked = |kind| {
        Some(Change::Asked(RemotePrompt {
            kind,
            request: payload()?,
        }))
    };
    match event {
        // What may change a thread in the phone's list, or a project.
        "thread://changed"
        | "sub_agent://lifecycle"
        | "bg-terminal://changed"
        | "git://branch_changed"
        | "projects://changed" => Some(Change::Threads),
        "board://changed" => Some(Change::Board(
            payload()?["projectRoot"].as_str()?.to_string(),
        )),
        "thread://generating" => {
            let payload = payload()?;
            Some(Change::Generating {
                thread_id: payload["threadId"].as_str()?.to_string(),
                active: payload["active"].as_bool()?,
            })
        }
        "permission://request" => asked(PromptKind::Permission),
        "elicitation://request" => asked(PromptKind::Question),
        "permission://resolved" | "elicitation://resolved" => {
            Some(Change::Resolved(payload()?["id"].as_str()?.to_string()))
        }
        _ => None,
    }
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
        if matches!(batch[0], Change::Threads | Change::Board(_)) {
            tokio::time::sleep(SETTLE).await;
        }
        while let Ok(change) = queue.try_recv() {
            let is_said = match (&change, batch.last()) {
                (Change::Threads, Some(Change::Threads)) => true,
                (Change::Board(root), Some(Change::Board(last))) => root == last,
                _ => false,
            };
            if !is_said {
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

fn done_threads(done: &[RemoteThread]) -> DoneThreads {
    if done.is_empty() {
        return DoneThreads::default();
    }
    let mut version = DefaultHasher::new();
    serde_json::to_string(done)
        .unwrap_or_default()
        .hash(&mut version);
    DoneThreads {
        count: done.len(),
        task_count: done.iter().filter(|t| t.task_number.is_some()).count(),
        version: format!("{:016x}", version.finish()),
    }
}

/// What the done threads are ordered by: the latest first, and always the same
/// for those of one second.
fn place(updated_at: i64, id: &str) -> (Reverse<i64>, &str) {
    (Reverse(updated_at), id)
}

/// `done`: all of them, in order.
fn done_page(done: Vec<RemoteThread>, params: ThreadsDoneParams) -> ThreadsDoneResult {
    let ThreadsDoneParams {
        before,
        limit,
        query,
        without_tasks,
    } = params;
    let mut search = query.as_deref().map(Search::new);
    let mut rest = done
        .into_iter()
        .filter(|t| !without_tasks || t.task_number.is_none())
        .filter(|t| {
            before
                .as_ref()
                .is_none_or(|b| place(t.updated_at, &t.id) > place(b.updated_at, &b.id))
        })
        .filter(|t| search.as_mut().is_none_or(|s| s.finds(t)))
        .peekable();
    let limit = limit.unwrap_or(transcript::PAGE).max(1);
    let mut threads: Vec<RemoteThread> = Vec::new();
    let mut size = 0;
    while threads.len() < limit {
        let Some(next) = rest.peek() else { break };
        size += serde_json::to_string(next).map_or(0, |text| text.len());
        if size > transcript::MAX_BYTES && !threads.is_empty() {
            break;
        }
        threads.extend(rest.next());
    }
    let last = threads.last().filter(|_| rest.peek().is_some());
    ThreadsDoneResult {
        before: last.map(|t| DoneBefore {
            updated_at: t.updated_at,
            id: t.id.clone(),
        }),
        threads,
    }
}

/// Finds whatever the phone's own search could (`fuzzyMatch.ts`), which ranks
/// it: both are fzf's matching, a word at a time, for which `-` and the like
/// only separate words.
struct Search {
    matcher: nucleo_matcher::Matcher,
    pattern: Pattern,
    buf: Vec<char>,
}

impl Search {
    fn new(query: &str) -> Self {
        let words = query.replace(['-', '_', '/', '.', '#'], " ");
        Self {
            matcher: nucleo_matcher::Matcher::new(nucleo_matcher::Config::DEFAULT),
            pattern: Pattern::new(
                &words,
                CaseMatching::Ignore,
                Normalization::Smart,
                AtomKind::Fuzzy,
            ),
            buf: Vec::new(),
        }
    }

    fn finds(&mut self, thread: &RemoteThread) -> bool {
        let title = thread.title.as_deref().unwrap_or_default();
        // As the phone's rows name one without a project.
        let project = thread.project_name.as_deref().unwrap_or("No project");
        let task = thread.task_number.map(|n| format!("Task {n}"));
        let text = format!("{title} {project} {}", task.unwrap_or_default());
        let hay = nucleo_matcher::Utf32Str::new(&text, &mut self.buf);
        self.pattern.score(hay, &mut self.matcher).is_some()
    }
}

/// A project's board thread nobody has written in: the nav panel has it as
/// the project's Board row, not as a thread.
fn is_unused_board(thread: &ThreadSummary) -> bool {
    thread.role.as_deref() == Some("project") && thread.last_reply_at.is_none()
}

/// A project as the window's nav panel lists it. Only the window knows which
/// it lists, in what order and by what name (`navLists` in `@ai-leash/core`).
#[derive(Clone, Debug, PartialEq, Deserialize)]
pub struct NavProject {
    /// Its root.
    pub path: String,
    pub name: String,
}

/// The nav panel's projects, in its order.
pub fn set_nav_projects(state: &AppState, projects: Vec<NavProject>) {
    let hub = &state.remote.hub;
    *hub.nav_projects.lock().unwrap() = Some(projects);
    let _ = hub.changes.send(Change::Threads);
}

/// The project at `root` was removed. The window says so too, a moment later.
pub fn forget_nav_project(state: &AppState, root: &str) {
    let hub = &state.remote.hub;
    if let Some(projects) = &mut *hub.nav_projects.lock().unwrap() {
        projects.retain(|p| p.path != root);
    }
    let _ = hub.changes.send(Change::Threads);
}

/// What the nav panel most likely lists, until the window has said: the
/// projects the user added, then others with threads (`used`), each in the
/// order they came.
fn likely_nav_projects(known: &[ProjectSummary], used: &HashSet<&str>) -> Vec<NavProject> {
    let mut known: Vec<_> = known
        .iter()
        .filter(|p| p.list_position.is_some() || used.contains(p.id.as_str()))
        .collect();
    let place = |p: &ProjectSummary| (p.list_position.is_none(), p.list_position, p.created_at);
    known.sort_by(|a, b| (place(a), &a.id).cmp(&(place(b), &b.id)));
    known
        .into_iter()
        .map(|p| NavProject {
            path: p.root_path.clone(),
            name: p.name.clone(),
        })
        .collect()
}

fn remote_projects(listed: &[NavProject], known: &[ProjectSummary]) -> Vec<RemoteProject> {
    let known: HashMap<&str, &ProjectSummary> =
        known.iter().map(|p| (p.root_path.as_str(), p)).collect();
    listed
        .iter()
        .map(|NavProject { path, name }| {
            let row = known.get(path.as_str());
            RemoteProject {
                // One the database doesn't know has no threads to tie to it.
                id: row.map_or(path, |p| &p.id).clone(),
                name: name.clone(),
                last_opened_at: row.map_or(0, |p| p.last_opened_at.unwrap_or(p.updated_at)),
                icon_path: row.and_then(|p| p.icon_path.clone()),
                thread_count: 0,
            }
        })
        .collect()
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
        branch: None,
        is_board,
        is_done: row.done,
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
    use serde_json::json;

    fn thread(id: &str, title: &str) -> RemoteThread {
        RemoteThread {
            id: id.into(),
            title: Some(title.into()),
            project_id: None,
            project_name: None,
            branch: None,
            is_board: false,
            is_done: false,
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
                Event::Revoked(id) | Event::Access(id) => panic!("{id}"),
            })
            .collect()
    }

    /// Only what matters to a phone is queued, and what doesn't parse isn't.
    #[test]
    fn the_backends_events_reach_the_hub() {
        let t = crate::app_context::tests::test_context();
        let _ = t.ctx.emit("thread://t1/chunk", json!({ "text": "Hi" }));
        let _ = t
            .ctx
            .emit("thread://generating", json!({ "threadId": "t1" }));
        let _ = t.ctx.emit("thread://changed", json!({ "threadId": "t1" }));
        let _ = t.ctx.emit(
            "permission://request",
            json!({ "id": "r1", "threadId": "t1" }),
        );
        let _ = t.ctx.emit("permission://resolved", json!({ "id": "r1" }));

        let mut queue = t.ctx.state.remote.hub.queue.lock().unwrap().take().unwrap();
        assert!(matches!(queue.try_recv(), Ok(Change::Threads)));
        assert!(matches!(queue.try_recv(), Ok(Change::Asked(p)) if p.id() == "r1"));
        assert!(matches!(queue.try_recv(), Ok(Change::Resolved(id)) if id == "r1"));
        assert!(queue.try_recv().is_err());
        // The window still hears them all.
        assert_eq!(t.events.take().len(), 5);
    }

    /// What happens in a thread is told only while someone follows it.
    #[test]
    fn a_threads_events_reach_those_who_follow_it() {
        let t = crate::app_context::tests::test_context();
        let state = &t.ctx.state;
        let mut phone = state.remote.hub.topic_events();
        let topic = |id: &str| Topic::Thread(id.into());
        let say = |id: &str, text: &str| {
            t.ctx.emit(&format!("thread://{id}/chunk"), text).unwrap();
        };
        let text = |text: &str| TopicPayload::Thread(ThreadTopicEvent::Text { text: text.into() });
        say("t1", "Nobody hears");
        let one = follow(state, &topic("t1"));
        let other = follow(state, &topic("t1"));
        let old = follow(state, &topic("/code/studio"));
        // The box of the same thread is a topic of its own.
        let _box = follow(state, &Topic::Compose("t1".into()));
        say("t1", "Hi");
        say("t2", "Not followed");
        say("/code/studio", "Old");
        drop(one);
        on_message_saved(state, "t1", "Go on", &[]);
        on_history_replaced(state, "t1");
        drop((other, old, _box));
        say("t1", "Nobody hears");
        let heard: Vec<_> = std::iter::from_fn(|| phone.try_recv().ok()).collect();
        let [first, second, (_, TopicPayload::Thread(ThreadTopicEvent::User(message))), last] =
            &heard[..]
        else {
            panic!("{heard:?}");
        };
        assert_eq!(first, &(topic("t1"), text("Hi")));
        assert_eq!(second, &(topic("/code/studio"), text("Old")));
        assert_eq!(message.text, "Go on");
        let replaced = ThreadTopicEvent::HistoryChanged;
        assert_eq!(last.1, TopicPayload::Thread(replaced));
        assert!(state.remote.hub.followed.lock().unwrap().is_empty());
    }

    /// What changes around a message box, likewise.
    #[test]
    fn a_message_boxs_changes_reach_those_who_follow_it() {
        let t = crate::app_context::tests::test_context();
        let state = &t.ctx.state;
        let mut phone = state.remote.hub.topic_events();
        let emit = |event: &str, payload: serde_json::Value| t.ctx.emit(event, payload).unwrap();
        let (one, other) = (Topic::Compose("t1".into()), Topic::Compose("t2".into()));
        let _following = (follow(state, &one), follow(state, &other));
        let message =
            json!({ "id": 7, "threadId": "t1", "text": "Go on", "attachments": [], "error": null });
        emit(
            "thread://queue",
            json!({ "threadId": "t1", "messages": [message] }),
        );
        emit(
            "thread://queue",
            json!({ "threadId": "t3", "messages": [] }),
        );
        for reason in ["message", "backend"] {
            emit(
                "thread://changed",
                json!({ "threadId": "t2", "reason": reason }),
            );
        }
        emit(
            "acp://session-options",
            json!({ "threadId": "t1", "ready": true }),
        );
        let queued: Vec<_> = std::iter::from_fn(|| phone.try_recv().ok()).collect();
        let changed = || TopicPayload::Compose(ComposeTopicEvent::OptionsChanged);
        let [(first, TopicPayload::Compose(ComposeTopicEvent::Queue { messages })), rest @ ..] =
            &queued[..]
        else {
            panic!("{queued:?}");
        };
        assert_eq!((first, messages[0].id), (&one, 7));
        assert_eq!(rest, [(other, changed()), (one, changed())]);
        // Every thread's agents can be others now.
        emit("backends://changed", json!({ "backends": [] }));
        let heard: Vec<_> = std::iter::from_fn(|| phone.try_recv().ok()).collect();
        assert_eq!(heard.len(), 2);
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

        // Done, it leaves the list and counts under Done.
        let count = |message: &HostMessage| match message {
            HostMessage::DoneThreads { done } => done.count,
            other => panic!("{other:?}"),
        };
        let gone = HostMessage::ThreadRemoved {
            thread_id: "t1".into(),
        };
        db::set_thread_done(&state.db, "t1", true).unwrap();
        hub.apply(&state, Change::Threads);
        let heard = drain(&mut phone);
        assert_eq!((&heard[0], count(&heard[1])), (&gone, 1));
        // It's back for as long as it runs, and still counts.
        state.generating.lock().unwrap().insert("t1".into());
        hub.apply(&state, Change::Threads);
        let heard = drain(&mut phone);
        assert!(matches!(&heard[0], HostMessage::Thread { thread } if thread.is_done));
        assert_eq!(count(&heard[1]), 1);
        state.generating.lock().unwrap().clear();
        hub.apply(&state, Change::Threads);
        assert_eq!(drain(&mut phone)[0], gone);
    }

    fn done(id: &str, title: &str, updated_at: i64) -> RemoteThread {
        RemoteThread {
            is_done: true,
            updated_at,
            ..thread(id, title)
        }
    }

    #[test]
    fn done_threads_come_a_page_at_a_time() {
        let mut all = vec![
            done("d", "Newest", 30),
            done("a", "Same second", 20),
            done("b", "Same second", 20),
            done("c", "Oldest", 10),
        ];
        all[1].task_number = Some(7);
        let ids = |page: &ThreadsDoneResult| -> Vec<String> {
            page.threads.iter().map(|t| t.id.clone()).collect()
        };
        let first = ThreadsDoneParams {
            limit: Some(2),
            ..Default::default()
        };
        let page = done_page(all.clone(), first.clone());
        assert_eq!(ids(&page), ["d", "a"]);
        // The one the next page begins after is gone meanwhile.
        let rest: Vec<_> = all.iter().filter(|t| t.id != "a").cloned().collect();
        let next = done_page(
            rest,
            ThreadsDoneParams {
                before: page.before,
                ..first.clone()
            },
        );
        assert_eq!(
            (ids(&next), next.before),
            (vec!["b".into(), "c".into()], None)
        );
        let page = done_page(
            all.clone(),
            ThreadsDoneParams {
                without_tasks: true,
                ..first
            },
        );
        assert_eq!(ids(&page), ["d", "b"]);
        assert_eq!(ids(&done_page(all, ThreadsDoneParams::default())).len(), 4);
    }

    #[test]
    fn a_page_of_done_threads_fits_in_a_message() {
        let title = "x".repeat(transcript::MAX_BYTES / 3);
        let all: Vec<_> = (0..5).map(|i| done(&format!("t{i}"), &title, -i)).collect();
        let mut before = None;
        let mut sizes = Vec::new();
        loop {
            let page = done_page(
                all.clone(),
                ThreadsDoneParams {
                    before,
                    ..Default::default()
                },
            );
            sizes.push(page.threads.len());
            before = page.before;
            if before.is_none() {
                break;
            }
        }
        assert_eq!(sizes, [2, 2, 1]);
        // One that's too long by itself is no reason to stop.
        let long = "x".repeat(transcript::MAX_BYTES);
        let page = done_page(vec![done("a", &long, 1)], ThreadsDoneParams::default());
        assert_eq!(page.threads.len(), 1);
    }

    #[test]
    fn done_threads_are_found_by_title_project_and_task() {
        let mut all = vec![
            done("a", "Add a dark theme", 3),
            done("b", "Café menu", 2),
            done("c", "Rename the cart", 1),
        ];
        all[0].project_name = Some("ai-leash".into());
        all[1].task_number = Some(12);
        let found = |query: &str| -> String {
            let query = Some(query.to_string());
            let params = ThreadsDoneParams {
                query,
                ..Default::default()
            };
            let page = done_page(all.clone(), params);
            page.threads.iter().map(|t| t.id.as_str()).collect()
        };
        for (query, ids) in [
            ("DARK", "a"),
            ("theme ai_leash", "a"),
            ("drk thm", "a"),
            ("cafe", "b"),
            ("task #12", "b"),
            ("no project", "bc"),
            ("zzz", ""),
            ("dark cart", ""),
            (" ", "abc"),
        ] {
            assert_eq!(found(query), ids, "{query}");
        }
    }

    /// Renaming one changes no count.
    #[test]
    fn what_a_phone_has_of_done_threads_goes_out_of_date() {
        let version = |all: &[RemoteThread]| done_threads(all).version;
        let one = done("a", "Add a dark theme", 3);
        let same = version(std::slice::from_ref(&one));
        assert_eq!(same, version(&[one]));
        assert_ne!(same, version(&[done("a", "Dark theme", 3)]));
        assert_ne!(same, version(&[]));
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
        assert!(projects.iter().all(|p| p.thread_count == 1));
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

    #[test]
    fn projects_are_in_the_order_they_were_added_until_the_window_says() {
        let project = |id: &str, created_at, list_position| ProjectSummary {
            id: id.into(),
            root_path: format!("/code/{id}"),
            name: id.into(),
            created_at,
            updated_at: 7,
            last_opened_at: None,
            icon_path: None,
            list_position,
        };
        let known = [
            project("b", 2, None),
            project("a", 1, None),
            project("unused", 0, None),
            project("second", 0, Some(5)),
            project("first", 3, Some(2)),
        ];
        let listed = likely_nav_projects(&known, &HashSet::from(["a", "b"]));
        let names: Vec<_> = listed.iter().map(|p| p.name.as_str()).collect();
        assert_eq!(names, ["first", "second", "a", "b"]);
    }

    /// The nav panel's own list: its names, never a path, and its order,
    /// whatever the database has.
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
        let nav = |path: &str, name: &str| NavProject {
            path: path.into(),
            name: name.into(),
        };
        let mut phone = hub.subscribe();
        hub.snapshot(&state);
        drain(&mut phone);

        set_nav_projects(
            &state,
            vec![
                // Added, but nothing in it yet.
                nav("/code/shop", "shop"),
                nav("/code/blog", "My blog"),
                nav("/code/studio", "studio"),
            ],
        );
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
        assert_eq!(thread.project_id.as_ref(), Some(&projects[1].id));
        assert_eq!(projects[0].last_opened_at, 0);
        assert!(projects[1].last_opened_at > 0);

        // Its thread went with it.
        set_nav_projects(&state, vec![nav("/code/studio", "studio")]);
        hub.apply(&state, queue.try_recv().unwrap());
        let heard = drain(&mut phone);
        assert!(matches!(&heard[0], HostMessage::Projects { projects } if projects.len() == 1));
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
        let mut heard = |event: &str| {
            let ids = json!({ "threadId": "sub", "ownerId": "t1" });
            t.ctx.emit(event, ids).unwrap();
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
        assert_eq!(heard("sub_agent://lifecycle"), (1, 0));
        let term = crate::bg_terminals::tests::term("ab12", "t1", 0, None);
        state.bg_terminals.add(term.clone());
        assert_eq!(heard("bg-terminal://changed"), (1, 1));
        db::record_sub_agent_finished(&state.db, "sub", "done");
        assert_eq!(heard("sub_agent://lifecycle"), (0, 1));
        term.run.lock().unwrap().finish(Some(0), 1);
        assert_eq!(heard("bg-terminal://changed"), (0, 0));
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
