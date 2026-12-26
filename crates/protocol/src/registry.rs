//! The host API: every method and topic, one line each. A new one goes here,
//! with its shapes in its group's module; then `ai-leash-core` doesn't build
//! until it has a handler (`host::Handle`, `host::Follow`), and the TypeScript
//! types are generated anew (`generated.rs`).
//!
//! `"<group>.<what>" Marker(Params) -> Result, Access;`, and for a topic
//! `"<name>" Marker(Params) -> State, Event, Access;`. All but the `Local` ones
//! are under the rules in this crate's `AGENTS.md`.

use crate::checkouts::*;
use crate::composer::*;
use crate::host::Empty;
use crate::projects::*;
use crate::threads::*;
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

    /// The threads that aren't done and the first page of those that are, or
    /// the next page of these. The topic `threads` has the same, but for the
    /// later pages, and tells when any thread changes, on a page or not.
    "threads.list" ThreadsList(ThreadListParams) -> ThreadList, Read;
    /// One thread by its id or how that starts, also one no list has: a
    /// sub-agent's.
    "threads.find" ThreadsFind(FindThreadParams) -> FoundThread, Read;
    /// The items before the ones a client has. Those it has don't change by
    /// it: the topic `thread` tells of these, too, once they do.
    "threads.page" ThreadsPage(ThreadPageParams) -> ThreadPage, Read;
    /// The sub-agents a thread started.
    "threads.sub_agents" ThreadsSubAgents(ThreadParams) -> SubAgentList, Read;
    /// Makes a thread, in the checkout it keeps, for a first message to be
    /// sent to.
    "threads.create" ThreadsCreate(CreateThreadParams) -> ThreadResult, ReadWrite;
    /// Opens a side thread, a new one or one there is, in the checkout of the
    /// thread it's opened from.
    "threads.open_side" ThreadsOpenSide(OpenSideThreadParams) -> ThreadResult, ReadWrite;
    /// Picks who answers a thread, and how, from its next message on.
    "threads.pick" ThreadsPick(PickParams) -> Empty, ReadWrite;
    /// What's picked for the thread used last in a project: what a new one
    /// there can start with.
    "threads.last_pick" ThreadsLastPick(LastPickParams) -> LastPick, Read;
    /// Takes the picks a window kept itself, up to 0.2, for threads that have
    /// none. Those that are gone are passed over.
    "threads.import_picks" ThreadsImportPicks(ImportPicksParams) -> Empty, Local;
    /// Names it.
    "threads.rename" ThreadsRename(RenameThreadParams) -> Empty, ReadWrite;
    /// Marks a thread as done, and finishes the task it works on, or takes it
    /// up again.
    "threads.set_done" ThreadsSetDone(SetDoneParams) -> SetDoneResult, ReadWrite;
    /// Deletes a thread with its side threads and sub-agents, whatever runs.
    /// A sub-agent's own only once it has finished.
    "threads.delete" ThreadsDelete(ThreadParams) -> Empty, ReadWrite;

    /// The threads the `@` picker offers: those of the same project, and its
    /// own side threads.
    "composer.mentionable_threads" ComposerMentionableThreads(MentionableThreadsParams) -> MentionableThreads, Read;
    /// What the agent is given at the start of a thread there.
    "composer.starting_context" ComposerStartingContext(CheckoutRef) -> StartingContext, Read;

    /// What the window shows the files of: its watcher goes there, and what
    /// it asks for without a thread is looked up there.
    "window.show_checkout" WindowShowCheckout(CheckoutRef) -> Empty, Local;
}

topics! { $
    /// The projects, in the user's order.
    "projects" ProjectsTopic(Empty) -> ProjectList, ProjectsEvent, Read;
    /// The threads: `threads.list` from the start, then each that changes.
    "threads" ThreadsTopic(Empty) -> ThreadList, ThreadsEvent, Read;
    /// What's in a thread, a sub-agent's or a side thread too, as it's
    /// written. An item can be one from before the pages a client has.
    "thread" ThreadTopic(ThreadParams) -> ThreadSnapshot, ThreadEvent, Read;
}
