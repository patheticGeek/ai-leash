# Actions

An Action is a saved command for the current project. Give it a short name,
such as `dev`, `build`, or `test`, and enter the command it should run, such
as `npm run dev`, `npm run build`, or `npm test`.

Actions are useful for commands you run often. Instead of retyping a command
in a terminal, you can start it from the app whenever you need it. Your
Actions are saved with the project, so they are available the next time you
open that project.

The [phone app](./mobile.md#actions-and-terminals) runs and changes them too.

Actions belong to the checkout the thread is working in. If a
thread uses a [worktree](./ui-shell.md#worktree-and-branch), its
Actions are the ones in that worktree, and running or stopping an Action, from
the nav panel or the top bar, affects that worktree rather than the main
project folder. This stays true when you reopen the thread later.

## Create an Action

1. Open the **Actions** tab in the side panel.
2. Select **Add action**. It is at the bottom of the tab, or in the middle
   of it when the project has no Actions yet.
3. Enter a name that helps you recognize the command.
4. Enter the command to run.
5. Select **Add**.

The form opens at the bottom of the tab; **Cancel** closes it.

For example, create an Action named `dev` with the command `npm run dev` to
keep a development server ready to start.

## Run an Action

Each Action is a row with a status dot, its name and command, a play or stop
button, and a **⋯** menu. The dot is amber and pulses while the Action runs,
is red when its last run failed, and is grey otherwise; point at it to see the state in
words (**Running**, **Exited 1**, **Exited**, **Stopped**, **Not started**)
and when the last run ended.

In the **Actions** tab, select the play button next to a stopped Action. AI
Leash starts the command in the background and opens its output in a terminal
tab. The terminal shows output while the command is running, so you can watch
a development server start, check a build, or follow test results. Its first
line is the command that was run, after a dimmed `$`, as in a [background
terminal](./terminal.md#background-terminals). It stays the command that run
used if you edit the Action afterwards.

You can also select an Action's row, or **Show output** in its **⋯** menu,
to open its terminal view. For quick
access, the most recently used Action appears in the top bar when Actions
are available. Use the dropdown there to choose another Action; its arrow
turns amber while one of those is running.

The top-bar button uses the same colours as the Actions tab, on its icon
and label rather than a dot. The icon always sits in the same place. While
its Action is starting or stopping it shows a spinner. While the Action is
running, the play icon becomes an amber stop icon, the label turns amber, and
the tooltip says, for example, "dev is running — click to stop". If the last
run exited with an error, the play icon and label are red, and the tooltip
gives the exit code. Otherwise the button shows a plain play icon. Actions in
the dropdown tint their icon the same way, and so does an Action's output
tab: its play icon turns amber while the Action runs (it stays a play icon,
not a stop, since the tab isn't a control), red after a failed run, and
plain otherwise. Point at the tab, or move keyboard focus
onto it, and the icon still turns into its **×**. All three read the same
Actions list and share one icon component (`packages/ui/src/panels/RunIcon.tsx`,
tones from `runState`).

If an Action is already running, starting it again does not create a second
copy of the command. When you start a new run, the Action's terminal clears
the previous run's output right away.

## Stop an Action

Select the stop button next to a running Action. The Action changes to
**Stopped**, and its command is ended. Once the command has actually exited,
its output ends with a line such as `[action stopped] exit code: 1`, so you
can see how it went down. You can select the play button again later to
start a fresh run.

An Action whose command ends on its own shows **Exited** instead. If the
command failed (a non-zero exit code), its dot turns red and the state shows
the code, for example **Exited 1**.

Whichever way a run ends, its terminal gets one last line saying so, on a
line of its own: `[action exited] exit code: 0` (or just `[action exited]`
if the code couldn't be read), `[action failed] exit code: 1` in red for a
non-zero code, or `[action stopped] exit code: 137` after a stop. The
stopped and exited lines are dimmed. `read_action` returns the line too.

The last run's output is kept after it stops or exits, until the Action runs
again or AI Leash quits; it's held in memory, not saved across restarts. An agent can still read it with `read_action`, which also reports the
run's status and exit code, and can ask for only the output that arrived
since its previous read, or [wait for a text](./terminal.md#waiting-for-output)
in it, such as that the server is ready.

## Edit or delete an Action

Open the Action's **⋯** menu:

- Select **Edit** to change its name or command in the form at the bottom of
  the tab, then select **Save**.
- Select **Delete** to remove it from the project.

Deleting an Action also stops it if it is currently running. So does removing
the worktree it runs in, by deleting that or by finishing its task.

## Empty, loading and error states

A project with no Actions shows a short explanation and an **Add action**
button in the middle of the tab. While the list loads, the tab shows
placeholder rows. If the list can't be loaded, the tab shows the error and a
**Try again** button. A `.ai-leash/actions.json` with a syntax error reads as
one without Actions. Nothing is saved over it: adding, changing or deleting an
Action then says where the error is, for you to correct.

## How it works

- `crates/core/src/actions.rs` has the Actions and their runs. The topic
  `actions` is a checkout's: each Action with its current or last run, all of
  them whenever one changes, also when somebody edits
  `.ai-leash/actions.json` or an agent makes one. `actions.create`, `update`,
  `delete`, `run` and `stop` change them, which needs Read & write; seeing them
  needs Read. Changes to one checkout's Actions wait for each other, so two at
  the same time are both kept, and the file is replaced in one go.
- A run has a terminal of its own (`run.terminalId`), so what it says, typing
  into it and its size go as for any [terminal](./terminal.md#how-it-works).
  The next run is another terminal.
- Runs go by the checkout's folder and the Action's id: two worktrees of a
  project each have their own copy of the file, with the same ids in it.
