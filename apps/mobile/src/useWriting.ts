import { useMentionSearch, useQueue } from "@ai-leash/client/compose";
import type { useThreadStream } from "@ai-leash/client/threads";
import type { Draft } from "@ai-leash/core/host";
import {
  localCommandIn,
  localCommandsFor,
  shellCommandIn,
} from "@ai-leash/core/text";
import { untilLastMessage } from "@ai-leash/core/transcript";
import type {
  OnSheetChange,
  ThreadSheet,
  ThreadWriting,
} from "@ai-leash/ui/mobile";
import { useToast } from "@ai-leash/ui/primitives";
import { useEffect, useState } from "react";
import { useDevicePreferences } from "./devicePreferences";
import { changeDraft, type DraftBox, giveBack, useDraft } from "./drafts";
import { codeOf, explainSending } from "./errors";
import type { ThreadHost } from "./host/threadHosts";
import type { HostLink } from "./link/hostLink";
import { useAttaching } from "./useAttaching";
import { useMessageOptions } from "./useMessageOptions";
import { useReview } from "./useReview";
import { openScreen } from "./useScreen";
import { useSeesImages } from "./useSeesImages";

/** Writing in one thread: its draft, what the computer has queued and picked
 * for it, and what each button does. Null while it isn't `isOn`. */
export function useWriting({
  link,
  host,
  threadId,
  isOn,
  canReview,
  isRunning,
  stream,
  sheet,
  onSheetChange,
}: {
  link: HostLink;
  host: ThreadHost;
  threadId: string;
  isOn: boolean;
  /** The computer has the comments left on its checkout for the phone. */
  canReview: boolean;
  isRunning: boolean;
  stream: ReturnType<typeof useThreadStream>;
  sheet: ThreadSheet | null;
  onSheetChange: OnSheetChange<ThreadSheet>;
}): ThreadWriting | null {
  const { compose } = host.api;
  const showToast = useToast();
  const box: DraftBox = { drafts: host.drafts, of: { threadId } };
  const draft = useDraft(box);
  const { composerMaxRows } = useDevicePreferences();
  const [error, setError] = useState<string | null>(null);
  const [mentionQuery, setMentionQuery] = useState<string | null>(null);
  const mentions = useMentionSearch(host.api, threadId, mentionQuery);
  const queue = useQueue(host.api, threadId, { isOn });
  const { options, read, pick, models, modelsError, loadModels } =
    useMessageOptions(host, threadId, { isOn, onError: setError });
  const review = useReview({
    host,
    threadId: isOn && canReview ? threadId : null,
    box,
    onError: setError,
  });
  const attaching = useAttaching({
    link,
    compose,
    box,
    options,
    onError: setError,
    closeSheet: () => onSheetChange(null, true),
  });

  // Each time it opens: the computer's agents may have others by now.
  const isPickingModel = isOn && sheet === "models";
  useEffect(() => {
    if (isPickingModel) loadModels();
  }, [isPickingModel, loadModels]);

  // Its message was sent, or removed on the computer.
  const isQueuedGone =
    sheet?.startsWith("queued-") === true &&
    !queue.some((m) => `queued-${m.id}` === sheet);
  useEffect(() => {
    if (isQueuedGone) onSheetChange(null);
  }, [isQueuedGone, onSheetChange]);

  const hasImages = draft.attachments.some((a) => a.kind === "image");
  const model = options?.model ?? null;
  const seesImages = useSeesImages(
    host.api,
    threadId,
    model,
    isOn && hasImages,
  );
  if (!isOn) return null;

  // As on the desktop, a turn's own goes too once something else is asked for.
  const clearErrors = () => {
    setError(null);
    host.streams.setError(threadId, null);
  };
  const fail = (e: unknown) => setError(explainSending(e));
  const setText = (text: string) => changeDraft(box, (d) => ({ ...d, text }));

  function send(message: Draft) {
    clearErrors();
    const { text, attachments } = message;
    compose
      .send({
        threadId,
        text: text.trim(),
        attachments: attachments.map((a) => a.id),
        agent: null,
      })
      .catch((e) => {
        giveBack(box, message);
        fail(e);
      });
  }

  // One of the app's own commands, or a shell's.
  function run(text: string, work: () => Promise<unknown>) {
    clearErrors();
    work().catch((e) => {
      // The computer sees it through, however long it takes.
      if (codeOf(e) === "timeout") {
        setError("It's still running on your computer.");
        return;
      }
      giveBack(box, { text, attachments: [] });
      fail(e);
    });
  }

  function onSend() {
    setError(null);
    const { text } = draft;
    const command = shellCommandIn(text);
    const own = localCommandIn(
      text,
      localCommandsFor(options?.canCompact ?? false),
    );
    if (!command && !own) {
      changeDraft(box, () => ({ text: "", attachments: [] }));
      send(draft);
      return;
    }
    if (isRunning) {
      const name = own ? `/${own}` : "A command";
      setError(`${name} runs once the agent has finished this turn.`);
      return;
    }
    setText("");
    if (command) run(text, () => compose.runCommand(threadId, command));
    else if (own === "help") onSheetChange("help");
    else if (own === "model") onSheetChange("models");
    else if (own === "clear") run(text, () => compose.clear(threadId));
    else {
      showToast({ body: "Compacting this thread…" });
      run(text, () => compose.compact(threadId, null));
    }
  }

  const queued = (id: number) => ({ threadId, id });
  return {
    value: draft.text,
    maxRows: composerMaxRows,
    onChange: setText,
    onWrite: () => read(true),
    onSend,
    onStop: () => {
      compose.stop(threadId).catch(fail);
    },
    options,
    attachments: draft.attachments,
    ...attaching,
    queue,
    onSendQueuedNow: (id) => {
      compose.sendQueuedNow(queued(id)).catch(fail);
    },
    onRemoveQueued: (id) => {
      compose.removeQueued(queued(id)).catch(fail);
    },
    onEdit: (id, text) => {
      compose.editQueued(queued(id), text).catch((e) => {
        giveBack(box, { text, attachments: [] });
        fail(e);
      });
    },
    onMove: (id, index) => {
      compose.moveQueued(queued(id), index).catch(fail);
    },
    review:
      review.comments.length > 0
        ? {
            comments: review.comments,
            onOpen: ({ path }) => openScreen({ diffOf: { threadId }, path }),
            onDelete: ({ id }) => review.onDelete(id),
            onSend: () => void review.send(),
            isSending: review.isSending,
          }
        : null,
    onMentionQuery: setMentionQuery,
    mentions,
    error,
    onDismissError: () => setError(null),
    onPick: pick,
    models,
    modelsError,
    onReloadModels: loadModels,
    noVisionModel:
      hasImages && seesImages === false ? (options?.modelName ?? model) : null,
    onNewSession: () => {
      compose.newSession(threadId, null).catch(fail);
    },
    onSendChoice: (text) => send({ text, attachments: [] }),
    onRetry: () => {
      clearErrors();
      stream.setEntries(untilLastMessage);
      compose.retry(threadId, null).catch((e) => {
        stream.reloadHistory();
        fail(e);
      });
    },
  };
}
