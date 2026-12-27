import type { ThreadsView } from "@ai-leash/ui/mobile";
import { useState } from "react";

// How the threads are listed, for every computer: this phone's own choice,
// apart from the desktop's.
interface Stored extends ThreadsView {
  /** By id, which no two computers share. */
  collapsedProjects: string[];
  isDoneOpen: boolean;
}

const KEY = "threads-view";

const DEFAULT: Stored = {
  layout: "project",
  taskThreads: "all",
  collapsedProjects: [],
  isDoneOpen: false,
};

function load(): Stored {
  try {
    return { ...DEFAULT, ...JSON.parse(localStorage.getItem(KEY) ?? "{}") };
  } catch {
    return DEFAULT;
  }
}

export function useThreadsView() {
  const [stored, setStored] = useState(load);
  const change = (changes: Partial<Stored>) => {
    const next = { ...stored, ...changes };
    localStorage.setItem(KEY, JSON.stringify(next));
    setStored(next);
  };
  const { collapsedProjects, isDoneOpen, ...view } = stored;
  return {
    view,
    onViewChange: (next: ThreadsView) => change(next),
    collapsedProjects,
    onProjectCollapsedChange: (id: string, isCollapsed: boolean) => {
      const others = collapsedProjects.filter((p) => p !== id);
      change({ collapsedProjects: isCollapsed ? [...others, id] : others });
    },
    isDoneOpen,
    onDoneOpenChange: (isOpen: boolean) => change({ isDoneOpen: isOpen }),
  };
}
