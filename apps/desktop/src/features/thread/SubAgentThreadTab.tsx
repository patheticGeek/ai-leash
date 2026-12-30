import { useThreadStream } from "@ai-leash/client/threads";
import { isTurnRunning } from "@ai-leash/core/transcript";
import { SubAgentPanel } from "@ai-leash/ui/thread";
import { useSubAgent } from "../../data/subAgents";
import { threadStreams } from "../../data/threadStreams";
import ThreadTranscript from "./containers/ThreadTranscript";

// A sub-agent's own transcript: the very `ThreadTranscript` a top-level
// thread's `ThreadView` renders, off the same kind of stream and with the same
// props and density, so it looks and behaves exactly like the main thread
// minus the composer (grouping, metadata rows, fades, scroll-to-bottom,
// opening at the end, following new output, empty / loading / error states).
// Only Retry is off, since a sub-agent can't re-run a turn. Its status and
// model are a system line pinned at the top, above the scrolling transcript,
// so how it's going stays in view however far down its work runs; what it was
// asked is its tab's title and its first message.
export default function SubAgentThreadTab({
  subThreadId,
}: {
  subThreadId: string;
}) {
  const stream = useThreadStream(threadStreams, subThreadId);
  const { runningSince } = stream.info;
  // By its own id: it may be a side thread's, not the open thread's.
  const task = useSubAgent(subThreadId);
  const model = task?.model
    ? `${task.model}${task.effort ? ` (${task.effort})` : ""}`
    : null;
  return (
    <SubAgentPanel
      status={task?.status ?? "done"}
      model={model}
      worktree={task?.worktree}
      transcript={
        <ThreadTranscript
          cacheKey={subThreadId}
          entries={stream.entries}
          older={stream.older}
          historyLoaded={stream.isLoaded}
          historyError={stream.loadError}
          onReloadHistory={stream.reload}
          sending={isTurnRunning(stream)}
          allowRetry={false}
          replyStartedAt={
            runningSince === undefined ? null : runningSince * 1000
          }
        />
      }
    />
  );
}
