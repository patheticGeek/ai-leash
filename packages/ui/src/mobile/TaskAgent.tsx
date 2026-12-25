import type {
  AgentModels,
  ComposeOptions,
  ComposePick,
} from "@ai-leash/core/remote";
import type { TaskAgentSettings } from "@ai-leash/core/types";
import { BottomSheet } from "@astryxdesign/core/BottomSheet";
import { Button } from "@astryxdesign/core/Button";
import { Icon } from "@astryxdesign/core/Icon";
import { HStack, VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { ChevronRight, RotateCcw } from "lucide-react";
import { PanelRows } from "../panels/PanelRows";
import { PanelErrorState, PanelSkeletonRows } from "../panels/PanelStates";
import { ModelsSheet } from "./ModelsSheet";
import { modelName, optionNames } from "./messageOptions";
import { OptionParts } from "./OptionParts";

/** Who works on a task, once it's started. */
export interface TaskAgentPicks {
  /** What's set for it: the rest is as Settings has it. */
  agent: TaskAgentSettings;
  /** What that comes to. Null until the computer has said. */
  options: ComposeOptions | null;
  /** Why it hasn't. */
  error: string | null;
  onReload: () => void;
  onPick: (pick: ComposePick) => void;
  /** Nothing is set for it any more. */
  onReset: () => void;
  models: readonly AgentModels[] | null;
  modelsError: string | null;
  onReloadModels: () => void;
}

export type TaskAgentSheet = "agent" | "models";

const isSet = (agent: TaskAgentSettings) => Object.values(agent).some(Boolean);

// Who a task is for, a row each. What isn't set for it says so, since
// Settings can change until it starts.
export function TaskAgentRows({
  picks: { agent, options, error, onReload },
  isDisabled = false,
  onOpen,
}: {
  picks: TaskAgentPicks;
  isDisabled?: boolean;
  onOpen: (sheet: TaskAgentSheet) => void;
}) {
  if (!options) {
    return error ? (
      <PanelErrorState
        title="Couldn't load who works on it"
        error={error}
        onRetry={onReload}
      />
    ) : (
      <PanelSkeletonRows />
    );
  }
  const { effort, mode } = optionNames(options);
  const model = modelName(options);
  const agentName = options.agent.name;
  const rows = [
    {
      id: "model",
      label: "Model",
      value: model,
      of: model === agentName ? undefined : agentName,
      isOwn: agent.model || agent.modelBackendId,
    },
    ...(effort
      ? [
          {
            id: "effort",
            label: "Effort",
            value: effort,
            of: undefined,
            isOwn: agent.effort,
          },
        ]
      : []),
    {
      id: "permission",
      label: options.mode ? "Mode" : "Permission",
      value: mode ?? "The agent's own",
      of: undefined,
      isOwn: options.mode ? agent.agentMode : agent.permissionMode,
    },
  ];
  return (
    <PanelRows
      label="Agent"
      isInset={false}
      rows={rows.map(({ id, label, value, isOwn, of }) => ({
        id,
        label: `${label}: ${value}`,
        title: label,
        description:
          [of, !isOwn && "Settings default"].filter(Boolean).join(" · ") ||
          undefined,
        isDisabled,
        endContent: (
          <HStack gap={2} align="center">
            <Text color="secondary" maxLines={1}>
              {value}
            </Text>
            <Icon icon={ChevronRight} size="sm" color="secondary" />
          </HStack>
        ),
      }))}
      onActivate={(id) => onOpen(id === "model" ? "models" : "agent")}
    />
  );
}

/** What `TaskAgentRows` opens. */
export function TaskAgentSheets({
  picks,
  sheet,
  onSheetChange,
}: {
  picks: TaskAgentPicks;
  sheet: string | null;
  onSheetChange: (sheet: TaskAgentSheet | null) => void;
}) {
  const { agent, options, onPick, onReset } = picks;
  if (!options) return null;
  const close = (name: TaskAgentSheet) => (isOpen: boolean) => {
    if (!isOpen && sheet === name) onSheetChange(null);
  };
  return (
    <>
      <BottomSheet
        isOpen={sheet === "agent"}
        onOpenChange={close("agent")}
        label="Agent"
        height="hug"
      >
        <VStack gap={4}>
          <OptionParts
            options={options}
            onPick={onPick}
            onOpenModels={() => onSheetChange("models")}
          />
          {isSet(agent) && (
            <Button
              variant="ghost"
              size="lg"
              label="Use the Settings defaults"
              icon={<Icon icon={RotateCcw} size="sm" />}
              onClick={onReset}
            />
          )}
        </VStack>
      </BottomSheet>
      <ModelsSheet
        isOpen={sheet === "models"}
        onOpenChange={close("models")}
        agents={picks.models}
        error={picks.modelsError}
        onReload={picks.onReloadModels}
        picked={options}
        onPick={(pick) => {
          onPick(pick);
          onSheetChange(null);
        }}
      />
    </>
  );
}
