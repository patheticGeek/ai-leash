import {
  durationVars,
  easeVars,
  spacingVars,
} from "@astryxdesign/core/theme/tokens.stylex";
import * as stylex from "@stylexjs/stylex";
import { type AnimationEvent, useState } from "react";

// Motion for something that comes and goes with a value (a pinned to-do
// list, a plan's approval card): it arrives at `--duration-medium` on the
// entrance easing, and leaves the same way back at `--duration-exit` on the
// exit easing, staying on screen, showing the value it last had, until its
// exit has played. Under Reduce Motion both are a fade in place.
//
// The caller renders `value` (null once it has left) on one element, and
// gives that element `xstyle` and `onAnimationEnd`:
//
//   const presence = usePresence(todo);
//   if (!presence.value) return null;
//   return <Card xstyle={presence.xstyle} onAnimationEnd={presence.onAnimationEnd}>…
//
// `from`: the side it slides in from, a small step (`--spacing-2`).

const REDUCED_MOTION = "@media (prefers-reduced-motion: reduce)";
const STEP = spacingVars["--spacing-2"];

const fade = stylex.keyframes({
  from: { opacity: 0 },
  to: { opacity: 1 },
});
const fadeOut = stylex.keyframes({
  from: { opacity: 1 },
  to: { opacity: 0 },
});
const inFromBelow = stylex.keyframes({
  from: { opacity: 0, transform: `translateY(${STEP})` },
  to: { opacity: 1, transform: "none" },
});
const outToBelow = stylex.keyframes({
  from: { opacity: 1, transform: "none" },
  to: { opacity: 0, transform: `translateY(${STEP})` },
});
const inFromAbove = stylex.keyframes({
  from: { opacity: 0, transform: `translateY(calc(-1 * ${STEP}))` },
  to: { opacity: 1, transform: "none" },
});
const outToAbove = stylex.keyframes({
  from: { opacity: 1, transform: "none" },
  to: { opacity: 0, transform: `translateY(calc(-1 * ${STEP}))` },
});

const styles = stylex.create({
  enter: {
    animationDuration: durationVars["--duration-medium"],
    animationTimingFunction: easeVars["--ease-entrance"],
    animationFillMode: "both",
  },
  // Held at its end, so it doesn't flash back before it's unmounted.
  exit: {
    animationDuration: durationVars["--duration-exit"],
    animationTimingFunction: easeVars["--ease-exit"],
    animationFillMode: "both",
    pointerEvents: "none",
  },
  inFromBelow: {
    animationName: { default: inFromBelow, [REDUCED_MOTION]: fade },
  },
  outToBelow: {
    animationName: { default: outToBelow, [REDUCED_MOTION]: fadeOut },
  },
  inFromAbove: {
    animationName: { default: inFromAbove, [REDUCED_MOTION]: fade },
  },
  outToAbove: {
    animationName: { default: outToAbove, [REDUCED_MOTION]: fadeOut },
  },
  fadeIn: { animationName: fade },
  fadeOut: { animationName: fadeOut },
});

const MOTION = {
  below: { enter: styles.inFromBelow, exit: styles.outToBelow },
  above: { enter: styles.inFromAbove, exit: styles.outToAbove },
  none: { enter: styles.fadeIn, exit: styles.fadeOut },
} as const;

export type PresenceFrom = keyof typeof MOTION;

// The same motion for one item of a list that keeps its own leaving items
// (`features/running/rowPresence.ts`): it enters on mount, and leaves while
// `isLeaving`, after which the caller drops it on its `animationend`.
export function presenceXstyle(
  isLeaving: boolean,
  from: PresenceFrom = "below",
): stylex.StyleXStyles {
  const motion = MOTION[from];
  return isLeaving ? [styles.exit, motion.exit] : [styles.enter, motion.enter];
}

export interface Presence<T> {
  // What to show: the value, or the one it last had while it leaves; null
  // once it's gone.
  value: T | null;
  isLeaving: boolean;
  xstyle: stylex.StyleXStyles;
  onAnimationEnd: (e: AnimationEvent<HTMLElement>) => void;
}

export function usePresence<T>(
  value: T | null | undefined | false,
  from: PresenceFrom = "below",
): Presence<T> {
  const current = value === undefined || value === false ? null : value;
  const [kept, setKept] = useState<T | null>(current);
  // Derived during render (no effect, no extra frame): the latest value is
  // kept so it can still be shown while it leaves.
  if (current !== null && current !== kept) setKept(current);
  const isLeaving = current === null && kept !== null;
  return {
    value: current ?? kept,
    isLeaving,
    xstyle: presenceXstyle(isLeaving, from),
    onAnimationEnd: (e) => {
      // Not a child's own animation, bubbling up.
      if (e.target === e.currentTarget && isLeaving) setKept(null);
    },
  };
}
