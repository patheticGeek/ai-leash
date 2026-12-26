import { STATUS_LABELS } from "@ai-leash/core/board";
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
import { BottomSheet } from "@astryxdesign/core/BottomSheet";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { Icon } from "@astryxdesign/core/Icon";
import { IconButton } from "@astryxdesign/core/IconButton";
import {
  MetadataList,
  MetadataListItem,
} from "@astryxdesign/core/MetadataList";
import { HStack, StackItem, VStack } from "@astryxdesign/core/Stack";
import { StatusDot } from "@astryxdesign/core/StatusDot";
import { Text } from "@astryxdesign/core/Text";
import {
  Check,
  EllipsisVertical,
  ExternalLink,
  Play,
  Square,
  SquareKanban,
  Trash2,
} from "lucide-react";
import FinishTaskDialog, {
  type FinishTaskDialogProps,
} from "../board/FinishTaskDialog";
import { EpicToken, PriorityBadge } from "../board/TaskMeta";
import { STATUS_DOT } from "../board/taskColors";
import {
  Copyable,
  ModalSection,
  TaskFieldRow,
  type TaskFields,
} from "../board/taskModal";
import { DescriptionField, TitleField, WorkingFor } from "../board/taskText";
import { PanelRows } from "../panels/PanelRows";
import {
  PanelEmptyState,
  PanelErrorState,
  PanelSkeletonRows,
} from "../panels/PanelStates";
import type { TaskSheet } from "./boardSheets";
import { ConnectionBanner } from "./ConnectionBanner";
import type { MobileConnection } from "./computers";
import { MobileScreen } from "./MobileScreen";
import { permissionName } from "./messageOptions";
import {
  type TaskAgentPicks,
  TaskAgentRows,
  TaskAgentSheets,
} from "./TaskAgent";
import { ThreadStatusIcon } from "./ThreadStatusIcon";
import { startNote } from "./taskNotes";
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
  /** None: none is checked out there. */
  branch?: string;
}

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
  // Its thread: null for one that isn't there any more, or until it's known.
  thread: Thread | null;
  prompts: readonly RemotePrompt[];
  // What its thread was started with. Null: as `thread`.
  runsWith: TaskRunsWith | null;
  // The last thing its agent said.
  lastReply: string | null;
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
  onFinish: () => void;
  finish: Omit<FinishTaskDialogProps, "onClose">;
  onDelete: () => void;
  // The computer is at something a sheet asked for.
  isWorking: boolean;
  // Something that wasn't done.
  problem: string | null;
  onDismissProblem: () => void;
  sheet: TaskSheet | null;
  // Null closes the one that's open.
  onSheetChange: (sheet: TaskSheet | null) => void;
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
  isSharedCheckout,
  cannotChange,
  picks,
  onStart,
  isStarting,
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
  const canStart =
    task !== null && !cannotChange && !task.threadId && task.status !== "done";
  const isOpen = task !== null && !isGone;
  // Come back to later, it has nothing to confirm any more.
  const shown =
    sheet === "finish" && !finish.pending && !finish.error ? "menu" : sheet;
  const sheetProps = (name: TaskSheet) => ({
    isOpen: shown === name,
    onOpenChange: (open: boolean) => {
      if (!open && shown === name) onSheetChange(null);
    },
  });
  return (
    <MobileScreen
      title={task ? taskLabel(task.number) : "Task"}
      subtitle={projectName}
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
            icon={<EllipsisVertical size={20} />}
            onClick={() => onSheetChange("menu")}
          />
        )
      }
      footer={
        isOpen &&
        (canStart ? (
          <VStack gap={1}>
            <Button
              variant="primary"
              size="lg"
              label={isStarting ? "Starting…" : "Start"}
              icon={<Icon icon={Play} size="sm" />}
              isDisabled={isStarting}
              onClick={onStart}
            />
            <Text type="supporting" color="secondary" justify="center">
              {startNote(task, isSharedCheckout)}
            </Text>
          </VStack>
        ) : (
          cannotChange && (
            <Text type="supporting" color="secondary" justify="center">
              {cannotChange}
            </Text>
          )
        ))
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
          cannotChange={cannotChange}
          isSharedCheckout={isSharedCheckout}
          projectName={projectName}
          picks={picks}
          isStarting={isStarting}
          onOpenThread={onOpenThread}
          onFinish={onFinish}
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
          <BottomSheet
            {...sheetProps("menu")}
            label="Task actions"
            height="hug"
          >
            <Menu
              task={task}
              cannotChange={cannotChange}
              isWorking={isWorking}
              onOpenThread={onOpenThread}
              onFinish={onFinish}
              onAskDelete={() => onSheetChange("delete")}
            />
          </BottomSheet>
          {!task.threadId && (
            <TaskAgentSheets
              picks={picks}
              sheet={sheet}
              onSheetChange={onSheetChange}
            />
          )}
          <AlertDialog
            {...sheetProps("delete")}
            title={`Delete ${taskLabel(task.number)}?`}
            description={`“${task.title}” is removed from the board. Its thread, worktree and branch stay.`}
            actionLabel="Delete task"
            isActionLoading={isWorking}
            onAction={onDelete}
          />
          <FinishTaskDialog
            {...finish}
            pending={shown === "finish" ? finish.pending : null}
            error={shown === "finish" ? finish.error : null}
            onClose={() => onSheetChange(null)}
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
  onAskDelete,
}: Pick<
  TaskScreenProps,
  "cannotChange" | "isWorking" | "onOpenThread" | "onFinish"
> & { task: BoardTask; onAskDelete: () => void }) {
  const { threadId } = task;
  const rows = [
    threadId !== undefined && {
      id: "thread",
      label: "Open its thread",
      startContent: <Icon icon={ExternalLink} color="secondary" />,
      run: () => onOpenThread(threadId),
    },
    !cannotChange &&
      task.status !== "done" && {
        id: "finish",
        label: "Finish task",
        startContent: <Icon icon={Check} color="secondary" />,
        run: onFinish,
      },
    !cannotChange && {
      id: "delete",
      label: "Delete task",
      startContent: <Icon icon={Trash2} color="error" />,
      run: onAskDelete,
    },
  ].filter((row) => !!row);
  return (
    <VStack gap={4}>
      <Text type="label">{taskLabel(task.number)}</Text>
      {rows.length > 0 && (
        <PanelRows
          label="Task actions"
          isInset={false}
          rows={rows.map(({ run: _, ...row }) => ({
            ...row,
            isDisabled: isWorking,
          }))}
          onActivate={(id) => rows.find((row) => row.id === id)?.run()}
        />
      )}
      {cannotChange && (
        <Text type="supporting" color="secondary">
          {cannotChange}
        </Text>
      )}
    </VStack>
  );
}

function Details({
  task,
  epics,
  isSharedCheckout,
  projectName,
  thread,
  prompts,
  runsWith,
  lastReply,
  cannotChange,
  picks,
  isStarting,
  onSave,
  onStop,
  onOpenThread,
  onFinish,
  problem,
  onDismissProblem,
  onSheetChange,
}: Pick<
  TaskScreenProps,
  | "epics"
  | "isSharedCheckout"
  | "projectName"
  | "thread"
  | "prompts"
  | "runsWith"
  | "lastReply"
  | "cannotChange"
  | "picks"
  | "isStarting"
  | "onSave"
  | "onStop"
  | "onOpenThread"
  | "onFinish"
  | "problem"
  | "onDismissProblem"
  | "onSheetChange"
> & { task: BoardTask }) {
  const canChange = !cannotChange;
  const setFields = ({ status, priority, ...rest }: Partial<TaskFields>) => {
    if (status === "done" && task.status !== "done") return onFinish();
    onSave({
      ...rest,
      ...(status ? { status } : {}),
      ...(priority ? { priority } : {}),
    });
  };
  return (
    <VStack gap={5} padding={4}>
      <VStack gap={3}>
        <TitleField
          key={task.id}
          title={task.title}
          onSave={canChange ? (title) => onSave({ title }) : undefined}
          buttonSize="lg"
        />
        {canChange ? (
          <TaskFieldRow
            value={task}
            onChange={setFields}
            epics={epics}
            canClearPriority={false}
            size="lg"
          />
        ) : (
          <ReadOnlyFields task={task} epics={epics} />
        )}
      </VStack>
      {problem && (
        <Banner
          status="error"
          collapsible={false}
          title="Couldn't update the task"
          description={problem}
          isDismissable
          onDismiss={onDismissProblem}
        />
      )}
      {task.threadId && (
        <ThreadCard
          task={task}
          thread={thread}
          prompts={prompts}
          lastReply={lastReply}
          onStop={onStop}
          onOpenThread={onOpenThread}
          projectName={projectName}
        />
      )}
      <DescriptionField
        key={task.id}
        description={task.description ?? ""}
        onSave={
          canChange ? (description) => onSave({ description }) : undefined
        }
        buttonSize="lg"
      />
      {task.threadId ? (
        runsWith && (
          <RunsWith runsWith={runsWith} isSharedCheckout={isSharedCheckout} />
        )
      ) : (
        <ModalSection title="Agent">
          <TaskAgentRows
            picks={picks}
            isDisabled={!canChange || isStarting}
            onOpen={onSheetChange}
          />
        </ModalSection>
      )}
      {canChange && (
        <Text type="supporting" color="secondary">
          Changes save as you make them.
        </Text>
      )}
    </VStack>
  );
}

function ReadOnlyFields({
  task,
  epics,
}: {
  task: BoardTask;
  epics: BoardEpic[];
}) {
  const epic = epics.find((e) => e.id === task.epicId);
  const status = STATUS_LABELS[task.status];
  return (
    <HStack gap={3} align="center" wrap="wrap">
      <HStack gap={2} align="center">
        <StatusDot variant={STATUS_DOT[task.status]} label={status} />
        <Text>{status}</Text>
      </HStack>
      <PriorityBadge priority={task.priority} />
      {task.size && <Text color="secondary">{task.size.toUpperCase()}</Text>}
      {epic && <EpicToken epic={epic} size="md" />}
    </HStack>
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
        <HStack gap={2} align="center">
          {row && <ThreadStatusIcon status={row.status} />}
          <StackItem size="fill">
            {row?.status === "running" && row.activity.startedAtMs != null ? (
              <WorkingFor startedAtMs={row.activity.startedAtMs} />
            ) : (
              <Text>
                {row ? THREAD_STATUS[row.status].label : "Its thread"}
              </Text>
            )}
          </StackItem>
        </HStack>
        {lastReply && (
          <VStack gap={1}>
            <Text type="supporting" color="secondary">
              Last reply
            </Text>
            <Text maxLines={4}>{lastReply}</Text>
          </VStack>
        )}
        <HStack gap={2}>
          <StackItem size="fill">
            <Button
              variant="primary"
              size="lg"
              width="100%"
              label="Open thread"
              icon={<Icon icon={ExternalLink} size="sm" />}
              onClick={() => {
                if (threadId) onOpenThread(threadId);
              }}
            />
          </StackItem>
          {isRunning && onStop && (
            <Button
              variant="secondary"
              size="lg"
              label="Stop"
              icon={<Icon icon={Square} size="sm" />}
              onClick={onStop}
            />
          )}
        </HStack>
      </VStack>
    </Card>
  );
}

function RunsWith({
  runsWith: { agent, model, effort, mode, permission, worktree, branch },
  isSharedCheckout,
}: {
  runsWith: TaskRunsWith;
  isSharedCheckout: boolean;
}) {
  const how = mode ?? permissionName(permission);
  return (
    <ModalSection title="Runs with">
      <MetadataList>
        <MetadataListItem label="Agent">{agent.name}</MetadataListItem>
        {model && <MetadataListItem label="Model">{model}</MetadataListItem>}
        {effort && <MetadataListItem label="Effort">{effort}</MetadataListItem>}
        {how && (
          <MetadataListItem label={mode ? "Mode" : "Permission"}>
            {how}
          </MetadataListItem>
        )}
        <MetadataListItem label="Worktree">
          {worktree ? (
            <Copyable text={worktree} size="lg">
              <Text>{worktree}</Text>
            </Copyable>
          ) : (
            "Project checkout"
          )}
        </MetadataListItem>
        {!isSharedCheckout && (
          <MetadataListItem label="Branch">
            {branch ? (
              <Copyable text={branch} size="lg">
                <Text>{branch}</Text>
              </Copyable>
            ) : (
              "Detached"
            )}
          </MetadataListItem>
        )}
      </MetadataList>
    </ModalSection>
  );
}
