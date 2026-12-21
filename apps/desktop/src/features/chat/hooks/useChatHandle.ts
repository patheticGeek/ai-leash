import { useConversations, useConversationsLoaded } from "@/data/conversations";
import { useSubAgentByHandle } from "@/data/subAgents";
import { chatIdsForHandle } from "@/lib/chatLinks";
import { useAppStore } from "@/store";

// The full id of the chat an agent reply's `@chat:<handle>` names, as the
// backend resolves a handle (`messaging::readable`): a listed chat (any
// project's, or a side chat open in a tab) whose id starts with it, else a
// sub-agent's (`useSubAgentByHandle`, asked only once the list has loaded
// without a match). `null` when nothing matches or more than one chat does,
// so the token stays as written; `undefined` while that's still unknown.
export function useChatHandle(handle: string): string | null | undefined {
  const conversations = useConversations();
  const isLoaded = useConversationsLoaded();
  const chatTabs = useAppStore((s) => s.chatTabs);
  const panelTabs = useAppStore((s) => s.panelTabs);
  const sideChats = [...chatTabs, ...panelTabs].flatMap((t) =>
    t.kind === "sidechat" && t.sideSessionId ? [t.sideSessionId] : [],
  );
  const matches = chatIdsForHandle(handle, [
    ...conversations.map((c) => c.id),
    ...sideChats,
  ]);
  const subAgent = useSubAgentByHandle(
    handle,
    isLoaded && matches.length === 0,
  );
  if (matches.length === 1) return matches[0];
  if (matches.length > 1) return null;
  if (!isLoaded || subAgent === undefined) return undefined;
  return subAgent?.subSessionId ?? null;
}
