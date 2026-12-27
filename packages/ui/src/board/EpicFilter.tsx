import type { BoardEpic } from "@ai-leash/core/types";
import { Selector, type SelectorProps } from "@astryxdesign/core/Selector";
import { ALL_EPICS, NO_EPIC } from "./boardEpics";
import { EpicToken } from "./TaskMeta";

export function EpicFilter({
  value,
  onChange,
  epics,
  ...look
}: {
  value: string;
  onChange: (epicFilter: string) => void;
  epics: readonly BoardEpic[];
} & Pick<SelectorProps, "size" | "variant" | "width">) {
  return (
    <Selector
      label="Filter by epic"
      isLabelHidden
      {...look}
      value={value}
      onChange={onChange}
      options={[
        { value: ALL_EPICS, label: "All epics" },
        { value: NO_EPIC, label: "No epic" },
        ...(epics.length > 0 ? [{ type: "divider" as const }] : []),
        ...epics.map((e) => ({ value: e.id, label: e.title })),
      ]}
      renderOption={(o) => {
        const epic = epics.find((e) => e.id === o.value);
        return epic ? <EpicToken epic={epic} /> : o.label;
      }}
    />
  );
}
