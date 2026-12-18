//! The one-click ACP agent presets (`commands::detect_agent_clis`; the
//! frontend's legacy-settings import mirrors them in `data/backends.ts`).

/// The GitHub Copilot preset's id, stable across command changes.
pub const COPILOT_PRESET_ID: &str = "acp-preset-github-copilot";

/// The GitHub Copilot preset's default: AI Leash's own adapter
/// (`packages/acp-copilot`), pinned like every preset (never `@latest`).
/// Bump with the package's version when a new one is published.
pub const COPILOT_ADAPTER_COMMAND: &str = "npx -y @ai-leash/acp-copilot@0.1.0";

/// The opt-out: Copilot CLI's own ACP server, as before.
pub const COPILOT_CLI_COMMAND: &str = "copilot --acp";

/// The Claude Code preset's id, stable across command changes.
pub const CLAUDE_PRESET_ID: &str = "acp-preset-claude-code";

/// The Claude Code preset's default: AI Leash's own adapter
/// (`packages/acp-claude`), pinned like every preset (never `@latest`).
/// Bump with the package's version when a new one is published.
pub const CLAUDE_ADAPTER_COMMAND: &str = "npx -y @ai-leash/acp-claude@0.1.0";

/// The opt-out: the community ACP adapter, exactly as the preset ran it
/// before (the migration matches saved presets on this command).
pub const CLAUDE_AGENT_ACP_COMMAND: &str = "npx -y @agentclientprotocol/claude-agent-acp@latest";
