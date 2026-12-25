import type {
  HostComment,
  MentionThread,
  QueueItem,
} from "@ai-leash/core/host";
import type { ComposeOptions } from "@ai-leash/core/remote";
import {
  leadingCommand,
  mentionQueryAt,
  mentionToken,
  pickedMentionBefore,
  placeMention,
  rememberMention,
  rememberThreadMention,
  threadMentionText,
  threadSourceLabel,
} from "@ai-leash/core/text";
import type {
  AcpCommandInfo,
  Attachment,
  MentionCandidate,
} from "@ai-leash/core/types";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { ChatComposer, ChatSendButton } from "@astryxdesign/core/Chat";
import { IconButton } from "@astryxdesign/core/IconButton";
import { VStack } from "@astryxdesign/core/Stack";
import * as stylex from "@stylexjs/stylex";
import {
  Clock,
  MessageSquare,
  Paperclip,
  SlidersHorizontal,
} from "lucide-react";
import {
  type KeyboardEvent,
  type Ref,
  type RefObject,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from "react";
import AttachmentsDrawer from "../composer/AttachmentsDrawer";
import ComposerInput from "../composer/ComposerInput";
import { composerControl } from "../composer/composerControl";
import MentionMenu, { type MentionOption } from "../composer/MentionMenu";
import { type OpenMenu, onMenuKey } from "../composer/menuKeys";
import QueuedDrawer from "../composer/QueuedDrawer";
import SlashCommandMenu from "../composer/SlashCommandMenu";
import { useComposerToolbar } from "../composer/useComposerToolbar";
import { useSlashCommands } from "../composer/useSlashCommands";
import { ReviewDrawer } from "../panels/ReviewDrawer";
import HelpBanner from "../thread/HelpBanner";
import { TouchPromptsContext } from "../thread/promptContext";
import { commandsOf, optionsSummary } from "./messageOptions";

const MAX_ROWS = 6;

const styles = stylex.create({
  // Truncates rather than pushing Send off the row.
  summary: { minWidth: 0, maxWidth: "15rem" },
});

/** A file on its way to the computer. */
export interface MessageUpload {
  key: string;
  name: string;
  // From 0 to 1.
  progress: number;
}

/** The comments left on what changed in the thread's checkout. */
export interface MessageReview {
  comments: readonly HostComment[];
  onOpen: (comment: HostComment) => void;
  onDelete: (comment: HostComment) => void;
  // All of them, with what's in the box as an overall note.
  onSend: () => void;
  isSending: boolean;
}

export interface MessageBoxProps {
  // The message's text. The box keeps no draft of its own.
  value: string;
  onChange: (value: string) => void;
  // The user is about to write one.
  onWrite?: () => void;
  // Instead of whom it goes to.
  placeholder?: string;
  // The caret is in it from the start.
  hasAutoFocus?: boolean;
  // It's on its way: nothing more sends until that's over.
  isSending?: boolean;
  // Send, or Queue while a turn runs. The app decides what the text is.
  onSend: () => void;
  onStop: () => void;
  isRunning: boolean;
  // Null until the computer has said.
  options: ComposeOptions | null;
  onOpenOptions: () => void;
  onAttach: () => void;
  attachments: Attachment[];
  // Nothing sends until they're there.
  uploads: readonly MessageUpload[];
  onCancelUpload: (key: string) => void;
  onRemoveAttachment: (id: string) => void;
  queue: readonly QueueItem[];
  onOpenQueued: (id: number) => void;
  onSendQueuedNow: (id: number) => void;
  onRemoveQueued: (id: number) => void;
  // Null: there are none, or none that can be sent.
  review?: MessageReview | null;
  // The `@` name being typed, null when that's over, and what it may mean.
  onMentionQuery: (query: string | null) => void;
  mentions: {
    files: readonly MentionCandidate[];
    threads: readonly MentionThread[];
  };
  // Why the last thing didn't work.
  error: string | null;
  onDismissError: () => void;
  // "/help" was sent.
  isHelpOpen: boolean;
  onCloseHelp: () => void;
  ref?: Ref<MessageBoxHandle>;
}

export interface MessageBoxHandle {
  // As typing an `@` at the caret does.
  startMention: () => void;
  // The caret goes to the end of what's there.
  focusEnd: () => void;
}

// The phone's message box: the desktop composer's text, drawers and `/` and `@`
// lists, one line high at rest, over one row of buttons. The pickers are behind
// one of them, which sums them up (`MessageOptionsSheet`). Enter is a new line,
// as anywhere on a phone; with a list open it picks, as on the desktop.
export function MessageBox({
  value,
  onChange,
  onWrite,
  placeholder,
  hasAutoFocus = false,
  isSending = false,
  onSend,
  onStop,
  isRunning,
  options,
  onOpenOptions,
  onAttach,
  attachments,
  uploads,
  onCancelUpload,
  onRemoveAttachment,
  queue,
  onOpenQueued,
  onSendQueuedNow,
  onRemoveQueued,
  review = null,
  onMentionQuery,
  mentions,
  error,
  onDismissError,
  isHelpOpen,
  onCloseHelp,
  ref,
}: MessageBoxProps) {
  const textarea = useRef<HTMLTextAreaElement>(null);
  const controls = useComposerToolbar();
  const commands = commandsOf(options);
  const slash = useSlashCommands(value, commands);
  const mention = useMention({
    value,
    onChange,
    textarea,
    onQuery: onMentionQuery,
    found: mentions,
  });
  const focusEnd = () => {
    const el = textarea.current;
    el?.focus();
    el?.setSelectionRange(el.value.length, el.value.length);
  };
  useImperativeHandle(ref, () => ({ startMention: mention.start, focusEnd }));

  const focusEndRef = useRef(focusEnd);
  useEffect(() => {
    if (hasAutoFocus) focusEndRef.current();
  }, [hasAutoFocus]);

  const focusText = () => textarea.current?.focus();

  function acceptCommand(command: AcpCommandInfo) {
    onChange(`/${command.name} `);
    slash.resetDismissed();
    focusText();
  }

  const openMenu: OpenMenu | null =
    mention.menu ??
    (slash.showPopover
      ? {
          count: slash.matches.length,
          activeIndex: slash.activeIndex,
          setActiveIndex: slash.setActiveIndex,
          accept: () => {
            const command = slash.matches[slash.activeIndex];
            if (command) acceptCommand(command);
          },
          dismiss: slash.dismiss,
        }
      : null);

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (onMenuKey(openMenu, e)) return;
    if (e.key === "Backspace" && mention.takeOut()) e.preventDefault();
  }

  const hasContent = value.trim().length > 0 || attachments.length > 0;
  const isBlocked = options?.blocked !== undefined;
  const canSend =
    hasContent && uploads.length === 0 && !isBlocked && !isSending;
  const showsQueue = isRunning && hasContent;
  const isCrowded = showsQueue || review !== null;
  const summary = options ? optionsSummary(options) : "Message options";

  return (
    <TouchPromptsContext value={true}>
      <VStack gap={2}>
        {isHelpOpen && <HelpBanner commands={commands} onClose={onCloseHelp} />}
        {error && (
          <Banner
            // One that comes after a dismissed one shows again.
            key={error}
            status="error"
            collapsible={false}
            title={error}
            isDismissable
            dismissLabel="Dismiss"
            onDismiss={onDismissError}
          />
        )}
        {options?.blocked && (
          <Banner
            status="warning"
            collapsible={false}
            title="Nothing can be sent yet"
            description={options.blocked}
          />
        )}
        <ChatComposer
          {...controls}
          value={value}
          onChange={onChange}
          onSubmit={onSend}
          onStop={onStop}
          isStopShown={isRunning}
          density="compact"
          elevation="none"
          drawer={
            review || queue.length + attachments.length + uploads.length > 0 ? (
              <>
                {review && (
                  <ReviewDrawer
                    comments={review.comments}
                    checkoutPath={null}
                    onOpen={review.onOpen}
                    onDelete={review.onDelete}
                  />
                )}
                {queue.length > 0 && (
                  <QueuedDrawer
                    messages={queue}
                    onOpen={onOpenQueued}
                    onSendNow={onSendQueuedNow}
                    onCancel={onRemoveQueued}
                    onFocusLost={focusText}
                  />
                )}
                {attachments.length + uploads.length > 0 && (
                  <AttachmentsDrawer
                    attachments={attachments}
                    pending={uploads.map(({ key, name, progress }) => ({
                      key,
                      name: `${name}, ${Math.round(progress * 100)}%`,
                    }))}
                    isDragOver={false}
                    onRemove={onRemoveAttachment}
                    onCancelPending={onCancelUpload}
                    onFocusLost={focusText}
                  />
                )}
              </>
            ) : undefined
          }
          input={
            <ComposerInput
              value={value}
              onChange={(next) => {
                onChange(next);
                mention.syncCaret(next);
              }}
              onKeyDown={onKeyDown}
              onFocus={onWrite}
              textareaRef={textarea}
              command={leadingCommand(value, commands)}
              isShellMode={value.startsWith("!")}
              minRows={1}
              maxRows={MAX_ROWS}
              placeholder={
                placeholder ??
                (review
                  ? "Add an overall note"
                  : options
                    ? `Message ${options.agent.name}`
                    : "Message")
              }
            />
          }
          footerActions={
            <>
              <IconButton
                {...composerControl}
                variant="ghost"
                label="Attach"
                aria-haspopup="dialog"
                icon={<Paperclip size={18} />}
                onClick={onAttach}
              />
              <Button
                {...composerControl}
                variant={isBlocked ? "destructive" : "ghost"}
                label={summary}
                aria-haspopup="dialog"
                icon={<SlidersHorizontal size={16} />}
                // Queue and Send review need the room.
                isIconOnly={isCrowded}
                isDisabled={!options}
                onClick={onOpenOptions}
                xstyle={!isCrowded && styles.summary}
              />
            </>
          }
          sendActions={
            isCrowded && (
              <>
                {review && (
                  <Button
                    {...composerControl}
                    variant="secondary"
                    label={`${isRunning ? "Queue" : "Send"} review (${review.comments.length})`}
                    icon={<MessageSquare size={16} />}
                    isLoading={review.isSending}
                    isDisabled={uploads.length > 0 || isBlocked}
                    onClick={review.onSend}
                  />
                )}
                {showsQueue && (
                  <Button
                    {...composerControl}
                    variant="ghost"
                    label="Queue"
                    icon={<Clock size={16} />}
                    // Beside the other one.
                    isIconOnly={review !== null}
                    isDisabled={!canSend}
                    onClick={onSend}
                  />
                )}
              </>
            )
          }
          sendButton={
            <ChatSendButton
              isStopShown={isRunning}
              isDisabled={!isRunning && !canSend}
              onSend={onSend}
              onStop={onStop}
            />
          }
        />
        {mention.menu && (
          <MentionMenu
            matches={mention.matches}
            activeIndex={mention.menu.activeIndex}
            onSelect={mention.accept}
            onActiveIndexChange={mention.menu.setActiveIndex}
            anchorRef={controls.ref}
          />
        )}
        {slash.showPopover && !mention.menu && (
          <SlashCommandMenu
            matches={slash.matches}
            activeIndex={slash.activeIndex}
            onSelect={acceptCommand}
            onActiveIndexChange={slash.setActiveIndex}
            anchorRef={controls.ref}
          />
        )}
      </VStack>
    </TouchPromptsContext>
  );
}

const optionsFor = ({
  files,
  threads,
}: MessageBoxProps["mentions"]): MentionOption[] => [
  ...files.map(({ path, isDir }) => ({ kind: "file" as const, path, isDir })),
  ...threads.map((thread) => ({
    kind: "thread" as const,
    id: thread.id,
    label: threadSourceLabel(thread),
    isSide: thread.role === "side",
  })),
];

// The `@` being typed: where the caret is in it, and what picking one does to
// the text.
function useMention({
  value,
  onChange,
  textarea,
  onQuery,
  found,
}: {
  value: string;
  onChange: (value: string) => void;
  textarea: RefObject<HTMLTextAreaElement | null>;
  onQuery: (query: string | null) => void;
  found: MessageBoxProps["mentions"];
}) {
  const [caret, setCaret] = useState(0);
  const [dismissedAt, setDismissedAt] = useState<number | null>(null);
  const [index, setIndex] = useState(0);
  const typed = mentionQueryAt(value, caret);
  const isOpen = typed !== null && typed.start !== dismissedAt;
  const query = isOpen ? typed.query : null;
  const matches = isOpen ? optionsFor(found) : [];

  // The caret moves without the text changing, too.
  useEffect(() => {
    const sync = () => {
      const el = textarea.current;
      if (el && document.activeElement === el) setCaret(el.selectionStart);
    };
    document.addEventListener("selectionchange", sync);
    return () => document.removeEventListener("selectionchange", sync);
  }, [textarea]);

  const onQueryRef = useRef(onQuery);
  useEffect(() => {
    onQueryRef.current = onQuery;
  });
  useEffect(() => {
    onQueryRef.current(query);
    setIndex(0);
  }, [query]);
  // A dismissal is for the `@` it was made at.
  const isTyping = typed !== null;
  useEffect(() => {
    if (!isTyping) setDismissedAt(null);
  }, [isTyping]);

  function place(next: { text: string; caret: number }) {
    onChange(next.text);
    setCaret(next.caret);
    requestAnimationFrame(() => {
      textarea.current?.focus();
      textarea.current?.setSelectionRange(next.caret, next.caret);
    });
  }

  function accept(option: MentionOption) {
    if (!typed) return;
    let token: string;
    if (option.kind === "thread") {
      rememberThreadMention(option.id);
      token = threadMentionText(option.id);
    } else {
      const path = option.isDir ? `${option.path}/` : option.path;
      rememberMention(path);
      token = mentionToken(path);
    }
    place(placeMention(value, typed.start, caret, token));
  }

  const activeIndex = Math.min(index, matches.length - 1);
  const menu: OpenMenu | null =
    matches.length > 0
      ? {
          count: matches.length,
          activeIndex,
          setActiveIndex: setIndex,
          accept: () => accept(matches[activeIndex]),
          dismiss: () => setDismissedAt(typed?.start ?? null),
        }
      : null;

  return {
    matches,
    menu,
    accept,
    syncCaret: (next: string) =>
      setCaret(textarea.current?.selectionStart ?? next.length),
    start: () => {
      const at = textarea.current?.selectionStart ?? value.length;
      const before = value.slice(0, at);
      const mark = before && !/\s$/.test(before) ? " @" : "@";
      place({
        text: before + mark + value.slice(at),
        caret: at + mark.length,
      });
    },
    /** Backspace right after a picked one takes it out whole. */
    takeOut: (): boolean => {
      const el = textarea.current;
      if (!el || el.selectionStart !== el.selectionEnd) return false;
      const span = pickedMentionBefore(value, el.selectionStart);
      if (!span) return false;
      place({
        text: value.slice(0, span.start) + value.slice(span.end),
        caret: span.start,
      });
      return true;
    },
  };
}
