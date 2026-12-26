import type { UpdateNotice } from "@ai-leash/core/releases";
import type { ListedProject, Lists, RemotePrompt } from "@ai-leash/core/remote";
import type { AgentQuota, Thread } from "@ai-leash/core/types";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Icon } from "@astryxdesign/core/Icon";
import { IconButton } from "@astryxdesign/core/IconButton";
import { HStack, StackItem, VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { spacingVars } from "@astryxdesign/core/theme/tokens.stylex";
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
import {
  ComputerUpdateBlock,
  DevBadge,
  UpdateBanner,
  VersionNotice,
} from "./AppUpdate";
import { ComputersSheet } from "./ComputersSheet";
import { ConnectionBanner } from "./ConnectionBanner";
import { ConnectionState } from "./ConnectionState";
import { connectionLabel, type MobileComputer } from "./computers";
import { FilterSheet } from "./FilterSheet";
import { LimitsRow, LimitsSheet } from "./LimitsRow";
import { MobileScreen } from "./MobileScreen";
import type { OnSheetChange } from "./PhoneSheet";
import {
  type ProjectActionsProps,
  ProjectActionsSheets,
} from "./ProjectActions";
import type { ProjectActionSheet } from "./projectActionSheets";
import { SearchSheet } from "./SearchSheet";
import { type ThreadActionsProps, ThreadActionsSheets } from "./ThreadActions";
import { ThreadLists, type ThreadListsProps } from "./ThreadLists";
import type { ThreadActionSheet } from "./threadActionSheets";
import { projectsInUse, type ThreadsView, threadLists } from "./threadRows";

const styles = stylex.create({
  // A long name is cut short, never what's next to it.
  computer: {
    minWidth: 0,
    maxWidth: "100%",
    paddingInline: spacingVars["--spacing-3"],
  },
  name: { minWidth: 0 },
  // As the field that it opens.
  search: { width: "100%", justifyContent: "start" },
});

export interface ThreadSearch {
  query: string;
  onQueryChange: (query: string) => void;
  // Those the computer found for it, done ones that weren't loaded too, and
  // maybe others: they're ranked with the rest here.
  found: readonly Thread[];
  // The projects with tasks on their board, as far as it's known.
  withTasks: readonly string[];
  // More of those are on their way.
  isLoading: boolean;
  // Why some that match may not be there.
  note?: string;
}

export interface ThreadsScreenProps
  extends Omit<ThreadListsProps, "lists" | "onNewThread">,
    Lists {
  onViewChange: (view: ThreadsView) => void;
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
  onMenuSheetChange: OnSheetChange<ThreadActionSheet>;
  actions: ThreadActionsProps;
  // The same for a project's.
  menuProject: ListedProject | null;
  projectMenuSheet: ProjectActionSheet | null;
  onProjectMenuSheetChange: OnSheetChange<ProjectActionSheet>;
  projectActions: ProjectActionsProps;
  // One that was searched for.
  onOpenFound: (id: string) => void;
  onOpenFoundBoard: (projectId: string) => void;
  search: ThreadSearch;
  onOpenSettings: () => void;
  onRetry: () => void;
  // Why the computer doesn't tell of its projects and threads, if it doesn't.
  listError?: string;
  onRetryList: () => void;
  // Once it's offline.
  onConnect: () => void;
  // What each of the computer's agents has used of its limits, and those that the
  // row over the buttons has.
  quotas: readonly AgentQuota[];
  limits: readonly AgentQuota[];
  isLimitsOpen: boolean;
  onLimitsOpenChange: (isOpen: boolean) => void;
  // When the app is behind enough for a banner.
  update?: UpdateNotice;
  // Downloads the app's newest version.
  onUpdate: () => void;
  // A build from source: it's asked to update only for a computer that needs it.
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
  menuProject,
  projectMenuSheet,
  onProjectMenuSheetChange,
  projectActions,
  onOpenFound,
  onOpenFoundBoard,
  search,
  onOpenSettings,
  onRetry,
  listError,
  onRetryList,
  onConnect,
  quotas,
  limits,
  isLimitsOpen,
  onLimitsOpenChange,
  update,
  onUpdate,
  isDevBuild = false,
  onViewChange,
  ...listProps
}: ThreadsScreenProps) {
  const { connection } = current;
  const hasAny = projects.length + threads.length + listProps.done.count > 0;
  // Nothing of the computer's is here then, nor will be.
  const isBlocked = connection.outdated !== undefined;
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
        <Button
          variant="ghost"
          size="lg"
          label={`${connection.hostName}, ${connectionLabel(connection)}. Switch computer`}
          aria-haspopup="dialog"
          aria-expanded={isComputersOpen}
          xstyle={styles.computer}
          onClick={() => onComputersOpenChange(true)}
        >
          <VStack align="start" xstyle={styles.name}>
            <HStack gap={1} align="center" xstyle={styles.name}>
              <Text type="large" maxLines={1} hasTruncateTooltip={false}>
                {connection.hostName}
              </Text>
              <Icon icon={ChevronDown} size="md" color="secondary" />
            </HStack>
            <ConnectionState connection={connection} />
          </VStack>
        </Button>
      }
      padding={0}
      footer={
        isBlocked ? undefined : (
          <VStack gap={1}>
            <LimitsRow
              agents={limits}
              isOpen={isLimitsOpen}
              onOpen={() => onLimitsOpenChange(true)}
            />
            <HStack gap={2}>
              <StackItem size="fill">
                <Button
                  variant="secondary"
                  size="lg"
                  label="Search"
                  aria-haspopup="dialog"
                  aria-expanded={isSearchOpen}
                  icon={<Icon icon={Search} size="md" color="secondary" />}
                  xstyle={styles.search}
                  onClick={() => onSearchOpenChange(true)}
                >
                  <Text color="secondary">Search</Text>
                </Button>
              </StackItem>
              <Button
                variant="primary"
                size="lg"
                label="New thread"
                icon={<Icon icon={SquarePen} size="md" />}
                onClick={() => onNewThread()}
              />
            </HStack>
          </VStack>
        )
      }
      end={
        <HStack gap={1} align="center">
          {isDevBuild && <DevBadge />}
          <IconButton
            variant="ghost"
            size="lg"
            label="Settings"
            icon={<Icon icon={Settings} size="lg" />}
            onClick={onOpenSettings}
          />
        </HStack>
      }
    >
      {isBlocked ? (
        <ComputerUpdateBlock
          connection={connection}
          onUpdate={onUpdate}
          onRetry={onConnect}
        />
      ) : (
        <>
          {/* One of the two asks for the update. */}
          {update && onUpdate && connection.behind !== "phone" && (
            <UpdateBanner notice={update} onUpdate={onUpdate} />
          )}
          <VersionNotice connection={connection} onUpdate={onUpdate} />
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
              lists={threadLists(
                { projects, threads, prompts },
                listProps.view,
              )}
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
        </>
      )}
      <FilterSheet
        isOpen={listProps.isFilterOpen}
        onClose={() => listProps.onFilterOpenChange(false)}
        view={listProps.view}
        onChange={onViewChange}
      />
      <LimitsSheet
        isOpen={isLimitsOpen}
        onClose={() => onLimitsOpenChange(false)}
        quotas={quotas}
      />
      <SearchSheet
        isOpen={isSearchOpen}
        onOpenChange={onSearchOpenChange}
        query={search.query}
        onQueryChange={search.onQueryChange}
        isLoading={search.isLoading}
        note={search.note}
        projects={
          isSearchOpen ? projectsInUse(projects, threads, search.withTasks) : []
        }
        threads={searchable}
        onOpenBoard={onOpenFoundBoard}
        onOpenThread={onOpenFound}
      />
      <ThreadActionsSheets
        {...actions}
        thread={menuThread && { kind: "thread", thread: menuThread }}
        sheet={menuSheet}
        onSheetChange={onMenuSheetChange}
      />
      <ProjectActionsSheets
        {...projectActions}
        project={menuProject}
        sheet={projectMenuSheet}
        onSheetChange={onProjectMenuSheetChange}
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
