import { runningSummary } from "@ai-leash/core/workspace";
import {
  BoardRow,
  type BoardRowProps,
  ProjectHoverCard,
  ProjectRow,
  type ProjectRowProps,
  type ThreadActivity,
  ThreadHoverCard,
  type ThreadHoverCardProps,
  ThreadRow,
  type ThreadRowProps,
} from "@ai-leash/ui/nav";
import { memo } from "react";
import { useBoardSummaries } from "../data/board";
import {
  useBranchOf,
  useProject,
  useProjectIcon,
  useProjects,
} from "../data/projects";
import { useThreadAttention } from "../data/threadAttention";
import { threadStreams } from "../data/threadStreams";
import { runningSinceMs, useThreadRow, useThreads } from "../data/threads";
import { useOwnerUsage } from "../data/usage";
import { threadDragSource } from "../lib/threadDrop";
import { useAppStore } from "../store";

// The nav panel's rows with their live data, one subscription each, so a turn
// starting in one thread re-renders that thread's row only.

// What a thread is doing now: its running turn, what runs under it, and
// whether it waits for the user.
function useThreadActivity(threadId: string | undefined): ThreadActivity {
  const row = useThreadRow(threadId);
  const attention = useThreadAttention(threadId);
  return {
    startedAtMs: runningSinceMs(row),
    runningUnder: runningSummary({
      subAgents: row?.runningSubAgents ?? 0,
      commands: row?.runningTerminals ?? 0,
      limited: 0,
    }),
    attention,
  };
}

export const LiveThreadRow = memo(function LiveThreadRow(
  props: ThreadRowProps,
) {
  const { thread, projectName, isSelected } = props;
  const branchName = useBranchOf(thread);
  const activity = useThreadActivity(thread.id);
  return (
    <ThreadRow
      {...props}
      activity={activity}
      branchName={branchName}
      hoverCard={
        <LiveThreadHoverCard
          thread={thread}
          projectName={projectName}
          branchName={branchName}
          activity={activity}
        />
      }
      // Not the open thread's: it's already on screen.
      onPress={isSelected ? undefined : threadStreams.load}
      dragProps={threadDragSource(thread.id)}
    />
  );
});

// Mounted only while the card is open, so the thread's spend is read then.
function LiveThreadHoverCard(
  props: Omit<ThreadHoverCardProps, "usage" | "onOpenTask">,
) {
  const { id, projectId } = props.thread;
  const usage = useOwnerUsage(id);
  const projectRoot = useProjects().find((p) => p.id === projectId)?.rootPath;
  const openTask = useAppStore((s) => s.openTask);
  return (
    <ThreadHoverCard
      {...props}
      usage={usage}
      onOpenTask={(taskId) => {
        if (projectRoot) void openTask(projectRoot, taskId);
      }}
    />
  );
}

// Mounted only while the card is open, so none of it is read before.
function LiveProjectHoverCard({
  name,
  path,
  threadId,
  activity,
}: {
  name: string;
  path: string;
  threadId: string | undefined;
  activity: ThreadActivity;
}) {
  const { id: projectId, branch } = useProject(path) ?? {};
  const openThreadCount = useThreads().filter(
    (t) => t.projectId === projectId && !t.isDone && !t.isBoard,
  ).length;
  return (
    <ProjectHoverCard
      name={name}
      path={path}
      branchName={branch}
      openThreadCount={openThreadCount}
      tasks={useBoardSummaries().find((b) => b.projectId === projectId)}
      thread={useThreadRow(threadId)}
      activity={activity}
      usage={useOwnerUsage(threadId ?? null)}
    />
  );
}

export const LiveProjectRow = memo(function LiveProjectRow(
  props: ProjectRowProps,
) {
  const { name, path, threadId } = props;
  const activity = useThreadActivity(threadId);
  return (
    <ProjectRow
      {...props}
      activity={activity}
      iconSrc={useProjectIcon(path)}
      hoverCard={
        <LiveProjectHoverCard
          name={name}
          path={path}
          threadId={threadId}
          activity={activity}
        />
      }
      dragProps={threadId ? threadDragSource(threadId) : undefined}
    />
  );
});

export const LiveBoardRow = memo(function LiveBoardRow(props: BoardRowProps) {
  const { projectName, projectPath, threadId, isWholeProject } = props;
  const activity = useThreadActivity(threadId);
  const iconSrc = useProjectIcon(projectPath);
  return (
    <BoardRow
      {...props}
      activity={activity}
      iconSrc={iconSrc}
      hoverCard={
        isWholeProject ? (
          <LiveProjectHoverCard
            name={projectName}
            path={projectPath}
            threadId={threadId}
            activity={activity}
          />
        ) : undefined
      }
      dragProps={threadId ? threadDragSource(threadId) : undefined}
    />
  );
});
