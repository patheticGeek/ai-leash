import { resolvePath } from "../../lib/markdownLinks";
import type { WorkspaceTab } from "../../store";

// The full path of the file a tab shows (a file, or a preview of one), for its
// tooltip. A tool call's Preview opens the path the agent wrote, which can be
// relative to the checkout.
export function tabFilePath(
  tab: WorkspaceTab,
  checkoutPath: string | null,
): string | undefined {
  if ((tab.kind !== "file" && tab.kind !== "preview") || !tab.path) {
    return undefined;
  }
  return checkoutPath ? resolvePath(checkoutPath, tab.path) : tab.path;
}
