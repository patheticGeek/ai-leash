import { resolvePath } from "@ai-leash/core/workspace";
import { pathIn } from "../../lib/checkoutPaths";
import type { WorkspaceTab } from "../../store";

// The path of the file a tab shows (a file, or an HTML file's page), for its
// tooltip: from the project's folder (the thread's checkout), or in full for a
// file outside it. A tool call's Preview opens the path the agent wrote, which
// can be relative already.
export function tabFilePath(
  tab: WorkspaceTab,
  checkoutPath: string | null,
): string | undefined {
  if ((tab.kind !== "file" && tab.kind !== "browser") || !tab.path) {
    return undefined;
  }
  if (!checkoutPath) return tab.path;
  const root = resolvePath("/", checkoutPath);
  const shown = tab.trail?.pages[tab.trail.at];
  const path = shown ? `${root}${shown.path}` : tab.path;
  return pathIn(root, resolvePath(root, path));
}
