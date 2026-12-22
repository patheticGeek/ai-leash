import type { Board } from "@ai-leash/core/types";
import { BoardSettingsDialog as BoardSettingsDialogView } from "@ai-leash/ui/board";
import { api } from "../../lib/tauriApi";

// For non-git projects, where tasks share one checkout, whether several may
// be in progress at once.
export default function BoardSettingsDialog({
  open,
  onOpenChange,
  projectRoot,
  board,
  sharedCheckout,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projectRoot: string;
  board: Board | undefined;
  sharedCheckout: boolean;
}) {
  return (
    <BoardSettingsDialogView
      open={open}
      onOpenChange={onOpenChange}
      isParallel={board?.parallelMainCheckoutTasks ?? false}
      sharedCheckout={sharedCheckout}
      onSave={async (isParallel) => {
        if (sharedCheckout) {
          await api.setParallelMainCheckoutTasks(projectRoot, isParallel);
        }
        onOpenChange(false);
      }}
    />
  );
}
