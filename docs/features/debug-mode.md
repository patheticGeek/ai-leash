# Debug mode

Debug mode is an opt-in developer/troubleshooting toggle for inspecting AI
Leash's own external-agent (ACP) connections while you use the app.

## Turning it on

1. Open **Settings**.
2. Select **Debug** (under Preferences).
3. Turn on **Debug mode**.

A small bug icon appears at the end of the thread area's top band, after the
Actions buttons, while
debug mode is on. Click it to open or close the **ACP Events** panel; click
it again (or the panel's close button) to hide the panel without turning
debug mode off.

## ACP Events panel

The panel shows protocol-level events for every thread's connection to
an external agent, app-wide — not just the thread you currently have
open — including sent requests, received responses, notifications,
permission requests, and connection errors. Use the dropdown at the top of
the panel to filter the list down to a single thread.

Each event's payload is shown in a collapsible JSON tree so you can drill
into large payloads (like an agent's full response or the MCP server
configuration AI Leash sends when starting a session) without scrolling past
a wall of text.

The panel floats freely over the rest of the app — drag it by its "ACP
Events" title to move it anywhere, or resize it from its bottom-right corner.
Its position and size are remembered across restarts.

Events are kept only in memory for as long as debug mode stays on. Closing
the panel does not lose anything already captured; turning debug mode off
does — nothing here is written to disk or included in thread history.
They're told on the topic `agent_messages`, which the window follows only while
debug mode is on. With nobody following, the backend doesn't produce these
events at all, so it costs nothing while you aren't using it. If more than
256 messages wait for the window at once, those are left out.

## Showing IDs in the top bar

The **Debug** panel also has a **Show IDs in the top bar** switch. When enabled, the thread
area's top band shows, at the start of its right-hand controls:

```
<project id> / <thread id> / <ACP session id>
```

The project id is AI Leash's own stable identifier for the open project,
assigned the first time that folder is opened and unchanged if the folder is
later moved or renamed — hover the line to see the project's current path.

The ACP session id is the id assigned by the external agent itself (distinct
from AI Leash's own thread id) and only appears once the ACP Events
panel has captured a `session/new`, `session/load` (ACP v1) or
`session/resume` (v2) event for that
thread — so it shows `—` until debug mode has been on for at least one
message in that thread.

## Exporting a thread as a demo scenario

With debug mode on, a thread's menu in the nav panel (right-click it, or its
**⋯** button) has two more items:

- **Export as demo scenario…**: scrubbed, for publishing.
- **Export as demo scenario, unscrubbed…**: exactly as saved.

Either asks where to save (a native Save dialog, `<title>.scenario.json`)
and writes the thread as a demo scenario: the format the web demo replays
(`@ai-leash/core/demo`, version 2). A scenario is a list of scenes, each a
thread and a timeline of steps `{ at, kind, … }`: what happens in the
thread (`{ at: 1200, kind: "event", event: { type: "chunk",
payload: "On it" } }`; `ScriptEvent` in `demo/script.ts` has them all) and the user's actions between them (`type`,
`send`, `answer_permission`, `answer_elicitation`, `move_card`,
`open_side_thread`, `select_text`, `open_palette`, `close_palette`). The demo tells
them as the host would and shows them through the same `applyThreadEvents` the
app uses, so a scenario shows what the app showed. An export is one scene; trim it and combine
scenes by hand, then check it with `parseScenario`, which says where a
file is wrong (`scenes[0].steps[3].event.type: unknown event type
"chunkk"`).

**Scrubbing** replaces your home folder with `/home/you` (`C:\Users\you`
on Windows) and your username, as a whole word, with `you`, and cuts an
absolute path outside the thread's checkout down to its last part
(`…/notes.md`), so a demo doesn't show other projects' names or files.
System paths (`/usr/…`, `/etc/…`, `/tmp/…`) and paths inside the checkout
stay. Only what the scenario shows is scrubbed (titles, typed text, event
payloads), never its structure. Read the file before publishing it
anyway: a name or secret written in plain words isn't a path.

**Timings.** The saved transcript keeps when each message was written, in
whole seconds, not when each chunk or tool call arrived, so the export
makes the times up by one rule (`scenarioFromThread`, `demo/record.ts`
in `packages/core`):

- each message gets a slot: the time since the message before it
  (messages written in the same second share it evenly), at least 0.4 s
  and at most 4 s, so a long wait or a slow tool doesn't stall the demo;
- its events are spread evenly across that slot: a reply streams in
  pieces of a few words (at most 40 pieces), then its tool calls;
- a user's message is typed instead, at 40 characters a second (faster for
  a long one, so it takes at most 4 s), then sent; a turn ends with its
  `turn_report` and `done`.

What isn't saved isn't in the scenario: live tool output, usage, the system
prompt, and a sub-agent's own thread (only the call that started it; add
its `sub_agent_start` and events by hand to show one).
