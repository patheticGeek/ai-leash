import {
  DEFAULT_TASK_SORT,
  isTaskSort,
  TASK_SORTS,
} from "@ai-leash/core/board";
import { Selector } from "@astryxdesign/core/Selector";
import { VStack } from "@astryxdesign/core/Stack";
import { Switch } from "@astryxdesign/core/Switch";
import { ArrowDownUp, Type } from "lucide-react";
import type { PreferencesProps } from "./preferencesProps";
import { CONTROL_WIDTH, SettingsCard, SettingsRow } from "./SettingsCard";

const SORT_OPTIONS = TASK_SORTS.map(({ value, label }) => ({
  value,
  label: value === DEFAULT_TASK_SORT ? `${label} (default)` : label,
}));

/** How every project's board looks. What a board is about, its epics and
 * tasks, is on the board itself. */
export function BoardSettings({
  values,
  onChange,
}: PreferencesProps<"boardSort" | "boardToolNames">) {
  return (
    <VStack gap={5}>
      <SettingsCard title="Tasks">
        <SettingsRow
          title="Default sort"
          icon={ArrowDownUp}
          description="The order of the tasks in every column. A board where you pick another with Sort keeps that one. Only in Manual order can you drag a card to a place within its column."
          control={
            <Selector
              label="Default sort"
              isLabelHidden
              size="sm"
              width={CONTROL_WIDTH}
              value={values.boardSort}
              onChange={(boardSort) => {
                if (isTaskSort(boardSort)) onChange({ boardSort });
              }}
              options={SORT_OPTIONS}
            />
          }
        />
      </SettingsCard>
      <SettingsCard title="Toolbar">
        <SettingsRow
          title="Show tool names"
          icon={Type}
          description="Names beside the icons of Group by epic, Sort, Tidy up and Epics. A board too narrow for them has the tools in a ⋯ menu."
          control={
            <Switch
              label="Show tool names"
              isLabelHidden
              value={values.boardToolNames}
              onChange={(boardToolNames) => onChange({ boardToolNames })}
            />
          }
        />
      </SettingsCard>
    </VStack>
  );
}
