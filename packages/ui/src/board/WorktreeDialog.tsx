import { folderName } from "@ai-leash/core/text";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Dialog, DialogHeader } from "@astryxdesign/core/Dialog";
import { Layout, LayoutContent, LayoutFooter } from "@astryxdesign/core/Layout";
import { HStack, VStack } from "@astryxdesign/core/Stack";
import { Switch } from "@astryxdesign/core/Switch";
import { Text } from "@astryxdesign/core/Text";
import { useState } from "react";
import { KEEP_WORKTREE, REMOVE_WORKTREE, WORKTREE_TITLE } from "./worktreeText";

// A worktree that wasn't made for the thread that's marked as done.
export interface AskedWorktree {
  path: string;
  branch?: string;
}

export interface WorktreeQuestionProps {
  worktree: AskedWorktree;
  error: string | null;
  isWorking: boolean;
  // `isEveryTime`: it's what's done from now on, without asking.
  onPick: (isRemoved: boolean, isEveryTime: boolean) => void;
  onClose: () => void;
}

// The middle of the dialog and of the phone's sheet.
export function WorktreeQuestion({
  worktree: { path, branch },
  error,
  isWorking,
  isEveryTime,
  onEveryTimeChange,
}: Pick<WorktreeQuestionProps, "worktree" | "error" | "isWorking"> & {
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
      <Text wordBreak="break-word">
        {`This thread works in the worktree “${folderName(path)}”, and no other open thread does. ${
          branch
            ? `Its branch ${branch} stays either way.`
            : "It has no branch checked out."
        }`}
      </Text>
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

// Asks what becomes of it. A thread's own worktree goes without asking.
export default function WorktreeDialog({
  onPick,
  onClose,
  ...question
}: WorktreeQuestionProps) {
  const [isEveryTime, setIsEveryTime] = useState(false);
  const { isWorking } = question;
  return (
    <Dialog
      isOpen
      onOpenChange={(open) => !open && onClose()}
      width={480}
      maxHeight="85dvh"
    >
      <Layout
        header={<DialogHeader title={WORKTREE_TITLE} onOpenChange={onClose} />}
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
                label={KEEP_WORKTREE}
                isDisabled={isWorking}
                onClick={() => onPick(false, isEveryTime)}
              />
              <Button
                variant="primary"
                label={REMOVE_WORKTREE}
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
