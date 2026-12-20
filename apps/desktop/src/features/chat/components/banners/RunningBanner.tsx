import { Banner } from "@astryxdesign/core/Banner";
import { Spinner } from "@astryxdesign/core/Spinner";
import { useEffect, useState } from "react";
import { bgTerminalName, useBgTerminals } from "../../../../data/bgTerminals";
import { type SubAgentTask, useSubAgents } from "../../../../data/subAgents";
import { usePresence } from "../../../../hooks/usePresence";
import { api, type BgTerminalSummary } from "../../../../lib/tauriApi";
import { useAppStore } from "../../../../store";
import RunningTree from "../../../running/RunningTree";
import {
  groupRunning,
  type RunningNode,
  runningSummary,
} from "../../../running/runningItems";

// The last row of the banner stack, right above the composer, while any of
// this chat's sub-agents or background commands runs: one line, "2
// sub-agents and 1 background command running" (the command count includes
// the sub-agents' own), that expands to a `RunningTree` of them. Sub-agents
// first, each with the commands it started nested beneath it, then the
// chat's own commands. Selecting a sub-agent opens its transcript, a command
// its output in the side panel; each has a stop icon. Starts collapsed; the
// banner, its content and its rows arrive and leave with `usePresence`'s
// motion. Reads the lifecycle-driven `useSubAgents` and `useBgTerminals`, so
// nothing polls; the 1s tick only advances the times.
export default function RunningBanner({
  sessionId,
}: {
  sessionId: string | null;
}) {
  const subAgents = useSubAgents(sessionId);
  const terminals = useBgTerminals(sessionId);
  const openPanelTab = useAppStore((s) => s.openPanelTab);
  const openChatTab = useAppStore((s) => s.openChatTab);
  const [isOpen, setOpen] = useState(false);
  const [now, setNow] = useState(Date.now());

  const items = groupRunning(sessionId, subAgents, terminals);
  const summary = runningSummary(items.subAgentCount, items.commandCount);
  const isRunning = summary !== "";
  useEffect(() => {
    if (!isRunning) return;
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [isRunning]);

  // The banner leaves showing its last line; its content leaves before the
  // banner closes it.
  const banner = usePresence(summary || null);
  const content = usePresence(isOpen || null, "above");
  if (!banner.value) return null;

  const command = (t: BgTerminalSummary): RunningNode => ({
    id: `command:${t.id}`,
    kind: "command",
    label: bgTerminalName(t),
    status: "running",
    startedAt: t.startedAt * 1000,
    onOpen: () =>
      openPanelTab("bgterminal", { path: t.id, label: bgTerminalName(t) }),
    onStop: () => void api.stopBgTerminal(t.id),
  });
  const subAgent = (
    agent: SubAgentTask,
    isLive: boolean,
    commands: BgTerminalSummary[],
  ): RunningNode => ({
    id: `sub-agent:${agent.subSessionId}`,
    kind: "sub-agent",
    label: agent.description,
    status: isLive ? "running" : "done",
    startedAt: agent.startedAt,
    onOpen: () => openChatTab(agent.subSessionId, agent.description),
    onStop: isLive
      ? () => void api.cancelPrompt(agent.subSessionId)
      : undefined,
    children: commands.map(command),
  });
  const nodes = [
    ...items.agents.map((g) => subAgent(g.agent, g.isLive, g.commands)),
    ...items.own.map(command),
  ];

  return (
    <Banner
      status="info"
      icon={<Spinner size="sm" aria-label="Running" />}
      title={banner.value}
      collapsible={{
        isOpen: content.value !== null,
        onOpenChange: setOpen,
      }}
      xstyle={banner.xstyle}
      onAnimationEnd={banner.onAnimationEnd}
    >
      <RunningTree
        nodes={nodes}
        now={now}
        label="Running sub-agents and background commands"
        xstyle={content.xstyle}
        onAnimationEnd={content.onAnimationEnd}
      />
    </Banner>
  );
}
