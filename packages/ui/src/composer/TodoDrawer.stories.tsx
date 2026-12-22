import { VStack } from "@astryxdesign/core/Stack";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect } from "storybook/test";
import { todo } from "./composerFixtures";
import TodoDrawer from "./TodoDrawer";

const meta = {
  title: "Composer/TodoDrawer",
  component: TodoDrawer,
  args: { todo },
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

// Collapsed, as it first shows: "2 of 5 done" and the item in progress. Open,
// the items are one tab stop.
export const InProgress: Story = {
  play: async ({ canvas, userEvent }) => {
    await expect(canvas.getByText("2 of 5 done")).toBeInTheDocument();
    await userEvent.tab();
    await userEvent.keyboard("{Enter}");
    await userEvent.tab();
    await expect(
      canvas.getByRole("option", { name: "Read the permission code" }),
    ).toHaveFocus();
    await userEvent.keyboard("{End}");
    await expect(
      canvas.getByRole("option", { name: "Drop the old popup path" }),
    ).toHaveFocus();
    await userEvent.tab();
    await expect(document.body).toHaveFocus();
  },
};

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
  play: async ({ canvas }) => {
    await expect(canvas.getByText("2 of 2 done")).toBeInTheDocument();
  },
};
