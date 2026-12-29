import type { RemotePrompt } from "@ai-leash/core/remote";
import { taskLabel } from "@ai-leash/core/text";
import type {
  AgentRef,
  BoardEpic,
  BoardTask,
  Permission,
  TaskPatch,
  Thread,
} from "@ai-leash/core/types";
import { AlertDialog } from "@astryxdesign/core/AlertDialog";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { Divider } from "@astryxdesign/core/Divider";
import { Icon } from "@astryxdesign/core/Icon";
import { IconButton } from "@astryxdesign/core/IconButton";
import { HStack, StackItem, VStack } from "@astryxdesign/core/Stack";
import { StatusDot } from "@astryxdesign/core/StatusDot";
import { Text } from "@astryxdesign/core/Text";
import { Timestamp } from "@astryxdesign/core/Timestamp";
import { spacingVars } from "@astryxdesign/core/theme/tokens.stylex";
import * as stylex from "@stylexjs/stylex";
import {
  Ban,
  Check,
  EllipsisVertical,
  ExternalLink,
  MessageSquare,
  Play,
  Square,
  SquareKanban,
  Trash2,
} from "lucide-react";
import { taskPlaces } from "../board/cards";
import FinishTaskDialog, {
  type FinishTaskDialogProps,
} from "../board/FinishTaskDialog";
import { TaskLinkFields } from "../board/TaskLinkFields";
import type { TaskFields } from "../board/taskModal";
import { DescriptionField, TitleField, WorkingFor } from "../board/taskText";
import { useUiHost } from "../host";
import {
  PanelEmptyState,
  PanelErrorState,
  PanelSkeletonRows,
} from "../panels/PanelStates";
import { AccessLine } from "./AccessLine";
import type { TaskFieldSheet, TaskSheet } from "./boardSheets";
import { ConnectionBanner } from "./ConnectionBanner";
import type { MobileConnection } from "./computers";
import { MobileScreen } from "./MobileScreen";
import type { OptionPage } from "./messageSheets";
import { OptionsSheet } from "./OptionsSheet";
import { PhoneDivider, PhoneNote, type PhoneRow, PhoneRows } from "./PhoneRows";
import { type OnSheetChange, PhoneSheet } from "./PhoneSheet";
import type { TaskAgentPicks } from "./TaskAgent";
import { TaskFieldRows, TaskFieldSheets } from "./TaskFields";
import {
  TaskCheckoutFacts,
  TaskThreadFacts,
  TaskThreadPicks,
  TaskTimes,
  TextSection,
} from "./TaskSections";
import { ThreadStatusIcon } from "./ThreadStatusIcon";
import { THREAD_STATUS, threadRowOf } from "./threadRows";

/** What a task's thread runs with, by name. */
export interface TaskRunsWith {
  agent: AgentRef;
  /** None, as the next: the agent's own default. */
  model?: string;
  effort?: string;
  /** One of the agent's own, in the place of `permission`. */
  mode?: string;
  permission?: Permission;
  /** The folder's name. None: it works in the project's own. */
  worktree?: string;
  /** Where it works, to copy. */
  checkoutPath?: string;
  /** None: none is checked out there. */
  branch?: string;
}

const styles = stylex.create({
  // What isn't a row, in line with the rows' own text.
  text: { paddingInline: spacingVars["--spacing-4"] },
  title: { paddingBlockStart: spacingVars["--spacing-4"] },
  details: { paddingBlockEnd: spacingVars["--spacing-6"] },
});

export interface TaskScreenProps {
  connection: MobileConnection;
  projectName: string;
  // Null until it's known, with why once that can't be.
  task: BoardTask | null;
  error: string | null;
  onReload: () => void;
  // It was deleted meanwhile.
  isGone: boolean;
  epics: BoardEpic[];
  isSharedCheckout: boolean;
  // The computer is too old for a task's own ID and links, and for dropped
  // ones.
  isOldHost?: boolean;
  // Its thread: null for one that isn't there any more, or until it's known.
  thread: Thread | null;
  prompts: readonly RemotePrompt[];
  // What its thread was started with. Null: as `thread`.
  runsWith: TaskRunsWith | null;
  // The last thing its agent said; `createdAt` in epoch seconds.
  lastReply: { content: string; createdAt: number } | null;
  // Why nothing about it can be changed from here.
  cannotChange?: string;
  // Who is to work on it, until it's started.
  picks: TaskAgentPicks;
  onSave: (patch: TaskPatch) => void;
  // At once, with what's picked.
  onStart: () => void;
  isStarting: boolean;
  // Left out when the turn that runs can't be ended from here.
  onStop?: () => void;
  onOpenThread: (threadId: string) => void;
  // `isDropped`: nobody is going to do it.
  onFinish: (isDropped: boolean) => void;
  finish: Omit<FinishTaskDialogProps, "onClose">;
  onDelete: () => void;
  // The computer is at something a sheet asked for.
  isWorking: boolean;
  // Something that wasn't done.
  problem: string | null;
  onDismissProblem: () => void;
  sheet: TaskSheet | null;
  onSheetChange: OnSheetChange<TaskSheet>;
  onBack: () => void;
  onRetry: () => void;
  // Once it's offline.
  onConnect: () => void;
}

// One task: the desktop's details dialog as a screen. What's changed is saved
// at once.
export function TaskScreen({
  connection,
  projectName,
  task,
  error,
  onReload,
  isGone,
  epics,
  isSharedCheckout,
  isOldHost = false,
  cannotChange,
  picks,
  onSave,
  onOpenThread,
  onFinish,
  finish,
  onDelete,
  isWorking,
  sheet,
  onSheetChange,
  onBack,
  onRetry,
  onConnect,
  ...details
}: TaskScreenProps) {
  const isOpen = task !== null && !isGone;
  // Come back to later, it has nothing to confirm any more.
  const shown =
    sheet === "finish" && !finish.pending && !finish.error ? "menu" : sheet;
  const sheetProps = (name: TaskSheet) => ({
    isOpen: shown === name,
    onOpenChange: (open: boolean) => {
      if (!open && shown === name) onSheetChange(null, true);
    },
  });
  const setFields = ({ status, priority, ...rest }: Partial<TaskFields>) => {
    if (status === "done" && task?.status !== "done") return onFinish(false);
    onSheetChange(null, true);
    onSave({
      ...rest,
      ...(status ? { status } : {}),
      ...(priority ? { priority } : {}),
    });
  };
  return (
    <MobileScreen
      title={task ? taskLabel(task) : "Task"}
      subtitle={`${projectName} board`}
      onBack={onBack}
      padding={0}
      end={
        isOpen && (
          <IconButton
            variant="ghost"
            size="lg"
            label="Task actions"
            aria-haspopup="dialog"
            aria-expanded={sheet === "menu"}
            icon={<EllipsisVertical size={24} />}
            onClick={() => onSheetChange("menu")}
          />
        )
      }
      footer={
        isOpen &&
        cannotChange && (
          <AccessLine
            reason={cannotChange}
            isOpen={shown === "access"}
            onOpenChange={(isOpen) => onSheetChange(isOpen ? "access" : null)}
          />
        )
      }
    >
      <ConnectionBanner
        connection={connection}
        onRetry={onRetry}
        onConnect={onConnect}
      />
      {isGone ? (
        <PanelEmptyState
          icon={SquareKanban}
          title="This task is gone"
          description="It was deleted from the board."
        />
      ) : task ? (
        <Details
          task={task}
          epics={epics}
          cannotChange={cannotChange}
          isSharedCheckout={isSharedCheckout}
          isOldHost={isOldHost}
          projectName={projectName}
          picks={picks}
          onSave={onSave}
          onOpenThread={onOpenThread}
          onSheetChange={onSheetChange}
          {...details}
        />
      ) : error ? (
        <PanelErrorState
          title="Couldn't load the task"
          error={error}
          onRetry={onReload}
        />
      ) : (
        connection.phase !== "offline" && <PanelSkeletonRows />
      )}
      {isOpen && (
        <>
          <PhoneSheet
            isOpen={shown === "menu"}
            onClose={() => onSheetChange(null, true)}
            title={taskLabel(task)}
          >
            <Menu
              task={task}
              cannotChange={cannotChange}
              isWorking={isWorking}
              onOpenThread={onOpenThread}
              onFinish={onFinish}
              isOldHost={isOldHost}
              onAskDelete={() => onSheetChange("delete")}
            />
          </PhoneSheet>
          <TaskFieldSheets
            sheet={cannotChange ? null : shown}
            onClose={() => onSheetChange(null, true)}
            value={task}
            onChange={setFields}
            epics={epics}
            canClearPriority={false}
          />
          {!task.threadId && (
            <OptionsSheet
              {...picks}
              sheet={shown}
              onSheetChange={onSheetChange}
            />
          )}
          <AlertDialog
            {...sheetProps("delete")}
            title={`Delete ${taskLabel(task)}?`}
            description={`“${task.title}” is removed from the board. Its thread, worktree and branch stay.`}
            actionLabel="Delete task"
            isActionLoading={isWorking}
            onAction={onDelete}
          />
          <FinishTaskDialog
            {...finish}
            pending={shown === "finish" ? finish.pending : null}
            error={shown === "finish" ? finish.error : null}
            onClose={() => onSheetChange(null, true)}
          />
        </>
      )}
    </MobileScreen>
  );
}

function Menu({
  task,
  cannotChange,
  isWorking,
  onOpenThread,
  onFinish,
  isOldHost,
  onAskDelete,
}: Pick<
  TaskScreenProps,
  "isOldHost" | "cannotChange" | "isWorking" | "onOpenThread" | "onFinish"
> & { task: BoardTask; onAskDelete: () => void }) {
  const { openExternal } = useUiHost();
  const { threadId } = task;
  const rows: (PhoneRow & { run: () => void })[] = [
    ...(threadId
      ? [
          {
            id: "thread",
            label: "Open its thread",
            icon: MessageSquare,
            run: () => onOpenThread(threadId),
          },
        ]
      : []),
    ...taskPlaces(task).map(({ url, ...place }) => ({
      ...place,
      icon: ExternalLink,
      run: () => openExternal(url),
    })),
    ...(!cannotChange && task.status !== "done"
      ? [
          {
            id: "finish",
            label: "Finish task",
            icon: Check,
            run: () => onFinish(false),
          },
        ]
      : []),
    ...(!cannotChange && !isOldHost && task.status !== "done"
      ? [
          {
            id: "drop",
            label: "Drop task",
            description: "To Done, marked Dropped",
            icon: Ban,
            run: () => onFinish(true),
          },
        ]
      : []),
    ...(cannotChange
      ? []
      : [
          {
            id: "delete",
            label: "Delete task",
            icon: Trash2,
            isDestructive: true,
            run: onAskDelete,
          },
        ]),
  ];
  return (
    <>
      {rows.length > 0 && (
        <PhoneRows
          label="Task actions"
          rows={rows.map(({ run: _, ...row }) => ({
            ...row,
            isDisabled: isWorking,
          }))}
          onActivate={(id) => rows.find((row) => row.id === id)?.run()}
        />
      )}
      {cannotChange && <PhoneNote>{cannotChange}</PhoneNote>}
    </>
  );
}

function Details({
  task,
  epics,
  isSharedCheckout,
  isOldHost,
  projectName,
  thread,
  prompts,
  runsWith,
  lastReply,
  cannotChange,
  picks,
  onStart,
  isStarting,
  onSave,
  onStop,
  onOpenThread,
  problem,
  onDismissProblem,
  onSheetChange,
}: Pick<
  TaskScreenProps,
  | "epics"
  | "isSharedCheckout"
  | "isOldHost"
  | "projectName"
  | "thread"
  | "prompts"
  | "runsWith"
  | "lastReply"
  | "cannotChange"
  | "picks"
  | "onStart"
  | "isStarting"
  | "onSave"
  | "onStop"
  | "onOpenThread"
  | "problem"
  | "onDismissProblem"
> & {
  task: BoardTask;
  onSheetChange: (sheet: TaskFieldSheet | OptionPage) => void;
}) {
  const canChange = !cannotChange;
  return (
    <VStack gap={2} xstyle={styles.details}>
      <VStack xstyle={[styles.text, styles.title]}>
        <TitleField
          key={task.id}
          title={task.title}
          onSave={canChange ? (title) => onSave({ title }) : undefined}
          buttonSize="lg"
          level={1}
        />
      </VStack>
      <TaskFieldRows
        value={task}
        epics={epics}
        onOpen={canChange ? onSheetChange : undefined}
      />
      {problem && (
        <VStack xstyle={styles.text}>
          <Banner
            status="error"
            collapsible={false}
            title="Couldn't update the task"
            description={problem}
            isDismissable
            onDismiss={onDismissProblem}
          />
        </VStack>
      )}
      <PhoneDivider />
      <DescriptionField
        key={task.id}
        description={task.description ?? ""}
        onSave={
          canChange ? (description) => onSave({ description }) : undefined
        }
        buttonSize="lg"
        Section={TextSection}
      />
      <TextSection title="Its thread">
        {task.threadId ? (
          <ThreadCard
            task={task}
            thread={thread}
            prompts={prompts}
            lastReply={lastReply}
            onStop={onStop}
            onOpenThread={onOpenThread}
            projectName={projectName}
          />
        ) : (
          <NotStartedCard
            task={task}
            isSharedCheckout={isSharedCheckout}
            canStart={canChange && task.status !== "done"}
            isStarting={isStarting}
            onStart={onStart}
          />
        )}
      </TextSection>
      <PhoneDivider />
      {task.threadId ? (
        runsWith && <TaskThreadFacts runsWith={runsWith} />
      ) : (
        <TaskThreadPicks
          picks={picks}
          isDisabled={!canChange || isStarting}
          onOpen={onSheetChange}
        />
      )}
      {(!task.threadId || runsWith) && (
        <TaskCheckoutFacts runsWith={runsWith} isShared={isSharedCheckout} />
      )}
      {canChange && !isOldHost && (
        <TaskLinkFields
          key={`${task.id} links`}
          task={task}
          onSave={onSave}
          size="lg"
          Section={TextSection}
        />
      )}
      <TaskTimes task={task} />
    </VStack>
  );
}

function NotStartedCard({
  task,
  isSharedCheckout,
  canStart,
  isStarting,
  onStart,
}: Pick<TaskScreenProps, "isSharedCheckout" | "isStarting" | "onStart"> & {
  task: BoardTask;
  canStart: boolean;
}) {
  return (
    <Card variant="muted" padding={4}>
      <VStack gap={3}>
        <HStack gap={3} align="center">
          <StatusDot variant="neutral" label="Not started" />
          <StackItem size="fill">
            <VStack>
              <Text>Not started</Text>
              <Text type="supporting" color="secondary">
                {task.status === "done"
                  ? "It was finished without a thread."
                  : isSharedCheckout
                    ? "Starting runs its thread in the project's checkout."
                    : "Starting creates a worktree on a new branch for its thread."}
              </Text>
            </VStack>
          </StackItem>
        </HStack>
        {canStart && (
          <Button
            variant="primary"
            size="lg"
            width="100%"
            label={isStarting ? "Starting…" : "Start"}
            icon={<Icon icon={Play} size="md" />}
            isDisabled={isStarting}
            onClick={onStart}
          />
        )}
      </VStack>
    </Card>
  );
}

// How its thread is, and the last thing it said.
function ThreadCard({
  task,
  thread,
  prompts,
  lastReply,
  onStop,
  onOpenThread,
  projectName,
}: Pick<
  TaskScreenProps,
  "thread" | "prompts" | "lastReply" | "onStop" | "onOpenThread" | "projectName"
> & { task: BoardTask }) {
  const row = thread && threadRowOf(thread, projectName, prompts);
  const isRunning = thread?.state === "running";
  const { threadId } = task;
  return (
    <Card variant="muted" padding={4}>
      <VStack gap={3}>
        <HStack gap={3} align="center">
          {row && <ThreadStatusIcon status={row.status} />}
          <StackItem size="fill">
            <VStack>
              {row?.status === "running" && row.activity.startedAtMs != null ? (
                <WorkingFor startedAtMs={row.activity.startedAtMs} />
              ) : (
                <Text>
                  {row?.status === "running"
                    ? "Working"
                    : THREAD_STATUS[row?.status ?? "idle"].label}
                </Text>
              )}
              {thread && (
                <Text type="supporting" color="secondary">
                  {thread.title ?? taskLabel(task)} · last active{" "}
                  <Timestamp
                    value={thread.updatedAt}
                    format="relative"
                    isLive
                    hasTooltip={false}
                  />
                </Text>
              )}
            </VStack>
          </StackItem>
        </HStack>
        <HStack gap={2}>
          {isRunning && onStop && (
            <Button
              size="lg"
              width="100%"
              label="Stop"
              icon={<Icon icon={Square} size="md" />}
              onClick={onStop}
            />
          )}
          <Button
            variant="primary"
            size="lg"
            width="100%"
            label="Open thread"
            icon={<Icon icon={ExternalLink} size="md" />}
            onClick={() => {
              if (threadId) onOpenThread(threadId);
            }}
          />
        </HStack>
        {lastReply && (
          <>
            <Divider />
            <VStack gap={1}>
              <Text type="supporting" color="secondary">
                Last reply ·{" "}
                <Timestamp
                  value={lastReply.createdAt}
                  format="time"
                  hasTooltip={false}
                />
              </Text>
              <Text maxLines={6}>{lastReply.content}</Text>
            </VStack>
          </>
        )}
      </VStack>
    </Card>
  );
}
