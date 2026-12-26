import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { expect, fn, screen, waitFor, within } from "storybook/test";
import {
  attic,
  board,
  feed,
  laptop,
  loose,
  permission,
  phone,
  projects,
  threads,
} from "./storyFixtures";
import { ThreadsScreen, type ThreadsScreenProps } from "./ThreadsScreen";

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
    collapsedProjects: [],
    onProjectCollapsedChange: fn(),
    onOpenThread: fn(),
    onOpenBoard: fn(),
    onNewThread: fn(),
    isSearchOpen: false,
    onSearchOpenChange: fn(),
    onOpenFound: fn(),
    onOpenSettings: fn(),
    onRetry: fn(),
    onRetryList: fn(),
    onConnect: fn(),
  },
  decorators: [phone],
} satisfies Meta<typeof ThreadsScreen>;

export default meta;
type Story = StoryObj<typeof meta>;
type Canvas = Parameters<NonNullable<Story["play"]>>[0]["canvas"];

// The filter menu has a group called Threads too.
const rowsOf = (canvas: Canvas, list: "Projects" | "Threads") => [
  ...canvas
    .getByLabelText(list, { selector: "[data-row-list]" })
    .querySelectorAll<HTMLElement>("[data-row-label]"),
];
const labels = (rows: HTMLElement[]) => rows.map((r) => r.dataset.rowLabel);

// Keeps what the user changes, as the app does.
function Kept(props: ThreadsScreenProps) {
  const [view, setView] = useState(props.view);
  const [collapsed, setCollapsed] = useState(props.collapsedProjects);
  return (
    <ThreadsScreen
      {...props}
      view={view}
      onViewChange={(next) => {
        props.onViewChange(next);
        setView(next);
      }}
      collapsedProjects={collapsed}
      onProjectCollapsedChange={(id, isCollapsed) => {
        props.onProjectCollapsedChange(id, isCollapsed);
        setCollapsed(isCollapsed ? [...collapsed, id] : []);
      }}
    />
  );
}

// As the nav panel: threads without a project, then each project's, latest
// first. One line each.
export const GroupedByProject: Story = {
  render: (args) => <Kept {...args} />,
  play: async ({ args, canvas, userEvent }) => {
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
    await expect(canvas.queryByText(/ · /)).toBeNull();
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
    await userEvent.click(rowsOf(canvas, "Projects")[0]);
    await expect(rowsOf(canvas, "Projects")).toHaveLength(6);
    await userEvent.keyboard("{ArrowDown}{Enter}");
    await expect(args.onOpenThread).toHaveBeenCalledWith("search");
  },
};

// Every thread in one list, with a second line that says its project.
export const FlatList: Story = {
  args: { view: { layout: "flat", taskThreads: "all" } },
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
    await expect(canvas.getByText("Needs permission · studio")).toBeVisible();
    await expect(canvas.getByText("Finished · studio")).toBeVisible();
    await expect(canvas.getByText("Running · blog")).toBeVisible();
    await expect(canvas.getByText("Idle · No project")).toBeVisible();
    await userEvent.click(rowsOf(canvas, "Projects")[1]);
    await expect(args.onOpenBoard).toHaveBeenCalledWith("blog");
    await userEvent.click(rowsOf(canvas, "Threads")[2]);
    await expect(args.onOpenThread).toHaveBeenCalledWith("checkout");
  },
};

// What was told before stays under the notice.
export const ListFailed: Story = {
  args: { listError: "database is locked" },
  play: async ({ args, canvas, userEvent }) => {
    await canvas.findByText("Couldn't load your threads");
    await userEvent.click(canvas.getByRole("button", { name: "Try again" }));
    await expect(args.onRetryList).toHaveBeenCalled();
  },
};

// The nav panel's menu, beside Projects.
export const Filtering: Story = {
  render: (args) => <Kept {...args} />,
  play: async ({ args, canvas, userEvent }) => {
    const pick = async (name: string) => {
      const button = canvas.getByRole("button", { name: "Filter threads" });
      await userEvent.click(button);
      await waitFor(() =>
        expect(button).toHaveAttribute("aria-expanded", "true"),
      );
      screen.getByRole("menuitemradio", { name }).focus();
      await userEvent.keyboard("{Enter}");
    };
    await pick("Flat list");
    await expect(args.onViewChange).toHaveBeenLastCalledWith({
      layout: "flat",
      taskThreads: "all",
    });
    await waitFor(() =>
      expect(canvas.getByText("Running · blog")).toBeVisible(),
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
    await pick("Grouped by project");
    await waitFor(() =>
      expect(canvas.queryByText("Running · blog")).toBeNull(),
    );
  },
};

// A project's own thread is its Board row, and in the flat list the project's.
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
      "Board",
      "blog",
      "Add an RSS feed",
    ]);
    await userEvent.click(rowsOf(canvas, "Projects")[1]);
    await expect(args.onOpenThread).toHaveBeenCalledWith("board");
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
    await expect(args.onOpenThread).toHaveBeenCalledWith("board");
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
    await userEvent.click(canvas.getByText("More projects (1)"));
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
    await expect(canvas.getByText("Asked a question · studio")).toBeVisible();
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
    await expect(
      canvas.getByText("Answer on your computer · studio"),
    ).toBeVisible();
    await expect(
      within(rowsOf(canvas, "Projects")[0]).getByRole("img", {
        name: "Answer on your computer",
      }),
    ).toBeVisible();
  },
};

// Sub-agents and background terminals. A thread whose own turn is over runs
// for as long as they do. A long project name gives way to them.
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
    const under = rows.map((row) =>
      within(row).queryByRole("img", { name: /running$/ }),
    );
    await expect(under.map((u) => u?.getAttribute("aria-label"))).toEqual([
      "1 sub-agent running",
      "2 sub-agents and 1 background terminal running",
      "12 background terminals running",
      undefined,
    ]);
    await expect(under[1]).toHaveTextContent("21");
    await expect(under[2]).toHaveTextContent("12");
    await expect(
      within(rows[2]).getByText(/^Running · a-project/),
    ).toBeVisible();
    await expect(within(rows[2]).queryByText("2h")).toBeNull();
    await expect(within(rows[3]).getByText("Finished · studio")).toBeVisible();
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

// The two apps' versions have nothing in common: it waits for an update.
export const PhoneTooOld: Story = {
  args: {
    current: {
      ...laptop,
      connection: {
        phase: "offline",
        hostName: "studio-laptop",
        detail: "It's too old for the version on studio-laptop.",
        outdated: "phone",
      },
    },
  },
  play: async ({ args, canvas, userEvent }) => {
    await expect(
      canvas.getByText("Update AI Leash on your phone"),
    ).toBeVisible();
    await expect(canvas.getByText("Update needed")).toBeVisible();
    await userEvent.click(canvas.getByRole("button", { name: "Try again" }));
    await expect(args.onConnect).toHaveBeenCalled();
  },
};

export const ComputerTooOld: Story = {
  args: {
    current: {
      ...laptop,
      connection: {
        phase: "offline",
        hostName: "studio-laptop",
        detail: "The version on studio-laptop is too old for this phone.",
        outdated: "computer",
      },
    },
  },
  play: async ({ canvas }) => {
    await expect(
      canvas.getByText("Update AI Leash on your computer"),
    ).toBeVisible();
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

export const Searching: Story = {
  args: {
    isSearchOpen: true,
    // The list leaves task threads out; a search doesn't.
    view: { layout: "project", taskThreads: "hide" },
  },
  play: async ({ args, userEvent }) => {
    const sheet = within(await screen.findByRole("dialog"));
    const found = () =>
      within(sheet.getByRole("listbox", { name: "Threads" }))
        .getAllByRole("option")
        .map((row) => row.dataset.rowLabel);
    await expect(found()).toHaveLength(5);
    const field = sheet.getByRole("textbox", { name: "Search threads" });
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
    await expect(await sheet.findByText("No threads found")).toBeVisible();
  },
};

export const Empty: Story = {
  args: { projects: [], threads: [], prompts: [] },
  play: async ({ canvas }) => {
    await expect(canvas.getByText("No threads yet")).toBeVisible();
  },
};
