import type { Action } from "@ai-leash/core/types";
import { runState } from "@ai-leash/core/workspace";
import { Button } from "@astryxdesign/core/Button";
import { Icon } from "@astryxdesign/core/Icon";
import { TextInput } from "@astryxdesign/core/TextInput";
import {
  Check,
  Pencil,
  Play,
  Square,
  SquareTerminal,
  Trash2,
} from "lucide-react";
import { useState } from "react";
import { PhoneDivider, type PhoneRow, PhoneRows } from "./PhoneRows";
import { PhoneSheet, SheetForm } from "./PhoneSheet";

// What the desktop's Actions tab has in a row's menu and under the list, as
// sheets.

const toggleRow = (action: Action): PhoneRow =>
  runState(action).isRunning
    ? { id: "toggle", label: "Stop action", icon: Square }
    : { id: "toggle", label: "Run action", icon: Play };

/** An Action's ⋯: the desktop's menu. */
export function ActionMenuSheet({
  action,
  isOpen,
  onClose,
  onToggle,
  onOpenOutput,
  onEdit,
  onDelete,
}: {
  action: Action | null;
  isOpen: boolean;
  onClose: () => void;
  onToggle: () => void;
  // Left out on the output's own screen.
  onOpenOutput?: () => void;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const rows = action
    ? [
        toggleRow(action),
        ...(onOpenOutput
          ? [{ id: "output", label: "Show output", icon: SquareTerminal }]
          : []),
        { id: "edit", label: "Edit", icon: Pencil },
      ]
    : [];
  const act: Record<string, (() => void) | undefined> = {
    toggle: onToggle,
    output: onOpenOutput,
    edit: onEdit,
    delete: onDelete,
  };
  return (
    <PhoneSheet isOpen={isOpen} onClose={onClose} title={action?.name ?? ""}>
      <PhoneRows
        label="Action options"
        rows={rows}
        onActivate={(id) => act[id]?.()}
      />
      <PhoneDivider />
      <PhoneRows
        label="Delete"
        rows={[
          { id: "delete", label: "Delete", icon: Trash2, isDestructive: true },
        ]}
        onActivate={(id) => act[id]?.()}
      />
    </PhoneSheet>
  );
}

/** Adds an Action, or changes one. Mount it anew (`key`) for another. */
export function ActionFormSheet({
  action,
  isOpen,
  onClose,
  onSave,
}: {
  // Null adds one.
  action: Action | null;
  isOpen: boolean;
  onClose: () => void;
  /** Rejects when it can't be saved, which the app says why. */
  onSave: (id: string | null, name: string, command: string) => Promise<void>;
}) {
  const [name, setName] = useState(action?.name ?? "");
  const [command, setCommand] = useState(action?.command ?? "");
  const [isSaving, setIsSaving] = useState(false);
  const canSave = !!name.trim() && !!command.trim() && !isSaving;
  const save = () => {
    if (!canSave) return;
    setIsSaving(true);
    // Not saved, what was typed stays.
    onSave(action?.id ?? null, name.trim(), command.trim()).then(
      () => {
        setIsSaving(false);
        onClose();
      },
      () => setIsSaving(false),
    );
  };
  return (
    <PhoneSheet
      isOpen={isOpen}
      onClose={onClose}
      title={action ? "Edit action" : "Add action"}
      isForm
    >
      <SheetForm onSubmit={save}>
        <TextInput
          label="Name"
          size="lg"
          width="100%"
          hasAutoFocus
          value={name}
          onChange={setName}
          placeholder="e.g. dev"
        />
        <TextInput
          label="Command"
          size="lg"
          width="100%"
          value={command}
          onChange={setCommand}
          placeholder="e.g. npm run dev"
        />
        <Button
          type="submit"
          variant="primary"
          size="lg"
          width="100%"
          label={action ? "Save" : "Add"}
          icon={<Icon icon={Check} size="md" />}
          isDisabled={!canSave}
          isLoading={isSaving}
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
