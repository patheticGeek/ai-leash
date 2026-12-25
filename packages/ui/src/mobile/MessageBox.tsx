import type { MentionThread } from "@ai-leash/core/host";
import type { ComposeOptions } from "@ai-leash/core/remote";
import {
  insertQuote,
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
import { DEFAULT_COMPOSER_MAX_ROWS } from "@ai-leash/core/workspace";
import { Button } from "@astryxdesign/core/Button";
import { Icon } from "@astryxdesign/core/Icon";
import { IconButton } from "@astryxdesign/core/IconButton";
import { HStack, StackItem, VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import {
  borderVars,
  colorVars,
  spacingVars,
} from "@astryxdesign/core/theme/tokens.stylex";
import * as stylex from "@stylexjs/stylex";
import {
  ArrowUp,
  Clock,
  Plus,
  ShieldCheck,
  ShieldOff,
  Square,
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
import ComposerInput from "../composer/ComposerInput";
import { composerControl } from "../composer/composerControl";
import MentionMenu, { type MentionOption } from "../composer/MentionMenu";
import { type OpenMenu, onMenuKey } from "../composer/menuKeys";
import SlashCommandMenu from "../composer/SlashCommandMenu";
import { useComposerToolbar } from "../composer/useComposerToolbar";
import { useSlashCommands } from "../composer/useSlashCommands";
import { TouchPromptsContext } from "../thread/promptContext";
import { AttachedFiles } from "./AttachedFiles";
import { MessageStrip, type StripPart } from "./MessageStrip";
import {
  asksNothing,
  commandsOf,
  modelSummary,
  optionNames,
  PLACEHOLDER,
} from "./messageOptions";
import { phoneSizes, phoneText } from "./phone.stylex";

/** Of the height that shows. */
const MAX_SHARE = 0.4;
/** The text's, in px. */
const LINE = 24;

const styles = stylex.create({
  box: {
    borderWidth: borderVars["--border-width"],
    borderStyle: "solid",
    borderColor: {
      default: colorVars["--color-border-emphasized"],
      ":focus-within": colorVars["--color-icon-secondary"],
    },
    borderRadius: phoneSizes.sheetCorner,
    backgroundColor: colorVars["--color-background-card"],
    overflow: "hidden",
  },
  text: {
    paddingInline: spacingVars["--spacing-3"],
    paddingBlockStart: spacingVars["--spacing-2"],
  },
  buttons: {
    minHeight: phoneSizes.row,
    paddingInline: spacingVars["--spacing-1"],
    containerType: "inline-size",
  },
  // Less high than what a finger hits: the rest is a border nobody sees, which
  // the fill stops at. A border over and under it only would leave the fill's
  // round ends as ovals, so the corner is as much narrower as they are high.
  // Never so short that it's all ends ("Auto").
  chip: {
    minWidth: "4rem",
    borderRadius: `calc(${phoneSizes.touch} / 2 - ${phoneSizes.chip}) / calc(${phoneSizes.touch} / 2)`,
    paddingInline: spacingVars["--spacing-3"],
    borderStyle: "solid",
    borderColor: "transparent",
    borderInlineWidth: 0,
    borderBlockWidth: phoneSizes.chip,
    backgroundClip: "padding-box",
    paddingBlock: 0,
  },
  chipText: {
    fontSize: phoneText.controlSize,
    lineHeight: phoneText.controlLeading,
  },
  round: {
    flexShrink: 0,
    borderStyle: "solid",
    borderColor: "transparent",
    borderWidth: phoneSizes.round,
    backgroundClip: "padding-box",
  },
  queue: {
    flexShrink: 0,
    borderStyle: "solid",
    borderColor: "transparent",
    borderInlineWidth: 0,
    borderBlockWidth: phoneSizes.round,
    borderRadius: `calc(${phoneSizes.touch} / 2 - ${phoneSizes.round}) / calc(${phoneSizes.touch} / 2)`,
    backgroundClip: "padding-box",
  },
  chips: { minWidth: 0, display: "flex", alignItems: "center" },
  // The model gives way first, down to a few letters, and only then how much is
  // asked.
  modelSlot: { minWidth: "4rem", flexShrink: 1000, display: "flex" },
  permissionSlot: {
    minWidth: phoneSizes.touch,
    flexShrink: 1,
    display: "flex",
  },
  permission: {
    minWidth: phoneSizes.touch,
    paddingInline: spacingVars["--spacing-2"],
  },
  permissionIcon: { flexShrink: 0 },
  permissionText: { maxWidth: "7rem" },
  // Beside Queue only the icon has room, on any phone held upright.
  permissionTextBesideQueue: {
    display: { default: null, "@container (max-width: 28rem)": "none" },
  },
  warning: { color: colorVars["--color-text-warning"] },
});

/** A file on its way to the computer. */
export interface MessageUpload {
  key: string;
  name: string;
  // From 0 to 1.
  progress: number;
}

export interface MessageBoxProps {
  // The message's text. The box keeps no draft of its own.
  value: string;
  onChange: (value: string) => void;
  // Lines it grows to, where they fit.
  maxRows?: number;
  // The user is about to write one.
  onWrite?: () => void;
  // Instead of the usual one.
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
  // How much the agent asks, or its own mode.
  onOpenPermission: () => void;
  onAttach: () => void;
  attachments: Attachment[];
  // Nothing sends until they're there.
  uploads: readonly MessageUpload[];
  onCancelUpload: (key: string) => void;
  onRemoveAttachment: (id: string) => void;
  // What waits by it, each with a sheet of its own.
  strip?: readonly StripPart[];
  onOpenStrip?: (id: string) => void;
  // The `@` name being typed, null when that's over, and what it may mean.
  onMentionQuery: (query: string | null) => void;
  mentions: {
    files: readonly MentionCandidate[];
    threads: readonly MentionThread[];
  };
  ref?: Ref<MessageBoxHandle>;
}

export interface MessageBoxHandle {
  // As typing an `@` at the caret does.
  startMention: () => void;
  // The caret goes to the end of what's there.
  focusEnd: () => void;
  // Puts a text in at the caret, as a quote, with the caret after it.
  quote: (text: string) => void;
}

// The phone's message box: the text, one line high at rest, over one row of
// buttons, which never wraps: attach, who answers and how much that asks
// (`OptionsSheet`), and Send.
// While a turn runs Stop is in Send's place, and Queue comes beside it with
// something to queue. What waits (queued messages, review comments, an error) is
// one row at the top, whose sheet has the rest. The `/` and `@` lists are the
// desktop composer's. Enter is a new line, as anywhere on a phone; with a list
// open it picks. Where the thread works is on the line under it
// (`UnderMessageBox`).
export function MessageBox({
  value,
  onChange,
  maxRows = DEFAULT_COMPOSER_MAX_ROWS,
  onWrite,
  placeholder = PLACEHOLDER,
  hasAutoFocus = false,
  isSending = false,
  onSend,
  onStop,
  isRunning,
  options,
  onOpenOptions,
  onOpenPermission,
  onAttach,
  attachments,
  uploads,
  onCancelUpload,
  onRemoveAttachment,
  strip = [],
  onOpenStrip = () => {},
  onMentionQuery,
  mentions,
  ref,
}: MessageBoxProps) {
  const textarea = useRef<HTMLTextAreaElement>(null);
  const controls = useComposerToolbar();
  const rows = useRowsThatFit(maxRows);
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
  const quote = (text: string) => {
    const el = textarea.current;
    const start = el?.selectionStart ?? value.length;
    const end = el?.selectionEnd ?? value.length;
    const next = insertQuote(value, start, end, text);
    onChange(next.value);
    // Once it's there.
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(next.caret, next.caret);
    });
  };
  useImperativeHandle(ref, () => ({
    startMention: mention.start,
    focusEnd,
    quote,
  }));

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

  return (
    <TouchPromptsContext value={true}>
      <VStack {...controls} xstyle={styles.box}>
        <MessageStrip parts={strip} onOpen={onOpenStrip} />
        {attachments.length + uploads.length > 0 && (
          <AttachedFiles
            attachments={attachments}
            uploads={uploads}
            onRemove={onRemoveAttachment}
            onCancel={onCancelUpload}
          />
        )}
        <VStack xstyle={styles.text}>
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
            minRows={2}
            maxRows={rows}
            placeholder={placeholder}
          />
        </VStack>
        <HStack align="center" xstyle={styles.buttons}>
          <IconButton
            {...composerControl}
            variant="ghost"
            size="lg"
            label="Attach"
            aria-haspopup="dialog"
            icon={<Icon icon={Plus} size="lg" color="secondary" />}
            onClick={onAttach}
          />
          <StackItem size="fill" xstyle={styles.chips}>
            <StackItem xstyle={styles.modelSlot}>
              <Button
                {...composerControl}
                variant="secondary"
                size="lg"
                label={
                  options
                    ? `${modelSummary(options)}. Message options`
                    : "Message options"
                }
                aria-haspopup="dialog"
                isDisabled={!options}
                onClick={onOpenOptions}
                xstyle={styles.chip}
              >
                <Text
                  maxLines={1}
                  hasTruncateTooltip={false}
                  xstyle={styles.chipText}
                >
                  {options ? modelSummary(options, !showsQueue) : "Model"}
                </Text>
              </Button>
            </StackItem>
            {options && (
              <Permission
                options={options}
                isBesideQueue={showsQueue}
                isDisabled={isSending}
                onOpen={onOpenPermission}
              />
            )}
          </StackItem>
          {showsQueue && (
            <Button
              {...composerControl}
              variant="primary"
              size="lg"
              label="Queue"
              icon={<Icon icon={Clock} size="md" />}
              isDisabled={!canSend}
              onClick={onSend}
              xstyle={styles.queue}
            />
          )}
          {isRunning ? (
            <IconButton
              variant="secondary"
              size="lg"
              label="Stop"
              icon={<Icon icon={Square} size="sm" />}
              onClick={onStop}
              xstyle={styles.round}
            />
          ) : (
            <IconButton
              variant="primary"
              size="lg"
              label="Send"
              icon={<Icon icon={ArrowUp} size="md" />}
              isDisabled={!canSend}
              onClick={onSend}
              xstyle={styles.round}
            />
          )}
        </HStack>
      </VStack>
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
    </TouchPromptsContext>
  );
}

// How much the agent asks, or the mode it's in if it has its own: always there
// to see, in amber once it asks nothing.
function Permission({
  options,
  isBesideQueue,
  isDisabled,
  onOpen,
}: {
  options: ComposeOptions;
  isBesideQueue: boolean;
  isDisabled: boolean;
  onOpen: () => void;
}) {
  const { mode } = optionNames(options);
  if (!mode) return null;
  const warns = asksNothing(options);
  return (
    <StackItem xstyle={styles.permissionSlot}>
      <Button
        {...composerControl}
        variant="ghost"
        size="lg"
        label={`Permission: ${mode}`}
        aria-haspopup="dialog"
        isDisabled={isDisabled}
        onClick={onOpen}
        xstyle={[styles.chip, styles.permission]}
      >
        <HStack gap={1} align="center">
          <Icon
            icon={warns ? ShieldOff : ShieldCheck}
            size="sm"
            color={warns ? "warning" : "secondary"}
            xstyle={styles.permissionIcon}
          />
          <Text
            color="secondary"
            maxLines={1}
            hasTruncateTooltip={false}
            xstyle={[
              styles.chipText,
              styles.permissionText,
              isBesideQueue && styles.permissionTextBesideQueue,
              warns && styles.warning,
            ]}
          >
            {mode}
          </Text>
        </HStack>
      </Button>
    </StackItem>
  );
}

// How many lines the text grows to: `limit`, or as many as fit in 40% of what the
// keyboard leaves of the screen, if that's less. Never under two, or the end of
// what's written is all there is to see.
function useRowsThatFit(limit: number): number {
  const [lines, setLines] = useState(limit);
  useEffect(() => {
    const viewport = window.visualViewport;
    const measure = () => {
      const height = viewport?.height ?? window.innerHeight;
      setLines(Math.floor((height * MAX_SHARE) / LINE));
    };
    measure();
    const target = viewport ?? window;
    target.addEventListener("resize", measure);
    return () => target.removeEventListener("resize", measure);
  }, []);
  return Math.min(limit, Math.max(2, lines));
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
