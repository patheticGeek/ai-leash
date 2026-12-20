use crate::actions::{self, ActionDef};
use crate::chat_context::ChatContext;
use crate::tools::guidance;
use std::collections::HashSet;
use std::path::{Path, PathBuf};

#[derive(Clone)]
pub struct SkillInfo {
    pub name: String,
    pub description: String,
    pub path: PathBuf,
}

/// Global (not per-project) directory for `sub` (`memory`), suffixed for
/// dev builds via `paths::versioned_dir` so a `cargo tauri dev` build never
/// reads or writes an installed release build's global memory, and vice
/// versa. Skills aren't here: they live in `~/.agents/skills`
/// (`user_skills_dir`), shared with other agents.
fn global_dir(sub: &str) -> PathBuf {
    crate::paths::versioned_dir(sub)
}

/// The user's own skills, `~/.agents/skills` (agentskills.io's user-level
/// location, shared with other agents).
fn user_skills_dir() -> Option<PathBuf> {
    crate::paths::user_agents_dir().map(|d| d.join("skills"))
}

/// A folder's skills folder, `<dir>/.agents/skills`.
fn skills_dir(dir: &Path) -> PathBuf {
    dir.join(crate::paths::AGENTS_DIR).join("skills")
}

/// A global AGENTS.md ships default instructions/persona that apply across
/// every project, independent of any per-project AGENTS.md. Deliberately
/// not dev/release-split like `global_dir` — it's a single hand-authored
/// file, not mutable state a dev build could corrupt.
fn global_agents_md() -> Option<String> {
    std::fs::read_to_string(crate::paths::config_dir().join("AGENTS.md")).ok()
}

/// The project or global `MEMORY.md` path.
///
/// Project memory lives in the app's config dir, not in the project
/// (`paths::project_dir`), so it's never committed, and it's keyed on
/// `project_home`, so a repo's worktrees (board task chats) share the main
/// checkout's memory instead of each starting empty. Memory written by
/// older builds at `<project>/.ai-leash/memory/MEMORY.md` is moved over the
/// first time the new path is asked for.
pub fn memory_path(root: &Path, global: bool) -> Option<PathBuf> {
    if global {
        return Some(global_dir("memory").join("MEMORY.md"));
    }
    let home = project_home(root);
    let path = crate::paths::project_dir(&home)
        .join("memory")
        .join("MEMORY.md");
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

/// Global memory, and project memory only for a chat with a project (a
/// projectless chat runs in the home directory, which isn't a project).
fn read_memory(root: &Path, has_project: bool) -> (Option<String>, Option<String>) {
    let read = |global| memory_path(root, global).and_then(|p| std::fs::read_to_string(p).ok());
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

/// A skill's frontmatter (agentskills.io): `name` and `description`; the
/// spec's other fields (`license`, `allowed-tools`, `metadata`, …) aren't
/// used here.
#[derive(serde::Deserialize)]
struct SkillFrontmatter {
    name: Option<String>,
    description: Option<String>,
}

/// A skill's name and description, from its `SKILL.md`. Lenient, as the
/// agentskills.io client guide asks: a missing name falls back to the
/// skill's folder name; a skill without a description is skipped, since the
/// agent couldn't tell when to load it.
fn read_skill(dir: &Path) -> Option<SkillInfo> {
    let path = dir.join("SKILL.md");
    let content = std::fs::read_to_string(&path).ok()?;
    let content = strip_wrapping_code_fence(&content);
    let (fm, _) = crate::frontmatter::parse::<SkillFrontmatter>(&content)?;
    let description = fm.description.map(|d| d.trim().to_string())?;
    if description.is_empty() {
        return None;
    }
    let name = fm
        .name
        .map(|n| n.trim().to_string())
        .filter(|n| !n.is_empty())
        .or_else(|| dir.file_name().map(|n| n.to_string_lossy().into_owned()))?;
    Some(SkillInfo {
        name,
        description,
        path,
    })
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
/// this session (and their ancestors up to the root), shallowest first so a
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

/// Skills (agentskills.io: `<name>/SKILL.md` folders) from the project's
/// `.agents/skills/`, the user's `~/.agents/skills/`, and the
/// `.agents/skills/` folder of any directory the agent has touched this
/// session (and its ancestors up to root). Scanned deepest-touched-directory
/// first, then the project, then the user's, so a more specific skill wins
/// over a same-named one further out (first match wins on name).
///
/// `root` is `None` in a projectless chat (`ChatContext::has_project`), which
/// gets only the user's skills.
pub fn list_skills(root: Option<&Path>, touched_dirs: &[PathBuf]) -> Vec<SkillInfo> {
    let mut dirs_to_scan: Vec<PathBuf> = vec![];
    if let Some(root) = root {
        let mut scoped: Vec<PathBuf> = vec![];
        for touched in touched_dirs {
            scoped.extend(ancestors_within_root(root, touched));
        }
        scoped.sort();
        scoped.dedup();
        scoped.sort_by_key(|d| std::cmp::Reverse(d.components().count()));
        dirs_to_scan.extend(scoped.iter().map(|d| skills_dir(d)));
        dirs_to_scan.push(skills_dir(root));
    }
    dirs_to_scan.extend(user_skills_dir());
    scan_skills(&dirs_to_scan)
}

fn scan_skills(dirs: &[PathBuf]) -> Vec<SkillInfo> {
    let mut seen_names = HashSet::new();
    let mut skills = vec![];
    for dir in dirs {
        let Ok(entries) = std::fs::read_dir(dir) else {
            continue;
        };
        let mut folders: Vec<PathBuf> = entries
            .flatten()
            .map(|e| e.path())
            .filter(|p| p.is_dir())
            .collect();
        folders.sort();
        for folder in folders {
            if let Some(skill) = read_skill(&folder) {
                if seen_names.insert(skill.name.clone()) {
                    skills.push(skill);
                }
            }
        }
    }
    skills
}

/// A skill's instructions (its `SKILL.md` body), headed by the folder it
/// lives in: a skill's other files (`scripts/`, `references/`, …) are
/// relative to it.
pub fn load_skill_body(
    root: Option<&Path>,
    touched_dirs: &[PathBuf],
    name: &str,
) -> Option<String> {
    let skill = list_skills(root, touched_dirs)
        .into_iter()
        .find(|s| s.name == name)?;
    skill_body(&skill)
}

fn skill_body(skill: &SkillInfo) -> Option<String> {
    let content = std::fs::read_to_string(&skill.path).ok()?;
    let content = strip_wrapping_code_fence(&content);
    let (_, body) = crate::frontmatter::split(&content)?;
    let folder = skill.path.parent().unwrap_or(&skill.path);
    Some(format!(
        "Skill folder: `{}` (the skill's other files are relative to it)\n\n{body}",
        folder.display()
    ))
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
        "# Actions\n\nThis project's defined Actions — background commands the user can see in the Actions tab. Start one with `run_action` rather than running the same command yourself.\n\n",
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

/// What a fresh session's system prompt is built from, before the agent has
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
pub fn starting_context(root: Option<&Path>) -> StartingContext {
    let mut agents_md = vec![];
    if global_agents_md().is_some() {
        agents_md.push("Global AGENTS.md".to_string());
    }
    let global_memory =
        memory_path(Path::new(""), true).is_some_and(|p| std::fs::read_to_string(p).is_ok());
    let Some(root) = root else {
        return StartingContext {
            agents_md,
            global_memory,
            project_memory: false,
            skills: list_skills(None, &[]).len(),
            actions: 0,
        };
    };
    agents_md.extend(collect_agents_md(root, &[]).into_iter().map(|(l, _)| l));
    let (_, project_mem) = read_memory(root, true);
    StartingContext {
        agents_md,
        global_memory,
        project_memory: project_mem.is_some(),
        skills: list_skills(Some(root), &[]).len(),
        actions: actions::load_actions(root).len(),
    }
}

pub fn build_system_prompt(
    root: &Path,
    touched_dirs: &[PathBuf],
    chat: &ChatContext,
) -> Option<String> {
    // First, so the user's own AGENTS.md/memory read as additions to (and
    // can override) these built-in defaults rather than the other way round.
    // Rebuilt every turn, so its "This chat" section survives compaction.
    let mut sections = vec![guidance::guidance(chat)];

    if let Some(global_agents) = global_agents_md() {
        sections.push(format!(
            "# Global instructions (AGENTS.md)\n\n{global_agents}"
        ));
    }

    // A projectless chat runs in the home directory, which isn't a project:
    // no project AGENTS.md, memory, Actions or skills from it.
    let project = chat.has_project().then_some(root);
    if let Some(root) = project {
        for (label, content) in collect_agents_md(root, touched_dirs) {
            sections.push(format!("# Project instructions ({label})\n\n{content}"));
        }
    }

    let (global_mem, project_mem) = read_memory(root, project.is_some());
    if let Some(m) = global_mem {
        sections.push(format!("# Global memory\n\n{m}"));
    }
    if let Some(m) = project_mem {
        sections.push(format!("# Project memory\n\n{m}"));
    }

    if let Some(root) = project {
        sections.extend(actions_section(&actions::load_actions(root)));
    }
    sections.extend(skills_section(&list_skills(project, touched_dirs)));

    Some(sections.join("\n\n---\n\n"))
}

/// The system prompt for an ACP agent that advertises the standard
/// `session.systemPrompt` setup field (sent in `append` mode on
/// `session/new` and `session/resume`): the harness guidance, which replaces
/// the first-prompt "This chat" block (`guidance::first_prompt_block`) for
/// those agents, plus — only with `with_instructions`, when the agent can
/// be told to skip its own copy — the global and project AGENTS.md. Memory,
/// Actions and skills stay behind the MCP bridge's tools, as before.
pub fn acp_system_prompt(root: &Path, chat: &ChatContext, with_instructions: bool) -> String {
    let mut sections = vec![guidance::guidance(chat)];
    if with_instructions {
        if let Some(global_agents) = global_agents_md() {
            sections.push(format!(
                "# Global instructions (AGENTS.md)\n\n{global_agents}"
            ));
        }
        if chat.has_project() {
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

    fn action(name: &str, command: &str) -> ActionDef {
        ActionDef {
            id: name.into(),
            name: name.into(),
            command: command.into(),
        }
    }

    fn temp_dir() -> PathBuf {
        let dir = std::env::temp_dir().join(format!("ai-leash-mem-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn acp_system_prompt_carries_instructions_only_when_asked() {
        let project = temp_dir();
        std::fs::write(project.join("AGENTS.md"), "use tabs").unwrap();
        let chat = ChatContext {
            kind: crate::chat_context::ChatKind::Plain,
            backend: crate::chat_context::AgentBackend::Acp,
            project_name: "p".into(),
            project_root: project.display().to_string(),
            in_worktree: false,
        };
        let with = acp_system_prompt(&project, &chat, true);
        assert!(with.starts_with("# AI Leash"));
        assert!(with.contains("# This chat"));
        assert!(with.contains("# Project instructions (AGENTS.md)\n\nuse tabs"));
        let without = acp_system_prompt(&project, &chat, false);
        assert!(without.contains("# This chat"));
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

    fn write_skill(dir: &Path, folder: &str, frontmatter: &str, body: &str) {
        let skill = skills_dir(dir).join(folder);
        std::fs::create_dir_all(&skill).unwrap();
        std::fs::write(
            skill.join("SKILL.md"),
            format!("---\n{frontmatter}\n---\n{body}"),
        )
        .unwrap();
    }

    #[test]
    fn skills_come_from_agents_skills_folders_deepest_first() {
        let root = temp_dir();
        let sub = root.join("web");
        write_skill(
            &root,
            "deploy",
            "name: deploy\ndescription: Root deploy",
            "root",
        );
        write_skill(
            &sub,
            "deploy",
            "name: deploy\ndescription: Web deploy",
            "web",
        );
        write_skill(
            &root,
            "lint",
            "description: >\n  Lint\n  things",
            "lint body",
        );
        // Skipped: no description; a flat file; the old `.skills/` folder.
        write_skill(&root, "bare", "name: bare", "");
        std::fs::write(
            skills_dir(&root).join("flat.md"),
            "---\nname: f\ndescription: d\n---\n",
        )
        .unwrap();
        std::fs::create_dir_all(root.join(".skills")).unwrap();
        std::fs::write(
            root.join(".skills/old.md"),
            "---\nname: old\ndescription: d\n---\n",
        )
        .unwrap();

        let dirs = [skills_dir(&sub), skills_dir(&root)];
        let skills = scan_skills(&dirs);
        let names: Vec<(&str, &str)> = skills
            .iter()
            .map(|s| (s.name.as_str(), s.description.as_str()))
            .collect();
        assert_eq!(
            names,
            vec![("deploy", "Web deploy"), ("lint", "Lint things")]
        );

        let body = skill_body(&skills[1]).unwrap();
        assert!(body.ends_with("lint body"), "{body}");
        assert!(body.contains(&skills_dir(&root).join("lint").display().to_string()));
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
