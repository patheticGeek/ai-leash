// The nav panel: the menu line, the projects and their threads, the Done
// group and Settings. Everything it shows is a prop; it keeps only what's
// unfolded behind "More projects" and in Done.
//
// Keyboard (docs/design-guide.md, "Lists and keyboard"): each section is one
// tab stop with the arrows inside. Grouped by project, Projects is a tree
// (projects → threads: → and ← unfold, fold and move between levels; a
// project's own row opens its board); the thread lists are flat lists; Done is a tree of one group. The
// icon rail is two vertical toolbars, the panel's and its footer's, whose
// groups open as flyouts holding the same lists.
//
// Rows are drawn by `ThreadRowComponent`, `ProjectRowComponent` and
// `BoardRowComponent`: the plain `ThreadRow`, `ProjectRow` and `BoardRow`, or
// an app's containers that add the live props (a running timer, the branch, a
// project's icon, the hover card) to them.

import type { Thread } from "@ai-leash/core/types";
import type { NavLayout, NavTaskThreads } from "@ai-leash/core/workspace";
import { Divider } from "@astryxdesign/core/Divider";
import { Icon } from "@astryxdesign/core/Icon";
import { SideNavItem, SideNavSection } from "@astryxdesign/core/SideNav";
import { VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { sizeVars, spacingVars } from "@astryxdesign/core/theme/tokens.stylex";
import * as stylex from "@stylexjs/stylex";
import {
  Archive,
  Download,
  FolderPlus,
  MessagesSquare,
  Search,
  SettingsIcon,
  SquarePen,
} from "lucide-react";
import { type ComponentType, type ReactNode, use, useState } from "react";
import type { RowAction } from "../primitives/rowActions";
import { rowPropsFor, useRowList } from "../primitives/useRowList";
import { NavPanelCollapseContext } from "../shell/panes";
import { BoardRow, type BoardRowProps } from "./BoardRow";
import { MoreRow } from "./MoreRow";
import { NavFilterMenu } from "./NavFilterMenu";
import { NavList } from "./NavList";
import { NavMenuLine } from "./NavMenuLine";
import { NavPanelFrame } from "./NavPanelFrame";
import {
  boardRowId,
  DONE_ROW,
  FOLD_DONE_ROW,
  MORE_DONE_ROW,
  MORE_PROJECTS_ROW,
  projectRowId,
  VISIBLE_DONE,
} from "./navRows";
import { ProjectRow, type ProjectRowProps } from "./ProjectRow";
import {
  type NavRowPosition,
  ThreadRow,
  type ThreadRowProps,
} from "./ThreadRow";
import { toneStyles, updateTone } from "./tones";

const styles = stylex.create({
  // "No projects / threads yet", inset like the rows' text.
  emptyNote: {
    paddingInline: spacingVars["--spacing-2"],
    paddingBlock: spacingVars["--spacing-2"],
  },
  // The open Done list lives in the side nav's footer, which doesn't scroll
  // or shrink, so it scrolls on its own past a third of the window rather
  // than squeezing the projects out (all of it can be long). Containing the
  // inline size keeps long titles from pushing the end slots out.
  doneList: {
    maxHeight: "33vh",
    overflowY: "auto",
    contain: "inline-size",
  },
  nested: { contain: "inline-size" },
  // The side nav's scroll area is one column the height of the area, so
  // the section titles stay put and only the lists under them scroll
  // (`fillSection`, `NavList`). On the icon rail the area scrolls as a
  // whole, and its items stay centred.
  navFill: { height: "100%", minHeight: 0 },
  navRail: { alignSelf: "stretch", alignItems: "center" },
  // The side nav's own footer gap, which this one child takes over.
  footer: { gap: spacingVars["--spacing-2"] },
  // A Projects/Threads section: its title in a fixed row, its list in a row
  // that takes what's left and may shrink to nothing (a grid row's `0`
  // minimum, where a flex item would keep its content's height).
  fillSection: {
    display: "grid",
    gridTemplateRows: "auto minmax(0, 1fr)",
    gridTemplateColumns: "minmax(0, 1fr)",
    minHeight: 0,
    flexShrink: 1,
  },
  // The flat layout's Projects section, beside a long Threads list: its list
  // row keeps room for up to three project rows (a side-nav row is
  // `--size-element-md`, the list's gap `--spacing-0-5`) and scrolls inside
  // it, and the section won't shrink below that (`min-content` is the grid's
  // track minimums), so the threads give way instead. One style per row
  // count so a project or two takes only its own height.
  projectsMin1: {
    gridTemplateRows: `auto minmax(${sizeVars["--size-element-md"]}, 1fr)`,
    minHeight: "min-content",
  },
  projectsMin2: {
    gridTemplateRows: `auto minmax(calc(2 * ${sizeVars["--size-element-md"]} + ${spacingVars["--spacing-0-5"]}), 1fr)`,
    minHeight: "min-content",
  },
  projectsMin3: {
    gridTemplateRows: `auto minmax(calc(3 * ${sizeVars["--size-element-md"]} + 2 * ${spacingVars["--spacing-0-5"]}), 1fr)`,
    minHeight: "min-content",
  },
  // The grouped layout's Threads section (threads with no project), above the
  // projects: at most a third of the window, scrolling past that, so the
  // projects keep their room.
  threadsMax: { maxHeight: "33vh", flexShrink: 0 },
});

// The flat layout's minimum height for its Projects list, by its row count.
function projectsMinHeight(rowCount: number) {
  if (rowCount >= 3) return styles.projectsMin3;
  if (rowCount === 2) return styles.projectsMin2;
  return rowCount === 1 ? styles.projectsMin1 : null;
}

export interface NavProject {
  id: string;
  path: string;
  name: string;
  // Its project thread (the one its board shows), once it exists.
  threadId?: string;
  // Its open threads, in order (the grouped layout).
  threads: readonly Thread[];
}

// The rows' actions on a thread, shared by every thread row.
export interface NavThreadActions {
  onOpenThread: (id: string) => void;
  onDeleteThread: (thread: Thread) => void;
  onThreadDoneChange: (id: string, isDone: boolean) => void;
  // Puts a mention of the thread into the composer in use.
  onMentionThread: (id: string) => void;
  // Picks the tasks a thread works on.
  onLinkTasks?: (thread: Thread) => void;
  // Has a thread's agent clean up.
  onCleanup?: (thread: Thread) => void;
  // The app's own additions to a thread's menu.
  moreThreadActions?: (thread: Thread) => readonly RowAction[];
}

export interface NavPanelProps extends NavThreadActions {
  // The open thread (a project's board is its project thread).
  activeThreadId: string | null;
  layout: NavLayout;
  onLayoutChange: (layout: NavLayout) => void;
  taskThreads: NavTaskThreads;
  onTaskThreadsChange: (taskThreads: NavTaskThreads) => void;

  projects: readonly NavProject[];
  // The less recent ones, folded away behind "More projects".
  moreProjects?: readonly NavProject[];
  collapsedProjects: readonly string[];
  onProjectCollapsedChange: (path: string, isCollapsed: boolean) => void;
  onOpenBoard: (projectPath: string) => void;
  onRemoveProject: (projectPath: string) => void;

  // The Threads section: every open thread in the flat layout; those with no
  // project in the grouped one, where it shows only while there are some.
  threads: readonly Thread[];
  // Those that are loaded, and how many there are in all.
  doneThreads: readonly Thread[];
  doneCount: number;
  // Loads more of them. Left out: they're all there.
  onLoadMoreDone?: () => void;
  isDoneOpen: boolean;
  onDoneOpenChange: (isOpen: boolean) => void;

  onSearch: () => void;
  onNewThread: () => void;
  onAddProject: () => void;
  onOpenSettings: () => void;
  // Shows "Update available" while given.
  onOpenUpdate?: () => void;

  // Shown beside the actions: `search` as Astryx's `Kbd` takes it, the
  // others as text ("⌃N").
  shortcuts?: { search?: string; newThread?: string; collapse?: string };
  // A dev or preview build's name, beside the logo.
  buildLabel?: string | null;
  // The agents' quota cards, above Settings; the icon rail has no room.
  usage?: ReactNode;
  ThreadRowComponent?: ComponentType<ThreadRowProps>;
  ProjectRowComponent?: ComponentType<ProjectRowProps>;
  BoardRowComponent?: ComponentType<BoardRowProps>;
  // The app's dialogs for the rows' actions.
  children?: ReactNode;
}

const NO_PROJECTS: readonly NavProject[] = [];

// An icon rail item's row props: a button of the rail's toolbar.
function railProps(id: string, label: string) {
  return rowPropsFor(
    id,
    { label, posInSet: 0, setSize: 0 },
    { role: "toolbar", selection: "none", isSelected: false },
  );
}

export function NavPanel({
  activeThreadId,
  layout,
  onLayoutChange,
  taskThreads,
  onTaskThreadsChange,
  projects,
  moreProjects = NO_PROJECTS,
  collapsedProjects,
  onProjectCollapsedChange,
  onOpenBoard,
  onRemoveProject,
  threads,
  doneThreads,
  doneCount,
  onLoadMoreDone,
  isDoneOpen,
  onDoneOpenChange,
  onOpenThread,
  onDeleteThread,
  onThreadDoneChange,
  onMentionThread,
  onLinkTasks,
  onCleanup,
  moreThreadActions,
  onSearch,
  onNewThread,
  onAddProject,
  onOpenSettings,
  onOpenUpdate,
  shortcuts,
  buildLabel,
  usage,
  ThreadRowComponent = ThreadRow,
  ProjectRowComponent = ProjectRow,
  BoardRowComponent = BoardRow,
  children,
}: NavPanelProps) {
  const isRail = use(NavPanelCollapseContext)?.isCollapsed ?? false;
  const isFlat = layout === "flat";
  const [isMoreOpen, setIsMoreOpen] = useState(false);
  const [isAllDoneShown, setIsAllDoneShown] = useState(false);

  // The rail shows every project's folder.
  const shownProjects =
    isRail || isMoreOpen ? [...projects, ...moreProjects] : projects;
  const hasMoreRow = !isRail && moreProjects.length > 0;
  const allProjects = [...projects, ...moreProjects];
  const shownDone = isAllDoneShown
    ? doneThreads
    : doneThreads.slice(0, VISIBLE_DONE);
  const canFoldDone = isAllDoneShown && shownDone.length > VISIBLE_DONE;
  const hasMoreDone = isAllDoneShown
    ? onLoadMoreDone !== undefined
    : doneThreads.length > VISIBLE_DONE || onLoadMoreDone !== undefined;
  const hasThreadsSection = isFlat || threads.length > 0;

  const activeProject = allProjects.find(
    (p) => p.threadId !== undefined && p.threadId === activeThreadId,
  );
  // A project's board is its own row's; only the flat layout and the rail's
  // flyouts have a Board row for it.
  const hasBoardRows = isFlat || isRail;
  const activeBoardRow =
    activeProject &&
    (hasBoardRows
      ? boardRowId(activeProject.path)
      : projectRowId(activeProject.path));
  const selectedRow = activeBoardRow ?? activeThreadId;

  const isExpanded = (project: NavProject) =>
    !collapsedProjects.includes(project.path);
  const rowsUnder = (project: NavProject) => [
    ...(isRail ? [boardRowId(project.path)] : []),
    ...project.threads.map((t) => t.id),
  ];

  // The two toolbars of the icon rail; unused while the panel is expanded.
  const rail = useRowList({
    role: "toolbar",
    selection: "none",
    selectedId: selectedRow,
    ids: [
      "search",
      "new-thread",
      "add-project",
      ...(!isFlat && hasThreadsSection ? ["threads"] : []),
      ...shownProjects.map((p) =>
        isFlat ? boardRowId(p.path) : projectRowId(p.path),
      ),
      ...(isFlat ? ["threads"] : []),
    ],
  });
  const footerRail = useRowList({
    role: "toolbar",
    selection: "none",
    ids: [
      ...(doneCount > 0 ? [DONE_ROW] : []),
      ...(onOpenUpdate ? ["update"] : []),
      "settings",
    ],
  });

  const projectName = ({ projectId }: Thread) =>
    projectId === undefined
      ? "No project"
      : (allProjects.find((p) => p.id === projectId)?.name ?? "");

  const threadRow = (
    thread: Thread,
    position: NavRowPosition,
    isDone = false,
  ) => (
    <ThreadRowComponent
      key={thread.id}
      {...position}
      thread={thread}
      projectName={projectName(thread)}
      hasProjectLine={isFlat && !isDone}
      isSelected={thread.id === activeThreadId}
      isDone={isDone}
      onOpen={onOpenThread}
      onDelete={onDeleteThread}
      onDoneChange={onThreadDoneChange}
      onMention={onMentionThread}
      onLinkTasks={onLinkTasks}
      onCleanup={onCleanup}
      moreActions={moreThreadActions}
    />
  );

  const boardRow = (project: NavProject, position: NavRowPosition) => (
    <BoardRowComponent
      key={project.path}
      {...position}
      projectPath={project.path}
      projectName={project.name}
      threadId={project.threadId}
      isWholeProject={isFlat}
      isOnRail={isFlat && isRail}
      isSelected={project === activeProject}
      onOpen={onOpenBoard}
      onMention={onMentionThread}
      onRemove={onRemoveProject}
    />
  );

  const threadList = (isScrollable: boolean) => (
    <NavList
      label="Threads"
      ids={threads.map((t) => t.id)}
      selectedId={selectedRow}
      isScrollable={isScrollable}
    >
      {threads.map((t, i) =>
        threadRow(t, { posInSet: i + 1, setSize: threads.length }),
      )}
    </NavList>
  );

  // A project's rows: its threads, nested in the tree, or (the rail's flyout)
  // a list of their own led by its board, which there has no row to be.
  const projectRows = (project: NavProject) => {
    const level = isRail ? undefined : 2;
    const before = isRail ? 1 : 0;
    const setSize = project.threads.length + before;
    return [
      ...(isRail ? [boardRow(project, { posInSet: 1, setSize })] : []),
      ...project.threads.map((t, i) =>
        threadRow(t, { posInSet: i + 1 + before, setSize, level }),
      ),
    ];
  };

  const topRowCount = shownProjects.length + (hasMoreRow ? 1 : 0);
  const topRow = (project: NavProject, index: number) => {
    const position: NavRowPosition = {
      posInSet: index + 1,
      setSize: topRowCount,
      level: isFlat ? undefined : 1,
    };
    if (isFlat) return boardRow(project, position);
    return (
      <ProjectRowComponent
        key={project.path}
        {...position}
        path={project.path}
        name={project.name}
        threadId={project.threadId}
        isOnRail={isRail}
        isSelected={project === activeProject}
        isExpanded={isExpanded(project)}
        onExpandedChange={(path, open) => onProjectCollapsedChange(path, !open)}
        onOpen={onOpenBoard}
        onMention={onMentionThread}
        onRemove={onRemoveProject}
      >
        {isRail ? (
          <NavList
            label={project.name}
            ids={rowsUnder(project)}
            selectedId={selectedRow}
          >
            {projectRows(project)}
          </NavList>
        ) : (
          <VStack gap={1} xstyle={styles.nested}>
            {projectRows(project)}
          </VStack>
        )}
      </ProjectRowComponent>
    );
  };

  const projectSection = (
    <SideNavSection
      title="Projects"
      // The rail hides the title only visually, which would leave the menu a
      // tab stop out of sight.
      endContent={
        isRail ? undefined : (
          <NavFilterMenu
            layout={layout}
            onLayoutChange={onLayoutChange}
            taskThreads={taskThreads}
            onTaskThreadsChange={onTaskThreadsChange}
          />
        )
      }
      xstyle={
        !isRail && [
          styles.fillSection,
          isFlat && projectsMinHeight(topRowCount),
        ]
      }
    >
      {isRail ? (
        shownProjects.map(topRow)
      ) : allProjects.length === 0 ? (
        <Text type="supporting" color="secondary" xstyle={styles.emptyNote}>
          No projects yet
        </Text>
      ) : (
        <NavList
          label="Projects"
          isTree={!isFlat}
          isScrollable
          gap={0.5}
          ids={[
            ...shownProjects.flatMap((p) =>
              isFlat
                ? [boardRowId(p.path)]
                : [
                    projectRowId(p.path),
                    ...(isExpanded(p) ? rowsUnder(p) : []),
                  ],
            ),
            ...(hasMoreRow ? [MORE_PROJECTS_ROW] : []),
          ]}
          selectedId={selectedRow}
          onExpandedChange={(id, open) => {
            const project = shownProjects.find(
              (p) => projectRowId(p.path) === id,
            );
            if (project) onProjectCollapsedChange(project.path, !open);
          }}
        >
          {shownProjects.map(topRow)}
          {hasMoreRow && (
            <MoreRow
              id={MORE_PROJECTS_ROW}
              label={
                isMoreOpen
                  ? "Show less"
                  : `More projects (${moreProjects.length})`
              }
              posInSet={topRowCount}
              setSize={topRowCount}
              level={isFlat ? undefined : 1}
              onClick={() => setIsMoreOpen(!isMoreOpen)}
            />
          )}
        </NavList>
      )}
    </SideNavSection>
  );

  const threadsSection = (
    <SideNavSection
      title="Threads"
      xstyle={!isRail && [styles.fillSection, !isFlat && styles.threadsMax]}
    >
      {isRail ? (
        // On the icon rail the threads are one icon with a flyout, the way a
        // project's folder is when they're grouped.
        <SideNavItem
          {...railProps("threads", "Threads")}
          label="Threads"
          icon={MessagesSquare}
          collapsible={false}
        >
          {threadList(false)}
        </SideNavItem>
      ) : threads.length === 0 ? (
        <Text type="supporting" color="secondary" xstyle={styles.emptyNote}>
          No threads yet
        </Text>
      ) : (
        threadList(true)
      )}
    </SideNavSection>
  );

  const doneMoreRows = [
    ...(hasMoreDone
      ? [
          {
            id: MORE_DONE_ROW,
            // Only what's loaded can be shown at once.
            label: onLoadMoreDone ? "Show more" : `Show all (${doneCount})`,
            onClick: () => {
              if (isAllDoneShown || doneThreads.length <= VISIBLE_DONE) {
                onLoadMoreDone?.();
              }
              setIsAllDoneShown(true);
            },
          },
        ]
      : []),
    ...(canFoldDone
      ? [
          {
            // One button turning into the other keeps the focus.
            id: hasMoreDone ? FOLD_DONE_ROW : MORE_DONE_ROW,
            label: "Show less",
            onClick: () => setIsAllDoneShown(false),
          },
        ]
      : []),
  ];
  const doneSize = shownDone.length + doneMoreRows.length;
  const doneLevel = isRail ? undefined : 2;
  const doneRows = [
    ...shownDone.map((t, i) =>
      threadRow(
        t,
        { posInSet: i + 1, setSize: doneSize, level: doneLevel },
        true,
      ),
    ),
    ...doneMoreRows.map((row, i) => (
      <MoreRow
        key={row.id}
        {...row}
        posInSet={shownDone.length + i + 1}
        setSize={doneSize}
        level={doneLevel}
      />
    )),
  ];
  const doneIds = [
    ...shownDone.map((t) => t.id),
    ...doneMoreRows.map((row) => row.id),
  ];
  const doneItem = (
    <SideNavItem
      {...(isRail
        ? railProps(DONE_ROW, "Done")
        : rowPropsFor(
            DONE_ROW,
            {
              label: "Done",
              posInSet: 1,
              setSize: 1,
              level: 1,
              isExpanded: isDoneOpen,
            },
            { role: "tree", selection: "none", isSelected: false },
          ))}
      label="Done"
      icon={Archive}
      collapsible={false}
      onClick={() => onDoneOpenChange(!isDoneOpen)}
      endContent={
        <Text type="supporting" hasTabularNumbers xstyle={toneStyles.muted}>
          {doneCount}
        </Text>
      }
    >
      {isRail ? (
        <VStack xstyle={styles.doneList}>
          <NavList label="Done" ids={doneIds} selectedId={selectedRow}>
            {doneRows}
          </NavList>
        </VStack>
      ) : (
        isDoneOpen && (
          <VStack gap={1} xstyle={styles.doneList}>
            {doneRows}
          </VStack>
        )
      )}
    </SideNavItem>
  );

  // On the rail these are the toolbar's; expanded, plain buttons with a tab
  // stop each (set back explicitly, as the toolbar's roving one is an
  // attribute it leaves behind on the element).
  const footerItemProps = (id: string, label: string) =>
    isRail ? railProps(id, label) : { tabIndex: 0 };

  return (
    <NavPanelFrame
      buildLabel={buildLabel}
      collapseShortcut={shortcuts?.collapse}
      footer={
        <VStack
          {...(isRail && {
            ...footerRail.listProps,
            "aria-label": "Done and settings",
            "aria-orientation": "vertical" as const,
          })}
          xstyle={[styles.footer, isRail && styles.navRail]}
        >
          {/* Done is pinned here, just above Settings, so it stays put
              however long the projects/threads above it get (#69); only the
              lists above scroll. */}
          {doneCount > 0 && (
            <>
              <SideNavSection title="Done" isHeaderHidden>
                {isRail ? (
                  doneItem
                ) : (
                  <NavList
                    label="Done"
                    isTree
                    ids={[DONE_ROW, ...(isDoneOpen ? doneIds : [])]}
                    selectedId={selectedRow}
                    onExpandedChange={(_, open) => onDoneOpenChange(open)}
                  >
                    {doneItem}
                  </NavList>
                )}
              </SideNavSection>
              {/* A rule between Done and Settings. */}
              <Divider />
            </>
          )}
          <SideNavSection title="App" isHeaderHidden>
            {/* The agents' quota, in the same list as Settings so it takes
                the list's own spacing; too narrow for the icon rail. */}
            {!isRail && usage}
            {onOpenUpdate && (
              // A green icon and label, so a new release is noticed without
              // shouting; green is the "good news" role. No version number:
              // releases aren't versioned for users yet.
              <SideNavItem
                {...footerItemProps("update", "Update available")}
                label="Update available"
                icon={<Icon icon={Download} color="success" />}
                xstyle={updateTone}
                onClick={onOpenUpdate}
              />
            )}
            <SideNavItem
              {...footerItemProps("settings", "Settings")}
              label="Settings"
              icon={SettingsIcon}
              onClick={onOpenSettings}
            />
          </SideNavSection>
        </VStack>
      }
    >
      <VStack
        {...(isRail && {
          ...rail.listProps,
          "aria-label": "Projects and threads",
          "aria-orientation": "vertical" as const,
        })}
        xstyle={isRail ? styles.navRail : styles.navFill}
      >
        {/* Same order as the shell-side-nav template: the menu, the projects
            (and, flat, a rule and the threads). No rule under the menu: its
            outlined buttons already set it apart. Done is in the footer. */}
        <SideNavSection title="Menu" isHeaderHidden>
          {isRail ? (
            // The rail has no room for a line, so there they're icon rows.
            <>
              <SideNavItem
                {...railProps("search", "Search")}
                label="Search"
                icon={Search}
                onClick={onSearch}
              />
              <SideNavItem
                {...railProps("new-thread", "New thread")}
                label="New thread"
                icon={SquarePen}
                onClick={onNewThread}
              />
              <SideNavItem
                {...railProps("add-project", "Add project")}
                label="Add project"
                icon={FolderPlus}
                onClick={onAddProject}
              />
            </>
          ) : (
            <NavMenuLine
              searchKeys={shortcuts?.search}
              newThreadShortcut={shortcuts?.newThread}
              onSearch={onSearch}
              onNewThread={onNewThread}
              onAddProject={onAddProject}
            />
          )}
        </SideNavSection>
        {/* Grouped, the threads with no project go above the projects, and
            only while there are some: New thread, then No project in its
            picker, is the way in. Flat, every thread goes below them. */}
        {!isFlat && hasThreadsSection && (
          <>
            {threadsSection}
            <Divider />
          </>
        )}
        {projectSection}
        {isFlat && (
          <>
            <Divider />
            {threadsSection}
          </>
        )}
      </VStack>
      {children}
    </NavPanelFrame>
  );
}
