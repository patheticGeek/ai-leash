import { createContext, useContext } from "react";
import {
  useConversation,
  useConversationsLoaded,
} from "../../../data/conversations";
import { useSubAgent } from "../../../data/subAgents";
import { chatSourceLabel, projectName } from "../../../lib/chatSource";
import { tabTitle, useAppStore } from "../../../store";

// The project of the chat whose transcript is on screen (`ChatPanel`'s
// `projectRoot`; `null` for a projectless chat), so a chat it names from
// another project can say which. Without a provider (a sub-agent's
// transcript tab), the open chat's project.
export const TranscriptProjectContext = createContext<
  string | null | undefined
>(undefined);

export function useTranscriptProjectRoot(): string | null {
  const provided = useContext(TranscriptProjectContext);
  const active = useAppStore((s) => s.projectRoot);
  return provided === undefined ? active : provided;
}

export interface ChatSource {
  /** The chat's name: "Task 42 · Fix login", "Project chat", its title, a
   * side chat's tab title, a sub-agent's description (its tab's title);
   * "deleted chat" once it's gone, "another chat" for no id. */
  label: string;
  /** For a sub-agent, the chat that spawned it, named the same way. */
  subAgentOf?: string;
  /** Its project's name (or "No project"), only when it isn't the
   * transcript's own project. */
  project?: string;
  /** `loading` until the chat list has come in once. */
  status: "found" | "deleted" | "loading";
}

// How a chat another one points at is named (the sender of a message, a
// referenced chat's chip): any listed chat, a side chat open in a tab (its
// row is hidden, so it isn't listed), or a sub-agent (hidden too), looked
// up by its id once the list has loaded without it (`useSubAgent`), with
// its parent's name and project. See `chatSourceLabel`.
export function useChatSource(id: string | null | undefined): ChatSource {
  const conversation = useConversation(id);
  const isLoaded = useConversationsLoaded();
  const sideTab = useAppStore((s) =>
    id
      ? [...s.chatTabs, ...s.panelTabs].find(
          (t) => t.kind === "sidechat" && t.sideSessionId === id,
        )
      : undefined,
  );
  const subAgent = useSubAgent(id, isLoaded && !conversation && !sideTab);
  const parent = useConversation(subAgent?.parentSessionId);
  const recentProjects = useAppStore((s) => s.recentProjects);
  const currentRoot = useTranscriptProjectRoot();
  if (!id) return { label: "another chat", status: "deleted" };
  // Its project when it isn't the transcript's.
  const where = (root: string | null) =>
    root === currentRoot ? {} : { project: projectName(root, recentProjects) };
  if (conversation) {
    return {
      label: chatSourceLabel(conversation),
      ...where(conversation.projectRoot),
      status: "found",
    };
  }
  if (sideTab) return { label: tabTitle(sideTab), status: "found" };
  if (!isLoaded || subAgent === undefined) {
    return { label: "Chat", status: "loading" };
  }
  if (subAgent) {
    return {
      label: subAgent.description || "Sub-agent",
      subAgentOf: parent ? chatSourceLabel(parent) : "another chat",
      // A sub-agent is in its parent's project.
      ...(parent ? where(parent.projectRoot) : {}),
      status: "found",
    };
  }
  return { label: "deleted chat", status: "deleted" };
}

// The chat's name with its project, when that's another one:
// "Task 12 · Fix login · other-project".
export function chatSourceText({ label, project }: ChatSource): string {
  return project ? `${label} · ${project}` : label;
}
