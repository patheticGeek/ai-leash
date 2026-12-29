import { AlertDialog } from "@astryxdesign/core/AlertDialog";
import { cleanUpLabel, LEFT_SOMETHING } from "./cleanupText";

export interface CleanupDialogProps {
  isOpen: boolean;
  isWorking: boolean;
  // Why the agent couldn't be asked.
  error: string | null;
  onCleanUp: () => void;
  onClose: () => void;
}

// Asks a thread's agent to clean up what it left behind, from the thread's
// menu, there and on the phone.
export default function CleanupDialog({
  isOpen,
  isWorking,
  error,
  onCleanUp,
  onClose,
}: CleanupDialogProps) {
  const description = `${LEFT_SOMETHING} You're asked about it again before it's marked as done.`;
  return (
    <AlertDialog
      isOpen={isOpen}
      onOpenChange={(open) => !open && onClose()}
      title="Clean up?"
      description={
        error ? `${description} That didn't work: ${error}` : description
      }
      actionLabel={cleanUpLabel()}
      actionVariant="primary"
      isActionLoading={isWorking}
      onAction={onCleanUp}
    />
  );
}
