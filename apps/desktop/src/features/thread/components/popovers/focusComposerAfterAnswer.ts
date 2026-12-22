import { useAppStore } from "../../../../store";

// Sends focus back to the message box once a prompt's been answered and the
// composer is back in its place (the next frame). Nothing happens if another
// prompt took its place instead — that one focuses itself.
export function focusComposerAfterAnswer() {
  requestAnimationFrame(() => useAppStore.getState().requestComposerFocus());
}
