import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn } from "storybook/test";
import { PairingScreen } from "./PairingScreen";
import { phone } from "./storyFixtures";

const meta = {
  title: "Mobile/PairingScreen",
  component: PairingScreen,
  args: { computer: "studio-laptop", isAsked: true, onCancel: fn() },
  decorators: [phone],
} satisfies Meta<typeof PairingScreen>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Waiting: Story = {
  play: async ({ args, canvas, userEvent }) => {
    await expect(
      canvas.getByText("Waiting for studio-laptop to accept…"),
    ).toBeVisible();
    await userEvent.tab();
    await expect(canvas.getByRole("button", { name: "Cancel" })).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    await expect(args.onCancel).toHaveBeenCalled();
  },
};

export const Connecting: Story = {
  args: { computer: "192.168.1.20:4000", isAsked: false },
  play: async ({ canvas }) => {
    await expect(
      canvas.getByText("Connecting to 192.168.1.20:4000…"),
    ).toBeVisible();
  },
};
