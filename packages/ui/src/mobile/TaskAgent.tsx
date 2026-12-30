import type { Agent, ComposerOptions, ThreadPick } from "@ai-leash/core/types";
import { RotateCcw } from "lucide-react";
import { PanelErrorState, PanelSkeletonRows } from "../panels/PanelStates";
import type { OptionPage } from "./messageSheets";
import { type IsDefault, OptionRows } from "./OptionsSheet";
import { PhoneRows } from "./PhoneRows";

/** Who works on a task, once it's started. */
export interface TaskAgentPicks {
  /** What's set for it: the rest is as Settings has it. */
  agent: ThreadPick;
  /** What that comes to. Null until the computer has said. */
  options: ComposerOptions | null;
  /** Why it hasn't. */
  error: string | null;
  onReload: () => void;
  onPick: (pick: ThreadPick) => void;
  /** Nothing is set for it any more. Left out: it can't be taken back to the
   * Settings defaults. */
  onReset?: () => void;
  models: readonly Agent[] | null;
  modelsError: string | null;
  onReloadModels: () => void;
}

const isSet = (agent: ThreadPick) => Object.values(agent).some(Boolean);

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
        return !agent.model && !agent.agent;
      case "effort":
        return !agent.effort;
      case "permission":
        return !(options.mode ? agent.mode : agent.permission);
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
      {onReset && isSet(agent) && !isDisabled && (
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
