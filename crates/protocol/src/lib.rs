//! What AI Leash's backend and its frontends say to each other, typed once.
//!
//! `registry` is the host API: every method and topic the desktop window and
//! phones call and follow, declared once with the macros in `host`.
//! What goes over the wire is `envelope`. The frontend's types are generated
//! from it into `packages/core/src/types/generated/` (in `@ai-leash/core`),
//! which the `generated_types_are_current` test keeps in step (run it with
//! `UPDATE_TS_TYPES=1` to rewrite the files after changing a shape here).
//!
//! `remote` is what the desktop and a paired phone say to each other besides:
//! who they are, and what the phone's notifications are made of. Its frontend
//! types are written by hand, in `packages/core/src/remote/messages.ts`.
//!
//! Data only, with no tokio and no database, so any client can link it. What
//! fills the shapes in is `ai-leash-core`.

pub mod actions;
pub mod agent_settings;
pub mod agents;
pub mod board;
mod bytes;
pub mod checkouts;
pub mod composer;
pub mod connectivity;
pub mod drafts;
pub mod envelope;
pub mod files;
pub mod git;
#[macro_use]
pub mod host;
#[macro_use]
pub mod registry;
#[cfg(test)]
mod fixtures;
#[cfg(test)]
mod generated;
mod patch;
pub mod preferences;
pub mod projects;
pub mod prompts;
pub mod remote;
pub mod review;
pub mod terminals;
pub mod threads;
pub mod transcript;
#[cfg(test)]
mod ts_check;
pub mod uploads;
pub mod usage;
pub mod window;
