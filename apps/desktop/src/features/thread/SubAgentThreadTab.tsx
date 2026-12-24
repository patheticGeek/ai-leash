import { SubAgentPanel, useTurnDurations } from "@ai-leash/ui/thread";
import { useEffect, useState } from "react";
import { useSubAgent } from "../../data/subAgents";
import { useAppStore } from "../../store";
import ThreadTranscript from "./containers/ThreadTranscript";
import { syncSubAgentTranscript } from "./subAgentTranscript";

// A sub-agent's own transcript: the very `ThreadTranscript` a top-level
// thread's `ThreadView` renders, with the same props and density, so
// it looks and behaves exactly like the main thread minus the composer
// (grouping, metadata rows, fades, scroll-to-bottom, opening at the end,
// following new output, empty / loading / error states). Only Retry is off,
// since a sub-agent can't re-run a turn. Its status and model are a system
// line pinned at the top, above the scrolling transcript, so how it's going
// stays in view however far down its work runs; what it was asked is its
// tab's title and its first message.
export default function SubAgentThreadTab({
  subThreadId,
}: {
  subThreadId: string;
}) {
  const entries = useAppStore((s) => s.subAgentThreads[subThreadId]) ?? [];
  // By its own id: it may be a side thread's, not the open thread's.
  const task = useSubAgent(subThreadId, true);

  // The saved transcript is the source of truth for what a sub-agent was
  // asked to do and how it ended: neither its first message nor the final one
  // written for a run that failed or gave no reply is sent as an event. So
  // it's read on mount and whenever the status changes (which comes from the
  // lifecycle-driven `useSubAgent` query, so a change can't be missed), and
  // over and over while it runs with nothing following its events.
  const status = task?.status;
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `attempt` is trigger-only — bumping it re-runs the load for the transcript's Try again
  useEffect(() => {
    setLoadError(null);
    return syncSubAgentTranscript(subThreadId, status, (error) => {
      setLoadError(error);
      setLoaded(true);
    });
  }, [subThreadId, status, attempt]);

  const running = status === "running";
  // "Worked for" times the way `ThreadView` keeps them: from disk for
  // finished turns, frozen from the run's start when it finishes live.
  const turnDurations = useTurnDurations(
    entries,
    running,
    running ? (task?.startedAt ?? null) : null,
    task?.endedAt ?? null,
  );
  const model = task?.model
    ? `${task.model}${task.effort ? ` (${task.effort})` : ""}`
    : null;
  return (
    <SubAgentPanel
      status={task?.status ?? "done"}
      model={model}
      transcript={
        <ThreadTranscript
          cacheKey={subThreadId}
          entries={entries}
          // Live events can fill a running sub-agent's thread before its
          // saved transcript loads; only an empty one waits on the load.
          historyLoaded={loaded || entries.length > 0}
          historyError={entries.length > 0 ? null : loadError}
          onReloadHistory={() => {
            setLoaded(false);
            setAttempt((n) => n + 1);
          }}
          sending={running}
          allowRetry={false}
          turnDurations={turnDurations}
          replyStartedAt={running ? (task?.startedAt ?? null) : null}
        />
      }
    />
  );
}
