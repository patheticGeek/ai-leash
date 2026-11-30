import { HStack, VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { Sparkles } from "lucide-react";
import { useState } from "react";
import { useBackendModels, useBackends } from "../../../data/backends";
import { usePreference, useSetPreferences } from "../../../data/preferences";
import { useAcpAgentCatalog } from "../../../lib/acpCatalogQuery";
import type { Preferences } from "../../../lib/tauriApi";
import EffortPickerPopover from "../../chat/components/popovers/EffortPickerPopover";
import ModelPickerPopover, {
  type PickerOption,
} from "../../chat/components/popovers/ModelPickerPopover";
import PermissionModePopover, {
  ASK_BYPASS_OPTIONS,
} from "../../chat/components/popovers/PermissionModePopover";
import { optionKey, parseOptionKey } from "../../chat/hooks/useChatSession";
import { SettingsCard, SettingsRow } from "../SettingsCard";

// Sentinel for "the backend's own default" — the pickers need a non-empty key.
const DEFAULT_VALUE = "__backend_default__";

type Role = "sideChat" | "projectChat" | "subAgent" | "taskChat";

type Field = "Backend" | "Model" | "Effort" | "AgentMode" | "Permission";

// One role's preference fields as a patch (`sideChatDefaultModel`, …).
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

// Where a chat's agent and model come from while "Backend default" is picked.
const FALLBACK_NOTE: Record<Role, string> = {
  sideChat:
    "Uses the agent the main chat started on, with that agent's own default model.",
  projectChat:
    "Uses the app's default agent (the last one picked in any chat), with its last-used or own default model.",
  subAgent:
    "Uses the parent chat's provider and model, unless the call names an agent.",
  taskChat:
    "Uses the task's own agent if it sets one, else the board's, else the app's default agent (the last one picked in any chat).",
};

// One chat type's global defaults: the same three pickers as the chat's
// footer toolbar. Like the chat, the thinking and permission pickers follow
// the picked agent — its own levels and modes, read from the catalog Rust
// caches (no session needed) — and Ask/Bypass when it has none.
export default function ChatDefaultsCard({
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
  const [modelOpen, setModelOpen] = useState(false);
  const [permissionOpen, setPermissionOpen] = useState(false);

  // Grouped by backend like the chat's model picker, from cached lists only.
  const modelOptions: PickerOption[] = [
    {
      key: DEFAULT_VALUE,
      label: "Backend default",
      subtitle: "Whichever agent and model the chat starts with",
      section: "Default",
    },
    ...backends
      .filter((b) => b.enabled)
      .flatMap((b) => {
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
        return models?.length
          ? models.map((m) => ({
              key: optionKey(b.id, m.value),
              label: m.name,
              subtitle,
              section: b.label,
            }))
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
  const config = backends.find((b) => b.id === backendId);
  const entry =
    config?.kind === "acp"
      ? catalog.find((e) => e.id === backendId)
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
    // Another agent's thinking level and mode don't carry over.
    setPreferences(
      patchFor(kind, {
        Backend: id,
        Model: picked ?? "",
        ...(id !== backendId ? { Effort: "", AgentMode: "" } : {}),
      }),
    );
  }

  return (
    <SettingsCard title={title}>
      <SettingsRow
        title="Defaults"
        icon={Sparkles}
        description={description}
        detail={
          <VStack gap={2}>
            <HStack gap={1}>
              <ModelPickerPopover
                options={modelOptions}
                activeKey={activeKey}
                onSelect={selectModel}
                triggerLabel={
                  modelOptions.find((o) => o.key === activeKey)?.label ??
                  "Backend default"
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
                  options={ASK_BYPASS_OPTIONS}
                  value={permission}
                  onSelect={(value) =>
                    setPreferences(patchFor(kind, { Permission: value }))
                  }
                  warn={permission === "bypass"}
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
        }
      />
    </SettingsCard>
  );
}
