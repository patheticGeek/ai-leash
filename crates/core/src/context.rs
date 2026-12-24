use crate::actions::{self, ActionDef};
use crate::paths::AppPaths;
use crate::thread_context::ThreadContext;
use crate::tools::guidance;
use std::collections::HashSet;
use std::path::{Path, PathBuf};

#[derive(Clone)]
pub struct SkillInfo {
    pub name: String,
    pub description: String,
    pub path: PathBuf,
}

/// Global (not per-project) directory for `sub` — `memory` or `skills` —
/// suffixed for dev builds via `AppPaths::versioned_dir` so a `cargo tauri dev`
/// build never reads or writes an installed release build's global memory/
/// skills, and vice versa.
fn global_dir(paths: &AppPaths, sub: &str) -> PathBuf {
    paths.versioned_dir(sub)
}

/// A global AGENTS.md ships default instructions/persona that apply across
/// every project, independent of any per-project AGENTS.md. Deliberately
/// not dev/release-split like `global_dir` — it's a single hand-authored
/// file, not mutable state a dev build could corrupt.
fn global_agents_md(paths: &AppPaths) -> Option<String> {
    std::fs::read_to_string(paths.config_dir().join("AGENTS.md")).ok()
}

/// The project or global `MEMORY.md` path.
///
/// Project memory lives in the app's config dir, not in the project
/// (`AppPaths::project_dir`), so it's never committed, and it's keyed on
/// `project_home`, so a repo's worktrees (board task threads) share the main
/// checkout's memory instead of each starting empty. Memory written by
/// older builds at `<project>/.ai-leash/memory/MEMORY.md` is moved over the
/// first time the new path is asked for.
pub fn memory_path(paths: &AppPaths, root: &Path, global: bool) -> Option<PathBuf> {
    if global {
        return Some(global_dir(paths, "memory").join("MEMORY.md"));
    }
    let home = project_home(root);
    let path = paths.project_dir(&home).join("memory").join("MEMORY.md");
    migrate_legacy_memory(
        &[legacy_memory_path(root), legacy_memory_path(&home)],
        &path,
    );
    Some(path)
}

/// The path that identifies `root`'s project: the main checkout of its git
/// repo (shared by every worktree and subfolder), else `root` itself.
/// Cached per `root`: it's resolved on every turn, and a repo's main
/// checkout doesn't move. Folders outside git aren't cached, so a later
/// `git init` is picked up.
fn project_home(root: &Path) -> PathBuf {
    static CACHE: std::sync::OnceLock<
        std::sync::Mutex<std::collections::HashMap<PathBuf, PathBuf>>,
    > = std::sync::OnceLock::new();
    let cache = CACHE.get_or_init(Default::default);
    if let Some(home) = cache.lock().unwrap().get(root) {
        return home.clone();
    }
    match crate::git::main_checkout(root) {
        Some(home) => {
            cache
                .lock()
                .unwrap()
                .insert(root.to_path_buf(), home.clone());
            home
        }
        None => root.canonicalize().unwrap_or_else(|_| root.to_path_buf()),
    }
}

fn legacy_memory_path(root: &Path) -> PathBuf {
    root.join(".ai-leash").join("memory").join("MEMORY.md")
}

/// Moves the first existing file in `legacy` to `target`, unless `target`
/// already exists (then nothing is touched: the new location wins and the
/// old file stays where it was). Falls back to copy-then-delete when a
/// rename can't cross filesystems, and removes the emptied legacy `memory`
/// folder (never `.ai-leash` itself, which holds the tracked `actions.json`).
fn migrate_legacy_memory(legacy: &[PathBuf], target: &Path) {
    if target.exists() {
        return;
    }
    let Some(old) = legacy.iter().find(|p| p.is_file()) else {
        return;
    };
    if let Some(parent) = target.parent() {
        if std::fs::create_dir_all(parent).is_err() {
            return;
        }
    }
    let moved = std::fs::rename(old, target).is_ok()
        || (std::fs::copy(old, target).is_ok() && std::fs::remove_file(old).is_ok());
    if moved {
        if let Some(dir) = old.parent() {
            let _ = std::fs::remove_dir(dir);
        }
    }
}

/// Global memory, and project memory only for a thread with a project (a
/// projectless thread runs in the home directory, which isn't a project).
fn read_memory(
    paths: &AppPaths,
    root: &Path,
    has_project: bool,
) -> (Option<String>, Option<String>) {
    let read =
        |global| memory_path(paths, root, global).and_then(|p| std::fs::read_to_string(p).ok());
    (read(true), has_project.then(|| read(false)).flatten())
}

/// Strips a markdown code fence wrapping the whole file, if present. Skill
/// files are often authored by copying an example that was itself shown
/// inside a fenced code block, fence markers included by mistake.
fn strip_wrapping_code_fence(content: &str) -> String {
    let trimmed = content.trim();
    if !trimmed.starts_with("```") {
        return content.to_string();
    }
    let mut lines: Vec<&str> = trimmed.lines().collect();
    lines.remove(0);
    if lines.last().is_some_and(|l| l.trim() == "```") {
        lines.pop();
    }
    lines.join("\n")
}

/// Skill files are markdown with a `---`-delimited frontmatter containing
/// `name:` and `description:` lines, matching Claude Code's own skill format.
fn parse_frontmatter(content: &str) -> (Option<(String, String)>, &str) {
    let Some(rest) = content.strip_prefix("---\n") else {
        return (None, content);
    };
    let Some(end) = rest.find("\n---") else {
        return (None, content);
    };
    let frontmatter = &rest[..end];
    let body = rest[end + 4..].trim_start_matches('\n');

    let mut name = None;
    let mut description = None;
    for line in frontmatter.lines() {
        if let Some(v) = line.strip_prefix("name:") {
            name = Some(v.trim().to_string());
        }
        if let Some(v) = line.strip_prefix("description:") {
            description = Some(v.trim().to_string());
        }
    }
    match (name, description) {
        (Some(n), Some(d)) => (Some((n, d)), body),
        _ => (None, body),
    }
}

/// Every directory from `dir` up to (but excluding) `root`, closest-first.
/// Empty if `dir` isn't under `root` (shouldn't happen — callers only ever
/// pass paths that came out of `resolve_within_root`) or `dir == root`.
fn ancestors_within_root(root: &Path, dir: &Path) -> Vec<PathBuf> {
    if !dir.starts_with(root) {
        return vec![];
    }
    let mut result = vec![];
    let mut current = dir.to_path_buf();
    while current != root {
        result.push(current.clone());
        match current.parent() {
            Some(p) => current = p.to_path_buf(),
            None => break,
        }
    }
    result
}

/// AGENTS.md files from the root plus every directory the agent has touched
/// this thread (and their ancestors up to the root), shallowest first so a
/// subfolder's instructions read as an addition to the root's, not a
/// replacement. Labeled with their path relative to root for the model to
/// tell which scope each one came from.
fn collect_agents_md(root: &Path, touched_dirs: &[PathBuf]) -> Vec<(String, String)> {
    let mut dirs: Vec<PathBuf> = vec![root.to_path_buf()];
    for touched in touched_dirs {
        dirs.extend(ancestors_within_root(root, touched));
    }
    dirs.sort();
    dirs.dedup();
    dirs.sort_by_key(|d| d.components().count());

    let mut out = vec![];
    for dir in dirs {
        let path = dir.join("AGENTS.md");
        let Ok(content) = std::fs::read_to_string(&path) else {
            continue;
        };
        let label = if dir == root {
            "AGENTS.md".to_string()
        } else {
            path.strip_prefix(root)
                .unwrap_or(&path)
                .display()
                .to_string()
        };
        out.push((label, content));
    }
    out
}

/// Skills from the root and global directories, plus any `.skills/` folder in
/// a directory the agent has touched this thread (and its ancestors up to
/// root). Scanned deepest-touched-directory first, so a more specific scoped
/// skill wins over a same-named root/global one (first match wins on name).
///
/// `root` is `None` in a projectless thread (`ThreadContext::has_project`), which
/// gets only the global skills.
pub fn list_skills(
    paths: &AppPaths,
    root: Option<&Path>,
    touched_dirs: &[PathBuf],
) -> Vec<SkillInfo> {
    let mut dirs_to_scan: Vec<PathBuf> = vec![];
    if let Some(root) = root {
        let mut scoped: Vec<PathBuf> = vec![];
        for touched in touched_dirs {
            scoped.extend(ancestors_within_root(root, touched));
        }
        scoped.sort();
        scoped.dedup();
        scoped.sort_by_key(|d| std::cmp::Reverse(d.components().count()));
        dirs_to_scan.extend(scoped.into_iter().map(|d| d.join(".skills")));
        dirs_to_scan.push(root.join(".skills"));
    }
    dirs_to_scan.push(global_dir(paths, "skills"));

    let mut seen_names = HashSet::new();
    let mut skills = vec![];
    for dir in dirs_to_scan {
        let Ok(entries) = std::fs::read_dir(&dir) else {
            continue;
        };
        for entry in entries.flatten() {
            let path = entry.path();
            if path.extension().and_then(|e| e.to_str()) != Some("md") {
                continue;
            }
            let Ok(content) = std::fs::read_to_string(&path) else {
                continue;
            };
            let content = strip_wrapping_code_fence(&content);
            if let (Some((name, description)), _) = parse_frontmatter(&content) {
                if seen_names.insert(name.clone()) {
                    skills.push(SkillInfo {
                        name,
                        description,
                        path,
                    });
                }
            }
        }
    }
    skills
}

pub fn load_skill_body(
    paths: &AppPaths,
    root: Option<&Path>,
    touched_dirs: &[PathBuf],
    name: &str,
) -> Option<String> {
    let skill = list_skills(paths, root, touched_dirs)
        .into_iter()
        .find(|s| s.name == name)?;
    let content = std::fs::read_to_string(&skill.path).ok()?;
    let content = strip_wrapping_code_fence(&content);
    let (_, body) = parse_frontmatter(&content);
    Some(body.to_string())
}

/// The project's defined Actions, by name, so the agent knows what already
/// exists before it considers running the same command itself. Shared by the
/// native system prompt (refreshed every turn) and the MCP bridge's
/// instructions (a snapshot from connect time — the model is told to call
/// `list_actions` for the current set).
pub fn actions_section(actions: &[ActionDef]) -> Option<String> {
    if actions.is_empty() {
        return None;
    }
    let mut out = String::from(
        "# Actions\n\nThis project's defined Actions — saved commands the user can see and run in the Actions tab. Start one with `run_action` rather than running the same command yourself.\n\n",
    );
    for a in actions {
        let first_line = a.command.lines().next().unwrap_or_default();
        let command: String = first_line.chars().take(120).collect();
        let ellipsis = if command.len() < a.command.len() {
            "…"
        } else {
            ""
        };
        out.push_str(&format!("- **{}**: `{command}{ellipsis}`\n", a.name));
    }
    Some(out)
}

/// The "Available skills" list, shared by the native system prompt and the
/// MCP bridge's instructions.
pub fn skills_section(skills: &[SkillInfo]) -> Option<String> {
    if skills.is_empty() {
        return None;
    }
    let mut list = String::from(
        "# Available skills\n\nCall `load_skill` with a skill's exact name to load its full instructions when it's relevant to the current task.\n\n",
    );
    for s in skills {
        list.push_str(&format!("- **{}**: {}\n", s.name, s.description));
    }
    Some(list)
}

/// What a fresh thread's system prompt is built from, before the agent has
/// touched any directory — shown as the new-thread screen's "starts with"
/// row. Mirrors `build_system_prompt`'s sources (minus the built-in
/// guidance): AGENTS.md labels (global first, then the root's), which memory
/// files exist, and how many skills and Actions there are.
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StartingContext {
    pub agents_md: Vec<String>,
    pub global_memory: bool,
    pub project_memory: bool,
    pub skills: usize,
    pub actions: usize,
}

/// `root` is `None` for a projectless new thread: only the global sources.
pub fn starting_context(paths: &AppPaths, root: Option<&Path>) -> StartingContext {
    let mut agents_md = vec![];
    if global_agents_md(paths).is_some() {
        agents_md.push("Global AGENTS.md".to_string());
    }
    let global_memory =
        memory_path(paths, Path::new(""), true).is_some_and(|p| std::fs::read_to_string(p).is_ok());
    let Some(root) = root else {
        return StartingContext {
            agents_md,
            global_memory,
            project_memory: false,
            skills: list_skills(paths, None, &[]).len(),
            actions: 0,
        };
    };
    agents_md.extend(collect_agents_md(root, &[]).into_iter().map(|(l, _)| l));
    let (_, project_mem) = read_memory(paths, root, true);
    StartingContext {
        agents_md,
        global_memory,
        project_memory: project_mem.is_some(),
        skills: list_skills(paths, Some(root), &[]).len(),
        actions: actions::load_actions(root).len(),
    }
}

pub fn build_system_prompt(
    paths: &AppPaths,
    root: &Path,
    touched_dirs: &[PathBuf],
    thread: &ThreadContext,
    character: Option<crate::character::Character>,
) -> Option<String> {
    // First, so the user's own AGENTS.md/memory read as additions to (and
    // can override) these built-in defaults rather than the other way round.
    // Rebuilt every turn, so its "This thread" section survives compaction.
    let mut sections = vec![guidance::guidance(thread)];
    sections.extend(character.map(|c| c.guidance()));

    if let Some(global_agents) = global_agents_md(paths) {
        sections.push(format!(
            "# Global instructions (AGENTS.md)\n\n{global_agents}"
        ));
    }

    // A projectless thread runs in the home directory, which isn't a project:
    // no project AGENTS.md, memory, Actions or skills from it.
    let project = thread.has_project().then_some(root);
    if let Some(root) = project {
        for (label, content) in collect_agents_md(root, touched_dirs) {
            sections.push(format!("# Project instructions ({label})\n\n{content}"));
        }
    }

    let (global_mem, project_mem) = read_memory(paths, root, project.is_some());
    if let Some(m) = global_mem {
        sections.push(format!("# Global memory\n\n{m}"));
    }
    if let Some(m) = project_mem {
        sections.push(format!("# Project memory\n\n{m}"));
    }

    if let Some(root) = project {
        sections.extend(actions_section(&actions::load_actions(root)));
    }
    sections.extend(skills_section(&list_skills(paths, project, touched_dirs)));

    Some(sections.join("\n\n---\n\n"))
}

/// The system prompt for an ACP agent that advertises the standard
/// `session.systemPrompt` setup field (sent in `append` mode on
/// `session/new` and `session/resume`): the harness guidance, which replaces
/// the first-prompt "This thread" block (`guidance::first_prompt_block`) for
/// those agents, plus — only with `with_instructions`, when the agent can
/// be told to skip its own copy — the global and project AGENTS.md. Memory,
/// Actions and skills stay behind the MCP bridge's tools, as before.
pub fn acp_system_prompt(
    paths: &AppPaths,
    root: &Path,
    thread: &ThreadContext,
    character: Option<crate::character::Character>,
    with_instructions: bool,
) -> String {
    let mut sections = vec![guidance::guidance(thread)];
    sections.extend(character.map(|c| c.guidance()));
    if with_instructions {
        if let Some(global_agents) = global_agents_md(paths) {
            sections.push(format!(
                "# Global instructions (AGENTS.md)\n\n{global_agents}"
            ));
        }
        if thread.has_project() {
            for (label, content) in collect_agents_md(root, &[]) {
                sections.push(format!("# Project instructions ({label})\n\n{content}"));
            }
        }
    }
    sections.join("\n\n---\n\n")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn character_guidance_is_only_added_when_selected() {
        let chat = crate::thread_context::ThreadContext {
            kind: crate::thread_context::ThreadKind::Plain,
            backend: crate::thread_context::BackendKind::Native,
            project_name: "test".into(),
            project_root: ".".into(),
            in_worktree: false,
        };
        let paths = AppPaths::at(&temp_dir());
        let default = build_system_prompt(&paths, Path::new("."), &[], &chat, None).unwrap();
        let themed = build_system_prompt(
            &paths,
            Path::new("."),
            &[],
            &chat,
            Some(crate::character::Character::Keroppi),
        )
        .unwrap();
        assert!(!default.contains("# Character theme"));
        assert!(themed.contains("AI Leash is themed as Keroppi"));
        assert!(themed.contains(&guidance::guidance(&chat)));
    }

    fn action(name: &str, command: &str) -> ActionDef {
        ActionDef {
            id: name.into(),
            name: name.into(),
            command: command.into(),
        }
    }

    fn temp_dir() -> PathBuf {
        let dir = crate::test_support::scratch_dir()
            .join(format!("ai-leash-mem-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn acp_system_prompt_carries_instructions_only_when_asked() {
        let project = temp_dir();
        std::fs::write(project.join("AGENTS.md"), "use tabs").unwrap();
        let thread = ThreadContext {
            kind: crate::thread_context::ThreadKind::Plain,
            backend: crate::thread_context::BackendKind::Acp,
            project_name: "p".into(),
            project_root: project.display().to_string(),
            in_worktree: false,
        };
        let paths = AppPaths::at(&temp_dir());
        let with = acp_system_prompt(&paths, &project, &thread, None, true);
        assert!(with.starts_with("# AI Leash"));
        assert!(with.contains("# This thread"));
        assert!(with.contains("# Project instructions (AGENTS.md)\n\nuse tabs"));
        let without = acp_system_prompt(&paths, &project, &thread, None, false);
        assert!(without.contains("# This thread"));
        assert!(!without.contains("use tabs"));
    }

    #[test]
    fn legacy_memory_moves_to_the_new_location() {
        let project = temp_dir();
        let legacy = legacy_memory_path(&project);
        std::fs::create_dir_all(legacy.parent().unwrap()).unwrap();
        std::fs::write(&legacy, "remember this").unwrap();
        std::fs::write(project.join(".ai-leash/actions.json"), "[]").unwrap();
        let target = temp_dir().join("memory/MEMORY.md");

        migrate_legacy_memory(std::slice::from_ref(&legacy), &target);

        assert_eq!(std::fs::read_to_string(&target).unwrap(), "remember this");
        assert!(!legacy.exists());
        assert!(!project.join(".ai-leash/memory").exists());
        assert!(project.join(".ai-leash/actions.json").exists());
    }

    #[test]
    fn legacy_memory_never_overwrites_the_new_location() {
        let project = temp_dir();
        let legacy = legacy_memory_path(&project);
        std::fs::create_dir_all(legacy.parent().unwrap()).unwrap();
        std::fs::write(&legacy, "old").unwrap();
        let target = temp_dir().join("MEMORY.md");
        std::fs::write(&target, "new").unwrap();

        migrate_legacy_memory(std::slice::from_ref(&legacy), &target);

        assert_eq!(std::fs::read_to_string(&target).unwrap(), "new");
        assert_eq!(std::fs::read_to_string(&legacy).unwrap(), "old");
    }

    #[test]
    fn legacy_memory_is_taken_from_the_first_folder_that_has_one() {
        let (worktree, main) = (temp_dir(), temp_dir());
        let main_legacy = legacy_memory_path(&main);
        std::fs::create_dir_all(main_legacy.parent().unwrap()).unwrap();
        std::fs::write(&main_legacy, "main checkout's").unwrap();
        let target = temp_dir().join("MEMORY.md");

        migrate_legacy_memory(&[legacy_memory_path(&worktree), main_legacy], &target);

        assert_eq!(std::fs::read_to_string(&target).unwrap(), "main checkout's");
    }

    #[test]
    fn actions_section_is_omitted_when_there_are_none() {
        assert!(actions_section(&[]).is_none());
    }

    #[test]
    fn actions_section_lists_names_and_first_line_of_command() {
        let section =
            actions_section(&[action("dev", "npm run dev"), action("multi", "a\nb")]).unwrap();
        assert!(section.contains("- **dev**: `npm run dev`"));
        assert!(section.contains("- **multi**: `a…`"));
    }

    #[test]
    fn skills_section_lists_each_skill() {
        assert!(skills_section(&[]).is_none());
        let section = skills_section(&[SkillInfo {
            name: "deploy".into(),
            description: "Ship it".into(),
            path: PathBuf::new(),
        }])
        .unwrap();
        assert!(section.contains("- **deploy**: Ship it"));
    }
}
