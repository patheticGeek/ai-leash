import type { AgentModels, ComposeOptions } from "@ai-leash/core/remote";
import { BottomSheet } from "@astryxdesign/core/BottomSheet";
import { Icon } from "@astryxdesign/core/Icon";
import { VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { TextInput } from "@astryxdesign/core/TextInput";
import { Search } from "lucide-react";
import { useState } from "react";
import {
  PanelEmptyState,
  PanelErrorState,
  PanelSkeletonRows,
} from "../panels/PanelStates";
import { CheckRows } from "./CheckRows";
import { findModels } from "./messageOptions";

export interface ModelsSheetProps {
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
  // Null until the computer has said.
  agents: readonly AgentModels[] | null;
  error: string | null;
  onReload: () => void;
  // What's picked now.
  picked: Pick<ComposeOptions, "agent" | "model">;
  // No model: the agent's own default.
  onPick: (pick: { agent: string; model?: string }) => void;
}

// Every model of every agent that can answer, under a search. It opens over the
// options, so Back is to those.
export function ModelsSheet({
  isOpen,
  onOpenChange,
  ...list
}: ModelsSheetProps) {
  return (
    <BottomSheet
      isOpen={isOpen}
      onOpenChange={onOpenChange}
      label="Models"
      height="tall"
    >
      {/* Its search begins empty each time. */}
      {isOpen && <Models {...list} />}
    </BottomSheet>
  );
}

function Models({
  agents,
  error,
  onReload,
  picked,
  onPick,
}: Omit<ModelsSheetProps, "isOpen" | "onOpenChange">) {
  const [query, setQuery] = useState("");
  if (!agents) {
    return error ? (
      <PanelErrorState
        title="Couldn't load the models"
        error={error}
        onRetry={onReload}
      />
    ) : (
      <PanelSkeletonRows />
    );
  }
  const found = findModels(agents, query);
  return (
    <VStack gap={4}>
      <TextInput
        label="Search models"
        isLabelHidden
        size="lg"
        placeholder="Search models"
        startIcon={<Icon icon={Search} size="sm" />}
        value={query}
        onChange={setQuery}
      />
      {found.length === 0 && (
        <PanelEmptyState
          icon={Search}
          title="No models found"
          description="Try another name."
        />
      )}
      {found.map((agent) => (
        <VStack key={agent.id} gap={2}>
          <Text type="label">{agent.name}</Text>
          <CheckRows
            label={agent.name}
            rows={rowsOf(agent, query.trim())}
            value={agent.id === picked.agent.id ? picked.model : undefined}
            onChange={(model) =>
              onPick({ agent: agent.id, ...(model ? { model } : {}) })
            }
          />
        </VStack>
      ))}
    </VStack>
  );
}

function rowsOf({ models, takesAnyModel }: AgentModels, query: string) {
  if (takesAnyModel && query && !models.some((m) => m.value === query)) {
    return [...models, { value: query, name: `Use “${query}”` }];
  }
  if (models.length > 0) return models;
  return [
    {
      value: "",
      name: "Its own default",
      ...(takesAnyModel ? { description: "Or type a model's name above" } : {}),
    },
  ];
}
