import { Button } from "@astryxdesign/core/Button";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, screen } from "storybook/test";
import { phone } from "./storyFixtures";
import { useThreadDoneToast } from "./useThreadDoneToast";

function Demo({ onUndo }: { onUndo?: () => void }) {
  const showDone = useThreadDoneToast();
  return (
    <Button
      label="Mark as done"
      onClick={() => showDone("Fix the flaky upload test", onUndo)}
    />
  );
}

const meta = {
  title: "Mobile/useThreadDoneToast",
  component: Demo,
  args: { onUndo: fn() },
  decorators: [phone],
} satisfies Meta<typeof Demo>;

export default meta;
type Story = StoryObj<typeof meta>;

export const WithUndo: Story = {
  play: async ({ args, canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole("button"));
    const undo = await screen.findByRole("button", { name: "Undo" });
    // It's read out, too.
    const said = screen.getAllByText("“Fix the flaky upload test” is done.");
    await expect(said[0]).toBeVisible();
    await userEvent.click(undo);
    await expect(args.onUndo).toHaveBeenCalled();
  },
};

// A task's worktree doesn't come back.
export const WithoutUndo: Story = {
  args: { onUndo: undefined },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole("button"));
    await expect((await screen.findAllByText(/is done/))[0]).toBeVisible();
    await screen.findByRole("button", { name: "Dismiss notification" });
    await expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
  },
};
