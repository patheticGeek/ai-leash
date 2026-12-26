// The nav panel: the sample project's threads, with what each is doing.

import type { DemoCard } from "@ai-leash/core/demo";
import type { Thread } from "@ai-leash/core/types";
import type { NavLayout, NavTaskThreads } from "@ai-leash/core/workspace";
import {
  BoardRow,
  type BoardRowProps,
  NavPanel,
  ProjectHoverCard,
  ProjectRow,
  type ProjectRowProps,
  type ThreadActivity,
  ThreadHoverCard,
  ThreadRow,
  type ThreadRowProps,
} from "@ai-leash/ui/nav";
import { createContext, use, useState } from "react";
import {
  checkoutOf,
  DONE_THREADS,
  LOOSE_THREADS,
  PROJECT,
  PROJECT_THREAD,
  ROOT,
  STARTED_THREADS,
  THREADS,
} from "./project";
import { activityOf, mentionsThread } from "./sceneData";
import { SHORTCUTS, shortcutText } from "./shortcuts";
import { Usage } from "./Usage";
import type { Demo } from "./useDemo";

// The rows read what their thread is doing here, so the panel's own props
// stay the same while a scene plays.
interface Live {
  activities: Readonly<Record<string, ThreadActivity | undefined>>;
  board: readonly DemoCard[];
  openThreadCount: number;
  // When the project thread last replied, in seconds.
  projectRepliedAt: number | undefined;
}
const LiveContext = createContext<Live>({
  activities: {},
  board: [],
  openThreadCount: 0,
  projectRepliedAt: undefined,
});

function LiveThreadRow(props: ThreadRowProps) {
  const { thread, projectName } = props;
  const activity = use(LiveContext).activities[thread.id];
  const branchName = thread.projectId ? checkoutOf(thread.id).branch : null;
  return (
    <ThreadRow
      {...props}
      activity={activity}
      branchName={branchName}
      hoverCard={
        <ThreadHoverCard
          thread={thread}
          projectName={projectName}
          branchName={branchName}
          activity={activity}
        />
      }
    />
  );
}

function LiveProjectHoverCard() {
  const { activities, board, openThreadCount, projectRepliedAt } =
    use(LiveContext);
  const count = (status: DemoCard["status"]) =>
    board.filter((card) => card.status === status).length;
  return (
    <ProjectHoverCard
      name={PROJECT}
      path={ROOT}
      branchName={checkoutOf(PROJECT_THREAD).branch}
      openThreadCount={openThreadCount}
      // Only a scene about the board has one.
      tasks={
        board.length > 0
          ? {
              backlog: count("backlog"),
              todo: count("todo"),
              inProgress: count("in_progress"),
              review: count("review"),
            }
          : null
      }
      thread={{ lastReplyAt: projectRepliedAt }}
      activity={activities[PROJECT_THREAD]}
    />
  );
}

function LiveProjectRow(props: ProjectRowProps) {
  const activity = use(LiveContext).activities[PROJECT_THREAD];
  return (
    <ProjectRow
      {...props}
      activity={activity}
      hoverCard={<LiveProjectHoverCard />}
    />
  );
}

function LiveBoardRow(props: BoardRowProps) {
  const activity = use(LiveContext).activities[PROJECT_THREAD];
  return (
    <BoardRow
      {...props}
      activity={activity}
      hoverCard={props.isWholeProject ? <LiveProjectHoverCard /> : undefined}
    />
  );
}

export function NavPane({ demo }: { demo: Demo }) {
  const { scene, thread, change, say, openThread } = demo;
  const [layout, setLayout] = useState<NavLayout>("project");
  const [taskThreads, setTaskThreads] = useState<NavTaskThreads>("all");
  const [isProjectFolded, setProjectFolded] = useState(false);
  const [isDoneOpen, setDoneOpen] = useState(false);

  // A thread with nothing sent yet isn't listed.
  const isListed = ({ id }: Thread) =>
    id !== scene.thread.id || thread.state.entries.length > 0;
  const isStarted = ({ id }: Thread) =>
    (demo.shown.threads[id]?.state.entries.length ?? 0) > 0;
  // A reply in the scene is its thread's latest.
  const threads = [
    ...STARTED_THREADS.filter(isStarted),
    ...THREADS.filter(isListed),
  ].map((t) => {
    const turn = demo.shown.threads[t.id]?.state.info.lastTurn;
    return turn ? { ...t, lastReplyAt: turn.endedAt } : t;
  });
  const live: Live = {
    activities: Object.fromEntries(
      Object.keys(demo.shown.threads).map((id) => [id, activityOf(demo, id)]),
    ),
    board: demo.shown.board,
    openThreadCount: threads.length,
    projectRepliedAt:
      demo.shown.threads[PROJECT_THREAD]?.state.info.lastTurn?.endedAt,
  };
  return (
    <LiveContext value={live}>
      <NavPanel
        activeThreadId={thread.meta.id}
        layout={layout}
        onLayoutChange={setLayout}
        taskThreads={taskThreads}
        onTaskThreadsChange={setTaskThreads}
        projects={[
          {
            id: PROJECT,
            path: ROOT,
            name: PROJECT,
            threadId: PROJECT_THREAD,
            threads,
          },
        ]}
        collapsedProjects={isProjectFolded ? [ROOT] : []}
        onProjectCollapsedChange={(_, isFolded) => setProjectFolded(isFolded)}
        onOpenBoard={() => openThread(PROJECT_THREAD)}
        onRemoveProject={() => say("The app takes it off the list.")}
        threads={
          layout === "flat" ? [...threads, ...LOOSE_THREADS] : LOOSE_THREADS
        }
        doneThreads={DONE_THREADS}
        doneCount={DONE_THREADS.length}
        isDoneOpen={isDoneOpen}
        onDoneOpenChange={setDoneOpen}
        onOpenThread={openThread}
        onDeleteThread={() => say("The app deletes the thread.")}
        onThreadDoneChange={() => say("The app moves it to Done, or back.")}
        onMentionThread={(id) =>
          demo.skipTo(
            mentionsThread(id),
            "The app mentions that thread in your message.",
          )
        }
        onSearch={() => change({ isPaletteOpen: true })}
        onNewThread={() => say("The app starts a new thread.")}
        onAddProject={() => say("The app adds a folder on your computer.")}
        onOpenSettings={() => say("Settings aren't part of this demo.")}
        shortcuts={{
          search: SHORTCUTS.palette,
          collapse: shortcutText("navPanel"),
        }}
        usage={<Usage scene={scene} shown={demo.shown} />}
        ThreadRowComponent={LiveThreadRow}
        ProjectRowComponent={LiveProjectRow}
        BoardRowComponent={LiveBoardRow}
      />
    </LiveContext>
  );
}
