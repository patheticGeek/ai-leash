// What the demo's agents have used of their limits, and what the user has a
// thread do that stopped at one. Made up, as all of the demo.

import type { AgentQuota, QuotaMeter, Thread } from "@ai-leash/core/types";
import { type DemoDesk, LIMIT_SECONDS } from "./demoDesk";
import { type DemoMethods, type DemoPart, notFound } from "./demoPart";

const RESUME = "The rate limit has reset. Continue as you were.";

/** `write`: what's done in a thread that's there. */
export function usageLimits(desk: DemoDesk, write: DemoMethods): DemoPart {
  const startedAt = Math.floor(Date.now() / 1000);

  function limited(id: string): Thread {
    const thread = desk.threadOf(id);
    if (!thread || !desk.limitOf(thread)) {
      throw notFound("No usage limit is pending.");
    }
    return thread;
  }

  function quotas(): AgentQuota[] {
    const thread = desk.threads().find((t) => t.state === "rate_limited");
    const session: Partial<QuotaMeter> = thread
      ? {
          usedPercent: 100,
          status: "exceeded",
          resetsAt: thread.updatedAt + LIMIT_SECONDS,
        }
      : { usedPercent: 64, resetsAt: startedAt + LIMIT_SECONDS };
    const meters = [
      { id: "five_hour", window: "PT5H", isPrimary: true, ...session },
      {
        id: "week",
        window: "P7D",
        isPrimary: true,
        usedPercent: 38,
        resetsAt: startedAt + 4 * 86_400,
      },
    ];
    return [
      {
        agent: { id: "claude", name: "Claude Code" },
        asOf: startedAt,
        pools: [{ id: "plan", label: "Plan", meters }],
      },
      {
        agent: { id: "copilot", name: "GitHub Copilot" },
        asOf: startedAt - 1800,
        pools: [
          {
            id: "premium",
            label: "Premium requests",
            meters: [
              {
                id: "premium",
                window: "P1M",
                isPrimary: true,
                used: 1290,
                limit: 1500,
                unit: "requests",
                status: "warning",
                resetsAt: startedAt + 9 * 86_400,
              },
            ],
          },
        ],
      },
    ];
  }

  return {
    methods: {
      "usage.resume_at_reset": ({ threadId }) => {
        desk.answerLimit(limited(threadId), true);
        return {};
      },
      "usage.resume_now": ({ threadId }) => {
        desk.answerLimit(limited(threadId), false);
        write["threads.send"]?.({
          threadId,
          clientId: "",
          text: RESUME,
          attachments: [],
        });
        return {};
      },
      "usage.dismiss_limit": ({ threadId }) => {
        const thread = desk.threadOf(threadId);
        if (thread) desk.answerLimit(thread, false);
        return {};
      },
      // None of the demo's sub-agents has one.
      "usage.forget_limit": () => ({}),
    },
    topics: {
      usage: {
        state: () => ({ quotas: quotas() }),
        changes: (now) =>
          now.quotas.map((quota) => ({ type: "quota" as const, quota })),
      },
    },
  };
}
