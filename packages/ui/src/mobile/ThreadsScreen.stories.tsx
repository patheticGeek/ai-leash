import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, within } from "storybook/test";
import { attic, laptop, permission, phone, threads } from "./storyFixtures";
import { ThreadsScreen } from "./ThreadsScreen";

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
    threads,
    prompts: [permission],
    onOpenThread: fn(),
    onOpenSettings: fn(),
    onRetry: fn(),
    onConnect: fn(),
  },
  decorators: [phone],
} satisfies Meta<typeof ThreadsScreen>;

export default meta;
type Story = StoryObj<typeof meta>;

// The thread that waits on the user comes first, then what runs. A
// sub-agent's request counts for its owner.
export const Threads: Story = {
  play: async ({ args, canvas, userEvent }) => {
    const rows = canvas.getAllByRole("option");
    await expect(rows.map((r) => r.dataset.rowLabel)).toEqual([
      "Task 12: Speed up the checkout page",
      "Add search to the gallery",
      "Fix the flaky upload test",
    ]);
    await expect(canvas.getByText("Needs permission · studio")).toBeVisible();
    await expect(canvas.getByText("1m 35s")).toBeVisible();
    await expect(canvas.getByText("Finished · studio")).toBeVisible();
    await userEvent.tab();
    await userEvent.keyboard("{Enter}");
    await expect(args.onComputersOpenChange).toHaveBeenCalledWith(true);
    await userEvent.tab();
    await userEvent.tab();
    await userEvent.keyboard("{Enter}");
    await expect(args.onOpenThread).toHaveBeenCalledWith("checkout");
  },
};

// The computer keeps its prompts from phones, and says only that one waits.
export const WaitingOnTheComputer: Story = {
  args: {
    prompts: [],
    threads: threads.map((thread) =>
      thread.id === "tests" ? { ...thread, waitingFor: "question" } : thread,
    ),
  },
  play: async ({ canvas }) => {
    const [first] = canvas.getAllByRole("option");
    await expect(first.dataset.rowLabel).toBe("Fix the flaky upload test");
    await expect(canvas.getByText("Asked a question · studio")).toBeVisible();
  },
};

// Sub-agents and background terminals, also under a thread whose own turn is
// over. A long project name gives way to them.
export const RunningUnderThreads: Story = {
  args: {
    prompts: [],
    threads: [
      { ...threads[2], runningSubAgents: 2, runningTerminals: 1 },
      { ...threads[1], runningSubAgents: 1 },
      {
        ...threads[0],
        projectName: "a-project-with-quite-a-long-name-for-one-line",
        runningTerminals: 12,
      },
      { ...threads[0], id: "none", title: "Update the readme" },
    ],
  },
  play: async ({ canvas }) => {
    const rows = canvas.getAllByRole("option");
    const under = rows.map((row) =>
      within(row).queryByRole("img", { name: /running$/ }),
    );
    await expect(under.map((u) => u?.getAttribute("aria-label"))).toEqual([
      "2 sub-agents and 1 background terminal running",
      "1 sub-agent running",
      "12 background terminals running",
      undefined,
    ]);
    await expect(under[0]).toHaveTextContent("21");
    await expect(under[2]).toHaveTextContent("12");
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

// It had removed the phone, and the user connected again.
export const AskedAgain: Story = {
  args: {
    current: {
      ...laptop,
      connection: { phase: "pairing", hostName: "studio-laptop" },
    },
    threads: [],
    prompts: [],
  },
  play: async ({ canvas }) => {
    await expect(
      canvas.getByText("Waiting for studio-laptop to accept"),
    ).toBeVisible();
  },
};

export const Empty: Story = {
  args: { threads: [], prompts: [] },
  play: async ({ canvas }) => {
    await expect(canvas.getByText("No threads yet")).toBeVisible();
  },
};
