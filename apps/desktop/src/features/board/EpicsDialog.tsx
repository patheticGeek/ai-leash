import type { Epic } from "@ai-leash/core/types";
import { EpicsDialog as EpicsDialogView } from "@ai-leash/ui/board";
import { api } from "../../lib/tauriApi";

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
        await api.createEpic(projectRoot, { title });
      }}
      onUpdate={(epicId, patch) => void api.updateEpic(epicId, patch)}
      onDelete={(epicId) => void api.deleteEpic(epicId)}
    />
  );
}
