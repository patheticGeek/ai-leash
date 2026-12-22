import type { ReviewComment } from "@ai-leash/core/workspace";
import { ReviewDrawer as ReviewDrawerView } from "@ai-leash/ui/panels";
import { useActiveCheckoutPath } from "../../lib/useActiveCheckoutPath";
import { useAppStore } from "../../store";

// The composer's drawer of draft review comments, for one thread.
export default function ReviewDrawer({
  threadId,
  comments,
}: {
  threadId: string;
  comments: ReviewComment[];
}) {
  const checkoutPath = useActiveCheckoutPath();
  const openFile = useAppStore((s) => s.openFile);
  const openPanelTab = useAppStore((s) => s.openPanelTab);
  const deleteReviewComment = useAppStore((s) => s.deleteReviewComment);
  return (
    <ReviewDrawerView
      comments={comments}
      checkoutPath={checkoutPath}
      onOpen={(c) => {
        // Removed lines are only in the diff.
        if (c.isRemoved) openPanelTab("diff");
        else void openFile(c.path, c.path.split("/").pop() ?? c.path);
      }}
      onDelete={(c) => deleteReviewComment(threadId, c.id)}
    />
  );
}
