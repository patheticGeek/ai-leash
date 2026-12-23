import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn } from "storybook/test";
import { connection, permission, phone, threads } from "./storyFixtures";
import { ThreadsScreen } from "./ThreadsScreen";

const meta = {
  title: "Mobile/ThreadsScreen",
  component: ThreadsScreen,
  args: {
    connection,
    threads,
    prompts: [permission],
    onOpenThread: fn(),
    onOpenSettings: fn(),
    onRetry: fn(),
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

export const Reconnecting: Story = {
  args: {
    connection: {
      phase: "retrying",
      hostName: "studio-laptop",
      detail: "Failed to connect to /192.168.1.20:4000",
    },
  },
  play: async ({ args, canvas, userEvent }) => {
    await expect(canvas.getByText("Can't reach studio-laptop")).toBeVisible();
    await userEvent.click(canvas.getByRole("button", { name: "Retry now" }));
    await expect(args.onRetry).toHaveBeenCalled();
  },
};

export const Empty: Story = {
  args: { threads: [], prompts: [] },
  play: async ({ canvas }) => {
    await expect(canvas.getByText("No threads yet")).toBeVisible();
  },
};
