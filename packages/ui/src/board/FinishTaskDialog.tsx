import { taskLabel } from "@ai-leash/core/text";
import type { FinishConfirmation } from "@ai-leash/core/types";
import { AlertDialog } from "@astryxdesign/core/AlertDialog";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Dialog, DialogHeader } from "@astryxdesign/core/Dialog";
import { Layout, LayoutContent, LayoutFooter } from "@astryxdesign/core/Layout";
import { HStack, VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { CLEAN_UP_TITLE, cleanUpLabel, LEFT_SOMETHING } from "./cleanupText";
import { losesWork, lossParts } from "./finishLoss";
import WorktreeDialog, { type AskedWorktree } from "./WorktreeDialog";

// What finishing a task, or a thread without one, would lose with its
// worktree, and whether its threads have something to clean up.
export type UnfinishedWork = Partial<FinishConfirmation> &
  Pick<FinishConfirmation, "uncommitted" | "unmergedCommits"> & {
    // What becomes of this one comes before the rest.
    askedWorktree?: AskedWorktree;
  };

// Null for a thread without a task.
const taskOf = ({ taskNumber: number, taskLabel: label }: UnfinishedWork) =>
  number === undefined ? null : taskLabel({ number, label });

// AlertDialog's description is plain text, so the files and commits are
// summarised in it: counts, plus the first few of each.
function describe(work: UnfinishedWork): string {
  const sample = (lines: string[]) =>
    ` (${lines.slice(0, 3).join(", ")}${lines.length > 3 ? ", …" : ""})`;
  const parts = lossParts(work).map(({ text, lines }) => text + sample(lines));
  const consequence =
    work.uncommitted.length > 0
      ? "Removing it deletes the uncommitted changes; its branch and commits are kept."
      : "Removing it keeps its branch, so the commits stay reachable.";
  return `${taskOf(work) ?? "This thread"}'s worktree has ${parts.join(" and ")}. ${consequence}`;
}

export interface FinishTaskDialogProps {
  // Null when there's nothing to confirm.
  pending: UnfinishedWork | null;
  // Why finishing failed. With nothing pending it's shown on its own.
  error: string | null;
  isWorking: boolean;
  onConfirm: () => void;
  // Has the thread's agent clean up instead. Left out: it can't be asked.
  onCleanUp?: () => void;
  // The answer to `askedWorktree` (`WorktreeQuestionProps`). Only marking a
  // thread as done asks.
  onPickWorktree?: (isRemoved: boolean, isEveryTime: boolean) => void;
  onClose: () => void;
}

// That something is left to clean up, and what goes with the worktree: the middle of the
// dialog and of the phone's sheet.
export function CleanUpFirst({
  pending,
  error,
}: {
  pending: UnfinishedWork;
  error: string | null;
}) {
  const task = taskOf(pending);
  const threads =
    (pending.threadsToCleanUp?.length ?? 0) > 1 ? "threads" : "thread";
  return (
    <VStack gap={3}>
      {error && (
        <Banner
          status="error"
          collapsible={false}
          title="That didn't work"
          description={error}
        />
      )}
      <Text>
        {task
          ? `${task}'s ${threads} left something to clean up.`
          : LEFT_SOMETHING}
      </Text>
      {losesWork(pending) && (
        <Text type="supporting" color="secondary" wordBreak="break-word">
          {describe(pending)}
        </Text>
      )}
    </VStack>
  );
}

// Confirms finishing a task or a thread when that would lose uncommitted
// changes or unmerged commits, or leave something behind.
export default function FinishTaskDialog({
  pending,
  error,
  isWorking,
  onConfirm,
  onCleanUp,
  onPickWorktree,
  onClose,
}: FinishTaskDialogProps) {
  if (!pending) {
    if (!error) return null;
    return (
      <AlertDialog
        isOpen
        onOpenChange={(open) => !open && onClose()}
        title="Couldn't finish thread"
        description={error}
        actionLabel="OK"
        onAction={onClose}
      />
    );
  }
  if (pending.askedWorktree && onPickWorktree) {
    return (
      <WorktreeDialog
        worktree={pending.askedWorktree}
        error={error}
        isWorking={isWorking}
        onPick={onPickWorktree}
        onClose={onClose}
      />
    );
  }
  const leftBehind = pending.threadsToCleanUp?.length ?? 0;
  if (leftBehind > 0) {
    return (
      <Dialog
        isOpen
        onOpenChange={(open) => !open && onClose()}
        width={520}
        maxHeight="85dvh"
      >
        <Layout
          header={
            <DialogHeader title={CLEAN_UP_TITLE} onOpenChange={onClose} />
          }
          content={
            <LayoutContent>
              <CleanUpFirst pending={pending} error={error} />
            </LayoutContent>
          }
          footer={
            <LayoutFooter>
              <HStack gap={2} hAlign="end">
                <Button
                  variant="secondary"
                  label="Cancel"
                  isDisabled={isWorking}
                  onClick={onClose}
                />
                <Button
                  variant="secondary"
                  label="Mark as done anyway"
                  isDisabled={isWorking}
                  onClick={onConfirm}
                />
                {onCleanUp && (
                  <Button
                    variant="primary"
                    label={cleanUpLabel(leftBehind)}
                    isDisabled={isWorking}
                    onClick={onCleanUp}
                  />
                )}
              </HStack>
            </LayoutFooter>
          }
        />
      </Dialog>
    );
  }
  const task = taskOf(pending);
  const description = `${describe(pending)} ${
    task
      ? "Keeping it leaves the task where it is."
      : "Keeping it leaves the thread open."
  }`;
  const lost =
    pending.uncommitted.length > 0 ? "uncommitted changes" : "unmerged commits";
  return (
    <AlertDialog
      isOpen
      onOpenChange={(open) => !open && onClose()}
      title={
        task ? `Finish ${task} with ${lost}?` : `Mark as done with ${lost}?`
      }
      description={
        error ? `${description} Couldn't remove it: ${error}` : description
      }
      cancelLabel="Keep it open"
      actionLabel="Remove worktree"
      isActionLoading={isWorking}
      onAction={onConfirm}
      width={480}
    />
  );
}
