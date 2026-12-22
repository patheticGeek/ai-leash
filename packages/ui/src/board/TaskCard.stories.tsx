import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect } from "storybook/test";
import { createStaticUiHost, UiHostProvider } from "../host";
import { BOARD, EPICS } from "./boardFixture";
import { FloatingTaskCard } from "./TaskCard";

const NOW = 1_766_000_000_000;

const meta = {
  title: "Board/FloatingTaskCard",
  component: FloatingTaskCard,
  // A clock that stands still, so the elapsed time is always the same.
  decorators: [
    (Story) => (
      <UiHostProvider host={createStaticUiHost({ now: () => NOW })}>
        <Story />
      </UiHostProvider>
    ),
  ],
} satisfies Meta<typeof FloatingTaskCard>;

export default meta;
type Story = StoryObj<typeof meta>;

// A task whose thread has been working for 3m 12s, on the host's clock.
export const Working: Story = {
  args: {
    task: BOARD.tasks[4],
    epic: EPICS[0],
    showEpic: true,
    isWorking: true,
    workingSince: NOW - 192_000,
    width: 300,
  },
  play: async ({ canvas }) => {
    await expect(canvas.getByText("Task 5 · M")).toBeInTheDocument();
    await expect(canvas.getByText("3m 12s")).toBeInTheDocument();
    await expect(canvas.getByText("Shared UI package")).toBeInTheDocument();
    await expect(canvas.queryByText("Start")).toBeNull();
  },
};

export const NotStarted: Story = {
  args: { task: BOARD.tasks[0], epic: undefined, showEpic: true, width: 300 },
  play: async ({ canvas }) => {
    await expect(canvas.getByText("Start")).toBeInTheDocument();
  },
};
