import { taskLabel } from "@ai-leash/core/text";
import type { BoardEpic, BoardTask } from "@ai-leash/core/types";
import { Badge } from "@astryxdesign/core/Badge";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { Icon, type IconType } from "@astryxdesign/core/Icon";
import { IconButton } from "@astryxdesign/core/IconButton";
import { HStack, StackItem, VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import {
  borderVars,
  colorVars,
  spacingVars,
} from "@astryxdesign/core/theme/tokens.stylex";
import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import * as stylex from "@stylexjs/stylex";
import { EllipsisVertical, MessageSquare, Play } from "lucide-react";
import type { DropData } from "../board/boardDrag";
import { cardLabel, isStartable } from "../board/cards";
import { EpicToken, PriorityBadge } from "../board/TaskMeta";
import { useElapsed } from "../board/useElapsed";
import { rowFocusStyles } from "../primitives/rowActions";
import { isEchoOfKeyboardMenu, type RowProps } from "../primitives/useRowList";
import { phoneSizes } from "./phone.stylex";
import { THREAD_STATUS, type ThreadStatus } from "./threadRows";

const styles = stylex.create({
  card: {
    // Its button goes to its edges.
    overflow: "clip",
    userSelect: "none",
    WebkitTouchCallout: "none",
  },
  header: {
    minHeight: phoneSizes.touch,
    paddingInlineStart: spacingVars["--spacing-4"],
  },
  working: { color: colorVars["--color-text-blue"] },
  content: {
    paddingInline: spacingVars["--spacing-4"],
    paddingBlockEnd: spacingVars["--spacing-4"],
  },
  // An epic's name is cut before it takes a second line.
  badges: { minWidth: 0 },
  action: {
    borderRadius: 0,
    borderBlockStartWidth: borderVars["--border-width"],
    borderBlockStartStyle: "solid",
    borderBlockStartColor: colorVars["--color-border"],
  },
  waiting: { color: colorVars["--color-text-warning"] },
  // Over the others while it's held.
  held: { boxShadow: "var(--shadow-high)" },
  slot: (transform: string | undefined, transition: string | undefined) => ({
    transform: transform ?? null,
    transition: transition ?? null,
  }),
  heldSlot: { position: "relative", zIndex: 1 },
});

export interface TouchTaskCardProps {
  task: BoardTask;
  epic: BoardEpic | undefined;
  lane: string;
  // Off under the epic's own title.
  showEpic: boolean;
  isWorking: boolean;
  // When its thread's turn started (ms since the epoch), while it works.
  workingSince: number | null;
  // What its thread stands still for.
  waitingFor: ThreadStatus | null;
  rowProps: RowProps;
  // The phone may move and start tasks.
  canChange: boolean;
  onOpen: () => void;
  onOpenMenu: () => void;
  onStart: () => void;
  onOpenThread: () => void;
}

// The board's card for a finger: a tap opens it, holding it lifts it to
// another place in its column, and its menu is a sheet. A phone that may only
// read can't lift it, so there holding it opens the menu, as in the list of
// threads.
export function TouchTaskCard({
  task,
  epic,
  lane,
  showEpic,
  isWorking,
  workingSince,
  waitingFor,
  rowProps,
  canChange,
  onOpen,
  onOpenMenu,
  onStart,
  onOpenThread,
}: TouchTaskCardProps) {
  const label = cardLabel(task);
  const state = waitingFor
    ? `, ${THREAD_STATUS[waitingFor].label.toLowerCase()}`
    : isWorking
      ? ", its thread is working"
      : "";
  const {
    setNodeRef,
    setActivatorNodeRef,
    listeners,
    transform,
    transition,
    isDragging,
  } = useSortable({
    id: task.id,
    disabled: !canChange,
    data: {
      type: "task",
      lane,
      status: task.status,
      label,
    } satisfies DropData,
  });
  return (
    <VStack
      ref={setNodeRef}
      xstyle={[
        styles.slot(CSS.Translate.toString(transform), transition),
        isDragging && styles.heldSlot,
      ]}
    >
      <Card
        ref={setActivatorNodeRef}
        padding={0}
        {...rowProps}
        {...listeners}
        aria-label={`${label}${state}`}
        xstyle={[styles.card, rowFocusStyles.ring, isDragging && styles.held]}
        onClick={(e) => {
          const isOnButton =
            e.target instanceof Element && e.target.closest("button");
          if (!isOnButton) onOpen();
        }}
        // What a long press is, too.
        onContextMenu={(e) => {
          e.preventDefault();
          if (!isDragging && !isEchoOfKeyboardMenu(e)) onOpenMenu();
        }}
      >
        <HStack align="center" xstyle={styles.header}>
          <StackItem size="fill">
            <Text type="supporting" color="secondary" maxLines={1}>
              {taskLabel(task.number)}
              {isWorking && (
                <Text type="inherit" xstyle={styles.working} hasTabularNumbers>
                  {" · Working"}
                  {workingSince !== null && (
                    <Elapsed startedAtMs={workingSince} />
                  )}
                </Text>
              )}
            </Text>
          </StackItem>
          <IconButton
            variant="ghost"
            size="lg"
            tabIndex={-1}
            label="Task actions"
            aria-haspopup="dialog"
            icon={<Icon icon={EllipsisVertical} size="lg" color="secondary" />}
            onClick={onOpenMenu}
          />
        </HStack>
        <VStack gap={3} xstyle={styles.content}>
          <Text as="h3" weight="medium" maxLines={2}>
            {task.title}
          </Text>
          <HStack gap={2} align="center" xstyle={styles.badges}>
            <PriorityBadge priority={task.priority} />
            {task.size && (
              <Badge label={task.size.toUpperCase()} variant="neutral" />
            )}
            {showEpic && epic && <EpicToken epic={epic} size="md" />}
          </HStack>
        </VStack>
        {waitingFor ? (
          <CardAction
            label={THREAD_STATUS[waitingFor].label}
            icon={THREAD_STATUS[waitingFor].icon}
            isWaiting
            onClick={onOpenThread}
          />
        ) : task.threadId ? (
          <CardAction
            label="Open thread"
            icon={MessageSquare}
            onClick={onOpenThread}
          />
        ) : (
          canChange &&
          isStartable(task) && (
            <CardAction label="Start" icon={Play} onClick={onStart} />
          )
        )}
      </Card>
    </VStack>
  );
}

const Elapsed = ({ startedAtMs }: { startedAtMs: number }) =>
  ` for ${useElapsed(startedAtMs)}`;

// The one thing there is to do with a card, all along its bottom. No tab stop:
// the card's menu has it too.
function CardAction({
  label,
  icon,
  isWaiting = false,
  onClick,
}: {
  label: string;
  icon: IconType;
  isWaiting?: boolean;
  onClick: () => void;
}) {
  return (
    <Button
      variant="ghost"
      size="lg"
      width="100%"
      tabIndex={-1}
      label={label}
      icon={<Icon icon={icon} size="md" />}
      xstyle={[styles.action, isWaiting && styles.waiting]}
      onClick={onClick}
    />
  );
}
