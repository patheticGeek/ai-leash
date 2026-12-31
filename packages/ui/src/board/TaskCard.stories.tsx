import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect } from "storybook/test";
import { createStaticUiHost, UiHostProvider } from "../host";
import { BOARD, EPICS } from "./boardFixture";
import { FloatingTaskCard } from "./TaskCard";

const NOW = 1_766_000_000_000;

const meta = {
  title: "Board/FloatingTaskCard",
  component: FloatingTaskCard,
  // A clock that stands still, so how long a task has waited is always the same.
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

// A task whose thread is working: its button's icon types.
export const Working: Story = {
  args: {
    task: BOARD.tasks[4],
    epic: EPICS[0],
    showEpic: true,
    isWorking: true,
    width: 300,
  },
  play: async ({ canvas }) => {
    await expect(canvas.getByText("Task 5 · M")).toBeInTheDocument();
    // The bubble and its three dots.
    await expect(
      canvas.getByLabelText("Open thread").querySelectorAll("path"),
    ).toHaveLength(4);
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
