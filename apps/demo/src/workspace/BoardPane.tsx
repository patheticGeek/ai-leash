// The project's board, with the visitor's own moves on top of the scene's.

import { placeTask } from "@ai-leash/core/board";
import type { Board } from "@ai-leash/core/types";
import { BoardView, type BoardViewPrefs } from "@ai-leash/ui/board";
import { useState } from "react";
import { boardOf, turnStartedAt } from "./sceneData";
import type { BoardMove, Demo } from "./useDemo";

const PREFS: BoardViewPrefs = {
  epicFilter: "all",
  groupByEpic: false,
  showDone: false,
  includeOlderDone: false,
};

function withMoves(board: Board, moves: readonly BoardMove[]): Board {
  let { tasks } = board;
  for (const { taskId, status, beforeId, epicId } of moves) {
    tasks = placeTask(tasks, taskId, status, beforeId).map((t) =>
      t.id === taskId && epicId !== undefined ? { ...t, epicId } : t,
    );
  }
  return { ...board, tasks };
}

export function BoardPane({ demo }: { demo: Demo }) {
  const { shown, visitor, change, say, openThread } = demo;
  const [prefs, setPrefs] = useState(PREFS);
  const [collapsedLanes, setCollapsedLanes] = useState<ReadonlySet<string>>(
    new Set(),
  );
  const working: Record<string, number | null> = {};
  for (const [id, thread] of Object.entries(shown.threads)) {
    if (thread.running) working[id] = turnStartedAt(thread);
  }
  // The columns don't all fit, so the board scrolls to where the cards are
  // about to go, once the script gets going.
  const hasStarted = demo.thread.state.entries.length > 0;
  return (
    <BoardView
      board={withMoves(boardOf(shown), visitor.boardMoves)}
      prefs={prefs}
      onPrefsChange={(patch) => setPrefs((prev) => ({ ...prev, ...patch }))}
      collapsedLanes={collapsedLanes}
      onToggleLane={(lane) =>
        setCollapsedLanes((prev) => {
          const next = new Set(prev);
          if (!next.delete(lane)) next.add(lane);
          return next;
        })
      }
      workingThreads={working}
      visibleStatus={hasStarted && !demo.isHeld ? "review" : undefined}
      onOpenTask={() => say("The app opens the task's details.")}
      onStartTask={() => say("The app starts an agent on it, in a worktree.")}
      onOpenThread={openThread}
      onMentionThread={() =>
        say("The app mentions that thread in your message.")
      }
      onMoveTask={(task, { status, beforeId, epicId }) =>
        change({
          boardMoves: [
            ...visitor.boardMoves,
            { taskId: task.id, status, beforeId, epicId },
          ],
        })
      }
      onNewTask={() => say("The app adds a task here.")}
      onOpenEpics={() => say("The app opens the project's epics.")}
    />
  );
}
