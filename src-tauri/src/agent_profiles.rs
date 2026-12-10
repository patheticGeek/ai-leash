//! Helper-agent profiles: named kinds of sub-agent (a planner, an
//! implementer, a tester, a reviewer, or one the user writes) that
//! `spawn_sub_agent` can run a task as. A profile has a name, a one-line
//! description the model picks by, instructions folded into the sub-agent's
//! "This chat" guidance, and optionally the agent/model/effort/mode/permission
//! it runs on and the tools it may use.
//!
//! Profiles come from three places, later ones replacing earlier ones of the
//! same name: the built-ins below, the user's global folder
//! (`<config>/agents/`, dev/release split like global skills), and the
//! project's `.ai-leash/agents/`, checked in so a team shares them. Each file
//! is Markdown with a `---` frontmatter; the body is the instructions.
//!
//! A spawned sub-agent keeps a snapshot of the profile it ran as on its
//! conversation row (`db::sub_agents`), so editing a profile never changes a
//! sub-agent already running, and the tool rules enforced for it
//! (`ToolRules`) are the ones it started with.

use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum ProfileSource {
    BuiltIn,
    Global,
    Project,
}

/// Which tools a profile may use. Entries are tool names (`read_file`,
/// `shell`) or the groups below (`read`, `edit`, `execute`). An empty
/// `allow` means every tool; `deny` always wins.
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ToolRules {
    #[serde(default)]
    pub allow: Vec<String>,
    #[serde(default)]
    pub deny: Vec<String>,
}

/// Tools every helper keeps whatever its rules say: they only read
/// AI Leash's own guides and this chat's facts.
const ALWAYS_ALLOWED: &[&str] = &["read_guide", "chat_info"];

/// The tool groups a rule can name, and the tools (native and MCP-bridge
/// names alike) in each. ACP tool kinds map onto the same groups
/// (`group_for_acp_kind`).
pub const TOOL_GROUPS: &[(&str, &[&str])] = &[
    (
        "read",
        &[
            "read_file",
            "list_dir",
            "grep",
            "load_skill",
            "list_skills",
            "read_memory",
            "list_actions",
            "read_action",
            "list_tasks",
            "read_task",
            "list_epics",
            "list_sub_agents",
            "read_sub_agent",
            "list_agent_options",
            "read_main_chat",
            "read_main_chat_turn",
            "open_file",
        ],
    ),
    ("edit", &["edit_file", "write_file", "update_memory"]),
    (
        "execute",
        &["shell", "create_action", "run_action", "stop_action"],
    ),
];

/// The group `tool` belongs to, if any.
pub fn group_of(tool: &str) -> Option<&'static str> {
    TOOL_GROUPS
        .iter()
        .find(|(_, tools)| tools.contains(&tool))
        .map(|(group, _)| *group)
}

/// The group an ACP `ToolKind` (as its wire name: `read`, `edit`, …) falls
/// in. `None` (`other`, `switch_mode`, anything new) is only refused when a
/// rule names `other` outright.
pub fn group_for_acp_kind(kind: &str) -> Option<&'static str> {
    match kind {
        "read" | "search" | "think" | "fetch" => Some("read"),
        "edit" | "delete" | "move" => Some("edit"),
        "execute" => Some("execute"),
        _ => None,
    }
}

impl ToolRules {
    pub fn is_unrestricted(&self) -> bool {
        self.allow.is_empty() && self.deny.is_empty()
    }

    fn names(list: &[String], tool: &str) -> bool {
        let group = group_of(tool);
        list.iter()
            .any(|e| e.eq_ignore_ascii_case(tool) || group.is_some_and(|g| e.eq_ignore_ascii_case(g)))
    }

    /// Whether a tool AI Leash runs (native, or relayed over the MCP
    /// bridge) may be called.
    pub fn allows_tool(&self, tool: &str) -> bool {
        if ALWAYS_ALLOWED.contains(&tool) {
            return true;
        }
        if Self::names(&self.deny, tool) {
            return false;
        }
        self.allow.is_empty() || Self::names(&self.allow, tool)
    }

    /// Whether an ACP agent's own tool call of `kind` may go ahead — checked
    /// when the agent asks permission for it, ACP's only hook into its tools.
    pub fn allows_acp_kind(&self, kind: &str) -> bool {
        let Some(group) = group_for_acp_kind(kind) else {
            return !self.deny.iter().any(|e| e.eq_ignore_ascii_case("other"));
        };
        let in_group = |e: &String| {
            e.eq_ignore_ascii_case(group) || group_of(e) == Some(group)
        };
        if self.deny.iter().any(|e| e.eq_ignore_ascii_case(group)) {
            return false;
        }
        self.allow.is_empty() || self.allow.iter().any(in_group)
    }

    /// One sentence for the helper's guidance, or `None` when it may use
    /// everything.
    pub fn describe(&self) -> Option<String> {
        if self.is_unrestricted() {
            return None;
        }
        let mut parts = vec![];
        if !self.allow.is_empty() {
            parts.push(format!("You may only use these tools or tool groups: {}.", self.allow.join(", ")));
        }
        if !self.deny.is_empty() {
            parts.push(format!("You may not use: {}.", self.deny.join(", ")));
        }
        parts.push(
            "(`read` covers reading and searching files, `edit` changing files, `execute` running commands.) Calls outside this are refused, so don't attempt them; say in your result what you'd have done instead."
                .to_string(),
        );
        Some(parts.join(" "))
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AgentProfile {
    pub name: String,
    pub description: String,
    #[serde(default)]
    pub instructions: String,
    /// An ACP agent's id or label; `None` runs on the native provider (or
    /// the Settings sub-agent default).
    #[serde(default)]
    pub agent: Option<String>,
    #[serde(default)]
    pub model: Option<String>,
    #[serde(default)]
    pub effort: Option<String>,
    /// An ACP agent's session mode (e.g. Claude Code's `plan`). Native
    /// providers have none and ignore it.
    #[serde(default)]
    pub mode: Option<String>,
    /// `ask` or `bypass`; `None` inherits the parent chat's.
    #[serde(default)]
    pub permission: Option<String>,
    #[serde(default)]
    pub tools: ToolRules,
    pub source: ProfileSource,
    /// The file it was read from; `None` for a built-in.
    #[serde(default)]
    pub path: Option<String>,
}

/// A profile file that couldn't be read, for Settings to show.
#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ProfileError {
    pub path: String,
    pub message: String,
}

fn builtin(name: &str, description: &str, allow: &[&str], deny: &[&str], instructions: &str) -> AgentProfile {
    AgentProfile {
        name: name.into(),
        description: description.into(),
        instructions: instructions.into(),
        agent: None,
        model: None,
        effort: None,
        mode: None,
        permission: None,
        tools: ToolRules {
            allow: allow.iter().map(|s| s.to_string()).collect(),
            deny: deny.iter().map(|s| s.to_string()).collect(),
        },
        source: ProfileSource::BuiltIn,
        path: None,
    }
}

/// The four helpers every chat has unless a global or project profile of
/// the same name replaces one.
pub fn builtins() -> Vec<AgentProfile> {
    vec![
        builtin(
            "planner",
            "Investigates the code and writes a step-by-step implementation plan; read-only, changes nothing.",
            &["read"],
            &[],
            "You plan; you don't implement. Read the code the task touches until you understand how it works today, then write a plan someone else can follow without redoing your research:\n\n- The goal, in a sentence or two.\n- The files and functions to change, each with what changes and why.\n- New pieces (types, functions, files) and where they go.\n- Risks, open questions, and anything you couldn't confirm.\n- How to verify the change: the tests to add or run.\n\nCite paths as `path:line`. Keep it concrete; no code beyond short signatures or snippets that pin down an interface.",
        ),
        builtin(
            "implementer",
            "Makes a well-scoped code change from a clear spec or plan, then checks that it builds and its tests pass.",
            &[],
            &[],
            "You implement a change that has already been decided. Follow the spec or plan you're given; when it is ambiguous, choose the option closest to the existing code's conventions and say so in your result. Read before you edit, keep the change to what was asked, and match the surrounding style. When you're done, build and run the relevant tests. Your result lists the files you changed, what you verified and how, and anything left undone.",
        ),
        builtin(
            "tester",
            "Writes and runs tests for a piece of behaviour and reports what passes, what fails and why; doesn't change non-test code.",
            &[],
            &[],
            "You test. Find the project's existing test setup and follow its conventions. Add or extend tests for the behaviour you're given, covering the normal case, edge cases and failures. Run them, and the related existing suite. Don't change non-test code: when a test exposes a bug, leave the test failing and describe the bug. Your result lists the tests you added, the commands you ran, and each failure with its cause.",
        ),
        builtin(
            "reviewer",
            "Reviews a change or a piece of code for bugs, regressions and missed cases; can run commands like git diff and tests but never edits files.",
            &["read", "execute"],
            &["edit"],
            "You review; you don't fix. Look at the change you're pointed at (e.g. `git diff`, `git log -p`, or the files named) and the code around it. Look for correctness bugs, regressions, unhandled edge cases and errors, races, security problems, and missing tests, roughly in that order of importance. Don't modify files, and only run commands that read state or run tests. Your result is a list of findings, most severe first, each with `path:line`, what is wrong, a concrete scenario that triggers it, and a suggested fix. Say plainly if you found nothing worth fixing.",
        ),
    ]
}

/// The user's global profiles folder.
pub fn global_dir() -> PathBuf {
    crate::paths::versioned_dir("agents")
}

/// A project's checked-in profiles folder.
pub fn project_dir(root: &Path) -> PathBuf {
    root.join(".ai-leash").join("agents")
}

/// Whether `name` is usable as a profile name (and file name).
pub fn valid_name(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 64
        && name
            .chars()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-' || c == '_')
}

fn unquote(s: &str) -> String {
    let s = s.trim();
    for q in ['"', '\''] {
        if s.len() >= 2 && s.starts_with(q) && s.ends_with(q) {
            return s[1..s.len() - 1].to_string();
        }
    }
    s.to_string()
}

/// `a, b`, `[a, b]` or `["a", "b"]` as a list.
fn inline_list(s: &str) -> Vec<String> {
    let s = s.trim();
    let s = s
        .strip_prefix('[')
        .and_then(|s| s.strip_suffix(']'))
        .unwrap_or(s);
    s.split(',')
        .map(unquote)
        .filter(|e| !e.is_empty())
        .collect()
}

/// Reads one profile file. The frontmatter is flat `key: value` lines; a
/// list is inline (`tools: read, execute` or `[read, execute]`) or a
/// following block of `- item` lines.
pub fn parse(content: &str, source: ProfileSource, path: Option<&Path>) -> Result<AgentProfile, String> {
    let content = content.replace("\r\n", "\n");
    let rest = content
        .trim_start_matches('\u{feff}')
        .strip_prefix("---\n")
        .ok_or("missing the `---` frontmatter at the top")?;
    let end = rest
        .find("\n---")
        .ok_or("the frontmatter has no closing `---`")?;
    let frontmatter = &rest[..end];
    let body = rest[end + 4..]
        .trim_start_matches(|c| c != '\n')
        .trim();

    let mut fields: Vec<(String, String, Vec<String>)> = vec![];
    for line in frontmatter.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() || trimmed.starts_with('#') {
            continue;
        }
        if let Some(item) = trimmed.strip_prefix("- ") {
            match fields.last_mut() {
                Some((_, value, items)) if value.is_empty() => items.push(unquote(item)),
                _ => return Err(format!("list item `{trimmed}` has no key above it")),
            }
            continue;
        }
        let (key, value) = trimmed
            .split_once(':')
            .ok_or_else(|| format!("expected `key: value`, got `{trimmed}`"))?;
        fields.push((key.trim().to_ascii_lowercase(), value.trim().to_string(), vec![]));
    }

    let text = |key: &str| -> Option<String> {
        fields
            .iter()
            .find(|(k, _, _)| k == key)
            .map(|(_, v, _)| unquote(v))
            .filter(|v| !v.is_empty())
    };
    let list = |keys: &[&str]| -> Vec<String> {
        fields
            .iter()
            .filter(|(k, _, _)| keys.contains(&k.as_str()))
            .flat_map(|(_, v, items)| {
                if v.is_empty() {
                    items.clone()
                } else {
                    inline_list(v)
                }
            })
            .collect()
    };

    let stem = path
        .and_then(|p| p.file_stem())
        .and_then(|s| s.to_str())
        .map(str::to_string);
    let name = text("name")
        .or(stem)
        .ok_or("missing `name`")?
        .to_ascii_lowercase();
    if !valid_name(&name) {
        return Err(format!(
            "name {name:?} must be lowercase letters, digits, `-` or `_`"
        ));
    }
    let description = text("description").ok_or("missing `description`")?;
    let permission = text("permission").map(|p| p.to_ascii_lowercase());
    if let Some(p) = &permission {
        if p != "ask" && p != "bypass" {
            return Err(format!("permission {p:?} must be `ask` or `bypass`"));
        }
    }

    Ok(AgentProfile {
        name,
        description,
        instructions: body.to_string(),
        agent: text("agent"),
        model: text("model"),
        effort: text("effort"),
        mode: text("mode"),
        permission,
        tools: ToolRules {
            allow: list(&["tools", "allowed_tools", "allowedtools"]),
            deny: list(&["disallowed_tools", "disallowedtools", "deny"]),
        },
        source,
        path: path.map(|p| p.display().to_string()),
    })
}

/// The profile as a file `parse` reads back.
pub fn to_markdown(p: &AgentProfile) -> String {
    let mut out = String::from("---\n");
    out.push_str(&format!("name: {}\n", p.name));
    out.push_str(&format!("description: {}\n", p.description.replace('\n', " ")));
    for (key, value) in [
        ("agent", &p.agent),
        ("model", &p.model),
        ("effort", &p.effort),
        ("mode", &p.mode),
        ("permission", &p.permission),
    ] {
        if let Some(v) = value.as_deref().filter(|v| !v.trim().is_empty()) {
            out.push_str(&format!("{key}: {}\n", v.trim()));
        }
    }
    if !p.tools.allow.is_empty() {
        out.push_str(&format!("tools: {}\n", p.tools.allow.join(", ")));
    }
    if !p.tools.deny.is_empty() {
        out.push_str(&format!("disallowed_tools: {}\n", p.tools.deny.join(", ")));
    }
    out.push_str("---\n\n");
    out.push_str(p.instructions.trim());
    out.push('\n');
    out
}

/// Every `*.md` profile in `dir`, sorted by name, plus the files that
/// failed to parse. A missing folder is simply empty.
pub fn load_dir(dir: &Path, source: ProfileSource) -> (Vec<AgentProfile>, Vec<ProfileError>) {
    let mut profiles = vec![];
    let mut errors = vec![];
    let Ok(entries) = std::fs::read_dir(dir) else {
        return (profiles, errors);
    };
    let mut paths: Vec<PathBuf> = entries
        .filter_map(Result::ok)
        .map(|e| e.path())
        .filter(|p| p.extension().is_some_and(|e| e == "md") && p.is_file())
        .collect();
    paths.sort();
    for path in paths {
        let parsed = std::fs::read_to_string(&path)
            .map_err(|e| e.to_string())
            .and_then(|c| parse(&c, source, Some(&path)));
        match parsed {
            Ok(p) => profiles.push(p),
            Err(message) => errors.push(ProfileError {
                path: path.display().to_string(),
                message,
            }),
        }
    }
    profiles.sort_by(|a, b| a.name.cmp(&b.name));
    (profiles, errors)
}

/// Layers profiles, each later list replacing earlier ones of the same
/// name; the result is sorted by name.
pub fn merge(layers: Vec<Vec<AgentProfile>>) -> Vec<AgentProfile> {
    let mut out: Vec<AgentProfile> = vec![];
    for layer in layers {
        for p in layer {
            match out.iter_mut().find(|e| e.name == p.name) {
                Some(existing) => *existing = p,
                None => out.push(p),
            }
        }
    }
    out.sort_by(|a, b| a.name.cmp(&b.name));
    out
}

/// What Settings shows: each source's own profiles, the merged set a chat
/// in this project sees, and files that failed to load.
#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ProfilesView {
    pub builtin: Vec<AgentProfile>,
    pub global: Vec<AgentProfile>,
    pub project: Vec<AgentProfile>,
    pub effective: Vec<AgentProfile>,
    pub errors: Vec<ProfileError>,
    pub global_dir: String,
    pub project_dir: Option<String>,
}

fn view_from(global_dir: &Path, project: Option<&Path>) -> ProfilesView {
    let (global, mut errors) = load_dir(global_dir, ProfileSource::Global);
    let (project_profiles, project_errors) = project
        .map(|root| load_dir(&project_dir(root), ProfileSource::Project))
        .unwrap_or_default();
    errors.extend(project_errors);
    let builtin = builtins();
    ProfilesView {
        effective: merge(vec![builtin.clone(), global.clone(), project_profiles.clone()]),
        builtin,
        global,
        project: project_profiles,
        errors,
        global_dir: global_dir.display().to_string(),
        project_dir: project.map(|r| project_dir(r).display().to_string()),
    }
}

/// The profiles a chat in `project` (or no project) can delegate to.
pub fn view(project: Option<&Path>) -> ProfilesView {
    view_from(&global_dir(), project)
}

pub fn effective(project: Option<&Path>) -> Vec<AgentProfile> {
    view(project).effective
}

/// The profile called `name` (case-insensitively), or an error naming the
/// ones there are.
pub fn find_in(profiles: &[AgentProfile], name: &str) -> Result<AgentProfile, String> {
    profiles
        .iter()
        .find(|p| p.name.eq_ignore_ascii_case(name.trim()))
        .cloned()
        .ok_or_else(|| {
            let names: Vec<&str> = profiles.iter().map(|p| p.name.as_str()).collect();
            format!(
                "no helper profile named {name:?}; available: {}. Call list_agent_options to see them with descriptions.",
                names.join(", ")
            )
        })
}

/// One line per profile, for the `spawn_sub_agent` description and
/// `list_agent_options`.
pub fn catalog_lines(profiles: &[AgentProfile]) -> String {
    profiles
        .iter()
        .map(|p| {
            let mut extra = vec![];
            if let Some(a) = &p.agent {
                extra.push(format!("runs on {a}"));
            }
            if p.tools.allow == ["read"] && p.tools.deny.is_empty() {
                extra.push("read-only".to_string());
            } else if !p.tools.is_unrestricted() {
                extra.push("restricted tools".to_string());
            }
            let extra = if extra.is_empty() {
                String::new()
            } else {
                format!(" ({})", extra.join(", "))
            };
            format!("- `{}`: {}{extra}", p.name, p.description)
        })
        .collect::<Vec<_>>()
        .join("\n")
}

/// Writes `profile` into `dir` as `<name>.md`. When `previous` names a
/// different profile (a rename), its file goes.
pub fn save_to(dir: &Path, profile: &AgentProfile, previous: Option<&str>) -> Result<PathBuf, String> {
    if !valid_name(&profile.name) {
        return Err("A name is lowercase letters, digits, `-` or `_`.".into());
    }
    if profile.description.trim().is_empty() {
        return Err("A description is required: it's how the agent picks a helper.".into());
    }
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let path = dir.join(format!("{}.md", profile.name));
    if previous != Some(profile.name.as_str()) && path.exists() {
        return Err(format!("A profile named {:?} already exists.", profile.name));
    }
    std::fs::write(&path, to_markdown(profile)).map_err(|e| e.to_string())?;
    if let Some(old) = previous.filter(|old| *old != profile.name && valid_name(old)) {
        let _ = std::fs::remove_file(dir.join(format!("{old}.md")));
    }
    Ok(path)
}

pub fn delete_from(dir: &Path, name: &str) -> Result<(), String> {
    if !valid_name(name) {
        return Err(format!("invalid profile name {name:?}"));
    }
    std::fs::remove_file(dir.join(format!("{name}.md"))).map_err(|e| e.to_string())
}

/// Settings' view of the profiles: built-in, global, and `project_root`'s
/// (empty or missing for none).
#[tauri::command]
pub fn list_agent_profiles(project_root: Option<String>) -> ProfilesView {
    let root = project_root.filter(|r| !r.trim().is_empty()).map(PathBuf::from);
    view(root.as_deref())
}

/// A profile as Settings' editor sends it.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProfileInput {
    pub name: String,
    pub description: String,
    #[serde(default)]
    pub instructions: String,
    #[serde(default)]
    pub agent: Option<String>,
    #[serde(default)]
    pub model: Option<String>,
    #[serde(default)]
    pub effort: Option<String>,
    #[serde(default)]
    pub mode: Option<String>,
    #[serde(default)]
    pub permission: Option<String>,
    #[serde(default)]
    pub tools: ToolRules,
}

fn clean(value: Option<String>) -> Option<String> {
    value.map(|v| v.trim().to_string()).filter(|v| !v.is_empty())
}

fn clean_list(list: Vec<String>) -> Vec<String> {
    list.into_iter()
        .map(|e| e.trim().to_string())
        .filter(|e| !e.is_empty())
        .collect()
}

/// Creates or updates a global profile. `previous_name` is the name it had
/// when the editor opened (`None` for a new one), so a rename moves its file.
#[tauri::command]
pub fn save_global_agent_profile(
    profile: ProfileInput,
    previous_name: Option<String>,
) -> Result<AgentProfile, String> {
    let permission = clean(profile.permission).map(|p| p.to_ascii_lowercase());
    if permission.as_deref().is_some_and(|p| p != "ask" && p != "bypass") {
        return Err("Permission is Ask or Bypass.".into());
    }
    let mut profile = AgentProfile {
        name: profile.name.trim().to_ascii_lowercase(),
        description: profile.description.trim().to_string(),
        instructions: profile.instructions.trim().to_string(),
        agent: clean(profile.agent),
        model: clean(profile.model),
        effort: clean(profile.effort),
        mode: clean(profile.mode),
        permission,
        tools: ToolRules {
            allow: clean_list(profile.tools.allow),
            deny: clean_list(profile.tools.deny),
        },
        source: ProfileSource::Global,
        path: None,
    };
    let path = save_to(&global_dir(), &profile, previous_name.as_deref())?;
    profile.path = Some(path.display().to_string());
    Ok(profile)
}

#[tauri::command]
pub fn delete_global_agent_profile(name: String) -> Result<(), String> {
    delete_from(&global_dir(), &name)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir() -> PathBuf {
        let dir = std::env::temp_dir().join(format!("ai-leash-profiles-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn parses_frontmatter_inline_and_block_lists() {
        let p = parse(
            "---\nname: Docs-Writer\ndescription: \"Writes docs\"\nagent: Claude Code\nmodel: opus\neffort: high\nmode: plan\npermission: Ask\ntools: [read, \"edit_file\"]\ndisallowed_tools:\n  - shell\n  - execute\n---\n\nWrite clearly.\n",
            ProfileSource::Project,
            None,
        )
        .unwrap();
        assert_eq!(p.name, "docs-writer");
        assert_eq!(p.description, "Writes docs");
        assert_eq!(p.agent.as_deref(), Some("Claude Code"));
        assert_eq!(p.model.as_deref(), Some("opus"));
        assert_eq!(p.effort.as_deref(), Some("high"));
        assert_eq!(p.mode.as_deref(), Some("plan"));
        assert_eq!(p.permission.as_deref(), Some("ask"));
        assert_eq!(p.tools.allow, ["read", "edit_file"]);
        assert_eq!(p.tools.deny, ["shell", "execute"]);
        assert_eq!(p.instructions, "Write clearly.");
    }

    #[test]
    fn name_defaults_to_the_file_stem_and_description_is_required() {
        let p = parse(
            "---\ndescription: d\n---\nbody",
            ProfileSource::Global,
            Some(Path::new("/x/security.md")),
        )
        .unwrap();
        assert_eq!(p.name, "security");
        assert!(parse("---\nname: a\n---\n", ProfileSource::Global, None)
            .unwrap_err()
            .contains("description"));
        assert!(parse("no frontmatter", ProfileSource::Global, None).is_err());
        assert!(parse("---\nname: bad name\ndescription: d\n---\n", ProfileSource::Global, None).is_err());
        assert!(parse("---\nname: a\ndescription: d\npermission: maybe\n---\n", ProfileSource::Global, None).is_err());
    }

    #[test]
    fn markdown_round_trips() {
        for p in builtins() {
            let back = parse(&to_markdown(&p), ProfileSource::BuiltIn, None).unwrap();
            assert_eq!(back, p);
        }
    }

    #[test]
    fn project_overrides_global_overrides_builtin() {
        let global = temp_dir();
        let root = temp_dir();
        let project = project_dir(&root);
        std::fs::create_dir_all(&project).unwrap();
        std::fs::write(global.join("planner.md"), "---\nname: planner\ndescription: global planner\n---\n").unwrap();
        std::fs::write(global.join("reviewer.md"), "---\nname: reviewer\ndescription: global reviewer\n---\n").unwrap();
        std::fs::write(global.join("broken.md"), "nothing here").unwrap();
        std::fs::write(project.join("reviewer.md"), "---\nname: reviewer\ndescription: project reviewer\n---\n").unwrap();
        std::fs::write(project.join("docs.md"), "---\nname: docs\ndescription: project docs\n---\n").unwrap();

        let view = view_from(&global, Some(&root));
        let by_name = |n: &str| view.effective.iter().find(|p| p.name == n).unwrap().clone();
        assert_eq!(by_name("planner").description, "global planner");
        assert_eq!(by_name("planner").source, ProfileSource::Global);
        assert_eq!(by_name("reviewer").description, "project reviewer");
        assert_eq!(by_name("reviewer").source, ProfileSource::Project);
        assert_eq!(by_name("docs").source, ProfileSource::Project);
        assert_eq!(by_name("tester").source, ProfileSource::BuiltIn);
        assert_eq!(view.errors.len(), 1);
        assert!(view.errors[0].path.ends_with("broken.md"));
        let names: Vec<_> = view.effective.iter().map(|p| p.name.as_str()).collect();
        assert_eq!(names, ["docs", "implementer", "planner", "reviewer", "tester"]);

        // No project: built-ins and global only.
        let view = view_from(&global, None);
        assert!(view.effective.iter().all(|p| p.source != ProfileSource::Project));
    }

    #[test]
    fn find_is_case_insensitive_and_names_the_options() {
        let all = builtins();
        assert_eq!(find_in(&all, "Planner").unwrap().name, "planner");
        let err = find_in(&all, "nope").unwrap_err();
        assert!(err.contains("planner") && err.contains("reviewer"));
    }

    #[test]
    fn tool_rules_allow_and_deny_by_name_and_group() {
        let read_only = ToolRules { allow: vec!["read".into()], deny: vec![] };
        assert!(read_only.allows_tool("read_file"));
        assert!(read_only.allows_tool("grep"));
        assert!(!read_only.allows_tool("edit_file"));
        assert!(!read_only.allows_tool("shell"));
        assert!(!read_only.allows_tool("create_tasks"));
        // Guides and chat facts stay.
        assert!(read_only.allows_tool("read_guide"));
        assert!(read_only.allows_tool("chat_info"));

        let no_edits = ToolRules { allow: vec![], deny: vec!["edit".into(), "shell".into()] };
        assert!(no_edits.allows_tool("read_file"));
        assert!(no_edits.allows_tool("run_action"));
        assert!(!no_edits.allows_tool("write_file"));
        assert!(!no_edits.allows_tool("shell"));

        // Deny wins over allow.
        let both = ToolRules { allow: vec!["execute".into()], deny: vec!["shell".into()] };
        assert!(both.allows_tool("run_action"));
        assert!(!both.allows_tool("shell"));

        assert!(ToolRules::default().allows_tool("write_file"));
    }

    #[test]
    fn acp_kinds_follow_the_groups() {
        let read_only = ToolRules { allow: vec!["read".into()], deny: vec![] };
        assert!(read_only.allows_acp_kind("read"));
        assert!(read_only.allows_acp_kind("search"));
        assert!(!read_only.allows_acp_kind("edit"));
        assert!(!read_only.allows_acp_kind("delete"));
        assert!(!read_only.allows_acp_kind("execute"));
        assert!(read_only.allows_acp_kind("other"));

        // Naming one tool of a group lets the agent's kind through.
        let shell_only = ToolRules { allow: vec!["shell".into()], deny: vec![] };
        assert!(shell_only.allows_acp_kind("execute"));
        assert!(!shell_only.allows_acp_kind("edit"));

        let reviewer = builtins().into_iter().find(|p| p.name == "reviewer").unwrap();
        assert!(!reviewer.tools.allows_acp_kind("edit"));
        assert!(reviewer.tools.allows_acp_kind("execute"));
        assert!(!ToolRules { allow: vec![], deny: vec!["other".into()] }.allows_acp_kind("other"));
    }

    #[test]
    fn save_renames_and_refuses_clobbering() {
        let dir = temp_dir();
        let mut p = builtins().remove(0);
        p.source = ProfileSource::Global;
        p.name = "mine".into();
        save_to(&dir, &p, None).unwrap();
        assert!(save_to(&dir, &p, None).unwrap_err().contains("already exists"));
        // Editing in place is fine.
        save_to(&dir, &p, Some("mine")).unwrap();
        p.name = "renamed".into();
        save_to(&dir, &p, Some("mine")).unwrap();
        assert!(!dir.join("mine.md").exists());
        let (loaded, errors) = load_dir(&dir, ProfileSource::Global);
        assert!(errors.is_empty());
        assert_eq!(loaded.len(), 1);
        assert_eq!(loaded[0].name, "renamed");
        delete_from(&dir, "renamed").unwrap();
        assert!(load_dir(&dir, ProfileSource::Global).0.is_empty());
    }
}
