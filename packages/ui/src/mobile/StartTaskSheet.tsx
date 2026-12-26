import { taskLabel } from "@ai-leash/core/text";
import type { BoardTask } from "@ai-leash/core/types";
import { Banner } from "@astryxdesign/core/Banner";
import { BottomSheet } from "@astryxdesign/core/BottomSheet";
import { Button } from "@astryxdesign/core/Button";
import { CheckboxInput } from "@astryxdesign/core/CheckboxInput";
import { Icon } from "@astryxdesign/core/Icon";
import { VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { Play } from "lucide-react";
import { PanelErrorState, PanelSkeletonRows } from "../panels/PanelStates";
import { OptionParts } from "./OptionParts";
import type { TaskAgentPicks } from "./TaskAgent";
import { startNote } from "./taskNotes";

export interface StartingTask {
  picks: TaskAgentPicks;
  // The user goes to its thread once it has started.
  opensThread: boolean;
  onOpensThreadChange: (opensThread: boolean) => void;
  isStarting: boolean;
  // Why it didn't.
  error: string | null;
  onStart: () => void;
}

export interface StartTaskSheetProps extends StartingTask {
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
  task: BoardTask | null;
  isSharedCheckout: boolean;
  onOpenModels: () => void;
}

// How to start a task, asked by its card's Start as on the desktop: who works
// on it, from what's set for the task.
export function StartTaskSheet({
  isOpen,
  onOpenChange,
  task,
  isSharedCheckout,
  onOpenModels,
  picks: { options, error: optionsError, onReload, onPick },
  opensThread,
  onOpensThreadChange,
  isStarting,
  error,
  onStart,
}: StartTaskSheetProps) {
  return (
    <BottomSheet
      isOpen={isOpen}
      onOpenChange={onOpenChange}
      label="Start task"
      height="hug"
    >
      {task && (
        <VStack gap={4}>
          <VStack gap={0}>
            <Text type="label">Start {taskLabel(task.number)}</Text>
            <Text type="supporting" color="secondary" maxLines={2}>
              {task.title}
            </Text>
          </VStack>
          {options ? (
            <OptionParts
              options={options}
              onPick={onPick}
              onOpenModels={onOpenModels}
            />
          ) : optionsError ? (
            <PanelErrorState
              title="Couldn't load who works on it"
              error={optionsError}
              onRetry={onReload}
            />
          ) : (
            <PanelSkeletonRows />
          )}
          <CheckboxInput
            label="Open its thread after starting"
            value={opensThread}
            onChange={onOpensThreadChange}
          />
          {error && (
            <Banner
              status="error"
              collapsible={false}
              title="Couldn't start the task"
              description={error}
            />
          )}
          <VStack gap={2}>
            <Button
              variant="primary"
              size="lg"
              label={isStarting ? "Starting…" : "Start"}
              icon={<Icon icon={Play} size="sm" />}
              isDisabled={isStarting}
              onClick={onStart}
            />
            <Text type="supporting" color="secondary" justify="center">
              {startNote(task, isSharedCheckout)}
            </Text>
          </VStack>
        </VStack>
      )}
    </BottomSheet>
  );
}
