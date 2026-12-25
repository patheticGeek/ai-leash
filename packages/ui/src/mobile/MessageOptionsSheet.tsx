import type {
  Choices,
  ComposeOptions,
  ComposePick,
  PermissionChoice,
} from "@ai-leash/core/remote";
import { BottomSheet } from "@astryxdesign/core/BottomSheet";
import { Icon } from "@astryxdesign/core/Icon";
import {
  SegmentedControl,
  SegmentedControlItem,
} from "@astryxdesign/core/SegmentedControl";
import { VStack } from "@astryxdesign/core/Stack";
import { ChevronRight } from "lucide-react";
import { PanelRows } from "../panels/PanelRows";
import { CheckRows } from "./CheckRows";
import { modelName, PERMISSIONS } from "./messageOptions";
import { SheetPart } from "./SheetPart";
import { UsageParts, type UsagePartsProps } from "./UsageParts";

/** As many levels as fit beside each other on a phone. */
const MAX_SEGMENTS = 4;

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
  const { agent, effort, mode, permission } = options;
  const model = modelName(options);
  return (
    <BottomSheet
      isOpen={isOpen}
      onOpenChange={onOpenChange}
      label="Message options"
      height="hug"
    >
      <VStack gap={4}>
        <SheetPart label="Model">
          <PanelRows
            label="Model"
            isInset={false}
            onActivate={onOpenModels}
            rows={[
              {
                id: "model",
                label: model,
                description: model === agent.name ? undefined : agent.name,
                endContent: (
                  <Icon icon={ChevronRight} size="sm" color="secondary" />
                ),
              },
            ]}
          />
        </SheetPart>
        {effort && effort.options.length > 0 && (
          <SheetPart label="Effort">
            <Effort
              choices={effort}
              onChange={(value) => onPick({ effort: value })}
            />
          </SheetPart>
        )}
        {mode ? (
          <SheetPart label="Mode">
            <CheckRows
              label="Mode"
              rows={mode.options}
              value={mode.value}
              onChange={(value) => onPick({ mode: value })}
            />
          </SheetPart>
        ) : (
          <SheetPart label="Permission">
            <CheckRows
              label="Permission"
              rows={PERMISSIONS}
              value={permission}
              onChange={(value) =>
                onPick({ permission: value as PermissionChoice })
              }
            />
          </SheetPart>
        )}
        <UsageParts usage={usage} quotas={quotas} agentId={agent.id} />
      </VStack>
    </BottomSheet>
  );
}

function Effort({
  choices: { options, value },
  onChange,
}: {
  choices: Choices;
  onChange: (value: string) => void;
}) {
  if (options.length > MAX_SEGMENTS) {
    return (
      <CheckRows
        label="Effort"
        rows={options}
        value={value}
        onChange={onChange}
      />
    );
  }
  return (
    <SegmentedControl
      label="Effort"
      size="lg"
      layout="fill"
      value={value ?? ""}
      onChange={onChange}
    >
      {options.map((o) => (
        <SegmentedControlItem key={o.value} value={o.value} label={o.name} />
      ))}
    </SegmentedControl>
  );
}
