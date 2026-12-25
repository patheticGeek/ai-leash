import type { AcpCommandInfo } from "@ai-leash/core/types";
import type { ReactNode } from "react";
import HelpBanner from "./HelpBanner";
import NoVisionBanner from "./NoVisionBanner";
import RateLimitBanner from "./RateLimitBanner";
import TranscriptNotices, {
  type TranscriptNoticesProps,
} from "./TranscriptNotices";
import type { RateLimit } from "./useRateLimitText";

export interface ThreadBannersProps {
  // The thread's own notices; omitted for one without them.
  notices?: TranscriptNoticesProps;
  rateLimit: RateLimit | null;
  autoResumeArmed: boolean;
  onArmAutoResume: () => void;
  onAlreadyReset: () => void;
  onDismissRateLimit: () => void;
  helpOpen: boolean;
  commands: AcpCommandInfo[];
  onCloseHelp: () => void;
  // Images are attached and this model can't see them.
  noVisionModel?: string | null;
  // What runs under this thread (`RunningBanner`), docked last.
  running?: ReactNode;
}

// Every notice above the composer, in one stack ordered by severity, top to
// bottom: errors (provider error, failed restore), then warnings (history
// not shared, a model that can't see the attached images, the agent's usage
// limit), then info (task link, "/help"). The
// Banner's `status` is the severity: error = something broke, warning =
// needs a decision, info = state you can change. The theme backs banner
// frames with the solid card surface, so they read over the transcript.
// Last, docked right above the composer: what runs under this thread
// (`running`), its sub-agents and background terminals, in one expandable
// banner.
export default function ThreadBanners({
  notices,
  rateLimit,
  autoResumeArmed,
  onArmAutoResume,
  onAlreadyReset,
  onDismissRateLimit,
  helpOpen,
  commands,
  onCloseHelp,
  noVisionModel,
  running,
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
          actions={{
            onArmAutoResume,
            onAlreadyReset,
            onDismiss: onDismissRateLimit,
          }}
        />
      )}
      {helpOpen && <HelpBanner commands={commands} onClose={onCloseHelp} />}
      {running}
    </>
  );
}
