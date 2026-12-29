# Desktop notifications

AI Leash sends a desktop notification when a thread finishes or needs you, so
you don't have to watch the app while agents work. It works for every thread
— the one on screen, threads in the background, task threads on a board — and
for the native agent and external (ACP) agents alike.

## When you get one

| Event | Notification | Switch in Settings |
|---|---|---|
| A turn finishes and the agent waits for you | What the agent last wrote, as plain text (Markdown marks dropped, cut like the phone's), or **Finished** when it wrote nothing. **Ready for review** for a task thread whose task is in Review, with its last message under it | **Thread finished** |
| A turn fails | **Turn failed:** and what went wrong, in one line | **Thread failed** |
| A thread hits its agent's usage limit | **Usage limit reached, resets 15:05**, with the day when that isn't today: **resets Wed, Dec 30, 01:00** | **Usage limit reached** |
| The agent asks you a question | **Asked a question** | **Questions and permission requests** |
| A tool call needs your approval | **Needs permission:** and what it wants to do, such as **Needs permission: Run shell command** | **Questions and permission requests** |
| A phone asks to connect ([Connectivity](./connectivity.md)) | **Pixel 9 is trying to connect** (the phone's name) | None: it shows while notifications are on |

The title is the thread's name:
`<project> board` for a project thread, otherwise the thread's title.

You don't get one when:

- **You're looking at that thread**: the window is focused and the thread is in
  the centre, or in the open side panel's tab. A thread in a hidden tab, in
  another project, or behind an unfocused or minimised window still
  notifies.
- **You stopped the turn** yourself.
- **The thread carries straight on**: a queued message or a board message
  starts its next turn the moment this one ends. Only failures and usage
  limits are still reported then.
- **The project thread started the task**: its thread reports to the project
  thread instead, and you hear when the project thread's turn ends. Once the
  task is in Review, its own thread notifies too. A task you started
  yourself notifies like any thread.
- **It's a sub-agent's turn.** Its result goes back to the thread that
  started it. A sub-agent's permission request or question notifies under that thread.

A burst of the same event on one thread (several approvals in a row) makes one
notification, not one each.

Clicking a notification brings AI Leash to the front and opens that thread, or
for a side thread, the thread whose side panel holds it.

## Settings

**Settings → Thread → Notifications**:

- **Show notifications** turns them all on or off.
- **Thread finished**, **Thread failed**, **Usage limit reached** and
  **Questions and permission requests** each have a switch, all on until you
  turn one off. They're the same four as **Send to phones** in
  [Connectivity](./connectivity.md#settings), which has switches of its own: what you turn off
  here still reaches your phone.
- **Play a sound** plays the system's notification sound (off by default).
- **Flash the taskbar icon**: while a question or approval waits in a
  background thread, the taskbar or dock icon asks for attention until you
  come back to the window (on by default).

## How it works

The backend decides and sends every notification (`crates/core/src/notifications.rs`),
from the points every trigger already goes through, so it works whether or
not a thread is mounted in the UI:

- turn ends: `thread::agent_loop::run_with_cancellation` (the native agent) and
  the prompt loop in `acp/process.rs` (ACP agents), after
  `board::messaging::on_turn_end`, which reports whether another turn started
  straight away. A failed ACP turn counts as a usage limit when
  `acp::rate_limit` recorded one for it.
- permission requests: `prompt` in `tools/permissions.rs`, which every
  permission prompt the user sees goes through: built-in tools, and an ACP
  agent's own `session/request_permission` (`acp/permissions.rs`). Calls
  that don't prompt (Auto-review edits, Full access, an ACP agent calling AI Leash's MCP
  tools) don't notify.
- questions: `acp::elicitation::bridge_acp_elicitation`.

The frontend tells the backend which threads are on screen
(`window.set_visible_threads`, from `features/notifications/useNotifications.ts`)
whenever the open thread, tab or side panel changes. The backend tracks window
focus itself from Tauri's window events. Bursts are coalesced per thread and
event over 5 seconds. Clicking a notification emits `notification://open`,
which the frontend answers by opening the thread (or Settings, for a phone that
asks to connect).

The switches are in the window's own preferences (`DevicePreferences`). Older
versions had a switch each for questions and permission requests, and one for
failures and usage limits together that was off by default. `preferences::load_device` turns an
older file's into today's: the one for questions and permission requests is on if
either was, and failures and usage limits start on. The old shared switch isn't
read, as its file doesn't tell off by choice from never touched.

The backend's logic hands what to show to a `Notifier`; the app's is
`apps/desktop/src-tauri/src/os_notifications.rs`. It sends with `notify-rust` rather than
`tauri-plugin-notification`: the plugin wraps the same crate but drops click
events on desktop, and `notify-rust` reports them on all three platforms.

### Platform notes

- **Linux**: any notification server implementing the freedesktop spec
  (GNOME, KDE, Mako, Dunst, …). A click on the notification is its default
  action; a few servers show that as an **Open** button instead. A server
  that doesn't support actions shows the notification but can't open the
  thread. The icon is the installed `ai-leash` icon, so a dev build shows a
  generic one.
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
