import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { Icon, useIcon } from "@astryxdesign/core/Icon";
import { IconButton } from "@astryxdesign/core/IconButton";
import { MoreMenu } from "@astryxdesign/core/MoreMenu";
import { HStack, StackItem, VStack } from "@astryxdesign/core/Stack";
import { StatusDot } from "@astryxdesign/core/StatusDot";
import { Text } from "@astryxdesign/core/Text";
import { Tooltip } from "@astryxdesign/core/Tooltip";
import {
  borderVars,
  colorVars,
  radiusVars,
} from "@astryxdesign/core/theme/tokens.stylex";
import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import * as stylex from "@stylexjs/stylex";
import { Hourglass, MessageSquare, Play } from "lucide-react";
import { memo, useLayoutEffect, useRef, useState } from "react";
import { STATUS_LABELS, TASK_STATUSES } from "../../data/board";
import { formatClockTime } from "../../lib/format";
import { useGenerating } from "../../lib/generatingQuery";
import { useRateLimitBlock } from "../../lib/rateLimitBlocks";
import { taskLabel } from "../../lib/taskLabel";
import type { Epic, Task, TaskStatus } from "../../lib/tauriApi";
import { EpicToken, PriorityBadge } from "./TaskMeta";
import { useElapsed } from "./useElapsed";

const styles = stylex.create({
  // The kanban-board template's card, lifts on hover. A pointer rather than
  // the template's grab cursor: clicking opens it (dragging still works).
  // The lift isn't animated: a box-shadow transition repaints the card on
  // every frame in WebKitGTK, which stutters a drag across the board.
  card: {
    cursor: "pointer",
    userSelect: "none",
    touchAction: "none",
    ":hover": { boxShadow: "var(--shadow-med)" },
  },
  sortable: (
    transform: string | undefined,
    transition: string | undefined,
  ) => ({
    transform: transform ?? null,
    transition: transition ?? null,
  }),
  // The card being carried leaves the template's ghost behind: muted fill,
  // container radius, and (inside a muted column) a dashed edge for contrast.
  ghost: {
    cursor: "grabbing",
    boxShadow: "none",
    backgroundColor: colorVars["--color-background-muted"],
    borderRadius: radiusVars["--radius-container"],
    borderWidth: borderVars["--border-width"],
    borderStyle: "dashed",
    borderColor: colorVars["--color-border-emphasized"],
  },
  hidden: { visibility: "hidden" },
  // The floating clone under the pointer (`DragOverlay`).
  floating: { cursor: "grabbing" },
});

function Elapsed({ startedAtMs }: { startedAtMs: number }) {
  return (
    <Text type="supporting" color="secondary" hasTabularNumbers>
      {useElapsed(startedAtMs)}
    </Text>
  );
}

export interface TaskCardHandlers {
  onOpen: (task: Task) => void;
  onStart: (task: Task) => void;
  onOpenChat: (task: Task) => void;
  onMove: (task: Task, status: TaskStatus) => void;
}

// The card's live state, bottom-end: elapsed + a pulsing dot while its chat
// is working, an amber hourglass while it's stopped on a usage limit, the
// open-chat button once it has a chat, else Start.
function CardAction({
  task,
  handlers,
  isLive,
}: {
  task: Task;
  handlers?: TaskCardHandlers;
  isLive: boolean;
}) {
  const { active: generating, startedAtMs } = useGenerating(
    task.conversationId ?? "",
  );
  const limitResetAt = useRateLimitBlock(task.conversationId);
  const startable = !task.conversationId && task.status !== "done";
  return (
    <HStack gap={1.5} vAlign="center">
      {limitResetAt != null && !generating && (
        <Tooltip
          content={`Stopped on a usage limit · resets ${formatClockTime(limitResetAt)}`}
        >
          <Icon
            icon={Hourglass}
            size="sm"
            color="warning"
            label="Stopped on a usage limit"
          />
        </Tooltip>
      )}
      {generating && (
        <>
          {startedAtMs != null && <Elapsed startedAtMs={startedAtMs} />}
          <StatusDot variant="accent" isPulsing label="Its chat is working" />
        </>
      )}
      {task.conversationId && (
        <IconButton
          variant="ghost"
          size="sm"
          label="Open its chat"
          tooltip={isLive ? "Open its chat" : undefined}
          icon={<Icon icon={MessageSquare} size="sm" />}
          onClick={() => handlers?.onOpenChat(task)}
        />
      )}
      {startable && (
        <Button
          variant="ghost"
          size="sm"
          label="Start"
          tooltip={
            isLive ? "Give it a chat (and worktree) and get going" : undefined
          }
          icon={<Icon icon={Play} size="sm" />}
          onClick={() => handlers?.onStart(task)}
        />
      )}
    </HStack>
  );
}

// The actions menu's trigger alone, as `MoreMenu` draws it, for a card
// that isn't live yet (see `TaskCard`): the menu and its tooltip, which
// `MoreMenu` renders even while closed, come with the real one.
function MenuTrigger() {
  return (
    <IconButton
      variant="ghost"
      size="sm"
      label="Task actions"
      icon={useIcon("moreHorizontal")}
    />
  );
}

// What a card shows, without any drag behaviour — also the drag overlay.
// `handlers` is left out for the overlay, whose buttons are never pressed.
// `memo`'d: a sortable card re-renders on every pointer move of a drag (its
// `useSortable` transform), and this — the menu, buttons and tooltips —
// needn't with it.
export const TaskCardBody = memo(function TaskCardBody({
  task,
  epic,
  showEpic,
  handlers,
  isLive = false,
}: {
  task: Task;
  epic: Epic | undefined;
  // Off in epic swimlanes, where the lane already names it.
  showEpic: boolean;
  handlers?: TaskCardHandlers;
  // With its actions menu and tooltips; until then, buttons that look the
  // same without them (`TaskCard`).
  isLive?: boolean;
}) {
  return (
    <VStack gap={2}>
      <HStack hAlign="between" vAlign="center">
        <HStack gap={2} vAlign="center">
          <Text type="supporting" color="secondary" hasTabularNumbers>
            {taskLabel(task.number)}
            {task.effort ? ` · ${task.effort.toUpperCase()}` : ""}
          </Text>
          <PriorityBadge priority={task.priority} />
        </HStack>
        {!isLive && <MenuTrigger />}
        {isLive && (
          <MoreMenu
            label="Task actions"
            size="sm"
            alignment="end"
            items={[
              { label: "Open", onClick: () => handlers?.onOpen(task) },
              ...(task.conversationId
                ? [
                    {
                      label: "Open its chat",
                      onClick: () => handlers?.onOpenChat(task),
                    },
                  ]
                : []),
              { type: "divider" as const },
              // Only the columns either side of its own.
              ...TASK_STATUSES.filter(
                (_, i) =>
                  Math.abs(i - TASK_STATUSES.indexOf(task.status)) === 1,
              ).map((s) => ({
                label: `Move to ${STATUS_LABELS[s]}`,
                onClick: () => handlers?.onMove(task, s),
              })),
            ]}
          />
        )}
      </HStack>
      <Text as="h3" maxLines={2}>
        {task.title}
      </Text>
      <HStack hAlign="between" vAlign="center" gap={2}>
        {showEpic && epic ? <EpicToken epic={epic} /> : <StackItem />}
        <CardAction task={task} handlers={handlers} isLive={isLive} />
      </HStack>
    </VStack>
  );
});

// The floating card under the pointer while dragging, on --shadow-high.
export function FloatingTaskCard({
  task,
  epic,
  showEpic,
  width,
}: {
  task: Task;
  epic: Epic | undefined;
  showEpic: boolean;
  width: number | string;
}) {
  return (
    <Card padding={3} elevation="high" width={width} xstyle={styles.floating}>
      <TaskCardBody task={task} epic={epic} showEpic={showEpic} />
    </Card>
  );
}

// A draggable card. `lane` is the swimlane it sits in (an epic id, "none",
// or "all" when the board isn't grouped) — dropping it in another lane
// changes its epic. Clicking the card (not one of its buttons) opens it.
// `memo`'d with `BoardView`'s stable `handlers`, so only the cards a drag
// actually moves (or whose task changed) re-render.
//
// A card goes live (`TaskCardBody`'s `isLive`) the first time the pointer
// enters it or focus reaches it, and stays live. Until then it leaves out
// its actions menu and tooltips, which Astryx renders even while closed:
// half of a card's elements, and the board's cost to show again after a
// chat switch is restyling every element it has.
function TaskCard({
  task,
  epic,
  lane,
  showEpic,
  handlers,
}: {
  task: Task;
  epic: Epic | undefined;
  lane: string;
  showEpic: boolean;
  handlers: TaskCardHandlers;
}) {
  const { setNodeRef, listeners, transform, transition, isDragging } =
    useSortable({
      id: task.id,
      data: { type: "task", lane, status: task.status },
    });
  const [isLive, setIsLive] = useState(false);
  const cardRef = useRef<HTMLElement | null>(null);
  // The button focus landed on as the card went live (Shift+Tab into it):
  // its live counterpart is a new element, so focus moves there.
  const refocusIndex = useRef(-1);
  const goLive = (target: EventTarget) => {
    if (isLive) return;
    const buttons = [...(cardRef.current?.querySelectorAll("button") ?? [])];
    refocusIndex.current = buttons.indexOf(target as HTMLButtonElement);
    setIsLive(true);
  };
  useLayoutEffect(() => {
    if (!isLive || refocusIndex.current < 0) return;
    cardRef.current?.querySelectorAll("button")[refocusIndex.current]?.focus();
    refocusIndex.current = -1;
  }, [isLive]);
  const fromButton = (target: EventTarget) =>
    target instanceof Element &&
    target.closest("button, a, [role='menu'], [role='menuitem']") !== null;
  return (
    <Card
      ref={(el: HTMLElement | null) => {
        cardRef.current = el;
        setNodeRef(el);
      }}
      padding={3}
      tabIndex={0}
      aria-label={`${taskLabel(task.number)}: ${task.title}`}
      xstyle={[
        styles.card,
        styles.sortable(CSS.Translate.toString(transform), transition),
        isDragging && styles.ghost,
      ]}
      {...listeners}
      onPointerEnter={(e) => goLive(e.target)}
      onFocus={(e) => goLive(e.target)}
      onClick={(e) => {
        if (!fromButton(e.target)) handlers.onOpen(task);
      }}
      onKeyDown={(e) => {
        if (e.target === e.currentTarget && e.key === "Enter") {
          e.preventDefault();
          handlers.onOpen(task);
        }
      }}
    >
      <VStack xstyle={isDragging && styles.hidden}>
        <TaskCardBody
          task={task}
          epic={epic}
          showEpic={showEpic}
          handlers={handlers}
          isLive={isLive}
        />
      </VStack>
    </Card>
  );
}

export default memo(TaskCard);
