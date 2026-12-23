// What hovering a project's row shows, like a thread row's card: the
// project's name, what its project thread is doing or waiting for, its folder
// and branch, how many open threads it has, its board's tasks by column (Done
// left out), when the project thread last replied and what that thread spent.
// It's mounted only while open, so its container reads its data then.

import { formatDateTime } from "@ai-leash/core/text";
import type {
  BoardSummary,
  OwnerUsage,
  ThreadSummary,
} from "@ai-leash/core/types";
import type { ThreadActivity } from "@ai-leash/core/workspace";
import {
  MetadataList,
  MetadataListItem,
} from "@astryxdesign/core/MetadataList";
import { VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { HoverCardActivity, HoverCardCost } from "./hoverCardParts";
import { hoverCardStyles } from "./hoverCardStyles";

export interface ProjectHoverCardProps {
  name: string;
  path: string;
  branchName?: string | null;
  // How many of its threads are open, the project thread not counted.
  openThreadCount: number;
  // Its board's tasks by column.
  tasks?: Pick<
    BoardSummary,
    "backlog" | "todo" | "inProgress" | "review"
  > | null;
  // The project thread, once it exists, what it's doing and what it spent.
  thread?: Pick<ThreadSummary, "lastReplyAt"> | null;
  activity?: ThreadActivity;
  usage?: OwnerUsage | null;
}

// "2 in progress · 1 todo", empty columns left out.
function taskLine(tasks: ProjectHoverCardProps["tasks"]): string {
  if (!tasks) return "";
  const columns = [
    [tasks.inProgress, "in progress"],
    [tasks.review, "in review"],
    [tasks.todo, "todo"],
    [tasks.backlog, "in backlog"],
  ] as const;
  return columns
    .filter(([n]) => n > 0)
    .map(([n, label]) => `${n} ${label}`)
    .join(" · ");
}

export function ProjectHoverCard({
  name,
  path,
  branchName,
  openThreadCount,
  tasks,
  thread,
  activity,
  usage = null,
}: ProjectHoverCardProps) {
  const taskCounts = taskLine(tasks);
  return (
    <VStack gap={3}>
      <Text weight="medium" xstyle={hoverCardStyles.text}>
        {name}
      </Text>
      {thread && <HoverCardActivity activity={activity} />}
      <MetadataList>
        <MetadataListItem label="Folder">
          <Text xstyle={hoverCardStyles.text}>{path}</Text>
        </MetadataListItem>
        {branchName && (
          <MetadataListItem label="Branch">
            <Text xstyle={hoverCardStyles.text}>{branchName}</Text>
          </MetadataListItem>
        )}
        <MetadataListItem label="Threads">
          <Text hasTabularNumbers>
            {openThreadCount === 0 ? "None open" : `${openThreadCount} open`}
          </Text>
        </MetadataListItem>
        {taskCounts && (
          <MetadataListItem label="Tasks">
            <Text hasTabularNumbers xstyle={hoverCardStyles.text}>
              {taskCounts}
            </Text>
          </MetadataListItem>
        )}
        {thread?.lastReplyAt != null && (
          <MetadataListItem label="Last reply">
            <Text>{formatDateTime(thread.lastReplyAt * 1000)}</Text>
          </MetadataListItem>
        )}
      </MetadataList>
      {thread && <HoverCardCost usage={usage} threadLabel="Project thread" />}
    </VStack>
  );
}
