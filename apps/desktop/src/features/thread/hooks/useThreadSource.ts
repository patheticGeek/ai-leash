import { createContext, useContext } from "react";
import { useSubAgent } from "../../../data/subAgents";
import {
  useThreadRow,
  useThreadSummary,
  useThreadsLoaded,
} from "../../../data/threads";
import { projectName, threadSourceLabel } from "../../../lib/threadSource";
import { tabTitle, useAppStore } from "../../../store";

// The project of the thread whose transcript is on screen (`ThreadView`'s
// `projectRoot`; `null` for a projectless thread), so a thread it names from
// another project can say which. Without a provider (a sub-agent's
// transcript tab), the open thread's project.
export const TranscriptProjectContext = createContext<
  string | null | undefined
>(undefined);

export function useTranscriptProjectRoot(): string | null {
  const provided = useContext(TranscriptProjectContext);
  const active = useAppStore((s) => s.projectRoot);
  return provided === undefined ? active : provided;
}

export interface ThreadSource {
  /** The thread's name: "Task 42 · Fix login", "Project thread", its title, a
   * side thread's tab title, a sub-agent's description (its tab's title);
   * "deleted thread" once it's gone, "another thread" for no id. */
  label: string;
  /** For a sub-agent, the thread that spawned it, named the same way. */
  subAgentOf?: string;
  /** Its project's name (or "No project"), only when it isn't the
   * transcript's own project. */
  project?: string;
  /** `loading` until the thread list has come in once. */
  status: "found" | "deleted" | "loading";
}

// How a thread another one points at is named (the sender of a message, a
// mentioned thread's chip): any listed thread, a side thread open in a tab (its
// row is hidden, so it isn't listed), or a sub-agent (hidden too), looked
// up by its id once the list has loaded without it (`useSubAgent`), with
// its parent's name and project. See `threadSourceLabel`.
export function useThreadSource(id: string | null | undefined): ThreadSource {
  const thread = useThreadSummary(id);
  const isLoaded = useThreadsLoaded();
  const sideTab = useAppStore((s) =>
    id
      ? [...s.threadTabs, ...s.panelTabs].find(
          (t) => t.kind === "sidethread" && t.sideThreadId === id,
        )
      : undefined,
  );
  // A side thread's own title, which names its tab (`useTabTitle`).
  const sideRow = useThreadRow(sideTab?.sideThreadId);
  const subAgent = useSubAgent(id, isLoaded && !thread && !sideTab);
  const parent = useThreadSummary(subAgent?.ownerThreadId);
  const recentProjects = useAppStore((s) => s.recentProjects);
  const currentRoot = useTranscriptProjectRoot();
  if (!id) return { label: "another thread", status: "deleted" };
  // Its project when it isn't the transcript's.
  const where = (root: string | null) =>
    root === currentRoot ? {} : { project: projectName(root, recentProjects) };
  if (thread) {
    return {
      label: threadSourceLabel(thread),
      ...where(thread.projectRoot),
      status: "found",
    };
  }
  if (sideTab) {
    const label = (!sideTab.userTitle && sideRow?.title) || tabTitle(sideTab);
    return { label, status: "found" };
  }
  if (!isLoaded || subAgent === undefined) {
    return { label: "Thread", status: "loading" };
  }
  if (subAgent) {
    return {
      label: subAgent.description || "Sub-agent",
      subAgentOf: parent ? threadSourceLabel(parent) : "another thread",
      // A sub-agent is in its parent's project.
      ...(parent ? where(parent.projectRoot) : {}),
      status: "found",
    };
  }
  return { label: "deleted thread", status: "deleted" };
}

// The thread's name with its project, when that's another one:
// "Task 12 · Fix login · other-project".
export function threadSourceText({ label, project }: ThreadSource): string {
  return project ? `${label} · ${project}` : label;
}
