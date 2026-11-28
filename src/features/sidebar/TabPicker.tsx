import { Badge } from "@astryxdesign/core/Badge";
import { Center } from "@astryxdesign/core/Center";
import { ClickableCard } from "@astryxdesign/core/ClickableCard";
import { Grid } from "@astryxdesign/core/Grid";
import { HStack } from "@astryxdesign/core/HStack";
import { Icon } from "@astryxdesign/core/Icon";
import { List, ListItem } from "@astryxdesign/core/List";
import { Text } from "@astryxdesign/core/Text";
import { spacingVars } from "@astryxdesign/core/theme/tokens.stylex";
import { VStack } from "@astryxdesign/core/VStack";
import * as stylex from "@stylexjs/stylex";
import { useQuery } from "@tanstack/react-query";
import { History } from "lucide-react";
import { useSubAgents } from "@/data/subAgents";
import { api, type ClosedTerminal } from "../../lib/tauriApi";
import { type PanelTabKind, useAppStore } from "../../store";
import { PICKER_TAB_KINDS } from "../tabs/tabKinds";

const styles = stylex.create({
  fill: { height: "100%" },
  // Pinned over the tile's top-right corner.
  corner: {
    position: "absolute",
    top: `calc(-1 * ${spacingVars["--spacing-1-5"]})`,
    right: `calc(-1 * ${spacingVars["--spacing-1-5"]})`,
  },
  tile: { minWidth: 0, textAlign: "start" },
});

// Closed terminals shown at once; the backend keeps a few more.
const RECENT_SHOWN = 6;

function ago(seconds: number): string {
  const diff = Math.max(0, Date.now() / 1000 - seconds);
  if (diff < 60) return "just now";
  if (diff < 3600) return `${Math.floor(diff / 60)} min ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)} h ago`;
  return new Date(seconds * 1000).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
  });
}

// Terminals closed in this project, newest first: reopening one brings its
// saved output back above a new shell, in a tab with its old title.
function RecentTerminals() {
  const projectRoot = useAppStore((s) => s.projectRoot);
  const openIds = useAppStore((s) =>
    [...s.chatTabs, ...s.panelTabs].map((t) => t.id).join("\n"),
  );
  const openPanelTab = useAppStore((s) => s.openPanelTab);
  const { data } = useQuery({
    queryKey: ["closed-terminals", projectRoot],
    queryFn: api.terminalListClosed,
    enabled: !!projectRoot,
    staleTime: 0,
  });
  const open = new Set(openIds.split("\n"));
  const terminals = (data ?? [])
    .filter((t) => !open.has(t.id))
    .slice(0, RECENT_SHOWN);
  if (terminals.length === 0) return null;
  const reopen = (t: ClosedTerminal) =>
    openPanelTab("terminal", {
      terminalId: t.id,
      title: t.title ?? undefined,
    });
  return (
    <VStack gap={1} width="100%">
      <Text type="label" color="secondary">
        Recent terminals
      </Text>
      <List density="compact">
        {terminals.map((t) => (
          <ListItem
            key={t.id}
            label={t.title || t.command || "Terminal"}
            description={[
              t.cwd,
              t.lastCommand && t.lastCommand !== t.title ? t.lastCommand : null,
              `ended ${ago(t.endedAt ?? t.closedAt)}`,
            ]
              .filter(Boolean)
              .join(" · ")}
            startContent={<Icon icon={History} size="sm" color="secondary" />}
            onClick={() => reopen(t)}
          />
        ))}
      </List>
    </VStack>
  );
}

export default function TabPicker({
  onPick,
}: {
  onPick: (kind: PanelTabKind) => void;
}) {
  // Scoped to the active conversation, same as `SubAgentsTab.tsx`/
  // `SidePanel.tsx`'s own badge — otherwise this would count another
  // conversation's still-running sub-agents too.
  const activeSessionId = useAppStore((s) => s.activeSessionId);
  const runningSubAgents = useSubAgents(activeSessionId).filter(
    (t) => t.status === "running",
  ).length;

  return (
    <Center padding={6} xstyle={styles.fill}>
      <VStack gap={4} hAlign="center" width="100%">
        <Text type="label" color="secondary">
          Open a tab
        </Text>
        <Grid columns={{ minWidth: 150, repeat: "fill" }} gap={2} width="100%">
          {PICKER_TAB_KINDS.map((tile) => (
            <ClickableCard
              key={tile.kind}
              label={tile.label ?? tile.kind}
              padding={3}
              onClick={() => onPick(tile.kind)}
              xstyle={styles.tile}
            >
              {tile.kind === "subagents" && runningSubAgents > 0 && (
                <Badge
                  variant="info"
                  label={runningSubAgents}
                  xstyle={styles.corner}
                />
              )}
              <VStack gap={1.5}>
                <HStack gap={2} align="center">
                  {tile.icon && (
                    <Icon icon={tile.icon} size="sm" color="secondary" />
                  )}
                  <Text type="label">{tile.label}</Text>
                </HStack>
                <Text type="supporting" size="xsm" color="secondary">
                  {tile.hint}
                </Text>
              </VStack>
            </ClickableCard>
          ))}
        </Grid>
        <RecentTerminals />
      </VStack>
    </Center>
  );
}
