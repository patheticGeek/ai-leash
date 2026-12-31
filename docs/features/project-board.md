# Project boards

Every project has a Kanban board for planning work as tasks. Open it from
the **Board** entry at the top of the project's group in the nav panel
(or the project's **Board** row in the command palette). It's also
[on your phone](./mobile.md#a-projects-board).

The nav panel lists the five most recently opened projects directly; any
others are behind **More projects** at the end of its project list (see
[the nav panel](./ui-shell.md)).

The Board entry opens as tabs, like any thread. The centre's first tab is
**Board**, where a thread has its Agent tab. Beside it is the **project
thread**, an ordinary thread for the whole project: use it to plan,
break work into tasks, or ask about the board. Its **Project thread** tab
starts in the right-hand side panel. Neither tab can be closed, but both
can be dragged between the centre and the side panel; if both leave the
centre, it says so and waits for a tab to be dragged back. The side panel works as it does
for any thread: open Files, a Terminal, Actions or a side thread there with
**+**, and resize or close it. The project thread always works in the
project's main checkout: the bar under its message box shows that and can't change
it, while its [branch picker](./ui-shell.md#worktree-and-branch) works as in any thread. Where
its tab is (and every other tab) is remembered per project.

The board has its own toolbar, a second bar inside the Board tab under
the tab row: how many tasks are showing and the epic filter at its start,
then **Group by epic**, the sort (named after the order it's in, such as **Newest first**),
**Tidy up**, **Epics**, **Board settings** and **New task** at its
end; Board settings appears only for projects without git. Turn off
**Settings > Board > Show tool names** for icons alone, which need less room. The top bar
keeps its Actions button and **Open in external editor** on the
Board, both acting on the project's main checkout. When the board is too
narrow for all of them (in the side panel, say), Group
by epic, Sort, Tidy up, Epics and available board settings fold into one **⋯** menu;
narrower still, **New task** shows only its **+** and the filter narrows.
The columns keep their width and the board scrolls sideways. Columns are
at least 300px wide (the kanban template's column
width) and share any extra width when the board is wider than they need,
grouped by epic or not.

## Columns

Tasks move left to right through five columns:

- **Backlog**: ideas and work that isn't planned yet.
- **Todo**: work that's ready to start.
- **In progress**: work that is being done.
- **Review**: work that's finished and waiting for you to check it.
- **Done**: finished work.

Each column's header has a status dot, the column's name, an ⓘ that says
what the column is for, how many tasks it holds, and — on Backlog, Todo
and In progress — a **+** that adds a task straight into it. Review and
Done have no **+**: tasks get there from their thread or by dragging. An
empty column says so.

A task that waits in Backlog, Todo or Review shows how many days nobody has
touched it (**30d**).

**Finish…** on Review finishes several of its tasks at once: it lists them,
those of the epic you're looking at, all ticked except the ones whose worktree
has work that would be lost.

**Backlog** and **Done**, the first and the last column, start folded: a
narrow strip showing only the name and how many tasks there are. Click the
strip (**Show Done**) to open it as a normal column; for Done the board scrolls
to its end so the column is in view. The fold icon in its header (**Collapse
Done column**) folds it back to the strip. Open, Done shows tasks finished in the last 30 days, with a **Load N older** button
at the bottom of the column for the rest. Dropping a card on a
strip moves it there, just like dropping it into the open column.

Drag a card to reorder it within a column or to move it to another one.
While you drag, the card follows the pointer and a dashed placeholder
marks where it came from. A card's menu can also move it to the end of
any other column (**Move to ▸**). The card shows a pointer cursor, since
clicking it opens it.

Drop a card on a thread's message box to [mention the
task](./threads.md#mention-a-task) there, whether or not it has a thread. The card
stays where it was.

### Tidying up

**Tidy up** in the toolbar goes through what waits in Todo and Backlog and
nobody has touched for a day or more, by epic, longest untouched first. For
each task: **Keep** it, move it **To Backlog** or **To Todo**, or **Drop** it.
Each of these counts as touching it, so it leaves the list. **Park epic** takes
a whole epic off the board (see [Epics](#epics)). Click a task to open it.

A **dropped** task is one nobody is going to do. It's in Done, marked
**Dropped**, and is an ordinary task again once you move it out of there. You
can also drop one from its card's menu or the task window. If its worktree has
work that would be lost, you're asked first, as when you finish one.

Nothing is dropped, finished or moved because of its age.

### Sorting

**Sort** in the toolbar puts every column in another order: newest or oldest
first by when a task was made, or recently updated or longest untouched first.
**Manual order** is the board's own, the one you drag cards into. While the
board is sorted you can still drag a card to another column or epic, but not to
a place within one. Moving a card within its column doesn't count as an update.

A board starts with the newest first. **Settings > Board > Default sort** changes
that for every board except those where you picked another order with **Sort**:
each of these keeps its own. Pick the default there to have it follow the
settings again.

### Keyboard

The board's cards are one tab stop: Tab goes to the last card you were on
(at first, the first card), and the next Tab leaves the cards. The columns'
own buttons (**ⓘ**, **+**, **Finish…**, the strips, a swimlane's fold) are ordinary
tab stops.

| Key | On a card |
| --- | --- |
| ↑ ↓ | the card above or below; grouped by epic, on into the next epic's row |
| ← → | the next column that has cards |
| Home End | the column's first or last card |
| Typing | the next card whose title starts with it |
| Enter | open the task |
| Shift+F10, Menu | the card's menu, which also has its **Start** and thread buttons |
| Space | lift the card: arrows move it (through empty and folded columns too), Space or Enter drops it, Esc puts it back |

A moved card keeps focus in its new place. If it's no longer shown (dropped
in a folded column, say), focus goes to a card next to where it was.

## Tasks

Click **New task** in the top bar, or the **+** on a Backlog, Todo or In
progress column's header, to add a task. A task has:

- a **title** and a **description** (Markdown),
- a **status** (its column),
- a **priority**: urgent, high, medium or low,
- a **size**: a T-shirt size from XS to XL, or unsized,
- an optional **epic**;
- optionally, an **ID** of its own and links to an **issue** and a
  **pull request** ([below](#a-tasks-own-id-and-its-links));
- optionally, **model**, **effort** and **permission** overrides
  for its thread. Anything left at **Settings default** uses Settings >
  Thread > Task thread. The model picker lists **Settings default** (with a
  note saying what Settings picks) and the enabled providers on the left,
  the browsed provider's models on the right; choosing a model also
  chooses its provider for this task.

Each task also gets a short number, such as **Task 12**, that stays with it.
Numbers aren't reused, even after a task is deleted. Writing them as plain
words keeps task numbers apart from GitHub PR and issue numbers (`#198`) when
both turn up in one sentence, such as "PR #198 for Task 114". Tool inputs
and the command palette also take `task 12`, `task-12` or `task12` in any
case. They don't take `#12` (that's a PR or issue) or a bare `12`, which
could be any number: an agent that writes one is told to write `Task 12`.

### A task's own ID, and its links

A task can have an **ID** of its own, which is then shown in place of
`Task 12`: free text of up to 25 characters, such as `ENG-482` for an issue
that came from Jira or Linear. IDs are per task, not a prefix of the board,
so one board can mix several trackers' tasks with its own. No two tasks of a
project have the same one (in any case), and none can be called `Task 9` but
Task 9 itself. The number stays underneath: `Task 12` always finds the task,
whatever it's called now.

A task can also link to an **issue** and a **pull request**: any `http(s)`
address, on any tracker or host. With an issue, the ID on its card (or `Task 12`)
is a link to it. The pull request has a button at the card's bottom right,
beside the thread's, with its number on hover (`PR #7`, or `PR` when its address
doesn't say it).
The card's **⋯** menu opens either. All three are set under **ID and links** in the task window.

AI Leash doesn't sync with trackers. An agent that has your tracker's MCP
server can: ask it to bring issues in, or to keep the two in step. The board's
tools take and return the ID and both links, so it can tell what it already
brought in.

A card shows its number, or its own ID, and size (**Task 12 · M**), a priority badge, its
title, its epic, and at the bottom right what's going on with it: a
**Start** button if it hasn't been started, and a thread
button once it has a thread, with their number when it has several. While a
thread is working, the button's chat icon has three moving dots.

### The task window

New task and a task's details are the same window. On the left are the
title, a row with the status, priority, size and epic, and the
description; on the right, the agent settings and where its thread runs.

- **New task** is the empty version. The column (and epic row) you
  opened it from is filled in; priority, size and epic start empty
  (a task with no priority gets medium). Tick **Start it right away**
  (off by default) to start the task as soon as it's created, with its
  agent settings — or the board's.
  Ctrl+Enter creates it from anywhere in the window.
- **Task details** opens when you click a card, press Enter on it, or
  pick **Open** from its **⋯** menu. Changes save as you make them, so
  there's no Save button: pick a new status, priority, size or epic in
  the field row (size and epic can be cleared with their ×), click the
  pencil to rename it or edit its description. Setting the status to
  Done finishes the task (see [below](#finishing-a-task)).
- **Threads** (details only) lists every thread that's linked to the task, with
  whether it's working (a pulsing dot and how long its turn has run), idle or
  done, **Stop** while it works and **Open thread**. While none works on the
  task, **Start** starts a new one straight away with the settings in the side
  rail.
- The **Agent** settings can be changed while the task can be started. After
  that they show what its thread actually runs with, unless it has several —
  change those in the thread itself. The model picker also offers each provider's default, and
  effort and permission choices follow the selected provider.
  **Checkout** says "Created on start" until then, and
  afterwards names the worktree and its current branch, each with a copy
  button (the worktree's copies its full path).
- **ID and links**: the ID, issue and pull request save as you leave each
  field (or press Enter; Escape puts it back). A link that isn't a full web
  address says so and isn't saved, and an ID another task has is refused.
- **Delete task** (bottom left, or the **⋯** menu) asks first. Deleting a
  task keeps its thread, worktree and branch.

Clicking outside the window (or Escape) closes it. If you've typed a new
task, or are partway through editing a title or description, it asks
**Discard changes?** first; **Cancel**, **Close** and the × close it
straight away.

There's no separate full-page view of a task.

## Planning by chatting

Agents can work the board too — see
[Tools](./tools.md#plan-and-track-work-on-the-board). In the project thread
(or any thread), ask for something like "break the settings rework into
tasks" and they're added to the board, with epics, priorities, sizes and
the agent each should start with if you ask for them. You can ask the
project thread to start tasks as well, optionally naming the agent, model
and effort to use.

Which board tools an agent gets depends on its thread:

| Thread | Board tools |
| --- | --- |
| Project thread | all of them |
| A task's thread | all but `start_task` |
| Plain thread | all but `start_task` |
| Side thread | `list_tasks` and `read_task` only |
| Sub-agent | `list_tasks` and `read_task` only |

Every thread but a sub-agent also gets `send_message`, `list_threads` and
`read_thread`, a thread without a project too (see [below](#messaging-between-threads)).

Only the project thread starts tasks, because a task it starts reports back
to it. Any other thread that wants a task started asks the project thread with
`send_message`. A task's thread keeps its own task up to date (its
description as it learns, then status Review). On other tasks it only adds
links or dependency notes, and anything bigger goes to the project thread. A
sub-agent only reads the board. If an agent calls a board tool its thread
wasn't given (a name it remembers from earlier, say), the call is refused
with a message saying which thread can do it.

`list_tasks` leaves out the tasks of parked epics, saying how many there are,
unless it's asked for that epic. It lists 50 tasks at a time (`limit`, at most
200), open ones first and then done ones, the latest finished first. When there
are more it says how many match and which `offset` shows the next.

## A thread's tasks

A thread can work on several tasks, and a task can be in several threads.
They're all equal, whether the thread was started for the task or was there
already and took it on. Starting a task links it to its new thread. An agent
links others to its own thread with `link_tasks`, when it takes them on. Tasks
that a thread only adds to the board aren't linked, or a thread used for planning
would collect them all; none can be linked to the project thread.

You can change them too: **Linked tasks…** in a thread's **⋯** menu in the nav
panel lists the board's open tasks to tick. Hovering the thread shows which it
has; click one to open it on the board.

On the board, a card shows that one of its threads is working, and has a button
that opens its thread. With several, the button has their number and opens the
task, whose window lists them all: those that aren't done first, each with how
it's doing, **Stop** and **Open thread**. A task can be started, in a new thread,
while none that isn't done is linked to it.

## Starting a task

Click the **▶ Start** button on a card that hasn't been started (or
**Start** in its details, which skips the questions below and uses the
task's settings). Pick the agent, model, effort and permission its
thread should use — prefilled from saved task settings and otherwise
Settings > Thread > Task thread — and whether to open its thread straight away. Then click **Start**. With no effort picked,
the native agent uses an effort that fits the task's size: XS and S low, M
medium, L and XL high.

Starting a task:

- gives it a thread of its own, listed under **Threads** and titled with the task's title — the agent's own name for the
  thread (an ACP `session_info_update` title) doesn't replace it;
- in a git repository, creates a worktree on a new `task/<number>-<title>`
  branch (`task/ENG-482-<title>` for a task with an ID of its own), off whatever the project's main checkout has checked out, and
  runs the thread there — so several tasks can be worked on at once without
  touching each other or your main checkout;
- moves it to **In progress** and sends the task — its title, priority,
  size, epic, links and description, nothing else — as the thread's first
  message. Where and how to work comes from the agent's standing
  guidance instead, so the two don't repeat each other: it's Task N, in
  its own worktree on its own branch (commit its work there), to keep the task's
  description current and set it to Review (never Done) and summarise what
  it changed (to the project thread, if the project thread started it; see
  [below](#messaging-between-threads)), to touch other tasks only for links
  or dependency notes, to report blockers to the project thread and to put
  out-of-scope work on the board. For the native agent
  that survives compaction; an external agent also gets it ahead of its
  first message (see [What the agent is told about its
  thread](./context-and-memory.md#what-the-agent-is-told-about-its-thread)).

A started card has a thread button that opens its thread. The thread is a normal
thread: you can read along, answer questions, approve tool use and
send messages of your own.

## Messaging between threads

Threads talk to each other with `send_message`: the project thread, task
threads, side threads and plain threads can all message one another. Nothing is
ever forwarded on its own. A thread only hears from another when that thread
sends it something, and a thread's own replies only reach you. The receiver
is woken to act on the message, and an answer is just another
`send_message`. Each message says who sent it and what to send an answer
to, so the receiver knows to reply that way.

`send_message` takes `to`:

- `"project"`: the sender's project thread.
- A task's ID or number (`"ENG-482"`, `"Task 12"` or `"task-12"`): a started task's thread in
  the sender's project. A bare `12` or `#12` is refused, since it could be
  any number or a PR. (A bare number that is a thread's handle, since a
  handle can be all digits, goes to that thread.)
- `"main"` (or `"parent"`): from a side thread, its main thread.
- A thread's handle (the start of its id) or its exact title, from
  `list_threads`. A title more than one thread has is refused, with each one's
  handle to use instead.

`"project"`, task numbers and titles only match in the sender's own scope:
its project's threads (for a thread without a project, the other threads without
one) and its own side threads. A handle reaches those first, then any other
thread `list_threads` can show, in another project or in none. So a thread in
another project is always addressed by its handle, since `"project"` or
`"Task 12"` would mean the sender's own.

`list_threads` lists one scope at a time, set by its optional `scope`:

- `"project"`, the default: the threads in the caller's project. A thread
  without a project has none, so for it the default lists the other threads
  without a project, and an explicit `"project"` is refused with the other
  scopes and the known project names.
- `"no_project"`: threads without a project.
- `"side"`: the caller's own side threads. No other scope lists them, so the
  other scopes end with a line saying how many it has.
- Anything else names another project, by its name (any case) or its root
  path, and lists its threads, its project thread and started task threads
  included. An unknown name is refused with the known project names, and a
  name more than one project has with each one's path.

Each line gives the thread's handle, what it is (the project thread, Task 12's
thread, a side thread, a thread), its title, and what to pass as `to`. A thread in
another project, or without one when the caller has a project, also names
where it is (`in project "name"`, `(no project)`), and its `to` is always
its handle. The tool's description tells the agent to mention a thread in a
reply as `@thread:<handle>`, plain text rather than code, which the app
shows as a chip. A message across projects says so too: the receiver reads
**Message from the thread "title" in project "name"**, and the reply address it
is given is the sender's handle, which works from its side.

`read_thread` reads another thread's transcript. Its `thread` takes anything
`to` takes and resolves it the same way (`messaging::recipient`), so a
thread in another project is read by its handle. It returns a header (title,
a line saying to mention it in a reply as `@thread:<handle>`, written as plain
text so the app shows a chip, kind, project, task status, last activity, whether it's mid-turn, and the
`to` to message it by) and then the transcript from `db::load_messages`:
user messages without their mentions trailer, the agent's text, messages
and notes from other threads, and one line per tool call. Tool outputs and
thinking are left out. The transcript is paged by lines like
`read_sub_agent`'s (`offset`, `limit` defaulting to 2,000), and the header
repeats on every page (`board/read_thread.rs`). It's read-only, so it never
needs approval.

`read_thread` also reads a sub-agent, which `to` never reaches: when nothing
else matches, `messaging::readable` looks for a sub-agent's thread by
its handle or full id (not its title; a sub-agent isn't on any list). Its
header gives its kind as **sub-agent of** its owner thread, named the way
that thread's messages are labelled, and its user messages read **From its
owner**. In place of the `to` line it says only its owner can message it,
with `message_sub_agent`; to the owner itself, it gives the
`sub_agent` (its handle or id) to continue it with. `send_message` still refuses a
sub-agent, saying so by name rather than as a thread nobody has.

Sub-agents get none of these tools: a sub-agent only answers the thread that
spawned it, with its final reply (see [Sub-agents](./threads.md#sub-agents)).

A message from another thread shows on the right of the transcript as one
line, **Message from** and its sender: click the sender to open its thread,
or the rest of the line to read the message. Ask the project thread things
like "tell Task 12 to use the new API" or "what's Task 9 waiting on?".

The board records who started each task. A task the project thread started
(`start_task`) reports back to it: when it's done, its thread sets the task
to Review and sends the project thread its summary with `send_message`, then
ends its own reply with one line instead of a second summary (its
wrap-up rule says so too, in place of the usual "end with a short
summary"). Nothing in the task's thread shows which kind it is: there's no
state to change. A task you start yourself, from the board, is
yours: its thread summarises in its own transcript and only messages the
project thread if it's blocked or needs a decision. Either kind can be
messaged by the project thread at any time, and answers it with
`send_message`. Sending in a task's thread, or stopping it, changes nothing
about this.

A message to a busy thread waits until its current turn ends, and is
delivered once.

So two agents can't keep answering each other forever, a thread that's had
8 messages from other threads in a row, with nothing from you in between,
gets further ones as notes instead. Writing in that thread resumes it.

### Projects that aren't git repositories

Without git there are no worktrees, so a task's thread runs in the project's
one checkout. To keep tasks from changing the same files under each other,
only one task can be in progress at a time there. If you'd rather run
several anyway, open the board settings (the gear in the top bar) and turn
on **Allow several tasks in progress at once**. This option is only shown
for projects without git.

## Finishing a task

Drag a task to **Done** or set its status to Done when you're happy with it.
That closes the threads linked to it that have no other open task: they're
stopped if they still work, and marked done. A worktree that was made for one
of them is removed with it, unless another open thread works there;
for one you picked,
[you're asked](./threads.md#marking-a-thread-as-done). Actions, terminals and
background commands that still run in the worktree are stopped first. The
branch is kept, so its commits stay reachable; merge or delete it as you
usually would. A worktree that isn't the task's own, or that another thread
still works in, stays (see [Switch to another
worktree](./tools.md#switch-to-another-worktree)).

A thread that still works on other tasks isn't closed with the first of them:
it goes on, with its worktree, until the last is done. An agent that sets a task
to Done from its own thread doesn't close that thread.

Marking a thread done lists its unfinished tasks, to finish those you tick with
it: the ones in progress or in review are ticked, unless their worktree has work
that would be lost or one of their threads has something to clean up. The others
stay as they are.

If the worktree has uncommitted changes, or commits that aren't on any
other branch, AI Leash asks before removing it, saying how many there
are and naming the first few. Choose **Remove worktree** to go ahead, or
**Keep it open** to deal with them first; the task then stays where it
was.

If a thread that's closed with it has something to [clean up](./threads.md#cleaning-up-after-a-thread),
such as an extra worktree or a test table, you're asked about that first,
whichever way you finish it. An agent that moves a task to Done isn't asked:
it's refused, with what's in the way.

## Board settings

**Settings > Board** has how every board looks on this computer: its
**Default sort** ([Sorting](#sorting)), and **Show tool names**, on unless you
turn it off, for the names beside the icons in the board's toolbar.

In a project without git the toolbar also has **Board settings**, that
project's own: whether several of its tasks may run at the same time in the
one folder they share.

## Epics

Epics group related tasks. **Epics** in the top bar lists them in three
groups, those something happened to last first, each with how far it is
("3 in review · 2 to do · 11 done") and when one of its tasks last changed:

- **Active**: on the board.
- **Parked**: off the board for now. **Park** an epic and its unfinished tasks
  leave the board with it, those in Review too; **Resume** brings them back.
- **Finished**: it has had tasks and none is open. That happens by itself, and
  so does coming back once a task is added.

Only active epics are in the epic menu, in the lanes and offered for tasks.
**Finish 3 in review…** finishes several of an epic's tasks in Review
(see [Columns](#columns)). A row's **⋯** menu has the rest: **Show only this
epic**, **New task**, rename, recolour (one of eight colours) and delete.
Deleting an epic keeps its tasks; they just have no epic afterwards.

Use the epic menu in the top bar to show one epic's tasks, or only tasks
with no epic. **Group by epic** (the toggle next to it) splits the board
into one lane per epic, with **No epic** last. While the board is
[sorted](#sorting) the lanes are too: the epic whose task comes first is on
top, so with **Recently updated** that's the one last worked on. The lanes
share one row of column headers that stays pinned while you scroll down. Each lane starts
with a header row across the whole board, set off from the lane above by
a divider: the epic's name (in its colour) and how far it is.
The name stays pinned on the left while you scroll the board sideways.
Click the chevron next to it to collapse or expand that lane; this is
remembered per epic. Cards in a lane don't repeat the epic's name.
Dragging a card into another epic's lane moves it to that epic.
With a column folded, its header cell is the strip and each lane's cell of
it is a narrow empty track (still a drop target: the card goes to the column
and to that lane's epic). A lane with no
cards to show (after the epic filter; a folded column shows none) is
hidden; a Done cell that only offers **Load older** doesn't count. If
that hides every lane, the board shows its plain columns instead.

The epic filter, Group by epic, the sort and whether Backlog and Done are open are
remembered per project
(`useBoardViewPrefs`, under the `boardViewPrefs` localStorage key), so
each board comes back as you left it after switching boards or
restarting. Once the epic you filtered by is finished,
parked or deleted, the filter falls back to All epics. **Load older** is kept per project
only for the session; a restart loads recent done tasks again.

## How it's built

The board is `BoardView` in `packages/ui/src/board/` (`@ai-leash/ui/board`):
the toolbar, columns, swimlanes, cards, dragging and keyboard, from plain
data and callbacks. The desktop's container is
`features/board/BoardTab.tsx`: it loads the board, remembers its layout
(`useBoardViewPrefs`, `useCollapsedLanes`), says which threads are working
(`useWorkingThreads`), makes the moves, takes a dragged card's task to
the composers (`taskDrag`) and opens the dialogs, which are still in that
folder. The phone's is `BoardScreen` in `packages/ui/src/mobile/`, one column at a
time, with the same cards, epic filter and lanes. Both apps follow the topic `board`
and change it with the `board.*` methods of the host API, and move a card with
`moveTask` (`@ai-leash/client/board`). Who would work on a task is the host's to say
(the topic `composer`, asked for a task). Column order, labels, the sorts (`sortTasks`) and where a moved card lands (`placeTask`) are
`@ai-leash/core/board`. Sorted, a column is one drop target as a whole
(`createKeyboardDrag` in `boardDrag.ts`).

The board is the Astryx `kanban-board` template (`BoardView.tsx`)
without its header row: the template's toolbar is merged into the
window's top band, so the board has one bar of chrome, not two.
The board's toolbar is the template's own header: a `LayoutHeader`
(divider, padding 4) holding a `Toolbar` ("Board actions"), with the
count `Badge` and a `secondary` sm epic `Selector` as its start content,
and a sm `ToggleButton` for Group by epic, the `SortMenu`, ghost sm Tidy up (`TidyUpDialog`), Epics and Board
settings `Button`s (all icon-only without `boardToolNames`) and the `primary` sm New task as its end. How much
fits follows the board's own width: `useBoardFit` (`boardFit.ts`)
watches the board's `Layout` with a `ResizeObserver` and `fitForWidth`
picks `wide` (everything, from what `wideMinFor` says: more with the tools' names than with icons alone), `narrow` (≥440px: the tools
become one `MoreMenu`, Group by epic a ✓ item and Sort a submenu) or `tight` (New task an
icon-only `IconButton`, the filter narrower). Measuring the board rather
than the toolbar's free space means compacting the controls never
changes the width it's judged by, so it can't flip back and forth; a
hidden board measures 0 and keeps its last fit. A `VisuallyHidden` `h1`
"Tasks" names the board for screen readers.
Then muted column `Card`s in a row that scrolls sideways, filled with
`columnFill` (a `color-mix` of `surface` and `muted`, so a column against
the side panel's edge doesn't share its colour). Each is at
least `COLUMN_MIN_WIDTH` (300px) and grows to share spare width; the
swimlane grid uses the same `minmax(300px, 1fr)` tracks, with a
`min-width` of the columns plus gaps so it scrolls rather than
squeezing them. Folded, a column is a `ColumnStrip`: a muted `Card`
`spacing-12` wide holding one ghost `Button` (`aria-expanded`, count
over a `writing-mode: vertical-rl` label) that's also a dnd-kit
droppable; in the swimlane grid its track is `spacing-12` too, counted
in the grid's `min-width`. Open or not is the per-project `showBacklog`
and `showDone` prefs. Cards (`TaskCard.tsx`) are `Card`s with a priority
`Badge`, a `Heading` title, an epic `Token` (`TaskMeta.tsx` maps the
epic's stored hex colour onto a Token colour) and the `RowFrame` ⋯ menu. Swimlanes
are one CSS grid with one column per status. Its first row, the column
headers, is `position: sticky; top: 0`. Each lane is then a header row
spanning every column (`grid-column: 1 / -1`: a `Divider` and the epic
`Token`, progress and collapse button), followed by that lane's muted cells,
one per column. The header's content is `position: sticky; left:
spacing-4` inside the scroller, so the epic name stays in view while the
columns scroll past. The scroller itself has no padding, so the sticky
header row pins flush to its top edge and carries the gutter inside it.
Collapsed lanes are stored in `LS_KEYS.boardCollapsedLanes` as
`projectRoot` + lane key (the epic id, or `none`).

The board and the counts in the nav panel's cards and the command palette
come from the host ([one host API](../plans/unified-host-api.md)), in
`crates/core/src/board/mod.rs`. The topic `board` has a project's tasks in
their columns' order, its epics and its settings, and tells all of it again
when any of it changes, by whoever: the window, an agent or another client.
Which tasks a thread works on is the table `thread_tasks`
(`db/thread_tasks.rs`), told with the thread as `linkedTasks` and changed with
`threads.link_tasks`; a board task has them as `threads`
(`db::threads_on_board`). `tasks.thread_id` only says which thread was made for
the task, for its worktree and its agent's instructions.
`board.finish_tasks` finishes several tasks at once, leaving those that would
lose work or leave something to clean up unless they're in
`confirmedTaskIds`; `board.check_finish` says beforehand which those are, and
`lifecycle::Unfinished` is what's checked for one.
The topic `boards` has every project's counts. In the window,
`data/board.ts` keeps both in the query cache. A board leaves out its tasks'
descriptions and picked agents, which can be long: `board.task` has them, and
the task window asks for that task again whenever its board changes. A dropped
card is in its new place at once, and goes back if the host refuses.

Drag and drop is still dnd-kit (`PointerSensor` with a 6px threshold, so
a click still opens the card; `closestCorners`; one `SortableContext`
per column or lane cell). Its `KeyboardSensor` starts on Space only, since
Enter opens the card, and moves by the board's own order
(`nextDropTarget` in `boardDrag.ts`) rather than by geometry, which would
skip a tall empty column. `useBoardGridFocus` is suspended while a card is
lifted. The card being dragged stays in place as the
template's ghost, and `DragOverlay` shows a copy on `elevation="high"`.

Showing the board again after a thread switch costs mostly WebKit
restyling every element it has, so the board keeps that count down. A
card leaves out its ⋯ menu and its buttons' tooltips until it's hovered or
focused (`RowFrame`'s `isRevealed`; Astryx renders both even while closed,
half a card's elements), showing a plain `…` button that looks the same in
the meantime. Its right-click menu mounts on first open. dnd-kit's
transform is on an element outside the `RowFrame`, so a drag re-renders
only that, and the `ContextMenu`'s anchor moves with its card. The board's
dialogs mount when first opened (`useHasOpened`) and stay mounted so they
can animate shut. A recently opened board stays mounted across thread
switches, like a thread (see [UI shell](./ui-shell.md)).

The project thread's tab is its own kind, `projectthread`
(`ProjectThreadTab.tsx`): a keep-mounted `ThreadView` for the board thread,
compact while it's in the side panel. `isPinnedTab` keeps it (and the
primary tab) from closing, and `moveTab` lets both go to either area
(`canLeaveCentre`: a thread's Agent tab is the only one held to the
centre). With no tab left in the centre, `CenterPanel` shows an empty
state asking for one to be dragged back. `openThread` passes a board
thread's saved tab state through `withProjectThreadTab`, which adds the tab to
the side panel, selected, whenever it's missing (a new board, or tabs
saved before this layout). `TabStrip` titles the primary tab **Board**
(the `SquareKanban` icon) on a board, and shines the project thread's tab
instead while its turn runs. Its portal is keyed on `viewEpoch` like the
primary tab's, since every board shares the tab id.

The task window is one design in three states — new, not started,
started — built from the Astryx `DialogFormDialog` block with the
`work-item-detail` template's content inside (`taskModal.tsx` in
`packages/ui/src/board/`, where all the board's dialogs are): a
1120-wide `Dialog` (default `purpose`, `maxHeight` 85dvh) holding a
`Layout` with `DialogHeader`, `LayoutContent`, a 320px `LayoutPanel`
rail with a divider, and `LayoutFooter`. The field row is label-less
`Selector`s (status with its column's `StatusDot`, the priority `Badge`,
size, the epic `Token`). `NewTaskDialog.tsx` is the empty, editable
state; `TaskDetailsDialog.tsx` the other two, saving each change as it's
made. Each view takes data and callbacks; the file of the same
name in the desktop app's `features/board/` is the container that asks
the host. Its threads' live state is from their rows (`useThreadRows`).

`AgentFields.tsx` renders start-time agent pickers (`StartAgentFields`) as
a `MetadataList` of label-less ghost `Selector`s. In the task window
(`TaskAgentFields`), its model, effort and
permission overrides are the composer's three pickers in the same
`MetadataList` rows as the read-only `TaskAgentSummary` and the Checkout:
each at its content width, pulled back by the ghost button's padding so
its icon lines up with the other rows' values, in a shrinkable grid track
so a long model name truncates; **Settings default** uses the task-thread
values from Settings. `TaskAgentSummary` is the read-only
version a started task shows. Board settings only cover parallel tasks
in a shared checkout. The finish confirm (`FinishTaskDialog`, driven by
`useFinishTask.tsx`) and the
delete confirm are `AlertDialog`s.

The Epics dialog's list is a tree with one tab stop (`useRowList` + `RowFrame`), ← →
fold its groups (which epic is in which: `epicState`, `@ai-leash/core/board`). Enter
on a row edits its title (Enter saves, Escape puts it back), and Shift+F10
opens its menu, which has all it can do. The
buttons on the row are for the mouse.

The task window, start dialog, board settings and epics dialog close on
a backdrop click through `useDiscardGuard` (`@ai-leash/ui/primitives`), which asks
"Discard changes?" only while they hold unsaved input: New task compares
its draft with the empty one, Task details hears from its title and
description fields whether an edit is open and changed, and the start
and board-settings dialogs compare against a snapshot taken when they
open (`isEdited`, which ignores key order and unset values). See
[Dialogs](./ui-shell.md#dialogs).

## In the nav panel

Each project's **Board** entry shows a spinner while the project thread is
working (task counts are on the board itself, not in the nav panel). Threads that work on a task appear in the same project group
(hover one for its tasks). A thread is called
by its title alone everywhere; a search for `Task 12` or a task's own ID
still finds the threads that work on it. Use the filter button beside **Projects** to choose how
they're listed:

- **Mixed in**: task threads are mixed in with the rest, most recent first.
- **Grouped at the top**: task threads come first in each project.
- **Hidden**: only other threads are listed. Open a task's thread from its card
  instead.

The same menu can show a **Flat list** instead of project groups: each
project's board is then a row of its own under **Projects**, named after the
project, and every thread (task threads included, unless
hidden) is in one **Threads** list below, most recent first. **Grouped at the
top** then puts all task threads at the top of that list. Both choices are also
in **Settings > Thread**.

Removing a project from AI Leash (**Remove project** in its nav panel
group's **⋯** menu) also deletes its board. Its files on disk aren't
touched.
