import type { FinishConfirmation, TaskStatus } from "@ai-leash/core/types";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Dialog, DialogHeader } from "@astryxdesign/core/Dialog";
import { Layout, LayoutContent, LayoutFooter } from "@astryxdesign/core/Layout";
import { HStack, VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { useState } from "react";
import { lossText } from "./finishLoss";
import { TaskChecklist } from "./TaskChecklist";

export interface FinishableTask {
  id: string;
  number: number;
  label?: string;
  title: string;
  status: TaskStatus;
  // What finishing it would lose.
  loss?: Pick<FinishConfirmation, "uncommitted" | "unmergedCommits">;
  // Finished whatever is ticked.
  isLocked?: boolean;
}

export interface FinishTasksDialogProps {
  title: string;
  subtitle: string;
  tasks: readonly FinishableTask[];
  // Ticked to begin with, by id.
  picked: readonly string[];
  // Names each task's column, where they aren't all from one.
  hasStatus?: boolean;
  // What the button says. Left out: "Finish 3 tasks", which needs one.
  actionLabel?: string;
  // Finishes what's ticked, and closes it or says what's left; a rejection
  // keeps it open with the message.
  onFinish: (taskIds: string[]) => Promise<void>;
  onClose: () => void;
}

// Finishes several tasks at once. Those whose worktree has work that isn't
// anywhere else say so, and are up to the user to tick. Mounted while open.
export default function FinishTasksDialog({
  title,
  subtitle,
  tasks,
  picked,
  hasStatus = false,
  actionLabel,
  onFinish,
  onClose,
}: FinishTasksDialogProps) {
  const [ticked, setTicked] = useState<ReadonlySet<string>>(
    () => new Set(picked),
  );
  const [isWorking, setIsWorking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ids = tasks.map((task) => task.id).filter((id) => ticked.has(id));
  const isLosing = tasks.some(({ id, loss }) => loss && ticked.has(id));

  async function finish() {
    setIsWorking(true);
    setError(null);
    try {
      await onFinish(ids);
    } catch (err) {
      setError(String(err));
    }
    setIsWorking(false);
  }

  const close = () => {
    if (!isWorking) onClose();
  };
  return (
    <Dialog
      isOpen
      onOpenChange={(open) => !open && close()}
      width={576}
      maxHeight="85dvh"
    >
      <Layout
        header={
          <DialogHeader
            title={title}
            subtitle={subtitle}
            onOpenChange={close}
          />
        }
        content={
          <LayoutContent>
            <VStack gap={4}>
              {error && (
                <Banner
                  status="error"
                  title="Couldn't finish them all"
                  description={error}
                />
              )}
              <TaskChecklist
                label="Tasks to finish"
                tasks={tasks.map((task) => ({
                  ...task,
                  status: hasStatus ? task.status : undefined,
                  warning:
                    task.loss && `Its worktree has ${lossText(task.loss)}`,
                  lockedBy: task.isLocked
                    ? "What this thread was started for"
                    : undefined,
                }))}
                ticked={ticked}
                onTick={(id, isTicked) =>
                  setTicked((before) => {
                    const next = new Set(before);
                    if (isTicked) next.add(id);
                    else next.delete(id);
                    return next;
                  })
                }
              />
            </VStack>
          </LayoutContent>
        }
        footer={
          <LayoutFooter>
            <HStack gap={4} hAlign="between" vAlign="center">
              <Text type="supporting" color="secondary">
                {isLosing
                  ? "Uncommitted changes are deleted with a worktree. Branches stay."
                  : "Worktrees are removed. Branches stay."}
              </Text>
              <HStack gap={2}>
                <Button
                  variant="secondary"
                  label="Cancel"
                  isDisabled={isWorking}
                  onClick={close}
                />
                <Button
                  variant="primary"
                  label={
                    actionLabel ??
                    `Finish ${ids.length} ${ids.length === 1 ? "task" : "tasks"}`
                  }
                  isLoading={isWorking}
                  isDisabled={isWorking || (!actionLabel && ids.length === 0)}
                  onClick={() => void finish()}
                />
              </HStack>
            </HStack>
          </LayoutFooter>
        }
      />
    </Dialog>
  );
}
