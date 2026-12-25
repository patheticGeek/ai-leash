import type { RemoteThread } from "@ai-leash/core/remote";
import { threadWork } from "@ai-leash/core/workspace";
import { Divider } from "@astryxdesign/core/Divider";
import { Icon } from "@astryxdesign/core/Icon";
import { IconButton } from "@astryxdesign/core/IconButton";
import { Item } from "@astryxdesign/core/Item";
import { HStack, StackItem, VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { spacingVars } from "@astryxdesign/core/theme/tokens.stylex";
import * as stylex from "@stylexjs/stylex";
import {
  Archive,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Folder,
  ListFilter,
  Plus,
} from "lucide-react";
import { useEffect, useState } from "react";
import { NavList } from "../nav/NavList";
import {
  boardRowId,
  DONE_ROW,
  MORE_DONE_ROW,
  MORE_PROJECTS_ROW,
  projectRowId,
  VISIBLE_DONE,
} from "../nav/navRows";
import { ProjectImage } from "../nav/ProjectImage";
import type { NavRowPosition } from "../nav/ThreadRow";
import { ThreadStatus } from "../nav/ThreadStatus";
import { PanelSkeletonRows } from "../panels/PanelStates";
import { rowFocusStyles } from "../primitives/rowActions";
import { isEchoOfKeyboardMenu, rowPropsFor } from "../primitives/useRowList";
import { PhoneDivider, PhoneSection } from "./PhoneRows";
import { phoneRow } from "./phoneRowStyles";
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

const WAITING = "Waiting for you";

const styles = stylex.create({
  // Out to where the rows' own inset puts their icons.
  note: { padding: spacingVars["--spacing-4"] },
  // A thread whose project no row above names: its title goes on longest.
  project: { maxWidth: "7rem", flexShrink: 0 },
  title: { minWidth: 0 },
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
  // How they're listed (`FilterSheet`).
  isFilterOpen: boolean;
  onFilterOpenChange: (isOpen: boolean) => void;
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
  // The same, to a project.
  onOpenProjectMenu: (id: string) => void;
  // One in that project.
  onNewThread: (projectId: string) => void;
  // Each project's own picture, by its id, of those that have one.
  projectIcons: Readonly<Record<string, string>>;
}

// The desktop's nav panel for a finger: the same lists, words and order, under
// what waits for the user. A project's row opens its board. Grouped, a thread is one
// line under its project, whose chevron folds them. In the flat layout a thread has a
// second line, as there.
export function ThreadLists({
  lists: { waiting, threads, projects, moreProjects, done: doneRows },
  view,
  isFilterOpen,
  onFilterOpenChange,
  collapsedProjects,
  onProjectCollapsedChange,
  done,
  isDoneOpen,
  onDoneOpenChange,
  onOpenThread,
  onOpenThreadMenu,
  onOpenBoard,
  onOpenProjectMenu,
  onNewThread,
  projectIcons,
}: ThreadListsProps) {
  const [isMoreOpen, setIsMoreOpen] = useState(false);
  const isFlat = view.layout === "flat";
  const shown = isMoreOpen ? [...projects, ...moreProjects] : projects;
  const hasMoreRow = moreProjects.length > 0;
  const rowCount = shown.length + (hasMoreRow ? 1 : 0);
  const isExpanded = (project: ProjectRow) =>
    !collapsedProjects.includes(project.id);

  const threadList = (label: string, rows: readonly ThreadRow[]) => (
    <NavList
      label={label}
      gap={0}
      ids={rows.map((t) => t.id)}
      selectedId={null}
    >
      {rows.map((row, i) => (
        <ThreadItem
          key={row.id}
          row={row}
          hasDetail={isFlat}
          hasProject={label === WAITING}
          posInSet={i + 1}
          setSize={rows.length}
          onOpen={onOpenThread}
          onOpenMenu={onOpenThreadMenu}
        />
      ))}
    </NavList>
  );

  const waitingSection = waiting.length > 0 && (
    <>
      <PhoneSection title={WAITING}>
        {threadList(WAITING, waiting)}
      </PhoneSection>
      <Divider />
    </>
  );

  const threadsSection = (
    <PhoneSection title="Threads">
      {threads.length === 0 ? (
        <Note>No threads yet</Note>
      ) : (
        threadList("Threads", threads)
      )}
    </PhoneSection>
  );

  const projectsSection = (
    <PhoneSection
      title="Projects"
      end={
        <IconButton
          variant="ghost"
          size="lg"
          label="Filter the nav panel"
          aria-haspopup="dialog"
          aria-expanded={isFilterOpen}
          icon={
            <Icon
              icon={ListFilter}
              size="lg"
              color={view.taskThreads === "all" ? "secondary" : "accent"}
            />
          }
          onClick={() => onFilterOpenChange(true)}
        />
      }
    >
      {shown.length === 0 ? (
        <Note>No projects yet</Note>
      ) : (
        <NavList
          label="Projects"
          gap={0}
          isTree={!isFlat}
          ids={[
            ...shown.flatMap((p) =>
              isFlat
                ? [boardRowId(p.id)]
                : [
                    projectRowId(p.id),
                    ...(isExpanded(p) ? p.threads.map((t) => t.id) : []),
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
                id={boardRowId(project.id)}
                project={project}
                iconSrc={projectIcons[project.id]}
                posInSet={i + 1}
                setSize={rowCount}
                onOpen={() => onOpenBoard(project.id)}
                onOpenMenu={() => onOpenProjectMenu(project.id)}
                onNewThread={() => onNewThread(project.id)}
              />
            ) : (
              <VStack key={project.id}>
                {i > 0 && <PhoneDivider />}
                <ProjectGroup
                  project={project}
                  iconSrc={projectIcons[project.id]}
                  isExpanded={isExpanded(project)}
                  posInSet={i + 1}
                  setSize={rowCount}
                  onExpandedChange={(isOpen) =>
                    onProjectCollapsedChange(project.id, !isOpen)
                  }
                  onOpen={() => onOpenBoard(project.id)}
                  onOpenMenu={() => onOpenProjectMenu(project.id)}
                  onOpenThread={onOpenThread}
                  onOpenThreadMenu={onOpenThreadMenu}
                  onNewThread={() => onNewThread(project.id)}
                />
              </VStack>
            ),
          )}
          {hasMoreRow && (
            <>
              {!isFlat && <PhoneDivider />}
              <MoreItem
                id={MORE_PROJECTS_ROW}
                label={isMoreOpen ? "Show less" : "More projects"}
                count={isMoreOpen ? undefined : moreProjects.length}
                isOpen={isMoreOpen}
                posInSet={rowCount}
                setSize={rowCount}
                level={isFlat ? undefined : 1}
                onClick={() => setIsMoreOpen(!isMoreOpen)}
              />
            </>
          )}
        </NavList>
      )}
    </PhoneSection>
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
        {waitingSection}
        {projectsSection}
        <Divider />
        {threadsSection}
        {doneSection}
      </>
    );
  }
  return (
    <>
      {waitingSection}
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

// What it's called, with how it is as an icon, which says so to a screen reader
// too, and how long it's been at the line's end. One line, or with `hasDetail` a
// second one (`ThreadRowDetail`), which has its project.
function ThreadItem({
  row,
  hasDetail = false,
  hasProject = false,
  onOpen,
  onOpenMenu,
  ...position
}: {
  row: ThreadRow;
  hasDetail?: boolean;
  // On the one line, where no project's row above says which it's from.
  hasProject?: boolean;
  onOpen: (id: string) => void;
  onOpenMenu: (id: string) => void;
} & NavRowPosition) {
  const { status, activity } = row;
  // The icon is the spinner the nav panel has at the row's end.
  const isUnder = threadWork(activity) === "under";
  const time = !isUnder && (
    <ThreadStatus activity={activity} lastReplyAt={row.lastReplyAt} />
  );
  return (
    <Item
      {...rowProps(row.id, row.title, { ...position, hasMenu: true })}
      xstyle={[rowFocusStyles.ring, phoneRow.base, hasDetail && phoneRow.tall]}
      startContent={
        <ThreadStatusIcon
          status={status}
          label={
            status === "running" && isUnder
              ? activity.runningUnder
              : THREAD_STATUS[status].label
          }
        />
      }
      label={
        hasDetail ? (
          // The time is on the title's line, so the second has the whole width.
          <HStack gap={2} align="center">
            <StackItem size="fill" xstyle={styles.title}>
              <Text maxLines={1} hasTruncateTooltip={false}>
                {row.title}
              </Text>
            </StackItem>
            {time}
          </HStack>
        ) : row.isDone ? (
          <Text maxLines={1} color="secondary">
            {row.title}
          </Text>
        ) : (
          row.title
        )
      }
      labelLines={hasDetail ? undefined : 1}
      description={hasDetail && <ThreadRowDetail row={row} />}
      endContent={
        !hasDetail && (
          <HStack gap={2} align="center">
            {hasProject && (
              <Text
                type="supporting"
                color="secondary"
                maxLines={1}
                hasTruncateTooltip={false}
                xstyle={styles.project}
              >
                {row.projectName}
              </Text>
            )}
            {time}
          </HStack>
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

// The row that shows the rest of a list, or folds it again.
function MoreItem({
  id,
  label,
  count,
  isOpen = false,
  onClick,
  ...position
}: {
  id: string;
  label: string;
  count?: number;
  isOpen?: boolean;
  onClick: () => void;
} & NavRowPosition) {
  return (
    <Item
      {...rowProps(
        id,
        count === undefined ? label : `${label} (${count})`,
        position,
      )}
      xstyle={[rowFocusStyles.ring, phoneRow.base]}
      startContent={
        <Icon
          icon={isOpen ? ChevronUp : ChevronDown}
          size="lg"
          color="secondary"
        />
      }
      label={label}
      labelLines={1}
      endContent={count !== undefined && <Count>{count}</Count>}
      onClick={onClick}
    />
  );
}

function Count({ children }: { children: number }) {
  return (
    <Text type="supporting" color="secondary" hasTabularNumbers>
      {children}
    </Text>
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
      icon={<Icon icon={Plus} size="lg" color="secondary" />}
      onClick={(e) => {
        // Not also the row's own.
        e.stopPropagation();
        onClick();
      }}
    />
  );
}

interface ProjectProps {
  project: ProjectRow;
  // The picture its folder uses as its icon. None: a folder.
  iconSrc: string | undefined;
  // Its board.
  onOpen: () => void;
  onOpenMenu: () => void;
  onNewThread: () => void;
}

function ProjectIcon({
  project: { name },
  iconSrc,
}: Pick<ProjectProps, "project" | "iconSrc">) {
  return iconSrc ? (
    // As big as an `Icon` at `lg`.
    <ProjectImage src={iconSrc} name={name} size={24} />
  ) : (
    <Icon icon={Folder} size="lg" color="secondary" />
  );
}

// Its own target beside the row's, which opens the board. No tab stop: ← and →
// on the row fold it too.
function FoldButton({
  isExpanded,
  onExpandedChange,
}: {
  isExpanded: boolean;
  onExpandedChange: (isExpanded: boolean) => void;
}) {
  return (
    <IconButton
      variant="ghost"
      size="lg"
      tabIndex={-1}
      label={isExpanded ? "Collapse project" : "Expand project"}
      icon={
        <Icon
          icon={isExpanded ? ChevronDown : ChevronRight}
          size="lg"
          color="secondary"
        />
      }
      onClick={(e) => {
        // Not also the row's own.
        e.stopPropagation();
        onExpandedChange(!isExpanded);
      }}
    />
  );
}

// A project, which opens its board and says how its own thread is. With threads
// under it (`isExpanded` is set), a chevron folds them.
function ProjectItem({
  id,
  project,
  iconSrc,
  isExpanded,
  onExpandedChange,
  onOpen,
  onOpenMenu,
  onNewThread,
  ...position
}: ProjectProps & {
  id: string;
  isExpanded?: boolean;
  onExpandedChange?: (isExpanded: boolean) => void;
} & NavRowPosition) {
  const { board, name } = project;
  return (
    <Item
      {...rowProps(id, name, { ...position, hasMenu: true }, isExpanded)}
      xstyle={[rowFocusStyles.ring, phoneRow.base, phoneRow.hasEndButton]}
      startContent={
        board && isWaiting(board.status) ? (
          <ThreadStatusIcon
            status={board.status}
            label={THREAD_STATUS[board.status].label}
          />
        ) : (
          <ProjectIcon project={project} iconSrc={iconSrc} />
        )
      }
      label={
        isExpanded === undefined ? (
          name
        ) : (
          <Text weight="medium" maxLines={1}>
            {name}
          </Text>
        )
      }
      labelLines={1}
      endContent={
        <>
          {board && threadWork(board.activity) && (
            <ThreadStatus activity={board.activity} />
          )}
          {isExpanded !== undefined && onExpandedChange && (
            <FoldButton
              isExpanded={isExpanded}
              onExpandedChange={onExpandedChange}
            />
          )}
          <NewThreadButton project={project} onClick={onNewThread} />
        </>
      }
      onClick={onOpen}
      // What a long press is, too.
      onContextMenu={(e) => {
        e.preventDefault();
        if (!isEchoOfKeyboardMenu(e)) onOpenMenu();
      }}
    />
  );
}

function ProjectGroup({
  isExpanded,
  onOpenThread,
  onOpenThreadMenu,
  ...props
}: ProjectProps & {
  isExpanded: boolean;
  onExpandedChange: (isExpanded: boolean) => void;
  onOpenThread: (id: string) => void;
  onOpenThreadMenu: (id: string) => void;
} & NavRowPosition) {
  const { id, threads } = props.project;
  return (
    <VStack>
      <ProjectItem
        {...props}
        id={projectRowId(id)}
        level={1}
        isExpanded={isExpanded}
      />
      {isExpanded && threads.length > 0 && (
        <VStack>
          {threads.map((row, i) => (
            <ThreadItem
              key={row.id}
              row={row}
              posInSet={i + 1}
              setSize={threads.length}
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
          label: "Show all",
          onClick: () => {
            setIsAllShown(true);
            if (hasMore) onLoadMore();
          },
        }
      : hasMore
        ? { label: isLoading ? "Loading…" : "Show more", onClick: onLoadMore }
        : {
            label: "Show less",
            isOpen: true,
            onClick: () => setIsAllShown(false),
          };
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
    <VStack>
      <NavList
        label="Done"
        gap={0}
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
          xstyle={[rowFocusStyles.ring, phoneRow.base]}
          startContent={<Icon icon={Archive} size="lg" color="secondary" />}
          label="Done"
          labelLines={1}
          endContent={<Count>{count}</Count>}
          onClick={() => onOpenChange(!isOpen)}
        />
        {isOpen && rows.length === 0 && !isFailed && <PanelSkeletonRows />}
        {isOpen && (
          <VStack>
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
                <MoreItem
                  id={MORE_DONE_ROW}
                  {...more}
                  posInSet={rowCount}
                  setSize={rowCount}
                  level={2}
                />
              </VStack>
            )}
          </VStack>
        )}
      </NavList>
    </VStack>
  );
}
