import { PRIORITY_LABELS } from "@ai-leash/core/board";
import { pullRequestLabel } from "@ai-leash/core/text";
import type { BoardEpic, TaskPriority } from "@ai-leash/core/types";
import { Badge } from "@astryxdesign/core/Badge";
import { Icon } from "@astryxdesign/core/Icon";
import { IconButton } from "@astryxdesign/core/IconButton";
import { Token } from "@astryxdesign/core/Token";
import * as stylex from "@stylexjs/stylex";
import { GitPullRequest, type LucideProps, MessageSquare } from "lucide-react";
import type { ComponentProps } from "react";
import { useUiHost } from "../host";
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

const typing = stylex.keyframes({
  "0%": { opacity: 0.25 },
  "30%": { opacity: 1 },
  "60%": { opacity: 0.25 },
  "100%": { opacity: 0.25 },
});

const styles = stylex.create({
  dot: {
    animationName: {
      default: typing,
      "@media (prefers-reduced-motion: reduce)": "none",
    },
    animationDuration: "1.2s",
    animationIterationCount: "infinite",
  },
  second: { animationDelay: "0.2s" },
  third: { animationDelay: "0.4s" },
});

// lucide's `MessageSquareMore`, whose dots light up one after the other.
function Typing(props: LucideProps) {
  return (
    <MessageSquare {...props}>
      <path d="M8 11h.01" {...stylex.props(styles.dot)} />
      <path d="M12 11h.01" {...stylex.props(styles.dot, styles.second)} />
      <path d="M16 11h.01" {...stylex.props(styles.dot, styles.third)} />
    </MessageSquare>
  );
}

// The icon of a card's thread button: someone typing while a thread is working,
// which the card's own name says too.
export function ThreadIcon({
  isWorking,
  size,
}: {
  isWorking: boolean;
  size: "sm" | "md";
}) {
  return <Icon icon={isWorking ? Typing : MessageSquare} size={size} />;
}

// Opens a task's pull request, among the buttons at the end of its card. Like
// them it's the mouse's: the card's menu has it too.
export function PullRequestButton({
  url,
  size = "sm",
  hasTooltip = false,
}: {
  url: string;
  size?: "sm" | "lg";
  hasTooltip?: boolean;
}) {
  const { openExternal } = useUiHost();
  const label = pullRequestLabel(url);
  return (
    <IconButton
      variant="ghost"
      size={size}
      tabIndex={-1}
      label={`Open ${label}`}
      tooltip={hasTooltip ? label : undefined}
      icon={<Icon icon={GitPullRequest} size={size === "lg" ? "md" : "sm"} />}
      onClick={() => openExternal(url)}
    />
  );
}
