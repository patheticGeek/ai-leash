import { useAppStore, type WorkspaceTab } from "../../store";
import { tabAreaOf } from "../../store/panelSlice";
import ChatPanel from "../chat/ChatPanel";

// A project's board chat, as a tab of its own beside the Board tab
// (`withProjectChatTab`): it starts in the side panel and can be dragged
// into the centre. It can't be closed. In the side panel it's the slim
// chat (full width of the column, compact composer); in the centre, a
// normal centred one. It never has a checkout bar: it always works in the
// project's main checkout.
export default function ProjectChatTab({ tab }: { tab: WorkspaceTab }) {
  const sessionId = useAppStore((s) => s.activeSessionId);
  const projectRoot = useAppStore((s) => s.projectRoot);
  const inSide = useAppStore((s) => tabAreaOf(s, tab.id) === "side");
  if (!sessionId || !projectRoot) return null;
  return (
    <ProjectChat
      sessionId={sessionId}
      projectRoot={projectRoot}
      compact={inSide}
    />
  );
}

// The board chat itself, also drawn by a kept board (`TabContent.tsx`).
export function ProjectChat({
  sessionId,
  projectRoot,
  compact,
}: {
  sessionId: string;
  projectRoot: string;
  compact: boolean;
}) {
  return (
    <ChatPanel
      sessionId={sessionId}
      projectRoot={projectRoot}
      compact={compact}
      showCheckout={false}
    />
  );
}
