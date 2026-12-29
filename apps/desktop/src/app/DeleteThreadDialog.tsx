import { askToCleanUp } from "@ai-leash/client/board";
import { ASKED_TO_CLEAN_UP } from "@ai-leash/core/text";
import type { Thread } from "@ai-leash/core/types";
import { DeleteThreadDialog as DeleteThreadDialogView } from "@ai-leash/ui/panels";
import { useToast } from "@ai-leash/ui/primitives";
import { useState } from "react";
import { useThreadRow } from "../data/threads";
import { host } from "../lib/host";
import { withCleanup } from "../lib/withCleanup";

// Confirms a nav panel delete before it happens. A still-running turn is
// stopped first by the backend (`delete_thread`'s
// `cancel_and_await_idle`), so the dialog only needs to say so.
export default function DeleteThreadDialog({
  thread,
  onCancel,
  onConfirm,
}: {
  thread: Thread | null;
  onCancel: () => void;
  onConfirm: (id: string) => Promise<void>;
}) {
  const [isDeleting, setIsDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const showToast = useToast();
  const row = useThreadRow(thread?.id);
  const isRunning = row?.runningSince !== undefined;

  const cancel = () => {
    setError(null);
    onCancel();
  };

  async function cleanUp(threadId: string) {
    setIsDeleting(true);
    try {
      await askToCleanUp(host, [threadId], () => crypto.randomUUID());
      cancel();
      showToast({ body: ASKED_TO_CLEAN_UP });
    } catch (err) {
      setError(String(err));
    }
    setIsDeleting(false);
  }

  async function confirm() {
    if (!thread) return;
    setIsDeleting(true);
    const id = thread.id;
    await withCleanup(
      () => onConfirm(id),
      () => {
        setIsDeleting(false);
        cancel();
      },
    );
  }

  return (
    <DeleteThreadDialogView
      thread={thread}
      isRunning={isRunning}
      isDeleting={isDeleting}
      needsCleanup={row?.needsCleanup}
      onCleanUp={thread ? () => void cleanUp(thread.id) : undefined}
      error={error}
      onCancel={cancel}
      onConfirm={() => void confirm()}
    />
  );
}
