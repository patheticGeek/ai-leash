# Desktop notifications

AI Leash sends a desktop notification when a chat finishes or needs you, so
you don't have to watch the app while agents work. It works for every chat
— the one on screen, chats in the background, task chats on a board — and
for built-in and external (ACP) agents alike.

## When you get one

| Event | Notification | On by default |
|---|---|---|
| A turn finishes and the agent waits for you | **Finished**, or **Ready for review** for a task chat whose task is in Review | Yes |
| The agent asks you a question | **Asked a question** | Yes |
| A tool call needs your approval | **Needs permission:** and what it wants to do, such as **Needs permission: Run shell command** | Yes |
| A turn fails or hits a rate limit | **Turn failed** or **Hit a rate limit** | No |

The title is the chat's name: `Task 12: Fix the build` for a task chat,
`<project> board` for a project chat, otherwise the chat's title.

You don't get one when:

- **You're looking at that chat**: the window is focused and the chat is in
  the centre, or in the open side panel's tab. A chat in a hidden tab, in
  another project, or behind an unfocused or minimised window still
  notifies.
- **You stopped the turn** yourself.
- **The chat carries straight on**: a queued message or a board message
  starts its next turn the moment this one ends. Only failures are still
  reported then.
- **The project chat started the task**: its chat reports to the project
  chat instead, and you hear when the project chat's turn ends. Once the
  task is in Review, its own chat notifies too. A task you started
  yourself notifies like any chat.
- **It's a sub-agent's turn.** Its result goes back to the chat that
  started it. A sub-agent's permission request notifies under that chat.

A burst of the same event on one chat (several approvals in a row) makes one
notification, not one each.

Clicking a notification brings AI Leash to the front and opens that chat, or
for a side chat, the chat whose side panel holds it.

## Settings

**Settings → Chat → Notifications**:

- **Show notifications** turns them all on or off.
- One switch per event above.
- **Play a sound** plays the system's notification sound (off by default).
- **Flash the taskbar icon**: while a question or approval waits in a
  background chat, the taskbar or dock icon asks for attention until you
  come back to the window (on by default).

## How it works

The backend decides and sends every notification (`apps/desktop/src-tauri/src/notifications.rs`),
from the points every trigger already goes through, so it works whether or
not a chat is mounted in the UI:

- turn ends: `chat::agent_loop::run_with_cancellation` (built-in agents) and
  the prompt loop in `acp/process.rs` (ACP agents), after
  `board::messaging::on_turn_end`, which reports whether another turn started
  straight away. A failed ACP turn counts as a rate limit when
  `acp::rate_limit` recorded one for it.
- permission requests: `prompt` in `tools/permissions.rs`, which every
  permission prompt the user sees goes through: built-in tools, and an ACP
  agent's own `session/request_permission` (`acp/permissions.rs`). Calls
  that don't prompt (Auto-review edits, Full access, an ACP agent calling AI Leash's MCP
  tools) don't notify.
- questions: `acp::elicitation::bridge_acp_elicitation`.

The frontend tells the backend which chats are on screen
(`set_visible_chats`, from `features/notifications/useNotifications.ts`)
whenever the open chat, tab or side panel changes. The backend tracks window
focus itself from Tauri's window events. Bursts are coalesced per chat and
event over 5 seconds. Clicking a notification emits `notification://open`,
which the frontend answers by opening the chat.

Notifications are sent with `notify-rust` rather than
`tauri-plugin-notification`: the plugin wraps the same crate but drops click
events on desktop, and `notify-rust` reports them on all three platforms.

### Platform notes

- **Linux**: any notification server implementing the freedesktop spec
  (GNOME, KDE, Mako, Dunst, …). A click on the notification is its default
  action; a few servers show that as an **Open** button instead. A server
  that doesn't support actions shows the notification but can't open the
  chat. The icon is the installed `ai-leash` icon, so a dev build shows a
  generic one.
- **macOS**: uses `NSUserNotificationCenter`. Clicking opens the chat. A dev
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
