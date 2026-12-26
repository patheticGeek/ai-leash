import type { BoardEpic } from "@ai-leash/core/types";
import { Layers } from "lucide-react";
import { ALL_EPICS, NO_EPIC } from "../board/boardEpics";
import { EpicToken } from "../board/TaskMeta";
import { PhoneDivider, PhoneRows, RadioRows, SwitchRow } from "./PhoneRows";
import { PhoneSheet } from "./PhoneSheet";

// Which epic's tasks the board shows and whether they're in groups, with a way
// to the epics themselves.
export function BoardFilterSheet({
  isOpen,
  onClose,
  epics,
  value,
  onChange,
  groupByEpic,
  onGroupByEpicChange,
  onOpenEpics,
}: {
  isOpen: boolean;
  onClose: () => void;
  epics: readonly BoardEpic[];
  // ALL_EPICS, NO_EPIC or an epic's id.
  value: string;
  onChange: (value: string) => void;
  groupByEpic: boolean;
  onGroupByEpicChange: (groupByEpic: boolean) => void;
  onOpenEpics: () => void;
}) {
  return (
    <PhoneSheet isOpen={isOpen} onClose={onClose} title="Show tasks">
      <RadioRows
        label="Epic"
        rows={[
          { value: ALL_EPICS, name: "All epics" },
          ...epics
            .filter((e) => !e.isArchived || e.id === value)
            .map((epic) => ({
              value: epic.id,
              name: epic.title,
              title: <EpicToken epic={epic} size="md" />,
            })),
          { value: NO_EPIC, name: "No epic" },
        ]}
        value={value}
        onChange={onChange}
      />
      <PhoneDivider />
      <SwitchRow
        label="Group by epic"
        value={groupByEpic}
        onChange={onGroupByEpicChange}
      />
      <PhoneRows
        label="Epics"
        rows={[
          { id: "epics", label: "Edit epics", icon: Layers, hasChevron: true },
        ]}
        onActivate={onOpenEpics}
      />
    </PhoneSheet>
  );
}
