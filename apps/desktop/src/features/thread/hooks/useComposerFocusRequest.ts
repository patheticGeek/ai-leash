import type { MessageFieldHandle } from "@ai-leash/ui/composer";
import { type RefObject, useEffect } from "react";
import { useAppStore } from "../../../store";

// How long to keep trying, in frames: a modal dialog (the command palette,
// after "Focus message box") leaves the page inert until its exit motion
// ends and it closes, so a focus before then doesn't take.
const MAX_FRAMES = 60;

// Focuses the message box whenever `requestComposerFocus` is called (the
// `/` shortcut, the palette command). Retries each frame until the focus
// sticks; once it has, the closing dialog sees focus isn't stranded and
// leaves it where it is. Only the main thread's box answers (`enabled`): a
// side thread's box in the side panel (`SideThreadTab`) leaves it be.
export function useComposerFocusRequest(
  fieldRef: RefObject<MessageFieldHandle | null>,
  enabled = true,
) {
  useEffect(() => {
    if (!enabled) return;
    let frame = 0;
    const unsubscribe = useAppStore.subscribe((s, prev) => {
      if (s.composerFocusRequest === prev.composerFocusRequest) return;
      cancelAnimationFrame(frame);
      const attempt = (tries: number) => {
        const el = fieldRef.current;
        if (!el) return;
        el.focus();
        if (el.isFocused) return;
        if (tries + 1 < MAX_FRAMES) {
          frame = requestAnimationFrame(() => attempt(tries + 1));
        }
      };
      attempt(0);
    });
    return () => {
      unsubscribe();
      cancelAnimationFrame(frame);
    };
  }, [fieldRef, enabled]);
}
