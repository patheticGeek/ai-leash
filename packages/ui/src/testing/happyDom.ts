// `@ai-leash/ui/testing/happy-dom`: a test setup file for whoever renders a
// message box under happy-dom.
//
// A browser fires `selectionchange` in a task of its own, and only when the
// selection moved; happy-dom fires it from inside every call that sets one.
// CodeMirror (the message box) makes those in the middle of an update, which may
// not be re-entered then, and would answer each with another.
const dispatchOnDocument = document.dispatchEvent.bind(document);
let lastSelection: readonly unknown[] = [];
document.dispatchEvent = (event: Event) => {
  const anchor = document.getSelection()?.anchorNode;
  const element = anchor instanceof Element ? anchor : anchor?.parentElement;
  if (event.type !== "selectionchange" || !element?.closest(".cm-editor")) {
    return dispatchOnDocument(event);
  }
  setTimeout(() => {
    const selection = document.getSelection();
    const now = [
      selection?.anchorNode,
      selection?.anchorOffset,
      selection?.focusNode,
      selection?.focusOffset,
    ];
    if (now.every((part, i) => part === lastSelection[i])) return;
    lastSelection = now;
    dispatchOnDocument(event);
  });
  return true;
};
