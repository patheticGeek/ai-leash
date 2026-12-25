import type { RemoteThread } from "@ai-leash/core/remote";
import {
  type NavLayout,
  type NavTaskThreads,
  threadWork,
} from "@ai-leash/core/workspace";
import { Divider } from "@astryxdesign/core/Divider";
import { Icon, type IconType } from "@astryxdesign/core/Icon";
import { IconButton } from "@astryxdesign/core/IconButton";
import { Item } from "@astryxdesign/core/Item";
import { HStack, VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { spacingVars } from "@astryxdesign/core/theme/tokens.stylex";
import * as stylex from "@stylexjs/stylex";
import {
  Archive,
  ChevronDown,
  ChevronRight,
  Folder,
  LayoutDashboard,
  Plus,
} from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { MoreRow } from "../nav/MoreRow";
import { NavFilterMenu } from "../nav/NavFilterMenu";
import { NavList } from "../nav/NavList";
import {
  boardRowId,
  DONE_ROW,
  MORE_DONE_ROW,
  MORE_PROJECTS_ROW,
  projectRowId,
  VISIBLE_DONE,
} from "../nav/navRows";
import type { NavRowPosition } from "../nav/ThreadRow";
import { ThreadStatus } from "../nav/ThreadStatus";
import { toneStyles } from "../nav/tones";
import { PanelSkeletonRows } from "../panels/PanelStates";
import { rowFocusStyles } from "../primitives/rowActions";
import { isEchoOfKeyboardMenu, rowPropsFor } from "../primitives/useRowList";
import { ThreadRowDetail } from "./ThreadRowDetail";
import { ThreadStatusIcon } from "./ThreadStatusIcon";
import {
  isWaiting,
  type ProjectRow,
  THREAD_STATUS,
  type ThreadLists as ThreadListsData,
  type ThreadRow,
  type ThreadsView,
} from "./threadRows";
import { useIsEndNear } from "./useIsEndNear";

const styles = stylex.create({
  section: { padding: spacingVars["--spacing-2"] },
  // In line with the rows' own inset.
  title: { paddingInlineStart: spacingVars["--spacing-3"] },
  note: { padding: spacingVars["--spacing-3"] },
  // Its icons then sit under the project's name.
  nested: { paddingInlineStart: spacingVars["--spacing-6"] },
});

// The done threads, which come a page at a time.
export interface DonePages {
  // All there are, but for what the filter leaves out.
  count: number;
  // The latest, as many as were loaded.
  threads: readonly RemoteThread[];
  hasMore: boolean;
  isLoading: boolean;
  // Why the last page didn't come.
  error: string | null;
  // The next page, or once more the one that didn't come.
  onLoadMore: () => void;
}

export interface ThreadListsProps {
  lists: ThreadListsData;
  view: ThreadsView;
  onViewChange: (view: ThreadsView) => void;
  collapsedProjects: readonly string[];
  onProjectCollapsedChange: (id: string, isCollapsed: boolean) => void;
  // The Done group, which only shows once a thread is done.
  done: DonePages;
  isDoneOpen: boolean;
  onDoneOpenChange: (isOpen: boolean) => void;
  onOpenThread: (id: string) => void;
  // A project's: its own thread is reached from there.
  onOpenBoard: (projectId: string) => void;
  // What can be done to one: a long press, or Shift+F10.
  onOpenThreadMenu: (id: string) => void;
  // One in that project.
  onNewThread: (projectId: string) => void;
}

// The desktop's nav panel for a finger: the same sections, words, order and
// filter menu. Grouped, a project's row folds its threads, and its board is a row
// of its own under it, as in the icon rail's flyouts.
export function ThreadLists({
  lists: { threads, projects, moreProjects, done: doneRows },
  view,
  onViewChange,
  collapsedProjects,
  onProjectCollapsedChange,
  done,
  isDoneOpen,
  onDoneOpenChange,
  onOpenThread,
  onOpenThreadMenu,
  onOpenBoard,
  onNewThread,
}: ThreadListsProps) {
  const [isMoreOpen, setIsMoreOpen] = useState(false);
  const isFlat = view.layout === "flat";
  const shown = isMoreOpen ? [...projects, ...moreProjects] : projects;
  const hasMoreRow = moreProjects.length > 0;
  const rowCount = shown.length + (hasMoreRow ? 1 : 0);
  const isExpanded = (project: ProjectRow) =>
    !collapsedProjects.includes(project.id);

  const threadsSection = (
    <Section title="Threads">
      {threads.length === 0 ? (
        <Note>No threads yet</Note>
      ) : (
        <NavList
          label="Threads"
          ids={threads.map((t) => t.id)}
          selectedId={null}
        >
          {threads.map((row, i) => (
            <ThreadItem
              key={row.id}
              row={row}
              hasDetail={isFlat}
              posInSet={i + 1}
              setSize={threads.length}
              onOpen={onOpenThread}
              onOpenMenu={onOpenThreadMenu}
            />
          ))}
        </NavList>
      )}
    </Section>
  );

  const projectsSection = (
    <Section
      title="Projects"
      end={
        <NavFilterMenu
          label="Filter threads"
          size="lg"
          layout={view.layout}
          onLayoutChange={(layout: NavLayout) =>
            onViewChange({ ...view, layout })
          }
          taskThreads={view.taskThreads}
          onTaskThreadsChange={(taskThreads: NavTaskThreads) =>
            onViewChange({ ...view, taskThreads })
          }
        />
      }
    >
      {shown.length === 0 ? (
        <Note>No projects yet</Note>
      ) : (
        <NavList
          label="Projects"
          isTree={!isFlat}
          ids={[
            ...shown.flatMap((p) =>
              isFlat
                ? [boardRowId(p.id)]
                : [
                    projectRowId(p.id),
                    ...(isExpanded(p)
                      ? [boardRowId(p.id), ...p.threads.map((t) => t.id)]
                      : []),
                  ],
            ),
            ...(hasMoreRow ? [MORE_PROJECTS_ROW] : []),
          ]}
          selectedId={null}
          onExpandedChange={(id, isOpen) => {
            const project = shown.find((p) => projectRowId(p.id) === id);
            if (project) onProjectCollapsedChange(project.id, !isOpen);
          }}
        >
          {shown.map((project, i) =>
            isFlat ? (
              <ProjectItem
                key={project.id}
                project={project}
                posInSet={i + 1}
                setSize={rowCount}
                onOpen={() => onOpenBoard(project.id)}
                onNewThread={() => onNewThread(project.id)}
              />
            ) : (
              <ProjectGroup
                key={project.id}
                project={project}
                isExpanded={isExpanded(project)}
                posInSet={i + 1}
                setSize={rowCount}
                onExpandedChange={(isOpen) =>
                  onProjectCollapsedChange(project.id, !isOpen)
                }
                onOpenBoard={() => onOpenBoard(project.id)}
                onOpenThread={onOpenThread}
                onOpenThreadMenu={onOpenThreadMenu}
                onNewThread={() => onNewThread(project.id)}
              />
            ),
          )}
          {hasMoreRow && (
            <MoreRow
              id={MORE_PROJECTS_ROW}
              size="lg"
              label={
                isMoreOpen
                  ? "Show less"
                  : `More projects (${moreProjects.length})`
              }
              posInSet={rowCount}
              setSize={rowCount}
              level={isFlat ? undefined : 1}
              onClick={() => setIsMoreOpen(!isMoreOpen)}
            />
          )}
        </NavList>
      )}
    </Section>
  );

  const doneSection = done.count > 0 && (
    <>
      <Divider />
      <DoneGroup
        pages={done}
        rows={doneRows}
        isOpen={isDoneOpen}
        onOpenChange={onDoneOpenChange}
        onOpenThread={onOpenThread}
        onOpenThreadMenu={onOpenThreadMenu}
      />
    </>
  );

  // As the nav panel has them.
  if (isFlat) {
    return (
      <>
        {projectsSection}
        <Divider />
        {threadsSection}
        {doneSection}
      </>
    );
  }
  return (
    <>
      {threads.length > 0 && (
        <>
          {threadsSection}
          <Divider />
        </>
      )}
      {projectsSection}
      {doneSection}
    </>
  );
}

function Section({
  title,
  end,
  children,
}: {
  title: string;
  end?: ReactNode;
  children: ReactNode;
}) {
  return (
    <VStack gap={1} xstyle={styles.section}>
      <HStack hAlign="between" align="center" xstyle={styles.title}>
        <Text type="supporting" weight="semibold" color="secondary">
          {title}
        </Text>
        {end}
      </HStack>
      {children}
    </VStack>
  );
}

function Note({ children }: { children: string }) {
  return (
    <Text type="supporting" color="secondary" xstyle={styles.note}>
      {children}
    </Text>
  );
}

// `rowPropsFor` for a row that isn't selected.
const rowProps = (
  id: string,
  label: string,
  position: NavRowPosition & { hasMenu?: boolean },
  isExpanded?: boolean,
) =>
  rowPropsFor(
    id,
    { label, ...position, isExpanded },
    {
      role: position.level === undefined ? "listbox" : "tree",
      selection: "none",
      isSelected: false,
    },
  );

function ThreadItem({
  row,
  hasDetail = false,
  onOpen,
  onOpenMenu,
  ...position
}: {
  row: ThreadRow;
  // The second line, where no project's row above says which it's from.
  hasDetail?: boolean;
  onOpen: (id: string) => void;
  onOpenMenu: (id: string) => void;
} & NavRowPosition) {
  const { status, activity } = row;
  // The icon is the spinner the nav panel has at the row's end.
  const isUnder = threadWork(activity) === "under";
  const label =
    status === "running" && isUnder
      ? activity.runningUnder
      : THREAD_STATUS[status].label;
  return (
    <Item
      {...rowProps(row.id, row.title, { ...position, hasMenu: true })}
      density="spacious"
      xstyle={rowFocusStyles.ring}
      startContent={
        <ThreadStatusIcon
          status={status}
          label={hasDetail ? undefined : label}
        />
      }
      label={
        row.isDone ? (
          <Text maxLines={1} xstyle={toneStyles.muted}>
            {row.title}
          </Text>
        ) : (
          row.title
        )
      }
      labelLines={1}
      description={hasDetail ? <ThreadRowDetail row={row} /> : undefined}
      endContent={
        isUnder ? undefined : (
          <ThreadStatus activity={activity} lastReplyAt={row.lastReplyAt} />
        )
      }
      onClick={() => onOpen(row.id)}
      // What a long press is, too.
      onContextMenu={(e) => {
        e.preventDefault();
        if (!isEchoOfKeyboardMenu(e)) onOpenMenu(row.id);
      }}
    />
  );
}

// Always there: a finger has nothing to hover with. No tab stop, as no row's
// buttons are: with a keyboard, New thread under the list picks a project too.
function NewThreadButton({
  project,
  onClick,
}: {
  project: ProjectRow;
  onClick: () => void;
}) {
  return (
    <IconButton
      variant="ghost"
      size="lg"
      tabIndex={-1}
      label={`New thread in ${project.name}`}
      icon={<Icon icon={Plus} color="secondary" />}
      onClick={(e) => {
        // Not also the row's own.
        e.stopPropagation();
        onClick();
      }}
    />
  );
}

// A board's row has a sign of its own, unless the project's thread waits for the
// user.
function BoardIcon({
  board,
  icon,
}: {
  board: ThreadRow | undefined;
  icon: IconType;
}) {
  return board && isWaiting(board.status) ? (
    <ThreadStatusIcon
      status={board.status}
      label={THREAD_STATUS[board.status].label}
    />
  ) : (
    <Icon icon={icon} size="md" color="secondary" />
  );
}

const BoardWork = ({ board }: { board: ThreadRow | undefined }) =>
  board && threadWork(board.activity) ? (
    <ThreadStatus activity={board.activity} />
  ) : null;

// A project in the flat layout: its board's row, named after it.
function ProjectItem({
  project,
  onOpen,
  onNewThread,
  ...position
}: {
  project: ProjectRow;
  onOpen: () => void;
  onNewThread: () => void;
} & NavRowPosition) {
  const { board } = project;
  return (
    <Item
      {...rowProps(boardRowId(project.id), project.name, position)}
      density="spacious"
      xstyle={rowFocusStyles.ring}
      startContent={<BoardIcon board={board} icon={Folder} />}
      label={project.name}
      labelLines={1}
      endContent={
        <>
          <BoardWork board={board} />
          <NewThreadButton project={project} onClick={onNewThread} />
        </>
      }
      onClick={onOpen}
    />
  );
}

function ProjectGroup({
  project,
  isExpanded,
  onExpandedChange,
  onOpenBoard,
  onOpenThread,
  onOpenThreadMenu,
  onNewThread,
  ...position
}: {
  project: ProjectRow;
  isExpanded: boolean;
  onExpandedChange: (isExpanded: boolean) => void;
  onOpenBoard: () => void;
  onOpenThread: (id: string) => void;
  onOpenThreadMenu: (id: string) => void;
  onNewThread: () => void;
} & NavRowPosition) {
  const place = { ...position, level: 1 };
  const { board, threads } = project;
  const setSize = threads.length + 1;
  return (
    <VStack>
      <Item
        {...rowProps(projectRowId(project.id), project.name, place, isExpanded)}
        density="spacious"
        xstyle={rowFocusStyles.ring}
        startContent={
          <Icon
            icon={isExpanded ? ChevronDown : ChevronRight}
            size="md"
            color="secondary"
          />
        }
        label={project.name}
        labelLines={1}
        endContent={<NewThreadButton project={project} onClick={onNewThread} />}
        onClick={() => onExpandedChange(!isExpanded)}
      />
      {isExpanded && (
        <VStack gap={1} xstyle={styles.nested}>
          <Item
            {...rowProps(boardRowId(project.id), "Board", {
              posInSet: 1,
              setSize,
              level: 2,
              hasMenu: board !== undefined,
            })}
            density="spacious"
            xstyle={rowFocusStyles.ring}
            startContent={<BoardIcon board={board} icon={LayoutDashboard} />}
            label="Board"
            labelLines={1}
            endContent={<BoardWork board={board} />}
            onClick={onOpenBoard}
            // What can be done to the project's own thread.
            onContextMenu={(e) => {
              e.preventDefault();
              if (board && !isEchoOfKeyboardMenu(e)) onOpenThreadMenu(board.id);
            }}
          />
          {threads.map((row, i) => (
            <ThreadItem
              key={row.id}
              row={row}
              posInSet={i + 2}
              setSize={setSize}
              level={2}
              onOpen={onOpenThread}
              onOpenMenu={onOpenThreadMenu}
            />
          ))}
        </VStack>
      )}
    </VStack>
  );
}

// Every project's done threads, folded away: the latest few, then all of them,
// loaded as they're scrolled to.
function DoneGroup({
  pages: { count, hasMore, isLoading, error, onLoadMore },
  rows,
  isOpen,
  onOpenChange,
  onOpenThread,
  onOpenThreadMenu,
}: {
  pages: DonePages;
  rows: readonly ThreadRow[];
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
  onOpenThread: (id: string) => void;
  onOpenThreadMenu: (id: string) => void;
}) {
  const [isAllShown, setIsAllShown] = useState(false);
  const shown = isAllShown ? rows : rows.slice(0, VISIBLE_DONE);
  const isFailed = error !== null && (isAllShown || rows.length === 0);
  const more = isFailed
    ? { label: "Couldn't load them. Try again", onClick: onLoadMore }
    : !isAllShown
      ? {
          label: `Show all (${count})`,
          onClick: () => {
            setIsAllShown(true);
            if (hasMore) onLoadMore();
          },
        }
      : hasMore
        ? { label: isLoading ? "Loading…" : "Show more", onClick: onLoadMore }
        : { label: "Show less", onClick: () => setIsAllShown(false) };
  const hasMoreRow = isFailed || (rows.length > 0 && count > VISIBLE_DONE);
  const rowCount = shown.length + (hasMoreRow ? 1 : 0);

  const [end, setEnd] = useState<HTMLElement | null>(null);
  const isEndNear = useIsEndNear(end, rows.length);
  const loadsNext = isEndNear && isAllShown && hasMore && !isLoading && !error;
  // biome-ignore lint/correctness/useExhaustiveDependencies: once each time the end comes near, whatever `onLoadMore` is by then
  useEffect(() => {
    if (loadsNext) onLoadMore();
  }, [loadsNext]);

  return (
    <VStack xstyle={styles.section}>
      <NavList
        label="Done"
        isTree
        ids={[
          DONE_ROW,
          ...(isOpen ? shown.map((t) => t.id) : []),
          ...(isOpen && hasMoreRow ? [MORE_DONE_ROW] : []),
        ]}
        selectedId={null}
        onExpandedChange={(_, isExpanded) => onOpenChange(isExpanded)}
      >
        <Item
          {...rowProps(
            DONE_ROW,
            "Done",
            { posInSet: 1, setSize: 1, level: 1 },
            isOpen,
          )}
          density="spacious"
          xstyle={rowFocusStyles.ring}
          startContent={<Icon icon={Archive} size="md" color="secondary" />}
          label="Done"
          labelLines={1}
          endContent={
            <Text type="supporting" hasTabularNumbers xstyle={toneStyles.muted}>
              {count}
            </Text>
          }
          onClick={() => onOpenChange(!isOpen)}
        />
        {isOpen && rows.length === 0 && !isFailed && <PanelSkeletonRows />}
        {isOpen && (
          <VStack gap={1} xstyle={styles.nested}>
            {shown.map((row, i) => (
              <ThreadItem
                key={row.id}
                row={row}
                posInSet={i + 1}
                setSize={rowCount}
                level={2}
                onOpen={onOpenThread}
                onOpenMenu={onOpenThreadMenu}
              />
            ))}
            {hasMoreRow && (
              <VStack ref={setEnd}>
                <MoreRow
                  id={MORE_DONE_ROW}
                  size="lg"
                  label={more.label}
                  posInSet={rowCount}
                  setSize={rowCount}
                  level={2}
                  onClick={more.onClick}
                />
              </VStack>
            )}
          </VStack>
        )}
      </NavList>
    </VStack>
  );
}
