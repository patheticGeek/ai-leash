import {
  canOpenMention,
  droppedChip,
  MENTION_DRAG_TYPE,
  type MentionChip,
  type MentionRef,
  type ResolveMention,
  THREAD_DRAG_TYPE,
} from "@ai-leash/core/text";
import { Stack } from "@astryxdesign/core/Stack";
import type { StyleXStyles } from "@stylexjs/stylex";
import {
  type Ref,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import MentionPill from "../../primitives/MentionPill";
import {
  type ChipSlots,
  createChipSlots,
  createMessageEditor,
  type FieldContext,
  type MessageEditor,
  type MessageFieldHandle,
} from "./editor";

// Dropped text is the thread's or file's token, which the app writes in
// itself; dropped files become attachments.
const DROPPED_ELSEWHERE = [MENTION_DRAG_TYPE, THREAD_DRAG_TYPE, "Files"];
const takesDrop = (types: readonly string[]) =>
  DROPPED_ELSEWHERE.some((type) => types.includes(type));

// The text of `ComposerInput`: a CodeMirror field (`editor.ts`) whose value is
// plain text, mentions shown as chips when `resolveMention` knows what they
// name. Controlled, as a textarea is.
export default function MessageField({
  fieldRef,
  value,
  historyKey,
  onChange,
  onKeyDown,
  onPaste,
  onFocus,
  onBlur,
  resolveMention,
  onOpenMention,
  command,
  placeholder,
  dropToken = null,
  dropNote = null,
  minRows,
  maxRows,
  xstyle,
}: {
  fieldRef: Ref<MessageFieldHandle>;
  value: string;
  /** Whose text it is: undo doesn't reach into another's. */
  historyKey?: string;
  onChange: (value: string) => void;
  onKeyDown: (event: KeyboardEvent) => void;
  onPaste?: (event: ClipboardEvent) => void;
  onFocus?: () => void;
  onBlur?: () => void;
  resolveMention?: ResolveMention;
  /** Ctrl+click (⌘+click on macOS) on a chip that's there. */
  onOpenMention?: (ref: MentionRef, chip: MentionChip) => void;
  command: string | null;
  placeholder: string;
  /** The token what's dragged over the box would write, shown where it would. */
  dropToken?: string | null;
  /** Why what's dragged over it would write nothing. */
  dropNote?: string | null;
  minRows: number;
  maxRows: number;
  xstyle?: StyleXStyles;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const editor = useRef<MessageEditor>(null);
  const [slots] = useState(createChipSlots);
  // Bumped by every edit, so a value the app didn't take is written back.
  const [revision, setRevision] = useState(0);

  // What the editor reads as things happen.
  const context = useRef<FieldContext>(null);
  const text = useRef(value);
  useLayoutEffect(() => {
    text.current = value;
    context.current = {
      resolve: resolveMention ?? null,
      command,
      placeholder,
      onChange: (next) => {
        onChange(next);
        setRevision((n) => n + 1);
      },
      onKeyDown,
      onPaste,
      onFocus,
      onBlur,
      openerOf: (ref) => {
        const chip = resolveMention?.(ref);
        if (!onOpenMention || !chip || !canOpenMention(chip)) return null;
        return () => onOpenMention(ref, chip);
      },
      takesDrop,
    };
  });

  useLayoutEffect(() => {
    if (!hostRef.current) return;
    const made = createMessageEditor(
      hostRef.current,
      text.current,
      () => context.current as FieldContext,
      slots,
    );
    editor.current = made;
    return () => {
      editor.current = null;
      made.destroy();
    };
  }, [slots]);
  useImperativeHandle(
    fieldRef,
    () => editor.current?.handle as MessageFieldHandle,
    [],
  );

  const owner = useRef(historyKey);
  // biome-ignore lint/correctness/useExhaustiveDependencies: revision is a trigger-only dep — the text was edited, so compare again
  useLayoutEffect(() => {
    if (owner.current === historyKey) {
      editor.current?.write(value);
    } else {
      owner.current = historyKey;
      editor.current?.reset(value);
    }
  }, [value, historyKey, revision]);
  useLayoutEffect(() => {
    editor.current?.setResolve(resolveMention ?? null);
  }, [resolveMention]);
  useLayoutEffect(() => {
    editor.current?.setCommand(command);
  }, [command]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: placeholder is a trigger-only dep — the editor reads it from the context
  useLayoutEffect(() => {
    editor.current?.updatePlaceholder();
  }, [placeholder]);
  useLayoutEffect(() => {
    editor.current?.setDrop({ token: dropToken, note: dropNote });
  }, [dropToken, dropNote]);
  useLayoutEffect(() => {
    const host = hostRef.current;
    host?.style.setProperty("--al-field-min-rows", String(minRows));
    host?.style.setProperty("--al-field-max-rows", String(maxRows));
    editor.current?.measure();
  }, [minRows, maxRows]);

  return (
    <>
      <Stack ref={hostRef} xstyle={xstyle} />
      <Chips slots={slots} resolve={resolveMention} />
    </>
  );
}

function Chips({
  slots,
  resolve,
}: {
  slots: ChipSlots;
  resolve?: ResolveMention;
}) {
  const nodes = useSyncExternalStore(slots.subscribe, slots.get, slots.get);
  return nodes.map(({ node, ref, ghost, id }) => {
    const chip = ghost ? droppedChip(ghost, resolve)?.chip : resolve?.(ref);
    return (
      chip && (
        <MentionPill
          key={id}
          into={node}
          kind={chip.kind}
          label={chip.label}
          tooltip={chip.detail}
          isGone={chip.state === "gone"}
          isInline
          isGhost={ghost !== undefined}
        />
      )
    );
  });
}
