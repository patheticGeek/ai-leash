import type {
  Agent,
  Choices,
  ComposerEvent,
  ComposerOptions,
  ComposerParams,
  ComposerState,
  PickParams,
} from "@ai-leash/core/types";
import { keepPreviousData, skipToken, useQuery } from "@tanstack/react-query";
import { useEffect } from "react";
import { host } from "../lib/host";
import { queryClient } from "../lib/queryClient";
import { qk } from "./keys";
import { threadMade } from "./threads";

// The message box of a thread, or of a new one, as the host tells of it: who
// answers, what can be picked, and the queue. What's kept here is there at once
// when the thread is shown again.

function applied(state: ComposerState, event: ComposerEvent): ComposerState {
  switch (event.type) {
    case "options":
      return { ...state, options: event.options };
    case "queue":
      return { ...state, queue: event.queue };
    default:
      return state;
  }
}

function follow(params: ComposerParams, onTold?: () => void): () => void {
  const queryKey = qk.composer(params);
  return host.subscribe("composer", params, {
    onState: (state) => {
      queryClient.setQueryData(queryKey, state);
      onTold?.();
    },
    onEvents: (events) =>
      queryClient.setQueryData<ComposerState>(
        queryKey,
        (state) => state && events.reduce(applied, state),
      ),
    onError: (error) => {
      console.error(error);
      onTold?.();
    },
  });
}

/** Has a message box's state there before it's shown. */
export function loadComposer(params: ComposerParams): Promise<void> {
  return new Promise((resolve) => {
    const stop = follow(params, () => {
      resolve();
      queueMicrotask(() => stop());
    });
  });
}

/** Follows a message box for as long as it's on screen. Undefined until the
 * host has told of it. */
export function useComposer(params: ComposerParams): ComposerState | undefined {
  const key = JSON.stringify(params);
  useEffect(() => {
    const params: ComposerParams = JSON.parse(key);
    let isOver = false;
    let stop = () => {};
    // The host may still be starting it.
    threadMade(params.threadId ?? "").then(
      () => {
        if (!isOver) stop = follow(params);
      },
      () => {},
    );
    return () => {
      isOver = true;
      stop();
    };
  }, [key]);
  const { data } = useQuery<ComposerState>({
    queryKey: qk.composer(params),
    queryFn: skipToken,
    gcTime: Number.POSITIVE_INFINITY,
    placeholderData: keepPreviousData,
  });
  return data;
}

type Picked = Omit<PickParams, "threadId">;

const withValue = (
  choices: Choices | undefined,
  value: string | null | undefined,
): Choices | undefined => (choices && value ? { ...choices, value } : choices);

/** A message box's options with what was just picked, before the host has it. */
export function withPicked(
  told: ComposerOptions,
  picked: Picked | undefined,
  agents: readonly Agent[],
): ComposerOptions {
  if (!picked) return told;
  const { agent = told.agent.id, effort, mode, permission } = picked;
  const offered = agents.find((a) => a.id === agent);
  let options = told;
  if (offered && agent !== told.agent.id) {
    const { id, name, isExternal, defaultModel } = offered;
    options = {
      agent: { id, name, isExternal },
      model: defaultModel,
      effort: offered.effort,
      mode: offered.mode,
      permission: told.permission,
    };
  }
  const model = picked.model ?? options.model;
  const modelName =
    model === told.model && options === told
      ? told.modelName
      : offered?.models.find((m) => m.value === model)?.name;
  return {
    ...options,
    model,
    modelName,
    effort: withValue(options.effort, effort),
    mode: withValue(options.mode, mode),
    permission: options.mode ? undefined : (permission ?? options.permission),
  };
}
