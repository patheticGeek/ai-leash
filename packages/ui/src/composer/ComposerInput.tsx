import { useChatComposerContext } from "@astryxdesign/core/Chat";
import { Kbd } from "@astryxdesign/core/Kbd";
import { Stack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { TextArea } from "@astryxdesign/core/TextArea";
import {
  colorVars,
  radiusVars,
  spacingVars,
  typeScaleVars,
} from "@astryxdesign/core/theme/tokens.stylex";
import * as stylex from "@stylexjs/stylex";
import { SquareTerminal } from "lucide-react";
import {
  type ClipboardEvent,
  type KeyboardEvent,
  type RefObject,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

// The desktop's height with little or nothing in it, in lines (the least its
// "maximum height" preference offers: `COMPOSER_MIN_ROWS`).
const MIN_ROWS = 3;

const styles = stylex.create({
  // Anchors the `/` hint; the field fills it as it filled the slot. Its own
  // stacking context, so the command highlight can sit under the textarea
  // (`zIndex: -1`) without dropping behind the composer's surface.
  field: { position: "relative", width: "100%", isolation: "isolate" },
  // The command highlight (`CommandHighlight`): the command's text,
  // transparent, on the neutral Badge fill of the transcript's command
  // token, under the textarea's own glyphs. Padded a step past the text
  // each side, the margin taking the padding back so the text lines up.
  command: {
    position: "absolute",
    insetBlockStart: 0,
    insetInlineStart: 0,
    zIndex: -1,
    color: "transparent",
    backgroundColor: colorVars["--color-neutral"],
    borderRadius: radiusVars["--radius-full"],
    paddingInline: spacingVars["--spacing-1"],
    marginInlineStart: `calc(-1 * ${spacingVars["--spacing-1"]})`,
    whiteSpace: "pre",
    pointerEvents: "none",
  },
  // The `/` hint (GitHub's search field style): at the end of the first
  // line, centred in the same --spacing-8 band as the text (see
  // `bareControl`), over the field so it never moves the layout, and
  // dimmed so it reads as a hint rather than a control. Clicks go through
  // to the field.
  focusHint: {
    position: "absolute",
    insetBlockStart: `calc((${spacingVars["--spacing-8"]} - ${spacingVars["--spacing-5"]}) / 2)`,
    insetInlineEnd: spacingVars["--spacing-1"],
    opacity: 0.6,
    pointerEvents: "none",
  },
  // The composer body around it already paints the surface and the focus
  // ring, so the field's own control box is invisible and flush with the
  // body's padding.
  bareControl: {
    backgroundColor: "transparent",
    borderWidth: 0,
    borderRadius: 0,
    padding: 0,
    boxShadow: { default: "none", ":hover": "none", ":focus-within": "none" },
    outline: "none",
    // The text's first line sits in a band as tall as the footer row (the
    // 32px Send button, --spacing-8) and centred in it, so the visible gap
    // from the box's top edge to the text mirrors the one from the footer's
    // labels to the bottom edge, at any interface text size. TextArea's
    // textarea pads --spacing-1 on all sides: inline that's the ai-thread
    // template's own input inset (through this variable); block-wise it's
    // taken back by the margins.
    "--_textarea-inline-padding": spacingVars["--spacing-1"],
    marginBlockStart: `calc((${spacingVars["--spacing-8"]} - ${typeScaleVars["--text-body-leading"]} * ${typeScaleVars["--text-body-size"]}) / 2 - ${spacingVars["--spacing-1"]})`,
    marginBlockEnd: `calc(-1 * ${spacingVars["--spacing-1"]})`,
  },
});

// The `/`-to-focus key isn't here: the `/` hint at the box's end shows it.
const placeholderText = (sendKeys: string) =>
  `Ask the agent, @ for files/threads, / for commands, : for emoji, ! for shell\n${sendKeys} to send`;

// Grows the textarea with its content between `minRows` and `maxRows`
// lines, then scrolls. Re-measured whenever the text changes — typed or
// written programmatically — or the row limits do. The height is set on the
// element itself (it's a measurement, not a style), and with it the native
// resize grip goes, since the height follows the text.
function useAutoGrow(
  ref: RefObject<HTMLTextAreaElement | null>,
  value: string,
  minRows: number,
  maxRows: number,
) {
  // biome-ignore lint/correctness/useExhaustiveDependencies: value is a trigger-only dep — its contents aren't read, a change just means the text changed
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const cs = getComputedStyle(el);
    const lineHeight = parseFloat(cs.lineHeight) || 20;
    const paddingY = parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom);
    const minHeight = lineHeight * minRows + paddingY;
    const maxHeight = lineHeight * maxRows + paddingY;
    el.style.resize = "none";
    el.style.height = "auto";
    const next = Math.min(Math.max(el.scrollHeight, minHeight), maxHeight);
    el.style.height = `${next}px`;
    el.style.overflowY = el.scrollHeight > maxHeight ? "auto" : "hidden";
  }, [ref, value, minRows, maxRows]);
}

// A highlight under the slash command the box starts with, like the token
// a sent message shows it as. A textarea can't style part of its text, so
// this is a copy of the command's text, transparent, on a fill, laid under
// the textarea's first line: it takes the textarea's font, and its
// position follows the textarea's text origin and scroll. Both are
// measurements written to the element, like `useAutoGrow`'s height.
function CommandHighlight({
  command,
  textareaRef,
}: {
  command: string;
  textareaRef: RefObject<HTMLTextAreaElement | null>;
}) {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    const textarea = textareaRef.current;
    const el = ref.current;
    const host = el?.parentElement;
    if (!textarea || !el || !host) return;
    const place = () => {
      const cs = getComputedStyle(textarea);
      el.style.font = cs.font;
      el.style.letterSpacing = cs.letterSpacing;
      const box = textarea.getBoundingClientRect();
      const origin = host.getBoundingClientRect();
      const x =
        box.left -
        origin.left +
        textarea.clientLeft +
        parseFloat(cs.paddingLeft);
      const y =
        box.top -
        origin.top +
        textarea.clientTop +
        parseFloat(cs.paddingTop) -
        textarea.scrollTop;
      el.style.transform = `translate(${x}px, ${y}px)`;
      // Scrolled past the first line: nothing to mark.
      el.style.visibility = textarea.scrollTop > 0 ? "hidden" : "visible";
    };
    place();
    const resize = new ResizeObserver(place);
    resize.observe(textarea);
    resize.observe(host);
    textarea.addEventListener("scroll", place, { passive: true });
    return () => {
      resize.disconnect();
      textarea.removeEventListener("scroll", place);
    };
  }, [textareaRef]);
  return (
    <Text ref={ref} aria-hidden xstyle={styles.command}>
      {command}
    </Text>
  );
}

// The message field in `ComposerView`'s input slot: a plain textarea (the
// Astryx composer's custom-input contract — `useChatComposerContext`) rather
// than the stock token input, because the keys are ours: Enter / Ctrl+Enter
// per compose mode, Ctrl+Enter to queue mid-turn, the slash and `@` menus'
// arrows, and "!" for shell mode (which shows a terminal icon at the start). While
// it's empty and unfocused it shows the key that focuses it (`focusKeys`) at
// its end. `command`: the slash command the text
// starts with, when it's one of the thread's (`leadingCommand`), highlighted
// in place (`CommandHighlight`).
export default function ComposerInput({
  value,
  onChange,
  onKeyDown,
  onPaste,
  textareaRef,
  isShellMode,
  command,
  minRows = MIN_ROWS,
  maxRows,
  sendKeys,
  placeholder = placeholderText(sendKeys ?? ""),
  focusKeys,
  onFocus,
}: {
  value: string;
  onChange: (value: string) => void;
  onKeyDown: (e: KeyboardEvent<HTMLTextAreaElement>) => void;
  // Pasted images and files become attachments.
  onPaste?: (e: ClipboardEvent<HTMLTextAreaElement>) => void;
  textareaRef: RefObject<HTMLTextAreaElement | null>;
  isShellMode: boolean;
  command: string | null;
  // It grows with the text up to this many lines, then scrolls.
  maxRows: number;
  minRows?: number;
  // The keys to send, as symbols ("⌃↵" in compose mode, "↵" otherwise), for the
  // default `placeholder`.
  sendKeys?: string;
  placeholder?: string;
  // The app's shortcut to this field, as `Kbd`'s `keys`; no hint without it.
  focusKeys?: string;
  onFocus?: () => void;
}) {
  useAutoGrow(textareaRef, value, minRows, maxRows);

  // Lets a click on the composer's empty space focus this field.
  const composer = useChatComposerContext();
  useImperativeHandle(
    composer?.inputControlRef,
    () => ({ focus: () => textareaRef.current?.focus() }),
    [textareaRef],
  );

  const [isFocused, setIsFocused] = useState(false);
  const hint = !isFocused && value === "" ? focusKeys : undefined;

  return (
    <Stack xstyle={styles.field}>
      {command && (
        <CommandHighlight command={command} textareaRef={textareaRef} />
      )}
      <TextArea
        ref={textareaRef}
        label="Message"
        isLabelHidden
        width="100%"
        value={value}
        onChange={(next) => onChange(next)}
        onKeyDown={(e) => onKeyDown(e as KeyboardEvent<HTMLTextAreaElement>)}
        onPaste={onPaste}
        placeholder={placeholder}
        rows={minRows}
        startIcon={isShellMode ? SquareTerminal : undefined}
        controlXstyle={styles.bareControl}
        onFocus={() => {
          setIsFocused(true);
          onFocus?.();
        }}
        onBlur={() => setIsFocused(false)}
      />
      {hint && <Kbd keys={hint} aria-hidden xstyle={styles.focusHint} />}
    </Stack>
  );
}
