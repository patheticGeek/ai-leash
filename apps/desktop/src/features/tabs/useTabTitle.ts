import { useThreadRow } from "../../data/threads";
import { tabTitle, type WorkspaceTab } from "../../store";

// A tab's title as the strip shows it (`tabTitle`), except that a side
// thread's tab is named after its side thread once that has a title (its
// first message's, or its agent's), rather than just "Side thread". A name
// the user gave the tab still wins. "" for no tab.
export function useTabTitle(tab: WorkspaceTab | null, isBoard = false): string {
  const side = useThreadRow(
    tab?.kind === "sidethread" ? tab.sideThreadId : null,
  );
  if (!tab) return "";
  if (tab.kind === "sidethread" && !tab.userTitle && side?.title) {
    return side.title;
  }
  return tabTitle(tab, isBoard);
}
