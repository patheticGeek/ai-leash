// The message box's CodeMirror: one plain-text field whose document is what's
// sent, with each mention token (`@thread:<handle>`, `@path`…) drawn as a chip
// over it. A chip is one atomic range, so the caret steps over it, Backspace
// takes it whole and copying gives its token. No React here: `MessageField`
// draws the chips into the nodes this hands out (`ChipSlots`).
import {
  type MentionRef,
  mentionTokens,
  type ResolveMention,
} from "@ai-leash/core/text";
import {
  history,
  insertNewline,
  isolateHistory,
  redo,
  standardKeymap,
  undo,
} from "@codemirror/commands";
import {
  Annotation,
  Compartment,
  EditorState,
  Prec,
  RangeSet,
  RangeSetBuilder,
  StateEffect,
  StateField,
  Transaction,
} from "@codemirror/state";
import {
  Decoration,
  type DecorationSet,
  EditorView,
  keymap,
  placeholder,
  WidgetType,
} from "@codemirror/view";

/** What code outside the field does with it: the parts of a textarea's own
 * interface it used to have, and what's particular to chips. */
export interface MessageFieldHandle {
  readonly value: string;
  readonly selectionStart: number;
  readonly selectionEnd: number;
  readonly isFocused: boolean;
  focus(): void;
  setSelectionRange(start: number, end: number): void;
  /** Writes the text now, the caret at its end. */
  setValue(value: string): void;
  /** Whether a chip ends at `position`: what's there isn't being typed. */
  chipEndsAt(position: number): boolean;
  /** The field's DOM events, ahead of its own handling of them, and "select"
   * for every move of the caret. */
  addEventListener<K extends keyof HTMLElementEventMap>(
    type: K,
    listener: (event: HTMLElementEventMap[K]) => void,
  ): void;
  removeEventListener<K extends keyof HTMLElementEventMap>(
    type: K,
    listener: (event: HTMLElementEventMap[K]) => void,
  ): void;
}

/** A chip's node in the text, for React to draw into. `ghost`: the token of
 * one that isn't in the text, only shown where a drop would add it. */
export interface ChipSlot {
  node: HTMLElement;
  ref: MentionRef;
  ghost?: string;
  id: number;
}

/** What's dragged over the box, as its text shows it: the token a drop would
 * write, shown as a chip at the caret, or why it would write nothing. */
export interface DropHint {
  token: string | null;
  note: string | null;
}

const NO_DROP: DropHint = { token: null, note: null };

export function createChipSlots() {
  let slots: readonly ChipSlot[] = [];
  let next = 0;
  const listeners = new Set<() => void>();
  const set = (to: readonly ChipSlot[]) => {
    slots = to;
    for (const listener of listeners) listener();
  };
  return {
    get: () => slots,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    add(node: HTMLElement, ref: MentionRef, ghost?: string) {
      next += 1;
      set([...slots, { node, ref, ghost, id: next }]);
    },
    remove(node: HTMLElement) {
      set(slots.filter((slot) => slot.node !== node));
    },
  };
}

export type ChipSlots = ReturnType<typeof createChipSlots>;

/** What the field asks of the view around it, read as it happens. */
export interface FieldContext {
  resolve: ResolveMention | null;
  command: string | null;
  placeholder: string;
  onChange: (value: string) => void;
  onKeyDown: (event: KeyboardEvent) => void;
  onPaste?: (event: ClipboardEvent) => void;
  onFocus?: () => void;
  onBlur?: () => void;
  /** What a Ctrl+click on the chip of `ref` does; null for nothing. */
  openerOf: (ref: MentionRef) => (() => void) | null;
  /** Whether a drop is someone else's to handle, so it isn't typed in. */
  takesDrop: (types: readonly string[]) => boolean;
}

class ChipWidget extends WidgetType {
  constructor(
    readonly token: string,
    readonly ref: MentionRef,
    readonly slots: ChipSlots,
  ) {
    super();
  }
  eq(other: ChipWidget) {
    return other.token === this.token;
  }
  toDOM() {
    const node = document.createElement("span");
    this.slots.add(node, this.ref);
    return node;
  }
  destroy(node: HTMLElement) {
    this.slots.remove(node);
  }
  // A click on a chip puts the caret beside it (Ctrl+click opens it:
  // `openerAt`).
  ignoreEvent() {
    return false;
  }
}

// A value written from outside: no news to the app.
const external = Annotation.define<boolean>();
const setResolve = StateEffect.define<ResolveMention | null>();
const setCommand = StateEffect.define<string | null>();
const stopTyping = StateEffect.define<null>();

interface Chips {
  resolve: ResolveMention | null;
  // The caret, while it's where text was last typed: a token there is still
  // being written, so it isn't a chip yet.
  typing: number | null;
  chips: DecorationSet;
}

function buildChips(
  text: string,
  resolve: ResolveMention | null,
  typing: number | null,
  before: DecorationSet,
  slots: ChipSlots,
): DecorationSet {
  if (!resolve) return Decoration.none;
  const chips = new RangeSetBuilder<Decoration>();
  for (const { start, end, ref } of mentionTokens(text)) {
    if (resolve(ref) === null) continue;
    if (typing !== null && start < typing && typing <= end) {
      let wasChip = false;
      before.between(start, end, (from, to) => {
        wasChip ||= from === start && to === end;
      });
      if (!wasChip) continue;
    }
    const widget = new ChipWidget(text.slice(start, end), ref, slots);
    chips.add(start, end, Decoration.replace({ widget }));
  }
  return chips.finish();
}

function chipsField(context: () => FieldContext, slots: ChipSlots) {
  return StateField.define<Chips>({
    create(state) {
      const { resolve } = context();
      const text = state.doc.toString();
      const chips = buildChips(text, resolve, null, Decoration.none, slots);
      return { resolve, typing: null, chips };
    },
    update(value, tr) {
      let { resolve, typing } = value;
      let isStale = tr.docChanged;
      if (tr.docChanged) {
        const isTyped =
          tr.isUserEvent("input.type") || tr.isUserEvent("delete");
        typing = isTyped ? tr.state.selection.main.head : null;
      } else if (tr.selection && typing !== tr.state.selection.main.head) {
        typing = null;
      }
      for (const effect of tr.effects) {
        if (effect.is(setResolve)) {
          resolve = effect.value;
          isStale = true;
        }
        if (effect.is(stopTyping)) typing = null;
      }
      if (!isStale && typing === value.typing) return value;
      const chips = buildChips(
        tr.state.doc.toString(),
        resolve,
        typing,
        value.chips.map(tr.changes),
        slots,
      );
      return { resolve, typing, chips };
    },
    provide: (field) => [
      EditorView.decorations.from(field, (value) => value.chips),
      EditorView.atomicRanges.of((view) => view.state.field(field).chips),
    ],
  });
}

// A mention is written with a space after it, which goes with the last chip
// deleted: else the box looks empty but has no placeholder, and the caret is
// before the space, out of Backspace's reach.
function noSpacesLeft(chips: StateField<Chips>) {
  return EditorState.transactionFilter.of((tr) => {
    if (!tr.docChanged || !tr.isUserEvent("delete")) return tr;
    const drawn = tr.startState.field(chips).chips;
    let isChipTaken = false;
    tr.changes.iterChangedRanges((from, to) => {
      drawn.between(from, to, (start, end) => {
        isChipTaken ||= start >= from && end <= to;
      });
    });
    if (!isChipTaken || !/^ +$/.test(tr.newDoc.toString())) return tr;
    const changes = { from: 0, to: tr.newDoc.length };
    return [tr, { changes, sequential: true }];
  });
}

// The chip to be, spaced off as the drop will write it.
class GhostWidget extends WidgetType {
  constructor(
    readonly token: string,
    readonly ref: MentionRef,
    readonly pads: [before: boolean, after: boolean],
    readonly slots: ChipSlots,
  ) {
    super();
  }
  eq(other: GhostWidget) {
    return (
      other.token === this.token &&
      other.pads[0] === this.pads[0] &&
      other.pads[1] === this.pads[1]
    );
  }
  toDOM() {
    const ghost = document.createElement("span");
    ghost.className = "al-drop-ghost";
    // It's announced by the view, and isn't part of the text.
    ghost.setAttribute("aria-hidden", "true");
    const node = document.createElement("span");
    const [before, after] = this.pads;
    ghost.append(before ? " " : "", node, after ? " " : "");
    this.slots.add(node, this.ref, this.token);
    return ghost;
  }
  destroy(ghost: HTMLElement) {
    this.slots.remove(ghost.firstElementChild as HTMLElement);
  }
}

// Under the text there is, where a placeholder can't be.
class NoteWidget extends WidgetType {
  constructor(readonly text: string) {
    super();
  }
  eq(other: NoteWidget) {
    return other.text === this.text;
  }
  toDOM() {
    const note = document.createElement("div");
    note.className = "al-drop-note";
    note.setAttribute("aria-hidden", "true");
    note.textContent = this.text;
    return note;
  }
}

const setDropHint = StateEffect.define<DropHint>();

// Decorations only: nothing here is in the document.
function dropField(slots: ChipSlots) {
  return StateField.define<DropHint>({
    create: () => NO_DROP,
    update(hint, tr) {
      for (const effect of tr.effects) {
        if (effect.is(setDropHint)) return effect.value;
      }
      return hint;
    },
    provide: (field) =>
      EditorView.decorations.compute(
        [field, "doc", "selection"],
        (state): DecorationSet => {
          const { token, note } = state.field(field);
          const { length } = state.doc;
          // An empty box says it as its placeholder.
          if (note && length > 0) {
            const widget = new NoteWidget(note);
            const under = Decoration.widget({ widget, block: true, side: 1 });
            return Decoration.set(under.range(length));
          }
          const ref = token ? mentionTokens(token)[0]?.ref : undefined;
          if (!token || !ref) return Decoration.none;
          const at = state.selection.main.from;
          const pads: [boolean, boolean] = [
            /\S$/.test(state.sliceDoc(Math.max(0, at - 1), at)),
            at < length,
          ];
          const widget = new GhostWidget(token, ref, pads, slots);
          // Before the caret, as the chip will be once it's dropped.
          return Decoration.set(
            Decoration.widget({ widget, side: -1 }).range(at),
          );
        },
      ),
  });
}

// The slash command the text starts with, on the neutral fill of the
// transcript's command token.
function commandField(context: () => FieldContext) {
  const mark = Decoration.mark({ class: "al-command" });
  return StateField.define<string | null>({
    create: () => context().command,
    update(command, tr) {
      for (const effect of tr.effects) {
        if (effect.is(setCommand)) return effect.value;
      }
      return command;
    },
    provide: (field) =>
      EditorView.decorations.compute([field, "doc"], (state) => {
        const command = state.field(field);
        return command && state.sliceDoc(0, command.length) === command
          ? Decoration.set(mark.range(0, command.length))
          : RangeSet.empty;
      }),
  });
}

// The text takes its font and colour from the box around it.
const theme = EditorView.theme({
  "&": { color: "inherit", backgroundColor: "transparent" },
  "&.cm-focused": { outline: "none" },
  ".cm-scroller": {
    fontFamily: "inherit",
    lineHeight: "inherit",
    overflowX: "hidden",
    maxHeight: "calc(var(--al-field-max-rows) * 1lh + 2 * var(--spacing-1))",
  },
  ".cm-content": {
    padding: "var(--spacing-1) 0",
    caretColor: "currentColor",
    minHeight: "calc(var(--al-field-min-rows) * 1lh + 2 * var(--spacing-1))",
  },
  ".cm-line": { padding: "0" },
  ".al-drop-note": { color: "var(--color-text-secondary)" },
  // The placeholder is often two lines or more. Floated, with no width left
  // taken, it's not in the caret's line, so the caret is one line tall beside
  // it; the line still grows to hold it (`flow-root`), and so does the box.
  ".cm-line:has(> .cm-placeholder)": { display: "flow-root" },
  ".cm-placeholder": {
    color: "var(--color-text-secondary)",
    float: "left",
    width: "100%",
    marginInlineEnd: "-100%",
  },
  // Padded a step past the text each side, the margin taking it back so the
  // text doesn't move.
  ".al-command": {
    backgroundColor: "var(--color-neutral)",
    borderRadius: "var(--radius-full)",
    padding: "0 var(--spacing-1)",
    margin: "0 calc(-1 * var(--spacing-1))",
  },
});

// A plain click on a chip is the text's, so the caret can be put there:
// Ctrl+click (⌘+click on macOS) opens what it names, as on a link in a
// terminal.
function openerAt(
  event: MouseEvent,
  context: FieldContext,
  slots: ChipSlots,
): (() => void) | null {
  if (event.button !== 0 || !(event.ctrlKey || event.metaKey)) return null;
  const slot = slots
    .get()
    .find((s) => !s.ghost && s.node.contains(event.target as Node));
  return slot ? context.openerOf(slot.ref) : null;
}

const placeholderPart = new Compartment();

function createState(
  doc: string,
  context: () => FieldContext,
  chips: StateField<Chips>,
  drop: StateField<DropHint>,
  slots: ChipSlots,
) {
  return EditorState.create({
    doc,
    selection: { anchor: doc.length },
    extensions: [
      history(),
      // Not CodeMirror's default keymap: Tab moves on, and the app's own
      // shortcuts stay the app's.
      keymap.of([
        { key: "Enter", run: insertNewline, shift: insertNewline },
        { key: "Mod-z", run: undo, preventDefault: true },
        { key: "Mod-y", mac: "Mod-Shift-z", run: redo, preventDefault: true },
        { linux: "Ctrl-Shift-z", win: "Ctrl-Shift-z", run: redo },
        ...standardKeymap,
      ]),
      Prec.highest(
        EditorView.domEventHandlers({
          keydown(event, view) {
            // An input method's own keys.
            if (event.isComposing || view.composing) return false;
            context().onKeyDown(event);
            return event.defaultPrevented;
          },
          // Handled, so the caret doesn't move there first.
          mousedown: (event) => openerAt(event, context(), slots) !== null,
          click(event) {
            const open = openerAt(event, context(), slots);
            open?.();
            return open !== null;
          },
          paste(event) {
            context().onPaste?.(event);
            return event.defaultPrevented;
          },
          drop(event) {
            if (!context().takesDrop(event.dataTransfer?.types ?? [])) {
              return false;
            }
            event.preventDefault();
            return true;
          },
          focus: () => context().onFocus?.(),
          blur(_, view) {
            context().onBlur?.();
            // A token left half typed is a chip once the box is left.
            queueMicrotask(() => {
              if (view.dom.isConnected) {
                view.dispatch({ effects: stopTyping.of(null) });
              }
            });
          },
        }),
      ),
      EditorView.lineWrapping,
      // Not the code editor: the app's shortcuts all work from here.
      EditorView.editorAttributes.of({ "data-message-field": "" }),
      EditorView.contentAttributes.of({
        "aria-label": "Message",
        spellcheck: "true",
        autocorrect: "on",
        autocapitalize: "sentences",
      }),
      placeholderPart.of(placeholder(context().placeholder)),
      chips,
      noSpacesLeft(chips),
      drop,
      commandField(context),
      theme,
      EditorView.updateListener.of((update) => {
        const isOutside = update.transactions.some((tr) =>
          tr.annotation(external),
        );
        if (update.docChanged && !isOutside) {
          context().onChange(update.state.doc.toString());
        }
        // After the change, so what's read with the caret is the new text.
        if (update.docChanged || update.selectionSet) {
          update.view.dom.dispatchEvent(new Event("select"));
        }
      }),
    ],
  });
}

// Makes the field's text `next`, the caret at its end, as a textarea does
// with a value written to it. An emptied field (sent) starts a new history.
function writeValue(
  view: EditorView,
  next: string,
  create: (doc: string) => EditorState,
) {
  const doc = view.state.doc.toString();
  if (doc === next) return;
  if (next === "") {
    view.setState(create(""));
    view.dom.dispatchEvent(new Event("select"));
    return;
  }
  let from = 0;
  while (from < doc.length && doc[from] === next[from]) from += 1;
  let to = doc.length;
  let end = next.length;
  while (to > from && end > from && doc[to - 1] === next[end - 1]) {
    to -= 1;
    end -= 1;
  }
  view.dispatch({
    changes: { from, to, insert: next.slice(from, end) },
    selection: { anchor: next.length },
    scrollIntoView: true,
    annotations: [
      external.of(true),
      // Undo takes back an edit made to what's there, by itself; text arriving
      // in an empty box (a draft) isn't one.
      Transaction.addToHistory.of(doc !== ""),
      isolateHistory.of("full"),
    ],
  });
}

export function createMessageEditor(
  parent: HTMLElement,
  doc: string,
  context: () => FieldContext,
  slots: ChipSlots,
) {
  const chips = chipsField(context, slots);
  const drop = dropField(slots);
  const create = (text: string) =>
    createState(text, context, chips, drop, slots);
  const view = new EditorView({ parent, state: create(doc) });
  const write = (value: string) => writeValue(view, value, create);
  // The placeholder makes way for a drop's chip, or says why there's none.
  const shownPlaceholder = ({ token, note }: DropHint) =>
    note ?? (token ? "" : context().placeholder);
  const clamp = (at: number) =>
    Math.max(0, Math.min(at, view.state.doc.length));

  const handle: MessageFieldHandle = {
    get value() {
      return view.state.doc.toString();
    },
    get selectionStart() {
      return view.state.selection.main.from;
    },
    get selectionEnd() {
      return view.state.selection.main.to;
    },
    get isFocused() {
      const content = view.contentDOM;
      return content.ownerDocument.activeElement === content;
    },
    focus: () => view.focus(),
    setSelectionRange(start, end) {
      view.dispatch({
        selection: { anchor: clamp(start), head: clamp(end) },
        scrollIntoView: true,
      });
    },
    setValue: write,
    chipEndsAt(position) {
      let isEnd = false;
      view.state.field(chips).chips.between(position, position, (_, to) => {
        isEnd ||= to === position;
      });
      return isEnd;
    },
    addEventListener(type, listener) {
      view.dom.addEventListener(type, listener, true);
    },
    removeEventListener(type, listener) {
      view.dom.removeEventListener(type, listener, true);
    },
  };

  return {
    handle,
    /** A value from the app. */
    write,
    /** Another box's text, with its own history. */
    reset: (value: string) => view.setState(create(value)),
    setResolve: (resolve: ResolveMention | null) =>
      view.dispatch({ effects: setResolve.of(resolve) }),
    setCommand: (command: string | null) =>
      view.dispatch({ effects: setCommand.of(command) }),
    /** The app's placeholder changed. */
    updatePlaceholder: () => {
      const text = shownPlaceholder(view.state.field(drop));
      view.dispatch({
        effects: placeholderPart.reconfigure(placeholder(text)),
      });
    },
    setDrop: (hint: DropHint) => {
      const at = view.state.selection.main.from;
      view.dispatch({
        effects: [
          setDropHint.of(hint),
          placeholderPart.reconfigure(placeholder(shownPlaceholder(hint))),
          ...(hint.token ? [EditorView.scrollIntoView(at)] : []),
        ],
      });
    },
    /** The most and fewest lines it shows changed. */
    measure: () => view.requestMeasure(),
    destroy: () => view.destroy(),
  };
}

export type MessageEditor = ReturnType<typeof createMessageEditor>;
