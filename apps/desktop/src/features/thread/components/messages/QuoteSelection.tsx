import { Button } from "@astryxdesign/core/Button";
import { ButtonGroup } from "@astryxdesign/core/ButtonGroup";
import { useAnimator } from "@astryxdesign/core/hooks";
import { Icon } from "@astryxdesign/core/Icon";
import { useLayer } from "@astryxdesign/core/Layer";
import { colorVars, spacingVars } from "@astryxdesign/core/theme/tokens.stylex";
import * as stylex from "@stylexjs/stylex";
import { MessagesSquare, TextQuote } from "lucide-react";
import { type RefObject, useEffect, useRef, useState } from "react";
import { useShortcuts } from "@/hooks/useShortcuts";
import { SHORTCUTS } from "@/lib/shortcuts";
import { COMPOSER_INSET_VAR } from "../../composerInset";
import { ButtonKbd } from "../popovers/PromptCard";

const styles = stylex.create({
  // The layer's top-left sits on the selection's edge (`Spot`); these move
  // the button to centre on it, a small gap above or below.
  above: {
    transform: `translate(-50%, calc(-100% - ${spacingVars["--spacing-2"]}))`,
  },
  below: { transform: `translate(-50%, ${spacingVars["--spacing-2"]})` },
  // It floats over the transcript's text, so the frosted buttons sit on an
  // opaque popover-coloured backing: text behind them mustn't show through.
  // The group's `elevation="low"` gives it the shadow and its outer corners.
  backing: {
    backgroundColor: colorVars["--color-background-popover"],
  },
});

// Room the buttons need beside the selection (their height plus the gap) and
// half their width, to keep them clear of the transcript's edges. Measured
// off the buttons once they have been on screen; these cover the first show.
const FALLBACK_ROOM = 40;
const FALLBACK_HALF_WIDTH = 104;

interface Spot {
  // The selection's plain text, taken when it was made, so the click
  // doesn't depend on the selection surviving it.
  text: string;
  x: number;
  y: number;
  isBelow: boolean;
}

const clamp = (n: number, min: number, max: number) =>
  Math.min(Math.max(n, min), Math.max(min, max));

// Where the button goes for the current selection, or null when there's
// nothing to quote: no selection, one outside `root` (the composer, the side
// panel, the editor), only whitespace, or scrolled out of the transcript's
// visible part (above it, or under the floating composer).
function measure(root: HTMLElement, button: HTMLElement | null): Spot | null {
  const sel = root.ownerDocument.getSelection();
  if (!sel || sel.isCollapsed || sel.rangeCount === 0) return null;
  const range = sel.getRangeAt(0);
  if (!root.contains(range.commonAncestorContainer)) return null;
  const text = sel.toString().trimEnd();
  if (text.trim() === "") return null;
  const lines = Array.from(range.getClientRects()).filter((r) => r.width > 0);
  if (lines.length === 0) return null;
  const first = lines[0];
  const last = lines[lines.length - 1];
  const box = range.getBoundingClientRect();
  const view = root.getBoundingClientRect();
  const inset =
    parseFloat(getComputedStyle(root).getPropertyValue(COMPOSER_INSET_VAR)) ||
    0;
  const top = view.top;
  const bottom = view.bottom - inset;
  if (box.bottom <= top || box.top >= bottom) return null;
  const room = button ? button.offsetHeight + 8 : FALLBACK_ROOM;
  const half = button ? button.offsetWidth / 2 + 8 : FALLBACK_HALF_WIDTH;
  const x = clamp(
    (box.left + box.right) / 2,
    view.left + half,
    view.right - half,
  );
  // Above the first line by default; below the last when that's off the
  // top; pinned to the top edge when the selection fills the view.
  if (first.top - room >= top) return { text, x, y: first.top, isBelow: false };
  if (last.bottom + room <= bottom) {
    return { text, x, y: last.bottom, isBelow: true };
  }
  return { text, x, y: top, isBelow: true };
}

// The Quote button over a text selection in a thread's transcript (`root`):
// it turns the selection's plain text into a Markdown quote in the message
// box (`onQuote`, see `lib/quote.ts`). Given `onSideThread` (every thread but a
// side thread), a Side thread button beside it opens a new side thread with the
// quote in its message box instead (`S`, `quoteInSideThread`). It shows once the mouse is let go,
// follows the selection as the transcript scrolls, and goes when the
// selection is cleared, scrolls out of view (or its rows are virtualized
// away, which clears it) or on Esc. `R` quotes too (`quoteSelection`).
// The buttons are one Astryx `ButtonGroup`: related actions on the same
// object (the selected text) are what it's for, so they read as one
// connected control and take one Tab stop, arrow keys moving between them.
export default function QuoteSelection({
  root,
  onQuote,
  onSideThread,
}: {
  root: RefObject<HTMLElement | null>;
  onQuote: (text: string) => void;
  onSideThread?: (text: string) => void;
}) {
  const { show, hide, render } = useLayer({ mode: "fixed" });
  const boxRef = useRef<HTMLDivElement>(null);
  const animator = useAnimator(boxRef);
  // The last spot stays while the button animates out.
  const [spot, setSpot] = useState<Spot | null>(null);
  const [isVisible, setIsVisible] = useState(false);

  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const doc = el.ownerDocument;
    let isSelecting = false;
    let frame = 0;
    const update = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const next = isSelecting ? null : measure(el, boxRef.current);
        if (next) setSpot(next);
        setIsVisible(next !== null);
      });
    };
    // Not while the mouse is still dragging out the selection.
    const onPointerDown = (e: PointerEvent) => {
      if (e.button !== 0) return;
      // The layer is written inside the transcript, so a press on the
      // button itself bubbles here too.
      if (boxRef.current?.contains(e.target as Node)) return;
      isSelecting = true;
      update();
    };
    const onPointerUp = () => {
      if (!isSelecting) return;
      isSelecting = false;
      update();
    };
    doc.addEventListener("selectionchange", update);
    el.addEventListener("pointerdown", onPointerDown);
    doc.addEventListener("pointerup", onPointerUp);
    el.addEventListener("scroll", update, { capture: true, passive: true });
    window.addEventListener("resize", update);
    return () => {
      cancelAnimationFrame(frame);
      doc.removeEventListener("selectionchange", update);
      el.removeEventListener("pointerdown", onPointerDown);
      doc.removeEventListener("pointerup", onPointerUp);
      el.removeEventListener("scroll", update, { capture: true });
      window.removeEventListener("resize", update);
    };
  }, [root]);

  // In on the state-change motion Astryx's own layers use, and out the same
  // way before the layer closes (a fade in place under Reduce Motion).
  useEffect(() => {
    if (isVisible) {
      show();
      animator.set({ opacity: 0, scale: 0.9 });
      void animator.animate({ opacity: 1, scale: 1 });
      return;
    }
    let isCancelled = false;
    void animator.animate({ opacity: 0, scale: 0.9 }).then(() => {
      if (!isCancelled) hide();
    });
    return () => {
      isCancelled = true;
    };
  }, [isVisible, show, hide, animator]);

  const take = (to: (text: string) => void) => {
    if (!spot) return;
    root.current?.ownerDocument.getSelection()?.removeAllRanges();
    setIsVisible(false);
    to(spot.text);
  };
  const quote = () => take(onQuote);
  const sideThread = onSideThread ? () => take(onSideThread) : undefined;

  useShortcuts(
    isVisible
      ? {
          quoteSelection: quote,
          ...(sideThread ? { quoteInSideThread: sideThread } : {}),
          dismissQuote: () =>
            root.current?.ownerDocument.getSelection()?.removeAllRanges(),
        }
      : {},
  );

  if (!spot) return null;
  return render(
    <ButtonGroup
      ref={boxRef}
      label="Selected text"
      size="sm"
      elevation="low"
      xstyle={styles.backing}
    >
      <Button
        variant="secondary"
        size="sm"
        label="Quote"
        icon={<Icon icon={TextQuote} size="sm" />}
        endContent={<ButtonKbd keys={SHORTCUTS.quoteSelection.keys} />}
        // Keep the selection and the focus where they are.
        onMouseDown={(e) => e.preventDefault()}
        onClick={quote}
      />
      {sideThread && (
        <Button
          variant="secondary"
          size="sm"
          label="Side thread"
          icon={<Icon icon={MessagesSquare} size="sm" />}
          endContent={<ButtonKbd keys={SHORTCUTS.quoteInSideThread.keys} />}
          onMouseDown={(e) => e.preventDefault()}
          onClick={sideThread}
        />
      )}
    </ButtonGroup>,
    {
      x: spot.x,
      y: spot.y,
      xstyle: spot.isBelow ? styles.below : styles.above,
    },
  );
}
