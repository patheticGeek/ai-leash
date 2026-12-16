import type { AcpCommandInfo, RateLimit } from "../../../../lib/tauriApi";
import HelpBanner from "./HelpBanner";
import NoVisionBanner from "./NoVisionBanner";
import SubAgentsBanner from "./SubAgentsBanner";
import TaskLinkBanner from "./TaskLinkBanner";
import TranscriptNotices, {
  type TranscriptNoticesProps,
} from "./TranscriptNotices";
import UsageLimitBanner from "./UsageLimitBanner";

export interface ChatBannersProps {
  sessionId: string | null;
  // The conversation's own notices; omitted for a chat without them.
  notices?: TranscriptNoticesProps;
  // This chat's usage limit and, in a project chat, its followed task
  // chats' on other agents; the callbacks take the limit's own sessionId.
  rateLimits: RateLimit[];
  onArmAutoResume: (sessionId: string) => void;
  onDismissRateLimit: (sessionId: string) => void;
  helpOpen: boolean;
  commands: AcpCommandInfo[];
  onCloseHelp: () => void;
  // Images are attached and this model can't see them.
  noVisionModel?: string | null;
}

// Every notice above the composer, in one stack ordered by severity, top to
// bottom: errors (provider error, failed restore), then warnings (history
// not shared, a model that can't see the attached images, usage limits),
// then info (task link, "/help"). The
// Banner's `status` is the severity: error = something broke, warning =
// needs a decision, info = state you can change. The theme backs banner
// frames with the solid card surface, so they read over the transcript.
// Last, docked right above the composer: the running sub-agents banner (#26).
export default function ChatBanners({
  sessionId,
  notices,
  rateLimits,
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
      {rateLimits.map((rateLimit) => (
        <UsageLimitBanner
          key={rateLimit.sessionId}
          rateLimit={rateLimit}
          chatSessionId={sessionId}
          onArmAutoResume={() => onArmAutoResume(rateLimit.sessionId)}
          onDismiss={() => onDismissRateLimit(rateLimit.sessionId)}
        />
      ))}
      <TaskLinkBanner sessionId={sessionId} />
      {helpOpen && <HelpBanner commands={commands} onClose={onCloseHelp} />}
      <SubAgentsBanner sessionId={sessionId} />
    </>
  );
}
