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

// A thread that's marked done takes the task it was started for with it.
export const WithAThread: Story = {
  args: {
    title: "Mark as done",
    subtitle: "Cart totals round the wrong way",
    tasks: [{ ...TASKS[0], isLocked: true }, TASKS[1], TASKS[2]],
    hasStatus: true,
    actionLabel: "Mark as done",
    onFinish: fn(async () => {
      throw new Error("the disk is full");
    }),
  },
  play: async ({ args, userEvent }) => {
    const own = await box(/Fix the cart total/);
    await expect(own).toHaveTextContent("What this thread was started for");
    await userEvent.click(own);
    await expect(own).toHaveAttribute("aria-checked", "true");
    await userEvent.click(screen.getByRole("button", { name: "Mark as done" }));
    await expect(args.onFinish).toHaveBeenLastCalledWith(["a"]);
    await expect(
      await screen.findByText(/the disk is full/),
    ).toBeInTheDocument();
  },
};
