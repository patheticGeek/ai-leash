import { useDraft } from "@ai-leash/client/compose";
import { supports } from "@ai-leash/core/remote";
import { DiffScreen, type DiffSheet } from "@ai-leash/ui/mobile";
import { useCallback, useState } from "react";
import { whyNot } from "./access";
import { connectAgain, connectionOf } from "./connection";
import type { ComputerHost } from "./link/computerHosts";
import type { ComputerLink, HostLink } from "./link/hostLink";
import { useCheckoutOwner } from "./useCheckout";
import { useDiff, useDiffSource, useOpenedFiles, whyNoDiff } from "./useDiff";
import type { ComputerLists } from "./useLists";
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
  computer,
  current,
  lists,
  screen: { diffOf, path: startPath, sheet = null },
}: {
  link: HostLink;
  computer: ComputerHost;
  current: ComputerLink;
  lists: ComputerLists;
  screen: DiffScreenRef;
}) {
  const { drafts, messageIds } = computer;
  const own = "threadId" in diffOf ? diffOf.threadId : null;
  const cannotOpen = whyNoDiff(current);
  const cannotComment =
    whyNot(current, "review.add_comment", "comment on changes") ?? undefined;
  const [source, setSource] = useDiffSource();
  const [openPaths, setOpenPaths] = useState<ReadonlySet<string>>(
    () => new Set(startPath ? [startPath] : []),
  );
  const [tries, setTries] = useState(0);

  const owner = useCheckoutOwner(lists, diffOf);
  const { diff, error, reload, isReading } = useDiff(computer, current, {
    of: diffOf,
    source,
    isOn: true,
  });
  const hunksOf = useOpenedFiles(computer, {
    of: diffOf,
    source,
    files: diff?.files,
    openPaths,
    tries,
    isOn: current.phase === "connected",
  });

  const { threadId, add, edit } = useAddComment(
    computer,
    owner.threadId,
    owner.projectId,
  );
  const [problem, setProblem] = useState<string | null>(null);
  const review = useReview({
    computer,
    threadId: supports(current, "review_comments") ? threadId : null,
    onError: setProblem,
  });
  const box = { threadId: threadId ?? "" };
  // Followed anew once the phone may write: the computer had stopped telling.
  const draft = useDraft(drafts, box, {
    isFollowed: threadId !== null && !cannotComment,
  });

  const openSheet = useCallback(
    (next: DiffSheet) => openScreen({ diffOf, path: startPath, sheet: next }),
    [diffOf, startPath],
  );
  const onSheetChange = useSheet(sheet, openSheet);

  function send() {
    const place = whereIsIt();
    setProblem(null);
    void review.send().then((isSent) => {
      if (!isSent || !isStillAt(place)) return;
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
      onReload={() => {
        setTries((n) => n + 1);
        reload();
      }}
      isReloading={isReading}
      openPaths={openPaths}
      onOpenPathsChange={setOpenPaths}
      hunksOf={hunksOf}
      startPath={startPath}
      comments={review.comments}
      onAdd={add}
      onEdit={edit}
      onDelete={review.onDelete}
      sending={
        review.comments.length > 0 && !cannotComment
          ? {
              note: draft.text,
              onNoteChange: (text) =>
                drafts.change(box, (d) => {
                  if (d.text === text) return d;
                  messageIds.forget(box.threadId);
                  return { ...d, text };
                }),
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
