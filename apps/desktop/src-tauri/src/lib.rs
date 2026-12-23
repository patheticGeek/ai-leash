mod acp;
mod actions;
mod app_context;
mod attachments;
mod backend;
#[cfg(test)]
mod bench;
mod bg_terminals;
mod board;
mod commands;
mod context;
mod crashlog;
mod db;
mod env;
mod event_sink;
mod file_context;
mod fonts;
mod fs_ops;
mod git;
mod git_diff;
mod git_status;
pub mod mcp_bridge;
mod mentions;
mod notifications;
mod os_notifications;
mod paths;
mod platform;
mod preferences;
mod project_icon;
mod provider;
mod pty;
mod run;
mod shell;
mod state;
mod terminals;
#[cfg(test)]
mod test_support;
mod thread;
mod thread_context;
mod tools;
mod updates;

use app_context::AppContext;
use paths::AppPaths;
use state::AppState;
use std::sync::Arc;
use tauri::Manager;

/// "dev" for a `cargo tauri dev` build, "PR" for a CI build off a pull
/// request (`AI_LEASH_BUILD_CHANNEL`, set in `.github/workflows/build.yml`
/// and read here via `option_env!` since it's baked in at compile time, not
/// available at runtime), `None` for an actual release build — the only
/// case whose window title should look exactly like what a user installs.
/// Mirrored on the frontend by `src/lib/buildChannel.ts`'s `BUILD_LABEL`
/// (computed independently there, from the same env var threaded through
/// `vite.config.ts`, since the window title is set before any frontend code
/// runs and can't itself be read back out cheaply).
fn build_label() -> Option<&'static str> {
    if cfg!(debug_assertions) {
        Some("dev")
    } else {
        option_env!("AI_LEASH_BUILD_CHANNEL").and_then(|c| (c == "pr").then_some("PR"))
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // First thing, before anything else that could itself panic — see the
    // doc comment on `install_panic_hook` for why this can't wait.
    crashlog::install_panic_hook();
    env::fix_env();

    // `enableGTKAppId` registers this app's GTK application under
    // `identifier` as a *unique* D-Bus name (tao creates it without
    // `NON_UNIQUE`). A `cargo tauri dev` build normally shares that same
    // identifier with an already-installed release build, so launching dev
    // just sends an `activate` signal to the running release instance
    // instead of opening its own window — and that re-entrant activate
    // panics Tauri's setup (`a webview with label main already exists`),
    // crashing the instance you were actually using. Suffixing the
    // identifier in debug builds gives dev its own D-Bus name so the two
    // can coexist.
    let mut context = tauri::generate_context!();
    if cfg!(debug_assertions) {
        context.config_mut().identifier.push_str(".dev");
    }
    if let Some(label) = build_label() {
        for window in &mut context.config_mut().app.windows {
            window.title.push_str(&format!(" ({label})"));
        }
    }

    let paths = AppPaths::platform();
    let state = AppState::new(db::Db::open(db::db_path(&paths)));
    // Loads last-known-good ACP agent/model data from disk into the
    // managed state *before* it's ever reachable by a command — doing
    // this inside `.setup()` instead left a real window where the webview
    // could already be executing and calling `get_acp_agent_catalog` before
    // `.setup()` got around to populating it, returning an empty
    // catalog for that first call; `staleTime` then kept that empty
    // result cached client-side until the background refresh
    // (`commands::set_project_root`, which can take a genuine few
    // seconds — real subprocess handshakes) emitted an update to
    // correct it. Filling the state in before Tauri gets it makes
    // "empty because nothing's loaded it yet" impossible by
    // construction, no ordering-with-`.setup()` assumption needed.
    *state.acp_agent_catalog.lock().unwrap() = acp::load_acp_catalog_from_disk(&paths);
    *state.preferences.lock().unwrap() = preferences::load_preferences_from_disk(&paths);
    *state.backends.lock().unwrap() = backend::registry::load_registry_from_disk(&paths);

    let app = tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .manage(state.clone())
        .setup(|app| {
            let ctx = app.state::<AppContext>().inner().clone();
            // Sub-agents the last run quit in the middle of: marked
            // interrupted (and their parents told) before anything reads them.
            tools::sub_agent_tools::interrupt_orphaned_sub_agents(&ctx.state);
            // Loopback listener external ACP agent subprocesses relay a
            // handful of tool calls through — see `mcp_bridge` and
            // `acp::connection_v1`/`connection_v2`, which attaches it to each ACP
            // session's `NewSessionRequest.mcp_servers`.
            let (std_listener, info) = mcp_bridge::server::bind()?;
            *ctx.state.mcp_bridge.lock().unwrap() = Some(info.clone());
            ctx.spawn(mcp_bridge::server::run(
                ctx.clone(),
                std_listener,
                info.token,
            ));
            acp::rate_limit::rearm_all(&ctx);
            // The built-in agents run adapters shipped as resources.
            if let Ok(dir) = app.path().resource_dir() {
                backend::builtin::set_resource_dir(dir);
            }
            // The catalog on disk may predate the registry's current agents.
            // One-time changes to saved agents (the presets becoming the
            // built-in agents), then which built-ins can run here, before
            // anything connects.
            backend::registry::migrate_saved_registry(&ctx);
            backend::registry::check_builtins(&ctx);
            acp::sync_catalog_with_registry(&ctx);
            // Off the main thread: the keychain may ask to be unlocked.
            let keys_ctx = ctx.clone();
            ctx.spawn_blocking(move || {
                backend::registry::move_file_keys_to_keychain(&keys_ctx);
            });
            // Stored attachment copies are served to the webview over the
            // asset protocol (thumbnails, the image viewer); only their own
            // directory is in its scope (`tauri.conf.json` allows nothing).
            app.asset_protocol_scope()
                .allow_directory(attachments::root(&ctx.paths), true)?;
            // Staged attachments no message references (removed before
            // sending, or their thread deleted).
            let sweep_ctx = ctx.clone();
            ctx.spawn_blocking(move || {
                attachments::sweep(&sweep_ctx);
            });
            // Every project's icon, looked for again once per start, in the
            // background so startup doesn't wait on the folders.
            let icons_ctx = ctx.clone();
            ctx.spawn_blocking(move || {
                project_icon::refresh_all(&icons_ctx);
            });

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::set_project_root,
            commands::get_project_root,
            commands::set_thread_root,
            commands::set_view_root,
            commands::get_threads_root,
            commands::list_dir,
            fs_ops::open_checkout_folder,
            fs_ops::reveal_checkout_entry,
            fs_ops::create_file,
            fs_ops::create_dir,
            fs_ops::rename_path,
            fs_ops::move_path,
            fs_ops::delete_paths,
            commands::get_starting_context,
            commands::search_files,
            git_status::git_status,
            git_diff::git_diff,
            mentions::search_mentions,
            attachments::stage_attachment_path,
            attachments::stage_attachment_bytes,
            attachments::discard_attachment,
            attachments::open_attachment,
            commands::read_file_text,
            commands::open_path_externally,
            commands::read_file_bytes,
            commands::open_file_externally,
            commands::write_file_text,
            commands::save_text_file_as,
            commands::open_in_ide,
            fonts::list_system_fonts,
            preferences::get_preferences,
            preferences::set_preferences,
            commands::detect_agent_clis,
            backend::registry::refresh_builtin_agents,
            git::list_git_branches,
            git::list_git_worktrees,
            git::get_current_git_branch,
            git::create_git_worktree,
            git::delete_git_worktree,
            git::delete_git_branch,
            git::checkout_git_branch,
            git::watch_git_branch,
            pty::terminal_spawn,
            pty::terminal_write,
            pty::terminal_resize,
            pty::terminal_kill,
            pty::terminal_set_title,
            pty::terminal_save_output,
            pty::terminal_close,
            pty::terminal_prune,
            backend::registry::get_backends,
            backend::registry::import_backends,
            backend::registry::save_backend,
            backend::registry::delete_backend,
            backend::registry::set_default_backend,
            backend::registry::list_backend_models,
            backend::registry::model_supports_vision,
            backend::registry::check_backend_connection,
            backend::thread_commands::send_prompt,
            backend::thread_commands::retry_last,
            backend::thread_commands::compact_thread,
            backend::thread_commands::warm_thread,
            thread::cancel_prompt,
            thread::queue::queue_message,
            thread::queue::list_queued_messages,
            thread::queue::edit_queued_message,
            thread::queue::remove_queued_message,
            thread::queue::move_queued_message,
            thread::queue::send_queued_message_now,
            thread::history::load_thread_history,
            thread::history::set_message_duration,
            thread::history::get_thread_title,
            thread::history::set_thread_title,
            thread::history::set_thread_done,
            thread::history::set_thread_backend,
            thread::clear_thread,
            thread::usage::get_context_usage,
            thread::usage::get_usage_report,
            thread::usage::get_owner_usage,
            acp::quota::get_quota_snapshots,
            thread::history::list_sub_agents,
            thread::history::get_sub_agent,
            thread::history::find_sub_agent,
            thread::history::list_running_under_threads,
            thread::history::delete_sub_agent,
            thread::history::list_threads,
            thread::history::list_mention_threads,
            thread::history::get_thread,
            thread::history::list_projects,
            thread::history::project_icon,
            thread::history::delete_thread,
            thread::history::open_side_thread,
            board::get_board,
            board::list_board_summaries,
            board::open_project_thread,
            board::create_task,
            board::update_task,
            board::move_task,
            board::delete_task,
            board::create_epic,
            board::update_epic,
            board::delete_epic,
            board::set_parallel_main_checkout_tasks,
            board::delete_project_board,
            board::lifecycle::start_task,
            board::lifecycle::finish_task,
            tools::permissions::respond_permission,
            tools::permissions::set_permission_mode,
            acp::elicitation::respond_elicitation,
            tools::shell_tools::run_shell_command,
            acp::rate_limit::get_rate_limit_resume,
            acp::set_acp_debug_capture,
            acp::rate_limit::arm_rate_limit_resume,
            acp::rate_limit::dismiss_rate_limit_resume,
            acp::rate_limit::clear_rate_limit,
            acp::get_acp_session_options,
            acp::set_thread_model,
            acp::set_thread_effort,
            acp::set_thread_mode,
            acp::get_acp_agent_catalog,
            actions::list_actions,
            actions::create_action,
            actions::update_action,
            actions::delete_action,
            actions::run_action_cmd,
            actions::stop_action_cmd,
            actions::run_snapshot,
            bg_terminals::list_bg_terminals,
            bg_terminals::stop_bg_terminal,
            crashlog::report_frontend_crash,
            crashlog::get_crash_log,
            crashlog::clear_crash_log,
            updates::check_for_update,
            notifications::set_visible_threads,
        ])
        .build(context)
        .expect("error while building tauri application");
    // Its sink needs the app's handle, so only now. Still before any window
    // exists (`run` creates them, then calls `.setup()`), so no command can
    // look for it too early.
    app.manage(AppContext::new(
        state,
        paths,
        Arc::new(shell::TauriSink(app.handle().clone())),
        Arc::new(os_notifications::OsNotifier(app.handle().clone())),
        tauri::async_runtime::handle().inner().clone(),
    ));
    app.run(|app_handle, event| {
        if let tauri::RunEvent::WindowEvent {
            event: tauri::WindowEvent::Focused(focused),
            ..
        } = event
        {
            notifications::set_focused(&app_handle.state::<AppState>(), focused);
            if focused {
                os_notifications::clear_attention(app_handle);
            }
            return;
        }
        // Kill every still-running Action's process when AI Leash
        // exits — otherwise a `npm run dev`-style background process
        // the user forgot about would keep running invisibly. Ordinary
        // interactive terminal ptys are left alone (unchanged
        // pre-existing behavior): only Actions get this treatment
        // since they're the ones meant to run unattended.
        if let tauri::RunEvent::Exit = event {
            // Terminal tabs' shells end with the app (their output was
            // saved by the tabs as the window closed); stamp when.
            let state = app_handle.state::<AppState>();
            terminals::finish_all(&state);
            let pty_ids: Vec<String> = state
                .runs
                .all()
                .iter()
                .filter_map(|run| {
                    let run = run.lock().unwrap();
                    run.is_running().then(|| run.pty_id.clone())
                })
                .collect();
            for id in pty_ids {
                pty::kill(&state, &id);
            }
            // Agents' background terminals too (`bg_terminals.rs`).
            bg_terminals::stop_all(&state);
        }
    });
}
