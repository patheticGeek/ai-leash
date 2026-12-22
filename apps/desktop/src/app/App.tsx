import { useEffect } from "react";
import DebugDevtoolsOverlay from "../features/debug/DebugDevtoolsOverlay";
import { MarkdownLinkProvider } from "../features/links/MarkdownLinkProvider";
import OnboardingDialog from "../features/settings/OnboardingDialog";
import SettingsModal from "../features/settings/SettingsModal";
import { TabContentHost } from "../features/tabs/TabContent";
import { TabDndProvider } from "../features/tabs/TabDnd";
import TerminalRenameDialog from "../features/tabs/TerminalRenameDialog";
import { useAppStore } from "../store";
import GlobalSubscriptions from "./GlobalSubscriptions";
import { Workspace } from "./ShellRegions";

// The shell's frame. It subscribes to as little as it can — what changes
// here re-renders everything under it — so the app-wide listeners live in
// `GlobalSubscriptions` and each resizable pane's width in the component
// that draws the pane (`@ai-leash/ui/shell`).
function App() {
  const initializeStartupThread = useAppStore((s) => s.initializeStartupThread);

  useEffect(() => {
    initializeStartupThread();
  }, [initializeStartupThread]);

  // webkit2gtk (the Linux webview) only wires Ctrl+Z/Y into its editing
  // engine via a native app menu's Undo/Redo accelerators — this app has no
  // native menu (custom chromeless titlebar), so plain inputs/textareas get
  // no undo at all there. `execCommand` reaches the same internal undo
  // manager directly, sidestepping the missing accelerator wiring; harmless
  // on platforms where the native shortcut already works.
  useEffect(() => {
    function handleUndoRedo(e: KeyboardEvent) {
      if (e.defaultPrevented) return;
      if (!(e.ctrlKey || e.metaKey)) return;
      const target = e.target;
      if (
        !(target instanceof HTMLInputElement) &&
        !(target instanceof HTMLTextAreaElement)
      )
        return;
      const key = e.key.toLowerCase();
      if (key === "z") {
        e.preventDefault();
        document.execCommand(e.shiftKey ? "redo" : "undo");
      } else if (key === "y") {
        e.preventDefault();
        document.execCommand("redo");
      }
    }
    document.addEventListener("keydown", handleUndoRedo);
    return () => document.removeEventListener("keydown", handleUndoRedo);
  }, []);

  // `MarkdownLinkProvider`: Markdown links to local files open in the app,
  // wherever they're rendered (thread, file Preview, dialogs).
  return (
    <MarkdownLinkProvider>
      <GlobalSubscriptions />
      {/* Around the whole window, so a tab drags between the centre and the
          side panel. */}
      <TabDndProvider>
        <Workspace />
      </TabDndProvider>
      <SettingsModal />
      <OnboardingDialog />
      <TerminalRenameDialog />
      <DebugDevtoolsOverlay />
      <TabContentHost />
    </MarkdownLinkProvider>
  );
}

export default App;
