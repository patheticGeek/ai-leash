import { TASK_PRIORITIES } from "@ai-leash/core/board";
import { HStack } from "@astryxdesign/core/Stack";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect } from "storybook/test";
import { EPICS } from "./boardFixture";
import { EpicToken, PriorityBadge } from "./TaskMeta";

// A task's priority and epic, as its card, the task window and the nav
// panel show them.
function TaskMeta() {
  return (
    <HStack gap={2} vAlign="center">
      {TASK_PRIORITIES.map((priority) => (
        <PriorityBadge key={priority} priority={priority} />
      ))}
      {EPICS.map((epic) => (
        <EpicToken key={epic.id} epic={epic} />
      ))}
    </HStack>
  );
}

const meta = {
  title: "Board/TaskMeta",
  component: TaskMeta,
} satisfies Meta<typeof TaskMeta>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  play: async ({ canvas }) => {
    await expect(canvas.getByText("Urgent")).toBeInTheDocument();
    await expect(canvas.getByText("Keyboard everywhere")).toBeInTheDocument();
  },
};
