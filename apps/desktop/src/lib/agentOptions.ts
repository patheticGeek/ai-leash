import type { Agent, AgentConfig } from "@ai-leash/core/types";
import type { PickerOption } from "@ai-leash/ui/composer";

/** A picker row's key: the agent and (optionally) one of its models. JSON so
 * neither part needs escaping. */
export function optionKey(agent: string, model: string | null): string {
  return JSON.stringify([agent, model]);
}

export function parseOptionKey(key: string): [string, string | null] {
  return JSON.parse(key);
}

// What kind of agent it is, or for one whose models aren't known where it is.
function about(config: AgentConfig | undefined, hasModels: boolean): string {
  switch (config?.kind) {
    case "ollama":
      return hasModels ? "Ollama" : config.host || "localhost:11434";
    case "openai_compatible":
      return hasModels ? "API" : config.baseUrl || "OpenAI-compatible";
    default:
      return hasModels ? "ACP" : "ACP agent";
  }
}

/** A model picker's rows: the models of every agent that can be used, under its
 * name, or the agent alone if they aren't known. `hasDefaults`: first of each
 * agent's, one for whichever model it starts with. */
export function modelRows(
  agents: readonly Agent[],
  configs: readonly AgentConfig[],
  hasDefaults = false,
): PickerOption[] {
  return agents
    .filter((agent) => !agent.unavailable)
    .flatMap(({ id, name, models }) => {
      const subtitle = about(
        configs.find((config) => config.id === id),
        models.length > 0,
      );
      const rows = models.map((model) => ({
        key: optionKey(id, model.value),
        label: model.name,
        subtitle,
        section: name,
      }));
      if (rows.length > 0 && !hasDefaults) return rows;
      const label = rows.length > 0 ? `${name}'s default` : name;
      return [
        { key: optionKey(id, null), label, subtitle, section: name },
        ...rows,
      ];
    });
}
