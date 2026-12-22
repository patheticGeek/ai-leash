import { type ReactNode, useContext } from "react";
import ThreadMentionChip from "./ThreadMentionChip";
import { ThreadSurfaceContext } from "./threadSurface";

// An `@thread:<handle>` token in an agent's text
// (`remarkThreadMentionTokens`): the thread's chip (`ThreadMentionChip`) once
// the handle resolves to one thread,
// else `fallback`, the token as the agent wrote it (text, or inline code):
// while it's being looked up, and for good when no thread or more than one
// matches.
export default function ThreadMentionTokenChip({
  handle,
  fallback,
}: {
  handle: string;
  fallback: ReactNode;
}) {
  const { ResolveThread, onOpenThread } = useContext(ThreadSurfaceContext);
  return (
    <ResolveThread target={{ kind: "handle", handle }}>
      {(thread) =>
        thread ? (
          <ThreadMentionChip
            source={thread.source}
            onOpen={onOpenThread && (() => onOpenThread(thread.id))}
            isInline
          />
        ) : (
          fallback
        )
      }
    </ResolveThread>
  );
}
