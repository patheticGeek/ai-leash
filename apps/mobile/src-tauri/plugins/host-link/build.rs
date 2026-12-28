/// The Kotlin plugin's commands (`HostLinkPlugin.kt`), as the frontend calls
/// them: each gets an `allow-…` permission.
const COMMANDS: &[&str] = &[
    "register_listener",
    "remove_listener",
    "get_state",
    "connect",
    "connect_demo",
    "cancel_adding",
    "remove_computer",
    "show_computer",
    "thread_opened",
    "read_kept",
    "write_kept",
    "start_discovery",
    "stop_discovery",
    "send_message",
    "set_takeover",
    "set_takeover_paused",
    "cancel_takeover_ask",
    "request_access",
    "open_system_setting",
    "open_url",
    "take_photo",
    "read_photo",
    "discard_photo",
    "open_takeover",
    "close_takeover",
    "retry_now",
    "run_demo_event",
];

fn main() {
    tauri_plugin::Builder::new(COMMANDS)
        .android_path("android")
        .build();
}
