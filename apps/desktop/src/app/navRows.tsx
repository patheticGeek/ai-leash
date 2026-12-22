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
import { useBoard, useBoardSummaries } from "../data/board";
import { useProjectIcon } from "../data/projects";
import { useRunningUnder } from "../data/runningUnder";
import {
  needsHistoryPrefetch,
  PRESS_REUSE_MS,
  prefetchThreadHistory,
} from "../data/threadHistory";
import { useThreadSummary, useThreads } from "../data/threads";
import { useOwnerUsage } from "../data/usage";
import { useGenerating } from "../lib/generatingQuery";
import { threadDragSource } from "../lib/threadDrop";
import { useCurrentGitBranch } from "../lib/useCurrentGitBranch";
import {
  elicitationForThread,
  permissionForThread,
  useAppStore,
} from "../store";

// The nav panel's rows with their live data, one subscription each, so a turn
// starting in one thread re-renders that thread's row only.

// What a thread is doing now: its running turn, what runs under it, and
// whether it waits for the user.
function useThreadActivity(threadId: string | undefined): ThreadActivity {
  const id = threadId ?? "";
  const { active, startedAtMs } = useGenerating(id);
  const runningUnder = useRunningUnder(threadId);
  const awaitingApproval = useAppStore(
    (s) => !!permissionForThread(s.pendingPermissions, id),
  );
  const awaitingAnswer = useAppStore(
    (s) => !!elicitationForThread(s.pendingElicitations, id),
  );
  return {
    startedAtMs: active ? startedAtMs : null,
    runningUnder,
    attention: awaitingApproval
      ? "approval"
      : awaitingAnswer
        ? "question"
        : null,
  };
}

// Start reading the transcript on press, ahead of the click (see
// `PRESS_REUSE_MS`).
function prefetchOnPress(id: string) {
  if (needsHistoryPrefetch(id)) {
    prefetchThreadHistory(id, PRESS_REUSE_MS).catch(() => {});
  }
}

export const LiveThreadRow = memo(function LiveThreadRow(
  props: ThreadRowProps,
) {
  const { thread, projectName, isSelected } = props;
  // Live: the same watcher-backed hook `CheckoutBar` uses, so a branch switch
  // made from there (or from outside the app entirely) shows up here too.
  const branchName = useCurrentGitBranch(
    thread.worktreePath ?? thread.projectRoot,
  );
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
      onPress={isSelected ? undefined : prefetchOnPress}
      dragProps={threadDragSource(thread.id)}
    />
  );
});

// Mounted only while the card is open, so the thread's spend and its task are
// read then.
function LiveThreadHoverCard(
  props: Omit<ThreadHoverCardProps, "usage" | "task">,
) {
  const { projectRoot, taskId } = props.thread;
  const usage = useOwnerUsage(props.thread.id);
  // Cached with the board view's query.
  const board = useBoard(
    projectRoot ?? "",
    false,
    projectRoot !== null && taskId !== null,
  );
  const task = taskId ? board?.tasks.find((t) => t.id === taskId) : undefined;
  return <ThreadHoverCard {...props} usage={usage} task={task} />;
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
  const openThreadCount = useThreads().filter(
    (t) => t.projectRoot === path && !t.done && t.role !== "project",
  ).length;
  return (
    <ProjectHoverCard
      name={name}
      path={path}
      branchName={useCurrentGitBranch(path)}
      openThreadCount={openThreadCount}
      tasks={useBoardSummaries().find((b) => b.projectRoot === path)}
      thread={useThreadSummary(threadId)}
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
