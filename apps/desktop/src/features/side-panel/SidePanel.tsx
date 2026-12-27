import { listedTerminalTitle } from "@ai-leash/core/workspace";
import {
  OpenTabButton,
  type OtherTerminal,
  Pane,
  TabPicker,
  type TabTool,
} from "@ai-leash/ui/shell";
import { useEffect, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { WindowControls } from "../../app/TopBar";
import { useBrowserSupported } from "../../data/browser";
import { useCheckoutTerminals } from "../../data/terminals";
import { kbdKeys, SHORTCUTS } from "../../lib/shortcuts";
import { endTerminal } from "../../lib/terminalSessions";
import { useActiveCheckout } from "../../lib/useActiveCheckout";
import { type PanelTabKind, useAppStore } from "../../store";
import { terminalTabIds } from "../../store/panelSlice";
import { TabBody } from "../tabs/TabContent";
import TabStrip from "../tabs/TabStrip";
import { PANEL_TOOL_SHORTCUTS, PICKER_TAB_KINDS } from "../tabs/tabKinds";
import { useTabDropArea } from "../tabs/useTabDnd";
import { useShownSubAgents } from "../thread/hooks/useShownSubAgents";

const KEYS_FOR_KIND = new Map(
  PANEL_TOOL_SHORTCUTS.map(([id, kind]) => [kind, SHORTCUTS[id].keys]),
);

// The tab chooser's rows.
function useTabTools(): TabTool[] {
  const activeThreadId = useAppStore((s) => s.activeThreadId);
  const runningSubAgents = useShownSubAgents().jobs.filter(
    (t) => t.status === "running",
  ).length;
  const hasBrowser = useBrowserSupported();
  const tiles = PICKER_TAB_KINDS.filter(
    (tile) => tile.kind !== "browser" || hasBrowser,
  );
  return tiles.map((tile) => {
    const keys = KEYS_FOR_KIND.get(tile.kind);
    return {
      id: tile.kind,
      label: tile.label ?? tile.kind,
      hint: tile.hint,
      icon: tile.icon,
      keys: keys && kbdKeys(keys),
      runningCount: tile.kind === "subagents" ? runningSubAgents : undefined,
      // A still-unsent new thread has nothing to ask about yet.
      isDisabled: tile.kind === "sidethread" && !activeThreadId,
    };
  });
}

// The chooser's rows for shells another device opened in this checkout, which
// have no tab here.
function useOtherTerminals(isShown: boolean) {
  const checkout = useActiveCheckout();
  const shells = useCheckoutTerminals(isShown ? (checkout?.ref ?? null) : null);
  const open = useAppStore(useShallow(terminalTabIds));
  const openTerminalTab = useAppStore((s) => s.openTerminalTab);
  const others = shells.flatMap((shell) => {
    const { terminalId: id, openedOn } = shell;
    if (!openedOn || open.includes(id)) return [];
    const title = listedTerminalTitle(shell);
    return [{ id, title, openedOn, isBusy: shell.isBusy === true, shell }];
  });
  return {
    terminals: others satisfies OtherTerminal[],
    onOpenTerminal: (id: string) => {
      const shell = others.find((other) => other.id === id)?.shell;
      if (!shell) return;
      openTerminalTab({
        id,
        label: `Terminal ${shell.number ?? ""}`.trim(),
        title: shell.title,
        userTitle: shell.name,
      });
    },
    onCloseTerminal: (id: string) => {
      endTerminal(id).catch(console.error);
    },
  };
}

// The side panel: its tabs, or the tab chooser.
export default function SidePanel() {
  const panelTabs = useAppStore((s) => s.panelTabs);
  const activePanelTabId = useAppStore((s) => s.activePanelTabId);
  const openPanelTab = useAppStore((s) => s.openPanelTab);
  const activateTab = useAppStore((s) => s.activateTab);
  const dropRef = useTabDropArea("side");
  const [pickerOpen, setPickerOpen] = useState(false);

  const tools = useTabTools();

  const showPicker = pickerOpen || panelTabs.length === 0;
  const others = useOtherTerminals(showPicker);

  // A tab activated from anywhere else (dropped in from the centre, a file
  // opened from the tree, an Action run) replaces the picker.
  // biome-ignore lint/correctness/useExhaustiveDependencies: activePanelTabId is the trigger
  useEffect(() => {
    setPickerOpen(false);
  }, [activePanelTabId]);

  function pick(kind: PanelTabKind) {
    openPanelTab(kind);
    setPickerOpen(false);
  }

  return (
    <Pane
      ref={dropRef}
      band={
        <TabStrip
          label="Side panel tabs"
          hasScrollArrows={false}
          tabs={panelTabs}
          value={showPicker ? "" : (activePanelTabId ?? "")}
          onSelect={(id) => {
            activateTab(id);
            setPickerOpen(false);
          }}
          endContent={
            <>
              <OpenTabButton onClick={() => setPickerOpen(true)} />
              {/* The side panel's band is the window's rightmost. */}
              <WindowControls />
            </>
          }
        />
      }
    >
      <TabBody
        tabs={panelTabs}
        activeId={activePanelTabId}
        area="side"
        hidden={showPicker}
      />
      {showPicker && (
        <TabPicker
          tools={tools}
          onPick={(id) => pick(id as PanelTabKind)}
          {...others}
          onOpenTerminal={(id) => {
            others.onOpenTerminal(id);
            setPickerOpen(false);
          }}
        />
      )}
    </Pane>
  );
}
