import { threadsToCleanUp } from "@ai-leash/core/board";
import type { RemovableWorktree } from "@ai-leash/core/types";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Text } from "@astryxdesign/core/Text";
import { useState } from "react";
import { cleanUpLabel, LEFT_SOMETHING } from "../board/cleanupText";
import {
  type FinishableTask,
  finishChecklist,
  finishLabel,
  type ThreadLoss,
  threadLossTitle,
  worktreeNote,
} from "../board/finishList";
import { losesWork } from "../board/finishLoss";
import { worktreeWords } from "../board/worktreeText";
import { PhoneNote } from "./PhoneRows";
import { PhoneSheet, SheetForm } from "./PhoneSheet";
import { TaskCheckRows } from "./TaskCheckRows";
import { WorktreeForm } from "./WorktreeForm";

/** Several tasks to finish at once, as the desktop's `FinishTasksDialog` has
 * them. */
export interface TasksToFinish {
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
  // What becomes of these is asked first, in place of the list.
  askedWorktrees?: readonly RemovableWorktree[];
  // What the button says. Left out: "Finish 3 tasks", which needs one.
  actionLabel?: string;
}

export interface FinishTasksProps {
  // Null until the computer has said what finishing them would lose.
  asked: TasksToFinish | null;
  isWorking: boolean;
  error: string | null;
  onFinish: (taskIds: string[]) => void;
  // Has the agents of all of these clean up, which then aren't finished. Left
  // out: this phone can't write to them.
  onCleanUp?: () => void;
  // The answer to `askedWorktrees`.
  onPickWorktree?: (isRemoved: boolean, isEveryTime: boolean) => void;
}

// Which of them to finish. Those whose worktree has work that isn't anywhere
// else, or whose thread has something to clean up, say so, and are up to the
// user to tick.
export function FinishTasksSheet({
  isOpen,
  onClose,
  asked,
  onPickWorktree,
  ...form
}: FinishTasksProps & { isOpen: boolean; onClose: () => void }) {
  if (asked?.askedWorktrees && onPickWorktree) {
    const { title } = worktreeWords(asked.askedWorktrees.length);
    return (
      <PhoneSheet isOpen={isOpen} onClose={onClose} title={title}>
        <WorktreeForm
          worktrees={asked.askedWorktrees}
          isWorking={form.isWorking}
          error={form.error}
          onPick={onPickWorktree}
        />
      </PhoneSheet>
    );
  }
  return (
    <PhoneSheet
      isOpen={isOpen && asked !== null}
      onClose={onClose}
      title={asked?.title ?? "Finish tasks"}
      isForm
      top={
        asked && (
          <Text type="supporting" color="secondary">
            {asked.subtitle}
          </Text>
        )
      }
    >
      {asked && (
        <Form
          // Asked about anew, as when one of them would lose something by now.
          key={asked.tasks.map((t) => `${t.id}${!!t.loss}`).join()}
          asked={asked}
          {...form}
        />
      )}
    </PhoneSheet>
  );
}

function Form({
  asked: { tasks, picked, hasStatus = false, threadLoss, actionLabel },
  isWorking,
  error,
  onFinish,
  onCleanUp,
}: Omit<FinishTasksProps, "asked"> & { asked: TasksToFinish }) {
  const [ticked, setTicked] = useState<ReadonlySet<string>>(
    () => new Set(picked),
  );
  const ids = tasks.filter(({ id }) => ticked.has(id)).map((t) => t.id);
  // Then that's what is suggested, as in `FinishTaskSheet`.
  const isLeft = !!onCleanUp && !!threadLoss?.threadsToCleanUp?.length;
  const leftBehind = threadsToCleanUp(tasks, threadLoss).length;
  return (
    <>
      {error && (
        <SheetForm>
          <Banner
            status="error"
            collapsible={false}
            title="That didn't all work"
            description={error}
          />
        </SheetForm>
      )}
      {!!threadLoss?.threadsToCleanUp?.length && (
        <SheetForm>
          <Text>{LEFT_SOMETHING}</Text>
        </SheetForm>
      )}
      {threadLoss && losesWork(threadLoss) && (
        <SheetForm>
          <Banner
            status="warning"
            collapsible={false}
            title={threadLossTitle(threadLoss)}
            description="Marking it as done deletes the worktree with its uncommitted changes. Its branch stays."
          />
        </SheetForm>
      )}
      <TaskCheckRows
        label="Tasks to finish"
        tasks={finishChecklist(tasks, hasStatus, threadLoss)}
        ticked={ticked}
        onTick={(id, isTicked) => {
          const next = new Set(ticked);
          if (isTicked) next.add(id);
          else next.delete(id);
          setTicked(next);
        }}
      />
      <PhoneNote>{worktreeNote(tasks, ticked)}</PhoneNote>
      <SheetForm>
        <Button
          variant={isLeft ? "secondary" : "primary"}
          size="lg"
          width="100%"
          label={actionLabel ?? finishLabel(ids.length)}
          isLoading={isWorking}
          isDisabled={isWorking || (!actionLabel && ids.length === 0)}
          onClick={() => onFinish(ids)}
        />
        {onCleanUp && leftBehind > 0 && (
          <Button
            variant={isLeft ? "primary" : "secondary"}
            size="lg"
            width="100%"
            label={cleanUpLabel(leftBehind)}
            isDisabled={isWorking}
            onClick={onCleanUp}
          />
        )}
      </SheetForm>
    </>
  );
}
