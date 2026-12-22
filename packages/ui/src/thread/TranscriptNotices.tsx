import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";

export interface TranscriptNoticesProps {
  // A provider/agent error from the last send — HTTP failures, a lost
  // connection, an agent process that died mid-turn all arrive here.
  threadError: string | null;
  onDismissThreadError: () => void;
  onContinue?: () => void;
  acpRestoreFailed: string | null;
  onRetryAcpSession: () => void;
  // True when the connected ACP agent has no way to pick up this
  // thread's prior history (no `session/load` resume available) —
  // distinct from `acpRestoreFailed` (a resume was *attempted* and failed);
  // this is "never even had one to try." See `thread://{threadId}/acp_history_truncated`.
  acpHistoryTruncated: boolean;
  acpAgentLabel: string | null;
}

// The thread's own notices — provider error, failed ACP session
// restore, and the "this agent can't resume history" heads-up — as stock
// `Banner`s in the composer's banner stack (`ThreadBanners`). The stack runs
// errors → warnings → info, so it renders this twice: once for the errors
// (`severity="error"`) at the very top, once for the warning after them.
// Top-level-thread-only — a sub-agent's transcript has none.
export default function TranscriptNotices({
  severity,
  threadError,
  onDismissThreadError,
  onContinue,
  acpRestoreFailed,
  onRetryAcpSession,
  acpHistoryTruncated,
  acpAgentLabel,
}: TranscriptNoticesProps & { severity: "error" | "warning" }) {
  if (severity === "warning") {
    return (
      acpHistoryTruncated && (
        <Banner
          status="warning"
          collapsible={false}
          isDismissable
          dismissLabel="Dismiss"
          title="Earlier history not shared"
          description={`${acpAgentLabel ?? "This agent"} doesn't support resuming a previous session, so this thread's earlier history won't be visible to it.`}
        />
      )
    );
  }
  return (
    <>
      {threadError && (
        <Banner
          // A dismissed Banner hides itself; keyed on the text so the next,
          // different error shows again.
          key={threadError}
          status="error"
          collapsible={false}
          isDismissable
          dismissLabel="Dismiss"
          onDismiss={onDismissThreadError}
          title="Error"
          description={threadError}
          endContent={
            onContinue && (
              <Button
                variant="primary"
                size="sm"
                label="Continue"
                onClick={onContinue}
              />
            )
          }
        />
      )}
      {acpRestoreFailed && (
        <Banner
          status="error"
          collapsible={false}
          title="Couldn't restore the agent session"
          description={`${acpRestoreFailed}. This agent no longer remembers this thread.`}
          endContent={
            <Button
              variant="primary"
              size="sm"
              label="Start a new agent session"
              onClick={onRetryAcpSession}
            />
          }
        />
      )}
    </>
  );
}
