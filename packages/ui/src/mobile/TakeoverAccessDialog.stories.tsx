import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { expect, fn, screen, waitFor } from "storybook/test";
import type { MobileAccess } from "./MobileSettingsScreen";
import { phone } from "./storyFixtures";
import {
  TakeoverAccessDialog,
  type TakeoverAccessDialogProps,
} from "./TakeoverAccessDialog";

const access: MobileAccess = {
  notifications: true,
  localNetwork: true,
  lockScreen: false,
  overOtherApps: false,
  background: true,
};

const meta = {
  title: "Mobile/TakeoverAccessDialog",
  component: TakeoverAccessDialog,
  args: { isOpen: true, access, onAllow: fn(), onCancel: fn() },
  decorators: [phone],
} satisfies Meta<typeof TakeoverAccessDialog>;

export default meta;
type Story = StoryObj<typeof meta>;

// The user allows each on Android's page and comes back.
function Granting(props: TakeoverAccessDialogProps) {
  const [allowed, setAllowed] = useState(props.access);
  return (
    <TakeoverAccessDialog
      {...props}
      access={allowed}
      onAllow={(key) => {
        props.onAllow(key);
        setAllowed((a) => ({ ...a, [key]: true }));
      }}
    />
  );
}

// One page after the other, then it's gone by itself.
export const BothMissing: Story = {
  render: (args) => <Granting {...args} />,
  play: async ({ args, userEvent }) => {
    await expect(
      await screen.findByText("Full-screen permission needed"),
    ).toBeVisible();
    await expect(
      screen.getByText(/one more: display over other apps/),
    ).toBeVisible();
    screen.getByRole("button", { name: "Allow" }).focus();
    await userEvent.keyboard("{Enter}");
    await expect(args.onAllow).toHaveBeenLastCalledWith("lockScreen");
    await expect(screen.queryByText(/one more/)).toBeNull();
    screen.getByRole("button", { name: "Allow" }).focus();
    await userEvent.keyboard("{Enter}");
    await expect(args.onAllow).toHaveBeenLastCalledWith("overOtherApps");
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Allow" })).toBeNull(),
    );
    await expect(args.onCancel).not.toHaveBeenCalled();
  },
};

export const OneMissing: Story = {
  args: { access: { ...access, lockScreen: true } },
  play: async ({ args, userEvent }) => {
    await expect(
      await screen.findByText(/allow AI Leash: display over other apps\.$/),
    ).toBeVisible();
    screen.getByRole("button", { name: "Cancel" }).focus();
    await userEvent.keyboard("{Enter}");
    await expect(args.onCancel).toHaveBeenCalled();
    await expect(args.onAllow).not.toHaveBeenCalled();
  },
};
