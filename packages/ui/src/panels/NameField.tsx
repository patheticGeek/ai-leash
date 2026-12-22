import { HStack } from "@astryxdesign/core/Stack";
import { TextInput } from "@astryxdesign/core/TextInput";
import * as stylex from "@stylexjs/stylex";
import {
  type KeyboardEvent,
  type MouseEvent,
  useEffect,
  useRef,
  useState,
} from "react";

const styles = stylex.create({
  fill: { flexGrow: 1, minWidth: 0 },
});

// Opened from the row's menu, the field can lose focus to the row as the menu
// hands it back on closing. That isn't leaving the field: it's taken again.
const OPENING_MS = 150;

// The name typed in place of a row's label: Enter saves, Esc cancels, and
// leaving the field saves too (cancels when empty), like VS Code. Keys and
// clicks stop here, so the row around it doesn't take them.
export function NameField({
  initial,
  label,
  onSubmit,
  onCancel,
}: {
  initial: string;
  label: string;
  // Resolves false when the name was refused.
  onSubmit: (name: string) => Promise<boolean>;
  onCancel: () => void;
}) {
  const [value, setValue] = useState(initial);
  const inputRef = useRef<HTMLInputElement>(null);
  const settled = useRef(false);
  const isOpening = useRef(true);

  useEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    input.focus();
    // Select the name without its extension.
    const dot = initial.lastIndexOf(".");
    input.setSelectionRange(0, dot > 0 ? dot : initial.length);
    const timer = window.setTimeout(() => {
      isOpening.current = false;
    }, OPENING_MS);
    return () => window.clearTimeout(timer);
  }, [initial]);

  async function submit() {
    if (settled.current) return;
    const name = value.trim();
    settled.current = true;
    if (name === "" || name === initial) {
      onCancel();
      return;
    }
    // A refused name keeps the field open to fix it.
    if (!(await onSubmit(name))) {
      settled.current = false;
      inputRef.current?.focus();
    }
  }

  return (
    <HStack
      as="span"
      xstyle={styles.fill}
      onClick={(e: MouseEvent) => e.stopPropagation()}
      onContextMenu={(e: MouseEvent) => e.stopPropagation()}
    >
      <TextInput
        ref={inputRef}
        label={label}
        isLabelHidden
        size="sm"
        width="100%"
        value={value}
        onChange={setValue}
        onBlur={() => {
          if (isOpening.current) {
            window.setTimeout(() => inputRef.current?.focus(), 0);
          } else {
            void submit();
          }
        }}
        onKeyDown={(e: KeyboardEvent) => {
          e.stopPropagation();
          if (e.key === "Enter") {
            e.preventDefault();
            void submit();
          } else if (e.key === "Escape") {
            e.preventDefault();
            settled.current = true;
            onCancel();
          }
        }}
      />
    </HStack>
  );
}
