import { hiddenSteps, type PanelEntry } from "@ai-leash/core/transcript";
import { ChatToolCalls } from "@astryxdesign/core/Chat";
import { Icon } from "@astryxdesign/core/Icon";
import { Link } from "@astryxdesign/core/Link";
import { colorVars, spacingVars } from "@astryxdesign/core/theme/tokens.stylex";
import { VStack } from "@astryxdesign/core/VStack";
import * as stylex from "@stylexjs/stylex";
import { ChevronDown, ChevronUp } from "lucide-react";
import { memo, useContext, useState } from "react";
import { TouchPromptsContext } from "./promptContext";
import { toolCallFor } from "./toolCalls";
import { rowIcon, turnInset } from "./turnInset";
import { transcriptControl, transcriptToolRows } from "./useTranscriptKeys";

const styles = stylex.create({
  // The rows stack like `ChatToolCalls`' own expanded list: no gap between
  // rows.
  // Stretched to the message column (which aligns its children to the
  // start): sized to its content instead, a row's `ChatToolCalls` cap
  // (`maxWidth: 100%`) would be a share of this stack, so a long terminal
  // or action line widened both and ran past the column's edge.
  group: {
    alignSelf: "stretch",
    minWidth: 0,
  },
  toggle: { alignSelf: "flex-start" },
  // The link wraps its children in one text box: the icon is kept on the
  // label's line in a flex row of its own.
  label: {
    display: "inline-flex",
    alignItems: "center",
    gap: spacingVars["--spacing-0-5"],
  },
  showMore: {
    display: "flex",
    color: {
      default: colorVars["--color-text-secondary"],
      ":hover": colorVars["--color-text-primary"],
    },
    textDecoration: "none",
  },
  // With a finger, a small button's height instead of the line's.
  touchShowMore: {
    alignItems: "center",
    minHeight: spacingVars["--spacing-8"],
  },
});

interface ActivityGroupProps {
  /** This run of consecutive thinking/tool entries, in order. */
  steps: PanelEntry[];
  /** What each is known by: its index in the transcript's `entries`, less the
   * older ones put before it since. */
  indices: number[];
  /** Whether the run's last step is the transcript's last entry. */
  endsTranscript: boolean;
  /** What the running turn is doing now: never hides any of it. */
  isLive?: boolean;
}

// A run of consecutive thinking/tool entries (`groupActivity`): one
// `ChatToolCalls` row per step. A run of `GROUP_MIN` or more is collapsed to
// just the latest step, with a muted "Show N more" button under it that
// lists the earlier ones above it and turns into "Show less"; a shorter run
// shows all its rows and no button (`hiddenSteps`). It never opens on its
// own, even while the run is still growing. The rows and the button sit on
// the turn's left edge (`turnInset`). Its parent keys it on the run's first
// index, which stays stable as long as `entries` only ever grows (it does),
// so the expanded state can live here.
function ActivityGroup({
  steps,
  indices,
  endsTranscript,
  isLive = false,
}: ActivityGroupProps) {
  const isTouch = useContext(TouchPromptsContext);
  const [isExpanded, setIsExpanded] = useState(false);
  const last = steps.length - 1;
  const hidden = isLive ? 0 : hiddenSteps(steps.length);
  const from = hidden > 0 && !isExpanded ? last : 0;
  return (
    <VStack xstyle={styles.group}>
      {steps.slice(from).map((step, n) => {
        const k = from + n;
        const i = indices[k];
        const call = toolCallFor(step, i, endsTranscript && k === last);
        return call ? (
          <ChatToolCalls
            {...transcriptToolRows}
            key={i}
            calls={[call]}
            xstyle={[turnInset.inset, turnInset.fullWidth, turnInset.row]}
          />
        ) : null;
      })}
      {hidden > 0 && (
        <VStack xstyle={[turnInset.inset, styles.toggle]}>
          <Link
            {...transcriptControl}
            type="supporting"
            color="secondary"
            aria-expanded={isExpanded}
            onClick={() => setIsExpanded((v) => !v)}
            xstyle={[
              styles.showMore,
              isTouch ? styles.touchShowMore : rowIcon.inLine,
            ]}
          >
            <span {...stylex.props(styles.label)}>
              {isExpanded ? "Show less" : `Show ${hidden} more`}
              <Icon icon={isExpanded ? ChevronUp : ChevronDown} size="sm" />
            </span>
          </Link>
        </VStack>
      )}
    </VStack>
  );
}

// Its `steps` and `indices` are new arrays on every render of the
// transcript: re-render only when one of its own entries (or whether its last
// one ends the transcript, which decides "Thinking…") actually changed.
function sameRun(prev: ActivityGroupProps, next: ActivityGroupProps) {
  if (prev.steps.length !== next.steps.length) return false;
  if (prev.endsTranscript !== next.endsTranscript) return false;
  if (prev.isLive !== next.isLive) return false;
  return next.steps.every(
    (step, n) => prev.steps[n] === step && prev.indices[n] === next.indices[n],
  );
}

export default memo(ActivityGroup, sameRun);
