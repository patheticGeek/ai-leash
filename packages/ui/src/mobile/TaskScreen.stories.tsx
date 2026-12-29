import type { BoardTask } from "@ai-leash/core/types";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, screen, waitFor, within } from "storybook/test";
import { BOARD, EPICS } from "../board/boardFixture";
import {
  connection,
  options,
  phone,
  picks,
  projects,
  rowOf,
  threads,
  useSheets,
} from "./storyFixtures";
import { TaskScreen } from "./TaskScreen";

const [task] = BOARD.tasks.filter((t) => t.number === 4);
const notStarted: BoardTask = {
  ...task,
  description:
    "Move the composer to `packages/ui`.\n\n- Keep its **drafts**\n- Add stories",
};
const checkout = threads[2];
const started: BoardTask = {
  ...notStarted,
  number: 12,
  status: "in_progress",
  threadId: checkout.id,
  threads: [{ id: checkout.id, title: checkout.title }],
  startedAt: checkout.updatedAt,
};

const meta = {
  title: "Mobile/TaskScreen",
  component: TaskScreen,
  args: {
    connection,
    projectName: projects[0].name,
    task: notStarted,
    error: null,
    onReload: fn(),
    isGone: false,
    epics: EPICS,
    isSharedCheckout: false,
    threads: [],
    prompts: [],
    runsWith: null,
    picks,
    onSave: fn(),
    onStart: fn(),
    isStarting: false,
    onStop: fn(),
    onOpenThread: fn(),
    onFinish: fn(),
    finish: { pending: null, error: null, isWorking: false, onConfirm: fn() },
    onDelete: fn(),
    isWorking: false,
    problem: null,
    onDismissProblem: fn(),
    sheet: null,
    onSheetChange: fn(),
    onBack: fn(),
    onRetry: fn(),
    onConnect: fn(),
  },
  decorators: [phone],
  render: Held,
} satisfies Meta<typeof TaskScreen>;

export default meta;
type Story = StoryObj<typeof meta>;

// The app keeps which sheet is open.
function Held(args: Parameters<typeof TaskScreen>[0]) {
  const [sheet, setSheet] = useSheets(args.sheet, args.onSheetChange);
  return <TaskScreen {...args} sheet={sheet} onSheetChange={setSheet} />;
}

const sheetOf = async (name: string) =>
  within(await screen.findByRole("dialog", { name }));

const headings = (canvas: {
  getAllByRole: (role: "heading") => HTMLElement[];
}) => canvas.getAllByRole("heading").map((h) => h.textContent);

// In the desktop dialog's order. Start goes at once, with what's set below it.
export const NotStarted: Story = {
  play: async ({ args, canvas, userEvent }) => {
    await expect(canvas.getByText("drafts").tagName).toBe("STRONG");
    await expect(
      canvas.getByText(
        "Starting creates a worktree on a new branch for a new thread.",
      ),
    ).toBeVisible();
    await expect(headings(canvas)).toEqual([
      notStarted.title,
      "Description",
      "Threads",
      "Task thread",
      "Checkout",
      "ID and links",
      "Details",
    ]);
    await expect(canvas.getByText("studio board")).toBeVisible();
    await expect(
      canvas.getByText(/^Unset values use Settings > Threads/),
    ).toBeVisible();
    await expect(canvas.getAllByText("Created on start")).toHaveLength(2);
    await expect(canvas.getByText("Created")).toBeVisible();
    await expect(canvas.queryByText("Started")).toBeNull();
    await userEvent.click(canvas.getByRole("button", { name: "Start" }));
    await expect(args.onStart).toHaveBeenCalled();
    await userEvent.click(rowOf(canvas, "Effort: High"));
    const sheet = await sheetOf("Effort");
    await userEvent.click(sheet.getByRole("option", { name: "Max" }));
    await expect(picks.onPick).toHaveBeenCalledWith({ effort: "max" });
    // Only what's set can go back to what Settings has.
    await userEvent.click(
      canvas.getByRole("option", { name: "Use the Settings defaults" }),
    );
    await expect(picks.onReset).toHaveBeenCalled();
  },
};

export const PickingAModel: Story = {
  args: { sheet: "models" },
  play: async ({ args, userEvent }) => {
    const sheet = await sheetOf("Model");
    await userEvent.click(sheet.getByText("Sonnet"));
    await expect(picks.onPick).toHaveBeenCalledWith({
      agent: options.agent.id,
      model: "sonnet",
    });
    await expect(args.onSheetChange).toHaveBeenCalledWith(null);
  },
};

// All of its threads: here one that works and one that's done.
export const SeveralThreads: Story = {
  args: {
    task: {
      ...started,
      threads: [
        { id: checkout.id, title: checkout.title },
        { id: "old", title: "Try the grid first", isDone: true },
      ],
    },
    threads: [checkout],
  },
  play: async ({ args, canvas, userEvent }) => {
    const open = canvas.getAllByRole("button", { name: "Open thread" });
    await expect(open).toHaveLength(2);
    await expect(canvas.getByText("Try the grid first")).toBeVisible();
    await userEvent.click(open[1]);
    await expect(args.onOpenThread).toHaveBeenCalledWith("old");
    await expect(canvas.queryByRole("button", { name: "Start" })).toBeNull();
  },
};

export const Started: Story = {
  args: {
    task: started,
    threads: [checkout],
    runsWith: {
      agent: { id: "claude", name: "Claude Code" },
      model: "Opus",
      permission: "auto_review",
      worktree: "task-12",
      checkoutPath: "/code/studio.worktrees/task-12",
      branch: "task/12-extract-the-composer",
    },
  },
  play: async ({ args, canvas, userEvent }) => {
    await expect(canvas.getByText(/Working for/)).toBeVisible();
    await expect(
      canvas.getByText("task/12-extract-the-composer"),
    ).toBeVisible();
    await expect(canvas.getByText("Auto-review")).toBeVisible();
    // What isn't set is the agent's own.
    await expect(canvas.getByText("Default")).toBeVisible();
    await expect(canvas.getByText("Speed up the checkout page")).toBeVisible();
    await expect(canvas.getByText("Started")).toBeVisible();
    await expect(canvas.queryByRole("button", { name: "Start" })).toBeNull();
    await userEvent.click(canvas.getByRole("button", { name: "Stop" }));
    await expect(args.onStop).toHaveBeenCalledWith("checkout");
    await userEvent.click(canvas.getByRole("button", { name: "Open thread" }));
    await expect(args.onOpenThread).toHaveBeenCalledWith("checkout");
  },
};

// One that was only ever moved to Done.
export const DoneWithoutAThread: Story = {
  args: {
    task: {
      ...notStarted,
      status: "done",
      completedAt: notStarted.createdAt + 3600,
    },
    isSharedCheckout: true,
  },
  play: async ({ canvas }) => {
    await expect(
      canvas.getByText("It was finished without a thread."),
    ).toBeVisible();
    await expect(canvas.queryByRole("button", { name: "Start" })).toBeNull();
    await expect(canvas.getByText("Finished")).toBeVisible();
    await expect(canvas.getByText("None — shares the project's")).toBeVisible();
  },
};

// Saved as they're changed.
export const Editing: Story = {
  play: async ({ args, canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole("button", { name: "Edit title" }));
    const title = canvas.getByRole("textbox", { name: "Title" });
    await userEvent.clear(title);
    await userEvent.type(title, "Move the composer{Enter}");
    await expect(args.onSave).toHaveBeenCalledWith({
      title: "Move the composer",
    });
    await userEvent.click(
      canvas.getByRole("button", { name: "Edit description" }),
    );
    const text = canvas.getByRole("textbox", { name: "Description" });
    await userEvent.clear(text);
    await userEvent.type(text, "All of it");
    await userEvent.click(canvas.getByRole("button", { name: "Save" }));
    await expect(args.onSave).toHaveBeenCalledWith({
      description: "All of it",
    });
  },
};

// Moving it to Done takes its worktree, so that's no plain change.
export const Finishing: Story = {
  play: async ({ args, canvas, userEvent }) => {
    rowOf(canvas, "Status: Todo").focus();
    await userEvent.keyboard("{Enter}");
    const sheet = await sheetOf("Status");
    sheet.getByRole("option", { name: "Todo" }).focus();
    await userEvent.keyboard("{End}{Enter}");
    await expect(args.onFinish).toHaveBeenCalledWith(false);
    await expect(args.onSave).not.toHaveBeenCalled();
  },
};

// Each field has a sheet, which picking closes.
export const Fields: Story = {
  play: async ({ args, canvas, userEvent }) => {
    const pick = async (row: RegExp, sheet: string, name: string) => {
      await userEvent.click(canvas.getByRole("option", { name: row }));
      await userEvent.click(
        (await sheetOf(sheet)).getByRole("option", { name }),
      );
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    };
    await pick(/^Priority/, "Priority", "Low");
    await expect(args.onSave).toHaveBeenLastCalledWith({ priority: "low" });
    await pick(/^Size/, "Size", "None");
    await expect(args.onSave).toHaveBeenLastCalledWith({ size: null });
    await pick(/^Epic/, "Epic", "Keyboard everywhere");
    await expect(args.onSave).toHaveBeenLastCalledWith({ epicId: "e2" });
    await pick(/^Status/, "Status", "Review");
    await expect(args.onSave).toHaveBeenLastCalledWith({ status: "review" });
  },
};

export const Deleting: Story = {
  play: async ({ args, canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole("button", { name: "Task actions" }));
    const menu = await sheetOf("Task 4");
    await userEvent.click(menu.getByText("Delete task"));
    const dialog = within(await screen.findByRole("alertdialog"));
    await expect(dialog.getByText(/worktrees and branches stay/)).toBeVisible();
    await userEvent.click(dialog.getByRole("button", { name: "Delete task" }));
    await expect(args.onDelete).toHaveBeenCalled();
  },
};

export const ReadOnly: Story = {
  args: { cannotChange: "This phone can only read." },
  play: async ({ canvas }) => {
    for (const name of ["Start", "Edit title", "Edit description"]) {
      await expect(canvas.queryByRole("button", { name })).toBeNull();
    }
    // Its fields are only there to read.
    await expect(canvas.queryByRole("option", { name: /^Status/ })).toBeNull();
    await expect(canvas.getAllByText("Todo")[0]).toBeVisible();
    await expect(rowOf(canvas, "Effort: High")).toHaveAttribute(
      "aria-disabled",
      "true",
    );
  },
};

export const Gone: Story = {
  args: { isGone: true },
  play: async ({ canvas }) => {
    await expect(canvas.getByText("This task is gone")).toBeVisible();
    await expect(
      canvas.queryByRole("button", { name: "Task actions" }),
    ).toBeNull();
  },
};

// Saved as each is left.
export const Links: Story = {
  args: {
    task: { ...notStarted, pullRequestUrl: "https://example.com/pull/7" },
  },
  play: async ({ args, canvas, userEvent }) => {
    const id = canvas.getByRole("textbox", { name: "ID" });
    await expect(id).toHaveAttribute("placeholder", "Task 4");
    await userEvent.type(id, "WEB-7");
    await userEvent.tab();
    await expect(args.onSave).toHaveBeenCalledWith({ label: "WEB-7" });
    await userEvent.clear(
      canvas.getByRole("textbox", { name: "Pull request" }),
    );
    await userEvent.tab();
    await expect(args.onSave).toHaveBeenLastCalledWith({
      pullRequestUrl: null,
    });
    await userEvent.click(canvas.getByRole("button", { name: "Task actions" }));
    const menu = await sheetOf("Task 4");
    await expect(menu.getByText("Open pull request")).toBeVisible();
    await userEvent.click(menu.getByText("Drop task"));
    await expect(args.onFinish).toHaveBeenCalledWith(true);
  },
};

export const Dropped: Story = {
  args: {
    task: {
      ...notStarted,
      status: "done",
      isDropped: true,
      completedAt: notStarted.createdAt,
    },
  },
  play: async ({ canvas }) => {
    await expect(canvas.getByText("Dropped")).toBeVisible();
    await expect(canvas.queryByText("Finished")).toBeNull();
  },
};

// It would take a dropped task for a finished one.
export const OlderComputer: Story = {
  args: { isOldHost: true },
  play: async ({ canvas, userEvent }) => {
    await expect(canvas.queryByRole("textbox", { name: "ID" })).toBeNull();
    await userEvent.click(canvas.getByRole("button", { name: "Task actions" }));
    const menu = await sheetOf("Task 4");
    await expect(menu.getByText("Finish task")).toBeVisible();
    await expect(menu.queryByText("Drop task")).toBeNull();
  },
};
