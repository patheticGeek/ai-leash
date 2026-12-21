import { Layout, LayoutContent } from "@astryxdesign/core/Layout";
import { useEffect } from "react";
import DebugDevtoolsOverlay from "../features/debug/DebugDevtoolsOverlay";
import { MarkdownLinkProvider } from "../features/links/MarkdownLinkProvider";
import OnboardingDialog from "../features/settings/OnboardingDialog";
import SettingsModal from "../features/settings/SettingsModal";
import { TabContentHost } from "../features/tabs/TabContent";
import { TabDndProvider } from "../features/tabs/TabDnd";
import TerminalRenameDialog from "../features/tabs/TerminalRenameDialog";
import { useAppStore } from "../store";
import CenterPanel from "./CenterPanel";
import GlobalSubscriptions from "./GlobalSubscriptions";
import { SidebarShell, SidePanelRegion } from "./ShellRegions";

// The shell's frame. It subscribes to as little as it can — what changes
// here re-renders everything under it — so the app-wide listeners live in
// `GlobalSubscriptions` and each resizable pane's width in the component
// that draws the pane (`ShellRegions`).
function App() {
  const sidePanelOpen = useAppStore((s) => s.sidePanelOpen);
  const initializeStartupSession = useAppStore(
    (s) => s.initializeStartupSession,
  );

  useEffect(() => {
    initializeStartupSession();
  }, [initializeStartupSession]);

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
  // wherever they're rendered (chat, file Preview, dialogs).
  return (
    <MarkdownLinkProvider>
      <GlobalSubscriptions />
      <SidebarShell>
        {/* The shell-side-nav template's frame, without its pinned header:
            the sidebar runs the full window height, and so do the centre and
            the side panel (the ide template's split: the centre fills, the
            side panel sits in the end slot behind a ResizeHandle that owns
            the divider). Each pane opens with its own top band — its tabs,
            then its controls — and the two bands line up as one bar; the
            window controls end the rightmost (see `TopBand`). */}
        <TabDndProvider>
          <Layout
            height="fill"
            content={
              <LayoutContent padding={0} isScrollable={false}>
                {/* Not remounted per conversation: only its chat is
                    (`TabContentHost` keys that portal on `viewEpoch`), and
                    rebuilding the tab strip and band too cost every switch
                    a full restyle of them for nothing. */}
                <CenterPanel />
              </LayoutContent>
            }
            // Closed (Ctrl+J or the centre band's toggle), the chat takes
            // the full width.
            end={sidePanelOpen && <SidePanelRegion />}
          />
        </TabDndProvider>
      </SidebarShell>
      <SettingsModal />
      <OnboardingDialog />
      <TerminalRenameDialog />
      <DebugDevtoolsOverlay />
      <TabContentHost />
    </MarkdownLinkProvider>
  );
}

export default App;
