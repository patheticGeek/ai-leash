import type { AgentModels, ComposeOptions } from "@ai-leash/core/remote";
import { availableCommands } from "@ai-leash/core/text";
import type { AcpCommandInfo } from "@ai-leash/core/types";
import { PERMISSION_LEVEL_OPTIONS } from "../composer/permissionModes";

/** What can be picked in one go, in the words of `compose.pick`. */
export interface OptionRow {
  value: string;
  name: string;
  description?: string;
}

/** The desktop's own levels, by the names the phone's connection has for
 * them. */
export const PERMISSIONS: OptionRow[] = PERMISSION_LEVEL_OPTIONS.map(
  ({ value, label, subtitle }) => ({
    value: value.replace("-", "_"),
    name: label,
    description: subtitle ?? undefined,
  }),
);

const nameIn = (rows: readonly OptionRow[], value: string | undefined) =>
  rows.find((row) => row.value === value)?.name;

export const modelName = ({ agent, model, modelName }: ComposeOptions) =>
  modelName || model || agent.name;

export const permissionName = (permission: string | undefined) =>
  nameIn(PERMISSIONS, permission);

/** `mode`: the agent's own, or else how much it asks. */
export const optionNames = ({ effort, mode, permission }: ComposeOptions) => ({
  effort: effort && nameIn(effort.options, effort.value),
  mode: mode ? nameIn(mode.options, mode.value) : permissionName(permission),
});

/** All that's picked, on one line. */
export function optionsSummary(options: ComposeOptions): string {
  const { effort, mode } = optionNames(options);
  return [modelName(options), effort, mode].filter(Boolean).join(" · ");
}

/** What `/` offers: the app's own, then the agent's. */
export const commandsOf = (options: ComposeOptions | null): AcpCommandInfo[] =>
  availableCommands(
    options?.canCompact ?? false,
    (options?.commands ?? []).map(
      ({ name, description = "", hint = null }) => ({
        name,
        description,
        hint,
      }),
    ),
  );

/** The agents whose models, or whose own name, `query` is in. */
export function findModels(
  agents: readonly AgentModels[],
  query: string,
): AgentModels[] {
  const words = query.trim().toLowerCase();
  if (!words) return [...agents];
  const isLike = (text: string) => text.toLowerCase().includes(words);
  return agents.flatMap((agent) => {
    if (isLike(agent.name)) return [agent];
    const models = agent.models.filter(
      (m) => isLike(m.name) || isLike(m.value),
    );
    return models.length > 0 || agent.takesAnyModel
      ? [{ ...agent, models }]
      : [];
  });
}
