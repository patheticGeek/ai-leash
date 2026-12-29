import type { Board, BoardTask } from "@ai-leash/core/types";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { expect, fn, screen, waitFor, within } from "storybook/test";
import { BOARD } from "./boardFixture";
import TidyUpDialog from "./TidyUpDialog";

const DAY = 86_400;
const now = () => Math.floor(Date.now() / 1000);
const WAITED: Record<string, number> = { t1: 30, t2: 12, t3: 45, t4: 1 };
const WAITING: Board = {
  ...BOARD,
  tasks: BOARD.tasks.map((t) =>
    t.id in WAITED ? { ...t, updatedAt: now() - WAITED[t.id] * DAY } : t,
  ),
};

const act = fn();

function Demo({ initial = WAITING }: { initial?: Board }) {
  const [board, setBoard] = useState(initial);
  const change = (id: string, patch: Partial<BoardTask>) =>
    setBoard((b) => ({
      ...b,
      tasks: b.tasks.map((t) =>
        t.id === id ? { ...t, ...patch, updatedAt: now() } : t,
      ),
    }));
  return (
    <TidyUpDialog
      board={board}
      onClose={() => act("close")}
      onKeep={async ({ id }) => {
        act("keep", id);
        change(id, {});
      }}
      onMove={async ({ id }, status) => {
        act("move", id, status);
        change(id, { status });
      }}
      onDrop={async ({ id }) => {
        act("drop", id);
        throw new Error("the disk is full");
      }}
      onPark={async ({ id }) => {
        act("park", id);
        setBoard((b) => ({
          ...b,
          epics: b.epics.map((e) =>
            e.id === id ? { ...e, isArchived: true } : e,
          ),
        }));
      }}
      onOpenTask={({ id }) => act("open", id)}
    />
  );
}

const meta = {
  title: "Board/TidyUpDialog",
  component: Demo,
  beforeEach: () => {
    act.mockClear();
  },
} satisfies Meta<typeof Demo>;

export default meta;
type Story = StoryObj<typeof meta>;
type User = Parameters<NonNullable<Story["play"]>>[0]["userEvent"];

const names = () =>
  screen.queryAllByRole("treeitem").map((row) => row.dataset.rowLabel);
const row = (name: string) => {
  const found = screen
    .getAllByRole("treeitem")
    .find((el) => el.dataset.rowLabel === name);
  if (!found) throw new Error(`no row ${name}`);
  return found;
};

async function pick(userEvent: User, name: string) {
  await userEvent.keyboard("{Shift>}{F10}{/Shift}");
  const menu = await waitFor(() => {
    const open = document.activeElement?.closest<HTMLElement>('[role="menu"]');
    if (!open) throw new Error("no menu has focus");
    return open;
  });
  within(menu).getByRole("menuitem", { name }).focus();
  await userEvent.keyboard("{Enter}");
}

const PROFILE = "Profile the transcript while a long reply streams in";

// By epic, the one with the longest untouched task first. What's done to one
// takes it off the list, and focus goes on to the next, until none is left.
export const Keyboard: Story = {
  play: async ({ userEvent }) => {
    await expect(names()).toEqual([
      "Keyboard everywhere",
      PROFILE,
      "No epic",
      "Write the release notes",
      "Shared UI package",
      "Add a dark app icon",
      "Extract the composer",
    ]);
    await expect(
      within(row(PROFILE)).getByText(
        "Task 3 · Backlog · High · untouched for 45 days",
      ),
    ).toBeInTheDocument();
    row(PROFILE).focus();
    await userEvent.keyboard("{Enter}");
    await expect(act).toHaveBeenLastCalledWith("open", "t3");
    await pick(userEvent, "Keep");
    await expect(act).toHaveBeenLastCalledWith("keep", "t3");
    await waitFor(() => expect(row("No epic")).toHaveFocus());
    await userEvent.keyboard("{ArrowDown}");
    await pick(userEvent, "To Todo");
    await expect(act).toHaveBeenLastCalledWith("move", "t1", "todo");
    await waitFor(() => expect(row("Shared UI package")).toHaveFocus());
    await pick(userEvent, "Park epic");
    await expect(act).toHaveBeenLastCalledWith("park", "e1");
    await expect(await screen.findByText("All looked at")).toBeInTheDocument();
    await waitFor(() =>
      expect(document.activeElement).toHaveTextContent("Close"),
    );
  },
};

// The buttons are the mouse's. One that's refused says why, and stays.
export const Mouse: Story = {
  play: async ({ userEvent }) => {
    const button = (name: string) =>
      within(row(PROFILE)).getByRole("button", { name, hidden: true });
    await userEvent.click(button("Drop"));
    await expect(act).toHaveBeenLastCalledWith("drop", "t3");
    await expect(
      await screen.findByText(/the disk is full/),
    ).toBeInTheDocument();
    await expect(names()).toContain(PROFILE);
    await userEvent.click(button("Keep"));
    await waitFor(() => expect(names()).not.toContain(PROFILE));
    await expect(act).not.toHaveBeenCalledWith("open", "t3");
  },
};
