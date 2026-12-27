import { HostCallError } from "@ai-leash/core/host";
import { useEffect, useRef, useState } from "react";
import { explain } from "./errors";

/** What `read` gets from the computer, read anew whenever it or `version` is
 * another, and with `reload`. What was last read about the same `about` stays
 * until the next is there. Null `read`: nothing is read. */
export function useRead<T>(
  about: string,
  read: (() => Promise<T>) | null,
  version = 0,
) {
  const [told, setTold] = useState<{
    about: string;
    value?: T;
    error?: string;
    code?: string;
  } | null>(null);
  const [tries, setTries] = useState(0);
  const [reading, setReading] = useState(0);
  // Which read was begun last, and which one's answer is kept: an older one's
  // that comes later is dropped, while any newer than that shows.
  const begun = useRef(0);
  const kept = useRef(0);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `version` and `tries` read again
  useEffect(() => {
    if (!read) return;
    const turn = ++begun.current;
    const isLate = () => {
      setReading((n) => n - 1);
      if (turn < kept.current) return true;
      kept.current = turn;
      return false;
    };
    setReading((n) => n + 1);
    read().then(
      (value) => {
        if (!isLate()) setTold({ about, value });
      },
      (e) => {
        if (isLate()) return;
        const error = explain(e);
        const code = e instanceof HostCallError ? e.code : undefined;
        setTold((was) => ({
          about,
          value: was?.about === about ? was.value : undefined,
          error,
          code,
        }));
      },
    );
  }, [about, read, version, tries]);

  const current = told?.about === about ? told : null;
  return {
    value: current?.value,
    /** Why there's none, or none newer. */
    error: current?.error ?? null,
    /** The host's word for it. */
    code: current?.code,
    reload: () => setTries((n) => n + 1),
    isReading: reading > 0,
  };
}
