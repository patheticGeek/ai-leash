import {
  type BoardColumn,
  STATUS_LABELS,
  TASK_STATUSES,
  threadsOf,
} from "@ai-leash/core/board";
import type { BoardEpic, BoardTask, LinkedThread } from "@ai-leash/core/types";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { Icon, useIcon } from "@astryxdesign/core/Icon";
import { IconButton } from "@astryxdesign/core/IconButton";
import { HStack, StackItem, VStack } from "@astryxdesign/core/Stack";
import { StatusDot } from "@astryxdesign/core/StatusDot";
import { Text } from "@astryxdesign/core/Text";
import {
  borderVars,
  colorVars,
  radiusVars,
} from "@astryxdesign/core/theme/tokens.stylex";
import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import * as stylex from "@stylexjs/stylex";
import {
  ArrowRightLeft,
  AtSign,
  Ban,
  MessageSquare,
  Play,
  SquareArrowOutUpRight,
  SquareArrowUpRight,
} from "lucide-react";
import { memo, type ReactNode } from "react";
import { useUiHost } from "../host";
import MetaText from "../primitives/MetaText";
import { RowFrame } from "../primitives/RowFrame";
import { type RowAction, rowFocusStyles } from "../primitives/rowActions";
import type { RowProps } from "../primitives/useRowList";
import type { DropData } from "./boardDrag";
import {
  cardLabel,
  daysText,
  isStartable,
  taskPlaces,
  threadName,
  untouchedDays,
} from "./cards";
import { TaskId } from "./TaskId";
import { DroppedBadge, EpicToken, PriorityBadge } from "./TaskMeta";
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
  return <MetaText color="secondary">{useElapsed(startedAtMs)}</MetaText>;
}

export interface TaskCardHandlers {
  onOpen: (task: BoardTask) => void;
  onStart: (task: BoardTask) => void;
  onOpenThread: (threadId: string) => void;
  // "Mention in thread": a thread's `@thread:` token into the message box.
  onMentionThread: (threadId: string) => void;
  onMove: (task: BoardTask, status: BoardColumn) => void;
  // To Done, as nobody is going to do it.
  onDrop: (task: BoardTask) => void;
}

// Something to do with one of a task's threads: which one is a submenu.
function threadAction(
  threads: readonly LinkedThread[],
  {
    onThread,
    ...action
  }: Pick<RowAction, "id" | "label" | "icon"> & {
    onThread: (threadId: string) => void;
  },
): RowAction[] {
  if (threads.length === 0) return [];
  if (threads.length === 1) {
    return [{ ...action, onSelect: () => onThread(threads[0].id) }];
  }
  const items = threads.map((thread) => ({
    id: thread.id,
    label: threadName(thread),
    onSelect: () => onThread(thread.id),
  }));
  return [{ ...action, onSelect() {}, items }];
}

// Everything a card can do, for its menu. Start and Open thread are also
// buttons on the card, which `CardAction` draws where the card has always
// had them, so they aren't `isInline` here.
function cardActions(
  task: BoardTask,
  handlers: TaskCardHandlers,
  openExternal: (url: string) => void,
): RowAction[] {
  return [
    {
      id: "open",
      label: "Open",
      icon: SquareArrowOutUpRight,
      onSelect: () => handlers.onOpen(task),
    },
    ...(isStartable(task)
      ? [
          {
            id: "start",
            label: "Start",
            icon: Play,
            onSelect: () => handlers.onStart(task),
          },
        ]
      : []),
    ...threadAction(threadsOf(task), {
      id: "open-thread",
      label: "Open thread",
      icon: MessageSquare,
      onThread: handlers.onOpenThread,
    }),
    ...threadAction(threadsOf(task), {
      id: "mention",
      label: "Mention in thread",
      icon: AtSign,
      onThread: handlers.onMentionThread,
    }),
    ...taskPlaces(task).map(({ url, ...place }, i) => ({
      ...place,
      icon: SquareArrowUpRight,
      isSeparated: i === 0,
      onSelect: () => openExternal(url),
    })),
    {
      id: "move",
      label: "Move to",
      icon: ArrowRightLeft,
      isSeparated: true,
      onSelect() {},
      items: TASK_STATUSES.filter((s) => s !== task.status).map((s) => ({
        id: s,
        label: STATUS_LABELS[s],
        onSelect: () => handlers.onMove(task, s),
      })),
    },
    ...(task.status === "done"
      ? []
      : [
          {
            id: "drop",
            label: "Drop",
            icon: Ban,
            onSelect: () => handlers.onDrop(task),
          },
        ]),
  ];
}

// The card's live state, bottom-end: how long it has waited, or elapsed + a pulsing dot while its thread
// is working, a button for its thread, or how many it has, and Start while
// none works on it. The
// buttons are the mouse's: not tab stops, and hidden from screen readers,
// which have them in the card's menu.
function CardAction({
  task,
  handlers,
  isWorking,
  workingSince,
  isRevealed,
}: {
  task: BoardTask;
  handlers?: Pick<TaskCardHandlers, "onOpen" | "onOpenThread" | "onStart">;
  isWorking: boolean;
  workingSince: number | null;
  isRevealed: boolean;
}) {
  const { now } = useUiHost();
  const days = untouchedDays(task, now());
  const threads = threadsOf(task);
  return (
    <HStack gap={1.5} vAlign="center">
      {days !== null && <MetaText color="secondary">{days}d</MetaText>}
      {isWorking && (
        <>
          {workingSince !== null && <Elapsed startedAtMs={workingSince} />}
          <StatusDot variant="accent" isPulsing label="A thread is working" />
        </>
      )}
      <HStack
        aria-hidden
        // A click on a button acts without taking focus from the card.
        onMouseDown={(e) => e.preventDefault()}
      >
        {threads.length === 1 && (
          <IconButton
            variant="ghost"
            size="sm"
            tabIndex={-1}
            label="Open thread"
            tooltip={isRevealed ? threadName(threads[0]) : undefined}
            icon={<Icon icon={MessageSquare} size="sm" />}
            onClick={() => handlers?.onOpenThread(threads[0].id)}
          />
        )}
        {/* The task's window lists them, with how each is doing. */}
        {threads.length > 1 && (
          <Button
            variant="ghost"
            size="sm"
            tabIndex={-1}
            label={`${threads.length}`}
            tooltip={isRevealed ? `${threads.length} threads` : undefined}
            icon={<Icon icon={MessageSquare} size="sm" />}
            onClick={() => handlers?.onOpen(task)}
          />
        )}
        {isStartable(task) && (
          <Button
            variant="ghost"
            size="sm"
            tabIndex={-1}
            label="Start"
            tooltip={
              isRevealed
                ? "Give it a thread (and worktree) and get going"
                : undefined
            }
            icon={<Icon icon={Play} size="sm" />}
            onClick={() => handlers?.onStart(task)}
          />
        )}
      </HStack>
    </HStack>
  );
}

// What a card shows, without any drag behaviour — also the drag overlay.
// `handlers` is left out for the overlay, whose buttons are never pressed.
// `memo`'d: a sortable card re-renders on every pointer move of a drag (its
// `useSortable` transform), and this — the ⋯, buttons and tooltips — needn't
// with it.
export const TaskCardBody = memo(function TaskCardBody({
  task,
  epic,
  showEpic,
  handlers,
  isWorking,
  workingSince,
  more,
  isRevealed = false,
}: {
  task: BoardTask;
  epic: BoardEpic | undefined;
  // Off in epic swimlanes, where the lane already names it.
  showEpic: boolean;
  handlers?: Pick<TaskCardHandlers, "onOpen" | "onOpenThread" | "onStart">;
  isWorking: boolean;
  workingSince: number | null;
  // The ⋯ (`RowFrame`'s buttons).
  more: ReactNode;
  // Hovered, focused or its menu open: with its tooltips. At rest, buttons
  // that look the same without them.
  isRevealed?: boolean;
}) {
  return (
    <VStack gap={2}>
      <HStack hAlign="between" vAlign="center">
        <HStack gap={2} vAlign="center">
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
        {more}
      </HStack>
      <Text as="h3" maxLines={2}>
        {task.title}
      </Text>
      <HStack hAlign="between" vAlign="center" gap={2}>
        {/* A long epic's token shrinks and truncates; the action keeps its
            width, so its timer stays on one line and Start isn't cut. */}
        {showEpic && epic ? <EpicToken epic={epic} /> : <StackItem />}
        <StackItem>
          <CardAction
            task={task}
            handlers={handlers}
            isWorking={isWorking}
            workingSince={workingSince}
            isRevealed={isRevealed}
          />
        </StackItem>
      </HStack>
    </VStack>
  );
});

const MENU_LABEL = "Task actions";

export interface FloatingTaskCardProps {
  task: BoardTask;
  epic: BoardEpic | undefined;
  showEpic: boolean;
  isWorking?: boolean;
  workingSince?: number | null;
  width: number | string;
}

// The floating card under the pointer while dragging, on --shadow-high.
export function FloatingTaskCard({
  task,
  epic,
  showEpic,
  isWorking = false,
  workingSince = null,
  width,
}: FloatingTaskCardProps) {
  return (
    <Card padding={3} elevation="high" width={width} xstyle={styles.floating}>
      <TaskCardBody
        task={task}
        epic={epic}
        showEpic={showEpic}
        isWorking={isWorking}
        workingSince={workingSince}
        more={
          <IconButton
            variant="ghost"
            size="sm"
            tabIndex={-1}
            label={MENU_LABEL}
            icon={useIcon("moreHorizontal")}
          />
        }
      />
    </Card>
  );
}

export interface TaskCardProps {
  task: BoardTask;
  epic: BoardEpic | undefined;
  // The swimlane it sits in (an epic id, "none", or "all" when the board
  // isn't grouped): dropping it in another lane changes its epic.
  lane: string;
  showEpic: boolean;
  isWorking: boolean;
  // When a thread's turn started (ms since the epoch), while it works.
  workingSince: number | null;
  // From the board grid's `getCardProps`.
  rowProps: RowProps;
  handlers: TaskCardHandlers;
}

// What the sortable slot hands its card.
interface CardDrag {
  isDragging: boolean;
  listeners: ReturnType<typeof useSortable>["listeners"];
  setActivatorNodeRef: (element: HTMLElement | null) => void;
}

// The card in its `RowFrame`: a click (not on one of its buttons) or Enter
// opens it, Space lifts it, and its menu (⋯, right-click, Shift+F10) has
// everything it can do. At rest it leaves out the menu and tooltips
// (`RowFrame` mounts them when it's hovered or focused): half of a card's
// elements, and the board's cost to show again after a thread switch is
// restyling every element it has.
function CardRow({
  task,
  epic,
  showEpic,
  isWorking,
  workingSince,
  rowProps,
  handlers,
  isDragging,
  listeners,
  setActivatorNodeRef,
}: Omit<TaskCardProps, "lane"> & CardDrag) {
  const { openExternal, now } = useUiHost();
  const days = untouchedDays(task, now());
  const state = isWorking
    ? ", a thread is working"
    : days
      ? `, untouched for ${daysText(days)}`
      : task.isDropped
        ? ", dropped"
        : "";
  return (
    <RowFrame
      rowId={task.id}
      menuLabel={MENU_LABEL}
      actions={cardActions(task, handlers, openExternal)}
      isMoreAlwaysShown
    >
      {({ actions, isRevealed, revealProps }) => (
        <Card
          // Space lifts the card only from the card itself, not its buttons.
          ref={setActivatorNodeRef}
          padding={3}
          {...rowProps}
          {...revealProps}
          // dnd-kit's listeners only: its `attributes` would replace the
          // row's role and tab stop.
          {...listeners}
          aria-label={`${cardLabel(task)}${state}`}
          xstyle={[
            styles.card,
            rowFocusStyles.ring,
            isDragging && styles.ghost,
          ]}
          onClick={(e) => {
            const isOnButton =
              e.target instanceof Element &&
              e.target.closest("button, a, [role='menu'], [role='menuitem']");
            if (!isOnButton) handlers.onOpen(task);
          }}
        >
          <VStack xstyle={isDragging && styles.hidden}>
            <TaskCardBody
              task={task}
              epic={epic}
              showEpic={showEpic}
              handlers={handlers}
              isWorking={isWorking}
              workingSince={workingSince}
              more={actions}
              isRevealed={isRevealed}
            />
          </VStack>
        </Card>
      )}
    </RowFrame>
  );
}

// A draggable card: the slot that dnd-kit moves, around the card's row. A
// drag re-renders every slot on each pointer move, but not the rows in them.
// The transform is on the slot, outside the `RowFrame`, so that the frame's
// `ContextMenu` anchor moves with its card: left behind, it made Chromium
// split the board into twice the layers, doubling the cost of each move.
function TaskCard({ lane, ...row }: TaskCardProps) {
  const { task } = row;
  const {
    setNodeRef,
    setActivatorNodeRef,
    listeners,
    transform,
    transition,
    isDragging,
  } = useSortable({
    id: task.id,
    data: {
      type: "task",
      lane,
      status: task.status,
      label: cardLabel(task),
    } satisfies DropData,
  });
  return (
    <VStack
      ref={setNodeRef}
      xstyle={styles.sortable(CSS.Translate.toString(transform), transition)}
    >
      <CardRow
        {...row}
        isDragging={isDragging}
        listeners={listeners}
        setActivatorNodeRef={setActivatorNodeRef}
      />
    </VStack>
  );
}

const isSameRow = (a: RowProps, b: RowProps) => {
  const keys = Object.keys({ ...a, ...b }) as (keyof RowProps)[];
  return keys.every((key) => a[key] === b[key]);
};

// `memo`'d with `BoardView`'s stable `handlers`, so a board render re-renders
// only the cards that changed. `rowProps` is a new object each time, so it's
// compared by value.
export default memo(TaskCard, (a, b) => {
  const keys = Object.keys({ ...a, ...b }) as (keyof TaskCardProps)[];
  return keys.every((key) =>
    key === "rowProps" ? isSameRow(a.rowProps, b.rowProps) : a[key] === b[key],
  );
});
