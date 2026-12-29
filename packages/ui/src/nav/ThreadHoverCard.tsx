// What hovering a thread's row shows: its whole title, where it runs, what
// it's waiting for, what it cost, whether it left something to clean up, and the
// tasks it works on. One card instead of a tooltip per part of the row. It's mounted only while open, so its container reads its data then.

import { formatDateTime, taskLabel, threadTitle } from "@ai-leash/core/text";
import type { OwnerUsage, Thread } from "@ai-leash/core/types";
import type { ThreadActivity } from "@ai-leash/core/workspace";
import { Divider } from "@astryxdesign/core/Divider";
import { Link } from "@astryxdesign/core/Link";
import {
  MetadataList,
  MetadataListItem,
} from "@astryxdesign/core/MetadataList";
import { VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { HoverCardActivity, HoverCardCost } from "./hoverCardParts";
import { hoverCardStyles } from "./hoverCardStyles";

export interface ThreadHoverCardProps {
  thread: Thread;
  projectName: string;
  branchName?: string | null;
  activity?: ThreadActivity;
  // Its own spend, its sub-agents' and its side threads'.
  usage?: OwnerUsage | null;
  // Opens one of its tasks on the board.
  onOpenTask?: (taskId: string) => void;
}

function workspaceName(thread: Thread): string {
  if (thread.worktreePath) {
    return (
      thread.worktreePath.split(/[\\/]/).filter(Boolean).pop() ??
      thread.worktreePath
    );
  }
  return thread.projectId ? "Project checkout" : "Home folder";
}

export function ThreadHoverCard({
  thread,
  projectName,
  branchName,
  activity,
  usage = null,
  onOpenTask,
}: ThreadHoverCardProps) {
  return (
    <VStack gap={3}>
      <Text weight="medium" xstyle={hoverCardStyles.text}>
        {threadTitle(thread)}
      </Text>
      <HoverCardActivity activity={activity} />
      <MetadataList>
        <MetadataListItem label="Project">
          <Text xstyle={hoverCardStyles.text}>{projectName}</Text>
        </MetadataListItem>
        <MetadataListItem label={thread.projectId ? "Worktree" : "Folder"}>
          <Text xstyle={hoverCardStyles.text}>{workspaceName(thread)}</Text>
        </MetadataListItem>
        {branchName && (
          <MetadataListItem label="Branch">
            <Text xstyle={hoverCardStyles.text}>{branchName}</Text>
          </MetadataListItem>
        )}
        {thread.lastReplyAt !== undefined && (
          <MetadataListItem label="Last reply">
            <Text>{formatDateTime(thread.lastReplyAt * 1000)}</Text>
          </MetadataListItem>
        )}
      </MetadataList>
      <HoverCardCost usage={usage} threadLabel="Thread" />
      {thread.needsCleanup && (
        <Text type="supporting" color="secondary">
          Left something to clean up
        </Text>
      )}
      {thread.linkedTasks && (
        <>
          <Divider />
          <VStack gap={1} hAlign="start">
            {thread.linkedTasks.map((task) => (
              <Text key={task.id} xstyle={hoverCardStyles.text}>
                <Text type="supporting" color="secondary">
                  {taskLabel(task)}
                </Text>{" "}
                <Link
                  type="inherit"
                  color="primary"
                  onClick={() => onOpenTask?.(task.id)}
                >
                  {task.title}
                </Link>
              </Text>
            ))}
          </VStack>
        </>
      )}
    </VStack>
  );
}
