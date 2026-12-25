import {
  columnTasks,
  STATUS_LABELS,
  TASK_STATUSES,
} from "@ai-leash/core/board";
import type { ProjectBoard } from "@ai-leash/core/host";
import type { RemotePrompt, RemoteThread } from "@ai-leash/core/remote";
import type { Task, TaskStatus } from "@ai-leash/core/types";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Icon } from "@astryxdesign/core/Icon";
import { IconButton } from "@astryxdesign/core/IconButton";
import { MoreMenu } from "@astryxdesign/core/MoreMenu";
import { HStack, VStack } from "@astryxdesign/core/Stack";
import { StatusDot } from "@astryxdesign/core/StatusDot";
import { Tab, TabList } from "@astryxdesign/core/TabList";
import { Text } from "@astryxdesign/core/Text";
import { spacingVars } from "@astryxdesign/core/theme/tokens.stylex";
import * as stylex from "@stylexjs/stylex";
import {
  Check,
  CircleArrowUp,
  Layers,
  Plus,
  Rows3,
  Wrench,
} from "lucide-react";
import { type TouchEvent, useRef, useState } from "react";
import {
  ALL_EPICS,
  epicLanes,
  filterByEpic,
  filteredEpicId,
  useEpicFilter,
} from "../board/boardEpics";
import { COLUMN_META } from "../board/columnMeta";
import { EpicFilter } from "../board/EpicFilter";
import FinishTaskDialog, {
  type FinishTaskDialogProps,
} from "../board/FinishTaskDialog";
import { EpicToken } from "../board/TaskMeta";
import { STATUS_DOT } from "../board/taskColors";
import {
  PanelEmptyState,
  PanelErrorState,
  PanelSkeletonRows,
} from "../panels/PanelStates";
import { useBoardGridFocus } from "../primitives/useBoardGridFocus";
import { BoardToolsSheet, type BoardToolsSheetProps } from "./BoardToolsSheet";
import type { BoardSheet, BoardView } from "./boardSheets";
import { ConnectionBanner } from "./ConnectionBanner";
import type { MobileConnection } from "./computers";
import { type EpicActions, EpicsSheet } from "./EpicsSheet";
import { MobileScreen } from "./MobileScreen";
import { ModelsSheet } from "./ModelsSheet";
import { type StartingTask, StartTaskSheet } from "./StartTaskSheet";
import { TaskMenuSheet, type TaskMenuSheetProps } from "./TaskMenuSheet";
import { TouchTaskList } from "./TouchTaskList";
import { isWaiting, THREAD_STATUS, threadRowOf } from "./threadRows";

/** How far a finger goes sideways for the next column, in px. */
const SWIPE = 64;

const styles = stylex.create({
  fill: { height: "100%" },
  columns: { paddingInline: spacingVars["--spacing-2"] },
  toolbar: {
    paddingInline: spacingVars["--spacing-3"],
    paddingBlockStart: spacingVars["--spacing-2"],
  },
  // The browser scrolls it up and down; sideways is the next column.
  cards: {
    flexGrow: 1,
    minHeight: 0,
    overflowY: "auto",
    touchAction: "pan-y",
    padding: spacingVars["--spacing-3"],
  },
});

export interface BoardScreenProps
  extends Pick<TaskMenuSheetProps, "onMentionThread" | "onMove">,
    Pick<
      BoardToolsSheetProps,
      "onOpenProjectThread" | "git" | "diff" | "files"
    > {
  connection: MobileConnection;
  projectName: string;
  // Null until it's known, with why once that can't be.
  board: ProjectBoard | null;
  error: string | null;
  onReload: () => void;
  // Why this computer has no boards for the phone at all.
  cannotOpen?: string;
  // Why nothing on it can be changed from here.
  cannotChange?: string;
  // The column that shows.
  status: TaskStatus;
  onStatusChange: (status: TaskStatus) => void;
  view: BoardView;
  onViewChange: (changes: Partial<BoardView>) => void;
  // As the desktop's `BoardView` has them.
  workingThreads: Readonly<Record<string, number | null>>;
  // The project's own, once it's in use.
  projectThread: RemoteThread | null;
  prompts: readonly RemotePrompt[];
  onOpenTask: (task: Task) => void;
  onOpenThread: (threadId: string) => void;
  onNewTask: (at: { status: TaskStatus; epicId: string | null }) => void;
  // To another place in its column.
  onReorder: (task: Task, beforeId: string | null) => void;
  // A move that failed, or whatever else did.
  problem: string | null;
  onDismissProblem: () => void;
  sheet: BoardSheet | null;
  // Null closes the one that's open.
  onSheetChange: (sheet: BoardSheet | null) => void;
  // The card whose menu is open, or that's being started.
  sheetTask: Task | null;
  onOpenMenu: (task: Task) => void;
  onAskStart: (task: Task) => void;
  starting: StartingTask;
  finish: Omit<FinishTaskDialogProps, "onClose">;
  epics: EpicActions;
  // The computer is at something a sheet asked for.
  isWorking: boolean;
  onBack: () => void;
  onRetry: () => void;
  // Once it's offline.
  onConnect: () => void;
}

// A project's board on a narrow screen: the desktop's, one column at a time.
export function BoardScreen({
  connection,
  projectName,
  board,
  error,
  onReload,
  cannotOpen,
  cannotChange,
  status,
  onStatusChange,
  view,
  onViewChange,
  workingThreads,
  projectThread,
  prompts,
  onOpenTask,
  onOpenThread,
  onNewTask,
  onReorder,
  problem,
  onDismissProblem,
  sheet,
  onSheetChange,
  sheetTask,
  onOpenMenu,
  onAskStart,
  onMentionThread,
  onMove,
  onOpenProjectThread,
  git,
  diff,
  files,
  starting,
  finish,
  epics: epicActions,
  isWorking,
  onBack,
  onRetry,
  onConnect,
}: BoardScreenProps) {
  const [epicFilter, pickEpic] = useEpicFilter(board, view.epicFilter);
  const filtered = filterByEpic(board?.tasks ?? [], epicFilter);
  const canChange = !cannotChange && !cannotOpen;
  // Work ends up in the last two, it doesn't start there.
  const addsTo = status === "review" || status === "done" ? "todo" : status;
  const addTask = () =>
    onNewTask({ status: addsTo, epicId: filteredEpicId(epicFilter) });
  const threadRow = projectThread && threadRowOf(projectThread, prompts);
  // Come back to later, it has nothing to confirm any more.
  const shown =
    sheet === "finish" && !finish.pending && !finish.error ? "card" : sheet;
  const sheetProps = (name: BoardSheet) => ({
    isOpen: shown === name,
    onOpenChange: (isOpen: boolean) => {
      if (!isOpen && shown === name) onSheetChange(null);
    },
  });
  const countOf = (s: TaskStatus) => {
    const shown = filtered.filter((t) => t.status === s).length;
    return s === "done" && epicFilter === ALL_EPICS
      ? Math.max(shown, board?.doneCount ?? 0)
      : shown;
  };
  return (
    <MobileScreen
      title={projectName}
      subtitle="Board"
      onBack={onBack}
      padding={0}
      isScrollable={false}
      end={
        <HStack gap={1}>
          <IconButton
            variant="ghost"
            size="lg"
            label="Tools"
            aria-haspopup="dialog"
            aria-expanded={sheet === "tools"}
            icon={<Wrench size={20} />}
            onClick={() => onSheetChange("tools")}
          />
          {canChange && (
            <IconButton
              variant="ghost"
              size="lg"
              label="New task"
              isDisabled={!board}
              icon={<Plus size={20} />}
              onClick={addTask}
            />
          )}
        </HStack>
      }
      footer={
        cannotChange &&
        !cannotOpen && (
          <Text type="supporting" color="secondary" justify="center">
            {cannotChange}
          </Text>
        )
      }
    >
      <VStack xstyle={styles.fill}>
        <ConnectionBanner
          connection={connection}
          onRetry={onRetry}
          onConnect={onConnect}
        />
        {threadRow && isWaiting(threadRow.status) && (
          <Banner
            status="warning"
            container="section"
            title="The project thread waits for you"
            description={THREAD_STATUS[threadRow.status].label}
            endContent={
              <Button
                variant="secondary"
                size="sm"
                label="Open"
                onClick={onOpenProjectThread}
              />
            }
          />
        )}
        {problem && (
          <Banner
            status="error"
            container="section"
            collapsible={false}
            title="Couldn't change the board"
            description={problem}
            isDismissable
            onDismiss={onDismissProblem}
          />
        )}
        {cannotOpen ? (
          <PanelEmptyState
            icon={CircleArrowUp}
            title="No board to show"
            description={cannotOpen}
          />
        ) : board ? (
          <>
            <TabList
              size="lg"
              hasDivider
              value={status}
              onChange={(next) => onStatusChange(next as TaskStatus)}
              xstyle={styles.columns}
            >
              {TASK_STATUSES.map((s) => (
                <Tab
                  key={s}
                  value={s}
                  label={STATUS_LABELS[s]}
                  icon={<StatusDot variant={STATUS_DOT[s]} label="" />}
                  endContent={
                    <Text type="supporting" color="secondary" hasTabularNumbers>
                      {countOf(s)}
                    </Text>
                  }
                />
              ))}
            </TabList>
            <HStack hAlign="between" align="center" xstyle={styles.toolbar}>
              <EpicFilter
                size="lg"
                variant="ghost"
                value={epicFilter}
                onChange={(next) => {
                  pickEpic(next);
                  onViewChange({ epicFilter: next });
                }}
                epics={board.epics}
              />
              <MoreMenu
                label="Board options"
                size="lg"
                alignment="end"
                items={[
                  {
                    label: "Group by epic",
                    icon: <Icon icon={Rows3} size="sm" />,
                    endContent: view.groupByEpic ? (
                      <Icon icon={Check} size="sm" />
                    ) : undefined,
                    onClick: () =>
                      onViewChange({ groupByEpic: !view.groupByEpic }),
                  },
                  { type: "divider" },
                  {
                    label: "Epics",
                    icon: <Icon icon={Layers} size="sm" />,
                    onClick: () => onSheetChange("epics"),
                  },
                ]}
              />
            </HStack>
            <Column
              // Each begins at its top.
              key={status}
              board={board}
              filtered={filtered}
              epicFilter={epicFilter}
              status={status}
              onStatusChange={onStatusChange}
              view={view}
              onViewChange={onViewChange}
              workingThreads={workingThreads}
              canChange={canChange}
              onOpenTask={onOpenTask}
              onOpenThread={onOpenThread}
              onOpenMenu={onOpenMenu}
              onAskStart={onAskStart}
              onReorder={onReorder}
              onAdd={canChange && addsTo === status ? addTask : undefined}
            />
          </>
        ) : error ? (
          <PanelErrorState
            title="Couldn't load the board"
            error={error}
            onRetry={onReload}
          />
        ) : (
          connection.phase !== "offline" && <PanelSkeletonRows />
        )}
      </VStack>
      <TaskMenuSheet
        {...sheetProps("card")}
        task={sheetTask}
        cannotChange={cannotChange}
        isWorking={isWorking}
        onOpen={onOpenTask}
        onStart={onAskStart}
        onOpenThread={onOpenThread}
        onMentionThread={onMentionThread}
        onMove={onMove}
      />
      <StartTaskSheet
        {...sheetProps("start")}
        {...starting}
        task={sheetTask}
        isSharedCheckout={board?.isSharedCheckout ?? false}
        onOpenModels={() => onSheetChange("models")}
      />
      {starting.picks.options && (
        <ModelsSheet
          {...sheetProps("models")}
          agents={starting.picks.models}
          error={starting.picks.modelsError}
          onReload={starting.picks.onReloadModels}
          picked={starting.picks.options}
          onPick={(pick) => {
            starting.picks.onPick(pick);
            onSheetChange(null);
          }}
        />
      )}
      <EpicsSheet
        {...sheetProps("epics")}
        {...epicActions}
        epics={board?.epics ?? []}
        cannotChange={cannotChange}
      />
      <BoardToolsSheet
        {...sheetProps("tools")}
        projectThread={threadRow}
        onOpenProjectThread={onOpenProjectThread}
        // One that's there can be read.
        cannotOpen={threadRow ? undefined : (cannotOpen ?? cannotChange)}
        isWorking={isWorking}
        git={git}
        diff={diff}
        files={files}
      />
      <FinishTaskDialog
        {...finish}
        pending={shown === "finish" ? finish.pending : null}
        error={shown === "finish" ? finish.error : null}
        onClose={() => onSheetChange(null)}
      />
    </MobileScreen>
  );
}

function Column({
  board,
  filtered,
  epicFilter,
  status,
  onStatusChange,
  view,
  onViewChange,
  workingThreads,
  canChange,
  onOpenTask,
  onOpenThread,
  onOpenMenu,
  onAskStart,
  onReorder,
  onAdd,
}: Pick<
  BoardScreenProps,
  | "status"
  | "onStatusChange"
  | "view"
  | "onViewChange"
  | "workingThreads"
  | "onOpenTask"
  | "onOpenThread"
  | "onOpenMenu"
  | "onAskStart"
  | "onReorder"
> & {
  board: ProjectBoard;
  // Its tasks that the epic filter lets through.
  filtered: Task[];
  epicFilter: string;
  canChange: boolean;
  onAdd?: () => void;
}) {
  const [isHeld, setIsHeld] = useState(false);
  const touch = useRef<{ x: number; y: number } | null>(null);
  const { epics } = board;
  const tasks = columnTasks(filtered, status);
  const label = STATUS_LABELS[status];
  const lanes = view.groupByEpic
    ? epicLanes(epics, tasks, epicFilter)
        .map((lane) => ({
          ...lane,
          tasks: tasks.filter((t) => t.epicId === lane.epicId),
        }))
        .filter((lane) => lane.tasks.length > 0)
    : [{ key: ALL_EPICS, label: "", epic: undefined, tasks }];
  const { boardProps, getColumnProps, getCardProps } = useBoardGridFocus({
    columns: lanes.map((lane) => ({
      id: lane.key,
      lane: lane.key,
      label: view.groupByEpic ? `${label}, ${lane.label}` : label,
      cardIds: lane.tasks.map((t) => t.id),
    })),
    onActivate: (id) => {
      const task = tasks.find((t) => t.id === id);
      if (task) onOpenTask(task);
    },
    isDisabled: isHeld,
  });
  const olderDone =
    status === "done" && !view.includeOlderDone
      ? board.doneCount - board.tasks.filter((t) => t.status === "done").length
      : 0;
  const { emptyIcon, emptyTitle, tooltip } = COLUMN_META[status];

  const onTouchEnd = (e: TouchEvent) => {
    const from = touch.current;
    const to = e.changedTouches[0];
    touch.current = null;
    if (!from || !to || isHeld) return;
    const x = to.clientX - from.x;
    const isSideways =
      Math.abs(x) >= SWIPE && Math.abs(x) > 2 * Math.abs(to.clientY - from.y);
    const next =
      TASK_STATUSES[TASK_STATUSES.indexOf(status) + (x < 0 ? 1 : -1)];
    if (isSideways && next) onStatusChange(next);
  };

  return (
    <VStack
      gap={3}
      xstyle={styles.cards}
      onTouchStart={(e: TouchEvent) => {
        const { clientX: x, clientY: y } = e.touches[0];
        // With a second finger it's no swipe.
        touch.current = e.touches.length === 1 ? { x, y } : null;
      }}
      onTouchEnd={onTouchEnd}
    >
      {tasks.length === 0 ? (
        <PanelEmptyState
          icon={emptyIcon}
          title={emptyTitle}
          description={
            epicFilter === ALL_EPICS
              ? tooltip
              : "Of the epic you're looking at. Others may have tasks here."
          }
        />
      ) : (
        <VStack gap={4} {...boardProps} aria-label={label}>
          {lanes.map((lane) => (
            <VStack key={lane.key} gap={2}>
              {view.groupByEpic && (
                <HStack>
                  {lane.epic ? (
                    <EpicToken epic={lane.epic} size="md" />
                  ) : (
                    <Text type="supporting" color="secondary">
                      {lane.label}
                    </Text>
                  )}
                </HStack>
              )}
              <TouchTaskList
                tasks={lane.tasks}
                epics={epics}
                lane={lane.key}
                showEpic={!view.groupByEpic}
                canChange={canChange}
                workingThreads={workingThreads}
                columnProps={getColumnProps(lane.key)}
                getCardProps={getCardProps}
                handlers={{
                  onOpen: onOpenTask,
                  onOpenMenu,
                  onStart: onAskStart,
                  onOpenThread,
                  onReorder,
                }}
                onHeldChange={setIsHeld}
              />
            </VStack>
          ))}
        </VStack>
      )}
      {olderDone > 0 && (
        <Button
          variant="ghost"
          size="lg"
          label={`Load ${olderDone} older`}
          onClick={() => onViewChange({ includeOlderDone: true })}
        />
      )}
      {onAdd && (
        <Button
          variant="secondary"
          size="lg"
          label={`New task in ${label}`}
          icon={<Icon icon={Plus} size="sm" />}
          onClick={onAdd}
        />
      )}
    </VStack>
  );
}
