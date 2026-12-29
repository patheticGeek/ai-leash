import type { BoardTask, LinkedTask } from "@ai-leash/core/types";
import { Banner } from "@astryxdesign/core/Banner";
import { TextInput } from "@astryxdesign/core/TextInput";
import { SquareArrowOutUpRight, SquareKanban } from "lucide-react";
import { useState } from "react";
import { findLinkable } from "../board/linkableTasks";
import { PanelEmptyState, PanelSkeletonRows } from "../panels/PanelStates";
import { PhoneSheet, SheetForm } from "./PhoneSheet";
import { TaskCheckRows } from "./TaskCheckRows";

export interface LinkedTasksProps {
  // Its project's; null until they're known.
  tasks: readonly BoardTask[] | null;
  error: string | null;
  // Saved as it's ticked.
  onLink: (taskId: string, isLinked: boolean) => void;
  onOpenTask: (taskId: string) => void;
}

// Which tasks a thread works on, as the desktop's `LinkedTasksDialog`: ticked
// here, and each of them a button away.
export function LinkedTasksSheet({
  isOpen,
  onClose,
  ...list
}: LinkedTasksProps & {
  isOpen: boolean;
  onClose: () => void;
  linked: readonly LinkedTask[];
  // The task the thread was started for, which stays linked.
  ownTaskId?: string;
}) {
  const [query, setQuery] = useState("");
  return (
    <PhoneSheet
      isOpen={isOpen}
      onClose={onClose}
      title="Linked tasks"
      height="tall"
      top={
        isOpen && (
          <TextInput
            label="Find a task"
            isLabelHidden
            width="100%"
            type="search"
            placeholder="Find a task…"
            value={query}
            onChange={setQuery}
          />
        )
      }
    >
      {isOpen && <List query={query} {...list} />}
    </PhoneSheet>
  );
}

function List({
  query,
  linked,
  ownTaskId,
  tasks,
  error,
  onLink,
  onOpenTask,
}: LinkedTasksProps & {
  query: string;
  linked: readonly LinkedTask[];
  ownTaskId?: string;
}) {
  // They stay where they are while they're ticked.
  const [first] = useState(() => new Set(linked.map((task) => task.id)));
  const ticked = new Set(linked.map((task) => task.id));
  const found = findLinkable({
    query,
    linked,
    tasks: tasks ?? undefined,
    first,
    ownTaskId,
  });
  return (
    <>
      {error && (
        <SheetForm>
          <Banner
            status="error"
            collapsible={false}
            title="Couldn't change its tasks"
            description={error}
          />
        </SheetForm>
      )}
      {found.length > 0 ? (
        <TaskCheckRows
          label="Tasks"
          tasks={found}
          ticked={ticked}
          onTick={onLink}
          buttonsOf={(id) =>
            ticked.has(id)
              ? [
                  {
                    label: "Open task",
                    icon: SquareArrowOutUpRight,
                    onClick: () => onOpenTask(id),
                  },
                ]
              : undefined
          }
        />
      ) : tasks ? (
        <PanelEmptyState
          icon={SquareKanban}
          title={query ? "No task found" : "No open tasks"}
          description={
            query ? "Try another word or its ID." : "Its board has none."
          }
        />
      ) : (
        !error && <PanelSkeletonRows />
      )}
    </>
  );
}
