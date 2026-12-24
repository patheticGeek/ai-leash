//! Branches, worktrees, status and diffs.

use ai_leash_core::{
    app_context::AppContext,
    git::{self, GitBranch, WorktreeInfo},
    git_diff::{self, DiffSource, GitDiff},
    git_status::{self, GitStatus},
};
use tauri::State;

#[tauri::command]
pub async fn list_git_branches(root_path: String) -> Result<Vec<GitBranch>, String> {
    git::list_git_branches(root_path).await
}

#[tauri::command]
pub async fn list_git_worktrees(root_path: String) -> Result<Vec<WorktreeInfo>, String> {
    git::list_git_worktrees(root_path).await
}

#[tauri::command]
pub async fn get_current_git_branch(root_path: String) -> Result<Option<String>, String> {
    git::get_current_git_branch(root_path).await
}

#[tauri::command]
pub async fn create_git_worktree(
    root_path: String,
    branch: String,
    base_branch: Option<String>,
) -> Result<String, String> {
    git::create_git_worktree(root_path, branch, base_branch).await
}

#[tauri::command]
pub async fn checkout_git_branch(
    worktree_path: String,
    branch: String,
    base_branch: Option<String>,
) -> Result<(), String> {
    git::checkout_git_branch(worktree_path, branch, base_branch).await
}

#[tauri::command]
pub async fn delete_git_worktree(
    ctx: State<'_, AppContext>,
    root_path: String,
    worktree_path: String,
    force: bool,
) -> Result<(), String> {
    git::delete_git_worktree(&ctx, root_path, worktree_path, force).await
}

#[tauri::command]
pub async fn delete_git_branch(
    root_path: String,
    branch: String,
    force: bool,
) -> Result<(), String> {
    git::delete_git_branch(root_path, branch, force).await
}

#[tauri::command]
pub async fn watch_git_branch(ctx: State<'_, AppContext>, root_path: String) -> Result<(), String> {
    git::watch_git_branch(&ctx, root_path).await
}

#[tauri::command]
pub async fn git_diff(
    checkout_path: String,
    source: DiffSource,
) -> Result<Option<GitDiff>, String> {
    git_diff::git_diff(checkout_path, source).await
}

#[tauri::command]
pub async fn git_status(checkout_path: String) -> Result<Option<GitStatus>, String> {
    git_status::git_status(checkout_path).await
}
