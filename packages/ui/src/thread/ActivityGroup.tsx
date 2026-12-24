import { hiddenSteps, type PanelEntry } from "@ai-leash/core/transcript";
import { Button } from "@astryxdesign/core/Button";
import { ChatToolCalls } from "@astryxdesign/core/Chat";
import { Icon } from "@astryxdesign/core/Icon";
import {
  colorVars,
  spacingVars,
  typeScaleVars,
} from "@astryxdesign/core/theme/tokens.stylex";
import { VStack } from "@astryxdesign/core/VStack";
import * as stylex from "@stylexjs/stylex";
import { ChevronDown, ChevronUp } from "lucide-react";
import { memo, useState } from "react";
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
  // Muted like the nav panel's "More projects"/"Show all" (`showMore` in
  // `NavPanel.tsx`): secondary text, primary on hover, supporting size.
  showMore: {
    color: {
      default: colorVars["--color-text-secondary"],
      ":hover": colorVars["--color-text-primary"],
    },
    fontSize: typeScaleVars["--text-supporting-size"],
    // Its text starts where the rows' names do: past their icon and its gap,
    // less the button's own padding.
    marginInlineStart: `calc(${spacingVars["--spacing-4"]} + ${spacingVars["--spacing-1-5"]} - ${spacingVars["--spacing-3"]})`,
  },
});

interface ActivityGroupProps {
  /** This run of consecutive thinking/tool entries, in order. */
  steps: PanelEntry[];
  /** Their indices in the transcript's `entries`. */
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
          <Button
            {...transcriptControl}
            variant="ghost"
            size="sm"
            label={isExpanded ? "Show less" : `Show ${hidden} more`}
            aria-expanded={isExpanded}
            endContent={
              <Icon icon={isExpanded ? ChevronUp : ChevronDown} size="sm" />
            }
            onClick={() => setIsExpanded((v) => !v)}
            xstyle={[rowIcon.inLine, styles.showMore]}
          />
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
