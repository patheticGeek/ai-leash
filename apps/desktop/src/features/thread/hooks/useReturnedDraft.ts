import { useEffect, useRef } from "react";
import {
  draftKeyForThread,
  type ReturnedDraft,
  returnDraft,
  showDraft,
} from "../../../lib/threadDraft";

// What the host didn't take goes back to the draft it was written in: to this
// box (`putBack`) if it still shows that, also when it's shown again, or else to
// the one that does. The returned function gives something back.
export function useReturnedDraft(
  threadId: string | null,
  putBack: (returned: ReturnedDraft) => void,
) {
  const key = draftKeyForThread(threadId);
  const latest = useRef(putBack);
  useEffect(() => {
    latest.current = putBack;
  });
  useEffect(
    () => showDraft(key, (returned) => latest.current(returned)),
    [key],
  );
  return (returned: ReturnedDraft) => returnDraft(key, returned);
}
