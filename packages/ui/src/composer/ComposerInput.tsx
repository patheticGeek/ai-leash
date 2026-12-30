import type {
  MentionChip,
  MentionRef,
  ResolveMention,
} from "@ai-leash/core/text";
import { useChatComposerContext } from "@astryxdesign/core/Chat";
import { Icon } from "@astryxdesign/core/Icon";
import { Kbd } from "@astryxdesign/core/Kbd";
import { Stack } from "@astryxdesign/core/Stack";
import {
  colorVars,
  spacingVars,
  typeScaleVars,
  typographyVars,
} from "@astryxdesign/core/theme/tokens.stylex";
import * as stylex from "@stylexjs/stylex";
import { SquareTerminal } from "lucide-react";
import { type RefObject, useImperativeHandle, useState } from "react";
import type { MessageFieldHandle } from "./messageField/editor";
import MessageField from "./messageField/MessageField";

// The desktop's height with little or nothing in it, in lines (the least its
// "maximum height" preference offers: `COMPOSER_MIN_ROWS`).
const MIN_ROWS = 3;

const styles = stylex.create({
  // Anchors the `/` hint; the field fills it.
  field: { position: "relative", width: "100%" },
  // The composer body around it already paints the surface and the focus
  // ring, so the text has no box of its own and is flush with the body's
  // padding. Its first line sits in a band as tall as the footer row (the
  // 32px Send button, --spacing-8) and centred in it, so the visible gap
  // from the box's top edge to the text mirrors the one from the footer's
  // labels to the bottom edge, at any interface text size. The field pads
  // --spacing-1 above and below its text; the margins take that back.
  text: {
    position: "relative",
    marginBlockStart: `calc((${spacingVars["--spacing-8"]} - ${typeScaleVars["--text-body-leading"]} * ${typeScaleVars["--text-body-size"]}) / 2 - ${spacingVars["--spacing-1"]})`,
    marginBlockEnd: `calc(-1 * ${spacingVars["--spacing-1"]})`,
    fontFamily: typographyVars["--font-family-body"],
    // The 16px floor is iOS-only: iOS Safari zooms the page when a focused
    // field sits under 16px.
    fontSize: {
      default: typeScaleVars["--text-body-size"],
      "@supports (-webkit-touch-callout: none)": `max(1rem, ${typeScaleVars["--text-body-size"]})`,
    },
    lineHeight: typeScaleVars["--text-body-leading"],
    color: colorVars["--color-text-primary"],
  },
  // The ai-thread template's own input inset.
  inset: { minWidth: 0, paddingInline: spacingVars["--spacing-1"] },
  // Room for the shell mode's icon at the start.
  insetShell: {
    paddingInlineStart: `calc(${spacingVars["--spacing-1"]} + ${spacingVars["--spacing-6"]})`,
  },
  shellIcon: {
    position: "absolute",
    insetBlockStart: spacingVars["--spacing-2"],
    insetInlineStart: spacingVars["--spacing-1"],
    pointerEvents: "none",
  },
  // The `/` hint (GitHub's search field style): at the end of the first
  // line, centred in the same --spacing-8 band as the text (see `text`),
  // over the field so it never moves the layout, and dimmed so it reads as
  // a hint rather than a control. Clicks go through to the field.
  focusHint: {
    position: "absolute",
    insetBlockStart: `calc((${spacingVars["--spacing-8"]} - ${spacingVars["--spacing-5"]}) / 2)`,
    insetInlineEnd: spacingVars["--spacing-1"],
    opacity: 0.6,
    pointerEvents: "none",
  },
});

// The `/`-to-focus key isn't here: the `/` hint at the box's end shows it.
const placeholderText = (sendKeys: string) =>
  `Ask the agent, @ for files/threads/browser/terminal, / for commands, : for emoji, ! for shell\n${sendKeys} to send`;

// The message field in `ComposerView`'s input slot (the Astryx composer's
// custom-input contract — `useChatComposerContext`) rather than the stock
// token input, because the keys are ours: Enter / Ctrl+Enter per compose
// mode, Ctrl+Enter to queue mid-turn, the slash and `@` menus' arrows, and
// "!" for shell mode (which shows a terminal icon at the start). Its text is
// plain; the mentions `resolveMention` knows show as chips (`MessageField`).
// While it's empty and unfocused it shows the key that focuses it
// (`focusKeys`) at its end. `command`: the slash command the text starts
// with, when it's one of the thread's (`leadingCommand`), highlighted in
// place.
export default function ComposerInput({
  value,
  historyKey,
  onChange,
  onKeyDown,
  onPaste,
  fieldRef,
  resolveMention,
  onOpenMention,
  dropToken,
  dropNote,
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
  // Whose box it is, when one stands for several: undo doesn't cross over.
  historyKey?: string;
  onChange: (value: string) => void;
  onKeyDown: (e: KeyboardEvent) => void;
  // Pasted images and files become attachments.
  onPaste?: (e: ClipboardEvent) => void;
  fieldRef: RefObject<MessageFieldHandle | null>;
  // What a mention in the text names, for its chip. Without it they're text.
  resolveMention?: ResolveMention;
  // Ctrl+click (⌘+click on macOS) on a chip that's there.
  onOpenMention?: (ref: MentionRef, chip: MentionChip) => void;
  // What's dragged over the box: the token a drop would write, or why it would
  // write nothing (`MessageField`).
  dropToken?: string | null;
  dropNote?: string | null;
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
  // Lets a click on the composer's empty space focus this field.
  const composer = useChatComposerContext();
  useImperativeHandle(
    composer?.inputControlRef,
    () => ({ focus: () => fieldRef.current?.focus() }),
    [fieldRef],
  );

  const [isFocused, setIsFocused] = useState(false);
  const hint = !isFocused && value === "" ? focusKeys : undefined;

  return (
    <Stack xstyle={styles.field}>
      <Stack xstyle={styles.text}>
        {isShellMode && (
          <Icon
            icon={SquareTerminal}
            size="sm"
            color="secondary"
            xstyle={styles.shellIcon}
          />
        )}
        <MessageField
          fieldRef={fieldRef}
          value={value}
          historyKey={historyKey}
          onChange={onChange}
          onKeyDown={onKeyDown}
          onPaste={onPaste}
          onFocus={() => {
            setIsFocused(true);
            onFocus?.();
          }}
          onBlur={() => setIsFocused(false)}
          resolveMention={resolveMention}
          onOpenMention={onOpenMention}
          dropToken={dropToken}
          dropNote={dropNote}
          command={command}
          placeholder={placeholder}
          minRows={minRows}
          maxRows={maxRows}
          xstyle={[styles.inset, isShellMode && styles.insetShell]}
        />
      </Stack>
      {hint && <Kbd keys={hint} aria-hidden xstyle={styles.focusHint} />}
    </Stack>
  );
}
