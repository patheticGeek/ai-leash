//! The host API: every method and topic, one line each. A new one goes here,
//! with its shapes in its group's module; then `ai-leash-core` doesn't build
//! until it has a handler (`host::Handle`, `host::Follow`), and the TypeScript
//! types are generated anew (`generated.rs`).
//!
//! `"<group>.<what>" Marker(Params) -> Result, Access;`, and for a topic
//! `"<name>" Marker(Params) -> State, Event, Access;`. All but the `Local` ones
//! are under the rules in this crate's `AGENTS.md`.

use crate::host::Empty;
use crate::projects::*;
use crate::transcript::*;

methods! { $
    /// The projects, in the user's order. The topic `projects` has the same,
    /// and tells when it changes.
    "projects.list" ProjectsList(Empty) -> ProjectList, Read;
    /// Adds a folder as the last project. One that's there already stays where
    /// it is.
    "projects.add" ProjectsAdd(AddProjectParams) -> ProjectResult, ReadWrite;
    /// The user went to it: it's now the one opened last.
    "projects.open" ProjectsOpen(ProjectParams) -> Empty, ReadWrite;
    /// Names it. Its folder keeps its own name.
    "projects.rename" ProjectsRename(RenameProjectParams) -> Empty, ReadWrite;
    /// Puts the projects in this order.
    "projects.reorder" ProjectsReorder(ReorderProjectsParams) -> Empty, ReadWrite;
    /// Takes it out of the app, with its board and all of its threads. Its
    /// folder stays.
    "projects.remove" ProjectsRemove(ProjectParams) -> Empty, ReadWrite;
    /// The picture its folder uses as its icon (`iconPath`).
    "projects.icon" ProjectsIcon(ProjectParams) -> ProjectIcon, Read;
    /// Adds the projects a window kept itself, up to 0.2. Unlike
    /// `projects.add` it takes a folder that isn't there right now.
    "projects.import" ProjectsImport(ImportProjectsParams) -> Empty, Local;

    /// The items before the ones a client has. Those it has don't change by
    /// it: the topic `thread` tells of these, too, once they do.
    "threads.page" ThreadsPage(ThreadPageParams) -> ThreadPage, Read;
}

topics! { $
    /// The projects, in the user's order.
    "projects" ProjectsTopic(Empty) -> ProjectList, ProjectsEvent, Read;
    /// What's in a thread, a sub-agent's or a side thread too, as it's
    /// written. An item can be one from before the pages a client has.
    "thread" ThreadTopic(ThreadParams) -> ThreadSnapshot, ThreadEvent, Read;
}
