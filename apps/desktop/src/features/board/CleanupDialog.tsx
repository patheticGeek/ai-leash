import { askToCleanUp } from "@ai-leash/client/board";
import { ASKED_TO_CLEAN_UP } from "@ai-leash/core/text";
import { CleanupDialog as CleanupDialogView } from "@ai-leash/ui/board";
import { useToast } from "@ai-leash/ui/primitives";
import { useState } from "react";
import { host } from "../../lib/host";

// Has a thread's agent clean up. Mounted while open.
export default function CleanupDialog({
  threadId,
  onClose,
}: {
  threadId: string;
  onClose: () => void;
}) {
  const [isWorking, setIsWorking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const showToast = useToast();

  async function cleanUp() {
    setIsWorking(true);
    setError(null);
    try {
      await askToCleanUp(host, [threadId], () => crypto.randomUUID());
      onClose();
      showToast({ body: ASKED_TO_CLEAN_UP });
    } catch (err) {
      setError(String(err));
    }
    setIsWorking(false);
  }

  return (
    <CleanupDialogView
      isOpen
      isWorking={isWorking}
      error={error}
      onCleanUp={() => void cleanUp()}
      onClose={onClose}
    />
  );
}
