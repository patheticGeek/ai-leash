import { useThreadSummary } from "../../data/threads";
import { useAppStore } from "../../store";

// Whether the open thread is a project's board thread, which shows as
// the board with a slim thread docked beside it — no tab strip, side panel or
// checkout bar. See `ProjectBoardView`.
export function useIsBoardView(): boolean {
  const activeThreadId = useAppStore((s) => s.activeThreadId);
  return useThreadSummary(activeThreadId)?.role === "project";
}
