import {
  type DraftContent,
  type Drafts,
  draftKeyOf,
  draftOfKey,
  isEmptyDraft,
} from "@ai-leash/core/host";
import type { DraftOf } from "@ai-leash/core/types";
import { useCallback, useEffect, useMemo, useSyncExternalStore } from "react";

/** What's in a message box, as it's written here or on another device. Without
 * `isFollowed` only what's here: the host may not tell this device. */
export function useDraft(
  drafts: Drafts,
  of: DraftOf,
  { isFollowed = true }: { isFollowed?: boolean } = {},
): DraftContent {
  const key = draftKeyOf(of);
  // The same for as long as it's the same box, whatever `of` is made of.
  const box = useMemo(() => draftOfKey(key), [key]);
  useEffect(() => {
    if (isFollowed) return drafts.follow(box);
  }, [drafts, box, isFollowed]);
  const subscribe = useCallback(
    (listener: () => void) => drafts.subscribe(box, listener),
    [drafts, box],
  );
  return useSyncExternalStore(subscribe, () => drafts.read(box));
}

/** Puts what couldn't be sent back in the box it was written in, before what
 * was typed there since. */
export function giveBack(drafts: Drafts, of: DraftOf, returned: DraftContent) {
  if (isEmptyDraft(returned)) return;
  const { text, attachments } = returned;
  drafts.change(of, (typed) => ({
    ...typed,
    text: [text, typed.text].filter(Boolean).join("\n\n"),
    attachments: [...attachments, ...typed.attachments],
  }));
}
