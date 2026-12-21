import { Icon } from "@astryxdesign/core/Icon";
import { IconButton } from "@astryxdesign/core/IconButton";
import { Layout, LayoutContent } from "@astryxdesign/core/Layout";
import { List, ListItem } from "@astryxdesign/core/List";
import { MoreMenu } from "@astryxdesign/core/MoreMenu";
import { HStack } from "@astryxdesign/core/Stack";
import { StatusDot } from "@astryxdesign/core/StatusDot";
import { Text } from "@astryxdesign/core/Text";
import * as stylex from "@stylexjs/stylex";
import { Bot, ExternalLink, Square, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { type SubAgentTask, useSubAgentsQuery } from "@/data/subAgents";
import { useOwnerUsage } from "@/data/usage";
import { spendFigures } from "@/features/chat/usageFigures";
import { formatClockTime, formatDuration, formatTime } from "@/lib/format";
import MetaText from "@/ui/MetaText";
import { api } from "../../../lib/tauriApi";
import { useAppStore } from "../../../store";
import {
  PanelEmptyState,
  PanelErrorState,
  SkeletonRows,
} from "./PanelListState";

// The title fills the line and gives way to the time at its right end: it
// shrinks and truncates, the time (`MetaText`) keeps its width and stays
// on one line, at the row's right edge however long the title runs.
const styles = stylex.create({
  title: { minWidth: 0, flexGrow: 1, flexShrink: 1, flexBasis: 0 },
});

const STATUS_DOT = {
  running: { variant: "accent", label: "Running" },
  done: { variant: "success", label: "Finished" },
  error: { variant: "error", label: "Failed" },
} as const;

// Where a sub-agent is: running, or how it ended: "Finished", "Failed", or
// stopped on a usage limit, "Rate limited · resets 3:05 PM" while it is in
// force and "Was rate limited · reset 3:05 PM" once it has reset (until
// it's continued, or its X in the running banner clears it).
function subAgentStatus(
  task: SubAgentTask,
  now: number,
): { variant: "accent" | "success" | "warning" | "error"; label: string } {
  const resetAt = task.status === "running" ? null : task.rateLimitResetAt;
  if (resetAt != null) {
    const at = formatClockTime(resetAt);
    return {
      variant: "warning",
      label:
        resetAt > now
          ? `Rate limited · resets ${at}`
          : `Was rate limited · reset ${at}`,
    };
  }
  return STATUS_DOT[task.status];
}

function SubAgentDot({
  status,
  isRunning,
}: {
  status: ReturnType<typeof subAgentStatus>;
  isRunning: boolean;
}) {
  return (
    <StatusDot
      variant={status.variant}
      label={status.label}
      tooltip={status.label}
      isPulsing={isRunning}
    />
  );
}

function SubAgentsContent() {
  const activeSessionId = useAppStore((s) => s.activeSessionId);
  const { tasks, isLoading, error, refetch } =
    useSubAgentsQuery(activeSessionId);
  const openChatTab = useAppStore((s) => s.openChatTab);
  const deleteSubAgentTask = useAppStore((s) => s.deleteSubAgentTask);
  // Each sub-agent's own spend, from its own ledger rows.
  const usage = useOwnerUsage(activeSessionId);

  // Ticks once a second so a running task's "running for" duration keeps
  // advancing, and a rate limit's "resets" turns to "reset" — only while
  // something runs or is rate limited, since otherwise every finished row
  // is fixed and nothing needs to re-render.
  const hasRunning = tasks.some(
    (t) => t.status === "running" || t.rateLimitResetAt != null,
  );
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!hasRunning) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [hasRunning]);

  if (isLoading) return <SkeletonRows />;
  if (error && tasks.length === 0) {
    return (
      <PanelErrorState
        title="Couldn't load sub-agents"
        error={error}
        onRetry={() => void refetch()}
      />
    );
  }

  if (tasks.length === 0) {
    return (
      <PanelEmptyState
        icon={Bot}
        title="No sub-agents yet"
        description="When the agent hands work to a sub-agent with spawn_sub_agent, it shows up here."
      />
    );
  }

  const sorted = [...tasks].sort((a, b) => b.startedAt - a.startedAt);

  return (
    <List density="compact" hasDividers edge="padded">
      {sorted.map((task) => {
        const running = task.status === "running";
        const duration = formatDuration(
          ((running ? now : (task.endedAt ?? now)) - task.startedAt) / 1000,
        );
        const open = () => openChatTab(task.subSessionId, task.description);
        // Each reported unit on its own, as in the turn footers; no total.
        const spend = spendFigures(
          usage?.subAgents[task.subSessionId] ?? null,
        ).join(" · ");
        const status = subAgentStatus(task, now);
        return (
          <ListItem
            key={task.subSessionId}
            onClick={open}
            startContent={<SubAgentDot status={status} isRunning={running} />}
            // Its title with how long it ran (at the right end) on the first
            // line; its status, spend and model on the second, so neither
            // crowds the other when the title or the figures run long.
            label={
              <HStack gap={2} vAlign="center">
                <Text maxLines={1} xstyle={styles.title}>
                  {task.description}
                </Text>
                <MetaText color="secondary">{duration}</MetaText>
              </HStack>
            }
            description={[
              status.label,
              spend,
              `${task.model}${task.effort ? ` (${task.effort})` : ""}`,
              `started ${formatTime(task.startedAt)}`,
            ]
              .filter(Boolean)
              .join(" · ")}
            endContent={
              <HStack gap={1} vAlign="center">
                {running ? (
                  <IconButton
                    variant="ghost"
                    size="sm"
                    label="Stop sub-agent"
                    tooltip="Stop sub-agent"
                    icon={<Icon icon={Square} size="sm" />}
                    onClick={() => void api.cancelPrompt(task.subSessionId)}
                  />
                ) : (
                  <MoreMenu
                    size="sm"
                    label="Sub-agent options"
                    items={[
                      {
                        label: "Open its conversation",
                        icon: <Icon icon={ExternalLink} size="sm" />,
                        onClick: open,
                      },
                      { type: "divider" },
                      {
                        label: "Delete",
                        icon: <Icon icon={Trash2} size="sm" />,
                        variant: "destructive",
                        onClick: () =>
                          activeSessionId &&
                          deleteSubAgentTask(
                            activeSessionId,
                            task.subSessionId,
                          ),
                      },
                    ]}
                  />
                )}
              </HStack>
            }
          />
        );
      })}
    </List>
  );
}

// The List owns its inset; the content frame scrolls when the rows overflow.
export default function SubAgentsTab() {
  return (
    <Layout
      height="fill"
      content={
        <LayoutContent padding={0} isScrollable>
          <SubAgentsContent />
        </LayoutContent>
      }
    />
  );
}
