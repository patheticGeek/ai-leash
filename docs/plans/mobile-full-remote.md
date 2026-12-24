# Plan: the phone as a full remote for the desktop

Goal: everything you can do in AI Leash on the computer, you can do from the
phone. The work still runs on the computer: agents, git, shells, files. The
phone only sends commands and shows what happens.

## Where it stands

The phone can:

- list projects and threads, with their state;
- answer permission requests and questions;
- notify you;
- run the distraction killer.

The protocol already has `subscribe_thread` and `thread_event`, but neither is
used. The phone can't:

- read a thread or start a turn;
- see the board, a diff, a file, a terminal or the settings.

## Decisions this plan makes

1. **Encryption comes first.** Once a phone can start turns, anyone who can
   pretend to be that phone on the Wi-Fi can run code on the computer. So
   nothing beyond answering prompts ships before the connection is encrypted.
   The way to do it is TLS with the computer's self-signed certificate,
   remembered by the phone when it pairs (as the "Not done yet" section of
   `mobile.md` already says).
2. **Each phone gets an access level, chosen on the computer.** It's either
   **Notify and answer** (what phones can do today) or **Full control**.
   Phones that are already paired stay on Notify and answer. The computer
   checks the level on every request; the phone doesn't decide it.
   Running commands of your own takes a separate **Terminal access** switch for
   each phone, on top of Full control and off at first. Without it, the
   computer refuses:
   - interactive terminals;
   - `!command` in the message box;
   - adding or editing an Action. Running and stopping the ones there are still
     works.

   The switch narrows the risk, it doesn't remove it: a phone with Full control
   can still ask an agent on **Full access** to run anything.
3. **One generic, versioned request channel** instead of a new message per
   feature:
   - The phone sends `request {id, method, params}`; the computer replies
     with `response {id, result | error}`.
   - Changes arrive as `subscribe {topic}` / `event {topic, payload}`.
   - Methods come in groups, each behind a feature in `FEATURES`: `threads`,
     `compose`, `board`, `review`, `files`, `actions`, `terminals`, `settings`.
     That keeps the existing rules for phones that are older or newer than
     the computer.
   - The shapes of params and results live in `crates/protocol`, under its
     only-add rules. They're not the desktop's internal command types, which
     keep changing freely. The computer maps each method onto the code its
     own commands already call.
4. **The Kotlin service passes requests and events through without reading
   them.** Today `Protocol.kt` and `HostState.kt` parse every message. They
   should go on parsing only what the service itself needs (prompts, turn
   endings, thread states, for notifications and the distraction killer). The
   rest goes straight to the webview, which keeps transcripts out of Kotlin.
5. **The phone uses the views the desktop already has.** The transcript
   reducer, composer logic and board logic are in `@ai-leash/core`, and the
   views are in `@ai-leash/ui`. The desktop's `tauriApi.ts` becomes one
   implementation of a `HostApi` interface in core, and the phone gets a
   second one over the channel. The phone needs new layouts for narrow,
   touch screens, not new logic.
6. **Phone layouts are mocked and confirmed with you** before any screen gets
   built.

## Phases

| Phase | What | Tasks |
| --- | --- | --- |
| 0. Foundations | TLS, access levels, the request channel, `HostApi`, layout mocks | 5 |
| 1. Threads | read live, compose and steer, new threads, thread actions, usage | 5 |
| 2. Board | board, tasks, epics, starting tasks | 1 |
| 3. Code | review and diffs, files, git branches and worktrees | 3 |
| 4. Running | Actions, background terminals, interactive terminals | 2 |
| 5. Settings | agents, memory, the computer's settings | 1 |
| 6. Polish | reply from a notification, offline cache, performance, demo | 4 |

Each task updates `docs/features/mobile.md` and, where it applies,
`connectivity.md` and the fixtures in `crates/protocol`. There's no separate
docs task.

## Agreed phone layouts

Agreed with the user on 2026-12-24. The mockups are in
[`mobile-mocks/`](./mobile-mocks/); open them in a browser.

**Navigation** ([navigation.html](./mobile-mocks/navigation.html))

- One stack of screens, no bottom tabs. Home is today's list, and a project's
  **Board** row opens its board.
- A **Tools** button in the top bar of each thread and each board opens a sheet
  with **Diff**, **Files**, **Actions** and **Terminals**: a thread's are of its
  own checkout, a board's of the project's main checkout. A thread's sheet also
  has its sub-agents, plan and side threads, a board's its project thread.
- **Search** and **New thread** are in a bar at the bottom of Home.
- **Settings** has two groups: this phone's, then those of the computer you're
  looking at.
- The changes screen is called **Diff**, as on the desktop, not "Review".

**A thread** ([thread.html](./mobile-mocks/thread.html))

- Permission requests and questions take the message box's place, as on the
  desktop.
- One button in the message box sums up the model, effort and permission, and
  opens one sheet with all three.
- Enter on the phone's keyboard makes a new line; the button sends.
- While a turn runs, **Queue** is beside **Stop**, which stays where it is.

**New thread** ([new-thread.html](./mobile-mocks/new-thread.html))

- You write first; the project, model, effort, permission and checkout are
  already filled in.
- It works in the main checkout by default, as on the desktop.
- It offers only projects the computer already has. Adding one is done on the
  computer.

**Board** ([board.html](./mobile-mocks/board.html))

- One column at a time, with the column names and counts at the top. It opens on
  **In progress** the first time, then on the column you last looked at.
- A card moves to another column from its menu. Dragging only reorders it within
  its column.
- **Start** on a task's own screen starts it right away with the task's settings.
  On a card it asks first, as on the desktop.

**Diff** ([review.html](./mobile-mocks/review.html))

- A unified diff. Files open in place, in one list.
- Long lines scroll sideways.
- Tapping a line's number comments on it; holding a line selects its text.

**Files, Actions and terminals**
([files-actions-terminal.html](./mobile-mocks/files-actions-terminal.html))

- Files are view-only for now: no editing, creating, renaming or deleting.
- You type straight into a terminal, with a fixed row of extra keys above the
  phone's keyboard.
- Without terminal access, the Terminals screen says where to turn it on, and
  Actions can be run and stopped but not added or edited.

## Answered questions

- **Interactive terminals** need Full control plus their own **Terminal access**
  switch, which also covers `!command` and adding or editing Actions (see
  decision 2).
- **Editing files** isn't possible from the phone for now: it only shows them,
  and the agent makes the changes.

## Open questions

- **Attachments.** Photos and files from the phone are sent to the computer
  and staged there as attachments. Is there a size limit you want?

### Desktop: a phone's access (Task 178)

Mockup: `mobile-mocks/connectivity-access.html`, option A. In **Settings > Connectivity > Paired devices**, each phone's row has a **Notify and answer / Full control** picker beside **Remove**, and under it a **Terminal access** switch once it's on Full control. Choosing Full control asks first: "Give “<phone>” full control?", saying what it can then do and that anyone holding the phone can too. New phones start on Notify and answer.
