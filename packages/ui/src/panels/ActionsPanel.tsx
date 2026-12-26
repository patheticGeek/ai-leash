import type { Action } from "@ai-leash/core/types";
import { runState } from "@ai-leash/core/workspace";
import { Button } from "@astryxdesign/core/Button";
import { Icon } from "@astryxdesign/core/Icon";
import { Layout, LayoutContent, LayoutFooter } from "@astryxdesign/core/Layout";
import { HStack, VStack } from "@astryxdesign/core/Stack";
import { StatusDot } from "@astryxdesign/core/StatusDot";
import { TextInput } from "@astryxdesign/core/TextInput";
import {
  Check,
  Pencil,
  Play,
  Plus,
  Square,
  SquareTerminal,
  Trash2,
  X,
  Zap,
} from "lucide-react";
import {
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
  useEffect,
  useRef,
  useState,
} from "react";
import type { RowListHandle } from "../primitives/useRowList";
import { type PanelRow, PanelRows } from "./PanelRows";
import {
  PanelEmptyState,
  PanelErrorState,
  PanelSkeletonRows,
} from "./PanelStates";

function RunStatusDot({ action }: { action: Action }) {
  const { tone, label, isRunning } = runState(action);
  const endedAt = action.run?.endedAt;
  const tooltip = endedAt
    ? `${label} · ended ${new Date(endedAt * 1000).toLocaleTimeString()}`
    : label;
  return (
    <StatusDot
      variant={tone}
      isPulsing={isRunning}
      label={label}
      tooltip={tooltip}
    />
  );
}

interface ActionForm {
  // The Action being edited; null adds one.
  id: string | null;
  name: string;
  command: string;
}

export interface ActionsPanelProps {
  actions: readonly Action[];
  // A thread with no project has no Actions.
  hasProject: boolean;
  isLoading?: boolean;
  error?: unknown;
  onRetry: () => void;
  // Runs it, or stops it while it runs.
  onToggle: (action: Action) => void;
  onOpenOutput: (action: Action) => void;
  // `id` is null for a new one. The form closes once it resolves.
  /** Rejects when it can't be saved, which the app says why. */
  onSave: (id: string | null, name: string, command: string) => Promise<void>;
  onDelete: (action: Action) => void;
}

// The side panel's Actions tab: the checkout's Actions as compact rows, with
// Add action in a divided footer, where the add / edit form opens too. Enter
// on a row shows its output; Run / Stop is the row's inline button, and in
// its menu.
export function ActionsPanel({
  actions,
  hasProject,
  isLoading = false,
  error,
  onRetry,
  onToggle,
  onOpenOutput,
  onSave,
  onDelete,
}: ActionsPanelProps) {
  const [form, setForm] = useState<ActionForm | null>(null);
  const listRef = useRef<RowListHandle>(null);
  const addRef = useRef<HTMLButtonElement>(null);
  const isFormOpen = form !== null;
  // The form gave way to Add action, which should have focus back.
  const returnsToAdd = useRef(false);
  useEffect(() => {
    if (isFormOpen || !returnsToAdd.current) return;
    returnsToAdd.current = false;
    addRef.current?.focus();
  }, [isFormOpen]);

  const startAdd = () => setForm({ id: null, name: "", command: "" });

  // Focus goes back to what opened the form: the row, or Add action.
  function closeForm() {
    if (form?.id) listRef.current?.focusRow(form.id);
    else returnsToAdd.current = true;
    setForm(null);
  }

  async function save(e: FormEvent) {
    e.preventDefault();
    const name = form?.name.trim();
    const command = form?.command.trim();
    if (!form || !name || !command) return;
    // Not saved, what was typed stays.
    await onSave(form.id, name, command).then(closeForm, () => {});
  }

  const toRow = (action: Action): PanelRow => ({
    id: action.id,
    label: action.name,
    description: action.command,
    startContent: <RunStatusDot action={action} />,
    menuLabel: `${action.name} options`,
    actions: [
      {
        id: "toggle",
        label: runState(action).isRunning ? "Stop action" : "Run action",
        icon: runState(action).isRunning ? Square : Play,
        isInline: true,
        onSelect: () => onToggle(action),
      },
      {
        id: "output",
        label: "Show output",
        icon: SquareTerminal,
        onSelect: () => onOpenOutput(action),
      },
      {
        id: "edit",
        label: "Edit",
        icon: Pencil,
        onSelect: () =>
          setForm({
            id: action.id,
            name: action.name,
            command: action.command,
          }),
      },
      {
        id: "delete",
        label: "Delete",
        icon: Trash2,
        isDestructive: true,
        isSeparated: true,
        onSelect: () => onDelete(action),
      },
    ],
  });

  const addButton = (variant?: "primary") => (
    <Button
      ref={addRef}
      label="Add action"
      size="sm"
      variant={variant}
      icon={<Icon icon={Plus} size="sm" />}
      onClick={startAdd}
    />
  );

  let content: ReactNode;
  if (!hasProject) {
    content = (
      <PanelEmptyState
        icon={Zap}
        title="No project"
        description="Actions belong to a project. This thread has none; ask the agent to attach it to a project to use that project's Actions."
      />
    );
  } else if (isLoading) {
    content = <PanelSkeletonRows />;
  } else if (error && actions.length === 0) {
    content = (
      <PanelErrorState
        title="Couldn't load actions"
        error={error}
        onRetry={onRetry}
      />
    );
  } else if (actions.length === 0) {
    content = (
      <PanelEmptyState
        icon={Zap}
        title="No actions"
        description="Save a command you run often, like a dev server or a test watcher, and start it from here. The agent can start and stop them too."
        action={form ? undefined : addButton("primary")}
      />
    );
  } else {
    content = (
      <PanelRows
        ref={listRef}
        label="Actions"
        rows={actions.map(toRow)}
        onActivate={(id) => {
          const action = actions.find((a) => a.id === id);
          if (action) onOpenOutput(action);
        }}
      />
    );
  }

  // The empty state carries its own Add action button (and the loading and
  // error states have nothing to add to yet), so the footer only shows there
  // once the form is open.
  const footer = form ? (
    <LayoutFooter hasDivider padding={3}>
      <VStack
        // Another Action's Edit starts the form over, focus included.
        key={form.id ?? "new"}
        as="form"
        gap={2}
        onSubmit={(e: FormEvent) => void save(e)}
        onKeyDown={(e: KeyboardEvent) => {
          if (e.key !== "Escape") return;
          e.preventDefault();
          e.stopPropagation();
          closeForm();
        }}
      >
        <TextInput
          label="Name"
          size="sm"
          hasAutoFocus
          value={form.name}
          onChange={(name) => setForm({ ...form, name })}
          placeholder="e.g. dev"
        />
        <TextInput
          label="Command"
          size="sm"
          value={form.command}
          onChange={(command) => setForm({ ...form, command })}
          placeholder="e.g. npm run dev"
        />
        <HStack gap={2} hAlign="end">
          <Button
            variant="ghost"
            size="sm"
            label="Cancel"
            icon={<Icon icon={X} size="sm" />}
            onClick={closeForm}
          />
          <Button
            type="submit"
            variant="primary"
            size="sm"
            label={form.id ? "Save" : "Add"}
            icon={<Icon icon={Check} size="sm" />}
          />
        </HStack>
      </VStack>
    </LayoutFooter>
  ) : actions.length === 0 ? undefined : (
    <LayoutFooter hasDivider padding={3}>
      {addButton()}
    </LayoutFooter>
  );

  return (
    <Layout
      height="fill"
      content={
        <LayoutContent padding={0} isScrollable>
          {content}
        </LayoutContent>
      }
      footer={footer}
    />
  );
}
