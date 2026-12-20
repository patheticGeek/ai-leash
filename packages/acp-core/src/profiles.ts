import type { ConfigSelect } from "./engine.js";

/**
 * Agent profiles: who the agent is in a session (a tester, a frontend
 * developer, …). The client owns them (AI Leash reads them from
 * `.agents/agents/*.md`) and sends them at session setup over our extension
 * (`profiles`); the agent offers them as one `agent` config option, next to
 * the permission level, with two choices of its own: Default (no profile)
 * and Planner (the vendor's plan mode). Vendor-neutral: each engine maps a
 * profile onto its SDK.
 */
export interface AgentProfile {
  /** Unique; the option value that selects it. */
  name: string;
  description?: string;
  /** What the agent is told (the profile file's body). */
  instructions: string;
  /** The tools it may use, by the vendor's tool names. Omitted: all. */
  tools?: string[];
  /** Tools taken away, by the vendor's tool names. */
  disallowedTools?: string[];
  /** A model id or alias, as the vendor names it. */
  model?: string;
  /** A reasoning effort level, as the vendor names it. */
  effort?: string;
}

/** The config option's id, the same in every adapter. */
export const PROFILE_CONFIG_ID = "agent";

/** The choice with no profile: the agent as it comes. */
export const DEFAULT_PROFILE = "default";

/**
 * The built-in Planner: the vendor's plan mode (the agent writes a plan for
 * the user to approve before changing anything), on top of the profile it
 * was picked from. A client profile with this name customizes it instead:
 * its instructions, tools and model apply on top of plan mode.
 */
export const PLANNER_PROFILE = "planner";

/**
 * What an engine applies: a profile (none for Default and a plain Planner),
 * and whether the session plans first.
 */
export interface ProfileSelection {
  profile?: AgentProfile;
  planner: boolean;
}

/**
 * The selection a value of the `agent` option stands for. Planner without
 * a client profile of its own keeps the profile it was picked from
 * (`from`, a value of the option) applied: plan mode on top of it.
 */
export function selectionFor(
  value: string,
  profiles: readonly AgentProfile[],
  from?: string,
): ProfileSelection {
  if (value === DEFAULT_PROFILE) return { planner: false };
  const find = (name: string | undefined) =>
    profiles.find((p) => p.name === name);
  const planner = value === PLANNER_PROFILE;
  const profile =
    find(value) ??
    (planner && from !== PLANNER_PROFILE ? find(from) : undefined);
  return { planner, ...(profile ? { profile } : {}) };
}

/** Whether `value` is one of the option's choices. */
export function offersProfile(
  value: string,
  profiles: readonly AgentProfile[],
): boolean {
  return (
    value === DEFAULT_PROFILE ||
    value === PLANNER_PROFILE ||
    profiles.some((p) => p.name === value)
  );
}

/** The `agent` option: Default, Planner, then the client's profiles. */
export function profileOption(
  profiles: readonly AgentProfile[],
  current: string,
): ConfigSelect {
  const planner = profiles.find((p) => p.name === PLANNER_PROFILE);
  return {
    id: PROFILE_CONFIG_ID,
    name: "Agent",
    description: "Who the agent is: a profile's instructions, tools and model",
    // ACP's session-mode selector, the nearest standard category.
    category: "mode",
    currentValue: current,
    options: [
      {
        value: DEFAULT_PROFILE,
        name: "Default",
        description: "No profile: the agent as it comes",
      },
      {
        value: PLANNER_PROFILE,
        name: "Planner",
        description:
          planner?.description ??
          "Writes a plan for you to approve before changing anything",
      },
      ...profiles
        .filter((p) => p.name !== PLANNER_PROFILE)
        .map((p) => ({
          value: p.name,
          name: p.name,
          ...(p.description ? { description: p.description } : {}),
        })),
    ],
  };
}

/**
 * The client's `profiles` (our `session/new` `_meta`), checked: entries
 * without a name or instructions text are dropped, as is one named like
 * Default (reserved), and a repeated name keeps its first entry.
 */
export function parseProfiles(raw: unknown): AgentProfile[] {
  if (!Array.isArray(raw)) return [];
  const out: AgentProfile[] = [];
  const text = (v: unknown) =>
    typeof v === "string" && v.trim() ? v.trim() : undefined;
  const names = (v: unknown) =>
    Array.isArray(v)
      ? v.filter((x): x is string => typeof x === "string" && x.length > 0)
      : undefined;
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const o = item as Record<string, unknown>;
    const name = text(o.name);
    if (!name || name === DEFAULT_PROFILE) continue;
    if (typeof o.instructions !== "string") continue;
    if (out.some((p) => p.name === name)) continue;
    const description = text(o.description);
    const tools = names(o.tools);
    const disallowedTools = names(o.disallowedTools);
    const model = text(o.model);
    const effort = text(o.effort);
    out.push({
      name,
      instructions: o.instructions,
      ...(description ? { description } : {}),
      ...(tools ? { tools } : {}),
      ...(disallowedTools?.length ? { disallowedTools } : {}),
      ...(model ? { model } : {}),
      ...(effort ? { effort } : {}),
    });
  }
  return out;
}

/**
 * A profile's instructions as a system-prompt section, for engines that
 * apply the selected profile through the main agent's prompt.
 */
export function profilePromptSection(profile: AgentProfile): string {
  const head = `# Agent profile: ${profile.name}`;
  const about = profile.description ? `\n\n${profile.description}` : "";
  const body = profile.instructions.trim()
    ? `\n\n${profile.instructions.trim()}`
    : "";
  return `${head}${about}${body}`;
}
