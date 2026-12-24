import { taskLabel } from "@ai-leash/core/text";
import type { Task, WorktreeChanges } from "@ai-leash/core/types";
import { AlertDialog } from "@astryxdesign/core/AlertDialog";

const plural = (n: number, one: string, many: string) =>
  `${n} ${n === 1 ? one : many}`;

// AlertDialog's description is plain text, so the files and commits are
// summarised in it: counts, plus the first few of each.
function describe(
  task: Pick<Task, "number">,
  changes: WorktreeChanges,
): string {
  const sample = (lines: string[]) =>
    lines.length === 0
      ? ""
      : ` (${lines.slice(0, 3).join(", ")}${lines.length > 3 ? ", …" : ""})`;
  const parts: string[] = [];
  if (changes.uncommitted.length > 0) {
    parts.push(
      `${plural(changes.uncommitted.length, "uncommitted file", "uncommitted files")}${sample(changes.uncommitted)}`,
    );
  }
  if (changes.unmergedCommits.length > 0) {
    parts.push(
      `${plural(changes.unmergedCommits.length, "commit", "commits")} not merged anywhere${sample(changes.unmergedCommits)}`,
    );
  }
  const consequence =
    changes.uncommitted.length > 0
      ? "Removing it deletes the uncommitted changes; its branch and commits are kept."
      : "Removing it keeps its branch, so the commits stay reachable.";
  return `${taskLabel(task.number)}'s worktree has ${parts.join(" and ")}. ${consequence} Keeping it leaves the task where it is.`;
}

export interface FinishTaskDialogProps {
  // The task whose worktree still holds work, and what removing it would
  // lose; null when there's nothing to confirm.
  pending: {
    task: Pick<Task, "number">;
    changes: WorktreeChanges;
  } | null;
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
  const { task, changes } = pending;
  return (
    <AlertDialog
      isOpen
      onOpenChange={(open) => !open && onClose()}
      title={
        changes.uncommitted.length > 0
          ? `Finish ${taskLabel(task.number)} with uncommitted changes?`
          : `Finish ${taskLabel(task.number)} with unmerged commits?`
      }
      description={
        error
          ? `${describe(task, changes)} Couldn't remove it: ${error}`
          : describe(task, changes)
      }
      cancelLabel="Keep it open"
      actionLabel="Remove worktree"
      isActionLoading={isWorking}
      onAction={onConfirm}
      width={480}
    />
  );
}
