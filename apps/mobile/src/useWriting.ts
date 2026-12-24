import {
  fileSource,
  useMentionSearch,
  useQueue,
  useUploads,
} from "@ai-leash/client/compose";
import type { useThreadStream } from "@ai-leash/client/threads";
import {
  localCommandIn,
  localCommandsFor,
  shellCommandIn,
} from "@ai-leash/core/text";
import { untilLastMessage } from "@ai-leash/core/transcript";
import type { ThreadSheet, ThreadWriting } from "@ai-leash/ui/mobile";
import { useToast } from "@ai-leash/ui/primitives";
import { useEffect, useState } from "react";
import { changeDraft, type Draft, giveBack, useDraft } from "./drafts";
import type { ThreadHost } from "./host/threadHosts";
import { pickFiles } from "./pickFiles";
import { useMessageOptions } from "./useMessageOptions";

const codeOf = (e: unknown) => (e as { code?: string } | null)?.code;

/** Why it didn't work, or that nobody knows whether it did. */
function explain(e: unknown): string {
  const why = e instanceof Error ? e.message : String(e);
  const isUncertain = ["connection_lost", "timeout"].includes(codeOf(e) ?? "");
  return isUncertain
    ? `${why} It may have been done all the same: look before you send it again.`
    : why;
}

/** Writing in one thread: its draft, what the computer has queued and picked
 * for it, and what each button does. Null while it isn't `isOn`. */
export function useWriting({
  host,
  threadId,
  draftKey,
  isOn,
  isRunning,
  stream,
  sheet,
  onSheetChange,
}: {
  host: ThreadHost;
  threadId: string;
  draftKey: string;
  isOn: boolean;
  isRunning: boolean;
  stream: ReturnType<typeof useThreadStream>;
  sheet: ThreadSheet | null;
  onSheetChange: (sheet: ThreadSheet | null) => void;
}): ThreadWriting | null {
  const { compose } = host.api;
  const showToast = useToast();
  const draft = useDraft(draftKey);
  const [error, setError] = useState<string | null>(null);
  const [isHelpOpen, setIsHelpOpen] = useState(false);
  const [mentionQuery, setMentionQuery] = useState<string | null>(null);
  const mentions = useMentionSearch(host.api, threadId, mentionQuery);
  const queue = useQueue(host.api, threadId, { isOn });
  const { options, read, pick, models, modelsError, loadModels } =
    useMessageOptions(host, threadId, { isOn, onError: setError });
  const { uploads, attach, cancel } = useUploads(compose, {
    onAttached: (attachment) =>
      changeDraft(draftKey, (d) => ({
        ...d,
        attachments: [...d.attachments, attachment],
      })),
    onError: setError,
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

  if (!isOn) return null;

  const fail = (e: unknown) => setError(explain(e));
  const setText = (text: string) =>
    changeDraft(draftKey, (d) => ({ ...d, text }));

  function send(message: Draft) {
    setError(null);
    const { text, attachments } = message;
    compose
      .send({
        threadId,
        text: text.trim(),
        attachments: attachments.map((a) => a.id),
        agent: null,
      })
      .catch((e) => {
        giveBack(draftKey, message);
        fail(e);
      });
  }

  // One of the app's own commands, or a shell's.
  function run(text: string, work: () => Promise<unknown>) {
    work().catch((e) => {
      // The computer sees it through, however long it takes.
      if (codeOf(e) === "timeout") {
        setError("It's still running on your computer.");
        return;
      }
      giveBack(draftKey, { text, attachments: [] });
      fail(e);
    });
  }

  function onSend() {
    setIsHelpOpen(false);
    setError(null);
    const { text } = draft;
    const command = shellCommandIn(text);
    const own = localCommandIn(
      text,
      localCommandsFor(options?.canCompact ?? false),
    );
    if (!command && !own) {
      changeDraft(draftKey, () => ({ text: "", attachments: [] }));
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
    else if (own === "help") setIsHelpOpen(true);
    else if (own === "model") onSheetChange("models");
    else if (own === "clear") run(text, () => compose.clear(threadId));
    else {
      showToast({ body: "Compacting this thread…" });
      run(text, () => compose.compact(threadId, null));
    }
  }

  async function pickToAttach(accept?: string) {
    const picking = pickFiles(accept);
    onSheetChange(null);
    const files = await picking;
    const refused = options?.refusesImages
      ? files.filter((f) => f.type.startsWith("image/"))
      : [];
    if (refused.length > 0) {
      setError(`${options?.agent.name} doesn't accept images.`);
    }
    attach(files.filter((f) => !refused.includes(f)).map(fileSource));
  }

  const { usage } = stream;
  const queued = (id: number) => ({ threadId, id });
  return {
    value: draft.text,
    onChange: setText,
    onWrite: () => read(true),
    onSend,
    onStop: () => {
      compose.stop(threadId).catch(fail);
    },
    options,
    attachments: draft.attachments,
    uploads,
    onCancelUpload: cancel,
    onRemoveAttachment: (id) => {
      changeDraft(draftKey, (d) => ({
        ...d,
        attachments: d.attachments.filter((a) => a.id !== id),
      }));
      // The computer clears away what's left there by itself.
      compose.discardAttachment(id).catch(() => {});
    },
    queue,
    onSendQueuedNow: (id) => {
      compose.sendQueuedNow(queued(id)).catch(fail);
    },
    onRemoveQueued: (id) => {
      compose.removeQueued(queued(id)).catch(fail);
    },
    onEdit: (id, text) => {
      compose.editQueued(queued(id), text).catch((e) => {
        giveBack(draftKey, { text, attachments: [] });
        fail(e);
      });
    },
    onMove: (id, index) => {
      compose.moveQueued(queued(id), index).catch(fail);
    },
    onMentionQuery: setMentionQuery,
    mentions,
    error,
    onDismissError: () => setError(null),
    isHelpOpen,
    onCloseHelp: () => setIsHelpOpen(false),
    onPick: pick,
    models,
    modelsError,
    onReloadModels: loadModels,
    usage: usage && {
      usedTokens: usage.prompt + usage.completion,
      contextLength: usage.contextLength ?? null,
    },
    onPickPhotos: () => {
      pickToAttach("image/*");
    },
    onPickFiles: () => {
      pickToAttach();
    },
    onSendChoice: (text) => send({ text, attachments: [] }),
    onRetry: () => {
      setError(null);
      stream.setEntries(untilLastMessage);
      compose.retry(threadId, null).catch((e) => {
        stream.reloadHistory();
        fail(e);
      });
    },
  };
}
