import {
  formatClockTime,
  formatDuration,
  formatTime,
} from "@ai-leash/core/text";
import type { SubAgentJob } from "@ai-leash/core/workspace";
import { Layout, LayoutContent } from "@astryxdesign/core/Layout";
import { HStack, VStack } from "@astryxdesign/core/Stack";
import { StatusDot } from "@astryxdesign/core/StatusDot";
import { Text } from "@astryxdesign/core/Text";
import { Tooltip } from "@astryxdesign/core/Tooltip";
import * as stylex from "@stylexjs/stylex";
import { Bot, ExternalLink, Square, Trash2 } from "lucide-react";
import type { ReactNode } from "react";
import MetaText from "../primitives/MetaText";
import { WorktreeLine } from "../primitives/WorktreeLine";
import { type PanelRow, PanelRows } from "./PanelRows";
import {
  PanelEmptyState,
  PanelErrorState,
  PanelSkeletonRows,
} from "./PanelStates";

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

export interface SubAgentsPanelProps {
  subAgents: readonly SubAgentJob[];
  // Each sub-agent's own spend, already worded ("$0.12 · 3 requests"), by its
  // `subThreadId`.
  spend?: Readonly<Record<string, string>>;
  // Where a sub-agent is from ("Side thread “Why this?”"), by its
  // `ownerThreadId`; left out for the thread's own.
  origin?: Readonly<Record<string, string>>;
  // Epoch ms; tick it while something runs, so the times advance.
  now: number;
  isLoading?: boolean;
  error?: unknown;
  onRetry: () => void;
  onOpen: (subAgent: SubAgentJob) => void;
  onStop: (subAgent: SubAgentJob) => void;
  onDelete: (subAgent: SubAgentJob) => void;
}

// The side panel's Sub-agents tab: every sub-agent the thread and its side
// threads started, newest first, each opening its own thread.
export function SubAgentsPanel({
  subAgents,
  spend,
  origin,
  now,
  isLoading = false,
  error,
  onRetry,
  onOpen,
  onStop,
  onDelete,
}: SubAgentsPanelProps) {
  const toRow = (job: SubAgentJob): PanelRow => {
    const isRunning = job.status === "running";
    const status = subAgentStatus(job, now);
    const duration = formatDuration(
      ((isRunning ? now : (job.endedAt ?? now)) - job.startedAt) / 1000,
    );
    const open = {
      id: "open",
      label: "Open its thread",
      icon: ExternalLink,
      onSelect: () => onOpen(job),
    };
    return {
      id: job.subThreadId,
      label: job.description,
      startContent: (
        <StatusDot
          variant={status.variant}
          label={status.label}
          tooltip={status.label}
          isPulsing={isRunning}
        />
      ),
      // Its title with how long it ran (at the right end) on the first line.
      // On the second how it is and what it runs on, then its figures: what's
      // cut off when it runs long is the least of it. Where it works gets a
      // third, only when that's somewhere else.
      title: (
        <HStack gap={2} vAlign="center">
          <Text maxLines={1} xstyle={styles.title}>
            {job.description}
          </Text>
          <Tooltip
            content={`Started ${formatTime(job.startedAt)}`}
            hasHoverIndication={false}
          >
            <MetaText color="secondary">{duration}</MetaText>
          </Tooltip>
        </HStack>
      ),
      description: (
        <VStack gap={0.5}>
          <Text type="supporting" color="secondary" maxLines={1}>
            {[
              status.label,
              `${job.model}${job.effort ? ` (${job.effort})` : ""}`,
              spend?.[job.subThreadId],
              origin?.[job.ownerThreadId],
            ]
              .filter(Boolean)
              .join(" · ")}
          </Text>
          {job.worktree && <WorktreeLine worktree={job.worktree} />}
        </VStack>
      ),
      actions: isRunning
        ? [
            {
              id: "stop",
              label: "Stop sub-agent",
              icon: Square,
              isInline: true,
              onSelect: () => onStop(job),
            },
            open,
          ]
        : [
            open,
            {
              id: "delete",
              label: "Delete",
              icon: Trash2,
              isDestructive: true,
              isSeparated: true,
              onSelect: () => onDelete(job),
            },
          ],
    };
  };

  let content: ReactNode;
  if (isLoading) {
    content = <PanelSkeletonRows />;
  } else if (error && subAgents.length === 0) {
    content = (
      <PanelErrorState
        title="Couldn't load sub-agents"
        error={error}
        onRetry={onRetry}
      />
    );
  } else if (subAgents.length === 0) {
    content = (
      <PanelEmptyState
        icon={Bot}
        title="No sub-agents yet"
        description="When the agent hands work to a sub-agent with spawn_sub_agent, it shows up here."
      />
    );
  } else {
    const sorted = [...subAgents].sort((a, b) => b.startedAt - a.startedAt);
    content = (
      <PanelRows
        label="Sub-agents"
        menuLabel="Sub-agent options"
        rows={sorted.map(toRow)}
        onActivate={(id) => {
          const job = subAgents.find((t) => t.subThreadId === id);
          if (job) onOpen(job);
        }}
      />
    );
  }

  // The list owns its inset; the frame scrolls when the rows overflow.
  return (
    <Layout
      height="fill"
      content={
        <LayoutContent padding={0} isScrollable>
          {content}
        </LayoutContent>
      }
    />
  );
}
