// What the desktop said, as this app can use it. It may be older, and leave
// something out, or newer, and say something this app doesn't know. Fields
// this app doesn't know stay where they are; nothing reads them.

import type {
  RemoteAccess,
  RemoteProject,
  RemotePrompt,
  RemoteThread,
} from "./messages.ts";
import type { RemoteState } from "./state.ts";

const STATES: readonly RemoteThread["state"][] = [
  "idle",
  "running",
  "finished",
  "failed",
  "rate_limited",
];

const KINDS: readonly RemotePrompt["kind"][] = ["permission", "question"];

const readKind = (kind: RemotePrompt["kind"]): RemotePrompt["kind"] =>
  KINDS.includes(kind) ? kind : "unknown";

/** Full control only when it's just that: with none said, or a level this app
 * doesn't know, the phone counts on the least. */
export function readAccess(
  access: RemoteAccess | null | undefined,
): RemoteAccess {
  if (access?.level !== "full") {
    return { level: "notify_and_answer", terminal: false };
  }
  return { ...access, terminal: access.terminal === true };
}

/** The first desktops named some projects by their whole path. */
export function readProject(project: RemoteProject): RemoteProject {
  const { name } = project;
  if (!/^(\/|[A-Za-z]:\\)/.test(name)) return project;
  const folder = name.split(/[\\/]/).filter(Boolean).pop();
  return { ...project, name: folder ?? name };
}

export function readThread(thread: RemoteThread): RemoteThread {
  const {
    title = null,
    projectName = null,
    taskNumber = null,
    runningSince = null,
    lastReplyAt = null,
    waitingFor,
  } = thread;
  return {
    ...thread,
    title,
    projectName,
    // The first desktops had only the name.
    projectId: thread.projectId === undefined ? projectName : thread.projectId,
    taskNumber,
    state: STATES.includes(thread.state) ? thread.state : "idle",
    runningSince,
    lastReplyAt,
    updatedAt: thread.updatedAt ?? runningSince ?? lastReplyAt ?? 0,
    waitingFor: waitingFor && readKind(waitingFor),
  };
}

/** None when there's no telling what it is about. */
export function readPrompts(prompts: readonly RemotePrompt[]): RemotePrompt[] {
  return prompts
    .filter(({ request }) => request?.id && request.threadId)
    .map((p) => ({ ...p, kind: readKind(p.kind) }) as RemotePrompt);
}

/** All of it at once: the phone's own side keeps it as it came. */
export function readRemoteState<T extends RemoteState>(state: T): T {
  return {
    ...state,
    projects: (state.projects ?? []).map(readProject),
    threads: state.threads.map(readThread),
    prompts: readPrompts(state.prompts),
    access: readAccess(state.access),
  };
}
