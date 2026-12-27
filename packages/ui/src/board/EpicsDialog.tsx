import type { BoardEpic, EpicPatch } from "@ai-leash/core/types";
import { Button } from "@astryxdesign/core/Button";
import { Dialog, DialogHeader } from "@astryxdesign/core/Dialog";
import { EmptyState } from "@astryxdesign/core/EmptyState";
import { Icon } from "@astryxdesign/core/Icon";
import { IconButton } from "@astryxdesign/core/IconButton";
import {
  HStack,
  Layout,
  LayoutContent,
  LayoutFooter,
  StackItem,
  VStack,
} from "@astryxdesign/core/Layout";
import { Selector } from "@astryxdesign/core/Selector";
import { Text } from "@astryxdesign/core/Text";
import { TextInput } from "@astryxdesign/core/TextInput";
import { Token } from "@astryxdesign/core/Token";
import {
  Archive,
  ArchiveRestore,
  Palette,
  Pencil,
  Plus,
  Trash2,
} from "lucide-react";
import {
  type FormEvent,
  type KeyboardEvent,
  type MouseEvent,
  type Ref,
  useEffect,
  useRef,
  useState,
} from "react";
import { RowFrame } from "../primitives/RowFrame";
import { type RowAction, rowFocusStyles } from "../primitives/rowActions";
import { useDiscardGuard } from "../primitives/useDiscardGuard";
import { type RowProps, useRowList } from "../primitives/useRowList";
import { EPIC_COLORS, hexTokenColor } from "./taskColors";

const COLOR_OPTIONS = EPIC_COLORS.map((c) => ({
  value: c.hex,
  label: c.name,
}));

function colorSwatch(hex: string) {
  const name = EPIC_COLORS.find((c) => c.hex === hex)?.name ?? "Colour";
  return <Token size="sm" label={name} color={hexTokenColor(hex)} />;
}

// Astryx's Selector is always a tab stop; in a row it isn't one (the row's
// menu has the colours).
function skipTabStop(trigger: HTMLButtonElement | null) {
  trigger?.setAttribute("tabindex", "-1");
}

// Its title, renamed on blur or Enter; Esc puts the saved one back.
function EpicTitle({
  title: saved,
  onRename,
  onDone,
  ref,
}: {
  title: string;
  onRename: (title: string) => void;
  // Enter or Esc: focus goes back to the row.
  onDone: () => void;
  ref: Ref<HTMLInputElement>;
}) {
  const [title, setTitle] = useState(saved);
  const isCancelled = useRef(false);
  return (
    <TextInput
      ref={ref}
      label="Epic title"
      isLabelHidden
      size="sm"
      width="100%"
      tabIndex={-1}
      value={title}
      onChange={setTitle}
      onBlur={() => {
        if (!isCancelled.current && title.trim() && title !== saved) {
          onRename(title);
        } else {
          setTitle(saved);
        }
        isCancelled.current = false;
      }}
      onKeyDown={(e: KeyboardEvent) => {
        if (e.key === "Enter") {
          e.preventDefault();
          onDone();
        } else if (e.key === "Escape") {
          // Cancel the rename, not the dialog.
          e.preventDefault();
          e.stopPropagation();
          isCancelled.current = true;
          onDone();
        }
      }}
    />
  );
}

// One epic: its colour (a tinted Token, as the board shows epics), its
// title, archive and delete. Enter on the row edits the title; the rest is
// in its menu, and none of the controls is a tab stop of its own.
function EpicRow({
  epic,
  rowProps,
  onUpdate,
  onDelete,
  focusRow,
}: {
  epic: BoardEpic;
  rowProps: RowProps;
  onUpdate: (patch: EpicPatch) => void;
  onDelete: () => void;
  focusRow: () => void;
}) {
  const titleRef = useRef<HTMLInputElement>(null);
  const color = epic.color.toLowerCase();
  const editTitle = () => {
    titleRef.current?.focus();
    titleRef.current?.select();
  };
  // Shown at rest, so they aren't `RowFrame`'s own (those show on hover).
  const buttons = [
    {
      id: "archive",
      label: epic.isArchived ? "Unarchive" : "Archive",
      tooltip: epic.isArchived
        ? "Unarchive"
        : "Archive (can't be picked for new tasks)",
      icon: epic.isArchived ? ArchiveRestore : Archive,
      onSelect: () => onUpdate({ isArchived: !epic.isArchived }),
    },
    {
      id: "delete",
      label: "Delete epic",
      tooltip: "Delete epic (its tasks stay, ungrouped)",
      icon: Trash2,
      onSelect: onDelete,
    },
  ];
  const actions: RowAction[] = [
    {
      id: "rename",
      label: "Rename",
      icon: Pencil,
      // Once the closing menu has put focus back on the row.
      onSelect: () => window.setTimeout(editTitle, 0),
    },
    {
      id: "colour",
      label: "Colour",
      icon: Palette,
      onSelect: () => {},
      items: EPIC_COLORS.map((c) => ({
        id: c.hex,
        label: c.name,
        onSelect: () => onUpdate({ color: c.hex }),
      })),
    },
    ...buttons.map(({ id, label, icon, onSelect }) => ({
      id,
      label,
      icon,
      onSelect,
      isDestructive: id === "delete",
      isSeparated: id === "delete",
    })),
  ];
  return (
    <RowFrame rowId={epic.id} menuLabel="Epic actions" actions={actions}>
      {() => (
        <HStack
          {...rowProps}
          gap={2}
          vAlign="center"
          xstyle={rowFocusStyles.ring}
          // Enter on the row clicks it (`useRowList`); a click on one of its
          // controls is that control's.
          onClick={(e: MouseEvent) => {
            if (e.target === e.currentTarget) editTitle();
          }}
        >
          <Selector
            ref={skipTabStop}
            label="Colour"
            isLabelHidden
            variant="ghost"
            size="sm"
            value={
              COLOR_OPTIONS.some((o) => o.value === color) ? color : undefined
            }
            placeholder="Colour"
            onChange={(hex) => onUpdate({ color: hex })}
            options={COLOR_OPTIONS}
            renderValue={(o) => colorSwatch(o.value)}
            renderOption={(o) => colorSwatch(o.value)}
          />
          <StackItem size="fill">
            <EpicTitle
              key={epic.title}
              ref={titleRef}
              title={epic.title}
              onRename={(title) => onUpdate({ title })}
              onDone={focusRow}
            />
          </StackItem>
          {epic.isArchived && (
            <Text type="supporting" color="secondary">
              Archived
            </Text>
          )}
          <HStack gap={2} vAlign="center" aria-hidden>
            {buttons.map(({ id, label, tooltip, icon, onSelect }) => (
              <IconButton
                key={id}
                variant="ghost"
                size="sm"
                tabIndex={-1}
                label={label}
                tooltip={tooltip}
                icon={<Icon icon={icon} size="sm" />}
                onClick={onSelect}
              />
            ))}
          </HStack>
        </HStack>
      )}
    </RowFrame>
  );
}

export interface EpicsDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  epics: BoardEpic[];
  // Resolves once it's added, which empties the field.
  onCreate: (title: string) => Promise<void>;
  onUpdate: (epicId: string, patch: EpicPatch) => void;
  onDelete: (epicId: string) => void;
}

// Lists, renames, recolours, archives and deletes a board's epics.
export default function EpicsDialog({
  open,
  onOpenChange,
  epics,
  onCreate,
  onUpdate,
  onDelete,
}: EpicsDialogProps) {
  const [title, setTitle] = useState("");
  const newEpicRef = useRef<HTMLInputElement>(null);
  // A typed-but-not-added epic is the one edit a dismissal could lose.
  const guard = useDiscardGuard(open, title.trim() !== "", () => {
    setTitle("");
    onOpenChange(false);
  });
  const list = useRowList({
    ids: epics.map((epic) => epic.id),
    selection: "none",
  });

  // The last epic deleted takes the list with it: focus goes to the field
  // that adds one.
  const isEmpty = epics.length === 0;
  const hadEpics = useRef(!isEmpty);
  useEffect(() => {
    if (open && isEmpty && hadEpics.current) newEpicRef.current?.focus();
    hadEpics.current = !isEmpty;
  }, [open, isEmpty]);

  async function add(e: FormEvent) {
    e.preventDefault();
    if (!title.trim()) return;
    await onCreate(title);
    setTitle("");
  }

  return (
    <>
      {guard.confirm}
      <Dialog isOpen={open} onOpenChange={guard.onOpenChange} width={576}>
        <Layout
          header={
            <DialogHeader
              title="Epics"
              subtitle="Group related tasks. Deleting an epic keeps its tasks."
              onOpenChange={onOpenChange}
            />
          }
          content={
            <LayoutContent>
              {isEmpty ? (
                <EmptyState
                  isCompact
                  title="No epics yet"
                  description="Add one below, then pick it on a task."
                />
              ) : (
                <VStack {...list.listProps} aria-label="Epics" gap={2}>
                  {epics.map((epic, index) => (
                    <EpicRow
                      key={epic.id}
                      epic={epic}
                      rowProps={list.getRowProps(epic.id, {
                        label: epic.title,
                        posInSet: index + 1,
                        setSize: epics.length,
                        hasMenu: true,
                      })}
                      onUpdate={(patch) => onUpdate(epic.id, patch)}
                      onDelete={() => onDelete(epic.id)}
                      focusRow={() => list.focusRow(epic.id)}
                    />
                  ))}
                </VStack>
              )}
            </LayoutContent>
          }
          footer={
            <LayoutFooter>
              <HStack as="form" gap={2} vAlign="center" onSubmit={add}>
                <StackItem size="fill">
                  <TextInput
                    ref={newEpicRef}
                    label="New epic"
                    isLabelHidden
                    width="100%"
                    value={title}
                    onChange={setTitle}
                    placeholder="New epic"
                  />
                </StackItem>
                <Button
                  type="submit"
                  variant="primary"
                  label="Add epic"
                  icon={<Icon icon={Plus} size="sm" />}
                  isDisabled={!title.trim()}
                />
              </HStack>
            </LayoutFooter>
          }
        />
      </Dialog>
    </>
  );
}
