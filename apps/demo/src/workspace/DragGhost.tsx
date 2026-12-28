// The script's drag of a nav panel row onto a message box, drawn from where
// the row is to where the box is. Without a nav panel (`narrow.ts`) it comes in
// from the left edge. Nothing when either isn't on screen.

import { DRAG_OVER_FROM, type ThreadDrag } from "@ai-leash/core/demo";
import { type DragPoint, ThreadDragGhost } from "@ai-leash/ui/demo";
import { type RefObject, useLayoutEffect, useState } from "react";
import { useIsNarrow } from "./narrow";
import type { Demo } from "./useDemo";

interface Path {
  from: DragPoint;
  to: DragPoint;
}

// Where a dragged row enters a window with no nav panel.
const EDGE = { left: 0, top: 120 };

function pathOf(
  mention: string,
  dock: HTMLElement | null,
  isNarrow: boolean,
): Path | null {
  const row = isNarrow
    ? EDGE
    : document
        .querySelector(`[data-row-id="${CSS.escape(mention)}"]`)
        ?.getBoundingClientRect();
  const box = dock?.querySelector("[role=textbox]")?.getBoundingClientRect();
  if (!row || !box) return null;
  return {
    from: { x: row.left, y: row.top },
    to: { x: box.left + box.width / 2, y: box.top + box.height / 3 },
  };
}

export function DragGhost({
  demo,
  drag,
  dock,
}: {
  demo: Demo;
  drag: ThreadDrag;
  dock: RefObject<HTMLDivElement | null>;
}) {
  const [path, setPath] = useState<Path | null>(null);
  const isNarrow = useIsNarrow();
  const { mention, at, ms } = drag;
  useLayoutEffect(
    () => setPath(pathOf(mention, dock.current, isNarrow)),
    [mention, dock, isNarrow],
  );
  return (
    path && (
      <ThreadDragGhost
        title={demo.shown.threads[mention].meta.title}
        {...path}
        durationMs={ms}
        arrivesAt={DRAG_OVER_FROM}
        elapsedMs={demo.position - at}
        isPaused={!demo.isPlaying}
      />
    )
  );
}
