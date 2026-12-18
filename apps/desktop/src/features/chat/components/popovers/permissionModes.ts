export interface PermissionModeOption {
  value: string;
  label: string;
  subtitle: string | null;
}

// AI Leash's own modes — what the picker offers for a backend that doesn't
// advertise modes of its own.
export const ASK_BYPASS_OPTIONS: PermissionModeOption[] = [
  {
    value: "ask",
    label: "Ask",
    subtitle:
      "Prompt before edits, shell commands, and other tool calls that need approval",
  },
  {
    value: "bypass",
    label: "Bypass",
    subtitle:
      "Auto-approve every permission request for this conversation — no prompts",
  },
];
