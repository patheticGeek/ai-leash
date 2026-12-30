//! AI Leash's backend: agent threads and their tools, the board, terminals,
//! git, and the database behind them. It doesn't know what it runs in. The
//! host (the desktop app) builds an `AppContext` with where events and
//! notifications go, and calls the functions here with it.

pub mod acp;
pub mod actions;
pub mod app_context;
pub mod attachments;
pub mod backend;
#[cfg(test)]
mod bench;
pub mod bg_terminals;
pub mod board;
pub mod browser;
pub mod browser_sites;
pub mod character;
pub mod checkouts;
pub mod commands;
pub mod context;
pub mod crashlog;
pub mod db;
mod drafts;
pub mod env;
mod file_context;
pub mod files;
pub mod fonts;
pub mod fs_ops;
pub mod git;
mod git_diff;
mod git_heads;
mod git_status;
pub mod host;
pub mod mcp_bridge;
pub mod mentions;
pub mod notifications;
pub mod paths;
mod plain_text;
mod platform;
pub mod preferences;
pub mod project_icon;
pub mod project_pages;
pub mod projects;
pub mod prompts;
pub mod provider;
pub mod pty;
pub mod remote;
mod review;
pub mod run;
pub mod state;
mod tab_mentions;
mod terminal_screen;
pub mod terminals;
#[cfg(test)]
mod test_support;
pub mod thread;
mod thread_context;
pub mod tools;
mod uploads;
mod watch;
