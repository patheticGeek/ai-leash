import type { LinkedTask } from "@ai-leash/core/types";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { expect, fn, screen, waitFor } from "storybook/test";
import { BOARD } from "./boardFixture";
import LinkedTasksDialog from "./LinkedTasksDialog";

const onLink = fn();

function Demo({ isRefused = false }: { isRefused?: boolean }) {
  const [linked, setLinked] = useState<LinkedTask[]>([BOARD.tasks[4]]);
  return (
    <LinkedTasksDialog
      threadTitle="Move the board views"
      linked={linked}
      tasks={BOARD.tasks}
      onLink={async (id, isLinked) => {
        onLink(id, isLinked);
        if (isRefused) throw new Error("the disk is full");
        const task = BOARD.tasks.find((t) => t.id === id);
        setLinked((all) =>
          isLinked && task ? [...all, task] : all.filter((t) => t.id !== id),
        );
      }}
      onClose={() => {}}
    />
  );
}

const meta = {
  title: "Board/LinkedTasksDialog",
  component: Demo,
  beforeEach: () => {
    onLink.mockClear();
  },
} satisfies Meta<typeof Demo>;

export default meta;
type Story = StoryObj<typeof meta>;

const rows = () =>
  screen.getAllByRole("option").map((row) => row.dataset.rowLabel);
const row = (name: RegExp) => screen.getByRole("option", { name });

// The thread's own are first, also once they're unticked; a search finds a task by
// its ID as well, and Done isn't offered.
export const Search: Story = {
  play: async ({ userEvent }) => {
    const field = await screen.findByLabelText("Find a task");
    await waitFor(() => expect(field).toHaveFocus());
    await expect(rows()).toEqual([
      "Move the board views",
      "One tab stop per list",
      "Extract the composer",
      "Write the release notes",
      "Add a dark app icon",
      "Profile the transcript while a long reply streams in",
    ]);
    await userEvent.click(row(/Move the board views/));
    await expect(onLink).toHaveBeenLastCalledWith("t5", false);
    await userEvent.type(field, "eng-482");
    await expect(rows()).toEqual(["One tab stop per list"]);
    row(/One tab stop/).focus();
    await userEvent.keyboard("{Enter}");
    await expect(onLink).toHaveBeenLastCalledWith("t6", true);
    await waitFor(() =>
      expect(row(/One tab stop/)).toHaveAttribute("aria-checked", "true"),
    );
    await userEvent.keyboard(" ");
    await expect(onLink).toHaveBeenLastCalledWith("t6", false);
  },
};

export const Refused: Story = {
  args: { isRefused: true },
  play: async ({ userEvent }) => {
    await screen.findByLabelText("Find a task");
    await userEvent.click(row(/One tab stop/));
    await expect(
      await screen.findByText(/the disk is full/),
    ).toBeInTheDocument();
    await expect(row(/One tab stop/)).toHaveAttribute("aria-checked", "false");
  },
};
