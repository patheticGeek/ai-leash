import {
  fileSource,
  giveBack,
  useDraft,
  useMentionSearch,
  useUploads,
} from "@ai-leash/client/compose";
import { type useThreadStream, useUserTurn } from "@ai-leash/client/threads";
import { type DraftContent, NO_DRAFT } from "@ai-leash/core/host";
import {
  localCommandIn,
  localCommandsFor,
  shellCommandIn,
} from "@ai-leash/core/text";
import type { Thread } from "@ai-leash/core/types";
import type { ThreadSheet, ThreadWriting } from "@ai-leash/ui/mobile";
import { useEffect, useMemo, useRef, useState } from "react";
import { explain } from "./errors";
import type { ComputerHost } from "./link/computerHosts";
import { pickFiles } from "./pickFiles";
import { useMessageOptions } from "./useMessageOptions";

/** Writing in one thread: its draft, what the computer has queued and picked
 * for it, and what each button does. No `writing` while it isn't `isOn`. */
export function useWriting({
  computer,
  threadId,
  thread,
  stream,
  isOn,
  sheet,
  onSheetChange,
}: {
  computer: ComputerHost;
  threadId: string;
  /** Its row, if it has one. */
  thread: Thread | undefined;
  stream: ReturnType<typeof useThreadStream>;
  isOn: boolean;
  sheet: ThreadSheet | null;
  onSheetChange: (sheet: ThreadSheet | null) => void;
}): {
  writing: ThreadWriting | null;
  /** The user waits for what they sent. */
  isSending: boolean;
} {
  const { host, streams, drafts, messageIds } = computer;
  const of = useMemo(() => ({ threadId }), [threadId]);
  const draft = useDraft(drafts, of, { isFollowed: isOn });
  const [isHelpOpen, setIsHelpOpen] = useState(false);
  const [mentionQuery, setMentionQuery] = useState<string | null>(null);
  const mentions = useMentionSearch(host, of, mentionQuery);
  const setError = (message: string) => streams.setError(threadId, message);
  const fail = (e: unknown) => setError(explain(e));
  const { queue, picked, ...options } = useMessageOptions(computer, threadId, {
    isOn,
    isAgentNamed: thread?.pick?.agent !== undefined,
    isPickingModel: isOn && sheet === "models",
    onError: setError,
  });
  const { uploads, attach, cancel } = useUploads(host, {
    onAttached: (attachment) =>
      drafts.change(of, (d) => ({
        ...d,
        attachments: [...d.attachments, attachment],
      })),
    onError: setError,
  });
  const turn = useUserTurn(streams, threadId, stream, queue);
  // Something else the computer does here, until it answers.
  const [isWorking, setWorking] = useState(false);
  const isSending = turn.isWaiting || isWorking;
  const isConnected = useRef(false);

  // Its message was sent, or removed on the computer.
  const isQueuedGone =
    sheet?.startsWith("queued-") === true &&
    !queue.some((m) => `queued-${m.id}` === sheet);
  useEffect(() => {
    if (isQueuedGone) onSheetChange(null);
  }, [isQueuedGone, onSheetChange]);

  if (!isOn) return { writing: null, isSending };

  const { usage } = stream.info;
  const agent = options.options;

  async function send(message: DraftContent) {
    streams.dismissErrors(threadId);
    const { text, attachments } = message;
    const sent = {
      text: text.trim(),
      attachments: attachments.map((a) => a.id),
    };
    const clientId = messageIds.of(threadId, sent);
    // It may be there already, should only the answer have got lost: then
    // nothing new is on its way.
    const isThere =
      queue.some((m) => m.clientId === clientId) ||
      stream.items.some(
        (item) => item.type === "user" && item.clientId === clientId,
      );
    const isLater = isSending || isThere;
    if (!isLater) {
      turn.onSent(clientId);
      streams.setPending(threadId, {
        clientId,
        text: text.trim(),
        attachments: [...attachments],
        time: Date.now(),
      });
    }
    try {
      // With what was picked just now.
      await picked();
      await host.request("threads.send", { threadId, clientId, ...sent });
      messageIds.forget(threadId);
    } catch (e) {
      if (!isLater) {
        streams.setPending(threadId, null);
        turn.onNotSent();
      }
      giveBack(drafts, of, message);
      fail(e);
    }
  }

  // Has the computer do something in this thread that isn't a message.
  async function work(ask: () => Promise<unknown>, typed = "") {
    streams.dismissErrors(threadId);
    setWorking(true);
    try {
      await ask();
    } catch (e) {
      giveBack(drafts, of, { text: typed, attachments: [] });
      fail(e);
    }
    setWorking(false);
  }

  const setText = (text: string) =>
    drafts.change(of, (d) => {
      if (d.text === text) return d;
      messageIds.forget(threadId);
      return { ...d, text };
    });

  function onSend() {
    setIsHelpOpen(false);
    const { text } = draft;
    const command = shellCommandIn(text);
    const own = localCommandIn(
      text,
      localCommandsFor(agent?.canCompact ?? false),
    );
    if (!command && !own) {
      drafts.change(of, () => NO_DRAFT);
      void send(draft);
      return;
    }
    if (isSending) {
      const name = own ? `/${own}` : "A command";
      setError(`${name} runs once the agent has finished this turn.`);
      return;
    }
    setText("");
    if (command) {
      void work(
        () => host.request("threads.run_command", { threadId, command }),
        text,
      );
    } else if (own === "help") setIsHelpOpen(true);
    else if (own === "model") onSheetChange("models");
    else if (own === "clear") {
      void work(() => host.request("threads.clear", of), text);
    } else void work(() => host.request("threads.compact", of), text);
  }

  async function pickToAttach(accept?: string) {
    const picking = pickFiles(accept);
    onSheetChange(null);
    const files = await picking;
    const refused = agent?.refusesImages
      ? files.filter((f) => f.type.startsWith("image/"))
      : [];
    if (refused.length > 0) {
      setError(`${agent?.agent.name} doesn't accept images.`);
    }
    attach(files.filter((f) => !refused.includes(f)).map(fileSource));
  }

  const writing: ThreadWriting = {
    ...options,
    value: draft.text,
    onChange: setText,
    // Only an agent that runs says which commands it has. Not as soon as the
    // thread is opened, as on the desktop: on a phone it's often only read.
    onWrite: () => {
      if (isConnected.current || !agent || agent.blocked) return;
      isConnected.current = true;
      host.request("threads.connect", of).catch(() => {});
    },
    onSend,
    onStop: () => {
      turn.onStop();
      host.request("threads.stop", of).catch(fail);
    },
    attachments: draft.attachments,
    uploads,
    onCancelUpload: cancel,
    onRemoveAttachment: (id) => {
      drafts.change(of, (d) => ({
        ...d,
        attachments: d.attachments.filter((a) => a.id !== id),
      }));
      // The computer clears away what's left there by itself.
      host.request("uploads.discard", { id }).catch(() => {});
    },
    queue,
    onSendQueuedNow: (messageId) => {
      host.request("queue.send_now", { threadId, messageId }).catch(fail);
    },
    onRemoveQueued: (messageId) => {
      host.request("queue.remove", { threadId, messageId }).catch(fail);
    },
    onEdit: (messageId, text) => {
      host.request("queue.edit", { threadId, messageId, text }).catch((e) => {
        giveBack(drafts, of, { text, attachments: [] });
        fail(e);
      });
    },
    onMove: (messageId, index) => {
      host.request("queue.move", { threadId, messageId, index }).catch(fail);
    },
    onMentionQuery: setMentionQuery,
    mentions,
    isHelpOpen,
    onCloseHelp: () => setIsHelpOpen(false),
    usage: usage
      ? {
          usedTokens: usage.promptTokens + usage.completionTokens,
          contextLength: usage.contextLength ?? agent?.contextLength ?? null,
        }
      : null,
    onPickPhotos: () => void pickToAttach("image/*"),
    onPickFiles: () => void pickToAttach(),
    onSendChoice: (text) => void send({ text, attachments: [] }),
    onRetry: () => void work(() => host.request("threads.retry", of)),
  };
  return { writing, isSending };
}
