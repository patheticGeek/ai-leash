import { COMPOSER, useTopic } from "@ai-leash/client/topics";
import type {
  ComposerOptions,
  ComposerParams,
  TaskSize,
  ThreadPick,
} from "@ai-leash/core/types";
import type { TaskAgentPicks } from "@ai-leash/ui/mobile";
import { useState } from "react";
import type { ComputerHost } from "./link/computerHosts";
import { useModels } from "./useModels";

/** `agentId`: who it would be now, picked or not. */
function withPick(
  agent: ThreadPick,
  agentId: string | undefined,
  picked: ThreadPick,
): ThreadPick {
  const isNamed = picked.agent !== undefined;
  // Another agent begins with its own defaults, and one that's picked without a
  // model with its own.
  const isOther = isNamed && picked.agent !== agentId;
  const { model, effort, mode, ...kept } = agent;
  return {
    ...kept,
    ...(isOther ? {} : { effort, mode }),
    ...(isNamed ? {} : { model }),
    ...picked,
  };
}

/** Who works on a task, picked before it starts. */
export function useTaskAgent({
  computer,
  isOn,
  agent,
  saved,
  size,
  areModelsOpen,
  onChange,
}: {
  computer: ComputerHost;
  /** It can be asked. */
  isOn: boolean;
  /** What's picked. Null until that's known. */
  agent: ThreadPick | null;
  /** What's set for the task, when `agent` is only what's picked as it starts:
   * that counts for the rest. */
  saved?: ThreadPick;
  /** Has a say in the effort. */
  size: TaskSize | undefined;
  areModelsOpen: boolean;
  onChange: (agent: ThreadPick) => void;
}): TaskAgentPicks {
  const isStart = saved !== undefined;
  const params: ComposerParams | null =
    isOn && agent
      ? {
          task: { size, pick: isStart ? saved : agent },
          ...(isStart ? { pick: agent } : {}),
        }
      : null;
  const composer = useTopic(computer.topics, COMPOSER, params);
  // What was last told stays until what's told of another pick is there.
  const [last, setLast] = useState<ComposerOptions | null>(null);
  const told = composer.value?.options;
  if (told && told !== last) setLast(told);
  else if (!agent && last) setLast(null);
  const options = agent ? (told ?? last) : null;
  return {
    // As the labels have it: what isn't set for it says so.
    agent: { ...saved, ...agent },
    options,
    error: composer.error?.message ?? null,
    onReload: composer.retry,
    onPick: (pick) => onChange(withPick(agent ?? {}, options?.agent.id, pick)),
    // What's set for the task stays under a start's picks.
    onReset:
      saved && Object.values(saved).some(Boolean)
        ? undefined
        : () => onChange({}),
    ...useModels(computer, isOn && areModelsOpen),
  };
}
