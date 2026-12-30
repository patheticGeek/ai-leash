import { useEffect } from "react";
import { threadStreams } from "../../data/threadStreams";
import { useAppStore } from "../../store";

// Holds a thread tab's stream (`data/threadStreams.ts`) open for as long as the tab
// is, while its `ThreadView` is paused: rendered by `TabContentHost` beside
// the tab's content but outside its `<Activity>` (`keepAlive` in
// `tabKinds.ts`), so hiding the tab doesn't let go of it. Doesn't start the
// stream — the `ThreadView` does that when it mounts — and renders nothing.
// `active` follows the open thread (the primary and project thread
// tabs), else `threadId` (a side thread's or a sub-agent's own).
export default function ThreadStreamKeeper({
  threadId = null,
  active = false,
}: {
  threadId?: string | null;
  active?: boolean;
}) {
  const activeThreadId = useAppStore((s) => s.activeThreadId);
  const id = active ? activeThreadId : threadId;
  useEffect(() => {
    if (!id) return;
    return threadStreams.retain(id, { start: false });
  }, [id]);
  return null;
}
