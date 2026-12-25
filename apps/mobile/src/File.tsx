import { gitMarker } from "@ai-leash/core/workspace";
import { FileScreen } from "@ai-leash/ui/mobile";
import { useEffect, useState } from "react";
import { whyNot, whyTooOld } from "./access";
import { connectAgain, connectionOf } from "./connection";
import { draftKey } from "./drafts";
import { FileLinks } from "./FileLinks";
import type { ThreadHost } from "./host/threadHosts";
import type { ComputerLink, HostLink } from "./link/hostLink";
import { useCheckoutOwner, useMentionFile } from "./useCheckout";
import { useFile } from "./useFile";
import { rememberFile, useChanges, whyNoFiles } from "./useFiles";
import { useAddComment, useReview } from "./useReview";
import { type FileScreenRef, goBack, openScreen } from "./useScreen";

/** One of a checkout's files, on the computer the app is on. Key it by whose
 * that is, the file and its lines. */
export function File({
  link,
  host,
  current,
  screen: { fileOf, path: asked, lines },
}: {
  link: HostLink;
  host: ThreadHost;
  current: ComputerLink;
  screen: FileScreenRef;
}) {
  const cannotOpen = whyNoFiles(current);
  const canReview =
    current.features !== null &&
    !whyTooOld(current, "review", "comment on files");
  const owner = useCheckoutOwner(host, current, fileOf);
  const { version, projectId } = owner;
  const { content, ...view } = useFile(host, {
    of: fileOf,
    path: asked,
    startLine: lines?.startLine,
    level: current.access.level,
    version,
    isOn:
      current.features !== null && current.phase === "connected" && !cannotOpen,
  });
  // As the computer writes it: an agent may have given the whole one.
  const path = content.status === "text" ? content.text.path : asked;
  const { git } = useChanges(host, current, fileOf, version);
  const status = git.fileStatus(path);
  const mention = useMentionFile(host, current, owner);

  useEffect(() => {
    if (content.status !== "loading" && content.status !== "error")
      rememberFile(current, fileOf, path);
  }, [current, fileOf, path, content.status]);

  const [problem, setProblem] = useState<string | null>(null);
  const { threadId, add } = useAddComment(host, owner.threadId, projectId);
  const { comments, onDelete } = useReview({
    host,
    threadId: canReview ? threadId : null,
    draftKey: draftKey(current.id, threadId ?? ""),
    onError: setProblem,
  });
  // Where their lines are changes with the file.
  const { drafts } = host.reviews;
  const text = content.status === "text" ? content.text : null;
  useEffect(() => {
    if (canReview && threadId && text) drafts.reload(threadId);
  }, [canReview, drafts, threadId, text]);

  return (
    <FileLinks of={fileOf}>
      <FileScreen
        connection={connectionOf(current)}
        path={path}
        change={status ? gitMarker(status).label.toLowerCase() : undefined}
        cannotOpen={cannotOpen}
        content={content}
        {...view}
        marked={lines}
        comments={comments}
        isReadOnly={
          !canReview || whyNot(current, "review", "comment on files") !== null
        }
        onAdd={add}
        onEdit={async (id, body) => {
          if (threadId) await drafts.edit(threadId, id, body);
        }}
        onDelete={onDelete}
        problem={problem}
        onDismissProblem={() => setProblem(null)}
        onShowDiff={
          status && canReview
            ? () => openScreen({ diffOf: fileOf, path })
            : undefined
        }
        onMention={mention && (() => mention(path))}
        onBack={goBack}
        onRetry={link.retryNow}
        onConnect={() => connectAgain(link, current)}
      />
    </FileLinks>
  );
}
