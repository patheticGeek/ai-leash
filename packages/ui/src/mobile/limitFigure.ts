import type { QuotaMeterView } from "@ai-leash/core/types";
import {
  formatMeterFigure,
  formatResetShort,
  formatWindowShort,
  meterPercent,
} from "@ai-leash/core/workspace";

/** "5h 62%"; at the limit when that's over: "5h resets in 40m". */
export function limitFigure(meter: QuotaMeterView, now: number): string {
  const percent = meterPercent(meter);
  const reset =
    meter.status === "exceeded" ? formatResetShort(meter, now) : null;
  const used =
    percent === null ? formatMeterFigure(meter) : `${Math.round(percent)}%`;
  return [formatWindowShort(meter.window), reset ?? used]
    .filter(Boolean)
    .join(" ");
}
