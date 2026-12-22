import { colorVars } from "@astryxdesign/core/theme/tokens.stylex";
import * as stylex from "@stylexjs/stylex";

// A thin determinate bar: how full something is, as a hairline track with a
// fill from the start. Hand-written because Astryx's `ProgressBar` has a
// fixed 8px track that `xstyle` can't reach (it styles the wrapper), and the
// nav panel's quota cards need bars a few pixels high. Colours are the ones
// `ProgressBar`'s variants use (`--color-accent`, `--color-text-warning`,
// `--color-text-error`), the track its border colour, as `ProgressRing`. The
// theme's accent is monochrome: a bar without a status is near-white in the
// dark theme and near-black in the light one, a full one solid.

export type MeterBarVariant = "accent" | "warning" | "error";

export interface MeterBarProps {
  /** How full, 0–100; clamped. */
  value: number;
  variant?: MeterBarVariant;
  /** Bar height in pixels. */
  thickness?: number;
  /**
   * Accessible name, which makes it a `progressbar`. Without one the bar is
   * decorative (hidden from assistive tech): use that when text nearby
   * already says the figure.
   */
  label?: string;
}

const styles = stylex.create({
  svg: { display: "block", width: "100%", flexShrink: 0 },
  wrap: { display: "block", width: "100%" },
  track: { fill: colorVars["--color-border-emphasized"] },
});

const variants = stylex.create({
  accent: { fill: colorVars["--color-accent"] },
  warning: { fill: colorVars["--color-text-warning"] },
  error: { fill: colorVars["--color-text-error"] },
});

export default function MeterBar({
  value,
  variant = "accent",
  thickness = 3,
  label,
}: MeterBarProps) {
  const pct = Math.max(0, Math.min(100, Number.isFinite(value) ? value : 0));
  const radius = thickness / 2;
  const bar = (
    <svg {...stylex.props(styles.svg)} height={thickness} aria-hidden="true">
      <rect
        {...stylex.props(styles.track)}
        width="100%"
        height={thickness}
        rx={radius}
      />
      {pct > 0 && (
        <rect
          {...stylex.props(variants[variant])}
          width={`${pct}%`}
          height={thickness}
          rx={radius}
        />
      )}
    </svg>
  );
  if (!label) return bar;
  return (
    <span
      {...stylex.props(styles.wrap)}
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(pct)}
    >
      {bar}
    </span>
  );
}
