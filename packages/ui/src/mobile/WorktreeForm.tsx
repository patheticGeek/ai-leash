import { Button } from "@astryxdesign/core/Button";
import { useState } from "react";
import {
  WorktreeQuestion,
  type WorktreeQuestionProps,
} from "../board/WorktreeDialog";
import { worktreeWords } from "../board/worktreeText";
import { SheetForm } from "./PhoneSheet";

// The desktop's `WorktreeDialog`, in a sheet.
export function WorktreeForm({
  onPick,
  ...question
}: Omit<WorktreeQuestionProps, "onClose">) {
  const words = worktreeWords(question.worktrees.length);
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
        label={words.remove}
        isDisabled={question.isWorking}
        onClick={() => onPick(true, isEveryTime)}
      />
      <Button
        variant="secondary"
        size="lg"
        width="100%"
        label={words.keep}
        isDisabled={question.isWorking}
        onClick={() => onPick(false, isEveryTime)}
      />
    </SheetForm>
  );
}
