import { Button } from "@astryxdesign/core/Button";
import { CLEAN_UP_TITLE, cleanUpLabel } from "../board/cleanupText";
import FinishTaskDialog, {
  CleanUpFirst,
  type FinishTaskDialogProps,
} from "../board/FinishTaskDialog";
import { worktreeWords } from "../board/worktreeText";
import { PhoneSheet, SheetForm } from "./PhoneSheet";
import { WorktreeForm } from "./WorktreeForm";

// The desktop's `FinishTaskDialog`. With something to clean up, or a worktree
// to ask about, it's a sheet, for its three ways on.
export function FinishTaskSheet(props: FinishTaskDialogProps) {
  const { pending, error, isWorking, onConfirm, onCleanUp, onClose } = props;
  if (pending?.askedWorktrees && props.onPickWorktree) {
    const { title } = worktreeWords(pending.askedWorktrees.length);
    return (
      <PhoneSheet isOpen onClose={onClose} title={title}>
        <WorktreeForm
          worktrees={pending.askedWorktrees}
          error={error}
          isWorking={isWorking}
          onPick={props.onPickWorktree}
        />
      </PhoneSheet>
    );
  }
  const leftBehind = pending?.threadsToCleanUp?.length ?? 0;
  if (!pending || leftBehind === 0) return <FinishTaskDialog {...props} />;
  return (
    <PhoneSheet isOpen onClose={onClose} title={CLEAN_UP_TITLE}>
      <SheetForm>
        <CleanUpFirst pending={pending} error={error} />
        {onCleanUp && (
          <Button
            variant="primary"
            size="lg"
            width="100%"
            label={cleanUpLabel(leftBehind)}
            isDisabled={isWorking}
            onClick={onCleanUp}
          />
        )}
        <Button
          variant="secondary"
          size="lg"
          width="100%"
          label="Mark as done anyway"
          isDisabled={isWorking}
          onClick={onConfirm}
        />
      </SheetForm>
    </PhoneSheet>
  );
}
