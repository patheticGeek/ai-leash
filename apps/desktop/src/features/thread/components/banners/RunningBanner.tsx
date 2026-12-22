import type { BgTerminalSummary } from "@ai-leash/core/types";
import { Banner } from "@astryxdesign/core/Banner";
import { Icon } from "@astryxdesign/core/Icon";
import { Spinner } from "@astryxdesign/core/Spinner";
import { HStack } from "@astryxdesign/core/Stack";
import { typeScaleVars } from "@astryxdesign/core/theme/tokens.stylex";
import * as stylex from "@stylexjs/stylex";
import { Hourglass } from "lucide-react";
import {
  type AnimationEvent,
  type ReactNode,
  useEffect,
  useState,
} from "react";
import { bgTerminalName, useBgTerminals } from "../../../../data/bgTerminals";
import { useSubAgents } from "../../../../data/subAgents";
import { type Presence, usePresence } from "../../../../hooks/usePresence";
import { api } from "../../../../lib/tauriApi";
import { useAppStore } from "../../../../store";
import RunningTree from "../../../running/RunningTree";
import {
  groupRunning,
  type RunningGroup,
  type RunningNode,
  runningSummary,
} from "../../../running/runningItems";

// The Banner title's line box (`--text-label-*`).
const styles = stylex.create({
  iconLine: {
    height: `calc(${typeScaleVars["--text-label-leading"]} * ${typeScaleVars["--text-label-size"]})`,
  },
});

// The last row of the banner stack, right above the composer, while any of
// this thread's sub-agents or background terminals runs, or a sub-agent is
// stopped on a usage limit: one line, "2 sub-agents and 1 background terminal
// running · 1 sub-agent rate limited" ("was rate limited" once its limit
// has reset; its X takes it off the list) (the command count includes the
// sub-agents' own), that expands to a `RunningTree` of them. Sub-agents
// first, each with the commands it started nested beneath it, then the
// thread's own commands. Selecting a sub-agent opens its transcript, a command
// its output in the side panel; each has a stop icon. Starts collapsed each time it appears; the
// banner, its content and its rows arrive and leave with `usePresence`'s
// motion. Reads the lifecycle-driven `useSubAgents` and `useBgTerminals`, so
// nothing polls; the 1s tick only advances the times.
export default function RunningBanner({
  threadId,
}: {
  threadId: string | null;
}) {
  const subAgents = useSubAgents(threadId);
  const terminals = useBgTerminals(threadId);
  const openPanelTab = useAppStore((s) => s.openPanelTab);
  const openThreadTab = useAppStore((s) => s.openThreadTab);
  const [now, setNow] = useState(Date.now());

  const items = groupRunning(threadId, subAgents, terminals, now);
  const summary = runningSummary(items.counts);
  const isRunning = summary !== "";
  useEffect(() => {
    if (!isRunning) return;
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [isRunning]);

  // The banner leaves showing its last line.
  const banner = usePresence(summary || null);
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
    id: `sub-agent:${agent.subThreadId}`,
    kind: "sub-agent",
    label: agent.description,
    status,
    startedAt: agent.startedAt,
    resetsAt: agent.rateLimitResetAt,
    onOpen: () => openThreadTab(agent.subThreadId, agent.description),
    onStop:
      status === "running"
        ? () => void api.cancelPrompt(agent.subThreadId)
        : undefined,
    // Its limit forgotten, it leaves the list (and stays where it stopped,
    // to be continued like any finished sub-agent).
    onDismiss:
      status === "limited"
        ? () => void api.clearRateLimit(agent.subThreadId)
        : undefined,
    children: commands.map(command),
  });
  const nodes = [...items.agents.map(subAgent), ...items.own.map(command)];

  return (
    <RunningBannerFrame
      // A new thread's banner, or one back after nothing ran, starts
      // collapsed: the frame (and its open state) is remounted.
      key={threadId ?? ""}
      title={banner.value}
      isWorking={items.counts.subAgents + items.counts.commands > 0}
      xstyle={banner.xstyle}
      onAnimationEnd={banner.onAnimationEnd}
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
    </RunningBannerFrame>
  );
}

// The banner itself and whether it is expanded, collapsed at first; its
// content leaves before the banner closes it.
function RunningBannerFrame({
  title,
  isWorking,
  xstyle,
  onAnimationEnd,
  children,
}: {
  title: string;
  // False with only sub-agents waiting out a usage limit: an hourglass
  // instead of the spinner, as nothing is working.
  isWorking: boolean;
  xstyle: stylex.StyleXStyles;
  onAnimationEnd: (e: AnimationEvent<HTMLElement>) => void;
  children: (content: Presence<true>) => ReactNode;
}) {
  const [isOpen, setOpen] = useState(false);
  const content = usePresence(isOpen || null, "above");
  return (
    <Banner
      status="info"
      icon={
        // One title line tall, centred in it: the Banner only centres its
        // header with end content, so a small icon would sit at the top.
        <HStack vAlign="center" xstyle={styles.iconLine}>
          {isWorking ? (
            <Spinner size="sm" aria-label="Running" />
          ) : (
            <Icon icon={Hourglass} size="sm" color="secondary" />
          )}
        </HStack>
      }
      title={title}
      collapsible={{
        isOpen: content.value !== null,
        onOpenChange: setOpen,
      }}
      xstyle={xstyle}
      onAnimationEnd={onAnimationEnd}
    >
      {children(content)}
    </Banner>
  );
}
