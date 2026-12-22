import {
  formatClockTime,
  formatDuration,
  formatTime,
} from "@ai-leash/core/text";
import { spendFigures } from "@ai-leash/core/transcript";
import { MetaText } from "@ai-leash/ui/primitives";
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
import { type SubAgentJob, useSubAgentsQuery } from "@/data/subAgents";
import { useOwnerUsage } from "@/data/usage";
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
  job: SubAgentJob,
  now: number,
): { variant: "accent" | "success" | "warning" | "error"; label: string } {
  const resetAt = job.status === "running" ? null : job.rateLimitResetAt;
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
  return STATUS_DOT[job.status];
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
  const activeThreadId = useAppStore((s) => s.activeThreadId);
  const { jobs, isLoading, error, refetch } = useSubAgentsQuery(activeThreadId);
  const openThreadTab = useAppStore((s) => s.openThreadTab);
  const deleteSubAgentJob = useAppStore((s) => s.deleteSubAgentJob);
  // Each sub-agent's own spend, from its own ledger rows.
  const usage = useOwnerUsage(activeThreadId);

  // Ticks once a second so a running job's "running for" duration keeps
  // advancing, and a rate limit's "resets" turns to "reset" — only while
  // something runs or is rate limited, since otherwise every finished row
  // is fixed and nothing needs to re-render.
  const hasRunning = jobs.some(
    (t) => t.status === "running" || t.rateLimitResetAt != null,
  );
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!hasRunning) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [hasRunning]);

  if (isLoading) return <SkeletonRows />;
  if (error && jobs.length === 0) {
    return (
      <PanelErrorState
        title="Couldn't load sub-agents"
        error={error}
        onRetry={() => void refetch()}
      />
    );
  }

  if (jobs.length === 0) {
    return (
      <PanelEmptyState
        icon={Bot}
        title="No sub-agents yet"
        description="When the agent hands work to a sub-agent with spawn_sub_agent, it shows up here."
      />
    );
  }

  const sorted = [...jobs].sort((a, b) => b.startedAt - a.startedAt);

  return (
    <List density="compact" hasDividers edge="padded">
      {sorted.map((job) => {
        const running = job.status === "running";
        const duration = formatDuration(
          ((running ? now : (job.endedAt ?? now)) - job.startedAt) / 1000,
        );
        const open = () => openThreadTab(job.subThreadId, job.description);
        // Each reported unit on its own, as in the turn footers; no total.
        const spend = spendFigures(
          usage?.subAgents[job.subThreadId] ?? null,
        ).join(" · ");
        const status = subAgentStatus(job, now);
        return (
          <ListItem
            key={job.subThreadId}
            onClick={open}
            startContent={<SubAgentDot status={status} isRunning={running} />}
            // Its title with how long it ran (at the right end) on the first
            // line; its status, spend and model on the second, so neither
            // crowds the other when the title or the figures run long.
            label={
              <HStack gap={2} vAlign="center">
                <Text maxLines={1} xstyle={styles.title}>
                  {job.description}
                </Text>
                <MetaText color="secondary">{duration}</MetaText>
              </HStack>
            }
            description={[
              status.label,
              spend,
              `${job.model}${job.effort ? ` (${job.effort})` : ""}`,
              `started ${formatTime(job.startedAt)}`,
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
                    onClick={() => void api.cancelPrompt(job.subThreadId)}
                  />
                ) : (
                  <MoreMenu
                    size="sm"
                    label="Sub-agent options"
                    items={[
                      {
                        label: "Open its thread",
                        icon: <Icon icon={ExternalLink} size="sm" />,
                        onClick: open,
                      },
                      { type: "divider" },
                      {
                        label: "Delete",
                        icon: <Icon icon={Trash2} size="sm" />,
                        variant: "destructive",
                        onClick: () =>
                          activeThreadId &&
                          deleteSubAgentJob(activeThreadId, job.subThreadId),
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
