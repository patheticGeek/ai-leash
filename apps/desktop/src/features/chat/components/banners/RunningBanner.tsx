import { Banner } from "@astryxdesign/core/Banner";
import { Icon } from "@astryxdesign/core/Icon";
import { Spinner } from "@astryxdesign/core/Spinner";
import { Hourglass } from "lucide-react";
import { useEffect, useState } from "react";
import { bgTerminalName, useBgTerminals } from "../../../../data/bgTerminals";
import { useSubAgents } from "../../../../data/subAgents";
import { usePresence } from "../../../../hooks/usePresence";
import { api, type BgTerminalSummary } from "../../../../lib/tauriApi";
import { useAppStore } from "../../../../store";
import RunningTree from "../../../running/RunningTree";
import {
  groupRunning,
  type RunningGroup,
  type RunningNode,
  runningSummary,
} from "../../../running/runningItems";

// The last row of the banner stack, right above the composer, while any of
// this chat's sub-agents or background commands runs, or a sub-agent is
// stopped on a usage limit: one line, "2 sub-agents and 1 background command
// running · 1 sub-agent rate limited" (the command count includes the
// sub-agents' own), that expands to a `RunningTree` of them. Sub-agents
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
  const summary = runningSummary(items.counts);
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
  const subAgent = ({
    agent,
    status,
    commands,
  }: RunningGroup): RunningNode => ({
    id: `sub-agent:${agent.subSessionId}`,
    kind: "sub-agent",
    label: agent.description,
    status,
    startedAt: agent.startedAt,
    resetsAt: agent.rateLimitResetAt,
    onOpen: () => openChatTab(agent.subSessionId, agent.description),
    onStop:
      status === "running"
        ? () => void api.cancelPrompt(agent.subSessionId)
        : undefined,
    children: commands.map(command),
  });
  const nodes = [...items.agents.map(subAgent), ...items.own.map(command)];

  return (
    <Banner
      status="info"
      icon={
        // Only sub-agents waiting out a usage limit: nothing is working.
        items.counts.subAgents + items.counts.commands > 0 ? (
          <Spinner size="sm" aria-label="Running" />
        ) : (
          <Icon icon={Hourglass} size="sm" color="secondary" />
        )
      }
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
