import {
  SidePanel as SidePanelFrame,
  useNavPanelCollapse,
  WorkspaceShell,
} from "@ai-leash/ui/shell";
import { useMemo } from "react";
import { useIsBoardView } from "../features/board/useIsBoardView";
import SidePanel from "../features/side-panel/SidePanel";
import { PANEL_TOOL_SHORTCUTS } from "../features/tabs/tabKinds";
import { useShortcuts } from "../hooks/useShortcuts";
import { BUILD_LABEL } from "../lib/buildChannel";
import { LS_KEYS, rightPanelWidthStorageKey } from "../lib/localStorageKeys";
import { readPersistedResizableWidth } from "../lib/resizableStorage";
import { useAppStore } from "../store";
import { PRIMARY_TAB_ID, PROJECT_THREAD_TAB_ID } from "../store/panelSlice";
import AppCommandPalette, { type PaletteCommands } from "./AppCommandPalette";
import CenterPanel from "./CenterPanel";
import NavPanel from "./NavPanel";
import { startNewThread } from "./projectActions";

const NAV_PANEL_WIDTH = {
  storageKey: LS_KEYS.navPanelWidth,
  defaultWidth: readPersistedResizableWidth(
    LS_KEYS.navPanelWidth,
    260,
    180,
    420,
  ),
  minWidth: 180,
  maxWidth: 420,
};

// The app's window: `WorkspaceShell` (`@ai-leash/ui/shell`) with the nav
// panel, the centre and the side panel in its slots, and the palette and
// shortcuts, which share its collapse state.
export function Workspace() {
  const sidePanelOpen = useAppStore((s) => s.sidePanelOpen);
  return (
    <WorkspaceShell
      navPanelWidth={NAV_PANEL_WIDTH}
      hasBuildFrame={BUILD_LABEL !== null}
      navPanel={<NavPanel />}
      // Not remounted per thread: only its thread is (`TabContentHost`
      // keys that portal on `viewEpoch`), and rebuilding the tab strip and
      // band too cost every switch a full restyle of them for nothing.
      centre={<CenterPanel />}
      // Closed (Ctrl+J or the centre band's toggle), the thread takes the full
      // width.
      sidePanel={sidePanelOpen && <SidePanelRegion />}
    >
      <ShellCommands />
    </WorkspaceShell>
  );
}

// The command palette and every global shortcut, which share their commands.
function ShellCommands() {
  const navPanel = useNavPanelCollapse();
  // A board's primary tab is the board, which has no message box.
  const boardView = useIsBoardView();
  const setSidePanelOpen = useAppStore((s) => s.setSidePanelOpen);
  const openPanelTab = useAppStore((s) => s.openPanelTab);
  const setSettingsModalOpen = useAppStore((s) => s.setSettingsModalOpen);
  const setCommandPaletteOpen = useAppStore((s) => s.setCommandPaletteOpen);
  const requestComposerFocus = useAppStore((s) => s.requestComposerFocus);

  // What the palette's commands and the shortcuts below both run.
  const commands = useMemo<PaletteCommands>(
    () => ({
      newThread: () => void startNewThread(),
      toggleNavPanel: () => navPanel.onCollapsedChange(!navPanel.isCollapsed),
      toggleSidePanel: () =>
        setSidePanelOpen(!useAppStore.getState().sidePanelOpen),
      settings: () => setSettingsModalOpen(true),
      openTool: (kind) => openPanelTab(kind),
      // Only with the main thread in front: a sub-agent transcript or a file
      // in the centre has no message box. On a board, the project thread's
      // tab is brought forward first (opening the side panel if it's there).
      focusComposer: () => {
        const s = useAppStore.getState();
        if (boardView) {
          s.activateTab(PROJECT_THREAD_TAB_ID);
          requestComposerFocus();
        } else if (s.activeThreadTabId === PRIMARY_TAB_ID) {
          requestComposerFocus();
        }
      },
    }),
    [
      navPanel,
      setSidePanelOpen,
      setSettingsModalOpen,
      openPanelTab,
      requestComposerFocus,
      boardView,
    ],
  );

  // Every global shortcut (see `lib/shortcuts.ts`).
  useShortcuts({
    palette: () =>
      setCommandPaletteOpen(!useAppStore.getState().commandPaletteOpen),
    newThread: commands.newThread,
    toggleNavPanel: commands.toggleNavPanel,
    settings: commands.settings,
    focusComposer: commands.focusComposer,
    toggleSidePanel: commands.toggleSidePanel,
    ...Object.fromEntries(
      PANEL_TOOL_SHORTCUTS.map(([id, kind]) => [
        id,
        () => commands.openTool(kind),
      ]),
    ),
  });

  return (
    <AppCommandPalette
      commands={commands}
      isNavPanelCollapsed={navPanel.isCollapsed}
    />
  );
}

// The side panel in its frame, whose width is remembered per thread (see
// `rightPanelWidthStorageKey`).
function SidePanelRegion() {
  const activeThreadId = useAppStore((s) => s.activeThreadId);
  const rightPanelWidth = useAppStore((s) => s.rightPanelWidth);
  const setRightPanelWidth = useAppStore((s) => s.setRightPanelWidth);
  const storageKey = rightPanelWidthStorageKey(activeThreadId);
  return (
    <SidePanelFrame
      width={{
        storageKey,
        defaultWidth: readPersistedResizableWidth(
          storageKey,
          rightPanelWidth,
          240,
          720,
        ),
        minWidth: 240,
        maxWidth: 720,
        onWidthChange: setRightPanelWidth,
      }}
    >
      <SidePanel />
    </SidePanelFrame>
  );
}
