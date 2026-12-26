import type { BoardEpic, BoardTask } from "@ai-leash/core/types";
import { Card } from "@astryxdesign/core/Card";
import { useIcon } from "@astryxdesign/core/Icon";
import { IconButton } from "@astryxdesign/core/IconButton";
import { VStack } from "@astryxdesign/core/Stack";
import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import * as stylex from "@stylexjs/stylex";
import type { DropData } from "../board/boardDrag";
import { cardLabel } from "../board/cards";
import { TaskCardBody } from "../board/TaskCard";
import { rowFocusStyles } from "../primitives/rowActions";
import { isEchoOfKeyboardMenu, type RowProps } from "../primitives/useRowList";

const styles = stylex.create({
  card: { userSelect: "none", WebkitTouchCallout: "none" },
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
  rowProps,
  canChange,
  onOpen,
  onOpenMenu,
  onStart,
  onOpenThread,
}: TouchTaskCardProps) {
  const label = cardLabel(task);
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
        padding={3}
        {...rowProps}
        {...listeners}
        aria-label={`${label}${isWorking ? ", its thread is working" : ""}`}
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
        <TaskCardBody
          task={task}
          epic={epic}
          showEpic={showEpic}
          isWorking={isWorking}
          workingSince={workingSince}
          canStart={canChange}
          size="lg"
          handlers={{ onStart, onOpenThread }}
          more={
            <IconButton
              variant="ghost"
              size="lg"
              tabIndex={-1}
              label="Task actions"
              aria-haspopup="dialog"
              icon={useIcon("moreHorizontal")}
              onClick={onOpenMenu}
            />
          }
        />
      </Card>
    </VStack>
  );
}
