import { VStack } from "@astryxdesign/core/Stack";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect } from "storybook/test";
import OptionPreview from "./OptionPreview";
import { bigPreview, codePreview, tabsPreview } from "./questionFixtures";

const meta = {
  title: "Thread/OptionPreview",
  component: OptionPreview,
  args: { label: "Tabs", preview: tabsPreview, lines: 9 },
  decorators: [
    (Story) => (
      <VStack width={440} maxWidth="calc(100vw - 80px)">
        <Story />
      </VStack>
    ),
  ],
} satisfies Meta<typeof OptionPreview>;

export default meta;
type Story = StoryObj<typeof meta>;

// A drawing in the code font, its columns lined up. Tab reaches it, for the
// arrows to scroll one that's too big.
export const Drawing: Story = {
  play: async ({ canvas, userEvent }) => {
    const pane = canvas.getByRole("region", { name: "Preview: Tabs" });
    await expect(pane).toHaveTextContent(/By person/);
    await userEvent.tab();
    await expect(pane).toHaveFocus();
  },
};

export const WithCode: Story = {
  args: { label: "A page each", preview: codePreview, lines: 10 },
  play: async ({ canvas }) => {
    await expect(canvas.getByText("One route per report:")).toBeVisible();
    await expect(canvas.queryByText(/```/)).toBeNull();
  },
};

export const Big: Story = {
  args: { label: "Table", preview: bigPreview, lines: 32 },
  play: async ({ canvas }) => {
    await expect(canvas.getByText(/Row 30/)).toBeVisible();
  },
};

// Another option has one, so its place is kept.
export const None: Story = {
  args: { label: "Nothing", preview: undefined },
  play: async ({ canvas }) => {
    await expect(canvas.getByText("No preview for this option")).toBeVisible();
  },
};
