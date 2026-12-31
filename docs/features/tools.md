# Tools and permissions

The agent can do more than answer questions. With access to your project, it
can inspect files, search for information, make changes, run commands, and
keep track of useful project context. These tools let it investigate a task
and carry out the work instead of only describing what you could do yourself.

## What the agent can do

### Explore your project

The agent can:

- Read files, including selected sections of large files.
- List the files and folders in your project.
- Search across project files for text or patterns.
- Do any number of these in one step (see
  [Looking around in one call](#looking-around-in-one-call)).

These are read-only activities, so they do not change your project and do not
need an approval prompt.

#### Looking around in one call

With `explore` the agent sends a list of requests and gets all the answers at
once, in order:

| `action` | What it gives | Options |
|---|---|---|
| `read` | files, with line numbers | `ranges`: only these lines (`"40-90"`, `"200-"`) |
| `search` | the lines that match `pattern`, a regular expression | `context` lines around each, `files_only`, `offset` |
| `list` | the names of files, in all folders below | `offset` |

- **Where.** `paths` and `globs` (`*.rs`, `!*.test.ts`) narrow it down. `rev` looks
  at a git revision instead of the files on disk, `worktree` at another worktree
  of the project.
- **Access.** It reads the checkouts of the thread's own project and nothing
  else; a link that leads out of them is refused. Changes stay limited to the
  checkout the thread works in.
- **Ignored files** (`.gitignore`) are left out of searches and lists, whatever
  the globs say. The agent can still read one by its name.
- **Errors stay apart.** A request that fails says why, and the others are
  answered all the same. "No matches" comes with the number of files searched.
- **Nothing is cut silently.** A shortened answer says how much there is and
  which `ranges` or `offset` gives the rest.

| Limit | | Taken from |
|---|---|---|
| Matches or files per request | 250 | Claude Code's Grep (`head_limit`) |
| Lines per file | 2,000 | the same as `read_file` |
| Characters per line | 2,000 | OpenCode and Gemini CLI |
| Characters per call | 30,000, or up to 150,000 with `max_output` | Claude Code's `BASH_MAX_OUTPUT_LENGTH` (default and maximum) |
| Time per call | 2 minutes | the same as `shell` |

Short answers are shown whole, and long ones share the room that's left. A cut
call ends with how much there was in all, so the agent knows what `max_output`
to ask for. The
native agent's `grep` is one such search. The code is `tools/explore.rs`.

### Make changes

When you ask the agent to work on your project, it can:

- Edit part of an existing file.
- Make many edits, in one file or several, in one step (see
  [Many edits at once](#many-edits-at-once)).
- Create a new file or replace the contents of an existing file.
- Update project or global memory that helps it remember useful context in
  future threads.
- Create named Actions for commands you use regularly.

Before a change is made, the app shows you what the agent wants to change,
including a readable before-and-after view for file edits. You can review it
before deciding whether to approve it.

#### Many edits at once

With `edit_files` the agent makes a list of edits, across any number of files,
in one call. Each edit names its file and does one of these:

| `action` | What it does |
|---|---|
| `replace` (the default) | `old_text` becomes `new_text`. It must be in the file once, unless `replace_all` is set |
| `insert_before`, `insert_after` | puts `new_text` right before or after `anchor` |
| `replace_between` | everything between `start` and the first `end` after it becomes `new_text`; both markers stay |
| `create` | makes a new file, with its folders. Over a file that exists only with `overwrite` |

- **All or nothing.** Every edit is checked before anything is written. If one
  doesn't fit, no file changes, and the agent gets every problem at once: the
  closest match and its line, or how many matches there are and where. If a file
  can't be written, the ones before it are put back.
- **In order.** Edits to the same file each see the result of the ones before.
- **You allow it as a whole**, once, with the diff of every file in it. If one of
  the files changed while you were deciding, nothing is written.
- **You see what it changed.** In the thread, the call opens to a diff per file, on
  the phone too.
- **Only the thread's checkout.** A path outside it is refused, also through a
  link.
- **It only edits.** It never runs a check or a formatter afterwards: the agent
  uses its shell for that.

A file keeps its line breaks (`\r\n` or `\n`), whichever the agent writes. The native
agent also has `edit_file` and `write_file`, for one change at a time, which small
local models handle better. The code is `tools/edit_files.rs`.

### Run commands

The agent can run a command in your project to inspect its output, perform a
task, or check its work, with the `shell` tool. By default the command runs
to completion and its output and exit code come back to the thread;
it's stopped after two minutes unless the agent asks for longer (up to ten).

For a command that keeps running or takes a while (a dev server, a test
watcher, a long build), the agent starts it in the background instead
(`background: true`), usually with a short `title` such as "Dev server": it
gets the terminal's id back at once and carries on, and the command appears
above the message box under that title, where you can open its
output and stop it (see [Background
terminals](./terminal.md#background-terminals)). When the command ends on
its own, or you stop it, the agent is told in a new turn with its exit
status (or that you stopped it) and the last part of its output, so it never
has to poll or wait.
The agent also has:

- `read_terminal`: the command's status (running, stopped, stopped by you, or
  exited with its code) and its output as plain text, colours and cursor moves removed.
  It can ask for only the output since its last read. It also reads a terminal
  [you mentioned](./threads.md#mention-a-terminal-or-a-browser-tab), one of
  your shells included. With `wait_for_text` it
  [waits](./terminal.md#waiting-for-output) until the command prints something,
  such as that a server is ready.
- `write_terminal`: type into the command, such as an answer to a prompt.
  This asks for approval like a command does.
- `stop_terminal`: stop it. Its output stays readable.
- `list_terminals`: the thread's background terminals and their status, and
  the terminals you mentioned.

Starting a command, in the foreground or the background, asks for approval
at Ask first and Auto-review; reading, listing and stopping don't. An external agent's calls
to these tools (and to every other AI Leash tool) never ask here: the agent
already asked you, or didn't, as its own mode says (see [Why permission
prompts appear](#why-permission-prompts-appear)).

You can also create named Actions for recurring commands, such as starting a
development server. The native agent needs your approval to create one
(for an external agent, its own permission level decides; see
[below](#why-permission-prompts-appear)). Once it exists, the agent can
start, stop, and check that Action without asking you to approve the same
predefined command every time.

For longer-running work, see [terminal.md](./terminal.md).

### Use web pages

The agent can open a web page in a [Browser tab](./browser.md), read it, click and type
in it, take screenshots, and see its console and requests. That's how it
checks its work on a site you're building. You can watch the page in a tab beside
the thread, and take it over, to sign in for example. Which sites it may open is up to you:
see [Agents in the browser](./browser.md#agents-in-the-browser).

### Work with additional agent help

When available, the agent can delegate separate pieces of work to background
sub-agents. It can then show you which sub-agents are running and read their
results, and send a finished one a follow-up (`message_sub_agent`) to
refine its work with the context it already has. Each can work in a [worktree of
its own](./threads.md#where-a-sub-agent-works). Any actions those
sub-agents want to take are still subject to the permission rules.

For more about this, see [threads.md](./threads.md#sub-agents).

### Plan and track work on the board

The agent can read and change the project's
[board](./project-board.md): list tasks and epics, read a task, add tasks
(several at once, creating any epic they name), change a task's fields or
status, and (from the project thread) start a task. A task can carry the ID and
links it has in another tracker, and `link_tasks` says which tasks a thread
works on (see [A thread's tasks](./project-board.md#a-threads-tasks)). Ask it to "plan this as
tasks" or "add a task for …" and the tasks show up on the board; it can also give each task the
agent, model, effort and permission it should start with. In a task's own thread it can update
that task without naming it, and is asked to move it to Review when its
work is done.
Which of these tools it has depends on the thread: only the project thread
gets `start_task`, and a sub-agent can only list and read tasks (see
[Planning by chatting](./project-board.md#planning-by-chatting)). The
native agent and external agents get the same set, and a call to one
the thread wasn't given is refused with a message saying which thread can
make it. A thread without a project (and its sub-agents and side threads) has
no board, so it gets none of them; a call says the thread has no project and
points at `attach_to_project`. The same goes for the Actions tools and for
`project`-scoped memory.

These don't need an approval prompt: they change the board, not your
files.

### Message other threads

Every thread but a sub-agent can message another with `send_message`: the
project thread (`"project"`), a task's thread (`"Task 12"`, or its own ID), from a side thread
its main thread (`"main"`, or `"parent"`), or any thread in the same project
by the handle or title `list_threads` shows. The other thread is woken to act
on it. Nothing is forwarded between threads on their own, so an answer comes
back only if the other thread sends one. A thread without a project gets these
tools too, and reaches other threads without a project. See [Messaging
between threads](./project-board.md#messaging-between-threads). Moving a task to Done removes its worktree, so the agent can only do
that when nothing would be lost; otherwise it's left for you.

The same threads can read another thread with `read_thread`. It takes `thread`,
which names a thread the same way `send_message`'s `to` does. It returns a
header with the thread's title, kind (project, task, side or plain thread),
project, its task's number, title and status if it has one, and its last
activity, plus a line saying when it's mid-turn and one telling the agent
to mention the thread in a reply as `@thread:<handle>`, which shows as a chip. Then comes the
transcript: your messages, the agent's, and messages and notes from other
threads, with each tool call cut to one line (its name and a short summary
of its input). Tool outputs and thinking are left out, and so are the
file contents a message's `@` mentions attached. It pages by transcript
lines (`offset`, and `limit`, which defaults to 2,000) like
`read_sub_agent`, and the header shows on every page. It reads the
database, so the thread doesn't need to be open. Any thread a handle reaches
can be read: you can already see every thread, and the agent only gets
handles from `list_threads` or from a thread you point it at. It only reads,
so it never needs approval. It reads a sub-agent too, by its handle or id
(say, from a sub-agent tab you dragged into the message box): the header
names it a sub-agent of the thread that spawned it, and says only that thread
can message it, with `message_sub_agent`. `send_message` can't.

### Check what its thread is right now

Every thread, sub-agents included, has a `thread_info` tool that reads the
thread's facts as they are now: its kind and project, for a task thread the
task's number, title and status, and who started it (the project thread,
which then expects a report, or you), plus whether it works in its own worktree or the
main checkout (for a thread without a project: **Project: none**, working
in your home folder). It leaves out what the agent can find out itself: the
branch name and worktree path (its working folder and `git branch`; the path is
given once the thread has switched to a worktree that isn't its own), and
which agent and model it is. What the agent is told about its thread at the start (see [What
the agent is told about its
thread](./context-and-memory.md#what-the-agent-is-told-about-its-thread)) can
go stale over a long run or after a compaction, so the guidance tells it
to re-check with this instead. The native agent answers it from the
database (`tools/thread_info.rs`, loading a fresh `ThreadContext`); an
external agent's MCP bridge relays it to the app over the same loopback
connection as the board tools (`mcp_bridge::server`), since the context it
was started with (`AI_LEASH_THREAD_CONTEXT`) is a snapshot from connect
time. It needs no approval.

### Say that something is left to clean up

With `set_needs_cleanup` an agent says whether its thread left something that
must be reverted or removed: extra worktrees, temporary files, database changes,
services (see [Cleaning up after a
thread](./threads.md#cleaning-up-after-a-thread)). It passes `needs_cleanup`:
true as soon as it makes something like that, false once nothing is left that has to go.
Every thread has it but the project thread, which is never marked as done. A
sub-agent and a side thread set it for the thread they belong to. They can't
clear it, as they don't know what others left. `thread_info` says whether it's
set. It needs no approval.

### Switch to another worktree

With `switch_worktree` an agent moves its thread to another checkout of the
project while it works, so one thread can go from one branch to the next
without disturbing what's in progress elsewhere. It takes one of:

- `worktree`: a worktree there is, by its path, the name of its folder or its
  branch, or `main checkout` for the project's own folder;
- `branch`: a new worktree on that branch, beside the ones AI Leash makes. A
  branch that exists is checked out there; any other is made, from `base` or,
  without that, from what the main checkout is on. If a worktree is on the
  branch already, the thread goes to that one.

Without either it lists the worktrees, and who works in each. Only worktrees of
the thread's own project will do. A plain thread and a task's thread have the
tool. A side thread moves along with its main thread, a sub-agent stays where it
was started, and the project thread stays in the main checkout.

The window follows: the branch bar, the diff and the files show the new
checkout. An open file becomes the same file there, or closes if there's none;
one with unsaved edits stays open, and is saved where it came from. What isn't
committed stays in the checkout the thread leaves, and terminals that run go on
where they started.

- **The native agent** works in the new checkout at once: its next call and the
  instructions it reads (`AGENTS.md`, skills) are from there. It asks you first,
  unless the thread has **Full access**.
- **An external agent** has one working folder per session, so it stays in the
  old one until its turn ends, while AI Leash's tools (`shell`, Actions,
  `open_file`) already work in the new one. Then AI Leash drops the connection,
  and the next message resumes the same conversation in the new folder, as when
  a thread is [tied to a project](#tie-a-thread-to-a-project). The result tells
  the agent this, and to use absolute paths until then.

You can [move a thread yourself](./ui-shell.md#move-a-thread-to-another-worktree)
too, between turns.

**Which worktrees are removed.** [Marking a thread as
done](./threads.md#marking-a-thread-as-done) or finishing its task removes its
worktree, but only one that's its own: one that was made as it was started, or
one the tool, or you in the worktree picker, made for it. One that it only switched to stays, and so does one where another thread
that isn't done, or a running sub-agent, works: that one goes with the other
thread instead. When a thread leaves a worktree that nothing removes that way,
it's marked as having
[something to clean up](./threads.md#cleaning-up-after-a-thread). A thread that
goes back to a worktree it left only borrows it, so its agent still has to
remove that one.

How it's built: `tools/switch_worktree.rs` finds or makes the checkout, and
`thread/worktree.rs` moves the thread there (`move_to`) and keeps track of whose
each worktree is (`threads.borrows_worktree`). The native loop reads its root
before every request. For an external agent the bridge relays the call to the
app, which queues the reconnect as `attach_to_project` does.

When you move the thread, that's `threads.switch_worktree`
(`thread/switch_worktree.rs`), over the same `move_to`. It holds the thread and
its side threads idle while it moves them (`queue::Claim`), and refuses if one is at work. A
worktree it made is removed again if the move fails. The agent is told where it is now at
its next turn: in front of the message for an external agent, whose session is
reconnected in the new folder, and as a note in the native agent's history. The
note isn't kept over a restart of the app.

### Tie a thread to a project

A thread that belongs to no project (see [Threads without a
project](./ui-shell.md#threads-without-a-project)) has an `attach_to_project`
tool, and no other thread does: not one already in a project, nor a
projectless thread's sub-agents or side threads. Its guidance tells the agent
to offer it when the conversation turns to a project, and to use it when
you agree. It takes one argument, `project`:

- a project AI Leash knows, by name (any case) or by folder path. If
  several projects share the name, it lists their paths to pick from; if
  none has it, it lists the known projects;
- or the absolute path (`~` is your home folder) of a folder to add as a
  new project. It must exist, and can't be the home folder itself.

Without `project` it lists the known projects. Attaching moves the thread,
with its sub-agents and side threads, into the project and points its
checkout at the project folder, so AI Leash's own tools work there at once.
The nav panel moves the thread under the project (adding the project if it
wasn't listed), and if it's the thread on screen, its project becomes the
open one. From the agent's next turn it's a normal thread in that project:
the project's `AGENTS.md`, memory, skills, Actions and board.

For an external agent the working folder changes from the next turn too:
AI Leash drops the agent's connection once the current turn ends (dropping
it mid-turn would cut the turn short) and the next message reconnects in
the project folder, resuming the agent's session with a plain ACP
`session/load` (v1) or `session/resume` (v2) that carries the new `cwd` and a fresh tool server for the
new context. If an agent can't resume a session in a different folder, it
says the earlier session couldn't be restored, as it does after a worktree
switch, and the next message starts a fresh one.

How it's built: `tools/attach_project.rs`. The native agent calls it
through `tools::execute_tool`; an external agent's bridge relays it to the
app (`mcp_bridge::server`), which answers it without needing a live ACP
session. It updates the rows (`db::attach_thread_to_project`) and
`AppState::thread_roots`, queues the reconnect
(`thread::reconnect_after_turn`, run when `thread::turn_ended` marks the
turn done), and has the thread's row told anew. A window that has the thread open
goes along to its project (`store/hostChanges.ts`). It needs no approval: it changes no files, and the guidance has
the agent ask you first.

### Read the main thread, from a side thread

A [side thread](./threads.md#side-threads) gets two tools of its own, and
no other thread does:

- `read_main_thread` reads the thread it was opened from as you see it
  outside the "Worked for" sections: each turn's opening message (yours,
  or a message or note from another thread) and the agent's final reply,
  with how much work the turn took (its tool calls and intermediate
  texts). The latest 10 turns by default (`limit`, up to 50), numbered
  from 1, oldest first; `before` pages back.
- `read_main_thread_turn` lists what happened inside one turn's Worked for
  section, in order: each tool call's name and a short summary of its
  input (a file path, a command, a pattern) and the agent's intermediate
  text.

Neither returns tool outputs or thinking, and a turn still running is
marked as such. Both read the database, not the screen
(`tools/main_thread.rs`, `split_turns`): a turn starts at a user message or
a note, and its reply is the trailing run of agent text that closes it,
the same split the transcript makes when it folds a finished turn. Long
messages and replies are cut at 3,000 characters with a note of how much
was left out. The native agent runs them directly; an external agent's
bridge relays them to the app, which answers them in-process. They need no
approval.

### Show you a file

The agent can open a file for you in the file viewer of its thread's side
panel with `open_file` (a path, and optionally a line). It's told to do this
after writing or reworking a document you should review, such as a spec or a
plan, so you can read it right there: Markdown opens in its rendered
Preview (see [Preview Markdown](./editor.md#preview-markdown)), an image or
PDF in its viewer (see [Images and PDFs](./editor.md#images-and-pdfs)), and an
`.html` file running in a browser tab (see [HTML
files](./browser.md#html-files)), read again each time the agent opens it, or in
the editor if you've set HTML files to open as source (the agent is told which);
with a line, the file opens in Source with that line selected. A sub-agent's call opens
the file in the panel of the thread that spawned it (one that works in another
checkout can't, and is told so), and a call from a thread
you aren't looking at adds the tab to that thread for when you go back to it.

The path must be a file inside the thread's own checkout (its worktree, for a
task thread); anything outside it is refused, and so is a binary file the
panel can't show (anything but text, images and PDFs): the agent is told
the file isn't supported, and nothing opens. It only shows the file, so it
needs no approval. The native agent and external agents both have it: the
tool resolves the path against the thread's checkout and tells it on the topic
`opened_files`, which the app opens the tab from
(`tools/open_file.rs`, `followOpenedFiles`); an external agent's MCP bridge
relays the call to the app like the board tools.

### Use project skills

Projects may provide optional skills with specialized instructions. The
agent can load one when it is relevant to your request. Skills add guidance
for a particular kind of work; they do not bypass the app's permission
controls.

For more about skills and remembered context, see
[context-and-memory.md](./context-and-memory.md).

## How the agent knows which tool to use

You don't need to tell the agent to use its tools. AI Leash tells the agent it
is running inside a harness that shows its work in the UI, so it should use
the harness's tools, which you can see and review, rather than doing things
out of sight. Every thread starts with built-in guidance about when to
reach for each one: look through the
project before answering, run long-lived commands such as a development
server as an Action instead of a one-off command, save lasting preferences to
memory when you state them, split independent parts of a request across
sub-agents, put planned work on the board as tasks, show the data part of
a reply (a table, figures to compare) as a rich reply instead of a
Markdown table while the rest stays Markdown, open a document it wrote for
you to review with `open_file`, and end each turn that did work
with a short summary of what it did and what's left. The longer how-tos —
[rich replies](./threads.md#rich-replies), [HTML
previews](./threads.md#html-previews), the board, Actions and the browser — are
[built-in guides](./context-and-memory.md#built-in-guides) the agent reads
with `read_guide` before using the feature; the guidance names each one. Before
those rules it's told what its thread is for — a project thread, a task's thread,
a sub-agent, a side thread or a plain thread (see [What the agent is told about its
thread](./context-and-memory.md#what-the-agent-is-told-about-its-thread)). The native agent is also shown which Actions and skills already exist, so it can
reuse them without having to look them up first. Your own `AGENTS.md`
instructions are added after this guidance, so they can refine or override it.

External agents connected over ACP get the same guidance, from the same
builder, for the AI Leash tools they can reach (`shell` and the background
terminal tools, Actions, memory, sub-agents, the board, `read_guide`,
`thread_info`, `open_file`, the browser, and in a side thread `read_main_thread` and
`read_main_thread_turn`), with the same "This thread" section and guide
pointers, when they connect, including a preference for those over their own
built-in equivalents so the work shows up in the app: they're told to
start anything long-running (a server, watcher, long build or test run)
with `shell` and `background: true`, never their own shell's background
mode, `&` or `nohup`. Short commands can still go through their own shell;
those show as tool calls in the thread. The first message repeats the
background rule, since agents with a background mode of their own (Claude
Code's Bash) follow their prompt more than the tool server's instructions. Instead of the
lists, they're told how many Actions and skills exist and which tool lists
them (`list_actions`, `list_skills`), which keeps the instructions short
enough that Claude Code doesn't cut them off.

For files, agents keep their own tools, but for Claude Code with AI Leash's own
adapter. It gets [`edit_files`](#many-edits-at-once) and
[`explore`](#looking-around-in-one-call) in place of its own `Edit` and `Write`,
as it otherwise chains shell commands to do several things in one step:

- **Always at hand.** Claude Code looks up the tools of a server when it needs
  them, and would reach for its shell first. These two are marked
  `anthropic/alwaysLoad`, so it has them from the start.
- **Room for long answers.** Claude Code moves an MCP answer over 50,000
  characters to a file. `explore` declares longer ones
  (`anthropic/maxResultSizeChars`), so they stay in the conversation.
- **Ahead of the shell.** In **Full access**, Claude Code tells Claude that reading
  and editing through Bash is fine. The adapter's part of the system prompt says
  that `explore` and `edit_files` come first there too.
- **No second way to edit.** `Edit` is off. `Write` only takes the plan file, which
  Claude Code writes in plan mode; for anything else it points to `edit_files`.
  `Bash` stays, also for files outside the project, and so does `Read`, which
  shows images and PDFs.
- **Permissions.** `explore` never asks. `edit_files` asks at **Ask first**, with the
  diff of all its files. **Auto-review** allows it as it does Claude's own edits, but
  leaves files that are hidden or in a hidden folder (`.git`, `.claude`, `.env`)
  to Claude Code's own check.

Any other agent gets them once it says that it can turn its own edits off
(`replaces: ["fileEdits"]`, see
[context and memory](context-and-memory.md)): with both, it would have two ways
to edit.

AI Leash also tells every external agent, when it connects, that it can run
terminals for it (ACP's `terminal` client capability). An agent that uses
it runs its own shell commands through AI Leash's terminals instead of its
own processes, so they appear above the message box too, and a
tool call that shows a terminal shows that terminal's output in the
transcript. Whether an agent does so is its own choice; nothing is
agent-specific. Neither Claude Code adapter (AI Leash's `acp-claude` or
the community `claude-agent-acp`) does: Claude Code runs Bash itself and
only reports its output, so for Claude the instructions above are what
keeps background terminals in AI Leash's terminals.

## Why permission prompts appear

Some actions can change files, alter project settings, or execute commands.
Those actions may have consequences beyond the current thread, so the
app asks for your approval before allowing them.

At **Ask first**, you receive a prompt whenever the agent requests permission
for an action that needs it. The prompt takes the message box's place until
you answer, and explains what the agent wants to do:

- For a file change, you can review the proposed additions, removals, and
  surrounding unchanged lines.
- For a command, you can read the command before it runs.
- For another approved operation, you can review the description shown by the
  prompt.

The agent waits for your decision. Nothing is changed or run until you
approve it.

## Your choices

When a prompt appears, choose:

- **Allow once** to allow that specific request.
- **Deny** to block it. The agent is told that you denied the request and can
  adjust its approach or ask what you would prefer.

The prompt is a compact card in the message box's place, marked by an amber
icon and label: a one-line header (what the agent wants, whether a sub-agent
is asking, and how long it has been waiting), the request itself, the
agent's reason when it gave one, and one row of small buttons, **Allow
once** first. For an external agent's command (an ACP tool call of kind
`execute`), the command is shown as the code — taken from the call's
`rawInput.command`, or its title with any backticks removed — and the
call's own text, usually the agent's description of the command, as the
reason underneath. It is keyboard-first, and each
button shows its key:

| Key | Does |
|---|---|
| `Enter` or `1` | **Allow once** |
| `Esc` or `2` | **Deny** |
| `[` / `]` | step through several waiting requests ("1 of 3") |
| `Tab` | move between the buttons |

The keys only act while the prompt has focus. It takes focus when it appears,
unless you're typing somewhere else (another text field, the terminal or the
editor) — then click it or `Tab` to it. For a moment after it appears it
ignores `Enter` and the number keys, so an `Enter` meant for the message you
were typing can't approve a request you haven't read; `Esc` works at once.
After you answer, focus returns to the message box.

A thread and the sub-agents it started can each be waiting on you at
the same time: their requests share one prompt, oldest first, and the prompt
says when one comes from a sub-agent.

One prompt has a third choice: when the agent would open a website
that isn't on [your list](./browser.md#which-sites-open), **Always allow** (`2`,
with **Deny** on `3`) adds it to the list. It's asked at every level and for every
agent. Other prompts have no "always allow this action". At Ask first, later file changes and commands produce their own
prompts, so you remain involved in each approval.

The permission control beside the thread input also lets you choose a level,
the same three our ACP adapters offer:

- **Ask first** — show a prompt before every action that needs approval.
  This is the default and gives you the most oversight.
- **Auto-review** — file edits inside the project (`edit_file`,
  `edit_files`, `write_file`), and what the agent does in its browser on sites you allowed, run
  without a prompt; shell commands, memory updates and new Actions still ask.
- **Full access** — automatically approve permission requests for the
  current thread, without showing prompts (a new website still asks). Use this only when you are
  comfortable letting the agent carry out those actions on your behalf. You
  can switch back at any time.

Read-only exploration does not require permission at any level. Actions
that you have already defined are also treated as pre-approved when the
agent starts or stops them.

These prompts are for the native agent (Ollama or an OpenAI-compatible
provider). An external agent such as Claude Code or Copilot calls AI Leash's
own tools (`shell`, `write_terminal`, `create_action`, `update_memory` and the
rest) through the MCP
bridge, and its own permission level already decides whether to ask you about
each of those calls. So AI Leash doesn't ask a second time: a call that
reaches it from an external agent runs as approved. The agent's own requests
to edit files or run commands still use the prompt below the thread (see
[Threads](./threads.md#work-with-tools-safely)).

`edit_files` is asked the same way for every agent. An external agent only has
the call's arguments to show, so AI Leash works out the diff itself, before the
prompt opens (`edits_ask` in `acp/permissions.rs`). If the edits don't fit the files as
they are, the prompt shows the arguments and says why.

What a call changed is saved with it as a git patch (`ToolCall.diff`). For an external agent
the MCP bridge makes the edits, but the agent reports the call, without a
diff: `edit_files::Diffs` keeps each until the call with the same arguments is over.

In the code, `tools::execute_tool` takes the caller (`BackendKind::Native`
from the agent loop, `BackendKind::Acp` from `mcp_bridge::server`), and
`request_permission` approves an ACP caller's call without a prompt
(`tools::permissions::needs_prompt`). The level (`PermissionLevel`, kept per
thread in `AppState::permission_levels`) applies only to native calls; a
call says whether it's of the kind Auto-review runs (`in_auto_review`). A site
for the browser goes through `ask_for_site` instead, which always asks.

## Staying in control

The agent works within the project you opened, and permission prompts give
you a chance to inspect consequential actions before they happen. You can
keep Ask first while reviewing changes one at a time, deny anything
that does not match your intent, or use Auto-review or Full access for a
thread where you want the agent to work with fewer interruptions.

If you are unsure what a proposed command or change will do, deny it and ask
the agent to explain or take a safer, smaller step.
