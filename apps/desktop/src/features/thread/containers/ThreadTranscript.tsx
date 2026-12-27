import {
  type ThreadTranscriptProps,
  ThreadTranscript as ThreadTranscriptView,
} from "@ai-leash/ui/thread";
import { usePreference } from "@/data/preferences";
import { useThreadSurface } from "./useThreadSurface";

// The transcript (`@ai-leash/ui/thread`) with the user's preferences and
// this app's `ThreadSurface`; its entries come from whoever renders it
// (`ThreadView` from the thread's stream, `SubAgentThreadTab` from the store).
export default function ThreadTranscript(
  props: Omit<
    ThreadTranscriptProps,
    "width" | "collapseFinishedTurns" | "surface"
  >,
) {
  return (
    <ThreadTranscriptView
      {...props}
      width={usePreference("transcriptWidth")}
      collapseFinishedTurns={usePreference("collapseFinishedTurns")}
      surface={useThreadSurface(props.cacheKey)}
    />
  );
}
