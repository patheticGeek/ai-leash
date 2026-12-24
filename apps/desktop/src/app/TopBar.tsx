import {
  CentreBandEnd as CentreBandEndView,
  DebugIds as DebugIdsView,
  WindowControls as WindowControlsView,
} from "@ai-leash/ui/shell";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { useEffect, useState } from "react";
import { usePreference } from "@/data/preferences";
import { anyThreadAttention } from "@/data/threadAttention";
import { useIsBoardView } from "../features/board/useIsBoardView";
import { latestAcpSessionId } from "../features/debug/acpSessionId";
import { tabAttentionThreadId } from "../features/tabs/tabThread";
import { formatShortcut, SHORTCUTS } from "../lib/shortcuts";
import { debugEventLog, useAppStore } from "../store";
import OpenInIdeButton from "./OpenInIdeButton";
import TopBarActions from "./TopBarActions";

// `getCurrentWindow()` reads `window.__TAURI_INTERNALS__` synchronously and
// throws when this file runs outside an actual Tauri webview — e.g. opening
// the Vite dev server directly in a plain browser tab, which is a normal
// part of this project's dev workflow. Resolved lazily and gated on that
// global so doing so degrades to inert buttons instead of crashing the
// single app-wide ErrorBoundary.
function isTauri() {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

function tauriWindow() {
  return isTauri() ? getCurrentWindow() : null;
}

// Minimize / maximize / close: the app has no native title bar.
export function WindowControls() {
  const [maximized, setMaximized] = useState(false);

  useEffect(() => {
    const win = tauriWindow();
    if (!win) return;
    win.isMaximized().then(setMaximized);
    const unlisten = win.onResized(() => {
      win.isMaximized().then(setMaximized);
    });
    return () => {
      unlisten.then((f) => f());
    };
  }, []);

  return (
    <WindowControlsView
      isMaximized={maximized}
      onMinimize={() => tauriWindow()?.minimize()}
      onToggleMaximize={() => tauriWindow()?.toggleMaximize()}
      onClose={() => tauriWindow()?.close()}
    />
  );
}

function DebugIds() {
  const projectRoot = useAppStore((s) => s.projectRoot);
  const projectId = useAppStore((s) => s.projectId);
  const activeThreadId = useAppStore((s) => s.activeThreadId);
  // Only meaningful once debug mode has captured at least one
  // `session/new`/`session/load`/`session/resume` event for this thread — see
  // `latestAcpSessionId`'s doc comment for why this can't just be read off
  // app state directly. Selects just the id, so a captured event re-renders
  // this line only when the id it shows changes.
  const acpSessionId = useAppStore((s) =>
    latestAcpSessionId(debugEventLog, s.activeThreadId),
  );
  return (
    <DebugIdsView
      projectRoot={projectRoot}
      projectId={projectId}
      threadId={activeThreadId}
      sessionId={acpSessionId ?? null}
    />
  );
}

// The end of the centre's band (`CentreBandEnd` in @ai-leash/ui/shell), with
// the Actions split button and Open in external editor. On a project's
// board these act on the project's main checkout, where the project thread
// works.
export function CentreBandEnd() {
  const debugShowIds = usePreference("debugShowIds");
  const debugModeEnabled = usePreference("debugModeEnabled");
  const debugPanelOpen = useAppStore((s) => s.debugPanelOpen);
  const setDebugPanelOpen = useAppStore((s) => s.setDebugPanelOpen);
  const sidePanelOpen = useAppStore((s) => s.sidePanelOpen);
  const setSidePanelOpen = useAppStore((s) => s.setSidePanelOpen);
  // A thread in the closed panel (a side thread, say) has no tab to mark.
  const isBoard = useIsBoardView();
  const attention = useAppStore((s) =>
    anyThreadAttention(
      s,
      s.panelTabs.map((t) =>
        tabAttentionThreadId(t, s.activeThreadId, isBoard),
      ),
    ),
  );

  return (
    <CentreBandEndView
      debugIds={debugShowIds && <DebugIds />}
      acpEvents={
        debugModeEnabled
          ? {
              isOpen: debugPanelOpen,
              onToggle: () => setDebugPanelOpen(!debugPanelOpen),
            }
          : undefined
      }
      sidePanel={{
        isOpen: sidePanelOpen,
        shortcut: formatShortcut(SHORTCUTS.toggleSidePanel.keys),
        attention,
        onToggle: () => setSidePanelOpen(!sidePanelOpen),
      }}
      windowControls={<WindowControls />}
    >
      <TopBarActions />
      <OpenInIdeButton />
    </CentreBandEndView>
  );
}
