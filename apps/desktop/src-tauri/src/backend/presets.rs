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
