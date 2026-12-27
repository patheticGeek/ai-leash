// What the user does to the demo's threads themselves: naming, finishing and
// deleting them, and opening side threads. Made up, as all of the demo.

import type { FinishConfirmation, Thread } from "@ai-leash/core/types";
import type { DemoDesk } from "./demoDesk";
import { type DemoMethods, type DemoPart, failed, notFound } from "./demoPart";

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

  function stop(threadId: string) {
    withdraw(threadId);
    write["threads.stop"]?.({ threadId });
  }

  return {
    methods: {
      "threads.rename": ({ threadId, title }) => {
        find(threadId);
        desk.change(threadId, { title });
        return {};
      },
      "threads.set_done": ({ threadId, isDone, confirmedTaskId }) => {
        const { taskId, taskNumber, title = "" } = find(threadId);
        if (isDone && taskId && taskNumber) {
          const loses = UNFINISHED[threadId];
          if (loses && confirmedTaskId !== taskId) {
            const task = { taskId, taskNumber, taskTitle: title };
            return {
              outcome: "needs_confirmation",
              confirmation: { ...task, ...loses },
            };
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
    topics: {},
  };
}
