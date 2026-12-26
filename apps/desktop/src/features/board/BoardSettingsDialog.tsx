import type { Board } from "@ai-leash/core/types";
import { BoardSettingsDialog as BoardSettingsDialogView } from "@ai-leash/ui/board";
import { host } from "../../lib/host";

// For non-git projects, where tasks share one checkout, whether several may
// be in progress at once.
export default function BoardSettingsDialog({
  open,
  onOpenChange,
  projectId,
  board,
  sharedCheckout,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  // Undefined until the window has the project.
  projectId: string | undefined;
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
        if (sharedCheckout && projectId !== undefined) {
          await host.request("board.update", {
            projectId,
            parallelMainCheckoutTasks: isParallel,
          });
        }
        onOpenChange(false);
      }}
    />
  );
}
