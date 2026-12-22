import { Button } from "@astryxdesign/core/Button";
import { SideNavItem } from "@astryxdesign/core/SideNav";
import { VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { expect } from "storybook/test";
import { useRowList } from "./useRowList";

const TOOLS = ["Search", "New", "Settings"];
const THREADS = ["Alpha", "Beta"];

// A vertical toolbar (`role: "toolbar"`, the nav panel's icon rail) with a
// list nested in its DOM, as a flyout's is: each keeps to its own rows. It
// has no `onActivate`, so Enter clicks the button.
function NestedLists() {
  const [said, setSaid] = useState("nothing");
  const [slashes, setSlashes] = useState(0);
  const toolbar = useRowList({
    ids: TOOLS,
    role: "toolbar",
    selection: "none",
  });
  const list = useRowList({
    ids: THREADS,
    selection: "selected",
    onActivate: setSaid,
  });
  return (
    <VStack
      gap={2}
      onKeyDown={(e) => {
        // The app's `/` shortcut, which a list must let through.
        if (e.key === "/" && !e.defaultPrevented) setSlashes((n) => n + 1);
      }}
    >
      <VStack {...toolbar.listProps} aria-label="Tools">
        {TOOLS.map((label, i) => (
          <SideNavItem
            key={label}
            {...toolbar.getRowProps(label, {
              label,
              posInSet: i + 1,
              setSize: TOOLS.length,
            })}
            label={label}
            onClick={() => setSaid(`click ${label}`)}
          />
        ))}
        <VStack {...list.listProps} aria-label="Threads">
          {THREADS.map((label, i) => (
            <SideNavItem
              key={label}
              {...list.getRowProps(label, {
                label,
                posInSet: i + 1,
                setSize: THREADS.length,
              })}
              label={label}
              onClick={() => setSaid(label)}
            />
          ))}
        </VStack>
      </VStack>
      <Button label="After" />
      <Text>Said: {said}</Text>
      <Text>Slashes: {slashes}</Text>
    </VStack>
  );
}

const meta = {
  title: "UI/useRowList nesting",
  component: NestedLists,
} satisfies Meta<typeof NestedLists>;

export default meta;
type Story = StoryObj<typeof meta>;

export const ToolbarWithList: Story = {
  play: async ({ canvas, userEvent }) => {
    const tool = (name: string) => canvas.getByRole("button", { name });
    const row = (name: string) => canvas.getByRole("option", { name });
    await userEvent.tab();
    await expect(tool("Search")).toHaveFocus();
    await expect(tool("Search")).not.toHaveAttribute("aria-posinset");
    await userEvent.keyboard("{ArrowDown}{Enter}");
    await expect(canvas.getByText("Said: click New")).toBeInTheDocument();
    // The toolbar's end is its own last button, not the nested list's row.
    await userEvent.keyboard("{End}");
    await expect(tool("Settings")).toHaveFocus();

    await userEvent.keyboard("/");
    await expect(canvas.getByText("Slashes: 1")).toBeInTheDocument();
    await userEvent.keyboard("sea");
    await expect(tool("Search")).toHaveFocus();

    await userEvent.tab();
    await expect(row("Alpha")).toHaveFocus();
    await userEvent.keyboard("{ArrowDown}{Enter}");
    await expect(row("Beta")).toHaveFocus();
    await expect(canvas.getByText("Said: Beta")).toBeInTheDocument();
    await userEvent.tab();
    await expect(tool("After")).toHaveFocus();
  },
};

// Clicking a row takes the tab stop with it, so Tab and Shift+Tab from there
// leave the list instead of walking to another row.
export const ClickedRow: Story = {
  play: async ({ canvas, userEvent }) => {
    const beta = canvas.getByRole("option", { name: "Beta" });
    await userEvent.click(beta);
    await expect(beta).toHaveFocus();
    await expect(beta).toHaveAttribute("tabindex", "0");
    await userEvent.tab({ shift: true });
    await expect(canvas.getByRole("button", { name: "Search" })).toHaveFocus();
    await userEvent.tab();
    await expect(beta).toHaveFocus();
  },
};
