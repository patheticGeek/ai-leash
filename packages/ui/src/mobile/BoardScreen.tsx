import {
  type BoardColumn,
  columnTasks,
  STATUS_LABELS,
  TASK_STATUSES,
} from "@ai-leash/core/board";
import { promptThreadId, type RemotePrompt } from "@ai-leash/core/remote";
import type { Board, BoardTask, Thread } from "@ai-leash/core/types";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Divider } from "@astryxdesign/core/Divider";
import { Icon } from "@astryxdesign/core/Icon";
import { IconButton } from "@astryxdesign/core/IconButton";
import { HStack, VStack } from "@astryxdesign/core/Stack";
import { StatusDot } from "@astryxdesign/core/StatusDot";
import { Tab, TabList } from "@astryxdesign/core/TabList";
import { Text } from "@astryxdesign/core/Text";
import { spacingVars } from "@astryxdesign/core/theme/tokens.stylex";
import * as stylex from "@stylexjs/stylex";
import { CircleArrowUp, Layers, Plus, Wrench } from "lucide-react";
import { type TouchEvent, useRef, useState } from "react";
import {
  ALL_EPICS,
  epicLanes,
  filterByEpic,
  filteredEpicId,
  NO_EPIC,
  useEpicFilter,
} from "../board/boardEpics";
import { COLUMN_META } from "../board/columnMeta";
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
import { AccessLine } from "./AccessLine";
import { toolsButton } from "./actionsTool";
import { BoardFilterSheet } from "./BoardFilterSheet";
import { BoardToolsSheet, type BoardToolsSheetProps } from "./BoardToolsSheet";
import type { BoardSheet, BoardView } from "./boardSheets";
import { ConnectionBanner } from "./ConnectionBanner";
import type { MobileConnection } from "./computers";
import { type EpicActions, EpicsSheet } from "./EpicsSheet";
import { MobileScreen } from "./MobileScreen";
import { PhoneRows } from "./PhoneRows";
import type { OnSheetChange } from "./PhoneSheet";
import { type StartingTask, StartTaskSheet } from "./StartTaskSheet";
import { TaskMenuSheet, type TaskMenuSheetProps } from "./TaskMenuSheet";
import { ThreadStatusIcon } from "./ThreadStatusIcon";
import { TouchTaskList } from "./TouchTaskList";
import {
  isWaiting,
  THREAD_STATUS,
  type ThreadStatus,
  threadRowOf,
} from "./threadRows";

/** How far a finger goes sideways for the next column, in px. */
const SWIPE = 64;

const styles = stylex.create({
  fill: { height: "100%" },
  // Theirs scroll sideways, the cards under them up and down.
  columns: { flexShrink: 0, paddingInline: spacingVars["--spacing-1"] },
  filter: { flexShrink: 0 },
  // The browser scrolls it up and down; sideways is the next column.
  cards: {
    flexGrow: 1,
    minHeight: 0,
    overflowY: "auto",
    touchAction: "pan-y",
    padding: spacingVars["--spacing-4"],
  },
});

export interface BoardScreenProps
  extends Pick<TaskMenuSheetProps, "onMentionThread" | "onMove">,
    Pick<
      BoardToolsSheetProps,
      | "onOpenProjectThread"
      | "git"
      | "diff"
      | "files"
      | "actionsTool"
      | "terminalsTool"
    > {
  connection: MobileConnection;
  projectName: string;
  // Null until it's known, with why once that can't be.
  board: Board | null;
  error: string | null;
  onReload: () => void;
  // Why this computer has no boards for the phone at all.
  cannotOpen?: string;
  // Why nothing on it can be changed from here.
  cannotChange?: string;
  // The column that shows.
  status: BoardColumn;
  onStatusChange: (status: BoardColumn) => void;
  view: BoardView;
  onViewChange: (changes: Partial<BoardView>) => void;
  // As the desktop's `BoardView` has them.
  workingThreads: Readonly<Record<string, number | null>>;
  // The project's own, once it's in use.
  projectThread: Thread | null;
  prompts: readonly RemotePrompt[];
  onOpenTask: (task: BoardTask) => void;
  onOpenThread: (threadId: string) => void;
  onNewTask: (at: { status: BoardColumn; epicId: string | null }) => void;
  // To another place in its column.
  onReorder: (task: BoardTask, beforeId: string | null) => void;
  // A move that failed, or whatever else did, as the desktop's `error`.
  problem: { title: string; message: string } | null;
  onDismissProblem: () => void;
  sheet: BoardSheet | null;
  onSheetChange: OnSheetChange<BoardSheet>;
  // The card whose menu is open, or that's being started.
  sheetTask: BoardTask | null;
  onOpenMenu: (task: BoardTask) => void;
  onAskStart: (task: BoardTask) => void;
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
  actionsTool,
  terminalsTool,
  starting,
  finish,
  epics: epicActions,
  isWorking,
  onBack,
  onRetry,
  onConnect,
}: BoardScreenProps) {
  const tools = toolsButton(actionsTool);
  const [epicFilter, pickEpic] = useEpicFilter(board, view.epicFilter);
  const filtered = filterByEpic(board?.tasks ?? [], epicFilter);
  const canChange = !cannotChange && !cannotOpen;
  // Work ends up in the last two, it doesn't start there.
  const addsTo = status === "review" || status === "done" ? "todo" : status;
  const addTask = () =>
    onNewTask({ status: addsTo, epicId: filteredEpicId(epicFilter) });
  const threadRow =
    projectThread && threadRowOf(projectThread, projectName, prompts);
  // Come back to later, it has nothing to confirm any more.
  const shown =
    sheet === "finish" && !finish.pending && !finish.error ? "card" : sheet;
  const sheetProps = (name: BoardSheet) => ({
    isOpen: shown === name,
    onClose: () => onSheetChange(null),
  });
  const waitingThreads = new Map<string, ThreadStatus>(
    prompts.map((p) => [promptThreadId(p), p.kind]),
  );
  const epic = board?.epics.find((e) => e.id === epicFilter);
  const filterName =
    epic?.title ?? (epicFilter === NO_EPIC ? "No epic" : "All epics");
  const countOf = (s: BoardColumn) => {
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
        <HStack>
          <IconButton
            variant="ghost"
            size="lg"
            label={tools.label}
            aria-haspopup="dialog"
            aria-expanded={sheet === "tools"}
            icon={<Icon icon={Wrench} size="lg" color={tools.color} />}
            onClick={() => onSheetChange("tools")}
          />
          {canChange && (
            <IconButton
              variant="ghost"
              size="lg"
              label="New task"
              isDisabled={!board}
              icon={<Plus size={24} />}
              onClick={addTask}
            />
          )}
        </HStack>
      }
      footer={
        cannotChange &&
        !cannotOpen && (
          <AccessLine
            reason={cannotChange}
            isOpen={sheet === "access"}
            onOpenChange={(isOpen) => onSheetChange(isOpen ? "access" : null)}
          />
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
          <PhoneRows
            label="Project thread"
            rows={[
              {
                id: "project-thread",
                label: "The project thread waits for you",
                description: THREAD_STATUS[threadRow.status].label,
                startContent: <ThreadStatusIcon status={threadRow.status} />,
                hasChevron: true,
              },
            ]}
            onActivate={onOpenProjectThread}
          />
        )}
        {problem && (
          <Banner
            status="error"
            container="section"
            collapsible={false}
            title={problem.title}
            description={problem.message}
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
              onChange={(next) => onStatusChange(next as BoardColumn)}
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
            <VStack xstyle={styles.filter}>
              <PhoneRows
                label="Which tasks show"
                rows={[
                  {
                    id: "filter",
                    label: `Epic: ${filterName}`,
                    title: filterName,
                    icon: Layers,
                    value: view.groupByEpic ? "Grouped" : undefined,
                    hasChevron: true,
                  },
                ]}
                onActivate={() => onSheetChange("filter")}
              />
              <Divider />
            </VStack>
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
              waitingThreads={waitingThreads}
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
      {sheetTask && (
        <>
          <TaskMenuSheet
            sheet={shown}
            onSheetChange={onSheetChange}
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
            {...starting}
            sheet={shown}
            onSheetChange={onSheetChange}
            task={sheetTask}
          />
        </>
      )}
      <BoardFilterSheet
        {...sheetProps("filter")}
        epics={board?.epics ?? []}
        value={epicFilter}
        onChange={(next) => {
          pickEpic(next);
          onViewChange({ epicFilter: next });
          onSheetChange(null);
        }}
        groupByEpic={view.groupByEpic}
        onGroupByEpicChange={(groupByEpic) => onViewChange({ groupByEpic })}
        onOpenEpics={() => onSheetChange("epics")}
      />
      <EpicsSheet
        {...epicActions}
        sheet={shown}
        onSheetChange={onSheetChange}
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
        actionsTool={actionsTool}
        terminalsTool={terminalsTool}
      />
      <FinishTaskDialog
        {...finish}
        pending={shown === "finish" ? finish.pending : null}
        error={shown === "finish" ? finish.error : null}
        onClose={() => onSheetChange(null, true)}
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
  waitingThreads,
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
  board: Board;
  // Its tasks that the epic filter lets through.
  filtered: BoardTask[];
  epicFilter: string;
  waitingThreads: ReadonlyMap<string, ThreadStatus>;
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
          tasks: tasks.filter((t) => (t.epicId ?? null) === lane.epicId),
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
                waitingThreads={waitingThreads}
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
          label={`Add a task to ${label}`}
          icon={<Icon icon={Plus} size="md" />}
          onClick={onAdd}
        />
      )}
    </VStack>
  );
}
