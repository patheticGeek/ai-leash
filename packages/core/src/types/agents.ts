// The shapes of the agents' settings: the backend registry. What an agent
// offers is in the host API (`Agent`).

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
