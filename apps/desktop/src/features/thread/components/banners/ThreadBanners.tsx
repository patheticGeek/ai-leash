import type { AcpCommandInfo } from "../../../../lib/tauriApi";
import HelpBanner from "./HelpBanner";
import NoVisionBanner from "./NoVisionBanner";
import RateLimitBanner, { type RateLimit } from "./RateLimitBanner";
import RunningBanner from "./RunningBanner";
import TranscriptNotices, {
  type TranscriptNoticesProps,
} from "./TranscriptNotices";

export interface ThreadBannersProps {
  threadId: string | null;
  // The thread's own notices; omitted for a thread without them.
  notices?: TranscriptNoticesProps;
  rateLimit: RateLimit | null;
  autoResumeArmed: boolean;
  onArmAutoResume: () => void;
  onDismissRateLimit: () => void;
  helpOpen: boolean;
  commands: AcpCommandInfo[];
  onCloseHelp: () => void;
  // Images are attached and this model can't see them.
  noVisionModel?: string | null;
}

// Every notice above the composer, in one stack ordered by severity, top to
// bottom: errors (provider error, failed restore), then warnings (history
// not shared, a model that can't see the attached images, the agent's usage
// limit), then info (task link, "/help"). The
// Banner's `status` is the severity: error = something broke, warning =
// needs a decision, info = state you can change. The theme backs banner
// frames with the solid card surface, so they read over the transcript.
// Last, docked right above the composer: what runs under this thread, its
// sub-agents and background terminals, in one expandable banner.
export default function ThreadBanners({
  threadId,
  notices,
  rateLimit,
  autoResumeArmed,
  onArmAutoResume,
  onDismissRateLimit,
  helpOpen,
  commands,
  onCloseHelp,
  noVisionModel,
}: ThreadBannersProps) {
  return (
    <>
      {notices && <TranscriptNotices {...notices} severity="error" />}
      {notices && <TranscriptNotices {...notices} severity="warning" />}
      {noVisionModel && <NoVisionBanner model={noVisionModel} />}
      {rateLimit && (
        <RateLimitBanner
          rateLimit={rateLimit}
          autoResumeArmed={autoResumeArmed}
          onArmAutoResume={onArmAutoResume}
          onDismiss={onDismissRateLimit}
        />
      )}
      {helpOpen && <HelpBanner commands={commands} onClose={onCloseHelp} />}
      <RunningBanner threadId={threadId} />
    </>
  );
}
