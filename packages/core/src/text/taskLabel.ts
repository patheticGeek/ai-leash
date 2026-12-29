// What names a task: a `BoardTask`, or a thread's `LinkedTask`.
export interface NamedTask {
  number: number;
  label?: string;
}

// The most characters an ID can have (`db::tasks::MAX_LABEL`).
export const MAX_TASK_LABEL = 25;

// What a task is called everywhere in the UI: the ID it was given, or
// `Task 12`, in plain words. Not `#12`, which reads as a GitHub PR or issue
// number next to one ("PR #198 for Task 114").
// The backend's `Task::name` writes the same into the text agents read, and
// finds a task by either.
export function taskLabel({ number, label }: NamedTask): string {
  return label ?? `Task ${number}`;
}

// Every way someone might type a task into a search box: its ID, `Task 12`,
// `task12` and `task-12`.
export function taskSearchText({ number, label }: NamedTask): string {
  const numbered = `Task ${number} task${number} task-${number}`;
  return label ? `${label} ${numbered}` : numbered;
}

interface TaskLinks {
  issueUrl?: string;
  pullRequestUrl?: string;
}

// Where a task's ID leads: its issue, or else its pull request.
export const taskUrl = (task: TaskLinks): string | undefined =>
  task.issueUrl ?? task.pullRequestUrl;

// Why a link can't be saved as it's typed, by the host's own rule
// (`db::tasks::clean_url`). Nothing typed is no link.
export function linkProblem(url: string): string | undefined {
  const isLink = /^https?:\/\/[^\s/]\S*$/i.test(url.trim());
  return !url.trim() || isLink
    ? undefined
    : "Paste a full link, starting with https://";
}
