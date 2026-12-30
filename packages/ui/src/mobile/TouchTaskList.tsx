import { threadsOf } from "@ai-leash/core/board";
import type { BoardEpic, BoardTask } from "@ai-leash/core/types";
import { VStack } from "@astryxdesign/core/Stack";
import {
  DndContext,
  type DragEndEvent,
  KeyboardSensor,
  type Modifier,
  MouseSensor,
  TouchSensor,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import {
  SortableContext,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { useEffect, useState } from "react";
import {
  createKeyboardDrag,
  dragAnnouncements,
  dropBefore,
} from "../board/boardDrag";
import { workingSince } from "../board/cards";
import type {
  BoardColumnProps,
  UseBoardGridFocusReturn,
} from "../primitives/useBoardGridFocus";
import { TouchTaskCard, type TouchTaskCardProps } from "./TouchTaskCard";
import type { ThreadStatus } from "./threadRows";

/** A column is only as wide as its cards. */
const upAndDown: Modifier = ({ transform }) => ({ ...transform, x: 0 });

export interface TouchTaskHandlers {
  onOpen: (task: BoardTask) => void;
  onOpenMenu: (task: BoardTask) => void;
  onStart: (task: BoardTask) => void;
  onOpenThread: (threadId: string) => void;
  /** Puts it before that one of its column, or at the end. */
  onReorder: (task: BoardTask, beforeId: string | null) => void;
}

export interface TouchTaskListProps
  extends Pick<
    TouchTaskCardProps,
    "lane" | "showEpic" | "canChange" | "canLift"
  > {
  tasks: readonly BoardTask[];
  epics: readonly BoardEpic[];
  workingThreads: Readonly<Record<string, number | null>>;
  // The threads that stand still until the user answers, and for what.
  waitingThreads: ReadonlyMap<string, ThreadStatus>;
  columnProps: BoardColumnProps;
  getCardProps: UseBoardGridFocusReturn["getCardProps"];
  handlers: TouchTaskHandlers;
  // A card is held, or not any more.
  onHeldChange: (isHeld: boolean) => void;
}

// A column's cards, or one epic's of them: held, one goes to another place
// among these, never out of them.
export function TouchTaskList({
  tasks,
  epics,
  lane,
  showEpic,
  canChange,
  canLift,
  workingThreads,
  waitingThreads,
  columnProps,
  getCardProps,
  handlers,
  onHeldChange,
}: TouchTaskListProps) {
  const [keyboardDrag] = useState(createKeyboardDrag);
  const sensors = useSensors(
    // Held for a moment: a finger that moves sooner scrolls.
    useSensor(TouchSensor, {
      activationConstraint: { delay: 250, tolerance: 8 },
    }),
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    // Space only: Enter opens the card.
    useSensor(KeyboardSensor, {
      coordinateGetter: keyboardDrag.coordinateGetter,
      keyboardCodes: {
        start: ["Space"],
        cancel: ["Escape"],
        end: ["Space", "Enter"],
      },
    }),
  );
  const ids = tasks.map((t) => t.id);
  useEffect(() =>
    keyboardDrag.setCells([
      { id: columnProps["data-board-column"], lane, cardIds: ids },
    ]),
  );
  const drop = () => {
    keyboardDrag.stop();
    onHeldChange(false);
  };
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    drop();
    const task = tasks.find((t) => t.id === active.id);
    if (!task || !over) return;
    const beforeId = dropBefore(tasks, task.id, String(over.id));
    if (beforeId !== undefined) handlers.onReorder(task, beforeId);
  };
  return (
    <DndContext
      sensors={sensors}
      collisionDetection={keyboardDrag.collisionDetection}
      modifiers={[upAndDown]}
      accessibility={{ announcements: dragAnnouncements }}
      onDragStart={({ active, activatorEvent }) => {
        if (activatorEvent instanceof KeyboardEvent) {
          keyboardDrag.start(String(active.id));
        }
        onHeldChange(true);
      }}
      onDragCancel={drop}
      onDragEnd={onDragEnd}
    >
      <SortableContext items={ids} strategy={verticalListSortingStrategy}>
        <VStack gap={3} {...columnProps}>
          {tasks.map((task) => {
            const since = workingSince(task, workingThreads);
            const waiting = threadsOf(task).flatMap(({ id }) => {
              const status = waitingThreads.get(id);
              return status ? [{ threadId: id, status }] : [];
            });
            return (
              <TouchTaskCard
                key={task.id}
                task={task}
                epic={epics.find((e) => e.id === task.epicId)}
                lane={lane}
                showEpic={showEpic}
                isWorking={since !== undefined}
                waiting={waiting[0] ?? null}
                workingSince={since ?? null}
                rowProps={getCardProps(task.id, {
                  label: task.title,
                  hasMenu: true,
                })}
                canChange={canChange}
                canLift={canLift}
                onOpen={() => handlers.onOpen(task)}
                onOpenMenu={() => handlers.onOpenMenu(task)}
                onStart={() => handlers.onStart(task)}
                onOpenThread={handlers.onOpenThread}
              />
            );
          })}
        </VStack>
      </SortableContext>
    </DndContext>
  );
}
