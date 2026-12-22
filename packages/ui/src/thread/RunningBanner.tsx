import { Banner } from "@astryxdesign/core/Banner";
import { Icon } from "@astryxdesign/core/Icon";
import { Spinner } from "@astryxdesign/core/Spinner";
import { HStack } from "@astryxdesign/core/Stack";
import { typeScaleVars } from "@astryxdesign/core/theme/tokens.stylex";
import * as stylex from "@stylexjs/stylex";
import { Hourglass } from "lucide-react";
import { type AnimationEvent, type ReactNode, useState } from "react";
import { type Presence, usePresence } from "../primitives/usePresence";

// The Banner title's line box (`--text-label-*`).
const styles = stylex.create({
  iconLine: {
    height: `calc(${typeScaleVars["--text-label-leading"]} * ${typeScaleVars["--text-label-size"]})`,
  },
});

export interface RunningBannerProps {
  // The one line: "2 sub-agents and 1 background terminal running". Null
  // while nothing runs: the banner leaves showing its last line.
  summary: string | null;
  // False with only sub-agents waiting out a usage limit: an hourglass
  // instead of the spinner, as nothing is working.
  isWorking: boolean;
  // Whose it is: another thread's banner starts collapsed.
  threadId: string | null;
  // The expanded content, with the motion it arrives and leaves with: put
  // `xstyle` and `onAnimationEnd` on its root.
  children: (content: Presence<true>) => ReactNode;
}

// The last row of the banner stack, right above the composer, while any of
// this thread's sub-agents or background terminals runs, or a sub-agent is
// stopped on a usage limit: one line that expands to a tree of them
// (`children`). Starts collapsed each time it appears; the banner and its
// content arrive and leave with `usePresence`'s motion.
export default function RunningBanner({
  summary,
  isWorking,
  threadId,
  children,
}: RunningBannerProps) {
  const banner = usePresence(summary || null);
  if (!banner.value) return null;
  return (
    <RunningBannerFrame
      // A new thread's banner, or one back after nothing ran, starts
      // collapsed: the frame (and its open state) is remounted.
      key={threadId ?? ""}
      title={banner.value}
      isWorking={isWorking}
      xstyle={banner.xstyle}
      onAnimationEnd={banner.onAnimationEnd}
    >
      {children}
    </RunningBannerFrame>
  );
}

// The banner itself and whether it is expanded, collapsed at first; its
// content leaves before the banner closes it.
function RunningBannerFrame({
  title,
  isWorking,
  xstyle,
  onAnimationEnd,
  children,
}: {
  title: string;
  isWorking: boolean;
  xstyle: stylex.StyleXStyles;
  onAnimationEnd: (e: AnimationEvent<HTMLElement>) => void;
  children: (content: Presence<true>) => ReactNode;
}) {
  const [isOpen, setOpen] = useState(false);
  const content = usePresence(isOpen || null, "above");
  return (
    <Banner
      status="info"
      icon={
        // One title line tall, centred in it: the Banner only centres its
        // header with end content, so a small icon would sit at the top.
        <HStack vAlign="center" xstyle={styles.iconLine}>
          {isWorking ? (
            <Spinner size="sm" aria-label="Running" />
          ) : (
            <Icon icon={Hourglass} size="sm" color="secondary" />
          )}
        </HStack>
      }
      title={title}
      collapsible={{
        isOpen: content.value !== null,
        onOpenChange: setOpen,
      }}
      xstyle={xstyle}
      onAnimationEnd={onAnimationEnd}
    >
      {children(content)}
    </Banner>
  );
}
