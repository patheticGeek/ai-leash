# Terminal

AI Leash includes an interactive terminal alongside your conversation with an
agent. Use it for commands you want to run yourself, or to watch commands
that an agent starts while it works on your project.

The terminal is a real shell, so it supports the commands, prompts, and
interactive programs you normally use in your project. It is different from
the agent's shell tool, which lets an agent run a command and return its
output in the conversation. See [Tools](./tools.md) for more about that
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
on, in `lib/terminalTheme.ts`), so coloured output matches the code around
it.

A terminal is an ordinary tab. It opens in the side panel, and you can drag
it into the chat area and back without losing its shell or scrollback; see
[Moving tabs](./ui-shell.md#moving-tabs-between-the-chat-area-and-the-tool-panel).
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
4. **The command it was opened with**, for a terminal opened from a chat's
   **Open in a new terminal** button.
5. **Its working directory**, shortened with `~`.

Otherwise it keeps its "Terminal 2"-style name. Long titles are cut short on
the tab and shown in full when you hover it.

A terminal's icon turns amber while a program is running in it, and goes back
to plain when the shell is idle at a prompt, matching an Action's output tab.

## Output across sessions

A terminal runs until you close its tab or quit AI Leash. Switching to another
conversation leaves it running: whatever it's doing carries on, and when you
come back the tab shows the same shell with everything it printed meanwhile.

When AI Leash restarts, its terminal tabs come back with their earlier output
shown above a new shell prompt, under a dimmed line such as
**— restored from Nov 28, 14:03; previous session ended —**. The old shell
and anything running in it are gone; only the output is kept. A restored tab
keeps its last title until the new shell sets one, and a command it was
opened with isn't typed again.

Each terminal keeps the last 5,000 lines of output by default; change it in
**Settings > Terminal > Scrollback** (1,000 to 100,000 lines). The same
number of lines is what a terminal saves and shows again after a restart, and
a change applies to open terminals too. Output is saved every few seconds
while it arrives, when the shell ends, and when the app quits.

Closing a terminal tab ends its shell and discards its output; it doesn't
come back. Deleting a conversation ends its terminals the same way, and so
does leaving a new thread you never sent, since its tabs aren't kept.

## Run a command from the chat

Shell code blocks in the conversation have an **Open in a new terminal**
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

## Everyday use with an agent

The terminal is a convenient place to verify or complement the agent's work:

- run a test or build after the agent makes changes;
- inspect the current project state while discussing the next step;
- keep a development server available while the agent edits files;
- view the output of a long-running Action without putting it in the chat;
- run a one-off command yourself when you want direct control.

Terminal sessions belong to the project and conversation you are working in,
so you can keep your command-line work next to the relevant agent
conversation. A conversation's terminals keep running while you work in
another one.

## How it works

- `src-tauri/src/terminals.rs` keeps each interactive terminal's output in
  memory (capped at the `terminalScrollbackLines` preference, and at
  `MAX_BYTES` whatever the line count) and writes it to the `terminals` table
  (`db/terminals.rs`) every five seconds when it changed, when the shell ends
  and on app exit — never per chunk. The same one-second poller compares the
  terminal's foreground process group with the shell's pid (running vs idle)
  and reads the program's command line and the shell's cwd through the
  `sysinfo` crate (Linux and macOS), sending changes to the tab as `pty://{id}/status`.
- The xterm and shell of each tab live in `src/lib/terminalSessions.ts`,
  keyed by tab id, not in `TerminalPanel.tsx`: the panel only attaches the
  terminal's element to its container, so its unmounting on a conversation
  switch leaves both running. `disposeTerminalSession` ends one; the store
  calls it (through `endTerminalTabs`) when a tab is closed, its conversation
  deleted, or an unsent new thread is left.
- A terminal's shell starts the first time its tab is on screen and its
  size has held still for a moment (`START_SETTLE_MS`), at that size, not at
  xterm's 80x24 default. A resize right after the shell starts makes prompt
  themes that save and restore the cursor (p10k and others) restore a
  position the resize moved and erase below it, which wiped the restored
  output above the new prompt.
- A row is keyed by the tab's own id (`terminal:<uuid>`), which the tab keeps
  in the saved tab state, so after a restart the tab finds its output.
  `pty_spawn` takes that id; for a saved row it returns the old output plus
  the divider (`restore_prelude`, which also resets modes the old output left
  on, such as mouse reporting, and leaves the alternate screen only if the
  old output ended in it: leaving it otherwise jumps the cursor to the top
  and the new prompt's erase-below wipes the restored text) and the last title.
  The new terminal writes it before the shell's output and ignores xterm's
  replies and title changes while it's parsed.
- Titles: `terminalSessions.ts` derives the automatic title and stores it on
  the tab (`title`); a rename sets `userTitle`. `tabTitle()` in
  `panelSlice.ts` picks between them and the tab's `label`. The shown title
  is saved to the row, debounced by a second, for the restore.
- Closing a tab calls `terminal_close`, which deletes its row. At startup the
  app sends the terminal tab ids it has saved to `terminal_prune`, which
  drops every other row (a never-sent thread's terminals, say).
- Platforms: everything here works on Linux and macOS, the two the app is
  built for. Windows isn't a build target; there the pseudo-console has no
  foreground process group, so a tab would get no running cue.
- Action terminals don't use any of this; they keep their last run's output as
  described in [Actions](./actions.md). Agents can't read terminal titles or
  output.
