import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Icon } from "@astryxdesign/core/Icon";
import { IconButton } from "@astryxdesign/core/IconButton";
import { List, ListItem } from "@astryxdesign/core/List";
import { Spinner } from "@astryxdesign/core/Spinner";
import { HStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { Square } from "lucide-react";
import { useEffect, useState } from "react";
import { bgTerminalName, useBgTerminals } from "../../../../data/bgTerminals";
import { formatDuration } from "../../../../lib/format";
import { api, type BgTerminalSummary } from "../../../../lib/tauriApi";
import { useAppStore } from "../../../../store";

// Docked right above the composer, next to the running sub-agents banner,
// while a command an agent started in the background (`shell` with
// `background: true`, or ACP's `terminal/create`) runs in this chat or one
// of its sub-agents: what runs, for how long, a View button that opens its
// output in the side panel and a Stop button. One command fits on the
// banner's own line; several collapse behind a count. Gone once none runs.
// A command shows by the short title the agent gave it (`shell`'s `title`),
// else by the command itself, cut to one line (the full text on hover).
// When one ends the agent hears it as a new turn, so nothing here polls;
// the 1s tick only advances the time.
export default function BackgroundCommandsBanner({
  sessionId,
}: {
  sessionId: string | null;
}) {
  const running = useBgTerminals(sessionId).filter(
    (t) => t.status === "running",
  );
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
  const elapsed = (t: BgTerminalSummary) =>
    formatDuration((now - t.startedAt * 1000) / 1000);
  const view = (t: BgTerminalSummary) =>
    openPanelTab("bgterminal", { path: t.id, label: bgTerminalName(t) });
  const controls = (t: BgTerminalSummary) => (
    <HStack gap={1} vAlign="center">
      <Text type="supporting" color="secondary" hasTabularNumbers>
        {elapsed(t)}
      </Text>
      <Button
        variant="secondary"
        size="sm"
        label="View"
        onClick={() => view(t)}
      />
      <IconButton
        variant="ghost"
        size="sm"
        label="Stop command"
        tooltip="Stop command"
        icon={<Icon icon={Square} size="sm" />}
        onClick={() => void api.stopBgTerminal(t.id)}
      />
    </HStack>
  );

  if (running.length === 1) {
    const [only] = running;
    return (
      <Banner
        status="info"
        elevation="low"
        collapsible={false}
        icon={<Spinner size="sm" aria-label="Running" />}
        title={
          <Text type="inherit" maxLines={1}>
            {bgTerminalName(only)}
          </Text>
        }
        endContent={controls(only)}
      />
    );
  }

  return (
    <Banner
      status="info"
      elevation="low"
      icon={<Spinner size="sm" aria-label="Running" />}
      title={`${running.length} background commands running`}
    >
      <List density="compact" hasDividers>
        {running.map((t) => (
          <ListItem
            key={t.id}
            label={bgTerminalName(t)}
            endContent={controls(t)}
          />
        ))}
      </List>
    </Banner>
  );
}
