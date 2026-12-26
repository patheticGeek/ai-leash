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
import { useModelVision } from "@/data/backends";
import { usePreference } from "@/data/preferences";
import { addPrefill } from "@/lib/newThreadHints";
import { formatShortcut, kbdKeys, SHORTCUTS } from "@/lib/shortcuts";
import { useActiveCheckoutPath } from "@/lib/useActiveCheckoutPath";
import { api } from "../../../lib/tauriApi";
import {
  type PermissionMode,
  reviewCommentsFor,
  useAppStore,
} from "../../../store";
import ReviewDrawer from "../../review/ReviewDrawer";
import { useAttachments } from "../hooks/useAttachments";
import { useComposerFocusRequest } from "../hooks/useComposerFocusRequest";
import { useMentionPicker } from "../hooks/useMentionPicker";
import { useMessageQueue } from "../hooks/useMessageQueue";
import type { ThreadControls } from "../hooks/useThread";
import { useThreadDropTarget } from "../hooks/useThreadDropTarget";
import { useThreadElicitation } from "../hooks/useThreadElicitation";
import { useThreadInput } from "../hooks/useThreadInput";
import { useThreadPermissions } from "../hooks/useThreadPermissions";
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
  // already staged.
  // Both say whether it went out: if not, the box gets it back.
  onSubmit: (text: string, attachments: Attachment[]) => Promise<boolean>;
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
  const { input, setInput, setInputValue, restoreInput, textareaRef } =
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
  const permissions = useThreadPermissions(
    threadId,
    !!session.modeOptions,
    onError,
  );
  const elicitation = useThreadElicitation(threadId, onError);
  const queue = useMessageQueue(threadId, session.backend, onError);
  // Files attached in the box — pasted, dropped anywhere on the dock, or
  // picked with the attach button.
  const attach = useAttachments(
    dockRef,
    onError,
    session.imagesUnsupportedReason,
  );
  // `sending` as of now, for after an await.
  const sendingRef = useRef(sending);
  useEffect(() => {
    sendingRef.current = sending;
  }, [sending]);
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
  const projectId = useAppStore((s) => s.projectId);

  const { backend, model } = session;
  const backendReady = backend.ready;

  // The app's own commands, then the connected agent's (`slashCommands.ts`).
  const localCommands = localCommandsFor(backend.caps.compaction);
  const allCommands = availableCommands(
    backend.caps.compaction,
    session.agentCommands,
  );
  const mention = useMentionPicker(
    input,
    setInputValue,
    textareaRef,
    useActiveCheckoutPath(),
    threadId,
    projectId ?? undefined,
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
  // as a prompt. Blocked while `sending`: "/clear"/"/compact" mid-turn would
  // let that turn's own `push_message` calls land right back in the history
  // either just wiped or is about to replace (see `thread::clear_thread`'s
  // doc comment).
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

  async function submit(text: string, attachments: Attachment[]) {
    if (await onSubmit(text, attachments)) return;
    restoreInput(text);
    attach.restore(attachments);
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
      if (!(await onRunShell(bangMatch[1]))) restoreInput(input);
      return;
    }
    const local = localCommandIn(text);
    if (local) {
      await runLocalCommand(local);
      return;
    }
    const hasAttachments = attach.attachments.length > 0;
    if ((!text && !hasAttachments) || sending || !backendReady) return;
    // Still copying one in: send once it's there.
    if (attach.pending.length > 0) return;
    setInputValue("");
    await submit(text, attach.take());
  }

  // Appends the current input to the back of the queue, delivered in order
  // through `onSubmit` as the turn ahead of it finishes.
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
    setInputValue("");
    const attachments = attach.take();
    // The turn may have ended meanwhile, and the queue only flushes when it
    // does.
    if (sendingRef.current && threadId) queue.enqueue(text, attachments);
    else await submit(text, attachments);
  }

  // "Send review": every draft comment, re-anchored in its file's current
  // text (the open tab's, else the file on disk), as one message — with
  // whatever's in the box as the review's overall note.
  async function sendReview() {
    if (!threadId || sending || !backendReady) return;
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
    await onSubmit(formatReview(anchored, note), attachments);
    // Only the ones sent: more may have been left while it went out.
    for (const c of comments) deleteReviewComment(threadId, c.id);
  }

  // An explicit stop means "I don't want this to keep going": the backend
  // holds the queue at that turn's end instead of sending the next one
  // (`cancel_prompt`), and what's queued stays for Send now.
  async function stop() {
    await onStop();
  }

  // Typing: the text and, for the `@` picker, the caret, in one render.
  function onInputChange(value: string) {
    setInput(value);
    mention.syncCaret(value);
  }

  const usedTokens = usage ? usage.promptTokens + usage.completionTokens : null;
  const hasImages = attach.attachments.some((a) => a.kind === "image");
  const vision = useModelVision(
    backend.kind === "acp" ? "" : backend.id,
    model,
    hasImages,
  );
  const { pendingPermission, respondPermission, permissionMode } = permissions;
  const { pendingElicitation, respondElicitation } = elicitation;
  const todo = useThreadStreamField(threadId, "plans")?.todo ?? null;
  const { effortOptions, modeOptions } = session;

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
      isReady={backendReady}
      isComposeMode={composeMode}
      maxRows={composerMaxRows}
      keyHints={{
        send: formatShortcut(composeMode ? "mod+enter" : "enter"),
        queue: formatShortcut("mod+enter"),
        focus: kbdKeys(SHORTCUTS.focusComposer.keys),
      }}
      commands={allCommands}
      commandSource={backend.id}
      mentions={mention.menu}
      threadDrop={threadDrop}
      todo={todo}
      attachments={{
        items: attach.attachments,
        pending: attach.pending,
        isDragOver: attach.isDragOver,
        imagesUnsupportedReason: session.imagesUnsupportedReason,
        onAttach: () =>
          void attach.pickFiles().catch((e) => onError(String(e))),
        onRemove: attach.remove,
        onOpenFile: (id, isReveal) =>
          void api.openAttachment(id, isReveal).catch(() => {}),
        onPaste: attach.onPaste,
      }}
      queue={{
        messages: queue.queued,
        onQueue: () => void queueMessage(),
        onCancel: queue.remove,
        onSendNow: queue.sendNow,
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
              contextLength: usage?.contextLength ?? session.contextLength,
            }
          : null
      }
      toolbar={{
        model: {
          options: session.backendOptions,
          activeKey: session.activeBackendKey,
          label: session.activeBackendLabel,
          onSelect: session.selectBackendOption,
          blockedReason: session.sendBlockedReason,
          isPending: session.modelSwitchPending,
          isOpen: modelPickerOpen,
          onOpenChange: setModelPickerOpen,
        },
        effort: effortOptions && {
          options: effortOptions.options,
          value: session.effortChoice ?? effortOptions.currentValue,
          onSelect: session.selectEffort,
        },
        // The agent's own modes when it has them, else AI Leash's permission
        // levels.
        permission: modeOptions
          ? {
              options: modeOptions.options.map((o) => ({
                value: o.value,
                label: o.name,
                subtitle: o.description,
              })),
              value: session.modeChoice ?? modeOptions.currentValue,
              onSelect: session.selectMode,
            }
          : {
              options: PERMISSION_LEVEL_OPTIONS,
              value: permissionMode,
              onSelect: (value) =>
                permissions.setPermissionMode(value as PermissionMode),
              isWarning: permissionMode === "full-access",
            },
        modelId: backend.caps.freeTextModel
          ? { value: model, onChange: session.setModel }
          : null,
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
          noVisionModel={hasImages && vision === false ? model : null}
        />
      }
      prompt={
        pendingPermission ? (
          <PermissionPrompt
            request={pendingPermission}
            onRespond={respondPermission}
          />
        ) : pendingElicitation ? (
          <ElicitationPrompt
            key={pendingElicitation.id}
            request={pendingElicitation}
            onRespond={respondElicitation}
          />
        ) : null
      }
      checkout={showCheckout && <CheckoutBar {...checkout} />}
    />
  );
}
