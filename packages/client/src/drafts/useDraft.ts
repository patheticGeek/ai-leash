import type { Draft, DraftOf } from "@ai-leash/core/host";
import { useCallback, useEffect, useMemo, useSyncExternalStore } from "react";
import { type Drafts, draftKeyOf, draftOfKey } from "./drafts";

/** A message box's draft, as it's written here or elsewhere. */
export function useDraft(drafts: Drafts, of: DraftOf): Draft {
  const key = draftKeyOf(of);
  // The same for as long as it's the same box, whatever `of` is made of.
  const box = useMemo(() => draftOfKey(key), [key]);
  useEffect(() => drafts.follow(box), [drafts, box]);
  const subscribe = useCallback(
    (listener: () => void) => drafts.subscribe(box, listener),
    [drafts, box],
  );
  return useSyncExternalStore(subscribe, () => drafts.read(box));
}
