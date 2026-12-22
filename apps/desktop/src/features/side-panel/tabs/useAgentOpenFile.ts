import { useTauriEvent } from "../../../lib/useTauriEvent";
import { useAppStore } from "../../../store";

// `tools/open_file.rs`'s payload: `path` is absolute and already confined
// to the thread's checkout; `threadId` is the top-level
// thread (a sub-agent's parent).
interface AgentOpenFilePayload {
  threadId: string;
  path: string;
  line: number | null;
}

// The agent's `open_file` tool: opens the file in that thread's side
// panel (`openAgentFile`). Always on (mounted in `App`), so a call from a
// thread that isn't on screen still lands in its saved tabs.
export function useAgentOpenFile() {
  const openAgentFile = useAppStore((s) => s.openAgentFile);
  useTauriEvent<AgentOpenFilePayload>("agent://open_file", (p) =>
    openAgentFile(p.threadId, p.path, p.line ?? undefined),
  );
}
