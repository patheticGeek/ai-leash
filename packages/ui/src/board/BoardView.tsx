import {
  type BoardColumn,
  columnTasks,
  epicProgress,
  isActiveEpic,
  progressText,
  STATUS_LABELS,
  shownTasks,
  sortTasks,
  TASK_SORTS,
  TASK_STATUSES,
  type TaskMove,
  type TaskSort,
} from "@ai-leash/core/board";
import type {
  Board,
  BoardEpic,
  BoardTask,
  TaskStatus,
} from "@ai-leash/core/types";
import { Badge } from "@astryxdesign/core/Badge";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { Divider } from "@astryxdesign/core/Divider";
import { EmptyState } from "@astryxdesign/core/EmptyState";
import { Icon } from "@astryxdesign/core/Icon";
import { IconButton } from "@astryxdesign/core/IconButton";
import { InfoTip } from "@astryxdesign/core/InfoTip";
import { Layout, LayoutContent, LayoutHeader } from "@astryxdesign/core/Layout";
import { MoreMenu } from "@astryxdesign/core/MoreMenu";
import { HStack, StackItem, VStack } from "@astryxdesign/core/Stack";
import { StatusDot } from "@astryxdesign/core/StatusDot";
import { Heading, Text } from "@astryxdesign/core/Text";
import { ToggleButton } from "@astryxdesign/core/ToggleButton";
import { Toolbar } from "@astryxdesign/core/Toolbar";
import {
  borderVars,
  colorVars,
  radiusVars,
  sizeVars,
  spacingVars,
} from "@astryxdesign/core/theme/tokens.stylex";
import { VisuallyHidden } from "@astryxdesign/core/VisuallyHidden";
import {
  DndContext,
  type DragEndEvent,
  type DragMoveEvent,
  DragOverlay,
  type DragStartEvent,
  KeyboardSensor,
  PointerSensor,
  useDroppable,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import {
  SortableContext,
  type SortingStrategy,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import * as stylex from "@stylexjs/stylex";
import {
  ArrowDownUp,
  Check,
  ChevronDown,
  ChevronRight,
  FoldHorizontal,
  Layers,
  ListChecks,
  Plus,
  Rows3,
  Settings2,
} from "lucide-react";
import {
  Fragment,
  type ReactNode,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  type BoardColumnProps,
  type UseBoardGridFocusReturn,
  useBoardGridFocus,
} from "../primitives/useBoardGridFocus";
import {
  columnDropId,
  createKeyboardDrag,
  type DropCell,
  type DropData,
  dragAnnouncements,
  dropBefore,
  dropData,
  nextInColumn,
} from "./boardDrag";
import {
  ALL_EPICS,
  type EpicLane,
  epicFilterOf,
  epicLanes,
  filterByEpic,
  filteredEpicId,
} from "./boardEpics";
import { scrollForColumn, useBoardFit, wideMinFor } from "./boardFit";
import { COLUMN_META } from "./columnMeta";
import { EpicFilter } from "./EpicFilter";
import { EpicProgressBar } from "./EpicProgressBar";
import { SortMenu } from "./SortMenu";
import TaskCard, { FloatingTaskCard, type TaskCardHandlers } from "./TaskCard";
import { EpicToken } from "./TaskMeta";
import { STATUS_DOT } from "./taskColors";

// A status column's minimum width, in px: the kanban-board template's
// COLUMN_WIDTH (Astryx has no size token this large). Columns never go
// narrower: a narrow board (the project thread docked beside it) scrolls
// sideways; a wider one shares the extra space between its columns.
const COLUMN_MIN_WIDTH = 300;

// The swimlane grid's tracks: an open column's and a folded one's.
const COLUMN_TRACK = `minmax(${COLUMN_MIN_WIDTH}px, 1fr)`;
const STRIP_TRACK = spacingVars["--spacing-12"];

const styles = stylex.create({
  boardColumns: {
    flexDirection: "row",
    overflowX: "auto",
    overflowY: "hidden",
    height: "100%",
    padding: spacingVars["--spacing-4"],
  },
  // Every column, lane cell and folded column's strip: halfway between the board's
  // surface and the muted fill. The template's muted column is the side
  // panel's colour, so a column scrolled against the side panel's edge
  // ran into it; this keeps columns apart from both the board and the
  // panel, and still a step below the cards (`card`).
  columnFill: {
    backgroundColor: `color-mix(in srgb, ${colorVars["--color-background-surface"]}, ${colorVars["--color-background-muted"]})`,
  },
  columnShell: {
    flexGrow: 1,
    flexShrink: 0,
    flexBasis: COLUMN_MIN_WIDTH,
    minWidth: COLUMN_MIN_WIDTH,
    height: "100%",
  },
  // The column (or lane cell) a dragged card is over.
  dropTarget: {
    outlineWidth: borderVars["--border-width"],
    outlineStyle: "solid",
    outlineColor: colorVars["--color-border-emphasized"],
  },
  // A folded column: a narrow, full-height strip that opens it.
  strip: {
    flexShrink: 0,
    width: spacingVars["--spacing-12"],
    minWidth: spacingVars["--spacing-12"],
    height: "100%",
  },
  // Its one button fills the strip, its count and label at the top.
  stripButton: {
    height: "100%",
    alignItems: "flex-start",
    paddingInline: 0,
    paddingBlock: spacingVars["--spacing-3"],
  },
  // In the swimlanes' header row, the strip is only as tall as the row.
  stripHeader: { height: "auto", minHeight: "100%" },
  verticalLabel: { writingMode: "vertical-rl" },
  columnBody: { minHeight: "100%" },
  // Every column header as tall as one with its + (a sm IconButton), so
  // Review and Done — which have no + — line up with the rest.
  columnHeader: { minHeight: sizeVars["--size-element-sm"] },
  fillArea: { minHeight: 0 },
  columnEmptyState: { paddingBlock: spacingVars["--spacing-10"] },
  toolbarDivider: {
    height: "auto",
    marginBlock: spacingVars["--spacing-1"],
    alignSelf: "stretch",
  },
  // Swimlanes: one grid, one column per status. Each lane is a full-width
  // header row (spanning every column) followed by its cells. No padding on
  // the scroller itself: the sticky header row pins flush to its top edge
  // and carries the spacing-4 gutter inside it.
  swimScroll: { overflow: "auto", height: "100%" },
  // Same columns as the ungrouped board: at least COLUMN_MIN_WIDTH, sharing
  // any extra width, and a narrow track for each folded one. The grid's own
  // minimum (columns + gaps + its gutters) is what makes the scroller scroll
  // sideways once it's narrower.
  swimGrid: (tracks: string, open: number, folded: number) => ({
    display: "grid",
    gridTemplateColumns: tracks,
    columnGap: spacingVars["--spacing-4"],
    width: "100%",
    minWidth: `calc(${open} * ${COLUMN_MIN_WIDTH}px + ${folded} * ${spacingVars["--spacing-12"]} + ${open + folded + 1} * ${spacingVars["--spacing-4"]})`,
    paddingInline: spacingVars["--spacing-4"],
    paddingBlockEnd: spacingVars["--spacing-4"],
  }),
  stickyTop: {
    position: "sticky",
    insetBlockStart: 0,
    zIndex: 2,
    paddingBlockStart: spacingVars["--spacing-4"],
    backgroundColor: colorVars["--color-background-surface"],
  },
  // A column header, or one lane's cell of a column: the template's muted
  // column surface, so each lane reads as its own row of column blocks.
  cell: {
    borderRadius: radiusVars["--radius-container"],
    minWidth: 0,
  },
  cellBody: { minHeight: spacingVars["--spacing-10"] },
  // The epic's header row, across every column, between the lanes.
  laneHeader: {
    gridColumn: "1 / -1",
    paddingBlockStart: spacingVars["--spacing-4"],
    paddingBlockEnd: spacingVars["--spacing-2"],
  },
  // Its name, pinned to the scroller's start edge (past the grid's gutter)
  // while the board scrolls sideways.
  laneLabel: {
    position: "sticky",
    insetInlineStart: spacingVars["--spacing-4"],
    zIndex: 1,
    width: "max-content",
  },
});

// How a board is filtered and laid out: what the app remembers per project.
export interface BoardViewPrefs {
  // "all", "none" (tasks with no epic) or an epic id.
  epicFilter: string;
  groupByEpic: boolean;
  sort: TaskSort;
  // Whether these columns are open (folded to a strip otherwise).
  showBacklog: boolean;
  showDone: boolean;
  // Whether done tasks older than 30 days are loaded.
  includeOlderDone: boolean;
}

// A dragged card's thread, offered to a drop target outside the board (a
// composer, which takes it as a mention). `onEnd` gets the pointer where it
// was dropped, or null when the drag was cancelled or a keyboard's, and
// returns true when a target took it: the card then stays where it was.
export interface BoardThreadDrag {
  onStart: (threadId: string) => void;
  onMove: (point: { x: number; y: number }) => void;
  onEnd: (point: { x: number; y: number } | null) => boolean;
}

export interface BoardViewProps {
  // Undefined while it loads.
  board: Board | undefined;
  prefs: BoardViewPrefs;
  onPrefsChange: (patch: Partial<BoardViewPrefs>) => void;
  // The names of the toolbar's tools beside their icons. On by default.
  hasToolNames?: boolean;
  // The folded swimlanes: epic ids, or "none".
  collapsedLanes: ReadonlySet<string>;
  onToggleLane: (lane: string) => void;
  // The threads with a turn running, by id, and when it started (ms since
  // the epoch, null if unknown).
  workingThreads: Readonly<Record<string, number | null>>;
  // A failed move or start, above the columns.
  error?: { title: string; message: string } | null;
  onDismissError?: () => void;
  onOpenTask: (task: BoardTask) => void;
  onStartTask: (task: BoardTask) => void;
  onOpenThread: (threadId: string) => void;
  onMentionThread: (threadId: string) => void;
  onMoveTask: (task: BoardTask, move: TaskMove) => void;
  onNewTask: (at: { status: BoardColumn; epicId: string | null }) => void;
  // Finishes several, those in Review that show. Left out: no button for it.
  // Resolves once what can be picked is up.
  onFinishTasks?: (tasks: BoardTask[]) => Promise<void>;
  onOpenEpics: () => void;
  // Left out: no button to go through what waits.
  onTidyUp?: () => void;
  // Left out: no board settings button.
  onOpenSettings?: () => void;
  threadDrag?: BoardThreadDrag;
  // Scrolls the board sideways, by whole columns, to show this one, whenever
  // it changes (the web demo, where a card is about to move there). Not with
  // swimlanes.
  visibleStatus?: BoardColumn;
}

// A swimlane: every task (`epicId` undefined, the ungrouped board), one
// epic's, or the tasks with no epic (`epicId` null).
interface Lane extends Omit<EpicLane, "epicId"> {
  epicId: string | null | undefined;
}

// The ungrouped board's one lane.
const WHOLE_BOARD: Lane = { key: ALL_EPICS, epicId: undefined, label: "" };

function ColumnHeader({
  status,
  count,
  onAdd,
  onFinishAll,
  onCollapse,
}: {
  status: BoardColumn;
  count: number;
  onAdd: () => void;
  // Review, while it has tasks: finishes several of them.
  onFinishAll?: () => Promise<void>;
  // Backlog and Done: folds the column back into its strip.
  onCollapse?: () => void;
}) {
  const title = STATUS_LABELS[status];
  return (
    <HStack hAlign="between" vAlign="center" xstyle={styles.columnHeader}>
      <HStack gap={2} vAlign="center">
        <StatusDot variant={STATUS_DOT[status]} label={`${title} status`} />
        <Heading level={4} weight="normal" accessibilityLevel={2}>
          {title}
        </Heading>
        <InfoTip
          content={COLUMN_META[status].tooltip}
          label={`About ${title}`}
        />
      </HStack>
      <HStack gap={1} vAlign="center">
        <Text type="supporting" color="secondary" hasTabularNumbers>
          {count}
        </Text>
        {onFinishAll && (
          <Button
            variant="ghost"
            size="sm"
            label="Finish…"
            tooltip="Finish several at once"
            clickAction={onFinishAll}
          />
        )}
        {/* Review and Done are where work ends up, not where it starts:
            tasks reach them from a thread or a drag, so no + there. */}
        {status !== "review" && status !== "done" && (
          <IconButton
            variant="ghost"
            size="sm"
            label={`Add a task to ${title}`}
            tooltip={`Add a task to ${title}`}
            icon={<Icon icon={Plus} size="sm" />}
            onClick={onAdd}
          />
        )}
        {onCollapse && (
          <IconButton
            variant="ghost"
            size="sm"
            // Arrows folding inward: the column collapses back to its strip.
            label={`Collapse ${title} column`}
            tooltip={`Collapse ${title} column`}
            aria-expanded
            icon={<Icon icon={FoldHorizontal} size="sm" />}
            onClick={onCollapse}
          />
        )}
      </HStack>
    </HStack>
  );
}

// A folded column: one button that opens it, showing the count (and, outside
// the swimlanes' header row, its name upright). It's also a drop target: a card
// dropped on it goes to the column, which for Done finishes it.
function ColumnStrip({
  lane,
  status,
  count,
  onExpand,
  isHeader,
}: {
  lane: string;
  status: BoardColumn;
  count: number;
  onExpand: () => void;
  // In the swimlanes' header row: just the count, as tall as the row.
  isHeader: boolean;
}) {
  const { setNodeRef, isOver } = useDroppable({
    id: columnDropId(lane, status),
    data: { type: "column", lane, status } satisfies DropData,
  });
  const label = `Show ${STATUS_LABELS[status]}`;
  return (
    <Card
      ref={setNodeRef}
      variant="muted"
      padding={0}
      xstyle={[
        styles.columnFill,
        styles.strip,
        isHeader && styles.stripHeader,
        isOver && styles.dropTarget,
      ]}
    >
      <Button
        variant="ghost"
        label={label}
        tooltip={label}
        aria-expanded={false}
        width="100%"
        xstyle={styles.stripButton}
        onClick={onExpand}
      >
        <VStack gap={2} hAlign="center">
          <Text type="supporting" color="secondary" hasTabularNumbers>
            {count}
          </Text>
          {!isHeader && (
            <Text
              type="supporting"
              color="secondary"
              xstyle={styles.verticalLabel}
            >
              {STATUS_LABELS[status]}
            </Text>
          )}
        </VStack>
      </Button>
    </Card>
  );
}

// Sorted cards stay where they are under a dragged one.
const keepInPlace: SortingStrategy = () => null;

// The cards of one column (or one lane's cell of it), as a drop target.
function CardList({
  lane,
  status,
  tasks,
  isSorted,
  epicsById,
  showEpic,
  workingThreads,
  columnProps,
  getCardProps,
  handlers,
  isEmptyStateShown,
  footer,
}: {
  lane: string;
  status: BoardColumn;
  tasks: BoardTask[];
  // Not in the board's own order, so no card can be dropped between others.
  isSorted: boolean;
  epicsById: Map<string, BoardEpic>;
  showEpic: boolean;
  workingThreads: BoardViewProps["workingThreads"];
  columnProps: BoardColumnProps;
  getCardProps: UseBoardGridFocusReturn["getCardProps"];
  handlers: TaskCardHandlers;
  // The column's EmptyState when it has no cards (not in swimlane cells,
  // which stay a slim drop target instead).
  isEmptyStateShown: boolean;
  footer?: ReactNode;
}) {
  const { setNodeRef, isOver } = useDroppable({
    id: columnDropId(lane, status),
    data: { type: "column", lane, status } satisfies DropData,
  });
  const meta = COLUMN_META[status];
  return (
    <VStack
      ref={setNodeRef}
      gap={2}
      padding={2}
      xstyle={[
        isEmptyStateShown ? styles.columnBody : styles.cellBody,
        isOver && styles.dropTarget,
      ]}
    >
      <SortableContext
        items={tasks.map((t) => t.id)}
        strategy={isSorted ? keepInPlace : verticalListSortingStrategy}
      >
        {/* The listbox holds the cards only, not the column's footer. */}
        {tasks.length > 0 && (
          <VStack gap={2} {...columnProps}>
            {tasks.map((task) => {
              const since = task.threadId
                ? workingThreads[task.threadId]
                : undefined;
              return (
                <TaskCard
                  key={task.id}
                  task={task}
                  lane={lane}
                  epic={task.epicId ? epicsById.get(task.epicId) : undefined}
                  showEpic={showEpic}
                  isWorking={since !== undefined}
                  workingSince={since ?? null}
                  rowProps={getCardProps(task.id, {
                    label: task.title,
                    hasMenu: true,
                  })}
                  handlers={handlers}
                />
              );
            })}
          </VStack>
        )}
      </SortableContext>
      {isEmptyStateShown && tasks.length === 0 && (
        <EmptyState
          isCompact
          xstyle={styles.columnEmptyState}
          icon={<Icon icon={meta.emptyIcon} size="lg" color="secondary" />}
          title={meta.emptyTitle}
        />
      )}
      {footer}
    </VStack>
  );
}

// One lane's cell of a folded column: the narrow, empty track under the
// header's strip. A card dropped on it goes to the column, and to this lane's
// epic.
function FoldedCell({ lane, status }: { lane: string; status: BoardColumn }) {
  const { setNodeRef, isOver } = useDroppable({
    id: columnDropId(lane, status),
    data: { type: "column", lane, status } satisfies DropData,
  });
  return (
    <VStack
      ref={setNodeRef}
      xstyle={[
        styles.columnFill,
        styles.cell,
        styles.cellBody,
        isOver && styles.dropTarget,
      ]}
    />
  );
}

// Where the pointer is during a drag: where it went down plus how far the
// drag has moved. Null for a keyboard drag.
function dragPoint(e: DragMoveEvent): { x: number; y: number } | null {
  if (!(e.activatorEvent instanceof PointerEvent)) return null;
  return {
    x: e.activatorEvent.clientX + e.delta.x,
    y: e.activatorEvent.clientY + e.delta.y,
  };
}

// One project's Kanban board, on the kanban-board template: Backlog → Todo →
// In progress → Review → Done, the first and the last folded to a
// narrow strip until opened. Cards drag between columns, and between epic swimlanes when grouped,
// by pointer or keyboard. The cards are one tab stop (`useBoardGridFocus`).
export default function BoardView({
  board,
  prefs,
  onPrefsChange,
  hasToolNames = true,
  collapsedLanes,
  onToggleLane,
  workingThreads,
  error,
  onDismissError,
  onOpenTask,
  onStartTask,
  onOpenThread,
  onMentionThread,
  onMoveTask,
  onNewTask,
  onFinishTasks,
  onOpenEpics,
  onTidyUp,
  onOpenSettings,
  threadDrag,
  visibleStatus,
}: BoardViewProps) {
  const { showBacklog, showDone, groupByEpic, sort, includeOlderDone } = prefs;
  const isSorted = sort !== "manual";
  const epicFilter = epicFilterOf(board, prefs.epicFilter);
  const [dragging, setDragging] = useState<BoardTask | null>(null);
  const [keyboardDrag] = useState(createKeyboardDrag);
  const sensors = useSensors(
    // A small threshold, so a click still opens the card.
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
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

  const tasks = shownTasks(board);
  const epics = board?.epics ?? [];
  const epicsById = useMemo(
    () => new Map(epics.map((e) => [e.id, e])),
    [epics],
  );
  // Every column renders, folded or not; these are the ones whose cards show.
  const statuses = TASK_STATUSES;
  const isFolded = (status: BoardColumn) =>
    (status === "backlog" && !showBacklog) || (status === "done" && !showDone);
  const shownStatuses: readonly TaskStatus[] = statuses.filter(
    (status) => !isFolded(status),
  );

  const filtered = sortTasks(filterByEpic(tasks, epicFilter), sort);
  const filterEpicId = filteredEpicId(epicFilter);
  const inReview = columnTasks(filtered, "review");

  const allLanes: Lane[] = groupByEpic
    ? epicLanes(
        epics,
        // A folded column's cards don't move their epic.
        filtered.filter((t) => shownStatuses.includes(t.status)),
        epicFilter,
        sort,
      )
    : [WHOLE_BOARD];

  const laneTasks = (lane: Lane) =>
    lane.epicId === undefined
      ? filtered
      : filtered.filter((t) => (t.epicId ?? null) === lane.epicId);
  // Grouped, a lane with no visible cards (after the epic filter; a folded
  // column shows none) is hidden; a Done cell offering only "Load older"
  // doesn't count.
  // If that hides every lane, the plain columns show instead.
  const lanes = allLanes.filter(
    (lane) =>
      lane.epicId === undefined ||
      laneTasks(lane).some((t) => shownStatuses.includes(t.status)),
  );

  // The board as cells, lane by lane: what the arrows move through, and
  // where a card lifted by keyboard can go (the folded ones included).
  const isGrouped = groupByEpic && lanes.length > 0;
  const openLanes = isGrouped
    ? lanes.filter((lane) => !collapsedLanes.has(lane.key))
    : [WHOLE_BOARD];
  const cells = openLanes.flatMap((lane) =>
    statuses.map((status) => ({
      id: columnDropId(lane.key, status),
      lane: lane.key,
      label:
        lane.epicId === undefined
          ? STATUS_LABELS[status]
          : `${lane.label}, ${STATUS_LABELS[status]}`,
      cardIds: shownStatuses.includes(status)
        ? columnTasks(laneTasks(lane), status).map((t) => t.id)
        : [],
    })),
  ) satisfies DropCell[];
  useEffect(() => keyboardDrag.setCells(cells, isSorted));
  const { boardProps, getColumnProps, getCardProps } = useBoardGridFocus({
    columns: cells,
    onActivate: (id) => {
      const task = tasks.find((t) => t.id === id);
      if (task) onOpenTask(task);
    },
    isDisabled: dragging !== null,
  });

  // Opening Done from its strip scrolls the board to its end, so the column
  // you just opened is in view rather than past the right edge. Only once
  // it has rendered (the effect below), and only when opened by hand — not
  // when a board loads with Done already open.
  const { ref: scrollerRef, ...scrollerProps } = boardProps;
  const scrollToDone = useRef(false);
  const setOpen = (status: BoardColumn, isOpen: boolean) =>
    onPrefsChange(
      status === "done" ? { showDone: isOpen } : { showBacklog: isOpen },
    );
  const expand = (status: BoardColumn) => {
    scrollToDone.current = status === "done";
    setOpen(status, true);
  };
  const headerProps = (status: BoardColumn) => ({
    status,
    count: columnTasks(filtered, status).length,
    onAdd: () => onNewTask({ status, epicId: filterEpicId }),
    onFinishAll:
      onFinishTasks && status === "review" && inReview.length > 0
        ? () => onFinishTasks(inReview)
        : undefined,
    onCollapse:
      status === "backlog" || status === "done"
        ? () => setOpen(status, false)
        : undefined,
  });
  const stripProps = (status: BoardColumn) => ({
    lane: ALL_EPICS,
    status,
    count: status === "done" ? doneCount : columnTasks(filtered, status).length,
    onExpand: () => expand(status),
  });
  useEffect(() => {
    if (!showDone || !scrollToDone.current) return;
    scrollToDone.current = false;
    const el = scrollerRef.current;
    el?.scrollTo({ left: el.scrollWidth, behavior: "smooth" });
  }, [showDone, scrollerRef]);

  const visibleColumn =
    visibleStatus && !isGrouped ? statuses.indexOf(visibleStatus) : -1;
  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller || visibleColumn < 0) return;
    // Not `scrollIntoView`: it scrolls everything around the board too, up
    // to the page a framed demo sits in.
    const view = scroller.getBoundingClientRect();
    const gutter =
      Number.parseFloat(getComputedStyle(scroller).paddingLeft) || 0;
    const target = scrollForColumn(
      [...scroller.children].map((column) => {
        const box = column.getBoundingClientRect();
        const start = box.left - view.left + scroller.scrollLeft;
        return { start, end: start + box.width };
      }),
      visibleColumn,
      scroller.clientWidth,
      gutter,
    );
    const left = target - scroller.scrollLeft;
    const isStill = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    if (left !== 0) {
      scroller.scrollBy({ left, behavior: isStill ? "auto" : "smooth" });
    }
  }, [visibleColumn, scrollerRef]);

  const doneCount = board?.doneCount ?? 0;
  const doneShown = tasks.filter((t) => t.status === "done").length;
  const olderDoneHidden = doneCount - doneShown;
  const shownCount = filtered.filter((t) =>
    shownStatuses.includes(t.status),
  ).length;
  const loadOlder =
    !includeOlderDone && olderDoneHidden > 0 ? (
      <Button
        variant="ghost"
        size="sm"
        label={`Load ${olderDoneHidden} older`}
        tooltip="Done tasks older than 30 days"
        onClick={() => onPrefsChange({ includeOlderDone: true })}
      />
    ) : null;

  // A card with a thread can also be dropped on a composer, in either area,
  // to mention its thread there (`threadDrag`): the composer sits outside
  // this `DndContext`, so the app gets the pointer on every move, and a drop
  // it takes leaves the card where it was.
  function onDragStart({ active, activatorEvent }: DragStartEvent) {
    const task = tasks.find((t) => t.id === active.id) ?? null;
    setDragging(task);
    if (activatorEvent instanceof KeyboardEvent) {
      keyboardDrag.start(String(active.id));
    } else if (task?.threadId) {
      threadDrag?.onStart(task.threadId);
    }
  }

  function onDragMove(e: DragMoveEvent) {
    if (!dragging?.threadId) return;
    const point = dragPoint(e);
    if (point) threadDrag?.onMove(point);
  }

  function onDragCancel() {
    setDragging(null);
    keyboardDrag.stop();
    threadDrag?.onEnd(null);
  }

  // Works out the target column and the card to land before (and its new
  // epic, when dropped into another swimlane).
  function onDragEnd(e: DragEndEvent) {
    const { active, over } = e;
    setDragging(null);
    keyboardDrag.stop();
    if (threadDrag?.onEnd(dragPoint(e))) return;
    const task = tasks.find((t) => t.id === active.id);
    const data = dropData(over);
    if (!task || !over || !data || over.id === active.id) return;
    const { status } = data;
    if (status === "unknown") return;
    // The swimlanes' header-row strips drop into their column without
    // changing the card's epic, like the ungrouped board.
    const lane =
      lanes.find((l) => l.key === data.lane) ??
      (data.lane === ALL_EPICS ? WHOLE_BOARD : undefined);
    if (!lane) return;
    const isOtherEpic =
      lane.epicId !== undefined && lane.epicId !== (task.epicId ?? null);
    const isOtherColumn = status !== task.status;
    if (isSorted && !isOtherColumn && !isOtherEpic) return;
    const beforeId =
      isSorted && !isOtherColumn
        ? // Where it is in the board's own order.
          nextInColumn(tasks, task)
        : dropBefore(
            columnTasks(laneTasks(lane), status),
            task.id,
            data.type === "task" ? String(over.id) : null,
          );
    if (beforeId === undefined) return;
    onMoveTask(task, {
      status,
      beforeId,
      ...(isOtherEpic ? { epicId: lane.epicId } : {}),
    });
  }

  // One stable object for every card, so the `memo`'d cards don't all
  // re-render whenever the board does (a filter changing, a turn starting);
  // the callbacks are read through a ref.
  const latest = {
    onOpenTask,
    onStartTask,
    onOpenThread,
    onMentionThread,
    onMoveTask,
  };
  const callbacks = useRef(latest);
  useEffect(() => {
    callbacks.current = latest;
  });
  const handlers = useMemo<TaskCardHandlers>(
    () => ({
      onOpen: (task) => callbacks.current.onOpenTask(task),
      onStart: (task) => callbacks.current.onStartTask(task),
      onOpenThread: (task) => {
        if (task.threadId) {
          callbacks.current.onOpenThread(task.threadId);
        }
      },
      onMentionThread: (task) => {
        if (task.threadId) {
          callbacks.current.onMentionThread(task.threadId);
        }
      },
      onMove: (task, status) =>
        callbacks.current.onMoveTask(task, { status, beforeId: null }),
      onDrop: (task) =>
        callbacks.current.onMoveTask(task, {
          status: "done",
          beforeId: null,
          isDropped: true,
        }),
    }),
    [],
  );

  const newTask = () => onNewTask({ status: "todo", epicId: filterEpicId });
  // The board's controls, in its own toolbar under the tab strip (the
  // kanban template's header): the count and epic filter at its start; the
  // tools and New task at its end. Short of room (the board's width, which
  // is narrow in the side panel), the tools fold into one ⋯ menu, where they
  // always have their names, and New task keeps only its icon.
  const rootRef = useRef<HTMLDivElement>(null);
  const fit = useBoardFit(
    rootRef,
    wideMinFor({
      hasNames: hasToolNames,
      hasSettings: onOpenSettings !== undefined,
    }),
  );
  const toolbarStart = (
    <>
      <Badge
        variant="neutral"
        label={
          <>
            {shownCount}
            <VisuallyHidden>
              {" "}
              {shownCount === 1 ? "task" : "tasks"}
            </VisuallyHidden>
          </>
        }
      />
      <Divider
        variant="strong"
        orientation="vertical"
        xstyle={styles.toolbarDivider}
      />
      <EpicFilter
        size="sm"
        variant="secondary"
        width={fit === "tight" ? 144 : 200}
        value={epicFilter}
        onChange={(epicFilter) => onPrefsChange({ epicFilter })}
        epics={epics.filter(isActiveEpic)}
      />
    </>
  );
  const toolbarEnd = (
    <>
      {fit === "wide" ? (
        <>
          <ToggleButton
            label="Group by epic"
            tooltip="Group the board into one row per epic"
            size="sm"
            isIconOnly={!hasToolNames}
            isPressed={groupByEpic}
            onPressedChange={(groupByEpic) => onPrefsChange({ groupByEpic })}
            icon={<Icon icon={Rows3} size="sm" />}
          />
          <SortMenu
            value={sort}
            onChange={(sort) => onPrefsChange({ sort })}
            isIconOnly={!hasToolNames}
          />
          {onTidyUp && (
            <Button
              variant="ghost"
              size="sm"
              isIconOnly={!hasToolNames}
              label="Tidy up"
              tooltip="Tidy up what waits in Todo and Backlog"
              icon={<Icon icon={ListChecks} size="sm" />}
              onClick={onTidyUp}
            />
          )}
          <Button
            variant="ghost"
            size="sm"
            isIconOnly={!hasToolNames}
            label="Epics"
            tooltip={hasToolNames ? undefined : "Epics"}
            icon={<Icon icon={Layers} size="sm" />}
            onClick={onOpenEpics}
          />
          {onOpenSettings && (
            <Button
              variant="ghost"
              size="sm"
              isIconOnly={!hasToolNames}
              label="Board settings"
              tooltip={hasToolNames ? undefined : "Board settings"}
              icon={<Icon icon={Settings2} size="sm" />}
              onClick={onOpenSettings}
            />
          )}
        </>
      ) : (
        <MoreMenu
          label="Board options"
          size="sm"
          alignment="end"
          items={[
            {
              label: "Group by epic",
              icon: <Icon icon={Rows3} size="sm" />,
              endContent: groupByEpic ? (
                <Icon icon={Check} size="sm" />
              ) : undefined,
              onClick: () => onPrefsChange({ groupByEpic: !groupByEpic }),
            },
            {
              label: "Sort",
              icon: <Icon icon={ArrowDownUp} size="sm" />,
              items: TASK_SORTS.map(({ value, label }) => ({
                label,
                endContent:
                  value === sort ? <Icon icon={Check} size="sm" /> : undefined,
                onClick: () => onPrefsChange({ sort: value }),
              })),
            },
            { type: "divider" },
            ...(onTidyUp
              ? [
                  {
                    label: "Tidy up",
                    icon: <Icon icon={ListChecks} size="sm" />,
                    onClick: onTidyUp,
                  },
                ]
              : []),
            {
              label: "Epics",
              icon: <Icon icon={Layers} size="sm" />,
              onClick: onOpenEpics,
            },
            ...(onOpenSettings
              ? [
                  {
                    label: "Board settings",
                    icon: <Icon icon={Settings2} size="sm" />,
                    onClick: onOpenSettings,
                  },
                ]
              : []),
          ]}
        />
      )}
      {fit === "tight" ? (
        <IconButton
          variant="primary"
          size="sm"
          label="New task"
          tooltip="New task"
          icon={<Icon icon={Plus} size="sm" />}
          onClick={newTask}
        />
      ) : (
        <Button
          variant="primary"
          size="sm"
          label="New task"
          icon={<Icon icon={Plus} size="sm" />}
          onClick={newTask}
        />
      )}
    </>
  );

  const columns = (
    <HStack
      ref={scrollerRef}
      {...scrollerProps}
      aria-label="Tasks"
      gap={4}
      xstyle={styles.boardColumns}
    >
      {statuses.map((status) => {
        const cards = columnTasks(filtered, status);
        if (isFolded(status)) {
          return (
            <ColumnStrip
              key={status}
              {...stripProps(status)}
              isHeader={false}
            />
          );
        }
        return (
          <Card
            key={status}
            variant="muted"
            padding={0}
            xstyle={[styles.columnFill, styles.columnShell]}
          >
            <Layout
              height="fill"
              header={
                <LayoutHeader hasDivider padding={3}>
                  <ColumnHeader {...headerProps(status)} />
                </LayoutHeader>
              }
              content={
                <LayoutContent padding={0}>
                  <CardList
                    lane={ALL_EPICS}
                    status={status}
                    tasks={cards}
                    isSorted={isSorted}
                    epicsById={epicsById}
                    showEpic
                    workingThreads={workingThreads}
                    columnProps={getColumnProps(
                      columnDropId(ALL_EPICS, status),
                    )}
                    getCardProps={getCardProps}
                    handlers={handlers}
                    isEmptyStateShown
                    footer={status === "done" ? loadOlder : null}
                  />
                </LayoutContent>
              }
            />
          </Card>
        );
      })}
    </HStack>
  );

  const swimlanes = (
    <VStack
      ref={scrollerRef}
      {...scrollerProps}
      aria-label="Tasks"
      xstyle={styles.swimScroll}
    >
      <VStack
        xstyle={styles.swimGrid(
          statuses
            .map((status) => (isFolded(status) ? STRIP_TRACK : COLUMN_TRACK))
            .join(" "),
          shownStatuses.length,
          statuses.length - shownStatuses.length,
        )}
      >
        {statuses.map((status) => (
          <VStack key={status} xstyle={styles.stickyTop}>
            {isFolded(status) ? (
              <ColumnStrip {...stripProps(status)} isHeader />
            ) : (
              <VStack padding={3} xstyle={[styles.columnFill, styles.cell]}>
                <ColumnHeader {...headerProps(status)} />
              </VStack>
            )}
          </VStack>
        ))}
        {lanes.map((lane, li) => {
          const inLane = laneTasks(lane);
          const isLast = li === lanes.length - 1;
          const isCollapsed = collapsedLanes.has(lane.key);
          const count = inLane.filter((t) =>
            shownStatuses.includes(t.status),
          ).length;
          const progress = lane.epic && epicProgress(lane.epic, tasks);
          return (
            <Fragment key={lane.key}>
              <VStack gap={3} xstyle={styles.laneHeader}>
                {li > 0 && <Divider />}
                <HStack gap={2} vAlign="center" xstyle={styles.laneLabel}>
                  <IconButton
                    variant="ghost"
                    size="sm"
                    label={`${isCollapsed ? "Expand" : "Collapse"} ${lane.label}`}
                    tooltip={isCollapsed ? "Expand" : "Collapse"}
                    icon={
                      <Icon
                        icon={isCollapsed ? ChevronRight : ChevronDown}
                        size="sm"
                      />
                    }
                    onClick={() => onToggleLane(lane.key)}
                  />
                  {lane.epic ? (
                    <EpicToken epic={lane.epic} size="md" />
                  ) : (
                    <Text>{lane.label}</Text>
                  )}
                  {progress && <EpicProgressBar progress={progress} />}
                  <Text type="supporting" color="secondary" hasTabularNumbers>
                    {progress
                      ? progressText(progress)
                      : `${count} ${count === 1 ? "task" : "tasks"}`}
                  </Text>
                </HStack>
              </VStack>
              {!isCollapsed &&
                statuses.map((status) =>
                  isFolded(status) ? (
                    <FoldedCell key={status} lane={lane.key} status={status} />
                  ) : (
                    <VStack
                      key={status}
                      xstyle={[styles.columnFill, styles.cell]}
                    >
                      <CardList
                        lane={lane.key}
                        status={status}
                        tasks={columnTasks(inLane, status)}
                        isSorted={isSorted}
                        epicsById={epicsById}
                        showEpic={false}
                        workingThreads={workingThreads}
                        columnProps={getColumnProps(
                          columnDropId(lane.key, status),
                        )}
                        getCardProps={getCardProps}
                        handlers={handlers}
                        isEmptyStateShown={false}
                        footer={status === "done" && isLast ? loadOlder : null}
                      />
                    </VStack>
                  ),
                )}
            </Fragment>
          );
        })}
      </VStack>
    </VStack>
  );

  const draggingSince = dragging?.threadId
    ? workingThreads[dragging.threadId]
    : undefined;

  return (
    <Layout
      ref={rootRef}
      height="fill"
      header={
        <LayoutHeader padding={4}>
          <Toolbar
            label="Board actions"
            gap={2}
            startContent={toolbarStart}
            endContent={toolbarEnd}
          />
        </LayoutHeader>
      }
      content={
        <LayoutContent padding={0} isScrollable={false}>
          <VStack height="100%">
            {/* The tab says where you are; this names the region for
                  screen readers. */}
            <VisuallyHidden as="h1">Tasks</VisuallyHidden>
            {error && (
              <Banner
                status="error"
                container="section"
                title={error.title}
                description={error.message}
                isDismissable
                onDismiss={onDismissError}
              />
            )}
            <StackItem size="fill" xstyle={styles.fillArea}>
              <DndContext
                sensors={sensors}
                collisionDetection={keyboardDrag.collisionDetection}
                accessibility={{ announcements: dragAnnouncements }}
                onDragStart={onDragStart}
                onDragMove={onDragMove}
                onDragEnd={onDragEnd}
                onDragCancel={onDragCancel}
              >
                {isGrouped ? swimlanes : columns}
                <DragOverlay dropAnimation={null}>
                  {dragging && (
                    <FloatingTaskCard
                      task={dragging}
                      epic={
                        dragging.epicId
                          ? epicsById.get(dragging.epicId)
                          : undefined
                      }
                      showEpic={!groupByEpic}
                      isWorking={draggingSince !== undefined}
                      workingSince={draggingSince}
                      // DragOverlay sizes itself to the card picked up.
                      width="100%"
                    />
                  )}
                </DragOverlay>
              </DndContext>
            </StackItem>
          </VStack>
        </LayoutContent>
      }
    />
  );
}
