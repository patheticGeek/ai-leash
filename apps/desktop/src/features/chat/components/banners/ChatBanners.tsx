import type { AcpCommandInfo } from "../../../../lib/tauriApi";
import BackgroundCommandsBanner from "./BackgroundCommandsBanner";
import HelpBanner from "./HelpBanner";
import NoVisionBanner from "./NoVisionBanner";
import RateLimitBanner, { type RateLimit } from "./RateLimitBanner";
import SubAgentsBanner from "./SubAgentsBanner";
import TaskLinkBanner from "./TaskLinkBanner";
import TranscriptNotices, {
  type TranscriptNoticesProps,
} from "./TranscriptNotices";

export interface ChatBannersProps {
  sessionId: string | null;
  // The conversation's own notices; omitted for a chat without them.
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
// Last, docked right above the composer: the running sub-agents banner (#26)
// and the agent's running background commands.
export default function ChatBanners({
  sessionId,
  notices,
  rateLimit,
  autoResumeArmed,
  onArmAutoResume,
  onDismissRateLimit,
  helpOpen,
  commands,
  onCloseHelp,
  noVisionModel,
}: ChatBannersProps) {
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
      <TaskLinkBanner sessionId={sessionId} />
      {helpOpen && <HelpBanner commands={commands} onClose={onCloseHelp} />}
      <SubAgentsBanner sessionId={sessionId} />
      <BackgroundCommandsBanner sessionId={sessionId} />
    </>
  );
}
