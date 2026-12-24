import type {
  Choices,
  ComposeOptions,
  ComposePick,
  PermissionChoice,
} from "@ai-leash/core/remote";
import { Icon } from "@astryxdesign/core/Icon";
import {
  SegmentedControl,
  SegmentedControlItem,
} from "@astryxdesign/core/SegmentedControl";
import { ChevronRight } from "lucide-react";
import { PanelRows } from "../panels/PanelRows";
import { CheckRows } from "./CheckRows";
import { modelName, PERMISSIONS } from "./messageOptions";
import { SheetPart } from "./SheetPart";

/** As many levels as fit beside each other on a phone. */
const MAX_SEGMENTS = 4;

// Who answers and how, as parts of a sheet: a message's, or a task's.
export function OptionParts({
  options,
  onPick,
  onOpenModels,
}: {
  options: ComposeOptions;
  onPick: (pick: ComposePick) => void;
  onOpenModels: () => void;
}) {
  const { agent, effort, mode, permission } = options;
  const model = modelName(options);
  return (
    <>
      <SheetPart label="Model">
        <PanelRows
          label="Model"
          isInset={false}
          onActivate={onOpenModels}
          rows={[
            {
              id: "model",
              label: model,
              description: model === agent.name ? undefined : agent.name,
              endContent: (
                <Icon icon={ChevronRight} size="sm" color="secondary" />
              ),
            },
          ]}
        />
      </SheetPart>
      {effort && effort.options.length > 0 && (
        <SheetPart label="Effort">
          <Effort
            choices={effort}
            onChange={(value) => onPick({ effort: value })}
          />
        </SheetPart>
      )}
      {mode ? (
        <SheetPart label="Mode">
          <CheckRows
            label="Mode"
            rows={mode.options}
            value={mode.value}
            onChange={(value) => onPick({ mode: value })}
          />
        </SheetPart>
      ) : (
        <SheetPart label="Permission">
          <CheckRows
            label="Permission"
            rows={PERMISSIONS}
            value={permission}
            onChange={(value) =>
              onPick({ permission: value as PermissionChoice })
            }
          />
        </SheetPart>
      )}
    </>
  );
}

function Effort({
  choices: { options, value },
  onChange,
}: {
  choices: Choices;
  onChange: (value: string) => void;
}) {
  if (options.length > MAX_SEGMENTS) {
    return (
      <CheckRows
        label="Effort"
        rows={options}
        value={value}
        onChange={onChange}
      />
    );
  }
  return (
    <SegmentedControl
      label="Effort"
      size="lg"
      layout="fill"
      value={value ?? ""}
      onChange={onChange}
    >
      {options.map((o) => (
        <SegmentedControlItem key={o.value} value={o.value} label={o.name} />
      ))}
    </SegmentedControl>
  );
}
