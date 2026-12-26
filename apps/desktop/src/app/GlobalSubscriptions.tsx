import { useEffect } from "react";
import { useModelsRefresh } from "../data/agents";
import { useBackendsListener } from "../data/backends";
import { useBgTerminalsListener } from "../data/bgTerminals";
import { useBoardListener } from "../data/board";
import { useSubAgentsListener } from "../data/subAgents";
import { useUsageListener } from "../data/usage";
import { useActionEvents } from "../features/actions/useActions";
import { useBrowserEvents } from "../features/browser/useBrowserEvents";
import { useConnectRequests } from "../features/notifications/useConnectRequests";
import { useNotifications } from "../features/notifications/useNotifications";
import { useGitStatusInvalidator } from "../features/side-panel/tabs/gitStatus";
import { useAgentOpenFile } from "../features/side-panel/tabs/useAgentOpenFile";
import { useFsChangeInvalidator } from "../features/side-panel/tabs/useFsDir";
import { useGitBranchWatchers } from "../lib/useCurrentGitBranch";
import { followHostChanges } from "../store/hostChanges";
import { followPrompts } from "../store/prompts";

// Every app-wide listener, in a component of its own that renders nothing: what
// they subscribe to (the thread list, …) re-renders this, not the whole shell.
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
  // Always on — any thread can ask for a permission or have a question.
  useEffect(followPrompts, []);
  // Always on — keeps every open board and the nav panel's board counts live
  // off `board://changed`.
  useBoardListener();
  // Always on — keeps every open sub-agent list live off `sub_agent://lifecycle`.
  useSubAgentsListener();
  // Always on — keeps every thread's spend (hover card, Sub-agents tab) and
  // Settings > Usage live off `usage://changed`, open or not.
  useUsageListener();
  useBgTerminalsListener();
  // Always on — keeps the backend registry live off `backends://changed`.
  useBackendsListener();
  // Always on — keeps every checkout's Actions list live off `run://status`
  // and `action://defs-changed` (see `useActions.ts`); nothing polls it.
  useActionEvents();
  // Always on — watches every known project's git `HEAD`, not just the
  // ones with a branch label mounted (see its comment).
  useGitBranchWatchers();
  // Always on — a new model shows in every picker.
  useModelsRefresh();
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
