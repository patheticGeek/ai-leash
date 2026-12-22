import { colorVars } from "@astryxdesign/core/theme/tokens.stylex";
import * as stylex from "@stylexjs/stylex";

// A determinate circular progress indicator: how full something is, as a
// ring that fills clockwise from the top. Hand-written because Astryx has
// only the bar (`ProgressBar`) and the indeterminate `Spinner`. Colours are
// the ones `ProgressBar`'s variants use, the track its border colour.

export type ProgressRingVariant = "accent" | "warning" | "error";

export interface ProgressRingProps {
  /** How full, 0–100; clamped. */
  value: number;
  variant?: ProgressRingVariant;
  /** Diameter in pixels. */
  size?: number;
  /**
   * Accessible name, which makes it a `progressbar`. Without one the ring is
   * decorative (hidden from assistive tech): use that when a label beside
   * it already says the figure.
   */
  label?: string;
}

const STROKE = 2;

const styles = stylex.create({
  svg: { display: "block", flexShrink: 0 },
  wrap: { display: "inline-flex", flexShrink: 0 },
  track: { fill: "none", stroke: colorVars["--color-border-emphasized"] },
  fill: {
    fill: "none",
    strokeLinecap: "round",
    transitionProperty: "stroke-dashoffset",
    transitionDuration: "200ms",
  },
});

const variants = stylex.create({
  accent: { stroke: colorVars["--color-accent"] },
  warning: { stroke: colorVars["--color-text-warning"] },
  error: { stroke: colorVars["--color-text-error"] },
});

export default function ProgressRing({
  value,
  variant = "accent",
  size = 16,
  label,
}: ProgressRingProps) {
  const pct = Math.max(0, Math.min(100, Number.isFinite(value) ? value : 0));
  const radius = (size - STROKE) / 2;
  const circumference = 2 * Math.PI * radius;
  const centre = size / 2;
  const ring = (
    <svg
      {...stylex.props(styles.svg)}
      width={size}
      height={size}
      viewBox={`0 0 ${size} ${size}`}
      aria-hidden="true"
    >
      <circle
        {...stylex.props(styles.track)}
        cx={centre}
        cy={centre}
        r={radius}
        strokeWidth={STROKE}
      />
      {pct > 0 && (
        <circle
          {...stylex.props(styles.fill, variants[variant])}
          cx={centre}
          cy={centre}
          r={radius}
          strokeWidth={STROKE}
          strokeDasharray={circumference}
          strokeDashoffset={circumference * (1 - pct / 100)}
          transform={`rotate(-90 ${centre} ${centre})`}
        />
      )}
    </svg>
  );
  if (!label) return ring;
  return (
    <span
      {...stylex.props(styles.wrap)}
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(pct)}
    >
      {ring}
    </span>
  );
}
