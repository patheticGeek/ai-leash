import {
  promptThreadId,
  type RemotePrompt,
  type RemoteThread,
} from "@ai-leash/core/remote";
import {
  formatDuration,
  formatRelativeAge,
  taskLabel,
} from "@ai-leash/core/text";

/** How the link to the computer is, for the screens' header. */
export interface MobileConnection {
  phase: "connecting" | "connected" | "retrying";
  /** The computer's name, or its address until it has said. */
  hostName: string;
  /** Why it's retrying. */
  detail?: string;
}

export function connectionLabel({ phase }: MobileConnection): string {
  switch (phase) {
    case "connected":
      return "Connected";
    case "connecting":
      return "Connecting…";
    case "retrying":
      return "Reconnecting…";
  }
}

/** As the desktop names a thread. */
export function threadName(thread: RemoteThread | undefined): string {
  if (!thread) return "New thread";
  const title = thread.title || thread.projectName || "New thread";
  return thread.taskNumber === null
    ? title
    : `${taskLabel(thread.taskNumber)}: ${title}`;
}

export interface ThreadRow {
  id: string;
  name: string;
  status: {
    variant: "accent" | "warning" | "error" | "neutral";
    label: string;
  };
  isRunning: boolean;
  projectName: string | null;
  /** How long it has run, or how long ago the agent replied. */
  time: string | null;
}

/** The list, what needs the user first, then what runs, then by last reply. */
export function threadRows(
  threads: readonly RemoteThread[],
  prompts: readonly RemotePrompt[],
  nowMs: number,
): ThreadRow[] {
  const now = nowMs / 1000;
  const asked = new Map(prompts.map((p) => [promptThreadId(p), p.kind]));
  const waitingFor = (t: RemoteThread) => asked.get(t.id) ?? t.waitingFor;
  const rank = (t: RemoteThread) =>
    waitingFor(t) ? 0 : t.state === "running" ? 1 : 2;
  return [...threads]
    .sort(
      (a, b) =>
        rank(a) - rank(b) || (b.lastReplyAt ?? 0) - (a.lastReplyAt ?? 0),
    )
    .map((thread) => {
      const prompt = waitingFor(thread);
      const isRunning = !prompt && thread.state === "running";
      return {
        id: thread.id,
        name: threadName(thread),
        status: prompt
          ? {
              variant: "warning",
              label:
                prompt === "permission"
                  ? "Needs permission"
                  : "Asked a question",
            }
          : THREAD_STATUS[thread.state],
        isRunning,
        projectName: thread.projectName,
        time:
          isRunning && thread.runningSince !== null
            ? formatDuration(now - thread.runningSince)
            : thread.lastReplyAt !== null
              ? formatRelativeAge(now - thread.lastReplyAt)
              : null,
      };
    });
}

const THREAD_STATUS = {
  running: { variant: "accent", label: "Running" },
  failed: { variant: "error", label: "Failed" },
  idle: { variant: "neutral", label: "Finished" },
} as const;
