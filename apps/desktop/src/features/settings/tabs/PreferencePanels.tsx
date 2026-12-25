// The panels over the user's preferences: each reads the ones its view shows
// and saves a change at once.
import {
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
import { useBrowserSupported } from "../../../data/browser";
import { qk } from "../../../data/keys";
import {
  usePreference,
  usePreferences,
  useSavePreferences,
  useSetPreferences,
} from "../../../data/preferences";
import { api } from "../../../lib/tauriApi";
import { useSaveAllowedSites } from "../../browser/useSaveAllowedSites";
import { COMPOSE_KEYS } from "../composeKeys";

export function ThreadPanelSettings() {
  const values = usePreferences(
    "composeMode",
    "composerMaxRows",
    "transcriptWidth",
    "collapseFinishedTurns",
    "showNewThreadHints",
    "autoResumeOnLimit",
    "sidebarLayout",
    "sidebarTaskThreads",
    "notificationsEnabled",
    "notifyOnComplete",
    "notifyOnAsk",
    "notifyOnPermission",
    "notifyOnError",
    "notificationSound",
    "notifyAttention",
  );
  return (
    <ThreadSettings
      values={values}
      onChange={useSetPreferences()}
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
      onChange={useSetPreferences()}
      keys={COMPOSE_KEYS}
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
      onChange={useSetPreferences()}
    />
  );
}

export function EditorPanel() {
  return (
    <EditorSettings
      values={usePreferences("ideCommand")}
      onChange={useSetPreferences()}
    />
  );
}

export function FilesPanel() {
  const save = useSavePreferences();
  return (
    <FilesSettings
      watcherExclude={usePreference("watcherExclude")}
      onSave={(watcherExclude) => save({ watcherExclude })}
    />
  );
}

export function TerminalPanel() {
  return (
    <TerminalSettings
      values={usePreferences("terminalScrollbackLines")}
      onChange={useSetPreferences()}
    />
  );
}

export function BrowserPanel() {
  const isSupported = useBrowserSupported();
  const sites = usePreference("browserAllowedSites");
  const onSave = useSaveAllowedSites();
  if (isSupported === undefined) return null;
  return (
    <BrowserSettings
      isSupported={isSupported}
      sites={sites}
      onSave={onSave}
      onClearData={api.browserClearData}
    />
  );
}

export function DebugPanel() {
  return (
    <DebugSettings
      values={usePreferences("debugModeEnabled", "debugShowIds")}
      onChange={useSetPreferences()}
    />
  );
}
