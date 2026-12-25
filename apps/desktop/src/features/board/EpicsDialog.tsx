import type { Epic } from "@ai-leash/core/types";
import { EpicsDialog as EpicsDialogView } from "@ai-leash/ui/board";
import { host } from "../../lib/hostApi";

// A board's epics (`EpicsDialog` in @ai-leash/ui/board); each change is saved
// as it's made, and `board://changed` brings it back.
export default function EpicsDialog({
  open,
  onOpenChange,
  projectRoot,
  epics,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projectRoot: string;
  epics: Epic[];
}) {
  return (
    <EpicsDialogView
      open={open}
      onOpenChange={onOpenChange}
      epics={epics}
      onCreate={async (title) => {
        await host.board.createEpic(projectRoot, { title });
      }}
      onUpdate={(epicId, patch) => void host.board.updateEpic(epicId, patch)}
      onDelete={(epicId) => void host.board.deleteEpic(epicId)}
    />
  );
}
