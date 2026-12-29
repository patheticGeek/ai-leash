import { Button } from "@astryxdesign/core/Button";
import { useState } from "react";
import { CLEAN_UP_TITLE, cleanUpLabel } from "../board/cleanupText";
import FinishTaskDialog, {
  CleanUpFirst,
  type FinishTaskDialogProps,
} from "../board/FinishTaskDialog";
import {
  WorktreeQuestion,
  type WorktreeQuestionProps,
} from "../board/WorktreeDialog";
import {
  KEEP_WORKTREE,
  REMOVE_WORKTREE,
  WORKTREE_TITLE,
} from "../board/worktreeText";
import { PhoneSheet, SheetForm } from "./PhoneSheet";

function WorktreeForm({
  onPick,
  ...question
}: Omit<WorktreeQuestionProps, "onClose">) {
  const [isEveryTime, setIsEveryTime] = useState(false);
  return (
    <SheetForm>
      <WorktreeQuestion
        {...question}
        isEveryTime={isEveryTime}
        onEveryTimeChange={setIsEveryTime}
      />
      <Button
        variant="primary"
        size="lg"
        width="100%"
        label={REMOVE_WORKTREE}
        isDisabled={question.isWorking}
        onClick={() => onPick(true, isEveryTime)}
      />
      <Button
        variant="secondary"
        size="lg"
        width="100%"
        label={KEEP_WORKTREE}
        isDisabled={question.isWorking}
        onClick={() => onPick(false, isEveryTime)}
      />
    </SheetForm>
  );
}

// The desktop's `FinishTaskDialog`. With something to clean up, or a worktree
// to ask about, it's a sheet, for its three ways on.
export function FinishTaskSheet(props: FinishTaskDialogProps) {
  const { pending, error, isWorking, onConfirm, onCleanUp, onClose } = props;
  if (pending?.askedWorktree && props.onPickWorktree) {
    return (
      <PhoneSheet isOpen onClose={onClose} title={WORKTREE_TITLE}>
        <WorktreeForm
          worktree={pending.askedWorktree}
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
