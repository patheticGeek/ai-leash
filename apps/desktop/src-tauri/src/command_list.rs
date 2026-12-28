//! Which commands the window may call past the host API. What a phone could do
//! too can't be one of them: each command registered in `lib.rs` has to be on
//! one of these lists, and nothing else on them.

use std::collections::BTreeSet;

/// The host API itself.
const HOST: &str = "host_request host_subscribe host_unsubscribe host_ack";

/// What needs this app's window, or this computer's screen, dialogs and other
/// apps. What the window alone has with the backend is a `Local` method instead.
const WINDOW_ONLY: &str = "
    browser_allow_once browser_answer_dialog browser_clear_data browser_close
    browser_devices browser_dismiss_blocked browser_hand_back browser_hide browser_history
    browser_input browser_navigate browser_next_frame browser_open browser_program browser_set_tabs
    browser_show browser_take_over
    check_for_update clear_crash_log get_crash_log list_system_fonts report_frontend_crash
    find_project_page_file open_attachment open_checkout_folder open_file_externally open_in_ide
    open_path_externally open_project_page read_file_bytes reveal_checkout_entry save_text_file_as
    stage_attachment_bytes stage_attachment_path
";

#[test]
fn what_a_phone_could_do_is_no_command() {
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
    for name in [HOST, WINDOW_ONLY]
        .iter()
        .flat_map(|l| l.split_whitespace())
    {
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

/// `biome.jsonc` keeps every other file of the window from calling commands.
#[test]
fn the_window_calls_these_and_no_others() {
    let source = include_str!("../../src/lib/tauriApi.ts");
    let (_, api) = source.split_once("export const api").unwrap();
    let calls = api.split("invoke<").skip(1);
    let called = BTreeSet::from_iter(calls.map(|call| call.split('"').nth(1).unwrap()));
    assert_eq!(called, BTreeSet::from_iter(WINDOW_ONLY.split_whitespace()));
}
