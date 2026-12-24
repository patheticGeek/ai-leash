import type { ComposeOptions, ComposePick } from "@ai-leash/core/remote";
import { BottomSheet } from "@astryxdesign/core/BottomSheet";
import { VStack } from "@astryxdesign/core/Stack";
import { OptionParts } from "./OptionParts";
import { UsageParts, type UsagePartsProps } from "./UsageParts";

export interface MessageOptionsSheetProps
  extends Pick<UsagePartsProps, "usage" | "quotas"> {
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
  options: ComposeOptions;
  onPick: (pick: ComposePick) => void;
  onOpenModels: () => void;
}

// Who answers a thread and how, from the bottom of its screen: the desktop
// composer's three pickers and its context meter in one place, with what its
// nav panel shows of the agent's own limits.
export function MessageOptionsSheet({
  isOpen,
  onOpenChange,
  options,
  onPick,
  onOpenModels,
  usage,
  quotas,
}: MessageOptionsSheetProps) {
  return (
    <BottomSheet
      isOpen={isOpen}
      onOpenChange={onOpenChange}
      label="Message options"
      height="hug"
    >
      <VStack gap={4}>
        <OptionParts
          options={options}
          onPick={onPick}
          onOpenModels={onOpenModels}
        />
        <UsageParts usage={usage} quotas={quotas} agentId={options.agent.id} />
      </VStack>
    </BottomSheet>
  );
}
