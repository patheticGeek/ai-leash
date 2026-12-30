import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, screen, within } from "storybook/test";
import FinishTasksDialog from "./FinishTasksDialog";
import type { FinishableTask } from "./finishList";

const TASKS: FinishableTask[] = [
  { id: "a", number: 76, title: "Fix the cart total", status: "review" },
  {
    id: "b",
    number: 105,
    label: "ENG-482",
    title: "Split the cart from the checkout, and test the totals of both",
    status: "in_progress",
    loss: {
      uncommitted: [" M src/cart.ts"],
      unmergedCommits: ["3f2a1c0 Split it", "91bc0aa Test it"],
    },
  },
  { id: "c", number: 82, title: "Write the readme", status: "todo" },
];

const meta = {
  title: "Board/FinishTasksDialog",
  component: FinishTasksDialog,
  args: {
    title: "Finish tasks",
    subtitle: "In Review",
    tasks: TASKS,
    picked: ["a"],
    onFinish: fn(async () => {}),
    onCleanUp: fn(async () => {}),
    onClose: fn(),
  },
} satisfies Meta<typeof FinishTasksDialog>;

export default meta;
type Story = StoryObj<typeof meta>;

const box = (name: RegExp) => screen.findByRole("option", { name });

// One tab stop; Space, Enter and a click tick a task, and one that would lose
// work says what.
export const Several: Story = {
  play: async ({ args, userEvent }) => {
    const first = await box(/Fix the cart total/);
    await expect(first).toHaveAttribute("aria-checked", "true");
    const risky = await box(/Split the cart/);
    await expect(risky).toHaveAttribute("aria-checked", "false");
    await expect(
      within(risky).getByText(/1 uncommitted file and 2 commits not merged/),
    ).toBeInTheDocument();
    first.focus();
    await userEvent.keyboard("{ArrowDown} ");
    await expect(risky).toHaveAttribute("aria-checked", "true");
    await userEvent.click(
      screen.getByRole("button", { name: "Finish 2 tasks" }),
    );
    await expect(args.onFinish).toHaveBeenLastCalledWith(["a", "b"]);
    await userEvent.keyboard("{Escape}");
    await expect(args.onClose).toHaveBeenCalled();
  },
};

// A thread that's marked done says what its own worktree would lose, and any of
// its tasks can stay open.
export const WithAThread: Story = {
  args: {
    title: "Mark as done",
    subtitle: "Cart totals round the wrong way",
    threadLoss: { uncommitted: [" M src/cart.ts"], unmergedCommits: [] },
    hasStatus: true,
    actionLabel: "Mark as done",
    onFinish: fn(async () => {
      throw new Error("the disk is full");
    }),
  },
  play: async ({ args, userEvent }) => {
    const own = await box(/Fix the cart total/);
    await expect(
      screen.getByText("This thread's worktree has 1 uncommitted file"),
    ).toBeInTheDocument();
    await userEvent.click(own);
    await expect(own).toHaveAttribute("aria-checked", "false");
    await userEvent.click(screen.getByRole("button", { name: "Mark as done" }));
    await expect(args.onFinish).toHaveBeenLastCalledWith([]);
    await expect(
      await screen.findByText(/the disk is full/),
    ).toBeInTheDocument();
  },
};

const LEFT_BEHIND = {
  uncommitted: [],
  unmergedCommits: [],
  threadsToCleanUp: ["t"],
};

// Tasks whose threads left something to clean up say so, and their agents can see
// to it.
export const LeftBehind: Story = {
  args: {
    tasks: [TASKS[0], { ...TASKS[1], loss: LEFT_BEHIND }, TASKS[2]],
    picked: ["a"],
  },
  play: async ({ args, userEvent }) => {
    const risky = await box(/Split the cart/);
    await expect(risky).toHaveTextContent(
      "Its thread left something to clean up",
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Have the agent clean up" }),
    );
    await expect(args.onCleanUp).toHaveBeenCalled();
    await expect(args.onFinish).not.toHaveBeenCalled();
    await userEvent.click(
      await screen.findByRole("button", { name: "Finish 1 task" }),
    );
    await expect(args.onFinish).toHaveBeenLastCalledWith(["a"]);
  },
};

// That the thread itself left something is said once, over its tasks.
export const ThreadLeftBehind: Story = {
  args: {
    ...WithAThread.args,
    tasks: [{ ...TASKS[0], loss: LEFT_BEHIND }, { ...TASKS[2] }],
    threadLoss: LEFT_BEHIND,
    onFinish: fn(async () => {}),
  },
  play: async ({ args, userEvent }) => {
    await box(/Fix the cart total/);
    await expect(
      screen.getAllByText(/left something to clean up/),
    ).toHaveLength(1);
    await userEvent.click(
      screen.getByRole("button", { name: "Have the agent clean up" }),
    );
    await expect(args.onCleanUp).toHaveBeenCalled();
    await userEvent.click(
      await screen.findByRole("button", { name: "Mark as done" }),
    );
    await expect(args.onFinish).toHaveBeenLastCalledWith(["a"]);
  },
};
