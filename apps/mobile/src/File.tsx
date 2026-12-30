import { supports } from "@ai-leash/core/remote";
import { type CommentSheet, FileScreen } from "@ai-leash/ui/mobile";
import { useCallback, useEffect, useState } from "react";
import { whyNot } from "./access";
import { connectAgain, connectionOf } from "./connection";
import { FileLinks } from "./FileLinks";
import type { ComputerHost } from "./link/computerHosts";
import type { ComputerLink, HostLink } from "./link/hostLink";
import {
  useCheckoutChanges,
  useCheckoutOwner,
  useMentionFile,
} from "./useCheckout";
import { useFile } from "./useFile";
import { rememberFile, useChanges, whyNoFiles } from "./useFiles";
import type { ComputerLists } from "./useLists";
import { useAddComment, useReview } from "./useReview";
import { type FileScreenRef, goBack, openScreen, useSheet } from "./useScreen";

/** One of a checkout's files, on the computer the app is on. Key it by whose
 * that is, the file and its lines. */
export function File({
  link,
  computer,
  current,
  lists,
  screen: { fileOf, path: asked, lines, sheet = null },
}: {
  link: HostLink;
  computer: ComputerHost;
  current: ComputerLink;
  lists: ComputerLists;
  screen: FileScreenRef;
}) {
  const cannotOpen = whyNoFiles(current);
  const canReview =
    current.methods !== null && supports(current, "review_comments");
  const owner = useCheckoutOwner(lists, fileOf);
  const isOn =
    current.methods !== null && current.phase === "connected" && !cannotOpen;
  const version = useCheckoutChanges(computer, current, fileOf, isOn);
  const { content, ...view } = useFile(computer, {
    of: fileOf,
    path: asked,
    startLine: lines?.startLine,
    level: current.access.level,
    version,
    isOn,
  });
  // As the computer writes it: an agent may have given the whole one.
  const path = content.status === "text" ? content.text.path : asked;
  const { git } = useChanges(computer, current, fileOf, version);
  const status = git.marker(path);
  const mention = useMentionFile(computer, current, owner);

  useEffect(() => {
    if (content.status !== "loading" && content.status !== "error")
      rememberFile(current, fileOf, path);
  }, [current, fileOf, path, content.status]);

  const [problem, setProblem] = useState<string | null>(null);
  const { threadId, add, edit } = useAddComment(
    computer,
    owner.threadId,
    owner.projectId,
  );
  const { comments, onDelete } = useReview({
    computer,
    threadId: canReview ? threadId : null,
    onError: setProblem,
  });

  const openSheet = useCallback(
    (next: CommentSheet) =>
      openScreen({ fileOf, path: asked, lines, sheet: next }),
    [fileOf, asked, lines],
  );
  const onSheetChange = useSheet(sheet, openSheet);

  return (
    <FileLinks of={fileOf}>
      <FileScreen
        connection={connectionOf(current)}
        path={path}
        change={status?.label.toLowerCase()}
        cannotOpen={cannotOpen}
        content={content}
        {...view}
        marked={lines}
        comments={comments}
        isReadOnly={
          !canReview ||
          whyNot(current, "review.add_comment", "comment on files") !== null
        }
        onAdd={add}
        onEdit={edit}
        onDelete={onDelete}
        problem={problem}
        onDismissProblem={() => setProblem(null)}
        sheet={sheet}
        onSheetChange={onSheetChange}
        onShowDiff={
          status && supports(current, "review.files")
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
