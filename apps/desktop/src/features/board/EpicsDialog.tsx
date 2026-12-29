import {
  type EpicsDialogProps,
  EpicsDialog as EpicsDialogView,
} from "@ai-leash/ui/board";
import { host } from "../../lib/host";

// A board's epics (`EpicsDialog` in @ai-leash/ui/board); each change is saved
// as it's made, and the board has it once it's told anew.
export default function EpicsDialog({
  open,
  onOpenChange,
  projectId,
  ...board
}: Omit<EpicsDialogProps, "onCreate" | "onUpdate" | "onDelete"> & {
  // Undefined until the window has the project.
  projectId: string | undefined;
}) {
  return (
    <EpicsDialogView
      open={open}
      onOpenChange={onOpenChange}
      {...board}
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
