import { Banner } from "@astryxdesign/core/Banner";
import { Icon } from "@astryxdesign/core/Icon";
import { IconButton } from "@astryxdesign/core/IconButton";
import { VStack } from "@astryxdesign/core/Stack";
import { TextInput } from "@astryxdesign/core/TextInput";
import { spacingVars } from "@astryxdesign/core/theme/tokens.stylex";
import * as stylex from "@stylexjs/stylex";
import {
  AtSign,
  CircleArrowUp,
  Folder,
  RotateCw,
  Search,
  SquareArrowOutUpRight,
} from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import type { FileEntry, FileMatch } from "../panels/fileRows";
import {
  PanelEmptyState,
  PanelErrorState,
  PanelSkeletonRows,
} from "../panels/PanelStates";
import { ConnectionBanner } from "./ConnectionBanner";
import type { MobileConnection } from "./computers";
import { FileMatchRows, FileTreeRows } from "./FileRows";
import { MobileScreen } from "./MobileScreen";
import { PhoneNote, PhoneRows } from "./PhoneRows";
import { PhoneSheet } from "./PhoneSheet";
import { useCloseWhen } from "./useCloseWhen";

const styles = stylex.create({
  search: { padding: spacingVars["--spacing-4"] },
});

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
  // The menu of one of them, from a long press.
  isMenuOpen: boolean;
  onMenuOpenChange: (isOpen: boolean) => void;
  onBack: () => void;
  onRetry: () => void;
  // Once it's offline.
  onConnect: () => void;
}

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
  onMention,
  isMenuOpen,
  onMenuOpenChange,
  onBack,
  onRetry,
  onConnect,
  ...list
}: FilesScreenProps) {
  const [menuOf, setMenuOf] = useState<string | null>(null);
  const { matches, onOpen } = list;
  const found = matches && typeof matches === "object" && "files" in matches;
  const menuEntry = [
    ...(found ? matches.files : []),
    ...flat(entries ?? []),
  ].find((entry) => entry.path === menuOf);
  useCloseWhen(isMenuOpen && !menuEntry, () => onMenuOpenChange(false));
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
    body = (
      <Entries
        {...list}
        entries={entries}
        onOpenMenu={
          onMention &&
          ((path) => {
            setMenuOf(path);
            onMenuOpenChange(true);
          })
        }
      />
    );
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
            icon={<RotateCw size={24} />}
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
      {!cannotOpen && (
        <VStack xstyle={styles.search}>
          <TextInput
            label="Search files"
            isLabelHidden
            width="100%"
            placeholder="Search files"
            startIcon={<Icon icon={Search} size="md" />}
            hasClear
            value={query}
            onChange={onQueryChange}
          />
        </VStack>
      )}
      {body}
      <PhoneSheet
        isOpen={isMenuOpen && menuEntry !== undefined}
        onClose={() => onMenuOpenChange(false)}
        title={menuEntry?.name ?? "File"}
      >
        <PhoneRows
          label="File actions"
          rows={[
            ...(menuEntry && !menuEntry.isDir
              ? [{ id: "open", label: "Open", icon: SquareArrowOutUpRight }]
              : []),
            { id: "mention", label: "Mention in thread", icon: AtSign },
          ]}
          onActivate={(id) => {
            if (!menuEntry) return;
            if (id === "open") onOpen(menuEntry.path);
            else {
              onMenuOpenChange(false);
              onMention?.(menuEntry);
            }
          }}
        />
      </PhoneSheet>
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
  onOpenMenu,
}: Pick<
  FilesScreenProps,
  | "folderErrors"
  | "expandedPaths"
  | "onExpandedChange"
  | "matches"
  | "lastPath"
  | "onOpen"
> & {
  entries: readonly FileEntry[];
  onOpenMenu?: (path: string) => void;
}) {
  const top = useRef<HTMLDivElement>(null);
  useEffect(() => {
    top.current
      ?.querySelector("[aria-current], [aria-selected=true]")
      ?.scrollIntoView({ block: "center" });
  }, []);

  if (matches === "pending") return <PanelSkeletonRows />;
  if (matches && "error" in matches) {
    return <PhoneNote>{matches.error}</PhoneNote>;
  }
  if (matches) {
    return matches.files.length === 0 ? (
      <PanelEmptyState
        icon={Search}
        title="No files found"
        description={`Nothing's path has “${matches.query}” in it.`}
      />
    ) : (
      <FileMatchRows
        files={matches.files}
        onOpen={onOpen}
        onOpenMenu={onOpenMenu}
      />
    );
  }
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
      <FileTreeRows
        entries={entries}
        expandedPaths={expandedPaths}
        onExpandedChange={onExpandedChange}
        folderErrors={folderErrors}
        selectedPath={lastPath}
        onOpen={onOpen}
        onOpenMenu={onOpenMenu}
      />
    </VStack>
  );
}
