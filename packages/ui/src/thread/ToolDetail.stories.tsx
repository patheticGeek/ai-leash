import { VStack } from "@astryxdesign/core/Stack";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect } from "storybook/test";
import { PlanDetail } from "./ToolDetail";

const meta = {
  title: "Thread/PlanDetail",
  component: PlanDetail,
  args: {
    plan: {
      kind: "items",
      entries: [
        { content: "Read the guard", status: "completed" },
        { content: "Drop the second redirect", status: "in_progress" },
        { content: "Add a test", status: "pending" },
      ],
    },
  },
  decorators: [
    (Story) => (
      <VStack width={480}>
        <Story />
      </VStack>
    ),
  ],
} satisfies Meta<typeof PlanDetail>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Checklist: Story = {
  play: async ({ canvas }) => {
    await expect(canvas.getByText("Drop the second redirect")).toBeVisible();
  },
};
