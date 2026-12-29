import { STATUS_LABELS } from "@ai-leash/core/board";
import { folderName, taskLabel } from "@ai-leash/core/text";
import type {
  BoardEpic,
  BoardTask,
  TaskPatch,
  Thread,
  ThreadPick,
} from "@ai-leash/core/types";
import { AlertDialog } from "@astryxdesign/core/AlertDialog";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { Divider } from "@astryxdesign/core/Divider";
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
import { taskPlaces } from "./cards";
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

// A started task's thread, as the window shows it.
export interface TaskThread {
  // Undefined when it isn't among the project's threads (deleted).
  summary: Thread | undefined;
  // A turn is running, and since when.
  isWorking: boolean;
  startedAtMs: number | null;
  // The last thing its agent said; `createdAt` in epoch seconds.
  lastReply: { content: string; createdAt: number } | null;
  agent: TaskThreadAgent;
  // What its checkout has checked out; null when no branch is.
  branch: string | null;
}

// "Its thread": Start (not started), or the thread's live state — a pulsing
// dot and elapsed time while it works, Stop, Open thread — and its last reply.
function ThreadState({
  task,
  thread,
  sharedCheckout,
  isStarting,
  onStart,
  onStop,
  onOpenThread,
}: {
  task: BoardTask;
  thread: TaskThread | null;
  sharedCheckout: boolean;
  isStarting: boolean;
  onStart: () => void;
  onStop: () => void;
  onOpenThread: () => void;
}) {
  if (!thread) {
    const canStart = task.status !== "done";
    return (
      <Card variant="muted" padding={4}>
        <HStack gap={3} vAlign="center">
          <StatusDot variant="neutral" label="Not started" />
          <StackItem size="fill">
            <VStack gap={0}>
              <Text>Not started</Text>
              <Text type="supporting" color="secondary">
                {!canStart
                  ? "It was finished without a thread."
                  : sharedCheckout
                    ? "Starting runs its thread in the project's checkout."
                    : "Starting creates a worktree on a new branch for its thread."}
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

  const { summary, isWorking, startedAtMs, lastReply } = thread;
  return (
    <Card variant="muted" padding={4}>
      <VStack gap={3}>
        <HStack gap={3} vAlign="center">
          {isWorking ? (
            <StatusDot variant="accent" isPulsing label="Working" />
          ) : (
            <StatusDot
              variant={STATUS_DOT[task.status]}
              label={STATUS_LABELS[task.status]}
            />
          )}
          <StackItem size="fill">
            <VStack gap={0}>
              {isWorking && startedAtMs != null ? (
                <WorkingFor startedAtMs={startedAtMs} />
              ) : (
                <Text>{isWorking ? "Working" : "Idle"}</Text>
              )}
              {summary && (
                <Text type="supporting" color="secondary">
                  {summary.title ?? taskLabel(task)} · last active{" "}
                  <Timestamp
                    value={summary.updatedAt}
                    format="relative"
                    isLive
                  />
                </Text>
              )}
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
                variant="primary"
                label="Open thread"
                icon={<Icon icon={ExternalLink} size="sm" />}
                onClick={onOpenThread}
              />
            </HStack>
          </StackItem>
        </HStack>
        {lastReply && (
          <>
            <Divider />
            <VStack gap={1}>
              <Text type="supporting" color="secondary">
                Last reply ·{" "}
                <Timestamp value={lastReply.createdAt} format="time" />
              </Text>
              <Text color="primary" maxLines={6}>
                {lastReply.content}
              </Text>
            </VStack>
          </>
        )}
      </VStack>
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
  // Its thread; null until it's started.
  thread: TaskThread | null;
  // Each of these rejects with the message to show.
  onSave: (patch: TaskPatch) => Promise<void>;
  // Moving it to Done, which removes its worktree: not a plain `onSave`.
  // `isDropped`: nobody is going to do it.
  onFinish: (isDropped: boolean) => Promise<void>;
  // Starts it with its saved agent settings.
  onStart: () => Promise<void>;
  onDelete: () => Promise<void>;
  onStop: () => void;
  onOpenThread: () => void;
  // The model, effort and permission rows (`TaskAgentFields`), whose
  // options are the app's; shown until it starts.
  renderAgentFields: (
    pick: ThreadPick,
    onChange: (pick: ThreadPick) => void,
  ) => ReactNode;
}

// Task details: opens on a card click (or its ⋯ > Open). Fields save as
// they change, so there's no Save. The agent settings stay editable until
// the task starts; after that the rail shows what its thread runs with.
export default function TaskDetailsDialog({
  task,
  onClose,
  projectRoot,
  epics,
  sharedCheckout,
  thread,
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
              ...(thread
                ? [{ label: "Open its thread", onClick: onOpenThread }]
                : []),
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
            <ModalSection title="Its thread">
              <ThreadState
                task={task}
                thread={thread}
                sharedCheckout={sharedCheckout}
                isStarting={starting}
                onStart={start}
                onStop={onStop}
                onOpenThread={onOpenThread}
              />
            </ModalSection>
          </>
        }
        rail={
          <>
            <ModalSection title="Task thread">
              {thread ? (
                <TaskAgentSummary agent={thread.agent} />
              ) : (
                <>
                  {renderAgentFields(task.pick ?? {}, (pick) => save({ pick }))}
                  <Text type="supporting" color="secondary">
                    Unset values use Settings &gt; Threads &gt; Task thread
                    defaults.
                  </Text>
                </>
              )}
            </ModalSection>
            <CheckoutSection
              checkout={
                thread && {
                  worktreePath: thread.summary?.worktreePath ?? null,
                  projectRoot,
                  branch: thread.branch,
                }
              }
              isShared={sharedCheckout}
            />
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
        description={`“${task.title}” is removed from the board. Its thread, worktree and branch stay.`}
        actionLabel="Delete task"
        isActionLoading={deleting}
        onAction={remove}
      />
    </>
  );
}
