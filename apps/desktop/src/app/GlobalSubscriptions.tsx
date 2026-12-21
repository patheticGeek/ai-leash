import { useAcpSessionOptionsListener } from "../data/acpSessionOptions";
import { useBackendModels, useBackendsListener } from "../data/backends";
import { useBgTerminalsListener } from "../data/bgTerminals";
import { useBoardListener } from "../data/board";
import { useConversationsListener } from "../data/conversations";
import { useSubAgentsListener } from "../data/subAgents";
import { useUsageListener } from "../data/usage";
import { useActionEvents } from "../features/actions/useActions";
import { useNotifications } from "../features/notifications/useNotifications";
import { useGitStatusInvalidator } from "../features/sidebar/tabs/gitStatus";
import { useAgentOpenFile } from "../features/sidebar/tabs/useAgentOpenFile";
import { useFsChangeInvalidator } from "../features/sidebar/tabs/useFsDir";
import {
  useAcpAgentCatalog,
  useAcpCatalogInvalidator,
} from "../lib/acpCatalogQuery";
import { useGeneratingListener } from "../lib/generatingQuery";
import { useGitBranchWatchers } from "../lib/useCurrentGitBranch";
import { useTauriEvent } from "../lib/useTauriEvent";
import { useAppStore } from "../store";

// Every app-wide listener and always-warm query, in a component of its own
// that renders nothing: what they subscribe to (the conversation list, the
// catalog, each backend's models) re-renders this, not the whole shell.
export default function GlobalSubscriptions() {
  // Always on regardless of which sidebar tab is open — see its comment for
  // why this can't just live inside `FileTree`.
  useFsChangeInvalidator();
  useGitStatusInvalidator();
  // Always on — the agent's `open_file` tool, for whichever conversation
  // made the call (see its comment).
  useAgentOpenFile();
  // Always on regardless of which conversation is open — see its comment
  // for why a single top-level listener replaces what used to be a
  // per-session one.
  useGeneratingListener();
  // Always on — keeps the conversation list query live off the backend's
  // `conversation://changed` event (see its comment).
  useConversationsListener();
  // Always on — an agent tied a chat without a project to one
  // (`attach_to_project`): the sidebar moves it, and if it's the chat shown,
  // its project becomes the open one.
  useTauriEvent<{
    conversationId: string;
    projectRoot: string;
    projectId: string;
  }>("conversation://attached", (attached) => {
    void useAppStore.getState().handleConversationAttached(attached);
  });
  // Always on — keeps every open board and the sidebar's board counts live
  // off `board://changed`.
  useBoardListener();
  // Always on — keeps every open sub-agent list live off `agent://lifecycle`.
  useSubAgentsListener();
  // Always on — keeps every chat's spend (hover card, Sub agents tab) and
  // Settings > Usage live off `usage://changed`, open or not.
  useUsageListener();
  useBgTerminalsListener();
  // Always on — keeps each conversation's ACP connection options live off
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
  // Keeps the catalog query warm here too, not just inside `ChatPanel`'s
  // `useChatSession` (its only other caller) — that one is keyed on
  // `viewEpoch` (see `TabContentHost`), so it fully unmounts and
  // remounts on every conversation switch. Without a subscriber that
  // survives the switch, the query would otherwise drop to zero observers
  // between the old conversation's unmount and the new one's mount and the
  // picker would flash empty for a tick each time, even though the
  // underlying data itself hasn't changed.
  useAcpAgentCatalog();
  // Same reasoning, for each backend's model list — keeps them warm across
  // conversation switches.
  useBackendModels();
  // Always on — reports the chats on screen for desktop notifications and
  // opens the chat a clicked one names.
  useNotifications();
  return null;
}
