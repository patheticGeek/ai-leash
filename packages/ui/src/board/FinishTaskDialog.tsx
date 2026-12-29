import { taskLabel } from "@ai-leash/core/text";
import type { FinishConfirmation } from "@ai-leash/core/types";
import { AlertDialog } from "@astryxdesign/core/AlertDialog";
import { lossParts } from "./finishLoss";

// The task whose worktree still holds work, and what removing it would lose.
export type UnfinishedWork = Pick<
  FinishConfirmation,
  "taskNumber" | "taskLabel" | "uncommitted" | "unmergedCommits"
>;

// AlertDialog's description is plain text, so the files and commits are
// summarised in it: counts, plus the first few of each.
function describe({
  taskNumber,
  taskLabel: label,
  uncommitted,
  unmergedCommits,
}: UnfinishedWork): string {
  const sample = (lines: string[]) =>
    ` (${lines.slice(0, 3).join(", ")}${lines.length > 3 ? ", …" : ""})`;
  const parts = lossParts({ uncommitted, unmergedCommits }).map(
    ({ text, lines }) => text + sample(lines),
  );
  const consequence =
    uncommitted.length > 0
      ? "Removing it deletes the uncommitted changes; its branch and commits are kept."
      : "Removing it keeps its branch, so the commits stay reachable.";
  return `${taskLabel({ number: taskNumber, label })}'s worktree has ${parts.join(" and ")}. ${consequence} Keeping it leaves the task where it is.`;
}

export interface FinishTaskDialogProps {
  // Null when there's nothing to confirm.
  pending: UnfinishedWork | null;
  // Why finishing failed. With nothing pending it's shown on its own.
  error: string | null;
  isWorking: boolean;
  onConfirm: () => void;
  onClose: () => void;
}

// Confirms finishing a task when removing its worktree would lose
// uncommitted changes or unmerged commits.
export default function FinishTaskDialog({
  pending,
  error,
  isWorking,
  onConfirm,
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
  const task = taskLabel({
    number: pending.taskNumber,
    label: pending.taskLabel,
  });
  return (
    <AlertDialog
      isOpen
      onOpenChange={(open) => !open && onClose()}
      title={
        pending.uncommitted.length > 0
          ? `Finish ${task} with uncommitted changes?`
          : `Finish ${task} with unmerged commits?`
      }
      description={
        error
          ? `${describe(pending)} Couldn't remove it: ${error}`
          : describe(pending)
      }
      cancelLabel="Keep it open"
      actionLabel="Remove worktree"
      isActionLoading={isWorking}
      onAction={onConfirm}
      width={480}
    />
  );
}
