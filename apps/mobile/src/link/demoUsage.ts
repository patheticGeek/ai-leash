// What the demo's agents have used of their limits, and what the user has a
// thread do that stopped at one. Made up, as all of the demo.

import type {
  RemoteThread,
  RemoteTopic,
  ThreadTopicEvent,
  TopicEvent,
  UsageMethods,
} from "@ai-leash/core/remote";
import type { DemoWriting } from "./demoWriting";
import type { ComputerLink } from "./hostLink";

/** As in the script's `usage_limit`. */
const LIMIT_SECONDS = 7200;
const RESUME = "The rate limit has reset. Continue as you were.";

/** As `ComposeAnswers`. */
export type UsageAnswers = {
  [M in keyof UsageMethods]: (
    demo: ComputerLink,
    params: UsageMethods[M]["params"],
  ) => UsageMethods[M]["result"] | null;
};

type Limit = Extract<ThreadTopicEvent, { type: "rate_limit" }>["rateLimit"];

export function createDemoUsage(
  writing: DemoWriting,
  tell: <T extends RemoteTopic>(topic: T, event: TopicEvent<T>) => void,
) {
  /** What the user said about a thread's limit, the one of that time. */
  const said = new Map<string, { at: number; resumes: boolean }>();

  /** What a thread waits on. */
  function limitOf({ id, state, updatedAt }: RemoteThread): Limit {
    if (state !== "rate_limited") return undefined;
    const choice = said.get(id);
    const isAnswered = choice?.at === updatedAt;
    if (isAnswered && !choice.resumes) return undefined;
    return {
      message: "You've hit your 5-hour limit",
      resetsAt: updatedAt + LIMIT_SECONDS,
      ...(isAnswered ? { resumes: true } : {}),
    };
  }

  /** Null: the thread isn't there. */
  function answer(demo: ComputerLink, id: string, resumes: boolean) {
    const row = demo.threads.find((t) => t.id === id);
    if (!row) return null;
    if (!limitOf(row)) throw new Error("No usage limit is pending.");
    said.set(id, { at: row.updatedAt, resumes });
    tell(`thread:${id}`, { type: "rate_limit", rateLimit: limitOf(row) });
    return {};
  }

  const answers: UsageAnswers = {
    "usage.quota": (demo) => {
      const now = Math.floor(Date.now() / 1000);
      const limited = demo.threads.find((t) => t.state === "rate_limited");
      return {
        agents: [
          {
            agent: { id: "claude", name: "Claude Code" },
            asOf: now,
            pools: [
              {
                id: "plan",
                label: "Plan",
                meters: [
                  {
                    id: "five_hour",
                    window: "PT5H",
                    primary: true,
                    ...(limited
                      ? {
                          usedPercent: 100,
                          status: "exceeded",
                          resetsAt: limited.updatedAt + LIMIT_SECONDS,
                        }
                      : { usedPercent: 64, resetsAt: now + LIMIT_SECONDS }),
                  },
                  {
                    id: "week",
                    window: "P7D",
                    primary: true,
                    usedPercent: 38,
                    resetsAt: now + 4 * 86_400,
                  },
                ],
              },
            ],
          },
          {
            agent: { id: "copilot", name: "GitHub Copilot" },
            asOf: now - 1800,
            pools: [
              {
                id: "premium",
                label: "Premium requests",
                meters: [
                  {
                    id: "premium",
                    window: "P1M",
                    primary: true,
                    used: 1290,
                    limit: 1500,
                    unit: "requests",
                    status: "warning",
                    resetsAt: now + 9 * 86_400,
                  },
                ],
              },
            ],
          },
        ],
      };
    },
    "usage.resume_at_reset": (demo, { threadId }) =>
      answer(demo, threadId, true),
    "usage.resume_now": (demo, { threadId }) => {
      const done = answer(demo, threadId, false);
      if (done) writing.goOn(demo, threadId, RESUME);
      return done;
    },
    "usage.dismiss_limit": (demo, { threadId }) =>
      answer(demo, threadId, false),
    // None of the demo's sub-agents has one.
    "usage.forget_limit": () => null,
  };

  return {
    answers,
    limitOf,
    /** The demo is gone. */
    forget: () => said.clear(),
  };
}
