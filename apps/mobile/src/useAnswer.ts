import type { AgentModels } from "@ai-leash/core/remote";
import { useCallback, useEffect, useState } from "react";
import { codeOf, messageOf } from "./errors";

/** What the computer says to `ask`, asked anew with every `ask`; null until it
 * has said, and when it can't. `about`: an answer about something else doesn't
 * count, while an older one about the same does until the next is there.
 * `version`: asked anew with another one too. */
export function useAnswer<T>(
  about: string,
  ask: (() => Promise<T>) | null,
  version = "",
) {
  const [answer, setAnswer] = useState<{ about: string; is: T } | null>(null);
  const [error, setError] = useState<{
    about: string;
    is: string;
    code?: string;
  } | null>(null);
  const [tries, setTries] = useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `tries` and `version` ask again
  useEffect(() => {
    if (!ask) return;
    let isStale = false;
    ask().then(
      (is) => {
        if (isStale) return;
        setAnswer({ about, is });
        setError(null);
      },
      // Asked again with the next connection.
      (e) => {
        if (!isStale) {
          setError({ about, is: messageOf(e), code: codeOf(e) });
        }
      },
    );
    return () => {
      isStale = true;
    };
  }, [about, ask, tries, version]);
  return {
    answer: answer?.about === about ? answer.is : null,
    /** Why there's none, or none newer. */
    error: error?.about === about ? error.is : null,
    /** The computer's code for that, if it answered. */
    errorCode: error?.about === about ? error.code : undefined,
    reload: () => {
      setError(null);
      setTries((n) => n + 1);
    },
  };
}

/** Read each time they're looked at: the computer's agents may have others by
 * now. */
export function useModels(load: () => Promise<AgentModels[]>, isOpen: boolean) {
  const [models, setModels] = useState<AgentModels[] | null>(null);
  const [modelsError, setModelsError] = useState<string | null>(null);
  const loadModels = useCallback(() => {
    setModelsError(null);
    load().then(setModels, (e) => {
      setModelsError(messageOf(e));
    });
  }, [load]);
  useEffect(() => {
    if (isOpen) loadModels();
  }, [isOpen, loadModels]);
  return { models, modelsError, loadModels };
}
