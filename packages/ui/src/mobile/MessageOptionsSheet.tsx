import type {
  Choices,
  ComposeOptions,
  ComposePick,
  PermissionChoice,
} from "@ai-leash/core/remote";
import { formatTokenCount } from "@ai-leash/core/text";
import { BottomSheet } from "@astryxdesign/core/BottomSheet";
import { Icon } from "@astryxdesign/core/Icon";
import {
  SegmentedControl,
  SegmentedControlItem,
} from "@astryxdesign/core/SegmentedControl";
import { HStack, VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { ChevronRight } from "lucide-react";
import type { ReactNode } from "react";
import type { ContextUsageProps } from "../composer/ContextUsage";
import { PanelRows } from "../panels/PanelRows";
import { CheckRows } from "./CheckRows";
import { modelName, PERMISSIONS } from "./messageOptions";

/** As many levels as fit beside each other on a phone. */
const MAX_SEGMENTS = 4;

export interface MessageOptionsSheetProps {
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
  options: ComposeOptions;
  onPick: (pick: ComposePick) => void;
  onOpenModels: () => void;
  usage: ContextUsageProps | null;
}

// Who answers a thread and how, from the bottom of its screen: the desktop
// composer's three pickers and its context meter in one place.
export function MessageOptionsSheet({
  isOpen,
  onOpenChange,
  options,
  onPick,
  onOpenModels,
  usage,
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
        <Part label="Model">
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
        </Part>
        {effort && effort.options.length > 0 && (
          <Part label="Effort">
            <Effort
              choices={effort}
              onChange={(value) => onPick({ effort: value })}
            />
          </Part>
        )}
        {mode ? (
          <Part label="Mode">
            <CheckRows
              label="Mode"
              rows={mode.options}
              value={mode.value}
              onChange={(value) => onPick({ mode: value })}
            />
          </Part>
        ) : (
          <Part label="Permission">
            <CheckRows
              label="Permission"
              rows={PERMISSIONS}
              value={permission}
              onChange={(value) =>
                onPick({ permission: value as PermissionChoice })
              }
            />
          </Part>
        )}
        {usage && (
          <HStack justify="between" align="center">
            <Text type="supporting" color="secondary">
              Context
            </Text>
            <Text type="supporting" hasTabularNumbers>
              {usageText(usage)}
            </Text>
          </HStack>
        )}
      </VStack>
    </BottomSheet>
  );
}

function Part({ label, children }: { label: string; children: ReactNode }) {
  return (
    <VStack gap={2}>
      <Text type="label">{label}</Text>
      {children}
    </VStack>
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

function usageText({ usedTokens, contextLength }: ContextUsageProps) {
  const used = formatTokenCount(usedTokens);
  if (!contextLength) return `${used} tokens`;
  const percent = Math.min(100, Math.round((usedTokens / contextLength) * 100));
  return `${percent}% · ${used} of ${formatTokenCount(contextLength)}`;
}
