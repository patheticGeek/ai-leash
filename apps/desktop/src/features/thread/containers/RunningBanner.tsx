import type { BackgroundTerminal } from "@ai-leash/core/types";
import {
  groupRunning,
  type RunningGroup,
  type RunningNode,
  runningSummary,
} from "@ai-leash/core/workspace";
import { RunningTree } from "@ai-leash/ui/panels";
import {
  RunningBanner as RunningBannerView,
  useHostClock,
} from "@ai-leash/ui/thread";
import {
  bgTerminalName,
  stopBgTerminal,
  useBgTerminals,
} from "@/data/bgTerminals";
import { useSubAgents } from "@/data/subAgents";
import { stopThread } from "@/data/threads";
import { host } from "@/lib/host";
import { useAppStore } from "@/store";

// What runs under this thread, in the banner above the composer
// (`RunningBanner` in `@ai-leash/ui/thread`): "2 sub-agents and 1 background
// command running · 1 sub-agent rate limited" ("was rate limited" once its
// limit has reset; its X takes it off the list; the command count includes
// the sub-agents' own), expanding to a `RunningTree` of them. Sub-agents
// first, each with the commands it started nested beneath it, then the
// thread's own commands. Selecting a sub-agent opens its transcript, a command
// its output in the side panel; each has a stop icon. The host tells of both
// lists; the 1s tick only advances the times, and only while something runs.
export default function RunningBanner({
  threadId,
}: {
  threadId: string | null;
}) {
  const subAgents = useSubAgents(threadId);
  const terminals = useBgTerminals(threadId);
  const openPanelTab = useAppStore((s) => s.openPanelTab);
  const openThreadTab = useAppStore((s) => s.openThreadTab);
  // Which items there are doesn't depend on the time, only whether a limit
  // has reset.
  const isRunning =
    runningSummary(groupRunning(threadId, subAgents, terminals, 0).counts) !==
    "";
  const now = useHostClock(isRunning ? 1000 : null);
  const items = groupRunning(threadId, subAgents, terminals, now);

  const command = (t: BackgroundTerminal): RunningNode => ({
    id: `command:${t.id}`,
    kind: "command",
    label: bgTerminalName(t),
    status: "running",
    startedAt: t.startedAt * 1000,
    onOpen: () =>
      openPanelTab("bgterminal", { path: t.id, label: bgTerminalName(t) }),
    onStop: () => void stopBgTerminal(t.id),
  });
  const subAgent = ({
    agent,
    status,
    commands,
  }: RunningGroup): RunningNode => ({
    id: `sub-agent:${agent.subThreadId}`,
    kind: "sub-agent",
    label: agent.description,
    status,
    startedAt: agent.startedAt,
    resetsAt: agent.rateLimitResetAt,
    onOpen: () => openThreadTab(agent.subThreadId, agent.description),
    onStop:
      status === "running"
        ? () => void stopThread(agent.subThreadId)
        : undefined,
    // Its limit forgotten, it leaves the list (and stays where it stopped,
    // to be continued like any finished sub-agent).
    onDismiss:
      status === "limited"
        ? () =>
            void host.request("usage.forget_limit", {
              threadId: agent.subThreadId,
            })
        : undefined,
    children: commands.map(command),
  });
  const nodes = [...items.agents.map(subAgent), ...items.own.map(command)];

  return (
    <RunningBannerView
      threadId={threadId}
      summary={runningSummary(items.counts) || null}
      isWorking={items.counts.subAgents + items.counts.commands > 0}
    >
      {(content) => (
        <RunningTree
          nodes={nodes}
          now={now}
          label="Running sub-agents and background terminals"
          xstyle={content.xstyle}
          onAnimationEnd={content.onAnimationEnd}
        />
      )}
    </RunningBannerView>
  );
}
