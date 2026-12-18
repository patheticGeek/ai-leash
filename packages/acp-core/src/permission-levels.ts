/**
 * The three permission levels, one ACP config option with our own value ids,
 * the same for every adapter. Each engine maps a level to its vendor's
 * nearest counterpart; they are counterparts, not identical policies.
 * Labels and descriptions are the ones decided in the plan (Q9).
 */
export const PERMISSION_LEVEL_CONFIG_ID = "permission-level";

export const PERMISSION_LEVELS = [
  {
    value: "ask-first",
    name: "Ask first",
    description: "Asks you before any action that needs approval",
  },
  {
    value: "auto-review",
    name: "Auto-review",
    description:
      "A safety check approves low-risk actions and asks you about the rest",
  },
  {
    value: "full-access",
    name: "Full access",
    description: "Runs everything without asking. Deny rules still apply",
  },
] as const;

export type PermissionLevel = (typeof PERMISSION_LEVELS)[number]["value"];

/** Ask first, per the plan's decision: the safest level is the default. */
export const DEFAULT_PERMISSION_LEVEL: PermissionLevel = "ask-first";

export function isPermissionLevel(value: unknown): value is PermissionLevel {
  return PERMISSION_LEVELS.some((l) => l.value === value);
}

/** The option as a protocol-neutral select; v1 and v2 differ only in the id key. */
export function permissionLevelSelect(current: PermissionLevel) {
  return {
    type: "select" as const,
    name: "Permissions",
    description: "When the agent asks before acting",
    category: "mode",
    currentValue: current,
    options: PERMISSION_LEVELS.map((l) => ({
      value: l.value,
      name: l.name,
      description: l.description,
    })),
  };
}
