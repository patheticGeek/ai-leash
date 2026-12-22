import {
  anchorComment,
  type DiffSourceKind,
  isDiffSourceKind,
} from "@ai-leash/core/workspace";
import { DiffPanel, type DiffReview, NoDiffPanel } from "@ai-leash/ui/panels";
import { useQueries, useQuery } from "@tanstack/react-query";
import { useDeferredValue, useState } from "react";
import { qk } from "../../data/keys";
import { mediaTypeFor } from "../../lib/fileKinds";
import { LS_KEYS } from "../../lib/localStorageKeys";
import { formatShortcut } from "../../lib/shortcuts";
import { api } from "../../lib/tauriApi";
import { useActiveCheckoutPath } from "../../lib/useActiveCheckoutPath";
import { reviewCommentsFor, useAppStore } from "../../store";
import { localStorageJson } from "../../store/localStorageJson";

const SAVE_KEYS = formatShortcut("mod+enter");

// The active thread's draft review comments, as the diff shows them: the same
// ones the file tabs do (`FileEditorTab`). Undefined for a new thread, which
// has none until its first message.
function useDiffReview(checkoutPath: string): DiffReview | undefined {
  const threadId = useAppStore((s) => s.activeThreadId);
  const comments = useAppStore((s) => reviewCommentsFor(s, threadId));
  const addReviewComment = useAppStore((s) => s.addReviewComment);
  const editReviewComment = useAppStore((s) => s.editReviewComment);
  const deleteReviewComment = useAppStore((s) => s.deleteReviewComment);
  // Where a comment's lines are now takes the whole file, not just its hunks.
  const paths = [
    ...new Set(comments.filter((c) => !c.isRemoved).map((c) => c.path)),
  ];
  const texts = useQueries({
    queries: paths.map((path) => ({
      queryKey: qk.gitDiffText(checkoutPath, path),
      queryFn: () => api.readFileText(threadId, path),
      retry: false,
    })),
  });
  if (!threadId) return undefined;
  return {
    saveKeys: SAVE_KEYS,
    comments: comments.map((comment) => {
      const text = comment.isRemoved
        ? undefined
        : texts[paths.indexOf(comment.path)]?.data;
      const { startLine, endLine } = comment;
      return {
        comment,
        anchor:
          text === undefined
            ? { startLine, endLine, outdated: false }
            : anchorComment(comment, text),
      };
    }),
    onAdd: (path, target, body) =>
      addReviewComment(threadId, {
        ...target,
        id: crypto.randomUUID(),
        path,
        body,
        createdAt: Date.now(),
      }),
    onEdit: (id, body) => editReviewComment(threadId, id, body),
    onDelete: (id) => deleteReviewComment(threadId, id),
  };
}

function Diff({ checkoutPath }: { checkoutPath: string }) {
  const openFile = useAppStore((s) => s.openFile);
  const review = useDiffReview(checkoutPath);
  const [source, setSource] = useState<DiffSourceKind>(() => {
    const saved = localStorageJson.read<unknown>(LS_KEYS.diffSource, null);
    return isDiffSourceKind(saved) ? saved : "uncommitted";
  });
  // The selector shows a pick at once; the (possibly large) list for it
  // renders behind, interruptibly, so the click never waits on it.
  const shownSource = useDeferredValue(source);
  const diff = useQuery({
    queryKey: qk.gitDiff(checkoutPath, shownSource),
    queryFn: () => api.gitDiff(checkoutPath, { kind: shownSource }),
  });
  return (
    <DiffPanel
      checkoutPath={checkoutPath}
      source={source}
      shownSource={shownSource}
      onSourceChange={(next) => {
        setSource(next);
        localStorageJson.write(LS_KEYS.diffSource, next);
      }}
      diff={diff.data}
      error={diff.isError ? diff.error : undefined}
      onRetry={() => void diff.refetch()}
      // A binary file opens only if it's an image or PDF.
      canOpenFile={(file) => !file.isBinary || !!mediaTypeFor(file.path)}
      onOpenFile={(path, name) => void openFile(path, name)}
      review={review}
    />
  );
}

// The side panel's Diff tab: what changed in the focused thread's checkout
// (primary or worktree, like Files), in `DiffPanel`. Refreshes with the Files
// tab's git status (`useGitStatusInvalidator`).
export default function DiffTab() {
  const checkoutPath = useActiveCheckoutPath();
  if (!checkoutPath) return <NoDiffPanel />;
  return <Diff key={checkoutPath} checkoutPath={checkoutPath} />;
}
