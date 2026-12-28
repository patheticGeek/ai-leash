import {
  ExpandNavPanelButton,
  NoTabsState,
  Pane,
  TopBand,
  WelcomeState,
} from "@ai-leash/ui/shell";
import { TabBody } from "../features/tabs/TabContent";
import TabStrip from "../features/tabs/TabStrip";
import { useTabDropArea } from "../features/tabs/useTabDnd";
import { formatShortcut, SHORTCUTS } from "../lib/shortcuts";
import { useAppStore } from "../store";
import { pickAndAddProject } from "./projectActions";
import { CentreBandEnd } from "./TopBar";

// The centre pane: its top band (its tabs, or where you are when there are
// none, then the palette, actions and panel toggle, see `TopBand`), then
// the selected tab's body.
export default function CenterPanel() {
  const activeThreadId = useAppStore((s) => s.activeThreadId);
  const hasDraft = useAppStore((s) => s.draft !== null);
  const threadTabs = useAppStore((s) => s.threadTabs);
  const activeThreadTabId = useAppStore((s) => s.activeThreadTabId);
  const activateTab = useAppStore((s) => s.activateTab);
  const dropRef = useTabDropArea("center");

  const bandStart = (
    <ExpandNavPanelButton
      shortcut={formatShortcut(SHORTCUTS.toggleNavPanel.keys)}
    />
  );

  if (!activeThreadId && !hasDraft) {
    return (
      <Pane band={<TopBand start={bandStart} end={<CentreBandEnd />} />}>
        <WelcomeState
          onAddProject={() => void pickAndAddProject()}
          onNewThread={() =>
            void useAppStore.getState().startNewProjectlessThread()
          }
        />
      </Pane>
    );
  }

  return (
    <Pane
      ref={dropRef}
      band={
        <TabStrip
          area="center"
          label="Thread tabs"
          tabs={threadTabs}
          value={activeThreadTabId}
          onSelect={activateTab}
          startContent={bandStart}
          endContent={<CentreBandEnd />}
        />
      }
    >
      {/* On a board every tab can move to the side panel, leaving none. */}
      {threadTabs.length === 0 ? (
        <NoTabsState />
      ) : (
        <TabBody tabs={threadTabs} activeId={activeThreadTabId} area="center" />
      )}
    </Pane>
  );
}
