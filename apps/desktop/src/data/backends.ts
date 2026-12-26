import type { BackendConfig, BackendRegistry } from "@ai-leash/core/types";
import { isUsable } from "@ai-leash/core/workspace";
import { useQuery } from "@tanstack/react-query";
import { LS_KEYS } from "../lib/localStorageKeys";
import { queryClient } from "../lib/queryClient";
import { api } from "../lib/tauriApi";
import { useTauriEvent } from "../lib/useTauriEvent";
import { qk } from "./keys";

/** What to tell the user when `config` fails its connection check. */
export function unreachableMessage(config: BackendConfig): string {
  if (config.kind === "ollama") {
    return `Could not reach Ollama at ${config.host || "localhost:11434"}. Is \`ollama serve\` running?`;
  }
  return "Could not reach the configured provider. Check the base URL and API key in provider settings.";
}

// ---- The registry ----------------------------------------------------------

// Rust owns the registry (`backend::registry`, `backends.json`). It's loaded
// before the first render (`bootBackends`), changed only through the
// functions below, and kept current by `useBackendsListener` — so the query
// never refetches on its own.
function useRegistry(): BackendRegistry {
  const { data } = useQuery({
    queryKey: qk.backends,
    queryFn: () => api.getBackends(),
    staleTime: Number.POSITIVE_INFINITY,
    gcTime: Number.POSITIVE_INFINITY,
  });
  if (!data) throw new Error("backends were read before bootBackends() ran");
  return data;
}

/** Every configured backend, enabled or not, in Settings order. */
export function useBackends(): BackendConfig[] {
  return useRegistry().backends;
}

/**
 * Why API keys are in the settings file instead of the OS keychain, if they
 * are — null when every key is in the keychain.
 */
export function useKeyStorageError(): string | null {
  return useRegistry().keyStorageError ?? null;
}

/**
 * The backend a thread starts on when nothing else picks one: the one
 * chosen in Settings while it can run, else the first usable external (ACP)
 * agent, else the first usable backend. Rust's `effective_default`.
 */
export function defaultBackendId(registry: {
  backends: BackendConfig[];
  defaultBackendId: string;
}): string {
  const usable = registry.backends.filter(isUsable);
  if (usable.some((b) => b.id === registry.defaultBackendId)) {
    return registry.defaultBackendId;
  }
  return (usable.find((b) => b.kind === "acp") ?? usable[0])?.id ?? "";
}

export function useDefaultBackendId(): string {
  return defaultBackendId(useRegistry());
}

/** For code outside React. Only valid after `bootBackends`. */
export function getRegistry(): BackendRegistry {
  const data = queryClient.getQueryData<BackendRegistry>(qk.backends);
  if (!data) throw new Error("backends were read before bootBackends() ran");
  return data;
}

function applyRegistry(registry: BackendRegistry) {
  queryClient.setQueryData(qk.backends, registry);
}

export async function saveBackend(config: BackendConfig): Promise<void> {
  applyRegistry(await api.saveBackend(config));
  // An edited host, URL or key can change what it lists and whether it
  // answers.
  void queryClient.invalidateQueries({ queryKey: qk.backend(config.id) });
}

/** Settings > Agents, as it opens: are the built-in agents installed now? */
export async function refreshBuiltinAgents(): Promise<void> {
  applyRegistry(await api.refreshBuiltinAgents());
}

export async function setDefaultBackend(id: string): Promise<void> {
  applyRegistry(await api.setDefaultBackend(id));
}

export async function deleteBackend(id: string): Promise<void> {
  applyRegistry(await api.deleteBackend(id));
  queryClient.removeQueries({ queryKey: qk.backend(id) });
}

// The payload is the whole registry, so it replaces the cache outright —
// covers Rust's own writes too (it remembers the last model used on a
// backend). Mounted once in `App.tsx`.
export function useBackendsListener() {
  useTauriEvent<BackendRegistry>("backends://changed", applyRegistry);
}

// Loads the registry before the first render. On the first launch of a build
// with the registry, it imports what the frontend used to keep in
// localStorage, then drops those keys.
export async function bootBackends(): Promise<void> {
  const snapshot = await api.getBackends();
  const legacy = snapshot.persisted ? null : readLegacyRegistry();
  if (legacy) {
    applyRegistry(await api.importBackends(legacy));
    for (const key of LEGACY_KEYS) localStorage.removeItem(key);
  } else {
    const { persisted: _, ...registry } = snapshot;
    applyRegistry(registry);
  }
}

const LEGACY_KEYS = [
  LS_KEYS.providerConfig,
  LS_KEYS.agentBackend,
  LS_KEYS.defaultBackend,
  LS_KEYS.lastModel,
];

function readLegacyJson(key: string): Record<string, unknown> | null {
  try {
    const parsed = JSON.parse(localStorage.getItem(key) ?? "null");
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

// Every shape the old `providerSlice`/`acpSlice`/`backendSlice` accepted,
// mapped onto registry entries. Null when there's nothing to import (a fresh
// install), which leaves Rust's own defaults in place.
function readLegacyRegistry(): BackendRegistry | null {
  const provider = readLegacyJson(LS_KEYS.providerConfig);
  const agent = readLegacyJson(LS_KEYS.agentBackend);
  const defaultRef = readLegacyJson(LS_KEYS.defaultBackend);
  if (!provider && !agent && !defaultRef) return null;
  const lastModel = localStorage.getItem(LS_KEYS.lastModel) ?? "";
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
          id: DEFAULT_OLLAMA_ID,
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
        ...ACP_PRESETS,
      ];

  const backends: BackendConfig[] = [
    ...ollama.map((c) => ({
      kind: "ollama" as const,
      id: str(c.id),
      label: str(c.label, "Ollama"),
      enabled: on(c.enabled),
      host: str(c.host),
      model: lastModel,
    })),
    ...acp.map((c) => ({
      kind: "acp" as const,
      id: str(c.id),
      label: str(c.label, "ACP agent"),
      enabled: on(c.enabled),
      launchCommand: str(c.launchCommand),
    })),
    ...list(provider?.openAiCompatible).map((c) => ({
      kind: "openAiCompatible" as const,
      id: str(c.id),
      label: str(c.label, "OpenAI-compatible"),
      enabled: on(c.enabled),
      baseUrl: str(c.baseUrl),
      apiKey: str(c.apiKey),
      apiKeySaved: false,
      model: str(c.model),
    })),
  ].filter((b) => b.id);

  // The unified default, else the pre-unified trio it replaced ("ollama"
  // was the old singleton's sentinel id). Rust reconciles a dangling one.
  const defaultBackendId =
    str(defaultRef?.providerId) ||
    str(defaultRef?.acpId) ||
    (agent?.kind === "acp" ? str(agent.activeAcpId) : "") ||
    (provider?.activeId === "ollama"
      ? DEFAULT_OLLAMA_ID
      : str(provider?.activeId)) ||
    DEFAULT_OLLAMA_ID;
  return { backends, defaultBackendId };
}

const DEFAULT_OLLAMA_ID = "ollama-default";

// The built-in agents (Rust's `backend/presets.rs`; keep them in step).
// Each runs AI Leash's own adapter, shipped inside the app; its launch
// command names the adapter, and Rust runs it with the user's `node`.
// "Use AI Leash's adapter" off switches it to the vendor's own ACP server
// (`optOut`, editable there). Always listed in Settings > Agents: turned off,
// never deleted.
export const BUILTIN_AGENTS = [
  {
    id: "acp-preset-claude-code",
    adapter: "ai-leash:acp-claude",
    optOut: "npx -y @agentclientprotocol/claude-agent-acp@latest",
    adapterName: "AI Leash's Claude adapter, built on the Claude Agent SDK",
    optOutName: "the community Claude Code adapter",
  },
  {
    id: "acp-preset-github-copilot",
    adapter: "ai-leash:acp-copilot",
    optOut: "copilot --acp",
    adapterName: "AI Leash's Copilot adapter, built on the GitHub Copilot SDK",
    optOutName: "Copilot CLI's own ACP server",
  },
] as const;

/** The built-in agent with registry id `id`, if it is one. */
export function builtinAgent(id: string) {
  return BUILTIN_AGENTS.find((b) => b.id === id);
}

// What the old frontend added by default; the built-in agents are Rust's.
const ACP_PRESETS = [
  {
    id: "acp-preset-gemini",
    label: "Gemini CLI",
    launchCommand: "gemini --experimental-acp",
  },
];

// ---- Per-backend live data -------------------------------------------------

const HEALTH_REFRESH_MS = 5000;

/**
 * Whether `config` currently answers its connection check: `null` until the
 * first check lands, or for an agent program, which isn't checked. Polled only
 * while something is observing it (the open thread's backend).
 */
export function useBackendHealth(
  config: BackendConfig | undefined,
): boolean | null {
  const id = config?.id ?? "";
  const { data } = useQuery({
    queryKey: qk.backendHealth(id),
    queryFn: async () => {
      try {
        return await api.checkBackendConnection(id);
      } catch {
        return false;
      }
    },
    enabled: !!config && isUsable(config) && config.kind !== "acp",
    refetchInterval: HEALTH_REFRESH_MS,
  });
  return data ?? null;
}
