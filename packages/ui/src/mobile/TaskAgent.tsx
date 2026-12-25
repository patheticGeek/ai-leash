import type {
  AgentModels,
  ComposeOptions,
  ComposePick,
} from "@ai-leash/core/remote";
import type { TaskAgentSettings } from "@ai-leash/core/types";
import { RotateCcw } from "lucide-react";
import { PanelErrorState, PanelSkeletonRows } from "../panels/PanelStates";
import type { OptionPage } from "./messageSheets";
import { type IsDefault, OptionRows } from "./OptionsSheet";
import { PhoneRows } from "./PhoneRows";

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

const isSet = (agent: TaskAgentSettings) => Object.values(agent).some(Boolean);

// Who a task is for, a row each. What isn't set for it says so, since
// Settings can change until it starts.
export function TaskAgentRows({
  picks: { agent, options, error, onReload, onReset },
  isDisabled = false,
  onOpen,
}: {
  picks: TaskAgentPicks;
  isDisabled?: boolean;
  onOpen: (page: OptionPage) => void;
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
  const isDefault: IsDefault = (page) => {
    switch (page) {
      case "models":
        return !agent.model && !agent.modelBackendId;
      case "effort":
        return !agent.effort;
      case "permission":
        return !(options.mode ? agent.agentMode : agent.permissionMode);
    }
  };
  return (
    <>
      <OptionRows
        options={options}
        isDefault={isDefault}
        isDisabled={isDisabled}
        onOpen={onOpen}
      />
      {isSet(agent) && !isDisabled && (
        <PhoneRows
          label="Defaults"
          rows={[
            {
              id: "reset",
              label: "Use the Settings defaults",
              icon: RotateCcw,
            },
          ]}
          onActivate={onReset}
        />
      )}
    </>
  );
}
