import { Button } from "@astryxdesign/core/Button";
import { VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { MessagesSquare, SettingsIcon, SquareKanban } from "lucide-react";
import { useState } from "react";
import { expect, screen, waitFor } from "storybook/test";
import { type CommandPaletteItem, ThreadPalette } from "./ThreadPalette";

function Demo() {
  const [isOpen, setIsOpen] = useState(false);
  const [last, setLast] = useState("none");
  const items: CommandPaletteItem[] = [
    {
      id: "board",
      label: "ai-leash Board",
      group: "Projects",
      icon: SquareKanban,
      hint: "ai-leash",
      onSelect: () => setLast("board"),
    },
    {
      id: "login",
      label: "Fix the login redirect",
      group: "Threads",
      icon: MessagesSquare,
      hint: "website",
      searchText: "#42",
      onSelect: () => setLast("login"),
    },
    {
      id: "settings",
      label: "Settings",
      group: "Commands",
      icon: SettingsIcon,
      keys: "ctrl+,",
      onSelect: () => setLast("settings"),
    },
  ];
  return (
    <VStack gap={2}>
      <Button label="Open palette" onClick={() => setIsOpen(true)} />
      <Text type="supporting">Last: {last}</Text>
      <ThreadPalette isOpen={isOpen} onOpenChange={setIsOpen} items={items} />
    </VStack>
  );
}

const meta = {
  title: "Palette/ThreadPalette",
  component: Demo,
} satisfies Meta<typeof Demo>;

export default meta;
type Story = StoryObj<typeof meta>;

// Typing filters (a thread by its task number too), ↓ and Enter pick, and Esc
// closes without running anything.
export const Keyboard: Story = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.tab();
    await userEvent.keyboard("{Enter}");
    const input = await screen.findByPlaceholderText(/Jump to a thread/);
    await userEvent.click(input);
    await userEvent.keyboard("#42");
    await waitFor(() =>
      expect(screen.queryByText("ai-leash Board")).toBeNull(),
    );
    await expect(
      screen.getByText("Fix the login redirect"),
    ).toBeInTheDocument();
    await userEvent.keyboard("{ArrowDown}{Enter}");
    await waitFor(() =>
      expect(canvas.getByText("Last: login")).toBeInTheDocument(),
    );
  },
};
