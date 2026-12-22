import {
  MENTION_DRAG_TYPE,
  mentionToken,
  requestMention,
} from "@ai-leash/core/text";
import type { DirEntryInfo } from "@ai-leash/core/types";
import { AlertDialog } from "@astryxdesign/core/AlertDialog";
import type { ContextMenuOption } from "@astryxdesign/core/ContextMenu";
import { ContextMenu } from "@astryxdesign/core/ContextMenu";
import { Icon } from "@astryxdesign/core/Icon";
import { IconButton } from "@astryxdesign/core/IconButton";
import { Layout, LayoutContent } from "@astryxdesign/core/Layout";
import { HStack, StackItem, VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { TextInput } from "@astryxdesign/core/TextInput";
import { useToast } from "@astryxdesign/core/Toast";
import { Tooltip } from "@astryxdesign/core/Tooltip";
import { TreeList, type TreeListItemData } from "@astryxdesign/core/TreeList";
import { colorVars, spacingVars } from "@astryxdesign/core/theme/tokens.stylex";
import * as stylex from "@stylexjs/stylex";
import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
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
  type ReactNode,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { qk } from "../../../data/keys";
import {
  baseName,
  isSameOrUnder,
  parentDir,
  rebasePath,
} from "../../../lib/rebasePath";
import { api, FS_EXISTS_ERROR } from "../../../lib/tauriApi";
import { useActiveCheckoutPath } from "../../../lib/useActiveCheckoutPath";
import { withCleanup } from "../../../lib/withCleanup";
import { useAppStore } from "../../../store";
import {
  type GitStatusIndex,
  type GitTone,
  gitMarker,
  indexGitStatus,
  useGitStatus,
} from "./gitStatus";
import { useFsDir } from "./useFsDir";

// A changed file's marker letter, name and icon, in its status-role tone.
const toneStyles = stylex.create({
  success: { color: colorVars["--color-text-success"] },
  warning: { color: colorVars["--color-text-warning"] },
  error: { color: colorVars["--color-text-error"] },
});
const TONES: Record<GitTone, stylex.StyleXStyles> = toneStyles;

// The folder a drag would drop into: its row, or the whole tab for the root.
const dropStyles = stylex.create({
  target: {
    backgroundColor: colorVars["--color-background-muted"],
    outlineColor: colorVars["--color-border-emphasized"],
    outlineStyle: "solid",
    outlineWidth: "thin",
    outlineOffset: "-1px",
  },
  fill: { flexGrow: 1, minWidth: 0 },
  root: { minHeight: "100%", paddingBottom: spacingVars["--spacing-8"] },
  rootTrigger: { width: "100%", minHeight: "100%" },
});

// A tree row dragged onto a folder moves it there. Separate from
// `MENTION_DRAG_TYPE`, which drops it into the composer.
const MOVE_DRAG_TYPE = "application/x-ai-leash-move";

type Editing =
  | { kind: "rename"; path: string }
  | { kind: "new"; parent: string; isDir: boolean };

// How a row's name and icon are tinted: a changed file (or untracked
// folder) in its change's tone, an ignored path greyed out ("disabled").
type RowTone = GitTone | "disabled";

function rowTone(git: GitStatusIndex, path: string): RowTone | undefined {
  if (git.isIgnored(path)) return "disabled";
  const status = git.fileStatus(path);
  if (status) return gitMarker(status).tone;
  // A folder holding changes takes the same tone as its dot.
  return git.folderTone(path) ?? undefined;
}

// A row's git marker at its end: the change's letter (with its name, and
// whether it's staged, on hover). An untracked folder (or one inside it)
// gets it like a file; a folder that only holds changes has no marker, its
// tinted name and icon (`rowTone`) say so.
function gitEndContent(git: GitStatusIndex, path: string): ReactNode {
  const status = git.fileStatus(path);
  if (!status) return undefined;
  const marker = gitMarker(status);
  return (
    <Tooltip content={marker.label} hasHoverIndication={false}>
      <Text
        type="code"
        size="xsm"
        aria-label={marker.label}
        xstyle={TONES[marker.tone]}
      >
        {marker.letter}
      </Text>
    </Tooltip>
  );
}

// The name typed in place of a row's label: Enter saves, Esc cancels, and
// leaving the field saves too (cancels when empty), like VS Code. Keys and
// clicks stop here so the tree's own handling (type-ahead, toggling the
// row) doesn't take them.
function NameInput({
  initial,
  label,
  onSubmit,
  onCancel,
}: {
  initial: string;
  label: string;
  onSubmit: (name: string) => Promise<boolean>;
  onCancel: () => void;
}) {
  const [value, setValue] = useState(initial);
  const inputRef = useRef<HTMLInputElement>(null);
  const settled = useRef(false);

  useEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    input.focus();
    // Select the name without its extension.
    const dot = initial.lastIndexOf(".");
    input.setSelectionRange(0, dot > 0 ? dot : initial.length);
  }, [initial]);

  async function submit() {
    if (settled.current) return;
    const name = value.trim();
    if (name === "" || name === initial) {
      settled.current = true;
      onCancel();
      return;
    }
    settled.current = true;
    // A refused name keeps the field open to fix it.
    if (!(await onSubmit(name))) {
      settled.current = false;
      inputRef.current?.focus();
    }
  }

  return (
    <HStack
      as="span"
      xstyle={dropStyles.fill}
      onClick={(e: React.MouseEvent) => e.stopPropagation()}
      onContextMenu={(e) => e.stopPropagation()}
    >
      <TextInput
        ref={inputRef}
        label={label}
        isLabelHidden
        size="sm"
        value={value}
        onChange={setValue}
        onBlur={() => void submit()}
        onKeyDown={(e) => {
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

// A row's label is draggable onto the thread composer (`useMentionPicker`
// reads `MENTION_DRAG_TYPE` on drop). `rel` is checkout-relative, folders
// ending in "/". The same drag moves the row onto a folder.
// `tone`: see `rowTone` (ignored paths stay browsable, just greyed out).
function RowLabel({
  text,
  rel,
  tone,
}: {
  text: string;
  rel: string;
  tone?: RowTone;
}) {
  return (
    <HStack
      as="span"
      draggable
      xstyle={dropStyles.fill}
      onDragStart={(e: DragEvent) => {
        e.dataTransfer.setData(MENTION_DRAG_TYPE, rel);
        e.dataTransfer.setData("text/plain", mentionToken(rel));
        e.dataTransfer.effectAllowed = "copy";
      }}
    >
      <Text
        maxLines={1}
        color={tone === "disabled" ? "disabled" : undefined}
        xstyle={tone && tone !== "disabled" ? TONES[tone] : undefined}
      >
        {text}
      </Text>
    </HStack>
  );
}

function relativePath(checkoutPath: string, path: string): string {
  return path.startsWith(checkoutPath)
    ? path
        .slice(checkoutPath.length)
        .replace(/^[/\\]/, "")
        .replace(/\\/g, "/")
    : path;
}

// Placed as an unloaded folder's only child. `TreeList` keeps expansion to
// itself and only renders a row's children while it's expanded, so this
// mounting *is* the folder being opened: it asks for the listing then.
function LoadOnMount({
  path,
  onLoad,
}: {
  path: string;
  onLoad: (path: string) => void;
}) {
  useEffect(() => onLoad(path), [path, onLoad]);
  return (
    <Text type="supporting" color="secondary">
      Loading…
    </Text>
  );
}

function relativeDir(checkoutPath: string, path: string): string {
  const rel = path.startsWith(checkoutPath)
    ? path.slice(checkoutPath.length).replace(/^[/\\]/, "")
    : path;
  const cut = Math.max(rel.lastIndexOf("/"), rel.lastIndexOf("\\"));
  return cut > 0 ? rel.slice(0, cut) : "";
}

function Files({ checkoutPath }: { checkoutPath: string }) {
  const openFile = useAppStore((s) => s.openFile);
  const activePath = useAppStore((s) => s.activePath);
  const [query, setQuery] = useState("");
  const [debounced, setDebounced] = useState("");
  // Folders opened at least once — their listings stay loaded (and kept
  // fresh by `useFsChangeInvalidator`) while they're collapsed again.
  const [opened, setOpened] = useState<string[]>([]);

  const queryClient = useQueryClient();
  const showToast = useToast();
  const followMovedPath = useAppStore((s) => s.followMovedPath);
  const handleDeletedPath = useAppStore((s) => s.handleDeletedPath);
  const [editing, setEditing] = useState<Editing | null>(null);
  // The folder a drag is over (`checkoutPath` for the root).
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<string | null>(null);
  const [pendingReplace, setPendingReplace] = useState<
    | { kind: "move"; path: string; dest: string }
    | { kind: "rename"; path: string; name: string }
    | null
  >(null);
  const [replacing, setReplacing] = useState(false);
  const [contextEntry, setContextEntry] = useState<DirEntryInfo | null>(null);
  const dragged = useRef<string | null>(null);

  useEffect(() => {
    const id = setTimeout(() => setDebounced(query.trim()), 150);
    return () => clearTimeout(id);
  }, [query]);

  const onLoad = useCallback(
    (path: string) =>
      setOpened((prev) => (prev.includes(path) ? prev : [...prev, path])),
    [],
  );

  // A new item goes inside an open folder: open it when it's still shut.
  useEffect(() => {
    if (editing?.kind !== "new" || editing.parent === checkoutPath) return;
    const row = document.querySelector(
      `[data-tree-id="${CSS.escape(editing.parent)}"]`,
    );
    if (row?.getAttribute("aria-expanded") === "false") {
      row.querySelector<HTMLElement>("[data-tree-toggle]")?.click();
    }
  }, [editing, checkoutPath]);

  function fail(action: string, e: unknown) {
    showToast({ type: "error", body: `Couldn't ${action}: ${String(e)}` });
  }

  function refresh() {
    void queryClient.invalidateQueries({ queryKey: qk.fsDirs });
    void queryClient.invalidateQueries({
      queryKey: qk.gitStatus(checkoutPath),
    });
  }

  function afterMove(from: string, to: string) {
    followMovedPath(from, to);
    setOpened((prev) => prev.map((p) => rebasePath(p, from, to) ?? p));
    refresh();
  }

  function canReplace(target: string): boolean {
    const hasUnsaved = useAppStore
      .getState()
      .openFiles.some((file) => file.dirty && isSameOrUnder(file.path, target));
    if (hasUnsaved) {
      fail(
        "replace",
        "The destination has unsaved changes. Save or close it first.",
      );
    }
    return !hasUnsaved;
  }

  async function rename(
    path: string,
    name: string,
    replace = false,
  ): Promise<boolean> {
    const target = `${path.slice(0, path.length - baseName(path).length)}${name}`;
    if (replace && !canReplace(target)) return false;
    try {
      const newPath = await api.renamePath(checkoutPath, path, name, replace);
      if (replace) handleDeletedPath(target);
      afterMove(path, newPath);
      setEditing(null);
      return true;
    } catch (e) {
      if (String(e).startsWith(FS_EXISTS_ERROR) && !replace) {
        setEditing(null);
        setPendingReplace({ kind: "rename", path, name });
        return true;
      }
      fail("rename", e);
      return false;
    }
  }

  async function create(
    parent: string,
    isDir: boolean,
    name: string,
  ): Promise<boolean> {
    const make = isDir ? api.createDir : api.createFile;
    let path: string;
    try {
      path = await make(checkoutPath, parent, name);
    } catch (e) {
      fail(isDir ? "create the folder" : "create the file", e);
      return false;
    }
    setEditing(null);
    refresh();
    if (!isDir) void openFile(path, baseName(path));
    return true;
  }

  async function move(path: string, dest: string, replace = false) {
    const separator = dest.includes("\\") && !dest.includes("/") ? "\\" : "/";
    const target = `${dest}${dest.endsWith("/") || dest.endsWith("\\") ? "" : separator}${baseName(path)}`;
    if (replace && !canReplace(target)) return;
    try {
      const newPath = await api.movePath(checkoutPath, path, dest, replace);
      if (replace) handleDeletedPath(target);
      afterMove(path, newPath);
    } catch (e) {
      if (String(e).startsWith(FS_EXISTS_ERROR) && !replace) {
        setPendingReplace({ kind: "move", path, dest });
      } else {
        fail("move", e);
      }
    }
  }

  async function confirmReplace() {
    const pending = pendingReplace;
    if (!pending || replacing) return;
    setReplacing(true);
    await withCleanup(
      async () => {
        if (pending.kind === "move") {
          await move(pending.path, pending.dest, true);
        } else {
          await rename(pending.path, pending.name, true);
        }
      },
      () => {
        setReplacing(false);
        setPendingReplace(null);
      },
    );
  }

  async function trash(path: string) {
    try {
      await api.deletePaths(checkoutPath, [path]);
      handleDeletedPath(path);
      refresh();
    } catch (e) {
      fail("delete", e);
    }
  }

  // A file goes straight to the trash; a folder asks first.
  function askDelete(path: string, isDir: boolean) {
    if (isDir) setPendingDelete(path);
    else void trash(path);
  }

  function createAtRoot(isDir: boolean) {
    setQuery("");
    setDebounced("");
    setEditing({ kind: "new", parent: checkoutPath, isDir });
  }

  const rootCreateItems: ContextMenuOption[] = [
    {
      label: "New file",
      icon: <FilePlus size={14} />,
      onClick: () => createAtRoot(false),
    },
    {
      label: "New folder",
      icon: <FolderPlus size={14} />,
      onClick: () => createAtRoot(true),
    },
    { type: "divider" },
    {
      label: "Open folder",
      icon: <FolderOpen size={14} />,
      onClick: () => {
        void api
          .openCheckoutFolder(checkoutPath)
          .catch((e) => fail("open the folder", e));
      },
    },
  ];

  function menuItems(entry: DirEntryInfo, rel: string): ContextMenuOption[] {
    const create = (isDir: boolean) => () =>
      setEditing({ kind: "new", parent: entry.path, isDir });
    return [
      ...(entry.isDir
        ? [
            {
              label: "New file",
              icon: <FilePlus size={14} />,
              onClick: create(false),
            },
            {
              label: "New folder",
              icon: <FolderPlus size={14} />,
              onClick: create(true),
            },
            { type: "divider" as const },
          ]
        : []),
      {
        label: "Open containing folder",
        icon: <FolderOpen size={14} />,
        onClick: () => {
          void api
            .revealCheckoutEntry(checkoutPath, entry.path)
            .catch((e) => fail("open the containing folder", e));
        },
      },
      {
        label: "Mention in thread",
        icon: <AtSign size={14} />,
        onClick: () => requestMention(rel),
      },
      { type: "divider" as const },
      {
        label: "Rename",
        icon: <Pencil size={14} />,
        endContent: (
          <Text type="supporting" color="secondary">
            F2
          </Text>
        ),
        onClick: () => setEditing({ kind: "rename", path: entry.path }),
      },
      {
        label: "Delete",
        icon: <Trash2 size={14} />,
        variant: "destructive" as const,
        onClick: () => askDelete(entry.path, entry.isDir),
      },
    ];
  }

  // Drags, handled once for the whole tab: a row's folder (or the folder a
  // file sits in) is the target, outside any row the root.
  function rowOf(target: EventTarget): HTMLElement | null {
    return (target as HTMLElement).closest?.("[data-tree-id]") ?? null;
  }

  function targetOf(target: EventTarget): string {
    const row = rowOf(target);
    const id = row?.dataset.treeId;
    if (!row || !id) return checkoutPath;
    const marker = id.indexOf("\0");
    if (marker >= 0) return id.slice(0, marker);
    return row.hasAttribute("aria-expanded") ? id : parentDir(id);
  }

  // Dropping on itself, inside itself or where it already is does nothing.
  function canDrop(dest: string): boolean {
    const path = dragged.current;
    return (
      path !== null && !isSameOrUnder(dest, path) && parentDir(path) !== dest
    );
  }

  const dragProps = debounced
    ? {}
    : {
        onDragStart: (e: DragEvent) => {
          const id = rowOf(e.target)?.dataset.treeId;
          if (!id || id.includes("\0") || editing) return;
          dragged.current = id;
          e.dataTransfer.setData(MOVE_DRAG_TYPE, id);
          e.dataTransfer.effectAllowed = "copyMove";
        },
        onDragEnd: () => {
          dragged.current = null;
          setDropTarget(null);
        },
        onDragOver: (e: DragEvent) => {
          if (!dragged.current) return;
          const dest = targetOf(e.target);
          if (canDrop(dest)) {
            e.preventDefault();
            e.dataTransfer.dropEffect = "move";
            setDropTarget(dest);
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
          const dest = targetOf(e.target);
          setDropTarget(null);
          if (!path || !canDrop(dest)) return;
          e.preventDefault();
          dragged.current = null;
          void move(path, dest);
        },
        onKeyDown: (e: React.KeyboardEvent) => {
          if (editing || (e.target as HTMLElement).tagName === "INPUT") return;
          const row = rowOf(e.target);
          const id = row?.dataset.treeId;
          if (!row || !id || id.includes("\0")) return;
          if (e.key === "F2") {
            e.preventDefault();
            setEditing({ kind: "rename", path: id });
          } else if (e.key === "Delete" || e.key === "Backspace") {
            e.preventDefault();
            askDelete(id, row.hasAttribute("aria-expanded"));
          }
        },
      };

  const { data: rootEntries } = useFsDir(checkoutPath);
  const listings = useQueries({
    queries: opened.map((path) => ({
      queryKey: qk.fsDir(checkoutPath, path),
      queryFn: () => api.listDir(checkoutPath, path),
    })),
  });
  const loaded = new Map<string, DirEntryInfo[]>();
  opened.forEach((path, i) => {
    const data = listings[i]?.data;
    if (data) loaded.set(path, data);
  });

  const { data: gitStatus } = useGitStatus(checkoutPath);
  const git = indexGitStatus(gitStatus);

  const search = useQuery({
    queryKey: qk.fileSearch(checkoutPath, debounced),
    queryFn: () => api.searchFiles(checkoutPath, debounced),
    enabled: debounced !== "",
  });

  function selectContextEntry(target: EventTarget) {
    const id = rowOf(target)?.dataset.treeId;
    const entries = [
      ...(rootEntries ?? []),
      ...[...loaded.values()].flat(),
      ...(search.data ?? []),
    ];
    setContextEntry(entries.find((entry) => entry.path === id) ?? null);
  }

  function labelFor(entry: DirEntryInfo, rel: string, tone?: RowTone) {
    if (editing?.kind === "rename" && editing.path === entry.path) {
      return (
        <NameInput
          initial={entry.name}
          label={`Rename ${entry.name}`}
          onSubmit={(name) => rename(entry.path, name)}
          onCancel={() => setEditing(null)}
        />
      );
    }
    return <RowLabel text={entry.name} rel={rel} tone={tone} />;
  }

  function newItem(parent: string): TreeListItemData[] {
    if (editing?.kind !== "new" || editing.parent !== parent) return [];
    const isDir = editing.isDir;
    return [
      {
        id: `${parent}\0new`,
        label: (
          <NameInput
            initial=""
            label={isDir ? "New folder name" : "New file name"}
            onSubmit={(name) => create(parent, isDir, name)}
            onCancel={() => setEditing(null)}
          />
        ),
        startContent: <Icon icon={isDir ? Folder : FileText} size="xsm" />,
      },
    ];
  }

  function fileItem(entry: DirEntryInfo, description?: string) {
    const tone = rowTone(git, entry.path);
    return {
      id: entry.path,
      label: labelFor(entry, relativePath(checkoutPath, entry.path), tone),
      description,
      startContent: <Icon icon={FileText} size="xsm" color={tone} />,
      endContent: gitEndContent(git, entry.path),
      isSelected: entry.path === activePath,
      // A file the side panel can't open (a binary that isn't an image or
      // PDF) gets no click: TreeList then draws it as a plain row, with no
      // pointer or hover fill. Its menu (Mention in thread) still works.
      onClick: entry.canOpen
        ? () => openFile(entry.path, entry.name)
        : undefined,
    } satisfies TreeListItemData;
  }

  function toItem(entry: DirEntryInfo): TreeListItemData {
    if (!entry.isDir) return fileItem(entry);
    const entries = loaded.get(entry.path);
    let children: TreeListItemData[];
    const added = newItem(entry.path);
    if (!entries) {
      children = [
        ...added,
        {
          id: `${entry.path}\0loading`,
          label: <LoadOnMount path={entry.path} onLoad={onLoad} />,
        },
      ];
    } else if (entries.length === 0 && added.length > 0) {
      children = added;
    } else if (entries.length === 0) {
      children = [
        {
          id: `${entry.path}\0empty`,
          label: (
            <Text type="supporting" color="secondary">
              Empty
            </Text>
          ),
          isDisabled: true,
        },
      ];
    } else {
      children = [...added, ...entries.map(toItem)];
    }
    const tone = rowTone(git, entry.path);
    return {
      id: entry.path,
      label: labelFor(
        entry,
        `${relativePath(checkoutPath, entry.path)}/`,
        tone,
      ),
      startContent: <Icon icon={Folder} size="xsm" color={tone} />,
      endContent: gitEndContent(git, entry.path),
      xstyle: dropTarget === entry.path ? dropStyles.target : undefined,
      children,
    };
  }

  let tree: ReactNode;
  if (debounced) {
    const results = search.data ?? [];
    tree = search.isPending ? null : results.length === 0 ? (
      <Text type="supporting" color="secondary">
        No files match “{debounced}”
      </Text>
    ) : (
      <TreeList
        density="compact"
        variant="noGuides"
        items={results.map((entry) =>
          fileItem(entry, relativeDir(checkoutPath, entry.path) || undefined),
        )}
      />
    );
  } else {
    tree = (
      <TreeList
        density="compact"
        items={[...newItem(checkoutPath), ...(rootEntries ?? []).map(toItem)]}
      />
    );
  }

  const pendingName = pendingDelete ? baseName(pendingDelete) : "";
  const replaceName = pendingReplace
    ? pendingReplace.kind === "rename"
      ? pendingReplace.name
      : baseName(pendingReplace.path)
    : "";

  return (
    <ContextMenu
      label="Files actions"
      items={
        contextEntry
          ? menuItems(
              contextEntry,
              `${relativePath(checkoutPath, contextEntry.path)}${contextEntry.isDir ? "/" : ""}`,
            )
          : rootCreateItems
      }
      menuWidth="auto"
      triggerXstyle={dropStyles.rootTrigger}
      onContextMenuCapture={(e) => selectContextEntry(e.target)}
      onTouchStartCapture={(e) => selectContextEntry(e.target)}
    >
      <VStack
        padding={4}
        gap={2}
        xstyle={[
          dropStyles.root,
          dropTarget === checkoutPath && dropStyles.target,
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
              onChange={setQuery}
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
              onClick={() => createAtRoot(false)}
            />
          </StackItem>
          <StackItem>
            <IconButton
              variant="ghost"
              size="sm"
              label="New folder"
              tooltip="New folder"
              icon={<Icon icon={FolderPlus} size="sm" />}
              onClick={() => createAtRoot(true)}
            />
          </StackItem>
        </HStack>
        {tree}
        <AlertDialog
          isOpen={pendingDelete !== null}
          onOpenChange={(open) => {
            if (!open) setPendingDelete(null);
          }}
          title={`Move “${pendingName}” to the trash?`}
          description="The folder and everything in it goes to the trash. You can restore it from there."
          actionLabel="Move to trash"
          onAction={() => {
            const path = pendingDelete;
            setPendingDelete(null);
            if (path) void trash(path);
          }}
        />
        <AlertDialog
          isOpen={pendingReplace !== null}
          onOpenChange={(open) => {
            if (!open && !replacing) setPendingReplace(null);
          }}
          title={`Replace “${replaceName}”?`}
          description="A file or folder with this name is already in the destination folder. The one there goes to the trash."
          actionLabel="Replace"
          isActionLoading={replacing}
          onAction={() => void confirmReplace()}
        />
      </VStack>
    </ContextMenu>
  );
}

// The side panel's Files tab: the ide template's explorer — a search box
// over a compact `TreeList`. The tree follows whichever checkout the focused
// thread is pinned to (primary or worktree), not just whichever
// project is globally "open" — see `commands.rs`'s `list_dir` doc comment.
// Search matches paths across the whole checkout (`search_files`), not just
// the folders opened so far. Rows carry their git status (`gitStatus.ts`):
// a tinted letter per changed file, a dot on folders holding changes, and
// ignored paths greyed out.
export default function FileTree() {
  const checkoutPath = useActiveCheckoutPath();
  return (
    <Layout
      height="fill"
      content={
        <LayoutContent padding={0} isScrollable>
          {/* Keyed so a different checkout starts with every folder shut. */}
          {checkoutPath && (
            <Files key={checkoutPath} checkoutPath={checkoutPath} />
          )}
        </LayoutContent>
      }
    />
  );
}
