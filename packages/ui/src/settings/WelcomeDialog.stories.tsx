import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, screen } from "storybook/test";
import { WelcomeDialog } from "./WelcomeDialog";

const meta = {
  title: "Settings/WelcomeDialog",
  component: WelcomeDialog,
  args: { isOpen: true, onTry: fn(), onClose: fn() },
} satisfies Meta<typeof WelcomeDialog>;

export default meta;
type Story = StoryObj<typeof meta>;

// Things to try, with no setup steps: a card's button asks for it, and Skip
// closes the dialog.
export const Features: Story = {
  play: async ({ userEvent, args }) => {
    const done = await screen.findByRole("button", { name: "Skip for now" });
    screen.getByRole("button", { name: "Plan a feature" }).focus();
    await userEvent.keyboard("{Enter}");
    await expect(args.onTry).toHaveBeenCalledWith("plan");
    await expect(args.onClose).not.toHaveBeenCalled();
    await expect(screen.queryByText("Agents")).toBeNull();
    await expect(screen.queryByRole("button", { name: "Next" })).toBeNull();
    done.focus();
    await userEvent.keyboard("{Enter}");
    await expect(args.onClose).toHaveBeenCalledTimes(1);
  },
};

export const CloseButton: Story = {
  play: async ({ userEvent, args }) => {
    const close = await screen.findByRole("button", { name: /close/i });
    close.focus();
    await userEvent.keyboard("{Enter}");
    await expect(args.onClose).toHaveBeenCalledTimes(1);
  },
};
