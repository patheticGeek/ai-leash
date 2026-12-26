import type { BoardEpic } from "@ai-leash/core/types";
import { EpicsDialog as EpicsDialogView } from "@ai-leash/ui/board";
import { host } from "../../lib/host";

// A board's epics (`EpicsDialog` in @ai-leash/ui/board); each change is saved
// as it's made, and the board has it once it's told anew.
export default function EpicsDialog({
  open,
  onOpenChange,
  projectId,
  epics,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  // Undefined until the window has the project.
  projectId: string | undefined;
  epics: BoardEpic[];
}) {
  return (
    <EpicsDialogView
      open={open}
      onOpenChange={onOpenChange}
      epics={epics}
      onCreate={async (title) => {
        if (projectId === undefined) return;
        await host.request("board.create_epic", { projectId, title });
      }}
      onUpdate={(epicId, patch) =>
        void host.request("board.update_epic", { epicId, ...patch })
      }
      onDelete={(epicId) => void host.request("board.delete_epic", { epicId })}
    />
  );
}
