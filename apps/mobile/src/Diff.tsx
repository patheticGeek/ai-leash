import { DiffScreen, type DiffSheet } from "@ai-leash/ui/mobile";
import { useCallback, useEffect, useState } from "react";
import { whyNot } from "./access";
import { connectAgain, connectionOf } from "./connection";
import { changeDraft, useDraft } from "./drafts";
import type { ThreadHost } from "./host/threadHosts";
import type { ComputerLink, HostLink } from "./link/hostLink";
import { useCheckoutOwner } from "./useCheckout";
import { useDiff, useDiffSource, useOpenedFiles, whyNoDiff } from "./useDiff";
import { useAddComment, useReview } from "./useReview";
import {
  type DiffScreenRef,
  goBack,
  goBackFrom,
  isStillAt,
  openScreen,
  replaceScreen,
  sheetDepth,
  useSheet,
  whereIsIt,
} from "./useScreen";

/** What changed in a checkout of the computer the app is on. Key it by whose
 * that is. */
export function Diff({
  link,
  host,
  current,
  screen: { diffOf, path: startPath, sheet = null },
}: {
  link: HostLink;
  host: ThreadHost;
  current: ComputerLink;
  screen: DiffScreenRef;
}) {
  const { reviews } = host;
  const own = "threadId" in diffOf ? diffOf.threadId : null;
  const cannotOpen = whyNoDiff(current);
  const cannotComment =
    whyNot(current, "review", "comment on changes") ?? undefined;
  const [source, setSource] = useDiffSource();
  const [openPaths, setOpenPaths] = useState<ReadonlySet<string>>(
    () => new Set(startPath ? [startPath] : []),
  );

  const owner = useCheckoutOwner(host, current, diffOf);
  const { projectId } = owner;
  const { diff, error, reload, isReloading } = useDiff(host, current, {
    of: diffOf,
    source,
    version: owner.version,
    isOn: true,
  });
  const { openedFile, reloadFile } = useOpenedFiles(host, {
    of: diffOf,
    source,
    diff,
    openPaths,
    isOn: current.phase === "connected",
  });

  const { threadId, add } = useAddComment(
    host,
    diff?.threadId ?? owner.threadId,
    projectId,
  );
  const box = { drafts: host.drafts, of: { threadId: threadId ?? "" } };
  const [problem, setProblem] = useState<string | null>(null);
  const review = useReview({
    host,
    threadId: current.features === null || cannotOpen ? null : threadId,
    box,
    onError: setProblem,
  });
  const draft = useDraft(box);

  // Where their lines are changes with the files.
  const { drafts } = reviews;
  useEffect(() => {
    if (threadId && diff) drafts.reload(threadId);
  }, [drafts, threadId, diff]);

  const openSheet = useCallback(
    (next: DiffSheet) => openScreen({ diffOf, path: startPath, sheet: next }),
    [diffOf, startPath],
  );
  const onSheetChange = useSheet(sheet, openSheet);

  function send() {
    const place = whereIsIt();
    void review.send(() => {
      if (!isStillAt(place)) return;
      // To the thread, which it's in now.
      if (own) goBackFrom(place, sheetDepth() + 1);
      else if (threadId) {
        replaceScreen({ threadId, parentId: null, sheet: null });
      }
    });
  }

  return (
    <DiffScreen
      connection={connectionOf(current)}
      subtitle={owner.title}
      cannotOpen={cannotOpen}
      cannotComment={cannotComment}
      source={source}
      onSourceChange={(next) => {
        setOpenPaths(new Set());
        setSource(next);
      }}
      diff={diff}
      error={error}
      onReload={reload}
      isReloading={isReloading}
      openPaths={openPaths}
      onOpenPathsChange={setOpenPaths}
      openedFile={openedFile}
      onReloadFile={reloadFile}
      startPath={startPath}
      comments={review.comments}
      onAdd={add}
      onEdit={async (id, body) => {
        if (threadId) await drafts.edit(threadId, id, body);
      }}
      onDelete={review.onDelete}
      sending={
        review.comments.length > 0 && !cannotComment
          ? {
              note: draft.text,
              onNoteChange: (text) => changeDraft(box, (d) => ({ ...d, text })),
              attachmentCount: draft.attachments.length,
              onSend: send,
              isSending: review.isSending,
              isQueued: owner.isRunning,
            }
          : null
      }
      problem={problem}
      onDismissProblem={() => setProblem(null)}
      sheet={sheet}
      onSheetChange={onSheetChange}
      onBack={goBack}
      onRetry={link.retryNow}
      onConnect={() => connectAgain(link, current)}
    />
  );
}
