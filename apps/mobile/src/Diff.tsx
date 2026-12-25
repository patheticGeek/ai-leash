import type { HostComment } from "@ai-leash/core/host";
import type { CommentTarget } from "@ai-leash/core/workspace";
import { DiffScreen } from "@ai-leash/ui/mobile";
import { useEffect, useRef, useState } from "react";
import { whyNot } from "./access";
import { projectNameOf } from "./boardAccess";
import { connectAgain, connectionOf } from "./connection";
import { changeDraft, draftKey, useDraft } from "./drafts";
import type { ThreadHost } from "./host/threadHosts";
import type { ComputerLink, HostLink } from "./link/hostLink";
import { newId } from "./newId";
import { useDiff, useDiffSource, useOpenedFiles, whyNoDiff } from "./useDiff";
import { useReview } from "./useReview";
import {
  type DiffScreenRef,
  goBack,
  goBackFrom,
  isStillAt,
  replaceScreen,
  whereIsIt,
} from "./useScreen";
import { useThreadRow } from "./useThreadRow";

/** What changed in a checkout of the computer the app is on. Key it by whose
 * that is. */
export function Diff({
  link,
  host,
  current,
  screen: { diffOf, path: startPath },
}: {
  link: HostLink;
  host: ThreadHost;
  current: ComputerLink;
  screen: DiffScreenRef;
}) {
  const { api, reviews } = host;
  const own = "threadId" in diffOf ? diffOf.threadId : null;
  const projectId = "projectId" in diffOf ? diffOf.projectId : null;
  const cannotOpen = whyNoDiff(current);
  const cannotComment =
    whyNot(current, "review", "comment on changes") ?? undefined;
  const [source, setSource] = useDiffSource();
  const [openPaths, setOpenPaths] = useState<ReadonlySet<string>>(
    () => new Set(startPath ? [startPath] : []),
  );

  const ownRow = useThreadRow(host, current, own);
  const projectThread = current.threads.find(
    (t) => projectId !== null && t.isBoard && t.projectId === projectId,
  );
  const thread = ownRow ?? projectThread;
  const { diff, error, reload, isReloading } = useDiff(host, current, {
    of: diffOf,
    source,
    // Its agent may have changed something once a turn is over.
    version: thread?.state === "running" ? "running" : "",
    isOn: true,
  });
  const { openedFile, reloadFile } = useOpenedFiles(host, {
    of: diffOf,
    source,
    diff,
    openPaths,
    isOn: current.phase === "connected",
  });

  // A project's own thread is made for the first comment.
  const [made, setMade] = useState<string | null>(null);
  const threadId = own ?? diff?.threadId ?? projectThread?.id ?? made;
  const key = draftKey(current.id, threadId ?? "");
  const [problem, setProblem] = useState<string | null>(null);
  const review = useReview({
    host,
    threadId: current.features === null || cannotOpen ? null : threadId,
    draftKey: key,
    onError: setProblem,
  });
  const draft = useDraft(key);

  // Where their lines are changes with the files.
  const { drafts } = reviews;
  useEffect(() => {
    if (threadId && diff) drafts.reload(threadId);
  }, [drafts, threadId, diff]);

  // One that may have arrived all the same is sent again as the same one.
  const lastTry = useRef<{ what: string; id: string } | null>(null);
  async function add(path: string, target: CommentTarget, body: string) {
    const what = JSON.stringify([path, target, body]);
    if (lastTry.current?.what !== what) {
      lastTry.current = { what, id: newId() };
    }
    const { id } = lastTry.current;
    let to = threadId;
    if (to === null && projectId !== null) {
      to = await api.board.openProjectThread(projectId);
      setMade(to);
    }
    if (to === null) return;
    const comment: HostComment = {
      id,
      path,
      ...target,
      body,
      createdAt: Date.now(),
    };
    await drafts.add(to, comment);
    lastTry.current = null;
  }

  function send() {
    const place = whereIsIt();
    void review.send(() => {
      if (!isStillAt(place)) return;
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
          ? projectNameOf(current, projectId)
          : (thread?.title ?? thread?.projectName ?? "")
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
              onNoteChange: (text) => changeDraft(key, (d) => ({ ...d, text })),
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
