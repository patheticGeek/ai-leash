import type {
  AgentModels,
  ComposeOptions,
  ComposePick,
} from "@ai-leash/core/remote";
import { useCallback, useEffect, useRef, useState } from "react";
import type { ThreadHost } from "./host/threadHosts";

const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Who answers a thread and how, as the computer has it, and picking something
 * else. Null until it has said. */
export function useMessageOptions(
  { picks }: ThreadHost,
  threadId: string,
  { isOn, onError }: { isOn: boolean; onError: (message: string) => void },
) {
  const [options, setOptions] = useState<ComposeOptions | null>(null);
  const [models, setModels] = useState<AgentModels[] | null>(null);
  const [modelsError, setModelsError] = useState<string | null>(null);
  // Only the last answer asked for counts.
  const asked = useRef(0);
  // One after the other: each changes only a part of what's there.
  const lastPick = useRef<Promise<unknown>>(Promise.resolve());

  const read = useCallback(
    (isWriting = false) => {
      const turn = ++asked.current;
      picks.load(threadId, isWriting).then(
        (next) => {
          if (asked.current === turn) setOptions(next);
        },
        // Read again with the next connection; until then there's what there
        // was.
        () => {},
      );
    },
    [picks, threadId],
  );

  useEffect(() => {
    if (!isOn) return;
    const subscription = picks.subscribe(threadId, read);
    subscription.ready.then(
      () => read(),
      () => {},
    );
    return subscription.close;
  }, [picks, threadId, isOn, read]);

  const pick = (choice: ComposePick) => {
    const picked = lastPick.current.then(async () => {
      const turn = ++asked.current;
      const next = await picks.pick(threadId, choice);
      if (asked.current === turn) setOptions(next);
    });
    lastPick.current = picked.catch((e) => onError(messageOf(e)));
  };

  const loadModels = useCallback(() => {
    setModelsError(null);
    picks.loadModels(threadId).then(setModels, (e) => {
      setModelsError(messageOf(e));
    });
  }, [picks, threadId]);

  return { options, read, pick, models, modelsError, loadModels };
}
