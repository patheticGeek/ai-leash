import type { RemovableWorktree } from "@ai-leash/core/types";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Dialog, DialogHeader } from "@astryxdesign/core/Dialog";
import { Layout, LayoutContent, LayoutFooter } from "@astryxdesign/core/Layout";
import { HStack, VStack } from "@astryxdesign/core/Stack";
import { Switch } from "@astryxdesign/core/Switch";
import { Text } from "@astryxdesign/core/Text";
import { useState } from "react";
import { describeWorktrees, worktreeWords } from "./worktreeText";

export interface WorktreeQuestionProps {
  // At least one. They weren't made for the threads that are done.
  worktrees: readonly RemovableWorktree[];
  error: string | null;
  isWorking: boolean;
  // `isEveryTime`: it's what's done from now on, without asking.
  onPick: (isRemoved: boolean, isEveryTime: boolean) => void;
  onClose: () => void;
}

// The middle of the dialog and of the phone's sheet.
export function WorktreeQuestion({
  worktrees,
  error,
  isWorking,
  isEveryTime,
  onEveryTimeChange,
}: Pick<WorktreeQuestionProps, "worktrees" | "error" | "isWorking"> & {
  isEveryTime: boolean;
  onEveryTimeChange: (isEveryTime: boolean) => void;
}) {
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
      <Text wordBreak="break-word">{describeWorktrees(worktrees)}</Text>
      <Switch
        label="Do this every time"
        description="You can change it in Settings > Threads."
        value={isEveryTime}
        isDisabled={isWorking}
        onChange={onEveryTimeChange}
      />
    </VStack>
  );
}

// Asks what becomes of the worktrees that threads which are done work in. Those
// that were made for them go without asking.
export default function WorktreeDialog({
  onPick,
  onClose,
  ...question
}: WorktreeQuestionProps) {
  const [isEveryTime, setIsEveryTime] = useState(false);
  const { isWorking, worktrees } = question;
  const words = worktreeWords(worktrees.length);
  return (
    <Dialog
      isOpen
      onOpenChange={(open) => !open && onClose()}
      width={480}
      maxHeight="85dvh"
    >
      <Layout
        header={<DialogHeader title={words.title} onOpenChange={onClose} />}
        content={
          <LayoutContent>
            <WorktreeQuestion
              {...question}
              isEveryTime={isEveryTime}
              onEveryTimeChange={setIsEveryTime}
            />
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
                label={words.keep}
                isDisabled={isWorking}
                onClick={() => onPick(false, isEveryTime)}
              />
              <Button
                variant="primary"
                label={words.remove}
                isDisabled={isWorking}
                onClick={() => onPick(true, isEveryTime)}
              />
            </HStack>
          </LayoutFooter>
        }
      />
    </Dialog>
  );
}
