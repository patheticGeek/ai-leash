import { threadsToCleanUp } from "@ai-leash/core/board";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Dialog, DialogHeader } from "@astryxdesign/core/Dialog";
import { Layout, LayoutContent, LayoutFooter } from "@astryxdesign/core/Layout";
import { HStack, VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import * as stylex from "@stylexjs/stylex";
import { useState } from "react";
import { cleanUpLabel, LEFT_SOMETHING } from "./cleanupText";
import {
  type FinishableTask,
  finishChecklist,
  finishLabel,
  type ThreadLoss,
  threadLossTitle,
  worktreeNote,
} from "./finishList";
import { losesWork } from "./finishLoss";
import { TaskChecklist } from "./TaskChecklist";

const styles = stylex.create({
  // The note beside them wraps instead.
  buttons: { flexShrink: 0 },
});

export interface FinishTasksDialogProps {
  title: string;
  subtitle: string;
  tasks: readonly FinishableTask[];
  // Ticked to begin with, by id.
  picked: readonly string[];
  // Names each task's column, where they aren't all from one.
  hasStatus?: boolean;
  // What the thread that's marked as done with them would lose or leave behind.
  // The button goes ahead with it.
  threadLoss?: ThreadLoss;
  // What the button says. Left out: "Finish 3 tasks", which needs one.
  actionLabel?: string;
  // Has the agents of all of these clean up, which then aren't finished; a
  // rejection shows its message. Left out: they can't be asked.
  onCleanUp?: () => Promise<void>;
  // Finishes what's ticked, and closes it or says what's left; a rejection
  // keeps it open with the message.
  onFinish: (taskIds: string[]) => Promise<void>;
  onClose: () => void;
}

// Finishes several tasks at once. Those whose worktree has work that isn't
// anywhere else, or whose thread has something to clean up, say so, and are up
// to the user to tick. Mounted while open.
export default function FinishTasksDialog({
  title,
  subtitle,
  tasks,
  picked,
  hasStatus = false,
  threadLoss,
  actionLabel,
  onCleanUp,
  onFinish,
  onClose,
}: FinishTasksDialogProps) {
  const [ticked, setTicked] = useState<ReadonlySet<string>>(
    () => new Set(picked),
  );
  const [isWorking, setIsWorking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ids = tasks.filter(({ id }) => ticked.has(id)).map((t) => t.id);
  // Then that's what is suggested, as in `FinishTaskDialog`.
  const isLeft = !!onCleanUp && !!threadLoss?.threadsToCleanUp?.length;
  const leftBehind = threadsToCleanUp(tasks, threadLoss).length;

  async function run(work: () => Promise<void>) {
    setIsWorking(true);
    setError(null);
    try {
      await work();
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
      width={640}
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
                  title="That didn't all work"
                  description={error}
                />
              )}
              {!!threadLoss?.threadsToCleanUp?.length && (
                <Text>{LEFT_SOMETHING}</Text>
              )}
              {threadLoss && losesWork(threadLoss) && (
                <Banner
                  status="warning"
                  title={threadLossTitle(threadLoss)}
                  description="Marking it as done deletes the worktree with its uncommitted changes. Its branch stays."
                />
              )}
              <TaskChecklist
                label="Tasks to finish"
                tasks={finishChecklist(tasks, hasStatus, threadLoss)}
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
                {worktreeNote(tasks, ticked)}
              </Text>
              <HStack gap={2} xstyle={styles.buttons}>
                <Button
                  variant="secondary"
                  label="Cancel"
                  isDisabled={isWorking}
                  onClick={close}
                />
                {onCleanUp && leftBehind > 0 && (
                  <Button
                    variant={isLeft ? "primary" : "secondary"}
                    label={cleanUpLabel(leftBehind)}
                    isDisabled={isWorking}
                    onClick={() => void run(onCleanUp)}
                  />
                )}
                <Button
                  variant={isLeft ? "secondary" : "primary"}
                  label={actionLabel ?? finishLabel(ids.length)}
                  isLoading={isWorking}
                  isDisabled={isWorking || (!actionLabel && ids.length === 0)}
                  onClick={() => void run(() => onFinish(ids))}
                />
              </HStack>
            </HStack>
          </LayoutFooter>
        }
      />
    </Dialog>
  );
}
