import { placeTask } from "@ai-leash/core/board";
import type { BoardTask } from "@ai-leash/core/types";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { expect, fn, screen, waitFor, within } from "storybook/test";
import { BOARD, WORKING_THREAD } from "../board/boardFixture";
import { BoardScreen } from "./BoardScreen";
import {
  board as boardThread,
  connection,
  diff,
  NOW,
  permission,
  phone,
  picks,
  rowOf,
  useSheets,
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
    view: {
      epicFilter: "all",
      groupByEpic: false,
      sort: "manual",
      includeOlderDone: false,
    },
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
    onDrop: fn(),
    onFinishTasks: fn(),
    finishTasks: { asked: null, isWorking: false, error: null, onFinish: fn() },
    tidy: {
      onKeep: fn(),
      onMove: fn(),
      onDrop: fn(),
      onPark: fn(),
      onOpen: fn(),
      isWorking: false,
      error: null,
    },
    onOpenProjectThread: fn(),
    git: { checkout: main, hasWorktrees: true, onOpen: fn() },
    diff: { diff, onOpen: fn() },
    files: { onOpen: fn() },
    actionsTool: { onOpen: fn() },
    terminalsTool: { onOpen: fn() },
    starting: {
      picks,
      opensThread: false,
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
  const [sheet, setSheet] = useSheets(args.sheet, args.onSheetChange);
  const [sheetTask, setSheetTask] = useState<BoardTask | null>(args.sheetTask);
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
      onSheetChange={setSheet}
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

// One column at a time, under the names of all of them.
export const InProgress: Story = {
  play: async ({ args, canvas, userEvent }) => {
    await expect(cardsIn(canvas, "In progress")).toEqual([
      "Move the board views",
      "One tab stop per list",
    ]);
    // As the desktop's card: its size and priority on top, and at the bottom its
    // epic, how long it's been at it, and its thread.
    const [card] = within(
      canvas.getByRole("listbox", { name: "In progress" }),
    ).getAllByRole("option");
    const inCard = within(card);
    await expect(inCard.getByText(/^Task 5/)).toBeVisible();
    await expect(inCard.getByText("3m 12s")).toBeVisible();
    await expect(inCard.getByLabelText("Its thread is working")).toBeVisible();
    await userEvent.click(
      inCard.getByRole("button", { name: "Open its thread", hidden: true }),
    );
    await expect(args.onOpenThread).toHaveBeenCalledWith(WORKING_THREAD);
    await expect(args.onOpenTask).not.toHaveBeenCalled();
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
      canvas.getByRole("button", { name: "Add a task to Todo" }),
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
    await sheetOf("ENG-482: One tab stop per list");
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
    await isSaid(/In progress, at ENG-482/);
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

// Its menu has the ways out of its column, which holding it hasn't, on a page of
// their own.
export const CardMenu: Story = {
  play: async ({ args, canvas, userEvent }) => {
    const [more] = canvas.getAllByRole("button", {
      name: "Task actions",
      hidden: true,
    });
    await userEvent.click(more);
    const menu = await sheetOf("Task 5: Move the board views");
    const rows = () =>
      menu.getAllByRole("option").map((row) => row.dataset.rowLabel);
    await expect(rows()).toEqual([
      "Open",
      "Open its thread",
      "Mention in thread",
      "Move to",
      "Drop",
    ]);
    await userEvent.click(menu.getByRole("option", { name: /^Move to/ }));
    const move = await sheetOf("Move to");
    await expect(
      move.getByRole("option", { name: "In progress" }),
    ).toHaveAttribute("aria-selected", "true");
    // Back is the menu again.
    await userEvent.click(move.getByRole("button", { name: "Back" }));
    await sheetOf("Task 5: Move the board views");
    await userEvent.click(menu.getByRole("option", { name: /^Move to/ }));
    await userEvent.click(move.getByText("Review"));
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
    const sheet = await sheetOf("Start Task 4");
    await expect(sheet.getByText(/on a new branch\.$/)).toBeVisible();
    await expect(
      sheet.getByText(/^Default choices use saved task values/),
    ).toBeVisible();
    await expect(
      sheet.getByRole("switch", { name: "Open its thread after starting" }),
    ).not.toBeChecked();
    // Each on a page of its own, which picking goes back from.
    await userEvent.click(rowOf(sheet, "Effort: High"));
    const effort = await sheetOf("Effort");
    await userEvent.click(effort.getByRole("option", { name: "Low" }));
    await expect(picks.onPick).toHaveBeenCalledWith({ effort: "low" });
    await userEvent.click(
      (await sheetOf("Start Task 4")).getByRole("option", { name: /^Model/ }),
    );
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
    const sheet = await sheetOf("Start Task 4");
    await expect(sheet.getByText("Couldn't start the task")).toBeVisible();
    await userEvent.click(sheet.getByRole("button", { name: "Start" }));
    await expect(args.starting.onStart).toHaveBeenCalled();
  },
};

// Those of an epic only, or each epic's under its name.
export const Epics: Story = {
  args: { status: "backlog" },
  play: async ({ args, canvas, userEvent }) => {
    await userEvent.click(rowOf(canvas, "Epic: All epics"));
    const filter = await sheetOf("Show tasks");
    await expect(
      within(filter.getByRole("listbox", { name: "Epic" }))
        .getAllByRole("option")
        .slice(0, 3)
        .map((row) => row.dataset.rowLabel),
    ).toEqual(["All epics", "No epic", "Shared UI package"]);
    await userEvent.click(
      filter.getByRole("switch", { name: "Group by epic" }),
    );
    await expect(args.onViewChange).toHaveBeenCalledWith({ groupByEpic: true });
    await waitFor(() =>
      expect(cardsIn(canvas, "Backlog, Shared UI package")).toEqual([
        "Add a dark app icon",
      ]),
    );
    await expect(cardsIn(canvas, "Backlog, No epic")).toEqual([
      "Write the release notes",
    ]);

    await userEvent.click(filter.getByRole("option", { name: "Epics" }));
    const sheet = await sheetOf("Epics");
    await expect(
      sheet.getByText(/^An epic is finished once all its tasks are/),
    ).toBeVisible();
    await userEvent.type(
      sheet.getByRole("textbox", { name: "New epic" }),
      "Sign-in{Enter}",
    );
    await expect(args.epics.onCreate).toHaveBeenCalledWith("Sign-in");
    await userEvent.click(sheet.getByText("Shared UI package"));
    await userEvent.click(
      (await sheetOf("Shared UI package")).getByText("Colour"),
    );
    await userEvent.click((await sheetOf("Colour")).getByText("Teal"));
    await expect(args.epics.onUpdate).toHaveBeenCalledWith("e1", {
      color: "#14b8a6",
    });
    // Asked about first: a finger slips.
    await userEvent.click(
      (await sheetOf("Shared UI package")).getByText("Delete epic"),
    );
    await expect(args.epics.onDelete).not.toHaveBeenCalled();
    await userEvent.click(
      (await sheetOf("Delete “Shared UI package”?")).getByRole("button", {
        name: "Delete epic",
      }),
    );
    await expect(args.epics.onDelete).toHaveBeenCalledWith("e1");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  },
};

// Picking one closes the sheet, and the row that opened it says which it is.
export const OneEpic: Story = {
  args: { status: "backlog" },
  play: async ({ args, canvas, userEvent }) => {
    await userEvent.click(rowOf(canvas, "Epic: All epics"));
    const filter = await sheetOf("Show tasks");
    await userEvent.click(
      filter.getByRole("option", { name: "Shared UI package" }),
    );
    await expect(args.onViewChange).toHaveBeenCalledWith({ epicFilter: "e1" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await expect(rowOf(canvas, "Epic: Shared UI package")).toBeVisible();
    await expect(cardsIn(canvas, "Backlog")).toEqual(["Add a dark app icon"]);
  },
};

// Its button says what its thread waits for, and goes there.
export const WaitingCard: Story = {
  args: {
    prompts: [
      {
        kind: "permission",
        request: {
          ...permission.request,
          ownerThreadId: WORKING_THREAD,
        } as never,
      },
    ],
  },
  play: async ({ args, canvas, userEvent }) => {
    await userEvent.click(
      canvas.getByRole("button", { name: "Needs permission", hidden: true }),
    );
    await expect(args.onOpenThread).toHaveBeenCalledWith(WORKING_THREAD);
    await expect(args.onOpenTask).not.toHaveBeenCalled();
  },
};

// Those done long ago are loaded when asked for.
export const Done: Story = {
  args: { status: "done" },
  play: async ({ args, canvas, userEvent }) => {
    await expect(canvas.queryByRole("button", { name: /^Add a task/ })).toBe(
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

export const CouldNotMove: Story = {
  args: { problem: { title: "Couldn't move the task", message: "No room" } },
  play: async ({ args, canvas, userEvent }) => {
    await expect(canvas.getByText("Couldn't move the task")).toBeVisible();
    await expect(canvas.getByText("No room")).toBeVisible();
    await userEvent.click(canvas.getByRole("button", { name: /dismiss/i }));
    await expect(args.onDismissProblem).toHaveBeenCalled();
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
    // One line, and all of it in a sheet.
    await userEvent.click(
      canvas.getByRole("button", { name: /^This phone can only read/ }),
    );
    await expect(
      (await sheetOf("This phone can only read")).getByText(
        /^Give it Read & write/,
      ),
    ).toBeVisible();
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    for (const name of ["New task", /^Add a task/, "Start"]) {
      await expect(
        canvas.queryByRole("button", { name, hidden: true }),
      ).toBeNull();
    }
    await userEvent.click(
      canvas.getByRole("button", { name: "Task actions", hidden: true }),
    );
    const menu = await sheetOf("Task 4: Extract the composer");
    await expect(menu.getAllByRole("option")).toHaveLength(1);
    await expect(menu.getByText(READ_ONLY)).toBeVisible();
  },
};

export const ActionRunning: Story = {
  args: {
    actionsTool: {
      actions: [
        {
          id: "dev",
          name: "dev",
          command: "pnpm dev",
          run: { terminalId: "r1", status: "running", startedAt: 1 },
        },
      ],
      onOpen: fn(),
    },
  },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      canvas.getByRole("button", { name: "Tools: dev running" }),
    );
    const row = rowOf(await sheetOf("Tools"), "Actions");
    await expect(within(row).getByText("dev")).toBeVisible();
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
    await userEvent.click(rowOf(sheet, "Project thread"));
    await expect(args.onOpenProjectThread).toHaveBeenCalled();
    await userEvent.click(sheet.getByRole("option", { name: /^Diff/ }));
    await expect(args.diff.onOpen).toHaveBeenCalled();
    await userEvent.click(sheet.getByRole("option", { name: /^Files/ }));
    const git = sheet.getByRole("option", { name: /^Branches and worktrees/ });
    await expect(
      within(git).getByText(/Main checkout · main|^main$/),
    ).toBeVisible();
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
        taskNumber: 5,
        uncommitted: [" M src/board.tsx"],
        unmergedCommits: [],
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

// The host cut the board short: the columns say how many there really are, and
// the foot of a cut one where the rest is.
export const CutShort: Story = {
  args: {
    board: { ...BOARD, isCut: true },
    counts: {
      projectId: "studio",
      backlog: 40,
      todo: 30,
      inProgress: 2,
      review: 9,
      done: 100,
    },
  },
  play: async ({ canvas, userEvent }) => {
    // This one is whole.
    await expect(canvas.queryByText(/on your computer/)).toBeNull();
    const backlog = canvas.getByRole("button", { name: /^Backlog/ });
    await expect(backlog).toHaveTextContent("40");
    await userEvent.click(backlog);
    const here = BOARD.tasks.filter((t) => t.status === "backlog").length;
    await expect(
      canvas.getByText(`${40 - here} more tasks on your computer`),
    ).toBeVisible();
    // Loading older ones would bring nothing.
    await userEvent.click(canvas.getByRole("button", { name: /^Done/ }));
    await expect(
      canvas.queryByRole("button", { name: /older/ }),
    ).not.toBeInTheDocument();
    await expect(canvas.getByText(/more tasks on your computer/)).toBeVisible();
  },
};

// Touched that many days ago, or else just now.
const waited = (days: Record<string, number>, from = 0) => ({
  ...BOARD,
  tasks: BOARD.tasks.slice(from).map((t) => ({
    ...t,
    updatedAt: NOW / 1000 - (days[t.id] ?? 0) * 86_400,
  })),
});
const DROPPED = {
  ...waited({ t1: 30 }),
  tasks: waited({ t1: 30 }).tasks.map((t) => ({
    ...t,
    isDropped: t.id === "t8",
  })),
};

// Its ID leads to its issue, or else its pull request; the menu has both.
export const LinkedCard: Story = {
  play: async ({ args, canvas, userEvent }) => {
    const [, card] = within(
      canvas.getByRole("listbox", { name: "In progress" }),
    ).getAllByRole("option");
    await expect(
      within(card).getByRole("link", { name: "ENG-482", hidden: true }),
    ).toHaveAttribute("href", "https://example.atlassian.net/browse/ENG-482");
    await userEvent.click(
      within(card).getByRole("button", { name: "Task actions", hidden: true }),
    );
    const menu = await sheetOf("ENG-482: One tab stop per list");
    await expect(menu.getByText("Open issue")).toBeVisible();
    await expect(menu.getByText("Open pull request")).toBeVisible();
    await userEvent.click(menu.getByText("Drop"));
    await expect(args.onDrop).toHaveBeenCalledWith(
      expect.objectContaining({ number: 6 }),
    );
  },
};

// How long one has waited, and that nobody is going to do one.
export const WaitingAndDropped: Story = {
  args: { status: "backlog", board: DROPPED },
  play: async ({ canvas, userEvent }) => {
    await expect(
      canvas.getByRole("option", {
        name: "Task 1: Write the release notes, untouched for 30 days",
      }),
    ).toBeVisible();
    await expect(canvas.getByText("30d")).toBeVisible();
    await userEvent.click(canvas.getByRole("button", { name: /^Done/ }));
    await expect(canvas.getByText("Dropped")).toBeVisible();
  },
};

// Sorted, a card has no other place to be dragged to.
export const Sorted: Story = {
  args: {
    board: waited({ t6: 1 }),
  },
  play: async ({ args, canvas, userEvent }) => {
    await userEvent.click(
      canvas.getByRole("button", { name: "Sort: Manual order" }),
    );
    const sort = await sheetOf("Sort");
    await userEvent.click(
      sort.getByRole("option", { name: "Longest untouched" }),
    );
    await expect(args.onViewChange).toHaveBeenCalledWith({
      sort: "updated-asc",
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await expect(cardsIn(canvas, "In progress")).toEqual([
      "One tab stop per list",
      "Move the board views",
    ]);
    canvas.getAllByRole("option")[0].focus();
    await userEvent.keyboard(" {ArrowDown} ");
    await expect(args.onReorder).not.toHaveBeenCalled();
  },
};

const REVIEW = {
  ...BOARD,
  tasks: BOARD.tasks.map((t) =>
    t.status === "in_progress" ? { ...t, status: "review" as const } : t,
  ),
};

// What waits in Review, all at once. One that would lose work isn't ticked.
export const FinishingSeveral: Story = {
  args: {
    board: REVIEW,
    status: "review",
    finishTasks: {
      ...meta.args.finishTasks,
      asked: {
        title: "Finish tasks",
        subtitle: "In Review",
        tasks: REVIEW.tasks
          .filter((t) => t.status === "review")
          .map((t) => ({
            ...t,
            loss:
              t.id === "t6"
                ? { uncommitted: [" M a.ts"], unmergedCommits: [] }
                : undefined,
          })),
        picked: ["t5"],
      },
    },
  },
  play: async ({ args, canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole("button", { name: "Finish…" }));
    await expect(args.onFinishTasks).toHaveBeenCalledWith(
      [
        expect.objectContaining({ id: "t5" }),
        expect.objectContaining({ id: "t6" }),
      ],
      "In Review",
    );
  },
};

export const FinishTasks: Story = {
  args: { ...FinishingSeveral.args, sheet: "finish-tasks" },
  play: async ({ args, userEvent }) => {
    const sheet = await sheetOf("Finish tasks");
    const losing = rowOf(sheet, "One tab stop per list");
    await expect(losing).toHaveAttribute("aria-checked", "false");
    await expect(
      within(losing).getByText(/Its worktree has 1 uncommitted file/),
    ).toBeVisible();
    await expect(
      sheet.getByRole("button", { name: "Finish 1 task" }),
    ).toBeVisible();
    await userEvent.click(losing);
    await expect(losing).toHaveAttribute("aria-checked", "true");
    await expect(
      sheet.getByText(/^Uncommitted changes are deleted/),
    ).toBeVisible();
    await userEvent.click(
      sheet.getByRole("button", { name: "Finish 2 tasks" }),
    );
    await expect(args.finishTasks.onFinish).toHaveBeenCalledWith(["t5", "t6"]);
  },
};

// One at a time: whatever is done with it, the next one takes its place.
export const TidyUp: Story = {
  args: {
    status: "backlog",
    board: waited({ t1: 30, t4: 3 }),
  },
  play: async ({ args, canvas, userEvent }) => {
    await userEvent.click(rowOf(canvas, "Epic: All epics"));
    await userEvent.click(rowOf(await sheetOf("Show tasks"), "Tidy up"));
    const sheet = await sheetOf("Tidy up");
    await expect(
      sheet.getByText("2 tasks in Todo and Backlog, longest untouched first."),
    ).toBeVisible();
    await expect(sheet.getByText("Write the release notes")).toBeVisible();
    await expect(
      sheet.getByText("Task 1 · Backlog · untouched for 30 days"),
    ).toBeVisible();
    const press = (name: string) => userEvent.click(rowOf(sheet, name));
    const first = expect.objectContaining({ id: "t1" });
    await press("Keep");
    await expect(args.tidy?.onKeep).toHaveBeenCalledWith(first);
    await press("To Todo");
    await expect(args.tidy?.onMove).toHaveBeenCalledWith(first, "todo");
    await press("Drop");
    await expect(args.tidy?.onDrop).toHaveBeenCalledWith(first);
    await press("Open");
    await expect(args.tidy?.onOpen).toHaveBeenCalledWith(first);
  },
};

export const TidyUpAnEpic: Story = {
  args: {
    sheet: "tidy",
    board: waited({ t4: 3 }, 3),
  },
  play: async ({ args, userEvent }) => {
    const sheet = await sheetOf("Tidy up");
    await userEvent.click(rowOf(sheet, "Park epic"));
    await expect(args.tidy?.onPark).toHaveBeenCalledWith(
      expect.objectContaining({ id: "e1" }),
    );
  },
};

export const TidiedUp: Story = {
  args: { sheet: "tidy", board: waited({}) },
  play: async () => {
    const sheet = await sheetOf("Tidy up");
    await expect(sheet.getByText("All looked at")).toBeVisible();
  },
};

// Those on the board, the parked and the finished ones, and how far each is.
export const EpicStates: Story = {
  args: {
    sheet: "epics",
    board: {
      ...REVIEW,
      epics: [
        ...BOARD.epics,
        {
          id: "e3",
          title: "Mission control",
          color: "#f97316",
          openCount: 4,
          isArchived: true,
        },
        { id: "e4", title: "First release", color: "#22c55e", doneCount: 9 },
      ],
    },
  },
  play: async ({ userEvent }) => {
    const epics = await sheetOf("Epics");
    await expect(
      epics.getByText("1 in review · 2 to do · 6 done"),
    ).toBeVisible();
    await expect(epics.queryByText("First release")).toBeNull();
    await userEvent.click(
      epics.getByRole("button", { name: "Show finished epics" }),
    );
    await expect(epics.getByText("First release")).toBeVisible();
  },
};

export const EpicPage: Story = {
  args: EpicStates.args,
  play: async ({ args, userEvent }) => {
    const epics = await sheetOf("Epics");
    await userEvent.click(epics.getByText("Mission control"));
    const parked = await sheetOf("Mission control");
    await expect(
      parked.queryByRole("option", { name: "Show only this epic" }),
    ).toBeNull();
    await userEvent.click(rowOf(parked, "Resume"));
    await expect(args.epics.onUpdate).toHaveBeenCalledWith("e3", {
      isArchived: false,
    });
    await userEvent.click(parked.getByRole("button", { name: "Back" }));

    await userEvent.click(
      (await sheetOf("Epics")).getByText("Shared UI package"),
    );
    const active = await sheetOf("Shared UI package");
    await userEvent.click(rowOf(active, "Park"));
    await expect(args.epics.onUpdate).toHaveBeenCalledWith("e1", {
      isArchived: true,
    });
    await userEvent.click(
      active.getByRole("option", { name: "Finish 1 in review…" }),
    );
    await expect(args.onFinishTasks).toHaveBeenCalledWith(
      [expect.objectContaining({ id: "t5" })],
      "Shared UI package",
    );
    await userEvent.click(active.getByRole("option", { name: "New task" }));
    await expect(args.onNewTask).toHaveBeenCalledWith({
      status: "todo",
      epicId: "e1",
    });
  },
};

export const OnlyThatEpic: Story = {
  args: EpicStates.args,
  play: async ({ args, userEvent }) => {
    await userEvent.click(
      (await sheetOf("Epics")).getByText("Shared UI package"),
    );
    const active = await sheetOf("Shared UI package");
    await userEvent.click(
      active.getByRole("option", { name: "Show only this epic" }),
    );
    await expect(args.onViewChange).toHaveBeenCalledWith({ epicFilter: "e1" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  },
};
