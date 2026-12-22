// Where a key press goes when a prompt (`PromptCard`) is on screen: the DOM
// half of `promptKeys.ts`.

import { isTextEntryTarget, promptKeyTarget } from "./promptKeys";

// The prompts mounted now, so a key pressed outside them all has one answer.
const cards = new Set<HTMLElement>();

export function registerPromptCard(card: HTMLElement): () => void {
  cards.add(card);
  return () => cards.delete(card);
}

function isShown(card: HTMLElement): boolean {
  return card.checkVisibility?.() ?? true;
}

function isOnlyPromptShown(card: HTMLElement): boolean {
  return isShown(card) && ![...cards].some((c) => c !== card && isShown(c));
}

// What a prompt belongs to: its thread (`ThreadPanel`) or the Plan tab. Spread
// on that surface's element.
export const promptScopeProps = { "data-prompt-scope": "" };

// The last thing clicked or focused, for when focus itself is nowhere: a click
// on a diff or a file's preview leaves it on the page.
let lastPlace: Element | null = null;
const tracked = new WeakSet<Document>();

// On from the first thread panel, before any prompt appears.
export function trackPlace(doc: Document) {
  if (tracked.has(doc)) return;
  tracked.add(doc);
  const note = (e: Event) => {
    if (e.target instanceof Element) lastPlace = e.target;
  };
  doc.addEventListener("pointerdown", note, true);
  doc.addEventListener("focusin", note, true);
}

// Whether the user is in the card's own thread. In the side panel's Files, the
// nav panel or anywhere else they aren't, and the prompt leaves them be.
// Nowhere at all (what they were in has closed) counts if there's no other
// prompt it could be.
export function isInPromptScope(card: HTMLElement): boolean {
  const { activeElement, body } = card.ownerDocument;
  const place =
    activeElement && activeElement !== body ? activeElement : lastPlace;
  if (!place?.isConnected || !(place.checkVisibility?.() ?? true)) {
    return isOnlyPromptShown(card);
  }
  const scope = card.closest("[data-prompt-scope]") ?? card;
  return isShown(card) && scope.contains(place);
}

// Focus on the nav panel's row for the thread that's open: they just opened
// it from there, so its prompt may take focus.
export function isOnOpenThreadRow(doc: Document): boolean {
  return (
    doc.activeElement?.matches(
      "nav [aria-current]:not([aria-current=false])",
    ) ?? false
  );
}

// Somewhere a key types: a field, the terminal, the code editor.
export function isTypingIn(target: EventTarget | null): boolean {
  if (isTextEntryTarget(promptKeyTarget(target))) return true;
  return (
    target instanceof Element && target.closest(".xterm, .cm-editor") !== null
  );
}

// Focus a mouse click left behind (a message, a row, a button), which shows no
// focus ring: Enter there isn't aimed at it. Ask as focus arrives, not on the
// key press, which itself makes the browser show the ring.
export function isPointerFocus(target: EventTarget | null): boolean {
  return (
    target instanceof Element &&
    !isTypingIn(target) &&
    !target.matches(":focus-visible")
  );
}

const LAYER =
  '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]';

// A dialog, menu or popover is open and has the keyboard; tooltips and hover
// cards don't.
export function isLayerOpen(doc: Document): boolean {
  if (doc.querySelector("dialog[open]")) return true;
  try {
    return [...doc.querySelectorAll(":popover-open")].some(
      (el) => el.matches(LAYER) || el.querySelector(LAYER),
    );
  } catch {
    // An engine without the popover API has none open.
    return false;
  }
}
