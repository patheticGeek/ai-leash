import { Kbd } from "@astryxdesign/core/Kbd";
import { VStack } from "@astryxdesign/core/Stack";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect } from "storybook/test";
import { commandIcon } from "./commandIcon";
import MenuRow from "./MenuRow";

const compact = {
  name: "compact",
  description: "Summarize the thread so far to free up its context",
  hint: null,
};

const meta = {
  title: "Thread/MenuRow",
  component: MenuRow,
  args: {
    icon: commandIcon(compact),
    label: "/compact",
    detail: compact.description,
    end: <Kbd keys="enter" />,
  },
  decorators: [
    (Story) => (
      <VStack width={320}>
        <Story />
      </VStack>
    ),
  ],
} satisfies Meta<typeof MenuRow>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Truncating: Story = {
  play: async ({ canvas }) => {
    await expect(canvas.getByText("/compact")).toBeVisible();
    await expect(canvas.getByText(compact.description)).toBeVisible();
  },
};

export const Wrapping: Story = { args: { isWrapping: true } };
