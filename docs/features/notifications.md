# Desktop notifications

AI Leash sends a desktop notification when a thread finishes or needs you, so
you don't have to watch the app while agents work. It works for every thread
— the one on screen, threads in the background, task threads on a board — and
for the native agent and external (ACP) agents alike.

## When you get one

| Event | Notification | On by default |
|---|---|---|
| A turn finishes and the agent waits for you | **Finished**, or **Ready for review** for a task thread whose task is in Review | Yes |
| A built-in agent stops at its iteration limit and waits for Continue | **Stopped at the iteration limit** (under the switch for finished turns) | Yes |
| The agent asks you a question | **Asked a question** | Yes |
| A tool call needs your approval | **Needs permission:** and what it wants to do, such as **Needs permission: Run shell command** | Yes |
| A turn fails or hits a rate limit | **Turn failed** or **Hit a rate limit** | Yes |

The title is the thread's name: `Task 12: Fix the build` for a task thread,
`<project> board` for a project thread, otherwise the thread's title.

You don't get one when:

- **You're looking at that thread**: the window is focused and the thread is in
  the centre, or in the open side panel's tab. A thread in a hidden tab, in
  another project, or behind an unfocused or minimised window still
  notifies.
- **You stopped the turn** yourself.
- **The thread carries straight on**: a queued message or a board message
  starts its next turn the moment this one ends. Only failures are still
  reported then.
- **The project thread started the task**: its thread reports to the project
  thread instead, and you hear when the project thread's turn ends. Once the
  task is in Review, its own thread notifies too. A task you started
  yourself notifies like any thread.
- **It's a sub-agent's turn.** Its result goes back to the thread that
  started it. A sub-agent's permission request notifies under that thread,
  even while you look at the sub-agent's own tab: it's answered above the
  thread's composer, which that tab doesn't show.

Approvals or questions that come while one is still waiting on a thread
merge into its notification; once you've answered them all, the next one
gets a notification of its own, however soon. Turn ends in quick
succession on one thread (a retry failing straight away) make one
notification, not one each.

A notification closes once it's old news: an approval's or question's when
you've answered it (or the turn it held up ended), a finished or failed
turn's when the thread's next turn starts, and any of them when you look at
its thread. Closing needs a notification server that can, so only on Linux;
on macOS and Windows they stay until dismissed.

Clicking a notification brings AI Leash to the front and opens that thread
on its Agent tab, where its questions and approvals (and its sub-agents')
wait, even if the thread was already open on another tab. A project thread
opens on its Project thread tab rather than the Board, and a side thread in
the thread whose side panel holds it, on its tab.

## Settings

**Settings → Thread → Notifications**:

- **Show notifications** turns them all on or off.
- One switch per event above.
- **Play a sound** plays a system sound with each notification (off by
  default). A question or an approval, which holds the agent up until you
  answer, has a sound of its own, apart from a finished or failed turn's:
  `dialog-warning` vs `message-new-instant` from the sound theme on Linux,
  Glass vs the default sound on macOS, and Windows' Reminder vs Default
  toast sound.
- **Flash the taskbar icon**: while a question or approval waits and the
  window is in the background, the taskbar or dock icon asks for attention
  until you come back to the window (on by default). It has its own switch:
  it works with notifications off, and for every request, even one whose
  notification was merged into the one before.

## How it works

The backend decides and sends every notification (`apps/desktop/src-tauri/src/notifications.rs`),
from the points every trigger already goes through, so it works whether or
not a thread is mounted in the UI:

- turn ends: `thread::agent_loop::run_with_cancellation` (the native agent) and
  the prompt loop in `acp/process.rs` (ACP agents), after
  `board::messaging::on_turn_end`, which reports whether another turn started
  straight away. A failed ACP turn counts as a rate limit when
  `acp::rate_limit` recorded one for it. A native turn that ran out of
  iterations ends with `agent_loop::LoopError::at_iteration_limit`, which
  counts as finished, not failed.
- permission requests: `prompt` in `tools/permissions.rs`, which every
  permission prompt the user sees goes through: built-in tools, and an ACP
  agent's own `session/request_permission` (`acp/permissions.rs`). Calls
  that don't prompt (Auto-review edits, Full access, an ACP agent calling AI Leash's MCP
  tools) don't notify.
- questions: `acp::elicitation::bridge_acp_elicitation`.

The frontend tells the backend which threads are on screen
(`set_visible_threads`, from `features/notifications/useNotifications.ts`)
whenever the open thread, tab or side panel changes. The backend tracks window
focus itself from Tauri's window events, reading it from the window at
startup. Each question or approval holds a `Waiting` guard from
`on_ask`/`on_permission` until it's answered or dropped; the first one
waiting per thread and event notifies, and the last one dropped closes it.
Turn ends are coalesced per thread and event over 5 seconds. A shown
notification's handle is kept per thread and event (`Shown`) so it can be
closed: when its guards are done, when the next turn starts
(`on_turn_start`, from `thread::set_generating`), or when its thread is on
screen (`set_visible_threads`, focus gained). Clicking a notification emits `notification://open`,
which the frontend answers by opening the thread.

Notifications are sent with `notify-rust` rather than
`tauri-plugin-notification`: the plugin wraps the same crate but drops click
events on desktop, and `notify-rust` reports them on all three platforms.

### Platform notes

- **Linux**: any notification server implementing the freedesktop spec
  (GNOME, KDE, Mako, Dunst, …). A click on the notification is its default
  action; a few servers show that as an **Open** button instead. A server
  that doesn't support actions shows the notification but can't open the
  thread. The icon is the installed `ai-leash` icon, so a dev build shows a
  generic one. AI Leash closes its notifications once they're dealt with
  (`CloseNotification`), which also ends the thread waiting on each.
- **macOS**: uses `NSUserNotificationCenter`. Clicking opens the thread. A dev
  build (not a bundled `.app`) posts as Terminal, so its notifications show
  Terminal's icon; the first notification may ask for permission.
- **Windows**: toasts post under the app's identifier, which the installer
  registers. A dev build isn't registered, so its toasts appear as
  PowerShell's, and a click may not reach the app. Clicking works in an
  installed build.
- **Taskbar attention** is Tauri's `request_user_attention`: the taskbar
  button flashes on Windows, the dock icon bounces once on macOS, and on
  Linux it's the window manager's urgency hint (most docks highlight the
  app).
