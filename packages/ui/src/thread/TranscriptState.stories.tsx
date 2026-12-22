import { VStack } from "@astryxdesign/core/Stack";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn } from "storybook/test";
import TranscriptState from "./TranscriptState";

const onRetry = fn();

const meta = {
  title: "Thread/TranscriptState",
  decorators: [
    (Story) => (
      <VStack width={640}>
        <Story />
      </VStack>
    ),
  ],
} satisfies Meta;

export default meta;
type Story = StoryObj;

export const Empty: Story = {
  render: () => <TranscriptState state="empty" />,
  play: async ({ canvas }) => {
    await expect(canvas.getByText("No messages yet")).toBeVisible();
  },
};

export const Loading: Story = {
  render: () => <TranscriptState state="loading" />,
  play: async ({ canvas }) => {
    await expect(canvas.getByLabelText("Loading")).toHaveAttribute(
      "aria-busy",
      "true",
    );
  },
};

export const LoadFailed: Story = {
  render: () => (
    <TranscriptState
      state="error"
      error="The database is locked"
      onRetry={onRetry}
    />
  ),
  play: async ({ canvas, userEvent }) => {
    await userEvent.tab();
    await expect(
      canvas.getByRole("button", { name: "Try again" }),
    ).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    await expect(onRetry).toHaveBeenCalled();
  },
};
