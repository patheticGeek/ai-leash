import { DeleteThreadDialog as DeleteThreadDialogView } from "@ai-leash/ui/panels";
import { useState } from "react";
import type { ThreadSummary } from "../data/threads";
import { useGenerating } from "../lib/generatingQuery";
import { withCleanup } from "../lib/withCleanup";

// Confirms a nav panel delete before it happens. A still-running turn is
// stopped first by the backend (`delete_thread`'s
// `cancel_and_await_idle`), so the dialog only needs to say so.
export default function DeleteThreadDialog({
  thread,
  onCancel,
  onConfirm,
}: {
  thread: ThreadSummary | null;
  onCancel: () => void;
  onConfirm: (id: string) => Promise<void>;
}) {
  const [isDeleting, setIsDeleting] = useState(false);
  const isRunning = useGenerating(thread?.id ?? "").active;

  async function confirm() {
    if (!thread) return;
    setIsDeleting(true);
    const id = thread.id;
    await withCleanup(
      () => onConfirm(id),
      () => {
        setIsDeleting(false);
        onCancel();
      },
    );
  }

  return (
    <DeleteThreadDialogView
      thread={thread}
      isRunning={isRunning}
      isDeleting={isDeleting}
      onCancel={onCancel}
      onConfirm={() => void confirm()}
    />
  );
}
