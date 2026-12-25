# crates

The Rust backend, as two crates of the repo's Cargo workspace. The root
`AGENTS.md` has the repo-wide context. Paths here are relative to `crates/`,
except `apps/...` and `docs/...`.

- **`core/`** (`ai-leash-core`): everything the backend does. It never depends
  on `tauri`: `cargo tree -p ai-leash-core -i tauri` finds nothing. What needs
  Tauri goes in the app, `apps/desktop/src-tauri`.
- **`protocol/`** (`ai-leash-protocol`): the shapes of the events the backend
  sends. No tokio, no rusqlite: any client can link it. The frontend's types
  are generated from it (`packages/core/AGENTS.md`, "Generated types"). Its
  `AGENTS.md` has the rules for changing what the desktop and the phone say to
  each other (`remote.rs`): read it first, or older phones stop working.

## Conventions

- **Code takes an `&AppContext`** (`core/src/app_context.rs`): the state, the
  paths, `emit`, `spawn` and the `Notifier`. A function that only needs the
  state or the database takes `&AppState` or `&Db`. The host supplies the
  `EventSink` and the `Notifier`; the app's are `shell.rs` and
  `os_notifications.rs`.
- **A new preference is the computer's or the device's**: `HostPreferences` if it's
  about the threads, projects and agents here, which phones can change too (it
  then goes in `protocol/src/preferences.rs` as well), `DevicePreferences` if it's
  about how a window looks (`core/src/preferences.rs`; the table is in
  `docs/features/ui-shell.md`). Nothing of either goes in a window's own storage.
- **What the frontend calls** is a `pub` function here with the command's name
  and owned arguments, plus its wrapper in
  `apps/desktop/src-tauri/src/commands/`. One that reads files, runs git or
  waits on the `Db` lock is `async` and hands the work to `state::blocking`.
- Use `ctx.spawn`, not `tokio::spawn`, wherever a sync command or a plain
  thread can reach: `tokio::spawn` panics off the runtime.
- The app's own files are found through `ctx.paths`, so a test gets its own.
  `app_context::tests::test_context()` builds a context for a test and records
  the events and notifications it sends.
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
