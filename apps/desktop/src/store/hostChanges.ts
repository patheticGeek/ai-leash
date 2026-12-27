import { getProjects, listenToProjects } from "../data/projects";
import { findThread, getThread, listenToThreads } from "../data/threads";
import { useAppStore } from "./index";

/** Keeps what this window shows to what the host has: what's open here can be
 * moved or deleted by an agent, or by another client. Returns how to stop. */
export function followHostChanges(): () => void {
  const store = useAppStore.getState;

  const stopThreads = listenToThreads({
    onChanged: (thread, before) => {
      if (!before || store().activeThreadId !== thread.id) return;
      const hasMoved =
        thread.projectId !== before.projectId ||
        thread.worktreePath !== before.worktreePath;
      if (hasMoved) store().followCheckout(thread, before).catch(console.error);
    },
    onRemoved: (id) => store().forgetThread(id),
    // What happened while nobody told us.
    onToldAnew: () => {
      const id = store().activeThreadId;
      if (!id || getThread(id)) return;
      findThread(id)
        .then(({ thread }) => {
          if (!thread) store().forgetThread(id);
        })
        .catch(console.error);
    },
  });

  const stopProjects = listenToProjects(() => {
    const { projectId, leaveProject } = store();
    if (projectId === null) return;
    if (!getProjects().some((p) => p.id === projectId)) leaveProject();
  });

  return () => {
    stopThreads();
    stopProjects();
  };
}
