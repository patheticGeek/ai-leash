import { VStack } from "@astryxdesign/core/Stack";
import type { Meta, StoryObj } from "@storybook/react-vite";
import TodoDrawer from "./TodoDrawer";

const meta = {
  title: "Thread/TodoDrawer",
  component: TodoDrawer,
  args: {
    todo: {
      planId: "todos",
      entries: [
        { content: "Read the permission code", status: "completed" },
        { content: "Add the plan permission kind", status: "completed" },
        {
          content:
            "Keep each thread's plans in its stream state, rebuilt from the saved transcript on reload",
          status: "in_progress",
        },
        { content: "Pin the to-do list above the composer", status: "pending" },
        { content: "Drop the old popup path", status: "cancelled" },
      ],
    },
  },
  decorators: [
    (Story) => (
      <VStack width={560}>
        <Story />
      </VStack>
    ),
  ],
} satisfies Meta<typeof TodoDrawer>;

export default meta;
type Story = StoryObj<typeof meta>;

// Collapsed, as it first shows: "2 of 5 done" and the item in progress.
export const InProgress: Story = {};

export const AllDone: Story = {
  args: {
    todo: {
      planId: "todos",
      entries: [
        { content: "Read the code", status: "completed" },
        { content: "Fix it", status: "completed" },
      ],
    },
  },
};
