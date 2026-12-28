import type { ReviewComment } from "@ai-leash/core/types";
import { ReviewDrawer as ReviewDrawerView } from "@ai-leash/ui/panels";
import { deleteReviewComment } from "../../data/review";
import { wholePath } from "../../lib/checkoutPaths";
import { baseName } from "../../lib/rebasePath";
import { useActiveCheckout } from "../../lib/useActiveCheckout";
import { useAppStore } from "../../store";

// The composer's drawer of draft review comments, for one thread.
export default function ReviewDrawer({
  threadId,
  comments,
  onError,
}: {
  threadId: string;
  comments: ReviewComment[];
  onError: (message: string) => void;
}) {
  const checkoutPath = useActiveCheckout()?.path ?? null;
  const openInEditor = useAppStore((s) => s.openInEditor);
  const openPanelTab = useAppStore((s) => s.openPanelTab);
  return (
    <ReviewDrawerView
      comments={comments}
      onOpen={(c) => {
        // Removed lines are only in the diff.
        if (c.isRemoved) openPanelTab("diff");
        else if (checkoutPath) {
          const path = wholePath(checkoutPath, c.path);
          // The editor has the comments.
          openInEditor(path, baseName(path)).catch((e) => onError(String(e)));
        }
      }}
      onDelete={(c) =>
        void deleteReviewComment(threadId, c.id).catch((e) =>
          onError(String(e)),
        )
      }
    />
  );
}
