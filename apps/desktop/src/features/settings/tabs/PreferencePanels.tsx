// The panels over the user's preferences: each reads the ones its view shows
// and saves a change at once.
import {
  BoardSettings,
  BrowserSettings,
  DebugSettings,
  EditorSettings,
  FilesSettings,
  FontsSettings,
  TerminalSettings,
  ThreadBehaviourCards,
  ThreadSettings,
} from "@ai-leash/ui/settings";
import { useQuery } from "@tanstack/react-query";
import { useBrowserProgram } from "../../../data/browser";
import { qk } from "../../../data/keys";
import {
  savePreferences,
  setPreferences,
  usePreference,
  usePreferences,
} from "../../../data/preferences";
import { api } from "../../../lib/tauriApi";
import { saveAllowedSites } from "../../browser/saveAllowedSites";
import { COMPOSE_KEYS } from "../composeKeys";

export function ThreadPanelSettings() {
  const values = usePreferences(
    "composeMode",
    "composerMaxRows",
    "transcriptWidth",
    "collapseFinishedTurns",
    "showNewThreadHints",
    "autoResumeOnLimit",
    "pickedWorktrees",
    "sidebarLayout",
    "sidebarTaskThreads",
    "notificationsEnabled",
    "notifyOnComplete",
    "notifyOnFailed",
    "notifyOnUsageLimit",
    "notifyOnPrompts",
    "notificationSound",
    "notifyAttention",
  );
  return (
    <ThreadSettings
      values={values}
      onChange={setPreferences}
      keys={COMPOSE_KEYS}
    />
  );
}

/** The part of the Thread panel the first-run setup shows. */
export function ThreadBehaviour() {
  const values = usePreferences(
    "composeMode",
    "composerMaxRows",
    "transcriptWidth",
    "collapseFinishedTurns",
    "showNewThreadHints",
  );
  return (
    <ThreadBehaviourCards
      values={values}
      onChange={setPreferences}
      keys={COMPOSE_KEYS}
    />
  );
}

export function BoardPanel() {
  return (
    <BoardSettings
      values={usePreferences("boardSort", "boardToolNames")}
      onChange={setPreferences}
    />
  );
}

export function FontsPanel() {
  const { data: fonts, isPending } = useQuery({
    queryKey: qk.systemFonts,
    queryFn: api.listSystemFonts,
    // Installing a font mid-session is rare; a restart picks it up.
    staleTime: Number.POSITIVE_INFINITY,
  });
  const values = usePreferences(
    "uiFontFamily",
    "codeFontFamily",
    "uiFontSize",
    "codeFontSize",
  );
  return (
    <FontsSettings
      fonts={fonts ?? []}
      isLoading={isPending}
      values={values}
      onChange={setPreferences}
    />
  );
}

export function EditorPanel() {
  return (
    <EditorSettings
      values={usePreferences("ideCommand")}
      onChange={setPreferences}
    />
  );
}

export function FilesPanel() {
  return (
    <FilesSettings
      values={usePreferences("htmlOpensAs")}
      onChange={setPreferences}
      watcherExclude={usePreference("watcherExclude") ?? []}
      // The host says which pattern isn't a valid glob.
      onSave={(watcherExclude) => savePreferences({ watcherExclude })}
    />
  );
}

export function TerminalPanel() {
  return (
    <TerminalSettings
      values={usePreferences("terminalScrollbackLines")}
      onChange={setPreferences}
    />
  );
}

export function BrowserPanel() {
  const program = useBrowserProgram();
  const programPath = usePreference("browserProgram");
  const sites = usePreference("browserAllowedSites");
  return (
    <BrowserSettings
      program={program}
      programPath={programPath}
      onProgramPath={(browserProgram) => setPreferences({ browserProgram })}
      sites={sites}
      onSave={saveAllowedSites}
      onClearData={api.browserClearData}
    />
  );
}

export function DebugPanel() {
  return (
    <DebugSettings
      values={usePreferences("debugModeEnabled", "debugShowIds")}
      onChange={setPreferences}
    />
  );
}
