import type { BoardEpic } from "@ai-leash/core/types";
import { Button } from "@astryxdesign/core/Button";
import { VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { expect, screen, waitFor, within } from "storybook/test";
import { EPICS } from "./boardFixture";
import EpicsDialog from "./EpicsDialog";

// The dialog over a list it keeps itself, as an app without a backend would.
function Demo({ initial = EPICS }: { initial?: BoardEpic[] }) {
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

const row = (name: string) => {
  const found = screen
    .getAllByRole("option")
    .find((el) => el.dataset.rowLabel === name);
  if (!found) throw new Error(`no epic ${name}`);
  return found;
};

async function open(userEvent: User) {
  await userEvent.tab();
  await userEvent.keyboard("{Enter}");
  await screen.findByRole("listbox", { name: "Epics" });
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

// Enter on a row edits its title: Enter saves, Esc puts it back, and both go
// back to the row without closing the dialog.
export const Rename: Story = {
  play: async ({ canvas, userEvent }) => {
    await open(userEvent);
    await userEvent.keyboard("{Enter}");
    const field = () =>
      within(row("Shared UI package")).getByLabelText("Epic title");
    await expect(field()).toHaveFocus();
    await userEvent.keyboard("Nope{Escape}");
    await waitFor(() => expect(row("Shared UI package")).toHaveFocus());
    await expect(field()).toHaveValue("Shared UI package");
    await expect(canvas.getByText("Last: none")).toBeInTheDocument();
    await userEvent.keyboard("{Enter}");
    await userEvent.keyboard("One UI{Enter}");
    await expect(
      canvas.getByText('Last: update e1 {"title":"One UI"}'),
    ).toBeInTheDocument();
    await waitFor(() => expect(row("One UI")).toHaveFocus());
  },
};

async function pick(userEvent: User, name: string) {
  await userEvent.keyboard("{Shift>}{F10}{/Shift}");
  const item = await screen.findByRole("menuitem", { name });
  item.focus();
  await userEvent.keyboard("{Enter}");
}

// Everything a row's buttons do is in its menu, and deleting keeps focus:
// on the next row, then in the field once there's none.
export const Menu: Story = {
  play: async ({ canvas, userEvent }) => {
    await open(userEvent);
    await pick(userEvent, "Archive");
    await expect(
      canvas.getByText('Last: update e1 {"isArchived":true}'),
    ).toBeInTheDocument();
    await waitFor(() => expect(row("Shared UI package")).toHaveFocus());
    await expect(screen.getByText("Archived")).toBeInTheDocument();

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
    await pick(userEvent, "Delete epic");
    await expect(await screen.findByText("No epics yet")).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByPlaceholderText("New epic")).toHaveFocus(),
    );
  },
};

// The colour's picker and the buttons work by mouse, and none is a tab stop.
export const Mouse: Story = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole("button", { name: "Epics" }));
    await screen.findByRole("listbox", { name: "Epics" });
    const epic = row("Keyboard everywhere");
    const controls = epic.querySelectorAll("input, button, [role=combobox]");
    await expect(controls.length).toBeGreaterThan(3);
    for (const control of controls) {
      await expect(control).toHaveAttribute("tabindex", "-1");
    }
    await userEvent.click(
      within(epic).getByRole("button", { name: "Archive", hidden: true }),
    );
    await expect(
      canvas.getByText('Last: update e2 {"isArchived":true}'),
    ).toBeInTheDocument();
    await userEvent.click(
      within(epic).getByRole("button", { name: "Delete epic", hidden: true }),
    );
    await expect(canvas.getByText("Last: delete e2")).toBeInTheDocument();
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
