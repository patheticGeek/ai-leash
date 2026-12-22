import { type RefObject, useCallback, useLayoutEffect, useRef } from "react";
import { COMPOSER_INSET_VAR } from "./composerInset";

// The composer's last measured height, carried across remounts (one per
// thread switch) so the transcript's first paint already leaves the right
// room for it, instead of starting at 0 and shifting the messages once it's
// measured. One per composer size: the main thread and a side thread
// (compact) are on screen together with composers of different heights, and
// sharing one value let each set the other's room.
const lastComposerHeight = { regular: 0, compact: 0 };

export interface ComposerInset {
  // Put on the transcript's box (`ThreadPanel`'s `transcriptRef`).
  transcriptRef: RefObject<HTMLDivElement | null>;
  // `ComposerView`'s `onHeightChange`.
  onComposerHeight: (height: number) => void;
}

// How much room the transcript leaves for the composer floating over its
// end. Set straight on the transcript's element as `COMPOSER_INSET_VAR`,
// which `ThreadTranscript` reads, not kept as state: the composer resizes as
// you type, and each change re-rendered the whole transcript.
export function useComposerInset(isCompact: boolean): ComposerInset {
  const transcriptRef = useRef<HTMLDivElement>(null);
  const kind = isCompact ? "compact" : "regular";
  // This panel's own composer height, re-applied after every render (a
  // re-mounted transcript element starts without the variable).
  const height = useRef(lastComposerHeight[kind]);
  const onComposerHeight = useCallback(
    (next: number) => {
      height.current = next;
      lastComposerHeight[kind] = next;
      transcriptRef.current?.style.setProperty(COMPOSER_INSET_VAR, `${next}px`);
    },
    [kind],
  );
  // The first paint leaves room for the last measured composer, before this
  // one measures itself.
  useLayoutEffect(() => {
    transcriptRef.current?.style.setProperty(
      COMPOSER_INSET_VAR,
      `${height.current}px`,
    );
  });
  return { transcriptRef, onComposerHeight };
}
