import type {
  ComposerOptions,
  Permission,
  QueuedMessage,
} from "@ai-leash/core/types";
import { useEffect, useRef, useState } from "react";
import {
  unreachableMessage,
  useAgentConfigs,
  useIsReachable,
} from "../../../data/agentSettings";
import { useAgents } from "../../../data/agents";
import { useComposer, withPicked } from "../../../data/composer";
import { useThreadRow } from "../../../data/threads";
import {
  modelRows,
  optionKey,
  parseOptionKey,
} from "../../../lib/agentOptions";
import { type PickChange, useAppStore } from "../../../store";

const NO_QUEUE: QueuedMessage[] = [];

// What the model picker's button says.
function labelOf(
  options: ComposerOptions | undefined,
  hasAgent: boolean,
  takesAnyModel: boolean,
): string {
  if (!options) return "";
  if (!hasAgent) return "select agent";
  const { agent, model, modelName } = options;
  // Its model is in the box beside it.
  if (takesAnyModel) return agent.name;
  // Never the name of the app's own agent, as if that were a model.
  return modelName ?? model ?? (agent.isExternal ? agent.name : "select model");
}

// Who answers one thread and what's picked there, as its message box shows it,
// and the messages that wait. All of it is the host's (`data/composer.ts`,
// `crates/core/src/thread/composer.rs`): what's picked here shows at once, and
// goes to it. See `docs/features/threads.md` for what "agent" means here.
export function useThread(
  threadId: string | null,
  setError: (message: string | null) => void,
) {
  const agents = useAgents();
  const configs = useAgentConfigs();
  const row = useThreadRow(threadId);
  const projectId = useAppStore((s) => s.projectId) ?? undefined;
  const draftPick = useAppStore((s) => s.draft?.pick);
  const change = useAppStore((s) =>
    threadId ? s.pickChanges[threadId] : undefined,
  );
  const changePick = useAppStore((s) => s.changePick);
  const pickForDraft = useAppStore((s) => s.pickForDraft);
  const state = useComposer(
    threadId ? { threadId } : { projectId, pick: draftPick },
  );
  const options =
    state && withPicked(state.options, threadId ? change : draftPick, agents);
  const agentId = options?.agent.id ?? "";
  const name = options?.agent.name ?? "";
  const model = options?.model;
  const config = configs.find((c) => c.id === agentId);

  const pick = (change: PickChange) =>
    threadId ? changePick(threadId, change) : pickForDraft(change);
  // What's picked is the agent's: without a name, it could be another's once
  // the settings change.
  const hasAgent = !!(threadId ? row?.pick : draftPick)?.agent;
  const pickOfAgent = (change: PickChange) =>
    pick(hasAgent ? change : { agent: agentId, ...change });

  // Whether the server it talks to answers, for the app's own agent.
  const isReachable = useIsReachable(config);
  const unreachable =
    config && isReachable === false ? unreachableMessage(config) : null;
  // Only on a change: this effect runs again when a hidden thread is shown
  // (`pauseWhenHidden`), and mustn't clear an error that landed meanwhile.
  const reported = useRef<{
    message: string | null;
    setError: typeof setError;
  } | null>(null);
  useEffect(() => {
    const last = reported.current;
    // Being reachable is only news after it wasn't: the banner may be about
    // something else.
    if (unreachable === null && !last?.message) return;
    if (last?.message === unreachable && last.setError === setError) return;
    reported.current = { message: unreachable, setError };
    setError(unreachable);
  }, [unreachable, setError]);

  // Why nothing can be sent with what's picked, for the error banner and the
  // model picker. That can still change while the agent says what it has, and
  // for one that isn't there it says too little.
  const blocked =
    unreachable || options?.isLoading ? null : (options?.blocked ?? null);
  useEffect(() => {
    if (!blocked) return;
    setError(blocked);
    return () => setError(null);
  }, [blocked, setError]);

  // Every agent in one picker, under its name.
  const modelOptions = modelRows(agents, configs);
  const modelKey = optionKey(agentId, model ?? null);
  const takesAnyModel = agents.some((a) => a.id === agentId && a.takesAnyModel);
  // An empty box means the agent's own model, which isn't put in it: the user is
  // about to type.
  const [isModelIdEmpty, setModelIdEmpty] = useState(false);

  return {
    // Undefined until the host has told them.
    options,
    queue: state?.queue ?? NO_QUEUE,
    isReady: options !== undefined && options.blocked === undefined,
    blocked,
    modelOptions,
    modelKey: modelOptions.some((o) => o.key === modelKey)
      ? modelKey
      : optionKey(agentId, null),
    modelLabel: labelOf(options, config !== undefined, takesAnyModel),
    // The text of the box for one, with an agent that doesn't list its models.
    modelId: takesAnyModel ? (isModelIdEmpty ? "" : (model ?? "")) : null,
    imagesRefused: options?.refusesImages
      ? `${name} doesn't accept images.`
      : null,
    selectModelRow: (key: string) => {
      const [agent, model] = parseOptionKey(key);
      setModelIdEmpty(false);
      // Another agent starts from its own: what's picked for this one means
      // nothing to it.
      if (agent !== agentId) pick({ agent, model, effort: null, mode: null });
      else if (model !== null) pickOfAgent({ model });
    },
    setModelId: (id: string) => {
      setModelIdEmpty(id === "");
      pickOfAgent({ model: id || null });
    },
    selectEffort: (effort: string) => pickOfAgent({ effort }),
    selectMode: (mode: string) => pickOfAgent({ mode }),
    selectPermission: (permission: Permission) => pick({ permission }),
  };
}

export type ThreadControls = ReturnType<typeof useThread>;
