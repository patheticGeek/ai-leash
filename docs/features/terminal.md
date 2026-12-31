# Terminal

AI Leash includes an interactive terminal alongside your conversation with an
agent. Use it for commands you want to run yourself, or to watch commands
that an agent starts while it works on your project.

The terminal is a real shell, so it supports the commands, prompts, and
interactive programs you normally use in your project. It is different from
the agent's shell tool, which lets an agent run a command and return its
output in the thread. See [Tools](./tools.md) for more about that
separate feature.

## Open a terminal

1. Open the tab picker with the **+** button in the side panel.
2. Choose **Terminal**.
3. Type a command and press **Enter**.

The terminal opens in the project you are currently working in. You can use
it to inspect files, install dependencies, run tests, start a development
server, check version-control status, or perform any other task supported by
your usual command-line tools.

You can interact with a running command just as you would in a normal
terminal. For example, press **Ctrl+C** to stop a process that is running in
the foreground. The terminal adjusts to the available space as you resize the
side panel. If the shell itself exits, the tab shows a dimmed
**[process exited]** line; close the tab and open a new terminal to start
again.

Terminal text uses the code font from **Settings > Fonts**; see
[Fonts](./ui-shell.md#fonts). The terminal has the same background and text
colour as the app's code blocks, and its 16 ANSI colours come from the same
code palette (red from tags, green from strings, blue from functions and so
on, `terminalColors` in `packages/ui/src/panels/`), so coloured output matches the code around
it.

A terminal is an ordinary tab. It opens in the side panel, and you can drag
it into the thread area and back without losing its shell or scrollback; see
[Moving tabs](./ui-shell.md#moving-tabs-between-the-thread-area-and-the-tool-panel).
There is no separate terminal drawer at the bottom of the window.

## Use multiple terminal tabs

Each time you choose **Terminal** from the tab picker, AI Leash opens another
independent terminal tab. This is useful when you need to keep several
processes running at once, such as:

- a development server in one tab;
- tests, logs, or a file search in another;
- a separate shell for quick commands.

Switch between terminals by selecting their tabs. Close a terminal with the
**x** on its tab when you are finished with that shell and its running
processes.

## Terminals on your other devices

The shells are the computer's, whichever device opened them: the computer and
the [phone app](./mobile.md#a-terminal-of-your-own) see the same ones and can
open any, live. Which tabs you have open is each device's own.

In the tab picker, **Terminals from other devices (N)** lists the shells a
phone opened in the checkout you're in that have no tab on the computer, each
with the phone's name. It shows three rows and scrolls, and isn't there when
there are none. Choosing one opens it as a tab. The phone lists every shell of
its checkout, the computer's tabs among them. Neither lists another
checkout's.

A shell's name and its "Terminal N" number are the same everywhere. Closing
one (its tab's **x**, **Ctrl+W**, **Close terminal** on the phone or in the
list) ends the shell on every device that shows it. Going back on the phone, or
switching threads, only leaves the screen.

A shell has one size: that of the device that typed in it or opened it last.
The others show it at that size until you type in it there or open it again,
so on the phone a shell sized by the computer is wider than the screen and pans
sideways.

A shell you opened from another device's list isn't yours to end by leaving:
deleting the thread you opened it in, or leaving a new thread you never sent,
only takes its tab away.

## Links

Web addresses in a terminal's output are links: **Ctrl+click** one (⌘+click on
macOS) to open it in your browser. A plain click stays the terminal's, so you
can still select the text. Links that programs print with a text of their own
work the same way; point at one to see where it goes. This also works in
Actions and in agents' background terminals (`enableTerminalLinks` in
`lib/terminalLinks.ts`, on xterm's web-links addon).

## Terminal titles

Each terminal tab is titled the way a real terminal window is, so several
tabs are easy to tell apart. The title comes from, in order:

1. **A name you gave it.** Double-click the tab, or right-click it and choose
   **Rename terminal…**. Your name stays until you change it; saving it empty,
   or choosing **Use automatic title** from the same menu, brings back the
   automatic title.
2. **The title the shell or a program sets** with the standard OSC 0 / OSC 2
   escape sequences, as shell prompt themes (bash/zsh hooks, fish, starship)
   and programs such as vim, htop, ssh and tmux do. The tab follows them, for
   example from `npm run dev` back to `~/proj` when the command ends. Empty
   titles are ignored.
3. **The program running in it**, when nothing has set a title.
4. **The command it was opened with**, for a terminal opened from a thread's
   **Open in a new terminal** button.
5. **Its working directory**, shortened with `~`.

Otherwise it keeps its "Terminal 2"-style name. Long titles are cut short on
the tab and shown in full when you hover it.

A terminal's icon turns amber while a program is running in it, and goes back
to plain when the shell is idle at a prompt, matching an Action's output tab.

## Output across sessions

A shell runs until you close it or quit AI Leash. Switching to another thread
leaves it running: whatever it's doing carries on, and when you come back the
tab shows the same shell with everything it printed meanwhile.

When AI Leash restarts, its terminal tabs come back with their earlier output
shown above a new shell prompt, under a dimmed line such as
**— restored from Nov 28, 14:03; previous session ended —**. The old shell
and anything running in it are gone; only the output is kept. A restored tab
keeps its name and its last title until the new shell sets one, and a command
it was opened with isn't typed again. The phone lists these too, and opening
one there starts it the same way.

Each terminal keeps the last 5,000 lines of output by default; change it in
**Settings > Terminal > Scrollback** (1,000 to 100,000 lines). The same
number of lines is what the computer saves and shows again after a restart, and
a change applies to open terminals too. A terminal's output is saved every few
seconds while it changes, and once more when AI Leash quits. If the app is
killed instead, the last few seconds may be missing next time.

Closing a terminal ends its shell and discards its output; it doesn't come
back. Deleting a thread ends the shells started in it the same way, and so does
leaving a new thread you never sent, since its tabs aren't kept.

## Run a command from the thread

Shell code blocks in the thread have an **Open in a new terminal**
button. It opens a new terminal tab with the command already typed at the
prompt, without running it, so you can read it, edit it if needed, and press
**Enter** when you are ready.

## Watch an Action

Actions are named commands that you can save and run repeatedly, such as
`npm run dev`, a test command, or a project-specific script. They are useful
for commands that you and the agent use often, especially commands that stay
running in the background.

Open the **Actions** tab from the tab picker to:

- add an Action by giving it a name and command;
- run or stop a saved Action;
- edit or delete an Action;
- open the Action's terminal output.

Selecting an Action opens its own terminal tab. When the Action is running,
that tab shows its live output, and you can interact with the process there
when it accepts input. If the agent starts an Action, you can open the same
Action tab to follow along without losing the output that has already been
produced. After the Action stops or exits, the tab keeps showing that run's
output, and opening the tab later still shows it. When you run the Action
again, the tab follows the new run and clears the previous output as soon as
the new run starts.

## Background terminals

When an agent starts a command that should keep running while it works —
a development server, a test watcher, a long build — it runs it in a
background terminal instead of waiting for it (the `shell` tool's
background mode; see [Run commands](./tools.md#run-commands)). External
agents that use AI Leash's terminals for their own shell commands (ACP v1's
terminal support) land here too. ACP v2 dropped the client-side terminal
methods, so a v2 agent runs its commands itself and its output shows in the
tool call instead.

While a background terminal runs in the thread (or one of its sub-agents), the
banner right above the message box counts it ("1 background terminal
running", joined with the running sub-agents' count; see [Sub-agents in
the agent thread guide](./threads.md)). Expanded, the banner lists each
command on its own row: its name, how long it has run and a stop icon. A
sub-agent's commands are nested under that sub-agent's row, and the
thread's own come after the sub-agents. When the agent gave the command a
short title (`shell`'s `title`, like "Dev server"), the row and the output
tab show that instead of the command. A long title or command is cut to
one line, with the full text on hover. Select a row to open its output.
It goes away once nothing is running; there's no list of finished ones.

Selecting a row opens the command's output in a terminal tab of its own in the
side panel. Its first line is the command that was run, after a dimmed `$`,
as a shell echoes it at its prompt (written by the tab, in `showRun`, not
into the output, so `read_terminal` still returns the output alone). It follows the output live and keeps it after the command
ends; while the command runs you can type into it, as in an Action's
terminal. The tab's icon is blue while the command runs, green after a
clean exit, red after a failure and grey once stopped.

When the command ends on its own, or you stop it, the agent is told in a
new turn, as when a sub-agent finishes: the transcript gets a
`terminal_exited` entry with the command's status and the last part of its
output, and the agent reacts to it. If you stopped it, the agent is told that
it was you and not a crash, so it doesn't investigate or start it again
unless you ask. The entry shows on the right like a
sub-agent's result, **Terminal finished** (or **failed**, **stopped**) and
the command's title, never folded into a turn's work; open it for the
status and output. The turn it starts folds apart from the one before. It doesn't need to poll. If the agent
stopped the command itself, or the thread was cleared or deleted, nothing is
sent; a sub-agent's commands end quietly too, since a sub-agent is a
one-shot job. The agent can also read the output at any time with
`read_terminal` (as plain text, without colours or redrawn progress lines),
type into the command or stop it.

#### Waiting for output

An agent is told when a command ends, but not what it prints on the way. To know
that a server is up, it reads with `wait_for_text` instead of guessing with
`sleep`. The call comes back as soon as one of these happens, says which, and has
the output with it:

- the text is in the output, also if it was there already
- the command ends first, with how it ended, so a server that crashed
  doesn't take up the whole wait
- the time is up: `timeout_secs`, 120 seconds unless the agent says otherwise and
  600 at most, as for `shell`. The command keeps running
- you stop the turn

It looks for exactly that text, in the output without colours and cursor moves,
and with `since` only in what came after that. `read_action` can wait in the same
way for an [Action](./actions.md), and `read_terminal` for a terminal you mentioned
(in a shell of yours, `since` doesn't count). The code is
`tools/wait_for_text.rs`. The MCP bridge answers a call that waits apart from the
others, so the agent can go on with those.

What's kept, and when commands end:

- Each command keeps its last 256 KB of output; older output is dropped
  from the front.
- A thread keeps its 20 most recent finished background terminals; older
  finished ones are dropped as new ones start. Running ones are never
  dropped.
- Clearing or deleting the thread ends its background terminals and forgets
  them. An external agent's own terminals end when its connection does.
  Removing a worktree ends those that run in it, also without a word to the
  agent. Quitting AI Leash ends them all. Nothing is kept across restarts.

## Everyday use with an agent

The terminal is a convenient place to verify or complement the agent's work:

- run a test or build after the agent makes changes;
- inspect the current project state while discussing the next step;
- keep a development server available while the agent edits files;
- view the output of a long-running Action without putting it in the thread;
- run a one-off command yourself when you want direct control.

Terminal sessions belong to the project and thread you are working in,
so you can keep your command-line work next to the relevant agent
thread. A thread's terminals keep running while you work in
another one.

To show the agent what a terminal says, drag its tab onto the message box, or
choose **Mention in thread** in the tab's menu (see [Mention a terminal or a
Browser tab](./threads.md#mention-a-terminal-or-a-browser-tab)). That works for
your shells, an Action's output and a background terminal. The agent gets what
it shows and can read it again with `read_terminal`, but can't type into it or
stop it.

## How it works

- **One topic for whatever runs in a terminal.** A shell, an Action's run and an
  agent's background terminal each have an id, and `terminal {terminalId}` is
  what's in it: how it is (`info`: command, title, status, exit code, size, and
  for a shell what runs in it) and what it said. `terminals.write` and
  `terminals.resize` go by the same id. The host keeps the last 256 KB of each
  (`run.rs`), so a client that comes later, or a window that's loaded anew,
  goes on with the same terminal (for a shell, from its screen: see below).
  Output comes as bytes in base64 with how many
  came before them, so nothing is written twice, and a client that can't keep up
  misses the oldest instead of holding everything up (`terminals.rs`'s `join`).
- **In the window,** `followTerminal` (`@ai-leash/client/terminals`,
  which the phone app uses too) follows one: it writes each byte
  once, and types and sizes one request after the other, since two on their way
  together can arrive in any order.
- **A program that doesn't read what's typed** holds up its own terminal's
  typing and no other's: each has a lock of its own for that (`pty.rs`).
- **The host keeps each shell's screen** (`terminal_screen.rs`): an emulator,
  [`alacritty_terminal`](https://crates.io/crates/alacritty_terminal), takes in
  all the shell says, reflows it on a resize and keeps as many lines as
  Settings > Terminal > Scrollback. A client that opens a shell gets that as
  escape sequences (`TerminalState.screen`: history, screen, the alternate
  screen of a full-screen program, modes and cursor), as much of it as fits in
  a message, and then the output since. One that only lost the connection says
  what it has (`have`) and gets just the bytes after it, while the host still
  has them. The raw output isn't replayed, because prompt themes draw with
  cursor moves relative to the screen size, and at another size those land
  elsewhere and their erases wipe the lines above.
- **What's saved for after a restart** is the same emulator's lines and colours,
  without the alternate screen or terminal modes, every five seconds while the
  shell says something (`SAVE_EVERY`), when it exits and when the app quits
  (`finish_all`), into the `terminals` table (`db/terminals.rs`).
- **The list of shells** is the topic `terminals {checkout}`: id, thread, the
  phone it was opened on (`openedOn`), status, name, number, title and what
  runs in it. `terminals.set_name` names one and `terminals.close` ends it.
  The window also follows all of them (`store/hostTerminals.ts`): a tab whose
  shell is gone from the list closes, and names and numbers are the host's.
- **Size and answers.** `terminals.start` and `terminals.resize` carry the
  client's own id (`viewer`), which is `info.sizedBy`. A client that doesn't
  own the size shows the shell at it, and doesn't answer what a program asks
  its terminal (cursor position, colours and so on), so that one client does
  (`openShell` in `@ai-leash/client/terminals`, the window's and the phone's).
- `crates/core/src/terminals.rs` has the shells: it stamps when each
  one ended, for the divider, and a one-second poller compares the
  terminal's foreground process group with the shell's pid (busy vs
  idle) and reads the program's command line and the shell's cwd through the
  `sysinfo` crate (Linux and macOS), which are in the topic's `info`.
- The xterm of each tab lives in `terminalSessions.ts`, keyed by tab
  id, not in `TerminalPanel.tsx`: the panel only attaches the terminal's
  element to its container, so its unmounting on a thread switch
  leaves it following its shell. `endTerminal` ends both; the store calls it
  (through `endTabs`) when a tab is closed, its thread
  deleted, or an unsent new thread is left. For a tab that shows another
  device's shell, the last two only drop the xterm (`dropTerminal`). The host ends a deleted thread's
  shells by itself, too, whoever deleted it. When a worktree is removed, it
  ends the shells that were started there and waits for them to be gone
  (`checkouts::stop_all_in`); their tabs stay, with what they show, as the
  thread goes on in the main checkout. An Action tab's xterm is kept
  the same way, in `actionTerminals.ts` keyed by checkout and Action, so
  switching back to a thread with one open doesn't build a new xterm (`open`
  plus the first `fit` take 400-600 ms in WebKitGTK). It follows its run's
  output while off screen. Since the process isn't the terminal's, the
  least recently shown are dropped past eight, not on tab close.
- Right after `open`, `hoistXtermStyles` (`xtermStyles.ts`) moves the
  `<style>` elements xterm keeps inside its own element into `<head>`.
  Their rules are scoped by class, so they still apply. Left inside, every
  re-attach of a kept terminal re-inserted three stylesheets and WebKit
  restyled the whole app for it, 130-250 ms per thread switch.
- A terminal's shell starts the first time its tab is on screen and its
  size has held still for a moment (`START_SETTLE_MS`), at that size, not at
  xterm's 80x24 default. And while a program has the cursor saved (ESC 7 or
  CSI s) without restoring it yet, a resize waits for the restore, up to
  `MAX_RESIZE_HOLD_MS`. Prompt themes such as p10k save the cursor as the
  instant prompt appears and restore it, then erase below, once zsh has
  loaded, a second or more later. A resize in between reflows the screen
  under the saved position, and the erase wipes the lines above the prompt.
- A terminal is refitted to its container once the container's size has
  held still for a moment (`watchTerminalSize`, 120 ms), not on every frame
  of a pane drag: a refit reflows and redraws xterm's whole buffer, which
  takes far longer than a frame, so the terminal keeps its old size until
  the drag pauses. A hidden tab being shown is refitted at once, a hidden one
  (no size) isn't refitted, and `terminals.resize` is only sent when the size in
  cells actually changed, in both `terminalSessions.ts` and
  `actionTerminals.ts`.
- Output goes out as the host API's other events do
  (`crates/core/src/host/feed.rs`): a chunk after a quiet spell at once, so
  typing echoes without delay, and anything that arrives within 8 ms of the last
  message with the rest of that time's, so a flood of output isn't an event per
  read.
- A row is keyed by the terminal's id (`terminal:<uuid>` for one opened in the
  window), which the tab keeps in the saved tab state, so after a restart the
  tab finds its shell. `terminals.start` takes that id. When its shell still
  runs, that only sizes it (`isResumed`). Otherwise it starts one, below what
  was saved and the divider. One closed since the app started isn't started
  again, so that a client which hasn't heard yet can't bring it back.
- Titles: the client that shows a shell derives the automatic title
  (`openShell`); the window stores it on the tab (`title`), and a rename sets
  `userTitle` and the host's name. `tabTitle()` in `panelSlice.ts` picks
  between them and the tab's `label`. The automatic title is saved to the row,
  debounced by a second, for the lists and the restore.
- Closing a tab calls `terminals.close`, which ends the shell and deletes its
  row. At startup the host drops the rows of shells whose thread is gone, and
  of those a new thread that was never sent had. `terminals.save_screen` and
  `terminals.keep` do nothing now; they stay for clients that send them.
- Platforms: on Linux and macOS a tab runs `$SHELL` (bash if unset) and
  commands run through `$SHELL -c`. On Windows both use PowerShell 7
  (`pwsh`) when it's on `PATH`, else Windows PowerShell, with `-Command`
  for a command line (`platform.rs`). The Windows pseudo-console has no
  foreground process group, so a tab there gets no running cue and isn't
  titled from its program.
- An Action's terminal isn't saved; its last run's output is kept as
  described in [Actions](./actions.md). Agents can't read terminal tabs'
  titles or output.
- Background terminals (`crates/core/src/bg_terminals.rs`) are ptys started by
  `pty::spawn_agent_pty` (the command through `$SHELL -c`, PowerShell on Windows, or an ACP
  program with its arguments, with `PAGER=cat`/`GIT_PAGER=cat` since nobody
  is there to page). Their output goes into a `run::Run`, the same bounded,
  offset-addressed buffer an Action's run uses, whose id is the terminal's
  id, so the output tab (`RunTerminal`) shows it the way an Action's tab
  does (`showRun` in `@ai-leash/client/terminals`). The end line
  says `[command exited]`. The topic `background_terminals` has those of a
  thread, all of them each time (`apps/desktop/src/data/bgTerminals.ts`), and
  `terminals.stop` is the user's stop. A terminal is owned by the thread that started
  it and listed under its owner (the owner thread for a sub-agent's).
  `backend::close` (clear or delete) kills a thread's processes and drops its
  terminals; the app's exit hook kills every process.
- The exit notice: `terminal_tools::watch_exit` waits on a `shell`
  background terminal's end and hands `exit_notice` (its status line and
  the last 4,000 characters of its plain output) to the thread's backend as a
  `BackgroundResult` (`Backend::deliver_background_result`, which sub-agent
  results use too). A stop from the UI (`stop_by_user`) sets the terminal's
  `user_stopped`: its status reads `stopped by the user`, without the kill's
  exit code, and the notice (and ACP's `terminal/output`) says it didn't
  crash. The notice then leaves the output out (`read_terminal` still has
  it). The native backend waits for any turn in flight
  (`thread::await_idle`), opens a turn with a `turn_start` row and the
  `terminal_exited` tool entry (`thread::open_background_turn`) and runs it,
  nobody having typed it; the ACP backend queues it on the connection
  (`AcpCommand::Background`), which opens the turn the same way when it
  gets to it and sends the agent a prompt. Results that came in while a
  turn ran open the next one together. The frontend shows the entry as
  `packages/ui/src/thread/TerminalExit.tsx`. `stop_terminal`, `backend::close` and app exit
  `silence()` a terminal first, so it ends without a notice. The frontend
  banner is `features/thread/containers/RunningBanner.tsx`, which groups the
  commands by `BackgroundTerminal.threadId` (the thread or sub-agent that
  started each one).
- The agent-facing tools are in `tools/terminal_tools.rs`, shared by the
  native agent and the MCP bridge. `read_terminal`'s text is
  `bg_terminals::plain_text`: escape sequences dropped, `\r\n` as `\n`, a
  line redrawn with `\r` kept as its last state.
- `read_terminal` also reads a terminal you [mentioned to the
  thread](./threads.md#mention-a-terminal-or-a-browser-tab), by the mention's
  handle, and `list_terminals` lists those. A mentioned shell is read as its
  screen and scrollback now (`since` is ignored; `Screen::text`), or what was
  saved of it when it isn't running. `write_terminal` and `stop_terminal`
  refuse a mentioned terminal that isn't the thread's own.
- ACP terminals (`crates/core/src/acp/terminals.rs`), on ACP v1
  connections only (`acp/connection_v1.rs`): the client advertises
  `clientCapabilities.terminal`; `terminal/create` starts a background
  terminal (origin `acp`, in the request's `cwd` or the thread's checkout,
  with its `env`), `terminal/output` returns the plain text cut to the
  request's `outputByteLimit`, `terminal/wait_for_exit` answers from its own
  task once the process ends (a request handler blocks the connection's
  dispatch loop, and a server may never exit), `terminal/kill` stops it,
  and `terminal/release` stops it and stops answering for it while it stays
  listed. A terminal only answers the session that created it. When the
  connection ends, every terminal it created is released.
