import type { BoardTask } from "@ai-leash/core/types";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { expect, fn, screen, within } from "storybook/test";
import { BOARD, EPICS } from "../board/boardFixture";
import {
  connection,
  options,
  phone,
  picks,
  projects,
  threads,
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
    thread: null,
    prompts: [],
    runsWith: null,
    lastReply: null,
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
  const [sheet, setSheet] = useState(args.sheet);
  return (
    <TaskScreen
      {...args}
      sheet={sheet}
      onSheetChange={(next) => {
        setSheet(next);
        args.onSheetChange(next);
      }}
    />
  );
}

const agentRow = (canvas: ReturnType<typeof within>, label: string) =>
  within(canvas.getByRole("listbox", { name: "Agent" }))
    .getAllByRole("option")
    .find((row) => row.dataset.rowLabel === label) as HTMLElement;
const sheetOf = async (name: string) =>
  within(await screen.findByRole("dialog", { name }));

// Start is at hand, and goes at once: who works on it is right above.
export const NotStarted: Story = {
  play: async ({ args, canvas, userEvent }) => {
    await expect(canvas.getByText("drafts").tagName).toBe("STRONG");
    await expect(
      canvas.getByText("Creates a worktree on a new task/4-… branch"),
    ).toBeVisible();
    await userEvent.click(canvas.getByRole("button", { name: "Start" }));
    await expect(args.onStart).toHaveBeenCalled();
    await userEvent.click(agentRow(canvas, "Effort: High"));
    const sheet = await sheetOf("Agent");
    await userEvent.click(sheet.getByRole("radio", { name: "Max" }));
    await expect(picks.onPick).toHaveBeenCalledWith({ effort: "max" });
    // Only what's set can go back to what Settings has.
    await userEvent.click(
      sheet.getByRole("button", { name: "Use the Settings defaults" }),
    );
    await expect(picks.onReset).toHaveBeenCalled();
  },
};

export const PickingAModel: Story = {
  args: { sheet: "models" },
  play: async ({ args, userEvent }) => {
    const sheet = await sheetOf("Models");
    await userEvent.click(sheet.getByText("Sonnet"));
    await expect(picks.onPick).toHaveBeenCalledWith({
      agent: options.agent.id,
      model: "sonnet",
    });
    await expect(args.onSheetChange).toHaveBeenCalledWith(null);
  },
};

export const Started: Story = {
  args: {
    task: started,
    thread: checkout,
    lastReply: "The photos are smaller now. The tests are next.",
    runsWith: {
      agent: { id: "claude", name: "Claude Code" },
      model: "Opus",
      permission: "auto_review",
      worktree: "task-12",
      branch: "task/12-extract-the-composer",
    },
  },
  play: async ({ args, canvas, userEvent }) => {
    await expect(canvas.getByText(/Working for/)).toBeVisible();
    await expect(canvas.getByText(/The photos are smaller/)).toBeVisible();
    await expect(
      canvas.getByText("task/12-extract-the-composer"),
    ).toBeVisible();
    await expect(canvas.getByText("Auto-review")).toBeVisible();
    await expect(canvas.queryByRole("button", { name: "Start" })).toBeNull();
    await userEvent.click(canvas.getByRole("button", { name: "Stop" }));
    await expect(args.onStop).toHaveBeenCalled();
    await userEvent.click(canvas.getByRole("button", { name: "Open thread" }));
    await expect(args.onOpenThread).toHaveBeenCalledWith("checkout");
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
    canvas.getByRole("combobox", { name: "Status" }).focus();
    // Typing picks, as in a native select.
    await userEvent.keyboard("Done");
    await expect(args.onFinish).toHaveBeenCalled();
    await expect(args.onSave).not.toHaveBeenCalled();
  },
};

export const Deleting: Story = {
  play: async ({ args, canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole("button", { name: "Task actions" }));
    const menu = await sheetOf("Task actions");
    await userEvent.click(menu.getByText("Delete task"));
    const dialog = within(await screen.findByRole("alertdialog"));
    await expect(dialog.getByText(/worktree and branch stay/)).toBeVisible();
    await userEvent.click(dialog.getByRole("button", { name: "Delete task" }));
    await expect(args.onDelete).toHaveBeenCalled();
  },
};

export const ReadOnly: Story = {
  args: { cannotChange: "This phone can only read." },
  play: async ({ canvas }) => {
    const why = canvas.getAllByText("This phone can only read.");
    await expect(why[why.length - 1]).toBeVisible();
    for (const name of ["Start", "Edit title", "Edit description"]) {
      await expect(canvas.queryByRole("button", { name })).toBeNull();
    }
    await expect(canvas.queryByRole("combobox")).toBeNull();
    await expect(canvas.getByText("Todo")).toBeVisible();
    await expect(agentRow(canvas, "Effort: High")).toHaveAttribute(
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
