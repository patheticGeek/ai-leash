// What every part of the workspace is given: the scene as it stands, what
// the visitor has changed on top of it, and what they can do.

import type { BoardColumn } from "@ai-leash/core/board";
import type { DemoStep, DemoThreadState } from "@ai-leash/core/demo";
import type { ReviewComment } from "@ai-leash/core/workspace";
import { useToast } from "@ai-leash/ui/primitives";
import { useCallback, useState, useSyncExternalStore } from "react";
import type { Director, DirectorState } from "../playback/director";
import type { PaneId } from "./narrow";
import { PROJECT_THREAD } from "./project";

export interface BoardMove {
  taskId: string;
  status: BoardColumn;
  beforeId: string | null;
  // Undefined: its epic stays.
  epicId?: string | null;
}

// The visitor's changes to one run of a scene, dropped when the next starts.
// Null leaves a thing to the scene.
export interface VisitorChanges {
  threadId: string | null;
  sideTab: string | null;
  // The pane on screen where only one fits (`narrow.ts`).
  pane: PaneId | null;
  // The sub-agent whose thread has a side panel tab.
  subAgentId: string | null;
  isPaletteOpen: boolean | null;
  // Unsent text, by thread.
  drafts: Readonly<Record<string, string>>;
  // Review comments they left in the Diff tab, by thread.
  comments: Readonly<Record<string, readonly ReviewComment[]>>;
  isRateLimitHidden: boolean;
  // The request they put off on the phone ("Not now"), which still waits.
  putOffId: string | null;
  boardMoves: readonly BoardMove[];
}

const NO_CHANGES: VisitorChanges = {
  threadId: null,
  sideTab: null,
  pane: null,
  subAgentId: null,
  isPaletteOpen: null,
  drafts: {},
  comments: {},
  isRateLimitHidden: false,
  putOffId: null,
  boardMoves: [],
};

export interface Demo extends DirectorState {
  visitor: VisitorChanges;
  change: (changes: Partial<VisitorChanges>) => void;
  // The thread in the centre, or the project's board.
  thread: DemoThreadState;
  isBoard: boolean;
  // Opens a thread: one the scene has, else the scene that's about it.
  openThread: (id: string) => void;
  // Jumps to the step where the script does what the visitor just asked for;
  // `otherwise` says why nothing happens when there's none.
  skipTo: (matches: (step: DemoStep) => boolean, otherwise: string) => void;
  // Says what the real app would do here.
  say: (message: string) => void;
}

export function useDemo(director: Director): Demo {
  const state = useSyncExternalStore(director.subscribe, director.getState);
  const showToast = useToast();
  const [held, setHeld] = useState({ run: state.run, changes: NO_CHANGES });
  const visitor = held.run === state.run ? held.changes : NO_CHANGES;

  // These read the scene when they're called, not from this render, so they
  // stay the same while it plays and so does what's made from them (the
  // palette's list, which searches again whenever it changes).
  const change = useCallback(
    (changes: Partial<VisitorChanges>) => {
      const { run } = director.getState();
      setHeld((prev) => ({
        run,
        changes: {
          ...(prev.run === run ? prev.changes : NO_CHANGES),
          // Picking a side panel tab shows it.
          ...(changes.sideTab && { pane: "side" }),
          ...changes,
        },
      }));
    },
    [director],
  );
  const say = useCallback(
    (message: string) => {
      showToast({ uniqueID: "demo", body: message });
    },
    [showToast],
  );
  const openThread = useCallback(
    (id: string) => {
      if (director.getState().shown.threads[id]) {
        change({ threadId: id, sideTab: null, pane: "centre" });
        return;
      }
      const about = director.scenes.find((s) => s.thread.id === id);
      if (about) director.showScene(about.id);
      else say("This demo has no messages for that thread.");
    },
    [director, change, say],
  );
  const skipTo = useCallback(
    (matches: (step: DemoStep) => boolean, otherwise: string) => {
      if (director.skipTo(matches)) change({ pane: null });
      else say(otherwise);
    },
    [director, change, say],
  );

  const { scene, shown } = state;
  const threadId = visitor.threadId ?? shown.openThread ?? scene.thread.id;
  return {
    ...state,
    visitor,
    change,
    thread: shown.threads[threadId] ?? shown.threads[scene.thread.id],
    isBoard: threadId === PROJECT_THREAD,
    openThread,
    skipTo,
    say,
  };
}
