import { threadsOf } from "@ai-leash/core/board";
import type { BoardEpic, BoardTask } from "@ai-leash/core/types";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { Icon } from "@astryxdesign/core/Icon";
import { IconButton } from "@astryxdesign/core/IconButton";
import { HStack, StackItem, VStack } from "@astryxdesign/core/Stack";
import { StatusDot } from "@astryxdesign/core/StatusDot";
import { Text } from "@astryxdesign/core/Text";
import { colorVars, spacingVars } from "@astryxdesign/core/theme/tokens.stylex";
import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import * as stylex from "@stylexjs/stylex";
import { EllipsisVertical, MessageSquare, Play } from "lucide-react";
import type { DropData } from "../board/boardDrag";
import {
  cardLabel,
  daysText,
  isStartable,
  untouchedDays,
} from "../board/cards";
import { TaskId } from "../board/TaskId";
import { DroppedBadge, EpicToken, PriorityBadge } from "../board/TaskMeta";
import { useElapsed } from "../board/useElapsed";
import { useUiHost } from "../host";
import MetaText from "../primitives/MetaText";
import { rowFocusStyles } from "../primitives/rowActions";
import { isEchoOfKeyboardMenu, type RowProps } from "../primitives/useRowList";
import { phoneSizes } from "./phone.stylex";
import { THREAD_STATUS, type ThreadStatus } from "./threadRows";

const styles = stylex.create({
  card: {
    userSelect: "none",
    WebkitTouchCallout: "none",
  },
  // Buttons as high as a finger needs give these their height; what they draw
  // is in line with the text.
  header: {
    minHeight: phoneSizes.touch,
    paddingInlineStart: spacingVars["--spacing-4"],
  },
  title: { paddingInline: spacingVars["--spacing-4"] },
  footer: {
    paddingInline: spacingVars["--spacing-4"],
    paddingBlockStart: spacingVars["--spacing-2"],
    paddingBlockEnd: spacingVars["--spacing-4"],
  },
  footerWithAction: {
    minHeight: phoneSizes.touch,
    paddingInlineEnd: 0,
    paddingBlockStart: 0,
    paddingBlockEnd: 0,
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
  // When a thread's turn started (ms since the epoch), while it works.
  workingSince: number | null;
  // The thread that stands still until the user answers, and for what.
  waiting: { threadId: string; status: ThreadStatus } | null;
  rowProps: RowProps;
  // The phone may move and start tasks.
  canChange: boolean;
  // It can be lifted: the column shows the board's own order.
  canLift: boolean;
  onOpen: () => void;
  onOpenMenu: () => void;
  onStart: () => void;
  onOpenThread: (threadId: string) => void;
}

// The board's card for a finger: a tap opens it, holding it lifts it to
// another place in its column, and its menu is a sheet. Where it can't be lifted, holding it opens the menu, as in the list of
// threads.
export function TouchTaskCard({
  task,
  epic,
  lane,
  showEpic,
  isWorking,
  workingSince,
  waiting,
  rowProps,
  canChange,
  canLift,
  onOpen,
  onOpenMenu,
  onStart,
  onOpenThread,
}: TouchTaskCardProps) {
  const { now } = useUiHost();
  const days = untouchedDays(task, now());
  const label = cardLabel(task);
  const threads = threadsOf(task);
  const state = waiting
    ? `, ${THREAD_STATUS[waiting.status].label.toLowerCase()}`
    : isWorking
      ? ", a thread is working"
      : days
        ? `, untouched for ${daysText(days)}`
        : task.isDropped
          ? ", dropped"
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
    disabled: !canLift,
    data: {
      type: "task",
      lane,
      status: task.status,
      label,
    } satisfies DropData,
  });
  // The one thing there is to do with it. No tab stops: its menu has them too.
  const action = waiting ? (
    <Button
      variant="ghost"
      size="lg"
      tabIndex={-1}
      label={THREAD_STATUS[waiting.status].label}
      icon={<Icon icon={THREAD_STATUS[waiting.status].icon} size="md" />}
      xstyle={styles.waiting}
      onClick={() => onOpenThread(waiting.threadId)}
    />
  ) : threads.length > 1 && !isStartable(task) ? (
    // Its own screen lists them.
    <Button
      variant="ghost"
      size="lg"
      tabIndex={-1}
      label={`${threads.length}`}
      icon={<Icon icon={MessageSquare} size="md" />}
      onClick={onOpen}
    />
  ) : threads.length === 1 && !isStartable(task) ? (
    <IconButton
      variant="ghost"
      size="lg"
      tabIndex={-1}
      label="Open thread"
      icon={<Icon icon={MessageSquare} size="md" />}
      onClick={() => onOpenThread(threads[0].id)}
    />
  ) : canChange && isStartable(task) ? (
    <Button
      variant="ghost"
      size="lg"
      tabIndex={-1}
      label="Start"
      icon={<Icon icon={Play} size="md" />}
      onClick={onStart}
    />
  ) : null;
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
          const isOnControl =
            e.target instanceof Element && e.target.closest("button, a");
          if (!isOnControl) onOpen();
        }}
        // What a long press is, too.
        onContextMenu={(e) => {
          e.preventDefault();
          if (!isDragging && !isEchoOfKeyboardMenu(e)) onOpenMenu();
        }}
      >
        <HStack align="center" xstyle={styles.header}>
          <StackItem size="fill">
            <HStack gap={2} align="center">
              <MetaText color="secondary">
                <TaskId task={task} />
                {task.size ? ` · ${task.size.toUpperCase()}` : ""}
              </MetaText>
              {task.isDropped ? (
                <DroppedBadge />
              ) : (
                <PriorityBadge priority={task.priority} />
              )}
            </HStack>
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
        <VStack xstyle={styles.title}>
          <Text as="h3" maxLines={2}>
            {task.title}
          </Text>
        </VStack>
        <HStack
          hAlign="between"
          align="center"
          gap={2}
          xstyle={[styles.footer, !!action && styles.footerWithAction]}
        >
          {/* A long epic's token is cut; the rest keeps its width. */}
          {showEpic && epic ? (
            <EpicToken epic={epic} size="md" />
          ) : (
            <StackItem />
          )}
          <StackItem>
            <HStack gap={1.5} align="center">
              {days !== null && <MetaText color="secondary">{days}d</MetaText>}
              {isWorking && !waiting && (
                <>
                  {workingSince !== null && (
                    <Elapsed startedAtMs={workingSince} />
                  )}
                  <StatusDot
                    variant="accent"
                    isPulsing
                    label="A thread is working"
                  />
                </>
              )}
              {action}
            </HStack>
          </StackItem>
        </HStack>
      </Card>
    </VStack>
  );
}

function Elapsed({ startedAtMs }: { startedAtMs: number }) {
  return <MetaText color="secondary">{useElapsed(startedAtMs)}</MetaText>;
}
