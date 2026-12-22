// How a task number is written everywhere in the UI: `Task 12`, in plain words.
// Not `#12`, which reads as a GitHub PR or issue number next to one ("PR #198
// for Task 114").
// The backend's `db::task_label` writes the same form into the text agents
// read, and only takes a reference that says "task" from them.
export function taskLabel(number: number): string {
  return `Task ${number}`;
}

// Every way someone might type a task's number into a search box: the label
// plus `task12` and `task-12`, for the command palette.
export function taskSearchText(number: number): string {
  return `${taskLabel(number)} task${number} task-${number}`;
}
