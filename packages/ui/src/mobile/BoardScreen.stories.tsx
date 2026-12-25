import { placeTask } from "@ai-leash/core/board";
import type { Task } from "@ai-leash/core/types";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { expect, fn, screen, waitFor, within } from "storybook/test";
import { BOARD, WORKING_THREAD } from "../board/boardFixture";
import { BoardScreen } from "./BoardScreen";
import {
  board as boardThread,
  connection,
  diff,
  permission,
  phone,
  picks,
} from "./storyFixtures";

const READ_ONLY =
  "This phone can only read. Give it Read & write on studio-laptop, in Settings > Connectivity.";

const main = { path: "/code", branch: "main", isPrimary: true };

const meta = {
  title: "Mobile/BoardScreen",
  component: BoardScreen,
  args: {
    connection,
    projectName: "studio",
    board: BOARD,
    error: null,
    onReload: fn(),
    status: "in_progress",
    onStatusChange: fn(),
    view: { epicFilter: "all", groupByEpic: false, includeOlderDone: false },
    onViewChange: fn(),
    workingThreads: { [WORKING_THREAD]: Date.UTC(2026, 0, 12, 15, 26, 48) },
    projectThread: null,
    prompts: [],
    onOpenTask: fn(),
    onOpenThread: fn(),
    onNewTask: fn(),
    onReorder: fn(),
    problem: null,
    onDismissProblem: fn(),
    sheet: null,
    onSheetChange: fn(),
    sheetTask: null,
    onOpenMenu: fn(),
    onAskStart: fn(),
    onMentionThread: fn(),
    onMove: fn(),
    onOpenProjectThread: fn(),
    git: { checkout: main, hasWorktrees: true, onOpen: fn() },
    diff: { diff, onOpen: fn() },
    files: { onOpen: fn() },
    starting: {
      picks,
      opensThread: true,
      onOpensThreadChange: fn(),
      isStarting: false,
      error: null,
      onStart: fn(),
    },
    finish: { pending: null, error: null, isWorking: false, onConfirm: fn() },
    epics: {
      isWorking: false,
      error: null,
      onCreate: fn(async () => true),
      onUpdate: fn(async () => true),
      onDelete: fn(async () => true),
    },
    isWorking: false,
    onBack: fn(),
    onRetry: fn(),
    onConnect: fn(),
  },
  decorators: [phone],
  render: Held,
} satisfies Meta<typeof BoardScreen>;

export default meta;
type Story = StoryObj<typeof meta>;

// The app keeps the column, the view, the cards' places and what's open.
function Held(args: Parameters<typeof BoardScreen>[0]) {
  const [status, setStatus] = useState(args.status);
  const [view, setView] = useState(args.view);
  const [board, setBoard] = useState(args.board);
  const [sheet, setSheet] = useState(args.sheet);
  const [sheetTask, setSheetTask] = useState<Task | null>(args.sheetTask);
  return (
    <BoardScreen
      {...args}
      status={status}
      onStatusChange={(next) => {
        setStatus(next);
        args.onStatusChange(next);
      }}
      view={view}
      onViewChange={(changes) => {
        setView({ ...view, ...changes });
        args.onViewChange(changes);
      }}
      board={board}
      onReorder={(task, beforeId) => {
        args.onReorder(task, beforeId);
        if (!board) return;
        const tasks = placeTask(board.tasks, task.id, task.status, beforeId);
        setBoard({ ...board, tasks });
      }}
      sheet={sheet}
      onSheetChange={(next) => {
        setSheet(next);
        args.onSheetChange(next);
      }}
      sheetTask={sheetTask}
      onOpenMenu={(task) => {
        setSheetTask(task);
        setSheet("card");
      }}
      onAskStart={(task) => {
        setSheetTask(task);
        setSheet("start");
      }}
    />
  );
}

type Canvas = ReturnType<typeof within>;
const cardsIn = (canvas: Canvas, column: string) =>
  within(canvas.getByRole("listbox", { name: column }))
    .getAllByRole("option")
    .map((card) => card.dataset.rowLabel);
const sheetOf = async (name: string) =>
  within(await screen.findByRole("dialog", { name }));
const pickOption = async (
  canvas: Canvas,
  userEvent: {
    click: (e: Element) => Promise<void>;
    keyboard: (keys: string) => Promise<void>;
  },
  name: string,
) => {
  const button = canvas.getByRole("button", { name: "Board options" });
  await userEvent.click(button);
  await waitFor(() => expect(button).toHaveAttribute("aria-expanded", "true"));
  screen.getByRole("menuitem", { name }).focus();
  await userEvent.keyboard("{Enter}");
};

// One column at a time, under the names of all of them.
export const InProgress: Story = {
  play: async ({ args, canvas, userEvent }) => {
    await expect(cardsIn(canvas, "In progress")).toEqual([
      "Move the board views",
      "One tab stop per list",
    ]);
    await expect(canvas.getByText("3m 12s")).toBeVisible();
    await expect(
      canvas.getByRole("button", { name: /^In progress/ }),
    ).toBeVisible();
    await userEvent.click(canvas.getByText("One tab stop per list"));
    await expect(args.onOpenTask).toHaveBeenCalledWith(
      expect.objectContaining({ number: 6 }),
    );
    await userEvent.click(canvas.getByRole("button", { name: /^Todo/ }));
    await expect(args.onStatusChange).toHaveBeenCalledWith("todo");
    await expect(cardsIn(canvas, "Todo")).toEqual(["Extract the composer"]);
    await userEvent.click(
      canvas.getByRole("button", { name: "New task in Todo" }),
    );
    await expect(args.onNewTask).toHaveBeenCalledWith({
      status: "todo",
      epicId: null,
    });
  },
};

// One tab stop for the cards: the arrows move, Enter opens, Space lifts a card
// to another place in its column.
export const WithAKeyboard: Story = {
  play: async ({ args, canvas, userEvent }) => {
    const [first, second] = within(
      canvas.getByRole("group", { name: "In progress" }),
    ).getAllByRole("option");
    first.focus();
    await userEvent.keyboard("{ArrowDown}");
    await expect(second).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    await expect(args.onOpenTask).toHaveBeenCalledWith(
      expect.objectContaining({ number: 6 }),
    );
    await userEvent.keyboard("{Shift>}{F10}{/Shift}");
    const menu = await sheetOf("Task actions");
    await expect(menu.getByText("Task 6")).toBeVisible();
  },
};

// Holding a card does the same for a finger.
export const Reordering: Story = {
  play: async ({ args, canvas, userEvent }) => {
    within(canvas.getByRole("group", { name: "In progress" }))
      .getAllByRole("option")[0]
      .focus();
    await userEvent.keyboard(" ");
    const isSaid = (what: RegExp) =>
      waitFor(() =>
        expect(
          screen.getAllByRole("status").map((said) => said.textContent),
        ).toContainEqual(expect.stringMatching(what)),
      );
    await isSaid(/lifted|In progress, at Task 5/);
    // dnd-kit starts listening for the arrows a tick later.
    await new Promise((resolve) => setTimeout(resolve, 20));
    await userEvent.keyboard("{ArrowDown}");
    await isSaid(/In progress, at Task 6/);
    await userEvent.keyboard(" ");
    await waitFor(() =>
      expect(args.onReorder).toHaveBeenCalledWith(
        expect.objectContaining({ number: 5 }),
        null,
      ),
    );
    await expect(cardsIn(canvas, "In progress")).toEqual([
      "One tab stop per list",
      "Move the board views",
    ]);
  },
};

// Its menu has the ways out of its column, which holding it hasn't.
export const CardMenu: Story = {
  play: async ({ args, canvas, userEvent }) => {
    const [more] = canvas.getAllByRole("button", {
      name: "Task actions",
      hidden: true,
    });
    await userEvent.click(more);
    const menu = await sheetOf("Task actions");
    const rows = (name: string) =>
      within(menu.getByRole("listbox", { name }))
        .getAllByRole("option")
        .map((row) => row.dataset.rowLabel);
    await expect(rows("Task actions")).toEqual([
      "Open",
      "Open its thread",
      "Mention in thread",
    ]);
    await expect(rows("Move to")).toEqual([
      "Backlog",
      "Todo",
      "Review",
      "Done",
    ]);
    await userEvent.click(menu.getByText("Review"));
    await expect(args.onMove).toHaveBeenCalledWith(
      expect.objectContaining({ number: 5 }),
      "review",
    );
  },
};

// A card's Start asks first, as on the desktop.
export const Starting: Story = {
  args: { status: "todo" },
  play: async ({ args, canvas, userEvent }) => {
    await userEvent.click(
      canvas.getByRole("button", { name: "Start", hidden: true }),
    );
    const sheet = await sheetOf("Start task");
    await expect(sheet.getByText("Start Task 4")).toBeVisible();
    await expect(
      sheet.getByText("Creates a worktree on a new task/4-… branch"),
    ).toBeVisible();
    await userEvent.click(sheet.getByRole("radio", { name: "Low" }));
    await expect(picks.onPick).toHaveBeenCalledWith({ effort: "low" });
    await userEvent.click(sheet.getByText("Opus"));
    await expect(args.onSheetChange).toHaveBeenCalledWith("models");
  },
};

export const CouldNotStart: Story = {
  args: {
    status: "todo",
    sheet: "start",
    sheetTask: BOARD.tasks[3],
    starting: {
      ...meta.args.starting,
      error: "Another task is already running in the project's folder.",
    },
  },
  play: async ({ args, userEvent }) => {
    const sheet = await sheetOf("Start task");
    await expect(sheet.getByText("Couldn't start the task")).toBeVisible();
    await userEvent.click(sheet.getByRole("button", { name: "Start" }));
    await expect(args.starting.onStart).toHaveBeenCalled();
  },
};

// Those of an epic only, or each epic's under its name.
export const Epics: Story = {
  args: { status: "backlog" },
  play: async ({ args, canvas, userEvent }) => {
    await pickOption(canvas, userEvent, "Group by epic");
    await expect(args.onViewChange).toHaveBeenCalledWith({ groupByEpic: true });
    await waitFor(() =>
      expect(cardsIn(canvas, "Backlog, Shared UI package")).toEqual([
        "Add a dark app icon",
      ]),
    );
    await expect(cardsIn(canvas, "Backlog, No epic")).toEqual([
      "Write the release notes",
    ]);

    await pickOption(canvas, userEvent, "Epics");
    const sheet = await sheetOf("Epics");
    await userEvent.type(
      sheet.getByRole("textbox", { name: "New epic" }),
      "Sign-in{Enter}",
    );
    await expect(args.epics.onCreate).toHaveBeenCalledWith("Sign-in");
    await userEvent.click(sheet.getByText("Shared UI package"));
    await userEvent.click(sheet.getByText("Teal"));
    await expect(args.epics.onUpdate).toHaveBeenCalledWith("e1", {
      color: "#14b8a6",
    });
    // Asked about first: a finger slips.
    await userEvent.click(sheet.getByText("Delete epic"));
    await expect(args.epics.onDelete).not.toHaveBeenCalled();
    await userEvent.click(sheet.getByRole("button", { name: "Delete epic" }));
    await expect(args.epics.onDelete).toHaveBeenCalledWith("e1");
  },
};

// Those done long ago are loaded when asked for.
export const Done: Story = {
  args: { status: "done" },
  play: async ({ args, canvas, userEvent }) => {
    await expect(canvas.queryByRole("button", { name: /^New task in/ })).toBe(
      null,
    );
    await userEvent.click(
      canvas.getByRole("button", { name: "Load 13 older" }),
    );
    await expect(args.onViewChange).toHaveBeenCalledWith({
      includeOlderDone: true,
    });
  },
};

export const EmptyColumn: Story = {
  args: { status: "review" },
  play: async ({ canvas }) => {
    await expect(canvas.getByText("Nothing in review")).toBeVisible();
  },
};

// What it may not do isn't there, with why.
export const ReadOnly: Story = {
  args: {
    status: "todo",
    cannotChange: READ_ONLY,
    onMentionThread: undefined,
  },
  play: async ({ canvas, userEvent }) => {
    const why = canvas.getAllByText(READ_ONLY);
    await expect(why[why.length - 1]).toBeVisible();
    for (const name of [/^New task/, "Start"]) {
      await expect(
        canvas.queryByRole("button", { name, hidden: true }),
      ).toBeNull();
    }
    await userEvent.click(
      canvas.getByRole("button", { name: "Task actions", hidden: true }),
    );
    const menu = await sheetOf("Task actions");
    await expect(menu.getAllByRole("option")).toHaveLength(1);
    await expect(menu.getByText(READ_ONLY)).toBeVisible();
  },
};

// The project's own thread is in Tools, and says so when it waits.
export const ProjectThread: Story = {
  args: {
    projectThread: boardThread,
    prompts: [
      {
        kind: "permission",
        request: { ...permission.request, ownerThreadId: "board" } as never,
      },
    ],
  },
  play: async ({ args, canvas, userEvent }) => {
    await expect(
      canvas.getByText("The project thread waits for you"),
    ).toBeVisible();
    await userEvent.click(canvas.getByRole("button", { name: "Tools" }));
    const sheet = await sheetOf("Tools");
    await expect(sheet.getByText("Needs permission")).toBeVisible();
    await userEvent.click(sheet.getByRole("option", { name: /^Project/ }));
    await expect(args.onOpenProjectThread).toHaveBeenCalled();
    await userEvent.click(sheet.getByRole("option", { name: /^Diff/ }));
    await expect(args.diff.onOpen).toHaveBeenCalled();
    await userEvent.click(sheet.getByRole("option", { name: /^Files/ }));
    const git = sheet.getByRole("option", { name: /^Branches and worktrees/ });
    await expect(within(git).getByText("Main checkout · main")).toBeVisible();
    await userEvent.click(git);
    await expect(args.git.onOpen).toHaveBeenCalled();
    await expect(args.files.onOpen).toHaveBeenCalled();
  },
};

export const FinishingLosesWork: Story = {
  args: {
    sheet: "finish",
    finish: {
      ...meta.args.finish,
      pending: {
        task: { number: 5 },
        changes: { uncommitted: [" M src/board.tsx"], unmergedCommits: [] },
      },
    },
  },
  play: async ({ args, userEvent }) => {
    const dialog = within(await screen.findByRole("alertdialog"));
    await userEvent.click(
      dialog.getByRole("button", { name: "Remove worktree" }),
    );
    await expect(args.finish.onConfirm).toHaveBeenCalled();
  },
};

export const OlderComputer: Story = {
  args: {
    board: null,
    cannotOpen: "Update AI Leash on studio-laptop to see its boards from here.",
  },
  play: async ({ canvas }) => {
    await expect(canvas.getAllByText(/Update AI Leash/)[0]).toBeVisible();
    await expect(canvas.queryByRole("button", { name: "New task" })).toBeNull();
  },
};

export const CouldNotLoad: Story = {
  args: { board: null, error: "The computer didn't answer." },
  play: async ({ args, canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole("button", { name: /again|Retry/ }));
    await expect(args.onReload).toHaveBeenCalled();
  },
};
