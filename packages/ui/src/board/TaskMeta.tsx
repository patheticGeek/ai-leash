import { PRIORITY_LABELS } from "@ai-leash/core/board";
import type { BoardEpic, TaskPriority } from "@ai-leash/core/types";
import { Badge } from "@astryxdesign/core/Badge";
import { Token } from "@astryxdesign/core/Token";
import type { ComponentProps } from "react";
import { epicTokenColor } from "./taskColors";

// The kanban-board template's own use of the priority Badge.
const PRIORITY_BADGE = {
  urgent: "error",
  high: "orange",
  medium: "warning",
  low: "teal",
  unknown: "neutral",
} as const satisfies Record<
  TaskPriority,
  ComponentProps<typeof Badge>["variant"]
>;

export function PriorityBadge({ priority }: { priority: TaskPriority }) {
  return (
    <Badge
      label={PRIORITY_LABELS[priority]}
      variant={PRIORITY_BADGE[priority]}
    />
  );
}

// In place of its priority, which doesn't matter any more.
export const DroppedBadge = () => <Badge label="Dropped" variant="neutral" />;

export function EpicToken({
  epic,
  size = "sm",
}: {
  epic: BoardEpic;
  size?: "sm" | "md";
}) {
  return (
    <Token
      size={size}
      label={epic.title}
      color={epicTokenColor(epic)}
      description={`Epic: ${epic.title}`}
    />
  );
}
