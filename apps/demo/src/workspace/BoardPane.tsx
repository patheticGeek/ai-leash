// The project's board, with the visitor's own moves on top of the scene's.

import { type BoardColumn, placeTask } from "@ai-leash/core/board";
import type { DemoStep } from "@ai-leash/core/demo";
import { isTurnRunning } from "@ai-leash/core/transcript";
import type { Board } from "@ai-leash/core/types";
import { BoardView, type BoardViewPrefs } from "@ai-leash/ui/board";
import { useState } from "react";
import { boardOf, startsTask, turnStartedAt } from "./sceneData";
import type { BoardMove, Demo } from "./useDemo";

// Backlog and Done are open, not strips: with them the board is long enough to scroll until
// "In progress" is the first column in view, beside Review.
const PREFS: BoardViewPrefs = {
  epicFilter: "all",
  groupByEpic: false,
  sort: "manual",
  showBacklog: true,
  showDone: true,
  includeOlderDone: false,
};

// The board scrolls to where the script's next card goes this many ms before it
// does.
const SCROLL_LEAD = 1500;

// The column a step takes a card to.
function columnOf(step: DemoStep): BoardColumn | null {
  if (step.kind !== "user") return null;
  if (step.action.type === "start_task") return "in_progress";
  return step.action.type === "move_card" ? step.action.to : null;
}

function withMoves(board: Board, moves: readonly BoardMove[]): Board {
  let { tasks } = board;
  for (const { taskId, status, beforeId, epicId } of moves) {
    tasks = placeTask(tasks, taskId, status, beforeId).map((t) =>
      t.id === taskId && epicId !== undefined
        ? { ...t, epicId: epicId ?? undefined }
        : t,
    );
  }
  return { ...board, tasks };
}

export function BoardPane({ demo }: { demo: Demo }) {
  const { shown, visitor, change, say, skipTo, openThread } = demo;
  const [prefs, setPrefs] = useState(PREFS);
  const [collapsedLanes, setCollapsedLanes] = useState<ReadonlySet<string>>(
    new Set(),
  );
  const working: Record<string, number | null> = {};
  for (const [id, thread] of Object.entries(shown.threads)) {
    if (isTurnRunning(thread.state)) working[id] = turnStartedAt(thread);
  }
  // The columns don't all fit beside the side panel. The board opens at its
  // start, and scrolls whenever a card is about to go somewhere out of view.
  const lastMove = demo.scene.steps.findLast(
    (s) => columnOf(s) !== null && demo.position >= s.at - SCROLL_LEAD,
  );
  const visibleStatus = lastMove && columnOf(lastMove);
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
      visibleStatus={(!demo.isHeld && visibleStatus) || undefined}
      onOpenTask={() => say("The app opens the task's details.")}
      onStartTask={(task) =>
        skipTo(
          startsTask(task.id),
          "The app starts an agent on it, in a worktree.",
        )
      }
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
