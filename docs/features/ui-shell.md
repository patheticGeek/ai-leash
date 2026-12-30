# The AI Leash workspace

AI Leash's workspace has three main areas:

```text
+----------------+----------------------------+----------------------+
| Threads        | Thread                     | Tools and files      |
|                |                            |                      |
|                |                            |                      |
+----------------+----------------------------+----------------------+
|                |                            |                      |
+----------------+----------------------------+----------------------+
```

The nav panel runs the full height of the window. A development or
pull-request build shows a **DEV** or **PR** tag at the top of the nav panel,
beside the collapse button, so it's never mistaken for a release. The window
has no title bar of its own. The thread area and the right-hand panel each open with their own
top band, the same height and with one line under both, so together they
read as a single bar along the top of the window, the **top bar**:

```text
+------------+----------------------------------------+---------------------------+
| nav panel  | Agent  sub-agent   Actions  Open  panel | Files  Terminal  +  _ [] x |
+------------+----------------------------------------+---------------------------+
```

The thread area's band holds its tabs (see [The thread area](#the-thread-area)),
then, at its right end: the quick-run control for [Actions](./actions.md); an **Open in external editor** button (see
[Open in external editor](#open-in-external-editor)); and the side-panel
toggle (see [Opening and closing the panel](#opening-and-closing-the-panel)).
The right-hand panel's band holds its tabs, its **+** button and the window
controls. With the panel closed, the window controls move to the end of the
thread area's band. Drag either band's empty space to move the window. The
[command palette](#command-palette) has no button here; it opens from the
nav panel's **Search** button or **Ctrl+K**.

A project's Board entry opens tabs like any thread: **Board** first in the
thread area, and the **Project thread** tab in the right-hand panel (see
[Project boards](./project-board.md)). The board keeps its own toolbar
inside its tab, under the band, so it goes wherever the tab goes. The
band keeps its Actions button and **Open in external editor** there, both
acting on the project's main checkout, and the side-panel toggle works as
on any thread. The center of the window is
where you work with the agent. The panel on the right contains
project tools such as files and terminals.

### Collapsing the nav panel

The arrow button beside the logo at the top of the nav panel collapses it to a
narrow strip of icons: Search, New thread, Add project, a threads icon for
threads with no project (when there are any), a folder for each project,
Done and Settings. Point at (or click) a project's folder to open a menu with
its **Board** and threads; Done works the same way. While it's collapsed, the same
button sits at the start of the thread area's band, before its tabs; click it
to expand the nav panel again. Point at either button for a tooltip naming it
and its shortcut ("Collapse nav panel (Ctrl+B)" / "Expand nav panel (Ctrl+B)"). The nav panel's width and whether it's collapsed are remembered,
including after a restart. Drag the nav panel's edge to resize it.

## Choosing a project and thread

The top of the nav panel is one compact line: **Search** (**Ctrl+K**, or
**Command+K** on macOS), an outlined button filling the line that opens the
[command palette](#command-palette), then two outlined icon buttons: **New
thread** (**Ctrl+N**, or **Command+N** on macOS), which starts a new thread in the current project
(or with no project, when none is open; see
[Threads without a project](#threads-without-a-project)), and **Add
project**, which asks for a folder to add. Hover an icon for its name.
In the collapsed strip the three are icons stacked like the other rows. Below them, **Threads** lists your
open threads without a project, when there are any, and **Projects** lists one
group per project. A group's first row is the project itself, with a folder
icon and its name: click it to open that project's
[board](./project-board.md) and project thread (it's highlighted while
that's open, and you can drag it onto a message box to mention the project
thread). It shows the project thread's working status; task counts stay on
the board. Under it are the project's threads, most recent first. Each is one line with
  its title; a thread started for a board task shows just the task's title,
  without its number, to save room. Point at a thread to see a card with its
  full title, project, worktree (or project checkout) and branch, what it's
  waiting for if anything, and the [tasks it works
  on](./project-board.md#a-threads-tasks), each of which opens on the board. Pointing at a project's row (grouped or in the flat
  list) shows a card for the project the same way: its name, what its
  project thread is doing or waiting for, its folder and current branch,
  how many open threads it has, its board's tasks by column (**2 in progress
  · 1 in review · 4 todo**; Done left out), when the project thread last
  replied, and the project thread's **Cost** (its own, its sub-agents' and
  its side threads', as on a thread's card). Pointing at its threads shows
  theirs instead.

To fold or unfold a group, point at the project's row: its folder icon turns
into a chevron (pointing right while folded, down while open); click the
chevron. From the keyboard, focus the row (the chevron shows then too) and
press **Right arrow** to unfold or **Left arrow** to fold.

A project row's **⋯** menu (point at it, or right-click it) has **Mention in
thread**, once its project thread exists and while its board isn't the one
open, and **Remove project**. To remove a
project, choose **Remove project**. After you confirm, the
project is removed from AI Leash and its board and threads are
deleted. The project's files on disk aren't touched; add the folder again
with **Add project** to start afresh.

At most five projects are listed directly: the five you opened most recently
(opening a thread, the Board or a new thread in a project counts), always
including the one you're in. The rest are tucked behind **More projects** at
the end of the list, most recent first; opening one from there brings it up
into the list and the least recently opened one moves behind **More
projects** instead. Threads without a project have their own section and
never count toward the five; while one is open, no project is "the one
you're in". Attaching such a thread to a project counts as opening that
project. The listed projects keep their usual order (the order
you added them), so moving between them never reshuffles the list. The
recency is each project's last-opened time in the database
(`projects.last_opened_at`); the rule is `splitNavPanelProjects` in
`packages/core`. **More projects** and the Done group's **Show
all**, **Show more** and **Show less** are a size smaller than the rows so they don't read as
another project. The app remembers which groups you folded, including after a
restart. The active entry is highlighted.

The project list itself is kept by the backend, in the database: the folders
you added, in their order (`projects.list_position`), then any other project
that has a thread (`crates/core/src/projects.rs`). The window follows it
(the host API's `projects` topic, `data/projects.ts`), and a paired phone lists the same projects. Up to 0.2 the
window kept the list in its own storage; it hands that over once, the first
time it starts.

The filter button beside **Projects** chooses how threads are listed:

- **Threads**: **Grouped by project** (the default) lists them as above.
  **Flat list** lists every open thread in one **Threads** section, most recent
  first, whatever its project; point at a thread to see its project.
  **Projects** then lists one **Board** row per project, named after the
  project, with its **⋯** menu.
  However many threads there are, **Projects** keeps room for about three
  rows (or all of them, if there are fewer; **More projects** counts as a
  row) and scrolls inside it; **Threads** takes the rest of the height. In
  code: `projectsMin1`–`projectsMin3` in `NavPanel.tsx` (`packages/ui/src/nav/`), a grid row minimum
  of that many `--size-element-md` rows plus the list's `--spacing-0-5`
  gaps.
- **Task threads**: mixed in with the rest, grouped at the top (of each
  project, or of the flat list), or hidden.

The button is highlighted while either is changed from its default. The same
two choices are in **Settings > Thread**.

To add another project, click **Add project** and choose a folder. You can
then open one of its existing threads from the nav panel or start a new
thread in that project with **New thread**.

### Project icons

A project shows its own icon in the nav panel, where the folder icon would
be (its group's row, its row in the flat list, its icon on the collapsed
strip), when its folder has one. AI Leash looks for it when you add the
project, and again for every project once each time the app starts, in the
background, so startup doesn't wait on it (`project_icon::refresh_all`,
started from `lib.rs`'s setup). That picks up an icon added, replaced by
one earlier in the order below, or removed since the last start; when any
changed, the nav panel hears of it with the project list. Editing
the icon file itself shows on the next start too, since the image is read
fresh each run. A project with no icon keeps the folder.

It takes the first of these that is a file (`ICON_CANDIDATES` in
`project_icon.rs`): `favicon.svg`, `favicon.ico`, `favicon.png`, the same
three under `public/`, `app/favicon.ico`, `app/favicon.png`, `app/icon.svg`,
`app/icon.png`, `app/icon.ico`, `src/favicon.ico`, `src/favicon.svg`,
`src/app/favicon.ico`, `src/app/icon.svg`, `src/app/icon.png`,
`assets/icon.svg`, `assets/icon.png`, `assets/logo.svg`, `assets/logo.png`
and `.idea/icon.svg`. Failing those, it reads `index.html`,
`public/index.html`, `app/routes/__root.tsx`, `src/routes/__root.tsx`,
`app/root.tsx`, `src/root.tsx` and `src/index.html` for an icon link: a
`<link rel="icon" href="…">` tag (`rel="shortcut icon"` too) or route
metadata such as `{ rel: "icon", href: "…" }`. The `href` is looked up in
the project, then under `public/`; a remote or inline icon, a path that
leaves the project or a file that isn't an image (SVG, ICO, PNG, JPEG,
WebP, GIF) doesn't count.

What it found is kept on the project's row (`projects.icon_path`, relative
to the root, and `icon_checked_at`, unset until a project is first looked
at), told with the project list (`iconPath`) and read as a `data:` URL with
`projects.icon` (`useProjectIcon` in `data/projects.ts`).

### Threads without a project

Not every question belongs to a project: a general question, something
about your system, a quick lookup. **No project**, the first entry in the
new-thread screen's project picker, starts a thread that belongs to no
project. So does **New thread** when no project is open (on the
start screen too), and finishing the first-launch setup lands on
such a new thread. It runs in your home
folder and gets only your global instructions, memory and skills: no
project `AGENTS.md`, project memory, Actions or board, and no worktree and
branch bar. The Actions tab says so.

In the grouped layout these threads are listed in their own **Threads** section
above **Projects** (shown only while there are some; at most a third of the
window tall, scrolling past that). In the flat layout they're in the one
**Threads** list with **No project** in place of a project name. **New
thread** (**Ctrl+N**) from such a thread starts another one.

If the conversation turns to a project, ask the agent to attach the thread
to it: it has an `attach_to_project` tool (see
[tools.md](./tools.md#tie-a-thread-to-a-project)) that ties the thread to a
project you already have, by name or folder, or adds a new project from a
folder. The thread then moves under that project in the nav panel straight
away, and works like any thread there from the agent's next turn.

Threads that you have marked as done move into the **Done** group at
the bottom of the nav panel, which starts folded and shows how many there are.
Click it to open it and see the most recent ones (**Show all** lists the rest; with
more than a hundred, **Show more** loads them a page at a time), and use a
thread's menu to mark it as not done. A done row is the same row as an
open one — the same title, hover card and reply age — only quieter, and always one line.

A thread whose agent left something to
[clean up](./threads.md#cleaning-up-after-a-thread) says so in its hover card,
and has **Cleanup…** in its menu.

The nav panel's text has a clear hierarchy without any bold, in three tones
and two sizes: open thread and task titles are the brightest text at rest
(a soft white short of primary, 14px; primary when hovered or opened); project names, Board, the menu rows and Settings sit
behind them in the secondary tone at 14px; section titles (**Projects**,
**Threads**) are secondary at 12px, labels over their lists; reply ages, the
Done count, the flat layout's project · branch line, **More projects** /
**Show all** and done threads are in a third, muted tone (halfway from
secondary to disabled), metadata at 12px. The theme colours every nav panel
row alike, so the thread rows and metadata set their tone themselves
(`threadTitle`, `rowLabel`, `muted`, `doneTitle` in `packages/ui/src/nav/tones.ts`). Each thread has a **⋯**
menu that appears when you point at it (or right-click it), with **Mark as
done**, **Mention in thread** (puts a mention of it into the message box you
used last; not on the thread you have open) and **Delete thread**. Titles use the whole row; while you
point at a thread, its **⋯** appears after its timer, which stays whole and
clear of the button; only the title gets shorter. **Settings** sits at the bottom of the
nav panel, with **Done** pinned just above it. The **Projects** and **Threads**
titles stay in place; only the lists under them scroll, with a fade at an edge
while there's more out of view that way.

### The nav panel from the keyboard

Tab stops once per section, not once per row: the top line's buttons, the
**Threads** list, the filter button, **Projects**, **Done**, **Settings**. Tab
enters a list at the open thread (else the row you were last on, else the
first). Inside it:

- **↑ ↓**, **Home**, **End**, **Page Up**, **Page Down** move between rows;
  typing a title's first letters jumps to it.
- **→** unfolds a project or **Done**, then goes to its first row; **←** goes
  back to the project, then folds it.
- **Enter** or **Space** opens the row (a project's opens its board; **Done**
  folds or unfolds).
- **Shift+F10** or the **Menu** key opens the row's **⋯** menu; **Esc** closes
  it and you're back on the row. Deleting a thread moves you to its neighbour.

In the collapsed strip the icons are one stop, with **↑ ↓** between them.
**Enter** on a folder opens its threads, which you move through the same way;
**Esc** goes back to the folder. In code: `NavPanel` in `@ai-leash/ui/nav`,
filled by the container `app/NavPanel.tsx`; each row's live data (timer,
branch, hover card) comes from its own container in `app/navRows.tsx`.

When a newer GitHub release is available, an **Update available** button appears
directly above **Settings**, in green so it's noticed. It checks GitHub on launch and every four hours
afterward (using the public releases API at
`/repos/patheticGeek/ai-leash/releases`), stays hidden when the check
fails or the app is current, and opens the website's
[download page](https://ai-leash.pgd.sh/download) (not the specific release the
check found) in the system browser; AI Leash never downloads or installs updates
itself.

Each app has its own releases in the repo, tagged and titled
`desktop-v<version>` by `.github/workflows/build-desktop.yml` and
`android-v<version>` by `build-android.yml` ([the phone app](./mobile.md#releases)).
Either workflow runs when a push to master changes its app or something it's
built from. Both publish through `.github/scripts/create-release.sh`. GitHub's
single "Latest" release is always the highest desktop one.

A released desktop build's version is `0.2.<build number>` (any other build is
`0.2.0`). The number is the workflow's run number plus 2000: GitHub started
those over at 1 when the workflow replaced `build.yml`, whose last releases
were around `v0.2.953`.

The check goes through the releases, newest first, up to the first page (of 30)
with a desktop one, and takes the highest build number there: the last part of
`desktop-v<version>`, or of the older `v<version>` and
`build-<number>-<sha>` tags. The phone app's releases are skipped. The
push-to-master build bakes its own number in through `AI_LEASH_BUILD_NUMBER`
(read with `option_env!`); the Rust backend's `check_for_update`
(`apps/desktop/src-tauri/src/updates.rs`) shows the button only when the
release's is higher. Local, dev and PR builds have no build number and
never check. When no tag has a known format, or the check fails (offline,
rate-limited, malformed response, 5-second timeout), nothing shows.

**If your version is 0.2.953 or older**, it doesn't notice the `desktop-v` releases:
download the newest one from the
[download page](https://ai-leash.pgd.sh/download) and install it once by hand.
From then on **Update available** works again.

The nav panel can show activity while you are viewing another thread. A
blue timer at the end of a thread's row means the agent is still processing it;
it shows how long the current turn has been running, stays on one line, and
is one type-scale step (12px) smaller than the thread's 14px title, in both the
flat and the grouped layout. When the thread's own turn is over but its
sub-agents or background terminals still run, the spot shows a small spinner
instead, so the thread doesn't look finished; its hover card says what runs
("2 sub-agents running"). A project's row (or its Board row, in the flat
list and on the icon rail) shows its project thread's
working status the same way, the timer or the spinner, but never a reply
age: idle, its end stays empty. All of it is in the thread's row, which the
host tells anew as a turn, a sub-agent or a background terminal starts or ends
([How the lists are kept](./thread-history.md#how-the-lists-are-kept)). On a row
that isn't working at all, the same spot shows
how long ago the agent last replied — `now`, `5m`, `2h`, `3d`, `2w`, rounded
down — at the timer's size in the nav panel's muted tone. It comes from the
thread's latest assistant message (`lastReplyAt`, computed by
`db::threads::query_threads`; `updatedAt` also moves on your own
messages), and every row's label ticks on one
shared minute clock (`packages/ui/src/nav/clock.ts`). Pointing at a row shows the
exact time as **Last reply** in its hover card. Under a small **Cost**
title the card also shows what was spent, in three parts that don't
overlap: **Thread** (the thread's own turns), **Sub-agents** (its sub-agents',
added up) and **Side threads** (its side threads' and their sub-agents',
added up): each unit the
agents reported on its own, in the turn footers' short form (`$1.24 · 3 premium requests`), never
added together, and only the thread's current rows (not those of before it was
cleared). A side thread you've closed or a sub-agent you've deleted still
counts under **Side threads** or **Sub-agents**: what it spent stays part of
the thread's cost. A line with nothing reported is
left out, and the whole section until any is. It's read when the card opens (`usage.of_thread`), and again
once any of those turns ends. An
amber icon at the start of the row means that thread is waiting for
you: a shield to approve a requested action, or a question mark when the
agent has asked you a question. When threads are grouped by project it sits in the
row's indent, under the project's folder icon, so the title doesn't move.
Point at it to see what's needed. Switch to it to answer; see
[Permissions](./tools.md#why-permission-prompts-appear) for more about approvals.

## The thread area

The **Agent** tab is the main thread. When the agent starts a
sub-agent, you can open that sub-agent's thread in its own center tab
from the **Sub-agents** panel. Sub-agent threads are read-only, so they
are useful for following the work without interrupting it.

You can switch between the Agent tab and any open sub-agent tabs at the top of
the thread area. Sub-agent tabs can be closed when you no longer need them.

### Closing tabs

Every tab shows an icon before its title for its kind: a folder tree for
**Files**, a code or text page for an open file, a terminal for
**Terminal**, a play button for an Action's output (amber while it runs,
red after a failed run, the same tones as the top bar's Actions button; it
stays a play icon, since the tab isn't a stop control), a lightning bolt for
**Actions**, a robot for **Sub-agents** and for a sub-agent's thread,
a page with plus and minus for **Diff**,
a prompt symbol for one background terminal's output (blue while it runs,
green or red once it exited), an eye for a preview, a globe for
**Browser**, two speech bubbles for a side thread, a speech bubble
for **Agent** and **Project thread**, and a board for **Board**. Status markers
(the unsaved-file dot, the running sub-agent count) sit after the title.

When an agent waits for you (an approval or a question) and its thread's tab
isn't the one in front, that tab turns amber: its title, and its icon, which
becomes the nav panel's shield for an approval or question mark for a
question. This covers **Agent**, a board's **Project thread** and side
threads, in either area, and a sub-agent's request marks the tab of the
thread it works for. Opening the tab, where the prompt is, clears the mark.
While the side panel is closed, a waiting thread in it marks the button that
opens the panel instead, with the same amber icon.
In code, both read `useThreadAttention` (`data/threadAttention.ts`).

Point at a file's tab, or a preview of a file, to see the file's path in a
tooltip: from the project's folder, or in full if the file is outside it. A
[browser tab](./browser.md) shows its address, and other tabs show a tooltip
only when their title is too long to fit.

When you point at a tab you can close, or move keyboard focus onto it, its
icon turns into a **×** in the same spot, so the tab doesn't shift. To close
a tab, click that **×** (hover it for a "Close …" tooltip), middle-click
anywhere on the tab, choose **Close** in its right-click menu, or press
**Delete** or **Ctrl+W** (**Command+W** on macOS) while the tab has keyboard
focus. Tab enters the strip once; **← →** move between its tabs. Pressing the **×** never starts a drag. Every tab
except **Agent** (on a board, **Board** and **Project thread**) can be
closed; their icons never turn into a **×**. Reopen **Files** (or any
other tool) from the right-hand panel's **+** button. Closing a
[side thread](./threads.md#side-threads)'s tab throws the side thread away, and closing a browser tab ends its page, also when [an agent uses it](./browser.md#watch-it-and-take-over).

### Moving tabs between the thread area and the tool panel

Drag a tab sideways in its row to reorder it. Drag it into the other area
to move it there: drop it onto a tab to place it beside that tab, or
anywhere else in that area to add it at the end. Any tab can move either
way (a terminal, a file, the Files tab, a sub-agent's thread, a
side thread, a Board entry's **Board** and **Project thread** tabs) except a thread's
**Agent** tab, which always stays in the thread area, though you can still
reorder it there. If a Board entry's tabs all leave the thread area, it shows
an empty state until you drag one back. While you drag, the tab under the
pointer looks like the tab itself (its icon and title), lifted off the
strip; the strip's scroll arrows hide so they don't read as part of the
preview. A tab moves into the other area when you drop it, not as soon as it
crosses over, so what that area shows stays put while you drag. Until then, a
dashed placeholder with the tab's icon and title in that area's tab strip
shows where it will land: between the tabs you point at, or at the end when
you point anywhere else in that area.

Some tabs can also be dropped on a thread's message box to mention them
there, which leaves the tab where it was: a thread tab (the **Agent** tab,
**Project thread**, a side thread or a sub-agent's thread, see [Mention a
thread](./threads.md#mention-a-thread)), a [file](./threads.md#mention-files-with-)
tab, and a [terminal or Browser
tab](./threads.md#mention-a-terminal-or-a-browser-tab), an Action's and a
background terminal's output included. Over a message box there's no
placeholder, only [the chip the box would
add](./threads.md#mentions-in-the-message-box).

The placeholder is `TabStrip`'s `placeholder`, placed by `tabSlotAt`
(`@ai-leash/ui/panels`) from `TabDndProvider`.

A moved tab carries on where it was: a terminal keeps its shell and
scrollback, and a sub-agent thread keeps streaming.

A tab in the background stays mounted, hidden. Terminals, Action output,
the Files tab and threads (the main thread, the project thread, side threads and
sub-agents) are also paused there: `TabContentHost` wraps them in React's
`<Activity>`, which keeps their state but stops rendering them and detaches
their effects until they show again (the terminal reattaches and measures
itself then). Each kind opts in with `pauseWhenHidden` in `tabKinds.ts`. A
thread keeps listening while paused: its transcript and the rest of its
stream live in `@ai-leash/client`'s `threadStreams.ts`, outside the component, held
open by a `ThreadStreamKeeper` the tab renders outside its `<Activity>`
(`keepAlive`). A thread streaming in the background doesn't re-render, and
shows the whole reply so far when it's shown again. An open file
reloads its editor, so its undo history starts over. **Ctrl+S**
(**Command+S** on macOS) saves the file whose editor you are typing in.

The last five threads you opened, boards included, stay mounted the
same way after you switch to another thread, so switching back only
shows them again: a thread's scroll position, the state of its message box
and what it has streamed meanwhile are all still there, and its transcript
isn't read again; a board's cards aren't rebuilt. Each kept thread
has its own elements next to its tabs' — `thread:<id>` for a thread or a
board's Board, `projectthread:<id>` for a board's project thread — and each
sits in a hidden slot in the area its tab was last in (a board's thread in
the side panel unless you dragged it to the centre), so a switch between
kept threads only changes which ones are shown and nothing moves in
the page (`keptThreads` in `threadSlice.ts`, `useKeptThreads` in
`TabContent.tsx`). Any other thread (a new thread, or one that got
its id from its first message and hasn't been reopened since) uses its
tabs' elements and starts afresh on each switch.

Code blocks in the thread have a header showing the language and a copy
button. Shell code blocks also have an **Open in a new terminal** button. It
opens a terminal tab with the command typed at the prompt but not run, so you
can review or edit it before pressing **Enter**.

### Worktree and branch

For projects in a git repository, a bar below the message box shows which
worktree the thread is working in (on the left) and which branch is
checked out there (on the right). Click either one to open a picker above
it. Both pickers have a search box; use the arrow keys to move through the
list and **Enter** to choose an entry. The current entry is checked.

- **Worktree** lists the project's primary checkout and any other worktrees.
  Choose one to work in it, or select **New worktree…** at the bottom of the
  list to have one made on a new branch (based on a branch you choose) or on an
  existing branch that is not already checked out elsewhere. A new branch's
  name comes prefilled with a random, unused adjective-animal name
  (`brave-otter`, from `unique-names-generator`), so **Use this worktree**
  works straight away; type over it or clear it to choose your own. The form
  opens in the picker itself; **Cancel** returns to the list. For one click,
  the **New worktree** icon button beside the picker chooses a new branch with
  such a generated name, based on the checked-out branch.

  For a new thread, a new worktree is **only made when the thread starts**, so a new thread you
  leave unsent leaves nothing behind. Until then the picker says **New
  worktree**, and the branch picker shows the branch it will be made from (or
  the existing one it will check out) and can't be used. The choice is kept
  with the project's draft on the host, so it's there on a phone too. If git
  can't make the worktree, the thread doesn't start: what you wrote comes back,
  with git's reason. Until the thread starts
  the pick is remembered: leave the new thread (to copy something from
  another thread, say) and press **New thread** again in the same project,
  and it starts in that worktree, not the primary checkout. Opening a thread
  in another project (or a thread with no project), sending the thread, or
  the worktree being deleted forgets it (`rememberedDraftWorktree` in
  `store/threadSlice.ts`).

  A thread that has started can [move to another
  worktree](#move-a-thread-to-another-worktree) from the same picker.
- **Branch** lists the branches of the current worktree, the checked-out one
  first and the rest by when they were last checked out in that worktree
  (most recent first; never-checked-out branches last). Choose one to switch
  to it, or select **New branch…** to create a branch from a base branch and
  switch to it, in the same inline form. If git refuses the name (for
  example, a branch by that name already exists), its message shows on the
  name field. The branch can be changed at any time.

To delete a worktree or branch, hover its row (or move the highlight to it)
to reveal the trash icon, click it, and confirm in the card that replaces
the row. The active worktree and the currently checked-out branch cannot be
deleted. Actions, terminals and background commands that run in a worktree are
stopped before it's deleted. If git refuses because a worktree has uncommitted changes or a
branch is not fully merged, the card shows git's message and offers **Force
delete**, which throws those changes away. What runs in a worktree with
uncommitted changes goes on until then. A worktree where an agent is at work isn't
deleted, not by force either: stop that thread first, or wait until it has finished.

#### Move a thread to another worktree

Pick another worktree under the message box, or the main checkout, and the
thread moves there at once. **New worktree…** and the button beside the picker
make one and move the thread to it straight away. The bar, the diff and the
files show the new checkout, and the agent is told with your next message that
it has moved. What isn't committed stays in the checkout the thread leaves, and
terminals that run go on where they started. If it can't move, or git can't make the worktree,
the picker says why and the thread stays where it was.

- **While the agent works** the worktree can't be changed, and its tooltip says
  so. The picker also refuses while one of the thread's side threads is at work, since
  they share the checkout and move along. Messages you send during the
  move wait for it. An agent can also move its own thread, with
  [a tool](./tools.md#switch-to-another-worktree), and the bar follows.
- **The project thread** always works in the main checkout. It shows the
  worktree, but can't change it; its branch picker works as in any thread.
- **A side thread** works where its main thread does, so it has no such bar.

Which worktrees go away with a thread is the same as after an agent's own
switch: see [Which worktrees are removed](./tools.md#switch-to-another-worktree).

## The right-hand tool panel

The right-hand panel has its own tabs. Click a tab to switch tools, close it
as described in [Closing tabs](#closing-tabs), and use the **+** button to
open another tab. Drag the panel's left edge to resize it. When there are
more tabs than fit, the row scrolls sideways (mouse wheel, trackpad, or
moving through the tabs with the keyboard) and fades out at the edge where
tabs are hidden. If no
tab is open, AI Leash displays the tab chooser automatically. New tabs open
here, but you can drag them into the thread area; see
[Moving tabs](#moving-tabs-between-the-thread-area-and-the-tool-panel).
Opening something that is already open, such as a file, takes you to its
tab in whichever area it is in.

### Opening and closing the panel

The button at the right end of the thread area's band, just before the
right-hand panel, closes the right-hand panel (**Ctrl+J**, or **Command+J** on
macOS, does the same). With it closed, the thread takes the full width of the
window; the same button, or **Ctrl+J** again, brings it back with the tabs
it had. Each thread remembers whether the panel is open and its width,
and restores both when you return to it or restart AI Leash. A new thread
starts with the current default panel state and width; changing either also
updates those defaults for threads without saved panel state.

Anything that opens a tool tab opens the panel again if it's closed:
a plan arriving for your approval (the Plan tab),
opening a file from the tree, a file chip in the thread or the review drawer,
**Open in a new terminal** on a code block, running an Action, the
**Sub-agents** banner, **Ctrl+Shift+F**/**T**/**S**/**A**/**D**/**C**/**B**, the command palette, and
an agent's `open_file` tool showing you a file in the thread you're viewing.
Tabs dragged into the thread area stay where they are. In code the flag is
`sidePanelOpen` in `store/panelSlice.ts` (`setSidePanelOpen`) is included in
the thread's saved state; the app-wide `LS_KEYS.sidePanelOpen` value
is the default for new threads. `openPanelTab` and `activateTab` set
the active thread's state whenever a tab opens or comes forward in
the side area, and `App.tsx` leaves the panel and its resize handle out
while it's false. The last active thread is restored at launch when
it still exists; if it was deleted, startup falls back to the usual new
thread.

### Tabs are remembered per thread

Each thread keeps its own set of open tabs, both in the right-hand panel
and in the thread area, in the order and area you left them, along with which
one was active in each. The panel's open state and width are saved alongside
the tabs.
Switching to another thread shows that thread's tabs, and they
are restored the next time you open it, even after restarting the app.
Terminal tabs reopen with a fresh shell below the previous session's output. A
new thread that has not had a message sent yet is not remembered.

### Files

**Files** shows the files and folders of the checkout the thread is
working in, as a tree. Click a folder to open or close it; its contents load
the first time you open it, and stay up to date as files change on disk.
Select a file to open it in an editor tab. Files opened from the tree appear
alongside the other tabs in this panel. A small marker on a file tab indicates
that the file has unsaved changes.

The search box above the tree finds files anywhere in the checkout, not only
in folders you have opened. Type part of a path; every word you type must
appear in the file's path, in any case. The tree is replaced by a flat list
of matching files, each with the folder it is in, while the box has text.
Files ignored by git (and `node_modules`, `target`, `dist`, `.git`) are left
out, and the list stops at 200 matches. Clear the box to return to the tree.

The tree is read a folder at a time (`files.list`), and the window follows the
topic `checkout` of the checkout on screen (`store/shownCheckout.ts`) to know
when to read again. The host watches a checkout's files for as long as somebody
follows it (`watch.rs`), once however many do, so another client can show
another checkout at the same time. The home folder, where a thread without a
project runs, isn't watched: it's too large.

**What a phone sees of the files** depends on its access. One that may only read
sees the names of files git ignores, such as `.env`, but the host doesn't tell it
what's in them (`files.rs`, `check_open`). That goes by git alone: **in a project
that isn't a git repository nothing counts as ignored**, whatever a `.gitignore`
there says, so a phone that may only read can read every file in it.

The watcher is `notify`
behind `notify-debouncer-full` at its defaults: changes are delivered once a
path has been quiet for 500 ms, only creates, removes and modifications
count (opening or reading a file doesn't), and the two halves of a rename
arrive together. Each delivered batch becomes at most one `files` event (the
folders whose files changed) and one `git` event. Before that, `WatchFilter`
drops noise:

- **Settings > Files > Excluded from watching** (`watcherExclude`): glob
  patterns, one per line, with VS Code's `files.watcherExclude` semantics.
  A pattern matches the path relative to the checkout (or the absolute
  path); `*` stays within one folder and `**` spans any. The default is VS
  Code's own default (VS Code 1.147): `.git/objects/**`,
  `.git/subtree-cache/**`, `.hg/store/**` and the same three under `*/`.
  Saving the list rebuilds the watcher, and a pattern that isn't a valid
  glob isn't saved; the field shows why.
- **The checkout's top-level `.gitignore`** and `.git/info/exclude`:
  changes inside an ignored folder are dropped. The folder appearing or
  going away still refreshes its parent's listing.

What's left under a `.git` refreshes the git status (throttled) rather
than the tree. Listing, searching, reading and saving files all run off
the app's main OS thread, so a slow disk or a big checkout never freezes the window.

The branch labels don't need any of this. Which branch each project and
worktree has checked out is on the project's and the thread's row (`branch`).
The host reads it from git's own files and has one watcher for all of them,
debounced the same way (`git_heads.rs`).

#### Git status

In a git checkout, each row shows what git thinks of it, so you can see at a
glance what the agent (or you) changed:

| Marker | Meaning |
| --- | --- |
| **M** (amber) | Modified |
| **A** (green) | Added — new and staged |
| **U** (green) | Untracked — new, not staged yet |
| **R** (green) | Renamed |
| **D** (red) | Deleted |
| **C** (red) | Conflicted — a merge or rebase left conflict markers |

A changed file's name and icon take its letter's colour too. Hover a
letter to see its name, and whether the change is staged. A folder
that holds changes, however deep, has its name and icon tinted, so changes
can be found with the tree collapsed. It takes the colour of the strongest
change inside: red if anything is deleted or conflicted, else amber if
anything is modified, else green. A deleted file is no longer on disk, so it
has no row of its own; its folder is still tinted. Files and folders git
ignores are greyed out, but you can still open and browse them.
(`node_modules`, `target`, `dist` and `.git` stay hidden, as before.)

The markers follow the checkout the thread is working in, a task's
worktree as well as the main checkout, and show only the part of the repo
that checkout covers. A folder that isn't in a git repository shows no
markers. They stay up to date on their own: when files change on disk,
after you stage, commit or switch branches (in the app's terminal or
anywhere else), and when an agent's turn ends.

Under the hood each refresh is one `files.changes`: a single `git status
--porcelain=v2 -z --ignored=matching` for the whole checkout (`git_status.rs`),
run off the app's main OS thread and throttled to at most one every half second while files keep
changing, never one per file. It runs with `--no-optional-locks` so it never
writes `.git/index` itself, which the file watcher would otherwise see as
another change. A task worktree's git dir lives in the main repository's
`.git/worktrees/`, outside the checkout, so the file watcher watches that
folder too and refreshes the status when its `index` or `HEAD` changes.

### Diff

**Diff** shows what changed in the thread's checkout (a task's
worktree or the main checkout, like **Files**), file by file. Open it from
the tab chooser (**+**) or with **Ctrl+Shift+D**. The selector at the top picks what to compare:

- **Uncommitted changes**: everything not yet committed, staged and
  unstaged, plus new untracked files, against the last commit. Hover a file's
  letter to see whether its change is staged, partly staged or not. Staged and unstaged work are shown together on purpose: you usually
  want to review them as one.
- **Branch changes**: everything this branch would bring, against where it
  left the default branch (the merge base with `origin/HEAD`'s branch, else
  `main` or `master`), uncommitted work included. The bar names the branch
  compared with. Handy for reviewing a task's worktree before merging it.

The bar also shows how many files changed and the lines added and removed,
and a button that collapses every file while any is open, or expands them
all when none is. An open file's row stays pinned at the top while its diff
scrolls past, and the diff's text can be selected and copied.
Files are listed as compact rows, like **Sub-agents**: the change letter
(the same **M**/**A**/**U**/**R**/**D** markers as **Files**), the file
path on one line (hover it for the whole path when it's cut short, and
where a rename came from; hover the letter to see whether it's staged), the
+/- counts, an open icon that opens the file in the editor
(not for a deleted file) and a chevron. Click a row to show its diff below
it: all its hunks, `@@` lines included, in one block highlighted exactly as
the editor highlights that file (the same parser and colours; see [Browse
and edit files](./editor.md#open-and-edit-a-file)). Binary
files and very large diffs (over 3,000 lines) are listed with their counts
but not shown. Every file starts closed, whatever the comparison; a
closed file costs nothing to show. Picking another comparison updates the
selector at once and loads its list behind it.

Its lines take review comments, like a file's in the editor: hover a line and
select the **+** beside it, or drag the **+** for a range. It's the same
comment in both places, so one left here on a line the file still has also
shows in its file tab, and the other way round when the diff shows that line.
A removed line can be commented on too; that comment shows only here, and its
chip in the message box opens this tab. See
[Send a code review](./threads.md#send-a-code-review).

The diff refreshes on its own at the same moments as the **Files** tab's git
status: files changing, git operations and a turn ending. Your last choice
of comparison is remembered.

Under the hood each refresh is one `review.files`, which has the files and
their counts. It runs a few `git diff` processes for the whole checkout, never
one per file (`git_diff.rs`): `--numstat -z` for the exact
paths and counts and a plain patch for the hunks, zipped together in order,
with `--relative` so a checkout inside a bigger repo sees only its own
files. Untracked files are read directly (up to 512 KB each, 300 files) and
shown as all-added. A file's hunks come when you open it (`review.file`). Each
file has a `version`, which changes with its diff: the host answers from the
diff it read for the list while that's still the one asked for, and an open file
that didn't change isn't read again. The comparison is a `ReviewSource`, so a
later "last turn's edits" option is one more value.

### File editor

Opening a file adds it as a tab in the right-hand panel. Use the editor to
read or change the file, then close its tab when you are finished. Opening a
file that is already open takes you to its existing tab instead of creating a
duplicate. Images and PDFs open in a viewer instead of the editor, and other
binary files show a short **Binary file** note with **Open in default app**;
see [Images and PDFs](./editor.md#images-and-pdfs).

### Terminal

Choose **Terminal** to open a shell in the current project. You can open more
than one terminal; each terminal keeps its own session and scrollback while
you switch between tabs. A terminal is an ordinary tab: it opens in this
panel and can be dragged into the thread area and back. There is no separate
bottom terminal drawer. See [Terminal](./terminal.md).

### Sub-agents

The **Sub-agents** tab lists the sub-agent tasks created for the current
thread and its [side threads](./threads.md#side-threads), newest first; a
side thread's says which one it's from ("Side thread “Why this?”"). Each row starts with a status dot (pulsing while
the sub-agent runs, then finished or failed, amber while it is stopped on a
usage limit), then the task's description with how long it has run at the end
of the line (point at it for when it started). The second line, in grey, has its
status in words ("Running", "Finished", "Failed", or "Rate limited · resets
3:05 PM", which becomes "Was rate limited · reset 3:05 PM" once the limit has
reset), its agent if that isn't the thread's, its model with its effort in
brackets, and what it has spent. A third line is there only for one that works in another
[checkout](./threads.md#where-a-sub-agent-works) than its thread: the worktree's
branch (its folder's name without one), or "Main checkout" with the branch
there. A sub-agent cut off by quitting the app reads "Failed"; its last
message says it was interrupted. The spend is the sub-agent's own (its
thread's usage ledger rows), each reported unit on its own in the turn
footers' short form, and is left out until it reports any; the tab shows no
total (the thread's hover card in the nav panel has it). It updates when a turn
ends. The list scrolls when it exceeds the tab's height. Select a
row to open its thread in the center area.

A running sub-agent has a stop button on its row. A finished one has a **⋯**
menu with **Open its thread** and **Delete**, which removes it from
the list.

Before any sub-agent has run, the tab says so and explains that they appear
when the agent uses `spawn_sub_agent`. While the list loads it shows
placeholder rows, and if it can't be loaded the tab says what went wrong and
offers **Try again**.

### Plan

**Plan** shows the thread's plan-mode proposal: the plan the agent
wrote, as Markdown, under a one-line status (waiting for your approval,
approved or rejected). While the agent waits on it, the approval card sits
at the bottom of the tab: **Approve**, **Reject** and **Reject with
feedback**, keyboard-first like a permission prompt (see [Plans and to-do
lists](./threads.md#plans-and-to-do-lists)). When an agent asks you to
approve a plan, AI Leash opens this tab by itself (or brings it forward,
wherever it is) and opens the panel if it's closed; for a thread
that isn't on screen, the tab is added to its saved tabs. Its icon is
amber while the plan waits. It isn't in the tab chooser: only a plan opens
it, by itself as above or with **Open** on the plan's row in the
transcript. If the plan goes away (`/clear`), it says how one gets here. In
code it is the `plan` tab kind (`features/plan/PlanTab.tsx`), opened with
`openPlanTab` in `store/panelSlice.ts`.

### Actions

**Actions** lists the project's saved commands, one row each, with a status
dot, the name and the command, a run or stop button, and a **⋯** menu (Show
output, Edit, Delete). **Add action** sits at the bottom of the tab. When an
action runs, AI Leash opens a separate terminal tab for its output so you can
keep an eye on it without losing your other terminal sessions. See
[Actions](./actions.md).

### Tab chooser

The **+** button at the end of the panel's tab row opens the tab chooser in
the panel: a list with one row each for Files, Terminal, Sub-agents, Actions,
Diff, Plan, Side thread and Browser, each with a short description and its shortcut. Every tool is
always listed; one that can't be used right now is greyed out (Side thread in a
new thread that hasn't been sent yet). Each Side thread or Browser pick opens a new one.
The Sub-agents row shows how many sub-agents are running in this
thread. Choosing a row opens that tab; switching to another tab closes
the chooser. Under the tools are the
[terminals opened on your other devices](./terminal.md#terminals-on-your-other-devices),
when there are any.

## Resizing the workspace

Drag the dividers between the thread nav panel, thread area, and right-hand
panel to change their widths. AI Leash remembers those widths for the next
time you use the app. The right-hand panel can take up to half of the space
beside the nav panel, so its limit moves with the window's size and the nav
panel's width; if the space shrinks, a panel over the limit narrows to fit.

Each width is held by the component that draws its pane (`WorkspaceShell` and
`SidePanel` in `@ai-leash/ui/shell`, given their saved widths by
`app/ShellRegions.tsx`), not by `App`: Astryx's
`useResizable` re-renders its owner on every pointer move, so a drag
re-renders only that pane, never the thread. The nav panel's collapse state
reaches the centre's band, the palette and the shortcuts through
`useNavPanelCollapse`. Likewise the app-wide listeners live in
`app/GlobalSubscriptions.tsx`, a component that renders nothing, so what
they subscribe to doesn't re-render the shell. The floating composer's
height reaches the transcript as a CSS variable (`COMPOSER_INSET_VAR` in `@ai-leash/ui/thread`), not as
state, so typing a long message doesn't re-render the transcript.

## Keyboard shortcuts

On macOS, use **Command** wherever this table says **Ctrl**.

| Shortcut | What it does |
|---|---|
| **Ctrl+K** | Open or close the [command palette](#command-palette) |
| **Ctrl+N** | New thread in the current project (no project if none is open) |
| **Ctrl+B** | Collapse or expand the nav panel |
| **Ctrl+J** | [Open or close the right-hand panel](#opening-and-closing-the-panel) |
| **Ctrl+,** | Open Settings |
| **Ctrl+Shift+F** | Open the panel's **Files** tab |
| **Ctrl+Shift+T** | Open a new **Terminal** tab |
| **Ctrl+Shift+S** | Open the panel's **Sub-agents** tab |
| **Ctrl+Shift+A** | Open the panel's **Actions** tab |
| **Ctrl+Shift+D** | Open the panel's **[Diff](#diff)** tab |
| **Ctrl+Shift+C** | Open a new [side thread](./threads.md#side-threads) for the thread in front |
| **Ctrl+Shift+B** | Open a new **[Browser](./browser.md)** tab |
| **/** | Focus the message box |
| **R** | [Quote](./threads.md#quote-part-of-the-transcript) the transcript text you've selected into the message box, while its **Quote** button shows |
| **S** | Quote the selected transcript text into the thread's open [side thread](./threads.md#side-threads) (a new one if none is open), while the **Side thread** button shows (not in a side thread) |
| **Esc** | Dismiss the **Quote** button (clears the selection) |

While you're typing in a terminal or the file editor, only **Ctrl+K**
works; every other key goes to the terminal or editor (a shell needs
**Ctrl+B**, **Ctrl+J** and the rest). **Ctrl+W** (close the
focused tab), **Ctrl+S** (save the file) and undo/redo work as before; see
[Closing tabs](#closing-tabs).

**/** is a plain key, so it only moves focus when it wouldn't be typing:
not while you're in a text field, a select, the terminal or the file editor,
and not while a dialog, menu or popover (the command palette, Settings, a
picker) is open. There it types a `/` as usual. It focuses the message box
of the thread in front without typing a `/` (on a board, the project thread's,
bringing its tab forward first), so it doesn't open the
[slash-command menu](./threads.md#slash-commands); type `/` again in the
box for that. A side thread's message box never takes it. With no message
box in front (no project open, a sub-agent transcript or a file tab in the
centre) it does nothing. While the message box is empty and not focused, a small dimmed
**/** key sits at the end of its first line as a reminder; it goes away once
the box has focus or any text. The palette's **Focus message box** row shows
the same key.

The shortcuts live in one place, `apps/desktop/src/lib/shortcuts.ts`: each has an id, a
label and its keys in the format Astryx's `Kbd` takes (`mod+k`, where `mod`
is Command on macOS and Ctrl elsewhere). The same string draws the key
badges in the palette, the nav panel and the message box (through `kbdKeys`),
the text in tooltips (`formatShortcut`) and the matching.
Keys are shown as symbols on every platform: ⌘ on macOS and ⌃ for Ctrl on
Linux and Windows, ⇧ for Shift, ⌥ for Option on macOS (Alt stays a word
elsewhere), ↵ for Enter. `kbdKeys` turns a registry string into what Astryx's
`Kbd` takes, swapping in a literal ⌃ or ⇧ where `Kbd` would write "Ctrl" or
"Shift", so a tooltip reads "Toggle side panel (⌃J)" and the badge shows ⌃ J. `useShortcuts`
(`apps/desktop/src/hooks/useShortcuts.ts`), mounted once in `ShellRegions.tsx`'s
`ShellCommands`, is the
document listener that runs them; the only other caller is `QuoteSelection`,
which passes handlers for **R**, **S** and **Esc** only while its Quote button
shows (an absent handler leaves the key alone, so they never block anything
else). It ignores a key another handler has
already claimed (`defaultPrevented`), held-down repeats and IME
composition. The terminals hand **Ctrl+K** back to the app through xterm's
`attachCustomKeyEventHandler` (`terminalKeyFilter`). To add a shortcut, add
it to `SHORTCUTS` and give it a handler in `ShellCommands`'s `useShortcuts`
call.

A shortcut with no modifier in its keys (`/`, **R**, **Esc**) is a bare-key one. It matches
only with no Ctrl, Command or Alt held (Ctrl+/ isn't `/`), by the character
typed rather than the physical key, so it follows the keyboard layout.
`shortcutForEvent` skips it while focus is somewhere that types
(`isTypingTarget`: input, textarea, select, contenteditable (the message box
among them), `.xterm`, the file editor's `.cm-editor`) or a layer is open (`isOverlayOpen`: a `<dialog open>`, or a
`:popover-open` element that is or holds a dialog, menu or listbox, which
leaves tooltips and toasts out). **/** runs `requestComposerFocus`, a counter
in the store (`panelSlice.ts`) that the mounted `ThreadComposer` subscribes to
(`useComposerFocusRequest`, which a side thread's composer opts out of with
`takesFocusRequests`); `ShellCommands` only bumps it when the primary thread tab is
in front, or on a board after activating the project thread's tab.

## Command palette

Press **Ctrl+K** (**Command+K** on macOS), or click **Search** at the top of
the nav panel, to open the command palette. Type to filter, use the arrow
keys to move and **Enter** to choose, or click a row. **Escape** or a click
outside closes it. It lists, in three groups, in this order:

- **Projects**: the Board (board and project thread) of each project in
  use, as "*project* Board" (in use: an open thread, tasks on its board or
  a project thread), most recent activity first.
- **Threads**: every open (not done) thread in every project, most recent first,
  with its project's name (or **No project**) at the end of the row. Choose one to switch to it.
  Typing a project's name finds its threads too.
- **Commands**: New thread, Focus message box, Toggle nav panel, Toggle side panel, Open Files,
  Open Terminal, Open Sub-agents, Open Actions, New side thread and Settings,
  each with its shortcut. New side thread is left out in a new thread that
  hasn't been sent yet.

Matching is fzf's own algorithm (the `fzf` package, fzf-for-js), the same
one the `@` file picker ranks with, and forgiving. Case doesn't matter, and `-`, `_`, `/`,
`.`, `#` and spaces all count as the same separator, so `ai leash` finds
every thread in `ai-leash`. Every word you type has to match somewhere in the
row's title, project name, `#task` number or group name (each word may hit
a different one); a word that matches nothing hides the row. Within a word
the letters may be skipped over, so `alsh` finds `ai-leash`. Within each
group the best matches come first: the whole query matching a field exactly,
then a field starting with it, then fzf's ranking, which puts letters at the
start of words above a run inside a word above letters scattered through it
(each word scores in the field it matches best, and a row's score is the
sum); ties keep the group's own order.

The palette is Astryx's `CommandPalette` (`apps/desktop/src/app/AppCommandPalette.tsx`),
which handles the keys; the list and its filtering are ours, through its
`searchSource` (`search(query)` runs `fuzzyFilter` from
`packages/core/src/text/fuzzyMatch.ts` per group). Its open state is
`commandPaletteOpen` in `store/panelSlice.ts`.

## Appearance

AI Leash uses a dark appearance throughout the app, including the window
controls, thread, editors, and terminals. There is currently no light theme or
appearance switch. The interface is built on the Astryx `neutral` look
(monochrome, no accent colour), made near-black with pure neutral greys (no
blue tint): the thread and board, the darkest, are `#0f0f10`; the nav panel
and the right-hand panel either side are a step up at `#161617`; cards,
menus and popovers are `#1c1c1e`; with `#ededef` primary
and `#a1a1a8` secondary text. Key badges are ghost keycaps — transparent with a thin border and muted text. Corners are smaller than stock: 6px on
buttons and inputs, 10px on cards, menus and dialogs. Tooltips are dark
too, drawn like a popover: the `#1c1c1e` popover background, `#ededef`
primary text and the popover's low shadow (which in dark mode carries a
faint 1px light edge), rather than Astryx's stock inverted (light) tooltip. App chrome (tabs,
nav panel rows and small buttons, pickers and inputs) uses 12px text around
14px content. The theme lives in the `@ai-leash/theme` package
(`packages/theme/themes/ai-leash/`, which the app imports) and is changed
only through `pnpm exec astryx experimental theme editor` (run in
`packages/theme`). Icons are
`lucide-react` throughout. You can change the fonts and text sizes under
[Settings](#settings), and adjust the panel widths as described above.

## Settings

Open **Settings** from the gear at the bottom of the nav panel. It is one
dialog (Astryx's `settings-dialog` template, views in
`packages/ui/src/settings/`, their data in `apps/desktop/src/features/settings/`): a
side nav on the left and the selected panel on the right, with a close
button pinned to the panel's top corner. The nav has three groups:

- **Agents**: the agents the thread bar can pick from; see
  [Threads](./threads.md#native-agent-providers).
- **Preferences**: **Thread**, **Usage** (see [Usage](#usage)), **Fonts**, **Sanrio**,
  **External editor**, **Files**, **Terminal**, **Browser** (see
  [Browser tab](./browser.md#the-browser-it-uses)) and **Debug** (below).
- **App**: **Crash log** (see [Crash logging](./crash-logging.md)) and
  **About** (version, commit, app id, and links to the source code and
  website).

Type in **Search settings** at the top of the nav to find a setting by name
or by a word you'd use for it ("ide", "monospace", "send"). The nav is
replaced by the matching settings while you type; use the arrow keys and
**Enter**, or click one, to open its panel. **Escape** clears the search
first, then closes the dialog. The searchable list lives in
`packages/ui/src/settings/settingsCatalog.ts`, next to the panel registry.

Clicking outside the dialog closes it too. Settings save as you change
them, so it just closes — except while an agent's **Add** / **Edit** form
holds something you haven't saved, when it asks **Discard changes?** first.

## Usage

**Settings > Usage** is one page with everything about usage
(`packages/ui/src/settings/UsageSettings.tsx`):

- **Show usage in the nav panel** (on by default): the quota cards below,
  on or off for all of them.
- **Limits**: every agent that has reported its account's quota, compact:
  the agent's name as a small heading, then one tight row per meter as it
  sent them — its name, a thin bar for the percent used (amber on a
  warning, red once the limit is reached), the figure (used / limit, or
  the percent when there's no amount) and when it resets ("resets in 3h",
  "resets 1 Jan"). Beside the agent's name, **Show in nav panel** picks
  whose card the nav panel shows: two at most, so once two are checked the
  others' checkboxes are disabled and say why on hover or focus. Until you
  pick, the first two agents with a snapshot are shown; the choice is the
  `sidebarUsageAgents` preference (agent ids; one with no snapshot any
  more is ignored). A pool gets a small heading of its own when it has more
  to say than its one meter's row: several meters (Copilot's premium
  requests and its additional usage), a description ("Using additional
  usage", "Unlimited") or a state (used up, unavailable). Under it, when
  the snapshot came in. The last snapshot is kept across restarts. An empty state says limits show up once a thread with an
  agent that reports them starts.
- **Spend**, for the last 24 hours, 7 days or 30 days (**Day** / **Week** /
  **Month**, in whole local hours and days), narrowed by **Project** (All
  projects, each project with spend in the period, then **No project**)
  and **Agent** (All agents, then each agent with spend), which apply
  together to the tiles, the chart and the table. They filter on the
  ledger's own project and agent links (the registry id, else the agent's
  own name), on the period's rows as read, and reset when the page
  closes. Then a tile per unit the agents
  reported — money in each currency (Claude Code's is an estimate),
  premium requests, AI credits — and one for turns, never added together;
  a bar chart over the period (hourly for a day, daily otherwise) of one
  unit at a time, picked above it when there's more than one; and a
  breakdown table by project, agent and model, with turns and a column per
  unit. It counts the turns of threads that were cleared or deleted since
  (see [Usage reporting](./threads.md#usage-reporting)). Loading shows
  placeholders; a period with nothing in it says so.

With the setting on, the foot of the nav panel, in the same list as
**Settings** and just above it, holds one small outlined card for each of the agents picked under Limits
(the first two until you pick) that has sent a quota snapshot, side by
side in one row in the order you checked them, which stays put as new figures come in
(`UsageCards` in `packages/ui/src/panels/`). A card shows only the agent's
name and a thin bar for each meter the agent marked primary, in its order:
Claude Code's 5-hour then weekly limit, GitHub Copilot's monthly premium
requests (and its additional usage while that's being used). A bar turns
amber when the agent reports a warning and red once the limit is reached.
The cards in the row are all as tall as the tallest, so a one-bar card
lines up with a two-bar one. Hover a card for everything, in the same
compact rows as Settings > Usage's Limits: one line per meter, with every
pool, the reset times and the snapshot's time. The cards hide while the nav panel is
collapsed and until an agent has reported a snapshot. See
[Account quota](./threads.md#account-quota) for where the figures come
from.

## Dialogs

Every dialog closes when you press **Escape** or click outside it. One
that holds edits you haven't saved — a new task, a task's title or
description while you edit it, the start-task options, board settings,
a typed-but-not-added epic, an agent form in Settings — asks **Discard
changes?** (**Discard** / **Keep editing**) first; with nothing unsaved it
just closes. Its own **Cancel** and close (×) buttons close it straight
away. The shared piece is `useDiscardGuard` (`@ai-leash/ui/primitives`):
the dialog keeps Astryx's default `purpose`, passes the hook's
`onOpenChange` to its `Dialog` and renders the hook's `AlertDialog` just
before it, so that after **Discard** focus goes back to what opened the
dialog. Confirmations (Astryx `AlertDialog`: remove project, delete task,
finish task, discard changes) are the exception: Astryx fixes them to
close only from their buttons or Escape, not from a click outside.

## Preferences

The Preferences panels hold the app's personal settings. Changes apply
immediately and are remembered in the app's config folder, so they survive a
restart. They're in two files there, each with a `.dev` suffix in development
builds, as they belong to two things (`crates/core/src/preferences.rs`):

- **The computer's** (`preferences.json`, the topic `preferences`): what a new
  thread of each kind starts with, resuming after a usage limit, the external
  editor's command, the watcher's exclude patterns and whether the first-run
  setup is done. They're about the threads and their agents, so they're the same
  from wherever you use them.
- **This window's** (`device-preferences.json`, the topic `device_preferences`):
  how it looks and behaves, how HTML files open, its notifications, and the
  Browser tab's allowed sites and browser. Another device has its own.

The window shows both as one (`data/preferences.ts`). A change shows at once, and
as the host keeps it once it's saved.

- **Sanrio**: choose a character-inspired palette or **None** for the
  default look. Each character has its own new-thread greeting, composer
  and activity wording, and prototype
  artwork from Sanrio, shown there and in the nav panel; Hello Kitty uses a
  light palette. Optionally add a PNG, JPEG or WebP image (up to 1 MB) for
  each character. A custom image replaces its prototype artwork, and removing
  that image restores it. Use only
  artwork you have permission to display. Custom images are kept in local
  browser storage and are not sent to agents; the selected character is
  one of the computer's preferences and included as guidance for agents.
  Paired phones take the same theme, with the bundled artwork.
  Removing an image or choosing another character takes effect immediately. [Sanrio's downloadable
  wallpapers](https://www.sanrio.com/pages/2026-sanrio-character-wallpapers)
  include Hello Kitty and other characters; check their terms before use.
  The prototype artwork comes from Sanrio's official pages for
  [Hello Kitty](https://www.sanrio.co.jp/characters/hellokitty/),
  [My Melody](https://www.sanrio.co.jp/characters/mymelody/),
  [Kuromi](https://www.sanrio.co.jp/characters/kuromi/),
  [Cinnamoroll](https://www.sanrio.co.jp/characters/cinnamon/),
  [Pompompurin](https://www.sanrio.co.jp/characters/pompompurin/),
  [Pochacco](https://www.sanrio.co.jp/characters/pochacco/) and
  [Keroppi](https://www.sanrio.co.jp/characters/keroppi/).
- **Thread**: turn on **Compose mode** to make **Enter** insert a new line in
  the message box and **Ctrl+Enter** (**Command+Enter** on macOS) send the message. It is off by
  default, when **Enter** sends and **Shift+Enter** adds a new line. **Max thread
  box height** sets how many lines the message box grows to before it
  scrolls (3 to 12, default 6). **Max transcript width**, a segmented switcher, sets the
  transcript, message box and Markdown previews to SM (800 px), MD (912 px, the default), LG
  (1024 px), XL (1280 px), or Full (the new-thread landing stays 720 px at
  SM and MD). **Collapse the agent's steps** folds a turn's
  thinking, tool calls and earlier messages into one row: "Earlier steps"
  while it runs, under which its latest message and running tools stay on
  show, then "Worked for".
  One card under a single heading, with one row per thread type (side thread, project thread, sub-agent, task and other
  threads) sets the global agent/model, effort, and permission level (or the
  agent's own mode) used when a thread has no explicit choice, with the thread
  footer's pickers in a row under the description. Effort and permission
  follow the picked agent's cached options; "<Agent>'s default" leaves it all to
  the agent.
  These settings are app-wide, not board-specific, and explicit
  thread, task, or sub-agent choices take precedence.
  **Handing a task back** has the global **Summarise work when a task is
  handed back** switch (on by default; it used to be a per-board setting).
  Under **Nav panel**, **Threads** and **Task threads** are the same choices as
  the nav panel's filter button (grouped by project or a flat list; task threads
  mixed in, at the top or hidden).
- **Fonts**: choose a font family and size for **Interface text** and for
  **Code text**. See [Fonts](#fonts).
- **External editor**: the command behind the top bar's Open button; see
  [Open in external editor](#open-in-external-editor).
- **Debug**: see [Debug mode](./debug-mode.md).

### Fonts

Interface text and code text each have a font family and a size in pixels
(from 8 to 32), with a live preview under the family.

- **Interface text** is used for normal text throughout the app. Its default
  size is 14px. The size sets the body text size (Astryx's `--font-size-base`,
  used for body text, labels and the like); surfaces not yet moved to Astryx
  scale all their text proportionally with it.
- **Code text** is used for code blocks and inline code, tool output,
  terminals, and the file editor. Its default size is 12px. Open terminals
  resize to fit when you change it.

The family picker lists the fonts installed on your computer, with a search
box; the code picker lists monospaced fonts first. The first entry is the
built-in font (Instrument Sans for interface text, JetBrains Mono for code).
A family set before the picker existed — a comma-separated list such as
`Inter, sans-serif`, or a font that has since been uninstalled — stays in the
list as a **Custom** entry until you pick another; a font that isn't installed
falls back to the built-in one.

## Open in external editor

The top bar has an **Open in external editor** button (code icon) that opens the active
thread's checkout (the project root, or its worktree) in an external
editor. **Settings > External editor** sets the command it runs — `code` by default; any
launcher on your shell's `PATH` works (`zed`, `cursor`, `idea`, `code -n`).
The checkout path is appended as the last argument. The command is split
shell-style but never run through a shell. If it fails to launch, the
button's tooltip shows the error.

## Debug mode

**Settings > Debug** has the settings for inspecting the app's own behavior; see
[Debug mode](./debug-mode.md) for the ACP Events devtools panel and the
top bar's id display.
