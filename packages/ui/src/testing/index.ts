// `@ai-leash/ui/testing`: for tests and play functions of what has a message
// box. It's not a `<textarea>` (`composer/messageField`), so its text isn't a
// `value`: these read and write it.
import { EditorView } from "@codemirror/view";

function viewOf(box: Element): EditorView {
  const view = EditorView.findFromDOM(box as HTMLElement);
  if (!view) throw new Error("Not a message box");
  return view;
}

/** The text of the message box `box` (its "textbox"), mentions as their
 * tokens. */
export function messageText(box: Element): string {
  return viewOf(box).state.doc.toString();
}

/** Where its selection starts and ends. */
export function messageSelection(box: Element): [from: number, to: number] {
  const { from, to } = viewOf(box).state.selection.main;
  return [from, to];
}

/** Selects from `from` to `to`; with `from` alone, puts the caret there. */
export function selectInMessage(box: Element, from: number, to = from) {
  viewOf(box).dispatch({ selection: { anchor: from, head: to } });
}

/** Makes `text` its whole text, the caret at the end, as pasting over all of it
 * would. */
export function writeMessage(box: Element, text: string) {
  const view = viewOf(box);
  view.dispatch({
    changes: { from: 0, to: view.state.doc.length, insert: text },
    selection: { anchor: text.length },
    userEvent: "input.paste",
  });
}

/** What its placeholder says. */
export function messagePlaceholder(box: Element): string {
  return box.getAttribute("aria-placeholder") ?? "";
}
