// The side panel's Files tab: a search box over the checkout's tree
// (`TreeRows`), or over the matches while there's a query. The owner holds
// what's listed, expanded and changed on disk; this holds what's being typed,
// dragged or confirmed.
//
// Keys, on top of the list's own: F2 renames the focused row, Delete (or
// Backspace) moves it to the trash; both are in the row's menu, with their
// key. A row dragged onto a folder moves there, and onto the composer it's a
// mention.

import { MENTION_DRAG_TYPE, mentionToken } from "@ai-leash/core/text";
import type { GitMarker } from "@ai-leash/core/workspace";
import { AlertDialog } from "@astryxdesign/core/AlertDialog";
import { ContextMenu } from "@astryxdesign/core/ContextMenu";
import { Icon } from "@astryxdesign/core/Icon";
import { IconButton } from "@astryxdesign/core/IconButton";
import { Layout, LayoutContent } from "@astryxdesign/core/Layout";
import { HStack, StackItem, VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { TextInput } from "@astryxdesign/core/TextInput";
import { Tooltip } from "@astryxdesign/core/Tooltip";
import { colorVars, spacingVars } from "@astryxdesign/core/theme/tokens.stylex";
import * as stylex from "@stylexjs/stylex";
import {
  AtSign,
  FilePlus,
  FileText,
  Folder,
  FolderOpen,
  FolderPlus,
  Pencil,
  Search,
  Trash2,
} from "lucide-react";
import {
  type DragEvent,
  type KeyboardEvent,
  type ReactNode,
  useEffect,
  useRef,
  useState,
} from "react";
import { type RowAction, rowMenuItems } from "../primitives/rowActions";
import { rowIdAt } from "../primitives/rowIdAt";
import {
  type TreeRowNode,
  TreeRows,
  type TreeRowTone,
} from "../primitives/TreeRows";
import type { RowListHandle } from "../primitives/useRowList";
import { NameField } from "./NameField";
import { PanelRows } from "./PanelRows";

const toneStyles = stylex.create({
  success: { color: colorVars["--color-text-success"] },
  warning: { color: colorVars["--color-text-warning"] },
  error: { color: colorVars["--color-text-error"] },
  disabled: { color: colorVars["--color-text-disabled"] },
});

const styles = stylex.create({
  root: { minHeight: "100%", paddingBottom: spacingVars["--spacing-8"] },
  rootTrigger: { width: "100%", minHeight: "100%" },
  // A drag would drop into the checkout's own folder.
  dropTarget: {
    backgroundColor: colorVars["--color-background-muted"],
    outlineColor: colorVars["--color-border-emphasized"],
    outlineStyle: "solid",
    outlineWidth: "thin",
    outlineOffset: "-1px",
  },
});

// A row dragged onto a folder moves it there. Separate from
// `MENTION_DRAG_TYPE`, which drops it into the composer.
const MOVE_DRAG_TYPE = "application/x-ai-leash-move";

export interface FileEntry {
  // Its absolute path: the row's id.
  path: string;
  name: string;
  // Its path in the checkout, "/"-separated, a folder's ending in "/": what a
  // mention of it says.
  mentionPath: string;
  isDir: boolean;
  // False for a file the side panel can't show; it still has its menu.
  canOpen: boolean;
  // How a change (or being ignored) tints its name and icon.
  tone?: TreeRowTone;
  // A change's letter at the row's end.
  marker?: GitMarker;
  // A folder's entries; undefined until they're loaded.
  children?: readonly FileEntry[];
}

export interface FileMatch extends FileEntry {
  // The folder it's in, in the checkout; "" at the top.
  folder: string;
}

// What came of a rename or a new item: whether the name field can close (a
// refused name keeps it open, to fix), and where the item is now.
export interface NameOutcome {
  isDone: boolean;
  path?: string;
}

export interface FilesPanelProps {
  rootPath: string;
  entries: readonly FileEntry[];
  expandedPaths: ReadonlySet<string>;
  // Also the time to load a folder's entries.
  onExpandedChange: (path: string, isExpanded: boolean) => void;
  // The file on screen.
  activePath?: string | null;
  query: string;
  onQueryChange: (query: string) => void;
  // What matches the query; null shows the tree, "pending" nothing yet.
  matches: { query: string; files: readonly FileMatch[] } | "pending" | null;
  onOpen: (entry: FileEntry) => void;
  onMention: (entry: FileEntry) => void;
  // Opens the folder an entry is in (or the checkout's) in the file manager.
  onReveal: (entry: FileEntry) => void;
  onRevealRoot: () => void;
  onCreate: (
    parent: string,
    isDir: boolean,
    name: string,
  ) => Promise<NameOutcome>;
  onRename: (entry: FileEntry, name: string) => Promise<NameOutcome>;
  onMove: (path: string, folder: string) => void;
  // To the trash; a folder has been confirmed by then.
  onTrash: (path: string) => void;
  // A move or rename waits for an answer: something by this name is there.
  replaceName?: string | null;
  isReplacing?: boolean;
  onReplace: () => void;
  onCancelReplace: () => void;
}

type Editing =
  | { kind: "rename"; path: string }
  | { kind: "new"; parent: string; isDir: boolean };

// Rows that aren't entries: a folder's "Loading…", "Empty" and new item.
const NOTE = "\0";
const noteId = (parent: string, note: string) => `${parent}${NOTE}${note}`;
const isNote = (id: string) => id.includes(NOTE);

interface Found {
  entry: FileEntry;
  // The folder it's in.
  parent: string;
}

function indexEntries(
  entries: readonly FileEntry[],
  parent: string,
  into = new Map<string, Found>(),
): Map<string, Found> {
  for (const entry of entries) {
    into.set(entry.path, { entry, parent });
    if (entry.children) indexEntries(entry.children, entry.path, into);
  }
  return into;
}

function MarkerLetter({ marker }: { marker: GitMarker }) {
  return (
    <Tooltip content={marker.label} hasHoverIndication={false}>
      <Text
        type="code"
        size="xsm"
        aria-label={marker.label}
        xstyle={toneStyles[marker.tone]}
      >
        {marker.letter}
      </Text>
    </Tooltip>
  );
}

export function FilesPanel({
  rootPath,
  entries,
  expandedPaths,
  onExpandedChange,
  activePath,
  query,
  onQueryChange,
  matches,
  onOpen,
  onMention,
  onReveal,
  onRevealRoot,
  onCreate,
  onRename,
  onMove,
  onTrash,
  replaceName = null,
  isReplacing = false,
  onReplace,
  onCancelReplace,
}: FilesPanelProps) {
  const listRef = useRef<RowListHandle>(null);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [pendingDelete, setPendingDelete] = useState<FileEntry | null>(null);
  // What's being dragged, and the folder it's over.
  const dragged = useRef<string | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  // A renamed or new item takes focus once the listing has it.
  const [awaited, setAwaited] = useState<string | null>(null);

  const isSearching = matches !== null;
  const found = indexEntries(
    matches && matches !== "pending" ? matches.files : entries,
    rootPath,
  );

  const isAwaitedHere = awaited !== null && found.has(awaited);
  useEffect(() => {
    if (!isAwaitedHere || awaited === null) return;
    listRef.current?.focusRow(awaited);
    setAwaited(null);
  }, [isAwaitedHere, awaited]);

  function startNew(parent: string, isDir: boolean) {
    // Shown inside its folder, so that has to be open.
    if (parent !== rootPath && !expandedPaths.has(parent)) {
      onExpandedChange(parent, true);
    }
    setEditing({ kind: "new", parent, isDir });
  }

  function newAtRoot(isDir: boolean) {
    onQueryChange("");
    startNew(rootPath, isDir);
  }

  function settle({ isDone, path }: NameOutcome): boolean {
    if (isDone) {
      setEditing(null);
      if (path) setAwaited(path);
    }
    return isDone;
  }

  // A file goes straight to the trash; a folder asks first.
  function askTrash(entry: FileEntry) {
    if (entry.isDir) setPendingDelete(entry);
    else onTrash(entry.path);
  }

  function entryActions(entry: FileEntry): RowAction[] {
    return [
      ...(entry.isDir
        ? [
            {
              id: "new-file",
              label: "New file",
              icon: FilePlus,
              onSelect: () => startNew(entry.path, false),
            },
            {
              id: "new-folder",
              label: "New folder",
              icon: FolderPlus,
              onSelect: () => startNew(entry.path, true),
            },
          ]
        : []),
      {
        id: "reveal",
        label: "Open containing folder",
        icon: FolderOpen,
        isSeparated: true,
        onSelect: () => onReveal(entry),
      },
      {
        id: "mention",
        label: "Mention in thread",
        icon: AtSign,
        onSelect: () => onMention(entry),
      },
      {
        id: "rename",
        label: "Rename",
        icon: Pencil,
        shortcut: "F2",
        isSeparated: true,
        onSelect: () => setEditing({ kind: "rename", path: entry.path }),
      },
      {
        id: "delete",
        label: "Delete",
        icon: Trash2,
        shortcut: "Delete",
        isDestructive: true,
        onSelect: () => askTrash(entry),
      },
    ];
  }

  const renameField = (entry: FileEntry) =>
    editing?.kind === "rename" && editing.path === entry.path ? (
      <NameField
        initial={entry.name}
        label={`Rename ${entry.name}`}
        onSubmit={async (name) => settle(await onRename(entry, name))}
        onCancel={() => setEditing(null)}
      />
    ) : undefined;

  function newRow(parent: string): TreeRowNode[] {
    if (editing?.kind !== "new" || editing.parent !== parent) return [];
    const { isDir } = editing;
    const label = isDir ? "New folder name" : "New file name";
    return [
      {
        id: noteId(parent, "new"),
        label,
        icon: isDir ? Folder : FileText,
        field: (
          <NameField
            initial=""
            label={label}
            onSubmit={async (name) =>
              settle(await onCreate(parent, isDir, name))
            }
            onCancel={() => setEditing(null)}
          />
        ),
      },
    ];
  }

  function toNode(entry: FileEntry): TreeRowNode {
    const node: TreeRowNode = {
      id: entry.path,
      label: entry.name,
      icon: entry.isDir
        ? expandedPaths.has(entry.path)
          ? FolderOpen
          : Folder
        : FileText,
      tone: entry.tone,
      field: renameField(entry),
      endContent: entry.marker && <MarkerLetter marker={entry.marker} />,
      actions: entryActions(entry),
      isDraggable: true,
      isDropTarget: dropTarget === entry.path,
    };
    if (!entry.isDir) return node;
    const added = newRow(entry.path);
    const note = (id: string, label: string) => ({
      id: noteId(entry.path, id),
      label,
      isDisabled: true,
    });
    node.children = entry.children
      ? entry.children.length + added.length > 0
        ? [...added, ...entry.children.map(toNode)]
        : [note("empty", "Empty")]
      : [...added, note("loading", "Loading…")];
    return node;
  }

  // The folder a drag over `target` would drop into: the row's, or the one
  // a file sits in; outside any row, the checkout's own.
  function folderAt(target: EventTarget): string {
    const id = rowIdAt(target);
    if (id === null) return rootPath;
    if (isNote(id)) return id.slice(0, id.indexOf(NOTE));
    const row = found.get(id);
    if (!row) return rootPath;
    return row.entry.isDir ? id : row.parent;
  }

  // Dropping on itself, inside itself or where it already is does nothing.
  function canDrop(folder: string): boolean {
    const path = dragged.current;
    if (path === null || found.get(path)?.parent === folder) return false;
    for (
      let at: string | undefined = folder;
      at !== undefined;
      at = found.get(at)?.parent
    ) {
      if (at === path) return false;
    }
    return true;
  }

  const dragProps = {
    onDragStart: (e: DragEvent) => {
      const id = rowIdAt(e.target);
      const row = id === null ? undefined : found.get(id);
      if (!row || editing) return;
      const { path, mentionPath } = row.entry;
      e.dataTransfer.setData(MENTION_DRAG_TYPE, mentionPath);
      e.dataTransfer.setData("text/plain", mentionToken(mentionPath));
      e.dataTransfer.effectAllowed = "copy";
      // A match has no folders around it to drop it into.
      if (isSearching) return;
      dragged.current = path;
      e.dataTransfer.setData(MOVE_DRAG_TYPE, path);
      e.dataTransfer.effectAllowed = "copyMove";
    },
    onDragEnd: () => {
      dragged.current = null;
      setDropTarget(null);
    },
    onDragOver: (e: DragEvent) => {
      if (dragged.current === null) return;
      const folder = folderAt(e.target);
      if (canDrop(folder)) {
        e.preventDefault();
        e.dataTransfer.dropEffect = "move";
        setDropTarget(folder);
      } else {
        setDropTarget(null);
      }
    },
    onDragLeave: (e: DragEvent) => {
      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
        setDropTarget(null);
      }
    },
    onDrop: (e: DragEvent) => {
      const path = dragged.current;
      const folder = folderAt(e.target);
      const isAllowed = canDrop(folder);
      dragged.current = null;
      setDropTarget(null);
      if (path === null || !isAllowed) return;
      e.preventDefault();
      onMove(path, folder);
    },
  };

  // F2 and Delete on the focused row. Not while its menu or a name field has
  // the keys.
  function onKeyDown(e: KeyboardEvent) {
    if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
    const row = (e.target as Element).closest<HTMLElement>("[data-row-id]");
    const entry = row?.dataset.rowId
      ? found.get(row.dataset.rowId)?.entry
      : undefined;
    if (!entry) return;
    if (e.key === "F2") {
      e.preventDefault();
      setEditing({ kind: "rename", path: entry.path });
    } else if (e.key === "Delete" || e.key === "Backspace") {
      e.preventDefault();
      askTrash(entry);
    }
  }

  let list: ReactNode;
  if (matches === "pending") {
    list = null;
  } else if (matches && matches.files.length === 0) {
    list = (
      <Text type="supporting" color="secondary">
        No files match “{matches.query}”
      </Text>
    );
  } else if (matches) {
    list = (
      <PanelRows
        ref={listRef}
        label="Matching files"
        menuLabel="File options"
        isInset={false}
        selectedId={activePath}
        rows={matches.files.map((file) => ({
          id: file.path,
          label: file.name,
          title: renameField(file) ?? (
            <Text maxLines={1} xstyle={file.tone && toneStyles[file.tone]}>
              {file.name}
            </Text>
          ),
          description: file.folder || undefined,
          startContent: <Icon icon={FileText} size="sm" color={file.tone} />,
          endContent: file.marker && <MarkerLetter marker={file.marker} />,
          actions: entryActions(file),
          isDraggable: true,
        }))}
        onActivate={(path) => {
          const entry = found.get(path)?.entry;
          if (entry?.canOpen) onOpen(entry);
        }}
      />
    );
  } else {
    list = (
      <TreeRows
        ref={listRef}
        label="Files"
        menuLabel="File options"
        size="sm"
        nodes={[...newRow(rootPath), ...entries.map(toNode)]}
        expandedIds={expandedPaths}
        onExpandedChange={onExpandedChange}
        selectedId={activePath}
        onActivate={(path) => {
          const entry = found.get(path)?.entry;
          if (entry?.isDir) onExpandedChange(path, !expandedPaths.has(path));
          else if (entry?.canOpen) onOpen(entry);
        }}
      />
    );
  }

  return (
    <Layout
      height="fill"
      content={
        <LayoutContent padding={0} isScrollable>
          {/* The empty space's own menu; a row's right-click stops at the
              row. */}
          <ContextMenu
            label="Files actions"
            items={rowMenuItems([
              {
                id: "new-file",
                label: "New file",
                icon: FilePlus,
                onSelect: () => newAtRoot(false),
              },
              {
                id: "new-folder",
                label: "New folder",
                icon: FolderPlus,
                onSelect: () => newAtRoot(true),
              },
              {
                id: "open",
                label: "Open folder",
                icon: FolderOpen,
                isSeparated: true,
                onSelect: onRevealRoot,
              },
            ])}
            menuWidth="auto"
            triggerXstyle={styles.rootTrigger}
          >
            <VStack
              padding={4}
              gap={2}
              xstyle={[
                styles.root,
                dropTarget === rootPath && styles.dropTarget,
              ]}
              {...dragProps}
            >
              <HStack
                gap={1}
                vAlign="center"
                onContextMenu={(e) => e.stopPropagation()}
              >
                <StackItem size="fill">
                  <TextInput
                    label="Search"
                    isLabelHidden
                    size="sm"
                    width="100%"
                    value={query}
                    onChange={onQueryChange}
                    placeholder="Search"
                    startIcon={Search}
                  />
                </StackItem>
                <StackItem>
                  <IconButton
                    variant="ghost"
                    size="sm"
                    label="New file"
                    tooltip="New file"
                    icon={<Icon icon={FilePlus} size="sm" />}
                    onClick={() => newAtRoot(false)}
                  />
                </StackItem>
                <StackItem>
                  <IconButton
                    variant="ghost"
                    size="sm"
                    label="New folder"
                    tooltip="New folder"
                    icon={<Icon icon={FolderPlus} size="sm" />}
                    onClick={() => newAtRoot(true)}
                  />
                </StackItem>
              </HStack>
              <VStack onKeyDown={onKeyDown}>{list}</VStack>
              <AlertDialog
                isOpen={pendingDelete !== null}
                onOpenChange={(isOpen) => {
                  if (!isOpen) setPendingDelete(null);
                }}
                title={`Move “${pendingDelete?.name ?? ""}” to the trash?`}
                description="The folder and everything in it goes to the trash. You can restore it from there."
                actionLabel="Move to trash"
                onAction={() => {
                  setPendingDelete(null);
                  if (pendingDelete) onTrash(pendingDelete.path);
                }}
              />
              <AlertDialog
                isOpen={replaceName !== null}
                onOpenChange={(isOpen) => {
                  if (!isOpen && !isReplacing) onCancelReplace();
                }}
                title={`Replace “${replaceName ?? ""}”?`}
                description="A file or folder with this name is already in the destination folder. The one there goes to the trash."
                actionLabel="Replace"
                isActionLoading={isReplacing}
                onAction={onReplace}
              />
            </VStack>
          </ContextMenu>
        </LayoutContent>
      }
    />
  );
}
