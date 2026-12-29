import { useEffect } from "react";

// Tells the dialog whether a field holds an edit not yet saved, so a
// backdrop click asks before dropping it; clears it when the field goes.
export function useReportDirty(
  dirty: boolean,
  report: (dirty: boolean) => void,
) {
  // biome-ignore lint/correctness/useExhaustiveDependencies: report is stable
  useEffect(() => {
    report(dirty);
  }, [dirty]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: on unmount only
  useEffect(() => () => report(false), []);
}
