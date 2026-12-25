import type {
  AgentModels,
  ComposeOptions,
  ComposePick,
  PermissionChoice,
} from "@ai-leash/core/remote";
import { Icon } from "@astryxdesign/core/Icon";
import { TextInput } from "@astryxdesign/core/TextInput";
import { Brain, Gauge, Search, ShieldCheck } from "lucide-react";
import { type ReactNode, useState } from "react";
import {
  PanelEmptyState,
  PanelErrorState,
  PanelSkeletonRows,
} from "../panels/PanelStates";
import {
  findModels,
  modelName,
  optionNames,
  PERMISSIONS,
} from "./messageOptions";
import { isOptionPage, type OptionPage } from "./messageSheets";
import { PhoneNote, PhoneRows, PhoneSection, RadioRows } from "./PhoneRows";
import { type OnSheetChange, PhoneSheet } from "./PhoneSheet";
import { useLastShown } from "./useLastShown";

/** Which of what's picked is only as Settings has it. */
export type IsDefault = (page: OptionPage) => boolean;

// Who answers and how: a row for each, with what's picked under its name.
export function OptionRows({
  options,
  isDefault,
  isDisabled,
  onOpen,
}: {
  options: ComposeOptions;
  isDefault?: IsDefault;
  isDisabled?: boolean;
  onOpen: (page: OptionPage) => void;
}) {
  const { agent, mode } = options;
  const names = optionNames(options);
  const model = modelName(options);
  const rows = [
    {
      id: "models" as const,
      label: "Model",
      icon: Brain,
      picked: model === agent.name ? model : `${model} · ${agent.name}`,
    },
    ...(options.effort && options.effort.options.length > 0
      ? [
          {
            id: "effort" as const,
            label: "Effort",
            icon: Gauge,
            picked: names.effort ?? "The agent's own",
          },
        ]
      : []),
    {
      id: "permission" as const,
      label: mode ? "Mode" : "Permission",
      icon: ShieldCheck,
      picked: names.mode ?? "The agent's own",
    },
  ];
  return (
    <PhoneRows
      label="Options"
      rows={rows.map(({ id, label, icon, picked }) => {
        const value = isDefault?.(id) ? `${picked} (default)` : picked;
        return {
          id,
          label: `${label}: ${value}`,
          title: label,
          description: value,
          descriptionLines: 1,
          icon,
          hasChevron: true,
          isDisabled,
        };
      })}
      onActivate={(id) => onOpen(id as OptionPage)}
    />
  );
}

export interface OptionsSheetProps {
  // Whichever is open on the screen: this one's first page, one of its others,
  // or none of its business.
  sheet: string | null;
  // The first page, by the name the screen has for it. The rest is opened from
  // it, or without one from the screen's own rows.
  first?: { name: string; title: string; content: ReactNode };
  // More pages than the options' own.
  pages?: Readonly<Record<string, { title: string; content: ReactNode }>>;
  onSheetChange: OnSheetChange<OptionPage>;
  // Null until the computer has said.
  options: ComposeOptions | null;
  onPick: (pick: ComposePick) => void;
  // Null until the computer has said.
  models: readonly AgentModels[] | null;
  modelsError: string | null;
  onReloadModels: () => void;
}

// A sheet that who answers and how can be picked in: one row per setting, each
// with a page of its own to pick on, which applies it and goes back.
export function OptionsSheet({
  sheet,
  first,
  pages = {},
  onSheetChange,
  options,
  onPick,
  models,
  modelsError,
  onReloadModels,
}: OptionsSheetProps) {
  const isOpen =
    sheet !== null &&
    (sheet === first?.name || isOptionPage(sheet) || sheet in pages);
  const shown = useLastShown(isOpen ? sheet : null);
  const page = isOptionPage(shown) && options ? shown : null;

  // The search begins empty each time.
  const [query, setQuery] = useState("");
  const isSearching = isOpen && page === "models";
  const [wasSearching, setWasSearching] = useState(isSearching);
  if (isSearching !== wasSearching) {
    setWasSearching(isSearching);
    if (isSearching) setQuery("");
  }

  const back = () => onSheetChange(null);
  const pick = (picked: ComposePick) => {
    onPick(picked);
    back();
  };
  const other = shown ? pages[shown] : undefined;
  const { title, content } =
    page && options
      ? {
          title:
            page === "models"
              ? "Model"
              : page === "effort"
                ? "Effort"
                : options.mode
                  ? "Mode"
                  : "Permission",
          content:
            page === "models" ? (
              <Models
                agents={models}
                error={modelsError}
                onReload={onReloadModels}
                picked={options}
                query={query}
                onPick={pick}
              />
            ) : page === "effort" ? (
              <>
                <PhoneNote>
                  How much work goes into an answer. More takes longer and uses
                  more of your limits.
                </PhoneNote>
                <RadioRows
                  label="Effort"
                  rows={options.effort?.options ?? []}
                  value={options.effort?.value}
                  onChange={(effort) => pick({ effort })}
                />
              </>
            ) : options.mode ? (
              <RadioRows
                label="Mode"
                rows={options.mode.options}
                value={options.mode.value}
                onChange={(mode) => pick({ mode })}
              />
            ) : (
              <RadioRows
                label="Permission"
                rows={PERMISSIONS}
                value={options.permission}
                onChange={(permission) =>
                  pick({ permission: permission as PermissionChoice })
                }
              />
            ),
        }
      : (other ?? first ?? { title: "Options", content: null });
  return (
    <PhoneSheet
      isOpen={isOpen}
      onClose={() => onSheetChange(null, true)}
      title={title}
      onBack={first && (page || other) ? back : undefined}
      height={page === "models" ? "tall" : "hug"}
      top={
        page === "models" &&
        models && (
          <TextInput
            label="Search models"
            isLabelHidden
            width="100%"
            placeholder="Search models"
            startIcon={<Icon icon={Search} size="md" />}
            hasClear
            value={query}
            onChange={setQuery}
          />
        )
      }
    >
      {content}
    </PhoneSheet>
  );
}

// Every model of every agent that can answer, or those with `query` in them.
function Models({
  agents,
  error,
  onReload,
  picked,
  query,
  onPick,
}: {
  agents: readonly AgentModels[] | null;
  error: string | null;
  onReload: () => void;
  picked: Pick<ComposeOptions, "agent" | "model">;
  query: string;
  // No model: the agent's own default.
  onPick: (pick: { agent: string; model?: string }) => void;
}) {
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
  if (found.length === 0) {
    return (
      <PanelEmptyState
        icon={Search}
        title="No models found"
        description="Try another name."
      />
    );
  }
  return found.map((agent) => (
    <PhoneSection key={agent.id} title={agent.name}>
      <RadioRows
        label={agent.name}
        rows={rowsOf(agent, query.trim())}
        value={agent.id === picked.agent.id ? picked.model : undefined}
        onChange={(model) =>
          onPick({ agent: agent.id, ...(model ? { model } : {}) })
        }
      />
    </PhoneSection>
  ));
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
