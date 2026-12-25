//! Which commands the window may still call past the host API. A group that
//! has moved there can't come back as commands: each command registered in
//! `lib.rs` has to be on one of these lists, and nothing else on them.

use std::collections::BTreeSet;

/// The host API itself.
const HOST: &str = "host_request host_subscribe host_unsubscribe host_ack";

/// What makes no sense away from this window, or this computer's screen.
const WINDOW_ONLY: &str = "
    answer_pair_request get_remote_status revoke_phone set_remote_settings
    browser_allow_once browser_clear_data browser_close browser_dismiss_blocked browser_focus
    browser_history browser_navigate browser_open browser_set_bounds browser_set_visible
    browser_snapshot browser_supported
    check_for_update clear_crash_log get_crash_log list_system_fonts report_frontend_crash
    set_acp_debug_capture set_visible_threads
    find_project_page_file open_attachment open_checkout_folder open_file_externally open_in_ide
    open_path_externally open_project_page reveal_checkout_entry save_text_file_as
    stage_attachment_path terminal_prune terminal_save_output
";

/// What moves to the host API, or goes, by the phase that does it
/// (`docs/plans/unified-host-api.md`, "Branches"). Never add to these.
const TO_MOVE: &str = "
    host-1:
    delete_sub_agent delete_thread find_sub_agent get_starting_context get_sub_agent get_thread
    get_thread_title get_threads_root list_mention_threads list_running_under_threads
    list_sub_agents list_threads load_thread_history open_side_thread set_message_duration
    set_thread_backend set_thread_done set_thread_root set_thread_title set_view_root

    host-2:
    cancel_prompt clear_thread compact_thread discard_attachment edit_queued_message
    list_queued_messages move_queued_message queue_message remove_queued_message retry_last
    run_shell_command search_mentions send_prompt send_queued_message_now stage_attachment_bytes
    warm_thread respond_elicitation respond_permission set_permission_mode
    check_backend_connection delete_backend detect_agent_clis get_acp_agent_catalog
    get_acp_session_options get_backends import_backends list_backend_models
    model_supports_vision refresh_builtin_agents save_backend set_default_backend
    set_thread_effort set_thread_mode set_thread_model

    host-3:
    create_epic create_task delete_epic delete_task finish_task get_board list_board_summaries
    move_task open_project_thread set_parallel_main_checkout_tasks start_task update_epic
    update_task
    create_dir create_file delete_paths list_dir move_path read_file_bytes read_file_text
    rename_path search_files write_file_text
    checkout_git_branch create_git_worktree delete_git_branch delete_git_worktree
    get_current_git_branch git_diff git_status list_git_branches list_git_worktrees
    watch_git_branch

    host-4:
    create_action delete_action list_actions run_action_cmd run_snapshot stop_action_cmd
    update_action
    list_bg_terminals stop_bg_terminal terminal_close terminal_kill terminal_resize
    terminal_set_title terminal_spawn terminal_write
    arm_rate_limit_resume clear_rate_limit dismiss_rate_limit_resume get_context_usage
    get_owner_usage get_quota_snapshots get_rate_limit_resume get_usage_report
    resume_rate_limit_now
    get_preferences set_preferences
";

fn names(list: &str) -> impl Iterator<Item = &str> {
    list.split_whitespace().filter(|name| !name.ends_with(':'))
}

#[test]
fn what_moved_to_the_host_api_stays_there() {
    let source = include_str!("lib.rs");
    let (_, list) = source.split_once("generate_handler![").unwrap();
    let (list, _) = list.split_once(']').unwrap();
    let registered = list
        .split(',')
        .map(str::trim)
        .filter(|path| !path.is_empty());
    let registered = registered.map(|path| path.rsplit("::").next().unwrap());
    let registered = BTreeSet::from_iter(registered);

    let mut listed = BTreeSet::new();
    for name in [HOST, WINDOW_ONLY, TO_MOVE].into_iter().flat_map(names) {
        assert!(listed.insert(name), "{name} is listed twice");
    }
    let new = Vec::from_iter(registered.difference(&listed));
    assert!(
        new.is_empty(),
        "{new:?}: a phone could do this too? Then it's a method of the host API \
         (crates/AGENTS.md), not a command. If only this window can, add it to WINDOW_ONLY."
    );
    let gone = Vec::from_iter(listed.difference(&registered));
    assert!(
        gone.is_empty(),
        "no longer commands, so not on a list: {gone:?}"
    );
}
