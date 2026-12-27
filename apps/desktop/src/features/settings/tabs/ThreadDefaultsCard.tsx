import type { ThreadPickPatch } from "@ai-leash/core/types";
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

type Role = ThreadDefaultRole["kind"];

// Where a thread's agent and model come from while the default is picked.
const FALLBACK_NOTE: Record<Role, string> = {
  sideThreads: "Uses the default agent, with its own default model.",
  projectThreads:
    "Uses the default agent, with its last-used or own default model.",
  taskThreads: "Task overrides win; otherwise uses the default agent.",
};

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
  const {
    agent,
    model = null,
    effort,
    mode,
    permission = "ask_first",
  } = usePreference(kind);
  const set = (patch: ThreadPickPatch) => setPreferences({ [kind]: patch });
  const configs = useAgentConfigs();
  const agents = useAgents();
  const loading = agents.some((agent) => agent.isLoading);
  const [modelOpen, setModelOpen] = useState(false);
  const [permissionOpen, setPermissionOpen] = useState(false);

  // With the default picked, the agent that answers is the default
  // agent, so its levels and modes are what the pickers offer.
  const defaultId = useDefaultAgent();
  const effectiveId = agent ?? defaultId;
  const defaultLabel = `${
    configs.find((c) => c.id === defaultId)?.name ?? "Agent"
  }'s default`;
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
  const offered = agents.find((agent) => agent.id === effectiveId);
  // The app's own agent isn't given one by its settings.
  const effortOptions = offered?.isExternal
    ? offered.effort?.options
    : undefined;
  const modes = offered?.mode?.options;

  function selectModel(key: string) {
    if (key === DEFAULT_VALUE) {
      set({ agent: null, model: null, effort: null, mode: null });
      return;
    }
    const [id, picked] = parseOptionKey(key);
    // Another agent's effort level and mode don't carry over.
    set({
      agent: id,
      model: picked,
      ...(id !== agent ? { effort: null, mode: null } : {}),
    });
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
            triggerLabel={
              modelOptions.find((o) => o.key === activeKey)?.label ??
              defaultLabel
            }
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
      note={
        !agent
          ? FALLBACK_NOTE[kind]
          : !model
            ? "No model picked: uses this agent's own default model."
            : undefined
      }
    />
  );
}
