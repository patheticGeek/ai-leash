//! The list of threads: the topic `threads`, and the methods that look one or
//! more up. `actions.rs` has what's done to one.
//!
//! Anything that may show in a thread's row says so with `changed`, once it's
//! saved. What's told is the row as it's read then, so nobody has to know what
//! exactly was changed.

use super::{live, worktree};
use crate::app_context::AppContext;
use crate::db::{self, Db, SubAgentSummary, ThreadSummary};
use crate::git_heads;
use crate::host::{blocking, Answer, Caller, Follow, Handle, Join};
use crate::state::AppState;
use crate::tools::PermissionLevel;
use ai_leash_protocol::composer::*;
use ai_leash_protocol::envelope::HostError;
use ai_leash_protocol::host::Empty;
use ai_leash_protocol::registry::*;
use ai_leash_protocol::threads::*;
use ai_leash_protocol::transcript::{ThreadParams, TurnOutcome};
use std::collections::{HashMap, HashSet};
use std::path::Path;
use std::sync::Mutex;

/// Done threads on one page: as many as a thread's page has items.
const PAGE: usize = super::transcript::PAGE;

/// How many threads are done, as those who follow the topic know it.
#[derive(Default)]
pub struct Told(Mutex<Option<DoneCount>>);

/// A thread's row changed, or something else that shows there. For any
/// thread: a sub-agent shows in its owner's.
pub(crate) fn changed(ctx: &AppContext, thread_id: &str) {
    tell(&ctx.state, thread_id);
    // A thread can be its project's first.
    crate::projects::changed(ctx);
    crate::remote::on_threads_changed(&ctx.state);
}

/// `changed` for a turn that starts or is over.
pub(crate) fn turn_changed(ctx: &AppContext, thread_id: &str, is_running: bool) {
    tell(&ctx.state, thread_id);
    crate::projects::changed(ctx);
    crate::remote::on_turn_changed(&ctx.state, thread_id, is_running);
}

/// The part of `changed` that's the topic's, for what the projects don't show.
pub(crate) fn tell(state: &AppState, thread_id: &str) {
    if !state.topics.is_followed::<ThreadsTopic>("") {
        return;
    }
    // Held while reading, so an older row can't follow a newer one.
    let mut told = state.threads_told.0.lock().unwrap();
    let event = match db::get_listed_thread(&state.db, thread_id) {
        Some(row) => Some(ThreadsEvent::Changed {
            thread: Box::new(thread(state, row)),
        }),
        None => match db::thread_role(&state.db, thread_id) {
            Some(role) if role == "sub-agent" => {
                let owner = db::sub_agent_parent(&state.db, thread_id);
                let row = owner.and_then(|id| db::get_listed_thread(&state.db, &id));
                row.map(|row| ThreadsEvent::Changed {
                    thread: Box::new(thread(state, row)),
                })
            }
            // Another that no list has, such as a handoff's.
            Some(_) => None,
            None => Some(ThreadsEvent::Removed {
                thread_id: thread_id.to_string(),
            }),
        },
    };
    if let Some(event) = event {
        state.topics.tell::<ThreadsTopic>("", event);
    }
    count_done(state, &mut told);
}

/// Counts the done threads, and tells if that's news.
fn count_done(state: &AppState, told: &mut Option<DoneCount>) -> DoneCount {
    let done = db::count_done_threads(&state.db);
    let before = told.replace(done);
    if before.is_some_and(|before| before != done) {
        let event = ThreadsEvent::Done { done };
        state.topics.tell::<ThreadsTopic>("", event);
    }
    done
}

/// What a row says that isn't saved in it.
struct Around {
    running_under: HashMap<String, RunningUnder>,
    limited: HashSet<String>,
    waiting: HashMap<String, WaitingFor>,
}

impl Around {
    fn load(state: &AppState) -> Self {
        Self {
            running_under: running_under_threads(state),
            limited: HashSet::from_iter(db::limited_threads(&state.db)),
            waiting: HashMap::from_iter(state.prompts.waiting()),
        }
    }
}

pub(super) fn thread(state: &AppState, row: ThreadSummary) -> Thread {
    thread_of(state, row, &Around::load(state))
}

/// A thread as it's now.
pub(crate) fn get(state: &AppState, id: &str) -> Answer<Thread> {
    let row = db::get_thread(&state.db, id).ok_or_else(super::actions::gone)?;
    Ok(thread(state, row))
}

pub(super) fn threads(state: &AppState, rows: Vec<ThreadSummary>) -> Vec<Thread> {
    let around = Around::load(state);
    let rows = rows.into_iter();
    rows.map(|row| thread_of(state, row, &around)).collect()
}

fn thread_of(state: &AppState, row: ThreadSummary, around: &Around) -> Thread {
    let under = around.running_under.get(&row.id);
    let (running_since, last_outcome) = live::activity(state, &row.id);
    let is_limited = around.limited.contains(&row.id);
    let status = status(running_since, last_outcome, is_limited);
    let pick = pick(&row);
    // It runs in the main checkout once that's gone (`ThreadRoot::for_row`).
    let worktree = row.worktree_path.filter(|path| Path::new(path).is_dir());
    Thread {
        is_board: row.role.as_deref() == Some("project"),
        main_thread_id: row.owner_thread_id.filter(|_| {
            // Only a side thread has a main one.
            row.role.as_deref() == Some("side")
        }),
        title: row.title,
        project_id: row.project_id,
        is_done: row.done,
        branch: worktree
            .as_ref()
            .and_then(|path| git_heads::branch(state, Path::new(path))),
        worktree_path: worktree,
        task_id: row.task_id,
        task_number: row.task_number,
        linked_tasks: row.linked_tasks,
        needs_cleanup: row.needs_cleanup,
        pick: Some(pick).filter(|pick| *pick != ThreadPick::default()),
        state: status,
        waiting_for: around.waiting.get(&row.id).copied(),
        running_since,
        last_reply_at: row.last_reply_at,
        updated_at: row.updated_at,
        running_sub_agents: under.map_or(0, |under| under.sub_agents),
        running_terminals: under.map_or(0, |under| under.commands),
        id: row.id,
    }
}

fn status(
    running_since: Option<i64>,
    last_outcome: Option<TurnOutcome>,
    is_limited: bool,
) -> ThreadStatus {
    match last_outcome {
        _ if running_since.is_some() => ThreadStatus::Running,
        _ if is_limited => ThreadStatus::RateLimited,
        Some(TurnOutcome::Done) => ThreadStatus::Finished,
        Some(TurnOutcome::Failed) => ThreadStatus::Failed,
        _ => ThreadStatus::Idle,
    }
}

/// `filter`, but for `is_done`, as the database can narrow a list by it. A
/// thread's state isn't saved with it, so it says which ids are in one.
pub(super) fn narrowed(state: &AppState, filter: &ThreadFilter) -> db::Narrowed {
    let mut narrowed = db::Narrowed {
        project_id: filter.project_id.clone(),
        ..Default::default()
    };
    let Some(wanted) = &filter.status else {
        return narrowed;
    };
    // A thread that's in none of these is idle.
    let limited: HashSet<String> = db::limited_threads(&state.db).into_iter().collect();
    let mut ids: HashSet<String> = live::known(state).into_iter().collect();
    ids.extend(limited.iter().cloned());
    let is_idle_wanted = wanted.contains(&ThreadStatus::Idle);
    ids.retain(|id| {
        let (running_since, last_outcome) = live::activity(state, id);
        let status = status(running_since, last_outcome, limited.contains(id));
        wanted.contains(&status) != is_idle_wanted
    });
    let ids = Some(serde_json::json!(ids).to_string());
    if is_idle_wanted {
        narrowed.except = ids;
    } else {
        narrowed.only = ids;
    }
    narrowed
}

/// What's picked for a thread. The rest is as the settings say
/// (`selection.rs`).
pub(super) fn pick(row: &ThreadSummary) -> ThreadPick {
    let level = row.permission_mode.as_deref();
    ThreadPick {
        agent: row.backend.clone(),
        model: row.model.clone(),
        effort: row.effort.clone(),
        mode: row.agent_mode.clone(),
        permission: level.and_then(PermissionLevel::parse).map(permission),
    }
}

pub(crate) fn permission(level: PermissionLevel) -> Permission {
    match level {
        PermissionLevel::AskFirst => Permission::AskFirst,
        PermissionLevel::AutoReview => Permission::AutoReview,
        PermissionLevel::FullAccess => Permission::FullAccess,
    }
}

pub(crate) fn level(permission: Permission) -> Option<PermissionLevel> {
    Some(match permission {
        Permission::AskFirst => PermissionLevel::AskFirst,
        Permission::AutoReview => PermissionLevel::AutoReview,
        Permission::FullAccess => PermissionLevel::FullAccess,
        Permission::Unknown => return None,
    })
}

/// What runs under one thread while it may be idle itself: its running
/// sub-agents and the background terminals it or they started.
#[derive(Default)]
pub struct RunningUnder {
    pub sub_agents: usize,
    pub commands: usize,
}

/// By thread, for each that has any.
pub fn running_under_threads(state: &AppState) -> HashMap<String, RunningUnder> {
    let mut out = HashMap::<String, RunningUnder>::new();
    for (owner, n) in db::running_sub_agent_counts(&state.db) {
        out.entry(owner).or_default().sub_agents = n;
    }
    for owner in state.bg_terminals.running_owners() {
        out.entry(owner).or_default().commands += 1;
    }
    out
}

/// Where a page of done threads ends, as a cursor: the next begins after that
/// thread, whether it's still there or not.
pub(super) fn cursor(updated_at: i64, id: &str) -> String {
    format!("{updated_at}.{id}")
}

pub(super) fn read_cursor(cursor: &str) -> Answer<(i64, &str)> {
    let read = cursor.split_once('.');
    read.and_then(|(at, id)| Some((at.parse().ok()?, id)))
        .ok_or_else(|| HostError::invalid_params("That's no cursor of the thread list."))
}

fn list(state: &AppState, p: &ThreadListParams) -> Answer<ThreadList> {
    let after = p.cursor.as_deref().map(read_cursor).transpose()?;
    let filter = p.filter.clone().unwrap_or_default();
    let narrowed = narrowed(state, &filter);
    let mut rows = match after {
        None if filter.is_done != Some(true) => db::list_active_threads(&state.db, &narrowed),
        _ => Vec::new(),
    };
    let mut page = match filter.is_done {
        Some(false) => Vec::new(),
        _ => db::list_done_threads(&state.db, &narrowed, after, PAGE + 1),
    };
    let has_more = page.len() > PAGE;
    page.truncate(PAGE);
    let last = page.last().filter(|_| has_more);
    let next_cursor = last.map(|t| cursor(t.updated_at, &t.id));
    rows.extend(page);
    Ok(ThreadList {
        threads: threads(state, rows),
        next_cursor,
        done: db::count_done_threads(&state.db),
        home_path: crate::commands::threads_root().display().to_string(),
    })
}

pub(crate) fn sub_agent(state: &AppState, row: SubAgentSummary) -> SubAgent {
    SubAgent {
        worktree: worktree::elsewhere(state, &row.owner_thread_id, row.checkout.as_deref()),
        id: row.id,
        owner_thread_id: row.owner_thread_id,
        description: row.description,
        state: match row.status.as_str() {
            "running" => SubAgentStatus::Running,
            "error" => SubAgentStatus::Failed,
            _ => SubAgentStatus::Finished,
        },
        model: row.model,
        effort: row.effort,
        started_at: row.started_at,
        finished_at: row.finished_at,
        limit_resets_at: row.rate_limit_reset_at.map(|ms| ms / 1000),
    }
}

/// The one thread that `handle` names: one a list has first, as for an agent
/// (`board::messaging`), then a sub-agent.
fn find(state: &AppState, handle: &str) -> FoundThread {
    let db: &Db = &state.db;
    let found_thread = |row| FoundThread {
        thread: Some(thread(state, row)),
        sub_agent: None,
    };
    let found_sub_agent = |row| FoundThread {
        thread: None,
        sub_agent: Some(sub_agent(state, row)),
    };
    if let Some(row) = db::get_listed_thread(db, handle) {
        return found_thread(row);
    }
    if let Some(row) = db::get_sub_agent(db, handle) {
        return found_sub_agent(row);
    }
    let mut rows = db::threads_by_handle(db, handle);
    match rows.len() {
        0 => db::find_sub_agent_by_handle(db, handle)
            .map(found_sub_agent)
            .unwrap_or_default(),
        1 => found_thread(rows.remove(0)),
        _ => FoundThread::default(),
    }
}

impl Follow for ThreadsTopic {
    fn join(waiting: &mut ThreadsEvent, next: ThreadsEvent) -> Join<ThreadsEvent> {
        use ThreadsEvent::{Changed, Done, Removed};
        fn id(event: &ThreadsEvent) -> Option<&str> {
            match event {
                Changed { thread } => Some(&thread.id),
                Removed { thread_id } => Some(thread_id),
                _ => None,
            }
        }
        let is_same = match (&*waiting, &next) {
            (Done { .. }, Done { .. }) => true,
            (waiting, next) => id(waiting).is_some() && id(waiting) == id(next),
        };
        if !is_same {
            return Join::Unrelated(next);
        }
        // Each says all there's to know.
        *waiting = next;
        Join::Joined
    }

    async fn state(ctx: &AppContext, _: &Caller, _: &Empty) -> Answer<ThreadList> {
        let ctx = ctx.clone();
        blocking(move || {
            let mut told = ctx.state.threads_told.0.lock().unwrap();
            let list = list(&ctx.state, &ThreadListParams::default())?;
            // What a new follower starts from has to be what later counts are
            // compared with.
            count_done(&ctx.state, &mut told);
            Ok(list)
        })
        .await
    }
}

impl Handle for ThreadsList {
    async fn handle(ctx: &AppContext, _: &Caller, p: ThreadListParams) -> Answer<ThreadList> {
        let ctx = ctx.clone();
        blocking(move || list(&ctx.state, &p)).await
    }
}

impl Handle for ThreadsFind {
    async fn handle(ctx: &AppContext, _: &Caller, p: FindThreadParams) -> Answer<FoundThread> {
        let ctx = ctx.clone();
        blocking(move || Ok(find(&ctx.state, &p.handle))).await
    }
}

fn sub_agents(state: &AppState, owner_id: &str) -> Vec<SubAgent> {
    let rows = db::list_sub_agents_for_parent(&state.db, owner_id, usize::MAX);
    rows.into_iter().map(|row| sub_agent(state, row)).collect()
}

/// A sub-agent of `owner_id` started, isn't as it was, or is gone.
pub(crate) fn sub_agents_changed(state: &AppState, owner_id: &str) {
    if state.topics.is_followed::<SubAgentsTopic>(owner_id) {
        // Held while reading, so older ones can't follow newer ones.
        let _told = state.threads_told.0.lock().unwrap();
        let sub_agents = sub_agents(state, owner_id);
        let event = SubAgentsEvent::Changed { sub_agents };
        state.topics.tell::<SubAgentsTopic>(owner_id, event);
    }
    // Its row has how many run.
    tell(state, owner_id);
    crate::remote::on_threads_changed(state);
}

impl Follow for SubAgentsTopic {
    fn stream(p: &ThreadParams) -> String {
        p.thread_id.clone()
    }

    async fn state(ctx: &AppContext, _: &Caller, p: &ThreadParams) -> Answer<SubAgentList> {
        let (state, owner_id) = (ctx.state.clone(), p.thread_id.clone());
        blocking(move || {
            let sub_agents = sub_agents(&state, &owner_id);
            Ok(SubAgentList { sub_agents })
        })
        .await
    }

    fn join(waiting: &mut SubAgentsEvent, next: SubAgentsEvent) -> Join<SubAgentsEvent> {
        // Each has them all.
        *waiting = next;
        Join::Joined
    }
}

impl Handle for ComposerMentionableThreads {
    async fn handle(
        ctx: &AppContext,
        _: &Caller,
        p: MentionableThreadsParams,
    ) -> Answer<MentionableThreads> {
        let ctx = ctx.clone();
        blocking(move || {
            let rows = match &p.thread_id {
                Some(id) => db::list_mention_threads(ctx.db(), id),
                None => db::list_project_threads(ctx.db(), p.project_id.as_deref()),
            };
            Ok(MentionableThreads {
                threads: threads(&ctx.state, rows),
            })
        })
        .await
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::app_context::tests::{test_context, TestContext};
    use crate::host::{answer, Connection};
    use crate::test_support::scratch_dir;
    use crate::thread::{turn_ended, turn_started};
    use ai_leash_protocol::envelope::{ErrorCode, FromHost, Request, Subscribe};
    use serde_json::{json, Value};
    use tokio::sync::mpsc::{unbounded_channel, UnboundedReceiver};
    use uuid::Uuid;

    async fn ask(t: &TestContext, method: &str, params: Value) -> Answer<Value> {
        let request = Request {
            id: "1".into(),
            method: method.into(),
            params,
        };
        answer(&t.ctx, &Caller::Window, request).await
    }

    fn id() -> String {
        Uuid::new_v4().to_string()
    }

    /// A project's folder, and its id.
    fn project(t: &TestContext, name: &str) -> (String, String) {
        let root = scratch_dir().join(format!("threads-{}/{name}", id()));
        std::fs::create_dir_all(&root).unwrap();
        let root = root.to_str().unwrap().to_string();
        db::add_projects(t.ctx.db(), std::slice::from_ref(&root));
        let id = db::ensure_project(t.ctx.db(), &root);
        (root, id)
    }

    async fn create(t: &TestContext, params: Value) -> Thread {
        let made = ask(t, "threads.start", params).await.unwrap();
        serde_json::from_value(made["thread"].clone()).unwrap()
    }

    async fn new_thread(t: &TestContext) -> Thread {
        create(t, json!({ "threadId": id() })).await
    }

    fn say(t: &TestContext, thread_id: &str, role: &str, text: &str) {
        let message = crate::thread::ChatMessage {
            role: role.into(),
            content: text.into(),
            tool_calls: None,
            attachments: vec![],
        };
        crate::thread::push_message(&t.ctx.state, thread_id, message);
    }

    /// Puts what it's told together as a client does.
    struct Follower {
        connection: Connection,
        messages: UnboundedReceiver<String>,
        taken: u64,
        threads: HashMap<String, Thread>,
        done: DoneCount,
    }

    type Heard = FromHost<ThreadList, ThreadsEvent>;

    impl Follower {
        async fn new(t: &TestContext) -> Self {
            let (send, messages) = unbounded_channel();
            let connection = Connection::new(&t.ctx, Caller::Window, move |message| {
                let _ = send.send(message);
            });
            connection.subscribe(Subscribe {
                id: "s1".into(),
                topic: "threads".into(),
                params: json!({}),
            });
            let mut follower = Self {
                connection,
                messages,
                taken: 0,
                threads: HashMap::new(),
                done: DoneCount::default(),
            };
            follower.hear().await;
            follower
        }

        /// The next message, taken in.
        async fn hear(&mut self) {
            let message = self.messages.recv().await.unwrap();
            self.taken += 1;
            self.connection.ack(self.taken);
            self.take(serde_json::from_str(&message).unwrap());
        }

        /// All there is up to an answer, which comes after what was told
        /// before it.
        async fn catch_up(&mut self) {
            self.connection.request(Request {
                id: "sync".into(),
                method: "projects.list".into(),
                params: json!({}),
            });
            loop {
                let message = self.messages.recv().await.unwrap();
                self.taken += 1;
                self.connection.ack(self.taken);
                if let Ok(heard) = serde_json::from_str::<Heard>(&message) {
                    if matches!(heard, FromHost::Response { .. }) {
                        return;
                    }
                    self.take(heard);
                }
            }
        }

        fn take(&mut self, heard: Heard) {
            let FromHost::Event { state, events, .. } = heard else {
                panic!("{heard:?}");
            };
            if let Some(list) = state {
                let threads = list.threads.into_iter();
                self.threads = threads.map(|t| (t.id.clone(), t)).collect();
                self.done = list.done;
            }
            for event in events.into_iter().flatten() {
                match event {
                    ThreadsEvent::Changed { thread } => {
                        self.threads.insert(thread.id.clone(), *thread);
                    }
                    ThreadsEvent::Removed { thread_id } => {
                        self.threads.remove(&thread_id);
                    }
                    ThreadsEvent::Done { done } => self.done = done,
                    ThreadsEvent::Unknown => panic!("an event nobody knows"),
                }
            }
        }

        /// What it has is what one that starts now gets.
        async fn is_up_to_date(&mut self, t: &TestContext) {
            self.catch_up().await;
            let now = list(&t.ctx.state, &ThreadListParams::default()).unwrap();
            let threads = now.threads.into_iter().map(|t| (t.id.clone(), t));
            assert_eq!(self.threads, threads.collect());
            assert_eq!(self.done, now.done);
        }
    }

    #[tokio::test]
    async fn a_thread_is_made_once_where_it_was_asked_for() {
        let t = test_context();
        let (root, project_id) = project(&t, "shop");
        let new = id();
        let params = json!({
            "threadId": new,
            "projectId": project_id,
            "pick": { "agent": "claude", "model": "opus", "permission": "auto_review" },
        });
        let made = create(&t, params.clone()).await;
        assert_eq!(made.project_id.as_ref(), Some(&project_id));
        assert_eq!(made.worktree_path, None);
        let pick = made.pick.clone().unwrap();
        assert_eq!(pick.agent.as_deref(), Some("claude"));
        assert_eq!(pick.permission, Some(Permission::AutoReview));
        let cwd = crate::commands::get_thread_cwd(&t.ctx.state, &new).unwrap();
        assert_eq!(cwd.to_str(), Some(root.as_str()));

        // Asked again, whatever for, it's the same one.
        assert_eq!(create(&t, params).await, made);
        assert_eq!(create(&t, json!({ "threadId": new })).await, made);

        let loose = new_thread(&t).await;
        assert_eq!(loose.project_id, None);
        assert_eq!(loose.pick, None);

        // One that's gone doesn't come back.
        let which = json!({ "threadId": loose.id });
        ask(&t, "threads.delete", which.clone()).await.unwrap();
        let refused = ask(&t, "threads.start", which).await.unwrap_err();
        assert_eq!(refused.code, ErrorCode::NotFound);
        let refused = ask(&t, "threads.start", json!({ "threadId": "mine" })).await;
        assert_eq!(refused.unwrap_err().code, ErrorCode::InvalidParams);
        // One that's refused isn't there after all.
        let new = id();
        let params = json!({ "threadId": new, "pick": { "permission": "a newer one" } });
        let refused = ask(&t, "threads.start", params).await;
        assert_eq!(refused.unwrap_err().code, ErrorCode::InvalidParams);
        assert!(db::get_thread(t.ctx.db(), &new).is_none());
    }

    #[tokio::test]
    async fn a_thread_runs_only_in_a_worktree_of_its_project() {
        let t = test_context();
        let (root, project_id) = project(&t, "shop");
        let git = |args: &[&str]| {
            let git = std::process::Command::new("git")
                .args(["-c", "user.name=t", "-c", "user.email=t@t"])
                .args(["-c", "commit.gpgsign=false"])
                .args(args)
                .current_dir(&root)
                .output();
            assert!(git.unwrap().status.success(), "{args:?}");
        };
        git(&["init", "-q"]);
        git(&["commit", "-q", "--allow-empty", "-m", "first"]);
        let worktree = format!("{root}-fix");
        git(&["worktree", "add", "-q", &worktree]);

        let at =
            |path: &str| json!({ "threadId": id(), "projectId": project_id, "worktreePath": path });
        let made = create(&t, at(&worktree)).await;
        assert_eq!(made.worktree_path.as_deref(), Some(worktree.as_str()));
        // Its main checkout is no worktree of its own.
        assert_eq!(create(&t, at(&root)).await.worktree_path, None);
        let refused = ask(&t, "threads.start", at("/")).await.unwrap_err();
        assert_eq!(refused.code, ErrorCode::NotFound);
    }

    #[tokio::test]
    async fn done_threads_come_by_page() {
        let t = test_context();
        let active = new_thread(&t).await;
        for n in 0..PAGE + 2 {
            let id = format!("{n:08}-0000-4000-8000-000000000000");
            db::create_thread(t.ctx.db(), &id, "", None);
            db::set_thread_done(t.ctx.db(), &id, true).unwrap();
        }
        let list = |params| async { ask(&t, "threads.list", params).await.unwrap() };
        let first: ThreadList = serde_json::from_value(list(json!({})).await).unwrap();
        assert_eq!(first.threads.len(), 1 + PAGE);
        assert_eq!(first.threads[0], active);
        assert_eq!(first.done.count, PAGE + 2);

        let cursor = first.next_cursor.unwrap();
        // The thread the page ends with may be gone by then.
        db::delete_thread(t.ctx.db(), &first.threads[PAGE].id);
        let rest = list(json!({ "cursor": cursor })).await;
        let rest: ThreadList = serde_json::from_value(rest).unwrap();
        assert_eq!(rest.threads.len(), 2);
        assert_eq!(rest.next_cursor, None);
        let all = first.threads.iter().chain(&rest.threads);
        assert_eq!(all.map(|t| &t.id).collect::<HashSet<_>>().len(), PAGE + 3);

        let wrong = ask(&t, "threads.list", json!({ "cursor": "next" })).await;
        assert_eq!(wrong.unwrap_err().code, ErrorCode::InvalidParams);
    }

    /// The ids `threads.list` has for a filter, sorted, over all its pages.
    async fn listed(t: &TestContext, filter: Value) -> Vec<String> {
        let mut params = json!({ "filter": filter });
        let mut ids = Vec::new();
        loop {
            let list = ask(t, "threads.list", params.clone()).await.unwrap();
            let list: ThreadList = serde_json::from_value(list).unwrap();
            ids.extend(list.threads.into_iter().map(|t| t.id));
            let Some(cursor) = list.next_cursor else {
                break;
            };
            params["cursor"] = json!(cursor);
        }
        ids.sort();
        ids
    }

    #[tokio::test]
    async fn a_list_is_narrowed_by_each_key_and_by_all_of_them() {
        let t = test_context();
        let (_, shop) = project(&t, "shop");
        let db = t.ctx.db();
        let idle = new_thread(&t).await.id;
        let running = new_thread(&t).await.id;
        turn_started(&t.ctx, &running, false);
        let finished = create(&t, json!({ "threadId": id(), "projectId": shop }))
            .await
            .id;
        turn_started(&t.ctx, &finished, false);
        turn_ended(&t.ctx, &finished, TurnOutcome::Done, None);
        let failed = new_thread(&t).await.id;
        turn_started(&t.ctx, &failed, false);
        turn_ended(&t.ctx, &failed, TurnOutcome::Failed, Some("No".into()));
        let limited = new_thread(&t).await.id;
        db::set_pending_rate_limit(db, &limited, i64::MAX, "Later");
        let done = create(&t, json!({ "threadId": id(), "projectId": shop }))
            .await
            .id;
        db::set_thread_done(db, &done, true).unwrap();

        let sorted = |ids: &[&String]| {
            let mut ids: Vec<String> = ids.iter().map(|id| id.to_string()).collect();
            ids.sort();
            ids
        };
        let all = sorted(&[&idle, &running, &finished, &failed, &limited, &done]);
        for (filter, ids) in [
            (json!({}), all),
            (json!({ "status": ["running"] }), sorted(&[&running])),
            (json!({ "status": ["finished"] }), sorted(&[&finished])),
            (json!({ "status": ["failed"] }), sorted(&[&failed])),
            (json!({ "status": ["rate_limited"] }), sorted(&[&limited])),
            (json!({ "status": ["idle"] }), sorted(&[&idle, &done])),
            (
                json!({ "status": ["running", "failed"] }),
                sorted(&[&running, &failed]),
            ),
            (
                json!({ "status": ["idle", "running"] }),
                sorted(&[&idle, &running, &done]),
            ),
            (json!({ "status": [] }), sorted(&[])),
            (json!({ "status": ["one from a newer build"] }), sorted(&[])),
            (json!({ "isDone": true }), sorted(&[&done])),
            (
                json!({ "isDone": false }),
                sorted(&[&idle, &running, &finished, &failed, &limited]),
            ),
            (json!({ "projectId": shop }), sorted(&[&finished, &done])),
            (json!({ "projectId": "gone" }), sorted(&[])),
            (
                json!({ "projectId": shop, "isDone": false }),
                sorted(&[&finished]),
            ),
            (
                json!({ "status": ["idle"], "isDone": false }),
                sorted(&[&idle]),
            ),
            (
                json!({ "status": ["idle"], "projectId": shop }),
                sorted(&[&done]),
            ),
            (
                json!({ "status": ["idle"], "isDone": true, "projectId": shop }),
                sorted(&[&done]),
            ),
            (
                json!({ "status": ["running"], "isDone": false, "projectId": shop }),
                sorted(&[]),
            ),
        ] {
            assert_eq!(listed(&t, filter.clone()).await, ids, "{filter}");
        }

        // What's counted is all that's done.
        let filter = json!({ "filter": { "isDone": false } });
        let list = ask(&t, "threads.list", filter).await.unwrap();
        assert_eq!(list["done"]["count"], 1);
    }

    #[tokio::test]
    async fn a_narrowed_lists_pages_are_full() {
        let t = test_context();
        let (root, shop) = project(&t, "shop");
        let db = t.ctx.db();
        // Every other one is the shop's, so a page narrowed after it was read
        // would be half empty.
        for n in 0..(PAGE + 2) * 2 {
            let id = format!("{n:08}-0000-4000-8000-000000000000");
            let folder = if n % 2 == 0 { root.as_str() } else { "" };
            db::create_thread(db, &id, folder, None);
            db::set_thread_done(db, &id, true).unwrap();
        }
        let filter = json!({ "projectId": shop });
        let params = json!({ "filter": filter });
        let first = ask(&t, "threads.list", params).await.unwrap();
        let first: ThreadList = serde_json::from_value(first).unwrap();
        assert_eq!(first.threads.len(), PAGE);
        assert!(first.next_cursor.is_some());
        assert_eq!(listed(&t, filter).await.len(), PAGE + 2);
    }

    /// Through what's done to threads, a follower ends up with what a new one
    /// reads.
    #[tokio::test]
    async fn a_follower_keeps_up() {
        let t = test_context();
        let mut follower = Follower::new(&t).await;
        let main = new_thread(&t).await.id;
        follower.is_up_to_date(&t).await;

        // Its first message names it, before any turn has ended.
        say(&t, &main, "user", "Fix the build");
        follower.is_up_to_date(&t).await;
        assert_eq!(
            follower.threads[&main].title.as_deref(),
            Some("Fix the build")
        );

        turn_started(&t.ctx, &main, false);
        follower.is_up_to_date(&t).await;
        let row = &follower.threads[&main];
        assert_eq!(row.state, ThreadStatus::Running);
        assert!(row.running_since.is_some());

        // What runs under it.
        let state = &t.ctx.state;
        db::record_sub_agent_started(&state.db, "abcdef01", &main, "Look", "m", None);
        sub_agents_changed(state, &main);
        follower.is_up_to_date(&t).await;
        assert_eq!(follower.threads[&main].running_sub_agents, 1);
        turn_ended(&t.ctx, "abcdef01", TurnOutcome::Done, None);
        follower.is_up_to_date(&t).await;
        assert!(!follower.threads.contains_key("abcdef01"));

        turn_ended(&t.ctx, &main, TurnOutcome::Failed, Some("Broke".into()));
        follower.is_up_to_date(&t).await;
        assert_eq!(follower.threads[&main].state, ThreadStatus::Failed);

        // It hits a limit, which the user doesn't wait for.
        db::set_pending_rate_limit(&state.db, &main, i64::MAX, "Later");
        crate::acp::rate_limit::publish(&t.ctx, &main);
        follower.is_up_to_date(&t).await;
        assert_eq!(follower.threads[&main].state, ThreadStatus::RateLimited);
        db::set_rate_limit_choice(&state.db, &main, false);
        crate::acp::rate_limit::publish(&t.ctx, &main);
        follower.is_up_to_date(&t).await;
        assert_eq!(follower.threads[&main].state, ThreadStatus::Failed);

        let rename = json!({ "threadId": main, "title": " The build " });
        ask(&t, "threads.rename", rename).await.unwrap();
        let side = id();
        let open = json!({ "threadId": main, "sideThreadId": side });
        ask(&t, "threads.open_side", open).await.unwrap();
        follower.is_up_to_date(&t).await;
        assert_eq!(follower.threads[&main].title.as_deref(), Some("The build"));
        assert_eq!(follower.threads[&side].main_thread_id.as_ref(), Some(&main));

        let done = json!({ "threadId": main, "isDone": true });
        let outcome = ask(&t, "threads.set_done", done).await.unwrap();
        assert_eq!(outcome, json!({ "outcome": "changed" }));
        follower.is_up_to_date(&t).await;
        assert!(follower.threads[&main].is_done);
        assert_eq!(follower.done.count, 1);

        // With all that's its own.
        let which = json!({ "threadId": main });
        ask(&t, "threads.delete", which).await.unwrap();
        follower.is_up_to_date(&t).await;
        assert!(follower.threads.is_empty());
        assert_eq!(follower.done.count, 0);
    }

    #[tokio::test]
    async fn another_agent_starts_without_the_others_picks() {
        let t = test_context();
        let main = new_thread(&t).await.id;
        let pick = |params: Value| {
            let mut params = params;
            params["threadId"] = json!(main);
            let t = &t;
            async move {
                ask(t, "threads.pick", params).await.unwrap();
                let row = db::get_listed_thread(t.ctx.db(), &main_of(t)).unwrap();
                serde_json::to_value(thread(&t.ctx.state, row).pick).unwrap()
            }
        };
        fn main_of(t: &TestContext) -> String {
            db::list_all_threads(t.ctx.db())[0].id.clone()
        }
        let all = json!({ "agent": "claude", "model": "opus", "effort": "high", "mode": "plan" });
        assert_eq!(pick(all.clone()).await, all);
        // What's left out stays; `null` clears.
        let next = json!({ "model": "sonnet", "mode": null });
        let now = json!({ "agent": "claude", "model": "sonnet", "effort": "high" });
        assert_eq!(pick(next).await, now);
        let other = json!({ "agent": "copilot", "permission": "full_access" });
        assert_eq!(pick(other.clone()).await, other);
    }

    #[tokio::test]
    async fn what_a_window_picked_before_is_taken_over() {
        let t = test_context();
        let [old, picked, done] = [
            new_thread(&t).await.id,
            new_thread(&t).await.id,
            new_thread(&t).await.id,
        ];
        db::set_thread_done(t.ctx.db(), &done, true).unwrap();
        let own = json!({ "threadId": picked, "agent": "copilot" });
        ask(&t, "threads.pick", own).await.unwrap();
        let ids = [&old, &picked, &done, "long gone"];
        let picks = ids.map(|id| {
            json!({ "threadId": id, "agent": "claude", "model": "opus", "effort": null,
                    "mode": null, "permission": "full_access" })
        });
        let params = json!({ "picks": picks });
        ask(&t, "threads.import_picks", params).await.unwrap();
        let pick = |id: &str| {
            let row = db::get_thread(t.ctx.db(), id).unwrap();
            serde_json::to_value(thread(&t.ctx.state, row).pick).unwrap()
        };
        let all = json!({ "agent": "claude", "model": "opus", "permission": "full_access" });
        assert_eq!(pick(&old), all);
        assert_eq!(pick(&done), all);
        // It has an agent of its own, but no permission.
        let both = json!({ "agent": "copilot", "permission": "full_access" });
        assert_eq!(pick(&picked), both);
    }

    #[tokio::test]
    async fn a_thread_is_found_by_how_its_id_starts() {
        let t = test_context();
        let find = |handle: &str| {
            let params = json!({ "handle": handle });
            let t = &t;
            async move {
                let found = ask(t, "threads.find", params).await.unwrap();
                serde_json::from_value::<FoundThread>(found).unwrap()
            }
        };
        for id in ["abcdef01-1", "abcdef02-1"] {
            db::create_thread(t.ctx.db(), id, "", None);
        }
        db::record_sub_agent_started(t.ctx.db(), "abc00000-1", "abcdef01-1", "Look", "m", None);
        let found = find("ABCDEF01").await.thread.unwrap();
        assert_eq!(found.id, "abcdef01-1");
        assert!(find("abcdef02-1").await.thread.is_some());
        let agent = find("abc000").await.sub_agent.unwrap();
        assert_eq!(agent.owner_thread_id, "abcdef01-1");
        assert_eq!(agent.state, SubAgentStatus::Running);
        // Too short, two that fit, and none.
        for nobody in ["abcde", "abcdef0", "fedcba"] {
            assert_eq!(find(nobody).await, FoundThread::default(), "{nobody}");
        }
    }

    #[tokio::test]
    async fn what_a_thread_isnt_for_is_refused() {
        let t = test_context();
        let (root, _) = project(&t, "shop");
        let board = crate::board::open_thread(&t.ctx, &root);
        let done = json!({ "threadId": board, "isDone": true });
        assert!(ask(&t, "threads.set_done", done).await.is_err());
        let which = json!({ "threadId": board });
        assert!(ask(&t, "threads.delete", which).await.is_err());

        // A sub-agent's only once it's over.
        let main = new_thread(&t).await.id;
        db::record_sub_agent_started(t.ctx.db(), "sub", &main, "Look", "m", None);
        let which = json!({ "threadId": "sub" });
        let running = ask(&t, "threads.delete", which.clone()).await;
        assert_eq!(running.unwrap_err().code, ErrorCode::Failed);
        let owner = json!({ "threadId": main });
        let mut following =
            crate::test_support::follow(&t.ctx, Caller::Window, "sub_agents", owner);
        let (state, _) = following.next().await;
        assert_eq!(state["subAgents"][0]["state"], "running");
        db::record_sub_agent_finished(t.ctx.db(), "sub", "done");
        sub_agents_changed(&t.ctx.state, &main);
        let is_over = |event: &Value| event["subAgents"][0]["state"] == "finished";
        following.until(is_over).await;
        ask(&t, "threads.delete", which).await.unwrap();
        let none = |event: &Value| event["subAgents"] == json!([]);
        following.until(none).await;
    }

    #[tokio::test]
    async fn the_picker_offers_the_projects_threads_and_its_own_side_threads() {
        let t = test_context();
        let (_, project_id) = project(&t, "shop");
        let here = json!({ "threadId": id(), "projectId": project_id });
        let one = create(&t, here).await.id;
        let here = json!({ "threadId": id(), "projectId": project_id });
        let other = create(&t, here).await.id;
        let loose = new_thread(&t).await.id;
        let side = id();
        let open = json!({ "threadId": one, "sideThreadId": side });
        ask(&t, "threads.open_side", open).await.unwrap();
        let offered = |params: Value| {
            let t = &t;
            async move {
                let offered = ask(t, "composer.mentionable_threads", params).await;
                let threads = offered.unwrap()["threads"].as_array().unwrap().clone();
                let ids = threads
                    .iter()
                    .map(|t| t["id"].as_str().unwrap().to_string());
                ids.collect::<HashSet<_>>()
            }
        };
        let of_one = offered(json!({ "threadId": one })).await;
        assert_eq!(of_one, HashSet::from([other.clone(), side]));
        let of_new = offered(json!({ "projectId": project_id })).await;
        assert_eq!(of_new, HashSet::from([one, other]));
        assert_eq!(offered(json!({})).await, HashSet::from([loose]));
    }
}
