import { useEffect } from "react";
import { useAcpSessionOptionsListener } from "../data/acpSessionOptions";
import { useBackendModels, useBackendsListener } from "../data/backends";
import { useBgTerminalsListener } from "../data/bgTerminals";
import { useBoardListener } from "../data/board";
import { useQueuedMessagesListener } from "../data/queuedMessages";
import { useSubAgentsListener } from "../data/subAgents";
import { useUsageListener } from "../data/usage";
import { useActionEvents } from "../features/actions/useActions";
import { useBrowserEvents } from "../features/browser/useBrowserEvents";
import { useConnectRequests } from "../features/notifications/useConnectRequests";
import { useNotifications } from "../features/notifications/useNotifications";
import { useGitStatusInvalidator } from "../features/side-panel/tabs/gitStatus";
import { useAgentOpenFile } from "../features/side-panel/tabs/useAgentOpenFile";
import { useFsChangeInvalidator } from "../features/side-panel/tabs/useFsDir";
import {
  useAcpAgentCatalog,
  useAcpCatalogInvalidator,
} from "../lib/acpCatalogQuery";
import { useGitBranchWatchers } from "../lib/useCurrentGitBranch";
import { followHostChanges } from "../store/hostChanges";

// Every app-wide listener and always-warm query, in a component of its own
// that renders nothing: what they subscribe to (the thread list, the
// catalog, each backend's models) re-renders this, not the whole shell.
export default function GlobalSubscriptions() {
  // Always on regardless of which nav panel tab is open — see its comment for
  // why this can't just live inside `FileTree`.
  useFsChangeInvalidator();
  useGitStatusInvalidator();
  // Always on — the agent's `open_file` tool, for whichever thread
  // made the call (see its comment).
  useAgentOpenFile();
  // Always on — what's on screen can change or go by someone else's doing: an
  // agent, or another client of the host.
  useEffect(followHostChanges, []);
  // Always on — keeps every open board and the nav panel's board counts live
  // off `board://changed`.
  useBoardListener();
  // Always on — keeps every open sub-agent list live off `sub_agent://lifecycle`.
  useSubAgentsListener();
  // Always on — keeps every thread's spend (hover card, Sub-agents tab) and
  // Settings > Usage live off `usage://changed`, open or not.
  useUsageListener();
  useBgTerminalsListener();
  // Always on — a queued message goes out whether or not its thread shows.
  useQueuedMessagesListener();
  // Always on — keeps each thread's ACP connection options live off
  // `acp://session-options`.
  useAcpSessionOptionsListener();
  // Always on — keeps the backend registry live off `backends://changed`.
  useBackendsListener();
  // Always on — keeps every checkout's Actions list live off `run://status`
  // and `action://defs-changed` (see `useActions.ts`); nothing polls it.
  useActionEvents();
  // Always on — watches every known project's git `HEAD`, not just the
  // ones with a branch label mounted (see its comment).
  useGitBranchWatchers();
  // Always on — invalidates `useAcpAgentCatalog()` whenever Rust's
  // background refresh (or an on-demand discovery) updates the catalog.
  useAcpCatalogInvalidator();
  // Keeps the catalog query warm here too, not just inside `ThreadView`'s
  // `useThread` (its only other caller) — that one is keyed on
  // `viewEpoch` (see `TabContentHost`), so it fully unmounts and
  // remounts on every thread switch. Without a subscriber that
  // survives the switch, the query would otherwise drop to zero observers
  // between the old thread's unmount and the new one's mount and the
  // picker would flash empty for a tick each time, even though the
  // underlying data itself hasn't changed.
  useAcpAgentCatalog();
  // Same reasoning, for each backend's model list — keeps them warm across
  // thread switches.
  useBackendModels();
  // Always on — reports the threads on screen for desktop notifications and
  // opens the thread a clicked one names.
  useNotifications();
  // Always on — a phone may ask to connect at any time.
  useConnectRequests();
  // Always on — a browser tab's page loads on while it's hidden, and hands
  // the app its shortcuts.
  useBrowserEvents();
  return null;
}
