import { AGENTS, COMPOSER, useTopic } from "@ai-leash/client/topics";
import type { PickParams, ThreadPick } from "@ai-leash/core/types";
import { useEffect, useRef } from "react";
import { explain } from "./errors";
import type { ComputerHost } from "./link/computerHosts";

type Change = Omit<PickParams, "threadId">;

/** What to change for the user's `pick`, where `agent` answers. What's picked
 * is that agent's: unless the thread names it (`isNamed`), it's named along, as
 * another could answer once the settings change. Another agent starts from its
 * own: what's picked for this one means nothing to it. */
export function changeFor(
  { permission, ...pick }: ThreadPick,
  agent: string,
  isNamed: boolean,
): Change {
  if (permission) return { permission };
  const { agent: next = agent, model } = pick;
  if (next !== agent) {
    return { agent: next, model: model ?? null, effort: null, mode: null };
  }
  return { ...pick, agent: isNamed ? undefined : agent };
}

/** Who answers a thread and how, what waits there, and picking something
 * else. */
export function useMessageOptions(
  { host, topics }: ComputerHost,
  threadId: string,
  {
    isOn,
    isAgentNamed,
    isPickingModel,
    onError,
  }: {
    isOn: boolean;
    isAgentNamed: boolean;
    isPickingModel: boolean;
    onError: (message: string) => void;
  },
) {
  const composer = useTopic(topics, COMPOSER, isOn ? { threadId } : null).value;
  const agents = useTopic(topics, AGENTS, isPickingModel ? {} : null);
  // One after the other: each changes only a part of what's there.
  const lastPick = useRef<Promise<unknown>>(Promise.resolve());

  // They may have others by now. The topic tells.
  useEffect(() => {
    if (isPickingModel) {
      host.request("agents.refresh_models", {}).catch(() => {});
    }
  }, [host, isPickingModel]);

  const options = composer?.options ?? null;
  return {
    options,
    queue: composer?.queue ?? [],
    models: agents.value?.agents ?? null,
    modelsError: agents.error?.message ?? null,
    onReloadModels: agents.retry,
    onPick: (pick: ThreadPick) => {
      if (!options) return;
      const change = changeFor(pick, options.agent.id, isAgentNamed);
      lastPick.current = lastPick.current
        .then(() => host.request("threads.pick", { threadId, ...change }))
        .catch((e) => onError(explain(e)));
    },
    /** Resolves once the computer has what was picked so far. */
    picked: () => lastPick.current,
  };
}
