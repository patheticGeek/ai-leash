import type { ListedProject } from "@ai-leash/core/remote";
import {
  AtSign,
  FolderMinus,
  MessagesSquare,
  SquareKanban,
} from "lucide-react";
import { RemoveProjectDialog } from "../panels/dialogs";
import { PhoneDivider, PhoneNote, PhoneRows } from "./PhoneRows";
import { type OnSheetChange, PhoneSheet } from "./PhoneSheet";
import type { ProjectActionSheet } from "./projectActionSheets";

export interface ProjectActionsProps {
  // What a tap on it doesn't open: one of these.
  onOpenBoard?: () => void;
  onOpenThread?: () => void;
  // Left out while there's no thread of its own to mention, or no message to
  // write it in.
  onMention?: () => void;
  // Left out where it can't be, with why.
  onRemove?: () => void;
  reason?: string;
  isRemoving: boolean;
}

export interface ProjectActionsSheetsProps extends ProjectActionsProps {
  project: ListedProject | null;
  sheet: ProjectActionSheet | null;
  onSheetChange: OnSheetChange<ProjectActionSheet>;
}

// What can be done to a project, from its row: the desktop's menu, with its
// words and its confirmation.
export function ProjectActionsSheets({
  project,
  sheet,
  onSheetChange,
  onOpenBoard,
  onOpenThread,
  onMention,
  onRemove,
  reason,
  isRemoving,
}: ProjectActionsSheetsProps) {
  if (!project) return null;
  const { name, threadCount = 0 } = project;
  const close = () => onSheetChange(null);
  const options = [
    ...(onOpenBoard
      ? [
          {
            id: "board",
            label: "Open board",
            icon: SquareKanban,
            run: onOpenBoard,
          },
        ]
      : []),
    ...(onOpenThread
      ? [
          {
            id: "thread",
            label: "Open project thread",
            icon: MessagesSquare,
            run: onOpenThread,
          },
        ]
      : []),
    ...(onMention
      ? [
          {
            id: "mention",
            label: "Mention in thread",
            icon: AtSign,
            run: onMention,
          },
        ]
      : []),
  ];
  return (
    <>
      <PhoneSheet isOpen={sheet === "menu"} onClose={close} title={name}>
        {options.length > 0 && (
          <PhoneRows
            label="Project options"
            rows={options}
            onActivate={(id) => options.find((o) => o.id === id)?.run()}
          />
        )}
        {options.length > 0 && onRemove && <PhoneDivider />}
        {onRemove && (
          <PhoneRows
            label="Remove"
            rows={[
              {
                id: "remove",
                label: "Remove project",
                icon: FolderMinus,
                isDestructive: true,
              },
            ]}
            onActivate={() => onSheetChange("remove")}
          />
        )}
        {reason && <PhoneNote>{reason}</PhoneNote>}
      </PhoneSheet>
      <RemoveProjectDialog
        project={sheet === "remove" ? { name, threadCount } : null}
        isRemoving={isRemoving}
        onCancel={close}
        onConfirm={() => onRemove?.()}
      />
    </>
  );
}
