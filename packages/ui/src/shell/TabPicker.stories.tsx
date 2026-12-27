import type { Meta, StoryObj } from "@storybook/react-vite";
import { Bot, FileDiff, SquareTerminal } from "lucide-react";
import { expect, fn, waitFor, within } from "storybook/test";
import { TabPicker } from "./TabPicker";

const shell = (id: string, title: string, isBusy = false) => ({
  id,
  title,
  openedOn: "Pixel 9",
  isBusy,
});

const meta = {
  title: "Shell/TabPicker",
  component: TabPicker,
  args: {
    tools: [
      { id: "diff", label: "Changes", icon: FileDiff },
      { id: "terminal", label: "Terminal", icon: SquareTerminal },
      { id: "subagents", label: "Sub-agents", icon: Bot },
    ],
    onPick: fn(),
    onOpenTerminal: fn(),
    onCloseTerminal: fn(),
  },
  parameters: { layout: "fullscreen" },
} satisfies Meta<typeof TabPicker>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Tools: Story = {
  play: async ({ canvas }) => {
    await expect(canvas.queryByText(/other devices/)).not.toBeInTheDocument();
  },
};

// Shells a phone opened in this checkout: three rows show, the rest scroll.
export const OtherTerminals: Story = {
  args: {
    terminals: [
      shell("a", "npm run dev", true),
      shell("b", "~/code/studio"),
      shell("c", "Server"),
      shell("d", "git log"),
    ],
  },
  play: async ({ args, canvas, userEvent }) => {
    const list = canvas.getByRole("listbox", {
      name: "Terminals from other devices (4)",
    });
    const rows = within(list).getAllByRole("option");
    await expect(rows).toHaveLength(4);
    await expect(rows[0]).toHaveTextContent("npm run dev");
    await expect(rows[0]).toHaveTextContent("Pixel 9");
    rows[0].focus();
    await userEvent.keyboard("{ArrowDown}{Enter}");
    await expect(args.onOpenTerminal).toHaveBeenLastCalledWith("b");
    // Shown on hover, and hidden from screen readers: the menu has it too.
    await userEvent.hover(rows[2]);
    await userEvent.click(
      within(rows[2]).getByRole("button", {
        name: "Close terminal",
        hidden: true,
      }),
    );
    await expect(args.onCloseTerminal).toHaveBeenCalledWith("c");
    // And from its menu, by the keyboard.
    rows[3].focus();
    await userEvent.keyboard("{Shift>}{F10}{/Shift}");
    await waitFor(() => {
      if (!document.activeElement?.closest('[role="menu"]')) {
        throw new Error("no menu has focus");
      }
    });
    await userEvent.keyboard("{Enter}");
    await expect(args.onCloseTerminal).toHaveBeenLastCalledWith("d");
    await expect(args.onOpenTerminal).toHaveBeenCalledTimes(1);
    await expect(args.onPick).not.toHaveBeenCalled();
  },
};
