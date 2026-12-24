//! The shapes AI Leash's backend sends its frontends, typed once. The
//! frontend's types are generated from them into
//! `packages/core/src/types/generated/threadEvents.ts` (in `@ai-leash/core`),
//! which the `generated_types_are_current` test keeps in step (run it with
//! `UPDATE_TS_TYPES=1` to rewrite the file after changing a shape here).
//!
//! `remote` is what the desktop and a paired phone say to each other. Its
//! frontend types are written by hand, in
//! `packages/core/src/remote/messages.ts`.
//!
//! Data only, with no tokio and no database, so any client can link it. What
//! fills the shapes in is `ai-leash-core`.

#[cfg(test)]
mod generated;
pub mod prompts;
pub mod remote;
pub mod thread_events;
pub mod usage;
