import {
  droppedChip,
  leadingCommand,
  type ResolveMention,
} from "@ai-leash/core/text";
import { showsTodoList, type TodoList } from "@ai-leash/core/transcript";
import type {
  Attachment,
  QueuedMessage,
  SlashCommand,
} from "@ai-leash/core/types";
import { Button } from "@astryxdesign/core/Button";
import { ChatComposer, ChatSendButton } from "@astryxdesign/core/Chat";
import { StackItem } from "@astryxdesign/core/Stack";
import {
  borderVars,
  colorVars,
  spacingVars,
} from "@astryxdesign/core/theme/tokens.stylex";
import { VStack } from "@astryxdesign/core/VStack";
import * as stylex from "@stylexjs/stylex";
import { Clock, MessageSquare, Paperclip } from "lucide-react";
import { type ReactNode, type RefObject, useEffect, useRef } from "react";
import { transcriptWidthStyles, usePresence } from "../thread";
import AttachmentsDrawer, { type PendingAttachment } from "./AttachmentsDrawer";
import ComposerInput from "./ComposerInput";
import ComposerToolbar, { type ComposerToolbarProps } from "./ComposerToolbar";
import ContextUsage, { type ContextUsageProps } from "./ContextUsage";
import { composerControl } from "./composerControl";
import EmojiMenu from "./EmojiMenu";
import MentionMenu, { type MentionMenuState } from "./MentionMenu";
import { type OpenMenu, onMenuKey } from "./menuKeys";
import type { MessageFieldHandle } from "./messageField/editor";
import QueuedDrawer from "./QueuedDrawer";
import SlashCommandMenu from "./SlashCommandMenu";
import TodoDrawer from "./TodoDrawer";
import { useComposerToolbar } from "./useComposerToolbar";
import { useDropAnnouncement } from "./useDropAnnouncement";
import { useElementHeight } from "./useElementHeight";
import { useEmojiPicker } from "./useEmojiPicker";
import { useSlashCommands } from "./useSlashCommands";

const styles = stylex.create({
  dock: {
    width: "100%",
    paddingBlock: spacingVars["--spacing-3"],
    paddingInline: spacingVars["--spacing-4"],
  },
  // Pinned over the bottom of the transcript, centred on its column.
  floating: {
    position: "absolute",
    insetBlockEnd: 0,
    insetInline: 0,
  },
  // The strip under the box while the dock floats (the checkout bar, or
  // just the dock's bottom padding without one): the transcript scrolls on
  // under it and fades out going down, from transparent at the box's bottom
  // edge to the page colour (the elevated AppShell's surface) at the
  // window's, so the thread visibly goes away behind the worktree/branch
  // pickers (which carry their own backdrop, `PickerTrigger`). The box itself
  // is an opaque card and needs nothing behind it. The layer reaches up over
  // the gap above the strip and out over the dock's padding (sides and
  // bottom); `isolation` keeps it behind the strip's content without
  // dropping it under the transcript.
  fadeTail: {
    position: "relative",
    isolation: "isolate",
    "::before": {
      content: '""',
      position: "absolute",
      zIndex: -1,
      insetBlockStart: `calc(-1 * ${spacingVars["--spacing-2"]})`,
      insetBlockEnd: `calc(-1 * ${spacingVars["--spacing-3"]})`,
      insetInline: `calc(-1 * ${spacingVars["--spacing-4"]})`,
      backgroundImage: `linear-gradient(to bottom, transparent, ${colorVars["--color-background-surface"]})`,
      pointerEvents: "none",
    },
  },
  // The compact dock's padding (`compact` below).
  fadeTailCompact: {
    "::before": {
      insetBlockEnd: `calc(-1 * ${spacingVars["--spacing-2"]})`,
      insetInline: `calc(-1 * ${spacingVars["--spacing-2"]})`,
    },
  },
  // No checkout bar: the strip is empty and takes back the gap it would
  // add, so its layer is just the dock's bottom padding.
  fadeTailEmpty: {
    marginBlockStart: `calc(-1 * ${spacingVars["--spacing-2"]})`,
    "::before": { insetBlockStart: 0 },
  },
  column: {
    marginInline: "auto",
  },
  // Something that can be mentioned is over the box. An outline, so nothing
  // moves.
  dropTarget: {
    outlineWidth: borderVars["--border-width"],
    outlineStyle: "dashed",
    outlineColor: colorVars["--color-accent"],
    outlineOffset: `calc(-1 * ${borderVars["--border-width"]})`,
    // A faint tint of it over the box's own colour.
    backgroundImage: `linear-gradient(color-mix(in srgb, ${colorVars["--color-accent"]} 5%, transparent), color-mix(in srgb, ${colorVars["--color-accent"]} 5%, transparent))`,
  },
  // On a phone the row beside Send holds the review or Queue button, or the
  // context usage: with both, they cover the model picker.
  usageBesideButton: {
    display: { default: "contents", "@media (max-width: 480px)": "none" },
  },
  compact: {
    paddingInline: spacingVars["--spacing-2"],
    paddingBlockStart: spacingVars["--spacing-2"],
    paddingBlockEnd: spacingVars["--spacing-2"],
  },
});

// Shortcuts as the app writes them.
export interface ComposerKeyHints {
  // Sending, as text for the placeholder ("↵", or "⌃↵" in compose mode).
  send: string;
  // Queueing, for the Queue button's tooltip ("⌃↵").
  queue: string;
  // The app's shortcut to the message box, as `Kbd`'s `keys` ("/"), shown at
  // its end while it's empty and unfocused.
  focus?: string;
}

const DEFAULT_KEYS: ComposerKeyHints = { send: "↵", queue: "⌃↵" };

// Files attached to the message.
export interface ComposerAttachments {
  items: readonly Attachment[];
  // Still being copied in: nothing sends until they're there.
  pending?: readonly PendingAttachment[];
  // Files from outside the app are over the dock.
  isDragOver?: boolean;
  // Why the picked model takes no images, for the attach button's tooltip.
  imagesUnsupportedReason?: string | null;
  // The attach button.
  onAttach: () => void;
  onRemove: (id: string) => void;
  // Opens a file that isn't an image, or shows it in its folder.
  onOpenFile?: (id: string, isReveal: boolean) => void;
  // A paste into the box; `preventDefault` when it's files.
  onPaste?: (e: ClipboardEvent) => void;
}

// Messages that go out once the running turn ends.
export interface ComposerQueue {
  messages: readonly QueuedMessage[];
  // Queues what's in the box (the Queue button, Ctrl+Enter while a turn runs).
  onQueue: () => void;
  onCancel: (id: number) => void;
  onSendNow: (id: number) => void;
}

// Draft review comments left on file lines.
export interface ComposerReview {
  count: number;
  // Their drawer.
  drawer: ReactNode;
  onSend: () => void;
}

// The `@` picker, while it's open.
export interface ComposerMentions extends MentionMenuState {
  onDismiss: () => void;
}

// What's dragged over the composer: something a mention can be made of, by the
// token dropping it writes, or "self", the composer's own thread, which can't
// mention itself.
export type ComposerDrop = { token: string } | "self";

const SELF_DROP = "A thread can't mention itself";

export interface ComposerViewProps {
  // The message text. The view keeps no draft of its own.
  value: string;
  onChange: (value: string) => void;
  // The Send button and the send key, whatever is in the box: the app decides
  // what it means (a prompt, a command, nothing).
  onSend: () => void;
  onStop: () => void;
  // A turn runs: Send is Stop, and what's typed can be queued.
  isRunning: boolean;
  // Whether anything can be sent (the agent is there). Default true.
  isReady?: boolean;
  // Plain Enter is a newline and Ctrl+Enter sends.
  isComposeMode?: boolean;
  // The box grows with its text up to this many lines. Default 6.
  maxRows?: number;
  keyHints?: ComposerKeyHints;
  // The thread's `/` commands, for the slash menu. `commandSource`: whose they
  // are; when it changes, a dismissed menu may show again.
  commands?: SlashCommand[];
  commandSource?: string;
  mentions?: ComposerMentions | null;
  // What a mention in the text names, shown as its chip there.
  resolveMention?: ResolveMention;
  // Whose box it is, when one stands for several: undo doesn't cross over.
  historyKey?: string;
  toolbar?: ComposerToolbarProps;
  attachments?: ComposerAttachments;
  queue?: ComposerQueue;
  review?: ComposerReview | null;
  // The agent's to-do list, pinned on top while it has work left.
  todo?: TodoList | null;
  // Something is dragged over the dock.
  drop?: ComposerDrop | null;
  usage?: ContextUsageProps | null;
  // Above the box: `ThreadBanners`.
  banners?: ReactNode;
  // In place of the box: the permission or question prompt.
  prompt?: ReactNode;
  // Below the box: `CheckoutBar`.
  checkout?: ReactNode;
  // Pinned over the bottom of the transcript (a started thread) rather than
  // flowing in place (the centred new thread).
  isFloating?: boolean;
  // A narrow column: full width of it, with less padding.
  isCompact?: boolean;
  // The transcript's column width, which it lines up with.
  width?: keyof typeof transcriptWidthStyles;
  fieldRef?: RefObject<MessageFieldHandle | null>;
  // The whole dock, e.g. as a drop target.
  dockRef?: RefObject<HTMLDivElement | null>;
  // The dock's rendered height, on mount and whenever it changes, so the
  // transcript above can leave room for it (`useComposerInset`).
  onHeightChange?: (height: number) => void;
}

// The whole bottom dock of a thread, top to bottom: the banners, the Astryx
// `ChatComposer` — our message field in its input slot, with the `/`, `@` and `:` (emoji)
// menus above it; the to-do list, attachments, review comments and queued messages
// in its drawers; attach and the pickers in its footer, context usage beside
// Send — or, while the agent asks something, the prompt in its place; and
// the checkout bar beneath.
//
// Controlled: the text, what's attached and whether a turn runs all come
// from the app. It holds only what's open and highlighted.
//
// Keys: in the text, Enter / Ctrl+Enter send or queue, and an open menu takes
// ↑ ↓ Enter Tab Esc with focus staying in the text. The controls are one tab
// stop (`useComposerToolbar`), each drawer's rows another, and removing a
// drawer's last row puts focus in the text.
export default function ComposerView({
  value,
  onChange,
  onSend,
  onStop,
  isRunning,
  isReady = true,
  isComposeMode = false,
  maxRows = 6,
  keyHints = DEFAULT_KEYS,
  commands = [],
  commandSource,
  mentions,
  resolveMention,
  historyKey,
  toolbar,
  attachments,
  queue,
  review,
  todo = null,
  drop,
  usage,
  banners,
  prompt,
  checkout,
  isFloating = false,
  isCompact = false,
  width = "md",
  fieldRef,
  dockRef,
  onHeightChange,
}: ComposerViewProps) {
  const ownDockRef = useRef<HTMLDivElement>(null);
  const ownFieldRef = useRef<MessageFieldHandle>(null);
  const dock = dockRef ?? ownDockRef;
  const field = fieldRef ?? ownFieldRef;
  useElementHeight(dock, onHeightChange);

  const controls = useComposerToolbar();
  const slash = useSlashCommands(value, commands);
  const emoji = useEmojiPicker(value, onChange, field);
  // A dismissed menu is remembered by the query it was dismissed for — that
  // goes stale when the agent (and so its command list) changes.
  // biome-ignore lint/correctness/useExhaustiveDependencies: commandSource is a trigger-only dep — `slash.resetDismissed` is a fresh function every render and must not re-run this
  useEffect(() => {
    slash.resetDismissed();
  }, [commandSource]);

  const focusText = () => field.current?.focus();

  function acceptCommand(command: SlashCommand) {
    onChange(`/${command.name} `);
    slash.resetDismissed();
    focusText();
  }

  const openMenu: OpenMenu | null = mentions
    ? {
        count: mentions.matches.length,
        activeIndex: mentions.activeIndex,
        setActiveIndex: mentions.onActiveIndexChange,
        accept: () => {
          const option = mentions.matches[mentions.activeIndex];
          if (option) mentions.onSelect(option);
        },
        dismiss: mentions.onDismiss,
      }
    : slash.showPopover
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
      : emoji.showPopover
        ? {
            count: emoji.matches.length,
            activeIndex: emoji.activeIndex,
            setActiveIndex: emoji.setActiveIndex,
            accept: () => emoji.accept(emoji.matches[emoji.activeIndex]),
            dismiss: emoji.dismiss,
          }
        : null;

  function onKeyDown(e: KeyboardEvent) {
    if (onMenuKey(openMenu, e)) return;
    if (e.key === "Enter" && !e.shiftKey) {
      const withModifier = e.ctrlKey || e.metaKey;
      // Compose mode: a plain Enter is just a newline.
      if (isComposeMode && !withModifier) return;
      e.preventDefault();
      if (isRunning && withModifier && queue) queue.onQueue();
      else onSend();
    }
  }

  const dropToken = drop && drop !== "self" ? drop.token : null;
  const dropped = dropToken ? droppedChip(dropToken, resolveMention) : null;
  useDropAnnouncement(
    drop === "self"
      ? SELF_DROP
      : // Once it's known what it is.
        dropped && dropped.chip.state !== "unknown"
        ? `Drop to mention ${dropped.chip.label}`
        : null,
  );

  const items = attachments?.items ?? [];
  const pending = attachments?.pending ?? [];
  const isDragOver = attachments?.isDragOver ?? false;
  const hasContent = value.trim().length > 0 || items.length > 0;
  const isSendDisabled = !hasContent || pending.length > 0 || !isReady;
  const showsAttachments =
    attachments && (items.length > 0 || pending.length > 0 || isDragOver);
  const showsQueued = queue && queue.messages.length > 0;
  const showsQueueButton = queue && isRunning && hasContent;
  const todoPresence = usePresence(showsTodoList(todo, isRunning) && todo);

  const box = (
    <ChatComposer
      {...controls}
      xstyle={dropToken ? styles.dropTarget : undefined}
      data-drop-target={dropToken ? "" : undefined}
      value={value}
      onChange={onChange}
      // Send / Stop go through `ChatSendButton` below and Enter through
      // `onKeyDown`; this is only the shell's own submit path.
      onSubmit={onSend}
      onStop={onStop}
      isStopShown={isRunning}
      density={isCompact ? "compact" : "balanced"}
      drawer={
        todoPresence.value || showsQueued || review || showsAttachments ? (
          <>
            {todoPresence.value && (
              <TodoDrawer
                todo={todoPresence.value}
                xstyle={todoPresence.xstyle}
                onAnimationEnd={todoPresence.onAnimationEnd}
              />
            )}
            {showsAttachments && (
              <AttachmentsDrawer
                attachments={items}
                pending={pending}
                isDragOver={isDragOver}
                onOpenFile={attachments.onOpenFile}
                onRemove={attachments.onRemove}
                onFocusLost={focusText}
              />
            )}
            {review?.drawer}
            {showsQueued && (
              <QueuedDrawer
                messages={queue.messages}
                onCancel={queue.onCancel}
                onSendNow={queue.onSendNow}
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
            emoji.syncCaret(next);
          }}
          onKeyDown={onKeyDown}
          onPaste={attachments?.onPaste}
          fieldRef={field}
          historyKey={historyKey}
          resolveMention={resolveMention}
          dropToken={dropToken}
          dropNote={drop === "self" ? SELF_DROP : null}
          command={leadingCommand(value, commands)}
          // A leading space (" !") escapes out of it: that's text.
          isShellMode={value.startsWith("!")}
          maxRows={maxRows}
          sendKeys={keyHints.send}
          focusKeys={keyHints.focus}
        />
      }
      footerActions={
        (toolbar || attachments) && (
          <ComposerToolbar {...toolbar}>
            {attachments && (
              <Button
                {...composerControl}
                variant="ghost"
                size="sm"
                label="Attach files"
                isIconOnly
                icon={<Paperclip size={14} />}
                onClick={attachments.onAttach}
                tooltip={
                  attachments.imagesUnsupportedReason
                    ? `Attach files from anywhere (or paste or drop them here). No images: ${attachments.imagesUnsupportedReason}`
                    : "Attach images or files from anywhere (or paste or drop them here)"
                }
              />
            )}
          </ComposerToolbar>
        )
      }
      // Context usage sits here, beside Send, rather than in the header
      // (`headerContext`): alone up there it made a header row with
      // nothing on its left, so the text started a whole row lower than
      // the footer sits above the bottom edge.
      sendActions={
        usage || showsQueueButton || review ? (
          <>
            {usage && (
              <StackItem
                xstyle={
                  (showsQueueButton || review) && styles.usageBesideButton
                }
              >
                <ContextUsage {...usage} />
              </StackItem>
            )}
            {review && (
              <Button
                {...composerControl}
                variant="secondary"
                size="sm"
                label={`Send review (${review.count})`}
                icon={<MessageSquare size={14} />}
                isDisabled={isRunning || !isReady}
                onClick={review.onSend}
                tooltip={
                  isRunning
                    ? "Send once the agent's turn finishes"
                    : "Send every comment as one message, with what's in the box as an overall note"
                }
              />
            )}
            {showsQueueButton && (
              <Button
                {...composerControl}
                variant="ghost"
                size="sm"
                label="Queue"
                icon={<Clock size={14} />}
                onClick={queue.onQueue}
                tooltip={`Send after the current turn finishes (${keyHints.queue})`}
              />
            )}
          </>
        ) : undefined
      }
      sendButton={
        <ChatSendButton
          isStopShown={isRunning}
          isDisabled={!isRunning && isSendDisabled}
          onSend={onSend}
          onStop={onStop}
        />
      }
    />
  );

  return (
    <VStack
      ref={dock}
      gap={2}
      xstyle={[
        styles.dock,
        isFloating && styles.floating,
        isCompact ? styles.compact : styles.column,
        transcriptWidthStyles[isCompact ? "full" : width],
      ]}
    >
      {banners}
      <VStack gap={2}>
        {prompt || box}
        {mentions && !prompt && (
          <MentionMenu
            matches={mentions.matches}
            activeIndex={mentions.activeIndex}
            onSelect={mentions.onSelect}
            onActiveIndexChange={mentions.onActiveIndexChange}
            anchorRef={controls.ref}
          />
        )}
        {slash.showPopover && !prompt && (
          <SlashCommandMenu
            matches={slash.matches}
            activeIndex={slash.activeIndex}
            onSelect={acceptCommand}
            onActiveIndexChange={slash.setActiveIndex}
            anchorRef={controls.ref}
          />
        )}
        {emoji.showPopover && !mentions && !slash.showPopover && !prompt && (
          <EmojiMenu
            matches={emoji.matches}
            activeIndex={emoji.activeIndex}
            onSelect={emoji.accept}
            onActiveIndexChange={emoji.setActiveIndex}
            anchorRef={controls.ref}
          />
        )}
        {isFloating ? (
          <VStack
            xstyle={[
              styles.fadeTail,
              isCompact && styles.fadeTailCompact,
              !checkout && styles.fadeTailEmpty,
            ]}
          >
            {checkout}
          </VStack>
        ) : (
          checkout
        )}
      </VStack>
    </VStack>
  );
}
