import type {
  BackendConfig,
  BackendRegistry,
  ModelSummary,
} from "@ai-leash/core/types";
import { isUsable } from "@ai-leash/core/workspace";
import { useQueries, useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { queryClient } from "../lib/queryClient";
import { api } from "../lib/tauriApi";
import { useTauriEvent } from "../lib/useTauriEvent";
import { qk } from "./keys";

// Every kind of backend that can answer a thread, and what each one can do —
// the frontend counterpart of Rust's `Backend` trait and `Capabilities`
// (`crates/core/src/backend/mod.rs`). This table is the one place a kind's
// abilities are written down: thread code asks `caps`, never which kind it
// has (see `features/thread/threadBackend.ts` for the operations).
export type BackendKind = BackendConfig["kind"];

export interface BackendCapabilities {
  // The model picker lists this backend's models.
  modelListing: boolean;
  // No model list: the user types a model id instead.
  freeTextModel: boolean;
  // Runs its own agent loop (and history) in a subprocess — ACP.
  ownsAgentLoop: boolean;
  // "Retry" on the last message re-runs the turn.
  retry: boolean;
  // "/compact" summarizes the thread.
  compaction: boolean;
  // Offers a reasoning-effort picker (options come from the agent itself).
  effortPicker: boolean;
  // Connects ahead of the first message, so a failed resume shows before
  // anything is typed.
  warmup: boolean;
  // Checked for reachability while a thread uses it.
  healthCheck: boolean;
}

export const BACKEND_CAPABILITIES: Record<BackendKind, BackendCapabilities> = {
  ollama: {
    modelListing: true,
    freeTextModel: false,
    ownsAgentLoop: false,
    retry: true,
    compaction: true,
    effortPicker: false,
    warmup: false,
    healthCheck: true,
  },
  openAiCompatible: {
    modelListing: false,
    freeTextModel: true,
    ownsAgentLoop: false,
    retry: true,
    compaction: true,
    effortPicker: false,
    warmup: false,
    healthCheck: true,
  },
  acp: {
    modelListing: true,
    freeTextModel: false,
    ownsAgentLoop: true,
    retry: false,
    compaction: false,
    effortPicker: true,
    warmup: true,
    healthCheck: false,
  },
};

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

/** Loads the registry before the first render. */
export async function bootBackends(): Promise<void> {
  applyRegistry(await api.getBackends());
}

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

// ---- Per-backend live data -------------------------------------------------

// A model list has no push channel to invalidate on — models are pulled and
// removed outside this app — so polling is the only way to notice a change.
// Editing or deleting the backend invalidates/removes it right away. Once a
// minute is enough for a list that changes when you pull a model, and
// spares every backend a request (and the app a re-render) every few seconds.
const MODELS_REFRESH_MS = 60_000;
const HEALTH_REFRESH_MS = 5000;

const NO_MODELS: ModelSummary[] = [];

/**
 * Every enabled native backend's own model list, keyed by backend id (one
 * without a model list, or that is unreachable, maps to `[]`). An ACP
 * agent's models come from the ACP catalog instead. Also called from
 * `App.tsx`, an always-mounted subscriber that keeps the cache warm across
 * `CenterPanel`'s per-thread remounts.
 */
export function useBackendModels(): Record<string, ModelSummary[]> {
  const backends = useBackends();
  const listed = useMemo(
    () =>
      backends.filter(
        (b) =>
          isUsable(b) &&
          b.kind !== "acp" &&
          BACKEND_CAPABILITIES[b.kind].modelListing,
      ),
    [backends],
  );
  return useQueries({
    queries: listed.map((b) => ({
      queryKey: qk.backendModels(b.id),
      queryFn: async () => {
        try {
          return await api.listBackendModels(b.id);
        } catch {
          return NO_MODELS;
        }
      },
      refetchInterval: MODELS_REFRESH_MS,
    })),
    combine: (results) =>
      Object.fromEntries(
        listed.map((b, i) => [b.id, results[i]?.data ?? NO_MODELS]),
      ),
  });
}

/**
 * Whether `model` on native backend `backendId` accepts images: null until
 * known, and always for an ACP agent (#75 handles those) or an
 * OpenAI-compatible host that hasn't yet refused one (Rust learns it from
 * the refusal, then sends images as path lines). Asked only while
 * `enabled` (images are attached), and again each time it turns on.
 */
export function useModelVision(
  backendId: string,
  model: string,
  enabled: boolean,
): boolean | null {
  const { data } = useQuery({
    queryKey: qk.modelVision(backendId, model),
    queryFn: async () => {
      try {
        return await api.modelSupportsVision(backendId, model);
      } catch {
        return null;
      }
    },
    enabled: enabled && !!backendId && !!model,
    staleTime: 0,
  });
  return data ?? null;
}

/**
 * Whether `config` currently answers its connection check: `null` until the
 * first check lands, or for a backend that isn't checked. Polled only while
 * something is observing it (the open thread's backend).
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
    enabled:
      !!config &&
      isUsable(config) &&
      BACKEND_CAPABILITIES[config.kind].healthCheck,
    refetchInterval: HEALTH_REFRESH_MS,
  });
  return data ?? null;
}
