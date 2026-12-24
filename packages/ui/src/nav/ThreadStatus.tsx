// What a thread is doing, as its nav panel row (or its project's
// row) shows it: the working status at the row's end and the amber "needs
// you" icon at its start.

import { formatDuration, formatRelativeAge } from "@ai-leash/core/text";
import {
  type ThreadActivity,
  type ThreadAttentionKind,
  threadWork,
} from "@ai-leash/core/workspace";
import { Icon } from "@astryxdesign/core/Icon";
import { Spinner } from "@astryxdesign/core/Spinner";
import { HStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import {
  colorVars,
  spacingVars,
  textSizeVars,
} from "@astryxdesign/core/theme/tokens.stylex";
import * as stylex from "@stylexjs/stylex";
import { QuestionMark, ShieldAlert } from "lucide-react";
import { useMinuteNow, useSecondNow } from "./clock";
import { toneStyles } from "./tones";

const styles = stylex.create({
  // A row's status at its end: the working timer or the last reply's age.
  // Never shrinks, so it stays on one line and only the title gives way. One
  // type-scale step (12px) below the title, set here rather than left to
  // `--text-supporting-size` so it holds outside a side-nav-section too.
  rowStatus: {
    flexShrink: 0,
    fontSize: textSizeVars["--font-size-sm"],
  },
  // The working timer, in the theme's blue (its accent is neutral, so
  // `color="accent"` would be white).
  working: { color: colorVars["--color-text-blue"] },
  attention: { flexShrink: 0, display: "inline-flex" },
  // A nested side-nav row is indented one `--spacing-6` step, the width of
  // the parent's icon plus the row's gap (16px + `--spacing-2`); pulling the
  // icon back by that puts it in the indent, under the folder icon, and
  // leaves the title where it was.
  attentionInIndent: {
    marginInlineStart: `calc(-1 * ${spacingVars["--spacing-6"]})`,
  },
});

// How long the turn has been running, in blue (the row's only working
// indicator). Only this label re-renders each second.
function RunningTime({ startedAtMs }: { startedAtMs: number }) {
  const now = useSecondNow();
  return (
    <Text
      type="supporting"
      textWrap="nowrap"
      hasTabularNumbers
      xstyle={[styles.rowStatus, styles.working]}
    >
      {formatDuration(Math.max(0, now - startedAtMs) / 1000)}
    </Text>
  );
}

// How long ago the agent last replied ("5m", "2h", "3d"), where an idle row
// would show the working timer: the timer's size, in the muted tone.
function ReplyAge({ lastReplyAt }: { lastReplyAt: number }) {
  const now = useMinuteNow();
  return (
    <Text
      type="supporting"
      textWrap="nowrap"
      hasTabularNumbers
      xstyle={[styles.rowStatus, toneStyles.muted]}
    >
      {formatRelativeAge(now / 1000 - lastReplyAt)}
    </Text>
  );
}

// One status at a time (`threadWork`): the timer while a turn runs; else a
// spinner while its sub-agents or background terminals still run; else the last
// reply's age, for a thread's row (a
// project's passes none: its board isn't a thread to catch up on).
export function ThreadStatus({
  activity,
  lastReplyAt = null,
}: {
  activity?: ThreadActivity;
  lastReplyAt?: number | null;
}) {
  const work = threadWork(activity);
  if (work === "turn" && activity?.startedAtMs != null) {
    return <RunningTime startedAtMs={activity.startedAtMs} />;
  }
  if (work === "under") {
    return <Spinner size="sm" aria-label={activity?.runningUnder} />;
  }
  if (lastReplyAt === null) return null;
  return <ReplyAge lastReplyAt={lastReplyAt} />;
}

// A warning icon at the start of a thread's row saying what it needs from
// the user: a shield for an approval, a question mark for a question. On a
// nested row it sits in the row's indent (`isInIndent`), under the project's
// folder icon, so the title doesn't move.
export function ThreadAttention({
  kind,
  isInIndent = false,
}: {
  kind: ThreadAttentionKind;
  isInIndent?: boolean;
}) {
  // No tooltip of its own: the row's hover card says what it's waiting for.
  return (
    <HStack
      as="span"
      xstyle={[styles.attention, isInIndent && styles.attentionInIndent]}
    >
      <Icon
        icon={kind === "approval" ? ShieldAlert : QuestionMark}
        size="sm"
        color="warning"
        label={kind === "approval" ? "Needs approval" : "Has a question"}
      />
    </HStack>
  );
}
