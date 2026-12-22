import type { ActionSummary } from "@ai-leash/core/types";
import { runState } from "@ai-leash/core/workspace";
import { Icon } from "@astryxdesign/core/Icon";
import { Play, Square } from "lucide-react";

// Play, or Stop while running, tinted by the run's state: the same tones the
// Actions tab's dots use (`runState`). For the top bar's split button and its
// dropdown, so they always agree.
export function RunIcon({ action }: { action: ActionSummary }) {
  const { tone } = runState(action);
  return (
    <Icon
      icon={action.running ? Square : Play}
      size="sm"
      color={tone === "neutral" ? "inherit" : tone}
    />
  );
}
