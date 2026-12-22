import { VStack } from "@astryxdesign/core/Stack";
import * as stylex from "@stylexjs/stylex";
import { type ReactNode, type RefObject, useEffect } from "react";
import { promptScopeProps, trackPlace } from "./promptFocus";
import { transcriptWidthStyles } from "./transcriptWidth.stylex";

const styles = stylex.create({
  // The floating composer is positioned against this, so it's as wide as
  // the panel, not whatever holds it.
  panel: { position: "relative", height: "100%" },
  // The new-thread landing scrolls if the window is too short for it.
  landing: { overflowY: "auto" },
  // The `ai-thread-landing` template's 720 column (`maxWidth` prop), centred
  // vertically — auto margins rather than `justify-content: center`, so a
  // column taller than the panel scrolls from its top instead of clipping.
  column: { width: "100%", marginBlock: "auto" },
  // Once the thread has started the column wrapper drops out of layout,
  // leaving the transcript and composer stacked in `panel`.
  contents: { display: "contents" },
  transcript: {
    position: "relative",
    flex: 1,
    minHeight: 0,
    overflow: "hidden",
  },
});

export interface ThreadPanelProps {
  // No message sent yet: the centred landing instead of the transcript with
  // the composer pinned over its end.
  isNewThread: boolean;
  // A narrow column (a side thread, the board's project thread).
  isCompact?: boolean;
  // The user's transcript width.
  width?: keyof typeof transcriptWidthStyles;
  // The landing's heading (`NewThreadHero`).
  hero?: ReactNode;
  // `ThreadTranscript`, and what sits over it (`QuoteSelection`).
  transcript: ReactNode;
  // The transcript's box, for `useComposerInset` and a text selection's root.
  transcriptRef?: RefObject<HTMLDivElement | null>;
  // `ComposerView`, `isFloating` once the thread has started.
  composer: ReactNode;
  // Under the landing's composer (`StartsWithRow`).
  footer?: ReactNode;
}

// A whole thread: its transcript with the composer floating over the end, or
// before the first message the new-thread landing. The composer sits at the
// same place in the tree in both, so it isn't remounted — and its draft and
// open menus aren't lost — when the first message flips one to the other.
export default function ThreadPanel({
  isNewThread,
  isCompact = false,
  width = "md",
  hero,
  transcript,
  transcriptRef,
  composer,
  footer,
}: ThreadPanelProps) {
  // At SM and MD a new thread keeps its 720 px landing column; wider widths
  // widen it to match.
  const isLandingColumn = isCompact || width === "sm" || width === "md";
  useEffect(() => trackPlace(document), []);
  return (
    <VStack
      {...promptScopeProps}
      padding={isNewThread ? 6 : undefined}
      hAlign={isNewThread ? "center" : undefined}
      xstyle={[styles.panel, isNewThread && styles.landing]}
    >
      <VStack
        gap={isNewThread ? 8 : undefined}
        maxWidth={isNewThread && isLandingColumn ? 720 : undefined}
        xstyle={[
          isNewThread ? styles.column : styles.contents,
          isNewThread && !isLandingColumn && transcriptWidthStyles[width],
        ]}
      >
        {isNewThread ? (
          hero
        ) : (
          <VStack ref={transcriptRef} xstyle={styles.transcript}>
            {transcript}
          </VStack>
        )}
        {composer}
        {isNewThread && footer}
      </VStack>
    </VStack>
  );
}
