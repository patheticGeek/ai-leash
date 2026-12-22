// The panels over the user's preferences: each reads the ones its view shows
// and saves a change at once.
import {
  DebugSettings,
  EditorSettings,
  FilesSettings,
  FontsSettings,
  TerminalSettings,
  ThreadBehaviourCards,
  ThreadSettings,
} from "@ai-leash/ui/settings";
import { useMutation, useQuery } from "@tanstack/react-query";
import { qk } from "../../../data/keys";
import {
  usePreference,
  usePreferences,
  useSetPreferences,
} from "../../../data/preferences";
import { queryClient } from "../../../lib/queryClient";
import { api } from "../../../lib/tauriApi";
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
  // Its own write, not `useSetPreferences`, so Rust's message for a pattern
  // that isn't a valid glob reaches the field; same scope, so it still lands
  // in order with every other preference write.
  const { mutateAsync } = useMutation({
    mutationKey: ["preferences", "set"],
    scope: { id: "preferences" },
    mutationFn: (watcherExclude: string[]) =>
      api.setPreferences({ watcherExclude }),
    onSuccess: (next) => {
      queryClient.setQueryData(qk.preferences, next);
    },
  });
  return (
    <FilesSettings
      watcherExclude={usePreference("watcherExclude")}
      onSave={async (patterns) => {
        await mutateAsync(patterns);
      }}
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

export function DebugPanel() {
  return (
    <DebugSettings
      values={usePreferences("debugModeEnabled", "debugShowIds")}
      onChange={useSetPreferences()}
    />
  );
}
