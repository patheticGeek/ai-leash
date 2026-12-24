import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn } from "storybook/test";
import { MobileSettingsScreen } from "./MobileSettingsScreen";
import { connection, phone } from "./storyFixtures";

const meta = {
  title: "Mobile/MobileSettingsScreen",
  component: MobileSettingsScreen,
  args: {
    connection,
    isTakeoverOn: true,
    onTakeoverChange: fn(),
    access: {
      notifications: true,
      localNetwork: true,
      lockScreen: true,
      overOtherApps: false,
      background: false,
    },
    onAllow: fn(),
    onDisconnect: fn(),
    onBack: fn(),
  },
  decorators: [phone],
} satisfies Meta<typeof MobileSettingsScreen>;

export default meta;
type Story = StoryObj<typeof meta>;

export const TakeoverOn: Story = {
  play: async ({ args, canvas, userEvent }) => {
    await userEvent.click(
      canvas.getByRole("button", { name: "Allow over other apps" }),
    );
    await expect(args.onAllow).toHaveBeenCalledWith("overOtherApps");
    await userEvent.click(canvas.getByRole("switch"));
    await expect(args.onTakeoverChange).toHaveBeenCalledWith(false);
    await userEvent.click(canvas.getByRole("button", { name: "Back" }));
    await expect(args.onBack).toHaveBeenCalled();
  },
};

// What only the takeover needs isn't asked for while it's off.
export const InTheDemo: Story = {
  args: { isTakeoverOn: false, onDemoEvent: fn(), demoDelaySeconds: 8 },
  play: async ({ args, canvas, userEvent }) => {
    await expect(canvas.queryByText("Over other apps")).toBeNull();
    await userEvent.click(
      canvas.getByRole("button", { name: "Play: Ask for permission" }),
    );
    await expect(args.onDemoEvent).toHaveBeenCalledWith("permission");
  },
};
