export interface PermissionModeOption {
  value: string;
  label: string;
  subtitle: string | null;
}

// AI Leash's own permission levels — what the picker offers for a backend
// that doesn't advertise modes of its own. The same three, with the same
// ids and names, as our ACP adapters' (`packages/acp-core`'s
// `permission-levels.ts`), least access first; Rust enforces them
// (`tools::permissions::PermissionLevel`).
export const PERMISSION_LEVEL_OPTIONS: PermissionModeOption[] = [
  {
    value: "ask-first",
    label: "Ask first",
    subtitle:
      "Asks you before edits, shell commands and other actions that need approval",
  },
  {
    value: "auto-review",
    label: "Auto-review",
    subtitle:
      "Edits files in the project without asking; asks about shell commands, memory and Actions",
  },
  {
    value: "full-access",
    label: "Full access",
    subtitle: "Runs everything without asking",
  },
];
