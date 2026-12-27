import { useEffect, useState } from "react";

/** What the computer says to `ask`, asked anew with every `ask`; null until it
 * has said, and when it can't. `about`: an answer about something else doesn't
 * count, while an older one about the same does until the next is there. */
export function useAnswer<T>(
  about: string,
  ask: (() => Promise<T>) | null,
): T | null {
  const [answer, setAnswer] = useState<{ about: string; is: T } | null>(null);
  useEffect(() => {
    if (!ask) return;
    let isStale = false;
    ask().then(
      (is) => {
        if (!isStale) setAnswer({ about, is });
      },
      // Asked again with the next connection.
      () => {},
    );
    return () => {
      isStale = true;
    };
  }, [about, ask]);
  return answer?.about === about ? answer.is : null;
}
