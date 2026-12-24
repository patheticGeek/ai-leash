// What hovering a thread's row shows: its whole title, where it runs, what
// it's waiting for, what it cost, and its task's status, size and priority
// when it's a task's thread. One card instead of a tooltip per part of the
// row. It's mounted only while open, so its container reads its data then.

import { STATUS_LABELS } from "@ai-leash/core/board";
import { formatDateTime, threadLabel } from "@ai-leash/core/text";
import type { OwnerUsage, Task, ThreadSummary } from "@ai-leash/core/types";
import type { ThreadActivity } from "@ai-leash/core/workspace";
import { Divider } from "@astryxdesign/core/Divider";
import {
  MetadataList,
  MetadataListItem,
} from "@astryxdesign/core/MetadataList";
import { HStack, VStack } from "@astryxdesign/core/Stack";
import { StatusDot } from "@astryxdesign/core/StatusDot";
import { Text } from "@astryxdesign/core/Text";
import { PriorityBadge, STATUS_DOT } from "../board";
import { HoverCardActivity, HoverCardCost } from "./hoverCardParts";
import { hoverCardStyles } from "./hoverCardStyles";

export interface ThreadHoverCardProps {
  thread: ThreadSummary;
  projectName: string;
  branchName?: string | null;
  activity?: ThreadActivity;
  // Its own spend, its sub-agents' and its side threads'.
  usage?: OwnerUsage | null;
  // The board task it was started for.
  task?: Pick<Task, "status" | "size" | "priority"> | null;
}

function workspaceName(thread: ThreadSummary): string {
  if (thread.worktreePath) {
    return (
      thread.worktreePath.split(/[\\/]/).filter(Boolean).pop() ??
      thread.worktreePath
    );
  }
  return thread.projectRoot ? "Project checkout" : "Home folder";
}

export function ThreadHoverCard({
  thread,
  projectName,
  branchName,
  activity,
  usage = null,
  task,
}: ThreadHoverCardProps) {
  return (
    <VStack gap={3}>
      <Text weight="medium" xstyle={hoverCardStyles.text}>
        {threadLabel(thread)}
      </Text>
      <HoverCardActivity activity={activity} />
      <MetadataList>
        <MetadataListItem label="Project">
          <Text xstyle={hoverCardStyles.text}>{projectName}</Text>
        </MetadataListItem>
        <MetadataListItem label={thread.projectRoot ? "Worktree" : "Folder"}>
          <Text xstyle={hoverCardStyles.text}>{workspaceName(thread)}</Text>
        </MetadataListItem>
        {branchName && (
          <MetadataListItem label="Branch">
            <Text xstyle={hoverCardStyles.text}>{branchName}</Text>
          </MetadataListItem>
        )}
        {thread.lastReplyAt != null && (
          <MetadataListItem label="Last reply">
            <Text>{formatDateTime(thread.lastReplyAt * 1000)}</Text>
          </MetadataListItem>
        )}
      </MetadataList>
      <HoverCardCost usage={usage} threadLabel="Thread" />
      {task && (
        <>
          <Divider />
          {/* Status, size and priority as separate items with room
              between them, rather than one run-on line. */}
          <HStack gap={4} vAlign="center" wrap="wrap">
            <HStack gap={1.5} vAlign="center">
              <StatusDot
                variant={STATUS_DOT[task.status]}
                label={STATUS_LABELS[task.status]}
              />
              <Text type="supporting" color="secondary">
                {STATUS_LABELS[task.status]}
              </Text>
            </HStack>
            {task.size && (
              <Text type="supporting" color="secondary">
                Size {task.size.toUpperCase()}
              </Text>
            )}
            <PriorityBadge priority={task.priority} />
          </HStack>
        </>
      )}
    </VStack>
  );
}
