import type { ReactNode } from "react";
import { useChatHandle } from "../../hooks/useChatHandle";
import ChatRefChip from "./ChatRefChip";

// An `@chat:<handle>` token in an agent's text (`remarkChatLinks`): the
// chat's chip (`ChatRefChip`, opening it through `openChat`) once the
// handle resolves to one chat (`useChatHandle`), else `fallback`, the token
// as the agent wrote it (text, or inline code): while it's being looked up,
// and for good when no chat or more than one matches.
export default function ChatLinkChip({
  handle,
  fallback,
}: {
  handle: string;
  fallback: ReactNode;
}) {
  const id = useChatHandle(handle);
  return id ? <ChatRefChip id={id} isInline /> : fallback;
}
