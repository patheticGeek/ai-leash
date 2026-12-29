import {
  columnTasks,
  type EpicState,
  epicProgress,
  epicState,
  progressText,
} from "@ai-leash/core/board";
import { formatRelativeAge } from "@ai-leash/core/text";
import type { BoardEpic, BoardTask, EpicPatch } from "@ai-leash/core/types";
import { Button } from "@astryxdesign/core/Button";
import { Dialog, DialogHeader } from "@astryxdesign/core/Dialog";
import { EmptyState } from "@astryxdesign/core/EmptyState";
import { Icon } from "@astryxdesign/core/Icon";
import {
  HStack,
  Layout,
  LayoutContent,
  LayoutFooter,
  StackItem,
  VStack,
} from "@astryxdesign/core/Layout";
import { Text } from "@astryxdesign/core/Text";
import { TextInput } from "@astryxdesign/core/TextInput";
import {
  colorVars,
  radiusVars,
  spacingVars,
} from "@astryxdesign/core/theme/tokens.stylex";
import * as stylex from "@stylexjs/stylex";
import {
  Check,
  ChevronDown,
  ChevronRight,
  CirclePause,
  CirclePlay,
  Eye,
  Palette,
  Pencil,
  Plus,
  Trash2,
} from "lucide-react";
import {
  type FormEvent,
  Fragment,
  type KeyboardEvent,
  type MouseEvent,
  useEffect,
  useRef,
  useState,
} from "react";
import { useUiHost } from "../host";
import { RowFrame } from "../primitives/RowFrame";
import { type RowAction, rowFocusStyles } from "../primitives/rowActions";
import { useDiscardGuard } from "../primitives/useDiscardGuard";
import { type RowProps, useRowList } from "../primitives/useRowList";
import { EpicProgressBar } from "./EpicProgressBar";
import { EpicToken } from "./TaskMeta";
import { EPIC_COLORS } from "./taskColors";

const styles = stylex.create({
  row: {
    cursor: "pointer",
    paddingBlock: spacingVars["--spacing-2"],
    paddingInline: spacingVars["--spacing-2"],
    borderRadius: radiusVars["--radius-element"],
    ":hover": { backgroundColor: colorVars["--color-overlay-hover"] },
  },
  group: { marginBlockStart: spacingVars["--spacing-2"] },
});

// Its title, renamed on blur or Enter; Esc puts the saved one back.
function EpicTitle({
  title: saved,
  onRename,
  onDone,
}: {
  title: string;
  onRename: (title: string) => void;
  // By key (Enter or Esc), focus goes back to the row.
  onDone: (isByKey: boolean) => void;
}) {
  const [title, setTitle] = useState(saved);
  // Set once Enter or Esc has settled it, before the blur that follows.
  const isSettled = useRef(false);
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => {
    field.current?.focus();
    field.current?.select();
  }, []);
  const settle = (isSaved: boolean, isByKey: boolean) => {
    if (isSettled.current) return;
    isSettled.current = true;
    if (isSaved && title.trim() && title !== saved) onRename(title);
    onDone(isByKey);
  };
  return (
    <TextInput
      ref={field}
      label="Epic title"
      isLabelHidden
      size="sm"
      width="100%"
      tabIndex={-1}
      value={title}
      onChange={setTitle}
      onBlur={() => settle(true, false)}
      onKeyDown={(e: KeyboardEvent) => {
        if (e.key === "Enter") {
          e.preventDefault();
          settle(true, true);
        } else if (e.key === "Escape") {
          // Cancel the rename, not the dialog.
          e.preventDefault();
          e.stopPropagation();
          settle(false, true);
        }
      }}
    />
  );
}

// One epic: its name, how far it is and what there is to do about it. Enter
// on the row renames it; the rest is in its menu, and none of the controls is
// a tab stop of its own.
function EpicRow({
  epic,
  tasks,
  rowProps,
  isRenaming,
  onRenamingChange,
  onUpdate,
  onDelete,
  onFinish,
  onShowOnly,
  onNewTask,
  focusRow,
}: {
  epic: BoardEpic;
  tasks: readonly BoardTask[];
  rowProps: RowProps;
  isRenaming: boolean;
  onRenamingChange: (isRenaming: boolean) => void;
  onUpdate: (patch: EpicPatch) => void;
  onDelete: () => void;
  onFinish: (() => Promise<void>) | undefined;
  onShowOnly: () => void;
  onNewTask: () => void;
  focusRow: () => void;
}) {
  const { now } = useUiHost();
  const state = epicState(epic);
  const progress = epicProgress(epic, tasks);
  const canFinish = onFinish && state !== "parked" && progress.review > 0;
  const finishLabel = `Finish ${progress.review} in review…`;
  const park =
    state === "finished"
      ? []
      : [
          {
            id: "park",
            label: state === "parked" ? "Resume" : "Park",
            icon: state === "parked" ? CirclePlay : CirclePause,
            onSelect: () => onUpdate({ isArchived: state !== "parked" }),
          },
        ];
  const actions: RowAction[] = [
    ...(state === "active"
      ? [
          {
            id: "only",
            label: "Show only this epic",
            icon: Eye,
            onSelect: onShowOnly,
          },
        ]
      : []),
    ...(state === "parked"
      ? []
      : [{ id: "new", label: "New task", icon: Plus, onSelect: onNewTask }]),
    ...(canFinish
      ? [
          {
            id: "finish",
            label: finishLabel,
            icon: Check,
            onSelect: () => void onFinish(),
          },
        ]
      : []),
    ...park,
    {
      id: "rename",
      label: "Rename",
      icon: Pencil,
      isSeparated: true,
      // Once the closing menu has put focus back on the row.
      onSelect: () => window.setTimeout(() => onRenamingChange(true), 0),
    },
    {
      id: "colour",
      label: "Colour",
      icon: Palette,
      onSelect: () => {},
      items: EPIC_COLORS.map((c) => ({
        id: c.hex,
        label: c.name,
        icon: c.hex === epic.color.toLowerCase() ? Check : undefined,
        onSelect: () => onUpdate({ color: c.hex }),
      })),
    },
    {
      id: "delete",
      label: "Delete epic",
      icon: Trash2,
      isDestructive: true,
      isSeparated: true,
      onSelect: onDelete,
    },
  ];
  const { lastChangeAt } = epic;
  const age =
    lastChangeAt === undefined
      ? null
      : formatRelativeAge(now() / 1000 - lastChangeAt);
  return (
    <RowFrame
      rowId={epic.id}
      menuLabel="Epic actions"
      actions={actions}
      isMoreAlwaysShown
    >
      {({ actions: more, revealProps }) => (
        <HStack
          {...rowProps}
          {...revealProps}
          gap={3}
          vAlign="center"
          xstyle={[styles.row, rowFocusStyles.ring]}
          // Enter on the row clicks it (`useRowList`); a click on one of its
          // controls is that control's.
          onClick={(e: MouseEvent) => {
            const isOnControl =
              e.target instanceof Element &&
              e.target.closest("button, input, [role='menu']");
            if (!isOnControl) onRenamingChange(true);
          }}
        >
          <StackItem size="fill">
            <VStack gap={1}>
              {isRenaming ? (
                <EpicTitle
                  title={epic.title}
                  onRename={(title) => onUpdate({ title })}
                  onDone={(isByKey) => {
                    onRenamingChange(false);
                    if (isByKey) focusRow();
                  }}
                />
              ) : (
                <HStack>
                  <EpicToken epic={epic} size="md" />
                </HStack>
              )}
              <HStack gap={2} vAlign="center">
                {state !== "finished" && (
                  <EpicProgressBar progress={progress} />
                )}
                <Text type="supporting" color="secondary" maxLines={1}>
                  {progressText(progress)}
                  {age &&
                    ` · changed ${age === "now" ? "just now" : `${age} ago`}`}
                </Text>
              </HStack>
            </VStack>
          </StackItem>
          <HStack
            gap={1}
            vAlign="center"
            aria-hidden
            onMouseDown={keepFocusOnRow}
          >
            {canFinish && (
              <Button
                variant="secondary"
                size="sm"
                tabIndex={-1}
                label={finishLabel}
                tooltip="Finish its tasks in Review"
                clickAction={onFinish}
              />
            )}
            {park.map(({ id, label, icon, onSelect }) => (
              <Button
                key={id}
                variant="ghost"
                size="sm"
                tabIndex={-1}
                label={label}
                icon={<Icon icon={icon} size="sm" />}
                tooltip={
                  state === "parked"
                    ? "Put it and its tasks back on the board"
                    : "Take it and its unfinished tasks off the board for now"
                }
                onClick={onSelect}
              />
            ))}
          </HStack>
          {more}
        </HStack>
      )}
    </RowFrame>
  );
}

// A click on a button acts without taking focus from the row.
const keepFocusOnRow = (e: MouseEvent) => e.preventDefault();

// The epics that aren't on the board, folded under one row.
function GroupRow({
  label,
  hint,
  isOpen,
  rowProps,
  onToggle,
}: {
  label: string;
  hint: string;
  isOpen: boolean;
  rowProps: RowProps;
  onToggle: () => void;
}) {
  return (
    <HStack
      {...rowProps}
      gap={2}
      vAlign="center"
      xstyle={[styles.row, styles.group, rowFocusStyles.ring]}
      onClick={onToggle}
    >
      <Icon
        icon={isOpen ? ChevronDown : ChevronRight}
        size="sm"
        color="secondary"
      />
      <StackItem size="fill">
        <Text type="supporting" color="secondary">
          {label}
        </Text>
      </StackItem>
      <Text type="supporting" color="secondary">
        {hint}
      </Text>
    </HStack>
  );
}

const OFF_BOARD = [
  { state: "parked", name: "Parked", hint: "Off the board" },
  {
    state: "finished",
    name: "Finished",
    hint: "Back when a task is added",
  },
] as const;

export interface EpicsDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  epics: readonly BoardEpic[];
  // The board's, those of parked epics too.
  tasks: readonly BoardTask[];
  // Resolves once it's added, which empties the field.
  onCreate: (title: string) => Promise<void>;
  onUpdate: (epicId: string, patch: EpicPatch) => void;
  onDelete: (epicId: string) => void;
  // Finishes several of an epic's tasks, those in Review. Left out: there's no
  // button for it. Resolves once what can be picked is up.
  onFinishTasks?: (epic: BoardEpic, tasks: BoardTask[]) => Promise<void>;
  // Filters the board by it.
  onShowOnly: (epicId: string) => void;
  onNewTask: (epicId: string) => void;
}

// A board's epics: how far each one is, and which to work on, park or finish.
export default function EpicsDialog({
  open,
  onOpenChange,
  epics,
  tasks,
  onCreate,
  onUpdate,
  onDelete,
  onFinishTasks,
  onShowOnly,
  onNewTask,
}: EpicsDialogProps) {
  const [title, setTitle] = useState("");
  const [renaming, setRenaming] = useState<string | null>(null);
  const [openGroups, setOpenGroups] = useState<ReadonlySet<string>>(
    () => new Set(["parked"]),
  );
  const newEpicRef = useRef<HTMLInputElement>(null);
  // A typed-but-not-added epic is the one edit a dismissal could lose.
  const guard = useDiscardGuard(open, title.trim() !== "", () => {
    setTitle("");
    onOpenChange(false);
  });

  // Those something happened to last come first.
  const byState = (state: EpicState) =>
    epics
      .filter((epic) => epicState(epic) === state)
      .toSorted((a, b) => (b.lastChangeAt ?? 0) - (a.lastChangeAt ?? 0));
  const active = byState("active");
  const groups = OFF_BOARD.map((group) => ({
    ...group,
    epics: byState(group.state),
    isOpen: openGroups.has(group.state),
  })).filter((group) => group.epics.length > 0);

  const setGroupOpen = (state: string, isOpen: boolean) =>
    setOpenGroups((before) => {
      const next = new Set(before);
      if (isOpen) next.add(state);
      else next.delete(state);
      return next;
    });
  const list = useRowList({
    role: "tree",
    selection: "none",
    ids: [
      ...active.map((epic) => epic.id),
      ...groups.flatMap((group) => [
        group.state,
        ...(group.isOpen ? group.epics.map((epic) => epic.id) : []),
      ]),
    ],
    onExpandedChange: setGroupOpen,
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

  const row = (
    epic: BoardEpic,
    index: number,
    all: BoardEpic[],
    level: 1 | 2,
  ) => (
    <EpicRow
      key={epic.id}
      epic={epic}
      tasks={tasks}
      rowProps={list.getRowProps(epic.id, {
        label: epic.title,
        posInSet: index + 1,
        setSize: level === 1 ? all.length + groups.length : all.length,
        level,
        hasMenu: true,
      })}
      isRenaming={renaming === epic.id}
      onRenamingChange={(isRenaming) =>
        setRenaming(isRenaming ? epic.id : null)
      }
      onUpdate={(patch) => onUpdate(epic.id, patch)}
      onDelete={() => onDelete(epic.id)}
      onFinish={
        onFinishTasks &&
        (() =>
          onFinishTasks(
            epic,
            columnTasks(tasks, "review").filter((t) => t.epicId === epic.id),
          ))
      }
      onShowOnly={() => onShowOnly(epic.id)}
      onNewTask={() => onNewTask(epic.id)}
      focusRow={() => list.focusRow(epic.id)}
    />
  );

  return (
    <>
      {guard.confirm}
      <Dialog
        isOpen={open}
        onOpenChange={guard.onOpenChange}
        width={840}
        maxHeight="85dvh"
      >
        <Layout
          header={
            <DialogHeader
              title="Epics"
              subtitle="An epic finishes by itself once its last task is done. Park one to take it off the board for now."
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
                <VStack {...list.listProps} aria-label="Epics" gap={1}>
                  {active.map((epic, i) => row(epic, i, active, 1))}
                  {groups.map((group, i) => (
                    <Fragment key={group.state}>
                      <GroupRow
                        label={`${group.name} · ${group.epics.length}`}
                        hint={group.hint}
                        isOpen={group.isOpen}
                        rowProps={list.getRowProps(group.state, {
                          label: group.name,
                          posInSet: active.length + i + 1,
                          setSize: active.length + groups.length,
                          level: 1,
                          isExpanded: group.isOpen,
                        })}
                        onToggle={() =>
                          setGroupOpen(group.state, !group.isOpen)
                        }
                      />
                      {group.isOpen &&
                        group.epics.map((epic, at) =>
                          row(epic, at, group.epics, 2),
                        )}
                    </Fragment>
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
