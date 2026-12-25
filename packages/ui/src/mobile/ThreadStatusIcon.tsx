import { Icon } from "@astryxdesign/core/Icon";
import * as stylex from "@stylexjs/stylex";
import { THREAD_STATUS, type ThreadStatus } from "./threadRows";

const spin = stylex.keyframes({ to: { transform: "rotate(360deg)" } });

const styles = stylex.create({
  spinning: {
    animationName: {
      default: spin,
      "@media (prefers-reduced-motion: reduce)": "none",
    },
    animationDuration: "1s",
    animationTimingFunction: "linear",
    animationIterationCount: "infinite",
  },
});

// A thread's status at the start of its row, whose text may say it too.
export function ThreadStatusIcon({
  status,
  label,
  size = "lg",
}: {
  status: ThreadStatus;
  // For a row without that text.
  label?: string;
  size?: "md" | "lg";
}) {
  const { icon, color } = THREAD_STATUS[status];
  return (
    <Icon
      icon={icon}
      color={color}
      label={label}
      size={size}
      xstyle={status === "running" && styles.spinning}
    />
  );
}
