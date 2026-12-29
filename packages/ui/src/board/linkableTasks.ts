import { TASK_STATUSES } from "@ai-leash/core/board";
import { fuzzyFilter, taskSearchText } from "@ai-leash/core/text";
import type { BoardTask, LinkedTask } from "@ai-leash/core/types";
import type { ChecklistTask } from "./TaskChecklist";

// The columns in the order a thread is likely to work on them.
const ORDER = TASK_STATUSES.toSpliced(-1).reverse();

// The tasks a thread can be linked to: its own first, as they were when it was
// opened (`first`), then the board's open ones.
function linkableTasks(
  linked: readonly LinkedTask[],
  tasks: readonly BoardTask[],
  first: ReadonlySet<string>,
): ChecklistTask[] {
  const byId = new Map(tasks.map((task) => [task.id, task]));
  // One that was done long ago isn't on the board.
  const own = linked.map((task) => byId.get(task.id) ?? task);
  const open = ORDER.flatMap((status) =>
    tasks.filter((task) => task.status === status),
  );
  const all = new Map(
    [...own, ...open].map((task): [string, ChecklistTask] => [task.id, task]),
  );
  const list = [...all.values()];
  return [
    ...list.filter((task) => first.has(task.id)),
    ...list.filter((task) => !first.has(task.id)),
  ];
}

// Those the query finds. The thread's own task (`ownTaskId`) stays linked.
export const findLinkable = ({
  query,
  linked,
  tasks = [],
  first,
  ownTaskId,
}: {
  query: string;
  linked: readonly LinkedTask[];
  tasks: readonly BoardTask[] | undefined;
  first: ReadonlySet<string>;
  ownTaskId?: string;
}): ChecklistTask[] =>
  fuzzyFilter(query, linkableTasks(linked, tasks, first), (task) => [
    task.title,
    taskSearchText(task),
  ]).map((task) => ({
    ...task,
    lockedBy:
      task.id === ownTaskId ? "What this thread was started for" : undefined,
  }));
