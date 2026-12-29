import { taskLabel } from "./taskLabel.ts";

// What names a thread: a `Thread`, or one from a list that has nulls.
interface Named {
  title?: string | null;
  taskNumber?: number | null;
}

// A thread's title, as its nav panel row shows it: a task thread's too,
// without its number, which the row has no room for.
export function threadTitle(thread: Named): string {
  return thread.title || "New thread";
}

// How a thread is named where there's room for which task it is (the command
// palette, the nav panel row's hover card): a board task's thread leads with
// its task number, `Task 42 · Fix app colours`.
export function threadLabel(thread: Named): string {
  const title = threadTitle(thread);
  return thread.taskNumber != null
    ? `${taskLabel({ number: thread.taskNumber })} · ${title}`
    : title;
}
