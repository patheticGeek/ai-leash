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
import { Icon } from "@astryxdesign/core/Icon";
import { IconButton } from "@astryxdesign/core/IconButton";
import { HStack, StackItem, VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import {
  borderVars,
  colorVars,
  spacingVars,
} from "@astryxdesign/core/theme/tokens.stylex";
import * as stylex from "@stylexjs/stylex";
import {
  Check,
  EllipsisVertical,
  MessageSquare,
  Play,
  Square,
  SquareKanban,
  Trash2,
} from "lucide-react";
import type { ReactNode } from "react";
import FinishTaskDialog, {
  type FinishTaskDialogProps,
} from "../board/FinishTaskDialog";
import type { TaskFields } from "../board/taskModal";
import { DescriptionField, TitleField, WorkingFor } from "../board/taskText";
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
import { permissionName } from "./messageOptions";
import type { OptionPage } from "./messageSheets";
import { OptionsSheet } from "./OptionsSheet";
import { PhoneFacts } from "./PhoneFacts";
import {
  PhoneDivider,
  PhoneNote,
  type PhoneRow,
  PhoneRows,
  PhoneSection,
} from "./PhoneRows";
import { type OnSheetChange, PhoneSheet } from "./PhoneSheet";
import { type TaskAgentPicks, TaskAgentRows } from "./TaskAgent";
import { TaskFieldRows, TaskFieldSheets } from "./TaskFields";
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

const styles = stylex.create({
  // What isn't a row, in line with the rows' own text.
  text: { paddingInline: spacingVars["--spacing-4"] },
  title: { paddingBlockStart: spacingVars["--spacing-4"] },
  details: { paddingBlockEnd: spacingVars["--spacing-6"] },
  card: { overflow: "clip" },
  // Both as wide, all along the card's bottom.
  actions: {
    borderBlockStartWidth: borderVars["--border-width"],
    borderBlockStartStyle: "solid",
    borderBlockStartColor: colorVars["--color-border"],
  },
  action: { borderRadius: 0 },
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
  cannotChange,
  picks,
  onSave,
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
      if (!open && shown === name) onSheetChange(null, true);
    },
  });
  const setFields = ({ status, priority, ...rest }: Partial<TaskFields>) => {
    if (status === "done" && task?.status !== "done") return onFinish();
    onSheetChange(null, true);
    onSave({
      ...rest,
      ...(status ? { status } : {}),
      ...(priority ? { priority } : {}),
    });
  };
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
            icon={<EllipsisVertical size={24} />}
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
              width="100%"
              label={isStarting ? "Starting…" : "Start"}
              icon={<Icon icon={Play} size="md" />}
              isDisabled={isStarting}
              onClick={onStart}
            />
            <Text type="supporting" color="secondary" justify="center">
              {startNote(task, isSharedCheckout)}
            </Text>
          </VStack>
        ) : (
          cannotChange && (
            <AccessLine
              reason={cannotChange}
              isOpen={shown === "access"}
              onOpenChange={(isOpen) => onSheetChange(isOpen ? "access" : null)}
            />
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
          epics={epics}
          cannotChange={cannotChange}
          isSharedCheckout={isSharedCheckout}
          projectName={projectName}
          picks={picks}
          isStarting={isStarting}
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
            title={taskLabel(task.number)}
          >
            <Menu
              task={task}
              cannotChange={cannotChange}
              isWorking={isWorking}
              onOpenThread={onOpenThread}
              onFinish={onFinish}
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
  onAskDelete,
}: Pick<
  TaskScreenProps,
  "cannotChange" | "isWorking" | "onOpenThread" | "onFinish"
> & { task: BoardTask; onAskDelete: () => void }) {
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
    ...(!cannotChange && task.status !== "done"
      ? [{ id: "finish", label: "Finish task", icon: Check, run: onFinish }]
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
  | "problem"
  | "onDismissProblem"
> & {
  task: BoardTask;
  onSheetChange: (sheet: TaskFieldSheet | OptionPage) => void;
}) {
  const canChange = !cannotChange;
  return (
    <VStack gap={2} xstyle={styles.details}>
      <VStack gap={4} xstyle={[styles.text, styles.title]}>
        <TitleField
          key={task.id}
          title={task.title}
          onSave={canChange ? (title) => onSave({ title }) : undefined}
          buttonSize="lg"
          level={1}
        />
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
      </VStack>
      <TaskFieldRows
        value={task}
        epics={epics}
        onOpen={canChange ? onSheetChange : undefined}
      />
      <PhoneDivider />
      <DescriptionField
        key={task.id}
        description={task.description ?? ""}
        onSave={
          canChange ? (description) => onSave({ description }) : undefined
        }
        buttonSize="lg"
        Section={DescriptionSection}
      />
      {task.threadId ? (
        runsWith && (
          <RunsWith runsWith={runsWith} isSharedCheckout={isSharedCheckout} />
        )
      ) : (
        <PhoneSection title="Agent">
          <TaskAgentRows
            picks={picks}
            isDisabled={!canChange || isStarting}
            onOpen={onSheetChange}
          />
        </PhoneSection>
      )}
      {canChange && <PhoneNote>Changes save as you make them.</PhoneNote>}
    </VStack>
  );
}

const DescriptionSection = ({
  title,
  action,
  children,
}: {
  title: string;
  action?: ReactNode;
  children: ReactNode;
}) => (
  <PhoneSection title={title} end={action}>
    <VStack xstyle={styles.text}>{children}</VStack>
  </PhoneSection>
);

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
    <Card padding={0} xstyle={styles.card}>
      <VStack gap={3} padding={4}>
        <HStack gap={3} align="center">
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
      </VStack>
      <HStack xstyle={styles.actions}>
        {isRunning && onStop && (
          <Button
            variant="ghost"
            size="lg"
            width="100%"
            label="Stop"
            icon={<Icon icon={Square} size="md" />}
            xstyle={styles.action}
            onClick={onStop}
          />
        )}
        <Button
          variant="ghost"
          size="lg"
          width="100%"
          label="Open thread"
          icon={<Icon icon={MessageSquare} size="md" />}
          xstyle={styles.action}
          onClick={() => {
            if (threadId) onOpenThread(threadId);
          }}
        />
      </HStack>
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
  return (
    <PhoneSection title="Runs with">
      <PhoneFacts
        label="Runs with"
        facts={[
          { name: "Agent", value: agent.name },
          { name: "Model", value: model },
          { name: "Effort", value: effort },
          {
            name: mode ? "Mode" : "Permission",
            value: mode ?? permissionName(permission),
          },
          {
            name: "Worktree",
            value: worktree ?? "Project checkout",
            copyText: worktree ?? undefined,
          },
          ...(isSharedCheckout
            ? []
            : [
                {
                  name: "Branch",
                  value: branch ?? "Detached",
                  copyText: branch ?? undefined,
                },
              ]),
        ]}
      />
    </PhoneSection>
  );
}
