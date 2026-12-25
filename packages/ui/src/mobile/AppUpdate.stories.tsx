import type { UpdateNotice } from "@ai-leash/core/releases";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, screen } from "storybook/test";
import {
  ComputerUpdateScreen,
  DevBadge,
  UpdateBanner,
  UpdateReminderDialog,
  UpdateRequiredScreen,
} from "./AppUpdate";
import { phone } from "./storyFixtures";

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.parse("2026-12-24T12:00:00Z");

const notice = (
  level: UpdateNotice["level"],
  days: number,
  daysLeft: number | null = null,
): UpdateNotice => ({
  level,
  newest: { version: "0.2.7", publishedAt: null, assets: [] },
  behind: 3,
  outSince: NOW - days * DAY,
  daysLeft,
});

const meta = {
  title: "Mobile/AppUpdate",
  component: UpdateBanner,
  args: { notice: notice("banner", 8), onUpdate: fn() },
  decorators: [phone],
} satisfies Meta<typeof UpdateBanner>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Banner: Story = {
  play: async ({ args, canvas, userEvent }) => {
    await expect(canvas.getByText("0.2.7 is available")).toBeVisible();
    await userEvent.click(canvas.getByRole("button", { name: "Update" }));
    await expect(args.onUpdate).toHaveBeenCalled();
  },
};

export const Reminder: Story = {
  render: (args) => (
    <UpdateReminderDialog
      isOpen
      notice={notice("reminder", 16, 5)}
      onUpdate={args.onUpdate}
      onLater={fn()}
    />
  ),
  play: async ({ args, userEvent }) => {
    await expect(
      await screen.findByText(
        "You're 3 versions behind on updates. In 5 days, this version stops working until it's updated.",
      ),
    ).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Update" }));
    await expect(args.onUpdate).toHaveBeenCalled();
  },
};

export const Required: Story = {
  render: (args) => (
    <UpdateRequiredScreen
      notice={notice("required", 22)}
      now={NOW}
      onUpdate={args.onUpdate}
    />
  ),
  play: async ({ args, canvas, userEvent }) => {
    await expect(
      canvas.getByText("Update AI Leash to keep using it"),
    ).toBeVisible();
    await expect(
      canvas.getByText(/^You're 3 versions and 22 days behind on updates\./),
    ).toBeVisible();
    // No way past it.
    await expect(canvas.getAllByRole("button")).toHaveLength(1);
    await userEvent.click(
      canvas.getByRole("button", { name: "Download update" }),
    );
    await expect(args.onUpdate).toHaveBeenCalled();
  },
};

// A computer that's only being added.
export const AddingTooOld: Story = {
  render: (args) => (
    <ComputerUpdateScreen
      connection={{
        phase: "offline",
        hostName: "192.168.1.20:4000",
        outdated: "phone",
      }}
      onUpdate={args.onUpdate}
      onRetry={fn()}
      onBack={fn()}
    />
  ),
  play: async ({ args, canvas, userEvent }) => {
    await expect(
      canvas.getByText(
        "Update AI Leash on your phone to connect to 192.168.1.20:4000",
      ),
    ).toBeVisible();
    await expect(canvas.getByRole("button", { name: "Back" })).toBeVisible();
    await userEvent.click(
      canvas.getByRole("button", { name: "Download update" }),
    );
    await expect(args.onUpdate).toHaveBeenCalled();
  },
};

export const Dev: Story = {
  render: () => <DevBadge />,
  play: async ({ canvas }) => {
    await expect(canvas.getByText("Dev")).toBeVisible();
  },
};
