import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, screen, within } from "storybook/test";
import { ComputersSheet } from "./ComputersSheet";
import { attic, laptop, phone } from "./storyFixtures";

const meta = {
  title: "Mobile/ComputersSheet",
  component: ComputersSheet,
  args: {
    isOpen: true,
    onOpenChange: fn(),
    computers: [
      laptop,
      attic,
      {
        id: "old",
        connection: { phase: "offline", hostName: "old-desktop" },
        waiting: 0,
        isTakeoverOn: false,
      },
    ],
    currentId: laptop.id,
    onSelect: fn(),
    onAdd: fn(),
  },
  decorators: [phone],
} satisfies Meta<typeof ComputersSheet>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Computers: Story = {
  play: async ({ args, userEvent }) => {
    const sheet = within(
      await screen.findByRole("dialog", { name: "Computers" }),
    );
    const rows = within(
      sheet.getByRole("listbox", { name: "Computers" }),
    ).getAllByRole("option");
    await expect(rows).toHaveLength(3);
    await expect(rows[0]).toHaveAttribute("aria-selected", "true");
    await expect(within(rows[1]).getByText("Reconnecting…")).toBeVisible();
    await expect(within(rows[1]).getByText("2 waiting")).toBeVisible();
    await expect(within(rows[2]).getByText("Offline")).toBeVisible();
    rows[0].focus();
    await userEvent.keyboard("{ArrowDown}{Enter}");
    await expect(args.onSelect).toHaveBeenCalledWith("attic");
    await userEvent.tab();
    await userEvent.keyboard("{Enter}");
    await expect(args.onAdd).toHaveBeenCalled();
  },
};
