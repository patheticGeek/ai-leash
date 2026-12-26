import type { ResolvedThread, ResolveThreadProps } from "@ai-leash/ui/thread";
import type { ReactNode } from "react";
import { useBoard } from "@/data/board";
import { useProjectRootOf } from "@/data/projects";
import { useThreadRow, useThreads } from "@/data/threads";
import { useAppStore } from "@/store";
import { useThreadHandle } from "../hooks/useThreadHandle";
import { useThreadSource } from "../hooks/useThreadSource";

type Draw = (thread: ResolvedThread | null) => ReactNode;

// The transcript's thread lookup (`ThreadSurface.ResolveThread`) over the
// app's data: an id's name from the thread list, tabs and sub-agents
// (`useThreadSource`); an agent's `@thread:<handle>` as the backend resolves it
// (`useThreadHandle`); a `send_message`'s `to` (`useRecipient`).
export default function ResolveThread({
  target,
  children,
}: ResolveThreadProps) {
  switch (target.kind) {
    case "id":
      return <ThreadById id={target.id}>{children}</ThreadById>;
    case "handle":
      return <ThreadByHandle handle={target.handle}>{children}</ThreadByHandle>;
    case "recipient":
      return <ThreadByRecipient to={target.to}>{children}</ThreadByRecipient>;
  }
}

function ThreadById({ id, children }: { id: string; children: Draw }) {
  return children({ id, source: useThreadSource(id) });
}

function ThreadByHandle({
  handle,
  children,
}: {
  handle: string;
  children: Draw;
}) {
  const id = useThreadHandle(handle);
  return id ? <ThreadById id={id}>{children}</ThreadById> : children(null);
}

function ThreadByRecipient({ to, children }: { to: string; children: Draw }) {
  const id = useRecipient(to);
  return id ? <ThreadById id={id}>{children}</ThreadById> : children(null);
}

// The thread a `send_message` `to` names, in the sending thread's
// project: "project" is its project thread, "Task 12" (the form the tool asks
// for; "12" and "#12" too) task 12's thread.
function useRecipient(to: string): string | undefined {
  const activeThreadId = useAppStore((s) => s.activeThreadId);
  const self = useThreadRow(activeThreadId);
  const projectRoot = useProjectRootOf(self);
  const threads = useThreads();
  const target = to.trim().toLowerCase();
  const digits = /^(?:task\s*)?#?(\d+)$/.exec(target)?.[1];
  const inProject = self
    ? threads.filter((c) => c.projectId === self.projectId)
    : [];
  const number = Number(digits);
  const known = digits && inProject.find((c) => c.taskNumber === number)?.id;
  // A task that was done long ago: its thread may not be loaded.
  const board = useBoard(
    projectRoot ?? "",
    true,
    projectRoot !== null && digits !== undefined && !known,
  );
  if (["project", "project thread", "project chat"].includes(target)) {
    return inProject.find((c) => c.isBoard)?.id;
  }
  if (!digits) return undefined;
  return (
    known ||
    board?.tasks.find((t) => t.number === number)?.threadId ||
    undefined
  );
}
