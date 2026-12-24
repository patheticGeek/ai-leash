# Plan: Wave 11, the Rust core split

## Goal

Everything the app does today is a `#[tauri::command]` taking an `AppHandle`, so it can only be called through Tauri's IPC. The mobile app will be a remote client that needs the same operations over the network. So the logic moves into a crate that doesn't know about Tauri, and the Tauri commands (and later the remote server) become thin callers of it.

Behaviour doesn't change in this wave. Every PR is a seam or a move.

| Step | What | Runs |
| --- | --- | --- |
| 1 | `AppContext` + `EventSink`, db and state moved onto them | done |
| 2 | Groundwork for the areas (below) | done, `wave11-bridge` |
| 3 | The three areas: **acp**, **thread + provider**, **tools + board** | done |
| 4 | **The rest**, and delete the bridge | done, `wave11-rest` |
| 5 | Cargo workspace + `crates/protocol` | done, `wave11-crates` |
| 6 | `crates/core` | done, `wave11-crates` |

Steps 1 to 4 describe the code before the crate move, so their paths are relative to what was `apps/desktop/src-tauri/src/` and is now mostly `crates/core/src/`, unless they start with `apps/`, `crates/`, `docs/` or `packages/`.

## The seam

- **`AppContext`** (`app_context.rs`) is what logic code takes instead of an `AppHandle`. It's cheap to clone, and every clone shares the same state.

  | Instead of | Use |
  | --- | --- |
  | `app.state::<AppState>()` | `ctx.state` |
  | `app.state::<AppState>().db` | `ctx.db()` or `ctx.state.db` |
  | `app.emit(event, payload)` | `ctx.emit(event, payload)` |
  | `tauri::async_runtime::spawn(f)` | `ctx.spawn(f)` |
  | `tauri::async_runtime::spawn_blocking(f)` | `ctx.spawn_blocking(f)`, or `state::blocking(f).await` for a `Result` you wait for |
  | `paths::versioned_file(..)` | `ctx.paths.versioned_file(..)` |

- **`EventSink`** (`event_sink.rs`) carries the events. `shell::TauriSink` is the app's; tests get a `RecordingSink`.
- **`Notifier`** (`notifications.rs`) shows desktop notifications. `notifications.rs` decides which and words them; `os_notifications::OsNotifier` is the app's, and tests get a `RecordingNotifier`.
- **`shell.rs`** is the Tauri side: `TauriSink`. During steps 2 and 3 it also had `off_main` and `AppHandleExt::ctx()`, and `legacy_app.rs` (`ctx.legacy_app()`) was the temporary way back to an `AppHandle`. Step 4 deleted all three.
- **`app_context::tests::test_context()`** builds a context for a test, on its own database and config folder: `t.ctx`, `t.events.take()` for what was emitted, and `t.notifications.take()` for what would have been shown.

### What step 2 settled

Every function one area calls in another **already has its final signature**: it takes `ctx: &AppContext`, with no separate `state`. Many of them only have the signature so far, and their body starts with `let app = ctx.legacy_app();`. The `Backend` trait's methods take `ctx` too, and nothing takes a `&State<'_, AppState>` any more (it's `&AppState`).

So an area can convert all of its bodies without touching a file another area owns, and without another area's PR changing how it's called.

## File ownership

Each file has exactly one owner. **An area PR edits only the files in its own row**, plus its own new tests and the doc lines that name what it changed.

| Area | Owns | Size |
| --- | --- | --- |
| **acp** | `acp/**` | 19 files, 12 commands |
| **thread + provider** | `thread/**`, `provider/**`, `backend/**` | 20 files, 42 commands |
| **tools + board** | `tools/**`, `board/**`, `mcp_bridge/**` | 24 files, 17 commands |
| **the rest** (step 4) | every other file in `src/`, listed below | |

Easy to get wrong:

- `backend/**` is all **thread + provider**, including `backend/registry.rs` (which acp calls) and the `Backend` trait. `acp/backend.rs`, which implements that trait, is **acp**.
- `mcp_bridge/**` is **tools + board**: it relays to `tools::execute_tool`.
- `acp/permissions.rs`, `acp/terminals.rs` and `acp/attachments.rs` are **acp**. `tools/permissions.rs` and `tools/terminal_tools.rs` are **tools + board**. `bg_terminals.rs`, `terminals.rs` and `attachments.rs` are **the rest**.
- `thread_context.rs`, `context.rs` and `file_context.rs` are **the rest**, not thread.
- `db/**` is **the rest**, though already done: it never named Tauri.

**Frozen during step 3**, for every area: `lib.rs`, `state.rs`, `app_context.rs`, `event_sink.rs`, `shell.rs`, `legacy_app.rs`, `paths.rs`, `test_support.rs`, `Cargo.toml`, `Cargo.lock`, `AGENTS.md` and this plan. If an area can't finish without changing one of them, or a file it doesn't own, it stops and says so in its report. It doesn't make the edit.

### Signatures not to change

Other areas call these. Convert the body, and keep the name, the parameters and the return type.

- **acp:** `acp::{seeded, model_name, sync_catalog_with_registry, refresh_acp_catalog_in_background, cancel}`, `acp::rate_limit::{rearm_all, cancel_timer}`, and `AcpBackend`'s fields
- **thread + provider:** `thread::{set_generating, push_message, remember_in_memory, start_streaming_message, save_turn_start, open_background_turn, cancel_and_await_idle}`, `thread::history::emit_thread_changed`, `thread::queue::{drain, on_turn_end}`, `thread::usage::{record, forget_context_length, emit_usage_changed}`, `thread::agent_switch::{name_new_model, set_handoff, with_handoff}`, the `Backend` trait, `backend::{cancel, disconnect, close}`, and `backend::registry`'s public functions
- **tools + board:** `tools::{execute_tool, reject_pending, request_permission_with_reason}`, `board::messaging::{on_turn_end, with_pending_notes}`, `board::lifecycle::finish`, `board::thread_mentions::{resolve, attach_context}`, `mcp_bridge::server::{bind, run}`

The list names the main ones. The rule is wider: before changing any `pub` item, search the whole of `src/` for it, and leave its signature alone if a file outside your area uses it. `thread::tests::test_state()` is one of those.

## Converting an area

1. **Signatures.** In your files, change `app: &AppHandle` to `ctx: &AppContext` and drop a `state: &AppState` parameter that came along with it. A function that only needs the state or the database keeps taking `&AppState` or `&Db`.
2. **Bodies.** Use the table above. Delete the `let app = ctx.legacy_app();` lines as what they call gets converted, and turn `app.ctx()` into `ctx`.
3. **Structs that hold an `AppHandle`** hold an `AppContext` instead: `acp`'s `Connection` and `TurnSegment`, and `provider`'s `TurnRequest` and `ChunkPersister` (a `&'a AppContext`).
4. **Tasks and threads** need their own context: `let ctx = ctx.clone();` before the `async move` or `move ||`.
5. **Commands** stay in their file, so `lib.rs`'s handler list doesn't change. Each becomes a thin wrapper: get the context, call a plain function, return. The command takes `ctx: State<'_, AppContext>`; its name, its other parameters and its result stay the same, since the frontend calls it by those.

   ```rust
   pub(crate) fn rename(ctx: &AppContext, thread_id: &str, title: Option<&str>) {
       db::set_thread_title(ctx.db(), thread_id, title);
       emit_thread_changed(ctx, thread_id, "title");
   }

   #[tauri::command]
   pub async fn set_thread_title(
       ctx: State<'_, AppContext>,
       thread_id: String,
       title: Option<String>,
   ) -> Result<(), String> {
       let ctx = ctx.inner().clone();
       blocking(move || {
           rename(&ctx, &thread_id, title.as_deref());
           Ok(())
       })
       .await
   }
   ```

   A command that used `off_main` uses `state::blocking` like this. Keep a sync command sync and an async one async: sync commands run on the main thread.
6. **Tests.** Add one with `test_context()` where a conversion makes something worth checking reachable, such as which events a change emits. Don't aim for coverage of what didn't change.

Things that bite:

- `ctx.state` is an `AppState`, not Tauri's `State`: there's no `.inner()`, and `let state = &ctx.state;` is already a reference, so pass `state`, not `&state` (clippy's `needless_borrow`; `cargo clippy --fix` does it).
- Use `ctx.spawn`, not `tokio::spawn`, anywhere a sync command or a plain thread can reach. `tokio::spawn` panics off the runtime.
- `ctx.spawn` returns tokio's `JoinHandle`, so `acp/rate_limit.rs`'s `handle.inner().abort_handle()` becomes `handle.abort_handle()`.
- Keep the order of locks, emits and database writes. The frontend depends on some of it, and a test won't always notice.

### When an area is done

From `apps/desktop/src-tauri/`, with your own folders in place of `src/acp`:

```bash
# nothing left (doc comments aside)
rg -n 'AppHandle|Emitter|Manager|async_runtime|legacy_app|\.ctx\(\)|off_main' src/acp
# only `#[tauri::command]` and `use tauri::State`
rg -n 'tauri::' src/acp
# only files you own, plus docs/features
git diff --stat wave11-bridge...HEAD
cargo test
cargo clippy --all-targets -- -D warnings
cargo fmt --check
```

`packages/core/src/types/generated/threadEvents.ts` must not change. An area needs no `legacy_app()` at the end: what it calls in other areas and in the rest already takes `ctx`.

## The rest (step 4)

**Done.** One PR, after the three areas. It owned every file the areas didn't:

- **To convert:** `actions.rs`, `attachments.rs`, `bg_terminals.rs`, `commands.rs`, `fs_ops.rs`, `git.rs`, `notifications.rs`, `preferences.rs` (its command still takes an `AppHandle`), `pty.rs`, `run.rs`, `terminals.rs`
- **Only commands or an `async_runtime` call to tidy:** `crashlog.rs`, `fonts.rs`, `git_diff.rs`, `git_status.rs`, `mentions.rs`, `updates.rs`
- **Already free of Tauri:** `db/**`, `context.rs`, `env.rs`, `file_context.rs`, `paths.rs`, `platform.rs`, `project_icon.rs`, `state.rs`, `thread_context.rs`, `app_context.rs`, `event_sink.rs`, `bench.rs`, `test_support.rs`

It also:

- **Splits `notifications.rs`.** Deciding whether to notify, and the wording, is logic. Showing the notification, asking for attention and raising the window belongs to the shell. The logic needs a second small port on `AppContext` next to the sink, for example `trait Notifier { fn show(&self, notification: Notification); }`.
- **Keeps what is the desktop's own in the shell:** opening files and folders in other apps, the save dialog, `tauri::ipc` request and response types, the asset scope.
- **Deletes `legacy_app.rs`** and its `install` call and `mod` line in `lib.rs`. `rg legacy_app src` must find nothing.
- **Deletes `shell::off_main`** once `commands.rs` and `git.rs` no longer use it.
- **Moves the last users of `paths`' free functions** to `ctx.paths` where they have a context: `acp::acp_catalog_path`, `registry_path`, `attachments::root`, `context.rs`. This crosses areas, which is why it waits until here.

## The crate move (steps 5 and 6)

```
Cargo.toml                 the workspace, at the repo root; one Cargo.lock
crates/
  protocol/                ai-leash-protocol: event and command payload types,
                           serde + ts-rs. No tokio, no rusqlite: the phone links it
  core/                    ai-leash-core: db, acp, thread, provider, backend, tools,
                           board, mcp_bridge, git, pty, actions, context, state, …
                           No tauri dependency
apps/desktop/src-tauri/    the shell: windows, notifications, updates, the
                           #[tauri::command] wrappers
```

`apps/mobile/src-tauri/` and its `plugins/host-link` are members too, so they share the lockfile, the profiles and one version of Tauri (2.13, which the phone app needs). They depend on neither crate: their Rust only opens windows and registers the plugin, and the phone's side of the protocol is Kotlin and TypeScript.

### As built

- **A command is two functions of the same name.** The one in core takes `&AppContext` (or `&AppState`, or nothing) and does the work. The one in `apps/desktop/src-tauri/src/commands/` is the `#[tauri::command]`, and only calls it. The remote server can call the same core functions.
- **Only the desktop's own is written in the shell:** opening files in other apps, raw IPC bodies, OS notifications, updates, startup and exit (`lib.rs`).
- **`AppState` is no longer managed by Tauri** on its own: commands reach it through the one managed `AppContext`.
- **`crates/protocol` has the shapes that already had generated types.** The payloads commands take and return stay in core for now, next to the code that fills them in. Which of them a phone needs is for the remote API to decide, and its frontend already has their types in `@ai-leash/core`.
- **`crates/AGENTS.md`** has the backend's rules, moved from `apps/desktop/AGENTS.md`, so an agent working in `crates/` gets them.
- **The generated `threadEvents.ts`** changed in its header comment only.

### Step 5: the workspace and `crates/protocol`

1. Add the root `Cargo.toml`: `members = ["apps/desktop/src-tauri", "crates/*"]`, `resolver = "2"`. Move the `[profile.*]` sections there, since Cargo ignores them in members, and `Cargo.lock` too (keep it: don't re-resolve versions).
2. The target folder becomes `target/` at the root. Update everything that names the old one:
   - `.gitignore` (the root one has no `target/` entry yet)
   - `.github/workflows/build.yml` and `checks.yml`: the cache's `workspaces`, the bundle paths, the path filters, the working directories
   - `packaging/arch-bin/build-tarball.sh`
   - `lefthook.yml`: the globs and the `--manifest-path`
   - `biome.jsonc`: the ignored folders
   - `AGENTS.md` and `apps/desktop/AGENTS.md`: the commands
3. Move the types `generated_types_are_current` lists out of `thread/events.rs`, `thread/usage.rs`, `db/usage_ledger.rs`, `acp/rate_limit.rs`, `acp/elicitation.rs` and `tools/permissions.rs`, with that test. The old modules re-export them, so callers don't change. The payload types commands take and return stay in core (see "As built").
4. The generated `threadEvents.ts` is unchanged, apart from its header comment if that names the old path.

### Step 6: `crates/core`

1. Move the modules with `git mv`, so the history follows them.
2. The `#[tauri::command]` wrappers stay behind, in `apps/desktop/src-tauri/src/commands/`, one file per area: `acp.rs`, `thread.rs`, `backend.rs`, `tools.rs`, `board.rs`, and so on. Command names don't change.
3. `pub(crate)` items the wrappers call become `pub`. Export what the shell needs and nothing more.
4. Fix paths that depend on where the crate is: `env!("CARGO_MANIFEST_DIR")` in `bench.rs`, `backend/builtin.rs` and the generated types' test, and `include_str!` in `backend/presets.rs` and `tools/guides.rs` (move `src-tauri/guides/` along with it).
5. `main.rs` calls `mcp_bridge::client::run` from core, since the app's binary is also the `--mcp-bridge` subprocess.
6. `AppContext::new`, `EventSink` and `Notifier` are core's public surface for a host. `shell.rs` implements them.

### Done when

- `cargo tree -p ai-leash-core -i tauri` finds nothing, and neither does it for `ai-leash-protocol`.
- `cargo test -p ai-leash-core` runs without building the app.
- All tests, clippy, `pnpm lint`, `pnpm typecheck` and `pnpm build` pass, and CI builds the installers.
- A live smoke test passes: chat with Claude and Copilot, a sub-agent, the board, terminals, an Action, a notification.
- `AGENTS.md` (layout and commands) and the `docs/features/*` that name moved files are updated.

## Not in this wave

The remote server, pairing and auth, and the mobile app. They came after it: the server is `crates/core/src/remote/`, and its messages are `crates/protocol/src/remote.rs`.
