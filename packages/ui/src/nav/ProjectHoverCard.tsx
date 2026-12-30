// What hovering a project's row shows, like a thread row's card: the
// project's name, what its project thread is doing or waiting for, its folder
// and branch, how many open threads it has, its board's tasks by column (Done
// left out), when the project thread last replied and what that thread spent.
// It's mounted only while open, so its container reads its data then.

import { formatDateTime } from "@ai-leash/core/text";
import type { BoardSummary, OwnerUsage, Thread } from "@ai-leash/core/types";
import type { ThreadActivity } from "@ai-leash/core/workspace";
import { VStack } from "@astryxdesign/core/Stack";
import {
  HoverCardCost,
  HoverCardFact,
  HoverCardFacts,
  HoverCardHeader,
} from "./hoverCardParts";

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
  thread?: Pick<Thread, "lastReplyAt"> | null;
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
      <HoverCardHeader title={name} activity={thread ? activity : undefined} />
      <HoverCardFacts>
        <HoverCardFact label="Folder">{path}</HoverCardFact>
        {branchName && (
          <HoverCardFact label="Branch">{branchName}</HoverCardFact>
        )}
        <HoverCardFact label="Threads">
          {openThreadCount === 0 ? "None open" : `${openThreadCount} open`}
        </HoverCardFact>
        {taskCounts && (
          <HoverCardFact label="Tasks">{taskCounts}</HoverCardFact>
        )}
        {thread?.lastReplyAt !== undefined && (
          <HoverCardFact label="Last reply">
            {formatDateTime(thread.lastReplyAt * 1000)}
          </HoverCardFact>
        )}
      </HoverCardFacts>
      {thread && <HoverCardCost usage={usage} threadLabel="Project thread" />}
    </VStack>
  );
}
