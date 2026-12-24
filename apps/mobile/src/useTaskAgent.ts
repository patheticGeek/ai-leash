import {
  type ComposePick,
  readTaskAgent,
  writeTaskAgent,
} from "@ai-leash/core/remote";
import type { TaskAgentSettings, TaskSize } from "@ai-leash/core/types";
import type { TaskAgentPicks } from "@ai-leash/ui/mobile";
import { useCallback } from "react";
import type { ThreadHost } from "./host/threadHosts";
import { useAnswer, useModels } from "./useAnswer";

/** `agentId`: who it would be now, set for the task or not. */
function withPick(
  agent: TaskAgentSettings,
  agentId: string | undefined,
  pick: ComposePick,
) {
  const { model, effort, mode, permission } = writeTaskAgent(agent);
  const isNamed = pick.agent !== undefined;
  // Another agent begins with its own defaults, and one that's picked without a
  // model with its own.
  const isOther = isNamed && pick.agent !== agentId;
  return readTaskAgent({
    agent: agent.modelBackendId ?? undefined,
    permission,
    ...(isOther ? {} : { effort, mode }),
    ...(isNamed ? {} : { model }),
    ...pick,
  });
}

/** Who works on a task, picked before it starts. */
export function useTaskAgent({
  host,
  isOn,
  agent,
  size,
  areModelsOpen,
  onChange,
}: {
  host: ThreadHost;
  /** It can be asked. */
  isOn: boolean;
  /** What's set for it. Null until that's known. */
  agent: TaskAgentSettings | null;
  /** Has a say in the effort. */
  size: TaskSize | null;
  areModelsOpen: boolean;
  onChange: (agent: TaskAgentSettings) => void;
}): TaskAgentPicks {
  const { tasks, newThreadPicks } = host;
  const picked = agent && JSON.stringify(agent);
  const ask = useCallback(
    () => tasks.loadOptions(JSON.parse(picked ?? "{}"), size),
    [tasks, picked, size],
  );
  const { answer, error, reload } = useAnswer(
    "",
    isOn && picked !== null ? ask : null,
  );
  const { models, modelsError, loadModels } = useModels(
    newThreadPicks.loadModels,
    isOn && areModelsOpen,
  );
  return {
    agent: agent ?? {},
    options: agent && answer,
    error,
    onReload: reload,
    onPick: (pick) => onChange(withPick(agent ?? {}, answer?.agent.id, pick)),
    onReset: () => onChange({}),
    models,
    modelsError,
    onReloadModels: loadModels,
  };
}
