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
import type { IconColor, IconType } from "@astryxdesign/core/Icon";
import {
  Circle,
  CircleCheck,
  CircleX,
  LoaderCircle,
  MessageCircleQuestionMark,
  ShieldAlert,
  Timer,
} from "lucide-react";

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

export type ThreadStatus =
  | NonNullable<RemoteThread["waitingFor"]>
  | RemoteThread["state"];

export const THREAD_STATUS: Record<
  ThreadStatus,
  { label: string; icon: IconType; color: IconColor }
> = {
  permission: {
    label: "Needs permission",
    icon: ShieldAlert,
    color: "warning",
  },
  question: {
    label: "Asked a question",
    icon: MessageCircleQuestionMark,
    color: "warning",
  },
  // As the desktop's: the theme's accent is white.
  running: { label: "Running", icon: LoaderCircle, color: "blue" },
  failed: { label: "Failed", icon: CircleX, color: "error" },
  rate_limited: { label: "Usage limit", icon: Timer, color: "warning" },
  finished: { label: "Finished", icon: CircleCheck, color: "success" },
  idle: { label: "Idle", icon: Circle, color: "secondary" },
};

export interface ThreadRow {
  id: string;
  name: string;
  status: ThreadStatus;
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
      const status = waitingFor(thread) ?? thread.state;
      return {
        id: thread.id,
        name: threadName(thread),
        status,
        projectName: thread.projectName,
        time:
          status === "running" && thread.runningSince !== null
            ? formatDuration(now - thread.runningSince)
            : thread.lastReplyAt !== null
              ? formatRelativeAge(now - thread.lastReplyAt)
              : null,
      };
    });
}
