import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Text } from "@astryxdesign/core/Text";
import { useState } from "react";
import {
  type FinishableTask,
  finishChecklist,
  finishLabel,
  type ThreadLoss,
  threadLossTitle,
  worktreeNote,
} from "../board/finishList";
import { PhoneNote } from "./PhoneRows";
import { PhoneSheet, SheetForm } from "./PhoneSheet";
import { TaskCheckRows } from "./TaskCheckRows";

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
  // What the thread that's marked as done with them would lose: said once it
  // was tried, and the button goes ahead with it.
  threadLoss?: ThreadLoss;
  // What the button says. Left out: "Finish 3 tasks", which needs one.
  actionLabel?: string;
}

export interface FinishTasksProps {
  // Null until the computer has said what finishing them would lose.
  asked: TasksToFinish | null;
  isWorking: boolean;
  error: string | null;
  onFinish: (taskIds: string[]) => void;
}

// Which of them to finish. Those whose worktree has work that isn't anywhere
// else say so, and are up to the user to tick.
export function FinishTasksSheet({
  isOpen,
  onClose,
  asked,
  ...form
}: FinishTasksProps & { isOpen: boolean; onClose: () => void }) {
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
}: Omit<FinishTasksProps, "asked"> & { asked: TasksToFinish }) {
  const [ticked, setTicked] = useState<ReadonlySet<string>>(
    () => new Set(picked),
  );
  const ids = tasks.map((task) => task.id).filter((id) => ticked.has(id));
  return (
    <>
      {error && (
        <SheetForm>
          <Banner
            status="error"
            collapsible={false}
            title="Couldn't finish them all"
            description={error}
          />
        </SheetForm>
      )}
      {threadLoss && (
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
        tasks={finishChecklist(tasks, hasStatus)}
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
          variant="primary"
          size="lg"
          width="100%"
          label={actionLabel ?? finishLabel(ids.length)}
          isLoading={isWorking}
          isDisabled={isWorking || (!actionLabel && ids.length === 0)}
          onClick={() => onFinish(ids)}
        />
      </SheetForm>
    </>
  );
}
