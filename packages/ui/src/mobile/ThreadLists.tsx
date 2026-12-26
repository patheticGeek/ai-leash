import {
  type NavLayout,
  type NavTaskThreads,
  threadWork,
} from "@ai-leash/core/workspace";
import { Divider } from "@astryxdesign/core/Divider";
import { Icon } from "@astryxdesign/core/Icon";
import { IconButton } from "@astryxdesign/core/IconButton";
import { Item } from "@astryxdesign/core/Item";
import { HStack, VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { spacingVars } from "@astryxdesign/core/theme/tokens.stylex";
import * as stylex from "@stylexjs/stylex";
import { ChevronDown, ChevronRight, Folder, Plus } from "lucide-react";
import { type ReactNode, useState } from "react";
import { MoreRow } from "../nav/MoreRow";
import { NavFilterMenu } from "../nav/NavFilterMenu";
import { NavList } from "../nav/NavList";
import { boardRowId, MORE_PROJECTS_ROW, projectRowId } from "../nav/navRows";
import type { NavRowPosition } from "../nav/ThreadRow";
import { ThreadStatus } from "../nav/ThreadStatus";
import { rowFocusStyles } from "../primitives/rowActions";
import { rowPropsFor } from "../primitives/useRowList";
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

const styles = stylex.create({
  section: { padding: spacingVars["--spacing-2"] },
  // In line with the rows' own inset.
  title: { paddingInlineStart: spacingVars["--spacing-3"] },
  note: { padding: spacingVars["--spacing-3"] },
  // Its icons then sit under the project's name.
  nested: { paddingInlineStart: spacingVars["--spacing-6"] },
});

export interface ThreadListsProps {
  lists: ThreadListsData;
  view: ThreadsView;
  onViewChange: (view: ThreadsView) => void;
  collapsedProjects: readonly string[];
  onProjectCollapsedChange: (id: string, isCollapsed: boolean) => void;
  onOpenThread: (id: string) => void;
  // A project whose own thread isn't in use yet.
  onOpenBoard: (projectId: string) => void;
  // One in that project.
  onNewThread: (projectId: string) => void;
}

// The desktop's nav panel for a finger: the same sections, words, order and
// filter menu. Grouped, a project's row folds its threads, as the board it
// opens there isn't on the phone; its own thread is a Board row under it, as in
// the icon rail's flyouts.
export function ThreadLists({
  lists: { threads, projects, moreProjects },
  view,
  onViewChange,
  collapsedProjects,
  onProjectCollapsedChange,
  onOpenThread,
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
  const rowsUnder = ({ board, threads }: ProjectRow) =>
    board ? [board, ...threads] : threads;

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
                    ...(isExpanded(p) ? rowsUnder(p).map((t) => t.id) : []),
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
                onOpen={() =>
                  project.board
                    ? onOpenThread(project.board.id)
                    : onOpenBoard(project.id)
                }
                onNewThread={() => onNewThread(project.id)}
              />
            ) : (
              <ProjectGroup
                key={project.id}
                project={project}
                rows={rowsUnder(project)}
                isExpanded={isExpanded(project)}
                posInSet={i + 1}
                setSize={rowCount}
                onExpandedChange={(isOpen) =>
                  onProjectCollapsedChange(project.id, !isOpen)
                }
                onOpenThread={onOpenThread}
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

  // As the nav panel has them.
  if (isFlat) {
    return (
      <>
        {projectsSection}
        <Divider />
        {threadsSection}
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

// `rowPropsFor` for a row that only opens or folds something.
const rowProps = (
  id: string,
  label: string,
  position: NavRowPosition,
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
  ...position
}: {
  row: ThreadRow;
  // The second line, where no project's row above says which it's from.
  hasDetail?: boolean;
  onOpen: (id: string) => void;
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
      {...rowProps(row.id, row.title, position)}
      density="spacious"
      xstyle={rowFocusStyles.ring}
      startContent={
        <ThreadStatusIcon
          status={status}
          label={hasDetail ? undefined : label}
        />
      }
      label={row.title}
      labelLines={1}
      description={hasDetail ? <ThreadRowDetail row={row} /> : undefined}
      endContent={
        isUnder ? undefined : (
          <ThreadStatus activity={activity} lastReplyAt={row.lastReplyAt} />
        )
      }
      onClick={() => onOpen(row.id)}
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
      startContent={
        board && isWaiting(board.status) ? (
          <ThreadStatusIcon
            status={board.status}
            label={THREAD_STATUS[board.status].label}
          />
        ) : (
          <Icon icon={Folder} size="md" color="secondary" />
        )
      }
      label={project.name}
      labelLines={1}
      endContent={
        <>
          {board && threadWork(board.activity) && (
            <ThreadStatus activity={board.activity} />
          )}
          <NewThreadButton project={project} onClick={onNewThread} />
        </>
      }
      onClick={onOpen}
    />
  );
}

function ProjectGroup({
  project,
  rows,
  isExpanded,
  onExpandedChange,
  onOpenThread,
  onNewThread,
  ...position
}: {
  project: ProjectRow;
  rows: readonly ThreadRow[];
  isExpanded: boolean;
  onExpandedChange: (isExpanded: boolean) => void;
  onOpenThread: (id: string) => void;
  onNewThread: () => void;
} & NavRowPosition) {
  const place = { ...position, level: 1 };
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
      {isExpanded && rows.length > 0 && (
        <VStack gap={1} xstyle={styles.nested}>
          {rows.map((row, i) => (
            <ThreadItem
              key={row.id}
              row={row}
              posInSet={i + 1}
              setSize={rows.length}
              level={2}
              onOpen={onOpenThread}
            />
          ))}
        </VStack>
      )}
    </VStack>
  );
}
