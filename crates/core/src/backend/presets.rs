//! The agents AI Leash knows by name: the two built-in agents, which run
//! AI Leash's own adapters (`packages/acp-claude`, `packages/acp-copilot`)
//! shipped inside the app, and the one-click presets the setup card offers
//! when their CLI is on `PATH` (`agents.find_programs`). How a
//! built-in is checked and launched is in `builtin.rs`.

/// One of the built-in agents. Always in the registry (`Registry::reconciled`
/// adds a missing one), never deleted, only turned off; it can run only
/// while what it needs is installed (`builtin::check`).
#[derive(Debug)]
pub struct BuiltinAgent {
    /// Its registry id, stable since it was a preset (threads
    /// reference it).
    pub id: &'static str,
    pub label: &'static str,
    /// The launch command stored while it runs AI Leash's adapter. It names
    /// the adapter rather than a path (the app's resources move with every
    /// install and update), so it also keys the agent's stored sessions and
    /// catalog entry across installs; `builtin::agent` turns it into
    /// `node <adapter>` when it's spawned.
    pub adapter_command: &'static str,
    /// The adapter's file in the app's `adapters` resources
    /// (`apps/desktop/scripts/bundle-adapters.mjs` writes it).
    pub adapter_file: &'static str,
    /// The adapter's package under `packages/` (debug builds run its
    /// `dist/bin.js`).
    pub package: &'static str,
    /// The adapter's `package.json`, for its `engines.node` range.
    pub package_json: &'static str,
    /// The vendor CLI the adapter runs, which must be on `PATH`.
    pub cli: &'static str,
    /// What to install to get `cli`.
    pub product: &'static str,
    /// The opt-out: the vendor's own ACP server, run instead of the
    /// adapter when "Use AI Leash's adapter" is off in Settings > Agents.
    pub opt_out_command: &'static str,
    /// What the two are called there.
    pub adapter_name: &'static str,
    pub opt_out_name: &'static str,
}

pub const CLAUDE: BuiltinAgent = BuiltinAgent {
    id: "acp-preset-claude-code",
    label: "Claude Code",
    adapter_command: "ai-leash:acp-claude",
    adapter_file: "acp-claude.js",
    package: "acp-claude",
    package_json: include_str!("../../../../packages/acp-claude/package.json"),
    cli: "claude",
    product: "Claude Code",
    // The community adapter, exactly as the preset ran it before Wave 7.
    opt_out_command: "npx -y @agentclientprotocol/claude-agent-acp@latest",
    adapter_name: "AI Leash's Claude adapter, built on the Claude Agent SDK",
    opt_out_name: "the community Claude Code adapter",
};

pub const COPILOT: BuiltinAgent = BuiltinAgent {
    id: "acp-preset-github-copilot",
    label: "GitHub Copilot",
    adapter_command: "ai-leash:acp-copilot",
    adapter_file: "acp-copilot.js",
    package: "acp-copilot",
    package_json: include_str!("../../../../packages/acp-copilot/package.json"),
    cli: "copilot",
    product: "the GitHub Copilot CLI",
    // Copilot CLI's own ACP server, as the preset ran it before Wave 6.
    opt_out_command: "copilot --acp",
    adapter_name: "AI Leash's Copilot adapter, built on the GitHub Copilot SDK",
    opt_out_name: "Copilot CLI's own ACP server",
};

/// Every built-in agent, in Settings order.
pub const BUILTINS: [&BuiltinAgent; 2] = [&CLAUDE, &COPILOT];

pub fn builtin(id: &str) -> Option<&'static BuiltinAgent> {
    BUILTINS.into_iter().find(|b| b.id == id)
}

/// The built-in whose adapter `launch_command` runs, if it's one.
pub fn builtin_for_command(launch_command: &str) -> Option<&'static BuiltinAgent> {
    BUILTINS
        .into_iter()
        .find(|b| b.adapter_command == launch_command.trim())
}

/// One-click presets for other agent CLIs, added from the setup card when
/// their executable is on `PATH`: id, label, launch command, executable.
pub const CLI_PRESETS: [(&str, &str, &str, &str); 1] =
    [("acp-preset-antigravity", "Antigravity", "agy acp", "agy")];

/// The provider the setup card offers when Ollama answers at its default
/// address: its id, name (the Add form's own) and host.
pub const OLLAMA_ID: &str = "ollama-local";
pub const OLLAMA_NAME: &str = "Local Ollama";
pub const OLLAMA_HOST: &str = "localhost:11434";

/// The launch commands the Wave 6 and 7 presets ran AI Leash's adapters
/// with, from npm (the `builtin-agents` migration moves them).
pub const NPX_ADAPTER_COMMANDS: [(&str, &str); 2] = [
    (CLAUDE.id, "npx -y @ai-leash/acp-claude@0.1.0"),
    (COPILOT.id, "npx -y @ai-leash/acp-copilot@0.1.0"),
];
