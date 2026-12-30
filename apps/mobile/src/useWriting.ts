import { giveBack, useDraft, useMentionSearch } from "@ai-leash/client/compose";
import { type useThreadStream, useUserTurn } from "@ai-leash/client/threads";
import { type DraftContent, NO_DRAFT } from "@ai-leash/core/host";
import {
  localCommandIn,
  localCommandsFor,
  shellCommandIn,
} from "@ai-leash/core/text";
import type { Thread } from "@ai-leash/core/types";
import type {
  OnSheetChange,
  ThreadSheet,
  ThreadWriting,
} from "@ai-leash/ui/mobile";
import { useEffect, useMemo, useRef, useState } from "react";
import { useDevicePreferences } from "./devicePreferences";
import { explain } from "./errors";
import type { ComputerHost } from "./link/computerHosts";
import type { HostLink } from "./link/hostLink";
import { useAttaching } from "./useAttaching";
import { useMentionLookup, useTerminalMatches } from "./useMentionLookup";
import { useMessageOptions } from "./useMessageOptions";
import { useReview } from "./useReview";
import { openScreen } from "./useScreen";
import { useSeesImages } from "./useSeesImages";

/** Writing in one thread: its draft, what the computer has queued and picked
 * for it, and what each button does. No `writing` while it isn't `isOn`. */
export function useWriting({
  link,
  computer,
  threadId,
  thread,
  canReview,
  stream,
  isOn,
  sheet,
  onSheetChange,
}: {
  link: HostLink;
  computer: ComputerHost;
  threadId: string;
  /** Its row, if it has one. */
  thread: Thread | undefined;
  /** The computer has the comments left on its checkout. */
  canReview: boolean;
  stream: ReturnType<typeof useThreadStream>;
  isOn: boolean;
  sheet: ThreadSheet | null;
  onSheetChange: OnSheetChange<ThreadSheet>;
}): {
  writing: ThreadWriting | null;
  /** The user waits for what they sent. */
  isSending: boolean;
} {
  const { host, streams, drafts, messageIds } = computer;
  const of = useMemo(() => ({ threadId }), [threadId]);
  const draft = useDraft(drafts, of, { isFollowed: isOn });
  const { composerMaxRows } = useDevicePreferences();
  const [mentionQuery, setMentionQuery] = useState<string | null>(null);
  const mentions = useMentionSearch(host, of, mentionQuery);
  const terminals = useTerminalMatches(computer, {
    query: mentionQuery,
    threadId,
    checkout: of,
  });
  const resolveMention = useMentionLookup(computer, {
    text: isOn ? draft.text : "",
    threadId,
    checkout: of,
  });
  const setError = (message: string) => streams.setError(threadId, message);
  const fail = (e: unknown) => setError(explain(e));
  const { queue, picked, ...options } = useMessageOptions(computer, threadId, {
    isOn,
    isAgentNamed: thread?.pick?.agent !== undefined,
    isPickingModel: isOn && sheet === "models",
    onError: setError,
  });
  const review = useReview({
    computer,
    threadId: isOn && canReview ? threadId : null,
    onError: setError,
  });
  const attaching = useAttaching({
    link,
    computer,
    of,
    options: options.options,
    onError: setError,
    closeSheet: () => onSheetChange(null, true),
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

  const agent = options.options;
  const hasImages = draft.attachments.some((a) => a.kind === "image");
  const model = agent?.model ?? "";
  // An agent program says so itself (`refusesImages`).
  const isVisionAsked = isOn && hasImages && !agent?.agent.isExternal;
  const seesImages = useSeesImages(
    computer,
    agent?.agent.id ?? "",
    model,
    isVisionAsked,
  );
  if (!isOn) return { writing: null, isSending };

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
    } else if (own === "help") onSheetChange("help");
    else if (own === "model") onSheetChange("models");
    else if (own === "clear") {
      void work(() => host.request("threads.clear", of), text);
    } else void work(() => host.request("threads.compact", of), text);
  }

  function sendReview() {
    streams.dismissErrors(threadId);
    // With what was picked just now.
    void review.send(picked);
  }

  const writing: ThreadWriting = {
    ...options,
    value: draft.text,
    historyKey: threadId,
    resolveMention,
    maxRows: composerMaxRows,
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
    ...attaching,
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
    review:
      review.comments.length > 0
        ? {
            comments: review.comments,
            onOpen: ({ path }) => openScreen({ diffOf: { threadId }, path }),
            onDelete: ({ id }) => review.onDelete(id),
            onSend: sendReview,
            isSending: review.isSending,
          }
        : null,
    onMentionQuery: setMentionQuery,
    mentions: { ...mentions, terminals },
    noVisionModel:
      isVisionAsked && seesImages === false
        ? (agent?.modelName ?? model)
        : null,
    onNewSession: () => {
      host.request("threads.connect", of).catch(fail);
    },
    onSendChoice: (text) => void send({ text, attachments: [] }),
    onRetry: () => void work(() => host.request("threads.retry", of)),
  };
  return { writing, isSending };
}
