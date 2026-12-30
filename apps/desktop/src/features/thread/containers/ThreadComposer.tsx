import { useThreadStreamField } from "@ai-leash/client/threads";
import { addPrefill } from "@ai-leash/core/new-thread";
import {
  availableCommands,
  insertQuote,
  localCommandIn,
  localCommandsFor,
  type Mentioned,
  mentionedIn,
  shellCommandIn,
} from "@ai-leash/core/text";
import type { Attachment, ContextUsage, RateLimit } from "@ai-leash/core/types";
import { formatReview, reviewMentions } from "@ai-leash/core/workspace";
import { ComposerView, PERMISSION_LEVEL_OPTIONS } from "@ai-leash/ui/composer";
import {
  ThreadBanners,
  type TranscriptNoticesProps,
} from "@ai-leash/ui/thread";
import { useEffect, useRef, useState } from "react";
import { useSeesImages } from "@/data/agents";
import { giveBack } from "@/data/drafts";
import { usePreference } from "@/data/preferences";
import {
  readReviewComments,
  useFollowedReview,
  useReviewComments,
} from "@/data/review";
import { formatShortcut, kbdKeys, SHORTCUTS } from "@/lib/shortcuts";
import { useDraftCheckout } from "@/lib/useDraftCheckout";
import { threadStreams } from "../../../data/threadStreams";
import { host } from "../../../lib/host";
import { api } from "../../../lib/tauriApi";
import {
  isPermissionMode,
  levelOf,
  permissionOf,
  useAppStore,
} from "../../../store";
import ReviewDrawer from "../../review/ReviewDrawer";
import { useAttachments } from "../hooks/useAttachments";
import { useComposerFocusRequest } from "../hooks/useComposerFocusRequest";
import { useMentionLookup } from "../hooks/useMentionLookup";
import { useMentionPicker } from "../hooks/useMentionPicker";
import type { ThreadControls } from "../hooks/useThread";
import { useThreadDraft } from "../hooks/useThreadDraft";
import { useThreadDropTarget } from "../hooks/useThreadDropTarget";
import { useThreadPrompts } from "../hooks/useThreadPrompts";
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
  // `review`: the review comments it has, and what's said besides, which the
  // host writes into one message. `text` is what that comes to.
  // Both say whether it went out: if not, the box gets it back.
  onSubmit: (
    text: string,
    attachments: Attachment[],
    isLater?: boolean,
    review?: { commentIds: string[]; note: string },
    // What `text` mentions, for its chips until the host's copy is there.
    mentioned?: Mentioned,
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
  const box = useThreadDraft(threadId);
  const { input, setInput, setInputValue, fieldRef } = box;
  // Quoted transcript text: in at the caret as a Markdown quote, then the
  // caret after it, ready for the reply.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs only for a new quote object
  useEffect(() => {
    if (!quote) return;
    const el = fieldRef.current;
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
  useComposerFocusRequest(fieldRef, takesFocusRequests);
  const prompts = useThreadPrompts(threadId, onError);
  // Files attached in the box — pasted, dropped anywhere on the dock, or
  // picked with the attach button.
  const attach = useAttachments(box, dockRef, onError, session.imagesRefused);
  // "/help" shows a banner above the composer rather than adding an entry
  // to the transcript — closed by its own dismiss button or, more usually,
  // implicitly by sending the next message (see the top of `send()`).
  const [helpOpen, setHelpOpen] = useState(false);
  // Lives here (not in the view) so "/model" can open the picker
  // without a real click.
  const [modelPickerOpen, setModelPickerOpen] = useState(false);
  // Draft review comments left on file lines (`features/review/`).
  useFollowedReview(threadId);
  const reviewComments = useReviewComments(threadId);
  const projectId = useAppStore((s) => s.projectId) ?? undefined;
  const worktreePath = useDraftCheckout().worktreePath ?? undefined;

  const { options, isReady } = session;
  const canCompact = options?.canCompact ?? false;

  // The app's own commands, then the connected agent's (`slashCommands.ts`).
  const localCommands = localCommandsFor(canCompact);
  const allCommands = availableCommands(canCompact, options?.commands ?? []);
  const mention = useMentionPicker(
    input,
    setInputValue,
    fieldRef,
    threadId ? { threadId } : { projectId, worktreePath },
    threadId,
  );
  // A thread, file or tab dragged onto the dock (or "Mention in thread") is
  // written in as its token; `drop` is what the box shows while one is over it.
  const drop = useThreadDropTarget(threadId, dockRef, mention.insertMention);
  // What the text's mention tokens name now, and what's about to be dropped.
  const { resolveMention, openMention } = useMentionLookup(
    drop && drop !== "self" ? `${input} ${drop.token}` : input,
    threadId,
  );
  // A new-thread hint put text in the box, after anything already typed there:
  // focus with the caret at the end, where `@thread:` opens its menu.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs only for a new prefill object
  useEffect(() => {
    if (!prefill) return;
    const next = addPrefill(input, prefill.text);
    setInputValue(next);
    const el = fieldRef.current;
    el?.focus();
    el?.setSelectionRange(next.length, next.length);
    mention.syncCaret(next);
  }, [prefill]);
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

  // Hands over what's in the box, or puts it back if the host doesn't take it:
  // in the box it was sent from, as another can be here by then.
  async function submit(text: string, isLater = false) {
    const mentioned = mentionedIn(text, resolveMention);
    setInputValue("");
    const attachments = attach.take();
    if (await onSubmit(text, attachments, isLater, undefined, mentioned))
      return;
    giveBack(box.of, { text, attachments });
  }

  async function send() {
    setHelpOpen(false);
    const text = input.trim();
    // "!<command>" never reaches the model — it runs as a shell command
    // right away (typing it here *is* the approval); see `onRunShell`.
    const command = shellCommandIn(input);
    if (command) {
      if (sending) return;
      setInputValue("");
      if (!(await onRunShell(command))) {
        giveBack(box.of, { text: input, attachments: [] });
      }
      return;
    }
    const local = localCommandIn(text, localCommands);
    if (local) {
      await runLocalCommand(local);
      return;
    }
    const hasAttachments = box.attachments.length > 0;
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
    const local = localCommandIn(text, localCommands);
    if (local) {
      await runLocalCommand(local);
      return;
    }
    if ((!text && box.attachments.length === 0) || attach.pending.length > 0)
      return;
    await submit(text, sending);
  }

  // "Send review": every draft comment, with its lines where they are in the
  // files by now, as one message — with whatever's in the box as the review's
  // overall note.
  async function sendReview() {
    if (!threadId || sending || !isReady) return;
    if (reviewComments.length === 0 || attach.pending.length > 0) return;
    // Only those that were there: more may be left while it goes out.
    const seen = new Set(reviewComments.map((c) => c.id));
    const comments = (await readReviewComments(threadId)).filter((c) =>
      seen.has(c.id),
    );
    // Sent or deleted by another client.
    if (comments.length === 0) return;
    const note = input.trim();
    setHelpOpen(false);
    const noted = mentionedIn(note, resolveMention);
    setInputValue("");
    const attachments = attach.take();
    const text = formatReview(comments, note);
    const review = { commentIds: comments.map((c) => c.id), note };
    // The files the comments are on show as chips on the sent message, as
    // those the note mentions do.
    const files = [
      ...new Set([...reviewMentions(comments), ...(noted.files ?? [])]),
    ];
    const mentioned = { ...noted, files };
    if (await onSubmit(text, attachments, false, review, mentioned)) return;
    giveBack(box.of, { text: note, attachments });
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
  const hasImages = box.attachments.some((a) => a.kind === "image");
  const model = options?.model ?? "";
  const agent = options?.agent;
  // An agent program says so itself (`imagesRefused`).
  const isAsked = hasImages && !agent?.isExternal;
  const seesImages = useSeesImages(agent?.id ?? "", model, isAsked);
  const { permission, question } = prompts;
  const todo =
    useThreadStreamField(threadStreams, threadId, "plans")?.todo ?? null;
  const { effort, mode } = options ?? {};
  const level = levelOf(options?.permission);

  return (
    <ComposerView
      dockRef={dockRef}
      fieldRef={fieldRef}
      resolveMention={resolveMention}
      onOpenMention={openMention}
      historyKey={threadId ?? `new:${projectId}`}
      onHeightChange={onHeightChange}
      isFloating={floating}
      isCompact={compact}
      width={transcriptWidth}
      value={input}
      onChange={onInputChange}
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
      drop={drop}
      todo={todo}
      attachments={{
        items: box.attachments,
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
                <ReviewDrawer
                  threadId={threadId}
                  comments={reviewComments}
                  onError={onError}
                />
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
            onAlwaysAllow={prompts.alwaysAllow}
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
