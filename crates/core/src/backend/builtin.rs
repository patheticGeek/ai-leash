//! The built-in agents (`presets::BUILTINS`): whether each can run on this
//! computer, and how its adapter is launched.
//!
//! A built-in that runs AI Leash's adapter needs its vendor CLI on `PATH`
//! (the adapter runs the user's `claude` / `copilot`, never a copy of its
//! own) and a `node` the adapter supports: its `engines.node` range, read
//! from the adapter's `package.json` at compile time so the two never
//! drift. One switched to its opt-out needs the CLI and the opt-out's own
//! program (`npx` for the community Claude adapter). What's missing is
//! kept in memory only (`Registry::unavailable`), apart from the user's own
//! on/off (`BackendConfig::enabled`), and checked again at startup, when
//! Settings opens and when the background discovery runs, so installing
//! what was missing turns the agent on unless the user turned it off.
//!
//! The adapter's stored launch command (`BuiltinAgent::adapter_command`)
//! becomes `node <adapter>` at spawn (`agent`). The adapter is, in order:
//! `$AI_LEASH_ADAPTER_DIR/<file>` when set (a folder of bundles); in a
//! debug build, the workspace's `packages/<adapter>/dist/bin.js` (built by
//! `tsc`, the "adapters watch" Action); else the bundle in the app's
//! resources (`resources/adapters/`, from `scripts/bundle-adapters.mjs`).

use super::presets::{self, BuiltinAgent};
use super::registry::{BackendConfig, BackendKind};
use crate::platform::NoWindow;
use agent_client_protocol::{AcpAgent, AcpAgentConfig};
use std::collections::HashMap;
use std::ffi::OsStr;
use std::path::{Path, PathBuf};
use std::str::FromStr;
use std::sync::{LazyLock, OnceLock};

// ---- engines.node ----------------------------------------------------------

/// A Node.js version, from `node --version` (`v22.12.0`).
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub struct NodeVersion(u64, u64, u64);

impl NodeVersion {
    /// `v22.12.0`, `22.12.0`, or a partial `22.12` / `22` (missing parts
    /// are 0). A pre-release or build suffix is ignored.
    pub fn parse(text: &str) -> Option<Self> {
        let text = text.trim();
        let text = text.strip_prefix('v').unwrap_or(text);
        let core = text.split(['-', '+']).next()?;
        let mut parts = core.split('.');
        let major = parts.next()?.parse().ok()?;
        let minor = parts.next().map_or(Some(0), |p| p.parse().ok())?;
        let patch = parts.next().map_or(Some(0), |p| p.parse().ok())?;
        if parts.next().is_some() {
            return None;
        }
        Some(NodeVersion(major, minor, patch))
    }
}

impl std::fmt::Display for NodeVersion {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}.{}.{}", self.0, self.1, self.2)
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
enum Op {
    Eq,
    Gt,
    Gte,
    Lt,
    Lte,
    Caret,
    Tilde,
}

/// An npm semver range as `engines` fields write it: comparators (`>=`,
/// `>`, `<=`, `<`, `=`, `^`, `~`, or a bare version) joined by spaces
/// (all must hold), alternatives joined by `||`.
#[derive(Clone, Debug, PartialEq)]
pub struct NodeRange(Vec<Vec<(Op, NodeVersion, usize)>>);

impl FromStr for NodeRange {
    type Err = String;

    fn from_str(range: &str) -> Result<Self, String> {
        let mut alternatives = Vec::new();
        for alternative in range.split("||") {
            let mut all = Vec::new();
            for comparator in alternative.split_whitespace() {
                let (op, version) = [
                    (">=", Op::Gte),
                    ("<=", Op::Lte),
                    (">", Op::Gt),
                    ("<", Op::Lt),
                    ("=", Op::Eq),
                    ("^", Op::Caret),
                    ("~", Op::Tilde),
                ]
                .into_iter()
                .find_map(|(prefix, op)| comparator.strip_prefix(prefix).map(|v| (op, v)))
                .unwrap_or((Op::Eq, comparator));
                let parsed = NodeVersion::parse(version)
                    .ok_or_else(|| format!("unsupported version range {range:?}"))?;
                // How many parts were written: `~22` allows any 22.x.
                let parts = version.trim_start_matches('v').split('.').count();
                all.push((op, parsed, parts));
            }
            if all.is_empty() {
                return Err(format!("empty alternative in version range {range:?}"));
            }
            alternatives.push(all);
        }
        Ok(NodeRange(alternatives))
    }
}

impl NodeRange {
    pub fn matches(&self, v: NodeVersion) -> bool {
        self.0.iter().any(|all| {
            all.iter().all(|&(op, c, parts)| match op {
                Op::Eq => v == c,
                Op::Gt => v > c,
                Op::Gte => v >= c,
                Op::Lt => v < c,
                Op::Lte => v <= c,
                // `^1.2.3` := >=1.2.3 <2.0.0, `^0.2.3` := <0.3.0, `^0.0.3` := <0.0.4.
                Op::Caret => {
                    v >= c
                        && if c.0 > 0 {
                            v.0 == c.0
                        } else if c.1 > 0 {
                            v.0 == 0 && v.1 == c.1
                        } else {
                            v == c
                        }
                }
                // `~1.2.3` := >=1.2.3 <1.3.0; `~1` := >=1.0.0 <2.0.0.
                Op::Tilde => v >= c && v.0 == c.0 && (parts == 1 || v.1 == c.1),
            })
        })
    }
}

/// A built-in's adapter's `engines.node`, from its `package.json`.
pub fn engines(agent: &BuiltinAgent) -> &'static str {
    static RANGES: LazyLock<HashMap<&'static str, String>> = LazyLock::new(|| {
        presets::BUILTINS
            .into_iter()
            .map(|b| {
                let package: serde_json::Value =
                    serde_json::from_str(b.package_json).expect("adapter package.json is JSON");
                let range = package["engines"]["node"]
                    .as_str()
                    .expect("adapter package.json has engines.node")
                    .to_string();
                (b.id, range)
            })
            .collect()
    });
    RANGES.get(agent.id).map(String::as_str).unwrap_or_default()
}

// ---- What's installed ------------------------------------------------------

/// An executable on `path` (a `PATH` value), like `which`; with `PATHEXT`
/// on Windows.
pub fn find_on_path(name: &str, path: &OsStr) -> Option<PathBuf> {
    #[cfg(windows)]
    let exts: Vec<String> = std::env::var("PATHEXT")
        .unwrap_or_else(|_| ".EXE;.CMD;.BAT".into())
        .split(';')
        .map(str::to_string)
        .collect();
    #[cfg(not(windows))]
    let exts = [String::new()];
    std::env::split_paths(path).find_map(|dir| {
        exts.iter()
            .map(|ext| dir.join(format!("{name}{ext}")))
            .find(|p| is_executable(p))
    })
}

#[cfg(unix)]
fn is_executable(path: &Path) -> bool {
    use std::os::unix::fs::PermissionsExt;
    path.metadata()
        .is_ok_and(|m| m.is_file() && m.permissions().mode() & 0o111 != 0)
}

#[cfg(not(unix))]
fn is_executable(path: &Path) -> bool {
    path.is_file()
}

/// Whether `program` is there to be started: a bare name on `PATH`, or else
/// the file it names.
fn is_installed(program: &Path) -> bool {
    if program.components().count() > 1 {
        return is_executable(program);
    }
    let path = std::env::var_os("PATH").unwrap_or_default();
    // On Windows a name can have its extension already.
    find_on_path(&program.to_string_lossy(), &path).is_some()
        || std::env::split_paths(&path).any(|dir| is_executable(&dir.join(program)))
}

/// What's installed, as the checks see it (tests stand in their own).
pub trait Probe {
    fn on_path(&self, name: &str) -> bool;
    /// `node --version`'s output, `None` with no `node`.
    fn node_version(&self) -> Option<String>;
}

/// This computer: the process `PATH` (the login shell's, `env::fix_env`).
struct System {
    node_version: OnceLock<Option<String>>,
}

impl Probe for System {
    fn on_path(&self, name: &str) -> bool {
        std::env::var_os("PATH").is_some_and(|path| find_on_path(name, &path).is_some())
    }

    fn node_version(&self) -> Option<String> {
        self.node_version
            .get_or_init(|| {
                let node = find_on_path("node", &std::env::var_os("PATH")?)?;
                let out = std::process::Command::new(node)
                    .no_window()
                    .arg("--version")
                    .output()
                    .ok()?;
                out.status
                    .success()
                    .then(|| String::from_utf8_lossy(&out.stdout).trim().to_string())
            })
            .clone()
    }
}

/// Why `agent`, set to run `launch_command`, can't run here: a hint that
/// says what to install, or `None` when it can.
pub fn missing(agent: &BuiltinAgent, launch_command: &str, probe: &dyn Probe) -> Option<String> {
    let mut hints = Vec::new();
    if !probe.on_path(agent.cli) {
        hints.push(format!(
            "Install {} (`{}` on PATH) to turn it on.",
            agent.product, agent.cli
        ));
    }
    if launch_command.trim() == agent.adapter_command {
        let range = engines(agent);
        match probe.node_version() {
            None => hints.push(format!(
                "Install Node.js {range} (`node` on PATH) to turn it on."
            )),
            Some(found) => {
                let supported = NodeVersion::parse(&found).is_some_and(|v| {
                    range
                        .parse::<NodeRange>()
                        .is_ok_and(|range| range.matches(v))
                });
                if !supported {
                    hints.push(format!(
                        "Node.js {found} is too old: update it to {range} to turn it on."
                    ));
                }
            }
        }
    } else if let Some(program) = launch_command.split_whitespace().next() {
        // An opt-out (or an edited command) needs its own program too.
        if program != agent.cli && !probe.on_path(program) {
            hints.push(format!("Install `{program}` (on PATH) to turn it on."));
        }
    }
    (!hints.is_empty()).then(|| hints.join(" "))
}

/// Why the agent `id`, set to run `launch_command`, couldn't be started here,
/// for the user. Nothing of it is run. The command itself isn't in the answer,
/// as a phone hears it too.
pub fn why_not_found(id: &str, launch_command: &str) -> Option<String> {
    if let Some(agent) =
        presets::builtin(id).or_else(|| presets::builtin_for_command(launch_command))
    {
        let probe = System {
            node_version: OnceLock::new(),
        };
        return missing(agent, launch_command, &probe).or_else(|| {
            let is_adapter = launch_command.trim() == agent.adapter_command;
            is_adapter.then(|| adapter_script(agent).err()).flatten()
        });
    }
    let Ok(agent) = AcpAgent::from_str(launch_command) else {
        return Some("The launch command can't be read.".to_string());
    };
    let found = is_installed(agent.into_config().command());
    (!found).then(|| "The command wasn't found on this computer.".to_string())
}

/// Each built-in in `backends` that can't run, with why (`missing`).
pub fn check(backends: &[BackendConfig]) -> HashMap<String, String> {
    check_with(
        backends,
        &System {
            node_version: OnceLock::new(),
        },
    )
}

pub fn check_with(backends: &[BackendConfig], probe: &dyn Probe) -> HashMap<String, String> {
    backends
        .iter()
        .filter_map(|b| {
            let agent = presets::builtin(&b.id)?;
            let BackendKind::Acp { launch_command } = &b.kind else {
                return None;
            };
            missing(agent, launch_command, probe).map(|hint| (b.id.clone(), hint))
        })
        .collect()
}

// ---- Launching -------------------------------------------------------------

/// The app's resource folder, set once at startup (`lib.rs`).
static RESOURCE_DIR: OnceLock<PathBuf> = OnceLock::new();

pub fn set_resource_dir(dir: PathBuf) {
    let _ = RESOURCE_DIR.set(dir);
}

/// Where `agent`'s adapter is (see the module comment for the order).
pub fn adapter_script(agent: &BuiltinAgent) -> Result<PathBuf, String> {
    let path = if let Some(dir) = std::env::var_os("AI_LEASH_ADAPTER_DIR") {
        PathBuf::from(dir).join(agent.adapter_file)
    } else if cfg!(debug_assertions) {
        Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../packages")
            .join(agent.package)
            .join("dist/bin.js")
    } else {
        RESOURCE_DIR
            .get()
            .ok_or("the app's resource folder isn't known yet")?
            .join("adapters")
            .join(agent.adapter_file)
    };
    if path.is_file() {
        Ok(path)
    } else if cfg!(debug_assertions) && std::env::var_os("AI_LEASH_ADAPTER_DIR").is_none() {
        Err(format!(
            "AI Leash's {} adapter isn't built: no {}. Run `pnpm --filter \"@ai-leash/acp-*\" build` (or the \"adapters watch\" Action).",
            agent.label,
            path.display()
        ))
    } else {
        Err(format!(
            "AI Leash's {} adapter is missing from this install: no {}. Reinstall AI Leash.",
            agent.label,
            path.display()
        ))
    }
}

/// The process to spawn for `launch_command`: a built-in's adapter under
/// the user's `node`, else the command itself (a program and its
/// arguments, or the JSON form `AcpAgent` accepts).
pub fn agent(launch_command: &str) -> Result<AcpAgent, agent_client_protocol::Error> {
    match presets::builtin_for_command(launch_command) {
        Some(agent) => {
            let script = adapter_script(agent)
                .map_err(|e| agent_client_protocol::Error::internal_error().data(e))?;
            Ok(AcpAgent::new(
                AcpAgentConfig::new("node").arg(script.to_string_lossy()),
            ))
        }
        None => {
            let config = AcpAgent::from_str(launch_command)?.into_config();
            let command = crate::platform::resolve_program(config.command());
            Ok(AcpAgent::new(
                AcpAgentConfig::new(command)
                    .args(config.arguments().iter().cloned())
                    .envs(config.environment().clone()),
            ))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::backend::registry::NativeSettings;

    fn v(text: &str) -> NodeVersion {
        NodeVersion::parse(text).unwrap()
    }

    fn range(text: &str) -> NodeRange {
        text.parse().unwrap()
    }

    #[test]
    fn node_versions_parse_from_node_and_from_ranges() {
        assert_eq!(v("v22.12.0\n"), NodeVersion(22, 12, 0));
        assert_eq!(v("20.19"), NodeVersion(20, 19, 0));
        assert_eq!(v("v26.0.0-nightly2026"), NodeVersion(26, 0, 0));
        assert_eq!(NodeVersion::parse("node"), None);
        assert_eq!(NodeVersion::parse("1.2.3.4"), None);
    }

    #[test]
    fn the_adapters_engines_range() {
        // As both adapters' package.json write it (checked below).
        let engines = range("^20.19.0 || >=22.12.0");
        for ok in ["v20.19.0", "v20.20.1", "v22.12.0", "v24.0.0", "v26.7.0"] {
            assert!(engines.matches(v(ok)), "{ok}");
        }
        for old in ["v18.20.4", "v20.18.3", "v21.7.3", "v22.11.0"] {
            assert!(!engines.matches(v(old)), "{old}");
        }
    }

    #[test]
    fn range_operators() {
        assert!(range(">=18 <20").matches(v("19.9.9")));
        assert!(!range(">=18 <20").matches(v("20.0.0")));
        assert!(range("~22.12").matches(v("22.12.5")));
        assert!(!range("~22.12").matches(v("22.13.0")));
        assert!(range("~22").matches(v("22.13.0")));
        assert!(range("^0.2.3").matches(v("0.2.9")));
        assert!(!range("^0.2.3").matches(v("0.3.0")));
        assert!(range("22.12.0").matches(v("22.12.0")));
        assert!(!range(">22.12.0").matches(v("22.12.0")));
        assert!(range("<=22.12.0").matches(v("22.12.0")));
        assert!("^x".parse::<NodeRange>().is_err());
        assert!("^20 ||".parse::<NodeRange>().is_err());
    }

    #[test]
    fn each_adapters_engines_come_from_its_package_json() {
        for agent in presets::BUILTINS {
            let package: serde_json::Value = serde_json::from_str(agent.package_json).unwrap();
            assert_eq!(engines(agent), package["engines"]["node"].as_str().unwrap());
            assert!(engines(agent).parse::<NodeRange>().is_ok(), "{}", agent.id);
        }
        assert_eq!(engines(&presets::CLAUDE), "^20.19.0 || >=22.12.0");
        assert_eq!(engines(&presets::COPILOT), engines(&presets::CLAUDE));
    }

    struct Fake {
        path: Vec<&'static str>,
        node: Option<&'static str>,
    }

    impl Probe for Fake {
        fn on_path(&self, name: &str) -> bool {
            self.path.contains(&name)
        }
        fn node_version(&self) -> Option<String> {
            self.node.map(str::to_string)
        }
    }

    #[test]
    fn the_adapter_needs_its_cli_and_a_supported_node() {
        let claude = &presets::CLAUDE;
        let cmd = claude.adapter_command;
        let ok = Fake {
            path: vec!["claude", "node"],
            node: Some("v22.12.0"),
        };
        assert_eq!(missing(claude, cmd, &ok), None);
        let no_cli = Fake {
            path: vec!["node"],
            node: Some("v22.12.0"),
        };
        assert_eq!(
            missing(claude, cmd, &no_cli).unwrap(),
            "Install Claude Code (`claude` on PATH) to turn it on."
        );
        let no_node = Fake {
            path: vec!["claude"],
            node: None,
        };
        assert_eq!(
            missing(claude, cmd, &no_node).unwrap(),
            "Install Node.js ^20.19.0 || >=22.12.0 (`node` on PATH) to turn it on."
        );
        let old_node = Fake {
            path: vec!["claude", "node"],
            node: Some("v18.20.4"),
        };
        assert_eq!(
            missing(claude, cmd, &old_node).unwrap(),
            "Node.js v18.20.4 is too old: update it to ^20.19.0 || >=22.12.0 to turn it on."
        );
        let nothing = Fake {
            path: vec![],
            node: None,
        };
        let both = missing(
            &presets::COPILOT,
            presets::COPILOT.adapter_command,
            &nothing,
        )
        .unwrap();
        assert!(both.starts_with("Install the GitHub Copilot CLI (`copilot` on PATH)"));
        assert!(both.contains("Install Node.js"));
    }

    #[test]
    fn an_opt_out_needs_its_cli_and_its_program_but_not_node() {
        let copilot = &presets::COPILOT;
        let cli_only = Fake {
            path: vec!["copilot"],
            node: None,
        };
        assert_eq!(missing(copilot, copilot.opt_out_command, &cli_only), None);
        let claude = &presets::CLAUDE;
        let no_npx = Fake {
            path: vec!["claude"],
            node: None,
        };
        assert_eq!(
            missing(claude, claude.opt_out_command, &no_npx).unwrap(),
            "Install `npx` (on PATH) to turn it on."
        );
    }

    fn acp(id: &str, launch_command: &str) -> BackendConfig {
        BackendConfig {
            id: id.into(),
            label: id.into(),
            enabled: true,
            native_settings: NativeSettings::default(),
            kind: BackendKind::Acp {
                launch_command: launch_command.into(),
            },
        }
    }

    #[test]
    fn only_built_ins_are_checked() {
        let backends = vec![
            acp(presets::CLAUDE.id, presets::CLAUDE.adapter_command),
            acp(presets::COPILOT.id, presets::COPILOT.adapter_command),
            acp("mine", "missing-agent --acp"),
        ];
        let probe = Fake {
            path: vec!["copilot", "node"],
            node: Some("v24.1.0"),
        };
        let unavailable = check_with(&backends, &probe);
        assert_eq!(
            unavailable.keys().collect::<Vec<_>>(),
            vec![presets::CLAUDE.id]
        );
    }

    #[test]
    fn find_on_path_needs_an_executable_file() {
        let dir =
            crate::test_support::scratch_dir().join(format!("leash-path-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let exe = dir.join("leash-fake-cli");
        std::fs::write(&exe, "#!/bin/sh\n").unwrap();
        let path = std::env::join_paths([Path::new("/nonexistent"), &dir]).unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(find_on_path("leash-fake-cli", &path), None);
            std::fs::set_permissions(&exe, std::fs::Permissions::from_mode(0o755)).unwrap();
        }
        assert_eq!(find_on_path("leash-fake-cli", &path), Some(exe));
        assert_eq!(find_on_path("leash-not-there", &path), None);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn a_built_in_launches_its_adapter_under_node_and_anything_else_as_written() {
        let script = adapter_script(&presets::CLAUDE);
        // Debug builds run the workspace's `dist/bin.js`; built or not,
        // the path is the package's.
        let expected =
            Path::new(env!("CARGO_MANIFEST_DIR")).join("../../packages/acp-claude/dist/bin.js");
        match script {
            Ok(path) => assert_eq!(path, expected),
            Err(e) => assert!(e.contains(&expected.display().to_string()), "{e}"),
        }
        assert!(agent("copilot --acp").is_ok());
        assert!(presets::builtin_for_command(" ai-leash:acp-copilot ").is_some());
        assert!(presets::builtin_for_command("copilot --acp").is_none());
    }

    #[test]
    fn a_program_is_looked_for_without_being_run() {
        let dir = crate::test_support::scratch_dir().join("why-not-found");
        std::fs::create_dir_all(&dir).unwrap();
        let program = dir.join(if cfg!(windows) { "agent.exe" } else { "agent" });
        std::fs::write(&program, "").unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let runs = std::fs::Permissions::from_mode(0o755);
            std::fs::set_permissions(&program, runs).unwrap();
        }
        // Quoted, as a path can have spaces.
        let command = format!("'{}' --acp", program.display());
        assert_eq!(why_not_found("mine", &command), None);
        let gone = why_not_found("mine", "not-a-program-anywhere --acp").unwrap();
        assert_eq!(gone, "The command wasn't found on this computer.");
        assert_eq!(
            why_not_found("mine", "'").unwrap(),
            "The launch command can't be read."
        );
    }
}
