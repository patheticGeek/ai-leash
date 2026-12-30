// What the user does to the demo's threads themselves: naming, finishing and
// deleting them, and opening side threads. Made up, as all of the demo.

import type { FinishConfirmation, Thread } from "@ai-leash/core/types";
import type { DemoDesk } from "./demoDesk";
import { type DemoMethods, type DemoPart, failed, notFound } from "./demoPart";
import { DEMO_THREADS } from "./demoThreads";

/** What finishing one's task would lose, by its thread. */
const UNFINISHED: Record<
  string,
  Pick<FinishConfirmation, "uncommitted" | "unmergedCommits">
> = {
  "demo-checkout": {
    uncommitted: [" M src/checkout/photos.tsx"],
    unmergedCommits: ["3f1c2ab Make smaller copies of the photos"],
  },
};

/** What finishing the task of that thread would lose. */
export function lossOf({
  id,
  taskId,
  taskNumber,
  title = "",
  needsCleanup,
}: Thread): FinishConfirmation | null {
  const loses = UNFINISHED[id] ?? { uncommitted: [], unmergedCommits: [] };
  const losesNothing = !UNFINISHED[id] && !needsCleanup;
  if (losesNothing || !taskId || !taskNumber) return null;
  const task = { taskId, taskNumber, taskTitle: title };
  return needsCleanup
    ? { ...task, ...loses, threadsToCleanUp: [id] }
    : { ...task, ...loses };
}

/** `write`: what's done in a thread that's there. `withdraw`: a thread waits
 * for the user no more. */
export function threadActions(
  desk: DemoDesk,
  write: DemoMethods,
  withdraw: (threadId: string) => void,
): DemoPart {
  function find(id: string): Thread {
    const thread = desk.threadOf(id);
    if (!thread) throw notFound("This thread isn't in the demo.");
    return thread;
  }

  /** Background terminals that were stopped. */
  const stopped = new Set<string>();
  /** Those a thread's agent started, stopped ones too. */
  const terminalsOf = (threadId: string) =>
    desk.threadOf(threadId) ? (DEMO_THREADS[threadId]?.terminals ?? []) : [];
  /** As many run as the thread's row counts. */
  const isRunning = (threadId: string, terminalId: string) =>
    !!desk.threadOf(threadId)?.runningTerminals && !stopped.has(terminalId);

  function stopTerminal(terminalId: string) {
    for (const thread of desk.threads()) {
      if (!terminalsOf(thread.id).some((t) => t.id === terminalId)) continue;
      if (!isRunning(thread.id, terminalId)) return {};
      const left = (thread.runningTerminals ?? 0) - 1;
      stopped.add(terminalId);
      desk.change(thread.id, { runningTerminals: left || undefined });
      return {};
    }
    throw notFound("That terminal is gone.");
  }

  function stop(threadId: string) {
    withdraw(threadId);
    write["threads.stop"]?.({ threadId });
  }

  return {
    methods: {
      "terminals.stop": ({ terminalId }) => stopTerminal(terminalId),
      // With every thread in it.
      "projects.remove": ({ projectId }) => {
        for (const thread of desk.threads()) {
          // A side thread goes with its own.
          if (thread.projectId !== projectId || thread.mainThreadId) continue;
          stop(thread.id);
          desk.remove(thread.id);
        }
        desk.removeProject(projectId);
        return {};
      },
      "threads.rename": ({ threadId, title }) => {
        find(threadId);
        desk.change(threadId, { title });
        return {};
      },
      "threads.set_done": (params) => {
        const { threadId, isDone, confirmedTaskId, confirmedCleanup } = params;
        const thread = find(threadId);
        const { taskId, needsCleanup } = thread;
        if (isDone && !taskId && needsCleanup && confirmedCleanup === false) {
          return { outcome: "needs_cleanup" };
        }
        if (isDone && thread.taskId) {
          const confirmation = lossOf(thread);
          if (confirmation && confirmedTaskId !== thread.taskId) {
            return { outcome: "needs_confirmation", confirmation };
          }
          stop(threadId);
        }
        desk.change(threadId, { isDone: isDone || undefined });
        return { outcome: "changed" };
      },
      "threads.delete": ({ threadId }) => {
        const subAgent = desk.subAgentOf(threadId);
        if (subAgent?.state === "running") {
          throw failed("A sub-agent can be deleted once it has finished.");
        }
        if (!subAgent) {
          find(threadId);
          stop(threadId);
        }
        desk.remove(threadId);
        return {};
      },
      "threads.open_side": ({ threadId, sideThreadId }) => {
        const { projectId, pick } = find(threadId);
        const known = desk.threadOf(sideThreadId);
        if (known) return { thread: known };
        const thread = {
          id: sideThreadId,
          mainThreadId: threadId,
          projectId,
          pick,
          state: "idle" as const,
          updatedAt: Math.floor(Date.now() / 1000),
        };
        desk.addThread(thread);
        return { thread };
      },
    },
    topics: {
      background_terminals: {
        state: ({ threadId }) => {
          const owner = desk.threadOf(threadId);
          const folder =
            owner?.worktreePath ??
            desk.projects().find((p) => p.id === owner?.projectId)?.rootPath;
          return {
            terminals: terminalsOf(threadId).map(
              ({ id, name, at, startedBy = threadId }) => ({
                id,
                threadId: startedBy,
                command: name,
                cwd: folder ?? "/home/demo",
                status: isRunning(threadId, id)
                  ? ("running" as const)
                  : ("stopped" as const),
                startedAt: desk.timeAt(at),
              }),
            ),
          };
        },
        changes: ({ terminals }) => [{ type: "changed", terminals }],
      },
    },
    forget: () => stopped.clear(),
  };
}
