import { type EpicProgress, progressText } from "@ai-leash/core/board";
import { ProgressBar } from "@astryxdesign/core/ProgressBar";
import { VStack } from "@astryxdesign/core/Stack";

// How much of an epic is done, beside the words for it.
export function EpicProgressBar({ progress }: { progress: EpicProgress }) {
  if (progress.total === 0) return null;
  return (
    <VStack width={96}>
      <ProgressBar
        label={progressText(progress)}
        isLabelHidden
        value={progress.done}
        max={progress.total}
        variant="success"
      />
    </VStack>
  );
}
