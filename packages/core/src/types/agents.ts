// The shapes of agents and backends: the backend registry, models, and
// what an ACP agent offers (models, effort levels, modes, slash commands).

export interface ModelSummary {
  name: string;
  contextLength: number | null;
}

export interface NativeSettings {
  iterationLimit: number;
  contextSize: number | null;
  maxOutputTokens: number | null;
  temperature: number | null;
}

// One configured backend — Rust's `backend::registry::BackendConfig`.
// `model` on a native backend is the one last used on it, which is what a
// new thread starts with.
export type BackendConfig = {
  id: string;
  label: string;
  // The user's own on/off (Settings > Agents). Whether a backend can answer
  // a thread is `isUsable` (`data/backends.ts`): on, and installed.
  enabled: boolean;
  nativeSettings?: NativeSettings;
  // One of the built-in agents: turned off, never deleted. From Rust only.
  builtin?: boolean;
  // Why a built-in agent can't run on this computer (what to install). From
  // Rust only, checked again when Settings opens.
  unavailable?: string | null;
} & (
  | { kind: "ollama"; host: string; model: string }
  | {
      kind: "openAiCompatible";
      baseUrl: string;
      // Never sent back by Rust (the key lives in the OS keychain): always
      // "" from it. To Rust: a new key, or "" to keep the saved one.
      apiKey: string;
      apiKeySaved: boolean;
      model: string;
    }
  | { kind: "acp"; launchCommand: string }
);

// Every backend plus the one new threads start on — Rust-owned
// (`backends.json`), payload of `backends://changed`.
export interface BackendRegistry {
  // Set when the keychain refused a key, which is then stored unencrypted
  // in the settings file instead. Only ever set by Rust.
  keyStorageError?: string | null;
  backends: BackendConfig[];
  defaultBackendId: string;
}

export interface DetectedAgentCli {
  id: string;
  label: string;
  command: string;
  installed: boolean;
}

// An ACP agent's "model" session config option (see
// docs/features/threads.md) — most agents don't expose one.
export interface AcpModelOptions {
  id: string; // the agent's own SessionConfigId, opaque
  name: string;
  currentValue: string;
  options: { value: string; name: string }[];
}

export interface AcpEffortOptions {
  id: string;
  name: string;
  currentValue: string;
  options: { value: string; name: string }[];
}

// An ACP agent's own modes (its "mode" session config option — e.g.
// Default/Accept Edits/Plan Mode), shown in the permission picker in
// place of AI Leash's own permission levels when the agent advertises them.
export interface AcpModeOptions {
  id: string;
  name: string;
  currentValue: string;
  options: { value: string; name: string; description: string | null }[];
}

// One entry of the ACP agent catalog — an enabled ACP backend plus the
// models/effort levels discovered for it. Rust builds it from the backend
// registry and keeps it fresh (`acp::sync_catalog_with_registry`).
export interface AcpAgentCatalogEntry {
  id: string;
  label: string;
  launchCommand: string;
  modelOptions: AcpModelOptions | null;
  effortOptions: AcpEffortOptions | null;
  modeOptions: AcpModeOptions | null;
  // Rust is still asking the agent for its models, levels and modes.
  discovering?: boolean;
}

// One slash command an ACP agent advertises. `hint` is the agent's
// placeholder text for the command's argument (e.g. "<file>"), null when
// the command takes no input.
export interface AcpCommandInfo {
  name: string;
  description: string;
  hint: string | null;
}

// What a thread's live ACP connection offers — the payload of the
// global `acp://session-options` event (published whenever any part
// changes) and of `getAcpSessionOptions`. Every field null/false when the
// thread has no connection; `connection` changes when a new one
// replaces it.
export interface AcpSessionOptions {
  threadId: string;
  connection: number | null;
  launchCommand: string | null;
  // The agent has answered and the options below are what it offers.
  ready: boolean;
  model: AcpModelOptions | null;
  effort: AcpEffortOptions | null;
  mode: AcpModeOptions | null;
  commands: AcpCommandInfo[] | null;
  // It takes `image` blocks in a prompt (`promptCapabilities.image`);
  // meaningful once `ready`.
  images: boolean;
}
