import { useEffect } from "react";
import { useAppStore } from "../../store";
import { retainChatStream } from "./chatStreams";

// Holds a chat tab's stream (`chatStreams.ts`) open for as long as the tab
// is, while its `ChatPanel` is paused: rendered by `TabContentHost` beside
// the tab's content but outside its `<Activity>` (`keepAlive` in
// `tabKinds.ts`), so hiding the tab doesn't let go of it. Doesn't start the
// stream — the `ChatPanel` does that when it mounts — and renders nothing.
// `active` follows the open conversation (the primary and project chat
// tabs), else `sessionId` (a side chat's own).
export default function ChatStreamKeeper({
  sessionId = null,
  active = false,
}: {
  sessionId?: string | null;
  active?: boolean;
}) {
  const activeSessionId = useAppStore((s) => s.activeSessionId);
  const id = active ? activeSessionId : sessionId;
  useEffect(() => {
    if (!id) return;
    return retainChatStream(id, { start: false });
  }, [id]);
  return null;
}
