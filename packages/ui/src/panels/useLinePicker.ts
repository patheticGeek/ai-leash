import {
  type MouseEvent,
  type PointerEvent,
  type RefObject,
  useEffect,
  useRef,
  useState,
} from "react";

/** How long a finger rests on a number to take several, in ms, and how far it
 * may go meanwhile, in px: sooner or further, it scrolls. */
const HOLD_MS = 250;
const HOLD_SLOP = 8;

const rowOf = (target: Element | null) => {
  const row = target?.closest<HTMLElement>("[data-diff-row]");
  return row ? Number(row.dataset.diffRow) : null;
};

/** Picks lines by their numbers, for whatever holds the `DiffNumbers`: one is
 * tapped; held, it's dragged over the others. */
export function useLinePicker(
  area: RefObject<HTMLElement | null>,
  onPick: (from: number, to: number) => void,
) {
  const [drag, setDrag] = useState<{ from: number; to: number } | null>(null);
  const press = useRef<{
    from: number;
    // The one it was last over.
    to: number;
    x: number;
    y: number;
    timer: ReturnType<typeof setTimeout>;
    isHeld: boolean;
  } | null>(null);
  // Letting go of a held one can be a click as well.
  const wasHeld = useRef(false);

  function letGo() {
    clearTimeout(press.current?.timer);
    press.current = null;
    setDrag(null);
  }

  useEffect(() => {
    const el = area.current;
    // Not React's own, which can't keep the page from scrolling.
    const keepStill = (e: TouchEvent) => {
      if (press.current?.isHeld) e.preventDefault();
    };
    el?.addEventListener("touchmove", keepStill, { passive: false });
    return () => {
      el?.removeEventListener("touchmove", keepStill);
      clearTimeout(press.current?.timer);
    };
  }, [area]);

  return {
    drag,
    handlers: {
      onPointerDown: (e: PointerEvent) => {
        wasHeld.current = false;
        const from = rowOf(e.target as Element);
        // A second finger is on its way to something else.
        if (press.current || from === null || e.button !== 0) return letGo();
        const timer = setTimeout(() => {
          if (!press.current) return;
          press.current.isHeld = true;
          setDrag({ from, to: from });
        }, HOLD_MS);
        const { clientX: x, clientY: y } = e;
        press.current = { from, to: from, x, y, timer, isHeld: false };
      },
      onPointerMove: (e: PointerEvent) => {
        const pressed = press.current;
        if (!pressed) return;
        const { from, x, y, isHeld } = pressed;
        if (!isHeld) {
          const way = Math.hypot(e.clientX - x, e.clientY - y);
          if (way > HOLD_SLOP) letGo();
          return;
        }
        // The numbers stay where they are sideways.
        const to = rowOf(document.elementFromPoint(x, e.clientY));
        if (to === null || to === pressed.to) return;
        pressed.to = to;
        setDrag({ from, to });
      },
      onPointerUp: () => {
        const pressed = press.current;
        if (pressed?.isHeld) {
          wasHeld.current = true;
          onPick(pressed.from, pressed.to);
        }
        letGo();
      },
      onPointerCancel: letGo,
      // A long press' menu would end it.
      onContextMenu: (e: MouseEvent) => {
        if (rowOf(e.target as Element) !== null) e.preventDefault();
      },
      onClick: (e: MouseEvent) => {
        const row = rowOf(e.target as Element);
        if (row !== null && !wasHeld.current) onPick(row, row);
      },
    },
  };
}
