import type { UpdateNotice } from "@ai-leash/core/releases";
import type { Lists, RemotePrompt } from "@ai-leash/core/remote";
import type { Thread } from "@ai-leash/core/types";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Icon } from "@astryxdesign/core/Icon";
import { IconButton } from "@astryxdesign/core/IconButton";
import { HStack, StackItem } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import * as stylex from "@stylexjs/stylex";
import {
  ChevronDown,
  MessagesSquare,
  Search,
  Settings,
  SquarePen,
} from "lucide-react";
import {
  PanelEmptyState,
  PanelErrorState,
  PanelSkeletonRows,
} from "../panels/PanelStates";
import { DevBadge, UpdateBanner } from "./AppUpdate";
import { ComputersSheet } from "./ComputersSheet";
import { ConnectionBanner } from "./ConnectionBanner";
import { connectionLabel, type MobileComputer } from "./computers";
import { MobileScreen } from "./MobileScreen";
import { SearchSheet } from "./SearchSheet";
import { type ThreadActionsProps, ThreadActionsSheets } from "./ThreadActions";
import { ThreadLists, type ThreadListsProps } from "./ThreadLists";
import type { ThreadActionSheet } from "./threadActionSheets";
import { threadLists } from "./threadRows";

const styles = stylex.create({
  // A long name is cut short, never the state next to it.
  name: { minWidth: 0 },
  state: { flexShrink: 0 },
  fill: { width: "100%" },
});

export interface ThreadSearch {
  query: string;
  onQueryChange: (query: string) => void;
  // Those the computer found for it, done ones that weren't loaded too, and
  // maybe others: they're ranked with the rest here.
  found: readonly Thread[];
  // More of those are on their way.
  isLoading: boolean;
  // Why some that match may not be there.
  note?: string;
}

export interface ThreadsScreenProps
  extends Omit<ThreadListsProps, "lists" | "onNewThread">,
    Lists {
  computers: readonly MobileComputer[];
  // The one whose threads these are.
  current: MobileComputer;
  // The sheet to switch between them.
  isComputersOpen: boolean;
  onComputersOpenChange: (isOpen: boolean) => void;
  onSelectComputer: (id: string) => void;
  onAddComputer: () => void;
  prompts: readonly RemotePrompt[];
  // In the project, or wherever the last one was.
  onNewThread: (projectId?: string) => void;
  isSearchOpen: boolean;
  onSearchOpenChange: (isOpen: boolean) => void;
  // The thread whose menu is open, and which of its steps.
  menuThread: Thread | null;
  menuSheet: ThreadActionSheet | null;
  onMenuSheetChange: (sheet: ThreadActionSheet | null) => void;
  actions: ThreadActionsProps;
  // One that was searched for.
  onOpenFound: (id: string) => void;
  search: ThreadSearch;
  onOpenSettings: () => void;
  onRetry: () => void;
  // Why the computer doesn't tell of its projects and threads, if it doesn't.
  listError?: string;
  onRetryList: () => void;
  // Once it's offline.
  onConnect: () => void;
  // When the app is behind enough for a banner.
  update?: UpdateNotice;
  onUpdate?: () => void;
  // A build from source: it's never asked to update.
  isDevBuild?: boolean;
}

const LIST_FAILED = "Couldn't load your threads";

// The phone's main screen: one computer's projects and threads, and how each
// one is.
export function ThreadsScreen({
  computers,
  current,
  isComputersOpen,
  onComputersOpenChange,
  onSelectComputer,
  onAddComputer,
  projects,
  threads,
  prompts,
  onNewThread,
  isSearchOpen,
  onSearchOpenChange,
  menuThread,
  menuSheet,
  onMenuSheetChange,
  actions,
  onOpenFound,
  search,
  onOpenSettings,
  onRetry,
  listError,
  onRetryList,
  onConnect,
  update,
  onUpdate,
  isDevBuild = false,
  ...listProps
}: ThreadsScreenProps) {
  const { connection } = current;
  const hasAny = projects.length + threads.length + listProps.done.count > 0;
  // Whatever the filter leaves out.
  const everyThread = { layout: "flat", taskThreads: "all" } as const;
  const listed = new Set(threads.map((t) => t.id));
  const others = search.found.filter((t) => !listed.has(t.id));
  const every =
    isSearchOpen &&
    threadLists(
      { projects, threads: [...threads, ...others], prompts },
      everyThread,
    );
  // Without any words, those that aren't done are enough to go through.
  const searchable = every
    ? [...every.threads, ...(search.query.trim() ? every.done : [])]
    : [];
  return (
    <MobileScreen
      title={connection.hostName}
      heading={
        <HStack gap={1} align="center">
          <Button
            variant="ghost"
            size="lg"
            label={`${connection.hostName}, switch computer`}
            aria-haspopup="dialog"
            aria-expanded={isComputersOpen}
            endContent={<Icon icon={ChevronDown} size="sm" />}
            xstyle={styles.name}
            onClick={() => onComputersOpenChange(true)}
          >
            <Text size="lg" maxLines={1}>
              {connection.hostName}
            </Text>
          </Button>
          <Text type="supporting" color="secondary" xstyle={styles.state}>
            {connectionLabel(connection)}
          </Text>
        </HStack>
      }
      padding={0}
      footer={
        <HStack gap={2}>
          <Button
            variant="ghost"
            size="lg"
            label="Search"
            aria-haspopup="dialog"
            aria-expanded={isSearchOpen}
            icon={<Icon icon={Search} />}
            onClick={() => onSearchOpenChange(true)}
          />
          <StackItem size="fill">
            <Button
              variant="primary"
              size="lg"
              label="New thread"
              icon={<Icon icon={SquarePen} />}
              xstyle={styles.fill}
              onClick={() => onNewThread()}
            />
          </StackItem>
        </HStack>
      }
      end={
        <HStack gap={1} align="center">
          {isDevBuild && <DevBadge />}
          <IconButton
            variant="ghost"
            size="lg"
            label="Settings"
            icon={<Settings size={20} />}
            onClick={onOpenSettings}
          />
        </HStack>
      }
    >
      {update && onUpdate && (
        <UpdateBanner notice={update} onUpdate={onUpdate} />
      )}
      <ConnectionBanner
        connection={connection}
        onRetry={onRetry}
        onConnect={onConnect}
      />
      {/* Over what was told before, if anything was. */}
      {listError !== undefined && hasAny && (
        <Banner
          status="error"
          container="section"
          title={LIST_FAILED}
          description={listError}
          endContent={
            <Button
              variant="secondary"
              size="sm"
              label="Try again"
              onClick={onRetryList}
            />
          }
        />
      )}
      {hasAny ? (
        <ThreadLists
          lists={threadLists({ projects, threads, prompts }, listProps.view)}
          onNewThread={onNewThread}
          {...listProps}
        />
      ) : listError !== undefined ? (
        <PanelErrorState
          title={LIST_FAILED}
          error={listError}
          onRetry={onRetryList}
        />
      ) : connection.phase === "connecting" ? (
        <PanelSkeletonRows />
      ) : (
        <PanelEmptyState
          icon={MessagesSquare}
          title="No threads yet"
          description="Start one here or on your computer."
        />
      )}
      <SearchSheet
        isOpen={isSearchOpen}
        onOpenChange={onSearchOpenChange}
        {...search}
        threads={searchable}
        onOpenThread={onOpenFound}
      />
      <ThreadActionsSheets
        {...actions}
        thread={menuThread && { kind: "thread", thread: menuThread }}
        sheet={menuSheet}
        onSheetChange={onMenuSheetChange}
      />
      <ComputersSheet
        isOpen={isComputersOpen}
        onOpenChange={onComputersOpenChange}
        computers={computers}
        currentId={current.id}
        onSelect={onSelectComputer}
        onAdd={onAddComputer}
      />
    </MobileScreen>
  );
}
