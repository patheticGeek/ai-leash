import { Icon } from "@astryxdesign/core/Icon";
import { Item } from "@astryxdesign/core/Item";
import { HStack, VStack } from "@astryxdesign/core/Stack";
import { spacingVars } from "@astryxdesign/core/theme/tokens.stylex";
import * as stylex from "@stylexjs/stylex";
import {
  ChevronDown,
  ChevronRight,
  FileText,
  Folder,
  FolderOpen,
} from "lucide-react";
import { type FileEntry, FileName, MarkerLetter } from "../panels/fileRows";
import { rowFocusStyles } from "../primitives/rowActions";
import {
  isEchoOfKeyboardMenu,
  type RowProps,
  useRowList,
} from "../primitives/useRowList";
import { PhoneNote } from "./PhoneRows";
import { phoneRow } from "./phoneRowStyles";

const styles = stylex.create({
  // How deep it is, in steps of an icon and a bit.
  depth: (depth: number) => ({
    paddingInlineStart: `calc(${spacingVars["--spacing-4"]} + ${depth} * ${spacingVars["--spacing-5"]})`,
  }),
});

interface EntryRow {
  entry: FileEntry;
  depth: number;
  position: { posInSet: number; setSize: number };
}

// What shows of the tree, top to bottom, and what's said of an open folder with
// nothing in it (yet).
function visible(
  entries: readonly FileEntry[],
  expanded: ReadonlySet<string>,
  errors: ReadonlyMap<string, string>,
  depth = 0,
): (EntryRow | { note: string; under: string; depth: number })[] {
  return entries.flatMap((entry, index) => {
    const { path, isDir, children } = entry;
    const row: EntryRow = {
      entry,
      depth,
      position: { posInSet: index + 1, setSize: entries.length },
    };
    if (!isDir || !expanded.has(path)) return [row];
    if (children && children.length > 0) {
      return [row, ...visible(children, expanded, errors, depth + 1)];
    }
    const note = children ? "Empty" : (errors.get(path) ?? "Loading…");
    return [row, { note, under: path, depth: depth + 1 }];
  });
}

const FileIcon = ({ entry, isOpen }: { entry: FileEntry; isOpen: boolean }) => (
  <Icon
    icon={!entry.isDir ? FileText : isOpen ? FolderOpen : Folder}
    size="lg"
    color={entry.tone ?? "secondary"}
  />
);

// What every row of a file or a folder is, in the tree and among what a search
// found.
function EntryItem({
  entry,
  rowProps,
  isOpen = false,
  depth = 0,
  description,
  onClick,
  onOpenMenu,
}: {
  entry: FileEntry;
  rowProps: RowProps;
  isOpen?: boolean;
  depth?: number;
  description?: string;
  onClick: () => void;
  onOpenMenu?: () => void;
}) {
  return (
    <Item
      {...rowProps}
      xstyle={[
        rowFocusStyles.ring,
        phoneRow.base,
        !!description && phoneRow.tall,
        styles.depth(depth),
      ]}
      startContent={<FileIcon entry={entry} isOpen={isOpen} />}
      label={<FileName entry={entry} />}
      description={description}
      descriptionLines={1}
      endContent={
        <HStack gap={2} align="center">
          {entry.marker && <MarkerLetter marker={entry.marker} size="base" />}
          {entry.isDir && (
            <Icon
              icon={isOpen ? ChevronDown : ChevronRight}
              size="md"
              color="secondary"
            />
          )}
        </HStack>
      }
      onClick={onClick}
      // What a long press is, too.
      onContextMenu={(e) => {
        e.preventDefault();
        if (!isEchoOfKeyboardMenu(e)) onOpenMenu?.();
      }}
    />
  );
}

// A checkout's files as a phone's rows: the desktop's file tree for a thumb.
export function FileTreeRows({
  entries,
  expandedPaths,
  onExpandedChange,
  folderErrors,
  selectedPath,
  onOpen,
  onOpenMenu,
}: {
  entries: readonly FileEntry[];
  expandedPaths: ReadonlySet<string>;
  onExpandedChange: (path: string, isExpanded: boolean) => void;
  folderErrors: ReadonlyMap<string, string>;
  selectedPath?: string;
  onOpen: (path: string) => void;
  // From a long press. Left out when there's nothing in it.
  onOpenMenu?: (path: string) => void;
}) {
  const rows = visible(entries, expandedPaths, folderErrors);
  const files = rows.flatMap((row) => ("entry" in row ? [row.entry] : []));
  const activate = (path: string) => {
    if (files.find((f) => f.path === path)?.isDir) {
      onExpandedChange(path, !expandedPaths.has(path));
    } else onOpen(path);
  };
  const list = useRowList({
    ids: files.map((f) => f.path),
    selectedId: selectedPath,
    selection: "current",
    role: "tree",
    onActivate: activate,
    onExpandedChange,
  });
  return (
    <VStack {...list.listProps} aria-label="Files">
      {rows.map((row) => {
        if ("note" in row) {
          return (
            <VStack
              key={`${row.under} note`}
              role="presentation"
              xstyle={styles.depth(row.depth)}
            >
              <PhoneNote>{row.note}</PhoneNote>
            </VStack>
          );
        }
        const { entry, depth, position } = row;
        const { path, name, isDir } = entry;
        const isOpen = isDir && expandedPaths.has(path);
        return (
          <EntryItem
            key={path}
            entry={entry}
            rowProps={list.getRowProps(path, {
              ...position,
              label: name,
              level: depth + 1,
              isExpanded: isDir ? isOpen : undefined,
              hasMenu: onOpenMenu !== undefined,
            })}
            isOpen={isOpen}
            depth={depth}
            onClick={() => activate(path)}
            onOpenMenu={onOpenMenu && (() => onOpenMenu(path))}
          />
        );
      })}
    </VStack>
  );
}

/** The files a search found, each with the folder it's in. */
export function FileMatchRows({
  files,
  onOpen,
  onOpenMenu,
}: {
  files: readonly (FileEntry & { folder: string })[];
  onOpen: (path: string) => void;
  onOpenMenu?: (path: string) => void;
}) {
  const list = useRowList({
    ids: files.map((f) => f.path),
    selection: "none",
    onActivate: onOpen,
  });
  return (
    <VStack {...list.listProps} aria-label="Matching files">
      {files.map((file, index) => (
        <EntryItem
          key={file.path}
          entry={file}
          rowProps={list.getRowProps(file.path, {
            label: file.name,
            posInSet: index + 1,
            setSize: files.length,
            hasMenu: onOpenMenu !== undefined,
          })}
          description={file.folder || undefined}
          onClick={() => onOpen(file.path)}
          onOpenMenu={onOpenMenu && (() => onOpenMenu(file.path))}
        />
      ))}
    </VStack>
  );
}
