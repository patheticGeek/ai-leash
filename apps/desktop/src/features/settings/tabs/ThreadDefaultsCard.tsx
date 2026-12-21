import { Spinner } from "@astryxdesign/core/Spinner";
import { HStack, VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { Sparkles } from "lucide-react";
import { useState } from "react";
import {
  isUsable,
  useBackendModels,
  useBackends,
  useDefaultBackendId,
} from "../../../data/backends";
import { usePreference, useSetPreferences } from "../../../data/preferences";
import {
  useAcpAgentCatalog,
  useAcpDiscovering,
} from "../../../lib/acpCatalogQuery";
import type { Preferences } from "../../../lib/tauriApi";
import EffortPickerPopover from "../../thread/components/popovers/EffortPickerPopover";
import ModelPickerPopover, {
  type PickerDefault,
  type PickerOption,
} from "../../thread/components/popovers/ModelPickerPopover";
import PermissionModePopover from "../../thread/components/popovers/PermissionModePopover";
import { PERMISSION_LEVEL_OPTIONS } from "../../thread/components/popovers/permissionModes";
import { optionKey, parseOptionKey } from "../../thread/hooks/useThread";
import { SettingsRow } from "../SettingsCard";

// Sentinel for "the backend's own default" — the pickers need a non-empty key.
const DEFAULT_VALUE = "__backend_default__";

type Role = "sideThread" | "projectThread" | "taskThread";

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
// own levels and modes, read from the catalog Rust caches (no session needed)
// — and AI Leash's own permission levels for one that advertises none.
export default function ThreadDefaultsCard({
  title,
  description,
  kind,
}: {
  title: string;
  description: string;
  kind: Role;
}) {
  const backendId = usePreference(`${kind}DefaultBackend`);
  const model = usePreference(`${kind}DefaultModel`);
  const effort = usePreference(`${kind}DefaultEffort`);
  const agentMode = usePreference(`${kind}DefaultAgentMode`);
  const permission = usePreference(`${kind}DefaultPermission`);
  const setPreferences = useSetPreferences();
  const backends = useBackends();
  const modelsByBackend = useBackendModels();
  const catalog = useAcpAgentCatalog();
  const loading = useAcpDiscovering();
  const [modelOpen, setModelOpen] = useState(false);
  const [permissionOpen, setPermissionOpen] = useState(false);

  // With the default picked, the agent that answers is the default
  // agent, so its levels and modes are what the pickers offer.
  const defaultBackendId = useDefaultBackendId();
  const effectiveId = backendId || defaultBackendId;
  const defaultLabel = `${
    backends.find((b) => b.id === defaultBackendId)?.label ?? "Agent"
  }'s default`;
  // Grouped by backend like the thread's model picker, from cached lists only.
  // The picker's first row: no agent of its own, so the thread starts with
  // the default agent on its default model.
  const defaultOption: PickerDefault = {
    key: DEFAULT_VALUE,
    label: "Default agent",
    description: `Starts with the default agent, ${
      backends.find((b) => b.id === defaultBackendId)?.label ?? "none set"
    }, on its default model.`,
  };
  const modelOptions: PickerOption[] = [
    ...backends.filter(isUsable).flatMap((b) => {
      const models =
        b.kind === "acp"
          ? catalog
              .find((e) => e.id === b.id)
              ?.modelOptions?.options.map((o) => ({
                value: o.value,
                name: o.name,
              }))
          : modelsByBackend[b.id]?.map((m) => ({
              value: m.name,
              name: m.name,
            }));
      const subtitle =
        b.kind === "ollama" ? "Ollama" : b.kind === "acp" ? "ACP" : "API";
      // A backend alone, without a model: its permission, mode and effort
      // pickers follow it, and the model stays its own default.
      return models?.length
        ? [
            {
              key: optionKey(b.id, null),
              label: `${b.label}'s default`,
              subtitle,
              section: b.label,
            },
            ...models.map((m) => ({
              key: optionKey(b.id, m.value),
              label: m.name,
              subtitle,
              section: b.label,
            })),
          ]
        : [
            {
              key: optionKey(b.id, null),
              label: b.label,
              subtitle,
              section: b.label,
            },
          ];
    }),
  ];
  const activeKey = backendId
    ? modelOptions.some((o) => o.key === optionKey(backendId, model || null))
      ? optionKey(backendId, model || null)
      : optionKey(backendId, null)
    : DEFAULT_VALUE;
  const config = backends.find((b) => b.id === effectiveId);
  const entry =
    config?.kind === "acp"
      ? catalog.find((e) => e.id === effectiveId)
      : undefined;
  const effortOptions = entry?.effortOptions?.options;
  const modes = entry?.modeOptions?.options;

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
    <SettingsRow
      title={title}
      icon={Sparkles}
      description={description}
      detail={
        loading ? (
          <HStack gap={2} vAlign="center">
            <Spinner size="sm" aria-label="Loading models" />
            <Text type="supporting" size="xsm" color="secondary">
              Loading models…
            </Text>
          </HStack>
        ) : (
          <VStack gap={2}>
            <HStack gap={1}>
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
            </HStack>
            {!backendId && (
              <Text type="supporting" size="xsm" color="secondary">
                {FALLBACK_NOTE[kind]}
              </Text>
            )}
            {backendId && !model && (
              <Text type="supporting" size="xsm" color="secondary">
                No model picked: uses this agent's own default model.
              </Text>
            )}
          </VStack>
        )
      }
    />
  );
}
