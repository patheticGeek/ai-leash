import { RenameTerminalDialog } from "@ai-leash/ui/panels";
import { useAppStore } from "../../store";

// Names a terminal tab (double-click it, or "Rename terminal…" on its
// context menu). Opened through the store's `renamingTabId`, so either tab
// strip can ask for it.
export default function TerminalRenameDialog() {
  const tabId = useAppStore((s) => s.renamingTabId);
  const tab = useAppStore((s) =>
    tabId
      ? [...s.threadTabs, ...s.panelTabs].find((t) => t.id === tabId)
      : undefined,
  );
  const setRenamingTabId = useAppStore((s) => s.setRenamingTabId);
  const renameTab = useAppStore((s) => s.renameTab);
  return (
    <RenameTerminalDialog
      terminal={
        tab
          ? {
              id: tab.id,
              name: tab.userTitle ?? null,
              automaticTitle: tab.title || tab.label,
            }
          : null
      }
      onRename={renameTab}
      onClose={() => setRenamingTabId(null)}
    />
  );
}
