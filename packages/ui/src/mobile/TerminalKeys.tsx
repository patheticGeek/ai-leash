import type { TerminalKey, TerminalModifiers } from "@ai-leash/core/workspace";
import { Button } from "@astryxdesign/core/Button";
import { Icon } from "@astryxdesign/core/Icon";
import { HStack } from "@astryxdesign/core/Stack";
import { ToggleButton } from "@astryxdesign/core/ToggleButton";
import * as stylex from "@stylexjs/stylex";
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  type LucideIcon,
} from "lucide-react";
import { phoneSizes } from "./phone.stylex";

const styles = stylex.create({
  row: { overflowX: "auto", minWidth: 0, scrollbarWidth: "none" },
  key: { flexShrink: 0, minWidth: phoneSizes.touch },
});

interface Key {
  key: TerminalKey;
  label: string;
  icon?: LucideIcon;
}

// Ctrl and Alt are between these and the rest.
const FIRST: Key[] = [
  { key: "escape", label: "Esc" },
  { key: "tab", label: "Tab" },
];
const REST: Key[] = [
  { key: "up", label: "Up", icon: ArrowUp },
  { key: "down", label: "Down", icon: ArrowDown },
  { key: "left", label: "Left", icon: ArrowLeft },
  { key: "right", label: "Right", icon: ArrowRight },
  { key: "/", label: "/" },
  { key: "-", label: "-" },
  { key: "|", label: "|" },
  { key: "~", label: "~" },
  { key: "home", label: "Home" },
  { key: "end", label: "End" },
  { key: "pageUp", label: "PgUp" },
  { key: "pageDown", label: "PgDn" },
];

// The keys a terminal needs and a phone's keyboard lacks, in a row over it.
// Ctrl and Alt stay on for the next key.
export function TerminalKeys({
  modifiers,
  onModifiersChange,
  onKey,
}: {
  modifiers: TerminalModifiers;
  onModifiersChange: (modifiers: TerminalModifiers) => void;
  onKey: (key: TerminalKey) => void;
}) {
  const key = ({ key, label, icon }: Key) => (
    <Button
      key={key}
      // So that Ctrl or Alt, once on, is the one that's filled.
      variant="ghost"
      size="lg"
      label={label}
      isIconOnly={icon !== undefined}
      icon={icon && <Icon icon={icon} size="md" />}
      xstyle={styles.key}
      onClick={() => onKey(key)}
    />
  );
  const modifier = (name: keyof TerminalModifiers, label: string) => (
    <ToggleButton
      size="lg"
      label={label}
      isPressed={modifiers[name]}
      onPressedChange={(isPressed) =>
        onModifiersChange({ ...modifiers, [name]: isPressed })
      }
      xstyle={styles.key}
    />
  );
  return (
    <HStack
      gap={1}
      role="toolbar"
      aria-label="Terminal keys"
      xstyle={styles.row}
      // A press mustn't take the keyboard down.
      onPointerDown={(e) => e.preventDefault()}
    >
      {FIRST.map(key)}
      {modifier("ctrl", "Ctrl")}
      {modifier("alt", "Alt")}
      {REST.map(key)}
    </HStack>
  );
}
