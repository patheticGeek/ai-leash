import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, screen } from "storybook/test";
import CleanupDialog from "./CleanupDialog";

const meta = {
  title: "Board/CleanupDialog",
  component: CleanupDialog,
  args: {
    isOpen: true,
    isWorking: false,
    error: null,
    onCleanUp: fn(),
    onClose: fn(),
  },
} satisfies Meta<typeof CleanupDialog>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Asks: Story = {
  play: async ({ args, userEvent }) => {
    await expect(
      await screen.findByText(/This thread left something to clean up/),
    ).toBeInTheDocument();
    await userEvent.click(
      screen.getByRole("button", { name: "Have the agent clean up" }),
    );
    await expect(args.onCleanUp).toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await expect(args.onClose).toHaveBeenCalled();
  },
};

export const Failed: Story = {
  args: { error: "the thread is gone" },
  play: async () => {
    await expect(
      await screen.findByText(/the thread is gone/),
    ).toBeInTheDocument();
  },
};
