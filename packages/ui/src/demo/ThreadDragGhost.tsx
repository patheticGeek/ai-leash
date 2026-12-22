import { Card } from "@astryxdesign/core/Card";
import { HStack } from "@astryxdesign/core/HStack";
import { Icon } from "@astryxdesign/core/Icon";
import { Text } from "@astryxdesign/core/Text";
import { spacingVars } from "@astryxdesign/core/theme/tokens.stylex";
import * as stylex from "@stylexjs/stylex";
import { MousePointer2 } from "lucide-react";
import { useEffect, useRef } from "react";

const styles = stylex.create({
  ghost: {
    position: "fixed",
    insetBlockStart: 0,
    insetInlineStart: 0,
    zIndex: 1000,
    pointerEvents: "none",
    // Shown by its animation only.
    opacity: 0,
  },
  row: { width: `calc(${spacingVars["--spacing-12"]} * 4)` },
  // Over the row's corner, where a hand would hold it.
  pointer: {
    position: "absolute",
    insetBlockStart: "55%",
    insetInlineStart: spacingVars["--spacing-10"],
  },
});

export interface DragPoint {
  x: number;
  y: number;
}

export interface ThreadDragGhostProps {
  // The dragged thread's title.
  title: string;
  // Where the ghost's top left corner starts and is dropped, in the window.
  from: DragPoint;
  to: DragPoint;
  // How long the drag takes, and the part of it that is the way there.
  durationMs: number;
  arrivesAt: number;
  // How far in it is as it's first shown.
  elapsedMs?: number;
  isPaused?: boolean;
}

// A nav panel row on its way to the message box, with the pointer that drags
// it. In the app the browser draws both; a script has neither. It's only a
// picture: what the drop does is the scene's.
export function ThreadDragGhost({
  title,
  from,
  to,
  durationMs,
  arrivesAt,
  elapsedMs = 0,
  isPaused = false,
}: ThreadDragGhostProps) {
  const ref = useRef<HTMLDivElement>(null);
  const animation = useRef<Animation | null>(null);
  // Where the drag stood when it was first drawn; it runs by itself from there.
  const startedAt = useRef(elapsedMs);

  const { x: fromX, y: fromY } = from;
  const { x: toX, y: toY } = to;
  useEffect(() => {
    const start = `translate(${fromX}px, ${fromY}px)`;
    const end = `translate(${toX}px, ${toY}px)`;
    const running = ref.current?.animate(
      [
        { transform: start, opacity: 0 },
        { transform: start, opacity: 1, offset: 0.1 },
        { transform: start, opacity: 1, offset: 0.18, easing: "ease-in-out" },
        { transform: end, opacity: 1, offset: arrivesAt },
        { transform: end, opacity: 1, offset: 0.92 },
        { transform: end, opacity: 0 },
      ],
      { duration: durationMs, fill: "both" },
    );
    if (!running) return;
    running.currentTime = startedAt.current;
    animation.current = running;
    return () => running.cancel();
  }, [fromX, fromY, toX, toY, durationMs, arrivesAt]);

  useEffect(() => {
    if (isPaused) animation.current?.pause();
    else animation.current?.play();
  }, [isPaused]);

  return (
    <HStack ref={ref} aria-hidden xstyle={styles.ghost}>
      <Card padding={0} elevation="med" xstyle={styles.row}>
        <HStack paddingInline={3} paddingBlock={1.5} vAlign="center">
          <Text weight="medium" maxLines={1} hasTruncateTooltip={false}>
            {title}
          </Text>
        </HStack>
      </Card>
      <HStack as="span" xstyle={styles.pointer}>
        <Icon
          icon={MousePointer2}
          size="md"
          color="primary"
          fill="currentColor"
        />
      </HStack>
    </HStack>
  );
}
