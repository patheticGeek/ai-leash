import type { ReviewFile } from "@ai-leash/core/types";
import {
  type DiffSourceKind,
  isDiffSourceKind,
} from "@ai-leash/core/workspace";
import { DiffPanel, type DiffReview, NoDiffPanel } from "@ai-leash/ui/panels";
import { useToast } from "@ai-leash/ui/primitives";
import { useQuery } from "@tanstack/react-query";
import { useDeferredValue, useState } from "react";
import type { ShownCheckout } from "../../data/checkouts";
import {
  addReviewComment,
  deleteReviewComment,
  editReviewComment,
  reviewFilesQuery,
  useReviewComments,
  useReviewLines,
} from "../../data/review";
import { wholePath } from "../../lib/checkoutPaths";
import { mediaTypeFor } from "../../lib/fileKinds";
import { LS_KEYS } from "../../lib/localStorageKeys";
import { baseName } from "../../lib/rebasePath";
import { formatShortcut } from "../../lib/shortcuts";
import { useActiveCheckout } from "../../lib/useActiveCheckout";
import { useAppStore } from "../../store";
import { localStorageJson } from "../../store/localStorageJson";

const SAVE_KEYS = formatShortcut("mod+enter");

// The active thread's draft review comments, as the diff shows them: the same
// ones the file tabs do (`FileEditorTab`). Undefined for a new thread, which
// has none until its first message.
function useDiffReview(): DiffReview | undefined {
  const threadId = useAppStore((s) => s.activeThreadId);
  const comments = useReviewComments(threadId);
  const showToast = useToast();
  if (!threadId) return undefined;
  return {
    saveKeys: SAVE_KEYS,
    comments,
    onAdd: (path, target, body) =>
      addReviewComment({ ...target, threadId, path, body }),
    onEdit: (id, body) => editReviewComment(threadId, id, body),
    onDelete: (id) =>
      void deleteReviewComment(threadId, id).catch((e) =>
        showToast({ type: "error", body: String(e) }),
      ),
  };
}

const NO_FILES: ReviewFile[] = [];

function Diff({ checkout }: { checkout: ShownCheckout }) {
  const openFile = useAppStore((s) => s.openFile);
  const review = useDiffReview();
  const [source, setSource] = useState<DiffSourceKind>(() => {
    const saved = localStorageJson.read<unknown>(LS_KEYS.diffSource, null);
    return isDiffSourceKind(saved) ? saved : "uncommitted";
  });
  // The selector shows a pick at once; the (possibly large) list for it
  // renders behind, interruptibly, so the click never waits on it.
  const shownSource = useDeferredValue(source);
  const diff = useQuery(reviewFilesQuery(checkout, shownSource));
  // Files start closed: only an open one's lines are read, so a big diff
  // stays cheap.
  const [openPaths, setOpenPaths] = useState<ReadonlySet<string>>(new Set());
  const files = diff.data?.files ?? NO_FILES;
  const hunksOf = useReviewLines(
    checkout,
    shownSource,
    files.filter((file) => openPaths.has(file.path)),
  );
  return (
    <DiffPanel
      source={source}
      shownSource={shownSource}
      onSourceChange={(next) => {
        setSource(next);
        localStorageJson.write(LS_KEYS.diffSource, next);
      }}
      diff={diff.data}
      error={diff.isError ? diff.error : undefined}
      onRetry={() => void diff.refetch()}
      openPaths={openPaths}
      onOpenPathsChange={setOpenPaths}
      hunksOf={hunksOf}
      // A binary file opens only if it's an image or PDF.
      canOpenFile={(file) => !file.isBinary || !!mediaTypeFor(file.path)}
      onOpenFile={(path) =>
        void openFile(wholePath(checkout.path, path), baseName(path))
      }
      review={review}
    />
  );
}

// The side panel's Diff tab: what changed in the focused thread's checkout
// (primary or worktree, like Files), in `DiffPanel`. Read again as the
// checkout changes (`followCheckout`).
export default function DiffTab() {
  const checkout = useActiveCheckout();
  if (!checkout) return <NoDiffPanel />;
  return <Diff key={checkout.path} checkout={checkout} />;
}
