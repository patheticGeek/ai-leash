import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, screen } from "storybook/test";
import { MobileSettingsScreen } from "./MobileSettingsScreen";
import { attic, laptop, phone } from "./storyFixtures";

const meta = {
  title: "Mobile/MobileSettingsScreen",
  component: MobileSettingsScreen,
  args: {
    computers: [laptop, attic],
    currentId: laptop.id,
    isTakeoverPaused: false,
    onTakeoverPausedChange: fn(),
    onTakeoverChange: fn(),
    onRemove: fn(),
    access: {
      notifications: true,
      localNetwork: true,
      lockScreen: true,
      overOtherApps: false,
      background: false,
    },
    onAllow: fn(),
    onBack: fn(),
  },
  decorators: [phone],
} satisfies Meta<typeof MobileSettingsScreen>;

export default meta;
type Story = StoryObj<typeof meta>;

// Each computer has its own say in the distraction killer, and is asked about
// before it's removed.
export const Computers: Story = {
  play: async ({ args, canvas, userEvent }) => {
    await expect(
      canvas.getByText("Connected · Showing its threads"),
    ).toBeVisible();
    await userEvent.tab();
    await userEvent.keyboard("{Enter}");
    await expect(args.onBack).toHaveBeenCalled();
    await userEvent.tab();
    await userEvent.keyboard(" ");
    await expect(args.onTakeoverPausedChange).toHaveBeenCalledWith(true);
    await userEvent.tab();
    await userEvent.tab();
    const [first, second] = canvas.getAllByRole("switch", {
      name: /^May take over the screen/,
    });
    await expect(first).toHaveFocus();
    await expect(first).toBeChecked();
    await expect(second).not.toBeChecked();
    await userEvent.keyboard(" ");
    await expect(args.onTakeoverChange).toHaveBeenCalledWith("laptop", false);
    await userEvent.tab();
    await userEvent.keyboard("{Enter}");
    await expect(args.onRemove).not.toHaveBeenCalled();
    const confirm = await screen.findByRole("button", { name: "Remove" });
    confirm.focus();
    await userEvent.keyboard("{Enter}");
    await expect(args.onRemove).toHaveBeenCalledWith("attic");
  },
};

// The computers keep what they were set to.
export const Paused: Story = {
  args: { isTakeoverPaused: true },
  play: async ({ args, canvas, userEvent }) => {
    const all = canvas.getByRole("switch", { name: "Distraction killer" });
    await expect(all).not.toBeChecked();
    const [first] = canvas.getAllByRole("switch", {
      name: /^May take over the screen/,
    });
    await expect(first).toBeChecked();
    await expect(
      canvas.getAllByText("Once the distraction killer is on again.")[0],
    ).toBeVisible();
    all.focus();
    await userEvent.keyboard(" ");
    await expect(args.onTakeoverPausedChange).toHaveBeenCalledWith(false);
  },
};

export const Access: Story = {
  play: async ({ args, canvas, userEvent }) => {
    await userEvent.click(
      canvas.getByRole("button", { name: "Allow over other apps" }),
    );
    await expect(args.onAllow).toHaveBeenCalledWith("overOtherApps");
  },
};

// What only the takeover needs isn't asked for while it's off everywhere.
export const InTheDemo: Story = {
  args: {
    computers: [attic],
    currentId: attic.id,
    onDemoEvent: fn(),
    demoDelaySeconds: 8,
  },
  play: async ({ args, canvas, userEvent }) => {
    await expect(canvas.queryByText("Over other apps")).toBeNull();
    await userEvent.click(
      canvas.getByRole("button", { name: "Play: Ask for permission" }),
    );
    await expect(args.onDemoEvent).toHaveBeenCalledWith("permission");
  },
};
