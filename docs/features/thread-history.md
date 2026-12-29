# Thread history

AI Leash keeps your threads on your computer so you can return to them
later. Your history is still there after you close and reopen the app, and
threads from different projects stay separate.

## What is saved

As you work, AI Leash saves the thread as it develops:

- Your messages and the agent's replies
- Tool activity and its results, such as files the agent reads or commands it
  runs
- The order and time of the messages
- How long a completed agent reply took, when that information is available

Saving happens during a turn rather than only at the very end. If the app
closes unexpectedly, the thread can therefore retain the part of the
exchange that was already received.

The app does not save the agent's temporary streaming “thinking” display. It
also rebuilds the instructions supplied by your project context when you use
the thread again, rather than showing those instructions as part of
the visible transcript. See [Context and memory](./context-and-memory.md) for
how project context is provided to the agent.

## What “across restarts” means

When you reopen AI Leash, your saved threads are available in the
thread list. Select one to restore its transcript and continue where
you left off. Message timestamps, tool activity, titles, and completed-turn
durations are restored with it.

History is stored on the computer running AI Leash. It is not dependent on
keeping the app window open, and it is not lost simply because you switch to
another project or start a new thread.

Opening a transcript, the nav panel's lists and a board never wait on a reply
being saved. The history is a SQLite file in WAL mode. Writes go through one
connection, and the UI's busiest reads (a transcript, the thread and
project lists, a board, sub-agent lists) go through a second, read-only one
(`Db::reader` in `db/mod.rs`), which WAL lets read while the other writes.
Every history, board, file and git command the UI calls runs off the app's main
OS thread (`state::blocking`), so a slow one never freezes the window. A
transcript opened mid-reply shows the reply as it stands: text not yet
written to its row is kept in memory, and `load_messages` takes whichever
copy is longer.

## Finding and managing threads

The left nav panel lists your threads grouped by project, with the most
recently active ones first in each group. Fold a project's group to hide its
threads. Threads that belong to no project have their own **Threads**
section above the projects.

Select a thread to switch to it. Switching does not delete or merge
anything: each thread has its own transcript and can be continued
independently.

Its row is highlighted the moment you click, ahead of the switch itself
(`switchingTo` in `threadSlice.ts`). The switch's three backend calls
(open the project, point the window at the thread's checkout, follow the thread)
run together, and following starts when the row is pressed, so the transcript is
usually there by the time the click lands (`load` in
`@ai-leash/client`'s `threadStreams.ts`).

A long thread opens on its newest messages. The ones before them load a page at
a time as you scroll up, and what you're reading stays where it is.

The tabs you had open in a thread, in the side panel and for its
sub-agents, are remembered with it. They come back when you reopen the
thread, including after restarting the app. See
[Tabs are remembered per thread](./ui-shell.md#tabs-are-remembered-per-thread).

To start a separate thread, use **New Thread** and choose the project
you want to work on. You can have multiple threads for the same
project—for example, one for investigating a bug and another for planning a
feature.

For something outside any project, pick **No project** in the new thread's
project picker instead: the thread
belongs to no project, runs in your home folder and is saved like any
other (see [Threads without a
project](./ui-shell.md#threads-without-a-project)). It can be tied to a project later: ask its
agent, which moves it with the `attach_to_project` tool. Its transcript,
sub-agents and side threads move with it.

How it's stored: a projectless thread is a `threads` row with an empty
`project_root` and no `project_id`; its row has no `projectId`. `Db::open`'s backfill, which gives every other
thread a project, skips these rows, and migration v12 drops the
nameless project an empty root could get before. Attaching sets the row's
(and the rows it owns') root and project in one update
(`db::attach_thread_to_project`).

Nothing is saved for a new thread until you send its first message: it isn't
listed in the nav panel, no agent session is started for it, and its text,
model and worktree choices are dropped if you leave without sending.

AI Leash gives threads a title based on the beginning of your first
message. Some agents can provide a more specific title. The title helps you
recognize the thread in the nav panel; it does not change the transcript.

A name you give a thread stays, whatever the agent would call it, until you
clear the thread.

When you are finished with a thread, mark it **Done** to move it into
the **Done** group, pinned to the bottom of the nav panel just above
Settings (on the icon rail too). The group says how many there are and loads
them a page at a time. You can reopen it or mark
it as not done later. To remove a thread permanently, open its **⋯**
menu (it appears when you point at the thread) or right-click it, and
choose **Delete thread**. Deleting removes its transcript
and its related sub-agent records as well.

### How the lists are kept

The threads are the host's, and every window shows what the host tells it. The
topic `threads` of the [host API](../plans/unified-host-api.md) starts with every
thread that isn't done, the side threads among them, and the first page of done
ones; from then on it tells of each thread that `changed` (its whole row) or was
`removed`, and how many are `done` (`crates/core/src/thread/list.rs`). A row has
what a list or a header shows: title, project, worktree, task, what's picked for
it, whether a turn runs and since when, and how many of its sub-agents and
background terminals do. Whatever changes one of these says so once it's saved
(`list::changed`), and the row that's told is read then.

- **More done threads** come by the page (`threads.list` with the last page's
  cursor), latest first. A done thread that isn't loaded is looked up when
  something points at it (`threads.find`, which also finds a sub-agent).
- **In the window** they're in one place, `data/threads.ts`, over the pure
  `packages/core/src/workspace/threadList.ts`. Nothing polls, and nothing keeps
  a copy of a row that could go stale. The one thing a window adds is what was
  just picked and isn't saved yet (`pickChanges` in `selectionSlice.ts`), so
  what another window or the agent itself picks shows here at once.
- **What's done to a thread** is a method each (`thread/actions.rs`):
  `threads.start`, `open_side`, `pick`, `rename`, `set_done` and `delete`. A
  new thread is listed the moment you send. If the host can't start it, it's a
  new thread again, with the message back in the box and the reason above it
  (`startDraft` in `threadSlice.ts`).
- **When someone else changes what's open here** (`store/hostChanges.ts`): a
  deleted thread leaves a new one in its place, a removed project leaves the
  window with none open, and a thread that moved to another project or
  worktree takes the window along. Its open files are the new checkout's then,
  but for those with unsaved edits (`leaveCheckout` in `threadSlice.ts`).

## Board and task threads

Each project's [board](./project-board.md) is backed by its own project
thread, saved like any other thread but opened from the project's
**Board** entry in the nav panel rather than listed as a thread. Removing a project from
AI Leash (**Remove project** in its nav panel group's **⋯** or right-click
menu) deletes its board and its project thread with the rest of its
threads; its files on disk aren't touched.

A started task's thread is a normal thread, listed in its project's
group by its title (or grouped or hidden there — see the filter
beside **Projects**). Moving the task to Done marks its thread done too. Marking
the thread Done also finishes the task, with the same worktree removal and
confirmation as finishing it on the board. Marking the thread not done later
does not reopen the task. Deleting a task leaves its thread; deleting the thread
leaves the task on the board, where it can be started again.

Messages and notes from other threads are saved in a thread's
transcript with their sender, so they come back after a restart like
everything else.

## Sub-agent work

When the main agent delegates a task, the sub-agent appears in the **Sub
Agents** view for the current thread. Each task shows its description,
status, model, and how long it has been running or ran.

Select a sub-agent to open its transcript after it finishes—or while it is
still running—and review the work it performed. Its prompt, messages, tool
activity, and final result are kept so you can inspect the work later, even
after restarting the app. A completed or failed sub-agent can be deleted
from the **Sub-agents** view; a running one can be stopped.

Sub-agent threads are kept with the thread that created them.
Deleting or clearing that owner thread also removes the associated
sub-agent history.

For more about delegated work and how it appears in a thread, see
[Threads](./threads.md).
