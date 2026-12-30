//! From where Chromium has it on macOS (`os_settings_provider_mac.mm`), but for
//! the scheme: it asks the app's own appearance, and AI Leash's is always dark.

use super::told;
use ai_leash_core::browser::Look;
use block2::RcBlock;
use objc2_app_kit::{NSWorkspace, NSWorkspaceAccessibilityDisplayOptionsDidChangeNotification};
use objc2_foundation::{
    ns_string, NSDistributedNotificationCenter, NSNotification, NSOperationQueue, NSUserDefaults,
};
use std::ptr::NonNull;
use tokio::sync::watch::Receiver;

fn read() -> Look {
    // "Dark", or not there. With "Auto" it changes along through the day.
    let style = NSUserDefaults::standardUserDefaults();
    let style = style.stringForKey(ns_string!("AppleInterfaceStyle"));
    let workspace = NSWorkspace::sharedWorkspace();
    Look {
        is_dark: style.is_some_and(|style| style.to_string() == "Dark"),
        has_less_motion: workspace.accessibilityDisplayShouldReduceMotion(),
        has_more_contrast: workspace.accessibilityDisplayShouldIncreaseContrast(),
    }
}

/// To be called on the main thread.
pub fn watch() -> Receiver<Look> {
    let (again, look) = told(read);
    let changed = RcBlock::new(move |_: NonNull<NSNotification>| again());
    let main = NSOperationQueue::mainQueue();
    // SAFETY: the block only runs on the main thread, where it was made. The
    // centers keep it for as long as the app runs.
    unsafe {
        NSDistributedNotificationCenter::defaultCenter()
            .addObserverForName_object_queue_usingBlock(
                Some(ns_string!("AppleInterfaceThemeChangedNotification")),
                None,
                Some(&main),
                &changed,
            );
        NSWorkspace::sharedWorkspace()
            .notificationCenter()
            .addObserverForName_object_queue_usingBlock(
                Some(NSWorkspaceAccessibilityDisplayOptionsDidChangeNotification),
                None,
                Some(&main),
                &changed,
            );
    }
    look
}
