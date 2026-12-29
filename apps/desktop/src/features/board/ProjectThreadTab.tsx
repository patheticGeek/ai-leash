import { useAppStore, type WorkspaceTab } from "../../store";
import { tabAreaOf } from "../../store/panelSlice";
import ThreadView from "../thread/ThreadView";

// A project's board thread, as a tab of its own beside the Board tab
// (`withProjectThreadTab`): it starts in the side panel and can be dragged
// into the centre. It can't be closed. In the side panel it's the slim
// thread (full width of the column, compact composer); in the centre, a
// normal centred one. Its checkout bar shows the worktree, which can't be
// changed: it always works in the project's main checkout.
export default function ProjectThreadTab({ tab }: { tab: WorkspaceTab }) {
  const threadId = useAppStore((s) => s.activeThreadId);
  const projectRoot = useAppStore((s) => s.projectRoot);
  const inSide = useAppStore((s) => tabAreaOf(s, tab.id) === "side");
  if (!threadId || !projectRoot) return null;
  return (
    <ProjectThread
      threadId={threadId}
      projectRoot={projectRoot}
      compact={inSide}
    />
  );
}

// The board thread itself, also drawn by a kept board (`TabContent.tsx`).
export function ProjectThread({
  threadId,
  projectRoot,
  compact,
}: {
  threadId: string;
  projectRoot: string;
  compact: boolean;
}) {
  return (
    <ThreadView
      threadId={threadId}
      projectRoot={projectRoot}
      compact={compact}
    />
  );
}
