import type { Thread } from "@ai-leash/core/types";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { expect, fn, screen, waitFor, within } from "storybook/test";
import {
  actions,
  attic,
  board,
  done,
  feed,
  laptop,
  loose,
  permission,
  phone,
  projects,
  quotas,
  threads,
} from "./storyFixtures";
import type { DonePages } from "./ThreadLists";
import { ThreadsScreen, type ThreadsScreenProps } from "./ThreadsScreen";

const noneDone: DonePages = {
  count: 0,
  hasMore: false,
  isLoading: false,
  error: null,
  onLoadMore: fn(),
};

const meta = {
  title: "Mobile/ThreadsScreen",
  component: ThreadsScreen,
  args: {
    computers: [laptop, attic],
    current: laptop,
    isComputersOpen: false,
    onComputersOpenChange: fn(),
    onSelectComputer: fn(),
    onAddComputer: fn(),
    projects,
    threads: [...threads, feed, loose],
    prompts: [permission],
    view: { layout: "project", taskThreads: "all" },
    onViewChange: fn(),
    isFilterOpen: false,
    onFilterOpenChange: fn(),
    collapsedProjects: [],
    onProjectCollapsedChange: fn(),
    done: noneDone,
    isDoneOpen: false,
    onDoneOpenChange: fn(),
    onOpenThread: fn(),
    onOpenThreadMenu: fn(),
    menuThread: null,
    menuSheet: null,
    onMenuSheetChange: fn(),
    actions,
    menuProject: null,
    projectMenuSheet: null,
    onProjectMenuSheetChange: fn(),
    projectActions: {
      onOpenThread: fn(),
      onMention: fn(),
      onRemove: fn(),
      isRemoving: false,
    },
    projectIcons: {},
    onOpenProjectMenu: fn(),
    onOpenBoard: fn(),
    onNewThread: fn(),
    isSearchOpen: false,
    onSearchOpenChange: fn(),
    onOpenFound: fn(),
    onOpenFoundBoard: fn(),
    quotas,
    limits: quotas,
    isLimitsOpen: false,
    onLimitsOpenChange: fn(),
    search: {
      query: "",
      onQueryChange: fn(),
      found: [],
      withTasks: [],
      isLoading: false,
    },
    onOpenSettings: fn(),
    onRetry: fn(),
    onRetryList: fn(),
    onConnect: fn(),
    onUpdate: fn(),
  },
  decorators: [phone],
} satisfies Meta<typeof ThreadsScreen>;

export default meta;
type Story = StoryObj<typeof meta>;
type Canvas = Parameters<NonNullable<Story["play"]>>[0]["canvas"];

const rowsOf = (
  canvas: Canvas,
  list: "Waiting for you" | "Projects" | "Threads" | "Done",
) => [
  ...(canvas
    .getAllByLabelText(list, { selector: "[data-row-list]" })
    // The filter has a list of that name too.
    .find((found) => !found.closest("dialog"))
    ?.querySelectorAll<HTMLElement>("[data-row-label]") ?? []),
];
// How a row's thread is, which only its icon says.
const statusOf = (row: HTMLElement) =>
  within(row).queryAllByRole("img")[0]?.getAttribute("aria-label");
const labels = (rows: HTMLElement[]) => rows.map((r) => r.dataset.rowLabel);

// Keeps what the user changes, as the app does.
function Kept({
  doneToLoad = [],
  ...props
}: ThreadsScreenProps & { doneToLoad?: readonly Thread[] }) {
  const [view, setView] = useState(props.view);
  const [isFilterOpen, setIsFilterOpen] = useState(props.isFilterOpen);
  const [collapsed, setCollapsed] = useState(props.collapsedProjects);
  const [isDoneOpen, setIsDoneOpen] = useState(props.isDoneOpen);
  const [loaded, setLoaded] = useState(5);
  const [query, setQuery] = useState(props.search.query);
  return (
    <ThreadsScreen
      {...props}
      threads={[...props.threads, ...doneToLoad.slice(0, loaded)]}
      view={view}
      onViewChange={(next) => {
        props.onViewChange(next);
        setView(next);
      }}
      isFilterOpen={isFilterOpen}
      onFilterOpenChange={setIsFilterOpen}
      collapsedProjects={collapsed}
      onProjectCollapsedChange={(id, isCollapsed) => {
        props.onProjectCollapsedChange(id, isCollapsed);
        setCollapsed(isCollapsed ? [...collapsed, id] : []);
      }}
      done={{
        ...props.done,
        hasMore: loaded < doneToLoad.length,
        onLoadMore: () => setLoaded(doneToLoad.length),
      }}
      search={{ ...props.search, query, onQueryChange: setQuery }}
      isDoneOpen={isDoneOpen}
      onDoneOpenChange={(isOpen) => {
        props.onDoneOpenChange(isOpen);
        setIsDoneOpen(isOpen);
      }}
    />
  );
}

function WithMenu(props: ThreadsScreenProps) {
  const [sheet, setSheet] = useState(props.menuSheet);
  return (
    <ThreadsScreen
      {...props}
      menuSheet={sheet}
      onMenuSheetChange={setSheet}
      onOpenThreadMenu={(id) => {
        props.onOpenThreadMenu(id);
        setSheet("menu");
      }}
    />
  );
}

// Those that wait for an answer, then as the nav panel: threads without a
// project, then each project's, latest first. One line each.
export const GroupedByProject: Story = {
  render: (args) => <Kept {...args} />,
  play: async ({ args, canvas, userEvent }) => {
    const waiting = rowsOf(canvas, "Waiting for you");
    await expect(labels(waiting)).toEqual(["Speed up the checkout page"]);
    await expect(statusOf(waiting[0])).toBe("Needs permission");
    await expect(within(waiting[0]).getByText("studio")).toBeVisible();
    await userEvent.click(waiting[0]);
    await expect(args.onOpenThread).toHaveBeenCalledWith("checkout");
    await expect(labels(rowsOf(canvas, "Threads"))).toEqual([
      "Which image format is smallest?",
    ]);
    await expect(labels(rowsOf(canvas, "Projects"))).toEqual([
      "studio",
      "Add search to the gallery",
      "Speed up the checkout page",
      "Fix the flaky upload test",
      "blog",
      "Add an RSS feed",
    ]);
    // A sub-agent's request counts for its owner.
    const [, search, checkout, tests, , rss] = rowsOf(canvas, "Projects");
    await expect(
      within(checkout).getByRole("img", { name: "Needs permission" }),
    ).toBeVisible();
    await expect(
      within(search).getByRole("img", { name: "Running" }),
    ).toBeVisible();
    await expect(within(search).getByText("1m 35s")).toBeVisible();
    await expect(within(tests).getByText("2h")).toBeVisible();
    // Its turn is over, its sub-agent isn't: it still works.
    await expect(
      within(rss).getByRole("img", { name: "1 sub-agent running" }),
    ).toBeVisible();
    await expect(within(rss).queryByText("3m")).toBeNull();

    rowsOf(canvas, "Projects")[0].focus();
    await userEvent.keyboard("{ArrowLeft}");
    await expect(args.onProjectCollapsedChange).toHaveBeenCalledWith(
      "studio",
      true,
    );
    await expect(labels(rowsOf(canvas, "Projects"))).toEqual([
      "studio",
      "blog",
      "Add an RSS feed",
    ]);
    // The chevron does the same; the row opens its board.
    const chevron = within(rowsOf(canvas, "Projects")[0]).getByRole("button", {
      name: "Expand project",
    });
    await userEvent.click(chevron);
    await expect(rowsOf(canvas, "Projects")).toHaveLength(6);
    await expect(args.onOpenBoard).not.toHaveBeenCalled();
    rowsOf(canvas, "Projects")[0].focus();
    await userEvent.keyboard("{ArrowDown}{Enter}");
    await expect(args.onOpenThread).toHaveBeenCalledWith("search");
    await userEvent.click(rowsOf(canvas, "Projects")[0]);
    await expect(args.onOpenBoard).toHaveBeenCalledWith("studio");
    await expect(rowsOf(canvas, "Projects")).toHaveLength(6);
  },
};

// Every thread in one list, each with a second line: its project, what runs under
// it, and its branch.
export const FlatList: Story = {
  args: {
    view: { layout: "flat", taskThreads: "all" },
    threads: [
      { ...threads[0], branch: "steady-uploads" },
      ...threads.slice(1),
    ].concat(feed, loose),
  },
  play: async ({ args, canvas, userEvent }) => {
    await expect(labels(rowsOf(canvas, "Projects"))).toEqual([
      "studio",
      "blog",
    ]);
    await expect(labels(rowsOf(canvas, "Threads"))).toEqual([
      "Add search to the gallery",
      "Add an RSS feed",
      "Speed up the checkout page",
      "Fix the flaky upload test",
      "Which image format is smallest?",
    ]);
    const rows = rowsOf(canvas, "Threads");
    await expect(rows.map(statusOf)).toEqual([
      "Running",
      "1 sub-agent running",
      "Needs permission",
      "Finished",
      "Idle",
    ]);
    await expect(within(rows[1]).getByText("blog")).toBeVisible();
    await expect(
      within(rows[1]).getAllByRole("img", { name: "1 sub-agent running" })[1],
    ).toHaveTextContent("1");
    await expect(within(rows[3]).getByText("studio")).toBeVisible();
    await expect(within(rows[3]).getByText("steady-uploads")).toBeVisible();
    await expect(within(rows[4]).getByText("No project")).toBeVisible();
    await userEvent.click(rowsOf(canvas, "Projects")[1]);
    await expect(args.onOpenBoard).toHaveBeenCalledWith("blog");
    await userEvent.click(rowsOf(canvas, "Threads")[2]);
    await expect(args.onOpenThread).toHaveBeenCalledWith("checkout");
  },
};

// Folded away at the bottom, as in the nav panel: the latest five, then all, as
// they load.
// What was told before stays under the notice.
export const ListFailed: Story = {
  args: { listError: "database is locked" },
  play: async ({ args, canvas, userEvent }) => {
    await canvas.findByText("Couldn't load your threads");
    await userEvent.click(canvas.getByRole("button", { name: "Try again" }));
    await expect(args.onRetryList).toHaveBeenCalled();
  },
};

export const DoneThreads: Story = {
  args: { done: { ...noneDone, count: 6 } },
  render: (args) => <Kept {...args} doneToLoad={done} />,
  play: async ({ args, canvas, userEvent }) => {
    const names = () => labels(rowsOf(canvas, "Done"));
    await expect(names()).toEqual(["Done"]);
    const [group] = rowsOf(canvas, "Done");
    await expect(group).toHaveAttribute("aria-expanded", "false");
    await expect(within(group).getByText("6")).toBeVisible();

    await userEvent.click(group);
    await expect(args.onDoneOpenChange).toHaveBeenCalledWith(true);
    await expect(names()).toEqual([
      "Done",
      "Add a dark theme",
      "Rename the cart",
      "Resize old photos",
      "Fix the footer links",
      "Update the readme",
      "Show all",
    ]);
    await userEvent.click(canvas.getByText("Show all"));
    await expect(names().slice(-2)).toEqual([
      "Remove the old banner",
      "Show less",
    ]);

    await userEvent.click(canvas.getByText("Add a dark theme"));
    await expect(args.onOpenThread).toHaveBeenCalledWith("done-0");
    await userEvent.pointer({
      keys: "[MouseRight]",
      target: canvas.getByText("Rename the cart"),
    });
    await expect(args.onOpenThreadMenu).toHaveBeenCalledWith("done-1");

    rowsOf(canvas, "Done")[1].focus();
    await userEvent.keyboard("{ArrowLeft}{ArrowLeft}");
    await expect(names()).toEqual(["Done"]);
  },
};

// One of them runs, so the list has it too.
export const DoneThreadsInTheFlatList: Story = {
  args: {
    threads: [...threads, { ...done[0], state: "running" }],
    done: { ...noneDone, count: 1 },
    view: { layout: "flat", taskThreads: "all" },
    isDoneOpen: true,
  },
  play: async ({ canvas }) => {
    await expect(labels(rowsOf(canvas, "Threads"))).not.toContain(
      "Add a dark theme",
    );
    const rows = rowsOf(canvas, "Done");
    await expect(labels(rows)).toEqual(["Done", "Add a dark theme"]);
    await expect(
      within(rows[1]).getByRole("img", { name: "Running" }),
    ).toBeVisible();
  },
};

export const LoadingDoneThreads: Story = {
  args: { done: { ...noneDone, count: 40, isLoading: true }, isDoneOpen: true },
  play: async ({ canvas }) => {
    await expect(labels(rowsOf(canvas, "Done"))).toEqual(["Done"]);
    await expect(canvas.getByText("40")).toBeVisible();
  },
};

export const DoneThreadsFailed: Story = {
  args: {
    done: { ...noneDone, count: 40, error: "The computer took too long." },
    isDoneOpen: true,
  },
  play: async ({ args, canvas, userEvent }) => {
    await userEvent.click(canvas.getByText("Couldn't load them. Try again"));
    await expect(args.done.onLoadMore).toHaveBeenCalledOnce();
  },
};

// With all of them shown, the next page is a tap away, or a scroll.
export const MoreDoneThreads: Story = {
  args: {
    threads: [...threads, ...done],
    done: { ...noneDone, count: 40, hasMore: true },
    isDoneOpen: true,
  },
  play: async ({ args, canvas, userEvent }) => {
    await userEvent.click(canvas.getByText("Show all"));
    await expect(args.done.onLoadMore).toHaveBeenCalled();
    await expect(canvas.getByText("Remove the old banner")).toBeVisible();
    await expect(canvas.getByText("Show more")).toBeVisible();
  },
};

// The nav panel's menu, as a sheet: it stays while its choices are tried.
export const Filtering: Story = {
  render: (args) => <Kept {...args} />,
  play: async ({ args, canvas, userEvent }) => {
    await userEvent.click(
      canvas.getByRole("button", { name: "Filter the nav panel" }),
    );
    const sheet = within(
      await screen.findByRole("dialog", { name: "Filter the nav panel" }),
    );
    const pick = async (name: string) => {
      const row = sheet.getByRole("option", { name });
      row.focus();
      await userEvent.keyboard("{Enter}");
      await waitFor(() =>
        expect(sheet.getByRole("option", { name })).toHaveAttribute(
          "aria-selected",
          "true",
        ),
      );
    };
    await pick("Flat list");
    await expect(args.onViewChange).toHaveBeenLastCalledWith({
      layout: "flat",
      taskThreads: "all",
    });
    await expect(labels(rowsOf(canvas, "Threads"))).toContain(
      "Add an RSS feed",
    );
    await pick("Grouped at the top");
    await waitFor(() =>
      expect(labels(rowsOf(canvas, "Threads"))[0]).toBe(
        "Speed up the checkout page",
      ),
    );
    await pick("Hidden");
    await waitFor(() =>
      expect(labels(rowsOf(canvas, "Threads"))).not.toContain(
        "Speed up the checkout page",
      ),
    );
    // What waits for the user is never hidden.
    await expect(labels(rowsOf(canvas, "Waiting for you"))).toEqual([
      "Speed up the checkout page",
    ]);
    await pick("Grouped by project");
    await expect(labels(rowsOf(canvas, "Threads"))).not.toContain(
      "Add an RSS feed",
    );
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  },
};

// A project's own thread is behind its board, which the project's row opens: that
// says how the thread is.
export const ProjectThread: Story = {
  args: {
    threads: [board, feed],
    prompts: [
      {
        kind: "permission",
        request: { ...permission.request, ownerThreadId: "board" } as never,
      },
    ],
  },
  render: (args) => <Kept {...args} />,
  play: async ({ args, canvas, userEvent }) => {
    await expect(labels(rowsOf(canvas, "Projects"))).toEqual([
      "studio",
      "blog",
      "Add an RSS feed",
    ]);
    const [row] = rowsOf(canvas, "Projects");
    await expect(
      within(row).getByRole("img", { name: "Needs permission" }),
    ).toBeVisible();
    await userEvent.click(row);
    await expect(args.onOpenBoard).toHaveBeenCalledWith("studio");
  },
};

export const ProjectThreadInTheFlatList: Story = {
  args: {
    ...ProjectThread.args,
    view: { layout: "flat", taskThreads: "all" },
  },
  play: async ({ args, canvas, userEvent }) => {
    const [studio] = rowsOf(canvas, "Projects");
    await expect(
      within(studio).getByRole("img", { name: "Needs permission" }),
    ).toBeVisible();
    await expect(labels(rowsOf(canvas, "Threads"))).toEqual([
      "Add an RSS feed",
    ]);
    await userEvent.click(studio);
    await expect(args.onOpenBoard).toHaveBeenCalledWith("studio");
  },
};

// The five opened last, in their usual order; the rest behind a row.
export const ManyProjects: Story = {
  args: {
    projects: [
      ...projects,
      ...["a", "b", "c", "d"].map((name, i) => ({
        id: name,
        name,
        lastOpenedAt: i,
      })),
    ],
    threads: [feed],
  },
  play: async ({ canvas, userEvent }) => {
    const names = () => labels(rowsOf(canvas, "Projects"));
    await expect(names()).toEqual([
      "studio",
      "blog",
      "Add an RSS feed",
      "b",
      "c",
      "d",
      "More projects (1)",
    ]);
    await userEvent.click(canvas.getByText("More projects"));
    await expect(names().slice(-2)).toEqual(["a", "Show less"]);
  },
};

// The computer keeps its prompts from phones, and says only that one waits.
export const WaitingOnTheComputer: Story = {
  args: {
    prompts: [],
    threads: [{ ...threads[0], waitingFor: "question" }],
    view: { layout: "flat", taskThreads: "all" },
  },
  play: async ({ canvas }) => {
    await expect(statusOf(rowsOf(canvas, "Waiting for you")[0])).toBe(
      "Asked a question",
    );
  },
};

// A newer desktop asks something this app has no screen for.
export const WaitingOnSomethingNew: Story = {
  args: {
    prompts: [
      {
        kind: "unknown",
        request: { id: "sign", threadId: "sub", ownerThreadId: "checkout" },
      },
    ],
    threads: [...threads, { ...board, waitingFor: "unknown" }],
    view: { layout: "flat", taskThreads: "all" },
  },
  play: async ({ canvas }) => {
    await expect(rowsOf(canvas, "Waiting for you").map(statusOf)).toEqual([
      "Answer on your computer",
      "Answer on your computer",
    ]);
    await expect(
      within(rowsOf(canvas, "Projects")[0]).getByRole("img", {
        name: "Answer on your computer",
      }),
    ).toBeVisible();
  },
};

// A thread whose own turn is over runs for as long as its sub-agents and
// background terminals do, which is what its icon says then. A long project name
// is cut short.
export const RunningUnderThreads: Story = {
  args: {
    prompts: [],
    view: { layout: "flat", taskThreads: "all" },
    projects: [
      ...projects,
      {
        id: "long",
        name: "a-project-with-quite-a-long-name-for-one-line",
        lastOpenedAt: 0,
      },
    ],
    threads: [
      { ...threads[1], runningSubAgents: 1 },
      { ...threads[2], runningSubAgents: 2, runningTerminals: 1 },
      {
        ...threads[0],
        projectId: "long",
        runningTerminals: 12,
      },
      {
        ...threads[0],
        id: "none",
        title: "Update the readme",
        updatedAt: 0,
      },
    ],
  },
  play: async ({ canvas }) => {
    const rows = rowsOf(canvas, "Threads");
    await expect(rows.map(statusOf)).toEqual([
      "Running",
      "Running",
      "12 background terminals running",
      "Finished",
    ]);
    await expect(within(rows[2]).getByText(/a-project/)).toBeVisible();
    await expect(within(rows[2]).queryByText("2h")).toBeNull();
    await expect(within(rows[3]).getByText("2h")).toBeVisible();
  },
};

export const SwitchingComputers: Story = {
  play: async ({ args, userEvent }) => {
    await userEvent.tab();
    await userEvent.keyboard("{Enter}");
    await expect(args.onComputersOpenChange).toHaveBeenCalledWith(true);
  },
};

export const Reconnecting: Story = {
  args: {
    current: {
      ...laptop,
      connection: {
        phase: "retrying",
        hostName: "studio-laptop",
        detail: "Failed to connect to /192.168.1.20:4000",
      },
    },
  },
  play: async ({ args, canvas, userEvent }) => {
    await expect(canvas.getByText("Can't reach studio-laptop")).toBeVisible();
    await userEvent.click(canvas.getByRole("button", { name: "Retry now" }));
    await expect(args.onRetry).toHaveBeenCalled();
  },
};

// It stopped trying: the user disconnected, or the computer removed the phone.
export const Offline: Story = {
  args: {
    current: {
      ...laptop,
      connection: {
        phase: "offline",
        hostName: "studio-laptop",
        detail: "This phone isn't paired with studio-laptop.",
      },
    },
  },
  play: async ({ args, canvas, userEvent }) => {
    await expect(canvas.getByText("Offline")).toBeVisible();
    await userEvent.click(canvas.getByRole("button", { name: "Connect" }));
    await expect(args.onConnect).toHaveBeenCalled();
  },
};

// The two apps' versions have nothing in common: it waits for an update, and
// has none of the computer's threads.
export const PhoneTooOld: Story = {
  args: {
    current: {
      ...laptop,
      connection: {
        phase: "offline",
        hostName: "studio-laptop",
        detail: "Update AI Leash on your phone to connect to studio-laptop.",
        outdated: "phone",
      },
    },
    projects: [],
    threads: [],
    prompts: [],
  },
  play: async ({ args, canvas, userEvent }) => {
    await expect(
      canvas.getByText(
        "Update AI Leash on your phone to connect to studio-laptop",
      ),
    ).toBeVisible();
    await expect(canvas.getByText("Update needed")).toBeVisible();
    await expect(canvas.queryByText("No threads yet")).toBeNull();
    await expect(
      canvas.queryByRole("button", { name: "New thread" }),
    ).toBeNull();
    await userEvent.click(
      canvas.getByRole("button", { name: "Download update" }),
    );
    await expect(args.onUpdate).toHaveBeenCalled();
    await userEvent.click(canvas.getByRole("button", { name: "Try again" }));
    await expect(args.onConnect).toHaveBeenCalled();
    // The other computers are still a tap away.
    await userEvent.click(
      canvas.getByRole("button", { name: /Switch computer$/ }),
    );
    await expect(args.onComputersOpenChange).toHaveBeenCalledWith(true);
  },
};

export const ComputerTooOld: Story = {
  args: {
    current: {
      ...laptop,
      connection: {
        phase: "offline",
        hostName: "studio-laptop",
        detail: "Update AI Leash on studio-laptop to connect to it.",
        outdated: "computer",
      },
    },
    projects: [],
    threads: [],
    prompts: [],
  },
  play: async ({ args, canvas, userEvent }) => {
    await expect(
      canvas.getByText("Update AI Leash on studio-laptop"),
    ).toBeVisible();
    // This one is new enough.
    await expect(
      canvas.queryByRole("button", { name: "Download update" }),
    ).toBeNull();
    await userEvent.click(canvas.getByRole("button", { name: "Try again" }));
    await expect(args.onConnect).toHaveBeenCalled();
  },
};

// They work together, but not with all that the computer can do.
export const PhoneBehind: Story = {
  args: {
    current: {
      ...laptop,
      connection: { ...laptop.connection, behind: "phone" },
    },
    // The banner for it takes this one's place.
    update: {
      level: "banner",
      newest: { version: "0.2.7", publishedAt: null, assets: [] },
      behind: 2,
      outSince: null,
      daysLeft: null,
    },
  },
  play: async ({ args, canvas, userEvent }) => {
    await expect(
      canvas.getByText("studio-laptop has a newer AI Leash"),
    ).toBeVisible();
    await expect(canvas.queryByText("0.2.7 is available")).toBeNull();
    await expect(rowsOf(canvas, "Projects").length).toBeGreaterThan(0);
    await userEvent.click(canvas.getByRole("button", { name: "Update" }));
    await expect(args.onUpdate).toHaveBeenCalled();
  },
};

export const ComputerBehind: Story = {
  args: {
    current: {
      ...laptop,
      connection: { ...laptop.connection, behind: "computer" },
    },
  },
  play: async ({ canvas }) => {
    await expect(
      canvas.getByText(
        "Update AI Leash on studio-laptop for everything this app can do.",
      ),
    ).toBeVisible();
    await expect(canvas.queryByRole("button", { name: "Update" })).toBeNull();
  },
};

// It had removed the phone, and the user connected again.
export const AskedAgain: Story = {
  args: {
    current: {
      ...laptop,
      connection: { phase: "pairing", hostName: "studio-laptop" },
    },
    projects: [],
    threads: [],
    prompts: [],
  },
  play: async ({ canvas }) => {
    await expect(
      canvas.getByText("Waiting for studio-laptop to accept"),
    ).toBeVisible();
  },
};

// From the bar under the list, or in one project.
export const NewThread: Story = {
  play: async ({ args, canvas, userEvent }) => {
    const button = (name: string) => canvas.getByRole("button", { name });
    await userEvent.click(button("New thread"));
    await expect(args.onNewThread).toHaveBeenLastCalledWith();
    await userEvent.click(button("New thread in blog"));
    await expect(args.onNewThread).toHaveBeenLastCalledWith("blog");
    // Its row does something else.
    await expect(args.onProjectCollapsedChange).not.toHaveBeenCalled();
    await userEvent.click(button("Search"));
    await expect(args.onSearchOpenChange).toHaveBeenCalledWith(true);
  },
};

// A long press, which is a context menu to the page, or Shift+F10.
export const ThreadMenu: Story = {
  args: { menuThread: threads[0], menuSheet: "menu" },
  render: ({ menuSheet, ...args }) => <WithMenu {...args} menuSheet={null} />,
  play: async ({ args, canvas, userEvent }) => {
    const [, search, checkout, , , rss] = rowsOf(canvas, "Projects");
    await expect(search).toHaveAttribute("aria-keyshortcuts", "Shift+F10");
    rss.focus();
    await userEvent.keyboard("{Shift>}{F10}{/Shift}");
    await expect(args.onOpenThreadMenu).toHaveBeenLastCalledWith("feed");
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    await userEvent.pointer({ keys: "[MouseRight]", target: checkout });
    await expect(args.onOpenThreadMenu).toHaveBeenLastCalledWith("checkout");
    await expect(args.onOpenThread).not.toHaveBeenCalled();
    await expect(
      await screen.findByRole("dialog", { name: "Fix the flaky upload test" }),
    ).toBeVisible();
  },
};

function WithProjectMenu(props: ThreadsScreenProps) {
  const [sheet, setSheet] = useState(props.projectMenuSheet);
  return (
    <ThreadsScreen
      {...props}
      projectMenuSheet={sheet}
      onProjectMenuSheetChange={setSheet}
      onOpenProjectMenu={(id) => {
        props.onOpenProjectMenu(id);
        setSheet("menu");
      }}
    />
  );
}

const OWN_ICON =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 8 8'%3E%3Crect width='8' height='8' fill='%237c3aed'/%3E%3C/svg%3E";

// The desktop's, on a project's row. A folder that has a picture of its own shows
// that.
export const ProjectMenu: Story = {
  args: {
    menuProject: { ...projects[0], threadCount: 3 },
    projectIcons: { [projects[0].id]: OWN_ICON },
  },
  render: (args) => <WithProjectMenu {...args} />,
  play: async ({ args, canvas, userEvent }) => {
    const { id, name } = projects[0];
    const header = rowsOf(canvas, "Projects").find(
      (row) => row.dataset.rowLabel === name,
    ) as HTMLElement;
    await expect(header.querySelector("img")).toHaveAttribute("src", OWN_ICON);
    await expect(header).toHaveAttribute("aria-keyshortcuts", "Shift+F10");
    await userEvent.pointer({ keys: "[MouseRight]", target: header });
    await expect(args.onOpenProjectMenu).toHaveBeenCalledWith(id);
    const menu = within(await screen.findByRole("dialog", { name }));
    await expect(
      menu.getAllByRole("option").map((row) => row.dataset.rowLabel),
    ).toEqual(["Open project thread", "Mention in thread", "Remove project"]);
    await userEvent.click(menu.getByText("Open project thread"));
    await expect(args.projectActions.onOpenThread).toHaveBeenCalled();
    await userEvent.click(menu.getByText("Mention in thread"));
    await expect(args.projectActions.onMention).toHaveBeenCalled();
    await userEvent.click(menu.getByText("Remove project"));
    await expect(
      await screen.findByText(/its board and its 3 threads will be deleted/),
    ).toBeInTheDocument();
    await expect(args.projectActions.onRemove).not.toHaveBeenCalled();
    await userEvent.click(
      screen.getByRole("button", { name: "Remove project" }),
    );
    await expect(args.projectActions.onRemove).toHaveBeenCalled();
  },
};

// A phone that may only read says what would change that.
export const ProjectMenuReadOnly: Story = {
  args: {
    menuProject: projects[0],
    projectMenuSheet: "menu",
    projectActions: {
      isRemoving: false,
      reason: "This phone can only read.",
    },
  },
  play: async () => {
    const menu = within(await screen.findByRole("dialog"));
    await expect(menu.queryAllByRole("option")).toEqual([]);
    await expect(menu.getByText("This phone can only read.")).toBeVisible();
  },
};

export const Searching: Story = {
  args: {
    isSearchOpen: true,
    search: {
      query: "",
      onQueryChange: fn(),
      found: done.slice(0, 1),
      withTasks: [],
      isLoading: false,
    },
    // The list leaves task threads out; a search doesn't.
    view: { layout: "project", taskThreads: "hide" },
  },
  render: (args) => <Kept {...args} />,
  play: async ({ args, userEvent }) => {
    const sheet = within(await screen.findByRole("dialog"));
    const found = () =>
      within(sheet.getByRole("listbox", { name: "Threads" }))
        .getAllByRole("option")
        .map((row) => row.dataset.rowLabel);
    const boards = sheet.getByRole("listbox", { name: "Projects" });
    await expect(
      within(boards)
        .getAllByRole("option")
        .map((row) => row.dataset.rowLabel),
    ).toEqual(["studio Board", "blog Board"]);
    await userEvent.click(within(boards).getByText("blog Board"));
    await expect(args.onOpenFoundBoard).toHaveBeenCalledWith("blog");
    await expect(found()).toHaveLength(5);
    await expect(found()).not.toContain("Add a dark theme");
    const field = sheet.getByRole("textbox", {
      name: "Jump to a thread or board",
    });
    await userEvent.type(field, "dark");
    await waitFor(() => expect(found()).toEqual(["Add a dark theme"]));
    await userEvent.clear(field);
    await userEvent.type(field, "task 12");
    await waitFor(() =>
      expect(found()).toEqual(["Speed up the checkout page"]),
    );
    await userEvent.clear(field);
    await userEvent.type(field, "blog");
    await waitFor(() => expect(found()).toEqual(["Add an RSS feed"]));
    await userEvent.click(sheet.getByText("Add an RSS feed"));
    await expect(args.onOpenFound).toHaveBeenCalledWith("feed");
    await userEvent.clear(field);
    await userEvent.type(field, "zzz");
    await expect(await sheet.findByText("No matches.")).toBeVisible();
  },
};

// Nothing found yet isn't nothing there.
export const SearchingDoneThreads: Story = {
  args: {
    isSearchOpen: true,
    search: {
      query: "zzz",
      onQueryChange: fn(),
      found: [],
      withTasks: [],
      isLoading: true,
      note: "Not all done threads could be searched.",
    },
  },
  play: async ({ args }) => {
    const sheet = within(await screen.findByRole("dialog"));
    await expect(sheet.queryByText("No matches.")).toBeNull();
    await expect(sheet.getByText(args.search.note as string)).toBeVisible();
  },
};

export const Empty: Story = {
  args: { projects: [], threads: [], prompts: [] },
  play: async ({ canvas }) => {
    await expect(canvas.getByText("No threads yet")).toBeVisible();
  },
};

// How much the agents have used, over the buttons: when the limit is over in the
// place of the figure once it's reached.
export const Limits: Story = {
  play: async ({ args, canvas, userEvent }) => {
    const row = canvas.getByRole("button", {
      name: "Limits: Claude Code 5h resets in 1h, Codex 25%",
    });
    await userEvent.click(row);
    await expect(args.onLimitsOpenChange).toHaveBeenCalledWith(true);
  },
};

export const LimitsOpen: Story = {
  args: {
    quotas: quotas.map((agent, i) => ({
      ...agent,
      pools: agent.pools.map((pool) => ({
        ...pool,
        state: "exhausted",
        ...(i === 1 ? { description: "Bought once" } : {}),
      })),
    })),
    limits: quotas.slice(0, 1),
    isLimitsOpen: true,
  },
  play: async () => {
    const sheet = within(await screen.findByRole("dialog", { name: "Limits" }));
    await expect(sheet.getByText("Claude Code limits")).toBeVisible();
    // Also those the row leaves out.
    await expect(sheet.getByText("Codex limits")).toBeVisible();
    // What there is to say of a pool: over its meters, or on its only one.
    await expect(sheet.getByText("Plan: Used up")).toBeVisible();
    await expect(sheet.getByText("Bought once · Used up")).toBeVisible();
    await expect(sheet.getAllByText(/^As of /)).toHaveLength(2);
  },
};

// Turned off, or no agent has said.
export const NoLimits: Story = {
  args: { limits: [] },
  play: async ({ canvas }) => {
    await expect(canvas.queryByRole("button", { name: /^Limits/ })).toBeNull();
  },
};
