import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, screen } from "storybook/test";
import { WelcomeDialog } from "./WelcomeDialog";

const meta = {
  title: "Settings/WelcomeDialog",
  component: WelcomeDialog,
  args: { isOpen: true, onClose: fn() },
} satisfies Meta<typeof WelcomeDialog>;

export default meta;
type Story = StoryObj<typeof meta>;

// Only the features: no setup steps, and the button closes it.
export const Features: Story = {
  play: async ({ userEvent, args }) => {
    const done = await screen.findByRole("button", { name: "Got it" });
    await expect(
      screen.getByText("Mix agents on one project"),
    ).toBeInTheDocument();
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
