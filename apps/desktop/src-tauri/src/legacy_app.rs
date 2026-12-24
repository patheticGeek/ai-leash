//! TEMPORARY, only while Wave 11 converts the backend area by area
//! (`docs/plans/wave11-core-split.md`): the way back from an `AppContext` to
//! the `AppHandle`, for converted code that still calls code that isn't.
//!
//! The whole bridge is this file plus its `install` call in `lib.rs`; every
//! use reads `ctx.legacy_app()`. Delete it before the crate move: when
//! `rg legacy_app` finds nothing outside this file and `lib.rs`, it can go.

use crate::app_context::AppContext;
use std::sync::OnceLock;
use tauri::AppHandle;

static APP: OnceLock<AppHandle> = OnceLock::new();

/// Called once, before the app's `AppContext` is managed.
pub fn install(app: &AppHandle) {
    let _ = APP.set(app.clone());
}

pub trait LegacyApp {
    /// The running app's handle. Panics in a test, which has none: convert
    /// what the test reaches instead.
    fn legacy_app(&self) -> &'static AppHandle;
}

impl LegacyApp for AppContext {
    fn legacy_app(&self) -> &'static AppHandle {
        APP.get()
            .expect("legacy_app: no Tauri app is running (in a test, convert the code it calls)")
    }
}
