import type { ThreadPickPatch } from "@ai-leash/core/types";
import {
  pickThreadModel,
  threadDefaultModelName,
  threadDefaultNote,
  threadDefaultOffers,
} from "@ai-leash/core/workspace";
import {
  EffortPickerPopover,
  ModelPickerPopover,
  PERMISSION_LEVEL_OPTIONS,
  PermissionModePopover,
  type PickerDefault,
} from "@ai-leash/ui/composer";
import {
  type ThreadDefaultRole,
  ThreadDefaultsRow,
} from "@ai-leash/ui/settings";
import { useState } from "react";
import { useAgentConfigs, useDefaultAgent } from "../../../data/agentSettings";
import { useAgents } from "../../../data/agents";
import { setPreferences, usePreference } from "../../../data/preferences";
import {
  modelRows,
  optionKey,
  parseOptionKey,
} from "../../../lib/agentOptions";
import { isPermissionMode, levelOf, permissionOf } from "../../../store";

// Sentinel for "the backend's own default" — the pickers need a non-empty key.
const DEFAULT_VALUE = "__backend_default__";

// One thread type's global defaults: the same three pickers as the thread's
// footer toolbar. Like the thread, the effort and permission pickers follow
// the agent that will answer (the picked one, else the default agent) — its
// own levels and modes, as the host knows them (no session needed) — and AI
// Leash's own permission levels for one that advertises none.
export default function ThreadDefaultsCard({
  title,
  description,
  kind,
}: ThreadDefaultRole) {
  const pick = usePreference(kind);
  const { agent, model = null, effort, mode, permission = "ask_first" } = pick;
  const set = (patch: ThreadPickPatch) => setPreferences({ [kind]: patch });
  const configs = useAgentConfigs();
  const agents = useAgents();
  const loading = agents.some((agent) => agent.isLoading);
  const [modelOpen, setModelOpen] = useState(false);
  const [permissionOpen, setPermissionOpen] = useState(false);

  const defaultId = useDefaultAgent();
  // The picker's first row: no agent of its own, so the thread starts with
  // the default agent on its default model.
  const defaultOption: PickerDefault = {
    key: DEFAULT_VALUE,
    label: "Default agent",
    description: `Starts with the default agent, ${
      configs.find((c) => c.id === defaultId)?.name ?? "none set"
    }, on its default model.`,
  };
  // An agent alone, without a model, too: its permission, mode and effort
  // pickers follow it, and the model stays its own default.
  const modelOptions = modelRows(agents, configs, true);
  const activeKey = agent
    ? modelOptions.some((o) => o.key === optionKey(agent, model))
      ? optionKey(agent, model)
      : optionKey(agent, null)
    : DEFAULT_VALUE;
  const { effort: effortOptions, modes } = threadDefaultOffers(
    pick,
    agents,
    defaultId,
  );

  function selectModel(key: string) {
    const [id, picked] =
      key === DEFAULT_VALUE ? [null, null] : parseOptionKey(key);
    set(pickThreadModel(pick, id, picked));
  }

  return (
    <ThreadDefaultsRow
      title={title}
      description={description}
      isLoading={loading}
      pickers={
        <>
          <ModelPickerPopover
            options={modelOptions}
            defaultOption={defaultOption}
            activeKey={activeKey}
            onSelect={selectModel}
            triggerLabel={threadDefaultModelName(
              pick,
              agents,
              configs.find((c) => c.id === defaultId)?.name,
            )}
            open={modelOpen}
            onOpenChange={setModelOpen}
          />
          {effortOptions && (
            <EffortPickerPopover
              options={[
                { value: DEFAULT_VALUE, name: "Default effort" },
                ...effortOptions,
              ]}
              value={effort ?? DEFAULT_VALUE}
              onSelect={(value) =>
                set({ effort: value === DEFAULT_VALUE ? null : value })
              }
            />
          )}
          {modes ? (
            <PermissionModePopover
              options={[
                {
                  value: DEFAULT_VALUE,
                  label: "Default mode",
                  subtitle: "The agent's own starting mode",
                },
                ...modes.map((o) => ({
                  value: o.value,
                  label: o.name,
                  subtitle: o.description ?? null,
                })),
              ]}
              value={mode ?? DEFAULT_VALUE}
              onSelect={(value) =>
                set({ mode: value === DEFAULT_VALUE ? null : value })
              }
              warn={false}
              open={permissionOpen}
              onOpenChange={setPermissionOpen}
            />
          ) : (
            <PermissionModePopover
              options={PERMISSION_LEVEL_OPTIONS}
              value={levelOf(permission) ?? "ask-first"}
              onSelect={(value) => {
                if (isPermissionMode(value))
                  set({ permission: permissionOf(value) });
              }}
              warn={permission === "full_access"}
              open={permissionOpen}
              onOpenChange={setPermissionOpen}
            />
          )}
        </>
      }
      note={threadDefaultNote(kind, pick)}
    />
  );
}
