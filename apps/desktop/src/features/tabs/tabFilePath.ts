import { relativePath } from "@ai-leash/core/workspace";
import { resolvePath } from "../../lib/markdownLinks";
import type { WorkspaceTab } from "../../store";

// The path of the file a tab shows (a file, or a preview of one), for its
// tooltip: from the project's folder (the thread's checkout), or in full for a
// file outside it. A tool call's Preview opens the path the agent wrote, which
// can be relative already.
export function tabFilePath(
  tab: WorkspaceTab,
  checkoutPath: string | null,
): string | undefined {
  if ((tab.kind !== "file" && tab.kind !== "preview") || !tab.path) {
    return undefined;
  }
  if (!checkoutPath) return tab.path;
  const root = resolvePath("/", checkoutPath);
  return relativePath(resolvePath(root, tab.path), root);
}
