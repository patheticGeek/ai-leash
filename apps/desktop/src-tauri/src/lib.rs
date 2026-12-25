#[cfg(target_os = "linux")]
mod asset_protocol;
mod browser;
mod commands;
#[cfg(target_os = "linux")]
mod edge_resize;
mod ipc_guard;
mod os_notifications;
mod page_protocol;
mod shell;
mod updates;

use ai_leash_core::app_context::AppContext;
use ai_leash_core::event_sink::FanOut;
use ai_leash_core::paths::AppPaths;
use ai_leash_core::state::AppState;
use ai_leash_core::{
    acp, attachments, backend, bg_terminals, crashlog, db, env, mcp_bridge, notifications,
    preferences, project_icon, pty, remote, terminals, tools,
};
use std::sync::Arc;
use tauri::Manager;

/// "dev" for a `cargo tauri dev` build, "PR" for a CI build off a pull
/// request (`AI_LEASH_BUILD_CHANNEL`, set in `.github/workflows/build-desktop.yml`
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
    // state *before* it's ever reachable by a command — doing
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
    let (host, device) = preferences::load_from_disk(&paths);
    *state.preferences.lock().unwrap() = host;
    *state.device_preferences.lock().unwrap() = device;
    *state.backends.lock().unwrap() = backend::registry::load_registry_from_disk(&paths);

    let builder = tauri::Builder::default().register_asynchronous_uri_scheme_protocol(
        ai_leash_core::project_pages::SCHEME,
        page_protocol::respond,
    );
    // Only where another webview could ask; elsewhere Tauri's own serves it.
    #[cfg(target_os = "linux")]
    let builder =
        builder.register_asynchronous_uri_scheme_protocol("asset", asset_protocol::respond);
    let app = builder
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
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
            remote::init(&ctx, app.package_info().version.to_string());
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
            browser::setup(app.handle());

            Ok(())
        })
        .invoke_handler(ipc_guard::main_only(tauri::generate_handler![
            commands::files::set_project_root,
            commands::files::get_project_root,
            commands::files::set_thread_root,
            commands::files::set_view_root,
            commands::files::get_threads_root,
            commands::files::list_dir,
            commands::files::open_checkout_folder,
            commands::files::reveal_checkout_entry,
            commands::files::create_file,
            commands::files::create_dir,
            commands::files::rename_path,
            commands::files::move_path,
            commands::files::delete_paths,
            commands::files::get_starting_context,
            commands::files::search_files,
            commands::git::git_status,
            commands::git::git_diff,
            commands::review::list_review_comments,
            commands::review::add_review_comment,
            commands::review::edit_review_comment,
            commands::review::delete_review_comments,
            commands::files::search_mentions,
            commands::attachments::stage_attachment_path,
            commands::attachments::stage_attachment_bytes,
            commands::attachments::discard_attachment,
            commands::attachments::open_attachment,
            commands::files::read_file_text,
            commands::files::open_project_page,
            commands::files::find_project_page_file,
            commands::files::open_path_externally,
            commands::files::read_file_bytes,
            commands::files::open_file_externally,
            commands::files::write_file_text,
            commands::files::save_text_file_as,
            commands::files::open_in_ide,
            commands::app::list_system_fonts,
            commands::app::get_host_preferences,
            commands::app::set_host_preferences,
            commands::app::get_device_preferences,
            commands::app::set_device_preferences,
            commands::files::detect_agent_clis,
            commands::backend::refresh_builtin_agents,
            commands::git::list_git_branches,
            commands::git::list_git_worktrees,
            commands::git::get_current_git_branch,
            commands::git::create_git_worktree,
            commands::git::delete_git_worktree,
            commands::git::delete_git_branch,
            commands::git::checkout_git_branch,
            commands::git::watch_git_branch,
            commands::terminals::terminal_spawn,
            commands::terminals::terminal_write,
            commands::terminals::terminal_resize,
            commands::terminals::terminal_kill,
            commands::terminals::terminal_set_title,
            commands::terminals::terminal_save_output,
            commands::terminals::terminal_close,
            commands::terminals::terminal_prune,
            commands::backend::get_backends,
            commands::backend::save_backend,
            commands::backend::delete_backend,
            commands::backend::set_default_backend,
            commands::backend::list_backend_models,
            commands::backend::model_supports_vision,
            commands::backend::check_backend_connection,
            commands::thread::send_prompt,
            commands::thread::retry_last,
            commands::thread::compact_thread,
            commands::thread::warm_thread,
            commands::thread::cancel_prompt,
            commands::thread::queue_message,
            commands::thread::list_queued_messages,
            commands::thread::edit_queued_message,
            commands::thread::remove_queued_message,
            commands::thread::move_queued_message,
            commands::thread::send_queued_message_now,
            commands::thread::load_thread_history,
            commands::thread::set_message_duration,
            commands::thread::get_thread_title,
            commands::thread::set_thread_title,
            commands::thread::set_thread_done,
            commands::thread::set_thread_backend,
            commands::thread::clear_thread,
            commands::thread::get_context_usage,
            commands::thread::get_usage_report,
            commands::thread::get_owner_usage,
            commands::acp::get_quota_snapshots,
            commands::thread::list_sub_agents,
            commands::thread::get_sub_agent,
            commands::thread::find_sub_agent,
            commands::thread::list_running_under_threads,
            commands::thread::delete_sub_agent,
            commands::thread::list_threads,
            commands::thread::list_mention_threads,
            commands::thread::get_thread,
            commands::thread::list_projects,
            commands::thread::add_projects,
            commands::drafts::get_draft,
            commands::drafts::set_draft,
            commands::thread::project_icon,
            commands::thread::delete_thread,
            commands::thread::open_side_thread,
            commands::board::get_board,
            commands::board::list_board_summaries,
            commands::board::open_project_thread,
            commands::board::create_task,
            commands::board::update_task,
            commands::board::move_task,
            commands::board::delete_task,
            commands::board::create_epic,
            commands::board::update_epic,
            commands::board::delete_epic,
            commands::board::set_parallel_main_checkout_tasks,
            commands::board::remove_project,
            commands::board::start_task,
            commands::board::finish_task,
            commands::thread::respond_permission,
            commands::thread::set_permission_mode,
            commands::acp::respond_elicitation,
            commands::thread::run_shell_command,
            commands::acp::get_rate_limit_resume,
            commands::acp::set_acp_debug_capture,
            commands::acp::arm_rate_limit_resume,
            commands::acp::resume_rate_limit_now,
            commands::acp::dismiss_rate_limit_resume,
            commands::acp::clear_rate_limit,
            commands::acp::get_acp_session_options,
            commands::acp::set_thread_model,
            commands::acp::set_thread_effort,
            commands::acp::set_thread_mode,
            commands::acp::get_acp_agent_catalog,
            commands::actions::list_actions,
            commands::actions::create_action,
            commands::actions::update_action,
            commands::actions::delete_action,
            commands::actions::run_action_cmd,
            commands::actions::stop_action_cmd,
            commands::actions::run_snapshot,
            commands::terminals::list_bg_terminals,
            commands::terminals::stop_bg_terminal,
            commands::app::report_frontend_crash,
            commands::app::get_crash_log,
            commands::app::clear_crash_log,
            updates::check_for_update,
            commands::app::set_visible_threads,
            commands::remote::get_remote_status,
            commands::remote::set_remote_settings,
            commands::remote::set_nav_projects,
            commands::remote::answer_pair_request,
            commands::remote::revoke_phone,
            commands::remote::set_phone_access,
            commands::browser::browser_supported,
            commands::browser::browser_open,
            commands::browser::browser_navigate,
            commands::browser::browser_history,
            commands::browser::browser_allow_once,
            commands::browser::browser_dismiss_blocked,
            commands::browser::browser_set_bounds,
            commands::browser::browser_set_visible,
            commands::browser::browser_focus,
            commands::browser::browser_snapshot,
            commands::browser::browser_close,
            commands::browser::browser_clear_data,
        ]))
        .build(context)
        .expect("error while building tauri application");
    // Its sink needs the app's handle, so only now. Still before any window
    // exists (`run` creates them, then calls `.setup()`), so no command can
    // look for it too early.
    let sink = FanOut(vec![
        Arc::new(remote::PhoneSink(state.clone())),
        Arc::new(shell::TauriSink(app.handle().clone())),
    ]);
    app.manage(AppContext::new(
        state,
        paths,
        Arc::new(sink),
        Arc::new(os_notifications::OsNotifier(app.handle().clone())),
        tauri::async_runtime::handle().inner().clone(),
    ));
    app.run(|app_handle, event| {
        if let tauri::RunEvent::WindowEvent {
            event: tauri::WindowEvent::Focused(focused),
            ..
        } = event
        {
            notifications::set_focused(&app_handle.state::<AppContext>().state, focused);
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
            browser::shutdown();
            // Terminal tabs' shells end with the app (their output was
            // saved by the tabs as the window closed); stamp when.
            let state = &app_handle.state::<AppContext>().state;
            terminals::finish_all(state);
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
                pty::kill(state, &id);
            }
            remote::stop(state);
            // Agents' background terminals too (`bg_terminals.rs`).
            bg_terminals::stop_all(state);
        }
    });
}
