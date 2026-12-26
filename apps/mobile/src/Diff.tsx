import { useDraft } from "@ai-leash/client/compose";
import { supports } from "@ai-leash/core/remote";
import type { CommentTarget } from "@ai-leash/core/workspace";
import { DiffScreen } from "@ai-leash/ui/mobile";
import { useRef, useState } from "react";
import { whyNot } from "./access";
import { projectNameOfBoard } from "./boardAccess";
import { connectAgain, connectionOf } from "./connection";
import { explain } from "./errors";
import type { ComputerHost } from "./link/computerHosts";
import type { ComputerLink, HostLink } from "./link/hostLink";
import { newId } from "./newId";
import { useDiff, useDiffSource, useOpenedFiles, whyNoDiff } from "./useDiff";
import type { ComputerLists } from "./useLists";
import { useReview } from "./useReview";
import {
  type DiffScreenRef,
  goBack,
  goBackFrom,
  isStillAt,
  replaceScreen,
  whereIsIt,
} from "./useScreen";

/** What changed in a checkout of the computer the app is on. Key it by whose
 * that is. */
export function Diff({
  link,
  computer,
  current,
  lists,
  screen: { diffOf, path: startPath },
}: {
  link: HostLink;
  computer: ComputerHost;
  current: ComputerLink;
  lists: ComputerLists;
  screen: DiffScreenRef;
}) {
  const { all } = lists;
  const { host, drafts, messageIds } = computer;
  const own = "threadId" in diffOf ? diffOf.threadId : null;
  const projectId = "projectId" in diffOf ? diffOf.projectId : null;
  const cannotOpen = whyNoDiff(current);
  const cannotComment =
    whyNot(current, "review.add_comment", "comment on changes") ?? undefined;
  const [source, setSource] = useDiffSource();
  const [openPaths, setOpenPaths] = useState<ReadonlySet<string>>(
    () => new Set(startPath ? [startPath] : []),
  );
  const [tries, setTries] = useState(0);

  const ownThread = all.threads.find((t) => t.id === own);
  const projectThread = all.threads.find(
    (t) => projectId !== null && t.isBoard && t.projectId === projectId,
  );
  const thread = ownThread ?? projectThread;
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

  // A project's own thread is made for the first comment.
  const [made, setMade] = useState<string | null>(null);
  const threadId = own ?? projectThread?.id ?? made;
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

  // One that may have arrived all the same is sent again as the same one.
  const lastTry = useRef<{ what: string; id: string } | null>(null);
  /** The thread the comments go to. */
  function commented() {
    if (threadId !== null || projectId === null) {
      return Promise.resolve(threadId);
    }
    return host
      .request("board.open_thread", { projectId })
      .then(({ thread }) => {
        setMade(thread.id);
        return thread.id;
      });
  }

  // The comment's box says why one of these rejects.
  const rejectWithWhy = (e: unknown) => Promise.reject(explain(e));

  function add(path: string, target: CommentTarget, body: string) {
    const what = JSON.stringify([path, target, body]);
    if (lastTry.current?.what !== what) {
      lastTry.current = { what, id: newId() };
    }
    const { id: commentId } = lastTry.current;
    return commented()
      .then(async (to) => {
        if (to === null) return;
        const comment = { ...target, commentId, path, body };
        await host.request("review.add_comment", { ...comment, threadId: to });
        lastTry.current = null;
      })
      .catch(rejectWithWhy);
  }

  function edit(commentId: string, body: string) {
    if (threadId === null) return;
    return host
      .request("review.edit_comment", { threadId, commentId, body })
      .then(() => {})
      .catch(rejectWithWhy);
  }

  function send() {
    const place = whereIsIt();
    setProblem(null);
    void review.send().then((isSent) => {
      if (!isSent || !isStillAt(place)) return;
      // To the thread, which it's in now.
      if (own) goBackFrom(place);
      else if (threadId) {
        replaceScreen({ threadId, parentId: null, sheet: null });
      }
    });
  }

  return (
    <DiffScreen
      connection={connectionOf(current)}
      subtitle={
        projectId !== null
          ? projectNameOfBoard(lists, projectId)
          : (thread?.title ?? "")
      }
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
              isQueued: thread?.state === "running",
            }
          : null
      }
      problem={problem}
      onDismissProblem={() => setProblem(null)}
      onBack={goBack}
      onRetry={link.retryNow}
      onConnect={() => connectAgain(link, current)}
    />
  );
}
