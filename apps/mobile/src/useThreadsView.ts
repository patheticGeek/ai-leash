import type { ThreadsView } from "@ai-leash/ui/mobile";
import {
  changeDevicePreferences,
  readDevicePreferences,
  type StoredThreadsView,
  useDevicePreferences,
} from "./devicePreferences";

const DEFAULT: StoredThreadsView = {
  layout: "project",
  taskThreads: "all",
  collapsedProjects: [],
  isDoneOpen: false,
};

const change = (changes: Partial<StoredThreadsView>) => {
  const { threadsView } = readDevicePreferences();
  changeDevicePreferences({ threadsView: { ...threadsView, ...changes } });
};

/** How the threads are listed, for every computer: this phone's own choice,
 * apart from the desktop's. */
export function useThreadsView() {
  const { threadsView } = useDevicePreferences();
  const { collapsedProjects, isDoneOpen, ...view } = {
    ...DEFAULT,
    ...threadsView,
  };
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
