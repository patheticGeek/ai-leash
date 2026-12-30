// What hovering a thread's row shows: its title, where it runs, what
// it's waiting for, what it cost, whether it left something to clean up, and the
// tasks it works on. One card instead of a tooltip per part of the row. It's
// mounted only while open, so its container reads its data then.

import { formatDateTime, taskLabel, threadTitle } from "@ai-leash/core/text";
import type { OwnerUsage, Thread } from "@ai-leash/core/types";
import type { ThreadActivity } from "@ai-leash/core/workspace";
import { Link } from "@astryxdesign/core/Link";
import { HStack, StackItem, VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import MetaText from "../primitives/MetaText";
import {
  HoverCardCost,
  HoverCardFact,
  HoverCardFacts,
  HoverCardHeader,
  HoverCardSection,
} from "./hoverCardParts";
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
      <HoverCardHeader
        title={threadTitle(thread)}
        activity={activity}
        needsCleanup={thread.needsCleanup}
      />
      <HoverCardFacts>
        <HoverCardFact label="Project">{projectName}</HoverCardFact>
        <HoverCardFact label={thread.projectId ? "Worktree" : "Folder"}>
          {workspaceName(thread)}
        </HoverCardFact>
        {branchName && (
          <HoverCardFact label="Branch">{branchName}</HoverCardFact>
        )}
        {thread.lastReplyAt !== undefined && (
          <HoverCardFact label="Last reply">
            {formatDateTime(thread.lastReplyAt * 1000)}
          </HoverCardFact>
        )}
      </HoverCardFacts>
      <HoverCardCost usage={usage} threadLabel="Thread" />
      {thread.linkedTasks && thread.linkedTasks.length > 0 && (
        <HoverCardSection title="Tasks">
          <VStack as="ul" gap={1}>
            {thread.linkedTasks.map((task) => (
              // One line: the ID stays whole, the title gives way. Not with
              // Link's own maxLines, which adds a tooltip over the card.
              <HStack as="li" key={task.id} gap={2} vAlign="center">
                <MetaText color="secondary">{taskLabel(task)}</MetaText>
                <StackItem size="fill" xstyle={hoverCardStyles.taskTitle}>
                  <Link
                    type="supporting"
                    color="primary"
                    xstyle={hoverCardStyles.taskLink}
                    onClick={() => onOpenTask?.(task.id)}
                  >
                    <Text
                      type="supporting"
                      color="inherit"
                      maxLines={1}
                      hasTruncateTooltip={false}
                    >
                      {task.title}
                    </Text>
                  </Link>
                </StackItem>
              </HStack>
            ))}
          </VStack>
        </HoverCardSection>
      )}
    </VStack>
  );
}
