import { availableCommands } from "@ai-leash/core/text";
import type {
  Agent,
  ComposerOptions,
  SlashCommand,
} from "@ai-leash/core/types";
import { PERMISSION_LEVEL_OPTIONS } from "../composer/permissionModes";

/** One thing to pick. */
export interface OptionRow {
  value: string;
  name: string;
  description?: string;
}

/** The desktop's own levels, by the names the host has for them. */
export const PERMISSIONS: OptionRow[] = PERMISSION_LEVEL_OPTIONS.map(
  ({ value, label, subtitle }) => ({
    value: value.replace("-", "_"),
    name: label,
    description: subtitle ?? undefined,
  }),
);

const nameIn = (rows: readonly OptionRow[], value: string | undefined) =>
  rows.find((row) => row.value === value)?.name;

export const modelName = ({ agent, model, modelName }: ComposerOptions) =>
  modelName || model || agent.name;

export const permissionName = (permission: string | undefined) =>
  nameIn(PERMISSIONS, permission);

/** `mode`: the agent's own, or else how much it asks. */
export const optionNames = ({ effort, mode, permission }: ComposerOptions) => ({
  effort: effort && nameIn(effort.options, effort.value),
  mode: mode ? nameIn(mode.options, mode.value) : permissionName(permission),
});

/** Who answers, on one line. */
export const modelSummary = (options: ComposerOptions, hasEffort = true) =>
  [modelName(options), hasEffort && optionNames(options).effort]
    .filter(Boolean)
    .join(" · ");

const KEYS = "@ for files/threads/terminal, / for commands, ! for shell";

/** What the empty box says: the desktop's, without what a phone's keyboard has
 * (emoji) or does another way (sending), or what its `@` menu has none of
 * (the computer's Browser tabs). */
export const PLACEHOLDER = `Ask the agent, ${KEYS}`;
export const NEW_THREAD_PLACEHOLDER = `Describe the work, ${KEYS}`;

/** AI Leash's own Full access. An agent's modes don't say which of them is. */
export const asksNothing = ({ mode, permission }: ComposerOptions) =>
  !mode && permission === "full_access";

/** What `/` offers: the app's own, then the agent's. */
export const commandsOf = (options: ComposerOptions | null): SlashCommand[] =>
  availableCommands(options?.canCompact ?? false, options?.commands ?? []);

/** The agents that can answer whose models, or whose own name, `query` is
 * in. */
export function findModels(agents: readonly Agent[], query: string): Agent[] {
  const words = query.trim().toLowerCase();
  const usable = agents.filter((agent) => !agent.unavailable);
  if (!words) return usable;
  const isLike = (text: string) => text.toLowerCase().includes(words);
  return usable.flatMap((agent) => {
    if (isLike(agent.name)) return [agent];
    const models = agent.models.filter(
      (m) => isLike(m.name) || isLike(m.value),
    );
    return models.length > 0 || agent.takesAnyModel
      ? [{ ...agent, models }]
      : [];
  });
}
