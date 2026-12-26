import type { Thread } from "@ai-leash/core/types";
import type { NavLayout, NavTaskThreads } from "@ai-leash/core/workspace";
import { Text } from "@astryxdesign/core/Text";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { expect, screen, waitFor } from "storybook/test";
import { UiHostProvider } from "../host";
import { ExpandNavPanelButton, Pane, TopBand, WorkspaceShell } from "../shell";
import { BoardRow, type BoardRowProps } from "./BoardRow";
import { NavPanel } from "./NavPanel";
import {
  FIXTURE_ICON,
  FIXTURE_NOW,
  fixtureDone,
  fixtureHost,
  fixtureMoreProjects,
  fixtureProjects,
  fixtureThreads,
} from "./navFixtures";
import { ProjectHoverCard } from "./ProjectHoverCard";
import { ProjectRow, type ProjectRowProps } from "./ProjectRow";
import { ThreadHoverCard } from "./ThreadHoverCard";
import { ThreadRow, type ThreadRowProps } from "./ThreadRow";

// The app's container for a row adds what it knows live; here it's made up:
// one thread runs, one waits for the user.
function LiveRow(props: ThreadRowProps) {
  const { id } = props.thread;
  const activity = {
    startedAtMs: id === "auth" ? FIXTURE_NOW - 83_000 : null,
    attention: id === "cart" ? ("approval" as const) : null,
  };
  return (
    <ThreadRow
      {...props}
      activity={activity}
      branchName={id === "cart" ? "fix/cart-totals" : "main"}
      hoverCard={
        <ThreadHoverCard
          thread={props.thread}
          projectName={props.projectName}
          activity={activity}
        />
      }
    />
  );
}

// The shop has its own icon and a project thread at work.
function projectLive(name: string, path: string) {
  const isShop = name === "shop";
  const activity = {
    runningUnder: isShop ? "2 sub-agents running" : "",
  };
  return {
    activity,
    iconSrc: isShop ? FIXTURE_ICON : null,
    hoverCard: (
      <ProjectHoverCard
        name={name}
        path={path}
        branchName="main"
        openThreadCount={isShop ? 3 : 0}
        thread={isShop ? {} : null}
        activity={activity}
      />
    ),
  };
}

function LiveProjectRow(props: ProjectRowProps) {
  return <ProjectRow {...props} {...projectLive(props.name, props.path)} />;
}

function LiveBoardRow(props: BoardRowProps) {
  const live = projectLive(props.projectName, props.projectPath);
  return (
    <BoardRow
      {...props}
      {...live}
      hoverCard={props.isWholeProject ? live.hoverCard : undefined}
    />
  );
}

// The nav panel in a shell, over state that behaves as the app's does. The
// centre says what was last asked for.
function Demo({
  layout: firstLayout = "project",
  isRail = false,
  pageSize,
}: {
  layout?: NavLayout;
  isRail?: boolean;
  // Done threads come so many at a time, not all at once.
  pageSize?: number;
}) {
  const [layout, setLayout] = useState<NavLayout>(firstLayout);
  const [taskThreads, setTaskThreads] = useState<NavTaskThreads>("all");
  const [active, setActive] = useState("auth");
  const [collapsed, setCollapsed] = useState<string[]>([]);
  const [isDoneOpen, setDoneOpen] = useState(false);
  const [removed, setRemoved] = useState<string[]>([]);
  const [done, setDone] = useState<Thread[]>(fixtureDone);
  const [said, setSaid] = useState("nothing");

  const isOpen = (t: Thread) =>
    !removed.includes(t.id) && !done.some((d) => d.id === t.id);
  const projects = fixtureProjects.map((p) => ({
    ...p,
    threads: p.threads.filter(isOpen),
  }));
  const [loaded, setLoaded] = useState(pageSize ?? Number.POSITIVE_INFINITY);
  const doneThreads = done.filter((t) => !removed.includes(t.id));
  const loose = [fixtureThreads.loose].filter(isOpen);
  const all = Object.values(fixtureThreads);
  return (
    <WorkspaceShell
      isNavPanelDefaultCollapsed={isRail}
      navPanel={
        <NavPanel
          activeThreadId={active}
          layout={layout}
          onLayoutChange={setLayout}
          taskThreads={taskThreads}
          onTaskThreadsChange={setTaskThreads}
          projects={projects}
          moreProjects={fixtureMoreProjects}
          collapsedProjects={collapsed}
          onProjectCollapsedChange={(path, isCollapsed) =>
            setCollapsed((paths) =>
              isCollapsed ? [...paths, path] : paths.filter((p) => p !== path),
            )
          }
          onOpenBoard={(path) => {
            setActive(
              projects.find((p) => p.path === path)?.threadId ?? active,
            );
            setSaid(`board ${path}`);
          }}
          onRemoveProject={(path) => setSaid(`remove ${path}`)}
          threads={layout === "flat" ? all.filter(isOpen) : loose}
          doneThreads={doneThreads.slice(0, loaded)}
          doneCount={doneThreads.length}
          onLoadMoreDone={
            loaded < doneThreads.length
              ? () => setLoaded((n) => n + (pageSize ?? 0))
              : undefined
          }
          isDoneOpen={isDoneOpen}
          onDoneOpenChange={setDoneOpen}
          onOpenThread={(id) => {
            setActive(id);
            setSaid(`open ${id}`);
          }}
          onDeleteThread={(t) => setRemoved((ids) => [...ids, t.id])}
          onThreadDoneChange={(id, isDone) =>
            setDone((threads) => {
              const thread = all.find((t) => t.id === id);
              if (!isDone) return threads.filter((t) => t.id !== id);
              return thread ? [thread, ...threads] : threads;
            })
          }
          onMentionThread={(id) => setSaid(`mention ${id}`)}
          onSearch={() => setSaid("search")}
          onNewThread={() => setSaid("new thread")}
          onAddProject={() => setSaid("add project")}
          onOpenSettings={() => setSaid("settings")}
          shortcuts={{ search: "ctrl+k", newThread: "Ctrl+N" }}
          ThreadRowComponent={LiveRow}
          ProjectRowComponent={LiveProjectRow}
          BoardRowComponent={LiveBoardRow}
        />
      }
      centre={
        <Pane band={<TopBand start={<ExpandNavPanelButton />} />}>
          <Text>Last: {said}</Text>
        </Pane>
      }
    />
  );
}

const meta = {
  title: "Nav/NavPanel",
  component: Demo,
  parameters: { layout: "fullscreen" },
  decorators: [
    (Story) => (
      <UiHostProvider host={fixtureHost}>
        <Story />
      </UiHostProvider>
    ),
  ],
} satisfies Meta<typeof Demo>;

export default meta;
type Story = StoryObj<typeof meta>;
type PlayContext = Parameters<NonNullable<Story["play"]>>[0];
type UserEvent = PlayContext["userEvent"];
type Canvas = PlayContext["canvas"];

const treeRow = (canvas: Canvas, name: RegExp) =>
  canvas.getByRole("treeitem", { name });

// Tabs forward until focus is on `target`, and says what was on the way.
async function tabTo(userEvent: UserEvent, target: () => HTMLElement) {
  const passed: string[] = [];
  for (let i = 0; i < 25; i++) {
    await userEvent.tab();
    const on = document.activeElement;
    if (on === target()) return passed;
    passed.push(on?.getAttribute("aria-label") ?? on?.textContent ?? "");
  }
  throw new Error(`Tab never reached the row; passed ${passed.join(", ")}`);
}

async function openRowMenu(userEvent: UserEvent) {
  await userEvent.keyboard("{Shift>}{F10}{/Shift}");
  return waitFor(() => {
    const menu = document.activeElement?.closest<HTMLElement>('[role="menu"]');
    if (!menu) throw new Error("no menu has focus");
    return menu;
  });
}

// Projects → threads as one tree: a single tab stop, entered at the open
// thread. Tab never lands on a row's ⋯. A project's own row opens its board.
export const Grouped: Story = {
  play: async ({ canvas, userEvent }) => {
    const auth = () => treeRow(canvas, /Fix the login redirect/);
    const passed = await tabTo(userEvent, auth);
    await expect(passed.join()).not.toMatch(/options|Cart totals|shop/);

    // The next stop is out of the tree, not the row's ⋯ or the next thread.
    await userEvent.tab();
    const next = document.activeElement;
    await expect(next?.closest('[role="tree"]')).not.toBe(
      auth().closest('[role="tree"]'),
    );
    await userEvent.tab({ shift: true });
    await expect(auth()).toHaveFocus();

    await userEvent.keyboard("{ArrowDown}");
    await expect(treeRow(canvas, /Cart totals/)).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    await expect(canvas.getByText("Last: open cart")).toBeInTheDocument();

    // ← goes to the project, ← again folds it, → unfolds it.
    await userEvent.keyboard("{ArrowLeft}");
    const shop = () => treeRow(canvas, /^shop/);
    await expect(shop()).toHaveFocus();
    await expect(shop()).toHaveAttribute("aria-expanded", "true");
    await userEvent.keyboard("{ArrowLeft}");
    await expect(shop()).toHaveAttribute("aria-expanded", "false");
    await expect(
      canvas.queryByRole("treeitem", { name: /Cart totals/ }),
    ).not.toBeInTheDocument();
    await userEvent.keyboard("{ArrowRight}");
    await expect(shop()).toHaveAttribute("aria-expanded", "true");
    await userEvent.keyboard("{ArrowRight}");
    await expect(treeRow(canvas, /Fix the login redirect/)).toHaveFocus();

    // Enter on the project opens its board, and leaves it unfolded.
    await userEvent.keyboard("{ArrowUp}{Enter}");
    await expect(
      canvas.getByText("Last: board /home/sam/shop"),
    ).toBeInTheDocument();
    await expect(shop()).toHaveAttribute("aria-expanded", "true");
    await expect(shop()).toHaveAttribute("aria-current", "page");

    // Typing a title goes to it.
    await userEvent.keyboard("sea");
    await expect(treeRow(canvas, /Search results/)).toHaveFocus();
  },
};

// A row's menu from the keyboard: Escape comes back to the row, Mention names
// the thread, and deleting a row moves focus to its neighbour.
export const RowMenu: Story = {
  play: async ({ canvas, userEvent }) => {
    const search = () => treeRow(canvas, /Search results/);
    const auth = () => treeRow(canvas, /Fix the login redirect/);
    await tabTo(userEvent, auth);

    // The open thread can't be mentioned in itself.
    const openMenu = await openRowMenu(userEvent);
    await expect(openMenu).toHaveTextContent("Mark as done");
    await expect(openMenu).not.toHaveTextContent("Mention in thread");
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(auth()).toHaveFocus());

    await userEvent.keyboard("{ArrowDown}{ArrowDown}");
    await expect(search()).toHaveFocus();

    await openRowMenu(userEvent);
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(search()).toHaveFocus());

    await openRowMenu(userEvent);
    await userEvent.keyboard("{ArrowDown}{Enter}");
    await waitFor(() =>
      expect(canvas.getByText("Last: mention search")).toBeInTheDocument(),
    );

    search().focus();
    await openRowMenu(userEvent);
    await userEvent.keyboard("{End}{Enter}");
    await waitFor(() =>
      expect(
        canvas.queryByRole("treeitem", { name: /Search results/ }),
      ).not.toBeInTheDocument(),
    );
    await waitFor(() => expect(treeRow(canvas, /^blog/)).toHaveFocus());
  },
};

// A project's own icon on its row, giving way to the chevron that folds it
// while the pointer is over the row; one without an icon has the folder.
export const ProjectIcon: Story = {
  play: async ({ canvas, userEvent }) => {
    const shop = () => treeRow(canvas, /^shop/);
    const chevron = (name: string) => canvas.queryByRole("button", { name });
    const icon = () => shop().querySelector(`img[src="${FIXTURE_ICON}"]`);
    await expect(icon()).toBeInTheDocument();
    await expect(treeRow(canvas, /^blog/).querySelector("img")).toBeNull();
    await expect(chevron("Collapse project")).not.toBeInTheDocument();

    await userEvent.hover(shop());
    await expect(icon()).toBeNull();
    await userEvent.click(
      canvas.getByRole("button", { name: "Collapse project" }),
    );
    await expect(shop()).toHaveAttribute("aria-expanded", "false");
    await expect(chevron("Expand project")).toBeInTheDocument();
    // Folding isn't opening the board.
    await expect(canvas.getByText("Last: nothing")).toBeInTheDocument();
    await userEvent.click(
      canvas.getByRole("button", { name: "Expand project" }),
    );
    await expect(shop()).toHaveAttribute("aria-expanded", "true");

    await userEvent.unhover(shop());
    await expect(icon()).toBeInTheDocument();
  },
};

// "More projects" and the ones under Done are rows like the rest.
export const MoreAndDone: Story = {
  play: async ({ canvas, userEvent }) => {
    await tabTo(userEvent, () => treeRow(canvas, /Fix the login redirect/));
    await userEvent.keyboard("{End}");
    await expect(treeRow(canvas, /More projects \(2\)/)).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    await expect(treeRow(canvas, /dotfiles/)).toBeInTheDocument();
    await expect(treeRow(canvas, /Show less/)).toHaveFocus();

    const done = () => treeRow(canvas, /^Done/);
    await tabTo(userEvent, done);
    await expect(done()).toHaveAttribute("aria-expanded", "false");
    await userEvent.keyboard("{ArrowRight}");
    await expect(done()).toHaveAttribute("aria-expanded", "true");
    await userEvent.keyboard("{End}");
    await expect(treeRow(canvas, /Show all \(7\)/)).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    await expect(treeRow(canvas, /Finished thread 7/)).toBeInTheDocument();
    // The first one is More projects'.
    const [, less] = canvas.getAllByRole("treeitem", { name: /Show less/ });
    await expect(less).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    await expect(
      canvas.queryByRole("treeitem", { name: /Finished thread 7/ }),
    ).not.toBeInTheDocument();
    await expect(treeRow(canvas, /Show all \(7\)/)).toHaveFocus();
  },
};

// Done threads that aren't all loaded: the group still says how many there
// are, and loads the rest as they're asked for.
export const DoneByPage: Story = {
  args: { pageSize: 3 },
  play: async ({ canvas, userEvent }) => {
    const done = () => treeRow(canvas, /^Done/);
    const titles = () =>
      canvas.queryAllByRole("treeitem", { name: /Finished thread/ }).length;
    await expect(done()).toHaveTextContent("7");
    await tabTo(userEvent, done);
    await userEvent.keyboard("{ArrowRight}");
    await expect(titles()).toBe(3);

    const more = () => treeRow(canvas, /Show more/);
    await userEvent.click(more());
    await expect(titles()).toBe(6);
    await userEvent.click(more());
    await expect(titles()).toBe(7);
    await expect(
      canvas.queryByRole("treeitem", { name: /Show more/ }),
    ).not.toBeInTheDocument();
    await userEvent.click(treeRow(canvas, /Show less/));
    await expect(titles()).toBe(5);
    await userEvent.click(treeRow(canvas, /Show all \(7\)/));
    await expect(titles()).toBe(7);
  },
};

// The flat layout: a Projects list and a Threads list of two-line rows, each
// one tab stop.
export const Flat: Story = {
  args: { layout: "flat" },
  play: async ({ canvas, userEvent }) => {
    const row = (name: RegExp) => canvas.getByRole("option", { name });
    const auth = () => row(/Fix the login redirect/);
    // A project's row has its own icon here too.
    await expect(
      row(/^shop/).querySelector(`img[src="${FIXTURE_ICON}"]`),
    ).toBeInTheDocument();
    const passed = await tabTo(userEvent, auth);
    await expect(passed.join()).not.toMatch(/options|Cart totals/);
    await userEvent.keyboard("{ArrowDown}{Enter}");
    await expect(row(/Cart totals/)).toHaveFocus();
    await expect(canvas.getByText("Last: open cart")).toBeInTheDocument();
    await openRowMenu(userEvent);
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(row(/Cart totals/)).toHaveFocus());
  },
};

// The collapsed panel: a vertical toolbar of icons (one tab stop, ↑↓), whose
// folders open as flyouts holding the same rows.
export const IconRail: Story = {
  args: { isRail: true },
  play: async ({ canvas, userEvent }) => {
    const toolbars = canvas.getAllByRole("toolbar");
    await expect(toolbars.length).toBeGreaterThanOrEqual(2);
    const search = () => canvas.getByRole("button", { name: /^Search/ });
    await tabTo(userEvent, search);
    await userEvent.keyboard("{ArrowDown}");
    await expect(
      canvas.getByRole("button", { name: /^New thread/ }),
    ).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    await expect(canvas.getByText("Last: new thread")).toBeInTheDocument();

    const shop = () => canvas.getByRole("button", { name: /^shop/ });
    await userEvent.keyboard("shop");
    await expect(shop()).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    // The flyout's list has its own rows and arrows.
    const thread = await waitFor(() =>
      screen.getByRole("option", { name: /Cart totals/ }),
    );
    // The project's board leads its flyout, its own row being the flyout's.
    await expect(
      screen.getAllByRole("option", { name: /^Board/ })[0],
    ).toBeInTheDocument();
    thread.focus();
    await userEvent.keyboard("{ArrowUp}");
    await expect(
      screen.getByRole("option", { name: /Fix the login redirect/ }),
    ).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    await expect(canvas.getByText("Last: open auth")).toBeInTheDocument();
  },
};
