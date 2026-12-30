import { type PanelId, SettingsDialog } from "@ai-leash/ui/settings";
import { useAppStore } from "../../store";
import { COMPOSE_KEYS } from "./composeKeys";
import AgentsPanel from "./tabs/AgentsPanel";
import { AboutPanel, CrashLogPanel } from "./tabs/AppPanels";
import CharacterPanel from "./tabs/CharacterPanel";
import ConnectivityPanel from "./tabs/ConnectivityPanel";
import {
  BoardPanel,
  BrowserPanel,
  DebugPanel,
  EditorPanel,
  FilesPanel,
  FontsPanel,
  TerminalPanel,
  ThreadPanelSettings,
} from "./tabs/PreferencePanels";
import UsagePanel from "./tabs/UsagePanel";

function PanelBody({
  panel,
  onDirtyChange,
}: {
  panel: PanelId;
  onDirtyChange: (dirty: boolean) => void;
}) {
  switch (panel) {
    case "agents":
      return <AgentsPanel onDirtyChange={onDirtyChange} />;
    case "thread":
      return <ThreadPanelSettings />;
    case "board":
      return <BoardPanel />;
    case "usage":
      return <UsagePanel />;
    case "fonts":
      return <FontsPanel />;
    case "character":
      return <CharacterPanel />;
    case "editor":
      return <EditorPanel />;
    case "files":
      return <FilesPanel />;
    case "terminal":
      return <TerminalPanel />;
    case "browser":
      return <BrowserPanel />;
    case "connectivity":
      return <ConnectivityPanel />;
    case "debug":
      return <DebugPanel />;
    case "crashlog":
      return <CrashLogPanel />;
    case "about":
      return <AboutPanel />;
  }
}

export default function SettingsModal() {
  const isOpen = useAppStore((s) => s.settingsModalOpen);
  const setOpen = useAppStore((s) => s.setSettingsModalOpen);
  const requestedPanel = useAppStore((s) => s.settingsPanel);
  const setPanel = useAppStore((s) => s.setSettingsPanel);
  const requestedSetting = useAppStore((s) => s.settingsTarget);

  return (
    <SettingsDialog
      isOpen={isOpen}
      onClose={() => setOpen(false)}
      requestedPanel={requestedPanel}
      onPanelChange={setPanel}
      requestedSetting={requestedSetting}
      keys={COMPOSE_KEYS}
      renderPanel={(panel, onDirtyChange) => (
        <PanelBody panel={panel} onDirtyChange={onDirtyChange} />
      )}
    />
  );
}
