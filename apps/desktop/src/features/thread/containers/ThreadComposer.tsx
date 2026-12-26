import {
  availableCommands,
  insertQuote,
  localCommandsFor,
  rememberMention,
} from "@ai-leash/core/text";
import type { Attachment, ContextUsage, RateLimit } from "@ai-leash/core/types";
import {
  type AnchoredComment,
  anchorComment,
  formatReview,
  linesOf,
  relativePath,
  reviewMentions,
} from "@ai-leash/core/workspace";
import { ComposerView, PERMISSION_LEVEL_OPTIONS } from "@ai-leash/ui/composer";
import {
  ThreadBanners,
  type TranscriptNoticesProps,
} from "@ai-leash/ui/thread";
import { useEffect, useRef, useState } from "react";
import { useSeesImages } from "@/data/agents";
import { usePreference } from "@/data/preferences";
import { addPrefill } from "@/lib/newThreadHints";
import { formatShortcut, kbdKeys, SHORTCUTS } from "@/lib/shortcuts";
import { useActiveCheckoutPath } from "@/lib/useActiveCheckoutPath";
import { host } from "../../../lib/host";
import { api } from "../../../lib/tauriApi";
import {
  isPermissionMode,
  levelOf,
  permissionOf,
  reviewCommentsFor,
  useAppStore,
} from "../../../store";
import ReviewDrawer from "../../review/ReviewDrawer";
import { useAttachments } from "../hooks/useAttachments";
import { useComposerFocusRequest } from "../hooks/useComposerFocusRequest";
import { useMentionPicker } from "../hooks/useMentionPicker";
import { useReturnedDraft } from "../hooks/useReturnedDraft";
import type { ThreadControls } from "../hooks/useThread";
import { useThreadDropTarget } from "../hooks/useThreadDropTarget";
import { useThreadInput } from "../hooks/useThreadInput";
import { useThreadPrompts } from "../hooks/useThreadPrompts";
import { useThreadStreamField } from "../hooks/useThreadStream";
import CheckoutBar, { type CheckoutBarProps } from "./CheckoutBar";
import ElicitationPrompt from "./ElicitationPrompt";
import PermissionPrompt from "./PermissionPrompt";
import RunningBanner from "./RunningBanner";

interface ThreadComposerProps {
  // null for a new thread that hasn't sent its first message yet.
  threadId: string | null;
  // Pinned to the bottom of the panel over the transcript (a started
  // thread) rather than flowing in place (the centered "new thread"
  // layout).
  floating: boolean;
  // Which model/agent is picked and the options to pick from — the
  // composer's toolbar renders it and `sending` readiness depends on it.
  session: ThreadControls;
  sending: boolean;
  usage: ContextUsage | undefined;
  rateLimit: {
    rateLimit: RateLimit | null;
    onArmAutoResume: () => void;
    onAlreadyReset: () => void;
    onDismiss: () => void;
  };
  checkout: CheckoutBarProps;
  // The thread's own notices (`TranscriptNotices`), sorted into the
  // banner stack by severity with the composer's own.
  notices?: TranscriptNoticesProps;
  // A narrow column (see `ThreadView`'s `compact`): full width of it, with
  // a compact composer.
  compact: boolean;
  showCheckout: boolean;
  // Whether `/` and the palette's "Focus message box" land here — the main
  // thread's box, not a side thread's (`SideThreadTab`). Defaults to true.
  takesFocusRequests?: boolean;
  // What the composer *decides* — a plain prompt, a shell escape, a "/clear"
  // or "/compact" — is its own; what those actually do to the thread
  // (talk to the backend, rewrite the transcript) is `ThreadView`'s.
  // `attachments`: the files attached in the box (`useAttachments`),
  // already staged. `isLater`: once the turn that runs is over.
  // Both say whether it went out: if not, the box gets it back.
  onSubmit: (
    text: string,
    attachments: Attachment[],
    isLater?: boolean,
  ) => Promise<boolean>;
  onRunShell: (command: string) => Promise<boolean>;
  onCommand: (name: string) => Promise<void>;
  // Resolves to false if the user backed out of stopping.
  onStop: () => Promise<boolean>;
  onError: (message: string | null) => void;
  // Called with the dock's rendered height (and again whenever it changes —
  // the box growing, a banner appearing) so the transcript above can leave
  // exactly that much room at its bottom instead of guessing.
  onHeightChange: (height: number) => void;
  // Text to put in the message box (a new object each time), from a
  // new-thread hint.
  prefill?: { text: string } | null;
  // Transcript text to quote at the caret (a new object each time), from
  // `QuoteSelection`; `onQuoteInserted` once it's in, so the owner drops it
  // and a remount (or a dev hot reload) doesn't insert it again.
  quote?: { text: string } | null;
  onQuoteInserted?: () => void;
}

// The data and behaviour of a thread's bottom dock, drawn by
// `ComposerView`: the draft text, attachments, the `@` file search, the queue
// of messages typed mid-turn, the permission level, and what a submit means (a
// prompt, a shell escape, a local command). While the agent is asking
// something, the permission / question prompt takes the box's place.
export default function ThreadComposer({
  threadId,
  floating,
  session,
  sending,
  usage,
  rateLimit,
  checkout,
  notices,
  compact,
  showCheckout,
  takesFocusRequests = true,
  onSubmit,
  onRunShell,
  onCommand,
  onStop,
  onError,
  onHeightChange,
  prefill = null,
  quote = null,
  onQuoteInserted,
}: ThreadComposerProps) {
  const composeMode = usePreference("composeMode");
  const transcriptWidth = usePreference("transcriptWidth");
  const composerMaxRows = usePreference("composerMaxRows");
  const dockRef = useRef<HTMLDivElement>(null);
  const { input, setInput, setInputValue, prependInput, textareaRef } =
    useThreadInput(threadId);
  // Quoted transcript text: in at the caret as a Markdown quote, then the
  // caret after it, ready for the reply.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs only for a new quote object
  useEffect(() => {
    if (!quote) return;
    const el = textareaRef.current;
    const value = el?.value ?? input;
    const start = el?.selectionStart ?? value.length;
    const end = el?.selectionEnd ?? value.length;
    const next = insertQuote(value, start, end, quote.text);
    setInputValue(next.value);
    el?.focus();
    el?.setSelectionRange(next.caret, next.caret);
    onQuoteInserted?.();
  }, [quote]);
  // `/` from anywhere (and the palette's "Focus message box") lands here.
  useComposerFocusRequest(textareaRef, takesFocusRequests);
  const prompts = useThreadPrompts(threadId, onError);
  // Files attached in the box — pasted, dropped anywhere on the dock, or
  // picked with the attach button.
  const attach = useAttachments(dockRef, onError, session.imagesRefused);
  // From a send, it goes to the draft that was sent: another thread, or another
  // box of this one, can be here by the time the host says no.
  const giveBack = useReturnedDraft(threadId, ({ text, attachments }) => {
    prependInput(text);
    attach.restore(attachments);
  });
  // "/help" shows a banner above the composer rather than adding an entry
  // to the transcript — closed by its own dismiss button or, more usually,
  // implicitly by sending the next message (see the top of `send()`).
  const [helpOpen, setHelpOpen] = useState(false);
  // Lives here (not in the view) so "/model" can open the picker
  // without a real click.
  const [modelPickerOpen, setModelPickerOpen] = useState(false);
  // Draft review comments left on file lines (`features/review/`).
  const reviewComments = useAppStore((s) => reviewCommentsFor(s, threadId));
  const deleteReviewComment = useAppStore((s) => s.deleteReviewComment);
  const checkoutPath = useActiveCheckoutPath();
  const projectId = useAppStore((s) => s.projectId) ?? undefined;
  const worktreePath = useAppStore((s) => s.draft?.worktreePath) ?? undefined;

  const { options, isReady } = session;
  const canCompact = options?.canCompact ?? false;

  // The app's own commands, then the connected agent's (`slashCommands.ts`).
  const localCommands = localCommandsFor(canCompact);
  const allCommands = availableCommands(canCompact, options?.commands ?? []);
  const mention = useMentionPicker(
    input,
    setInputValue,
    textareaRef,
    threadId ? { threadId } : { projectId, worktreePath },
    threadId,
  );
  // A new-thread hint put text in the box, after anything already typed there:
  // focus with the caret at the end, where `@thread:` opens its menu.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs only for a new prefill object
  useEffect(() => {
    if (!prefill) return;
    const next = addPrefill(input, prefill.text);
    setInputValue(next);
    const el = textareaRef.current;
    el?.focus();
    el?.setSelectionRange(next.length, next.length);
    mention.syncCaret(next);
  }, [prefill]);
  // A thread dragged onto the dock (or "Mention in thread") is written in as
  // `@thread:<handle> `; `threadDrop` is the hint shown while one is over it.
  const threadDrop = useThreadDropTarget(
    threadId,
    dockRef,
    mention.insertThreadMention,
  );

  // Local commands run entirely client-side — never sent to the model/agent
  // as a prompt. Blocked while `sending`, as the host doesn't do "/clear" or
  // "/compact" in the middle of a turn, which writes to the history they change.
  async function runLocalCommand(name: string) {
    if (sending) {
      onError(`/${name} runs once the agent has finished this turn.`);
      return;
    }
    setInputValue("");
    if (name === "model") {
      setModelPickerOpen(true);
    } else if (name === "help") {
      setHelpOpen(true);
    } else {
      await onCommand(name);
    }
  }

  // The local command `text` is, alone ("/compact"), or null.
  function localCommandIn(text: string): string | null {
    const name = /^\/(\S+)$/.exec(text)?.[1];
    return name && localCommands.some((c) => c.name === name) ? name : null;
  }

  // Hands over what's in the box, or puts it back if the host doesn't take it.
  async function submit(text: string, isLater = false) {
    setInputValue("");
    const attachments = attach.take();
    if (await onSubmit(text, attachments, isLater)) return;
    giveBack({ text, attachments });
  }

  async function send() {
    setHelpOpen(false);
    // A leading space before "!" (" !foo") escapes out of shell mode — for
    // when you actually want to send a message starting with "!" as text.
    // Checked on the raw, untrimmed value, since trim() below would
    // otherwise erase the one signal that distinguishes it from the shell
    // escape.
    const isEscapedBang = input.startsWith(" !");
    const text = input.trim();
    // "!<command>" never reaches the model — it runs as a shell command
    // right away (typing it here *is* the approval); see `onRunShell`.
    const bangMatch = !isEscapedBang && /^!(\S.*)$/s.exec(text);
    if (bangMatch) {
      if (sending) return;
      setInputValue("");
      if (!(await onRunShell(bangMatch[1]))) {
        giveBack({ text: input, attachments: [] });
      }
      return;
    }
    const local = localCommandIn(text);
    if (local) {
      await runLocalCommand(local);
      return;
    }
    const hasAttachments = attach.attachments.length > 0;
    if ((!text && !hasAttachments) || sending || !isReady) return;
    // Still copying one in: send once it's there.
    if (attach.pending.length > 0) return;
    await submit(text);
  }

  // Has the current input wait behind what's queued already, to go as the
  // turns ahead of it finish.
  async function queueMessage() {
    const text = input.trim();
    // A local command is never a prompt: queued, it would go to the agent
    // as text once the turn ended. Ctrl+Enter or Queue on one runs it like
    // Enter does (it waits for the turn: `runLocalCommand`).
    const local = localCommandIn(text);
    if (local) {
      await runLocalCommand(local);
      return;
    }
    if ((!text && attach.attachments.length === 0) || attach.pending.length > 0)
      return;
    await submit(text, sending);
  }

  // "Send review": every draft comment, re-anchored in its file's current
  // text (the open tab's, else the file on disk), as one message — with
  // whatever's in the box as the review's overall note.
  async function sendReview() {
    if (!threadId || sending || !isReady) return;
    const comments = reviewComments;
    if (comments.length === 0 || attach.pending.length > 0) return;
    const note = input.trim();
    const { openFiles } = useAppStore.getState();
    const anchored = await Promise.all(
      comments.map(async (comment): Promise<AnchoredComment> => {
        const relPath = relativePath(comment.path, checkoutPath);
        if (comment.isRemoved) {
          const { startLine, endLine, snippet } = comment;
          return {
            comment,
            anchor: { startLine, endLine, outdated: false },
            code: snippet,
            relPath,
          };
        }
        let content = openFiles.find((f) => f.path === comment.path)?.content;
        if (content === undefined) {
          content = await api
            .readFileText(threadId, comment.path)
            .catch(() => undefined);
        }
        const anchor =
          content === undefined
            ? {
                startLine: comment.startLine,
                endLine: comment.endLine,
                outdated: true,
              }
            : anchorComment(comment, content);
        return {
          comment,
          anchor,
          code:
            anchor.outdated || content === undefined
              ? comment.snippet
              : linesOf(content, anchor.startLine, anchor.endLine),
          relPath,
        };
      }),
    );
    setHelpOpen(false);
    setInputValue("");
    const attachments = attach.take();
    // The files it attaches show as chips on the sent message, like picked
    // `@` mentions.
    for (const path of reviewMentions(anchored)) rememberMention(path);
    if (!(await onSubmit(formatReview(anchored, note), attachments))) {
      giveBack({ text: note, attachments });
      return;
    }
    // Only the ones sent: more may have been left while it went out.
    for (const c of comments) deleteReviewComment(threadId, c.id);
  }

  // An explicit stop means "I don't want this to keep going": the host holds
  // the queue at that turn's end instead of sending the next one, and what's
  // queued stays for Send now.
  async function stop() {
    await onStop();
  }

  function onQueued(method: "queue.remove" | "queue.send_now") {
    return (messageId: number) => {
      if (!threadId) return;
      host
        .request(method, { threadId, messageId })
        .catch((e: unknown) => onError(String(e)));
    };
  }

  // Typing: the text and, for the `@` picker, the caret, in one render.
  function onInputChange(value: string) {
    setInput(value);
    mention.syncCaret(value);
  }

  const usedTokens = usage ? usage.promptTokens + usage.completionTokens : null;
  const hasImages = attach.attachments.some((a) => a.kind === "image");
  const model = options?.model ?? "";
  const agent = options?.agent;
  // An agent program says so itself (`imagesRefused`).
  const isAsked = hasImages && !agent?.isExternal;
  const seesImages = useSeesImages(agent?.id ?? "", model, isAsked);
  const { permission, question } = prompts;
  const todo = useThreadStreamField(threadId, "plans")?.todo ?? null;
  const { effort, mode } = options ?? {};
  const level = levelOf(options?.permission);

  return (
    <ComposerView
      dockRef={dockRef}
      textareaRef={textareaRef}
      onHeightChange={onHeightChange}
      isFloating={floating}
      isCompact={compact}
      width={transcriptWidth}
      value={input}
      onChange={onInputChange}
      onInputKeyDown={mention.onKeyDown}
      onSend={() => void send()}
      onStop={() => void stop()}
      isRunning={sending}
      isReady={isReady}
      isComposeMode={composeMode}
      maxRows={composerMaxRows}
      keyHints={{
        send: formatShortcut(composeMode ? "mod+enter" : "enter"),
        queue: formatShortcut("mod+enter"),
        focus: kbdKeys(SHORTCUTS.focusComposer.keys),
      }}
      commands={allCommands}
      commandSource={agent?.id}
      mentions={mention.menu}
      threadDrop={threadDrop}
      todo={todo}
      attachments={{
        items: attach.attachments,
        pending: attach.pending,
        isDragOver: attach.isDragOver,
        imagesUnsupportedReason: session.imagesRefused,
        onAttach: () =>
          void attach.pickFiles().catch((e) => onError(String(e))),
        onRemove: attach.remove,
        onOpenFile: (id, isReveal) =>
          void api.openAttachment(id, isReveal).catch(() => {}),
        onPaste: attach.onPaste,
      }}
      queue={{
        messages: session.queue,
        onQueue: () => void queueMessage(),
        onCancel: onQueued("queue.remove"),
        onSendNow: onQueued("queue.send_now"),
      }}
      review={
        threadId !== null && reviewComments.length > 0
          ? {
              count: reviewComments.length,
              onSend: () => void sendReview(),
              drawer: (
                <ReviewDrawer threadId={threadId} comments={reviewComments} />
              ),
            }
          : null
      }
      usage={
        usedTokens !== null
          ? {
              usedTokens,
              contextLength:
                usage?.contextLength ?? options?.contextLength ?? null,
            }
          : null
      }
      toolbar={{
        model: {
          options: session.modelOptions,
          activeKey: session.modelKey,
          label: session.modelLabel,
          onSelect: session.selectModelRow,
          blockedReason: session.blocked,
          isPending: options?.isLoading,
          isOpen: modelPickerOpen,
          onOpenChange: setModelPickerOpen,
        },
        effort: effort && {
          options: effort.options,
          value: effort.value ?? "",
          onSelect: session.selectEffort,
        },
        // The agent's own modes when it has them, else AI Leash's permission
        // levels.
        permission: mode
          ? {
              options: mode.options.map((o) => ({
                value: o.value,
                label: o.name,
                subtitle: o.description ?? null,
              })),
              value: mode.value ?? "",
              onSelect: session.selectMode,
            }
          : level && {
              options: PERMISSION_LEVEL_OPTIONS,
              value: level,
              onSelect: (value) => {
                if (!isPermissionMode(value)) return;
                session.selectPermission(permissionOf(value));
              },
              isWarning: level === "full-access",
            },
        modelId:
          session.modelId === null
            ? null
            : { value: session.modelId, onChange: session.setModelId },
      }}
      banners={
        <ThreadBanners
          running={<RunningBanner threadId={threadId} />}
          notices={notices}
          rateLimit={rateLimit.rateLimit}
          onArmAutoResume={rateLimit.onArmAutoResume}
          onAlreadyReset={rateLimit.onAlreadyReset}
          onDismissRateLimit={rateLimit.onDismiss}
          helpOpen={helpOpen}
          commands={allCommands}
          onCloseHelp={() => setHelpOpen(false)}
          noVisionModel={isAsked && seesImages === false ? model : null}
        />
      }
      prompt={
        permission ? (
          <PermissionPrompt
            request={permission}
            onRespond={prompts.respondPermission}
          />
        ) : question ? (
          <ElicitationPrompt
            key={question.id}
            request={question}
            onRespond={prompts.respondQuestion}
          />
        ) : null
      }
      checkout={showCheckout && <CheckoutBar {...checkout} />}
    />
  );
}
