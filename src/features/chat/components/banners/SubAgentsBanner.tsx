import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Spinner } from "@astryxdesign/core/Spinner";
import { useEffect, useState } from "react";
import { useSubAgents } from "../../../../data/subAgents";
import { formatDuration } from "../../../../lib/format";
import { useAppStore } from "../../../../store";

// The last row of the banner stack, right above the composer, while any of
// this chat's sub-agents or helpers has a turn running (#26): a spinner,
// "2 sub-agents, 1 helper running" and the longest one's elapsed time, with
// "View" revealing the Sub agents tab in the side panel (or the Helpers tab,
// when only helpers are running). Waiting helpers don't count. Gone once none is running. Reads the same
// lifecycle-driven query as that tab (`useSubAgents`), so native and ACP
// chats both work and nothing polls; the 1s tick only advances the time.
export default function SubAgentsBanner({
  sessionId,
}: {
  sessionId: string | null;
}) {
  const running = useSubAgents(sessionId).filter((t) => t.status === "running");
  const openPanelTab = useAppStore((s) => s.openPanelTab);
  const [now, setNow] = useState(Date.now());
  const isRunning = running.length > 0;
  useEffect(() => {
    if (!isRunning) return;
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [isRunning]);

  if (!isRunning) return null;
  const longest = Math.max(...running.map((t) => now - t.startedAt));
  const subAgents = running.filter((t) => !t.longLived).length;
  const helpers = running.length - subAgents;
  const count = [
    subAgents && `${subAgents} sub-agent${subAgents === 1 ? "" : "s"}`,
    helpers && `${helpers} helper${helpers === 1 ? "" : "s"}`,
  ]
    .filter(Boolean)
    .join(", ");
  return (
    <Banner
      status="info"
      elevation="low"
      collapsible={false}
      icon={<Spinner size="sm" aria-label="Running" />}
      title={`${count} running · ${formatDuration(longest / 1000)}`}
      endContent={
        <Button
          variant="secondary"
          size="sm"
          label="View"
          onClick={() => openPanelTab(subAgents > 0 ? "subagents" : "helpers")}
        />
      }
    />
  );
}
