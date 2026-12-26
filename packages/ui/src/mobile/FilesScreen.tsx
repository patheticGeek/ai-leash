import { Banner } from "@astryxdesign/core/Banner";
import { Icon } from "@astryxdesign/core/Icon";
import { IconButton } from "@astryxdesign/core/IconButton";
import { VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { TextInput } from "@astryxdesign/core/TextInput";
import {
  AtSign,
  CircleArrowUp,
  FileText,
  Folder,
  FolderOpen,
  RotateCw,
  Search,
} from "lucide-react";
import { type ReactNode, useEffect, useRef } from "react";
import {
  type FileEntry,
  type FileMatch,
  FileName,
  MarkerLetter,
} from "../panels/fileRows";
import { PanelRows } from "../panels/PanelRows";
import {
  PanelEmptyState,
  PanelErrorState,
  PanelSkeletonRows,
} from "../panels/PanelStates";
import type { RowAction } from "../primitives/rowActions";
import { type TreeRowNode, TreeRows } from "../primitives/TreeRows";
import { ConnectionBanner } from "./ConnectionBanner";
import type { MobileConnection } from "./computers";
import { MobileScreen } from "./MobileScreen";

export interface FilesScreenProps {
  connection: MobileConnection;
  // Whose checkout it is: a thread's title, or a project's name.
  subtitle: string;
  // Why this computer has nothing to show here at all.
  cannotOpen?: string;
  // Undefined until they're known.
  entries: readonly FileEntry[] | undefined;
  // Why there are none, or none newer.
  error: string | null;
  // Why a folder's entries aren't there, by its path.
  folderErrors: ReadonlyMap<string, string>;
  onReload: () => void;
  isReloading: boolean;
  expandedPaths: ReadonlySet<string>;
  // Also the time to load a folder's entries.
  onExpandedChange: (path: string, isExpanded: boolean) => void;
  query: string;
  onQueryChange: (query: string) => void;
  // What matches the query; null shows the tree.
  matches:
    | "pending"
    | { error: string }
    | { query: string; files: readonly FileMatch[] }
    | null;
  // The file that was open last: the tree begins there.
  lastPath?: string;
  onOpen: (path: string) => void;
  // Left out where no message can be written.
  onMention?: (entry: FileEntry) => void;
  onBack: () => void;
  onRetry: () => void;
  // Once it's offline.
  onConnect: () => void;
}

// Rows that aren't entries: what's said of a folder that has none (yet).
const NOTE = "\0";

const flat = (entries: readonly FileEntry[]): FileEntry[] =>
  entries.flatMap((entry) => [entry, ...flat(entry.children ?? [])]);

// A checkout's files on the phone, to look at: the desktop's Files tab without
// what changes them.
export function FilesScreen({
  connection,
  subtitle,
  cannotOpen,
  entries,
  error,
  onReload,
  isReloading,
  query,
  onQueryChange,
  onBack,
  onRetry,
  onConnect,
  ...list
}: FilesScreenProps) {
  let body: ReactNode;
  if (cannotOpen) {
    body = (
      <PanelEmptyState
        icon={CircleArrowUp}
        title="No files to show"
        description={cannotOpen}
      />
    );
  } else if (entries) {
    body = <Entries {...list} entries={entries} />;
  } else if (error) {
    body = (
      <PanelErrorState
        title="Couldn't load the files"
        error={error}
        onRetry={onReload}
      />
    );
  } else if (connection.phase !== "offline") {
    body = <PanelSkeletonRows />;
  }
  return (
    <MobileScreen
      title="Files"
      subtitle={subtitle}
      onBack={onBack}
      padding={0}
      end={
        !cannotOpen && (
          <IconButton
            variant="ghost"
            size="lg"
            label="Refresh"
            icon={<RotateCw size={20} />}
            isLoading={isReloading}
            onClick={onReload}
          />
        )
      }
    >
      <ConnectionBanner
        connection={connection}
        onRetry={onRetry}
        onConnect={onConnect}
      />
      {entries && error && (
        <Banner
          status="warning"
          container="section"
          collapsible={false}
          title="This may be out of date"
          description={error}
        />
      )}
      <VStack gap={2} padding={2}>
        {!cannotOpen && (
          <TextInput
            label="Search files"
            isLabelHidden
            size="lg"
            placeholder="Search files"
            startIcon={<Icon icon={Search} size="sm" />}
            hasClear
            value={query}
            onChange={onQueryChange}
          />
        )}
        {body}
      </VStack>
    </MobileScreen>
  );
}

function Entries({
  entries,
  folderErrors,
  expandedPaths,
  onExpandedChange,
  matches,
  lastPath,
  onOpen,
  onMention,
}: Pick<
  FilesScreenProps,
  | "folderErrors"
  | "expandedPaths"
  | "onExpandedChange"
  | "matches"
  | "lastPath"
  | "onOpen"
  | "onMention"
> & { entries: readonly FileEntry[] }) {
  const top = useRef<HTMLDivElement>(null);
  useEffect(() => {
    top.current
      ?.querySelector("[aria-current], [aria-selected=true]")
      ?.scrollIntoView({ block: "center" });
  }, []);

  const actionsOf = (entry: FileEntry): RowAction[] | undefined =>
    onMention && [
      {
        id: "mention",
        label: "Mention in thread",
        icon: AtSign,
        onSelect: () => onMention(entry),
      },
    ];

  if (matches === "pending") return <PanelSkeletonRows />;
  if (matches && "error" in matches) {
    return (
      <Text type="supporting" color="secondary">
        {matches.error}
      </Text>
    );
  }
  if (matches) {
    return matches.files.length === 0 ? (
      <PanelEmptyState
        icon={Search}
        title="No files found"
        description={`Nothing's path has “${matches.query}” in it.`}
      />
    ) : (
      <PanelRows
        label="Matching files"
        menuLabel="File options"
        isInset={false}
        rows={matches.files.map((file) => ({
          id: file.path,
          label: file.name,
          title: <FileName entry={file} />,
          description: file.folder || undefined,
          startContent: <Icon icon={FileText} size="sm" color={file.tone} />,
          endContent: file.marker && <MarkerLetter marker={file.marker} />,
          actions: actionsOf(file),
        }))}
        onActivate={onOpen}
      />
    );
  }

  const toNode = (entry: FileEntry): TreeRowNode => {
    const { path, name, isDir, tone, marker } = entry;
    const node: TreeRowNode = {
      id: path,
      label: name,
      icon: !isDir ? FileText : expandedPaths.has(path) ? FolderOpen : Folder,
      tone,
      endContent: marker && <MarkerLetter marker={marker} />,
      actions: actionsOf(entry),
    };
    if (!isDir) return node;
    const note = (label: string): TreeRowNode => ({
      id: path + NOTE,
      label,
      isDisabled: true,
    });
    const { children } = entry;
    if (!children) {
      node.children = [note(folderErrors.get(path) ?? "Loading…")];
    } else {
      node.children =
        children.length > 0 ? children.map(toNode) : [note("Empty")];
    }
    return node;
  };
  if (entries.length === 0) {
    return (
      <PanelEmptyState
        icon={Folder}
        title="No files"
        description="There's nothing in this folder yet."
      />
    );
  }
  return (
    <VStack ref={top}>
      <TreeRows
        label="Files"
        menuLabel="File options"
        nodes={entries.map(toNode)}
        expandedIds={expandedPaths}
        onExpandedChange={onExpandedChange}
        selectedId={lastPath}
        onActivate={(path) => {
          const entry = flat(entries).find((e) => e.path === path);
          if (entry?.isDir) onExpandedChange(path, !expandedPaths.has(path));
          else if (entry) onOpen(path);
        }}
      />
    </VStack>
  );
}
