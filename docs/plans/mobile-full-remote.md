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

The phone can't:

- read a thread or start a turn;
- see the board, a diff, a file, a terminal or the settings.

## Decisions this plan makes

1. **Encryption comes first.** Once a phone can start turns, anyone who can
   pretend to be that phone on the Wi-Fi can run code on the computer. So
   nothing beyond answering prompts ships before the connection is encrypted.
   The way to do it is TLS with the computer's self-signed certificate,
   remembered by the phone when it pairs (as the "Not done yet" section of
   `mobile.md` already says).
2. **Each phone gets an access level, chosen on the computer.** There are two:
   - **Read**: notifications, the thread list, reading threads, and answering
     questions and permission requests. Every phone starts here, also those
     already paired.
   - **Read & write**: everything else. That includes running commands of your
     own: interactive terminals, `!command` in the message box, and adding or
     editing Actions.

   The computer checks the level on every request; the phone doesn't decide it.
3. **The phone uses the host API**, the same one as the desktop's own window
   ([`unified-host-api.md`](./unified-host-api.md)), not a protocol of its own:
   - Each method and topic is declared once, in `crates/protocol`'s registry,
     with the access it needs, and goes through one router. What phones get is
     listed there under "What phones get".
   - Over the phone's connection it's `request {id, method, params}` with
     `response {id, result | error}`, and `subscribe {id, topic, params}` with
     `event {id, state | events | error}`.
   - `welcome` lists the computer's methods and topics, so a screen asks
     `supports("board.create_task")`. That, and the rule for what may change
     (`crates/protocol/AGENTS.md`), is what lets a phone and a computer some
     versions apart work together.
   - The messages of protocol 1, which released phones speak, stay as they are.
     They go on feeding the notifications and the distraction killer.
4. **The Kotlin service passes requests and events through without reading
   them.** Today `Protocol.kt` and `HostState.kt` parse every message. They
   should go on parsing only what the service itself needs (prompts, turn
   endings, thread states, for notifications and the distraction killer). The
   rest goes straight to the webview, which keeps transcripts out of Kotlin, and
   lets a new method do without a change there.
5. **The phone uses the views the desktop already has.** The transcript
   reducer, composer logic and board logic are in `@ai-leash/core`, and the
   views are in `@ai-leash/ui`. The host API's client (`createHostClient` in
   core) runs over whatever `Transport` an app has: the desktop's is Tauri's
   IPC, the phone's its connection. The phone needs new layouts for narrow,
   touch screens, not new logic.
6. **Phone layouts are mocked and confirmed with you** before any screen gets
   built.

## Phases

| Phase | What | Tasks |
| --- | --- | --- |
| 0. Foundations | TLS, access levels, the host API over the phone's connection and its client there, layout mocks | 5 |
| 1. Threads | read live, compose and steer, new threads, thread actions, usage | 5 |
| 2. Board | board, tasks, epics, starting tasks | 1 |
| 3. Code | review and diffs, files, git branches and worktrees | 3 |
| 4. Running | Actions, background terminals, interactive terminals | 2 |
| 5. Settings | agents, the computer's settings (no memory) | 1 |
| 6. Polish | reply from a notification, offline cache, performance, demo | 4 |

Each task updates `docs/features/mobile.md` and, where it applies,
`connectivity.md` and the fixtures in `crates/protocol`. There's no separate
docs task.

## Agreed phone layouts

Agreed with the user on 2026-12-24. The mockups are in
[`mobile-mocks/`](./mobile-mocks/); open them in a browser. They say what's on each
screen. How it looks was agreed again on 2026-12-25 (Task 200), after the first build
looked like a squeezed desktop: [below](#a-phones-own-look). Where the two differ, that
one counts.

**Navigation** ([navigation.html](./mobile-mocks/navigation.html))

- One stack of screens, no bottom tabs. Home is today's list. Tapping a
  project opens its board and a chevron on its row folds it, as on the desktop (changed on
  2026-12-25: it had a **Board** row of its own under it, and a tap folded it).
- A **Tools** button in the top bar of each thread and each board opens a sheet
  with **Diff**, **Files**, **Actions** and **Terminals**: a thread's are of its
  own checkout, a board's of the project's main checkout. A thread's sheet also
  has its sub-agents, plan and side threads, a board's its project thread.
- **Search** and **New thread** are in a bar at the bottom of Home.
- **Settings** begins with the computer whose settings it shows, at first Home's, then what Android
  allows, what depends on that computer, and this phone's own (agreed anew on 2026-12-25,
  [settings.html](./mobile-mocks/v2/settings.html); it was two groups, the phone's first).
- **A computer's own settings** are rows under its group, named and grouped as the desktop's side
  nav, each a screen (agreed on 2026-12-27,
  [computer-settings.html](./mobile-mocks/v2/computer-settings.html)). Of agent setup only **Make
  default** is on the phone, with a connection check. No memory and no Usage page.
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
- On **Read** the board and its tasks can be looked at; changing, starting and finishing
  them needs **Read & write**.

**Diff** ([review.html](./mobile-mocks/review.html))

- A unified diff. Files open in place, in one list.
- Long lines scroll sideways.
- Tapping a line's number comments on it; holding a line selects its text.

**Files, Actions and terminals**
([files-actions-terminal.html](./mobile-mocks/files-actions-terminal.html))

- Files are view-only for now: no editing, creating, renaming or deleting.
- You type straight into a terminal, with a fixed row of extra keys above the
  phone's keyboard.
- On **Read**, the Terminals screen says where to give the phone **Read &
  write**, and Actions can't be run, added or edited.

### A phone's own look

The mockups are in [`mobile-mocks/v2/`](./mobile-mocks/v2/):
[thread](./mobile-mocks/v2/thread.html) (which starts with the sizes, type, sheet and
message box rules), [options](./mobile-mocks/v2/options-sheet.html),
[Home](./mobile-mocks/v2/home.html), [new thread](./mobile-mocks/v2/new-thread.html),
[board](./mobile-mocks/v2/board.html), [diff](./mobile-mocks/v2/diff.html) and
[settings](./mobile-mocks/v2/settings.html). The rules as
built are in [the design guide](../design-guide.md#on-the-phone). What the user picked:

- **Message box: A.** The text over one row of buttons: attach, the model and effort, Send.
  The model's name is cut before it wraps. **Stop** takes Send's place during a turn, and
  **Queue** comes beside it once something's written (before, it was always there). It grows
  from one line to six, or 40% of the height over the keyboard if that's less.
- **Options: A.** A row for each setting with its value under its name. Each opens a page of
  its own with large rows to pick from. **Model** has the whole height and a search.
- **Waiting for you** is new at the top of Home, over the projects: the threads with a
  permission request or a question. They stay in their projects' lists too.
- **Home's thread rows: B, one line**, 56px, and not the two lines in the mockup: an icon for
  the state, the title, and the time.

## Answered questions

- **Interactive terminals** need **Read & write**, like everything else that
  changes something. They have no switch of their own (see decision 2).
- **Editing files** isn't possible from the phone for now: it only shows them,
  and the agent makes the changes.
- **Attachments** have no size limit on the phone. The computer's own apply: 64 MB
  for an image, 5 MB for a GIF, 50 MB for other files, and only the first 1 MB of
  text is kept.
- **Taking a photo** is in the message box's attach menu. It opens the phone's camera
  app, which needs no camera permission.

### Desktop: a phone's access (Task 178)

Mockup: `mobile-mocks/connectivity-access.html`, option A. In **Settings > Connectivity > Paired devices**, each phone's row has a **Read / Read & write** picker beside **Remove**. Choosing Read & write asks first: "Give “<phone>” read & write access?", saying what it can then do and that anyone holding the phone can too. New phones start on Read.
