import { threadSourceLabel } from "@ai-leash/core/text";
import type { Thread } from "@ai-leash/core/types";
import type { ThreadSource } from "@ai-leash/ui/thread";
import { createContext, useContext } from "react";
import { useProjects } from "../../../data/projects";
import { useFoundThread } from "../../../data/threads";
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

// How a thread another one points at is named (the sender of a message, a
// mentioned thread's chip): any thread, one open in a side thread's tab as the
// tab is, or a sub-agent with its parent's name and project (`ThreadSource`).
// See `threadSourceLabel`.
export function useThreadSource(id: string | null | undefined): ThreadSource {
  const found = useFoundThread(id);
  const sideTab = useAppStore((s) =>
    id
      ? [...s.threadTabs, ...s.panelTabs].find(
          (t) => t.kind === "sidethread" && t.sideThreadId === id,
        )
      : undefined,
  );
  const subAgent = found?.subAgent;
  const parent = useFoundThread(subAgent?.ownerThreadId)?.thread;
  const projects = useProjects();
  const currentRoot = useTranscriptProjectRoot();
  if (!id) return { label: "another thread", status: "deleted" };
  // Its project when it isn't the transcript's.
  const where = ({ projectId }: Thread) => {
    const project = projects.find((p) => p.id === projectId);
    return (project?.rootPath ?? null) === currentRoot
      ? {}
      : { project: project?.name ?? "No project" };
  };
  if (found === undefined) return { label: "Thread", status: "loading" };
  const { thread } = found;
  if (thread) {
    const isNamedByTab = sideTab && (sideTab.userTitle || !thread.title);
    return {
      label: isNamedByTab ? tabTitle(sideTab) : threadSourceLabel(thread),
      ...where(thread),
      status: "found",
    };
  }
  if (subAgent) {
    return {
      label: subAgent.description || "Sub-agent",
      subAgentOf: parent ? threadSourceLabel(parent) : "another thread",
      // A sub-agent is in its parent's project.
      ...(parent ? where(parent) : {}),
      status: "found",
    };
  }
  return { label: "deleted thread", status: "deleted" };
}
