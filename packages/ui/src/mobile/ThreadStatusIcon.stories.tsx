import { HStack, VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect } from "storybook/test";
import { ThreadStatusIcon } from "./ThreadStatusIcon";
import { THREAD_STATUS, type ThreadStatus } from "./threadRows";

const meta = {
  title: "Mobile/ThreadStatusIcon",
  component: ThreadStatusIcon,
  args: { status: "running" },
} satisfies Meta<typeof ThreadStatusIcon>;

export default meta;
type Story = StoryObj<typeof meta>;

const ALL = Object.keys(THREAD_STATUS) as ThreadStatus[];

// The text next to an icon names the status, so the icon isn't read out.
export const All: Story = {
  render: () => (
    <VStack gap={3}>
      {ALL.map((status) => (
        <HStack key={status} gap={3} align="center">
          <ThreadStatusIcon status={status} />
          <Text>{THREAD_STATUS[status].label}</Text>
        </HStack>
      ))}
    </VStack>
  ),
  play: async ({ canvas, canvasElement }) => {
    await expect(canvas.getByText("Usage limit")).toBeVisible();
    const icons = canvasElement.querySelectorAll("svg[aria-hidden=true]");
    await expect(icons).toHaveLength(ALL.length);
  },
};
