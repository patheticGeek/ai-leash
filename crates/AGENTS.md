# crates

The Rust backend, as two crates of the repo's Cargo workspace. The root
`AGENTS.md` has the repo-wide context. Paths here are relative to `crates/`,
except `apps/...` and `docs/...`.

- **`core/`** (`ai-leash-core`): everything the backend does. It never depends
  on `tauri`: `cargo tree -p ai-leash-core -i tauri` finds nothing. What needs
  Tauri goes in the app, `apps/desktop/src-tauri`.
- **`protocol/`** (`ai-leash-protocol`): what crosses to a client: the host
  API's methods and topics, and what released phones speak. No tokio, no
  rusqlite: any client can link it. The frontend's types
  are generated from it (`packages/core/AGENTS.md`, "Generated types"). Its
  `AGENTS.md` has the rules for changing what the desktop and the phone say to
  each other: read it first, or older phones stop working.

## Conventions

- **Code takes an `&AppContext`** (`core/src/app_context.rs`): the state, the
  paths, `spawn` and the `Notifier`. A function that only needs the
  state or the database takes `&AppState` or `&Db`. The host supplies the
  `Notifier`; the app's is `os_notifications.rs`. Whatever a client should hear
  is told on a topic (below): there's no other way to it.
- **What a client calls** is a method of the host API (below), also what only
  the desktop's own window may do (`Local`). A Tauri command is for what needs
  the shell itself: the Browser tab, other programs, this computer's fonts and
  crash log, updates, raw bytes. The full list is in
  `apps/desktop/src-tauri/src/command_list.rs`. Where such a command has work for
  this crate, that's a `pub` function here with the command's name and owned
  arguments. One that reads files, runs git or
  waits on the `Db` lock is `async` and hands the work to `state::blocking`.
- **The Browser tab** is `core/src/browser/` (`docs/features/browser.md`): a
  Chromium-family browser found on the computer, driven over the DevTools
  Protocol through pipes. Sites must see what they'd see of that browser in a
  window of its own ("What sites see" in the doc): check it with
  `sites_see_the_browser_as_it_is_in_a_window` when you change how it starts or
  what a page is told. Agents use the same tabs under the same rules
  (`browser/drivers.rs`: which one; `browser/agent.rs`: what they do there; the
  tools: `tools/browser_tools.rs`). The user can watch and take a tab over: every
  tool call goes through `AgentTabs::turn` (`browser/control.rs`), which waits
  while they have it. The shell passes on commands and events (`src/browser.rs`,
  `src/commands/browser.rs`), and how the system looks
  (`src/desktop_look/`, a reader per system). It runs headless, the same way on
  every system: keep what differs to a launch flag (`HEADLESS` in `launch.rs`).
  An HTML file's tab is one of these too: `browser/files.rs` answers its requests
  with what `project_pages.rs` finds, so no port is open. Which files a page gets
  is decided there and nowhere else; what it loads from the web is its own affair.
  Its tests against a real browser are ignored by default:
  `cargo test -p ai-leash-core --lib browser -- --include-ignored`.
- Use `ctx.spawn`, not `tokio::spawn`, wherever a sync command or a plain
  thread can reach: `tokio::spawn` panics off the runtime.
- The app's own files are found through `ctx.paths`, so a test gets its own.
  `app_context::tests::test_context()` builds a context for a test and records
  the notifications it sends; `test_support::follow` hears a topic.
- Tests that write other files (a test `Db`, a fake project or repo) put
  them under `crate::test_support::scratch_dir()`, never straight in
  `std::env::temp_dir()`: nothing deletes a test's files when it ends, and
  loose they piled up to gigabytes in `/tmp`. Each run's folder is swept
  by a later run.
- Sub-agent conventions and the always-async `spawn_sub_agent` model
  are documented in `docs/features/threads.md` — check there before changing
  anything in `core/src/tools/sub_agent_tools.rs`'s sub-agent handling or the
  `Backend` trait's `run_task`/`deliver_background_result`
  (`core/src/backend/native.rs`, `core/src/acp/backend.rs`).

## The host API

What a client can ask of the AI Leash that runs the threads, and what it can
follow. Each **method** (`projects.add`) and **topic** (`projects`) is
declared once, in `protocol/src/registry.rs`: its name, params, result (or
state and events) and who may use it. The TypeScript types, the router and the
access check all come from that line.

```rust
/// Names it. Its folder keeps its own name.
"projects.rename" ProjectsRename(RenameProjectParams) -> Empty, ReadWrite;
```

To add one:

1. Put its line in the registry, and its types in the group's file
   (`protocol/src/projects.rs`), in the shapes the conventions below ask for.
2. Implement `Handle` for the method (`Follow` for a topic) next to the code
   that does the work (`core/src/projects.rs`). Until then `ai-leash-core`
   doesn't compile: the router in `core/src/host/` matches over the whole
   registry.
3. Write the TypeScript: `UPDATE_TS_TYPES=1 cargo test -p ai-leash-protocol`.
   The desktop calls it as `host.request("projects.rename", { … })`
   (`apps/desktop/src/lib/host.ts`).
4. Unless it's `Local`, add examples of it to
   `protocol/fixtures/host-api/`: the same test run fails until there are, and
   checks what a phone some versions older or newer would make of them.
   `protocol/AGENTS.md` has the rule for what may change once it's released.

Don't add a command instead: a test in
`apps/desktop/src-tauri/src/command_list.rs` holds the list of those there may
be, and that `tauriApi.ts` calls just these. Biome keeps every other file of the
window from calling one, or from listening to an event past `useTauriEvent.ts`.

- **Access** is `Read`, `ReadWrite` or `Local`. `Local` is only for the
  desktop's own window: nobody else hears that it exists, and its types go in
  a file of their own (`hostLocal.ts`). A handler also gets the `Caller`, for a
  rule finer than that.
- **Save first, then tell** (`ctx.state.topics.tell`). A new follower is on the
  list before the state is read, so it can hear a change twice but never miss
  one: an event says how something is now, not what to add to it.
- **What waits is joined.** Each follower has a queue of its own per topic
  (`core/src/host/feed.rs`), sent every 8 ms at most, and only while the caller
  keeps acking (`connection.rs`; for a phone, once it's written to the socket). Say in `Follow::join` which events can go as
  one: more text for the same reply, a newer version of the same thing. A
  follower that still falls 256 events behind gets the state anew.
- **An answer comes after what was told before it**, so a caller that did
  something has already heard of the change when it gets the result.
- **Params and results are objects**, `Empty` when there's nothing to say.
  Pages take a `cursor` and give a `nextCursor`. `…At` is in epoch seconds,
  `…AtMs` in milliseconds. A missing field means none; `null` is only for a
  patch, where it clears. `projectId` is always an id and `rootPath` a folder.
  What confirms something names it (`confirmedTaskId`), never a bare flag.
- **An error's `message` is for the user.** Its `code` is for the caller:
  `HostError::not_found`, `invalid_params`, or `failed` for a plain `String`.
- **A phone uses it too**, over its encrypted WebSocket
  (`core/src/remote/server.rs`). It says the same `id` again when it lost its
  connection, and then hears the first one's answer (`core/src/host/asked.rs`): a
  `ReadWrite` handler needn't guard against that itself. Protocol 1
  (`protocol/src/remote.rs`) goes beside it, for the phone's notifications.
