import { drafts } from "../data/drafts";
import { getProjects, listenToProjects } from "../data/projects";
import {
  findThread,
  getThread,
  listenToThreads,
  takeNewWorktree,
} from "../data/threads";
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
      if (!hasMoved) return;
      // The new worktree it was started with is no move: nothing's open from
      // where it was.
      const isItsOwn =
        before.worktreePath === undefined && takeNewWorktree(thread.id);
      if (isItsOwn && store().openFiles.length === 0) return;
      store().followCheckout(thread, before).catch(console.error);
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

  let projects = getProjects();
  const stopProjects = listenToProjects(() => {
    const before = projects;
    projects = getProjects();
    const gone = before.filter(({ id }) => !projects.some((p) => p.id === id));
    for (const { id } of gone) drafts.forget({ projectId: id });
    const { projectId, leaveProject } = store();
    if (projectId === null) return;
    if (!projects.some((p) => p.id === projectId)) leaveProject();
  });

  return () => {
    stopThreads();
    stopProjects();
  };
}
