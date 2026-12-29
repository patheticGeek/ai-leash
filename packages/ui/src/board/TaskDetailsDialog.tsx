import { threadsOf } from "@ai-leash/core/board";
import { folderName, taskLabel } from "@ai-leash/core/text";
import type {
  BoardEpic,
  BoardTask,
  LinkedThread,
  TaskPatch,
  Thread,
  ThreadPick,
} from "@ai-leash/core/types";
import { AlertDialog } from "@astryxdesign/core/AlertDialog";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { Icon } from "@astryxdesign/core/Icon";
import {
  MetadataList,
  MetadataListItem,
} from "@astryxdesign/core/MetadataList";
import { MoreMenu } from "@astryxdesign/core/MoreMenu";
import { HStack, StackItem, VStack } from "@astryxdesign/core/Stack";
import { StatusDot } from "@astryxdesign/core/StatusDot";
import { Text } from "@astryxdesign/core/Text";
import { Timestamp } from "@astryxdesign/core/Timestamp";
import { ExternalLink, Play, Square, Trash2 } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { useUiHost } from "../host";
import { TaskAgentSummary, type TaskThreadAgent } from "./AgentFields";
import { isStartable, taskPlaces, threadName } from "./cards";
import { TaskLinkFields } from "./TaskLinkFields";
import { STATUS_DOT } from "./taskColors";
import {
  CheckoutSection,
  ModalSection,
  TaskFieldRow,
  type TaskFields,
  TaskModalFrame,
} from "./taskModal";
import { DescriptionField, TitleField, WorkingFor } from "./taskText";

// One of a task's threads, as the window shows it.
export interface TaskThread {
  thread: LinkedThread;
  // Undefined when it isn't loaded: done long ago, say.
  summary: Thread | undefined;
}

// What a thread runs with, and where.
export interface TaskThreadSetup {
  agent: TaskThreadAgent;
  worktreePath: string | null;
  // What its checkout has checked out; null when no branch is.
  branch: string | null;
}

// Nobody works on it: Start, unless it's done.
function NotStarted({
  task,
  sharedCheckout,
  isStarting,
  onStart,
}: {
  task: BoardTask;
  sharedCheckout: boolean;
  isStarting: boolean;
  onStart: () => void;
}) {
  const canStart = task.status !== "done";
  return (
    <Card variant="muted" padding={4}>
      <HStack gap={3} vAlign="center">
        <StatusDot variant="neutral" label="Not started" />
        <StackItem size="fill">
          <VStack gap={0}>
            <Text>{threadsOf(task).length > 0 ? "Idle" : "Not started"}</Text>
            <Text type="supporting" color="secondary">
              {!canStart
                ? "It was finished without a thread."
                : sharedCheckout
                  ? "Starting runs a new thread in the project's checkout."
                  : "Starting creates a worktree on a new branch for a new thread."}
            </Text>
          </VStack>
        </StackItem>
        {/* The buttons keep their width; the text beside them wraps. */}
        {canStart && (
          <StackItem>
            <Button
              variant="primary"
              label={isStarting ? "Starting…" : "Start"}
              icon={<Icon icon={Play} size="sm" />}
              isDisabled={isStarting}
              onClick={onStart}
            />
          </StackItem>
        )}
      </HStack>
    </Card>
  );
}

// A thread's title and live state: a pulsing dot and elapsed time while it
// works, Stop and Open thread.
function ThreadState({
  task,
  thread,
  summary,
  onStop,
  onOpen,
}: TaskThread & {
  task: BoardTask;
  onStop: () => void;
  onOpen: () => void;
}) {
  const isWorking = summary?.state === "running";
  const since = summary?.runningSince;
  return (
    <Card variant="muted" padding={4}>
      <HStack gap={3} vAlign="center">
        {isWorking ? (
          <StatusDot variant="accent" isPulsing label="Working" />
        ) : (
          <StatusDot
            variant={thread.isDone ? STATUS_DOT.done : STATUS_DOT[task.status]}
            label={thread.isDone ? "Done" : "Idle"}
          />
        )}
        <StackItem size="fill">
          <VStack gap={0}>
            <Text>{threadName(thread)}</Text>
            <Text type="supporting" color="secondary">
              {isWorking && since !== undefined ? (
                <WorkingFor startedAtMs={since * 1000} />
              ) : isWorking ? (
                "Working"
              ) : thread.isDone ? (
                "Done"
              ) : (
                "Idle"
              )}
              {summary?.worktreePath &&
                ` · ${folderName(summary.worktreePath)}`}
              {summary && !isWorking && (
                <>
                  {" · last active "}
                  <Timestamp
                    value={summary.updatedAt}
                    format="relative"
                    isLive
                  />
                </>
              )}
            </Text>
          </VStack>
        </StackItem>
        {/* The buttons keep their width; a long thread title wraps. */}
        <StackItem>
          <HStack gap={3} vAlign="center">
            {isWorking && (
              <Button
                label="Stop"
                icon={<Icon icon={Square} size="sm" />}
                onClick={onStop}
              />
            )}
            <Button
              variant={thread.isDone ? "secondary" : "primary"}
              label="Open thread"
              icon={<Icon icon={ExternalLink} size="sm" />}
              onClick={onOpen}
            />
          </HStack>
        </StackItem>
      </HStack>
    </Card>
  );
}

export interface TaskDetailsDialogProps {
  // The task as it is now, whole (`board.task`); null closes the window.
  task: BoardTask | null;
  onClose: () => void;
  projectRoot: string;
  epics: BoardEpic[];
  // The project isn't a git repository: its tasks share its one checkout.
  sharedCheckout: boolean;
  // All that are linked to it, those that aren't done first.
  threads: readonly TaskThread[];
  // What its thread runs with, when it's only one.
  setup: TaskThreadSetup | null;
  // Each of these rejects with the message to show.
  onSave: (patch: TaskPatch) => Promise<void>;
  // Moving it to Done, which removes its worktree: not a plain `onSave`.
  // `isDropped`: nobody is going to do it.
  onFinish: (isDropped: boolean) => Promise<void>;
  // Starts it with its saved agent settings.
  onStart: () => Promise<void>;
  onDelete: () => Promise<void>;
  onStop: (threadId: string) => void;
  onOpenThread: (threadId: string) => void;
  // The model, effort and permission rows (`TaskAgentFields`), whose
  // options are the app's; shown while it can be started.
  renderAgentFields: (
    pick: ThreadPick,
    onChange: (pick: ThreadPick) => void,
  ) => ReactNode;
}

// Task details: opens on a card click (or its ⋯ > Open). Fields save as
// they change, so there's no Save. The agent settings stay editable while
// it can be started; the rail then shows what its thread runs with.
export default function TaskDetailsDialog({
  task,
  onClose,
  projectRoot,
  epics,
  sharedCheckout,
  threads,
  setup,
  onSave,
  onFinish,
  onStart,
  onDelete,
  onStop,
  onOpenThread,
  renderAgentFields,
}: TaskDetailsDialogProps) {
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [starting, setStarting] = useState(false);
  // A title or description edit not yet saved — a backdrop click asks first.
  const [titleDirty, setTitleDirty] = useState(false);
  const [descriptionDirty, setDescriptionDirty] = useState(false);
  const [linksDirty, setLinksDirty] = useState(false);
  const { openExternal } = useUiHost();
  const taskId = task?.id;

  // biome-ignore lint/correctness/useExhaustiveDependencies: reset per task
  useEffect(() => {
    setError(null);
    setConfirmDelete(false);
  }, [taskId]);

  if (!task) return null;

  // Nobody works on it, or ever did.
  const isOpenToStart = isStartable(task) || threads.length === 0;

  const save = (patch: TaskPatch) => {
    setError(null);
    onSave(patch).catch((err) => setError(String(err)));
  };

  const finish = (isDropped: boolean) => {
    onFinish(isDropped).catch((err) => setError(String(err)));
  };

  const setFields = (patch: Partial<TaskFields>) => {
    if (patch.status === "done" && task.status !== "done") {
      finish(false);
      return;
    }
    const { priority, ...rest } = patch;
    save(priority === null ? rest : { ...rest, priority });
  };

  async function start() {
    if (starting) return;
    setStarting(true);
    setError(null);
    try {
      await onStart();
    } catch (err) {
      setError(String(err));
    }
    setStarting(false);
  }

  async function remove() {
    setDeleting(true);
    try {
      await onDelete();
      setConfirmDelete(false);
      onClose();
    } catch (err) {
      setConfirmDelete(false);
      setError(String(err));
    }
    setDeleting(false);
  }

  return (
    <>
      <TaskModalFrame
        isOpen
        onOpenChange={(open) => !open && onClose()}
        isDirty={titleDirty || descriptionDirty || linksDirty}
        title={taskLabel(task)}
        subtitle={`${folderName(projectRoot)} board`}
        endContent={
          <MoreMenu
            label="Task actions"
            alignment="end"
            items={[
              ...taskPlaces(task).map(({ label, url }) => ({
                label,
                onClick: () => openExternal(url),
              })),
              ...(task.status !== "done"
                ? [
                    {
                      label: "Finish task",
                      onClick: () => finish(false),
                    },
                    { label: "Drop task", onClick: () => finish(true) },
                  ]
                : []),
              { type: "divider" as const },
              {
                label: "Delete task",
                variant: "destructive" as const,
                onClick: () => setConfirmDelete(true),
              },
            ]}
          />
        }
        main={
          <>
            <VStack gap={3}>
              <TitleField
                key={task.id}
                title={task.title}
                onSave={(title) => save({ title })}
                onDirtyChange={setTitleDirty}
              />
              <TaskFieldRow
                value={task}
                onChange={setFields}
                epics={epics}
                canClearPriority={false}
              />
            </VStack>
            {error && (
              <Banner
                status="error"
                title="Couldn't update the task"
                description={error}
                isDismissable
                onDismiss={() => setError(null)}
              />
            )}
            <DescriptionField
              key={task.id}
              description={task.description ?? ""}
              onSave={(description) => save({ description })}
              onDirtyChange={setDescriptionDirty}
            />
            <ModalSection title="Threads">
              {threads.map((one) => (
                <ThreadState
                  key={one.thread.id}
                  {...one}
                  task={task}
                  onStop={() => onStop(one.thread.id)}
                  onOpen={() => onOpenThread(one.thread.id)}
                />
              ))}
              {isOpenToStart && (
                <NotStarted
                  task={task}
                  sharedCheckout={sharedCheckout}
                  isStarting={starting}
                  onStart={start}
                />
              )}
            </ModalSection>
          </>
        }
        rail={
          <>
            {isOpenToStart ? (
              <>
                <ModalSection title="Task thread">
                  {renderAgentFields(task.pick ?? {}, (pick) => save({ pick }))}
                  <Text type="supporting" color="secondary">
                    Unset values use Settings &gt; Threads &gt; Task thread
                    defaults.
                  </Text>
                </ModalSection>
                <CheckoutSection checkout={null} isShared={sharedCheckout} />
              </>
            ) : (
              setup && (
                <>
                  <ModalSection title="Task thread">
                    <TaskAgentSummary agent={setup.agent} />
                  </ModalSection>
                  <CheckoutSection
                    checkout={{
                      worktreePath: setup.worktreePath,
                      projectRoot,
                      branch: setup.branch,
                    }}
                    isShared={sharedCheckout}
                  />
                </>
              )
            )}
            <TaskLinkFields
              key={task.id}
              task={task}
              onSave={save}
              onDirtyChange={setLinksDirty}
            />
            <ModalSection title="Details">
              <MetadataList>
                <MetadataListItem label="Created">
                  <Timestamp
                    value={task.createdAt}
                    format="date_time"
                    type="body"
                    color="primary"
                  />
                </MetadataListItem>
                {task.startedAt !== undefined && (
                  <MetadataListItem label="Started">
                    <Timestamp
                      value={task.startedAt}
                      format="date_time"
                      type="body"
                      color="primary"
                    />
                  </MetadataListItem>
                )}
                {task.completedAt !== undefined && (
                  <MetadataListItem
                    label={task.isDropped ? "Dropped" : "Finished"}
                  >
                    <Timestamp
                      value={task.completedAt}
                      format="date_time"
                      type="body"
                      color="primary"
                    />
                  </MetadataListItem>
                )}
              </MetadataList>
            </ModalSection>
          </>
        }
        footer={
          <HStack gap={2} hAlign="between">
            <Button
              variant="destructive"
              label="Delete task"
              icon={<Icon icon={Trash2} size="sm" />}
              onClick={() => setConfirmDelete(true)}
            />
            <Button variant="secondary" label="Close" onClick={onClose} />
          </HStack>
        }
      />
      <AlertDialog
        isOpen={confirmDelete}
        onOpenChange={(open) => !open && !deleting && setConfirmDelete(false)}
        title={`Delete ${taskLabel(task)}?`}
        description={`“${task.title}” is removed from the board. Its threads, worktrees and branches stay.`}
        actionLabel="Delete task"
        isActionLoading={deleting}
        onAction={remove}
      />
    </>
  );
}
