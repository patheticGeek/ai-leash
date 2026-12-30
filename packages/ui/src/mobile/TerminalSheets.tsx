import { Button } from "@astryxdesign/core/Button";
import { Icon } from "@astryxdesign/core/Icon";
import { TextInput } from "@astryxdesign/core/TextInput";
import { Check, Copy, Pencil, RotateCcw, X } from "lucide-react";
import { useState } from "react";
import { PhoneDivider, PhoneRows } from "./PhoneRows";
import { PhoneSheet, SheetForm } from "./PhoneSheet";

/** A shell's ⋯: the menu of the desktop's terminal tab, what its ✕ does, and
 * copying, which there is a selection's. */
export function TerminalMenuSheet({
  title,
  isNamed,
  isOpen,
  onClose,
  onRename,
  onUseAutomaticTitle,
  onCopy,
  onCloseTerminal,
}: {
  title: string;
  // By the user.
  isNamed: boolean;
  isOpen: boolean;
  onClose: () => void;
  onRename: () => void;
  onUseAutomaticTitle: () => void;
  onCopy: () => void;
  onCloseTerminal: () => void;
}) {
  const act: Record<string, () => void> = {
    rename: onRename,
    automatic: onUseAutomaticTitle,
    copy: onCopy,
    close: onCloseTerminal,
  };
  return (
    <PhoneSheet isOpen={isOpen} onClose={onClose} title={title}>
      <PhoneRows
        label="Terminal options"
        rows={[
          { id: "rename", label: "Rename terminal…", icon: Pencil },
          ...(isNamed
            ? [
                {
                  id: "automatic",
                  label: "Use automatic title",
                  icon: RotateCcw,
                },
              ]
            : []),
          { id: "copy", label: "Copy output", icon: Copy },
        ]}
        onActivate={(id) => act[id]?.()}
      />
      <PhoneDivider />
      <PhoneRows
        label="Close"
        rows={[{ id: "close", label: "Close terminal", icon: X }]}
        onActivate={(id) => act[id]?.()}
      />
    </PhoneSheet>
  );
}

/** Names a shell, in the words of the desktop's dialog. Mount it anew (`key`)
 * for another try. */
export function TerminalRenameSheet({
  name: initial,
  automaticTitle,
  isOpen,
  onClose,
  onSave,
}: {
  name: string;
  automaticTitle: string;
  isOpen: boolean;
  onClose: () => void;
  onSave: (name: string | null) => void;
}) {
  const [name, setName] = useState(initial);
  return (
    <PhoneSheet
      isOpen={isOpen}
      onClose={onClose}
      title="Rename terminal"
      isForm
    >
      <SheetForm
        onSubmit={() => {
          onSave(name.trim() || null);
          onClose();
        }}
      >
        <TextInput
          label="Name"
          description="Leave it empty to use the title the shell sets."
          size="lg"
          width="100%"
          hasAutoFocus
          value={name}
          onChange={setName}
          placeholder={automaticTitle}
        />
        <Button
          type="submit"
          variant="primary"
          size="lg"
          width="100%"
          label="Save"
          icon={<Icon icon={Check} size="md" />}
        />
        <Button
          variant="ghost"
          size="lg"
          width="100%"
          label="Cancel"
          onClick={onClose}
        />
      </SheetForm>
    </PhoneSheet>
  );
}
