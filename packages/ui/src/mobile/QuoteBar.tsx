import { Button } from "@astryxdesign/core/Button";
import { ButtonGroup } from "@astryxdesign/core/ButtonGroup";
import { Icon } from "@astryxdesign/core/Icon";
import { HStack } from "@astryxdesign/core/Stack";
import { colorVars, spacingVars } from "@astryxdesign/core/theme/tokens.stylex";
import * as stylex from "@stylexjs/stylex";
import { MessagesSquare, TextQuote } from "lucide-react";
import { type RefObject, useEffect, useState } from "react";

const styles = stylex.create({
  // Over the transcript, so that nothing moves under the finger while it drags
  // the selection's ends.
  place: {
    position: "absolute",
    insetInline: 0,
    insetBlockEnd: spacingVars["--spacing-3"],
    zIndex: 2,
    pointerEvents: "none",
  },
  backing: {
    pointerEvents: "auto",
    userSelect: "none",
    backgroundColor: colorVars["--color-background-popover"],
  },
});

/** The text selected in `root`, "" for none. */
function selectedIn(root: HTMLElement): string {
  const selection = root.ownerDocument.getSelection();
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) {
    return "";
  }
  const { commonAncestorContainer } = selection.getRangeAt(0);
  if (!root.contains(commonAncestorContainer)) return "";
  return selection.toString().trimEnd();
}

// The desktop's buttons over selected text (`QuoteSelection`), for a finger: they
// stay at the foot of the transcript, as Android has its own menu (Copy, Share)
// right at the selection. They're there from the first word on, since the end of
// a drag at the selection's ends isn't told to the page.
export function QuoteBar({
  root,
  onQuote,
  onSideThread,
}: {
  // The transcript, which the bar is placed in: it's positioned.
  root: RefObject<HTMLElement | null>;
  onQuote: (text: string) => void;
  // Quotes into a side thread; without it there's no button for it.
  onSideThread?: (text: string) => void;
}) {
  const [text, setText] = useState("");
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const doc = el.ownerDocument;
    const update = () => setText(selectedIn(el));
    doc.addEventListener("selectionchange", update);
    return () => doc.removeEventListener("selectionchange", update);
  }, [root]);

  if (text.trim() === "") return null;
  const button = (
    label: string,
    icon: typeof TextQuote,
    to: (text: string) => void,
  ) => (
    <Button
      variant="secondary"
      size="lg"
      label={label}
      icon={<Icon icon={icon} size="md" />}
      // Keep the selection until it's taken.
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => {
        root.current?.ownerDocument.getSelection()?.removeAllRanges();
        setText("");
        to(text);
      }}
    />
  );
  return (
    <HStack hAlign="center" xstyle={styles.place}>
      <ButtonGroup
        label="Selected text"
        size="lg"
        elevation="low"
        xstyle={styles.backing}
      >
        {button("Quote", TextQuote, onQuote)}
        {onSideThread && button("Side thread", MessagesSquare, onSideThread)}
      </ButtonGroup>
    </HStack>
  );
}
