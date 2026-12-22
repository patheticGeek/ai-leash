// What runs under a thread, above its composer: its sub-agents.

import {
  groupRunning,
  type RunningNode,
  runningSummary,
  type SubAgentJob,
} from "@ai-leash/core/workspace";
import { RunningTree } from "@ai-leash/ui/panels";
import { RunningBanner, useHostClock } from "@ai-leash/ui/thread";
import type { Demo } from "./useDemo";

export function Running({
  demo,
  threadId,
  subAgents,
}: {
  demo: Demo;
  threadId: string;
  subAgents: SubAgentJob[];
}) {
  const isRunning = subAgents.some((a) => a.status === "running");
  const now = useHostClock(isRunning ? 1000 : null);
  const { agents, counts } = groupRunning(threadId, subAgents, [], now);
  const nodes = agents.map(
    ({ agent, status }): RunningNode => ({
      id: agent.subThreadId,
      kind: "sub-agent",
      label: agent.description,
      status,
      startedAt: agent.startedAt,
      onOpen: () =>
        demo.change({
          subAgentId: agent.subThreadId,
          sideTab: `sub-agent:${agent.subThreadId}`,
        }),
      onStop: () => demo.say("Nothing really runs here, so it can't stop."),
    }),
  );
  return (
    <RunningBanner
      summary={runningSummary(counts) || null}
      isWorking={isRunning}
      threadId={threadId}
    >
      {(content) => (
        <RunningTree
          label="Running under this thread"
          nodes={nodes}
          now={now}
          xstyle={content.xstyle}
          onAnimationEnd={content.onAnimationEnd}
        />
      )}
    </RunningBanner>
  );
}
