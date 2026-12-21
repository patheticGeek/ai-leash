import type { ReactNode } from "react";
import { useThreadHandle } from "../../hooks/useThreadHandle";
import ThreadMentionChip from "./ThreadMentionChip";

// An `@thread:<handle>` token in an agent's text (`remarkThreadMentionTokens`): the
// thread's chip (`ThreadMentionChip`, opening it through `showThread`) once the
// handle resolves to one thread (`useThreadHandle`), else `fallback`, the token
// as the agent wrote it (text, or inline code): while it's being looked up,
// and for good when no thread or more than one matches.
export default function ThreadMentionTokenChip({
  handle,
  fallback,
}: {
  handle: string;
  fallback: ReactNode;
}) {
  const id = useThreadHandle(handle);
  return id ? <ThreadMentionChip id={id} isInline /> : fallback;
}
