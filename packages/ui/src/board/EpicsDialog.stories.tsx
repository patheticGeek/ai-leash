import type { BoardEpic, BoardTask } from "@ai-leash/core/types";
import { Button } from "@astryxdesign/core/Button";
import { VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { expect, screen, waitFor, within } from "storybook/test";
import { BOARD, EPICS } from "./boardFixture";
import EpicsDialog from "./EpicsDialog";

// One in each state: a parked one keeps what's open in it.
const ALL_STATES: BoardEpic[] = [
  ...EPICS,
  {
    id: "e3",
    title: "Mission control",
    color: "#3b82f6",
    openCount: 1,
    isArchived: true,
  },
  { id: "e4", title: "First release", color: "#22c55e", doneCount: 9 },
];
const TASKS: BoardTask[] = BOARD.tasks.map((t) =>
  t.id === "t4" || t.id === "t5" ? { ...t, status: "review" } : t,
);

// The dialog over a list it keeps itself, as an app without a backend would.
function Demo({ initial = ALL_STATES }: { initial?: BoardEpic[] }) {
  const [isOpen, setIsOpen] = useState(false);
  const [epics, setEpics] = useState(initial);
  const [last, setLast] = useState("none");
  return (
    <VStack gap={2}>
      <Button label="Epics" onClick={() => setIsOpen(true)} />
      <Text type="supporting">Last: {last}</Text>
      <EpicsDialog
        open={isOpen}
        onOpenChange={setIsOpen}
        epics={epics}
        tasks={TASKS}
        onCreate={async (title) => {
          setLast(`add ${title}`);
          setEpics((all) => [
            ...all,
            { id: `new-${all.length}`, title, color: "#f97316" },
          ]);
        }}
        onUpdate={(id, patch) => {
          setLast(`update ${id} ${JSON.stringify(patch)}`);
          setEpics((all) =>
            all.map((e) => {
              if (e.id !== id) return e;
              const { description = e.description, ...rest } = patch;
              return { ...e, ...rest, description: description ?? undefined };
            }),
          );
        }}
        onDelete={(id) => {
          setLast(`delete ${id}`);
          setEpics((all) => all.filter((e) => e.id !== id));
        }}
        onFinishTasks={async (epic, tasks) =>
          setLast(`finish ${epic.id}: ${tasks.map((t) => t.id).join()}`)
        }
        onShowOnly={(id) => setLast(`only ${id}`)}
        onNewTask={(id) => setLast(`new in ${id}`)}
      />
    </VStack>
  );
}

const meta = {
  title: "Board/EpicsDialog",
  component: Demo,
} satisfies Meta<typeof Demo>;

export default meta;
type Story = StoryObj<typeof meta>;
type User = Parameters<NonNullable<Story["play"]>>[0]["userEvent"];

const rows = () => screen.getAllByRole("treeitem");
const names = () => rows().map((row) => row.dataset.rowLabel);
const row = (name: string) => {
  const found = rows().find((el) => el.dataset.rowLabel === name);
  if (!found) throw new Error(`no row ${name}`);
  return found;
};

async function open(userEvent: User) {
  await userEvent.tab();
  await userEvent.keyboard("{Enter}");
  await screen.findByRole("tree", { name: "Epics" });
  // Past the header's close button, into the list.
  for (let i = 0; i < 4; i++) {
    if (document.activeElement?.hasAttribute("data-row-id")) return;
    await userEvent.tab();
  }
}

// One tab stop for the whole list, then the field that adds one; Esc closes,
// and focus is back on what opened it.
export const Keyboard: Story = {
  play: async ({ canvas, userEvent }) => {
    await open(userEvent);
    await expect(row("Shared UI package")).toHaveFocus();
    await userEvent.keyboard("{ArrowDown}");
    await expect(row("Keyboard everywhere")).toHaveFocus();
    await userEvent.keyboard("s");
    await expect(row("Shared UI package")).toHaveFocus();
    await userEvent.tab();
    await expect(screen.getByPlaceholderText("New epic")).toHaveFocus();
    await userEvent.keyboard("Mobile app{Enter}");
    await expect(canvas.getByText("Last: add Mobile app")).toBeInTheDocument();
    await waitFor(() => expect(row("Mobile app")).toBeInTheDocument());
    await userEvent.keyboard("{Escape}");
    await waitFor(() =>
      expect(canvas.getByRole("button", { name: "Epics" })).toHaveFocus(),
    );
  },
};

// Those on the board first, then the parked ones, then the finished ones,
// folded; ← → fold and unfold them.
export const States: Story = {
  play: async ({ userEvent }) => {
    await open(userEvent);
    await expect(names()).toEqual([
      "Shared UI package",
      "Keyboard everywhere",
      "Parked",
      "Mission control",
      "Finished",
    ]);
    await expect(
      within(row("Shared UI package")).getByText(
        "2 in review · 1 to do · 6 done · changed just now",
      ),
    ).toBeInTheDocument();
    await expect(
      within(row("Keyboard everywhere")).getByText(
        "1 in progress · 1 to do · changed 3d ago",
      ),
    ).toBeInTheDocument();
    await userEvent.keyboard("{End}");
    await expect(row("Finished")).toHaveFocus();
    await userEvent.keyboard("{ArrowRight}");
    await waitFor(() => expect(names()).toContain("First release"));
    await userEvent.click(row("Parked"));
    await expect(names()).not.toContain("Mission control");
  },
};

// Enter on a row renames it: Enter saves, Esc puts it back, and both go back
// to the row without closing the dialog.
export const Rename: Story = {
  play: async ({ canvas, userEvent }) => {
    await open(userEvent);
    await userEvent.keyboard("{Enter}");
    const field = () =>
      within(row("Shared UI package")).getByLabelText("Epic title");
    await expect(field()).toHaveFocus();
    await userEvent.keyboard("Nope{Escape}");
    await waitFor(() => expect(row("Shared UI package")).toHaveFocus());
    await expect(canvas.getByText("Last: none")).toBeInTheDocument();
    await userEvent.keyboard("{Enter}");
    await expect(field()).toHaveValue("Shared UI package");
    await userEvent.keyboard("One UI{Enter}");
    await expect(
      canvas.getByText('Last: update e1 {"title":"One UI"}'),
    ).toBeInTheDocument();
    await waitFor(() => expect(row("One UI")).toHaveFocus());
  },
};

async function pick(userEvent: User, name: string) {
  await userEvent.keyboard("{Shift>}{F10}{/Shift}");
  // The menu that has focus: the ⋯ has its own, closed one.
  const menu = await waitFor(() => {
    const open = document.activeElement?.closest<HTMLElement>('[role="menu"]');
    if (!open) throw new Error("no menu has focus");
    return open;
  });
  within(menu).getByRole("menuitem", { name }).focus();
  await userEvent.keyboard("{Enter}");
}

// Everything a row's buttons do is in its menu. A parked epic keeps focus
// where it lands, and deleting moves it on: to the next row, then to the field
// once there's none.
export const Menu: Story = {
  play: async ({ canvas, userEvent }) => {
    await open(userEvent);
    await pick(userEvent, "Show only this epic");
    await expect(canvas.getByText("Last: only e1")).toBeInTheDocument();
    await pick(userEvent, "New task");
    await expect(canvas.getByText("Last: new in e1")).toBeInTheDocument();
    await pick(userEvent, "Finish 2 in review…");
    await expect(
      await canvas.findByText("Last: finish e1: t4,t5"),
    ).toBeInTheDocument();
    await pick(userEvent, "Park");
    await expect(
      canvas.getByText('Last: update e1 {"isArchived":true}'),
    ).toBeInTheDocument();
    await waitFor(() => expect(row("Shared UI package")).toHaveFocus());
    await expect(names().indexOf("Shared UI package")).toBeGreaterThan(
      names().indexOf("Parked"),
    );
    await pick(userEvent, "Resume");
    await expect(names()[0]).toBe("Shared UI package");

    await pick(userEvent, "Rename");
    await waitFor(() =>
      expect(
        within(row("Shared UI package")).getByLabelText("Epic title"),
      ).toHaveFocus(),
    );
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(row("Shared UI package")).toHaveFocus());

    await pick(userEvent, "Delete epic");
    await waitFor(() => expect(row("Keyboard everywhere")).toHaveFocus());
  },
};

export const DeleteTheLast: Story = {
  args: { initial: [EPICS[0]] },
  play: async ({ userEvent }) => {
    await open(userEvent);
    await pick(userEvent, "Delete epic");
    await expect(await screen.findByText("No epics yet")).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByPlaceholderText("New epic")).toHaveFocus(),
    );
  },
};

// The buttons work by mouse, and none is a tab stop.
export const Mouse: Story = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole("button", { name: "Epics" }));
    await screen.findByRole("tree", { name: "Epics" });
    const epic = row("Shared UI package");
    const buttons = epic.querySelectorAll("button");
    await expect(buttons.length).toBe(3);
    for (const button of buttons) {
      await expect(button).toHaveAttribute("tabindex", "-1");
    }
    await userEvent.click(
      within(epic).getByRole("button", {
        name: "Finish 2 in review…",
        hidden: true,
      }),
    );
    await expect(
      await canvas.findByText("Last: finish e1: t4,t5"),
    ).toBeInTheDocument();
    await userEvent.click(
      within(epic).getByRole("button", { name: "Park", hidden: true }),
    );
    await expect(
      canvas.getByText('Last: update e1 {"isArchived":true}'),
    ).toBeInTheDocument();
    await expect(screen.queryByLabelText("Epic title")).toBeNull();
  },
};

// A typed-but-not-added epic is asked about before Esc drops it.
export const UnsavedEpic: Story = {
  args: { initial: [] },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole("button", { name: "Epics" }));
    await userEvent.type(await screen.findByPlaceholderText("New epic"), "Mo");
    await userEvent.keyboard("{Escape}");
    await userEvent.click(
      await screen.findByRole("button", { name: "Discard" }),
    );
    await waitFor(() =>
      expect(canvas.getByRole("button", { name: "Epics" })).toHaveFocus(),
    );
  },
};
