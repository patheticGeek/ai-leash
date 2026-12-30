import type { SubAgent as SubAgentRow, Thread } from "@ai-leash/core/types";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { expect, fn, screen, waitFor, within } from "storybook/test";
import { BOARD } from "../board/boardFixture";
import { actions, board, phone, rowOf, threads } from "./storyFixtures";
import {
  type ThreadActionsProps,
  ThreadActionsSheets,
  type ThreadActionsSheetsProps,
} from "./ThreadActions";
import type { ThreadActionSheet } from "./threadActionSheets";

const [tests, search, checkout] = threads;

const auditor: SubAgentRow = {
  id: "auditor",
  ownerThreadId: tests.id,
  model: "",
  description: "Audit the sign-up flow",
  state: "finished",
  startedAt: tests.updatedAt - 60,
  finishedAt: tests.updatedAt,
};
const aside: Thread = {
  id: "aside",
  mainThreadId: tests.id,
  state: "idle",
  title: "What does the guard do?",
  updatedAt: tests.updatedAt,
};

const readOnly: ThreadActionsProps = {
  isWorking: false,
  losesWork: null,
  error: null,
  onConfirmFinish: fn(),
  reason:
    "This phone can only read. Give it Read & write on studio-laptop, in Settings > Connectivity.",
};

// The app keeps which sheet is open.
function Held(props: ThreadActionsSheetsProps) {
  const [sheet, setSheet] = useState(props.sheet);
  return (
    <ThreadActionsSheets
      {...props}
      sheet={sheet}
      onSheetChange={(next: ThreadActionSheet | null) => {
        props.onSheetChange(next);
        setSheet(next);
      }}
    />
  );
}

const meta = {
  title: "Mobile/ThreadActions",
  component: ThreadActionsSheets,
  args: {
    ...actions,
    onMention: fn(),
    thread: { kind: "thread", thread: tests },
    sheet: "menu",
    onSheetChange: fn(),
  },
  render: (args) => <Held {...args} />,
  decorators: [phone],
} satisfies Meta<typeof ThreadActionsSheets>;

export default meta;
type Story = StoryObj<typeof meta>;

// The menu is called after its thread.
const TITLE = "Fix the flaky upload test";
const openSheet = async (name: string) =>
  within(await screen.findByRole("dialog", { name }));
const rowLabels = (sheet: {
  queryAllByRole: (role: string) => HTMLElement[];
}) => sheet.queryAllByRole("option").map((row) => row.dataset.rowLabel);

export const Menu: Story = {
  play: async ({ args, userEvent }) => {
    const sheet = await openSheet(TITLE);
    await expect(rowLabels(sheet)).toEqual([
      "Mark as done",
      "Mention in thread",
      "Rename",
      "New side thread",
      "Change agent or model",
      "Compact",
      "Clear history",
      "Delete thread",
    ]);
    const press = (name: string) =>
      userEvent.click(sheet.getByRole("option", { name }));
    await press("Mention in thread");
    await expect(args.onMention).toHaveBeenCalled();
    await press("New side thread");
    await expect(args.onOpenSideThread).toHaveBeenCalled();
    await press("Change agent or model");
    await expect(args.onChangeAgent).toHaveBeenCalled();
    await press("Compact");
    await expect(args.onCompact).toHaveBeenCalled();
    await press("Mark as done");
    await expect(args.onDoneChange).toHaveBeenCalledWith(true);
  },
};

// Its history can't be changed under a running turn.
export const MenuWhileRunning: Story = {
  args: { thread: { kind: "thread", thread: { ...search, isDone: true } } },
  play: async ({ args, userEvent }) => {
    const sheet = await openSheet("Add search to the gallery");
    const compact = sheet.getByRole("option", { name: /^Compact/ });
    await expect(compact).toHaveAttribute("aria-disabled", "true");
    await expect(
      sheet.getAllByText("Once the agent has finished this turn"),
    ).toHaveLength(2);
    compact.click();
    await expect(args.onCompact).not.toHaveBeenCalled();
    await userEvent.click(
      sheet.getByRole("option", { name: "Mark as not done" }),
    );
    await expect(args.onDoneChange).toHaveBeenCalledWith(false);
  },
};

// The desktop's X on a rate-limited one.
export const LimitedSubAgentMenu: Story = {
  args: {
    thread: {
      kind: "sub-agent",
      subAgent: {
        ...auditor,
        state: "failed",
        limitResetsAt: tests.updatedAt + 60,
      },
    },
  },
  play: async ({ args, userEvent }) => {
    const sheet = await openSheet("Audit the sign-up flow");
    await expect(rowLabels(sheet)).toEqual([
      "Dismiss its usage limit",
      "Delete sub-agent",
    ]);
    await userEvent.click(sheet.getByText("Dismiss its usage limit"));
    await expect(args.onForgetLimit).toHaveBeenCalled();
  },
};

// A project's own thread stays for as long as the project does.
export const ProjectThreadMenu: Story = {
  args: { thread: { kind: "thread", thread: board } },
  play: async () => {
    const sheet = await openSheet("Project thread");
    await expect(rowLabels(sheet)).toEqual([
      "Mention in thread",
      "New side thread",
      "Change agent or model",
      "Compact",
      "Clear history",
    ]);
  },
};

export const SideThreadMenu: Story = {
  args: { thread: { kind: "thread", thread: aside } },
  play: async () => {
    const sheet = await openSheet("What does the guard do?");
    await expect(rowLabels(sheet)).toEqual([
      "Rename",
      "Change agent or model",
      "Compact",
      "Clear history",
      "Delete side thread",
    ]);
  },
};

export const SubAgent: Story = {
  args: { thread: { kind: "sub-agent", subAgent: auditor } },
  play: async ({ args, userEvent }) => {
    const sheet = await openSheet("Audit the sign-up flow");
    await expect(rowLabels(sheet)).toEqual(["Delete sub-agent"]);
    await userEvent.click(
      sheet.getByRole("option", { name: "Delete sub-agent" }),
    );
    await expect(
      await screen.findByText("Delete sub-agent?"),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Delete" }));
    await expect(args.onDelete).toHaveBeenCalled();
  },
};

export const RunningSubAgent: Story = {
  args: {
    thread: { kind: "sub-agent", subAgent: { ...auditor, state: "running" } },
  },
  play: async () => {
    const sheet = await openSheet("Audit the sign-up flow");
    await expect(
      sheet.getByRole("option", { name: /^Delete sub-agent/ }),
    ).toHaveAttribute("aria-disabled", "true");
    await expect(sheet.getByText("Once it has finished")).toBeVisible();
  },
};

// Nothing is offered, and the menu says what would change that.
export const ReadOnly: Story = {
  render: ({ thread, sheet, onSheetChange }) => (
    <Held
      {...readOnly}
      thread={thread}
      sheet={sheet}
      onSheetChange={onSheetChange}
    />
  ),
  play: async () => {
    const sheet = await openSheet(TITLE);
    await expect(rowLabels(sheet)).toEqual([]);
    await expect(sheet.getByText(/This phone can only read/)).toBeVisible();
  },
};

export const Rename: Story = {
  play: async ({ args, userEvent }) => {
    const menu = await openSheet(TITLE);
    await userEvent.click(menu.getByRole("option", { name: "Rename" }));
    await expect(args.onSheetChange).toHaveBeenLastCalledWith("rename");
    const sheet = await openSheet("Rename thread");
    const field = sheet.getByRole("textbox", { name: "Name" });
    await expect(field).toHaveValue("Fix the flaky upload test");
    await userEvent.clear(field);
    await expect(sheet.getByRole("button", { name: "Rename" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    await userEvent.type(field, " Steady uploads {Enter}");
    await expect(args.onRename).toHaveBeenCalledWith("Steady uploads");
  },
};

export const RenameFailed: Story = {
  args: { sheet: "rename", error: "The connection was lost." },
  play: async () => {
    const sheet = await openSheet("Rename thread");
    await expect(sheet.getByText("Not renamed")).toBeVisible();
    await expect(sheet.getByText("The connection was lost.")).toBeVisible();
  },
};

export const Clear: Story = {
  args: { sheet: "clear" },
  play: async ({ args, userEvent }) => {
    await expect(
      await screen.findByText("Clear this thread's history?"),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Clear" }));
    await expect(args.onClear).toHaveBeenCalled();
  },
};

// Its task's worktree goes with it.
export const FinishLosesWork: Story = {
  args: {
    thread: { kind: "thread", thread: checkout },
    sheet: "finish",
    losesWork: {
      taskId: "12",
      taskNumber: 12,
      taskTitle: "Make smaller copies of photos",
      uncommitted: [" M src/photos.tsx"],
      unmergedCommits: [],
    },
  },
  play: async ({ args, userEvent }) => {
    await expect(
      await screen.findByText("Finish Task 12 with uncommitted changes?"),
    ).toBeInTheDocument();
    await userEvent.click(
      screen.getByRole("button", { name: "Remove worktree" }),
    );
    await expect(args.onConfirmFinish).toHaveBeenCalled();
  },
};

export const FinishFailed: Story = {
  args: { sheet: "finish", error: "The connection was lost." },
  play: async ({ args, userEvent }) => {
    await expect(
      await screen.findByText("Couldn't finish thread"),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "OK" }));
    await expect(args.onSheetChange).toHaveBeenCalledWith(null);
  },
};

// Opened again with nothing left to confirm, as after the page was reloaded.
export const NothingToFinish: Story = {
  args: { sheet: "finish" },
  play: async () => {
    await openSheet(TITLE);
  },
};

export const Delete: Story = {
  args: { thread: { kind: "thread", thread: search }, sheet: "delete" },
  play: async ({ args, userEvent }) => {
    await expect(await screen.findByText("Delete thread?")).toBeInTheDocument();
    await expect(screen.getByText(/still running/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() =>
      expect(args.onSheetChange).toHaveBeenLastCalledWith(null),
    );
    await expect(args.onDelete).not.toHaveBeenCalled();
  },
};

const linkedTasks = {
  tasks: BOARD.tasks,
  error: null,
  onLink: fn(),
  onOpenTask: fn(),
};

// Its own first, each of them to untick.
export const LinkedTasks: Story = {
  args: {
    thread: {
      kind: "thread",
      thread: {
        ...tests,
        taskId: "t5",
        linkedTasks: BOARD.tasks.filter((t) => t.id === "t5" || t.id === "t4"),
      },
    },
    linkedTasks,
  },
  play: async ({ userEvent }) => {
    const menu = await openSheet(TITLE);
    await userEvent.click(rowOf(menu, "Linked tasks…"));
    const sheet = await openSheet("Linked tasks");
    await expect(rowLabels(sheet).slice(0, 2)).toEqual([
      "Extract the composer",
      "Move the board views",
    ]);
    await userEvent.click(sheet.getByText("Extract the composer"));
    await expect(linkedTasks.onLink).toHaveBeenLastCalledWith("t4", false);
    await userEvent.type(sheet.getByRole("searchbox"), "ENG-482");
    await expect(rowLabels(sheet)).toEqual(["One tab stop per list"]);
    await userEvent.click(sheet.getByText("One tab stop per list"));
    await expect(linkedTasks.onLink).toHaveBeenLastCalledWith("t6", true);
    await userEvent.clear(sheet.getByRole("searchbox"));
    await userEvent.click(
      sheet.getAllByRole("button", { name: "Open task", hidden: true })[0],
    );
    await expect(linkedTasks.onOpenTask).toHaveBeenCalledWith("t4");
  },
};

// The other tasks it works on can be finished with it.
const onFinish = fn();
export const DoneWithTasks: Story = {
  args: {
    sheet: "finish-tasks",
    finishTasks: {
      asked: {
        title: "Mark as done",
        subtitle: TITLE,
        tasks: [{ ...BOARD.tasks[4] }, { ...BOARD.tasks[3] }],
        picked: ["t5"],
        hasStatus: true,
        actionLabel: "Mark as done",
      },
      onFinish,
    },
  },
  play: async ({ userEvent }) => {
    const sheet = await openSheet("Mark as done");
    await expect(sheet.getByText("Task 5 · In progress")).toBeVisible();
    await userEvent.click(sheet.getByText("Extract the composer"));
    await userEvent.click(sheet.getByRole("button", { name: "Mark as done" }));
    await expect(onFinish).toHaveBeenCalledWith(["t5", "t4"]);
  },
};

// Something is left to clean up: that comes first, and nothing is done yet.
export const FinishLeavesSomething: Story = {
  args: {
    sheet: "finish",
    losesWork: {
      threadsToCleanUp: ["t"],
      uncommitted: [],
      unmergedCommits: [],
    },
    onCleanUp: fn(),
  },
  play: async ({ args, userEvent }) => {
    const sheet = await openSheet("Clean up before it's done?");
    await expect(sheet.getByText(/left something to clean up/)).toBeVisible();
    await userEvent.click(
      sheet.getByRole("button", { name: "Have the agent clean up" }),
    );
    await expect(args.onCleanUp).toHaveBeenCalled();
    await expect(args.onConfirmFinish).not.toHaveBeenCalled();
    await userEvent.click(
      sheet.getByRole("button", { name: "Mark as done anyway" }),
    );
    await expect(args.onConfirmFinish).toHaveBeenCalled();
  },
};

// The worktree wasn't made for it.
export const FinishAsksAboutTheWorktree: Story = {
  args: {
    sheet: "finish",
    losesWork: {
      askedWorktrees: [{ path: "/shop.worktrees/cart", branch: "fix/cart" }],
      uncommitted: [],
      unmergedCommits: [],
    },
    onPickWorktree: fn(),
  },
  play: async ({ args, userEvent }) => {
    const sheet = await openSheet("Remove the worktree too?");
    await userEvent.click(
      sheet.getByRole("switch", { name: /^Do this every time/ }),
    );
    await userEvent.click(
      sheet.getByRole("button", { name: "Remove worktree" }),
    );
    await expect(args.onPickWorktree).toHaveBeenCalledWith(true, true);
    await userEvent.click(sheet.getByRole("button", { name: "Keep worktree" }));
    await expect(args.onPickWorktree).toHaveBeenCalledWith(false, true);
    await expect(args.onConfirmFinish).not.toHaveBeenCalled();
  },
};

export const DeleteLeavesSomething: Story = {
  args: {
    thread: { kind: "thread", thread: { ...tests, needsCleanup: true } },
    sheet: "delete",
    onCleanUp: fn(),
    onDelete: fn(),
  },
  play: async ({ args, userEvent }) => {
    const dialog = within(await screen.findByRole("alertdialog"));
    await expect(dialog.getByText(/left something to clean up/)).toBeVisible();
    await userEvent.click(
      dialog.getByRole("button", { name: "Have the agent clean up" }),
    );
    await expect(args.onCleanUp).toHaveBeenCalled();
    await expect(args.onDelete).not.toHaveBeenCalled();
    await userEvent.click(
      dialog.getByRole("button", { name: "Delete anyway" }),
    );
    await expect(args.onDelete).toHaveBeenCalled();
  },
};

export const Cleanup: Story = {
  args: {
    thread: { kind: "thread", thread: { ...tests, needsCleanup: true } },
    onCleanUp: fn(),
  },
  play: async ({ args, userEvent }) => {
    const menu = await openSheet(TITLE);
    await userEvent.click(rowOf(menu, "Cleanup…"));
    const dialog = within(await screen.findByRole("alertdialog"));
    await userEvent.click(
      dialog.getByRole("button", { name: "Have the agent clean up" }),
    );
    await expect(args.onCleanUp).toHaveBeenCalled();
  },
};

const onCleanUp = fn();
// With other tasks to finish, that's said over them.
export const DoneWithTasksLeavesSomething: Story = {
  args: {
    ...DoneWithTasks.args,
    finishTasks: {
      asked: {
        title: "Mark as done",
        subtitle: TITLE,
        tasks: [
          BOARD.tasks[4],
          {
            ...BOARD.tasks[3],
            loss: {
              threadsToCleanUp: ["t"],
              uncommitted: [],
              unmergedCommits: [],
            },
          },
        ],
        picked: ["t5"],
        hasStatus: true,
        actionLabel: "Mark as done",
        threadLoss: {
          threadsToCleanUp: ["t"],
          uncommitted: [],
          unmergedCommits: [],
        },
      },
      onFinish,
      onCleanUp,
    },
  },
  play: async ({ userEvent }) => {
    const sheet = await openSheet("Mark as done");
    await expect(
      sheet.getByText("This thread left something to clean up."),
    ).toBeVisible();
    await userEvent.click(
      sheet.getByRole("button", { name: "Have the agent clean up" }),
    );
    await expect(onCleanUp).toHaveBeenCalled();
  },
};
