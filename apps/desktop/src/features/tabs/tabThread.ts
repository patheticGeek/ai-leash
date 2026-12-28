import { isWholePath } from "../../lib/checkoutPaths";
import type { DropMention } from "../../lib/threadDrop";
import type { WorkspaceTab } from "../../store";
import { tabFilePath } from "./tabFilePath";

// What dragging a tab onto a composer (`TabDnd.tsx`), or its "Mention in
// thread", writes there; null for a tab that can't be mentioned. A thread tab
// mentions its thread; a file tab its file, when it's in the checkout on screen
// (`checkoutPath`); a terminal's, an Action output's and a background
// terminal's tab that terminal; a Browser tab itself. `title` is the tab's, what
// a terminal or Browser tab's chip is named until the message is sent.
export function tabMention(
  tab: WorkspaceTab,
  title: string,
  activeThreadId: string | null,
  isBoard: boolean,
  checkoutPath: string | null,
): DropMention | null {
  switch (tab.kind) {
    case "file": {
      const path = checkoutPath ? tabFilePath(tab, checkoutPath) : undefined;
      // A file outside the checkout stays a whole path, which `@path` isn't.
      return path && !isWholePath(path) ? { kind: "file", path } : null;
    }
    case "terminal":
    case "action":
    case "bgterminal":
      return { kind: "terminal", id: tab.id, title };
    case "browser":
      return { kind: "browser", id: tab.id, title };
    default: {
      const threadId = tabThreadId(tab, activeThreadId, isBoard);
      return threadId ? { kind: "thread", threadId } : null;
    }
  }
}

// The thread a tab shows, if it's a thread tab. The Agent
// tab is the open thread, except on a project's board (`isBoard`), where it's
// the Board and the thread is the Project thread tab; a side thread or sub-agent
// tab is its own thread.
export function tabThreadId(
  tab: WorkspaceTab,
  activeThreadId: string | null,
  isBoard: boolean,
): string | null {
  switch (tab.kind) {
    case "primary":
      return isBoard ? null : activeThreadId;
    case "projectthread":
      return activeThreadId;
    case "sidethread":
      return tab.sideThreadId ?? null;
    case "subagent":
      return tab.subThreadId ?? null;
    default:
      return null;
  }
}

// The thread whose waiting approval or question marks this tab. Not a
// sub-agent's tab: what a sub-agent asks is answered in the thread it works
// for, so that thread's tab is marked.
export function tabAttentionThreadId(
  tab: WorkspaceTab,
  activeThreadId: string | null,
  isBoard: boolean,
): string | null {
  return tab.kind === "subagent"
    ? null
    : tabThreadId(tab, activeThreadId, isBoard);
}
