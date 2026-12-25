//! The shapes AI Leash's backend sends its frontends, typed once. The
//! frontend's types are generated from them into
//! `packages/core/src/types/generated/threadEvents.ts` (in `@ai-leash/core`),
//! which the `generated_types_are_current` test keeps in step (run it with
//! `UPDATE_TS_TYPES=1` to rewrite the file after changing a shape here).
//!
//! `remote` is what the desktop and a paired phone say to each other, and
//! `rpc` what the phone can ask for in it, with a thread's `transcript`, what it
//! takes to `compose` a message and to start a `new_thread`, its
//! `thread_actions` and its `usage_limits`, a project's `board`, and a
//! checkout's changes to `review`, its `files`, and its branches and
//! worktrees (`git`). Their frontend types are written by hand, in `packages/core/src/remote/`
//! (`messages.ts`, `rpc.ts`, `transcript.ts`, `compose.ts`, `newThread.ts`,
//! `threadActions.ts`, `usageLimits.ts`, `board.ts`, `review.ts`,
//! `files.ts`, `git.ts`).
//!
//! Data only, with no tokio and no database, so any client can link it. What
//! fills the shapes in is `ai-leash-core`.

pub mod board;
pub mod compose;
pub mod drafts;
pub mod files;
#[cfg(test)]
mod generated;
pub mod git;
pub mod new_thread;
pub mod preferences;
pub mod prompts;
pub mod remote;
pub mod review;
pub mod rpc;
pub mod thread_actions;
pub mod thread_events;
pub mod transcript;
pub mod usage;
pub mod usage_limits;
