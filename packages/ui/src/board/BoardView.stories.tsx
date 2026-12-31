import { type BoardColumn, placeTask } from "@ai-leash/core/board";
import type { Board } from "@ai-leash/core/types";
import { VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import type { Meta, StoryObj } from "@storybook/react-vite";
import * as stylex from "@stylexjs/stylex";
import { useState } from "react";
import { expect, fn, waitFor, within } from "storybook/test";
import { createStaticUiHost, UiHostProvider } from "../host";
import { keyboardDrag } from "../testing/keyboardDrag";
import BoardView, { type BoardViewPrefs } from "./BoardView";
import { BOARD, WORKING_THREAD } from "./boardFixture";

const styles = stylex.create({
  frame: { height: "40rem" },
  wide: { width: "84rem" },
  narrow: { width: "26rem" },
});

const PREFS: BoardViewPrefs = {
  epicFilter: "all",
  groupByEpic: false,
  sort: "manual",
  // Open here, though a board starts with it folded: most stories begin in it.
  showBacklog: true,
  showDone: false,
  includeOlderDone: false,
};

const WORKING = { [WORKING_THREAD]: Date.now() - 192_000 };

// A board that keeps its own tasks, as an app without a backend would, and
// says below it what it was last asked to do.
function StoryBoard({
  initial = BOARD,
  prefs: initialPrefs,
  isNarrow = false,
  width,
  hasToolNames,
  hasSettings = true,
  visibleStatus,
}: {
  initial?: Board;
  prefs?: Partial<BoardViewPrefs>;
  isNarrow?: boolean;
  // In px, for how the toolbar fits.
  width?: number;
  hasToolNames?: boolean;
  hasSettings?: boolean;
  visibleStatus?: BoardColumn;
}) {
  const [board, setBoard] = useState(initial);
  const [prefs, setPrefs] = useState({ ...PREFS, ...initialPrefs });
  const [collapsedLanes, setCollapsedLanes] = useState<ReadonlySet<string>>(
    new Set(),
  );
  const [last, setLast] = useState("nothing yet");
  return (
    <VStack gap={3}>
      <VStack
        width={width}
        xstyle={[
          styles.frame,
          isNarrow ? styles.narrow : width === undefined && styles.wide,
        ]}
      >
        <BoardView
          board={board}
          prefs={prefs}
          hasToolNames={hasToolNames}
          onPrefsChange={(patch) => setPrefs((p) => ({ ...p, ...patch }))}
          collapsedLanes={collapsedLanes}
          onToggleLane={(lane) =>
            setCollapsedLanes((lanes) => {
              const next = new Set(lanes);
              if (!next.delete(lane)) next.add(lane);
              return next;
            })
          }
          workingThreads={WORKING}
          onOpenTask={(task) => setLast(`open ${task.id}`)}
          onStartTask={(task) => setLast(`start ${task.id}`)}
          onOpenThread={(threadId) => setLast(`thread ${threadId}`)}
          onMentionTask={(task) => setLast(`mention ${task.id}`)}
          onMoveTask={(task, { status, beforeId, epicId, isDropped }) => {
            setLast(
              `${isDropped ? "drop" : "move"} ${task.id} to ${status} before ${beforeId ?? "the end"}${epicId === undefined ? "" : `, epic ${epicId}`}`,
            );
            setBoard((b) => ({
              ...b,
              tasks: placeTask(b.tasks, task.id, status, beforeId).map((t) =>
                t.id === task.id
                  ? {
                      ...t,
                      isDropped,
                      ...(epicId === undefined
                        ? {}
                        : { epicId: epicId ?? undefined }),
                    }
                  : t,
              ),
            }));
          }}
          onNewTask={({ status }) => setLast(`new ${status}`)}
          onFinishTasks={async (tasks) =>
            setLast(`finish ${tasks.map((t) => t.id).join()}`)
          }
          onTidyUp={() => setLast("tidy up")}
          onOpenEpics={() => setLast("epics")}
          onOpenSettings={hasSettings ? () => setLast("settings") : undefined}
          visibleStatus={visibleStatus}
        />
      </VStack>
      <Text type="supporting">Last: {last}</Text>
    </VStack>
  );
}

const meta = {
  title: "Board/BoardView",
  component: StoryBoard,
} satisfies Meta<typeof StoryBoard>;

export default meta;
type Story = StoryObj<typeof meta>;
type Play = NonNullable<Story["play"]>;
type Canvas = Parameters<Play>[0]["canvas"];
type User = Parameters<Play>[0]["userEvent"];

const card = (canvas: Canvas, number: number) =>
  canvas.getByRole("option", {
    name: new RegExp(number === 6 ? "^ENG-482:" : `^Task ${number}:`),
  });

// Tab until a card has focus: the board's one stop.
async function tabToCards(userEvent: User) {
  for (let i = 0; i < 20; i++) {
    await userEvent.tab();
    if (document.activeElement?.getAttribute("role") === "option") return;
  }
  throw new Error("Tab never reached a card");
}

// The menu that has focus (closed ones may stay in the DOM).
const focusedMenu = () =>
  waitFor(() => {
    const menu = document.activeElement?.closest<HTMLElement>('[role="menu"]');
    if (!menu) throw new Error("no menu has focus");
    return menu;
  });

// The cards are one tab stop and their buttons none. ↑↓ stay in a column, ←→
// go to the next one with cards ("Review" is empty). Enter opens the card.
export const Columns: Story = {
  play: async ({ canvas, userEvent }) => {
    const board = canvas.getByRole("group", { name: "Tasks" });
    const cards = within(board).getAllByRole("option");
    await expect(
      cards.filter((c) => c.getAttribute("tabindex") === "0"),
    ).toHaveLength(1);
    for (const c of cards) {
      for (const button of c.querySelectorAll("button")) {
        await expect(button).toHaveAttribute("tabindex", "-1");
      }
    }
    await tabToCards(userEvent);
    await expect(card(canvas, 1)).toHaveFocus();
    await userEvent.keyboard("{ArrowDown}{ArrowDown}");
    await expect(card(canvas, 3)).toHaveFocus();
    await userEvent.keyboard("{ArrowRight}");
    await expect(card(canvas, 4)).toHaveFocus();
    await userEvent.keyboard("{ArrowRight}{ArrowDown}");
    await expect(card(canvas, 6)).toHaveFocus();
    await userEvent.keyboard("{ArrowRight}");
    await expect(card(canvas, 6)).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    await expect(canvas.getByText("Last: open t6")).toBeInTheDocument();
    // The next Tab leaves the cards.
    await userEvent.tab();
    await expect(
      document.activeElement?.closest('[role="option"]') ?? null,
    ).toBeNull();
  },
};

// Shift+F10 opens the card's menu, which has its buttons' actions too, and
// Esc comes back to the card. Any card's task can be mentioned, and one with a
// thread opens it.
export const CardMenu: Story = {
  play: async ({ canvas, userEvent }) => {
    await tabToCards(userEvent);
    await userEvent.keyboard("{Shift>}{F10}{/Shift}");
    let menu = await focusedMenu();
    for (const label of ["Open", "Start", "Mention in thread", "Move to"]) {
      await expect(within(menu).getByText(label)).toBeInTheDocument();
    }
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(card(canvas, 1)).toHaveFocus());

    await userEvent.keyboard("{ArrowRight}{ArrowRight}");
    await expect(card(canvas, 5)).toHaveFocus();
    await userEvent.keyboard("{Shift>}{F10}{/Shift}");
    menu = await focusedMenu();
    await expect(within(menu).queryByText("Start")).toBeNull();
    await expect(within(menu).getByText("Open thread")).toBeInTheDocument();
    await userEvent.keyboard("{ArrowDown}{ArrowDown}{Enter}");
    await expect(canvas.getByText("Last: mention t5")).toBeInTheDocument();
  },
};

const openExternal = fn();
const HOST = createStaticUiHost({ openExternal });

// A task's ID is a link to its issue, and its pull request has a button beside
// its thread's; the menu has both. A click on one doesn't open the card.
export const TaskLinks: Story = {
  decorators: [
    (Story) => (
      <UiHostProvider host={HOST}>
        <Story />
      </UiHostProvider>
    ),
  ],
  play: async ({ canvas, userEvent }) => {
    openExternal.mockClear();
    const { issueUrl, pullRequestUrl } = BOARD.tasks[5];
    await userEvent.click(within(card(canvas, 6)).getByText("ENG-482"));
    await expect(openExternal).toHaveBeenLastCalledWith(issueUrl);
    await userEvent.click(within(card(canvas, 6)).getByLabelText("Open PR #7"));
    await expect(openExternal).toHaveBeenLastCalledWith(pullRequestUrl);
    // With no issue its ID is no link.
    await expect(
      within(card(canvas, 4)).queryByRole("link", { hidden: true }),
    ).toBeNull();
    openExternal.mockClear();
    await expect(canvas.getByText("Last: nothing yet")).toBeInTheDocument();
    card(canvas, 6).focus();
    await userEvent.keyboard("{Shift>}{F10}{/Shift}");
    const menu = await focusedMenu();
    await expect(within(menu).getByText("Open issue")).toBeInTheDocument();
    await expect(
      within(menu).getByText("Open pull request"),
    ).toBeInTheDocument();
    await userEvent.keyboard("{ArrowDown>4}{Enter}");
    await expect(openExternal).toHaveBeenLastCalledWith(pullRequestUrl);
  },
};

// "Move to ▸" lists every other column; the card keeps focus where it lands.
export const MoveFromMenu: Story = {
  play: async ({ canvas, userEvent }) => {
    await tabToCards(userEvent);
    await userEvent.keyboard("{Shift>}{F10}{/Shift}");
    await focusedMenu();
    // The one before last, then into its submenu: Todo, In progress, Review, Done.
    await userEvent.keyboard("{End}{ArrowUp}{ArrowRight}");
    await waitFor(() =>
      expect(document.activeElement?.textContent).toContain("Todo"),
    );
    await userEvent.keyboard("{ArrowDown}{ArrowDown}{Enter}");
    await expect(
      canvas.getByText("Last: move t1 to review before the end"),
    ).toBeInTheDocument();
    await expect(
      within(canvas.getByRole("listbox", { name: "Review" })).getAllByRole(
        "option",
      ),
    ).toHaveLength(1);
    await waitFor(() => expect(card(canvas, 1)).toHaveFocus());
  },
};

// The menu's last item drops a task: it's in Done, and says so.
export const Drop: Story = {
  args: { prefs: { showDone: true } },
  play: async ({ canvas, userEvent }) => {
    await tabToCards(userEvent);
    await userEvent.keyboard("{Shift>}{F10}{/Shift}");
    await focusedMenu();
    await userEvent.keyboard("{End}{Enter}");
    await expect(
      canvas.getByText("Last: drop t1 to done before the end"),
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(within(card(canvas, 1)).getByText("Dropped")).toBeInTheDocument(),
    );
  },
};

// A narrow board scrolls to the column it's told to show, here an empty one
// (seen in Storybook: the tests' DOM lays nothing out, so nothing scrolls).
export const VisibleStatus: Story = {
  args: { isNarrow: true, visibleStatus: "review" },
  play: async ({ canvas }) => {
    await expect(
      canvas.getByRole("heading", { name: "Review" }),
    ).toBeInTheDocument();
  },
};

// Space lifts a card, the arrows move it (not focus), Space drops it, and it
// keeps focus in its new column. Esc puts it back.
export const KeyboardDrag: Story = {
  play: async ({ canvas, userEvent }) => {
    const { lift, move } = keyboardDrag(userEvent);
    await tabToCards(userEvent);
    await lift(/^Backlog, at Task 1:/);
    await move("ArrowRight", /^Todo, at /);
    await move("ArrowRight", /^In progress, at /);
    await expect(card(canvas, 1)).toHaveFocus();
    await userEvent.keyboard("{Escape}");
    await expect(canvas.getByText("Last: nothing yet")).toBeInTheDocument();

    await lift(/^Backlog, at Task 1:/);
    await move("ArrowRight", /^Todo, at /);
    await move("ArrowRight", /^In progress, at Task 5:/);
    await move("ArrowDown", /^In progress, at ENG-482:/);
    await userEvent.keyboard(" ");
    await waitFor(() =>
      expect(
        canvas.getByText("Last: move t1 to in_progress before t6"),
      ).toBeInTheDocument(),
    );
    await waitFor(() => expect(card(canvas, 1)).toHaveFocus());
    // The arrows move focus again.
    await waitFor(async () => {
      await userEvent.keyboard("{ArrowDown}");
      await expect(card(canvas, 6)).toHaveFocus();
    });
  },
};

const order = (canvas: Canvas, column: string) =>
  within(canvas.getByRole("listbox", { name: column }))
    .getAllByRole("option")
    .map((c) => c.dataset.rowId);

// Sorted, a lifted card goes to other columns only: up and down do nothing,
// and there's no place in between to drop it at.
export const Sorted: Story = {
  play: async ({ canvas, userEvent }) => {
    await expect(order(canvas, "Backlog")).toEqual(["t1", "t2", "t3"]);
    canvas.getByRole("button", { name: "Sort: Manual order" }).focus();
    await userEvent.keyboard("{Enter}");
    await focusedMenu();
    await userEvent.keyboard("{ArrowDown}{Enter}");
    await waitFor(() =>
      expect(order(canvas, "Backlog")).toEqual(["t3", "t2", "t1"]),
    );
    await expect(
      canvas.getByRole("button", { name: "Sort: Newest first" }),
    ).toBeInTheDocument();
    const { lift, move } = keyboardDrag(userEvent);
    card(canvas, 3).focus();
    await lift(/^Backlog$/);
    await userEvent.keyboard("{ArrowDown}");
    await userEvent.keyboard(" ");
    await expect(canvas.getByText("Last: nothing yet")).toBeInTheDocument();
    await waitFor(() => expect(card(canvas, 3)).toHaveFocus());
    await lift(/^Backlog$/);
    await move("ArrowRight", /^Todo$/);
    await userEvent.keyboard(" ");
    await waitFor(() =>
      expect(
        canvas.getByText("Last: move t3 to todo before the end"),
      ).toBeInTheDocument(),
    );
    await expect(order(canvas, "Todo")).toEqual(["t4", "t3"]);
  },
};

// The mouse: a click opens a card, its Start button only starts it, its ⋯
// opens the menu (and closing that leaves focus on the card), and a column's
// + adds a task there.
export const Mouse: Story = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByText("Extract the composer"));
    await expect(canvas.getByText("Last: open t4")).toBeInTheDocument();
    await userEvent.click(
      within(card(canvas, 4)).getByText("Start", { selector: "button *" }),
    );
    await expect(canvas.getByText("Last: start t4")).toBeInTheDocument();
    const more = card(canvas, 4).querySelector(
      'button[aria-label="Task actions"]',
    );
    if (!more) throw new Error("no ⋯ on the card");
    await userEvent.click(more);
    await focusedMenu();
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(card(canvas, 4)).toHaveFocus());
    await userEvent.click(
      canvas.getByRole("button", { name: "Add a task to In progress" }),
    );
    await expect(canvas.getByText("Last: new in_progress")).toBeInTheDocument();
  },
};

// Grouped by epic: ↓ at the bottom of a lane's column goes on into the next
// lane's, and a folded lane's cards are out of the way.
export const Swimlanes: Story = {
  args: { prefs: { groupByEpic: true, showDone: true } },
  play: async ({ canvas, userEvent }) => {
    await tabToCards(userEvent);
    await expect(card(canvas, 2)).toHaveFocus();
    await userEvent.keyboard("{ArrowDown}");
    await expect(card(canvas, 3)).toHaveFocus();
    await userEvent.keyboard("{ArrowDown}");
    await expect(card(canvas, 1)).toHaveFocus();
    await expect(
      canvas.getByRole("listbox", { name: "Shared UI package, Done" }),
    ).toBeInTheDocument();
    await userEvent.click(
      canvas.getByRole("button", { name: "Collapse Keyboard everywhere" }),
    );
    await expect(canvas.queryByText("One tab stop per list")).toBeNull();
  },
};

const PARKED: Board = {
  ...BOARD,
  epics: BOARD.epics.map((e) =>
    e.id === "e1" ? { ...e, isArchived: true } : e,
  ),
};

// A parked epic takes its unfinished tasks off the board, and can't be the
// one that shows.
export const ParkedEpic: Story = {
  args: { initial: PARKED, prefs: { epicFilter: "e1", showDone: true } },
  play: async ({ canvas }) => {
    await expect(canvas.queryByText("Extract the composer")).toBeNull();
    await expect(canvas.getByText("One tab stop per list")).toBeInTheDocument();
    await expect(canvas.getByText("Scaffold the package")).toBeInTheDocument();
    await expect(
      canvas.getByRole("combobox", { name: /Filter by epic/ }),
    ).toHaveTextContent("All epics");
  },
};

// Done, opened from its strip, offers the older tasks at its end.
export const DoneExpanded: Story = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole("button", { name: "Show Done" }));
    await expect(canvas.getByText("Scaffold the package")).toBeInTheDocument();
    await userEvent.click(
      canvas.getByRole("button", { name: "Load 13 older" }),
    );
    await expect(canvas.queryByRole("button", { name: /^Load/ })).toBeNull();
    await userEvent.click(
      canvas.getByRole("button", { name: "Collapse Done column" }),
    );
    await expect(canvas.queryByText("Scaffold the package")).toBeNull();
  },
};

// Backlog folds to a strip as well, which cards can be dropped on. A card that
// waits says for how many days nobody touched it.
export const BacklogFolded: Story = {
  args: { prefs: { showBacklog: false } },
  play: async ({ canvas, userEvent }) => {
    await expect(canvas.queryByText("Write the release notes")).toBeNull();
    card(canvas, 4).focus();
    const { lift, move } = keyboardDrag(userEvent);
    await lift(/^Todo, at Task 4:/);
    await move("ArrowLeft", /^Backlog$/);
    await userEvent.keyboard(" ");
    await waitFor(() =>
      expect(
        canvas.getByText("Last: move t4 to backlog before the end"),
      ).toBeInTheDocument(),
    );
    const strip = canvas.getByRole("button", { name: "Show Backlog" });
    await expect(strip).toHaveTextContent("4");
    await userEvent.click(strip);
    await expect(within(card(canvas, 1)).getByText("30d")).toBeInTheDocument();
    await expect(card(canvas, 1)).toHaveAccessibleName(
      "Task 1: Write the release notes, untouched for 30 days",
    );
    await userEvent.click(
      canvas.getByRole("button", { name: "Collapse Backlog column" }),
    );
    await expect(canvas.queryByText("Write the release notes")).toBeNull();
  },
};

const REVIEWED: Board = {
  ...BOARD,
  tasks: BOARD.tasks.map((t) =>
    t.id === "t2" || t.id === "t6" ? { ...t, status: "review" } : t,
  ),
};

// Review finishes several at once, those of the epic that shows.
export const FinishReviewed: Story = {
  args: { initial: REVIEWED, prefs: { epicFilter: "e2" } },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole("button", { name: "Finish…" }));
    await expect(
      await canvas.findByText("Last: finish t6"),
    ).toBeInTheDocument();
  },
};

export const Empty: Story = {
  args: { initial: { ...BOARD, tasks: [], epics: [], doneCount: 0 } },
  play: async ({ canvas, userEvent }) => {
    await expect(canvas.getByText("Nothing in progress")).toBeInTheDocument();
    await userEvent.click(canvas.getByRole("button", { name: "New task" }));
    await expect(canvas.getByText("Last: new todo")).toBeInTheDocument();
  },
};

// In a narrow side panel the tools fold into one ⋯ and New task is a +.
export const Narrow: Story = { args: { isNarrow: true } };

const toolbar = (canvas: Canvas) =>
  canvas.getByRole("toolbar", { name: "Board actions" });

// The least room the tools' names are shown in, with the longest of the orders.
export const NamesJustFit: Story = {
  args: { width: 900, hasSettings: false, prefs: { sort: "updated-asc" } },
  play: async ({ canvas }) => {
    for (const name of ["Group by epic", "Tidy up", "Epics"]) {
      await expect(
        within(toolbar(canvas)).getByRole("button", { name }),
      ).toHaveTextContent(name);
    }
    await expect(
      within(toolbar(canvas)).getByRole("button", {
        name: "Sort: Longest untouched",
      }),
    ).toHaveTextContent("Longest untouched");
  },
};

// The same for a project without git, which has settings of its own.
export const NamesJustFitWithSettings: Story = {
  args: { width: 1040, prefs: { sort: "updated-asc" } },
  play: async ({ canvas }) => {
    await expect(
      within(toolbar(canvas)).getByRole("button", { name: "Board settings" }),
    ).toHaveTextContent("Board settings");
  },
};

// Icons alone need less room, and keep their names for a screen reader.
export const IconsOnly: Story = {
  args: { width: 700, hasToolNames: false },
  play: async ({ canvas }) => {
    await expect(canvas.queryByText("Tidy up")).toBeNull();
    await expect(canvas.getByRole("button", { name: "Tidy up" })).toBeVisible();
    await expect(
      canvas.getByRole("button", { name: "Sort: Manual order" }),
    ).toBeVisible();
  },
};
