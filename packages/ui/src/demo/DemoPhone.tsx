import { Card } from "@astryxdesign/core/Card";
import { HStack } from "@astryxdesign/core/HStack";
import { Icon } from "@astryxdesign/core/Icon";
import { Text } from "@astryxdesign/core/Text";
import { Theme } from "@astryxdesign/core/theme";
import {
  borderVars,
  colorVars,
  durationVars,
  easeVars,
  radiusVars,
  shadowVars,
  spacingVars,
} from "@astryxdesign/core/theme/tokens.stylex";
import { VStack } from "@astryxdesign/core/VStack";
import * as stylex from "@stylexjs/stylex";
import {
  Bookmark,
  Heart,
  type LucideIcon,
  MessageCircle,
  Share,
} from "lucide-react";
import type { ReactNode } from "react";
import { phoneTheme } from "../mobile/phoneTheme";
import { usePresence } from "../primitives/usePresence";

const REDUCED_MOTION = "@media (prefers-reduced-motion: reduce)";
const UNIT = spacingVars["--spacing-12"];
const EDGE = spacingVars["--spacing-4"];

const styles = stylex.create({
  phone: {
    position: "fixed",
    insetBlockEnd: EDGE,
    // Over the workspace, under Astryx's own layers.
    zIndex: 900,
    width: `min(calc(${UNIT} * 7), calc(100vw - 2 * ${EDGE}))`,
    height: `min(calc(${UNIT} * 14.5), calc(100dvh - 2 * ${UNIT}))`,
    overflow: "hidden",
    borderWidth: spacingVars["--spacing-1-5"],
    borderStyle: "solid",
    borderColor: colorVars["--color-border-emphasized"],
    borderRadius: radiusVars["--radius-page"],
    backgroundColor: colorVars["--color-background-body"],
    boxShadow: shadowVars["--shadow-high"],
  },
  corner: { insetInlineEnd: EDGE },
  centred: { insetInline: 0, marginInline: "auto" },
  screen: { position: "absolute", inset: 0 },
  // A video fills the screen, so a swipe moves the lot by a whole one.
  feed: {
    height: "100%",
    transitionProperty: "transform",
    transitionDuration: {
      default: durationVars["--duration-medium"],
      [REDUCED_MOTION]: "0s",
    },
    transitionTimingFunction: easeVars["--ease-move"],
  },
  swiped: (swipes: number) => ({
    transform: `translateY(calc(-100% * ${swipes}))`,
  }),
  video: { position: "relative", flexShrink: 0, height: "100%" },
  picture: { height: "100%" },
  subject: { width: `calc(${UNIT} * 2)`, height: `calc(${UNIT} * 2)` },
  buttons: {
    position: "absolute",
    insetInlineEnd: EDGE,
    insetBlockEnd: `calc(${UNIT} * 2)`,
  },
  caption: { position: "absolute", insetInline: EDGE, insetBlockEnd: EDGE },
  takeover: {
    position: "absolute",
    inset: 0,
    backgroundColor: colorVars["--color-background-body"],
  },
  notice: {
    position: "absolute",
    insetInline: spacingVars["--spacing-2"],
    insetBlockStart: spacingVars["--spacing-2"],
    borderWidth: borderVars["--border-width"],
  },
});

const pictures = stylex.create({
  blue: { backgroundColor: colorVars["--color-background-blue"] },
  green: { backgroundColor: colorVars["--color-background-green"] },
  orange: { backgroundColor: colorVars["--color-background-orange"] },
  pink: { backgroundColor: colorVars["--color-background-pink"] },
  purple: { backgroundColor: colorVars["--color-background-purple"] },
  red: { backgroundColor: colorVars["--color-background-red"] },
});

export interface PhoneVideo {
  icon: LucideIcon;
  color: keyof typeof pictures;
  caption: string;
}

export interface PhoneNotice {
  // The computer it's from.
  from: string;
  title: string;
  text: string;
}

export interface DemoPhoneProps {
  // What the feed goes through, round and round.
  videos: readonly PhoneVideo[];
  // How many the user has swiped past.
  swipes: number;
  // What covers the whole screen, whatever app is open.
  takeover?: ReactNode;
  // A notification over the open app.
  notice?: PhoneNotice | null;
  // In the middle, where the window is a phone's own width; else in the corner.
  isCentred?: boolean;
}

// A phone held over the workspace, on a feed of short videos. The feed is only
// a picture, for the takeover to interrupt; the takeover is the phone app's
// real screen, at its own sizes.
export function DemoPhone({
  videos,
  swipes,
  takeover,
  notice,
  isCentred = false,
}: DemoPhoneProps) {
  const arrival = usePresence(true);
  const cover = usePresence(takeover);
  const banner = usePresence(notice, "above");
  // Up to the one after this, for the swipe to it to have something to show.
  const passed = Array.from(
    { length: swipes + 2 },
    (_, i) => videos[i % videos.length],
  );
  return (
    <VStack
      role="region"
      aria-label="Phone"
      xstyle={[
        styles.phone,
        isCentred ? styles.centred : styles.corner,
        arrival.xstyle,
      ]}
    >
      <VStack aria-hidden xstyle={styles.screen}>
        <VStack xstyle={[styles.feed, styles.swiped(swipes)]}>
          {passed.map((video, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: the feed only grows, and repeats its videos
            <Video key={i} {...video} />
          ))}
        </VStack>
      </VStack>
      {banner.value && (
        <Card
          padding={3}
          elevation="med"
          role="status"
          xstyle={[styles.notice, banner.xstyle]}
          onAnimationEnd={banner.onAnimationEnd}
        >
          <VStack gap={0.5}>
            <Text type="supporting" color="secondary" maxLines={1}>
              {`AI Leash · ${banner.value.from}`}
            </Text>
            <Text weight="medium" maxLines={1}>
              {banner.value.title}
            </Text>
            <Text color="secondary">{banner.value.text}</Text>
          </VStack>
        </Card>
      )}
      {cover.value && (
        <VStack
          inert={cover.isLeaving}
          xstyle={[styles.takeover, cover.xstyle]}
          onAnimationEnd={cover.onAnimationEnd}
        >
          <Theme theme={phoneTheme} mode="dark">
            {cover.value}
          </Theme>
        </VStack>
      )}
    </VStack>
  );
}

function Video({ icon, color, caption }: PhoneVideo) {
  return (
    <VStack xstyle={styles.video}>
      <VStack
        align="center"
        justify="center"
        xstyle={[styles.picture, pictures[color]]}
      >
        <Icon icon={icon} size="lg" color="primary" xstyle={styles.subject} />
      </VStack>
      <VStack gap={5} xstyle={styles.buttons}>
        {[Heart, MessageCircle, Bookmark, Share].map((button, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: always the same four
          <Icon key={i} icon={button} size="md" color="primary" />
        ))}
      </VStack>
      <HStack xstyle={styles.caption}>
        <Text size="lg">{caption}</Text>
      </HStack>
    </VStack>
  );
}
