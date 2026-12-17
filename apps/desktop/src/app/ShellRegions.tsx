import { AppShell } from "@astryxdesign/core/AppShell";
import { LayoutPanel } from "@astryxdesign/core/Layout";
import { ResizeHandle } from "@astryxdesign/core/Resizable";
import { borderVars, colorVars } from "@astryxdesign/core/theme/tokens.stylex";
import * as stylex from "@stylexjs/stylex";
import { type ReactNode, useMemo } from "react";
import { useIsBoardView } from "../features/board/useIsBoardView";
import SidePanel from "../features/sidebar/SidePanel";
import { PANEL_TOOL_SHORTCUTS } from "../features/tabs/tabKinds";
import { useResizableWidth } from "../hooks/useResizableWidth";
import { useShortcuts } from "../hooks/useShortcuts";
import { BUILD_LABEL } from "../lib/buildChannel";
import { LS_KEYS, rightPanelWidthStorageKey } from "../lib/localStorageKeys";
import { useAppStore } from "../store";
import { PRIMARY_TAB_ID, PROJECT_CHAT_TAB_ID } from "../store/panelSlice";
import AppCommandPalette, { type PaletteCommands } from "./AppCommandPalette";
import LeftBar from "./LeftBar";
import { startNewThread } from "./projectActions";
import {
  SidebarCollapseContext,
  useSidebarCollapse,
  useSidebarCollapseContext,
} from "./sidebarCollapse";

// Each resizable pane's width lives in the component that draws that pane:
// Astryx `useResizable` re-renders its owner on every pointer move while
// dragging, so held in `App` it re-rendered the whole shell (the chat
// transcript included) per pixel. Here a drag re-renders the pane being
// dragged, and the rest — passed in as already-made elements — is skipped.

const styles = stylex.create({
  // The side panel on the sidebar's colour, a step up from the centre's,
  // so the chat is the darkest (most focused) surface between two rails.
  sidePanel: { backgroundColor: colorVars["--color-background-body"] },
  // Dev/preview builds get a thin warning-coloured frame round the whole
  // window, so they can't be mistaken for the release app.
  buildFrame: {
    "::after": {
      content: '""',
      position: "fixed",
      inset: 0,
      zIndex: 999,
      pointerEvents: "none",
      borderWidth: borderVars["--border-width"],
      borderStyle: "solid",
      borderColor: colorVars["--color-border-warning"],
    },
  },
});

// The app shell with the sidebar, which owns the sidebar's width and
// collapse state and shares the latter (`SidebarCollapseContext`) with the
// centre's band, the palette and the shortcuts.
export function SidebarShell({ children }: { children: ReactNode }) {
  // Collapsible: the sidebar folds to its icon rail (see `sidebarCollapse`).
  const leftBar = useResizableWidth(LS_KEYS.leftBarWidth, 260, 180, 420, true);
  const sidebarCollapse = useSidebarCollapse(leftBar);
  return (
    <SidebarCollapseContext value={sidebarCollapse}>
      {/* The default `elevated` variant: the sidebar sits on the body
          colour and the main region on the surface colour. The theme makes
          surface the darkest (#0f0f10) and body a step up (#161617), so the
          chat is darker than the rails either side of it. */}
      <AppShell
        contentPadding={0}
        // A desktop window, not a responsive page: the sidebar stays inline
        // however narrow the window gets, never a mobile drawer.
        mobileNav={{ breakpoint: "none", hasToggle: false }}
        xstyle={BUILD_LABEL ? styles.buildFrame : undefined}
        sideNav={<LeftBar resizable={leftBar} collapse={sidebarCollapse} />}
      >
        {children}
      </AppShell>
      <ShellCommands />
    </SidebarCollapseContext>
  );
}

// The command palette and every global shortcut, which share their commands.
function ShellCommands() {
  const sidebarCollapse = useSidebarCollapseContext();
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
      toggleSidebar: () =>
        sidebarCollapse.onCollapsedChange(!sidebarCollapse.isCollapsed),
      toggleSidePanel: () =>
        setSidePanelOpen(!useAppStore.getState().sidePanelOpen),
      settings: () => setSettingsModalOpen(true),
      openTool: (kind) => openPanelTab(kind),
      // Only with the main chat in front: a sub-agent transcript or a file
      // in the centre has no message box. On a board, the project chat's
      // tab is brought forward first (opening the side panel if it's there).
      focusComposer: () => {
        const s = useAppStore.getState();
        if (boardView) {
          s.activateTab(PROJECT_CHAT_TAB_ID);
          requestComposerFocus();
        } else if (s.activeChatTabId === PRIMARY_TAB_ID) {
          requestComposerFocus();
        }
      },
    }),
    [
      sidebarCollapse,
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
    toggleSidebar: commands.toggleSidebar,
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
      isSidebarCollapsed={sidebarCollapse.isCollapsed}
    />
  );
}

// The side panel and the handle that resizes it, which own its width (per
// conversation, see `rightPanelWidthStorageKey`).
export function SidePanelRegion() {
  const activeSessionId = useAppStore((s) => s.activeSessionId);
  const rightPanelWidth = useAppStore((s) => s.rightPanelWidth);
  const setRightPanelWidth = useAppStore((s) => s.setRightPanelWidth);
  const rightPanel = useResizableWidth(
    rightPanelWidthStorageKey(activeSessionId),
    rightPanelWidth,
    240,
    720,
    false,
    undefined,
    setRightPanelWidth,
  );
  return (
    <>
      <ResizeHandle
        direction="horizontal"
        hasDivider={false}
        isReversed
        isAlwaysVisible={false}
        resizable={rightPanel}
        label="Resize side panel"
      />
      <LayoutPanel
        resizable={rightPanel}
        hasDivider={false}
        padding={0}
        isScrollable={false}
        label="Side panel"
        xstyle={styles.sidePanel}
      >
        <SidePanel />
      </LayoutPanel>
    </>
  );
}
