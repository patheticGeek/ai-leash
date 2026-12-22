import { formatDuration } from "@ai-leash/core/text";
import { MetaText } from "@ai-leash/ui/primitives";
import { ChatMessageMetadata } from "@astryxdesign/core/Chat";
import { HStack } from "@astryxdesign/core/HStack";
import { Spinner } from "@astryxdesign/core/Spinner";
import { useEffect, useState } from "react";
import { turnInset } from "./turnInset";

interface WorkingForIndicatorProps {
  // Whether the turn has produced anything visible yet (from `entries`) —
  // before that there's nothing to measure the *progress* of, just the wait
  // for the model to respond at all, so this shows "Waiting" instead of a
  // running clock.
  hasActivity: boolean;
  // Durable, cross-remount turn-start time — see `useGenerating`'s
  // `startedAtMs` (`generatingQuery.ts`).
  replyStartedAt: number | null;
}

// The running turn's metadata line: a spinner and "Working for <time>" /
// "Waiting", ticking its own clock once a second internally rather than the
// parent re-rendering on an interval — so the whole transcript doesn't
// re-render every second while a turn is in flight just to update this one
// line. Only mounted while `sending` (see call site), so the interval
// starts/stops with it for free.
export default function WorkingForIndicator({
  hasActivity,
  replyStartedAt,
}: WorkingForIndicatorProps) {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const interval = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(interval);
  }, []);

  const label =
    hasActivity && replyStartedAt
      ? `Working for ${formatDuration(Math.max(0, Math.round((now - replyStartedAt) / 1000)))}`
      : "Waiting";
  return (
    <ChatMessageMetadata
      xstyle={turnInset.inset}
      footer={
        <HStack gap={2} vAlign="center">
          <Spinner size="sm" aria-label="Working" />
          <MetaText color="secondary">{label}</MetaText>
        </HStack>
      }
    />
  );
}
