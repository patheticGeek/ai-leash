import type { ImportAgentsParams } from "@ai-leash/core/host-local";
import type { AgentConfig, AgentSettings } from "@ai-leash/core/types";
import { isUsable } from "@ai-leash/core/workspace";
import { queryOptions, skipToken, useQuery } from "@tanstack/react-query";
import { host } from "../lib/host";
import { LS_KEYS } from "../lib/localStorageKeys";
import { queryClient } from "../lib/queryClient";
import { qk } from "./keys";

// How the agents are set up, as Settings > Agents has it. The host tells this
// window whenever it changes (`bootAgentSettings`), also when it's this window
// that changed it: nothing here fetches it. What the agents offer is in
// `agents.ts`.
const SETTINGS = queryOptions<AgentSettings>({
  queryKey: qk.agentSettings,
  queryFn: skipToken,
  gcTime: Number.POSITIVE_INFINITY,
});

const NONE: AgentSettings = { agents: [] };

/** Every agent, turned on or not, in the order of the settings. */
export function useAgentConfigs(): AgentConfig[] {
  return (useQuery(SETTINGS).data ?? NONE).agents;
}

/** The id of the one that answers when none is picked; "" with none. */
export function useDefaultAgent(): string {
  return useQuery(SETTINGS).data?.defaultAgent ?? "";
}

/**
 * Why API keys are in the settings file instead of the OS keychain, if they
 * are.
 */
export function useKeyStorageError(): string | undefined {
  return useQuery(SETTINGS).data?.keyStorageError;
}

/** For code outside React. */
export function getAgentSettings(): AgentSettings {
  return queryClient.getQueryData(SETTINGS.queryKey) ?? NONE;
}

// With another default, the host clears what Settings > Threads has for
// whichever agent that is. The preferences don't come from a topic yet.
function readPreferencesAgain() {
  return queryClient.invalidateQueries({ queryKey: qk.preferences });
}

/** Without `apiKey` it keeps the one it has. */
export async function saveAgent(
  agent: AgentConfig,
  apiKey?: string,
): Promise<void> {
  await host.request("agents.save", { agent, apiKey });
  // An edited address or key can change whether it answers.
  void queryClient.invalidateQueries({ queryKey: qk.agent(agent.id) });
  void readPreferencesAgain();
}

export async function deleteAgent(id: string): Promise<void> {
  await host.request("agents.delete", { agent: id });
  queryClient.removeQueries({ queryKey: qk.agent(id) });
  void readPreferencesAgain();
}

export async function setDefaultAgent(id: string): Promise<void> {
  await host.request("agents.set_default", { agent: id });
  void readPreferencesAgain();
}

/** Are the agents that come with AI Leash installed now? */
export async function checkInstalled(): Promise<void> {
  await host.request("agents.check_installed", {});
}

/** Follows the settings for as long as the page is there. Resolves once they
 * are. The first time a version that keeps them on the host runs, it gets what
 * the window used to keep. */
export async function bootAgentSettings(): Promise<void> {
  const setSettings = (settings: AgentSettings) =>
    queryClient.setQueryData(qk.agentSettings, settings);
  await new Promise<void>((resolve) => {
    host.subscribe(
      "agent_settings",
      {},
      {
        onState: (settings) => {
          setSettings(settings);
          resolve();
        },
        onEvents: (events) => {
          for (const event of events) setSettings(event.settings);
        },
        // The window is still good for the rest.
        onError: (error) => {
          console.error(error);
          resolve();
        },
      },
    );
  });
  const old = getAgentSettings().canImport ? readOldSettings() : null;
  if (!old) return;
  await host.request("agents.import", old);
  for (const key of OLD_KEYS) localStorage.removeItem(key);
}

const OLD_KEYS = [
  LS_KEYS.providerConfig,
  LS_KEYS.agentBackend,
  LS_KEYS.defaultBackend,
  LS_KEYS.lastModel,
];

function readOldJson(key: string): Record<string, unknown> | null {
  try {
    const parsed = JSON.parse(localStorage.getItem(key) ?? "null");
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

// Every shape the old `providerSlice`/`acpSlice`/`backendSlice` accepted, as
// agents. Null when there's nothing to import (a fresh install), which leaves
// the host's own defaults in place.
function readOldSettings(): ImportAgentsParams | null {
  const provider = readOldJson(LS_KEYS.providerConfig);
  const agent = readOldJson(LS_KEYS.agentBackend);
  const defaultRef = readOldJson(LS_KEYS.defaultBackend);
  if (!provider && !agent && !defaultRef) return null;
  const lastModel = localStorage.getItem(LS_KEYS.lastModel) || undefined;
  const str = (v: unknown, fallback = "") =>
    typeof v === "string" ? v : fallback;
  const on = (v: unknown) => v !== false;
  const list = (v: unknown) =>
    Array.isArray(v) ? (v as Record<string, unknown>[]) : [];

  // A singleton `{host}` predates multiple Ollama connections.
  const ollama = Array.isArray(provider?.ollama)
    ? list(provider?.ollama)
    : [
        {
          id: OLD_OLLAMA_ID,
          label: "Ollama",
          host:
            str((provider?.ollama as { host?: unknown })?.host) ||
            "localhost:11434",
        },
      ];
  // `{kind: "acp", launchCommand}` predates multiple ACP agents.
  const acp: Record<string, unknown>[] = Array.isArray(agent?.acpAgents)
    ? list(agent?.acpAgents)
    : [
        ...(agent?.kind === "acp" && typeof agent.launchCommand === "string"
          ? [
              {
                id: crypto.randomUUID(),
                label: "ACP agent",
                launchCommand: agent.launchCommand,
              },
            ]
          : []),
        ...OLD_PRESETS,
      ];

  const agents: ImportAgentsParams["agents"] = [
    ...ollama.map((c) => ({
      agent: {
        kind: "ollama" as const,
        id: str(c.id),
        name: str(c.label, "Ollama"),
        isEnabled: on(c.enabled),
        host: str(c.host),
        model: lastModel,
      },
    })),
    ...acp.map((c) => ({
      agent: {
        kind: "acp" as const,
        id: str(c.id),
        name: str(c.label, "ACP agent"),
        isEnabled: on(c.enabled),
        launchCommand: str(c.launchCommand),
      },
    })),
    ...list(provider?.openAiCompatible).map((c) => ({
      agent: {
        kind: "openai_compatible" as const,
        id: str(c.id),
        name: str(c.label, "OpenAI-compatible"),
        isEnabled: on(c.enabled),
        baseUrl: str(c.baseUrl),
        model: str(c.model) || undefined,
      },
      apiKey: str(c.apiKey) || undefined,
    })),
  ].filter(({ agent }) => agent.id);

  // The unified default, else the pre-unified trio it replaced ("ollama"
  // was the old singleton's sentinel id). The host finds another for one that
  // isn't there.
  const defaultAgent =
    str(defaultRef?.providerId) ||
    str(defaultRef?.acpId) ||
    (agent?.kind === "acp" ? str(agent.activeAcpId) : "") ||
    (provider?.activeId === "ollama"
      ? OLD_OLLAMA_ID
      : str(provider?.activeId)) ||
    OLD_OLLAMA_ID;
  return { agents, defaultAgent };
}

const OLD_OLLAMA_ID = "ollama-default";

// What the old frontend added by default; the built-in agents are the host's.
const OLD_PRESETS = [
  {
    id: "acp-preset-gemini",
    label: "Gemini CLI",
    launchCommand: "gemini --experimental-acp",
  },
];

/** What to tell the user when an agent's server doesn't answer. */
export function unreachableMessage(agent: AgentConfig): string {
  if (agent.kind === "ollama") {
    return `Could not reach Ollama at ${agent.host || "localhost:11434"}. Is \`ollama serve\` running?`;
  }
  return "Could not reach the configured provider. Check the base URL and API key in provider settings.";
}

const REACHABLE_REFRESH_MS = 5000;

/**
 * Whether an agent's server answers right now: undefined until that's known,
 * or for an agent program, which isn't asked. Polled only while something is
 * observing it (the open thread's agent).
 */
export function useIsReachable(
  agent: AgentConfig | undefined,
): boolean | undefined {
  const id = agent?.id ?? "";
  const { data } = useQuery({
    queryKey: qk.agentReachable(id),
    queryFn: () => host.request("agents.check_connection", { agent: id }),
    enabled: !!agent && isUsable(agent) && agent.kind !== "acp",
    refetchInterval: REACHABLE_REFRESH_MS,
  });
  return data?.isReachable;
}
