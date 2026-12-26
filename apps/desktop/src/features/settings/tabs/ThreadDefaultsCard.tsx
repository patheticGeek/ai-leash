import type { Preferences } from "@ai-leash/core/types";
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
import { useAgents } from "../../../data/agents";
import { useBackends, useDefaultBackendId } from "../../../data/backends";
import { usePreference, useSetPreferences } from "../../../data/preferences";
import {
  modelRows,
  optionKey,
  parseOptionKey,
} from "../../../lib/agentOptions";

// Sentinel for "the backend's own default" — the pickers need a non-empty key.
const DEFAULT_VALUE = "__backend_default__";

type Role = ThreadDefaultRole["kind"];

type Field = "Backend" | "Model" | "Effort" | "AgentMode" | "Permission";

// One role's preference fields as a patch (`sideThreadDefaultModel`, …).
function patchFor(
  kind: Role,
  fields: Partial<Record<Field, string>>,
): Partial<Preferences> {
  const patch: Record<string, string> = {};
  for (const [field, value] of Object.entries(fields)) {
    patch[`${kind}Default${field}`] = value;
  }
  return patch as Partial<Preferences>;
}

// Where a thread's agent and model come from while the default is picked.
const FALLBACK_NOTE: Record<Role, string> = {
  sideThread: "Uses the default agent, with its own default model.",
  projectThread:
    "Uses the default agent, with its last-used or own default model.",
  taskThread: "Task overrides win; otherwise uses the default agent.",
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
  const backendId = usePreference(`${kind}DefaultBackend`);
  const model = usePreference(`${kind}DefaultModel`);
  const effort = usePreference(`${kind}DefaultEffort`);
  const agentMode = usePreference(`${kind}DefaultAgentMode`);
  const permission = usePreference(`${kind}DefaultPermission`);
  const setPreferences = useSetPreferences();
  const backends = useBackends();
  const agents = useAgents();
  const loading = agents.some((agent) => agent.isLoading);
  const [modelOpen, setModelOpen] = useState(false);
  const [permissionOpen, setPermissionOpen] = useState(false);

  // With the default picked, the agent that answers is the default
  // agent, so its levels and modes are what the pickers offer.
  const defaultBackendId = useDefaultBackendId();
  const effectiveId = backendId || defaultBackendId;
  const defaultLabel = `${
    backends.find((b) => b.id === defaultBackendId)?.label ?? "Agent"
  }'s default`;
  // The picker's first row: no agent of its own, so the thread starts with
  // the default agent on its default model.
  const defaultOption: PickerDefault = {
    key: DEFAULT_VALUE,
    label: "Default agent",
    description: `Starts with the default agent, ${
      backends.find((b) => b.id === defaultBackendId)?.label ?? "none set"
    }, on its default model.`,
  };
  // An agent alone, without a model, too: its permission, mode and effort
  // pickers follow it, and the model stays its own default.
  const modelOptions = modelRows(agents, backends, true);
  const activeKey = backendId
    ? modelOptions.some((o) => o.key === optionKey(backendId, model || null))
      ? optionKey(backendId, model || null)
      : optionKey(backendId, null)
    : DEFAULT_VALUE;
  const offered = agents.find((agent) => agent.id === effectiveId);
  // The app's own agent isn't given one by its settings.
  const effortOptions = offered?.isExternal
    ? offered.effort?.options
    : undefined;
  const modes = offered?.mode?.options;

  function selectModel(key: string) {
    if (key === DEFAULT_VALUE) {
      setPreferences(
        patchFor(kind, { Backend: "", Model: "", Effort: "", AgentMode: "" }),
      );
      return;
    }
    const [id, picked] = parseOptionKey(key);
    // Another agent's effort level and mode don't carry over.
    setPreferences(
      patchFor(kind, {
        Backend: id,
        Model: picked ?? "",
        ...(id !== backendId ? { Effort: "", AgentMode: "" } : {}),
      }),
    );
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
              value={effort || DEFAULT_VALUE}
              onSelect={(value) =>
                setPreferences(
                  patchFor(kind, {
                    Effort: value === DEFAULT_VALUE ? "" : value,
                  }),
                )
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
              value={agentMode || DEFAULT_VALUE}
              onSelect={(value) =>
                setPreferences(
                  patchFor(kind, {
                    AgentMode: value === DEFAULT_VALUE ? "" : value,
                  }),
                )
              }
              warn={false}
              open={permissionOpen}
              onOpenChange={setPermissionOpen}
            />
          ) : (
            <PermissionModePopover
              options={PERMISSION_LEVEL_OPTIONS}
              value={permission}
              onSelect={(value) =>
                setPreferences(patchFor(kind, { Permission: value }))
              }
              warn={permission === "full-access"}
              open={permissionOpen}
              onOpenChange={setPermissionOpen}
            />
          )}
        </>
      }
      note={
        !backendId
          ? FALLBACK_NOTE[kind]
          : !model
            ? "No model picked: uses this agent's own default model."
            : undefined
      }
    />
  );
}
