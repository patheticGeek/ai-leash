//! The user's projects: the `projects.*` methods and the `projects` topic of
//! the host API.
//!
//! The list is the backend's: the folders the user added, in their order
//! (`projects.list_position`), then any other that has a thread. The window
//! and the phones all show this one.

use crate::app_context::AppContext;
use crate::db::{self, Db, ProjectSummary};
use crate::git_heads;
use crate::host::{blocking, Answer, Caller, Follow, Handle, Join};
use crate::project_icon;
use crate::state::AppState;
use ai_leash_protocol::envelope::HostError;
use ai_leash_protocol::host::Empty;
use ai_leash_protocol::projects::*;
use ai_leash_protocol::registry::*;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;

/// The projects as those who follow the topic know them.
#[derive(Default)]
pub struct Told {
    projects: Mutex<Option<Vec<Project>>>,
    /// `changed` will look, but hasn't yet.
    is_due: AtomicBool,
}

#[cfg(test)]
impl Told {
    pub(crate) fn branch_of(&self, root: &str) -> Option<String> {
        let told = self.projects.lock().unwrap();
        let project = told.iter().flatten().find(|p| p.root_path == root)?;
        project.branch.clone()
    }
}

/// What the user sees, in their order.
pub(crate) fn list(state: &AppState) -> Vec<Project> {
    let mut listed = db::list_projects(&state.db);
    listed.retain(|p| p.list_position.is_some() || p.thread_count > 0);
    let place = |p: &ProjectSummary| (p.list_position.is_none(), p.list_position, p.created_at);
    listed.sort_by(|a, b| (place(a), &a.id).cmp(&(place(b), &b.id)));
    listed.into_iter().map(|row| project(state, row)).collect()
}

fn project(state: &AppState, row: ProjectSummary) -> Project {
    Project {
        id: row.id,
        branch: git_heads::branch(state, Path::new(&row.root_path)),
        root_path: row.root_path,
        name: row.name,
        last_opened_at: row.last_opened_at.unwrap_or(row.updated_at),
        icon_path: row.icon_path,
        thread_count: row.thread_count,
    }
}

fn find(db: &Db, project_id: &str) -> Answer<ProjectSummary> {
    db::get_project(db, project_id)
        .ok_or_else(|| HostError::not_found("That project isn't in AI Leash."))
}

/// Tells the topic's followers how the list is now, if that's news. Read under
/// the lock, so an older list can't follow a newer one.
pub(crate) fn sync(state: &AppState) -> Vec<Project> {
    let mut told = state.projects.projects.lock().unwrap();
    let now = list(state);
    // Where there was none before, nobody has had a state yet either.
    let before = told.replace(now.clone());
    if before.is_some_and(|before| before != now) {
        let event = ProjectsEvent::Changed {
            projects: now.clone(),
        };
        state.topics.tell::<ProjectsTopic>("", event);
    }
    now
}

/// Something changed that the list may show, such as a thread. Works that out
/// in the background, once for many calls in a row.
pub(crate) fn changed(ctx: &AppContext) {
    // Whoever follows it next starts with `sync`.
    if !ctx.state.topics.is_followed::<ProjectsTopic>("") {
        return;
    }
    if ctx.state.projects.is_due.swap(true, Ordering::SeqCst) {
        return;
    }
    let work = ctx.clone();
    ctx.spawn_blocking(move || {
        work.state.projects.is_due.store(false, Ordering::SeqCst);
        sync(&work.state);
    });
}

/// The list itself was changed. The followers are told before this returns,
/// so before whoever asked for it gets the answer.
pub(crate) fn list_changed(ctx: &AppContext) {
    sync(&ctx.state);
    crate::remote::on_projects_changed(&ctx.state);
}

/// Looks for the project's icon if nobody has yet: it was just added.
fn find_icon(ctx: &AppContext, root: &str) {
    if !db::project_icon_checked(ctx.db(), root) {
        let icon = project_icon::find_project_icon(Path::new(root));
        db::set_project_icon(ctx.db(), root, icon.as_deref());
    }
}

fn check_folder(root: &str) -> Answer<()> {
    let path = Path::new(root);
    if path.is_absolute() && path.is_dir() {
        return Ok(());
    }
    Err(HostError::not_found(format!("There's no folder {root}.")))
}

impl Handle for ProjectsList {
    async fn handle(ctx: &AppContext, _: &Caller, _: Empty) -> Answer<ProjectList> {
        let ctx = ctx.clone();
        blocking(move || {
            let projects = list(&ctx.state);
            Ok(ProjectList { projects })
        })
        .await
    }
}

impl Handle for ProjectsAdd {
    async fn handle(ctx: &AppContext, _: &Caller, p: AddProjectParams) -> Answer<ProjectResult> {
        let ctx = ctx.clone();
        blocking(move || {
            let root = p.root_path;
            check_folder(&root)?;
            db::add_projects(ctx.db(), std::slice::from_ref(&root));
            find_icon(&ctx, &root);
            list_changed(&ctx);
            let row = find(ctx.db(), &db::ensure_project(ctx.db(), &root))?;
            Ok(ProjectResult {
                project: project(&ctx.state, row),
            })
        })
        .await
    }
}

impl Handle for ProjectsImport {
    async fn handle(ctx: &AppContext, _: &Caller, p: ImportProjectsParams) -> Answer<Empty> {
        let ctx = ctx.clone();
        blocking(move || {
            db::add_projects(ctx.db(), &p.root_paths);
            list_changed(&ctx);
            Ok(Empty {})
        })
        .await
    }
}

impl Handle for ProjectsOpen {
    async fn handle(ctx: &AppContext, _: &Caller, p: ProjectParams) -> Answer<Empty> {
        let ctx = ctx.clone();
        blocking(move || {
            let root = find(ctx.db(), &p.project_id)?.root_path;
            check_folder(&root)?;
            db::touch_project(ctx.db(), &root);
            find_icon(&ctx, &root);
            list_changed(&ctx);
            // The first project of the process is the earliest point ACP
            // catalog discovery has a folder to connect in: see
            // `AppState::acp_catalog_refresh_started`.
            let started = &ctx.state.acp_catalog_refresh_started;
            if !started.swap(true, Ordering::SeqCst) {
                ctx.spawn(crate::acp::refresh_acp_catalog_in_background(ctx.clone()));
            }
            Ok(Empty {})
        })
        .await
    }
}

impl Handle for ProjectsRename {
    async fn handle(ctx: &AppContext, _: &Caller, p: RenameProjectParams) -> Answer<Empty> {
        let ctx = ctx.clone();
        blocking(move || {
            let name = p.name.trim();
            if name.is_empty() {
                return Err(HostError::invalid_params("A project needs a name."));
            }
            find(ctx.db(), &p.project_id)?;
            db::rename_project(ctx.db(), &p.project_id, name)?;
            list_changed(&ctx);
            Ok(Empty {})
        })
        .await
    }
}

impl Handle for ProjectsReorder {
    async fn handle(ctx: &AppContext, _: &Caller, p: ReorderProjectsParams) -> Answer<Empty> {
        let ctx = ctx.clone();
        blocking(move || {
            let mut order = p.project_ids;
            let mut rest = db::list_projects(ctx.db());
            rest.retain(|p| p.list_position.is_some() && !order.contains(&p.id));
            rest.sort_by_key(|p| p.list_position);
            order.extend(rest.into_iter().map(|p| p.id));
            db::reorder_projects(ctx.db(), &order)?;
            list_changed(&ctx);
            Ok(Empty {})
        })
        .await
    }
}

impl Handle for ProjectsRemove {
    async fn handle(ctx: &AppContext, _: &Caller, p: ProjectParams) -> Answer<Empty> {
        let ctx = ctx.clone();
        let id = p.project_id.clone();
        let look = ctx.clone();
        let (row, threads) = blocking(move || {
            let row = find(look.db(), &id)?;
            Ok((row, db::project_thread_ids(look.db(), &id)))
        })
        .await?;
        // Each waits for its turn to stop, so all at once.
        let deleted = threads
            .iter()
            .map(|id| crate::thread::actions::delete(&ctx, id));
        futures::future::join_all(deleted).await;
        blocking(move || {
            crate::board::forget_project(&ctx, &row.id, &row.root_path);
            db::unlist_project(ctx.db(), &row.id);
            list_changed(&ctx);
            Ok(Empty {})
        })
        .await
    }
}

impl Handle for ProjectsIcon {
    async fn handle(ctx: &AppContext, _: &Caller, p: ProjectParams) -> Answer<ProjectIcon> {
        let ctx = ctx.clone();
        blocking(move || {
            let row = find(ctx.db(), &p.project_id)?;
            let root = Path::new(&row.root_path);
            let icon = row.icon_path.as_deref();
            Ok(ProjectIcon {
                data_url: icon.and_then(|icon| project_icon::icon_data_url(root, icon)),
            })
        })
        .await
    }
}

impl Follow for ProjectsTopic {
    /// Each has the whole list.
    fn join(waiting: &mut ProjectsEvent, next: ProjectsEvent) -> Join<ProjectsEvent> {
        *waiting = next;
        Join::Joined
    }

    async fn state(ctx: &AppContext, _: &Caller, _: &Empty) -> Answer<ProjectList> {
        let ctx = ctx.clone();
        // What a new follower starts from has to be what later changes are
        // compared with.
        blocking(move || {
            let projects = sync(&ctx.state);
            Ok(ProjectList { projects })
        })
        .await
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::app_context::tests::{test_context, TestContext};
    use crate::host::{answer, Connection};
    use ai_leash_protocol::envelope::{ErrorCode, FromHost, Request, Subscribe};
    use serde_json::{json, Value};
    use tokio::sync::mpsc::{unbounded_channel, UnboundedReceiver};

    fn folder(name: &str) -> String {
        let id = uuid::Uuid::new_v4();
        let root = crate::test_support::scratch_dir().join(format!("projects-{id}/{name}"));
        std::fs::create_dir_all(&root).unwrap();
        root.to_str().unwrap().to_string()
    }

    fn save_message(t: &TestContext, thread_id: &str, root: &str) {
        let message = crate::thread::ChatMessage {
            role: "user".into(),
            content: "Hello".into(),
            tool_calls: None,
            attachments: vec![],
        };
        db::save_message(t.ctx.db(), thread_id, root, &message);
    }

    async fn ask(t: &TestContext, method: &str, params: Value) -> Answer<Value> {
        let request = Request {
            id: "1".into(),
            method: method.into(),
            params,
        };
        answer(&t.ctx, &Caller::Window, request).await
    }

    /// Adds a folder, and returns its project's id.
    async fn add(t: &TestContext, root: &str) -> String {
        let added = ask(t, "projects.add", json!({ "rootPath": root }));
        let added = added.await.unwrap();
        added["project"]["id"].as_str().unwrap().to_string()
    }

    fn names(t: &TestContext) -> Vec<String> {
        list(&t.ctx.state).into_iter().map(|p| p.name).collect()
    }

    fn follow(t: &TestContext) -> (Connection, UnboundedReceiver<String>) {
        let (send, heard) = unbounded_channel();
        let connection = Connection::new(&t.ctx, Caller::Window, move |message| {
            let _ = send.send(message);
        });
        connection.subscribe(Subscribe {
            id: "s1".into(),
            topic: "projects".into(),
            params: json!({}),
        });
        (connection, heard)
    }

    type Heard = FromHost<ProjectList, ProjectsEvent>;

    /// The names in the next message: whether it's a state, and which. It
    /// isn't acked, so only two come.
    async fn next(heard: &mut UnboundedReceiver<String>) -> (bool, Vec<String>) {
        let message = heard.recv().await.unwrap();
        let (is_state, projects) = match serde_json::from_str(&message).unwrap() {
            Heard::Event {
                state: Some(state), ..
            } => (true, state.projects),
            Heard::Event {
                events: Some(mut events),
                ..
            } => match events.pop() {
                Some(ProjectsEvent::Changed { projects }) => (false, projects),
                other => panic!("{other:?}"),
            },
            other => panic!("{other:?}"),
        };
        (is_state, projects.into_iter().map(|p| p.name).collect())
    }

    #[tokio::test]
    async fn the_user_adds_orders_and_renames() {
        let t = test_context();
        let shop = add(&t, &folder("shop")).await;
        let blog = add(&t, &folder("blog")).await;
        assert_eq!(names(&t), ["shop", "blog"]);

        // One that isn't named stays, after the others.
        let order = json!({ "projectIds": [blog] });
        ask(&t, "projects.reorder", order).await.unwrap();
        assert_eq!(names(&t), ["blog", "shop"]);

        let name = json!({ "projectId": shop, "name": " My shop " });
        ask(&t, "projects.rename", name).await.unwrap();
        assert_eq!(names(&t), ["blog", "My shop"]);
        let blank = json!({ "projectId": shop, "name": " " });
        let refused = ask(&t, "projects.rename", blank).await.unwrap_err();
        assert_eq!(refused.code, ErrorCode::InvalidParams);
    }

    #[tokio::test]
    async fn adding_one_again_changes_nothing() {
        let t = test_context();
        let root = folder("shop");
        let shop = add(&t, &root).await;
        add(&t, &folder("blog")).await;
        assert_eq!(add(&t, &root).await, shop);
        assert_eq!(names(&t), ["shop", "blog"]);

        let gone = json!({ "rootPath": "/no/such/folder" });
        let refused = ask(&t, "projects.add", gone).await.unwrap_err();
        assert_eq!(refused.code, ErrorCode::NotFound);
    }

    #[tokio::test]
    async fn a_removed_project_goes_with_its_threads() {
        let t = test_context();
        let root = folder("shop");
        let shop = add(&t, &root).await;
        save_message(&t, "t1", &root);
        assert_eq!(list(&t.ctx.state)[0].thread_count, 1);

        let which = json!({ "projectId": shop });
        ask(&t, "projects.remove", which).await.unwrap();
        assert!(names(&t).is_empty());
        assert!(db::project_thread_ids(t.ctx.db(), &shop).is_empty());
        // The same one when it's added again.
        assert_eq!(add(&t, &root).await, shop);
    }

    #[tokio::test]
    async fn a_follower_hears_the_state_then_each_change() {
        let t = test_context();
        let root = folder("shop");
        add(&t, &root).await;
        let (connection, mut heard) = follow(&t);
        assert_eq!(next(&mut heard).await, (true, vec!["shop".into()]));

        add(&t, &folder("blog")).await;
        let both = vec!["shop".to_string(), "blog".to_string()];
        assert_eq!(next(&mut heard).await, (false, both));

        connection.ack(2);
        // Nothing that the list shows.
        changed(&t.ctx);
        // A project's first thread lists it, too.
        save_message(&t, "t1", "/code/studio");
        changed(&t.ctx);
        let (is_state, names) = next(&mut heard).await;
        assert!(!is_state);
        assert_eq!(names, ["shop", "blog", "studio"]);
    }

    #[tokio::test]
    async fn who_stops_following_hears_no_more() {
        let t = test_context();
        let (connection, mut heard) = follow(&t);
        next(&mut heard).await;
        connection.unsubscribe("s1");
        add(&t, &folder("shop")).await;
        drop(connection);
        assert_eq!(heard.recv().await, None);
    }

    #[tokio::test]
    async fn a_topic_that_isnt_there_is_said() {
        let t = test_context();
        let (send, mut heard) = unbounded_channel();
        let connection = Connection::new(&t.ctx, Caller::Window, move |message| {
            let _ = send.send(message);
        });
        connection.subscribe(Subscribe {
            id: "s1".into(),
            topic: "weather".into(),
            params: json!({}),
        });
        let heard: FromHost = serde_json::from_str(&heard.recv().await.unwrap()).unwrap();
        let FromHost::Event {
            id,
            error: Some(error),
            ..
        } = heard
        else {
            panic!("{heard:?}");
        };
        assert_eq!((id.as_str(), error.code), ("s1", ErrorCode::UnknownTopic));
    }
}
