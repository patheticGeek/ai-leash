//! Agent profiles: who the agent is in a chat (a tester, a frontend
//! developer, …), owned by AI Leash and vendor-neutral. One Markdown file
//! per profile, YAML frontmatter on top, the instructions as its body:
//! `<project>/.agents/agents/<name>.md` and `~/.agents/agents/<name>.md`,
//! the project's winning over a global one of the same name.
//!
//! The frontmatter keeps to the fields every agent's format shares (`name`,
//! `description`, `tools`, `model`; checked 2026-12-20, no standard is
//! ratified yet). What only AI Leash reads sits under one `ai-leash` key:
//! `effort` and `disallowed-tools`. Any other key is ignored, so a file
//! written for another agent still loads.
//!
//! The profiles go to agents that read them over our ACP extension
//! (`acp::extension`), at session setup. Nothing here knows any vendor.

use crate::frontmatter::{self, NameList};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

/// One profile, as it goes to an agent (`profiles` in our `session/new`
/// `_meta`).
#[derive(Serialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AgentProfile {
    pub name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    /// The file's body.
    pub instructions: String,
    /// The tools the agent may use, by the agent's own tool names. `None`:
    /// all of them.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tools: Option<Vec<String>>,
    /// Tools taken away (`ai-leash.disallowed-tools`).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub disallowed_tools: Option<Vec<String>>,
    /// The model, by the agent's own model id or alias.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub model: Option<String>,
    /// The reasoning effort (`ai-leash.effort`).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub effort: Option<String>,
    /// Where it came from: `project` or `global` (`~/.agents/agents`).
    pub source: &'static str,
}

#[derive(Deserialize)]
struct Frontmatter {
    name: Option<String>,
    description: Option<String>,
    tools: Option<NameList>,
    model: Option<String>,
    #[serde(rename = "ai-leash")]
    ours: Option<Ours>,
}

#[derive(Deserialize)]
struct Ours {
    effort: Option<String>,
    #[serde(rename = "disallowed-tools")]
    disallowed_tools: Option<NameList>,
}

/// The project's and the global profiles, by name (the project's win).
/// `project` is `None` for a chat without a project: the global ones only.
pub fn list_profiles(project: Option<&Path>) -> Vec<AgentProfile> {
    let user = crate::paths::user_agents_dir().map(|d| d.join("agents"));
    let project = project.map(project_dir);
    merge(user.as_deref(), project.as_deref())
}

/// `<root>/.agents/agents`.
fn project_dir(root: &Path) -> PathBuf {
    root.join(crate::paths::AGENTS_DIR).join("agents")
}

fn merge(user: Option<&Path>, project: Option<&Path>) -> Vec<AgentProfile> {
    let mut by_name = BTreeMap::new();
    for (dir, source) in [(user, "global"), (project, "project")] {
        let Some(dir) = dir else { continue };
        for profile in read_dir(dir, source) {
            by_name.insert(profile.name.clone(), profile);
        }
    }
    by_name.into_values().collect()
}

/// Every `*.md` file directly in `dir` that parses as a profile.
fn read_dir(dir: &Path, source: &'static str) -> Vec<AgentProfile> {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return vec![];
    };
    let mut paths: Vec<PathBuf> = entries
        .flatten()
        .map(|e| e.path())
        .filter(|p| p.is_file() && p.extension().is_some_and(|e| e == "md"))
        .collect();
    paths.sort();
    paths
        .iter()
        .filter_map(|path| read_profile(path, source))
        .collect()
}

/// A profile file. Its name is the frontmatter's `name`, else the file's
/// stem; a file without frontmatter, or whose frontmatter isn't valid YAML,
/// isn't a profile.
fn read_profile(path: &Path, source: &'static str) -> Option<AgentProfile> {
    let content = std::fs::read_to_string(path).ok()?;
    let (fm, body) = frontmatter::parse::<Frontmatter>(&content)?;
    let text = |v: Option<String>| v.map(|s| s.trim().to_string()).filter(|s| !s.is_empty());
    let list = |v: Option<NameList>| v.map(|l| l.names());
    let name =
        text(fm.name).or_else(|| path.file_stem().map(|s| s.to_string_lossy().into_owned()))?;
    let ours = fm.ours.unwrap_or(Ours {
        effort: None,
        disallowed_tools: None,
    });
    Some(AgentProfile {
        name,
        description: text(fm.description),
        instructions: body.trim().to_string(),
        tools: list(fm.tools),
        disallowed_tools: list(ours.disallowed_tools).filter(|l| !l.is_empty()),
        // `inherit` (Claude Code's agent files) means the chat's own model,
        // the same as leaving it out.
        model: text(fm.model).filter(|m| m != "inherit"),
        effort: text(ours.effort),
        source,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir() -> PathBuf {
        let dir = std::env::temp_dir().join(format!("ai-leash-profiles-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn write(dir: &Path, file: &str, content: &str) {
        std::fs::create_dir_all(dir).unwrap();
        std::fs::write(dir.join(file), content).unwrap();
    }

    #[test]
    fn reads_the_shared_fields_and_ours() {
        let dir = temp_dir();
        write(
            &dir,
            "tester.md",
            "---\nname: tester\ndescription: Writes and runs tests\ntools: [Read, Grep]\nmodel: sonnet\ncolor: red\nai-leash:\n  effort: high\n  disallowed-tools: Bash\n---\n\nYou test things.\n",
        );
        let profiles = read_dir(&dir, "project");
        assert_eq!(
            profiles,
            vec![AgentProfile {
                name: "tester".into(),
                description: Some("Writes and runs tests".into()),
                instructions: "You test things.".into(),
                tools: Some(vec!["Read".into(), "Grep".into()]),
                disallowed_tools: Some(vec!["Bash".into()]),
                model: Some("sonnet".into()),
                effort: Some("high".into()),
                source: "project",
            }]
        );
        let json = serde_json::to_value(&profiles[0]).unwrap();
        assert_eq!(json["disallowedTools"], serde_json::json!(["Bash"]));
    }

    #[test]
    fn name_falls_back_to_the_file_and_inherit_means_no_model() {
        let dir = temp_dir();
        write(&dir, "reviewer.md", "---\nmodel: inherit\n---\nReview.");
        write(&dir, "notes.txt", "---\nname: x\n---\n");
        write(&dir, "plain.md", "# no frontmatter\n");
        let profiles = read_dir(&dir, "global");
        assert_eq!(profiles.len(), 1);
        assert_eq!(profiles[0].name, "reviewer");
        assert_eq!(profiles[0].model, None);
        assert_eq!(profiles[0].tools, None);
        assert_eq!(profiles[0].source, "global");
    }

    #[test]
    fn the_project_overrides_the_user_by_name() {
        let (user, project) = (temp_dir(), temp_dir());
        write(&user, "a.md", "---\nname: shared\n---\nuser's");
        write(&user, "b.md", "---\nname: mine\n---\nmine");
        write(&project, "shared.md", "---\nname: shared\n---\nproject's");
        let profiles = merge(Some(&user), Some(&project));
        let got: Vec<(&str, &str, &str)> = profiles
            .iter()
            .map(|p| (p.name.as_str(), p.instructions.as_str(), p.source))
            .collect();
        assert_eq!(
            got,
            vec![
                ("mine", "mine", "global"),
                ("shared", "project's", "project")
            ]
        );
        assert_eq!(merge(Some(&user), None).len(), 2);
    }

    #[test]
    fn project_profiles_live_in_agents_agents() {
        let root = temp_dir();
        write(&project_dir(&root), "x.md", "---\nname: x\n---\n");
        assert!(root.join(".agents/agents/x.md").is_file());
        assert_eq!(merge(None, Some(&project_dir(&root)))[0].name, "x");
    }
}
