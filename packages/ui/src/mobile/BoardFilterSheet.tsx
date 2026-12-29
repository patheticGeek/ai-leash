import type { BoardEpic } from "@ai-leash/core/types";
import { Layers, ListChecks } from "lucide-react";
import { ALL_EPICS, NO_EPIC } from "../board/boardEpics";
import { EpicToken } from "../board/TaskMeta";
import { PhoneDivider, PhoneRows, RadioRows, SwitchRow } from "./PhoneRows";
import { PhoneSheet } from "./PhoneSheet";

// Which epic's tasks the board shows (the desktop's `EpicFilter`) and whether they're in groups, with a way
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
  onTidyUp,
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
  // Left out when nothing can be changed.
  onTidyUp?: () => void;
}) {
  return (
    <PhoneSheet isOpen={isOpen} onClose={onClose} title="Show tasks">
      <RadioRows
        label="Epic"
        rows={[
          { value: ALL_EPICS, name: "All epics" },
          { value: NO_EPIC, name: "No epic" },
          ...epics.map((epic) => ({
            value: epic.id,
            name: epic.title,
            title: <EpicToken epic={epic} size="md" />,
          })),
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
        label="The board"
        rows={[
          { id: "epics", label: "Epics", icon: Layers, hasChevron: true },
          ...(onTidyUp
            ? [
                {
                  id: "tidy",
                  label: "Tidy up",
                  description: "Tasks nobody touched for a while",
                  icon: ListChecks,
                  hasChevron: true,
                },
              ]
            : []),
        ]}
        onActivate={(id) => (id === "tidy" ? onTidyUp?.() : onOpenEpics())}
      />
    </PhoneSheet>
  );
}
