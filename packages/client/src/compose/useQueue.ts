import type { HostApi, QueueItem } from "@ai-leash/core/host";
import { useEffect, useState } from "react";

const NONE: readonly QueueItem[] = [];

/** What waits in a thread for its turn to end, kept as the host has it. None
 * until it's known, and what there was while the host can't be reached. */
export function useQueue(
  host: HostApi,
  threadId: string,
  { isOn = true }: { isOn?: boolean } = {},
): readonly QueueItem[] {
  const [queue, setQueue] = useState(NONE);
  useEffect(() => {
    if (!isOn) return;
    let isStale = false;
    // One that comes while the list is read is newer than that.
    let heard = 0;
    const read = () => {
      const before = heard;
      host.compose.listQueue(threadId).then(
        (messages) => {
          if (!isStale && heard === before) setQueue(messages);
        },
        () => {},
      );
    };
    const subscription = host.compose.subscribeQueue(
      threadId,
      (messages) => {
        heard += 1;
        if (!isStale) setQueue(messages);
      },
      read,
    );
    subscription.ready.then(read, () => {});
    return () => {
      isStale = true;
      subscription.close();
    };
  }, [host, threadId, isOn]);
  return isOn ? queue : NONE;
}
